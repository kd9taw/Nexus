//! SPLIT OPERATION OVER CONSECUTIVE FT8 OVERS, by value, on the radio's side of the link.
//!
//! WSJT-X's rule (3.0.2, `widgets/mainwindow.cpp:12355-12403`, `MainWindow::setXIT`): with Split
//! Operation on, in FT8, FT4 and FST4, the TX dial is the RX dial plus `XIT = (n/500)*500 - 1500`,
//! `n` the TX audio offset, and the audio goes out at `n - XIT`, from 1500 up to 2000 Hz. The TX dial
//! is worked out again before every over (`guiUpdate`, :7854, just ahead of `transceiver_ptt(true)`).
//! Rig split writes the TX VFO at every key (`Transceiver/TransceiverBase.cpp:160-171`, "or about to
//! tx split") and leaves the rig in split between overs. Fake It moves the one VFO to the TX dial for
//! the over and back after it (`Transceiver/EmulateSplitTransceiver.cpp:26-41`), and a read-back that
//! equals the TX dial is reported as the RX dial, never taken for a new one (:56-64).
//!
//! These scenes run the real `RadioLoop::step`, a 20 ms tick at a time, as a station calling CQ on
//! 20 m FT8 with its TX offset at 1441 Hz (a -500 Hz step) or 941 Hz (-1000 Hz), and record what
//! reaches the radio on the tick that keys each over, on the tick that unkeys it, and while it
//! receives, and where its VFOs are when the next over is due. The radios are an IC-7610 and an
//! IC-7300 behind Nexus's own CI-V daemon (the register file of `FakeRadio`, which also keys here),
//! and a rigctld that holds two VFOs and a split flag. They pin what the loop sends: on a radio
//! that takes every command, and on radios that do not take the dial write that puts the dial back
//! after a Fake It over (the write-back), which is the case WSJT-X's read-back rule exists for. The
//! write-back goes out 100 ms after the unkey, as WSJT-X waits after PTT off
//! (`TransceiverBase.cpp:142`), and again on the next ticks while the radio has not taken it, up to
//! the dial's three tries.
//!
//! The loop's clock runs on the real clock's timebase, a little ahead of it, because an over's hold
//! is measured on the real clock (`slot::slot_tx_phase`), as in `failed_unkey`.

use super::*;
/// The mode the radio is in when an over keys.
mod mode_before_over;
use crate::civ::broker::CivDaemon;
use crate::civ::commands::IcomModel;
use crate::civ::engine::tests_support::{FakeRadio, Regs};
use crate::civ::frame::{bcd_to_freq, Frame, CONTROLLER};
use crate::rig::remote_tests::{retuning_peer, Peer, PEER_CLOSES, PEER_RESETS};
use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use tempo_app::settings::SplitMode;

/// The 20 m FT8 dial.
const FT8_DIAL: u64 = 14_074_000;

/// What reached the radio around one over: its dial, mode, split, VFO, offset and PTT writes.
#[derive(Debug, Default, Clone, PartialEq)]
struct Over {
    /// The dial the engine held on the tick that keyed it (Hz).
    dial: u64,
    /// When it keyed, in ms into its 15 s period.
    key_ms: f64,
    /// When it unkeyed, in ms into its 15 s period.
    unkey_ms: f64,
    /// The writes on the tick that keyed it, up to and including the key.
    key: Vec<String>,
    /// The writes on the tick that unkeyed it, from the unkey on.
    unkey: Vec<String>,
    /// Every write while it received afterwards, up to the next over's tick.
    rx: Vec<String>,
    /// When each of `rx` went out, in ms after the tick that unkeyed it.
    rx_ms: Vec<f64>,
    /// The dials the engine held while it received, each once, in order (Hz).
    rx_dials: Vec<u64>,
}

/// The radio's side of the link, whichever it is.
trait Radio {
    /// Every command the controller has sent, in order, as text; all but those writes marked `?`.
    fn sent(&self) -> Vec<String>;
    /// The radio's own PTT.
    fn keyed(&self) -> bool;
}

/// The loop calling CQ against `radio`, and the over-by-over record.
struct Bench<R: Radio> {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    radio: R,
    /// The start of the first over's slot (ms), an even FT8 slot ahead of the real clock.
    slot: f64,
    t: f64,
}

/// A CQ on 20 m FT8 at `tx_hz`, Split Operation `split`, the snappy first over drained so the
/// first even slot keys it. `setup` sets anything else.
fn cq_engine(
    split: SplitMode,
    tx_hz: f32,
    setup: impl FnOnce(&mut Settings),
) -> Arc<Mutex<Engine>> {
    let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
    {
        let mut e = engine.lock().unwrap();
        e.set_license_class("extra");
        let mut s = e.settings().clone();
        s.split_mode = split;
        setup(&mut s);
        e.apply_settings(s);
        e.set_tier(Tier::Ft8);
        e.set_frequency(14.074, "20m", "USB");
        e.set_tx_offset(tx_hz);
        e.start_cq(None).expect("Call CQ");
        let _ = e.take_immediate_tx();
    }
    engine
}

impl<R: Radio> Bench<R> {
    fn new(engine: Arc<Mutex<Engine>>, state: RadioLoop, rig: Rig, radio: R) -> Self {
        let mut state = state;
        // The two once-per-connection probes are taken as done: against a stand-in `\dump_state`
        // has no single-line answer and would eat the heavy poll's read budget.
        state.rx_ranges_probed = true;
        state.tuner_probed = true;
        // 25 to 55 s ahead, so the receive period before the first over is ahead of it too.
        let slot = ((now_unix_ms() + 25_000.0) / 30_000.0).ceil() * 30_000.0;
        Bench {
            engine,
            state,
            backend: MockBackend::new(),
            rig,
            radio,
            slot,
            // The odd slot before it: the loop receives (and polls) before it transmits.
            t: slot - 14_900.0,
        }
    }

    /// Run `n` overs and the receive period after the last, a tick at a time.
    fn overs(&mut self, n: usize) -> Vec<Over> {
        self.overs_with(n, |_| {})
    }

    /// [`Self::overs`], calling `on_key` with each over's index on the tick that keyed it.
    fn overs_with(&mut self, n: usize, on_key: impl FnMut(usize)) -> Vec<Over> {
        self.overs_hooked(n, on_key, |_, _| {})
    }

    /// [`Self::overs_with`], calling `before` with the loop's clock and state before every tick.
    fn overs_hooked(
        &mut self,
        n: usize,
        mut on_key: impl FnMut(usize),
        mut before: impl FnMut(f64, &mut RadioLoop),
    ) -> Vec<Over> {
        let sinks = Sinks {
            wsjtx: None,
            psk: None,
        };
        let rebuilt = Arc::new(AtomicBool::new(false));
        let flag = rebuilt.clone();
        let mut ra = mock_reopen_audio();
        let mut rr = move |_t: &Transport, _coexist: bool| {
            flag.store(true, Ordering::SeqCst);
            (Rig::vox(), None, CatProbe::status(None, ""))
        };
        let mut station = StationSinks::new();
        let mut overs: Vec<Over> = Vec::new();
        // Up to the tick before the over after the last one; bounded in case one never keys.
        let mut end = self.slot + 30_000.0 * (n as f64 + 1.0);
        let mut unkeyed_at = 0.0;
        while self.t < end {
            before(self.t, &mut self.state);
            let (before, was_keyed) = (self.radio.sent().len(), self.radio.keyed());
            let dial = self.engine.lock().unwrap().settings().dial_hz();
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    self.t,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
            assert!(
                !rebuilt.load(Ordering::SeqCst),
                "the loop rebuilt its transport: the radio under test is gone"
            );
            let sent = self.radio.sent();
            let writes: Vec<String> = sent[before..]
                .iter()
                .filter(|l| !l.ends_with('?'))
                .cloned()
                .collect();
            let keyed = self.radio.keyed();
            if !was_keyed && keyed {
                let at = writes
                    .iter()
                    .position(|l| is_key(l))
                    .map_or(writes.len(), |i| i + 1);
                overs.push(Over {
                    dial,
                    key_ms: self.t.rem_euclid(15_000.0),
                    key: writes[..at].to_vec(),
                    ..Over::default()
                });
                on_key(overs.len() - 1);
                if overs.len() == n {
                    end = self.t + 29_900.0;
                }
            } else if let Some(over) = overs.last_mut() {
                if was_keyed && !keyed {
                    let at = writes.iter().position(|l| is_unkey(l)).unwrap_or(0);
                    over.unkey = writes[at..].to_vec();
                    over.unkey_ms = self.t.rem_euclid(15_000.0);
                    unkeyed_at = self.t;
                } else if !keyed {
                    over.rx_ms
                        .extend(writes.iter().map(|_| self.t - unkeyed_at));
                    over.rx.extend(writes);
                    let dial = self.dial();
                    if over.rx_dials.last() != Some(&dial) {
                        over.rx_dials.push(dial);
                    }
                }
            }
            self.t += 20.0;
        }
        assert_eq!(
            overs.len(),
            n,
            "premise: every even slot keyed an over: {overs:#?}"
        );
        overs
    }

    fn dial(&self) -> u64 {
        self.engine.lock().unwrap().settings().dial_hz()
    }
}

fn is_key(l: &str) -> bool {
    matches!(l, "1C 00 01" | "T 1" | "T 3")
}
fn is_unkey(l: &str) -> bool {
    matches!(l, "1C 00 00" | "T 0")
}

// ── Nexus's own CI-V daemon ──────────────────────────────────────────────────────────────────

/// `FakeRadio`'s register file as an Icom that also keys: `1C 00 v` is acked and held, a `1C 00`
/// read answers it, and every frame the controller sends is logged in order.
struct KeyingIcom {
    inner: FakeRadio,
    addr: u8,
    log: Arc<Mutex<Vec<Frame>>>,
    keyed: Arc<AtomicBool>,
    out: VecDeque<u8>,
}

impl Write for KeyingIcom {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let mut frame = Vec::new();
        for &b in buf {
            frame.push(b);
            if b != 0xFD {
                continue;
            }
            let bytes = std::mem::take(&mut frame);
            let Some(f) = Frame::parse(&bytes) else {
                continue;
            };
            self.log.lock().unwrap().push(f.clone());
            let reply = |cmd: u8, data: &[u8]| {
                Frame {
                    to: CONTROLLER,
                    from: self.addr,
                    cmd,
                    data: data.to_vec(),
                }
                .to_bytes()
            };
            match (f.cmd, f.data.as_slice()) {
                (0x1C, [0x00, v]) => {
                    self.keyed.store(*v != 0, Ordering::SeqCst);
                    let ack = reply(0xFB, &[]);
                    self.out.extend(ack);
                }
                (0x1C, [0x00]) => {
                    let on = u8::from(self.keyed.load(Ordering::SeqCst));
                    let answer = reply(0x1C, &[0x00, on]);
                    self.out.extend(answer);
                }
                _ => {
                    self.inner.write_all(&bytes)?;
                    let mut tmp = [0u8; 512];
                    if let Ok(n) = self.inner.read(&mut tmp) {
                        self.out.extend(&tmp[..n]);
                    }
                }
            }
        }
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Read for KeyingIcom {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.out.is_empty() {
            std::thread::sleep(Duration::from_millis(2));
            return Err(io::Error::new(io::ErrorKind::TimedOut, "no data"));
        }
        let n = buf.len().min(self.out.len());
        for (i, b) in self.out.drain(..n).enumerate() {
            buf[i] = b;
        }
        Ok(n)
    }
}

/// The CI-V radio as the bench sees it: the frames, the PTT, the register file.
struct Icom {
    log: Arc<Mutex<Vec<Frame>>>,
    keyed: Arc<AtomicBool>,
    regs: Arc<Mutex<Regs>>,
}

impl Radio for Icom {
    fn sent(&self) -> Vec<String> {
        self.log.lock().unwrap().iter().map(civ_text).collect()
    }
    fn keyed(&self) -> bool {
        self.keyed.load(Ordering::SeqCst)
    }
}

/// A CI-V frame as text, a frequency in Hz where it carries one. Everything but a write to the
/// dial, the mode, the split, the VFO selection, an offset or PTT is marked `?` and left out of
/// [`Over`]: the daemon's reads and the loop's level and meter traffic are not this file's subject.
fn civ_text(f: &Frame) -> String {
    let hex = |d: &[u8]| {
        d.iter()
            .map(|b| format!("{b:02X}"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let text = format!("{:02X} {}", f.cmd, hex(&f.data))
        .trim_end()
        .to_string();
    match (f.cmd, f.data.as_slice()) {
        (0x05, d) if d.len() >= 5 => format!("05 {}", bcd_to_freq(&d[..5])),
        (0x25, [band, rest @ ..]) if rest.len() >= 5 => {
            format!("25 {band:02X} {}", bcd_to_freq(&rest[..5]))
        }
        (0x06 | 0x07, _)
        | (0x0F, [_])
        | (0x1C, [0x00, _])
        | (0x21 | 0x26, [_, _, ..])
        | (0x16, [0x5A, _])
        | (0x1A, [0x06, _, ..]) => text,
        _ => format!("{text} ?"),
    }
}

/// The loop on Nexus's CI-V daemon over a fake `model` at `addr`, Split Operation `split`.
fn civ_bench(addr: u8, model: IcomModel, hamlib: u32, split: SplitMode, tx_hz: f32) -> Bench<Icom> {
    let engine = cq_engine(split, tx_hz, |s| {
        s.rig_model = hamlib;
        s.baud = 115_200;
        s.ptt_method = "cat".into();
    });
    let (inner, _push) = FakeRadio::new(addr);
    let regs = inner.regs();
    {
        let mut r = regs.lock().unwrap();
        r.main_hz = FT8_DIAL;
        r.sub_hz = FT8_DIAL;
        r.unselected_hz = FT8_DIAL;
        r.no_satmode = true; // neither radio has a satellite mode
    }
    let log = Arc::new(Mutex::new(Vec::new()));
    let keyed = Arc::new(AtomicBool::new(false));
    let radio = KeyingIcom {
        inner,
        addr,
        log: log.clone(),
        keyed: keyed.clone(),
        out: VecDeque::new(),
    };
    let daemon = CivDaemon::start_with_io(Box::new(radio), addr, 0, 1, Some(model)).unwrap();
    let rig = Rig::rigctld(&format!("127.0.0.1:{}", daemon.local_addr().port()));
    let settings = engine.lock().unwrap().settings().clone();
    let cfg = RadioConfig {
        rig_model: settings.rig_model,
        ..RadioConfig::default()
    };
    let state = RadioLoop::new(
        Transport::from_settings(&settings),
        Some(CatDaemon::Native(daemon)),
        &cfg,
    );
    Bench::new(engine, state, rig, Icom { log, keyed, regs })
}

/// An IC-7610 on Nexus's CI-V daemon, Split Operation = Rig: before the first key `0F 01` (split
/// on, first, as this connection does not hold it yet), `25 01` (the SUB band's dial, by name, on
/// this radio) at the TX dial, `26 01 01 01` (that band's mode: USB, DATA mode D1, the bench's Data
/// mode) and `0F 01` (split on), last. Split is held between overs, as
/// WSJT-X holds it: nothing but the unkey at an unkey; the later overs, their TX dial and mode
/// unchanged and already confirmed, write only split on before the key, as WSJT-X does before every
/// split over. MAIN never written, nothing written while it receives, the engine's dial unmoved. At
/// 1441 Hz the step is -500 Hz; at 941 Hz, -1000 Hz.
///
/// The `26 01` is the loop's `X PKTUSB -1`, which the daemon used to refuse: its mode names
/// (`commands::Mode::from_name`) have no DATA submode, so nothing went on the wire, and the TX VFO
/// transmitted FT8 in whatever mode it was left in.
#[test]
fn an_ic7610_in_rig_split_gets_the_same_tx_dial_every_over_and_split_held_between() {
    for (tx_hz, tx_dial) in [(1441.0, 14_073_500u64), (941.0, 14_073_000)] {
        let mut b = civ_bench(0x98, IcomModel::Ic7610, 3078, SplitMode::Rig, tx_hz);
        let overs = b.overs(3);
        for (i, o) in overs.iter().enumerate() {
            eprintln!("IC-7610 Rig {tx_hz} Hz over {}: {o:?}", i + 1);
        }
        let key = vec!["0F 01".to_string(), "1C 00 01".to_string()];
        // Split went on at connect, while receiving (`RadioLoop::preset_rig_split_due`); on this
        // link what the radio confirmed then does not reach the first key, which writes VFO B and
        // its mode again with split already held.
        let first_key = vec![
            format!("25 01 {tx_dial}"),
            "26 01 01 01".to_string(),
            "0F 01".to_string(),
            "1C 00 01".to_string(),
        ];
        let unkey = vec!["1C 00 00".to_string()];
        for (i, o) in overs.iter().enumerate() {
            let what = format!("{tx_hz} Hz, over {}", i + 1);
            assert_eq!(
                o.dial, FT8_DIAL,
                "{what}: the dial the shift was taken from"
            );
            let want = if i == 0 { &first_key } else { &key };
            assert_eq!(&o.key, want, "{what}: what goes out before the key");
            assert_eq!(o.unkey, unkey, "{what}: what goes out at the unkey");
            assert_eq!(
                o.rx,
                Vec::<String>::new(),
                "{what}: written while receiving"
            );
        }
        let r = b.radio.regs.lock().unwrap();
        assert_eq!(
            (r.main_hz, r.sub_hz, r.split),
            (FT8_DIAL, tx_dial, true),
            "{tx_hz} Hz: held in split"
        );
        drop(r);
        assert_eq!(b.dial(), FT8_DIAL, "{tx_hz} Hz: the engine's dial");
    }
}

/// An IC-7300 on Nexus's CI-V daemon, Split Operation = Fake It: before every key `05` to the TX
/// dial, and 100 ms after every unkey `05` back to the RX dial. The dial is put back exactly, the
/// engine's dial never moves, and nothing else is written.
#[test]
fn an_ic7300_in_fake_it_moves_the_dial_for_each_over_and_puts_it_back_exactly() {
    let mut b = civ_bench(0x94, IcomModel::Ic7300, 3073, SplitMode::FakeIt, 1441.0);
    let overs = b.overs(3);
    for (i, o) in overs.iter().enumerate() {
        eprintln!("IC-7300 Fake It over {}: {o:?}", i + 1);
        assert_eq!(o.dial, FT8_DIAL, "over {}", i + 1);
        assert_eq!(o.key, ["05 14073500", "1C 00 01"], "over {}", i + 1);
        assert_eq!(o.unkey, ["1C 00 00"], "over {}", i + 1);
        assert_eq!(o.rx, ["05 14074000"], "over {}", i + 1);
        assert_eq!(o.rx_ms, [100.0], "over {}: after the unkey", i + 1);
        assert_eq!(o.rx_dials, [FT8_DIAL], "over {}", i + 1);
    }
    assert_eq!(b.radio.regs.lock().unwrap().main_hz, FT8_DIAL);
    assert_eq!(b.dial(), FT8_DIAL);
}

/// A Fake It write-back the radio does not take is sent again on the next tick, and the dial stays
/// on the channel. The IC-7300 says nothing to the one dial write that should put the dial back
/// after the first over (`drop_dial_writes`). That write used to go out once and never again; 750
/// ms later the dial read found the radio on the TX dial and `Engine::observe_rig_freq` took it for
/// the operator's QSY, so the second over was planned from 14.0735 and went out 500 Hz lower in RF,
/// and the radio was left off the 20 m FT8 channel for good (the band control read "custom").
/// WSJT-X's Fake It reports a read-back equal to the TX dial as the RX dial
/// (`EmulateSplitTransceiver.cpp:56-64`), so the same lost write leaves its dial, and the next
/// over, where they were.
#[test]
fn a_fake_it_write_back_the_radio_does_not_take_is_sent_again_and_the_dial_stays() {
    let mut b = civ_bench(0x94, IcomModel::Ic7300, 3073, SplitMode::FakeIt, 1441.0);
    let regs = b.radio.regs.clone();
    // Armed on the first over's key tick, after its `05`: the next dial write is its write-back.
    let overs = b.overs_with(3, |i| {
        if i == 0 {
            regs.lock().unwrap().drop_dial_writes = 1;
        }
    });
    for (i, o) in overs.iter().enumerate() {
        eprintln!(
            "IC-7300 Fake It, first write-back lost, over {}: {o:?}",
            i + 1
        );
    }
    assert_eq!(
        regs.lock().unwrap().drop_dial_writes,
        0,
        "premise: a dial write was dropped"
    );
    assert_eq!(
        overs[0].key,
        ["05 14073500", "1C 00 01"],
        "premise: the first over"
    );
    assert_eq!(
        overs[0].unkey,
        ["1C 00 00"],
        "nothing else on the unkey's tick"
    );
    assert_eq!(
        overs[0].rx,
        ["05 14074000", "05 14074000"],
        "the write-back the radio did not answer, and again"
    );
    assert_eq!(
        overs[0].rx_ms,
        [100.0, 120.0],
        "…100 ms after the unkey, then on the next tick"
    );
    for (i, o) in overs.iter().enumerate().skip(1) {
        assert_eq!(o.dial, FT8_DIAL, "over {}: the dial", i + 1);
        assert_eq!(
            o.key,
            ["05 14073500", "1C 00 01"],
            "over {}: the same TX dial",
            i + 1
        );
        assert_eq!(o.rx, ["05 14074000"], "over {}", i + 1);
    }
    for (i, o) in overs.iter().enumerate() {
        assert_eq!(
            o.rx_dials,
            [FT8_DIAL],
            "over {}: the engine's dial while receiving",
            i + 1
        );
    }
    assert_eq!(regs.lock().unwrap().main_hz, FT8_DIAL);
    assert_eq!(b.dial(), FT8_DIAL);
}

// ── Hamlib rigctld ───────────────────────────────────────────────────────────────────────────

/// VFO B and the split flag, as the rigctld below holds them (VFO A is the peer's dial).
#[derive(Default)]
struct Vfos {
    split: bool,
    b: u64,
    /// While above zero, a dial write (`F`) is answered `RPRT -9` and not taken.
    refuse_f: u32,
    /// A radio that cannot take a dial write in the moment after an unkey: the first this many
    /// `F` after every `T 0` are answered `RPRT -9` and not taken.
    refuse_f_after_unkey: u32,
    /// A read-back that lags a QSY: after the first `F` it takes after a `T 0`, the next dial
    /// read (`f`) answers the dial it left. This many times.
    lag_after_unkey: u32,
    /// The operator's knob: the first `F` taken after a `T 0` is answered `RPRT 0`, and VFO A is
    /// then turned to this dial.
    knob_after_unkey: Option<u64>,
    /// `F` since the last `T 0`, taken or not; `None` before the first.
    since_unkey: Option<u32>,
    /// What the next `f` answers in place of VFO A.
    stale: Option<u64>,
    /// Dial reads answered with anything but the 20 m FT8 dial.
    reads_off_the_channel: u32,
    /// While set, split off (`S 0`) is answered `RPRT -9` and not taken.
    refuse_split_off: bool,
    /// While set, a VFO select (`V`) is answered `RPRT -9` and not taken.
    refuse_v: bool,
    /// A radio with no split control: every `S` is answered `RPRT -11` (not available).
    no_split: bool,
    /// While set, split off (`S 0`) is answered `RPRT -11` (not available) and not taken.
    split_off_unavailable: bool,
    /// While set, every `S 0` records whether this engine's lock was free when it came.
    split_off_lock_probe: Option<Arc<Mutex<Engine>>>,
    split_off_lock_free: Vec<bool>,
    /// A TX VFO that exists only while split is on (Nexus's own Flex client, whose split slice
    /// `S 1` makes): the TX dial and mode (`I`, `X`) are answered `RPRT -1` and not taken while
    /// split is off.
    tx_vfo_only_in_split: bool,
    /// A radio that never answers a split write: every `S` is answered `RPRT -5` (Hamlib's "the
    /// rig did not answer") and not taken.
    split_no_answer: bool,
    /// The split read (`s`) answered `RPRT -5`, as a radio that never answers it.
    split_read_no_answer: bool,
    /// The split read (`s`) answered `RPRT <code>`: `-5`, "the rig did not answer"; `-11`, "not
    /// available", a backend with no split read.
    split_read_rprt: Option<i32>,
    /// The split read (`s`) answered this many ms late.
    split_read_delay_ms: u64,
    /// The split read (`s`) never answered at all, everything else answered as ever.
    split_read_silent: bool,
    /// The split read (`s`) answered with its flag line alone, this many ms late, and no VFO line.
    split_read_flag_only_ms: Option<u64>,
    /// The split read (`s`) closes the connection (`"close"`) or resets it (`"reset"`), once.
    split_read_cut: Option<&'static str>,
    /// This many dial reads (`f`) never answered, everything else answered as ever.
    f_silent: u32,
    /// `\dump_caps` says the split can be read natively (`SplitDetect::Native`); otherwise it is
    /// answered `RPRT -1` and the split read is not trusted.
    split_read_native: bool,
    /// `\dump_caps` gets no answer at all, so Nexus could not ask whether the split read is native.
    caps_no_answer: bool,
    /// Split on (`S 1`) answered `RPRT -9` and not taken.
    refuse_split_on: bool,
    /// A K3 whose VFO B is in a mode it will not pair with VFO A's: split on (`S 1`) answered
    /// `RPRT -9` and not taken until a TX mode (`X`) is taken.
    split_on_needs_x: bool,
    /// The TX dial (`I`) answered `RPRT -9` and not taken.
    refuse_i: bool,
    /// The TX dial (`I`) taken, and answered this many ms late.
    i_delay_ms: u64,
    /// A radio slow to take VFO B to another band: an `I` that moves it off its band is taken,
    /// and answered this many ms late; one inside the band is answered at once.
    slow_band_change_ms: u64,
    /// The operator turning the radio's knob: each dial read (`f`) first moves VFO A to the last
    /// of these, until none is left.
    knob: Vec<u64>,
    /// Every split, TX dial and TX mode write (`S`, `I`, `X`) answered this many ms late.
    split_write_delay_ms: u64,
    /// Every meter read (`l NAME`) while keyed, a transmit meter, answered with a reading this many
    /// ms late; `0` (and every read while receiving) leaves it to the peer, which refuses it.
    meter_delay_ms: u64,
    /// A mode write (`M`) answered `RPRT -9` and not taken.
    refuse_m: bool,
    /// Where the radio transmitted from at each key (`T 1`): VFO B in split, else VFO A (Hz).
    tx_at_key: Vec<u64>,
    /// A split off (`S 0`) was taken more than 200 ms before the next key, while receiving.
    split_off_while_receiving: bool,
    /// When the last split off was taken.
    split_off_at: Option<std::time::Instant>,
    /// The operator's hand on the radio's mode key: the radio is in this mode from the next line it
    /// gets.
    hand_mode: Option<&'static str>,
    /// A link that misreports: the mode read (`m`) answers this, whatever the radio is in.
    m_reads: Option<&'static str>,
    /// Every line the radio gets answered this many ms late.
    line_delay_ms: u64,
    /// The mode the radio was in at each key (`T 1`).
    mode_at_key: Vec<String>,
}

struct Hamlib {
    peer: Peer,
    keyed: Arc<AtomicBool>,
    vfos: Arc<Mutex<Vfos>>,
}

impl Radio for Hamlib {
    fn sent(&self) -> Vec<String> {
        self.peer
            .lines
            .lock()
            .unwrap()
            .iter()
            .map(|l| {
                // The same writes as the CI-V view: dial, mode, split (and its TX VFO's dial and
                // mode), VFO, the two offsets and PTT. rigctld's reads are lower-case.
                if l.starts_with(['F', 'M', 'S', 'I', 'X', 'V', 'J', 'Z', 'T']) {
                    l.clone()
                } else {
                    format!("{l} ?")
                }
            })
            .collect()
    }
    fn keyed(&self) -> bool {
        self.keyed.load(Ordering::SeqCst)
    }
}

/// The loop on a rigctld holding VFO A (the dial), VFO B and split, Split Operation `split`.
/// `own_split` is the radio's split before Nexus transmits: `Some(vfo_b)` = on, TX on VFO B there.
fn hamlib_bench(split: SplitMode, tx_hz: f32, own_split: Option<u64>) -> Bench<Hamlib> {
    hamlib_bench_on(cq_engine(split, tx_hz, |_| {}), FT8_DIAL, own_split)
}

/// [`hamlib_bench`] for `engine`, the radio's VFO A on `dial` (the engine's own dial).
fn hamlib_bench_on(engine: Arc<Mutex<Engine>>, dial: u64, own_split: Option<u64>) -> Bench<Hamlib> {
    let keyed = Arc::new(AtomicBool::new(false));
    let vfos = Arc::new(Mutex::new(Vfos {
        split: own_split.is_some(),
        b: own_split.unwrap_or(dial),
        ..Vfos::default()
    }));
    let (k, v) = (keyed.clone(), vfos.clone());
    let peer = retuning_peer(dial, "PKTUSB", move |line, radio| {
        let mut v = v.lock().unwrap();
        let ok = || Some("RPRT 0\n".to_string());
        if let Some(mode) = v.hand_mode.take() {
            radio.mode = mode.to_string();
        }
        if v.line_delay_ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(v.line_delay_ms));
        }
        if v.split_write_delay_ms > 0 && line.starts_with(['S', 'I', 'X']) {
            std::thread::sleep(std::time::Duration::from_millis(v.split_write_delay_ms));
        }
        if v.refuse_m && line.starts_with("M ") {
            return Some("RPRT -9\n".to_string());
        }
        if v.meter_delay_ms > 0 && line.starts_with("l ") && radio.keyed {
            std::thread::sleep(std::time::Duration::from_millis(v.meter_delay_ms));
            return Some("0.5\n".to_string());
        }
        if line.starts_with("S 0") {
            if let Some(engine) = v.split_off_lock_probe.clone() {
                let free = engine.try_lock().is_ok();
                v.split_off_lock_free.push(free);
            }
        }
        match line {
            "m" if v.m_reads.is_some() => {
                Some(format!("{}\n2400\n", v.m_reads.unwrap_or_default()))
            }
            "T 1" | "T 3" => {
                radio.keyed = true;
                k.store(true, Ordering::SeqCst);
                v.mode_at_key.push(radio.mode.clone());
                let on = if v.split { v.b } else { radio.dial };
                v.tx_at_key.push(on);
                if let Some(at) = v.split_off_at.take() {
                    v.split_off_while_receiving |=
                        at.elapsed() > std::time::Duration::from_millis(200);
                }
                ok()
            }
            "T 0" => {
                radio.keyed = false;
                k.store(false, Ordering::SeqCst);
                v.since_unkey = Some(0);
                ok()
            }
            // The radio's own keyer sending a CW word transmits from where a key would.
            _ if line.starts_with("b ") => {
                let on = if v.split { v.b } else { radio.dial };
                v.tx_at_key.push(on);
                None
            }
            "s" if v.split_read_delay_ms > 0 && !v.split_read_no_answer => {
                std::thread::sleep(std::time::Duration::from_millis(v.split_read_delay_ms));
                Some(format!("{}\nVFOB\n", u8::from(v.split)))
            }
            "s" if v.split_read_silent => Some(String::new()),
            "s" if v.split_read_cut.is_some() => match v.split_read_cut.take() {
                Some("reset") => Some(PEER_RESETS.to_string()),
                _ => Some(PEER_CLOSES.to_string()),
            },
            "s" if v.split_read_flag_only_ms.is_some() => {
                let ms = v.split_read_flag_only_ms.unwrap_or(0);
                std::thread::sleep(std::time::Duration::from_millis(ms));
                Some(format!("{}\n", u8::from(v.split)))
            }
            "s" if v.split_read_no_answer => Some("RPRT -5\n".to_string()),
            "s" if v.split_read_rprt.is_some() => {
                Some(format!("RPRT {}\n", v.split_read_rprt.unwrap_or(-5)))
            }
            "s" => Some(format!("{}\nVFOB\n", u8::from(v.split))),
            "\\dump_caps" if v.caps_no_answer => Some(String::new()),
            "\\dump_caps" if v.split_read_native => Some(
                "Can get Split VFO: Y\nCan get Split Freq: Y\nTargetable features: FREQ MODE\n"
                    .to_string(),
            ),
            _ if line.starts_with("S ") && v.split_no_answer => Some("RPRT -5\n".to_string()),
            _ if line.starts_with("S 1") && (v.refuse_split_on || v.split_on_needs_x) => {
                Some("RPRT -9\n".to_string())
            }
            "i" => Some(format!("{}\n", v.b)),
            "f" if v.f_silent > 0 => {
                v.f_silent -= 1;
                Some(String::new())
            }
            "f" => {
                if let Some(k) = v.knob.pop() {
                    radio.dial = k;
                }
                let hz = v.stale.take().unwrap_or(radio.dial);
                if hz != FT8_DIAL {
                    v.reads_off_the_channel += 1;
                }
                Some(format!("{hz}\n"))
            }
            _ if line.starts_with("V ") && !v.refuse_v => ok(),
            _ if line.starts_with("V ") => Some("RPRT -9\n".to_string()),
            _ if line.starts_with("S ") && v.no_split => Some("RPRT -11\n".to_string()),
            _ if line.starts_with("S 0") && v.split_off_unavailable => {
                Some("RPRT -11\n".to_string())
            }
            _ if line.starts_with("S 0") && v.refuse_split_off => Some("RPRT -9\n".to_string()),
            _ if line.starts_with("S ") => {
                v.split = line.split_whitespace().nth(1) == Some("1");
                if !v.split {
                    v.split_off_at = Some(std::time::Instant::now());
                }
                ok()
            }
            _ if (line.starts_with("I ") || line.starts_with("X "))
                && v.tx_vfo_only_in_split
                && !v.split =>
            {
                Some("RPRT -1\n".to_string())
            }
            _ if line.starts_with("I ") && v.refuse_i => Some("RPRT -9\n".to_string()),
            _ if line.starts_with("I ") => {
                if v.i_delay_ms > 0 {
                    std::thread::sleep(std::time::Duration::from_millis(v.i_delay_ms));
                }
                let hz = line[2..].trim().parse().unwrap();
                if v.slow_band_change_ms > 0 && !crate::rig::tuning::same_named_band(v.b, hz) {
                    std::thread::sleep(std::time::Duration::from_millis(v.slow_band_change_ms));
                }
                v.b = hz;
                ok()
            }
            _ if line.starts_with("X ") => {
                v.split_on_needs_x = false;
                ok()
            }
            _ if line.starts_with("F ") && v.refuse_f > 0 => {
                v.refuse_f -= 1;
                Some("RPRT -9\n".to_string())
            }
            _ if line.starts_with("F ") => {
                v.since_unkey = v.since_unkey.map(|n| n + 1);
                match v.since_unkey {
                    Some(n) if n <= v.refuse_f_after_unkey => Some("RPRT -9\n".to_string()),
                    // The first dial write the radio takes after the unkey.
                    Some(n) if n == v.refuse_f_after_unkey + 1 => {
                        if v.lag_after_unkey > 0 {
                            v.lag_after_unkey -= 1;
                            v.stale = Some(radio.dial);
                        }
                        let knob = v.knob_after_unkey.take()?;
                        radio.dial = knob;
                        ok()
                    }
                    _ => None,
                }
            }
            _ => None,
        }
    });
    let rig = Rig::rigctld(&peer.address);
    Bench::new(engine, loop_state(), rig, Hamlib { peer, keyed, vfos })
}

/// ⭐ SPLIT OPERATION = RIG'S SPLIT GOES ON AT CONNECT, WHILE THE STATION RECEIVES, as WSJT-X writes
/// the TX frequency for the first dial it is given (`MainWindow::band_changed` → `setXIT`): split
/// on, VFO B on the TX dial `tx_dial` (an `I` line), its mode and split on last, all before the
/// first over, whose key then sends split on last alone. `b`'s first over is `first`.
fn assert_split_preset_at_connect(b: &Bench<Hamlib>, first: &Over, tx_dial: &str, what: &str) {
    assert_eq!(
        first.key,
        ["S 1 VFOB", "T 1"],
        "{what}: the first over's key"
    );
    assert_eq!(
        split_writes_before_first_key(&b.radio),
        ["S 1 VFOB", tx_dial, "X PKTUSB -1", "S 1 VFOB", "S 1 VFOB"],
        "{what}: the split at connect, then split on last at the key"
    );
}

/// Through Hamlib, Split Operation = Rig: `S 1 VFOB` first, then `I` at the TX dial and
/// `X PKTUSB -1`, once, at connect while the station receives (the later overs' TX dial and mode
/// are unchanged and already confirmed), and `S 1 VFOB` last
/// before every key; nothing but `T 0` at an unkey, split held between overs as WSJT-X holds it.
/// VFO A is never written; VFO B holds the TX dial.
#[test]
fn through_hamlib_rig_split_is_engaged_before_the_first_key_and_held_between_overs() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let overs = b.overs(3);
    assert_split_preset_at_connect(&b, &overs[0], "I 14073500", "the first over");
    for (i, o) in overs.iter().enumerate() {
        eprintln!("Hamlib Rig over {}: {o:?}", i + 1);
        assert_eq!(o.dial, FT8_DIAL, "over {}", i + 1);
        assert_eq!(o.key, ["S 1 VFOB", "T 1"], "over {}", i + 1);
        assert_eq!(o.unkey, ["T 0"], "over {}", i + 1);
        assert_eq!(o.rx, Vec::<String>::new(), "over {}", i + 1);
    }
    let v = b.radio.vfos.lock().unwrap();
    assert_eq!((v.split, v.b), (true, 14_073_500));
    drop(v);
    assert_eq!(b.dial(), FT8_DIAL);
}

/// Through Hamlib, Split Operation = Rig, on a radio that was ALREADY in split before Nexus
/// transmitted, VFO B on the dial (a quick split). Nexus holds its split between overs, as WSJT-X
/// does, so VFO B stays on the TX dial across them. ⛔ The split the radio came with is not put
/// back when Nexus lets go (here, Split Operation set to None): on the FT screens Nexus owns the
/// split and never reads the one it finds as the operator's own, since it cannot tell it from one
/// an earlier session left, so it lets go by turning split off.
#[test]
fn through_hamlib_a_radio_already_in_split_is_let_go_with_split_off() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, Some(FT8_DIAL));
    let overs = b.overs(3);
    assert_split_preset_at_connect(&b, &overs[0], "I 14073500", "the first over");
    for (i, o) in overs.iter().enumerate() {
        eprintln!("Hamlib Rig, radio's own split on, over {}: {o:?}", i + 1);
        assert_eq!(o.key, ["S 1 VFOB", "T 1"], "over {}", i + 1);
        assert_eq!(o.unkey, ["T 0"], "over {}", i + 1);
        assert_eq!(o.rx, Vec::<String>::new(), "over {}", i + 1);
    }
    assert_eq!(
        b.radio.vfos.lock().unwrap().b,
        14_073_500,
        "held on the TX dial"
    );
    let_go_by_split_none(&mut b);
    let writes = b.ticks(3);
    assert_eq!(
        writes,
        ["S 0 VFOA"],
        "the split the radio came with put back"
    );
    assert!(!b.radio.vfos.lock().unwrap().split, "left in split");
}

/// Through Hamlib, Split Operation = Fake It: `F` to the TX dial before every key, and `F` back
/// 100 ms after every unkey; the dial is put back exactly.
#[test]
fn through_hamlib_fake_it_moves_the_dial_for_each_over_and_puts_it_back_exactly() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    let overs = b.overs(3);
    for (i, o) in overs.iter().enumerate() {
        eprintln!("Hamlib Fake It over {}: {o:?}", i + 1);
        assert_eq!(o.dial, FT8_DIAL, "over {}", i + 1);
        assert_eq!(o.key, ["F 14073500", "T 1"], "over {}", i + 1);
        assert_eq!(o.unkey, ["T 0"], "over {}", i + 1);
        assert_eq!(o.rx, ["F 14074000"], "over {}", i + 1);
        assert_eq!(o.rx_ms, [100.0], "over {}: after the unkey", i + 1);
        assert_eq!(o.rx_dials, [FT8_DIAL], "over {}", i + 1);
    }
    assert_eq!(b.dial(), FT8_DIAL);
}

/// Through Hamlib: a Fake It write-back refused once (`RPRT -9`, an Icom's NG) is sent again on
/// the next tick and taken, and the next over keys from the channel. It used to go out once; the
/// dial read then took the TX dial for the dial, and every later over walked from it.
#[test]
fn through_hamlib_a_refused_fake_it_write_back_is_sent_again_and_the_dial_stays() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    let vfos = b.radio.vfos.clone();
    let overs = b.overs_with(3, |i| {
        if i == 0 {
            vfos.lock().unwrap().refuse_f = 1; // the write-back, and only it
        }
    });
    for (i, o) in overs.iter().enumerate() {
        eprintln!(
            "Hamlib Fake It, first write-back refused, over {}: {o:?}",
            i + 1
        );
    }
    assert_eq!(
        vfos.lock().unwrap().refuse_f,
        0,
        "premise: the write-back was refused"
    );
    assert_eq!(overs[0].unkey, ["T 0"]);
    assert_eq!(
        overs[0].rx,
        ["F 14074000", "F 14074000"],
        "refused, and sent again"
    );
    assert_eq!(overs[0].rx_ms, [100.0, 120.0]);
    for (i, o) in overs.iter().enumerate() {
        assert_eq!(o.dial, FT8_DIAL, "over {}: the dial", i + 1);
        assert_eq!(o.key, ["F 14073500", "T 1"], "over {}: the TX dial", i + 1);
        assert_eq!(o.rx_dials, [FT8_DIAL], "over {}", i + 1);
    }
    assert_eq!(b.dial(), FT8_DIAL);
}

/// Through Hamlib, on a radio that refuses every Fake It write-back (a dial write in the moment
/// after the unkey, all three of the dial's tries): each over's write-back goes out three times,
/// 100, 120 and 140 ms after the unkey, then the CAT status says the radio did not go back, and
/// the TX dial is still never taken for the dial, though every dial read finds the radio on it.
/// So every over keys the same TX dial from the channel. This station used to walk one step every
/// over: the TX dial and the dial went 500 Hz lower each cycle at 1441 Hz.
#[test]
fn through_hamlib_a_radio_that_refuses_every_write_back_gets_three_tries_and_never_walks() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    b.radio.vfos.lock().unwrap().refuse_f_after_unkey = 3;
    let overs = b.overs(3);
    for (i, o) in overs.iter().enumerate() {
        eprintln!(
            "Hamlib Fake It, every write-back refused, over {}: {o:?}",
            i + 1
        );
    }
    for (i, o) in overs.iter().enumerate() {
        let what = format!("over {}", i + 1);
        assert_eq!(o.dial, FT8_DIAL, "{what}: the dial");
        assert_eq!(o.key, ["F 14073500", "T 1"], "{what}: the TX dial");
        assert_eq!(o.unkey, ["T 0"], "{what}");
        assert_eq!(
            o.rx, ["F 14074000"; 3],
            "{what}: the write-back's three tries"
        );
        assert_eq!(o.rx_ms, [100.0, 120.0, 140.0], "{what}");
        assert_eq!(o.rx_dials, [FT8_DIAL], "{what}: never taken for a QSY");
    }
    assert!(
        b.radio.vfos.lock().unwrap().reads_off_the_channel > 0,
        "premise: the dial reads found the radio on the TX dial"
    );
    assert_eq!(b.dial(), FT8_DIAL);
    assert_eq!(
        b.engine.lock().unwrap().snapshot().radio.cat_detail,
        "Fake It split: the radio did not go back to 14.0740 MHz after the over (refused by the \
         rig, 3 tries); it may still be on its TX frequency, 14.0735 MHz"
    );
}

/// Through Hamlib, a radio that takes the write-back and then answers one dial read with the TX
/// dial it left (a read-back that lags the QSY): that read is not the operator's QSY. It used to be
/// taken for the dial until the next read 180 ms later put it back.
#[test]
fn through_hamlib_a_read_of_the_tx_dial_after_the_write_back_is_not_taken_for_a_qsy() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    b.radio.vfos.lock().unwrap().lag_after_unkey = 1;
    let overs = b.overs(3);
    for (i, o) in overs.iter().enumerate() {
        eprintln!("Hamlib Fake It, one read lags, over {}: {o:?}", i + 1);
    }
    let v = b.radio.vfos.lock().unwrap();
    assert_eq!(
        (v.lag_after_unkey, v.reads_off_the_channel),
        (0, 1),
        "premise: one read answered the TX dial"
    );
    drop(v);
    for (i, o) in overs.iter().enumerate() {
        assert_eq!(o.dial, FT8_DIAL, "over {}: the dial", i + 1);
        assert_eq!(o.key, ["F 14073500", "T 1"], "over {}: the TX dial", i + 1);
        assert_eq!(o.rx, ["F 14074000"], "over {}", i + 1);
        assert_eq!(
            o.rx_dials,
            [FT8_DIAL],
            "over {}: never taken for a QSY",
            i + 1
        );
    }
    assert_eq!(b.dial(), FT8_DIAL);
}

/// ⚠️ POSITIVE CONTROL: the operator's knob is still followed. The radio takes the first over's
/// write-back, then the operator turns VFO A to 14.076 while it receives. That read is not the TX
/// dial, so it is the operator's QSY, and the next overs key from 14.076.
#[test]
fn through_hamlib_a_knob_move_while_receiving_is_still_followed() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    b.radio.vfos.lock().unwrap().knob_after_unkey = Some(14_076_000);
    let overs = b.overs(3);
    for (i, o) in overs.iter().enumerate() {
        eprintln!("Hamlib Fake It, knob to 14.076, over {}: {o:?}", i + 1);
    }
    assert_eq!(
        b.radio.vfos.lock().unwrap().knob_after_unkey,
        None,
        "premise: the knob moved"
    );
    assert_eq!(overs[0].rx, ["F 14074000"]);
    assert_eq!(
        overs[0].rx_dials,
        [FT8_DIAL, 14_076_000],
        "the knob's dial is the dial"
    );
    for (i, o) in overs.iter().enumerate().skip(1) {
        assert_eq!(o.dial, 14_076_000, "over {}: the dial", i + 1);
        assert_eq!(o.key, ["F 14075500", "T 1"], "over {}: the TX dial", i + 1);
        assert_eq!(o.rx, ["F 14076000"], "over {}", i + 1);
        assert_eq!(o.rx_dials, [14_076_000], "over {}", i + 1);
    }
    assert_eq!(b.dial(), 14_076_000);
}

/// Stop TX during a Fake It over, then Call CQ again at once with the TX offset moved inside
/// 1500–2000 Hz, so the engine plans no shift and the new over keys in the same period (the snappy
/// first over): the radio goes back on the RX dial before that over keys, so it goes out from the
/// dial and not from the stopped over's TX dial. The write-back used to go out on the unkey's own
/// tick, ahead of any key; it now waits 100 ms after the unkey, and a key inside that wait sends it
/// first.
#[test]
fn through_hamlib_an_over_keyed_inside_the_write_back_wait_keys_from_the_rx_dial() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    let engine = b.engine.clone();
    // On the first over's key tick: Stop TX, the offset into the window, Call CQ.
    let overs = b.overs_with(1, |_| {
        let mut e = engine.lock().unwrap();
        e.halt_tx();
        e.set_tx_offset(1700.0);
        e.start_cq(None).expect("Call CQ again");
    });
    eprintln!("Hamlib Fake It, stopped and keyed again: {overs:?}");
    let writes: Vec<String> = b
        .radio
        .sent()
        .into_iter()
        .filter(|l| !l.ends_with('?'))
        .collect();
    let from = writes
        .iter()
        .position(|l| l == "F 14073500")
        .expect("the first over's TX dial");
    assert_eq!(
        writes[from..(from + 5).min(writes.len())],
        ["F 14073500", "T 1", "T 0", "F 14074000", "T 1"],
        "the stopped over, the write-back, then the new over from the RX dial: {writes:?}"
    );
    assert_eq!(b.dial(), FT8_DIAL);
}

/// A snappy first over started 3 s into its period (Stop TX before the period, Call CQ 3 s into
/// it) moves the dial like any other, and its write-back goes out 100 ms after its unkey. The loop
/// trims its head and its trailing silence, so it ends well before the period's boundary.
#[test]
fn through_hamlib_a_late_snappy_over_is_written_back_100_ms_after_its_unkey() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    let (engine, slot) = (b.engine.clone(), b.slot);
    // Stop TX before the even period, so its boundary keys nothing; Call CQ 3 s into it.
    let overs = b.overs_hooked(
        2,
        |_| {},
        |t, _| {
            if t == slot - 100.0 {
                engine.lock().unwrap().halt_tx();
            } else if t == slot + 3_000.0 {
                engine.lock().unwrap().start_cq(None).expect("Call CQ");
            }
        },
    );
    for (i, o) in overs.iter().enumerate() {
        eprintln!("Hamlib Fake It, late first over, over {}: {o:?}", i + 1);
    }
    assert_eq!(
        overs[0].key_ms, 3_000.0,
        "premise: the first over keyed 3 s into its period"
    );
    assert_eq!(
        overs[0].key,
        ["M PKTUSB -1", "F 14073500", "T 1"],
        "premise: the late over, after the mode Call CQ asked for"
    );
    eprintln!("late over unkeyed {} ms into its period", overs[0].unkey_ms);
    assert_eq!(overs[0].unkey, ["T 0"]);
    assert_eq!(overs[0].rx, ["F 14074000"]);
    assert_eq!(
        overs[0].rx_ms,
        [100.0],
        "the write-back, 100 ms after the unkey"
    );
    assert_eq!(overs[1].key, ["F 14073500", "T 1"]);
    assert_eq!(b.dial(), FT8_DIAL);
}

/// The operator retunes during a Fake It over (a band-plan pick of 14.076): the write-back after
/// it would put the old RX dial back over that, so it is dropped, and the new dial alone goes out
/// once the over ends.
#[test]
fn through_hamlib_a_retune_during_the_over_is_not_undone_by_the_write_back() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    let engine = b.engine.clone();
    let overs = b.overs_with(1, |_| {
        engine.lock().unwrap().set_frequency(14.076, "20m", "USB");
    });
    eprintln!("Hamlib Fake It, retuned during the over: {overs:?}");
    let dial_writes: Vec<&str> = overs[0]
        .rx
        .iter()
        .filter(|l| l.starts_with("F "))
        .map(String::as_str)
        .collect();
    assert_eq!(overs[0].unkey, ["T 0"]);
    assert_eq!(
        dial_writes,
        ["F 14076000"],
        "the new dial, and not the old one written back"
    );
    assert_eq!(b.dial(), 14_076_000);
}

/// The same Stop TX and Call CQ, on a radio that refuses the first dial write after every unkey:
/// the write-back sent ahead of the new over is refused, the new over keys anyway, and the next try
/// waits for that over's unkey and then 100 ms, like the first. Three tries in all.
#[test]
fn through_hamlib_a_write_back_refused_ahead_of_a_key_waits_for_the_next_unkey() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
    b.radio.vfos.lock().unwrap().refuse_f_after_unkey = 1;
    let engine = b.engine.clone();
    let overs = b.overs_with(1, |_| {
        let mut e = engine.lock().unwrap();
        e.halt_tx();
        e.set_tx_offset(1700.0);
        e.start_cq(None).expect("Call CQ again");
    });
    eprintln!("Hamlib Fake It, refused ahead of the new over: {overs:?}");
    let writes: Vec<String> = b
        .radio
        .sent()
        .into_iter()
        .filter(|l| !l.ends_with('?'))
        .collect();
    let from = writes
        .iter()
        .position(|l| l == "F 14073500")
        .expect("the first over's TX dial");
    let tries = writes[from..]
        .iter()
        .filter(|l| l.as_str() == "F 14074000")
        .count();
    assert_eq!(tries, 3, "the write-back's three tries: {writes:?}");
    assert_eq!(
        overs[0].unkey,
        ["T 0"],
        "the new over's unkey, alone on its tick"
    );
    // The mode Call CQ asked for, held while the over was on the air; then the write-back,
    // refused and taken.
    assert_eq!(overs[0].rx, ["M PKTUSB -1", "F 14074000", "F 14074000"]);
    assert_eq!(overs[0].rx_ms, [20.0, 100.0, 120.0]);
    assert_eq!(b.dial(), FT8_DIAL);
}

/// A write-back still waiting when this station's period begins goes out ahead of that period's
/// key, so an over the engine does not shift (here the TX offset is 1700 Hz) goes out from the RX
/// dial. The wait is set up as a carrier let go 40 ms before the period leaves it: the write-back
/// due 100 ms later, the loop's own teardown starting the clock.
#[test]
fn through_hamlib_a_write_back_waiting_at_our_period_goes_ahead_of_its_key() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1700.0, None);
    let slot = b.slot;
    let overs = b.overs_hooked(
        1,
        |_| {},
        |t, st| {
            if t == slot - 40.0 {
                st.fake_it_restore = Some(FT8_DIAL);
            }
        },
    );
    eprintln!("Hamlib Fake It, write-back waiting at our period: {overs:?}");
    assert_eq!(overs[0].key_ms, 0.0, "premise: the over our period keys");
    assert_eq!(
        overs[0].key,
        ["F 14074000", "T 1"],
        "the write-back, then the unshifted over's key"
    );
    assert_eq!(b.dial(), FT8_DIAL);
}

/// The same wait set up 40 ms before the other station's period: no over keys at that boundary,
/// so the write-back keeps its 100 ms and goes out 15.06 s into this station's period.
#[test]
fn through_hamlib_a_write_back_waiting_at_their_period_keeps_its_100_ms() {
    let mut b = hamlib_bench(SplitMode::FakeIt, 1700.0, None);
    let slot = b.slot;
    let overs = b.overs_hooked(
        1,
        |_| {},
        |t, st| {
            if t == slot + 14_960.0 {
                st.fake_it_restore = Some(FT8_DIAL);
            }
        },
    );
    eprintln!("Hamlib Fake It, write-back waiting at their period: {overs:?}");
    assert_eq!(overs[0].key, ["T 1"], "premise: an unshifted over");
    assert_eq!(overs[0].rx, ["F 14074000"]);
    assert_eq!(
        overs[0].unkey_ms + overs[0].rx_ms[0],
        15_060.0,
        "the write-back, 100 ms after the wait began"
    );
    assert_eq!(b.dial(), FT8_DIAL);
}

// ── Rig split held between overs, as WSJT-X holds it ─────────────────────────────────────────
// WSJT-X turns split on once (`Transceiver/HamlibTransceiver.cpp:965-987`, the first
// `rig_set_split_vfo`) and writes only the TX frequency at every key after it
// (`TransceiverBase.cpp:160-171`, "or about to tx split"); `setXIT` keeps a TX frequency set while
// Split Operation is on (`widgets/mainwindow.cpp:12378-12387`), so nothing turns split off between
// overs. Nexus holds it the same way and lets go only when Split Operation is changed, the band or
// the radio changes, TX is turned off, or Nexus stops.

impl<R: Radio> Bench<R> {
    /// Step `n` ticks with no over recorded, returning every write the radio got.
    fn ticks(&mut self, n: usize) -> Vec<String> {
        let sinks = Sinks {
            wsjtx: None,
            psk: None,
        };
        let mut ra = mock_reopen_audio();
        let mut rr =
            move |_t: &Transport, _coexist: bool| (Rig::vox(), None, CatProbe::status(None, ""));
        let mut station = StationSinks::new();
        let before = self.radio.sent().len();
        for _ in 0..n {
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    self.t,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
            self.t += 20.0;
        }
        self.radio.sent()[before..]
            .iter()
            .filter(|l| !l.ends_with('?'))
            .cloned()
            .collect()
    }
}

/// Through Hamlib, Split Operation = Rig, three overs of a CQ run: `S 1 VFOB` last before every
/// over, as WSJT-X writes it, and never split off between them; split on, the TX dial and its mode
/// go at connect, while receiving, and the overs, nothing changed, write neither; nothing is written at
/// an unkey or while receiving, and the radio is still in split, VFO B on the TX dial.
#[test]
fn through_hamlib_rig_split_is_put_on_before_every_over_and_held_across_overs() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let overs = b.overs(3);
    for (i, o) in overs.iter().enumerate() {
        eprintln!("Hamlib Rig held, over {}: {o:?}", i + 1);
    }
    let writes = |p: &str| -> usize {
        overs
            .iter()
            .map(|o| o.key.iter().chain(&o.unkey).chain(&o.rx))
            .map(|w| w.filter(|l| l.starts_with(p)).count())
            .sum()
    };
    assert_eq!(writes("S 1"), 3, "split on before each of three overs");
    assert_eq!(writes("S 0"), 0, "split off between overs");
    assert_split_preset_at_connect(&b, &overs[0], "I 14073500", "the first over");
    for (i, o) in overs.iter().enumerate() {
        assert_eq!(o.key, ["S 1 VFOB", "T 1"], "over {}", i + 1);
        assert_eq!(o.unkey, ["T 0"], "over {}", i + 1);
        assert_eq!(o.rx, Vec::<String>::new(), "over {}", i + 1);
    }
    let v = b.radio.vfos.lock().unwrap();
    assert_eq!((v.split, v.b), (true, 14_073_500), "held in split");
}

/// What lets go of a held Rig split, each on its own: the band changing, Split Operation changed.
/// A mode Split Operation has no shift for keeps it, every over there writing VFO B on the dial.
/// Each that lets go sends `S 0 VFOA` (no split of the radio's own to
/// put back) while the station receives, before anything keys. TX turned off is not one of them,
/// as in WSJT-X, which keeps split on while it only monitors
/// (`widgets/mainwindow.cpp:12378-12387`): nothing is written and the radio stays in split. The
/// control: nothing changes, nothing written.
#[test]
fn through_hamlib_a_held_rig_split_is_let_go_when_the_band_or_split_mode_changes_not_tx_off() {
    type Change = fn(&mut Engine);
    let cases: [(&str, Option<Change>, bool); 5] = [
        (
            // TX turned on again after the band change's own halt: the band alone lets go.
            "the band changes",
            Some(|e| {
                e.set_frequency(7.074, "40m", "USB");
                e.set_tx_enabled(true);
            }),
            true,
        ),
        (
            "Split Operation is set to None",
            Some(|e| {
                let mut s = e.settings().clone();
                s.split_mode = SplitMode::None;
                e.apply_settings(s);
            }),
            true,
        ),
        (
            // Held: every over there writes VFO B on the RX dial before its key (XIT 0).
            "a mode Split Operation has no shift for: held",
            Some(|e| e.set_tier(Tier::TempoFast)),
            false,
        ),
        (
            "TX is turned off: held",
            Some(|e| e.set_tx_enabled(false)),
            false,
        ),
        ("control: nothing changes", None, false),
    ];
    for (what, change, lets_go) in cases {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let _ = b.overs(1);
        assert!(b.radio.vfos.lock().unwrap().split, "{what}: premise, held");
        // The last ticks of the receive period after the over, before the next own boundary.
        if let Some(change) = change {
            change(&mut b.engine.lock().unwrap());
        }
        let writes = b.ticks(3);
        let sent: Vec<&str> = writes
            .iter()
            .map(String::as_str)
            .filter(|l| l.starts_with(['S', 'T']))
            .collect();
        match lets_go {
            true => {
                assert_eq!(sent, ["S 0 VFOA"], "{what}: wire {writes:?}");
                assert!(
                    !b.radio.vfos.lock().unwrap().split,
                    "{what}: still in split"
                );
            }
            false => {
                assert_eq!(sent, Vec::<&str>::new(), "{what}: wire {writes:?}");
                assert!(b.radio.vfos.lock().unwrap().split, "{what}: let go");
            }
        }
    }
}

/// A held Rig split and an over whose TX offset needs no shift (1500-1999 Hz): the TX dial is the
/// RX dial, written before the key as WSJT-X writes `XIT` 0's TX frequency, never left on the last
/// shifted dial VFO B still holds. The mode, unchanged and already confirmed, is not written.
#[test]
fn through_hamlib_a_held_split_writes_the_rx_dial_for_an_over_with_no_shift() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let engine = b.engine.clone();
    // Moved while the second over is on the air, for the third.
    let overs = b.overs_with(3, |i| {
        if i == 1 {
            engine.lock().unwrap().set_tx_offset(1700.0);
        }
    });
    assert_eq!(overs[1].key, ["S 1 VFOB", "T 1"], "premise: held");
    assert_eq!(
        overs[2].key,
        ["I 14074000", "S 1 VFOB", "T 1"],
        "the TX dial back on the RX dial before the key"
    );
}

/// The radio changing lets go of a held Rig split through the outgoing link before it goes: a
/// saved CAT change rebuilds the link, and the old radio gets the unkey and then `S 0 VFOA`.
#[test]
fn through_hamlib_a_held_rig_split_is_let_go_when_the_radio_changes() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    assert!(b.radio.vfos.lock().unwrap().split, "premise: held");
    {
        let mut e = b.engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.rig_model = 1035;
        e.apply_settings(s);
    }
    let writes = b.ticks(1);
    assert_eq!(
        writes,
        ["T 0", "S 0 VFOA"],
        "the old radio, before the link goes"
    );
    assert!(!b.radio.vfos.lock().unwrap().split, "left in split");
    assert!(!b.rig.tx_split_held, "the new link believes split is on");
}

/// A split release the radio does not take is still owed. Split Operation set to None after a held
/// Rig split, the radio refusing `S 0` (`RPRT -9`): nothing keys while it is owed, even at the next
/// own boundary with TX on (the over is refused with the split reason and TX halts); the
/// receive-time split read, which now finds the radio in split, never takes that for the
/// operator's own split; and once the radio takes `S 0` again, a retry at a quiet point lets go.
#[test]
fn through_hamlib_a_refused_split_release_is_retried_at_quiet_points_and_nothing_keys_meanwhile() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    assert!(b.radio.vfos.lock().unwrap().split, "premise: held");
    b.radio.vfos.lock().unwrap().refuse_split_off = true;
    let_go_by_split_none(&mut b);
    let first = b.ticks(3);
    assert_eq!(first, ["S 0 VFOA"], "premise: the release, refused");
    assert!(
        b.rig.split_release_pending,
        "the refused release is not owed"
    );
    // The next own boundary, TX still on: the over is refused, never keyed.
    b.engine.lock().unwrap().set_tx_enabled(true);
    let across = b.ticks(20);
    assert!(
        !across.iter().any(|l| l == "T 1"),
        "keyed while the release is owed: {across:?}"
    );
    {
        let e = b.engine.lock().unwrap();
        assert!(!e.tx_enabled(), "TX still on after the refused over");
        let refused = e
            .snapshot()
            .radio
            .slot_key_refused
            .expect("nothing says why the over was not sent");
        assert!(refused.split_failed, "not told as the split: {refused:?}");
    }
    // Several seconds of receiving: heavy polls and their split reads run, the release is sent
    // again (refused) at most every 2 s, and the radio's split is never taken for the operator's.
    let quiet = b.ticks(300);
    let retries = quiet.iter().filter(|l| *l == "S 0 VFOA").count();
    assert!((1..=4).contains(&retries), "retries in 6 s: {quiet:?}");
    assert!(!quiet.iter().any(|l| l == "T 1"), "keyed: {quiet:?}");
    assert!(
        !matches!(b.state.rig_split_restore, Some((true, _, _))),
        "Nexus's own split taken for the operator's: {:?}",
        b.state.rig_split_restore
    );
    // The radio takes it now: the next retry at a quiet point lets go.
    b.radio.vfos.lock().unwrap().refuse_split_off = false;
    let _ = b.ticks(150);
    assert!(!b.radio.vfos.lock().unwrap().split, "still in split");
    assert!(!b.rig.split_release_pending, "still owed");
}

// ── Keys that are not slot overs, with Rig split held ────────────────────────────────────────
//
// Split Operation = Rig holds split between overs, VFO B on the last over's TX dial (the RX dial
// plus a 500 Hz step). A tune, a CW word (the CW ID after 73 is one, queued by `send_cw` exactly
// as below), the operator's PTT, an APRS beacon and the radio's ATU tune-up are not slot overs:
// nothing wrote VFO B for them, so they keyed out of it at the shifted dial, a frequency the
// licence gate never judged (it judges them from the RX dial). WSJT-X writes the TX frequency
// before every key with split on, XIT 0's being the RX dial; before such a key Nexus puts VFO B
// back on the RX dial, or lets go of a hold that has ended.

/// The split, TX dial and PTT writes in `writes`, the rest left out.
fn split_and_keys(writes: &[String]) -> Vec<&str> {
    writes
        .iter()
        .map(String::as_str)
        .filter(|l| l.starts_with(['S', 'I', 'T']))
        .collect()
}

/// The 20 m dial Nexus's first over put a 500 Hz shift under, and VFO B's TX dial for it.
const SHIFTED_TX_DIAL: u64 = 14_073_500;

/// ⛔ A tune with Rig split held after a shifted over keys only once VFO B is back on the RX dial,
/// written just before the key (`I` at the dial, then the key). Split stays on, as WSJT-X holds it.
#[test]
fn a_tune_with_rig_split_held_keys_with_vfo_b_back_on_the_rx_dial() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    assert_eq!(
        b.radio.vfos.lock().unwrap().b,
        SHIFTED_TX_DIAL,
        "premise: VFO B on the over's TX dial"
    );
    b.engine.lock().unwrap().set_tune(true);
    let writes = b.ticks(3);
    let sent = split_and_keys(&writes);
    assert_eq!(sent.len(), 2, "wire {writes:?}");
    assert_eq!(
        sent[0], "I 14074000",
        "VFO B not put back before the key: {writes:?}"
    );
    assert!(is_key(sent[1]), "the tune did not key: {writes:?}");
    let v = b.radio.vfos.lock().unwrap();
    assert_eq!(
        (v.split, v.b),
        (true, FT8_DIAL),
        "split held, VFO B on the dial"
    );
}

/// ⛔ A CW word in the Digital section (what the CW ID after 73 sends, through `send_cw`) with Rig
/// split held: VFO B back on the RX dial before ANY keyer has it. The soundcard keyer's PTT comes
/// after the `I`; the radio's own keyer (CAT) is handed the word (`b`) only after it.
#[test]
fn a_cw_word_with_rig_split_held_keys_with_vfo_b_back_on_the_rx_dial() {
    use tempo_app::settings::CwKeyerBackend;
    for keyer in [CwKeyerBackend::Soundcard, CwKeyerBackend::Cat] {
        let engine = cq_engine(SplitMode::Rig, 1441.0, |s| s.cw_keyer = keyer);
        let mut b = hamlib_bench_on(engine, FT8_DIAL, None);
        let _ = b.overs(1);
        assert_eq!(
            b.radio.vfos.lock().unwrap().b,
            SHIFTED_TX_DIAL,
            "{keyer:?}: premise"
        );
        let lines_before = b.radio.peer.lines.lock().unwrap().len();
        {
            let mut e = b.engine.lock().unwrap();
            let mycall = e.settings().mycall.clone();
            e.send_cw(&mycall);
        }
        let writes = b.ticks(3);
        let raw: Vec<String> = b.radio.peer.lines.lock().unwrap()[lines_before..].to_vec();
        let vfo_b = raw.iter().position(|l| l == "I 14074000");
        let keyed = raw
            .iter()
            .position(|l| is_key(l) || l.starts_with("b "))
            .unwrap_or_else(|| panic!("{keyer:?}: the word was not keyed: {raw:?}"));
        assert!(
            vfo_b.is_some_and(|i| i < keyed),
            "{keyer:?}: VFO B not put back before the key: {raw:?}"
        );
        assert_eq!(
            b.radio.vfos.lock().unwrap().b,
            FT8_DIAL,
            "{keyer:?}: VFO B left on the shifted dial: {writes:?}"
        );
    }
}

/// ⛔ The operator's PTT (a Remote's too: the same latch) between two overs with Rig split held:
/// VFO B back on the RX dial before the key. And the slot overs are as they were: split is never
/// let go between them, and the next over writes its own TX dial again before its key.
#[test]
fn a_ptt_between_held_split_overs_keys_on_the_rx_dial_and_the_next_over_rewrites_its_tx_dial() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let engine = b.engine.clone();
    let slot = b.slot;
    // Two seconds into the receive period after the first over, held for two.
    let overs = b.overs_hooked(
        3,
        |_| {},
        move |t, _| {
            let mut e = engine.lock().unwrap();
            if (slot + 17_000.0..slot + 17_020.0).contains(&t) {
                e.set_ptt(true);
            }
            if (slot + 19_000.0..slot + 19_020.0).contains(&t) {
                e.set_ptt(false);
            }
        },
    );
    for (i, o) in overs.iter().enumerate() {
        eprintln!("PTT between held overs, key {}: {o:?}", i + 1);
    }
    assert_split_preset_at_connect(&b, &overs[0], "I 14073500", "premise: the first over");
    let ptt = split_and_keys(&overs[1].key);
    assert_eq!(ptt.len(), 2, "the PTT's key: {:?}", overs[1].key);
    assert_eq!(ptt[0], "I 14074000", "VFO B not put back before the PTT");
    assert!(is_key(ptt[1]), "the PTT did not key: {:?}", overs[1].key);
    assert_eq!(
        overs[2].key,
        ["I 14073500", "S 1 VFOB", "T 1"],
        "the next over's TX dial written again before its key"
    );
    let let_go = overs
        .iter()
        .flat_map(|o| o.key.iter().chain(&o.unkey).chain(&o.rx))
        .filter(|l| l.starts_with("S 0"))
        .count();
    assert_eq!(let_go, 0, "split let go between overs");
    let v = b.radio.vfos.lock().unwrap();
    assert_eq!(
        (v.split, v.b),
        (true, SHIFTED_TX_DIAL),
        "held, on the TX dial"
    );
}

/// A CQ by a General on 20 m FT8, the dial 200 Hz below the bottom of the class's data privileges
/// (14.025 MHz) and the TX offset 200 Hz: the gate judges the over at 14.0250 MHz and allows it.
fn general_cq_near_the_edge(mhz: f64) -> Arc<Mutex<Engine>> {
    let engine = cq_engine(SplitMode::Rig, 200.0, |_| {});
    {
        let mut e = engine.lock().unwrap();
        assert!(e.set_license_class("general"), "premise: the class");
        e.set_frequency(mhz, "20m", "USB");
        e.set_tx_offset(200.0);
        e.start_cq(None).expect("Call CQ");
        let _ = e.take_immediate_tx();
    }
    engine
}

/// Whether a General may transmit data on `hz` (a single frequency, judged as a span of 1 Hz).
fn general_may_send_data_on(hz: u64) -> bool {
    use tempo_app::settings::{LicenseClass, OperatingMode};
    let mhz = hz as f64 / 1e6;
    tempo_app::privileges::tx_span_allowed(
        LicenseClass::General,
        mhz,
        mhz + 1e-6,
        OperatingMode::Digital,
    )
}

/// ⛔ THE LICENCE EDGE. The over's 200 Hz offset is shifted 1500 Hz down (audio at 1700 Hz, VFO B
/// at 14.0233 MHz). A tune after it, its tone at 1500 Hz, went out of VFO B there at 14.0248 MHz:
/// below the General's edge, where the gate (which judged 14.0250) never looked. With VFO B back
/// on the dial it goes out at 14.0263 MHz, inside, where the station's no-split tune goes.
///
/// The control: the dial moved 200 Hz down, the gate judges 14.0249 MHz, outside the class, and the
/// tune is refused before anything is written or keyed.
#[test]
fn a_tune_near_the_band_edge_goes_out_inside_the_privileges_the_gate_judged() {
    let mut b = hamlib_bench_on(general_cq_near_the_edge(14.0248), 14_024_800, None);
    let overs = b.overs(1);
    assert_split_preset_at_connect(
        &b,
        &overs[0],
        "I 14023300",
        "premise: the over's TX dial 1500 Hz down",
    );
    assert!(
        b.engine.lock().unwrap().tx_allowed(),
        "premise: the gate allows the dial"
    );
    b.engine.lock().unwrap().set_tune(true);
    let writes = b.ticks(3);
    assert!(
        split_and_keys(&writes).iter().any(|l| is_key(l)),
        "premise: the tune keyed: {writes:?}"
    );
    let tune_rf = b.radio.vfos.lock().unwrap().b + TUNE_FREQ_HZ as u64;
    assert_eq!(tune_rf, 14_026_300, "the tune's carrier: {writes:?}");
    assert!(
        general_may_send_data_on(tune_rf),
        "the tune went out outside the privileges at {tune_rf} Hz"
    );
    assert!(
        !general_may_send_data_on(SHIFTED_TX_DIAL_NEAR_EDGE + TUNE_FREQ_HZ as u64),
        "premise: on the shifted VFO B the tune was outside"
    );

    // The control.
    let mut c = hamlib_bench_on(general_cq_near_the_edge(14.0249), 14_024_900, None);
    let _ = c.overs(1);
    {
        let mut e = c.engine.lock().unwrap();
        e.set_frequency(14.0247, "20m", "USB");
        e.set_tx_enabled(true);
        assert!(!e.tx_allowed(), "premise: the gate refuses the moved dial");
        e.set_tune(true);
        assert!(!e.tuning(), "a tune armed outside the privileges");
    }
    let writes = c.ticks(5);
    assert!(
        !writes.iter().any(|l| is_key(l) || l.starts_with("I ")),
        "keyed or VFO B written outside the privileges: {writes:?}"
    );
}

/// VFO B's TX dial for the over at 14.0248 MHz with its 200 Hz offset shifted 1500 Hz down.
const SHIFTED_TX_DIAL_NEAR_EDGE: u64 = 14_023_300;

/// ⛔ FAIL CLOSED. VFO B's write for a tune the radio refuses keys nothing: the tune ends, its line
/// says why, and VFO B is where it was. A write the radio confirms slowly (650 ms) keys after its
/// answer, never before, as WSJT-X keys once its writes are done; so does a quick one (100 ms).
#[test]
fn a_tune_whose_vfo_b_write_is_refused_keys_nothing_and_a_slow_one_keys_after_it() {
    type Radio = fn(&mut Vfos);
    let cases: [(&str, Radio, bool); 3] = [
        ("refused", |v| v.refuse_i = true, false),
        ("answered in 650 ms", |v| v.i_delay_ms = 650, true),
        ("answered in 100 ms", |v| v.i_delay_ms = 100, true),
    ];
    for (what, radio, keys) in cases {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let _ = b.overs(1);
        radio(&mut b.radio.vfos.lock().unwrap());
        b.engine.lock().unwrap().set_tune(true);
        let writes = b.ticks(5);
        let sent = split_and_keys(&writes);
        assert_eq!(sent.first(), Some(&"I 14074000"), "{what}: wire {writes:?}");
        assert_eq!(
            sent.iter().any(|l| is_key(l)),
            keys,
            "{what}: keyed: {writes:?}"
        );
        let e = b.engine.lock().unwrap();
        assert_eq!(e.tuning(), keys, "{what}: the tune's state");
        if !keys {
            let line = e.snapshot().radio.audio_error;
            assert!(
                line.as_deref()
                    .is_some_and(|w| w.contains("Split Operation")),
                "{what}: nothing says why: {line:?}"
            );
        }
    }
}

/// ⛔ An APRS beacon, the radio's ATU tune-up and a program's voice memory from the Digital section
/// with Rig split held: the beacon's key, the tune-up's `U TUNER` and the `\send_voice_mem` (the
/// radio keys itself for both) come only after VFO B is back on the RX dial.
#[test]
fn an_aprs_beacon_a_tune_up_and_a_voice_memory_with_rig_split_held_go_out_with_vfo_b_on_the_rx_dial(
) {
    type Press = fn(&mut Engine);
    type Keys = fn(&str) -> bool;
    // What is pressed, how, what its key looks like on the wire, and how many keys the run sees
    // (the beacon's PTT is one; the tune-up is the radio's own and keys no PTT).
    let cases: [(&str, Press, Keys, usize); 3] = [
        (
            "APRS beacon",
            |e| {
                e.aprs_beacon(41.88, -87.63, '/', '>', "split", &[])
                    .expect("the beacon is queued");
            },
            is_key,
            3,
        ),
        (
            "ATU tune-up",
            |e| {
                // A radio whose tuner is in line and whose CAT can start a tune-up.
                e.observe_rig_tuner(Some(true), true);
                e.atu_tune().expect("the press is taken");
            },
            |l| l.starts_with("U TUNER "),
            2,
        ),
        (
            "voice memory",
            |e| assert!(e.request_voice_mem(1), "the request is taken"),
            |l| l.starts_with("\\send_voice_mem"),
            2,
        ),
    ];
    for (what, press, keys, n) in cases {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let engine = b.engine.clone();
        let lines = b.radio.peer.lines.clone();
        let pressed_at = Arc::new(Mutex::new(None));
        let at = pressed_at.clone();
        let slot = b.slot;
        // Two seconds into the receive period after the first over.
        let _ = b.overs_hooked(
            n,
            |_| {},
            move |t, _| {
                if (slot + 17_000.0..slot + 17_020.0).contains(&t) {
                    *at.lock().unwrap() = Some(lines.lock().unwrap().len());
                    press(&mut engine.lock().unwrap());
                }
            },
        );
        let from = pressed_at.lock().unwrap().expect("premise: pressed");
        let raw: Vec<String> = b.radio.peer.lines.lock().unwrap()[from..].to_vec();
        let keyed = raw
            .iter()
            .position(|l| keys(l))
            .unwrap_or_else(|| panic!("{what}: nothing keyed: {raw:?}"));
        assert!(
            raw[..keyed].iter().any(|l| l == "I 14074000"),
            "{what}: VFO B not put back before the key: {raw:?}"
        );
    }
}

/// ⛔ A PTT press whose VFO B write the radio refuses keys nothing, and, as any key the radio
/// refused, is not tried again while it is held: one `I`, no key, then only the release's `T 0`,
/// even with the radio taking the write again meanwhile. Let go and pressed again, it keys, VFO B
/// on the dial first. The next over is as it always was.
#[test]
fn a_ptt_press_refused_for_the_split_is_not_tried_again_while_it_is_held() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let engine = b.engine.clone();
    let vfos = b.radio.vfos.clone();
    let slot = b.slot;
    // In the receive period after the first over: pressed with the write refused, the radio taking
    // it again a moment later, let go; then pressed again and let go.
    let overs = b.overs_hooked(
        3,
        |_| {},
        move |t, _| {
            let at = |ms: f64| (slot + ms..slot + ms + 20.0).contains(&t);
            let mut e = engine.lock().unwrap();
            if at(17_000.0) {
                vfos.lock().unwrap().refuse_i = true;
                e.set_ptt(true);
            }
            if at(17_200.0) {
                vfos.lock().unwrap().refuse_i = false;
            }
            if at(18_000.0) {
                e.set_ptt(false);
            }
            if at(18_200.0) {
                e.set_ptt(true);
            }
            if at(19_000.0) {
                e.set_ptt(false);
            }
        },
    );
    for (i, o) in overs.iter().enumerate() {
        eprintln!("refused PTT, key {}: {o:?}", i + 1);
    }
    assert_eq!(
        split_and_keys(&overs[0].rx),
        ["I 14074000", "T 0"],
        "the refused press: one write, no key, then its release"
    );
    let again = split_and_keys(&overs[1].key);
    assert_eq!(again.len(), 2, "pressed again: {:?}", overs[1].key);
    assert_eq!(again[0], "I 14074000", "pressed again: {:?}", overs[1].key);
    assert!(is_key(again[1]), "pressed again: {:?}", overs[1].key);
    // The refused write forgot what the radio had confirmed, so its TX mode goes out again too.
    assert_eq!(
        overs[2].key,
        ["I 14073500", "X PKTUSB -1", "S 1 VFOB", "T 1"],
        "the next over's TX dial written again before its key"
    );
}

/// TX turned off holds the split, as WSJT-X does, so a tune then (the tune is the one key that
/// needs no TX latch) keys as with any held split: VFO B back on the RX dial first, then the key.
/// Split stays on.
#[test]
fn a_tune_after_tx_is_turned_off_keys_with_vfo_b_back_on_the_rx_dial() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    {
        let mut e = b.engine.lock().unwrap();
        e.set_tx_enabled(false);
        e.set_tune(true);
    }
    let writes = b.ticks(3);
    let sent = split_and_keys(&writes);
    assert_eq!(sent.len(), 2, "wire {writes:?}");
    assert_eq!(
        sent[0], "I 14074000",
        "VFO B not back on the RX dial before the key: {writes:?}"
    );
    assert!(is_key(sent[1]), "the tune did not key: {writes:?}");
    assert!(b.radio.vfos.lock().unwrap().split, "split let go");
}

/// What a key that is not a slot over finds on the first tick after the hold ends, before the quiet
/// point lets go of split later in that tick: the operator's PTT (readied at its own site) and an
/// RTTY over (keyed through `key_over`, the one site every such key passes), each pressed on the
/// tick the station leaves the digital screens. The licence is Open, so phone at the FT8 dial is
/// not refused before it reaches the radio loop.
type FirstTickKey = (&'static str, &'static str, fn(&mut Engine));
const FIRST_TICK_KEYS: [FirstTickKey; 2] = [
    ("PTT", "phone", |e| e.set_ptt(true)),
    ("RTTY", "rtty", |e| {
        e.rtty_send_text("CQ").expect("the RTTY over is queued");
    }),
];

/// ⛔ A HOLD THAT HAS ENDED IS LET GO BEFORE THE KEY, IN THE SAME TICK. The station leaves the
/// digital screens with Rig split held and keys at once: `S 0 VFOA` first, then the key, from
/// VFO A. Before the guard covered every key, the RTTY over keyed out of VFO B on the last over's
/// shifted TX dial, and the quiet point let go only after it.
#[test]
fn a_key_on_the_first_tick_after_leaving_digital_lets_go_of_the_split_first() {
    for (what, section, press) in FIRST_TICK_KEYS {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let _ = b.overs(1);
        assert_eq!(
            b.radio.vfos.lock().unwrap().b,
            SHIFTED_TX_DIAL,
            "{what}: premise, VFO B on the over's TX dial"
        );
        {
            let mut e = b.engine.lock().unwrap();
            e.set_license_class("open");
            e.set_operating_mode(section, false);
            assert!(e.tx_enabled(), "{what}: premise, TX on in {section}");
            press(&mut e);
        }
        let writes = b.ticks(3);
        let sent = split_and_keys(&writes);
        assert_eq!(
            sent.first(),
            Some(&"S 0 VFOA"),
            "{what}: split not let go before the key: {writes:?}"
        );
        assert!(
            sent.get(1).is_some_and(|l| is_key(l)),
            "{what}: did not key after the release: {writes:?}"
        );
        assert!(
            !b.radio.vfos.lock().unwrap().split,
            "{what}: still in split"
        );
    }
}

/// ⛔ …AND A RELEASE THE RADIO REFUSES KEYS NOTHING, and keeps refusing every key while it is owed.
/// The same first tick, the radio answering `S 0` with `RPRT -9`: nothing keys, the PTT line names
/// Split Operation, the release is owed. Pressed again while it is owed (released and pressed, or
/// another over queued), still nothing keys. Once the radio takes the release at a quiet point, the
/// next press keys, from VFO A.
#[test]
fn a_key_whose_split_release_the_radio_refuses_keys_nothing_until_the_release_is_taken() {
    for (what, section, press) in FIRST_TICK_KEYS {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let _ = b.overs(1);
        b.radio.vfos.lock().unwrap().refuse_split_off = true;
        {
            let mut e = b.engine.lock().unwrap();
            e.set_license_class("open");
            e.set_operating_mode(section, false);
            press(&mut e);
        }
        let writes = b.ticks(3);
        assert!(
            !writes.iter().any(|l| is_key(l)),
            "{what}: keyed with the release refused: {writes:?}"
        );
        assert_eq!(
            split_and_keys(&writes).first(),
            Some(&"S 0 VFOA"),
            "{what}: premise, the release was sent: {writes:?}"
        );
        assert!(b.rig.split_release_pending, "{what}: premise, owed");
        let line = b.engine.lock().unwrap().snapshot().radio.audio_error;
        assert!(
            line.as_deref()
                .is_some_and(|w| w.contains("Split Operation")),
            "{what}: nothing says why: {line:?}"
        );

        // Owed: pressed again (the PTT let go first), still nothing keys.
        {
            let mut e = b.engine.lock().unwrap();
            e.set_ptt(false);
        }
        let _ = b.ticks(2);
        {
            let mut e = b.engine.lock().unwrap();
            e.set_tx_enabled(true);
            press(&mut e);
        }
        let owed = b.ticks(3);
        assert!(
            !owed.iter().any(|l| is_key(l)),
            "{what}: keyed while the release is owed: {owed:?}"
        );

        // The radio takes it at a quiet point; then a press keys.
        {
            let mut e = b.engine.lock().unwrap();
            e.set_ptt(false);
        }
        b.radio.vfos.lock().unwrap().refuse_split_off = false;
        let _ = b.ticks(150);
        assert!(!b.rig.split_release_pending, "{what}: premise, taken");
        {
            let mut e = b.engine.lock().unwrap();
            e.set_tx_enabled(true);
            press(&mut e);
        }
        let after = b.ticks(3);
        assert!(
            after.iter().any(|l| is_key(l)),
            "CONTROL {what}: the release taken, the press keys: {after:?}"
        );
        assert!(
            !after.iter().any(|l| l.starts_with("I ")),
            "{what}: VFO B written after the release: {after:?}"
        );
    }
}

/// ⛔ A RELEASE STILL OWED REFUSES A TUNE TOO. Split Operation set to None after a held over, the
/// radio refusing `S 0`: the release is owed, split may still be on with VFO B on the shifted TX
/// dial. A tune (the one key that needs no TX latch) keys nothing while it is owed and its line
/// names Split Operation; it used to key out of VFO B. The control: once the radio takes the
/// release, a tune keys from VFO A.
#[test]
fn a_tune_while_a_split_release_is_owed_keys_nothing() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    b.radio.vfos.lock().unwrap().refuse_split_off = true;
    let_go_by_split_none(&mut b);
    let first = b.ticks(3);
    assert_eq!(first, ["S 0 VFOA"], "premise: the release, refused");
    assert!(b.rig.split_release_pending, "premise: owed");
    b.engine.lock().unwrap().set_tune(true);
    let writes = b.ticks(5);
    assert!(
        !writes.iter().any(|l| is_key(l)),
        "a tune keyed while the release is owed: {writes:?}"
    );
    {
        let e = b.engine.lock().unwrap();
        assert!(!e.tuning(), "the refused tune is still asked for");
        let line = e.snapshot().radio.audio_error;
        assert!(
            line.as_deref()
                .is_some_and(|w| w.contains("Split Operation")),
            "nothing says why: {line:?}"
        );
    }
    b.radio.vfos.lock().unwrap().refuse_split_off = false;
    let _ = b.ticks(150);
    assert!(!b.rig.split_release_pending, "premise: taken");
    b.engine.lock().unwrap().set_tune(true);
    let after = b.ticks(3);
    assert!(
        after.iter().any(|l| is_key(l)),
        "CONTROL: the release taken, the tune keys: {after:?}"
    );
}

/// ⛔ A KEY THAT ONLY `key_over` READIES, WITH THE HOLD STANDING: a voice-keyer message in the
/// Digital section (the Engine has no section backstop for it; an Open licence allows it there).
/// VFO B goes back on the RX dial before its key, as for the keys readied at their own site.
#[test]
fn a_voice_keyer_message_with_rig_split_held_keys_with_vfo_b_back_on_the_rx_dial() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    assert_eq!(b.radio.vfos.lock().unwrap().b, SHIFTED_TX_DIAL, "premise");
    {
        let mut e = b.engine.lock().unwrap();
        e.set_license_class("open");
        e.send_voice(vec![0.1; 2_400])
            .expect("the message is queued");
    }
    let writes = b.ticks(3);
    let sent = split_and_keys(&writes);
    assert_eq!(
        sent.first(),
        Some(&"I 14074000"),
        "VFO B not put back before the voice key: {writes:?}"
    );
    assert!(
        sent.get(1).is_some_and(|l| is_key(l)),
        "the message did not key: {writes:?}"
    );
    let v = b.radio.vfos.lock().unwrap();
    assert_eq!(
        (v.split, v.b),
        (true, FT8_DIAL),
        "split held, VFO B on the dial"
    );
    drop(v);

    // VFO B's write refused: the message keys nothing, and the PTT line names Split Operation,
    // not the generic PTT advice the voice keyer's own report would put over it.
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    b.radio.vfos.lock().unwrap().refuse_i = true;
    {
        let mut e = b.engine.lock().unwrap();
        e.set_license_class("open");
        e.send_voice(vec![0.1; 2_400])
            .expect("the message is queued");
    }
    let writes = b.ticks(3);
    assert!(
        !writes.iter().any(|l| is_key(l)),
        "keyed with VFO B's write refused: {writes:?}"
    );
    let line = b.engine.lock().unwrap().snapshot().radio.audio_error;
    assert!(
        line.as_deref()
            .is_some_and(|w| w.contains("Split Operation")),
        "the line does not name the split: {line:?}"
    );
}

/// ⛔ A CW ID INSIDE THE FAKE IT WRITE-BACK'S WAIT GOES OUT FROM THE DIAL. After a Fake It over
/// the write-back waits 100 ms, as WSJT-X waits after PTT off, and the CW ID after 73 lands in
/// exactly that wait. It used to key from VFO A still on the over's TX dial (14.0735 at a 1441 Hz
/// offset): the soundcard keyer's `T 1` and the radio's own keyer's word with no `F` before them,
/// 500 Hz from where the gate judged it. Now the write-back goes ahead of any keyer, as it does for
/// a tune.
#[test]
fn a_cw_id_inside_the_fake_it_write_back_wait_keys_after_the_write_back() {
    use tempo_app::settings::CwKeyerBackend;
    for keyer in [CwKeyerBackend::Soundcard, CwKeyerBackend::Cat] {
        let engine = cq_engine(SplitMode::FakeIt, 1441.0, |s| s.cw_keyer = keyer);
        let mut b = hamlib_bench_on(engine, FT8_DIAL, None);
        let _ = b.overs(1);
        // The write-back owed and its wait running, as the unkey leaves it.
        b.state.fake_it_restore = Some(FT8_DIAL);
        b.state.fake_it_tx_dial = Some(SHIFTED_TX_DIAL);
        b.state.fake_it_restore_tries = 0;
        b.state.fake_it_restore_at = Some(b.t + 100.0);
        b.state.last_freq_poll = b.t + 10_000.0;
        b.state.last_rig_poll = b.t + 10_000.0;
        let from = b.radio.peer.lines.lock().unwrap().len();
        {
            let mut e = b.engine.lock().unwrap();
            let mycall = e.settings().mycall.clone();
            e.send_cw(&mycall);
        }
        let _ = b.ticks(2);
        let raw: Vec<String> = b.radio.peer.lines.lock().unwrap()[from..].to_vec();
        let keyed = raw
            .iter()
            .position(|l| is_key(l) || l.starts_with("b "))
            .unwrap_or_else(|| panic!("{keyer:?}: the CW ID was not keyed: {raw:?}"));
        assert!(
            raw[..keyed].iter().any(|l| l == "F 14074000"),
            "{keyer:?}: keyed from the over's TX dial, no write-back first: {raw:?}"
        );
    }
}

/// ⛔ THE FAKE IT COUNTERPART OF AN OWED RELEASE. A Fake It over moved VFO A to its TX dial
/// (14.0735 at a 1441 Hz offset); the write-back after it was refused and is still owed, the radio
/// refusing every dial write meanwhile. A tune then used to key from the shifted VFO A, its tone
/// 500 Hz below where the gate judged it (`fake_it_write_back_before_key` leaves a refused try to
/// the teardown): it keys nothing now, the tune ends and the line names Split Operation. The
/// control: the same write-back owed but not yet tried goes out ahead of the tune's key, as before.
/// (Inside the over's own period the engine already refuses the press; this is the key that comes
/// after it, and any other key that is not a slot over takes the same guard.)
#[test]
fn a_tune_while_a_refused_fake_it_write_back_is_owed_keys_nothing() {
    for (what, tried, keys) in [
        ("a refused try owed", 1, false),
        ("control: not yet tried", 0, true),
    ] {
        let mut b = hamlib_bench(SplitMode::FakeIt, 1441.0, None);
        let _ = b.overs(1);
        // The write-back owed, as the teardown leaves it after a refused try, VFO A still on the
        // over's TX dial as far as anyone knows.
        b.state.fake_it_restore = Some(FT8_DIAL);
        b.state.fake_it_tx_dial = Some(SHIFTED_TX_DIAL);
        b.state.fake_it_restore_tries = tried;
        b.state.fake_it_restore_at = None;
        // No dial read in these few ticks: one would find where the radio really is and settle it.
        b.state.last_freq_poll = b.t + 10_000.0;
        b.state.last_rig_poll = b.t + 10_000.0;
        b.radio.vfos.lock().unwrap().refuse_f = if keys { 0 } else { 10 };
        b.engine.lock().unwrap().set_tune(true);
        let writes = b.ticks(3);
        let keyed = writes.iter().any(|l| is_key(l));
        assert_eq!(keyed, keys, "{what}: keyed: {writes:?}");
        if keys {
            let f = writes.iter().position(|l| l == "F 14074000");
            let k = writes.iter().position(|l| is_key(l));
            assert!(
                f < k && f.is_some(),
                "{what}: the write-back before the key: {writes:?}"
            );
        } else {
            let e = b.engine.lock().unwrap();
            assert!(!e.tuning(), "{what}: the refused tune is still asked for");
            let line = e.snapshot().radio.audio_error;
            assert!(
                line.as_deref()
                    .is_some_and(|w| w.contains("Split Operation")),
                "{what}: nothing says why: {line:?}"
            );
        }
    }
}

impl<R: Radio> Bench<R> {
    /// [`Self::ticks`], a rebuilt link reopening through `addr` (the same radio, a new connection).
    fn ticks_reopening(&mut self, n: usize, addr: &str) -> Vec<String> {
        self.ticks_reopening_probed(n, addr, None)
    }

    /// [`Self::ticks_reopening`], the reopen's probe answering `ok` (`Some(true)`: the open
    /// itself confirmed the CAT link, as a radio that answers at once does).
    fn ticks_reopening_probed(&mut self, n: usize, addr: &str, ok: Option<bool>) -> Vec<String> {
        let sinks = Sinks {
            wsjtx: None,
            psk: None,
        };
        let mut ra = mock_reopen_audio();
        let addr = addr.to_string();
        let mut rr = move |_t: &Transport, _coexist: bool| {
            (Rig::rigctld(&addr), None, CatProbe::status(ok, ""))
        };
        let mut station = StationSinks::new();
        let before = self.radio.sent().len();
        for _ in 0..n {
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    self.t,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
            self.t += 20.0;
        }
        self.radio.sent()[before..]
            .iter()
            .filter(|l| !l.ends_with('?'))
            .cloned()
            .collect()
    }
}

/// A radio with no split control at all (every `S` answered `RPRT -11`, as a rig without split, an
/// OmniRig shim or Nexus's own Flex client answers it): the first Rig-split over is refused with the
/// split reason, and since split was never taken no release is owed, so Split Operation set to Fake
/// It then keys normally, with no restart. WSJT-X does not throw on a split it cannot leave on such a
/// rig (`Transceiver/HamlibTransceiver.cpp:1022-1033`) so fake split and no split keep working.
#[test]
fn through_hamlib_a_radio_with_no_split_refuses_rig_split_once_and_fake_it_then_keys() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    b.radio.vfos.lock().unwrap().no_split = true;
    // Across the first own boundary.
    let across = b.ticks(800);
    assert!(!across.iter().any(|l| l == "T 1"), "keyed: {across:?}");
    assert!(
        across.iter().any(|l| l == "S 1 VFOB"),
        "premise: {across:?}"
    );
    {
        let e = b.engine.lock().unwrap();
        assert!(!e.tx_enabled(), "TX still on after the refused over");
        let refused = e.snapshot().radio.slot_key_refused.expect("no reason");
        assert!(refused.split_failed, "{refused:?}");
    }
    assert!(
        !b.rig.split_release_pending,
        "a release owed for a split never taken"
    );
    {
        let mut e = b.engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.split_mode = SplitMode::FakeIt;
        e.apply_settings(s);
        e.set_tx_enabled(true);
        e.start_cq(None).expect("Call CQ");
        let _ = e.take_immediate_tx();
    }
    let overs = b.overs(1);
    assert_eq!(
        overs[0].key,
        ["F 14073500", "T 1"],
        "Fake It after the refusal"
    );
}

/// A split release the radio answers `RPRT -11` (not available) is done, as WSJT-X takes it
/// (`Transceiver/HamlibTransceiver.cpp:1022-1033`): nothing is owed and the next over keys.
#[test]
fn through_hamlib_a_release_answered_not_available_counts_as_done() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    b.radio.vfos.lock().unwrap().split_off_unavailable = true;
    let_go_by_split_none(&mut b);
    assert_eq!(b.ticks(3), ["S 0 VFOA"], "premise: the release");
    assert!(!b.rig.split_release_pending, "owed after RPRT -11");
}

/// Split ON is put back before every Rig-split over, last before the key, as WSJT-X writes it
/// (`Transceiver/HamlibTransceiver.cpp:1010-1015`): a radio that left split between overs (the
/// front-panel SPLIT key, a Kenwood leaving split on a VFO switch, a closed split slice) is in split
/// again before the next over keys, so it goes out of VFO B and not 500 Hz off. Split is never
/// turned off between overs.
#[test]
fn through_hamlib_a_split_the_radio_left_between_overs_is_put_back_before_the_next_key() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let vfos = b.radio.vfos.clone();
    let overs = b.overs_with(2, |i| {
        if i == 0 {
            vfos.lock().unwrap().split = false;
        }
    });
    assert_split_preset_at_connect(&b, &overs[0], "I 14073500", "the first over: split on last");
    assert_eq!(overs[1].key, ["S 1 VFOB", "T 1"], "split put back, last");
    assert!(
        !overs
            .iter()
            .any(|o| o.unkey.iter().chain(&o.rx).any(|l| l.starts_with("S 0"))),
        "split turned off between overs: {overs:?}"
    );
    let v = b.radio.vfos.lock().unwrap();
    assert_eq!((v.split, v.b), (true, 14_073_500));
}

/// A radio whose TX VFO exists only while split is on (Nexus's own Flex client makes its split
/// slice at `S 1` and refuses `I` or `X` before it). Split goes on FIRST whenever this connection
/// does not hold it, ahead of the TX dial and mode, as WSJT-X turns it on ahead of the TX
/// frequency (`Transceiver/HamlibTransceiver.cpp:960-987` in 3.0.2), and on again last before the
/// key; the later overs write split on alone. Every over keys. The first time is the pre-set at
/// connect; after a release, with nothing pre-set, the next over's key turns split on first again.
#[test]
fn through_hamlib_a_tx_vfo_that_needs_split_on_gets_split_on_first_and_every_over_keys() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    b.radio.vfos.lock().unwrap().tx_vfo_only_in_split = true;
    let first = ["S 1 VFOB", "I 14073500", "X PKTUSB -1", "S 1 VFOB", "T 1"];
    let overs = b.overs(3);
    assert_split_preset_at_connect(&b, &overs[0], "I 14073500", "the first over: on first");
    for (i, o) in overs.iter().enumerate() {
        eprintln!("Hamlib Rig, TX VFO only in split, over {}: {o:?}", i + 1);
        assert_eq!(o.key, ["S 1 VFOB", "T 1"], "over {}", i + 1);
        assert_eq!(o.unkey, ["T 0"], "over {}", i + 1);
        assert_eq!(o.rx, Vec::<String>::new(), "over {}", i + 1);
    }
    assert_eq!(
        {
            let v = b.radio.vfos.lock().unwrap();
            (v.split, v.b)
        },
        (true, 14_073_500)
    );
    let_go_by_split_none(&mut b);
    assert_eq!(b.ticks(3), ["S 0 VFOA"], "premise: the release");
    save_settings(&mut b, |s| s.split_mode = SplitMode::Rig);
    {
        let mut e = b.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.start_cq(None).expect("Call CQ");
        let _ = e.take_immediate_tx();
    }
    b.slot = (b.t / 30_000.0).ceil() * 30_000.0;
    let overs = b.overs(1);
    assert_eq!(overs[0].key, first, "split taken again: on first");
}

/// Only a split the radio took through this connection is owed a release. Nexus's split engaged
/// on the loop but `S 1` never taken here, and the release refused outright (`RPRT -9`, as a K3
/// refusing a cross-mode split answers): nothing is owed, so later overs are not refused until a
/// restart. The control: the same refusal with the split taken is owed.
#[test]
fn through_hamlib_a_refused_release_of_a_split_never_taken_owes_nothing() {
    for (what, taken) in [("never taken", false), ("taken", true)] {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        b.radio.vfos.lock().unwrap().refuse_split_off = true;
        let _ = b.ticks(3); // the receive-time dial and mode
        b.state.audio_rig_split = true;
        b.rig.tx_split_held = taken;
        b.engine.lock().unwrap().set_tx_enabled(false);
        assert_eq!(b.ticks(3), ["S 0 VFOA"], "{what}: premise: the release");
        assert_eq!(b.rig.split_release_pending, taken, "{what}: owed");
    }
}

/// An owed release is sent again outside the engine's lock: a radio that stops answering must not
/// hold the engine for a CAT deadline every few seconds.
#[test]
fn through_hamlib_an_owed_release_is_retried_without_the_engine_lock() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    {
        let mut v = b.radio.vfos.lock().unwrap();
        v.refuse_split_off = true;
        v.split_off_lock_probe = Some(b.engine.clone());
    }
    let_go_by_split_none(&mut b);
    let _ = b.ticks(300);
    let v = b.radio.vfos.lock().unwrap();
    let retries = &v.split_off_lock_free[1..];
    assert!(
        !retries.is_empty(),
        "premise: retried: {:?}",
        v.split_off_lock_free
    );
    assert!(
        retries.iter().all(|free| *free),
        "a retry held the engine's lock: {:?}",
        v.split_off_lock_free
    );
}

/// A release owed on a link that is rebuilt to the same radio (a saved baud change) is still owed
/// on the new link: the radio may still be in Nexus's split. The control: a different radio model
/// starts with nothing owed.
#[test]
fn through_hamlib_an_owed_release_survives_a_rebuild_to_the_same_radio() {
    for (what, same) in [("the same radio", true), ("another radio", false)] {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let _ = b.overs(1);
        b.radio.vfos.lock().unwrap().refuse_split_off = true;
        {
            let mut e = b.engine.lock().unwrap();
            let mut s = e.settings().clone();
            if same {
                s.baud = 19_200;
            } else {
                s.rig_model = 1035;
            }
            e.apply_settings(s);
        }
        let address = b.radio.peer.address.clone();
        let writes = b.ticks_reopening(1, &address);
        assert!(
            writes.iter().any(|l| l == "S 0 VFOA"),
            "{what}: premise, the release refused: {writes:?}"
        );
        assert!(b.rig.has_control(), "{what}: premise, a new link");
        assert_eq!(
            b.rig.split_release_pending, same,
            "{what}: owed on the new link"
        );
    }
}

/// Leaving the digital screens lets go of a held Rig split (a phone or CW transmission must never go
/// out of VFO B on the last FT TX dial), with TX turned on again so the screen alone decides; and
/// Nexus stopping lets go of it after the unkey.
#[test]
fn through_hamlib_a_held_rig_split_is_let_go_off_the_digital_screens_and_when_nexus_stops() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    {
        let mut e = b.engine.lock().unwrap();
        e.set_operating_mode("phone", false);
        e.set_tx_enabled(true);
    }
    let sent: Vec<String> = b
        .ticks(3)
        .into_iter()
        .filter(|l| l.starts_with('S'))
        .collect();
    assert_eq!(sent, ["S 0 VFOA"], "off the digital screens");
    assert!(!b.radio.vfos.lock().unwrap().split, "still in split");

    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    let before = b.radio.sent().len();
    b.state
        .stop_for_shutdown(&b.engine, &mut b.backend, &mut b.rig);
    let writes: Vec<String> = b.radio.sent()[before..]
        .iter()
        .filter(|l| !l.ends_with('?'))
        .cloned()
        .collect();
    assert_eq!(writes, ["T 0", "S 0 VFOA"], "Nexus stopping");
    assert!(!b.radio.vfos.lock().unwrap().split, "left in split");
}

// ── An owed split release the radio never confirms ───────────────────────────────────────────
// WSJT-X keeps no owed release: a split write that fails throws, and the rig is closed and opened
// again. Nexus keeps one so that no over goes out of VFO B while the radio may still be in its
// split, and it must not keep it for ever: a definite "off" from the radio's own split read ends
// it, and so does the operator disconnecting the radio.

impl Bench<Hamlib> {
    /// The first Rig-split over, refused because the radio did not answer split on, which may
    /// have been taken late: TX halted and the release owed. Returns the writes.
    fn refused_unanswered_split_over(&mut self) -> Vec<String> {
        self.radio.vfos.lock().unwrap().split_no_answer = true;
        let across = self.ticks(800);
        assert!(!across.iter().any(|l| l == "T 1"), "keyed: {across:?}");
        assert!(
            across.iter().any(|l| l == "S 1 VFOB") && across.iter().any(|l| l == "S 0 VFOA"),
            "premise, split on and its release: {across:?}"
        );
        assert!(!self.engine.lock().unwrap().tx_enabled(), "TX still on");
        assert!(self.rig.split_release_pending, "premise: the release owed");
        across
    }

    /// Split Operation set to Fake It and TX turned on again with a CQ.
    fn fake_it_cq(&mut self) {
        let mut e = self.engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.split_mode = SplitMode::FakeIt;
        e.apply_settings(s);
        e.set_tx_enabled(true);
        e.start_cq(None).expect("Call CQ");
        let _ = e.take_immediate_tx();
    }

    /// The refusal on screen, which must be the owed release's and say so.
    fn assert_refused_split_off_unconfirmed(&self, what: &str) {
        let refused = self
            .engine
            .lock()
            .unwrap()
            .snapshot()
            .radio
            .slot_key_refused
            .unwrap_or_else(|| panic!("{what}: nothing says why"));
        assert!(
            refused.split_failed && refused.split_off_unconfirmed,
            "{what}: not told the radio's SPLIT could not be confirmed off: {refused:?}"
        );
    }
}

/// A radio that never answers a split write (`RPRT -5` to every `S`) and reads its split natively.
/// The first Rig-split over is refused and its release owed; the retries are not taken, and a read
/// of the radio's split that says definitely off ends it, so Fake It then keys. The controls: the
/// read says split is ON (the radio took the `S 1` late), or the radio's split cannot be read
/// natively (a read Hamlib emulates or answers from its own cache): still owed, and the next over,
/// Fake It's included, is refused with the reason that says how to clear it.
#[test]
fn through_hamlib_a_split_never_answered_is_released_by_a_native_read_of_split_off() {
    for (what, native, in_split, freed) in [
        ("read says off", true, false, true),
        ("read says on", true, true, false),
        ("no native read", false, false, false),
    ] {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        b.radio.vfos.lock().unwrap().split_read_native = native;
        let _ = b.refused_unanswered_split_over();
        b.radio.vfos.lock().unwrap().split = in_split;
        let quiet = b.ticks(300);
        let retries = quiet.iter().filter(|l| *l == "S 0 VFOA").count();
        assert!(retries >= 1, "{what}: premise, retried: {quiet:?}");
        assert_eq!(b.rig.split_release_pending, !freed, "{what}: owed");
        b.fake_it_cq();
        if freed {
            let overs = b.overs(1);
            assert_eq!(overs[0].key, ["F 14073500", "T 1"], "{what}: Fake It");
        } else {
            let across = b.ticks(1300);
            assert!(!across.iter().any(|l| l == "T 1"), "{what}: keyed");
            b.assert_refused_split_off_unconfirmed(what);
        }
    }
}

/// The same radio, its split read never answered either: nothing can confirm the release, so it
/// stays owed through retries and through a rebuild to the same radio (a saved baud change). The
/// operator disconnecting the radio (Rig Model None, saved)
/// ends it. With the radio chosen again, Fake It sends no split command and keys, its split read
/// getting no answer, as WSJT-X carries on with a split it cannot read.
#[test]
fn through_hamlib_an_unconfirmable_release_ends_when_the_operator_disconnects_the_radio() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let address = b.radio.peer.address.clone();
    let save = |b: &mut Bench<Hamlib>, edit: &dyn Fn(&mut Settings)| {
        let mut e = b.engine.lock().unwrap();
        let mut s = e.settings().clone();
        edit(&mut s);
        e.apply_settings(s);
    };
    // The radio chosen in Settings (an IC-7300), so None is a change.
    const MODEL: u32 = 3073;
    save(&mut b, &|s| s.rig_model = MODEL);
    let _ = b.ticks_reopening(1, &address);
    assert!(b.rig.has_control(), "premise: connected");
    {
        // The rebuild halted TX for the context change: the CQ again.
        let mut e = b.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.start_cq(None).expect("Call CQ");
        let _ = e.take_immediate_tx();
    }
    b.radio.vfos.lock().unwrap().split_read_no_answer = true;
    let _ = b.refused_unanswered_split_over();
    let _ = b.ticks(300);
    assert!(b.rig.split_release_pending, "a retry ended it");
    // The control: a rebuild to the same radio carries it.
    save(&mut b, &|s| s.baud = 19_200);
    let _ = b.ticks_reopening(1, &address);
    assert!(b.rig.has_control(), "premise: a new link");
    assert!(b.rig.split_release_pending, "a same-radio rebuild ended it");
    // The operator disconnects the radio, then chooses it again.
    save(&mut b, &|s| s.rig_model = 0);
    let _ = b.ticks(1);
    assert!(!b.rig.has_control(), "premise: disconnected");
    assert!(
        !b.rig.split_release_pending,
        "still owed after a disconnect"
    );
    save(&mut b, &|s| s.rig_model = MODEL);
    let _ = b.ticks_reopening(1, &address);
    assert!(b.rig.has_control(), "premise: connected again");
    assert!(
        !b.rig.split_release_pending,
        "owed on the radio chosen again"
    );
    // Fake It writes nothing about split, and this radio's split read gets no answer: it keys, as
    // WSJT-X carries on with a split it cannot read (`HamlibTransceiver.cpp:1152-1159`).
    b.fake_it_cq();
    b.slot = (b.t / 30_000.0).ceil() * 30_000.0;
    let overs = b.overs(1);
    assert_eq!(
        overs[0].key[overs[0].key.len() - 2..],
        ["F 14073500", "T 1"],
        "Fake It"
    );
    assert!(
        !overs[0].key.iter().any(|l| l.starts_with('S')),
        "Fake It wrote split: {:?}",
        overs[0].key
    );
}

/// A K3 refusing split while VFO B is in a mode it will not pair with VFO A's (WSJT-X 3.0.2 notes it
/// for its first split call, `Transceiver/HamlibTransceiver.cpp:963-970`): the first `S 1` refused
/// does not stop the over; the TX dial and mode go out, the mode fixes VFO B, the last `S 1` is
/// taken and the over keys. The control: a radio that refuses every `S 1` keys nothing, and since
/// split was never taken nothing is owed.
#[test]
fn through_hamlib_a_refused_first_split_on_leaves_the_last_to_decide() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    b.radio.vfos.lock().unwrap().split_on_needs_x = true;
    let overs = b.overs(2);
    assert_split_preset_at_connect(&b, &overs[0], "I 14073500", "the K3's first over");
    assert_eq!(overs[1].key, ["S 1 VFOB", "T 1"], "held after it");

    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    b.radio.vfos.lock().unwrap().refuse_split_on = true;
    let across = b.ticks(800);
    assert!(!across.iter().any(|l| l == "T 1"), "keyed: {across:?}");
    assert_eq!(
        across
            .iter()
            .filter(|l| ["S ", "I ", "X "].iter().any(|v| l.starts_with(v)))
            .cloned()
            .collect::<Vec<_>>(),
        [
            // The pre-set at connect, refused at split on last, and tried once more.
            "S 1 VFOB",
            "I 14073500",
            "X PKTUSB -1",
            "S 1 VFOB",
            "S 1 VFOB",
            "I 14073500",
            "X PKTUSB -1",
            "S 1 VFOB",
            // The over's key, refused the same way.
            "S 1 VFOB",
            "I 14073500",
            "X PKTUSB -1",
            "S 1 VFOB",
            // Let go: split off.
            "S 0 VFOA"
        ],
        "the writes, and the release"
    );
    assert!(!b.engine.lock().unwrap().tx_enabled(), "TX still on");
    assert!(!b.rig.split_release_pending, "owed for a split never taken");
}

/// Test CAT takes the CAT port while a Rig split is held. The split is let go of through the link
/// before it goes, as a rebuild lets go of it; a release the radio does not take stays owed through
/// the hold (the Vox rig in the port's place sends nothing and settles nothing) and on the link
/// rebuilt after it, an automatic rebuild to the same radio, until the radio takes it. The control:
/// a release taken at the hold owes nothing and leaves the radio out of split.
#[test]
fn through_hamlib_test_cat_keeps_an_owed_split_release() {
    for (what, refused) in [("refused", true), ("taken", false)] {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let _ = b.overs(1);
        assert!(b.radio.vfos.lock().unwrap().split, "{what}: premise: held");
        b.radio.vfos.lock().unwrap().refuse_split_off = refused;
        b.engine.lock().unwrap().hold_cat_port();
        let at_hold = b.ticks(1);
        assert!(
            at_hold.iter().any(|l| l == "S 0 VFOA"),
            "{what}: not let go before the port went: {at_hold:?}"
        );
        assert!(
            !b.rig.has_control(),
            "{what}: premise: the port handed over"
        );
        assert_eq!(
            b.rig.split_release_pending, refused,
            "{what}: owed at the hold"
        );
        let held = b.ticks(300);
        assert!(held.is_empty(), "{what}: written during the hold: {held:?}");
        assert_eq!(
            b.rig.split_release_pending, refused,
            "{what}: owed in the hold"
        );
        b.engine.lock().unwrap().release_cat_port();
        let address = b.radio.peer.address.clone();
        let _ = b.ticks_reopening(1, &address);
        assert!(b.rig.has_control(), "{what}: premise: the link back");
        assert_eq!(
            b.rig.split_release_pending, refused,
            "{what}: owed after it"
        );
        b.radio.vfos.lock().unwrap().refuse_split_off = false;
        let after = b.ticks(150);
        assert!(!b.rig.split_release_pending, "{what}: still owed");
        // Let go (here, when refused, once the radio takes it), and then the new connection's
        // pre-set puts Nexus's split on again, written and confirmed for the dial.
        let off = after.iter().rposition(|l| l == "S 0 VFOA");
        let on = after.iter().rposition(|l| l == "I 14073500");
        assert_eq!(off.is_some(), refused, "{what}: the release: {after:?}");
        assert!(
            on.is_some_and(|on| off.is_none_or(|off| on > off)),
            "{what}: not pre-set after the release: {after:?}"
        );
        let v = b.radio.vfos.lock().unwrap();
        assert_eq!((v.split, v.b), (true, 14_073_500), "{what}: the pre-set");
    }
}

/// Let go of a held Rig split while the station receives: Split Operation set to None. (TX turned
/// off no longer lets go of it, as in WSJT-X.)
fn let_go_by_split_none<R: Radio>(b: &mut Bench<R>) {
    save_settings(b, |s| s.split_mode = SplitMode::None);
}

fn save_settings<R: Radio>(b: &mut Bench<R>, edit: impl FnOnce(&mut Settings)) {
    let mut e = b.engine.lock().unwrap();
    let mut s = e.settings().clone();
    edit(&mut s);
    e.apply_settings(s);
}

/// Edit radio `id` as Settings ▸ Radios saves it (`Engine::update_radio_profile`), refused where
/// the edit makes a clash.
fn edit_profile(
    engine: &Arc<Mutex<Engine>>,
    id: u32,
    change: impl FnOnce(&mut tempo_app::settings::RadioProfile),
) -> Result<(), String> {
    let mut e = engine.lock().unwrap();
    let mut p = e
        .settings()
        .radios
        .iter()
        .find(|p| p.id == id)
        .unwrap()
        .clone();
    change(&mut p);
    e.update_radio_profile(
        id,
        serde_json::from_value(serde_json::to_value(&p).unwrap()).unwrap(),
    )
}

fn call_cq_at_our_period<R: Radio>(b: &mut Bench<R>) {
    while b.t.rem_euclid(30_000.0) < 29_000.0 {
        let _ = b.ticks(1);
    }
    let mut e = b.engine.lock().unwrap();
    e.set_tx_enabled(true);
    e.start_cq(None).expect("Call CQ");
    let _ = e.take_immediate_tx();
}

/// ⛔ WHETHER THE SPLIT READ IS NATIVE IS A QUESTION FOR EACH RADIO. Radio A reads its split
/// natively; the operator then picks radio B, another model, whose split read is not native (a
/// cache stub: `s` answers 0 for a split it never confirmed). A release owed on B is not freed by
/// B's `s` = 0 on A's answer. CONTROL: when B reads natively too, its definite "off" frees it.
#[test]
fn through_hamlib_a_native_split_read_on_one_radio_is_not_believed_for_the_next() {
    for (what, b_native) in [("B not native", false), ("control: B native", true)] {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let address = b.radio.peer.address.clone();
        save_settings(&mut b, |s| s.rig_model = 3073);
        let _ = b.ticks_reopening(1, &address);
        // Before the connect's pre-set can go, so the radio never takes Nexus's split.
        {
            let mut v = b.radio.vfos.lock().unwrap();
            v.split_read_native = true;
            v.split_no_answer = true;
        }
        call_cq_at_our_period(&mut b);
        let on_a = b.ticks(800);
        assert!(
            on_a.iter().any(|l| l == "S 0 VFOA") && !on_a.iter().any(|l| l == "T 1"),
            "{what}: premise: a release owed on A: {on_a:?}"
        );
        let _ = b.ticks(300);
        assert!(
            !b.rig.split_release_pending,
            "{what}: premise: A's native read freed it"
        );
        // The operator chooses radio B.
        b.radio.vfos.lock().unwrap().split_read_native = b_native;
        save_settings(&mut b, |s| s.rig_model = 1035);
        // B answers its open at once, so no later CAT confirmation asks it anything afresh.
        let _ = b.ticks_reopening_probed(1, &address, Some(true));
        assert!(b.rig.has_control(), "{what}: premise: B connected");
        call_cq_at_our_period(&mut b);
        let on_b = b.ticks(800);
        assert!(!on_b.iter().any(|l| l == "T 1"), "{what}: keyed: {on_b:?}");
        assert!(
            on_b.iter().any(|l| l == "S 1 VFOB") && on_b.iter().any(|l| l == "S 0 VFOA"),
            "{what}: premise: a release owed on B: {on_b:?}"
        );
        let _ = b.ticks(300);
        assert_eq!(b.rig.split_release_pending, !b_native, "{what}: owed on B");
    }
}

/// A radio whose split capability could not be asked (no answer to `\dump_caps`) is asked again
/// later, so a radio that reads its split natively is read once it answers. CONTROL: before it
/// answers, its split is not read.
#[test]
fn through_hamlib_a_split_capability_nexus_could_not_ask_is_asked_again() {
    let mut b = hamlib_bench(SplitMode::None, 1441.0, Some(14_075_000));
    save_settings(&mut b, |s| s.split_detect_enabled = true);
    {
        let mut v = b.radio.vfos.lock().unwrap();
        v.caps_no_answer = true;
        v.split_read_native = true;
    }
    let reads = |b: &Bench<Hamlib>, from: usize| -> (usize, usize) {
        let sent = b.radio.sent();
        let caps = sent[from..]
            .iter()
            .filter(|l| *l == "\\dump_caps ?")
            .count();
        let split = sent[from..].iter().filter(|l| *l == "s ?").count();
        (caps, split)
    };
    let _ = b.ticks(1000);
    let (caps, split) = reads(&b, 0);
    assert!(caps > 0, "premise: the capability was asked");
    assert_eq!(split, 0, "control: read before the radio answered");
    b.radio.vfos.lock().unwrap().caps_no_answer = false;
    let from = b.radio.sent().len();
    let _ = b.ticks(1000);
    let (_, split) = reads(&b, from);
    assert!(split > 0, "the split never read once the radio answered");
}

/// A dual-radio handoff makes another radio the active one, so the last radio's answer to "is the
/// split read native?" goes with it, as its `v` answer does.
#[test]
fn a_radio_handoff_asks_the_new_radio_whether_its_split_read_is_native() {
    let mut state = loop_state();
    state.split_detect = Some(crate::baud_ladder::SplitDetect::Native);
    state.vfo_read_native = Some(true);
    state.reset_for_handoff();
    assert_eq!(
        state.vfo_read_native, None,
        "premise: the handoff reset ran"
    );
    assert_eq!(state.split_detect, None, "the last radio's answer kept");
}

// ── Split Operation = Rig's TX dial put on the radio at a band change, while it receives ───────
// WSJT-X 3.0.2 writes the TX dial when the band changes, while it is only monitoring and whether
// or not TX is enabled: `MainWindow::band_changed` calls `setRig` and then `setXIT`
// (`widgets/mainwindow.cpp:12117-12118`), and `setXIT` sends `transceiver_tx_frequency` whenever
// split is on and it is monitoring (`:12378-12387`), through the same
// `HamlibTransceiver::do_tx_frequency` an over goes through (`Transceiver/HamlibTransceiver.cpp:
// 947-1033`). It writes nothing when the radio's own dial moves (`handle_transceiver_update`,
// `:12511-12545`). Nexus lets go of its split at a band change (the TX dial is the old band's) and
// takes the new band's TX dial at once, TX on or off, so the first over after TX is armed again
// finds VFO B there.

/// The 40 m FT8 dial, and the TX dial a 1441 Hz offset puts VFO B on there.
const FT8_40M_DIAL: u64 = 7_074_000;
const FT8_40M_TX_DIAL: u64 = 7_073_500;

/// The split, TX VFO and key writes among `writes`, in order.
fn split_writes(writes: &[String]) -> Vec<&str> {
    writes
        .iter()
        .map(String::as_str)
        .filter(|l| l.starts_with(['S', 'I', 'X', 'T']))
        .collect()
}

/// What the band change itself and the second after it write with the split held: the 20 m split
/// let go, then the 40 m TX dial and its mode taken, split on first and last.
const BAND_CHANGE_PRESET: [&str; 5] = [
    "S 0 VFOA",
    "S 1 VFOB",
    "I 7073500",
    "X PKTUSB -1",
    "S 1 VFOB",
];

impl<R: Radio> Bench<R> {
    /// Step to `at_ms` into the 30 s cycle (the bench's own slots start at 0), the next time it
    /// comes.
    fn step_to_cycle_ms(&mut self, at_ms: f64) -> Vec<String> {
        let mut writes = Vec::new();
        while !(at_ms..at_ms + 20.0).contains(&self.t.rem_euclid(30_000.0)) {
            writes.extend(self.ticks(1));
        }
        writes
    }

    /// The band changed to 40 m FT8 (which halts TX, as it does), with `at_change` done in the same
    /// moment; then a second of receiving. Returns the writes of both.
    fn qsy_to_40m(&mut self, at_change: impl FnOnce(&mut Engine)) -> Vec<String> {
        {
            let mut e = self.engine.lock().unwrap();
            e.set_frequency(7.074, "40m", "USB");
            at_change(&mut e);
        }
        self.ticks(50)
    }

    /// Call CQ with TX on, as the button does: the snappy first-over request is left pending, to
    /// key at once in this station's own slot or at its next boundary.
    fn call_cq_now(&mut self) {
        let mut e = self.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.start_cq(None).expect("Call CQ");
    }

    /// Up to `n` ticks, stopping on the one that keys; the writes.
    fn ticks_to_key(&mut self, n: usize) -> Vec<String> {
        let mut writes = Vec::new();
        for _ in 0..n {
            writes.extend(self.ticks(1));
            if self.radio.keyed() {
                break;
            }
        }
        writes
    }
}

/// A radio that takes 800 ms to move VFO B to another band, behind a link that waits for it.
fn slow_band_change_bench(split: SplitMode) -> Bench<Hamlib> {
    let mut b = hamlib_bench(split, 1441.0, None);
    b.rig.test_reply_deadline_ms = Some(2_000);
    b.radio.vfos.lock().unwrap().slow_band_change_ms = 800;
    b
}

/// A 20 m over with Rig split, then TX turned off (the split held, as WSJT-X holds it), on a radio
/// slow to move VFO B across bands.
fn held_and_tx_off() -> Bench<Hamlib> {
    let mut b = slow_band_change_bench(SplitMode::Rig);
    let _ = b.overs(1);
    b.engine.lock().unwrap().set_tx_enabled(false);
    assert_eq!(
        b.ticks(3),
        Vec::<String>::new(),
        "premise: TX off writes nothing"
    );
    assert!(b.radio.vfos.lock().unwrap().split, "premise: held");
    b
}

/// ⭐ THE BAND CHANGE'S FIRST OVER KEYS ON A RADIO SLOW TO MOVE VFO B, WHENEVER CALL CQ IS PRESSED.
/// The band changes 2 s into either period, TX off (the band change halts it in any case), and
/// the 40 m TX dial goes to the radio within the next second, while it receives. Call CQ a second
/// later leaves its first over pending as the button does: in the station's own period it keys at
/// once, in the other at the next own boundary. Either way VFO B is already on 40 m and the key
/// keys: no slow cross-band `I`, no refusal, TX still on.
/// Before, each of these keyed nothing and halted TX: the over wrote `S 1 VFOB, I 7073500` at its
/// key, took 800 ms, and was refused.
#[test]
fn a_band_change_in_either_period_puts_the_tx_dial_on_the_radio_and_the_called_over_keys() {
    for (what, at_ms) in [("own period", 2_000.0), ("other period", 17_000.0)] {
        let mut b = held_and_tx_off();
        let _ = b.step_to_cycle_ms(at_ms);
        let change = b.qsy_to_40m(|_| {});
        assert!(
            !b.engine.lock().unwrap().tx_enabled(),
            "{what}: premise: TX off"
        );
        assert_eq!(
            split_writes(&change),
            BAND_CHANGE_PRESET,
            "{what}: the 40 m TX dial not put on the radio at the band change"
        );
        b.call_cq_now();
        assert!(
            b.engine.lock().unwrap().peek_immediate_tx(),
            "{what}: premise: the first over pending"
        );
        assert_eq!(
            b.radio.vfos.lock().unwrap().b,
            FT8_40M_TX_DIAL,
            "{what}: VFO B not on 40 m before the over"
        );
        let key = b.ticks_to_key(800);
        assert!(b.radio.keyed(), "{what}: the over did not key: {key:?}");
        // Call CQ's own mode write (`M`) forgets what the radio confirmed for VFO B, so the key
        // may send the TX dial and mode again; VFO B is already on 40 m, so the radio takes them
        // at once and the key goes out inside its 500 ms.
        let key = split_writes(&key);
        assert_eq!(
            key[key.len() - 2..],
            ["S 1 VFOB", "T 1"],
            "{what}: the over's key: {key:?}"
        );
        assert!(
            key.iter()
                .all(|l| matches!(*l, "I 7073500" | "X PKTUSB -1" | "S 1 VFOB" | "T 1")),
            "{what}: the over's key: {key:?}"
        );
        assert!(b.engine.lock().unwrap().tx_enabled(), "{what}: TX halted");
        let v = b.radio.vfos.lock().unwrap();
        assert_eq!((v.split, v.b), (true, FT8_40M_TX_DIAL), "{what}");
        drop(v);
        assert_eq!(b.dial(), FT8_40M_DIAL, "{what}");
    }
}

/// ⛔ NOTHING IS PUT ON THE RADIO UNDER A CARRIER. The band changes on the tick an over keys: no
/// split, TX dial or mode write goes out while it is keyed; the band change ends the over, and the
/// 40 m TX dial goes after the unkey, while the station receives.
#[test]
fn a_band_change_during_an_over_is_put_on_the_radio_only_after_the_unkey() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    b.slot = (b.t / 30_000.0).ceil() * 30_000.0;
    let engine = b.engine.clone();
    let overs = b.overs_with(1, |_| {
        engine.lock().unwrap().set_frequency(7.074, "40m", "USB");
    });
    eprintln!("band change during the over: {:?}", overs[0]);
    let everywhere = b
        .radio
        .sent()
        .iter()
        .filter(|l| l.starts_with(['I', 'X']))
        .count();
    // The first over's I and X, and this one's recorded writes.
    let recorded = 2 + overs
        .iter()
        .flat_map(|o| o.key.iter().chain(&o.unkey).chain(&o.rx))
        .filter(|l| l.starts_with(['I', 'X']))
        .count();
    assert_eq!(
        everywhere,
        recorded,
        "a TX dial or mode written while the over was keyed: {:?}",
        b.radio.sent()
    );
    assert_eq!(
        split_writes(&overs[0].rx),
        BAND_CHANGE_PRESET,
        "the 40 m TX dial, after the unkey"
    );
}

/// ⛔ NOTHING IS PUT ON THE RADIO UNDER A TUNE CARRIER. The band changes and Tune is pressed in
/// the same moment: while the tune carrier is up nothing writes split, VFO B or its mode; the 40 m
/// TX dial goes once the tune ends.
#[test]
fn a_pre_set_due_during_a_tune_waits_for_the_tune_to_end() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    let tuning = b.qsy_to_40m(|e| e.set_tune(true));
    assert!(b.radio.keyed(), "premise: the tune keyed: {tuning:?}");
    // Before its key, the tune put split on with VFO B on the 40 m dial (XIT 0); nothing after.
    let key = tuning
        .iter()
        .position(|l| l == "T 1")
        .unwrap_or_else(|| panic!("premise: the tune's key: {tuning:?}"));
    assert!(
        ends_with_xit_0_on(&split_writes_owned(&tuning[..key]), FT8_40M_DIAL),
        "the tune keyed without VFO B on the dial: {tuning:?}"
    );
    assert!(
        !tuning[key..]
            .iter()
            .any(|l| l.starts_with("S 1") || l.starts_with('I') || l.starts_with('X')),
        "written under the tune carrier: {tuning:?}"
    );
    b.engine.lock().unwrap().set_tune(false);
    let after = b.ticks(100);
    assert!(!b.radio.keyed(), "premise: the tune ended");
    let at = after.iter().position(|l| l == "T 0");
    let preset = after.iter().position(|l| l == "I 7073500");
    assert!(
        matches!((at, preset), (Some(a), Some(p)) if p > a),
        "the TX dial not written after the tune ended: {after:?}"
    );
}

/// ⛔ NO PRE-SET INSIDE THE LAST SECONDS BEFORE A BOUNDARY. The band changes 3 s before the next
/// boundary: nothing goes until that boundary has passed, then the 40 m TX dial goes.
#[test]
fn a_band_change_just_before_a_boundary_pre_sets_after_it() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(12_000.0);
    let mut before = b.qsy_to_40m(|_| {});
    before.extend(b.step_to_cycle_ms(14_960.0));
    assert!(
        !before.iter().any(|l| l == "I 7073500"),
        "written inside the lead to the boundary: {before:?}"
    );
    let after = b.ticks(100);
    assert!(
        after.iter().any(|l| l == "I 7073500"),
        "not written after the boundary: {after:?}"
    );
}

/// ⛔ THE RAW ALC QUESTION NEVER GOES ON THE TICK OF A PRE-SET. The pre-set's writes spend part of
/// the lead to the boundary the tick measured before them, so the question
/// (`RadioLoop::tx_alc_raw`) waits for the next tick. On an FT-991A whose question is owed (as after
/// a CAT re-confirmation) when the 40 m TX dial goes: no `w RM4;` on that tick, and it goes on a
/// later one.
#[test]
fn the_raw_alc_question_never_goes_on_the_tick_of_a_pre_set() {
    let engine = cq_engine(SplitMode::Rig, 1441.0, |s| s.rig_model = 1035);
    let mut b = hamlib_bench_on(engine, FT8_DIAL, None);
    b.state.applied.rig_model = 1035;
    b.rig.test_reply_deadline_ms = Some(2_000);
    b.radio.vfos.lock().unwrap().slow_band_change_ms = 800;
    let _ = b.overs(1);
    b.engine.lock().unwrap().set_tx_enabled(false);
    let _ = b.step_to_cycle_ms(17_000.0);
    b.engine.lock().unwrap().set_frequency(7.074, "40m", "USB");
    // Each tick's lines; the question made owed again on the tick the pre-set becomes due.
    let mut ticks: Vec<Vec<String>> = Vec::new();
    for _ in 0..60 {
        let moved = b.state.split_preset_moved_at;
        let settled = moved > 0.0 && b.t - moved >= crate::slot::SPLIT_PRESET_SETTLE_MS;
        let preset_done = ticks.iter().flatten().any(|l| l == "I 7073500");
        if settled && !preset_done {
            b.state.tx_alc_raw = None;
        }
        let before = b.radio.peer.lines.lock().unwrap().len();
        let _ = b.ticks(1);
        ticks.push(b.radio.peer.lines.lock().unwrap()[before..].to_vec());
    }
    let preset = ticks
        .iter()
        .position(|t| t.iter().any(|l| l == "I 7073500"))
        .unwrap_or_else(|| panic!("premise: the 40 m TX dial was pre-set: {ticks:?}"));
    assert!(
        !ticks[preset].iter().any(|l| l == "w RM4;"),
        "the question went on the pre-set's tick: {:?}",
        ticks[preset]
    );
    assert!(
        ticks[preset + 1..].iter().flatten().any(|l| l == "w RM4;"),
        "the question goes on a later tick: {ticks:?}"
    );
}

/// ⛔ A BAND CHANGE JUST BEFORE THIS STATION'S OWN SLOT DOES NOT DELAY ITS KEY. The band changes 3 s
/// before the own boundary, inside the pre-set's lead, and Call CQ is pressed in the other period,
/// so the over is due on the boundary's own tick. A boundary's tick has the whole slot ahead of it,
/// so the pre-set used to run there, ahead of the key, for its four writes plus a write's
/// deadline, and the key waited behind it: up to about 4 s on a 2.5 s link, the over's first
/// symbols lost on the slot clock. Nothing is pre-set on a boundary's tick now, and the key writes
/// the TX dial, mode and split itself. On a radio that answers at once it keys on that tick. On
/// one at 300 ms a write the tick runs only the key's own four writes (1.2 s), never the pre-set's
/// four as well, and keys after them, late by that much, its audio on the slot clock.
#[test]
fn a_band_change_just_before_an_own_boundary_does_not_delay_its_key() {
    for delay_ms in [0, 300] {
        let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
        let _ = b.overs(1);
        let _ = b.step_to_cycle_ms(27_000.0);
        let mut before = b.qsy_to_40m(|_| {});
        b.call_cq_now();
        // The live loop's boundary tick lands a few ms past the boundary, with the whole slot
        // ahead; this bench's ticks fall on it exactly, where no time is left to the next one.
        b.t += 5.0;
        before.extend(b.step_to_cycle_ms(0.0)); // up to, not into, the boundary's tick
        assert!(
            !before.iter().any(|l| l == "I 7073500" || is_key(l)),
            "{delay_ms} ms: premise: nothing written or keyed inside the lead: {before:?}"
        );
        b.radio.vfos.lock().unwrap().split_write_delay_ms = delay_ms;
        let started = std::time::Instant::now();
        let tick = b.ticks(1);
        let held = started.elapsed();
        if delay_ms == 0 {
            assert!(
                b.radio.keyed(),
                "the over did not key on its boundary's tick: {tick:?}"
            );
            assert_eq!(
                split_writes(&tick),
                ["S 1 VFOB", "I 7073500", "X PKTUSB -1", "S 1 VFOB", "T 1"],
                "the boundary's tick"
            );
        } else {
            assert_eq!(
                split_writes(&tick),
                ["S 1 VFOB", "I 7073500", "X PKTUSB -1", "S 1 VFOB", "T 1"],
                "{delay_ms} ms: the boundary's tick"
            );
            assert!(b.radio.keyed(), "{delay_ms} ms: the over did not key");
            assert!(
                held < std::time::Duration::from_millis(2_000),
                "{delay_ms} ms: the boundary's tick held its key {held:?}, more than its own writes"
            );
        }
    }
}

/// ⛔ A METER READ NEAR AN OVER'S END NEVER CUTS A SLOW LINK'S HEALTHY ANSWER. While an over is on
/// the air the loop reads a transmit meter, bounded by the time left to the over's end. On a slow
/// link (a network radio link, a slow serial link) a healthy radio answers in a few hundred ms; a
/// read bounded shorter than that only misses, and a miss drops the CAT connection, which takes
/// the radio's confirmed split with it. The next over's key then writes the whole split again
/// (here `I`, `X`, `S`), and on a radio at 200 ms a write that over keys 600 ms late. So on a slow
/// link no read is asked with under 600 ms left.
///
/// Here the radio answers every meter in 300 ms and every split write in 200 ms (from the second
/// over on), and one meter read falls due 700 ms before each over's audio stop and one 260 ms
/// before it. Four overs: each keys, the later ones writing only `S 1 VFOB` before the key, the
/// connection is never dropped, and TX stays on.
#[test]
fn a_slow_link_answering_meters_in_300_ms_keeps_its_connection_and_split_across_overs() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    b.rig.set_slow_transport(true);
    b.radio.vfos.lock().unwrap().meter_delay_ms = 300;
    let vfos = b.radio.vfos.clone();
    let slot = b.slot;
    // Receive up to the first over: the connection's opening dumps each end in a reconnect on a
    // slow link (`command_multiline_inner`), and those are not what this counts.
    let to_first = ((slot - 200.0 - b.t) / 20.0) as usize;
    let _ = b.ticks(to_first);
    let drops = b.rig.connection_drops();
    let overs = b.overs_hooked(
        4,
        |i| {
            if i == 0 {
                vfos.lock().unwrap().split_write_delay_ms = 200;
            }
        },
        |t, state| {
            // FT8's audio stops 13 640 ms into the over's slot: a read is due 700 and 260 ms
            // before it, and at no other tick.
            let into = (t - slot).rem_euclid(30_000.0);
            let due = [12_940.0, 13_380.0]
                .iter()
                .any(|&at| (at..at + 20.0).contains(&into));
            state.last_tx_meter_poll = if due { t - 1_000.0 } else { t };
        },
    );
    // The meter reads sent while keyed: one per over, the one 700 ms before its end.
    let mut keyed = false;
    let mut meter_reads = 0;
    for l in b.radio.peer.lines.lock().unwrap().iter() {
        keyed = if is_key(l) {
            true
        } else {
            keyed && !is_unkey(l)
        };
        meter_reads += usize::from(keyed && l.starts_with("l "));
    }
    assert_eq!(meter_reads, 4, "premise: one meter read in each over");
    for (i, o) in overs.iter().enumerate().skip(1) {
        assert_eq!(
            o.key,
            ["S 1 VFOB", "T 1"],
            "over {}: the split was written again",
            i + 1
        );
    }
    assert_eq!(
        b.rig.connection_drops(),
        drops,
        "a meter read dropped the connection"
    );
    assert!(b.engine.lock().unwrap().tx_enabled(), "TX was turned off");
}

/// The band button pressed twice in quick succession (40 m, then 30 m 100 ms later): one pre-set,
/// for the band it settled on.
#[test]
fn two_band_changes_inside_the_settle_pre_set_once_for_the_last() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    b.engine.lock().unwrap().set_frequency(7.074, "40m", "USB");
    let mut writes = b.ticks(5);
    b.engine.lock().unwrap().set_frequency(10.136, "30m", "USB");
    writes.extend(b.ticks(300));
    let tx_dials: Vec<&String> = writes.iter().filter(|l| l.starts_with("I ")).collect();
    assert_eq!(tx_dials, ["I 10135500"], "{writes:?}");
}

/// ⛔ THE RADIO'S KNOB WRITES NOTHING, AS IN WSJT-X. Split held on 20 m, TX on, receiving: ten dial
/// reads 100 Hz apart (the operator turning the knob) send no split, TX dial or mode write at all.
/// A band change then sends exactly one pre-set.
#[test]
fn a_turning_knob_pre_sets_nothing_and_a_band_change_pre_sets_once() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    let _ = b.step_to_cycle_ms(17_000.0);
    b.radio.vfos.lock().unwrap().knob = (1..=10).rev().map(|i| FT8_DIAL + 100 * i).collect();
    let spin = b.ticks(250);
    assert!(
        b.radio.vfos.lock().unwrap().knob.is_empty(),
        "premise: every knob step read"
    );
    assert_eq!(
        b.dial(),
        FT8_DIAL + 1_000,
        "premise: the dial followed the knob"
    );
    assert_eq!(
        split_writes(&spin),
        Vec::<&str>::new(),
        "written to the radio while the knob turned"
    );
    let _ = b.step_to_cycle_ms(17_000.0);
    let change = b.qsy_to_40m(|_| {});
    let more = b.ticks(250);
    let presets = change
        .iter()
        .chain(&more)
        .filter(|l| l.starts_with("I "))
        .count();
    assert_eq!(presets, 1, "{change:?} {more:?}");
}

/// ⛔ A KNOB TURNED OUTSIDE THE HAM BANDS WRITES NOTHING TO VFO B. Split held on 20 m, TX on,
/// receiving: the operator tunes below 160 m, one step per cycle (30 kHz, 50 kHz, 900 kHz). No
/// band plan names those dials, so no over can go out there and no pre-set is owed; before, every
/// step read as a change of band and VFO B was written once per step. Tuning on into 160 m
/// (1.840 MHz) owes exactly one pre-set, and a step inside 160 m owes none. A band change followed
/// at once (inside the settle) by the knob leaving the bands writes nothing either.
#[test]
fn a_knob_turned_off_band_pre_sets_nothing_and_coming_into_a_band_pre_sets_once() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let _ = b.overs(1);
    let knob_to = |b: &mut Bench<Hamlib>, hz: u64| {
        let _ = b.step_to_cycle_ms(17_000.0);
        b.radio.vfos.lock().unwrap().knob = vec![hz];
        let writes = b.ticks(250);
        assert_eq!(b.dial(), hz, "premise: the dial followed the knob");
        writes
    };
    for hz in [30_000, 50_000, 900_000] {
        let writes = knob_to(&mut b, hz);
        assert!(
            !writes.iter().any(|l| l.starts_with("I ")),
            "VFO B written at the off-band dial {hz}: {writes:?}"
        );
    }
    let into_160 = knob_to(&mut b, 1_840_000);
    let tx_dials: Vec<&String> = into_160.iter().filter(|l| l.starts_with("I ")).collect();
    assert_eq!(tx_dials, ["I 1839500"], "{into_160:?}");
    let inside = knob_to(&mut b, 1_841_000);
    assert!(
        !inside.iter().any(|l| l.starts_with("I ")),
        "VFO B written for a move inside 160 m: {inside:?}"
    );
    // The knob into 40 m, then off the bands at the next dial read, before the pre-set settled:
    // the pre-set owed for 40 m is dropped, not written at the off-band dial.
    let _ = b.step_to_cycle_ms(17_000.0);
    b.radio.vfos.lock().unwrap().knob = vec![600_000, FT8_40M_DIAL];
    let writes = b.ticks(250);
    assert_eq!(b.dial(), 600_000, "premise: the dial followed the knob");
    assert!(
        !writes.iter().any(|l| l.starts_with("I ")),
        "VFO B written after the knob left the bands: {writes:?}"
    );
}

/// ⛔ A CLUSTER SPLIT-ON-WORK OWNS VFO B: with one set at the band change, nothing of Split
/// Operation's is put on the radio. The control is the band change with none
/// (`a_band_change_in_either_period_puts_the_tx_dial_on_the_radio_and_the_called_over_keys`).
#[test]
fn a_cluster_split_on_work_keeps_vfo_b_from_the_pre_set() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    let mut rx = b.qsy_to_40m(|e| e.request_split(Some(7.080)));
    rx.extend(b.ticks(300));
    eprintln!("receive {rx:?}");
    assert!(
        !rx.iter().any(|l| l == "I 7073500" || l.starts_with("X ")),
        "Split Operation wrote VFO B under the cluster split: {rx:?}"
    );
    assert!(
        rx.iter().any(|l| l == "I 7080000"),
        "premise: the cluster split went to the radio: {rx:?}"
    );
    assert_eq!(
        b.radio.vfos.lock().unwrap().b,
        7_080_000,
        "VFO B moved off the cluster split"
    );
}

/// ⛔ A PRE-SET THE RADIO DOES NOT TAKE LEAVES THE KEY'S GUARD AS IT WAS. The radio refuses the TX
/// dial at the band change: it is tried once more, never a third time, and nothing is taken as
/// confirmed (the split the first try turned on is held). The radio then takes it, but slowly,
/// at the key: the over writes the TX dial, its mode and split on last again there, and keys only
/// after the last answer.
#[test]
fn a_pre_set_the_radio_refuses_is_tried_once_more_and_the_key_writes_it_again() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    b.radio.vfos.lock().unwrap().refuse_i = true;
    let mut rx = b.qsy_to_40m(|_| {});
    rx.extend(b.ticks(300));
    eprintln!("receive {rx:?}");
    let tries = rx.iter().filter(|l| *l == "I 7073500").count();
    assert_eq!(tries, 2, "one try and one more: {rx:?}");
    assert_eq!(
        b.rig.split_confirmed, None,
        "a refused pre-set taken as confirmed"
    );
    b.radio.vfos.lock().unwrap().refuse_i = false;
    b.call_cq_now();
    let key = b.ticks(800);
    // The split the first try turned on is held, so the key's writes begin at the TX dial.
    let key = split_writes(&key);
    assert_eq!(
        key[..4],
        ["I 7073500", "X PKTUSB -1", "S 1 VFOB", "T 1"],
        "the key's writes: {key:?}"
    );
    assert!(b.engine.lock().unwrap().tx_enabled(), "TX halted");
}

/// ⛔ NO PRE-SET WHILE A SPLIT RELEASE IS OWED. The radio refuses the 20 m split's release at the
/// band change: while it is owed, nothing turns split on again or writes VFO B (the release
/// retries are all that goes out). The control: once the radio takes the release, the 40 m TX
/// dial goes.
#[test]
fn no_pre_set_goes_while_a_split_release_is_owed() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    b.radio.vfos.lock().unwrap().refuse_split_off = true;
    let mut owed = b.qsy_to_40m(|_| {});
    owed.extend(b.ticks(300));
    assert!(b.rig.split_release_pending, "premise: owed");
    assert!(
        split_writes(&owed).iter().all(|l| *l == "S 0 VFOA"),
        "written while the release is owed: {owed:?}"
    );
    b.radio.vfos.lock().unwrap().refuse_split_off = false;
    let after = b.ticks(1_500);
    assert!(
        after.iter().any(|l| l == "I 7073500"),
        "CONTROL: the release taken, the TX dial goes: {after:?}"
    );
}

/// ⛔ NO PRE-SET OFF THE DIGITAL SCREENS. On the Phone screens with TX armed and the tier still FT8,
/// a band change writes no split, TX dial or mode: a phone transmission must never go out of
/// VFO B. The control is the same band change on the digital screens.
#[test]
fn a_band_change_on_the_phone_screens_puts_nothing_on_vfo_b() {
    for (what, section, presets) in [
        ("Phone", "phone", false),
        ("control: Digital", "digital", true),
    ] {
        let mut b = held_and_tx_off();
        b.engine.lock().unwrap().set_operating_mode(section, false);
        b.engine.lock().unwrap().set_tx_enabled(true);
        let _ = b.step_to_cycle_ms(17_000.0);
        let mut rx = b.qsy_to_40m(|e| e.set_tx_enabled(true));
        rx.extend(b.ticks(300));
        let wrote = split_writes(&rx)
            .into_iter()
            .any(|l| l.starts_with("S 1") || l.starts_with('I') || l.starts_with('X'));
        assert_eq!(wrote, presets, "{what}: {rx:?}");
    }
}

/// ⛔ NO PRE-SET ON A RADIO THIS LOOP HAS NOT BEEN HANDED: the active radio switched and the loop
/// has not taken it over yet. Nothing goes to VFO B; the control, once the loop holds the radio
/// again, is the pre-set.
#[test]
fn no_pre_set_goes_to_a_radio_the_loop_does_not_hold() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    b.state.handed_over = Some(u32::MAX);
    let mut rx = b.qsy_to_40m(|_| {});
    rx.extend(b.ticks(200));
    assert!(
        !rx.iter().any(|l| l == "I 7073500" || l.starts_with("X ")),
        "written to a radio not handed over: {rx:?}"
    );
    b.state.handed_over = None;
    let after = b.ticks(1_500);
    assert!(
        after.iter().any(|l| l == "I 7073500"),
        "CONTROL: held again, the TX dial goes: {after:?}"
    );
}

/// Fake It and None move nothing at a band change, as before: no split, TX dial or mode write.
/// And Split Operation = Rig in a mode it does not apply to (Nexus's own fast tier) pre-sets
/// nothing either.
#[test]
fn fake_it_none_and_a_mode_without_split_put_nothing_on_the_radio_after_a_band_change() {
    type Setup = fn(&mut Engine);
    let cases: [(&str, SplitMode, Setup); 3] = [
        ("Fake It", SplitMode::FakeIt, |_| {}),
        ("None", SplitMode::None, |_| {}),
        ("Rig, fast tier", SplitMode::Rig, |e| {
            e.set_tier(Tier::TempoFast)
        }),
    ];
    for (what, split, setup) in cases {
        let mut b = slow_band_change_bench(split);
        let _ = b.overs(1);
        setup(&mut b.engine.lock().unwrap());
        let _ = b.step_to_cycle_ms(17_000.0);
        let mut rx = b.qsy_to_40m(|_| {});
        rx.extend(b.ticks(300));
        let wrote: Vec<&str> = split_writes(&rx)
            .into_iter()
            .filter(|l| !l.starts_with('T') && *l != "S 0 VFOA")
            .collect();
        assert_eq!(wrote, Vec::<&str>::new(), "{what}: {rx:?}");
    }
}

// ── What stands between a held split and a key out of VFO B ──────────────────────────────────
// TX off no longer lets go of the split, so these are what still does, or what keeps VFO B from
// being written.

/// ⛔ SWITCHING RADIO THROUGH THE POOL LETS GO OF THE SPLIT THROUGH THE OUTGOING LINK. Split held
/// with TX off, the operator picks a radio the pool already holds: the old radio gets `S 0 VFOA`
/// before the loop adopts the new one, and is left out of split. Otherwise a later key on the old
/// radio, the hand mic or a phone over, would go out of VFO B on the last TX dial.
#[test]
fn switching_radio_through_the_pool_with_split_held_lets_go_through_the_outgoing_link() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    let (cat, _, _) = mock_logging_rigctld();
    let (pool, id) = {
        let mut e = b.engine.lock().unwrap();
        let id = e.add_radio();
        let profile = e.settings().radios.iter().find(|p| p.id == id).unwrap();
        let monitor = live_monitor(id, Transport::from_profile(profile), &cat);
        let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![monitor]));
        (pool, id)
    };
    b.engine.lock().unwrap().set_active_radio(id);
    let before = b.radio.sent().len();
    let mut last_active = 0u32;
    let pending = AtomicBool::new(false);
    handoff_if_switched(
        &b.engine,
        &pool,
        &mut b.rig,
        &mut b.backend,
        &mut b.state,
        &mut last_active,
        &pending,
    );
    assert_eq!(last_active, id, "premise: switched");
    assert!(
        pool.lock().unwrap().iter().any(|c| c.id == 0),
        "premise: the old radio's link went to the pool, not closed"
    );
    let writes: Vec<String> = b.radio.sent()[before..]
        .iter()
        .filter(|l| !l.ends_with('?'))
        .cloned()
        .collect();
    assert!(
        writes.iter().any(|l| l == "S 0 VFOA"),
        "not let go: {writes:?}"
    );
    assert!(
        !b.radio.vfos.lock().unwrap().split,
        "the outgoing radio left in split: {writes:?}"
    );
}

/// ⛔ A CLUSTER SPLIT-ON-WORK ENDS THE HOLD, SO NOTHING OF SPLIT OPERATION'S TOUCHES ITS VFO B. Set
/// while Split Operation's split is held, with TX off: the cluster's TX dial goes on VFO B, and a
/// tune then keys with nothing written, leaving it there. If the hold stood, the tune would put VFO
/// B back on the RX dial for Split Operation and overwrite the cluster's frequency.
#[test]
fn a_cluster_split_on_work_set_while_held_is_not_overwritten_by_a_tune() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    b.engine.lock().unwrap().request_split(Some(14.080));
    let set = b.ticks(100);
    // Read out of its lock first: a failed assert holding it poisons it for the mock's thread.
    let vfo_b = b.radio.vfos.lock().unwrap().b;
    assert_eq!(
        vfo_b, 14_080_000,
        "premise: the cluster split went to the radio: {set:?}"
    );
    b.engine.lock().unwrap().set_tune(true);
    let tune = b.ticks(5);
    assert!(b.radio.keyed(), "premise: the tune keyed: {tune:?}");
    let vfo_b = b.radio.vfos.lock().unwrap().b;
    assert_eq!(
        vfo_b, 14_080_000,
        "VFO B moved off the cluster split: {tune:?}"
    );
}

/// ⛔ NO PRE-SET ON A TICK THAT OPENED THE CAT LINK: opening it may already have cost a connect
/// timeout out of the lead to the next boundary. The pre-set is held off across the band change,
/// then the link is dropped as it comes due: the tick that reopens it writes no TX dial, and the
/// next one does.
#[test]
fn a_tick_that_reopens_the_cat_link_does_not_pre_set_and_the_next_does() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    b.state.handed_over = Some(u32::MAX);
    let _ = b.qsy_to_40m(|_| {});
    let _ = b.ticks(50);
    b.state.handed_over = None;
    b.rig.reconnect_for_test();
    assert!(!b.rig.connection_open(), "premise: the link closed");
    let reopening = b.ticks(1);
    assert!(b.rig.connection_open(), "premise: the tick reopened it");
    assert!(
        !reopening.iter().any(|l| l == "I 7073500"),
        "pre-set on the tick that reopened the link: {reopening:?}"
    );
    let next = b.ticks(1);
    assert!(
        next.iter().any(|l| l == "I 7073500"),
        "CONTROL: the next tick pre-sets: {next:?}"
    );
}

// ── A link that does not take the DATA word ──────────────────────────────────────────────────

/// What a rigctld does with a DATA word (`M PKT…`/`X PKT…`), as Hamlib's backends were seen to.
#[derive(Clone, Copy)]
enum DataAnswer {
    /// Refused (`RPRT -9`): a backend with no case for the word (Ten-Tec, Alinco, the FT-857's
    /// `PKTLSB`), which Hamlib refuses itself.
    Refuses,
    /// Taken (`RPRT 0`), but the radio stays in USB and reads back USB: SDR Console (2056), whose
    /// `MDD;` Hamlib reports as taken whether SDR Console answers it `?;` or not
    /// (`tests/rigctld_sdrconsole.rs`).
    Ignores,
    /// Taken, and read back as this: `PKTUSB` on an emulation answering ID904, piHPSDR, the
    /// QCX/QDX (Hamlib's `MD9;` = DIGU) and an Icom with a data flag (USB-D); `RTTYR` on the
    /// FT-1000MP, whose `PKTUSB` is RTTY-USB.
    Takes(&'static str),
}

/// FT8 CQ on 20 m against a rigctld whose radio starts in USB and answers a DATA word `answer`'s
/// way. Split writes are taken. The loop's transport is already this radio's, `model`.
fn data_word_bench(split: SplitMode, model: u32, answer: DataAnswer) -> Bench<Hamlib> {
    let engine = cq_engine(split, 1441.0, |s| s.rig_model = model);
    let keyed = Arc::new(AtomicBool::new(false));
    let vfos = Arc::new(Mutex::new(Vfos::default()));
    let k = keyed.clone();
    let peer = retuning_peer(FT8_DIAL, "USB", move |line, radio| {
        let ok = || Some("RPRT 0\n".to_string());
        let data = (line.starts_with("M ") || line.starts_with("X ")) && line.contains("PKT");
        match line {
            "T 1" | "T 3" => {
                radio.keyed = true;
                k.store(true, Ordering::SeqCst);
                ok()
            }
            "T 0" => {
                radio.keyed = false;
                k.store(false, Ordering::SeqCst);
                ok()
            }
            _ if data => match answer {
                DataAnswer::Refuses => Some("RPRT -9\n".to_string()),
                DataAnswer::Ignores => ok(),
                DataAnswer::Takes(reads) => {
                    if line.starts_with("M ") {
                        radio.mode = reads.to_string();
                    }
                    ok()
                }
            },
            _ if line.starts_with("S ") || line.starts_with("I ") || line.starts_with("X ") => ok(),
            "i" => Some(format!("{FT8_DIAL}\n")),
            _ => None,
        }
    });
    let rig = Rig::rigctld(&peer.address);
    let mut state = loop_state();
    state.applied.rig_model = model;
    Bench::new(engine, state, rig, Hamlib { peer, keyed, vfos })
}

/// Has the engine been told this link does not take `word`?
fn refused(b: &Bench<Hamlib>, model: u32, word: &str) -> bool {
    b.engine
        .lock()
        .unwrap()
        .settings()
        .link_refusals
        .refused(model, word)
}

/// Every mode and TX-mode write the radio was sent, in order.
fn mode_writes(b: &Bench<Hamlib>) -> Vec<String> {
    b.radio
        .peer
        .lines
        .lock()
        .unwrap()
        .iter()
        .filter(|l| l.starts_with("M ") || l.starts_with("X "))
        .cloned()
        .collect()
}

/// A LINK THAT REFUSES THE DATA WORD. The loop's ladder gives up on it while receiving and puts
/// the radio in USB, as it always did, and from then on this connection's word IS USB: no over is
/// keyed after another DATA word. Before, the key-time assert sent `M PKTUSB` again at every slot
/// boundary, just ahead of `TX;`. Every over keys at its slot.
#[test]
fn ft8_on_a_link_that_refuses_the_data_word_keys_every_over_in_usb() {
    const MODEL: u32 = 2056;
    let mut b = data_word_bench(SplitMode::None, MODEL, DataAnswer::Refuses);
    let overs = b.overs(3);
    for (i, o) in overs.iter().enumerate() {
        eprintln!("refusing link, over {}: {o:?}", i + 1);
        assert_eq!(
            o.key.last().map(String::as_str),
            Some("T 1"),
            "over {}",
            i + 1
        );
        assert!(
            o.key.iter().all(|l| !l.contains("PKT")),
            "over {}: a DATA word on the key tick: {:?}",
            i + 1,
            o.key
        );
    }
    let modes = mode_writes(&b);
    let usb = modes
        .iter()
        .position(|l| l == "M USB -1")
        .expect("put in USB");
    assert!(
        modes[usb..].iter().all(|l| !l.contains("PKT")),
        "a DATA word after the link refused it: {modes:?}"
    );
    assert!(refused(&b, MODEL, "PKTUSB"));
}

/// ⭐ #524: A TS-480 (2028), which has no USB-data mode, set up as a new radio. Its switch "Data
/// modes use plain SSB" starts on, so the loop never sends it a DATA word at all: not while it
/// receives, not across a band change, and not at the key, every over keyed in USB. Hamlib refuses
/// `PKTUSB` on a TS-480 (`ts480.c` lists no PKT mode), and before, the ladder spent up to thirty
/// refused sets on it on every connection before landing on USB. The CONTROL is an IC-7300, which
/// takes the word, and keeps it.
#[test]
fn ft8_on_a_new_ts480_is_never_sent_a_data_word_and_keys_every_over_in_usb() {
    let mut b = data_word_bench(SplitMode::None, 2028, DataAnswer::Refuses);
    let mut overs = b.overs(1);
    {
        // The band change, and CQ again on 40 m.
        let mut e = b.engine.lock().unwrap();
        e.set_frequency(7.074, "40m", "USB");
        e.start_cq(None).expect("Call CQ on 40 m");
        let _ = e.take_immediate_tx();
    }
    overs.extend(b.overs(2));
    for (i, o) in overs.iter().enumerate() {
        eprintln!("new TS-480, over {}: {o:?}", i + 1);
        assert_eq!(
            o.key.last().map(String::as_str),
            Some("T 1"),
            "over {}",
            i + 1
        );
    }
    let modes = mode_writes(&b);
    assert!(
        modes.iter().all(|l| !l.contains("PKT")),
        "a DATA word reached a TS-480: {modes:?}"
    );
    assert_eq!(
        modes.first().map(String::as_str),
        Some("M USB -1"),
        "{modes:?}"
    );
    assert!(
        !refused(&b, 2028, "PKTUSB"),
        "nothing had to be refused: the word was never sent"
    );

    let mut b = data_word_bench(SplitMode::None, 3073, DataAnswer::Takes("PKTUSB"));
    let _ = b.overs(2);
    assert_eq!(
        mode_writes(&b),
        ["M PKTUSB -1"],
        "an IC-7300 keeps its DATA mode"
    );
}

/// …and with Split Operation = Rig, VFO B's mode is USB too. Before, the refused `X PKTUSB` halted
/// TX, so no over went out at all. The first over's key-time mode assert goes out where it always
/// did (the ladder's fallback never latches it); only its word is USB now.
#[test]
fn rig_split_on_a_link_that_refuses_the_data_word_writes_vfo_b_in_usb() {
    let mut b = data_word_bench(SplitMode::Rig, 990_301, DataAnswer::Refuses);
    let overs = b.overs(2);
    // Split went on at connect; the key's own mode write forgets what the radio confirmed, so
    // VFO B and its mode go again, split already held.
    assert_eq!(
        overs[0].key,
        ["M USB -1", "I 14073500", "X USB -1", "S 1 VFOB", "T 1"]
    );
    assert_eq!(overs[1].key, ["S 1 VFOB", "T 1"]);
}

/// ⭐ SDR CONSOLE (2056): Hamlib takes `PKTUSB` (`RPRT 0`) and sends `MDD;`, the radio never moves,
/// and it reads plain USB after EVERY set Nexus makes. One watch is never a verdict on its own (the
/// operator may have pressed USB inside it, delta R1), so Nexus sets the word again while receiving,
/// and the second consecutive plain watch condemns it: then the word is USB for the connection.
/// Every over still keys at its slot, and none is keyed behind a DATA word: each set is made while
/// receiving, and SDR Console stays in USB throughout. Before, `PKTUSB` was the word for good and
/// went out at every key.
#[test]
fn ft8_on_a_link_that_silently_ignores_the_data_word_moves_to_usb_while_receiving() {
    const MODEL: u32 = 990_302;
    let mut b = data_word_bench(SplitMode::None, MODEL, DataAnswer::Ignores);
    let overs = b.overs(4);
    for (i, o) in overs.iter().enumerate() {
        assert_eq!(
            o.key.last().map(String::as_str),
            Some("T 1"),
            "over {}",
            i + 1
        );
        assert!(o.key.iter().all(|l| !l.contains("PKT")), "over {}", i + 1);
    }
    eprintln!("silent link, mode writes: {:?}", mode_writes(&b));
    assert_eq!(
        mode_writes(&b),
        ["M PKTUSB -1", "M PKTUSB -1", "M USB -1"],
        "the set, the set again after one plain watch, then USB after the second"
    );
    assert!(refused(&b, MODEL, "PKTUSB"));
}

/// CONTROLS: a link whose radio TAKES the DATA word keeps it, however Hamlib's list reads.
/// Read back as `PKTUSB` (an emulation answering ID904, piHPSDR, the QCX/QDX: Hamlib's `MD9;`, DIGU;
/// an Icom's USB-D) or as another mode entirely (`RTTYR`, the FT-1000MP's RTTY-USB): the word stays
/// `PKTUSB` for every over, as today.
#[test]
fn a_link_that_takes_the_data_word_keeps_it() {
    for (model, reads) in [(990_303, "PKTUSB"), (990_304, "RTTYR")] {
        let mut b = data_word_bench(SplitMode::None, model, DataAnswer::Takes(reads));
        let _ = b.overs(2);
        assert_eq!(mode_writes(&b), ["M PKTUSB -1"], "reads back {reads}");
        assert!(!refused(&b, model, "PKTUSB"), "reads back {reads}");
    }
}

/// The judgement itself (TX re-review F1, delta D1). Only the reads after NEXUS'S OWN DATA set are
/// judged: the read on which the set is first seen is skipped (Hamlib's cache), as is any inside
/// `DATA_CACHE_MS`; the word read back latches it taken for the connection; a watch whose two reads
/// are the plain twin is NOT a verdict on its own: Nexus sets the word again (`last_mode` cleared for
/// the retune), and only two consecutive such watches condemn it; a watch whose set crossed a band
/// counts for nothing, and a band crossing inside a watch closes it; any other mode closes it; the
/// TS-590S/SG and TS-950 are never judged (F3); and a word that is not a DATA word opens no watch.
#[test]
fn the_data_word_is_judged_only_after_nexuss_own_set_and_latched_once_taken() {
    const T0: f64 = 1_000_000.0;
    /// One watch after Nexus's set number `writes` of `word`: `crossed_at_set` = that set crossed a
    /// band. Returns whether the watch asked for the word to be set again.
    fn watch(
        state: &mut RadioLoop,
        engine: &Mutex<Engine>,
        writes: u64,
        word: &str,
        crossed_at_set: bool,
        reads: &[(f64, &str)],
    ) -> bool {
        state.last_mode = word.into();
        if crossed_at_set {
            state.dial_band_crosses += 1;
        }
        let t = T0 + writes as f64 * 100_000.0;
        state.judge_data_word(writes, t, Some(word)); // the set is seen: skipped
        for (at, read) in reads {
            state.judge_data_word(writes, t + at, Some(read));
        }
        // TX off: the held re-set and verdict apply at once.
        state.apply_owed_data_judgement(engine, &Rig::vox(), t + 20_000.0);
        state.last_mode.is_empty()
    }
    let fresh = |model: u32| {
        let mut state = loop_state();
        state.applied.rig_model = model;
        (state, Mutex::new(Engine::new("KD9TAW", "EN52", 0)))
    };
    let refused = |engine: &Mutex<Engine>, model: u32, word: &str| {
        engine
            .lock()
            .unwrap()
            .settings()
            .link_refusals
            .refused(model, word)
    };
    let twice = [(3_000.0, "USB"), (6_000.0, "USB")];

    // SDR Console: plain USB after every one of Nexus's sets. The first watch asks for the set
    // again, the second condemns.
    let (mut st, eng) = fresh(2056);
    assert!(
        watch(&mut st, &eng, 1, "PKTUSB", false, &twice),
        "set it again"
    );
    assert!(!refused(&eng, 2056, "PKTUSB"), "one watch is not a verdict");
    watch(&mut st, &eng, 2, "PKTUSB", false, &twice);
    assert!(refused(&eng, 2056, "PKTUSB"), "two consecutive watches are");

    // R1: the operator's USB inside the first watch; the radio takes the word set again: latched.
    let (mut st, eng) = fresh(990_501);
    assert!(watch(&mut st, &eng, 1, "PKTUSB", false, &twice));
    watch(&mut st, &eng, 2, "PKTUSB", false, &[(3_000.0, "PKTUSB")]);
    assert!(!refused(&eng, 990_501, "PKTUSB") && st.data_taken == ["PKTUSB"]);
    watch(&mut st, &eng, 3, "PKTUSB", false, &twice);
    watch(&mut st, &eng, 4, "PKTUSB", false, &twice);
    assert!(
        !refused(&eng, 990_501, "PKTUSB"),
        "latched: never judged again"
    );

    // R2: the first set crossed a band (the band stack's USB behind Hamlib's cache): that watch
    // counts for nothing, so it takes two clean ones after it.
    let (mut st, eng) = fresh(990_502);
    assert!(
        watch(&mut st, &eng, 1, "PKTUSB", true, &twice),
        "set it again"
    );
    watch(&mut st, &eng, 2, "PKTUSB", false, &twice);
    assert!(
        !refused(&eng, 990_502, "PKTUSB"),
        "only one clean watch so far"
    );
    watch(&mut st, &eng, 3, "PKTUSB", false, &twice);
    assert!(refused(&eng, 990_502, "PKTUSB"));

    // A band crossing inside a watch closes it: no verdict, no set again.
    let (mut st, eng) = fresh(990_503);
    st.last_mode = "PKTUSB".into();
    st.judge_data_word(1, T0, Some("PKTUSB"));
    st.judge_data_word(1, T0 + 3_000.0, Some("USB"));
    st.dial_band_crosses += 1;
    st.judge_data_word(1, T0 + 6_000.0, Some("USB"));
    st.apply_owed_data_judgement(&eng, &Rig::vox(), T0 + 20_000.0);
    assert!(st.data_watch.is_none() && !st.last_mode.is_empty());

    // The FT-1000MP's DATA-LSB reads PKTLSB: taken; later plain LSB changes nothing.
    let (mut st, eng) = fresh(1024);
    watch(
        &mut st,
        &eng,
        1,
        "PKTLSB",
        false,
        &[(3_000.0, "PKTLSB"), (6_000.0, "LSB"), (9_000.0, "LSB")],
    );
    assert!(!refused(&eng, 1024, "PKTLSB") && st.data_taken == ["PKTLSB"]);

    // A watch that judged nothing in between breaks the run: one plain watch, then another mode,
    // then one plain watch is not two consecutive.
    let (mut st, eng) = fresh(990_504);
    watch(&mut st, &eng, 1, "PKTUSB", false, &twice);
    watch(&mut st, &eng, 2, "PKTUSB", false, &[(3_000.0, "CW")]);
    watch(&mut st, &eng, 3, "PKTUSB", false, &twice);
    assert!(!refused(&eng, 990_504, "PKTUSB"));

    // One plain read is not two; reads inside the cache window are not judged.
    for reads in [
        &[(3_000.0, "USB")][..],
        &[(300.0, "USB"), (600.0, "USB")][..],
    ] {
        let (mut st, eng) = fresh(2056);
        assert!(
            !watch(&mut st, &eng, 1, "PKTUSB", false, reads),
            "{reads:?}"
        );
    }
    // F3: the TS-590S/SG and TS-950 read back through another field.
    for model in [2012, 2013, 2031, 2037] {
        let (mut st, eng) = fresh(model);
        assert!(!watch(&mut st, &eng, 1, "PKTUSB", false, &twice), "{model}");
        watch(&mut st, &eng, 2, "PKTUSB", false, &twice);
        assert!(!refused(&eng, model, "PKTUSB"), "{model}");
    }
    // Not a DATA word: no watch.
    let (mut st, _eng) = fresh(2056);
    assert!(!watch(&mut st, &_eng, 1, "USB", false, &twice));
}

/// ⛔ A NEW CONNECTION IS JUDGED AFRESH. What the last link showed is forgotten when the loop opens
/// the link, and the word is asked again in the same tick, so the new link is sent the DATA word
/// and judged on its own answers.
#[test]
fn the_tick_that_opens_a_link_forgets_the_last_links_judgement() {
    const MODEL: u32 = 2056;
    let engine = cq_engine(SplitMode::None, 1441.0, |s| s.rig_model = MODEL);
    engine
        .lock()
        .unwrap()
        .refuse_link_data_word(MODEL, "PKTUSB");
    assert_eq!(
        engine.lock().unwrap().rig_mode_effective(),
        "USB",
        "premise"
    );
    let peer = retuning_peer(FT8_DIAL, "USB", |_, _| None);
    let address = peer.address.clone();
    let mut state = loop_state();
    state.rx_ranges_probed = true;
    state.tuner_probed = true;
    let mut ra = mock_reopen_audio();
    let mut rr = move |_t: &Transport, _coexist: bool| {
        (
            Rig::rigctld(&address),
            None,
            CatProbe::status(Some(true), ""),
        )
    };
    let (mut backend, mut rig, mut station) = (MockBackend::new(), Rig::vox(), StationSinks::new());
    let sinks = Sinks {
        wsjtx: None,
        psk: None,
    };
    state
        .step(
            &engine,
            &mut backend,
            &mut rig,
            &sinks,
            now_unix_ms() + 2_000.0,
            &mut ra,
            &mut rr,
            &mut station,
        )
        .unwrap();
    let modes: Vec<String> = peer
        .lines
        .lock()
        .unwrap()
        .iter()
        .filter(|l| l.starts_with("M "))
        .cloned()
        .collect();
    assert_eq!(modes, ["M PKTUSB -1"], "the opening tick's mode write");
}

// ── TX re-review scenes (2026-11-08): a radio that TAKES the DATA word is never condemned ────

/// A rigctld whose radio TAKES the DATA word (reads back what it was told) and lets the test
/// change its mode behind the loop's back (the operator's front panel, or a band-stack recall).
/// `errs`: every `M`/`X` answers `RPRT -1` although the radio applies it (a link whose post-set
/// step fails, the Kenwood IF-length trap). Records the radio's mode at every key.
fn review_scene(
    model: u32,
    errs: bool,
    flip_at: Option<f64>,
    qsy_at: Option<f64>,
) -> (Vec<String>, Vec<String>) {
    review_scene_at(model, errs, flip_at, None, qsy_at)
}

/// [`review_scene`], the flip also moving the radio's dial to `flip_dial` (a band change on the
/// radio's own panel, its band stack recalling USB there).
fn review_scene_at(
    model: u32,
    errs: bool,
    flip_at: Option<f64>,
    flip_dial: Option<u64>,
    qsy_at: Option<f64>,
) -> (Vec<String>, Vec<String>) {
    let engine = cq_engine(SplitMode::None, 1441.0, |s| s.rig_model = model);
    let panel = Arc::new(AtomicBool::new(false));
    let at_key = Arc::new(Mutex::new(Vec::<String>::new()));
    let (p, k) = (panel.clone(), at_key.clone());
    let peer = retuning_peer(FT8_DIAL, "USB", move |line, radio| {
        if p.swap(false, Ordering::SeqCst) {
            radio.mode = "USB".into();
            if let Some(hz) = flip_dial {
                radio.dial = hz;
            }
        }
        let ok = || Some("RPRT 0\n".to_string());
        match line {
            "T 1" | "T 3" => {
                k.lock().unwrap().push(radio.mode.clone());
                radio.keyed = true;
                ok()
            }
            "T 0" => {
                radio.keyed = false;
                ok()
            }
            _ if line.starts_with("M ") => {
                radio.mode = line.split_whitespace().nth(1).unwrap().to_string();
                if errs {
                    Some("RPRT -1\n".into())
                } else {
                    ok()
                }
            }
            _ if line.starts_with("X ") => {
                if errs {
                    Some("RPRT -1\n".into())
                } else {
                    ok()
                }
            }
            _ if line.starts_with("S ") || line.starts_with("I ") => ok(),
            "i" => Some(format!("{FT8_DIAL}\n")),
            _ => None,
        }
    });
    let mut rig = Rig::rigctld(&peer.address);
    let mut state = loop_state();
    state.applied.rig_model = model;
    state.rx_ranges_probed = true;
    state.tuner_probed = true;
    let sinks = Sinks {
        wsjtx: None,
        psk: None,
    };
    let mut ra = mock_reopen_audio();
    let mut rr = move |_t: &Transport, _c: bool| (Rig::vox(), None, CatProbe::status(None, ""));
    let mut station = StationSinks::new();
    let mut backend = MockBackend::new();
    let slot = ((now_unix_ms() + 25_000.0) / 30_000.0).ceil() * 30_000.0;
    let mut t = slot - 14_900.0;
    let mut mark = 0;
    let mut flipped = false;
    let mut qsyd = false;
    let end = slot + 75_000.0;
    while t < end {
        if let Some(f) = flip_at {
            if !flipped && t >= slot + f {
                flipped = true;
                panel.store(true, Ordering::SeqCst);
                mark = peer.lines.lock().unwrap().len();
            }
        }
        if let Some(q) = qsy_at {
            if !qsyd && t >= slot + q {
                qsyd = true;
                let mut e = engine.lock().unwrap();
                e.set_frequency(14.0745, "20m", "USB"); // the operator clicks a spot: a QSY
                e.start_cq(None).expect("CQ again");
                let _ = e.take_immediate_tx();
            }
        }
        state
            .step(
                &engine,
                &mut backend,
                &mut rig,
                &sinks,
                t,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
        t += 20.0;
    }
    let writes: Vec<String> = peer.lines.lock().unwrap()[mark..]
        .iter()
        .filter(|l| l.starts_with("M ") || l.starts_with("X "))
        .cloned()
        .collect();
    let keys = at_key.lock().unwrap().clone();
    eprintln!("REVIEW model {model} errs {errs}: mode writes after the flip {writes:?}; radio mode at each key {keys:?}");
    (writes, keys)
}

/// F-A: a radio that TAKES PKTUSB. The operator turns it to USB on the front panel (or a band-stack
/// recall does) during receive, and ~12 s later clicks a spot (QSY) and calls CQ again. The radio has
/// shown it takes the DATA word on this connection, so the over after the click must key in PKTUSB.
#[test]
fn review_front_panel_usb_then_a_spot_click_keys_in_the_data_word() {
    let (writes, keys) = review_scene(990_401, false, Some(16_000.0), Some(28_000.0));
    assert!(keys.len() >= 2, "premise: overs keyed: {keys:?}");
    assert_eq!(
        keys[0], "PKTUSB",
        "premise: the first over went out in the DATA word"
    );
    assert!(
        !writes.iter().any(|l| l.starts_with("M USB")),
        "a radio that took PKTUSB was commanded plain USB after a front-panel change: {writes:?}"
    );
    assert_eq!(
        keys.last().map(String::as_str),
        Some("PKTUSB"),
        "keyed in: {keys:?}"
    );
}

/// F-B: a link whose every mode set answers RPRT -1 although the radio applies it. The radio TAKES
/// PKTUSB on the wire; every over should key in it.
#[test]
fn review_a_link_that_errors_every_set_still_keys_in_what_the_radio_takes() {
    let (_writes, keys) = review_scene(990_402, true, None, None);
    assert!(keys.len() >= 2, "premise: overs keyed: {keys:?}");
    assert!(keys.iter().all(|m| m == "PKTUSB"), "keyed in: {keys:?}");
}

/// Q3: Split = Rig on a SILENT link (SDR Console): how many overs carry `X PKTUSB` before the verdict?
#[test]
fn review_rig_split_on_a_silent_link_sends_x_pkt_on_how_many_overs() {
    let mut b = data_word_bench(SplitMode::Rig, 990_405, DataAnswer::Ignores);
    let overs = b.overs(3);
    for (i, o) in overs.iter().enumerate() {
        eprintln!(
            "REVIEW split silent over {}: key {:?} rx-modes {:?}",
            i + 1,
            o.key,
            o.rx.iter()
                .filter(|l| l.starts_with("M ") || l.starts_with("X "))
                .collect::<Vec<_>>()
        );
    }
    let n = overs
        .iter()
        .filter(|o| o.key.iter().any(|l| l.contains("PKT")))
        .count();
    eprintln!("REVIEW overs keyed behind a DATA word: {n}");
    assert!(n <= 1, "{n}");
}

/// F-A, the band-stack variant: the operator changes band ON THE RADIO (40 m), its band stack
/// recalls USB there, and ~12 s later a spot click brings it back to 20 m FT8. The radio showed it
/// takes PKTUSB on this connection, so the over after the click keys in it.
#[test]
fn review_a_band_stack_usb_then_a_spot_click_keys_in_the_data_word() {
    let (writes, keys) = review_scene_at(
        990_403,
        false,
        Some(16_000.0),
        Some(7_074_000),
        Some(28_000.0),
    );
    assert!(keys.len() >= 2, "premise: overs keyed: {keys:?}");
    assert_eq!(
        keys[0], "PKTUSB",
        "premise: the first over went out in the DATA word"
    );
    assert!(
        !writes.iter().any(|l| l.starts_with("M USB")),
        "a radio that took PKTUSB was commanded plain USB after a band-stack recall: {writes:?}"
    );
    assert_eq!(
        keys.last().map(String::as_str),
        Some("PKTUSB"),
        "keyed in: {keys:?}"
    );
}

/// F3: a TS-590SG on a link that reads back plain USB after `PKTUSB` (Hamlib sets its DATA mode
/// through `SF` and may read the base mode there) is never judged by the read-back: today's word,
/// every over.
#[test]
fn a_ts590_is_never_read_back_judged() {
    let mut b = data_word_bench(SplitMode::None, 2037, DataAnswer::Ignores);
    let _ = b.overs(2);
    assert_eq!(mode_writes(&b), ["M PKTUSB -1"]);
    assert!(!refused(&b, 2037, "PKTUSB"));
}

/// ⛔ A RADIO HANDOFF IS JUDGED AFRESH, with no tick of the old verdict (F5): the loop's handoff
/// runs ahead of `step`, and the step's first engine lock forgets before it works out the word.
#[test]
fn a_radio_handoff_forgets_the_last_links_judgement_before_the_first_mode_write() {
    const MODEL: u32 = 2056;
    let engine = cq_engine(SplitMode::None, 1441.0, |s| s.rig_model = MODEL);
    engine
        .lock()
        .unwrap()
        .refuse_link_data_word(MODEL, "PKTUSB");
    let peer = retuning_peer(FT8_DIAL, "USB", |_, _| None);
    let mut rig = Rig::rigctld(&peer.address);
    let mut state = loop_state();
    state.applied.rig_model = MODEL;
    state.rx_ranges_probed = true;
    state.tuner_probed = true;
    state.data_taken.push("PKTLSB");
    state.reset_for_handoff(); // what `install_handoff_connection` runs
    assert!(
        state.data_taken.is_empty(),
        "nothing the last radio showed carries over"
    );
    let (mut ra, mut rr) = (mock_reopen_audio(), mock_reopen_rig());
    let (mut backend, mut station) = (MockBackend::new(), StationSinks::new());
    let sinks = Sinks {
        wsjtx: None,
        psk: None,
    };
    state
        .step(
            &engine,
            &mut backend,
            &mut rig,
            &sinks,
            now_unix_ms() + 2_000.0,
            &mut ra,
            &mut rr,
            &mut station,
        )
        .unwrap();
    let modes: Vec<String> = peer
        .lines
        .lock()
        .unwrap()
        .iter()
        .filter(|l| l.starts_with("M "))
        .cloned()
        .collect();
    assert_eq!(
        modes.first().map(String::as_str),
        Some("M PKTUSB -1"),
        "{modes:?}"
    );
}

/// R1 (delta review): the front-panel USB lands INSIDE the first watch, ~1 s after the loop's first
/// DATA set on this connection and before any read latched "taken". Then a spot click at +28 s.
#[test]
fn review_residual_front_panel_inside_the_first_watch() {
    let (writes, keys) = review_scene(990_406, false, Some(-13_900.0), Some(28_000.0));
    eprintln!("REVIEW residual writes {writes:?} keys {keys:?}");
    assert_eq!(
        keys.last().map(String::as_str),
        Some("PKTUSB"),
        "keyed in: {keys:?}"
    );
}

/// R2 (delta review): the connection's FIRST DATA set crosses a band. The radio sits on 40 m in USB;
/// Nexus restores 20 m FT8 (`M PKTUSB`, then `F 14074000`). The radio TAKES PKTUSB, but its band
/// stack then recalls USB for 20 m. Hamlib answers the re-assert's immediate `m` from its 500 ms
/// mode cache (measured on the wire, 4.6.5: no `MD;` sent, `PKTUSB` returned while the radio is in
/// `MD2`), so the re-assert sees nothing to fix. Later real reads say USB. At +28 s the operator
/// clicks a spot (no band cross): the over after it must key in PKTUSB, as on the base.
#[test]
fn review_r2_first_set_crossing_a_band_stack_radio() {
    let model = 990_407;
    let engine = cq_engine(SplitMode::None, 1441.0, |s| s.rig_model = model);
    let at_key = Arc::new(Mutex::new(Vec::<String>::new()));
    let cache: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let (k, c) = (at_key.clone(), cache.clone());
    let peer = retuning_peer(7_074_000, "USB", move |line, radio| {
        let ok = || Some("RPRT 0\n".to_string());
        match line {
            "T 1" | "T 3" => {
                k.lock().unwrap().push(radio.mode.clone());
                radio.keyed = true;
                ok()
            }
            "T 0" => {
                radio.keyed = false;
                ok()
            }
            "m" => c.lock().unwrap().take().map(|m| format!("{m}\n2400\n")), // Hamlib's mode cache, once
            _ if line.starts_with("M ") => {
                let m = line.split_whitespace().nth(1).unwrap().to_string();
                radio.mode = m.clone();
                *c.lock().unwrap() = Some(m);
                ok()
            }
            _ if line.starts_with("F ") => {
                let hz: u64 = line[2..].trim().parse().unwrap();
                if hz / 1_000_000 != radio.dial / 1_000_000 {
                    radio.mode = "USB".into(); // band stack recall
                }
                radio.dial = hz;
                ok()
            }
            _ if line.starts_with("S ") || line.starts_with("I ") || line.starts_with("X ") => ok(),
            "i" => Some(format!("{}\n", radio.dial)),
            _ => None,
        }
    });
    let mut rig = Rig::rigctld(&peer.address);
    let mut state = loop_state();
    state.applied.rig_model = model;
    state.rx_ranges_probed = true;
    state.tuner_probed = true;
    let sinks = Sinks {
        wsjtx: None,
        psk: None,
    };
    let mut ra = mock_reopen_audio();
    let mut rr = move |_t: &Transport, _c: bool| (Rig::vox(), None, CatProbe::status(None, ""));
    let mut station = StationSinks::new();
    let mut backend = MockBackend::new();
    let slot = ((now_unix_ms() + 25_000.0) / 30_000.0).ceil() * 30_000.0;
    let mut t = slot - 14_900.0;
    let mut qsyd = false;
    while t < slot + 75_000.0 {
        if !qsyd && t >= slot + 28_000.0 {
            qsyd = true;
            let mut e = engine.lock().unwrap();
            e.set_frequency(14.0745, "20m", "USB");
            e.start_cq(None).expect("CQ again");
            let _ = e.take_immediate_tx();
        }
        state
            .step(
                &engine,
                &mut backend,
                &mut rig,
                &sinks,
                t,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
        t += 20.0;
    }
    let writes: Vec<String> = peer
        .lines
        .lock()
        .unwrap()
        .iter()
        .filter(|l| l.starts_with("M ") || l.starts_with("F "))
        .cloned()
        .collect();
    let keys = at_key.lock().unwrap().clone();
    eprintln!("REVIEW R2 writes {writes:?} keys {keys:?}");
    assert!(keys.len() >= 2, "premise: overs keyed: {keys:?}");
    assert_eq!(
        keys.last().map(String::as_str),
        Some("PKTUSB"),
        "keyed in: {keys:?}"
    );
}

/// T3 (delta review D2): SDR Console's chain, its start swept in 20 ms steps so that the judgement's
/// re-set and verdict would fall at the slot boundary. No mode write may land inside
/// `DATA_WRITE_GUARD_MS` before any `T 1`, at any start: both are held until no over can key.
#[test]
fn review_t3_a_re_set_aimed_at_the_boundary() {
    let mut near = Vec::new();
    let mut inside = Vec::new();
    for j in 0..40u32 {
        let model = 990_700 + j;
        let mut b = data_word_bench(SplitMode::None, model, DataAnswer::Ignores);
        let slot = b.slot;
        b.t = slot - 9_600.0 + f64::from(j) * 20.0;
        let lines = b.radio.peer.lines.clone();
        let log: Arc<Mutex<Vec<(f64, String)>>> = Arc::default();
        let lg = log.clone();
        let mut seen = 0usize;
        let _ = b.overs_hooked(
            2,
            |_| {},
            move |t, _| {
                let v = lines.lock().unwrap();
                for line in &v[seen..] {
                    lg.lock().unwrap().push((t - 20.0, line.clone()));
                }
                seen = v.len();
            },
        );
        let log = log.lock().unwrap().clone();
        let keys: Vec<f64> = log
            .iter()
            .filter(|(_, l)| l == "T 1")
            .map(|(t, _)| *t)
            .collect();
        let mut row = Vec::new();
        for (t, l) in log.iter().filter(|(_, l)| l.starts_with("M ")) {
            let lead = keys.iter().find(|k| **k >= *t).map(|k| k - t);
            // ⛔ D2: no mode write the judgement causes, or any other, inside the guard before a key.
            if lead.is_some_and(|x| x < DATA_WRITE_GUARD_MS) {
                inside.push(format!("j{j}: {l} {lead:?} ms before T 1"));
            }
            row.push(format!(
                "{l}@{}",
                lead.map_or("-".into(), |x| format!("{x:.0}"))
            ));
            if l.contains("PKT") && lead.is_some_and(|x| x < 1_000.0) {
                near.push(format!("j{j}: {l} {lead:?} ms before T 1"));
            }
        }
        eprintln!("REVIEW T3 j{j}: {row:?}");
    }
    eprintln!("REVIEW T3 DATA writes under 1 s before a key: {near:?}");
    assert!(
        inside.is_empty(),
        "mode writes inside the guard before a key: {inside:?}"
    );
}

/// D2, the verdict's `M USB` and the re-set directly: with an FT8 over armed, both are held while the
/// slot may still key an over (before 75 %) and inside the guard before the boundary, and while
/// anything is keyed; applied in the window between (11.25 s to 13.0 s into an FT8 slot).
#[test]
fn the_judgements_re_set_and_verdict_wait_for_a_moment_no_over_can_key_in() {
    const MODEL: u32 = 2056;
    let engine = Mutex::new(Engine::new("KD9TAW", "EN52", 0));
    {
        let mut e = engine.lock().unwrap();
        e.set_tier(Tier::Ft8);
        e.set_tx_enabled(true);
    }
    let refused = || {
        engine
            .lock()
            .unwrap()
            .settings()
            .link_refusals
            .refused(MODEL, "PKTUSB")
    };
    let mut state = loop_state();
    state.applied.rig_model = MODEL;
    state.last_mode = "PKTUSB".into();
    state.data_verdict_owed = Some(("PKTUSB", "still reads USB".into()));
    state.data_reset_owed = Some("PKTUSB");
    let slot = 30_000_000.0;
    let rig = Rig::vox();
    for into in [100.0, 5_000.0, 11_000.0, 13_100.0, 14_900.0] {
        state.apply_owed_data_judgement(&engine, &rig, slot + into);
        assert!(!refused(), "verdict applied {into} ms into the slot");
        assert_eq!(
            state.last_mode, "PKTUSB",
            "re-set applied {into} ms into the slot"
        );
    }
    let mut keyed = Rig::vox();
    keyed.keyed = true;
    state.apply_owed_data_judgement(&engine, &keyed, slot + 12_000.0);
    assert!(!refused(), "verdict applied while keyed");
    state.apply_owed_data_judgement(&engine, &rig, slot + 12_000.0);
    assert!(refused(), "the verdict, in the window");
    assert!(state.last_mode.is_empty(), "the re-set, in the window");
    assert!(state.data_verdict_owed.is_none() && state.data_reset_owed.is_none());
}

// ── A write of the mode VFO B already has keeps what the radio confirmed for it ──────────────
// Call CQ forces a retune, and the retune writes the mode (`M`) of the RX VFO. VFO B's mode is not
// changed by writing the mode it was confirmed in, so the key has nothing to write again but split
// on last, and keys once its answer is in, as WSJT-X does.

/// The band changed with TX off and its pre-set taken, then a radio this slow at every split write,
/// and Call CQ with the first over left pending. Returns the bench and the writes up to the key.
fn called_after_the_pre_set(at_ms: f64, delay_ms: u64) -> (Bench<Hamlib>, Vec<String>) {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(at_ms);
    let change = b.qsy_to_40m(|_| {});
    assert_eq!(
        split_writes(&change),
        BAND_CHANGE_PRESET,
        "premise: the pre-set"
    );
    b.radio.vfos.lock().unwrap().split_write_delay_ms = delay_ms;
    b.call_cq_now();
    let key = b.ticks_to_key(800);
    (b, key)
}

/// ⭐ CALL CQ'S OWN MODE WRITE LEAVES THE PRE-SET CONFIRMED. On a radio at 200 ms a write, in either
/// period, the key sends split on last and the key and nothing else, and keys with TX on. It used
/// to send `I, X, S 1`, 600 ms of writes, and was refused with TX halted.
#[test]
fn call_cq_on_a_radio_at_200_ms_a_write_keys_with_only_split_on_last() {
    for (what, at_ms) in [("own period", 2_000.0), ("other period", 17_000.0)] {
        let (b, key) = called_after_the_pre_set(at_ms, 200);
        assert_eq!(split_writes(&key), ["S 1 VFOB", "T 1"], "{what}: {key:?}");
        assert!(b.radio.keyed(), "{what}: the over did not key");
        assert!(b.engine.lock().unwrap().tx_enabled(), "{what}: TX halted");
    }
}

/// On a radio at 800 ms a write the key sends only split on last too, with no TX dial or mode
/// written again, and keys after its answer, 800 ms late, as WSJT-X keys once its writes are done.
#[test]
fn call_cq_on_a_radio_at_800_ms_a_write_keys_late_after_only_split_on_last() {
    for (what, at_ms) in [("own period", 2_000.0), ("other period", 17_000.0)] {
        let (b, key) = called_after_the_pre_set(at_ms, 800);
        assert_eq!(split_writes(&key), ["S 1 VFOB", "T 1"], "{what}: {key:?}");
        assert!(b.radio.keyed(), "{what}: the over did not key");
        assert!(b.engine.lock().unwrap().tx_enabled(), "{what}: TX halted");
    }
}

/// What the radio confirmed for VFO B after one write of the mode, each case from a pre-set taken.
/// The same mode keeps it. Another mode forgets it, and so does a same-mode write the radio refused
/// or one that went out on a connection renewed since it was confirmed.
#[test]
fn only_a_taken_write_of_the_confirmed_mode_keeps_the_split_confirmation() {
    let confirmed = || {
        let mut b = held_and_tx_off();
        let _ = b.step_to_cycle_ms(17_000.0);
        let _ = b.qsy_to_40m(|_| {});
        let held = b.rig.split_confirmed.clone().expect("premise: the pre-set");
        assert_eq!(
            held.tx_mode.as_deref(),
            Some("PKTUSB"),
            "premise: the TX mode"
        );
        (b, held)
    };

    let (mut b, held) = confirmed();
    b.rig.set_mode("PKTUSB", -1).expect("premise: taken");
    assert_eq!(b.rig.split_confirmed, Some(held), "the same mode forgot it");

    let (mut b, _) = confirmed();
    b.rig.set_mode("USB", -1).expect("premise: taken");
    assert_eq!(b.rig.split_confirmed, None, "another mode kept it");

    let (mut b, _) = confirmed();
    b.radio.vfos.lock().unwrap().refuse_m = true;
    assert!(b.rig.set_mode("PKTUSB", -1).is_err(), "premise: refused");
    assert_eq!(b.rig.split_confirmed, None, "a refused write kept it");

    let (mut b, _) = confirmed();
    b.rig.reconnect_for_test();
    b.rig.set_mode("PKTUSB", -1).expect("premise: taken");
    assert_eq!(b.rig.split_confirmed, None, "a renewed connection kept it");
}

/// The control through the loop: another mode written between the pre-set and the key, and the key
/// writes the TX dial and its mode again before it keys.
#[test]
fn another_mode_written_after_the_pre_set_makes_the_key_write_the_tx_dial_again() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    let change = b.qsy_to_40m(|_| {});
    assert_eq!(
        split_writes(&change),
        BAND_CHANGE_PRESET,
        "premise: the pre-set"
    );
    b.rig.set_mode("USB", -1).expect("premise: taken");
    b.call_cq_now();
    let key = b.ticks_to_key(800);
    assert!(b.radio.keyed(), "the over did not key: {key:?}");
    let key = split_writes(&key);
    assert!(
        key.iter().any(|l| l.starts_with("I "))
            && key.contains(&"X PKTUSB -1")
            && key[key.len() - 2..] == ["S 1 VFOB", "T 1"],
        "the key's writes: {key:?}"
    );
}

/// [`called_after_the_pre_set`] on `tier` (FT8 or FT4), the band changed to 40 m at `dial_mhz`:
/// the pre-set taken, then a radio this slow at every split write, and Call CQ.
fn called_after_the_pre_set_on(
    tier: Tier,
    dial_mhz: f64,
    at_ms: f64,
    delay_ms: u64,
) -> (Bench<Hamlib>, Vec<String>) {
    let mut b = held_and_tx_off();
    b.engine.lock().unwrap().set_tier(tier);
    let _ = b.step_to_cycle_ms(at_ms);
    b.engine
        .lock()
        .unwrap()
        .set_frequency(dial_mhz, "40m", "USB");
    let _ = b.ticks(50);
    let tx_dial = (dial_mhz * 1e6).round() as u64 - 500;
    assert!(
        b.rig
            .split_confirmed
            .as_ref()
            .is_some_and(|c| c.tx_hz == Some(tx_dial) && c.tx_mode.as_deref() == Some("PKTUSB")),
        "premise: the pre-set: {:?}",
        b.rig.split_confirmed
    );
    b.radio.vfos.lock().unwrap().split_write_delay_ms = delay_ms;
    b.call_cq_now();
    let key = b.ticks_to_key(800);
    (b, key)
}

/// ⭐ THE FIELD CASE: a radio that took 775 ms to confirm the key's three split writes, about 258 ms
/// each. The pre-set has VFO B on the TX dial and mode, Call CQ writes the RX VFO's mode, and the
/// key now sends split on last alone, one 258 ms write, and keys, on FT8 in either period and on
/// FT4. It used to send `I, X, S 1` again and key 775 ms late (refused, once, when a time limit
/// stood at the key).
#[test]
fn call_cq_on_a_radio_at_258_ms_a_write_keys_with_one_split_write() {
    for (what, tier, dial, at_ms) in [
        ("FT8 own period", Tier::Ft8, 7.074, 2_000.0),
        ("FT8 other period", Tier::Ft8, 7.074, 17_000.0),
        ("FT4 own period", Tier::Ft4, 7.0475, 2_000.0),
        ("FT4 other period", Tier::Ft4, 7.0475, 9_500.0),
    ] {
        let (b, key) = called_after_the_pre_set_on(tier, dial, at_ms, 258);
        assert_eq!(split_writes(&key), ["S 1 VFOB", "T 1"], "{what}: {key:?}");
        assert!(b.radio.keyed(), "{what}: the over did not key");
        assert!(b.engine.lock().unwrap().tx_enabled(), "{what}: TX halted");
    }
}

// ── The confirmation and the DATA-word judgement ─────────────────────────────────────────────
// The judgement's re-set writes the word Nexus already set (`M PKTUSB`) again while receiving; its
// verdict changes the word to the plain twin (`USB`), a different mode. The first must keep what
// the radio confirmed for VFO B, the second must forget it, and no key may go out on VFO B in a
// word Nexus no longer asks for.

/// ⛔ THE JUDGEMENT'S OWED RE-SET IS FOLLOWED BY A DIAL WRITE, WHICH FORGETS. Two plain read-backs
/// after Nexus's own `PKTUSB` owe a re-set of the same word; it goes out while receiving, at the
/// tail of a period (`apply_owed_data_judgement`), between two overs whose split the radio
/// confirmed. Its `M PKTUSB` alone would keep the confirmation, but the receive-time retune puts
/// the dial back after any mode write it makes (for a radio whose dial moves with its mode), and a
/// dial write may have moved VFO B: the next key writes the TX dial and mode again before split
/// on last, never keying on a VFO B it no longer knows.
#[test]
fn the_data_words_owed_reset_and_its_dial_write_make_the_next_key_write_vfo_b_again() {
    let mut b = hamlib_bench(SplitMode::Rig, 1441.0, None);
    let owe_at = b.slot + 16_000.0;
    let mut owed = false;
    let overs = b.overs_hooked(
        2,
        |_| {},
        |t, state| {
            if !owed && t >= owe_at {
                owed = true;
                state.data_reset_owed = Some("PKTUSB");
            }
        },
    );
    assert!(owed, "premise: the re-set was owed");
    assert_eq!(
        overs[0].rx,
        ["M PKTUSB -1", "F 14074000"],
        "premise: the re-set and its dial went out while receiving"
    );
    assert_eq!(
        split_writes(&overs[1].key),
        ["I 14073500", "X PKTUSB -1", "S 1 VFOB", "T 1"],
        "the key after the re-set: {:?}",
        overs[1].key
    );
}

/// ⛔ THE VERDICT'S PLAIN WORD FORGETS IT. The silent link (SDR Console: `PKTUSB` answered `RPRT 0`,
/// read back `USB`) under Split = Rig. Once the word is condemned, the verdict's `M USB` is another
/// mode than VFO B was confirmed in, so the next key writes the TX dial and `X USB` before split on
/// last, and no key after it writes or keys behind a DATA word.
#[test]
fn rig_split_on_a_silent_link_writes_vfo_b_in_usb_after_the_verdict() {
    const MODEL: u32 = 990_406;
    let mut b = data_word_bench(SplitMode::Rig, MODEL, DataAnswer::Ignores);
    let overs = b.overs(3);
    assert!(refused(&b, MODEL, "PKTUSB"), "premise: the verdict");
    let verdict = overs
        .iter()
        .position(|o| o.rx.iter().any(|l| l == "M USB -1"))
        .expect("premise: the verdict's USB went out while receiving");
    let after = &overs[verdict + 1].key;
    let w = split_writes(after);
    assert!(
        w.iter().any(|l| l.starts_with("I ")) && w.ends_with(&["X USB -1", "S 1 VFOB", "T 1"]),
        "the key after the verdict: {after:?}"
    );
    for (i, o) in overs.iter().enumerate().skip(verdict + 1) {
        assert!(
            o.key.iter().all(|l| !l.contains("PKT")),
            "over {}: a DATA word after the verdict: {:?}",
            i + 1,
            o.key
        );
    }
}

/// ⛔ A VERDICT BETWEEN THE PRE-SET AND THE KEY. The pre-set confirmed VFO B in `PKTUSB`; the link
/// is then found not to take it, so the word is `USB`. Call CQ's retune writes `M USB`, another mode,
/// which forgets the confirmation, and the key writes the TX dial and `X USB` again before split on
/// last: VFO B never keys in the word Nexus no longer asks for.
#[test]
fn a_verdict_after_the_pre_set_makes_the_key_write_vfo_b_in_usb() {
    let mut b = held_and_tx_off();
    let _ = b.step_to_cycle_ms(17_000.0);
    let change = b.qsy_to_40m(|_| {});
    assert_eq!(
        split_writes(&change),
        BAND_CHANGE_PRESET,
        "premise: the pre-set"
    );
    {
        let mut e = b.engine.lock().unwrap();
        let model = e.settings().rig_model;
        assert!(e.refuse_link_data_word(model, "PKTUSB"), "premise: refused");
        assert_eq!(e.rig_mode_effective(), "USB", "premise: the word is USB");
    }
    b.call_cq_now();
    let key = b.ticks_to_key(800);
    assert!(b.radio.keyed(), "the over did not key: {key:?}");
    assert!(!key.iter().any(|l| l.contains("PKT")), "{key:?}");
    let w = split_writes(&key);
    assert_eq!(
        w[w.len() - 4..],
        ["I 7073500", "X USB -1", "S 1 VFOB", "T 1"],
        "the key's writes: {key:?}"
    );
}

// ── A radio left in split by someone else: never keyed out of its old VFO B ──────────────────
// The radio can come to Nexus already in split, VFO B somewhere Nexus never wrote: left there by
// an earlier session, by another program, or by the radio's own SPLIT key. WSJT-X 3.0.2 writes the
// TX frequency before every key with split on (`Transceiver/TransceiverBase.cpp:165-171`, "or
// about to tx split"), XIT 0 included (`widgets/mainwindow.cpp:12378-12387`), so it never keys a
// VFO B it did not write this session for this dial. With Split Operation = Rig on the FT screens
// Nexus does the same: an over never keys unless Nexus wrote the split and the radio confirmed
// it for the current dial on this connection, whatever the TX offset; and letting go of the split
// there turns it off, never putting back a VFO B Nexus found. The radio here models its own split
// flag and VFO B and says where each key transmitted from.

/// The 12 m FT8 dial, the 10 m one, and the 10 m TX dial an earlier session left on VFO B (the
/// 10 m dial with a 1008 Hz offset's -500 Hz step).
const FT8_12M_DIAL: u64 = 24_915_000;
const FT8_10M_DIAL: u64 = 28_074_000;
const STALE_10M_VFO_B: u64 = 28_073_500;

/// A station on `mhz` (band `band`) in `tier` at `tx_hz`, Split Operation `split`, nothing sent.
fn engine_at(split: SplitMode, tier: Tier, mhz: f64, band: &str, tx_hz: f32) -> Arc<Mutex<Engine>> {
    let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
    {
        let mut e = engine.lock().unwrap();
        e.set_license_class("extra");
        let mut s = e.settings().clone();
        s.split_mode = split;
        e.apply_settings(s);
        e.set_tier(tier);
        e.set_frequency(mhz, band, "USB");
        e.set_tx_offset(tx_hz);
    }
    engine
}

/// [`engine_at`] calling CQ, the snappy first over drained so the first own boundary keys it.
fn cq_engine_at(
    split: SplitMode,
    tier: Tier,
    mhz: f64,
    band: &str,
    tx_hz: f32,
) -> Arc<Mutex<Engine>> {
    let engine = engine_at(split, tier, mhz, band, tx_hz);
    {
        let mut e = engine.lock().unwrap();
        e.start_cq(None).expect("Call CQ");
        let _ = e.take_immediate_tx();
    }
    engine
}

/// The radio on 12 m in FT8, still in the split an earlier session left on 10 m (VFO B on
/// 28.0735 MHz), Split Operation = Rig, the TX offset at `tx_hz`.
fn left_in_10m_split_on_12m(tx_hz: f32) -> Bench<Hamlib> {
    let engine = cq_engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", tx_hz);
    hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B))
}

/// The split and TX VFO writes among `writes`, owned.
fn split_writes_owned(writes: &[String]) -> Vec<String> {
    writes
        .iter()
        .filter(|l| l.starts_with(['S', 'I', 'X']))
        .cloned()
        .collect()
}

/// Every write the radio was sent, in order.
fn writes_of(r: &Hamlib) -> Vec<String> {
    r.sent().into_iter().filter(|l| !l.ends_with('?')).collect()
}

/// The split and TX VFO writes before the first key, in order.
fn split_writes_before_first_key(r: &Hamlib) -> Vec<String> {
    let w = writes_of(r);
    let key = w.iter().position(|l| l == "T 1").unwrap_or(w.len());
    w[..key]
        .iter()
        .filter(|l| l.starts_with(['S', 'I', 'X']))
        .cloned()
        .collect()
}

/// Whether the split writes before the first key end with the radio taking the RX dial `dial`
/// as its TX dial and split on last: WSJT-X's XIT 0 (split on, VFO B on the dial, its mode,
/// split on).
fn ends_with_xit_0_on(writes: &[String], dial: u64) -> bool {
    let i = format!("I {dial}");
    let at = writes.iter().rposition(|l| *l == i);
    at.is_some_and(|at| {
        writes[at + 1..].last().map(String::as_str) == Some("S 1 VFOB")
            && writes[..at].iter().any(|l| l == "S 1 VFOB")
    })
}

/// ⛔ AN OVER IN 1500-1999 Hz NEVER KEYS OUT OF A SPLIT THE RADIO WAS LEFT IN. The radio is in
/// split from an earlier 10 m session, VFO B on 28.0735 MHz; Nexus is on 12 m with the TX offset at
/// 1958 Hz, which needs no shift, and holds no split on this connection. Nexus used to write
/// nothing for such an over ("no shift and nothing held") and keyed: the radio transmitted on
/// 10 m. Now split, VFO B on the 12 m dial and split on last go before the key, every one taken,
/// and the radio transmits on 12 m.
#[test]
fn an_unheld_in_window_over_never_keys_out_of_a_split_the_radio_was_left_in() {
    let mut b = left_in_10m_split_on_12m(1958.0);
    let overs = b.overs(1);
    let before = split_writes_before_first_key(&b.radio);
    assert!(
        ends_with_xit_0_on(&before, FT8_12M_DIAL),
        "the over keyed without VFO B written on the 12 m dial: {before:?} {overs:?}"
    );
    let v = b.radio.vfos.lock().unwrap();
    assert_eq!(
        v.tx_at_key,
        [FT8_12M_DIAL],
        "the radio transmitted out of the old VFO B"
    );
}

/// ⭐ A BAND CHANGE PRE-SETS THE SPLIT WHATEVER THE TX OFFSET. Connected on 10 m with the radio
/// still in its old split and the TX offset at 1958 Hz (no shift), the band changes to 12 m while
/// the station receives, well clear of the next boundary. The pre-set used to be cancelled for an
/// over that needs no shift with no split held, so nothing was written and the over keyed out of
/// the 10 m VFO B. Now split on, VFO B on the 12 m dial, its mode and split on last go while it
/// receives, and the over keys on 12 m.
#[test]
fn a_band_change_with_an_in_window_offset_still_presets_the_split() {
    let engine = cq_engine_at(SplitMode::Rig, Tier::Ft8, 28.074, "10m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_10M_DIAL, Some(STALE_10M_VFO_B));
    let _ = b.ticks(100);
    b.engine.lock().unwrap().set_frequency(24.915, "12m", "USB");
    let change: Vec<String> = b
        .ticks(250)
        .into_iter()
        .filter(|l| l.starts_with(['S', 'I', 'X', 'T']))
        .collect();
    assert!(
        !change.iter().any(|l| l == "T 1"),
        "premise: nothing keyed while receiving: {change:?}"
    );
    assert!(
        change.ends_with(&[
            "S 1 VFOB".to_string(),
            "I 24915000".to_string(),
            "X PKTUSB -1".to_string(),
            "S 1 VFOB".to_string(),
        ]),
        "the 12 m split not pre-set at the band change: {change:?}"
    );
    {
        let v = b.radio.vfos.lock().unwrap();
        assert_eq!(
            (v.split, v.b),
            (true, FT8_12M_DIAL),
            "VFO B before the over"
        );
    }
    b.call_cq_now();
    let key = b.ticks_to_key(1_600);
    assert!(b.radio.keyed(), "premise: the over keyed: {key:?}");
    assert_eq!(
        b.radio.vfos.lock().unwrap().tx_at_key,
        [FT8_12M_DIAL],
        "the radio transmitted off 12 m"
    );
}

/// ⛔ LETTING GO OF THE SPLIT ON THE FT SCREENS NEVER PUTS BACK A VFO B ON ANOTHER BAND. The radio
/// came in split on 10 m (VFO B 28.0735 MHz) and Nexus is on 12 m, the TX offset at 1353 Hz (a
/// -500 Hz step). Nexus used to take that split for the operator's own and put it back, `S 1 VFOB`
/// and `I 28073500`, every time it let go of its own: after a refused over, at a band change and
/// as Nexus stopped, so the stale split came back for the next over and the next session. Now each
/// of those turns split off (`S 0 VFOA`) and 28.0735 MHz is never written.
#[test]
fn a_release_never_restores_a_split_on_another_band() {
    let stale = format!("I {STALE_10M_VFO_B}");
    // A refused over: the radio refuses VFO B's dial, so nothing keys and the split is let go of.
    let mut b = left_in_10m_split_on_12m(1353.0);
    b.radio.vfos.lock().unwrap().refuse_i = true;
    let _ = b.ticks(900);
    let w = writes_of(&b.radio);
    assert!(!w.iter().any(|l| l == "T 1"), "premise: refused: {w:?}");
    assert!(
        !w.contains(&stale),
        "a refused over: the 10 m VFO B put back: {w:?}"
    );
    assert!(
        !b.radio.vfos.lock().unwrap().split,
        "a refused over: the radio left in split: {w:?}"
    );

    // Nexus stopping, after an over that held the split.
    let mut b = left_in_10m_split_on_12m(1353.0);
    let _ = b.overs(1);
    let before = b.radio.sent().len();
    b.state
        .stop_for_shutdown(&b.engine, &mut b.backend, &mut b.rig);
    let w: Vec<String> = b.radio.sent()[before..]
        .iter()
        .filter(|l| !l.ends_with('?'))
        .cloned()
        .collect();
    assert_eq!(w, ["T 0", "S 0 VFOA"], "Nexus stopping");
    assert!(
        !b.radio.vfos.lock().unwrap().split,
        "stopping: left in split"
    );

    // A band change (12 m to 15 m), after an over that held the split.
    let mut b = left_in_10m_split_on_12m(1353.0);
    let _ = b.overs(1);
    b.engine.lock().unwrap().set_frequency(21.074, "15m", "USB");
    let w: Vec<String> = b
        .ticks(3)
        .into_iter()
        .filter(|l| l.starts_with(['S', 'I']))
        .collect();
    assert_eq!(w, ["S 0 VFOA"], "a band change");
    assert!(
        !writes_of(&b.radio).contains(&stale),
        "the 10 m VFO B written: {:?}",
        writes_of(&b.radio)
    );
}

/// ⛔ A SESSION LEFT IN SPLIT DOES NOT LEAVE THE NEXT ONE IN IT. Session one starts with the radio
/// already in split, works 10 m with Split Operation = Rig (VFO B 28.0735 MHz) and stops: the radio
/// ends with split off. Session two connects on 12 m with the TX offset at 1958 Hz (no shift) and
/// keys on 12 m, never out of the 10 m VFO B. Before, session one's stop put the split it found
/// back on, and session two's first overs went out on 10 m.
#[test]
fn a_session_left_in_split_does_not_leave_the_next_session_in_split() {
    let engine = cq_engine_at(SplitMode::Rig, Tier::Ft8, 28.074, "10m", 1008.0);
    let mut one = hamlib_bench_on(engine, FT8_10M_DIAL, Some(STALE_10M_VFO_B));
    let _ = one.overs(1);
    assert_eq!(
        one.radio.vfos.lock().unwrap().tx_at_key,
        [STALE_10M_VFO_B],
        "premise: session one transmitted on its own 10 m TX dial"
    );
    one.state
        .stop_for_shutdown(&one.engine, &mut one.backend, &mut one.rig);
    assert!(
        !one.radio.vfos.lock().unwrap().split,
        "session one left the radio in split: {:?}",
        writes_of(&one.radio)
    );

    // Session two: a new loop and link to the same radio, now on 12 m; session one's link closed.
    let Bench { radio, rig, .. } = one;
    drop(rig);
    radio.vfos.lock().unwrap().tx_at_key.clear();
    radio.peer.lines.lock().unwrap().clear();
    let engine = cq_engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let rig = Rig::rigctld(&radio.peer.address);
    let mut two = Bench::new(engine, loop_state(), rig, radio);
    let _ = two.overs(1);
    assert_eq!(
        two.radio.vfos.lock().unwrap().tx_at_key,
        [FT8_12M_DIAL],
        "session two transmitted off 12 m: {:?}",
        writes_of(&two.radio)
    );
}

/// ⛔ FT2, WHERE NOTHING CAN BE PRE-SET, WRITES THE SPLIT AT THE KEY. The radio left in its 10 m
/// split, Nexus on 12 m in FT2 at 1958 Hz (no shift). FT2's 3.75 s slot is shorter than the
/// pre-set's lead, so the over's key writes split on, VFO B on the 12 m dial, its mode and split on
/// last, and the radio transmits on 12 m.
#[test]
fn an_ft2_over_writes_the_split_at_the_key_and_never_keys_the_old_vfo_b() {
    let engine = cq_engine_at(SplitMode::Rig, Tier::Ft2, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    let key = b.ticks_to_key(1_000);
    assert!(b.radio.keyed(), "premise: FT2 keyed: {key:?}");
    let before = split_writes_before_first_key(&b.radio);
    assert!(
        ends_with_xit_0_on(&before, FT8_12M_DIAL),
        "FT2: keyed without VFO B written on the 12 m dial: {before:?}"
    );
    assert_eq!(
        b.radio.vfos.lock().unwrap().tx_at_key,
        [FT8_12M_DIAL],
        "FT2: the radio transmitted out of the old VFO B"
    );
}

/// ⛔ A LATE START RIGHT AFTER CONNECTING WRITES THE SPLIT AT THE KEY. The radio left in its 10 m
/// split, Nexus on 12 m in FT8 at 1958 Hz (no shift), connected 2 s into this station's own slot
/// with Call CQ pressed at once: no quiet moment comes before the key, so nothing is pre-set. The
/// key writes split on, VFO B on the 12 m dial, its mode and split on last, and the radio
/// transmits on 12 m.
#[test]
fn a_late_start_right_after_connecting_writes_the_split_at_the_key() {
    let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    b.t = b.slot + 2_000.0;
    b.call_cq_now();
    let key = b.ticks_to_key(100);
    assert!(b.radio.keyed(), "premise: the late start keyed: {key:?}");
    let before = split_writes_before_first_key(&b.radio);
    assert!(
        ends_with_xit_0_on(&before, FT8_12M_DIAL),
        "late start: keyed without VFO B written on the 12 m dial: {before:?}"
    );
    assert_eq!(
        b.radio.vfos.lock().unwrap().tx_at_key,
        [FT8_12M_DIAL],
        "late start: the radio transmitted out of the old VFO B"
    );
}

/// ⭐ A SLOW RADIO KEYS LATE, AFTER EVERY SPLIT WRITE IS CONFIRMED, NEVER BEFORE. A radio at 190 ms a
/// split line (an FTDX10 behind Hamlib) and one at 300 ms, connected 2 s before this station's own
/// slot, so nothing is pre-set and the first over writes the whole cold split at its key: split
/// on, VFO B on the TX dial, its mode, split on last, about 0.8 s and 1.2 s. Every one is answered
/// before the key, which then goes out late, on the 12 m TX dial, and TX stays on. Before, the
/// first over was refused past a 500 ms limit and TX halted, and every first over after it again.
#[test]
fn a_slow_radio_keys_its_first_over_late_after_every_split_write_is_confirmed() {
    for ms in [190, 300] {
        let engine = cq_engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1353.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
        b.rig.test_reply_deadline_ms = Some(2_000);
        b.radio.vfos.lock().unwrap().split_write_delay_ms = ms;
        // No quiet moment with the pre-set's lead before the first own boundary.
        b.t = b.slot - 2_000.0;
        let key = b.ticks_to_key(150);
        assert!(b.radio.keyed(), "{ms} ms: the over did not key: {key:?}");
        assert_eq!(
            split_writes(&key),
            ["S 1 VFOB", "I 24914500", "X PKTUSB -1", "S 1 VFOB", "T 1"],
            "{ms} ms: the key before every split write was answered"
        );
        assert_eq!(
            b.radio.vfos.lock().unwrap().tx_at_key,
            [24_914_500],
            "{ms} ms: keyed off the 12 m TX dial"
        );
        let e = b.engine.lock().unwrap();
        assert!(e.tx_enabled(), "{ms} ms: TX halted");
        assert_eq!(
            e.snapshot().radio.slot_key_refused,
            None,
            "{ms} ms: refused"
        );
    }
}

// ── Every key on the digital screens, not only an FT over ─────────────────────────────────────
// WSJT-X writes the TX frequency at its start and at every band change for every mode with split
// on, XIT 0 where the mode has none (`widgets/mainwindow.cpp:12378-12387`), and before every key
// with split on (`Transceiver/TransceiverBase.cpp:165-171`). So on the digital screens with Split
// Operation = Rig, a Tune, the operator's PTT, a CW ID and an over in any slot mode go out only
// once Nexus has put split on with VFO B on the dial and the radio has confirmed it, or not at all.

/// Where `b`'s radio transmitted, and the split writes before its first key (`T 1`, or a CW word
/// its own keyer sends), after up to `n` ticks.
fn keyed_after(b: &mut Bench<Hamlib>, n: usize) -> (Vec<u64>, Vec<String>) {
    for _ in 0..n {
        let _ = b.ticks(1);
        if !b.radio.vfos.lock().unwrap().tx_at_key.is_empty() {
            break;
        }
    }
    let at = b.radio.vfos.lock().unwrap().tx_at_key.clone();
    let w = b.radio.peer.lines.lock().unwrap().clone();
    let key = w
        .iter()
        .position(|l| l == "T 1" || l.starts_with("b "))
        .unwrap_or(w.len());
    (at, split_writes_owned(&w[..key]))
}

/// ⛔ A KEY THAT IS NOT A SLOT OVER, RIGHT AFTER CONNECTING, NEVER GOES OUT OF THE OLD VFO B. The
/// radio left in its 10 m split, Nexus on 12 m on the FT8 and FT2 screens, Split Operation = Rig:
/// Tune, the operator's PTT and a CW word on the first tick, before any pre-set. Each one used to
/// key at once with nothing written, out of the 10 m VFO B. Now split on, VFO B on the 12 m dial,
/// its mode and split on last go first, and the radio transmits on 12 m.
#[test]
fn a_non_slot_key_right_after_connecting_never_keys_the_old_vfo_b() {
    type Press = fn(&mut Engine);
    let presses: [(&str, Press); 3] = [
        ("Tune", |e| e.set_tune(true)),
        ("PTT", |e| e.set_ptt(true)),
        ("a CW word", |e| {
            let mycall = e.settings().mycall.clone();
            e.send_cw(&mycall);
        }),
    ];
    for tier in [Tier::Ft8, Tier::Ft2] {
        for (what, press) in presses {
            let what = format!("{tier:?}, {what}");
            let engine = engine_at(SplitMode::Rig, tier, 24.915, "12m", 1958.0);
            let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
            {
                let mut e = b.engine.lock().unwrap();
                e.set_tx_enabled(true); // the PTT keys only with TX on, as Monitor gates it
                press(&mut e);
            }
            let (at, before) = keyed_after(&mut b, 50);
            assert!(
                !at.contains(&STALE_10M_VFO_B),
                "{what}: keyed out of the old 10 m VFO B: {before:?}"
            );
            assert_eq!(
                at.first(),
                Some(&FT8_12M_DIAL),
                "{what}: {:?}",
                b.radio.sent()
            );
            assert!(
                ends_with_xit_0_on(&before, FT8_12M_DIAL),
                "{what}: keyed without VFO B written on the dial: {before:?}"
            );
        }
    }
}

/// ⛔ AN OVER IN A SLOT MODE SPLIT OPERATION HAS NO SHIFT FOR NEVER KEYS THE OLD VFO B EITHER.
/// MSK144, Q65, JT65 and FST4 on 12 m, the radio left in its 10 m split: each first over used to
/// key with nothing written, out of the 10 m VFO B. Now VFO B is on the 12 m dial, written and
/// confirmed, before the key. The radio connects 14.9 s before this station's own period, and as it
/// begins, where the key's own writes are the only ones there can be.
#[test]
fn an_over_in_any_slot_mode_never_keys_the_old_vfo_b() {
    for (tier, lead_ms) in [Tier::Msk144, Tier::Q65, Tier::Jt65, Tier::Fst4]
        .into_iter()
        .flat_map(|tier| [(tier, 14_900.0), (tier, 0.0)])
    {
        let what = format!("{tier:?}, {lead_ms} ms ahead");
        let engine = cq_engine_at(SplitMode::Rig, tier, 24.915, "12m", 1500.0);
        let own_turn_ms = 2_000.0 * engine.lock().unwrap().active_slot_secs();
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
        // The start of an own period of this mode, whose length is its own (FST4's is 120 s), and
        // 5 min or more ahead of the real clock, so a loaded machine running the ticks slowly never
        // lets the real clock overtake it.
        b.slot = ((now_unix_ms() + 300_000.0) / own_turn_ms).ceil() * own_turn_ms;
        b.t = b.slot - lead_ms;
        let (at, before) = keyed_after(&mut b, 1_000);
        assert!(!at.is_empty(), "{what}: premise: keyed");
        let into_ms = b.t - 20.0 - b.slot;
        assert!(
            (0.0..20.0).contains(&into_ms),
            "{what}: premise: keyed as the period begins, not {into_ms} ms into it"
        );
        assert_eq!(
            at.first(),
            Some(&FT8_12M_DIAL),
            "{what}: keyed off 12 m: {before:?}"
        );
        assert!(
            ends_with_xit_0_on(&before, FT8_12M_DIAL),
            "{what}: keyed without VFO B written on the dial: {before:?}"
        );
    }
}

/// ⭐ THE PRE-SET IS OWED AT CONNECT AND AT EVERY RECONNECT, WITH NO BAND CHANGE. The radio left in
/// its 10 m split, Nexus on 12 m with TX off: within the first seconds, while it receives, split
/// on, VFO B on the 12 m dial, its mode and split on last. The link then drops and the radio is
/// put back in its 10 m split meanwhile: the new connection writes VFO B on the dial again.
#[test]
fn the_pre_set_is_owed_at_connect_and_at_every_reconnect() {
    let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    let first = split_writes(&b.ticks(100))
        .into_iter()
        .map(String::from)
        .collect::<Vec<_>>();
    assert_eq!(
        first,
        ["S 1 VFOB", "I 24915000", "X PKTUSB -1", "S 1 VFOB"],
        "at connect"
    );
    {
        let mut v = b.radio.vfos.lock().unwrap();
        assert_eq!((v.split, v.b), (true, FT8_12M_DIAL), "premise: pre-set");
        v.b = STALE_10M_VFO_B;
    }
    b.rig.reconnect_for_test();
    let again = b.ticks(100);
    assert!(
        split_writes(&again).ends_with(&["I 24915000", "X PKTUSB -1", "S 1 VFOB"]),
        "at the reconnect: {again:?}"
    );
    assert_eq!(b.radio.vfos.lock().unwrap().b, FT8_12M_DIAL);
}

/// ⛔ THE PRE-SET WAITS WHILE CW IS KEYING OR THE PC MICROPHONE IS OPEN, as it waits for an over or
/// a tune: split writes under a carrier are a synthesiser re-lock on the air. Nothing is written
/// while CW keys or in its hang time, and the pre-set goes once both have ended. The PC microphone
/// opens only for a Phone over, so it is asked of the pre-set's own decision directly.
#[test]
fn the_pre_set_waits_for_cw_and_the_pc_microphone() {
    let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    let quiet_at = b.t + 3_000.0;
    // Held on every tick (the loop's own CW stop at its start clears the keying time).
    let mut during = Vec::new();
    for _ in 0..140 {
        b.state.cw_keying_until = quiet_at - 1_000.0; // and its 1 s hang
        during.extend(b.ticks(1));
    }
    assert!(
        !during.iter().any(|l| l.starts_with(['S', 'I', 'X'])),
        "written while CW keyed: {during:?}"
    );
    while b.t < quiet_at {
        let _ = b.ticks(1);
    }
    let after = b.ticks(100);
    assert!(
        after.iter().any(|l| l == "I 24915000"),
        "no pre-set once CW ended: {after:?}"
    );

    let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    let _ = b.ticks(5); // connected, the dial seen, the pre-set owed and not yet settled
    let now = b.t + 400.0;
    let due = |b: &mut Bench<Hamlib>| {
        let e = b.engine.lock().unwrap();
        b.state
            .preset_rig_split_due(&e, &b.rig, now, 10_000.0, false)
            .is_some()
    };
    b.state.pc_mic_open = Some(("mic".to_string(), 0));
    assert!(!due(&mut b), "due with the PC microphone open");
    b.state.pc_mic_open = None;
    assert!(due(&mut b), "premise: due once it is closed");
}

// ── The second TX review: a late start past its period, a loop hold with no rig hold, a Tune at a
// band change, a radio switch ───────────────────────────────────────────────────────────────────

/// ⛔ A LATE START NEVER PLAYS PAST ITS PERIOD EITHER. FT2 on 12 m, the radio at 1.1 s a split write,
/// Call CQ 200 ms into this station's own slot, nothing pre-set yet: the four cold writes take
/// about 4.4 s, so the key comes past FT2's 3.75 s period, and nothing plays. It used to play the
/// whole over from the key, in the other station's period.
#[test]
fn a_late_start_whose_split_writes_run_past_its_period_plays_nothing() {
    let engine = engine_at(SplitMode::Rig, Tier::Ft2, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    b.rig.test_reply_deadline_ms = Some(3_000);
    // The loop running a moment first, as it always is before Call CQ, then the slow radio.
    b.t = b.slot + 100.0;
    let _ = b.ticks(5);
    b.radio.vfos.lock().unwrap().split_write_delay_ms = 1_100;
    b.call_cq_now();
    let started = std::time::Instant::now();
    let key = b.ticks_to_key(5);
    let took = started.elapsed();
    assert!(
        took >= std::time::Duration::from_millis(3_750),
        "premise: the writes ran past the period: {took:?} {key:?}"
    );
    assert!(
        b.backend.played.is_empty(),
        "played {} samples past the period: {key:?}",
        b.backend.played.len()
    );
}

/// ⛔ A HOLD THE LOOP BELIEVES IN AND THE RIG DOES NOT STILL WRITES THE DIAL'S SPLIT FIRST. The loop
/// holds a split on 12 m (`audio_rig_split`) that this link never took (`tx_split_held` false: a
/// rebuild replaced the rig without a let-go), the radio left in its 10 m split: a Tune writes
/// split on, VFO B on the 12 m dial, its mode and split on last before its key.
#[test]
fn a_loop_hold_without_a_rig_hold_writes_the_dials_split_before_a_tune() {
    let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    b.state.audio_rig_split = true;
    b.state.rig_split_dial = FT8_12M_DIAL;
    assert!(!b.rig.tx_split_held, "premise");
    {
        let mut e = b.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.set_tune(true);
    }
    let (at, before) = keyed_after(&mut b, 50);
    assert_eq!(
        at.first(),
        Some(&FT8_12M_DIAL),
        "keyed off 12 m: {before:?}"
    );
    assert!(
        ends_with_xit_0_on(&before, FT8_12M_DIAL),
        "keyed without the 12 m split first: {before:?}"
    );
}

/// ⛔ A TUNE ON THE TICK OF A BAND CHANGE WRITES THE NEW BAND'S SPLIT FIRST. A split held on 10 m,
/// the band changed to 12 m and Tune pressed in the same moment, before the loop's quiet point lets
/// go of the 10 m split: the Tune lets go of it, then writes split on, VFO B on the 12 m dial, its
/// mode and split on last, and only then keys, on 12 m.
#[test]
fn a_tune_at_a_band_change_writes_the_new_bands_split_before_its_key() {
    let engine = cq_engine_at(SplitMode::Rig, Tier::Ft8, 28.074, "10m", 1008.0);
    let mut b = hamlib_bench_on(engine, FT8_10M_DIAL, Some(STALE_10M_VFO_B));
    let _ = b.overs(1);
    assert!(b.state.audio_rig_split, "premise: held on 10 m");
    b.radio.vfos.lock().unwrap().tx_at_key.clear();
    b.radio.peer.lines.lock().unwrap().clear();
    {
        let mut e = b.engine.lock().unwrap();
        e.set_frequency(24.915, "12m", "USB");
        e.set_tx_enabled(true);
        e.set_tune(true);
    }
    let (at, before) = keyed_after(&mut b, 50);
    assert_eq!(
        at.first(),
        Some(&FT8_12M_DIAL),
        "the tune keyed off 12 m: {before:?}"
    );
    assert!(
        ends_with_xit_0_on(&before, FT8_12M_DIAL),
        "the tune keyed without the 12 m split first: {before:?}"
    );
}

/// ⭐ A RADIO SWITCH OWES THE PRE-SET EVEN ON THE SAME BAND. The pre-set has gone at connect; the
/// loop then hands over to another radio on an already-open link (the radio pool's handoff), the
/// dial unchanged, the new radio in its own stale split. The new radio gets its split for the dial
/// while the station receives, so its first over does not write it cold at the key.
#[test]
fn a_radio_switch_on_the_same_band_owes_the_pre_set() {
    let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    let _ = b.ticks(100);
    assert_eq!(
        b.radio.vfos.lock().unwrap().b,
        FT8_12M_DIAL,
        "premise: pre-set"
    );
    // The handoff: what this loop held is forgotten, and the new radio holds nothing confirmed.
    b.state.reset_for_handoff();
    b.rig.tx_split_held = false;
    b.rig.split_confirmed = None;
    {
        let mut v = b.radio.vfos.lock().unwrap();
        v.split = true;
        v.b = STALE_10M_VFO_B;
    }
    let after = b.ticks(100);
    assert!(
        split_writes(&after).ends_with(&["S 1 VFOB", "I 24915000", "X PKTUSB -1", "S 1 VFOB"]),
        "no pre-set after the switch: {after:?}"
    );
}

/// ⛔ A PTT ON THE TICK OF A BAND CHANGE LETS GO OF THE OLD BAND'S SPLIT AND WRITES THE NEW ONE'S
/// BEFORE ITS KEY. The PTT is applied ahead of the loop's quiet point in the tick, so it finds the
/// 10 m hold still standing with the dial already on 12 m (`RadioLoop::ready_held_rig_split`): it
/// turns split off, then writes split on, VFO B on the 12 m dial, its mode and split on last, and
/// only then keys, on 12 m. (A Tune is applied after the quiet point, which lets go first.)
#[test]
fn a_ptt_at_a_band_change_lets_go_and_writes_the_new_bands_split_before_its_key() {
    let engine = cq_engine_at(SplitMode::Rig, Tier::Ft8, 28.074, "10m", 1008.0);
    let mut b = hamlib_bench_on(engine, FT8_10M_DIAL, Some(STALE_10M_VFO_B));
    let _ = b.overs(1);
    assert!(b.state.audio_rig_split, "premise: held on 10 m");
    b.radio.vfos.lock().unwrap().tx_at_key.clear();
    b.radio.peer.lines.lock().unwrap().clear();
    {
        let mut e = b.engine.lock().unwrap();
        e.set_frequency(24.915, "12m", "USB");
        e.set_tx_enabled(true);
        e.set_ptt(true);
    }
    let (at, before) = keyed_after(&mut b, 50);
    assert_eq!(
        at.first(),
        Some(&FT8_12M_DIAL),
        "the PTT keyed off 12 m: {before:?}"
    );
    assert_eq!(
        before.first().map(String::as_str),
        Some("S 0 VFOA"),
        "premise: the 10 m split let go before the key: {before:?}"
    );
    assert!(
        ends_with_xit_0_on(&before, FT8_12M_DIAL),
        "the PTT keyed without the 12 m split first: {before:?}"
    );
}

/// ⛔ A PTT, A TUNE OR A CW WORD LET GO OF DURING ITS SPLIT WRITES KEYS NOTHING. The radio left in its
/// 10 m split, Nexus on 12 m, the radio at 300 ms a split write: the press writes split on, VFO B on
/// the dial, its mode and split on last first, about 1.2 s, and the operator lets go (the PTT
/// released, Tune turned off, CW stopped) 400 ms into them. It used to key anyway, for about a tick,
/// once the writes were done. Now nothing keys.
#[test]
fn a_ptt_let_go_of_during_its_split_writes_keys_nothing() {
    let_go_during_the_split_writes(
        "PTT",
        |e| e.set_ptt(true),
        |e| e.set_ptt(false),
        |l| l == "T 1",
    );
}

/// [`a_ptt_let_go_of_during_its_split_writes_keys_nothing`] for Tune turned off.
#[test]
fn a_tune_turned_off_during_its_split_writes_keys_nothing() {
    let_go_during_the_split_writes(
        "Tune",
        |e| e.set_tune(true),
        |e| e.set_tune(false),
        |l| l == "T 1",
    );
}

/// [`a_ptt_let_go_of_during_its_split_writes_keys_nothing`] for a CW word stopped.
#[test]
fn a_cw_word_stopped_during_its_split_writes_keys_nothing() {
    let_go_during_the_split_writes(
        "a CW word",
        |e| {
            let mycall = e.settings().mycall.clone();
            e.send_cw(&mycall);
        },
        |e| e.stop_cw(),
        |l| l == "T 1" || l.starts_with("b "),
    );
}

/// [`a_ptt_let_go_of_during_its_split_writes_keys_nothing`] for a program's voice memory, with TX
/// turned off meanwhile.
#[test]
fn a_voice_memory_with_tx_turned_off_during_its_split_writes_plays_nothing() {
    let_go_during_the_split_writes(
        "a voice memory",
        |e| assert!(e.request_voice_mem(1), "premise: accepted"),
        |e| e.set_tx_enabled(false),
        |l| l.starts_with("\\send_voice_mem"),
    );
}

/// ⛔ Once a program's voice memory has asked what the radio owes the S-meter's reader, no read of
/// the reader's can begin through the split writes the PLAY then makes, so the PLAY never goes out
/// behind one: the radio owes nothing when `\send_voice_mem` is sent. The scene of
/// [`let_go_during_the_split_writes`] (12 m, the radio left in its 10 m split, 300 ms a split write), with a reader's gate on the loop and the rig
/// before every tick, open, as the loop leaves one after a quiet tick. A stand-in for the reader
/// thread tries to begin a read every 2 ms from the first split write until the PLAY is on the wire;
/// it ignores the reader's lease, so what holds it off is the pause ([`Gate::pause`]).
///
/// [`Gate::pause`]: crate::smeter_reader::Gate::pause
#[test]
fn no_s_meter_read_begins_during_a_voice_memorys_split_writes() {
    let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    b.rig.test_reply_deadline_ms = Some(2_000);
    b.radio.vfos.lock().unwrap().split_write_delay_ms = 300;
    // The gate the stand-in reader follows: the one on the loop this tick.
    let current = Arc::new(Mutex::new(Arc::new(crate::smeter_reader::Gate::default())));
    // Settled first: the bench's first ticks make the link, and forget any reader's gate. (The
    // loop also lets go of a gate that owes nothing at the end of a tick here, as the bench has no
    // reader of its own: hence a fresh one before every tick below.)
    let _ = b.ticks(5);
    let first = b.radio.peer.lines.lock().unwrap().len();
    {
        let mut e = b.engine.lock().unwrap();
        e.set_tx_enabled(true);
        assert!(e.request_voice_mem(1), "premise: accepted");
    }
    let done = Arc::new(AtomicBool::new(false));
    let (lines, cur, d) = (
        b.radio.peer.lines.clone(),
        Arc::clone(&current),
        done.clone(),
    );
    let reader = std::thread::spawn(move || {
        let (mut began, mut tried) = (0usize, 0usize);
        let mut writing = false;
        while !d.load(Ordering::SeqCst) {
            let (split_write, played) = {
                let l = lines.lock().unwrap();
                let new = &l[first..];
                (
                    new.iter().any(|l| l.starts_with(['S', 'I', 'X'])),
                    new.iter().any(|l| l.starts_with("\\send_voice_mem")),
                )
            };
            writing |= split_write;
            if writing && !played {
                tried += 1;
                if Arc::clone(&cur.lock().unwrap()).begin_read_for_test() {
                    began += 1;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        (began, tried)
    });
    let mut owes = false;
    for _ in 0..6 {
        let gate = Arc::new(crate::smeter_reader::Gate::default());
        gate.open();
        *current.lock().unwrap() = Arc::clone(&gate);
        b.state.smeter_gate = Some(GateHold::new(Arc::clone(&gate)));
        b.rig.set_smeter_gate(Some(Arc::clone(&gate)));
        let _ = b.ticks(1);
        owes |= gate.owes();
    }
    done.store(true, Ordering::SeqCst);
    let (began, tried) = reader.join().unwrap();
    let raw = b.radio.peer.lines.lock().unwrap()[first..].to_vec();
    assert!(
        raw.iter().any(|l| l == "I 24915000"),
        "premise: the split writes ran: {raw:?}"
    );
    assert!(
        tried > 0,
        "premise: the stand-in tried during the split writes"
    );
    assert!(
        raw.iter().any(|l| l.starts_with("\\send_voice_mem")),
        "premise: the PLAY went out: {raw:?}"
    );
    assert_eq!(began, 0, "a read began during the split writes: {raw:?}");
    assert!(!owes, "the radio owes the reader an answer");
}

/// The scene of [`a_ptt_let_go_of_during_its_split_writes_keys_nothing`] for one key: `press`, then
/// `release` 400 ms into the split writes, from another thread; `keys` tells its key on the wire.
fn let_go_during_the_split_writes(
    what: &str,
    press: fn(&mut Engine),
    release: fn(&mut Engine),
    keys: fn(&str) -> bool,
) {
    let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    b.rig.test_reply_deadline_ms = Some(2_000);
    b.radio.vfos.lock().unwrap().split_write_delay_ms = 300;
    {
        let mut e = b.engine.lock().unwrap();
        e.set_tx_enabled(true);
        press(&mut e);
    }
    let engine = b.engine.clone();
    let let_go = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(400));
        release(&mut engine.lock().unwrap());
    });
    let _ = b.ticks(3);
    let_go.join().unwrap();
    let _ = b.ticks(3);
    let raw = b.radio.peer.lines.lock().unwrap().clone();
    assert!(
        raw.iter().any(|l| l == "I 24915000"),
        "{what}: premise: the split writes ran: {raw:?}"
    );
    assert!(
        !raw.iter().any(|l| keys(l)),
        "{what}: keyed after it was let go of: {raw:?}"
    );
}

// ── Split Operation None and Fake It: exactly as WSJT-X 3.0.2 ────────────────────────────────────
// Neither sends anything about split. WSJT-X's split off at start is commented out
// (`Transceiver/HamlibTransceiver.cpp:772-774`), and with no TX frequency `do_tx_frequency` never
// runs (`Transceiver/TransceiverBase.cpp:159-178`); Fake It hands the rig no split and no TX
// frequency either (`Transceiver/EmulateSplitTransceiver.cpp:36-40`). None does nothing about a
// split the radio is in. Fake It reads it (`HamlibTransceiver.cpp:1133-1160`) and stops TX when the
// read says on (`EmulateSplitTransceiver.cpp:50-53`); a split it cannot read is taken as last seen,
// and not asked again (`HamlibTransceiver.cpp:1152-1159`). The CW and Phone screens' split is the
// operator's, and Nexus neither writes nor reads it for Fake It there.

/// Where `b`'s radio transmitted, and the split writes (`S`) and split reads (`s ?`) before its
/// first key (`T 1`, or a CW word its own keyer sends), after up to `n` ticks.
fn split_lines_to_first_key(b: &mut Bench<Hamlib>, n: usize) -> (Vec<u64>, Vec<String>) {
    for _ in 0..n {
        let _ = b.ticks(1);
        if !b.radio.vfos.lock().unwrap().tx_at_key.is_empty() {
            break;
        }
    }
    let at = b.radio.vfos.lock().unwrap().tx_at_key.clone();
    let w = b.radio.sent();
    let key = w
        .iter()
        .position(|l| l == "T 1" || l.starts_with("b "))
        .unwrap_or(w.len());
    let split = w[..key]
        .iter()
        .filter(|l| l.starts_with('S') || *l == "s ?")
        .cloned()
        .collect();
    (at, split)
}

/// How a key is asked for in these scenes: a slot over at the first own boundary, a late start
/// 2 s into this station's own slot right after connecting, Tune, and the operator's PTT.
#[derive(Clone, Copy, Debug)]
enum KeyAsk {
    SlotOver,
    LateStart,
    Tune,
    Ptt,
}

const KEY_ASKS: [KeyAsk; 4] = [
    KeyAsk::SlotOver,
    KeyAsk::LateStart,
    KeyAsk::Tune,
    KeyAsk::Ptt,
];

/// A station on 12 m in FT8 at 1958 Hz, Split Operation `split`, the radio's own split `own_split`,
/// asking for a key as `ask` says, and the ticks to give it.
fn key_ask_bench(split: SplitMode, own_split: Option<u64>, ask: KeyAsk) -> (Bench<Hamlib>, usize) {
    let engine = match ask {
        KeyAsk::SlotOver => cq_engine_at(split, Tier::Ft8, 24.915, "12m", 1958.0),
        _ => engine_at(split, Tier::Ft8, 24.915, "12m", 1958.0),
    };
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, own_split);
    let n = match ask {
        KeyAsk::SlotOver => 1_500,
        KeyAsk::LateStart => {
            b.t = b.slot + 2_000.0;
            b.call_cq_now();
            100
        }
        KeyAsk::Tune | KeyAsk::Ptt => {
            let mut e = b.engine.lock().unwrap();
            e.set_tx_enabled(true);
            if matches!(ask, KeyAsk::Tune) {
                e.set_tune(true);
            } else {
                e.set_ptt(true);
            }
            50
        }
    };
    (b, n)
}

/// ⭐ SPLIT OPERATION NONE SENDS NOTHING ABOUT SPLIT, AS WSJT-X. The radio left in its 10 m split,
/// Nexus on 12 m with Split Operation None: a slot over, a late start, Tune and the PTT each key
/// with no split write and no split read before them, and the radio transmits from where it is
/// set to, its VFO B, exactly as WSJT-X 3.0.2 would (the operator's ruling, reversing the split
/// off before the key that 1.25.1 added).
#[test]
fn none_sends_nothing_about_split_and_keys() {
    for ask in KEY_ASKS {
        let (mut b, n) = key_ask_bench(SplitMode::None, Some(STALE_10M_VFO_B), ask);
        let (at, split) = split_lines_to_first_key(&mut b, n);
        assert_eq!(split, Vec::<String>::new(), "{ask:?}: split sent or read");
        assert_eq!(
            at.first(),
            Some(&STALE_10M_VFO_B),
            "{ask:?}: not keyed where the radio transmits"
        );
        let e = b.engine.lock().unwrap();
        assert!(e.tx_enabled(), "{ask:?}: TX halted");
        assert_eq!(
            e.snapshot().radio.slot_key_refused,
            None,
            "{ask:?}: refused"
        );
    }
}

/// ⛔ FAKE IT REFUSES THE KEY WHEN THE RADIO'S SPLIT READS ON, AND WRITES NOTHING ABOUT SPLIT. The
/// radio left in its 10 m split, Nexus on 12 m with Fake It: its split is read (`s`), it says on,
/// and nothing keys: not a slot over, a late start, Tune or the PTT. A refused over stops TX and
/// says the radio's split is on, as WSJT-X's "Emulated split mode requires rig to be in simplex
/// mode" stops it (`EmulateSplitTransceiver.cpp:50-53`). No split off is sent.
#[test]
fn fake_it_refuses_a_key_when_the_split_reads_on() {
    for ask in KEY_ASKS {
        let (mut b, n) = key_ask_bench(SplitMode::FakeIt, Some(STALE_10M_VFO_B), ask);
        let _ = b.ticks(n);
        let w = b.radio.sent();
        assert!(!w.iter().any(|l| l == "T 1"), "{ask:?}: keyed: {w:?}");
        assert!(
            !w.iter().any(|l| l.starts_with('S')),
            "{ask:?}: split written: {w:?}"
        );
        assert!(
            w.iter().any(|l| l == "s ?"),
            "{ask:?}: premise: split read: {w:?}"
        );
        assert!(
            b.radio.vfos.lock().unwrap().split,
            "{ask:?}: split turned off"
        );
        if matches!(ask, KeyAsk::Tune | KeyAsk::Ptt) {
            let line = b.engine.lock().unwrap().snapshot().radio.audio_error;
            assert!(
                line.as_deref()
                    .is_some_and(|w| w.contains("Fake It") && w.contains("turn SPLIT off")),
                "{ask:?}: the PTT line does not say the radio's SPLIT is on: {line:?}"
            );
            // The radio answered ON: the line says it reports it, not that it was last seen.
            assert!(
                line.as_deref()
                    .is_some_and(|w| w.contains("SPLIT is on") && !w.contains("last seen on")),
                "{ask:?}: the PTT line does not say the radio reports its SPLIT on: {line:?}"
            );
        }
        if matches!(ask, KeyAsk::SlotOver | KeyAsk::LateStart) {
            let e = b.engine.lock().unwrap();
            assert!(!e.tx_enabled(), "{ask:?}: TX still on");
            let refused = e
                .snapshot()
                .radio
                .slot_key_refused
                .expect("nothing says why the over was not sent");
            assert!(
                refused.split_failed && refused.split_reads_on && !refused.split_on_remembered,
                "{ask:?}: not told as the radio's split on, as it answered: {refused:?}"
            );
        }
    }
}

/// ⭐ FAKE IT KEYS WHEN THE RADIO'S SPLIT READS OFF, AND WRITES NOTHING ABOUT SPLIT. The radio out
/// of split, Nexus on 12 m with Fake It: the split is read (`s`) before the key, it says off, and a
/// slot over, a late start, Tune and the PTT each key from VFO A with no split write.
#[test]
fn fake_it_reads_the_split_off_and_keys() {
    for ask in KEY_ASKS {
        let (mut b, n) = key_ask_bench(SplitMode::FakeIt, None, ask);
        let (at, split) = split_lines_to_first_key(&mut b, n);
        // The slot over keys after a receive period read on every poll; the others at once.
        if matches!(ask, KeyAsk::SlotOver) {
            assert!(
                !split.is_empty() && split.iter().all(|l| l == "s ?"),
                "{ask:?}: split lines before the key: {split:?}"
            );
        } else {
            assert_eq!(split, ["s ?"], "{ask:?}: split lines before the key");
        }
        let at = at.first().copied();
        assert!(
            at.is_some_and(|hz| crate::rig::tuning::same_named_band(hz, FT8_12M_DIAL)),
            "{ask:?}: not keyed on 12 m: {at:?}"
        );
        assert_eq!(
            b.engine.lock().unwrap().snapshot().radio.slot_key_refused,
            None,
            "{ask:?}: refused"
        );
    }
}

/// ⭐ FAKE IT KEYS WHEN THE RADIO'S SPLIT CANNOT BE READ, AND STOPS ASKING, AS WSJT-X. WSJT-X's poll
/// takes any answer to the split read but `RIG_OK` as "can't do on this rig", carries on as it last
/// saw the split and never asks again (`HamlibTransceiver.cpp:1152-1159`). Fake It on 12 m, the
/// radio out of split, its split read answered "the rig did not answer" (`RPRT -5`), or "not
/// available" (`RPRT -11`): two overs both key, the split is read once, and nothing about split is
/// written.
#[test]
fn fake_it_keys_when_the_split_cannot_be_read_and_stops_asking() {
    for (what, rprt) in [("RPRT -5", -5), ("RPRT -11", -11)] {
        let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
        b.radio.vfos.lock().unwrap().split_read_rprt = Some(rprt);
        let overs = b.overs(2);
        assert!(
            overs.iter().all(|o| o.key.iter().any(|l| l == "T 1")),
            "{what}: an over not keyed: {overs:?}"
        );
        let w = b.radio.sent();
        assert!(
            !w.iter().any(|l| l.starts_with('S')),
            "{what}: split written: {w:?}"
        );
        let reads = w.iter().filter(|l| *l == "s ?").count();
        assert_eq!(reads, 1, "{what}: split read {reads} times: {w:?}");
        let e = b.engine.lock().unwrap();
        assert!(e.tx_enabled(), "{what}: TX halted");
        assert_eq!(e.snapshot().radio.slot_key_refused, None, "{what}: refused");
    }
}

/// ⭐ …AND A SPLIT READ THAT DOES NOT ANSWER IN TIME KEYS TOO. Fake It on 12 m, the radio out of
/// split, its split read answered 1 s late behind a link that waits 300 ms: the over keys, as on a
/// split that cannot be read, and nothing about split is written.
#[test]
fn fake_it_keys_when_the_split_read_times_out() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
    b.rig.test_reply_deadline_ms = Some(300);
    b.radio.vfos.lock().unwrap().split_read_delay_ms = 1_000;
    let (at, split) = split_lines_to_first_key(&mut b, 1_500);
    assert!(
        split.iter().all(|l| l == "s ?") && !split.is_empty(),
        "split lines before the key: {split:?}"
    );
    let at = at.first().copied();
    assert!(
        at.is_some_and(|hz| crate::rig::tuning::same_named_band(hz, FT8_12M_DIAL)),
        "not keyed on 12 m: {at:?}"
    );
    assert_eq!(
        b.engine.lock().unwrap().snapshot().radio.slot_key_refused,
        None,
        "refused"
    );
}

/// ⛔ A SPLIT LAST READ ON STAYS ON WHEN THE NEXT READ FAILS, AS WSJT-X KEEPS IT
/// (`HamlibTransceiver.cpp:1157`, "just report how we see it"). Fake It on 12 m, the radio in its
/// 10 m split: the over is refused; then its split read stops answering (`RPRT -5`) and the
/// operator calls CQ again: nothing keys, and nothing about split is written.
#[test]
fn fake_it_a_split_read_on_then_unreadable_keys_nothing() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    let _ = b.ticks(1_500);
    assert!(
        !b.engine.lock().unwrap().tx_enabled(),
        "premise: the first over refused"
    );
    b.radio.vfos.lock().unwrap().split_read_rprt = Some(-5);
    b.call_cq_now();
    let _ = b.ticks(1_500);
    let w = b.radio.sent();
    assert!(!w.iter().any(|l| l == "T 1"), "keyed: {w:?}");
    assert!(
        !w.iter().any(|l| l.starts_with('S')),
        "split written: {w:?}"
    );
    assert!(b.radio.vfos.lock().unwrap().tx_at_key.is_empty(), "keyed");
}

/// ⛔ FAKE IT READS THE SPLIT AGAIN AFTER A BAND CHANGE. Fake It on 10 m, a first over keyed; the
/// radio is then put in split with VFO B on 10 m (its own SPLIT key) and the band changes to 12 m:
/// the split is read again, says on, and the 12 m over keys nothing.
#[test]
fn fake_it_reads_the_split_again_after_a_band_change() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 28.074, "10m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_10M_DIAL, None);
    let _ = b.overs(1);
    assert_eq!(
        b.radio.vfos.lock().unwrap().tx_at_key.len(),
        1,
        "premise: the 10 m over keyed"
    );
    {
        let mut v = b.radio.vfos.lock().unwrap();
        v.split = true;
        v.b = STALE_10M_VFO_B;
        v.tx_at_key.clear();
    }
    b.radio.peer.lines.lock().unwrap().clear();
    b.engine.lock().unwrap().set_frequency(24.915, "12m", "USB");
    b.call_cq_now();
    let _ = b.ticks(1_600);
    let w = b.radio.sent();
    assert!(
        !w.iter().any(|l| l == "T 1"),
        "keyed after the band change: {w:?}"
    );
    assert!(w.iter().any(|l| l == "s ?"), "split not read again: {w:?}");
    assert!(
        !w.iter().any(|l| l.starts_with('S')),
        "split written: {w:?}"
    );
}

/// ⛔ THE CW AND PHONE SCREENS' SPLIT IS THE OPERATOR'S. Fake It and None, the radio in the
/// operator's own split on the Phone and then the CW screen: seconds of receiving and a PTT write
/// no split command at all, and the PTT goes out of VFO B, as the operator set it.
#[test]
fn fake_it_and_none_never_touch_the_split_off_the_digital_screens() {
    for split in [SplitMode::FakeIt, SplitMode::None] {
        for screen in ["phone", "cw"] {
            let engine = engine_at(split, Tier::Ft8, 24.915, "12m", 1958.0);
            let operators_vfo_b = 24_920_000;
            let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(operators_vfo_b));
            {
                let mut e = b.engine.lock().unwrap();
                e.set_operating_mode(screen, false);
                e.set_tx_enabled(true);
            }
            let quiet = b.ticks(300);
            b.engine.lock().unwrap().set_ptt(true);
            let keyed = b.ticks(20);
            let all: Vec<&String> = quiet.iter().chain(&keyed).collect();
            assert!(
                !all.iter().any(|l| l.starts_with('S')),
                "{split:?} on {screen}: the operator's split touched: {all:?}"
            );
            let v = b.radio.vfos.lock().unwrap();
            assert!(v.split, "{split:?} on {screen}: split turned off");
        }
    }
}

/// ⛔ A RAW READ KEEPS FAKE IT'S SPLIT READ. The TX ALC poll (`RM4;`) after every over on an FTDX10,
/// the scope's span read every few seconds: none of them can put the radio in split, so the split
/// read off stays settled for them and the key does not read it again. Four Fake It overs with the
/// ALC read between each: the split stays settled after every `RM4;` and every over keys.
#[test]
fn a_raw_read_keeps_the_split_read_off() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
    let _ = b.overs(1);
    for _ in 0..3 {
        assert!(b.rig.split_off_confirmed, "premise: split read off");
        let _ = b.rig.send_raw("RM4;");
        assert!(b.rig.split_off_confirmed, "a raw read unsettled the split");
        b.slot = (b.t / 30_000.0).ceil() * 30_000.0;
        let _ = b.overs(1);
    }
    let w = b.radio.sent();
    assert_eq!(
        b.radio.vfos.lock().unwrap().tx_at_key.len(),
        4,
        "premise: four overs keyed: {w:?}"
    );
}

/// Every line the radio was sent, reads (`s ?`) included, over the next `n` ticks.
fn sent_over(b: &mut Bench<Hamlib>, n: usize) -> Vec<String> {
    let before = b.radio.sent().len();
    let _ = b.ticks(n);
    b.radio.sent()[before..].to_vec()
}

/// ⛔ FAKE IT READS THE SPLIT ONCE EVERY RECEIVE PERIOD, SO A SPLIT TURNED ON AT THE RADIO
/// MID-SESSION STOPS THE NEXT OVER, as WSJT-X's poll reads it on every poll
/// (`HamlibTransceiver.cpp:1133-1151`) and stops TX on it (`EmulateSplitTransceiver.cpp:50-53`).
/// Fake It on 12 m, the radio out of split: the first over keys. During it the radio's own SPLIT
/// key is pressed, on the same band, with nothing else changed: the receive period after it reads
/// the split, and the next over keys nothing, TX off, the refusal saying the radio's split is on.
/// SPLIT turned off again at the radio and CQ called again: the next over keys. Nothing about
/// split is ever written.
#[test]
fn fake_it_sees_a_split_turned_on_mid_session_and_off_again() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
    let vfos = b.radio.vfos.clone();
    let _ = b.overs_with(1, |_| {
        let mut v = vfos.lock().unwrap();
        v.split = true;
        v.b = STALE_10M_VFO_B;
    });
    vfos.lock().unwrap().tx_at_key.clear();
    let w = sent_over(&mut b, 1_600);
    assert!(
        w.iter().any(|l| l == "s ?"),
        "premise: the split was read: {w:?}"
    );
    assert!(
        !w.iter().any(|l| l == "T 1"),
        "keyed with the radio's split on: {w:?}"
    );
    assert!(vfos.lock().unwrap().tx_at_key.is_empty(), "keyed");
    {
        let e = b.engine.lock().unwrap();
        assert!(!e.tx_enabled(), "TX still on");
        let refused = e
            .snapshot()
            .radio
            .slot_key_refused
            .expect("nothing says why the over was not sent");
        assert!(
            refused.split_reads_on,
            "not told as the radio's split on: {refused:?}"
        );
    }
    vfos.lock().unwrap().split = false;
    b.call_cq_now();
    let again = sent_over(&mut b, 1_600);
    assert!(
        again.iter().any(|l| l == "T 1"),
        "not keyed once SPLIT was off again: {again:?}"
    );
    let at = vfos.lock().unwrap().tx_at_key.first().copied();
    assert!(
        at.is_some_and(|hz| crate::rig::tuning::same_named_band(hz, FT8_12M_DIAL)),
        "not keyed on 12 m: {at:?}"
    );
    assert!(
        !b.radio.sent().iter().any(|l| l.starts_with('S')),
        "split written: {:?}",
        b.radio.sent()
    );
}

/// ⛔ A SPLIT PRESSED LATE IN THE RECEIVE PERIOD STOPS THE NEXT OVER: Fake It reads the split on
/// every CAT poll while the radio receives, as WSJT-X's poll does
/// (`HamlibTransceiver.cpp:1133-1151`), not once early in the period. Fake It on 12 m, the radio out
/// of split: the first over keys; 12.5 s into the receive period after it, 2.5 s before the next
/// over, the radio's own SPLIT key is pressed. The next over keys nothing, TX off, the refusal
/// saying the radio's split is on, and the split was read after the press. Nothing about split is
/// written.
#[test]
fn fake_it_sees_a_split_pressed_late_in_the_receive_period() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
    let vfos = b.radio.vfos.clone();
    let lines = b.radio.peer.lines.clone();
    let press_at = b.slot + 15_000.0 + 12_500.0;
    let mut pressed_at_line = None;
    let _ = b.overs_hooked(
        1,
        |_| {},
        |t, _| {
            if t >= press_at && pressed_at_line.is_none() {
                let mut v = vfos.lock().unwrap();
                v.split = true;
                v.b = STALE_10M_VFO_B;
                v.tx_at_key.clear();
                pressed_at_line = Some(lines.lock().unwrap().len());
            }
        },
    );
    let pressed_at_line = pressed_at_line.expect("premise: SPLIT pressed before the next over");
    let next = sent_over(&mut b, 200);
    assert!(
        !next.iter().any(|l| l == "T 1"),
        "keyed with the radio's split on: {next:?}"
    );
    assert!(vfos.lock().unwrap().tx_at_key.is_empty(), "keyed");
    assert!(
        lines.lock().unwrap()[pressed_at_line..]
            .iter()
            .any(|l| l == "s"),
        "premise: the split was read after the press"
    );
    let e = b.engine.lock().unwrap();
    assert!(!e.tx_enabled(), "TX still on");
    let refused = e
        .snapshot()
        .radio
        .slot_key_refused
        .expect("nothing says why the over was not sent");
    assert!(
        refused.split_reads_on,
        "not told as the radio's split on: {refused:?}"
    );
    assert!(
        !b.radio.sent().iter().any(|l| l.starts_with('S')),
        "split written: {:?}",
        b.radio.sent()
    );
}

/// ⛔ FAKE IT READS THE SPLIT ON EVERY CAT POLL WHILE RECEIVING, AND NEVER WHILE KEYED: no read may
/// hold up an unkey. Fake It on 12 m, the radio out of split, two overs and the receive time around
/// them (about 50 s of it): the split is read again and again while receiving, once for each heavy
/// poll at most, and never between a key and its unkey.
#[test]
fn fake_it_reads_the_split_on_every_poll_while_receiving_and_never_keyed() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
    let start = b.t;
    let overs = b.overs(2);
    let elapsed = b.t - start;
    assert!(
        overs.iter().all(|o| o.key.iter().any(|l| l == "T 1")),
        "premise: both overs keyed: {overs:?}"
    );
    let w = b.radio.sent();
    let mut keyed = false;
    let mut reads = 0usize;
    for l in &w {
        if is_key(l) {
            keyed = true;
        } else if is_unkey(l) {
            keyed = false;
        } else if l == "s ?" {
            assert!(!keyed, "split read while keyed: {w:?}");
            reads += 1;
        }
    }
    let polls = (elapsed / RIG_POLL_MS).ceil() as usize;
    assert!(
        reads >= 40,
        "split read {reads} times in {elapsed} ms: not on every poll while receiving"
    );
    assert!(
        reads <= polls + 1,
        "split read {reads} times in {elapsed} ms: more than once a poll ({polls})"
    );
}

/// ⛔ FAKE IT READS NOTHING UNDER A CLUSTER SPLIT-ON-WORK, WHILE RECEIVING OR FOR A TUNE OR PTT: the
/// spot's split owns VFO B and the radio reads ON for it, so a read would refuse every Tune and
/// PTT. Fake It on 12 m, the radio in the spot's split to 24.920 MHz and SPLIT-on-Work standing:
/// a receive period passes with no split read, and a Tune or the PTT keys, out of VFO B, with no
/// split read and no refusal. The control, with no SPLIT-on-Work: the same receive period reads
/// the split.
#[test]
fn fake_it_reads_nothing_under_a_cluster_split_on_work() {
    for ask in [KeyAsk::Tune, KeyAsk::Ptt] {
        for cluster in [true, false] {
            let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
            let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(24_920_000));
            if cluster {
                b.engine.lock().unwrap().request_split(Some(24.920));
            }
            let rx = sent_over(&mut b, 800);
            let rx_read = rx.iter().any(|l| l == "s ?");
            if !cluster {
                assert!(
                    rx_read,
                    "{ask:?}: control: no split read while receiving: {rx:?}"
                );
                continue;
            }
            {
                let mut e = b.engine.lock().unwrap();
                e.set_tx_enabled(true);
                if matches!(ask, KeyAsk::Tune) {
                    e.set_tune(true);
                } else {
                    e.set_ptt(true);
                }
            }
            let (at, split) = split_lines_to_first_key(&mut b, 50);
            let line = b.engine.lock().unwrap().snapshot().radio.audio_error;
            // Both paths judged before either is asserted, so a failure names each.
            let key_read = split.iter().any(|l| l == "s ?");
            let refused = line.as_deref().is_some_and(|w| w.contains("Fake It"));
            assert!(
                !rx_read && !key_read && !refused && at.first() == Some(&24_920_000),
                "{ask:?}: read while receiving {rx_read}, read before the key {key_read}, \
                 refused for Fake It {refused} ({line:?}), keyed at {at:?}"
            );
        }
    }
}

/// ⛔ FAKE IT'S READ IS FOR THE DIGITAL SCREENS ONLY, AT THE SLOT OVER'S KEY TOO
/// (`slot::apply_tx_dial_shift`): the CW and Phone screens' split is the operator's. Fake It, the
/// radio in split: off the digital screens the slot over's split step reads nothing and refuses
/// nothing; the control, on the digital screens, reads the split and refuses.
#[test]
fn fake_it_slot_split_step_reads_only_on_the_digital_screens() {
    for (screen, refused) in [("cw", false), ("phone", false), ("digital", true)] {
        let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
        let mut e = b.engine.lock().unwrap();
        e.set_operating_mode(screen, false);
        let before = b.radio.sent().len();
        let stops = e.stop_tx_handle().presses();
        let split =
            crate::slot::apply_tx_dial_shift(&mut e, &mut b.rig, &mut b.state.fake_it_split, stops);
        drop(e);
        let sent = b.radio.sent()[before..].to_vec();
        assert_eq!(
            split.refused.is_some(),
            refused,
            "{screen}: refused: {:?}",
            split.refused
        );
        assert_eq!(split.split_reads_on, refused, "{screen}: told as split on");
        assert_eq!(
            sent.iter().any(|l| l == "s ?"),
            refused,
            "{screen}: split read: {sent:?}"
        );
    }
}

/// ⛔ NO DROP OF THE CONNECTION FORGETS A SPLIT FAKE IT LAST SAW ON: the radio loop keeps it for the
/// radio it drives, not with the link (`RadioLoop::fake_it_split`). A dropped connection keeps it:
/// the next connection's read gets no answer, and the key is still refused, until a read answers
/// off. A link that could not answer the read with the split last seen off is not asked again on
/// that connection; dropped, the next connection asks again, as WSJT-X asks again when it reopens
/// its rig
/// (`HamlibTransceiver.cpp:651`).
#[test]
fn a_split_seen_on_outlives_every_drop_of_the_connection() {
    let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    assert!(
        b.state.fake_it_split.refuses_key(&mut b.rig),
        "premise: the split reads on"
    );
    b.rig.reconnect_for_test();
    assert!(
        b.state.fake_it_split.seen_on(),
        "a dropped connection forgot the split read on"
    );
    b.radio.vfos.lock().unwrap().split_read_rprt = Some(-5);
    let before = b.radio.sent().len();
    assert!(
        b.state.fake_it_split.refuses_key(&mut b.rig),
        "keyed on the new connection with the read unanswered"
    );
    assert_eq!(b.radio.sent()[before..], ["s ?"], "not read again");
    {
        let mut v = b.radio.vfos.lock().unwrap();
        v.split_read_rprt = None;
        v.split = false;
    }
    assert!(
        !b.state.fake_it_split.refuses_key(&mut b.rig),
        "refused after a read answered off"
    );
    assert!(
        !b.state.fake_it_split.seen_on(),
        "a read of off kept the on"
    );

    b.rig.reconnect_for_test();
    b.radio.vfos.lock().unwrap().split_read_rprt = Some(-5);
    assert!(
        !b.state.fake_it_split.refuses_key(&mut b.rig),
        "unreadable, last seen off: keys"
    );
    assert!(b.rig.split_unreadable, "premise: not asked again");
    let before = b.radio.sent().len();
    let _ = b.state.fake_it_split.read(&mut b.rig);
    assert_eq!(
        b.radio.sent().len(),
        before,
        "asked again on the same connection"
    );
    b.rig.reconnect_for_test();
    assert!(
        !b.rig.split_unreadable,
        "the unreadable link outlived the connection"
    );
    b.radio.vfos.lock().unwrap().split_read_rprt = None;
    let before = b.radio.sent().len();
    let _ = b.state.fake_it_split.read(&mut b.rig);
    assert_eq!(
        b.radio.sent()[before..],
        ["s ?"],
        "not asked on the new connection"
    );
}

/// What happens to the radio loop's link in [`only_a_read_of_off_an_operator_reconnect_or_another_radio_forgets_a_split_seen_on`]
/// and [`a_split_seen_on_refuses_every_key_path_whatever_the_link`]: the CAT link stays silent and
/// the loop rebuilds it by itself (`cat_rebuild_due`).
fn the_link_goes_silent<R: Radio>(b: &mut Bench<R>) {
    b.state.cat_ok = Some(false);
    b.state.cat_dead_probes = CAT_DEAD_PROBES_BEFORE_REBUILD;
    b.state.cat_rebuild_at = 0.0;
}

/// ⛔ ONLY A READ OF OFF, THE OPERATOR RECONNECTING THE RADIO, OR ANOTHER RADIO FORGETS A SPLIT FAKE
/// IT LAST SAW ON, with the unanswered read's back-off: the three places
/// (`FakeItSplit::store`). Fake It on 12 m, the radio in its 10 m split, read on, and the next read
/// unanswered. Kept by the loop reopening the same radio by itself, a link opening or not (a CAT
/// helper that stopped, a silent link, Nexus's CAT broker starting or stopping on the radio's
/// port, Nexus's TCI server starting or stopping where the radio's TCI client dials, another
/// radio's CAT daemon moving off the radio's NET rigctl address); forgotten by a saved change to
/// the connection, Test CAT's hold of the port, a Test CAT pressed as the loop reopens, another rig
/// model, the loop reopening for another of the operator's radios, and a handoff to another radio.
/// Where it is kept, the key is still refused with the read unanswered; where forgotten, a link
/// that cannot answer keys, as WSJT-X.
#[test]
fn only_a_read_of_off_an_operator_reconnect_or_another_radio_forgets_a_split_seen_on() {
    const SILENT: &str = "the loop reopening a silent link";
    const SILENT_NO_LINK: &str = "the loop reopening a silent link, no link opening";
    const BAUD: &str = "a saved baud change";
    const HOLD: &str = "Test CAT's hold of the port";
    const REPROBE: &str = "Test CAT pressed as the loop reopens a silent link";
    const MODEL: &str = "another radio model";
    const OTHER: &str = "the loop reopening for another of the operator's radios";
    const HANDOFF: &str = "a handoff to another radio";
    const HELPER_DIED: &str = "the loop restarting a CAT helper that stopped";
    const BROKER_START: &str = "the CAT broker starting to serve on this radio's port";
    const BROKER_STOP: &str = "the CAT broker stopping on this radio's port";
    const TCI_SERVER_ON: &str = "Nexus's TCI server starting where this TCI radio dials";
    const TCI_SERVER_OFF: &str = "Nexus's TCI server stopping where this TCI radio dials";
    const ADDRESS_FREED: &str = "another radio's CAT daemon moved off this radio's NET address";
    for (what, keeps) in [
        (SILENT, true),
        (SILENT_NO_LINK, true),
        (HELPER_DIED, true),
        (BROKER_START, true),
        (BROKER_STOP, true),
        (TCI_SERVER_ON, true),
        (TCI_SERVER_OFF, true),
        (ADDRESS_FREED, true),
        (BAUD, false),
        (HOLD, false),
        (REPROBE, false),
        (MODEL, false),
        (OTHER, false),
        (HANDOFF, false),
    ] {
        let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
        let address = b.radio.peer.address.clone();
        // Nexus's CAT broker (the sharing helper) on this radio's rigctld TCP Port, which the
        // link then cannot open there: the radio loop rebuilds the link when it comes or goes.
        let broker_here = Some(b.state.applied.rigctld_port);
        // This radio on TCI, its server on this computer at the port Nexus's own TCI server takes.
        let on_tci = |s: &mut Settings, server: bool| {
            s.rig_conn = "tci".into();
            s.tci_host = "127.0.0.1".into();
            s.tci_port = 40_001;
            s.tci_server_port = 40_001;
            s.tci_server = server;
        };
        // This radio on NET rigctl at an address on this computer, and another radio's CAT daemon
        // (its rigctld TCP Port) at that address: a clash an older build stored.
        let net_port = 45_123;
        let mut holder = None;
        match what {
            BROKER_STOP => {
                b.engine.lock().unwrap().set_cat_share_port(broker_here);
                let _ = b.ticks_reopening(1, &address);
                assert_eq!(
                    b.state.applied.broker_self_port, broker_here,
                    "{what}: premise: the broker serving here"
                );
            }
            TCI_SERVER_ON | TCI_SERVER_OFF => {
                save_settings(&mut b, |s| on_tci(s, what == TCI_SERVER_OFF));
                let _ = b.ticks_reopening(1, &address);
                assert_eq!(
                    b.state.applied.tci_dials_nexus_by_name(),
                    what == TCI_SERVER_OFF,
                    "{what}: premise: where Nexus's TCI server is"
                );
            }
            ADDRESS_FREED => {
                let id = b.engine.lock().unwrap().add_radio();
                holder = Some(id);
                edit_profile(&b.engine, id, |p| {
                    p.rig_model = 1035;
                    p.rigctld_port = net_port;
                })
                .expect("another radio's daemon on a port no radio dials");
                save_settings(&mut b, |s| {
                    s.rig_model = 2;
                    s.rig_conn = "network".into();
                    s.rig_addr = format!("127.0.0.1:{net_port}");
                });
                let _ = b.ticks_reopening(1, &address);
                assert!(
                    b.state.applied.address_refusal.0.is_some(),
                    "{what}: premise: the address held"
                );
            }
            _ => {}
        }
        assert!(
            b.state.fake_it_split.refuses_key(&mut b.rig),
            "{what}: premise: the split reads on"
        );
        b.radio.vfos.lock().unwrap().split_read_rprt = Some(-5);
        assert!(
            b.state.fake_it_split.read(&mut b.rig) && b.state.fake_it_split.unanswered(),
            "{what}: premise: the next read unanswered"
        );
        // The old link's mark: a `Rig` the loop opens has none.
        b.rig.test_reply_deadline_ms = Some(699);
        match what {
            HELPER_DIED => {
                // A child that has exited stands in for Nexus's own CAT daemon that stopped.
                let mut dead =
                    CatDaemon::Spawned(crate::rigctld_proc::RigctldProc::from_child_for_test(
                        tempo_core::process::command("true").spawn().unwrap(),
                    ));
                let by = std::time::Instant::now() + Duration::from_secs(30);
                while CatDaemon::is_alive(&mut dead) {
                    assert!(std::time::Instant::now() < by, "{what}: premise: it exited");
                    std::thread::sleep(Duration::from_millis(10));
                }
                b.state.rigctld_proc = Some(dead);
                let _ = b.ticks_reopening(1, &address);
            }
            BROKER_START => {
                b.engine.lock().unwrap().set_cat_share_port(broker_here);
                let _ = b.ticks_reopening(1, &address);
                assert_eq!(
                    b.state.applied.broker_self_port, broker_here,
                    "{what}: premise: the broker serving here"
                );
            }
            BROKER_STOP => {
                b.engine.lock().unwrap().set_cat_share_port(None);
                let _ = b.ticks_reopening(1, &address);
                assert_ne!(
                    b.state.applied.broker_self_port, broker_here,
                    "{what}: premise: the broker gone from this radio's port"
                );
            }
            TCI_SERVER_ON | TCI_SERVER_OFF => {
                save_settings(&mut b, |s| s.tci_server = what == TCI_SERVER_ON);
                let _ = b.ticks_reopening(1, &address);
                assert_eq!(
                    b.state.applied.tci_dials_nexus_by_name(),
                    what == TCI_SERVER_ON,
                    "{what}: premise: where Nexus's TCI server is"
                );
            }
            ADDRESS_FREED => {
                edit_profile(&b.engine, holder.unwrap(), |p| {
                    p.rigctld_port = net_port + 1
                })
                .expect("moving a daemon off an address is no clash");
                let _ = b.ticks_reopening(1, &address);
                assert!(
                    b.state.applied.address_refusal.0.is_none(),
                    "{what}: premise: the address free"
                );
            }
            SILENT => {
                the_link_goes_silent(&mut b);
                let _ = b.ticks_reopening(1, &address);
            }
            SILENT_NO_LINK => {
                the_link_goes_silent(&mut b);
                let _ = b.ticks(1);
                assert!(!b.rig.has_control(), "{what}: premise: no link opened");
            }
            BAUD => {
                save_settings(&mut b, |s| s.baud = 19_200);
                let _ = b.ticks_reopening(1, &address);
            }
            HOLD => {
                b.engine.lock().unwrap().hold_cat_port();
                let _ = b.ticks(1);
                assert!(
                    !b.rig.has_control(),
                    "{what}: premise: the port handed over"
                );
            }
            REPROBE => {
                the_link_goes_silent(&mut b);
                let _ = b.engine.lock().unwrap().request_cat_reprobe();
                let _ = b.ticks_reopening(1, &address);
            }
            MODEL => {
                save_settings(&mut b, |s| s.rig_model = 1035);
                let _ = b.ticks_reopening(1, &address);
            }
            OTHER => {
                the_link_goes_silent(&mut b);
                b.state.remote_radio_id = Some(99);
                let _ = b.ticks_reopening(1, &address);
            }
            _ => {
                let (cat, _, _) = mock_logging_rigctld();
                let (pool, id) = {
                    let mut e = b.engine.lock().unwrap();
                    let id = e.add_radio();
                    let profile = e.settings().radios.iter().find(|p| p.id == id).unwrap();
                    let monitor = live_monitor(id, Transport::from_profile(profile), &cat);
                    let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![monitor]));
                    (pool, id)
                };
                b.engine.lock().unwrap().set_active_radio(id);
                let mut last_active = 0u32;
                let pending = AtomicBool::new(false);
                handoff_if_switched(
                    &b.engine,
                    &pool,
                    &mut b.rig,
                    &mut b.backend,
                    &mut b.state,
                    &mut last_active,
                    &pending,
                );
                assert_eq!(last_active, id, "{what}: premise: switched");
            }
        }
        assert_ne!(
            b.rig.test_reply_deadline_ms,
            Some(699),
            "{what}: premise: another link"
        );
        assert_eq!(
            b.state.fake_it_split.seen_on(),
            keeps,
            "{what}: the split seen on"
        );
        assert_eq!(
            b.state.fake_it_split.unanswered(),
            keeps,
            "{what}: the unanswered read's back-off"
        );
        if what != HANDOFF {
            b.radio.vfos.lock().unwrap().split_read_rprt = Some(-5);
            assert_eq!(
                b.state.fake_it_split.refuses_key(&mut b.rig),
                keeps,
                "{what}: refused with the read unanswered"
            );
        }
    }
}

/// Every key the Fake It gates stand in front of, as [`a_split_seen_on_refuses_every_key_path_whatever_the_link`]
/// asks for it: a slot over at this station's next boundary, a late start 2 s into its own slot,
/// Tune, the PTT (a Remote's and a LAN client's key take the same latch), the CW ID, the radio's
/// ATU tune-up, an APRS beacon, a voice-keyer message (`key_over`, the one site RTTY, PSK, JTTY,
/// SSTV and the microphones key through too), and a voice memory a program asked for.
#[derive(Clone, Copy, Debug, PartialEq)]
enum KeyPath {
    SlotOver,
    LateStart,
    Tune,
    Ptt,
    CwId,
    Atu,
    Aprs,
    VoiceKeyer,
    VoiceMem,
}

const KEY_PATHS: [KeyPath; 9] = [
    KeyPath::SlotOver,
    KeyPath::LateStart,
    KeyPath::Tune,
    KeyPath::Ptt,
    KeyPath::CwId,
    KeyPath::Atu,
    KeyPath::Aprs,
    KeyPath::VoiceKeyer,
    KeyPath::VoiceMem,
];

/// The CAT link a key finds, after the split was read (and read unanswered from then on).
#[derive(Clone, Copy, Debug, PartialEq)]
enum LinkNow {
    /// A station that never had CAT (a `Rig` with no link from the start): the positive control.
    NeverCat,
    /// The loop reopened the silent link and no link opened (`open_cat`'s `Rig::vox()`).
    NoLink,
    /// The loop reopened the silent link to an address nothing answers at.
    Dropped,
    /// The connection dropped and opened again by the next command.
    Reopened,
    /// The loop reopened the silent link to the same radio, a new `Rig`.
    NewSameRadio,
}

const LINKS_NOW: [LinkNow; 5] = [
    LinkNow::NeverCat,
    LinkNow::NoLink,
    LinkNow::Dropped,
    LinkNow::Reopened,
    LinkNow::NewSameRadio,
];

/// What a key asked for came to: what keyed (`T 1`, a CW word, the tuner's carrier, samples
/// played, the `Rig` keyed), and whether the refusal says the radio's split is on.
struct KeyCame {
    keyed: Vec<String>,
    refused_for_split: bool,
    /// The refusal says the split was last seen on and Nexus cannot read it now, not that the radio
    /// reports it on.
    told_remembered: bool,
}

/// Fake It on 12 m, the radio in its 10 m split when `seen_on` (out of split otherwise), the split
/// read while receiving; then `link`, every split read unanswered from then on; then `path` asked.
fn key_with_the_link(path: KeyPath, link: LinkNow, seen_on: bool) -> KeyCame {
    let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, seen_on.then_some(STALE_10M_VFO_B));
    if link == LinkNow::NeverCat {
        b.rig = Rig::vox();
    } else {
        for _ in 0..800 {
            let _ = b.ticks(1);
            if b.state.fake_it_split.reads() > 0 {
                break;
            }
        }
        assert_eq!(
            b.state.fake_it_split.seen_on(),
            seen_on,
            "{path:?}, {link:?}: premise: the split read"
        );
    }
    b.radio.vfos.lock().unwrap().split_read_rprt = Some(-5);
    let address = b.radio.peer.address.clone();
    match link {
        LinkNow::NeverCat => {}
        LinkNow::NoLink => {
            the_link_goes_silent(&mut b);
            let _ = b.ticks(1);
            assert!(!b.rig.has_control(), "{path:?}: premise: no link");
        }
        LinkNow::Dropped => {
            let nobody = refused_addr();
            the_link_goes_silent(&mut b);
            let _ = b.ticks_reopening(1, &nobody);
            assert!(b.rig.has_control(), "{path:?}: premise: a link to nobody");
        }
        LinkNow::Reopened => b.rig.reconnect_for_test(),
        LinkNow::NewSameRadio => {
            the_link_goes_silent(&mut b);
            let _ = b.ticks_reopening_probed(1, &address, Some(true));
            assert!(b.rig.has_control(), "{path:?}: premise: a new link");
        }
    }
    // A new link's once-per-connection probes taken as done, as at the bench's start: a stand-in
    // answers neither, and the tuner's would say the radio reports none.
    b.state.rx_ranges_probed = true;
    b.state.tuner_probed = true;
    // A slot over from the other station's period, a late start 2 s into this station's own.
    let at = match path {
        KeyPath::SlotOver => Some(16_000.0),
        KeyPath::LateStart => Some(2_000.0),
        _ => None,
    };
    if let Some(at) = at {
        while !(at..at + 20.0).contains(&(b.t - b.slot).rem_euclid(30_000.0)) {
            let _ = b.ticks(1);
        }
    }
    let (lines, played) = (
        b.radio.peer.lines.lock().unwrap().len(),
        b.backend.played.len(),
    );
    {
        let mut e = b.engine.lock().unwrap();
        e.set_license_class("open");
        e.set_tx_enabled(true);
        match path {
            KeyPath::SlotOver | KeyPath::LateStart => e.start_cq(None).expect("Call CQ"),
            KeyPath::Tune => e.set_tune(true),
            KeyPath::Ptt => e.set_ptt(true),
            KeyPath::CwId => {
                let mycall = e.settings().mycall.clone();
                e.send_cw(&mycall);
            }
            KeyPath::Atu => {
                e.observe_rig_tuner(Some(true), true);
                e.atu_tune().expect("the press is taken");
            }
            KeyPath::Aprs => {
                let _ = e.aprs_beacon(41.88, -87.63, '/', '>', "split", &[]);
            }
            KeyPath::VoiceKeyer => {
                let _ = e.send_voice(vec![0.1; 2_400]);
            }
            KeyPath::VoiceMem => assert!(e.request_voice_mem(1), "the request is taken"),
        }
    }
    let mut rig_keyed = false;
    for _ in 0..if path == KeyPath::SlotOver {
        1_000
    } else {
        200
    } {
        let _ = b.ticks(1);
        rig_keyed |= b.rig.keyed;
    }
    let mut keyed: Vec<String> = b.radio.peer.lines.lock().unwrap()[lines..]
        .iter()
        .filter(|l| {
            ["T 1", "b ", "U TUNER", "\\send_voice_mem"]
                .iter()
                .any(|key| l.starts_with(key))
        })
        .cloned()
        .collect();
    let played = b.backend.played.len() - played;
    if played > 0 {
        keyed.push(format!("{played} samples played"));
    }
    if rig_keyed {
        keyed.push("the Rig keyed".into());
    }
    let snap = b.engine.lock().unwrap().snapshot();
    let refused_for_split = match path {
        KeyPath::SlotOver | KeyPath::LateStart => snap
            .radio
            .slot_key_refused
            .as_ref()
            .is_some_and(|r| r.split_reads_on),
        _ => snap
            .radio
            .audio_error
            .as_deref()
            .is_some_and(|w| w.contains("Fake It") && w.contains("turn SPLIT off")),
    };
    let told_remembered = match path {
        KeyPath::SlotOver | KeyPath::LateStart => snap
            .radio
            .slot_key_refused
            .is_some_and(|r| r.split_on_remembered),
        _ => snap
            .radio
            .audio_error
            .is_some_and(|w| w.contains("last seen on") && w.contains("Test CAT")),
    };
    KeyCame {
        keyed,
        refused_for_split,
        told_remembered,
    }
}

/// ⛔ A SPLIT FAKE IT LAST SAW ON REFUSES EVERY KEY PATH, WHATEVER THE LINK: no link at all (a CAT
/// helper that would not start again, a radio keyed by VOX or by a SignaLink-style interface beside
/// its CAT cable), a link to nobody, a dropped link opened again, the same radio opened anew, every
/// read unanswered from then on. Each key path, each link: nothing keys, nothing plays, and where
/// the same key keys with the split never seen on (the control, the radio out of split), the
/// refusal says the radio's split is on. A station that never had CAT, the positive control, keys
/// a slot over, a late start, Tune and the PTT exactly as before.
#[test]
fn a_split_seen_on_refuses_every_key_path_whatever_the_link() {
    let mut bad = Vec::new();
    let mut table = Vec::new();
    for link in LINKS_NOW {
        for path in KEY_PATHS {
            let control = key_with_the_link(path, link, false);
            // The scene reaches the key: every path on a link that answers, and every path but the
            // CW keyer, the radio's tuner and its voice memory (all need CAT) with no link at all.
            let must_key = match link {
                LinkNow::Reopened | LinkNow::NewSameRadio => true,
                LinkNow::NeverCat | LinkNow::NoLink => {
                    !matches!(path, KeyPath::CwId | KeyPath::Atu | KeyPath::VoiceMem)
                }
                LinkNow::Dropped => false,
            };
            if must_key && control.keyed.is_empty() {
                bad.push(format!(
                    "{link:?} {path:?}: premise: the control did not key"
                ));
            }
            if link == LinkNow::NeverCat {
                table.push(format!("{link:?} {path:?}: control {:?}", control.keyed));
                continue;
            }
            let on = key_with_the_link(path, link, true);
            table.push(format!(
                "{link:?} {path:?}: control {:?}; seen on {:?}, refused for the split {}",
                control.keyed, on.keyed, on.refused_for_split
            ));
            if !on.keyed.is_empty() {
                bad.push(format!(
                    "{link:?} {path:?}: keyed with the split seen on: {:?}",
                    on.keyed
                ));
            }
            if !control.keyed.is_empty() && !on.refused_for_split {
                bad.push(format!(
                    "{link:?} {path:?}: not refused for the radio's split"
                ));
            }
            // Every read unanswered: the ON is only remembered, and the refusal says so.
            if on.refused_for_split && !on.told_remembered {
                bad.push(format!(
                    "{link:?} {path:?}: told the radio reports its split on, with no read answered"
                ));
            }
        }
    }
    eprintln!("{}", table.join("\n"));
    assert!(bad.is_empty(), "{bad:#?}\n{}", table.join("\n"));
}

/// ⛔ A LINK THAT REOPENS TO NO LINK AFTER A SPLIT READ ON KEYS NO OVER AND NO TUNE. Fake It on 12 m,
/// the radio in its 10 m split: read on, the first over refused. The CAT link goes silent, and the
/// loop reopens it for the same radio, but no link opens (the port gone, the CAT helper refused),
/// so the loop holds a `Rig` with no CAT link, keyed by VOX. TX turned on again and CQ called, or
/// Tune pressed: nothing keys and nothing is played, with the radio still in its 10 m split. Both
/// played the whole over before (the review's linkless reopen, measured at 157 680 and 147 000
/// samples).
#[test]
fn a_linkless_reopen_after_a_split_read_on_keys_no_over_and_no_tune() {
    for ask in ["slot over", "tune"] {
        let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
        let _ = b.ticks(1_500);
        assert!(
            !b.engine.lock().unwrap().tx_enabled(),
            "{ask}: premise: the first over refused"
        );
        assert!(b.state.fake_it_split.seen_on(), "{ask}: premise: read on");
        the_link_goes_silent(&mut b);
        let _ = b.ticks(1);
        assert!(!b.rig.has_control(), "{ask}: premise: no link opened");
        let played_before = b.backend.played.len();
        match ask {
            "slot over" => b.call_cq_now(),
            _ => {
                let mut e = b.engine.lock().unwrap();
                e.set_tx_enabled(true);
                e.set_tune(true);
            }
        }
        let mut keyed_ticks = 0;
        for _ in 0..1_500 {
            let _ = b.ticks(1);
            keyed_ticks += usize::from(b.rig.keyed);
        }
        let played = b.backend.played.len() - played_before;
        assert!(
            keyed_ticks == 0 && played == 0,
            "{ask}: keyed {keyed_ticks} ticks and played {played} samples with the split seen on"
        );
        assert!(
            b.radio.vfos.lock().unwrap().split,
            "{ask}: premise: in split"
        );
    }
}

/// ⛔ …AHEAD OF A CARRIER ALREADY UP, TOO: a key that is not a slot over asks the split seen on
/// before it trusts a `Rig` that says it is keyed (`RadioLoop::split_ready_for_a_non_slot_key`), as
/// a `Rig` opened again after a link lost mid-key carries the key it could not take down. Fake It
/// on 12 m, the radio in its 10 m split, read on; the loop reopens to no link, whose `Rig` says it
/// is keyed. Tune pressed: refused, the PTT line saying the radio's SPLIT is on.
#[test]
fn a_split_seen_on_refuses_a_key_ahead_of_a_carrier_already_up() {
    let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    assert!(
        b.state.fake_it_split.refuses_key(&mut b.rig),
        "premise: read on"
    );
    the_link_goes_silent(&mut b);
    let _ = b.ticks(1);
    assert!(!b.rig.has_control(), "premise: no link opened");
    b.rig.keyed = true;
    let refused = b
        .state
        .split_ready_for_a_non_slot_key(&b.engine, &mut b.rig, "tune");
    assert_eq!(
        refused,
        Err(FAKE_IT_SPLIT_READS_ON.to_string()),
        "not refused for the split"
    );
    let line = b.engine.lock().unwrap().snapshot().radio.audio_error;
    assert!(
        line.as_deref()
            .is_some_and(|w| w.contains("Fake It") && w.contains("turn SPLIT off")),
        "the PTT line does not say the radio's SPLIT is on: {line:?}"
    );
}

/// ⛔ A LINK MARKED UNREADABLE NEVER KEYS A SPLIT SEEN ON, as WSJT-X's `split_query_works_ = false`
/// may be kept per connection (`Rig::split_unreadable`) but is asked only after the split seen on.
/// Fake It on 12 m, the radio in its 10 m split, read on; the connection then marked unreadable and
/// its split settled off, as a link that never answered the read is: the key is refused, and the
/// link is not asked.
#[test]
fn an_unreadable_link_never_keys_a_split_seen_on() {
    let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    assert!(
        b.state.fake_it_split.refuses_key(&mut b.rig),
        "premise: the split reads on"
    );
    b.rig.split_unreadable = true;
    b.rig.split_off_confirmed = true;
    let before = b.radio.sent().len();
    assert!(
        b.state.fake_it_split.refuses_key(&mut b.rig),
        "keyed on a link marked unreadable with the split seen on"
    );
    assert!(
        b.radio.sent()[before..].is_empty(),
        "asked an unreadable link"
    );
}

/// ⛔ A CLUSTER SPLIT-ON-WORK OWNS VFO B, AND FAKE IT LEAVES IT ON. Fake It on 12 m with a spot's
/// SPLIT-on-Work to 24.920 MHz: the split goes to the radio, and Fake It never turns it off nor
/// refuses for it; the over goes out of VFO B, where the spot asked.
#[test]
fn fake_it_leaves_a_cluster_split_on_work_on() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
    b.engine.lock().unwrap().request_split(Some(24.920));
    let (at, before) = first_key_of(&mut b, 1_500);
    let on = before.iter().rposition(|l| l.starts_with("S 1"));
    assert!(
        on.is_some(),
        "premise: the cluster split went to the radio: {before:?}"
    );
    assert!(
        !before[on.unwrap()..].iter().any(|l| l == "S 0 VFOA"),
        "Fake It turned the cluster split off: {before:?}"
    );
    assert_eq!(
        at.first(),
        Some(&24_920_000),
        "keyed off the cluster's TX dial: {before:?}"
    );
}

/// Every split write the radio was sent before its first key, and where that key went out.
fn first_key_of(b: &mut Bench<Hamlib>, n: usize) -> (Vec<u64>, Vec<String>) {
    keyed_after(b, n)
}

/// ⛔ STOP TX DURING A SLOW SPLIT READ KEYS NOTHING: at a slot over's key, before a Tune and before
/// the PTT. Fake It on 12 m, the radio out of split and 600 ms to answer its split read, Stop TX
/// pressed 100 ms into the read: no key follows.
#[test]
fn stop_tx_during_a_slow_split_read_keys_nothing() {
    for ask in [KeyAsk::SlotOver, KeyAsk::Tune, KeyAsk::Ptt] {
        let engine = match ask {
            KeyAsk::SlotOver => cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0),
            _ => engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0),
        };
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
        b.rig.test_reply_deadline_ms = Some(2_000);
        b.radio.vfos.lock().unwrap().split_read_delay_ms = 600;
        b.t = b.slot - 2_000.0;
        {
            let mut e = b.engine.lock().unwrap();
            e.set_tx_enabled(true);
            match ask {
                KeyAsk::Tune => e.set_tune(true),
                KeyAsk::Ptt => e.set_ptt(true),
                _ => {}
            }
        }
        let engine = b.engine.clone();
        let stop = engine.lock().unwrap().stop_tx_handle();
        let lines = b.radio.peer.lines.clone();
        let presser = std::thread::spawn(move || {
            let t0 = std::time::Instant::now();
            while !lines.lock().unwrap().iter().any(|l| l == "s") {
                if t0.elapsed() > std::time::Duration::from_secs(20) {
                    return false;
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
            stop.press();
            engine.lock().unwrap().halt_tx();
            true
        });
        let mut n = 0;
        while n < 400 && !presser.is_finished() {
            let _ = b.ticks(1);
            n += 1;
        }
        let _ = b.ticks(10);
        assert!(presser.join().unwrap(), "{ask:?}: premise: split read");
        let w = writes_of(&b.radio);
        assert!(
            !w.iter().any(|l| l == "T 1"),
            "{ask:?}: keyed after Stop TX: {w:?}"
        );
    }
}

/// ⛔ COMING BACK TO THE DIGITAL SCREENS FROM ANY OTHER SCREEN READS THE SPLIT AGAIN, not only from
/// CW or Phone: Fake It on 12 m, split read off; on the RTTY screen the radio is put in split (its
/// own SPLIT key); back on the FT screens, the split is read again, says on, and the over keys
/// nothing.
#[test]
fn coming_back_from_the_rtty_screen_reads_the_split_again() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
    let _ = b.ticks(100);
    assert!(b.rig.split_off_confirmed, "premise: split read off");
    b.engine.lock().unwrap().set_operating_mode("rtty", false);
    let _ = b.ticks(10);
    {
        let mut v = b.radio.vfos.lock().unwrap();
        v.split = true;
        v.b = STALE_10M_VFO_B;
        v.tx_at_key.clear();
    }
    b.radio.peer.lines.lock().unwrap().clear();
    {
        let mut e = b.engine.lock().unwrap();
        e.set_operating_mode("digital", false);
        e.set_frequency(24.915, "12m", "USB");
    }
    b.call_cq_now();
    let _ = b.ticks(1_600);
    let w = b.radio.sent();
    assert!(
        !w.iter().any(|l| l == "T 1"),
        "keyed after coming back: {w:?}"
    );
    assert!(w.iter().any(|l| l == "s ?"), "split not read again: {w:?}");
    assert!(
        !w.iter().any(|l| l.starts_with('S')),
        "split written: {w:?}"
    );
}

/// ⛔ FAKE IT'S SPLIT READ NEVER RUNS WHILE THE RADIO MAY BE TRANSMITTING: no read may hold up an
/// unkey. Keyed, nothing is sent and the split is taken as last seen (nothing seen yet: off); the
/// control, unkeyed, reads it (on); keyed again, the "on" it last saw still refuses, with nothing
/// sent.
#[test]
fn fake_it_split_read_never_while_keyed() {
    let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    for (what, keyed, reads_on, sent_then) in [
        ("keyed, nothing seen", true, false, &[][..]),
        ("control: unkeyed", false, true, &["s ?"][..]),
        ("keyed, on last seen", true, true, &[][..]),
    ] {
        b.rig.keyed = keyed;
        let before = b.radio.sent().len();
        assert_eq!(
            b.state.fake_it_split.refuses_key(&mut b.rig),
            reads_on,
            "{what}: refused"
        );
        let sent = b.radio.sent()[before..].to_vec();
        assert_eq!(sent, sent_then, "{what}: lines sent");
    }
}

/// The two ways a split read gets no answer in time behind a link that waits 300 ms: a rigctld
/// that answers it 600 ms late (past one 500 ms socket read), holding everything after it until then, and one that never
/// answers it at all, answering everything else at once.
const SPLIT_READ_TIMEOUTS: [&str; 2] = ["answered late", "never answered"];

/// The split read on `b` gets no answer in time, as `how` ([`SPLIT_READ_TIMEOUTS`]).
fn time_out_split_reads(b: &mut Bench<Hamlib>, how: &str) {
    b.rig.test_reply_deadline_ms = Some(300);
    let mut v = b.radio.vfos.lock().unwrap();
    match how {
        "answered late" => v.split_read_delay_ms = 600,
        _ => v.split_read_silent = true,
    }
}

/// ⛔ A SPLIT LAST READ ON STAYS ON WHEN THE NEXT READ GETS NO ANSWER IN TIME, as when it answers
/// an `RPRT` code, as WSJT-X keeps the split it last saw on any answer but `RIG_OK`
/// (`HamlibTransceiver.cpp:1152-1159`). The read that misses its deadline drops the connection;
/// that drop is the read's own and forgets nothing. Fake It on 12 m, the radio in its 10 m split:
/// the over is refused; then the split read stops answering in time and the operator calls CQ
/// again: nothing keys, and nothing goes out of VFO B on 10 m.
#[test]
fn fake_it_a_split_read_on_then_timed_out_keys_nothing() {
    for how in SPLIT_READ_TIMEOUTS {
        let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
        let _ = b.ticks(1_500);
        assert!(
            !b.engine.lock().unwrap().tx_enabled(),
            "{how}: premise: the first over refused"
        );
        assert!(b.state.fake_it_split.seen_on(), "{how}: premise: read on");
        time_out_split_reads(&mut b, how);
        let drops = b.rig.connection_drops();
        b.call_cq_now();
        let _ = b.ticks(1_500);
        assert!(
            b.rig.connection_drops() > drops,
            "{how}: premise: a read missed its deadline and dropped the connection"
        );
        let w = b.radio.sent();
        let at = b.radio.vfos.lock().unwrap().tx_at_key.clone();
        assert!(
            !w.iter().any(|l| l == "T 1") && at.is_empty(),
            "{how}: keyed with the radio's split last read on, at {at:?}"
        );
        assert!(
            b.state.fake_it_split.seen_on(),
            "{how}: the split read on was forgotten"
        );
        assert!(
            !w.iter().any(|l| l.starts_with('S')),
            "{how}: split written: {w:?}"
        );
    }
}

/// ⭐ A SPLIT READ THAT GETS NO ANSWER IN TIME IS NOT ASKED AGAIN, AND THE OVERS KEY WITH NO READ IN
/// FRONT OF THEM, as WSJT-X stops asking on any answer but `RIG_OK` (`split_query_works_ = false`,
/// `HamlibTransceiver.cpp:1152-1159`). Fake It on 12 m, the radio out of split, its split read
/// never answered in time: two overs and the receive time around them read the split once, and
/// drop the connection once, and both overs key from 12 m. A connection then dropped by anything
/// else is asked again.
#[test]
fn fake_it_a_timed_out_split_read_is_not_asked_again_and_overs_key_without_one() {
    for how in SPLIT_READ_TIMEOUTS {
        let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
        time_out_split_reads(&mut b, how);
        let drops = b.rig.connection_drops();
        let overs = b.overs(2);
        assert!(
            overs.iter().all(|o| o.key.iter().any(|l| l == "T 1")),
            "{how}: an over not keyed: {overs:?}"
        );
        let w = b.radio.sent();
        let reads = w.iter().filter(|l| *l == "s ?").count();
        assert_eq!(reads, 1, "{how}: split read {reads} times: {w:?}");
        assert_eq!(
            b.rig.connection_drops() - drops,
            1,
            "{how}: connections dropped"
        );
        assert!(b.rig.split_unreadable, "{how}: not marked unreadable");
        let at = b.radio.vfos.lock().unwrap().tx_at_key.clone();
        assert!(
            at.len() == 2
                && at
                    .iter()
                    .all(|hz| crate::rig::tuning::same_named_band(*hz, FT8_12M_DIAL)),
            "{how}: not keyed on 12 m: {at:?}"
        );
        assert!(
            !w.iter().any(|l| l.starts_with('S')),
            "{how}: split written: {w:?}"
        );
        b.rig.reconnect_for_test();
        let before = b.radio.sent().len();
        let _ = b.state.fake_it_split.read(&mut b.rig);
        assert_eq!(
            b.radio.sent()[before..],
            ["s ?"],
            "{how}: not asked on a connection dropped by something else"
        );
    }
}

/// ⛔ THE SPLIT READ ENDS BY ITS DEADLINE, on a fast link (700 ms) and a slow one (2.5 s): the
/// radio loop starts it no closer than that to a slot boundary, so a read that gets no answer must
/// be over by then. A rigctld that answers the read 4 s late: the read gives up by its deadline.
/// (Each socket read used to wait out its whole 500 ms window, so a 700 ms read took a second.)
#[test]
fn fake_it_split_read_ends_by_its_deadline() {
    for slow in [false, true] {
        let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
        b.rig.set_slow_transport(slow);
        assert!(
            !b.state.fake_it_split.refuses_key(&mut b.rig),
            "premise: read off"
        );
        b.rig.split_off_confirmed = false;
        b.radio.vfos.lock().unwrap().split_read_delay_ms = 4_000;
        let deadline = b.rig.transport_deadline_ms();
        let t0 = std::time::Instant::now();
        let _ = b.state.fake_it_split.read(&mut b.rig);
        let took = t0.elapsed().as_millis() as u64;
        assert!(
            took <= deadline + 50,
            "slow {slow}: the read took {took} ms on a {deadline} ms deadline"
        );
        assert!(
            b.rig.split_unreadable,
            "slow {slow}: premise: no answer in time"
        );
    }
}

/// A receiving Fake It loop on 12 m whose split read is due on its next tick, and that tick's time:
/// mid-slot, the last heavy poll not yet read for.
fn split_read_due_bench(slow: bool) -> (Bench<Hamlib>, f64) {
    let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
    b.rig.set_slow_transport(slow);
    let _ = b.ticks(100);
    while !(2_000.0..10_000.0).contains(&b.t.rem_euclid(15_000.0)) {
        let _ = b.ticks(1);
    }
    b.state.split_read_poll = None;
    let now = b.t;
    (b, now)
}

fn split_read_due(b: &Bench<Hamlib>, now: f64, lead_ms: f64) -> bool {
    let eng = b.engine.lock().unwrap();
    b.state.split_off_due(&eng, &b.rig, now, lead_ms, false)
}

/// ⛔ THE RECEIVE-TIME SPLIT READ STARTS NO CLOSER TO A SLOT BOUNDARY THAN ITS WORST CASE: on a
/// fast link its own deadline, 700 ms, which it ends by; on a slow link (network, slow serial)
/// 5 s, its 2.5 s deadline and the 2 s rigctld can go on holding its lock for a read Nexus gave up
/// on, and 500 ms, as the raw ALC probe's lead. Just inside the lead: not due; at it: due.
#[test]
fn fake_it_split_read_is_never_due_inside_its_lead_to_the_boundary() {
    for (slow, lead) in [(false, 700.0), (true, 5_000.0)] {
        let (b, now) = split_read_due_bench(slow);
        assert!(
            split_read_due(&b, now, lead),
            "slow {slow}: premise: due {lead} ms before the boundary"
        );
        assert!(
            !split_read_due(&b, now, lead - 1.0),
            "slow {slow}: due {} ms before the boundary",
            lead - 1.0
        );
    }
}

/// ⛔ …AND OVER WHOLE RECEIVE PERIODS NO SPLIT READ STARTS INSIDE THAT LEAD, whatever the CAT polls'
/// phase against the slots. Fake It on 12 m, TX off, two FT8 periods at three poll phases, on a
/// fast and a slow link: the split is read, and never inside the lead to the next boundary.
#[test]
fn fake_it_split_reads_while_receiving_stay_out_of_the_lead_to_the_boundary() {
    for (slow, lead) in [(false, 700.0), (true, 5_000.0)] {
        for phase in [0.0, 260.0, 520.0] {
            let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
            let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, None);
            b.rig.set_slow_transport(slow);
            b.t += phase;
            let lines = b.radio.peer.lines.clone();
            let mut reads = Vec::new();
            for _ in 0..1_500 {
                let (before, t) = (lines.lock().unwrap().len(), b.t);
                let _ = b.ticks(1);
                if lines.lock().unwrap()[before..].iter().any(|l| l == "s") {
                    reads.push(15_000.0 - t.rem_euclid(15_000.0));
                }
            }
            assert!(
                !reads.is_empty(),
                "slow {slow}, phase {phase}: premise: read"
            );
            assert!(
                reads.iter().all(|to_boundary| *to_boundary >= lead),
                "slow {slow}, phase {phase}: read inside the {lead} ms lead: {reads:?}"
            );
        }
    }
}

/// ⛔ THE RECEIVE-TIME SPLIT READ WAITS FOR A QUIET TICK THAT IS NOT THE POLL'S OWN. Each of these
/// alone keeps it from being due: an over, the PTT, a Tune, the PC microphone open, CW keying or
/// its hang time, a key at the radio's own CAT line or one the loop holds, a key read at the
/// radio's own mic, the tick of the heavy poll itself, a poll already read for, and answers the
/// connection still owes. With each put back, it is due again.
#[test]
#[allow(clippy::mem_replace_option_with_some)] // one macro for every kind of term
fn fake_it_split_read_waits_for_a_quiet_tick_after_the_poll() {
    let (mut b, now) = split_read_due_bench(false);
    let lead = 10_000.0;
    assert!(split_read_due(&b, now, lead), "premise: due");
    macro_rules! not_due_while {
        ($what:expr, $place:expr, $value:expr) => {{
            let old = std::mem::replace(&mut $place, $value);
            let due = split_read_due(&b, now, lead);
            $place = old;
            assert!(!due, "due with {}", $what);
            assert!(
                split_read_due(&b, now, lead),
                "not due again after {}",
                $what
            );
        }};
    }
    not_due_while!("an over", b.state.tx_until_ms, Some(now + 5_000.0));
    not_due_while!("the PTT", b.state.manual_ptt_applied, true);
    not_due_while!("a Tune", b.state.tuning_keyed, true);
    not_due_while!(
        "the PC microphone open",
        b.state.pc_mic_open,
        Some(("mic".into(), 0))
    );
    not_due_while!("CW hang time", b.state.cw_keying_until, now);
    not_due_while!("the CAT line keyed", b.rig.keyed, true);
    not_due_while!("the loop keyed", b.state.rig_keyed, true);
    not_due_while!(
        "a key at the radio's own mic",
        b.state.split_inferred_keyed,
        true
    );
    not_due_while!("the poll's own tick", b.state.last_rig_poll, now);
    let read_for = Some(b.state.rig_poll_ticks);
    not_due_while!(
        "the poll already read for",
        b.state.split_read_poll,
        read_for
    );
    // Behind answers the connection still owes, the read would wait for them first, past its own
    // deadline.
    b.rig.set_owed_answers_for_test(1);
    let due = split_read_due(&b, now, lead);
    b.rig.set_owed_answers_for_test(0);
    assert!(!due, "due behind owed answers");
    assert!(
        split_read_due(&b, now, lead),
        "not due again with nothing owed"
    );
}

/// ⛔ A SPLIT LAST READ ON OUTLIVES A DIAL POLL THAT GETS NO ANSWER. A link slow enough to miss the
/// split read misses the dial poll too, and the poll's miss drops the connection: that drop must not
/// forget the on, or the next read that gets no answer keys out of VFO B. Fake It on 12 m, the radio
/// in its 10 m split: the over is refused; then the split read and one dial poll get no answer in
/// time, and the operator calls CQ again: nothing keys.
#[test]
fn fake_it_a_split_read_on_then_a_timed_out_poll_and_read_keys_nothing() {
    for how in SPLIT_READ_TIMEOUTS {
        let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
        let _ = b.ticks(1_500);
        assert!(
            !b.engine.lock().unwrap().tx_enabled(),
            "{how}: premise: the first over refused"
        );
        assert!(b.state.fake_it_split.seen_on(), "{how}: premise: read on");
        time_out_split_reads(&mut b, how);
        b.radio.vfos.lock().unwrap().f_silent = 1;
        let drops = b.rig.connection_drops();
        b.call_cq_now();
        let _ = b.ticks(1_500);
        assert_eq!(
            b.radio.vfos.lock().unwrap().f_silent,
            0,
            "{how}: premise: a dial poll got no answer"
        );
        assert!(
            b.rig.connection_drops() > drops,
            "{how}: premise: the connection dropped"
        );
        let at = b.radio.vfos.lock().unwrap().tx_at_key.clone();
        assert!(
            at.is_empty(),
            "{how}: keyed with the radio's split last read on, at {at:?}"
        );
        assert!(
            b.state.fake_it_split.seen_on(),
            "{how}: the split read on was forgotten"
        );
    }
}

/// A split read that never went out (answers to late keys still owed ahead of it, past its
/// deadline) asked the radio nothing: it decides as the split was last seen, refusing when that was
/// on, and neither marks the link unreadable nor settles the split, so the next read asks.
#[test]
fn fake_it_a_split_read_behind_owed_answers_learns_nothing() {
    for on in [false, true] {
        let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, on.then_some(STALE_10M_VFO_B));
        assert_eq!(
            b.state.fake_it_split.refuses_key(&mut b.rig),
            on,
            "on {on}: premise"
        );
        b.rig.split_off_confirmed = false;
        b.rig.set_owed_answers_for_test(1);
        let before = b.radio.sent().len();
        let refused = b.state.fake_it_split.read(&mut b.rig);
        assert!(
            b.radio.sent()[before..].is_empty(),
            "on {on}: premise: nothing asked"
        );
        assert_eq!(refused, on, "on {on}: not decided as last seen");
        assert_eq!(
            b.state.fake_it_split.seen_on(),
            on,
            "on {on}: the last seen"
        );
        assert!(
            !b.rig.split_unreadable,
            "on {on}: marked unreadable with nothing asked"
        );
        assert!(
            !b.rig.split_off_confirmed,
            "on {on}: settled off with nothing asked"
        );
        b.rig.set_owed_answers_for_test(0);
        let before = b.radio.sent().len();
        assert_eq!(
            b.state.fake_it_split.read(&mut b.rig),
            on,
            "on {on}: the next read"
        );
        assert_eq!(
            b.radio.sent()[before..],
            ["s ?"],
            "on {on}: not asked again"
        );
    }
}

/// A connection closed or reset under the split read is no answer about the split: a split last
/// seen on still refuses, last seen off keys, the link is not marked unreadable, and the next
/// connection asks again.
#[test]
fn fake_it_a_connection_closed_or_reset_under_the_split_read() {
    for cut in ["close", "reset"] {
        for on in [false, true] {
            let what = format!("{cut}, last seen on {on}");
            let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
            let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, on.then_some(STALE_10M_VFO_B));
            assert_eq!(
                b.state.fake_it_split.refuses_key(&mut b.rig),
                on,
                "{what}: premise"
            );
            b.rig.split_off_confirmed = false;
            b.radio.vfos.lock().unwrap().split_read_cut = Some(cut);
            let drops = b.rig.connection_drops();
            let refused = b.state.fake_it_split.read(&mut b.rig);
            assert!(
                b.rig.connection_drops() > drops,
                "{what}: premise: the connection went"
            );
            assert_eq!(refused, on, "{what}: not decided as last seen");
            assert_eq!(b.state.fake_it_split.seen_on(), on, "{what}: the last seen");
            assert!(
                !b.rig.split_unreadable,
                "{what}: marked unreadable on a lost connection"
            );
            let before = b.radio.sent().len();
            assert_eq!(
                b.state.fake_it_split.read(&mut b.rig),
                on,
                "{what}: the next read"
            );
            assert_eq!(
                b.radio.sent()[before..],
                ["s ?"],
                "{what}: not asked on the next connection"
            );
        }
    }
}

/// While a split last seen on goes unanswered, every over is refused and the split is asked once
/// a receive period, the read at a key included, not on every poll: each unanswered read holds the
/// loop for a deadline and a reconnect. Then the radio's SPLIT is turned off and the read answers:
/// the next over keys, from 12 m.
#[test]
fn fake_it_a_split_last_seen_on_and_unanswered_is_asked_once_a_period() {
    let engine = cq_engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
    let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
    let _ = b.ticks(1_500);
    assert!(
        !b.engine.lock().unwrap().tx_enabled(),
        "premise: the first over refused"
    );
    assert!(b.state.fake_it_split.seen_on(), "premise: read on");
    time_out_split_reads(&mut b, "never answered");
    while b.t.rem_euclid(15_000.0) >= 20.0 {
        let _ = b.ticks(1);
    }
    let mut asked = 0;
    for period in 0..4 {
        b.call_cq_now();
        let before = b.radio.sent().len();
        let _ = b.ticks(750);
        let reads = b.radio.sent()[before..]
            .iter()
            .filter(|l| *l == "s ?")
            .count();
        assert!(reads <= 1, "period {period}: split read {reads} times");
        asked += reads;
        let at = b.radio.vfos.lock().unwrap().tx_at_key.clone();
        assert!(at.is_empty(), "period {period}: keyed at {at:?}");
    }
    assert!(asked >= 3, "asked in only {asked} of 4 periods");
    {
        let mut v = b.radio.vfos.lock().unwrap();
        v.split_read_silent = false;
        v.split = false;
    }
    b.call_cq_now();
    let _ = b.ticks(1_500);
    let at = b.radio.vfos.lock().unwrap().tx_at_key.clone();
    assert!(
        !at.is_empty()
            && at
                .iter()
                .all(|hz| crate::rig::tuning::same_named_band(*hz, FT8_12M_DIAL)),
        "not keyed on 12 m once the split read off: {at:?}"
    );
    assert!(
        !b.state.fake_it_split.unanswered(),
        "still asking once a period after the read answered"
    );
}

/// The split read's flag line in shortly before its deadline, the VFO line never: an answer, as when
/// it comes earlier, not "no answer". It used to be no answer, and with nothing seen before, a radio
/// that said its split was on was marked unreadable and keyed.
#[test]
fn fake_it_a_split_flag_in_just_before_the_deadline_is_an_answer() {
    for on in [true, false] {
        let engine = engine_at(SplitMode::FakeIt, Tier::Ft8, 24.915, "12m", 1958.0);
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, on.then_some(STALE_10M_VFO_B));
        let deadline = b.rig.transport_deadline_ms();
        b.radio.vfos.lock().unwrap().split_read_flag_only_ms = Some(deadline - 70);
        assert_eq!(
            b.state.fake_it_split.read(&mut b.rig),
            on,
            "on {on}: the read"
        );
        assert!(!b.rig.split_unreadable, "on {on}: taken for no answer");
        assert_eq!(
            b.state.fake_it_split.seen_on(),
            on,
            "on {on}: the last seen"
        );
    }
}

// ── Which VFO the radio is on, after a connect ───────────────────────────────────────────────
// WSJT-X 3.0.2 puts a radio whose VFO it cannot read on VFO A as it opens it, and before its split
// (`Transceiver/HamlibTransceiver.cpp:686-752` and `:296-303`). Nexus selects A once, ahead of the
// first split.

/// Split Operation = Rig on a link just made: one A select, ahead of every split write, while the
/// station receives; and the overs start in the same slots at the same moment as with none. On a radio
/// that refuses the select too: it is asked three times, two seconds apart, and then left alone.
#[test]
fn through_hamlib_the_a_select_after_a_connect_costs_rig_split_no_over() {
    let run = |new_link: bool, refuse_v: bool| {
        let engine = cq_engine(SplitMode::Rig, 1441.0, |s| s.rig_model = 3081);
        let mut b = hamlib_bench_on(engine, FT8_DIAL, None);
        b.state.applied.rig_model = 3081;
        b.radio.vfos.lock().unwrap().refuse_v = refuse_v;
        if new_link {
            b.state.ask_which_vfo_again();
        }
        let overs = b.overs(3);
        (overs, b.radio.sent())
    };
    let (control, before) = run(false, false);
    let same_overs = |overs: &[Over]| {
        for (i, (o, c)) in overs.iter().zip(&control).enumerate() {
            // Behind the last select the split goes out again, with the first over.
            assert!(
                o.key.ends_with(&["S 1 VFOB".into(), "T 1".into()]) && (i == 0 || o.key.len() == 2),
                "over {}: {:?}",
                i + 1,
                o.key
            );
            assert_eq!(o.rx, Vec::<String>::new(), "over {}", i + 1);
            let late = (o.key_ms - c.key_ms).abs();
            assert!(late <= 20.0, "over {}: {late} ms", i + 1);
        }
    };
    let (overs, sent) = run(true, false);
    let selects = |w: &[String]| w.iter().filter(|l| l.starts_with("V ")).count();
    assert_eq!((selects(&before), selects(&sent)), (0, 1), "{sent:?}");
    let at = |l: &str| sent.iter().position(|w| w.starts_with(l)).expect(l);
    assert!(at("V VFOA") < at("S 1"), "{sent:?}");
    assert!(at("V VFOA") < at("I ") && at("I ") < at("T 1"), "{sent:?}");
    assert_eq!(overs[0].key, ["S 1 VFOB", "T 1"]);
    same_overs(&overs);
    let (overs, sent) = run(true, true);
    assert_eq!(selects(&sent), 3, "{sent:?}");
    same_overs(&overs);
}

/// …and with Call CQ pressed in the very slot of the connect, that over still goes out, less than half
/// a second later than without the select.
#[test]
fn a_late_start_right_after_a_connect_waits_for_the_a_select_and_keys() {
    let ticks = |new_link: bool| {
        let engine = engine_at(SplitMode::Rig, Tier::Ft8, 24.915, "12m", 1958.0);
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.rig_model = 3081;
            e.apply_settings(s);
        }
        let mut b = hamlib_bench_on(engine, FT8_12M_DIAL, Some(STALE_10M_VFO_B));
        b.state.applied.rig_model = 3081;
        if new_link {
            b.state.ask_which_vfo_again();
        }
        b.t = b.slot + 2_000.0;
        let from = b.t;
        b.call_cq_now();
        let key = b.ticks_to_key(100);
        assert!(b.radio.keyed(), "premise: the late start keyed: {key:?}");
        let on = b.radio.vfos.lock().unwrap().tx_at_key.clone();
        assert_eq!(on, [FT8_12M_DIAL], "{key:?}");
        assert_eq!(key.iter().any(|l| l == "V VFOA"), new_link, "{key:?}");
        b.t - from
    };
    let (control, after) = (ticks(false), ticks(true));
    eprintln!("LATE START: {control} ms without the select, {after} ms with it");
    assert!(after - control < 500.0, "{control} ms, {after} ms");
}

// ── A radio with a DATA flag its Hamlib driver does not send: the IC-746PRO ──────────────────

/// The IC-746PRO behind Hamlib: any mode takes it out of DATA, `PKTUSB` goes out as plain USB and
/// reads back as USB, and `1A 06`, sent raw, is what switches DATA (`tests/rigctld_icom_data_flag.rs`).
#[derive(Default)]
struct DataFlag {
    on: bool,
    /// How many `1A 06` came, and the one that is lost on the way.
    asked: usize,
    lost: usize,
    /// DATA at each key, and every mode or flag line that came while keyed.
    at_key: Vec<bool>,
    in_over: Vec<String>,
}

/// FT8 CQ on 20 m on an IC-746PRO in plain USB whose `lost`th `1A 06` never arrives, the link opened
/// as the app opens it.
fn ic746pro_bench(
    split: SplitMode,
    plain_ssb: bool,
    lost: usize,
) -> (Bench<Hamlib>, Arc<Mutex<DataFlag>>) {
    let engine = cq_engine(split, 1441.0, |s| {
        s.rig_model = 3046;
        s.data_modes_plain_ssb = plain_ssb;
    });
    let flag = Arc::new(Mutex::new(DataFlag {
        lost,
        ..DataFlag::default()
    }));
    let radio_flag = flag.clone();
    let keyed = Arc::new(AtomicBool::new(false));
    let k = keyed.clone();
    let peer = retuning_peer(FT8_DIAL, "USB", move |line, radio| {
        let mut flag = radio_flag.lock().unwrap();
        let raw = line.starts_with("+\\send_raw");
        if radio.keyed && (raw || line == "m" || line.starts_with("M ")) {
            flag.in_over.push(line.to_string());
        }
        let ok = || Some("RPRT 0\n".to_string());
        match line {
            "T 1" | "T 3" => {
                radio.keyed = true;
                k.store(true, Ordering::SeqCst);
                let on = flag.on;
                flag.at_key.push(on);
                ok()
            }
            "T 0" => {
                radio.keyed = false;
                k.store(false, Ordering::SeqCst);
                ok()
            }
            _ if raw => {
                flag.asked += 1;
                if flag.asked == flag.lost {
                    return Some("send_raw:\nRPRT -5\n".to_string());
                }
                flag.on = line.ends_with(":x1a:x06:x01:xfd");
                Some(
                    "send_raw:\nSend raw answer: 0xfe 0xfe 0xe0 0x66 0xfb 0xfd\nRPRT 0\n"
                        .to_string(),
                )
            }
            _ if line.starts_with("M ") => {
                flag.on = false;
                let word = line.split_whitespace().nth(1).unwrap_or("");
                radio.mode = word.strip_prefix("PKT").unwrap_or(word).to_string();
                ok()
            }
            _ if line.starts_with(['S', 'I', 'X']) => ok(),
            "i" => Some(format!("{FT8_DIAL}\n")),
            _ => None,
        }
    });
    let mut rig = Rig::rigctld(&peer.address);
    let mut state = loop_state();
    state.applied.rig_model = 3046;
    let _ = probe_cat(&mut rig, &state.applied);
    let vfos = Arc::new(Mutex::new(Vfos::default()));
    let radio = Hamlib { peer, keyed, vfos };
    (Bench::new(engine, state, rig, radio), flag)
}

/// An FT8 over on 20 m, a pick of 40 m, and two overs there.
fn an_over_a_band_change_and_two_more(b: &mut Bench<Hamlib>) -> Vec<Over> {
    let mut overs = b.overs(1);
    {
        let mut e = b.engine.lock().unwrap();
        e.set_frequency(7.074, "40m", "USB");
        e.start_cq(None).expect("Call CQ on 40 m");
        let _ = e.take_immediate_tx();
    }
    overs.extend(b.overs(2));
    overs
}

/// ⭐ FT8 KEYS AN IC-746PRO IN USB-D, every over, across a band change, and each section after it is
/// in its own mode: DATA on in the data modes, off on Phone. Before, `PKTUSB` reached the radio as
/// plain USB, which took it out of the USB-D its owner had set. No mode or flag line goes out during
/// an over, the DATA word is never given up, and each over keys at the same moment behind the same
/// lines as an IC-7300's, the CONTROL.
#[test]
fn an_ic746pro_is_in_usb_d_at_every_ft8_key_and_out_of_it_on_phone() {
    for split in [SplitMode::None, SplitMode::Rig, SplitMode::FakeIt] {
        let (mut b, flag) = ic746pro_bench(split, false, 0);
        let overs = an_over_a_band_change_and_two_more(&mut b);
        {
            let f = flag.lock().unwrap();
            assert_eq!(f.at_key, [true; 3], "{split:?}: DATA at each key");
            assert!(f.on, "{split:?}: and after the last over");
            assert!(
                f.in_over.is_empty(),
                "{split:?}: in an over: {:?}",
                f.in_over
            );
        }
        assert!(!refused(&b, 3046, "PKTUSB"), "{split:?}: the word given up");

        let mut control = data_word_bench(split, 3073, DataAnswer::Takes("PKTUSB"));
        let control_overs = an_over_a_band_change_and_two_more(&mut control);
        assert_eq!(mode_writes(&b), mode_writes(&control), "{split:?}");
        let keys = |overs: &[Over]| -> Vec<(f64, Vec<String>)> {
            overs.iter().map(|o| (o.key_ms, o.key.clone())).collect()
        };
        assert_eq!(keys(&overs), keys(&control_overs), "{split:?}");

        b.engine.lock().unwrap().set_tx_enabled(false);
        for section in ["phone", "psk", "phone", "sstv", "cw", "js8", "phone"] {
            b.engine.lock().unwrap().set_operating_mode(section, true);
            let _ = b.ticks(200);
            let word = b.engine.lock().unwrap().settings().rig_mode();
            assert_eq!(
                flag.lock().unwrap().on,
                word.starts_with("PKT"),
                "{split:?}, {section}: DATA in {word}"
            );
        }
    }
}

/// ONE `1A 06` LOST ON THE WAY LEAVES NO OVER IN PLAIN USB, whichever of the evening it is: it is
/// asked once more at once. A band change sets the mode twice, and nothing looks at the second.
#[test]
fn one_lost_data_flag_leaves_no_ft8_over_in_plain_usb() {
    for lost in 1..=3 {
        let (mut b, flag) = ic746pro_bench(SplitMode::None, false, lost);
        let _ = an_over_a_band_change_and_two_more(&mut b);
        let f = flag.lock().unwrap();
        assert!(
            f.asked > lost,
            "premise: number {lost} was lost, and asked again"
        );
        assert_eq!(f.at_key, [true; 3], "number {lost} lost: DATA at each key");
        assert!(f.in_over.is_empty(), "number {lost} lost: {:?}", f.in_over);
    }
}

/// "Data modes use plain SSB" keeps an IC-746PRO out of USB-D: a sound card on its MIC jack is
/// heard only there.
#[test]
fn data_modes_use_plain_ssb_keeps_an_ic746pro_out_of_usb_d() {
    let (mut b, flag) = ic746pro_bench(SplitMode::None, true, 0);
    flag.lock().unwrap().on = true; // as the owner left it
    let _ = an_over_a_band_change_and_two_more(&mut b);
    assert_eq!(flag.lock().unwrap().at_key, [false; 3]);
}

/// EVERY OTHER RADIO IS SENT WHAT IT ALWAYS WAS: each one in the list, opened as the app opens it and
/// put in every mode, gets its `M` lines and nothing behind them. CONTROL: the IC-746PRO gets its
/// flag, at the address its owner set, and not through a program that answers for the radio itself.
#[test]
fn only_an_ic746pro_on_hamlib_is_sent_the_data_flag() {
    let modes = [
        ("USB", "0"),
        ("LSB", "0"),
        ("AM", "0"),
        ("FM", "0"),
        ("PKTUSB", "1"),
        ("PKTLSB", "1"),
        ("PKTFM", "1"),
        ("CW", ""),
        ("CWR", ""),
        ("RTTY", ""),
        ("RTTYR", ""),
    ];
    let lines = |t: &Transport| {
        let peer = retuning_peer(FT8_DIAL, "USB", |line, _| {
            // The radio answers from the address it was asked at.
            let asked = line.strip_prefix("+\\send_raw 14 xfe:xfe:x");
            (!matches!(line, "f" | "m")).then(|| match asked {
                Some(to) => {
                    let addr = &to[..2];
                    format!(
                        "send_raw:\nSend raw answer: 0xfe 0xfe 0xe0 0x{addr} 0xfb 0xfd\nRPRT 0\n"
                    )
                }
                None => "RPRT 0\n".to_string(),
            })
        });
        let mut rig = Rig::rigctld(&peer.address);
        let _ = probe_cat(&mut rig, t);
        for (mode, _) in modes {
            rig.set_mode(mode, -1).unwrap();
        }
        let lines = peer.lines.lock().unwrap().clone();
        lines
    };
    let want = |addr: Option<&str>| {
        let mut want = vec!["f".to_string(), "m".to_string()];
        for (mode, on) in modes {
            want.push(format!("M {mode} -1"));
            if let Some(addr) = addr.filter(|_| !on.is_empty()) {
                want.push(format!(
                    "+\\send_raw 14 xfe:xfe:x{addr}:xe0:x1a:x06:x0{on}:xfd"
                ));
            }
        }
        want
    };
    let mut t = loop_state().applied;
    let models = crate::rigmodels::all_rig_models();
    assert!(models.iter().any(|(m, _)| *m == 3046), "premise: listed");
    for (model, _) in models {
        t.rig_model = model;
        let addr = (model == 3046).then_some("66");
        assert_eq!(lines(&t), want(addr), "model {model}");
    }
    t.rig_model = 3046;
    t.civ_addr = Some(0x6E);
    assert_eq!(lines(&t), want(Some("6e")), "its owner's address");
    for conn in ["omnirig", "tci"] {
        t.rig_conn = conn.into();
        assert!(t.is_omnirig() || t.is_tci(), "premise: {conn}");
        assert_eq!(lines(&t), want(None), "{conn}");
    }
}

/// REMOTE LEAVES FT8 ON AN IC-746PRO: another band, Phone, CW, and FT8 again, each applied, DATA on
/// in FT8 and off outside it. Hamlib reads its `PKTUSB` as `USB`, so Remote found a mode it did not
/// expect and refused every step that began on FT8, for good.
#[test]
fn remote_changes_band_and_leaves_ft8_on_an_ic746pro() {
    use tempo_app::remote_control::Outcome;
    let (mut b, flag) = ic746pro_bench(SplitMode::None, false, 0);
    let store = std::env::temp_dir()
        .join(format!("nexus-ic746pro-remote-{}", std::process::id()))
        .join("settings.json");
    {
        let mut e = b.engine.lock().unwrap();
        b.state.remote_radio_id = Some(e.settings().active_radio);
        e.configure_remote_settings_store(store.clone());
        e.set_tx_enabled(false);
    }
    let authority = tempo_app::remote_control::Revocation::default();
    let mut refused = Vec::new();
    for step in [
        "40m", "15m", "20m", "phone", "digital", "cw", "digital", "40m", "phone",
    ] {
        // Long enough for the loop to have judged a word that reads back otherwise.
        let _ = b.ticks(3_000);
        let receipt = {
            let permit = authority.permit(Instant::now() + Duration::from_secs(600));
            let mut e = b.engine.lock().unwrap();
            let cat = e.remote_monitor_observation().radio.readings.cat.unwrap();
            let link = cat.connection_generation;
            match step {
                "40m" => e.queue_remote_frequency(7.074, step, "USB", link, permit.unwrap()),
                "15m" => e.queue_remote_frequency(21.074, step, "USB", link, permit.unwrap()),
                "20m" => e.queue_remote_frequency(14.074, step, "USB", link, permit.unwrap()),
                _ => e.queue_remote_mode(step, true, link, permit.unwrap()),
            }
        }
        .expect(step);
        let _ = b.ticks(200);
        if !matches!(receipt.outcome(), Outcome::Applied { .. }) {
            refused.push((step, receipt.outcome()));
            continue;
        }
        let word = b.engine.lock().unwrap().settings().rig_mode();
        assert_eq!(
            flag.lock().unwrap().on,
            word.starts_with("PKT"),
            "{step}: {word}"
        );
    }
    let _ = std::fs::remove_dir_all(store.parent().unwrap());
    assert!(refused.is_empty(), "{refused:?}");
}
