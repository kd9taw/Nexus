//! The Flex daemon against the SmartSDR simulator (`tempo-flexsim`), over real TCP on loopback:
//! the rigctld shim's verbs as a rigctld client sends them, the slice report and intents through
//! the engine, bring-up and teardown. Every keying test counts the keying commands on the wire.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::time::{Duration, Instant};

use tempo_app::engine::slices::{SliceIntent, SliceRefusal};
use tempo_app::engine::Engine;
use tempo_flexsim::server::Event as SimEvent;
use tempo_flexsim::session::{Item, Pattern, Rule};
use tempo_flexsim::{Config as SimConfig, Fault, Foreign, Session as SimSession, Simulator};
use tempo_net::flex::encode::Station;
use tempo_net::flex::session;

use super::*;

/// The longest any single wait may take before a test fails.
const WAIT: Duration = Duration::from_secs(10);

/// Our handle in the bundled session (its first connection).
const OURS: u32 = 0x2B6E_1F40;

fn simulator(session: SimSession, faults: Vec<Fault>) -> Simulator {
    Simulator::start(
        session,
        SimConfig {
            faults,
            // The radio's own keepalive is not under test here.
            keepalive_timeout: Duration::from_secs(120),
            ..SimConfig::default()
        },
    )
    .expect("the simulator starts")
}

/// Production timing, except a shorter unkey deadline and teardown wait.
fn config(previous_handles: Vec<u32>) -> session::Config {
    let mut c = session::Config::new(Station::new(STATION).unwrap());
    c.unkey_deadline_ms = 1500;
    c.teardown_timeout_ms = 1000;
    c.previous_handles = previous_handles;
    c
}

fn daemon(sim: &Simulator) -> FlexDaemon {
    FlexDaemon::start_with(sim.tcp_addr(), 0, config(Vec::new())).expect("the daemon starts")
}

/// `rule` answers `command` with `code`, then sends `lines`.
fn rule(command: &str, code: &str, lines: &[&str]) -> (Pattern, Vec<Rule>) {
    (
        Pattern::Exact(command.to_string()),
        vec![Rule {
            code: code.to_string(),
            message: String::new(),
            items: lines.iter().map(|l| Item::Send(l.to_string())).collect(),
        }],
    )
}

/// The bundled session with `rules` added; an exact rule beats the bundled prefix rules.
fn with(mut s: SimSession, rules: Vec<(Pattern, Vec<Rule>)>) -> SimSession {
    for r in rules {
        s.rules.retain(|(p, _)| *p != r.0);
        s.rules.push(r);
    }
    s
}

/// The radio already has three slices when Nexus subscribes: our transmit slice A, our receive
/// slice B, and slice C of another client.
fn three_slices() -> SimSession {
    with(
        SimSession::v4_gui_client(),
        vec![rule(
            "sub slice all",
            "0",
            &[
                "S{h}|slice 0 in_use=1 RF_frequency=14.074000 mode=DIGU filter_lo=0 \
                 filter_hi=3000 tx=1 client_handle=0x{h} index_letter=A audio_level=50 \
                 audio_mute=0 agc_mode=med nb=0 nr=0 anf=0",
                "S{h}|slice 1 in_use=1 RF_frequency=7.074000 mode=DIGU filter_lo=0 \
                 filter_hi=3000 tx=0 client_handle=0x{h} index_letter=B audio_level=40 \
                 audio_mute=0 agc_mode=slow nb=0 nr=1 anf=0 rit_on=0",
                "S7A3C0001|slice 2 in_use=1 RF_frequency=3.573000 mode=USB tx=0 \
                 client_handle=0x7A3C0001 index_letter=C",
            ],
        )],
    )
}

/// A rigctld client on the shim, as Nexus's own `Rig` is one.
struct Client {
    reader: BufReader<TcpStream>,
    writer: TcpStream,
}

impl Client {
    fn connect(d: &FlexDaemon) -> Client {
        let writer = TcpStream::connect(d.local_addr()).expect("connect to the shim");
        writer.set_read_timeout(Some(WAIT)).unwrap();
        let reader = BufReader::new(writer.try_clone().unwrap());
        Client { reader, writer }
    }

    /// Send one verb and read `lines` lines of reply.
    fn ask(&mut self, verb: &str, lines: usize) -> String {
        writeln!(self.writer, "{verb}").unwrap();
        let mut out = String::new();
        for _ in 0..lines {
            self.reader.read_line(&mut out).expect("a reply line");
        }
        out
    }

    /// Send one verb and read reply lines until one starts with `last`.
    fn ask_until(&mut self, verb: &str, last: &str) -> String {
        writeln!(self.writer, "{verb}").unwrap();
        let mut out = String::new();
        loop {
            let mut line = String::new();
            self.reader.read_line(&mut line).expect("a reply line");
            out.push_str(&line);
            if line.starts_with(last) || line.is_empty() {
                return out;
            }
        }
    }
}

/// The commands on the wire, pings left out.
fn wire(sim: &Simulator) -> Vec<String> {
    sim.commands().into_iter().filter(|c| c != "ping").collect()
}

fn count(sim: &Simulator, text: &str) -> usize {
    wire(sim).iter().filter(|c| *c == text).count()
}

/// [`count`], once the radio has logged `text` at least `n` times. The shim answers a key or a
/// stop once the command is written to the session's socket, which can be before the radio has
/// read it: a count taken straight after the answer can miss it.
fn wait_count(sim: &Simulator, text: &str, n: usize) -> usize {
    sim.wait_for(WAIT, |log| {
        log.iter()
            .filter(|l| matches!(&l.event, SimEvent::Command { text: t, .. } if t == text))
            .count()
            >= n
    });
    count(sim, text)
}

/// Returns once the radio has read everything the session wrote before this call: a level of the
/// test's own goes out behind it on the same connection, and the radio has answered it.
fn wait_all_read(d: &FlexDaemon) {
    let level = tempo_net::flex::encode::Command::SliceAudioLevel {
        slice: 0,
        level: 50,
    };
    let answer = d.session().request(level, WAIT);
    assert!(answer.is_ok(), "the radio answers: {answer:?}");
}

/// Wait for `done` on the daemon's session.
fn wait_session(d: &FlexDaemon, what: &str, done: impl Fn(&session::Snapshot) -> bool) {
    assert!(
        d.session().wait_until(WAIT, done),
        "timed out waiting for {what}"
    );
}

/// Ask `verb` until it answers `want`, or fail.
fn ask_until_answer(c: &mut Client, verb: &str, want: &str) {
    let deadline = Instant::now() + WAIT;
    loop {
        if c.ask(verb, 1) == want {
            return;
        }
        assert!(Instant::now() < deadline, "{verb} never answered {want:?}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

// ── Bring-up and reads ──────────────────────────────────────────────────────────────────────

/// ⭐ A first connect finds no slice of ours, makes one the way GUI clients do — a panadapter,
/// then a slice on it — and the shim serves it: the dial, the mode in rigctld words, the
/// passband, PTT and the only VFO.
#[test]
fn a_first_connect_brings_up_a_slice_and_the_shim_serves_it() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let sent = wire(&sim);
    let at = |prefix: &str| {
        sent.iter()
            .position(|c| c.starts_with(prefix))
            .unwrap_or_else(|| panic!("no {prefix:?} in {sent:?}"))
    };
    assert!(at("client gui") < at("display panafall create x=1024 y=480"));
    assert!(at("display panafall create") < at("slice create pan=0x40000000 freq=14.100000"));
    let mut c = Client::connect(&d);
    assert_eq!(c.ask("f", 1), "14074000\n");
    assert_eq!(c.ask("m", 2), "PKTUSB\n3000\n");
    assert_eq!(c.ask("t", 1), "0\n");
    assert_eq!(c.ask("v", 1), "VFOA\n");
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
    assert_eq!(c.ask("V VFOB", 1), "RPRT -1\n", "there is no second VFO");
    assert_eq!(c.ask("l RFPOWER", 1), "0.500000\n");
    assert_eq!(c.ask("l AF", 1), "0.500000\n");
    assert_eq!(
        c.ask("u NB", 1),
        "RPRT -11\n",
        "the slice reported no nb yet"
    );
    assert!(d.is_alive());
}

/// The authored capabilities reach the radio loop through its own reader, and a verb the shim
/// does not implement answers what the shared encoder answers any backend that lacks it.
#[test]
fn the_shim_authors_its_caps_and_answers_the_rest_as_the_broker_does() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    let caps = crate::baud_ladder::parse_caps(&c.ask_until("\\dump_caps", "Get level:"));
    assert_eq!(caps, shim::authored_caps());
    assert_eq!(caps.rfpower_floor_milli, Some(0));
    assert!(caps.vfo_read_native);
    assert_eq!(caps.split_detect, crate::baud_ladder::SplitDetect::Absent);
    // Byte for byte the encoder's answers for a backend without the verb. A read between them.
    let mock = crate::rigctld_server::tests::MockRig::default();
    for verb in ["l STRENGTH", "J 100", "Z 100", "R +"] {
        let shared = match crate::rigctld_server::handle_command(verb, &mock) {
            crate::rigctld_server::Handled::Reply(r) => r,
            crate::rigctld_server::Handled::Close => unreachable!(),
        };
        assert_eq!(c.ask(verb, 1), shared, "{verb}");
        assert_eq!(c.ask("f", 1), "14074000\n");
    }
}

// ── The verb map ────────────────────────────────────────────────────────────────────────────

/// ⭐ Each shim write is ONE typed command on the wire, aimed at the served slice: the dial, the
/// mode (`PKTUSB` is `DIGU`), a width placed on the mode's side, RF power, AF and the three
/// noise functions.
#[test]
fn each_shim_write_is_one_typed_command_on_the_wire() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    let before = wire(&sim).len();
    for verb in [
        "F 7074000",
        "M USB 0",
        "M PKTUSB 3000",
        "L RFPOWER 0.25",
        "L AF 0.5",
        "U NB 1",
        "U NR 0",
        "U ANF 1",
    ] {
        assert_eq!(c.ask(verb, 1), "RPRT 0\n", "{verb}");
    }
    assert_eq!(
        wire(&sim)[before..],
        [
            "slice tune 0 7.074000",
            "slice set 0 mode=USB",
            "slice set 0 mode=DIGU",
            "filt 0 0 3000",
            "transmit set rfpower=25",
            "slice set 0 audio_level=50",
            "slice set 0 nb=1",
            "slice set 0 nr=0",
            "slice set 0 anf=1",
        ]
    );
}

/// What cannot be expressed is refused before anything is sent: a mode the radio does not
/// offer, a width the mode has no side for, a level out of range.
#[test]
fn a_write_the_radio_cannot_take_is_refused_before_anything_is_sent() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    let before = wire(&sim).len();
    assert_eq!(c.ask("M CWR 0", 1), "RPRT -1\n");
    assert_eq!(c.ask("M RTTY 500", 1), "RPRT -1\n");
    assert_eq!(c.ask("L RFPOWER 1.5", 1), "RPRT -1\n");
    assert_eq!(c.ask("L AF -0.1", 1), "RPRT -1\n");
    assert_eq!(c.ask("F 0", 1), "RPRT -1\n");
    assert!(
        wire(&sim)[before..].is_empty(),
        "{:?}",
        &wire(&sim)[before..]
    );
}

/// ⭐ A DIAL THE RADIO DOES NOT ANSWER IS NOT A DIAL IT REFUSED. Four tunes through the shim: one
/// the radio takes, one it never answers (the request waits out its timeout), one it answers with
/// an error code, and one sent after the session to the radio has ended. The error code is
/// `RPRT -1`, a refusal, as it always was. The silence and the ended session are Hamlib's
/// `RPRT -5` (ETIMEOUT), which the radio loop words and counts as no reply from the rig; both were
/// `RPRT -1`.
#[test]
fn a_dial_the_radio_does_not_answer_is_rprt_minus_5_and_its_error_code_stays_rprt_minus_1() {
    let session = with(
        SimSession::v4_gui_client(),
        vec![rule("slice tune 0 21.074000", "50000016", &[])],
    );
    let sim = simulator(
        session,
        vec![Fault::Unanswered {
            starting: "slice tune 0 7.074".into(),
            then_silent: false,
        }],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    let taken = c.ask("F 14080000", 1);
    let unanswered = c.ask("F 7074000", 1);
    let refused = c.ask("F 21074000", 1);
    drop(sim);
    wait_dead(&d);
    let ended = c.ask("F 14090000", 1);
    assert_eq!(
        (
            taken.as_str(),
            unanswered.as_str(),
            refused.as_str(),
            ended.as_str()
        ),
        ("RPRT 0\n", "RPRT -5\n", "RPRT -1\n", "RPRT -5\n")
    );
}

/// ⭐ …NOR IS A MODE, A WIDTH, A LEVEL OR A NOISE SWITCH. Each goes through the shim twice: once
/// to a radio that never answers it, once to one that answers it with an error code. `M PKTUSB
/// 2400` is taken as a mode and goes unanswered at its width; `M CW 0` at its mode. The error code
/// is `RPRT -1`, a refusal, as it always was; the silence is `RPRT -5`, as a dial's is. Every
/// silence was `RPRT -1`.
#[test]
fn a_mode_width_level_or_switch_the_radio_does_not_answer_is_rprt_minus_5_and_its_error_code_stays_rprt_minus_1(
) {
    let unanswered = |starting: &str| Fault::Unanswered {
        starting: starting.into(),
        then_silent: false,
    };
    let sim = simulator(
        with(
            SimSession::v4_gui_client(),
            [
                "filt 0 0 1800",
                "slice set 0 mode=AM",
                "transmit set rfpower=30",
                "slice set 0 audio_level=30",
                "cw wpm 30",
                "slice set 0 nr=1",
            ]
            .map(|refused| rule(refused, "50000016", &[]))
            .into(),
        ),
        [
            "filt 0 0 2400",
            "slice set 0 mode=CW",
            "transmit set rfpower=50",
            "slice set 0 audio_level=50",
            "cw wpm 20",
            "slice set 0 nb=1",
        ]
        .map(unanswered)
        .into(),
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    let silent = [
        "M PKTUSB 2400",
        "M CW 0",
        "L RFPOWER 0.5",
        "L AF 0.5",
        "L KEYSPD 20",
        "U NB 1",
    ]
    .map(|verb| c.ask(verb, 1));
    let refused = [
        "M PKTUSB 1800",
        "M AM 0",
        "L RFPOWER 0.3",
        "L AF 0.3",
        "L KEYSPD 30",
        "U NR 1",
    ]
    .map(|verb| c.ask(verb, 1));
    assert_eq!(
        (silent, refused),
        (
            ["RPRT -5\n"; 6].map(String::from),
            ["RPRT -1\n"; 6].map(String::from)
        )
    );
}

// ── Transmit ────────────────────────────────────────────────────────────────────────────────

/// ⭐ `T 1` keys through the core's admission (`xmit 1`), `t` follows the radio's interlock, and
/// `T 0` unkeys: keyed clears only on the interlock readback, never on the reply to `xmit 0`.
#[test]
fn t_keys_through_admission_and_the_readback_ends_it() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(wait_count(&sim, "xmit 1", 1), 1);
    ask_until_answer(&mut c, "t", "1\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    ask_until_answer(&mut c, "t", "0\n");
    assert_eq!(count(&sim, "xmit 1"), 1, "one key, the one asked for");
    assert!(count(&sim, "xmit 0") >= 1);
}

/// `t` follows the radio's interlock, not the session's proof of the unkey: once the radio reports
/// READY after our `xmit 0`, `t` reads 0 although the readback has not finished. The radio loop
/// reads `t` only while Nexus is idle, to see SOMEONE ELSE keying, and the tail of our own over
/// is not that. The window is widened to three seconds here so the read lands inside it, and the
/// session's unkey deadline to eight, so the widened window is still a confirmed unkey.
#[test]
fn t_reads_the_interlock_not_the_tail_of_our_own_readback() {
    let mut session = SimSession::v4_gui_client();
    for (pattern, rules) in &mut session.rules {
        if *pattern == Pattern::Exact("xmit 0".into()) {
            for item in rules.iter_mut().flat_map(|r| r.items.iter_mut()) {
                if *item == Item::Wait(430) {
                    *item = Item::Wait(3000);
                }
            }
        }
    }
    let sim = simulator(session, vec![]);
    let mut slow = config(Vec::new());
    slow.unkey_deadline_ms = 8000;
    let d = FlexDaemon::start_with(sim.tcp_addr(), 0, slow).expect("the daemon starts");
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    ask_until_answer(&mut c, "t", "1\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the radio READY with the readback unfinished", |s| {
        s.keyed
            && s.model
                .interlock
                .sample
                .as_ref()
                .is_some_and(|i| i.state == "READY")
    });
    assert_eq!(c.ask("t", 1), "0\n");
    assert!(
        d.session().snapshot().keyed,
        "the read landed inside the readback window"
    );
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
}

/// ⭐ The starts admission cannot prove the end of are refused, and NOTHING keying reaches the
/// wire: the ATU, the CW keyer. Stops are never gated, and with nothing of ours on the air they
/// send nothing at all: Nexus never stops another client's transmission.
#[test]
fn refused_starts_never_reach_the_wire_and_stops_send_only_for_ours() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("U TUNER 2", 1), "RPRT -1\n");
    assert_eq!(c.ask("b CQ TEST", 1), "RPRT -1\n");
    assert_eq!(c.ask("\\stop_morse", 1), "RPRT 0\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    let sent = wire(&sim);
    for keying in ["atu start", "cwx send", "xmit 1", "xmit 0", "cwx clear"] {
        assert!(
            !sent.iter().any(|c| c.starts_with(keying)),
            "{keying} on the wire: {sent:?}"
        );
    }
    assert_eq!(c.ask("U TUNER 0", 1), "RPRT -11\n", "no sender, no meaning");
}

/// ⭐ Another client's transmit slice is never keyed: our own slice is served receive-only and
/// `T 1` is refused, with no `xmit 1` on the wire. The control is
/// [`t_keys_through_admission_and_the_readback_ends_it`], where the same verb keys.
#[test]
fn another_clients_transmit_slice_is_never_keyed() {
    let sim = simulator(
        SimSession::v4_gui_client(),
        vec![Fault::ForeignClient(Foreign::default())],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    assert_eq!(c.ask("f", 1), "14074000\n", "our own slice, never theirs");
    assert_eq!(c.ask("T 1", 1), "RPRT -1\n");
    assert_eq!(count(&sim, "xmit 1"), 0);
    let foreign = Foreign::default();
    assert!(
        !wire(&sim).iter().any(|c| foreign.is_named_by(c)),
        "nothing aimed at the other client's objects: {:?}",
        wire(&sim)
    );
}

// ── Rig split: a slice pair ─────────────────────────────────────────────────────────────────

/// `rule` with a reply message.
fn rule_with(command: &str, code: &str, message: &str, lines: &[&str]) -> (Pattern, Vec<Rule>) {
    let (pattern, mut rules) = rule(command, code, lines);
    rules[0].message = message.to_string();
    (pattern, rules)
}

/// The split slice's create, as the shim sends it for the bundled slice A (14.074 DIGU on our pan).
const SPLIT_CREATE: &str = "slice create pan=0x40000000 freq=14.074000 mode=DIGU";

/// The bundled session where the radio makes slice 1 for a split and reports what each split
/// command does: the new slice, the transmit flag moving, the tune, the mode, the removal.
fn split_session(create: (Pattern, Vec<Rule>), move_to_1: (Pattern, Vec<Rule>)) -> SimSession {
    with(
        SimSession::v4_gui_client(),
        vec![
            create,
            move_to_1,
            rule(
                "slice set 0 tx=1",
                "0",
                &["S{h}|slice 1 tx=0", "S{h}|slice 0 tx=1"],
            ),
            rule(
                "slice tune 1 14.075000 autopan=0",
                "0",
                &["S{h}|slice 1 RF_frequency=14.075000"],
            ),
            rule("slice set 1 mode=DIGU", "0", &["S{h}|slice 1 mode=DIGU"]),
            rule("slice remove 1", "0", &["S{h}|slice 1 in_use=0"]),
        ],
    )
}

fn creates_slice_1() -> (Pattern, Vec<Rule>) {
    rule_with(
        SPLIT_CREATE,
        "0",
        "1",
        &[
            "S{h}|slice 1 in_use=1 RF_frequency=14.074000 mode=DIGU filter_lo=0 filter_hi=3000 \
           active=1 tx=0 client_handle=0x{h} pan=0x40000000 index_letter=B audio_mute=0",
        ],
    )
}

fn moves_to_1() -> (Pattern, Vec<Rule>) {
    rule(
        "slice set 1 tx=1",
        "0",
        &["S{h}|slice 0 tx=0", "S{h}|slice 1 tx=1"],
    )
}

/// The split commands on the wire since `before`.
fn split_wire(sim: &Simulator, before: usize) -> Vec<String> {
    wire(sim)[before..]
        .iter()
        .filter(|c| c.starts_with("slice") || c.starts_with("filt") || c.starts_with("xmit"))
        .cloned()
        .collect()
}

/// ⭐ `S 1 VFOB` puts the transmitter on a second slice of ours where the dial is: the radio makes
/// it, its audio is muted, and the transmit flag moves to it. `I` tunes THAT slice without moving
/// the pan, `X` sets its mode; the dial (`f`) stays on the receive slice, and `s`, `i`, `x` read
/// the split back.
#[test]
fn rig_split_puts_the_transmitter_on_a_second_slice_of_ours() {
    let sim = simulator(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("I 14075000", 1), "RPRT 0\n");
    assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT 0\n");
    assert_eq!(
        split_wire(&sim, before),
        [
            SPLIT_CREATE,
            "slice set 1 audio_mute=1",
            "slice set 1 tx=1",
            "slice tune 1 14.075000 autopan=0",
            "slice set 1 mode=DIGU",
        ]
    );
    assert_eq!(c.ask("s", 2), "1\nVFOB\n");
    ask_until_answer(&mut c, "i", "14075000\n");
    assert_eq!(c.ask("x", 2), "PKTUSB\n3000\n");
    assert_eq!(
        c.ask("f", 1),
        "14074000\n",
        "the dial stays on the receive slice"
    );
    assert_eq!(d.session().snapshot().model.tx_slices(), [1]);
}

/// ⭐ `S 0` moves the transmit flag back to the receive slice and removes the split slice; a
/// second `S 0`, with nothing to undo, sends nothing.
#[test]
fn split_off_puts_the_transmitter_back_on_the_receive_slice() {
    let sim = simulator(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT 0\n");
    assert_eq!(
        split_wire(&sim, before),
        ["slice set 0 tx=1", "slice remove 1"]
    );
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
    assert_eq!(c.ask("f", 1), "14074000\n");
    wait_session(&d, "the split slice gone", |s| {
        s.model.tx_slices() == [0] && !s.model.slices.contains_key(&1)
    });
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT 0\n");
    assert!(split_wire(&sim, before).is_empty());
}

/// ⭐ A REFUSED SPLIT IS A REFUSAL, NEVER `RPRT 0`. The radio out of slices refuses the create:
/// `S 1` is `RPRT -1` and the flag never moves. The radio refusing the move: `RPRT -1`, and the
/// slice made for it is removed. And with no split, `I` and `X` are refused before anything is
/// sent: the receive slice is never tuned in the split slice's place.
#[test]
fn a_refused_split_is_a_refusal_and_leaves_nothing_behind() {
    // No slice to make.
    let sim = simulator(
        split_session(rule_with(SPLIT_CREATE, "50000001", "", &[]), moves_to_1()),
        vec![],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT -1\n");
    assert_eq!(c.ask("I 14075000", 1), "RPRT -1\n");
    assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT -1\n");
    assert_eq!(split_wire(&sim, before), [SPLIT_CREATE]);
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
    drop(c);
    drop(d);

    // The move refused.
    let sim = simulator(
        split_session(creates_slice_1(), rule("slice set 1 tx=1", "5000002D", &[])),
        vec![],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT -1\n");
    assert_eq!(
        split_wire(&sim, before),
        [
            SPLIT_CREATE,
            "slice set 1 audio_mute=1",
            "slice set 1 tx=1",
            "slice remove 1",
        ]
    );
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
    assert_eq!(d.session().snapshot().model.tx_slices(), [0]);

    // Control: the transmit VFO must be B.
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 1 VFOA", 1), "RPRT -1\n");
    assert!(split_wire(&sim, before).is_empty());
}

/// ⭐ THE SPLIT IS HELD BETWEEN OVERS: three overs as the engine sends them (`S 1`, `I`, `X`, key,
/// unkey) open ONE slice, and each over keys on it. A 6600M has four slices; an over that opened
/// one would run out on the fourth.
#[test]
fn three_overs_on_a_held_split_open_one_slice() {
    let sim = simulator(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    for over in 1..=3 {
        assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n", "over {over}");
        assert_eq!(c.ask("I 14075000", 1), "RPRT 0\n", "over {over}");
        assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT 0\n", "over {over}");
        assert_eq!(c.ask("T 1", 1), "RPRT 0\n", "over {over}");
        assert_eq!(wait_count(&sim, "xmit 1", over), over);
        assert_eq!(d.session().snapshot().model.tx_slices(), [1], "over {over}");
        assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
        wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    }
    assert_eq!(count(&sim, SPLIT_CREATE), 1, "{:?}", wire(&sim));
    assert_eq!(count(&sim, "slice set 1 tx=1"), 1, "the flag moved once");
    assert_eq!(count(&sim, "slice remove 1"), 0);
    assert_eq!(c.ask("s", 2), "1\nVFOB\n");
}

/// ⭐ A HELD SPLIT OVER ADDS NO ROUND TRIP. The engine writes `S 1`, `I` and `X` before every
/// over; with the flag already on the split slice and the slice already on that frequency and
/// mode (by the radio's report and by the last write it took), each is answered at once and
/// nothing reaches the radio. A changed `I` still tunes; after a refused `I`, and on a new split
/// slice, the next `I` is a real write even to the frequency the slice reports.
#[test]
fn an_unchanged_split_write_on_a_held_over_sends_nothing() {
    let session = with(
        split_session(creates_slice_1(), moves_to_1()),
        vec![
            rule(
                "slice tune 1 14.076000 autopan=0",
                "0",
                &["S{h}|slice 1 RF_frequency=14.076000"],
            ),
            rule(
                "slice tune 1 14.074000 autopan=0",
                "0",
                &["S{h}|slice 1 RF_frequency=14.074000"],
            ),
            rule("slice tune 1 14.077000 autopan=0", "50000015", &[]),
        ],
    );
    let sim = simulator(session, vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("I 14075000", 1), "RPRT 0\n");
    assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT 0\n");
    ask_until_answer(&mut c, "i", "14075000\n");
    for over in 1..=3 {
        let before = wire(&sim).len();
        let started = Instant::now();
        assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n", "over {over}");
        assert_eq!(c.ask("I 14075000", 1), "RPRT 0\n", "over {over}");
        assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT 0\n", "over {over}");
        let took = started.elapsed();
        assert_eq!(
            split_wire(&sim, before),
            Vec::<String>::new(),
            "over {over}"
        );
        assert!(took < Duration::from_millis(250), "over {over}: {took:?}");
        assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
        assert_eq!(wait_count(&sim, "xmit 1", over), over);
        assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
        wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    }
    // A changed `I` tunes.
    let before = wire(&sim).len();
    assert_eq!(c.ask("I 14076000", 1), "RPRT 0\n");
    assert_eq!(
        split_wire(&sim, before),
        ["slice tune 1 14.076000 autopan=0"]
    );
    ask_until_answer(&mut c, "i", "14076000\n");
    // A refused `I` forgets the last one: the next is written although the slice reports it.
    assert_eq!(c.ask("I 14077000", 1), "RPRT -1\n");
    let before = wire(&sim).len();
    assert_eq!(c.ask("I 14076000", 1), "RPRT 0\n");
    assert_eq!(
        split_wire(&sim, before),
        ["slice tune 1 14.076000 autopan=0"]
    );
    // A new split slice: nothing it took is known.
    assert_eq!(c.ask("I 14074000", 1), "RPRT 0\n");
    ask_until_answer(&mut c, "i", "14074000\n");
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT 0\n");
    wait_session(&d, "the split slice gone", |s| {
        !s.model.slices.contains_key(&1)
    });
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    let before = wire(&sim).len();
    assert_eq!(c.ask("I 14074000", 1), "RPRT 0\n");
    assert_eq!(
        split_wire(&sim, before),
        ["slice tune 1 14.074000 autopan=0"]
    );
}

/// ⭐ NEVER RETUNE OR REASSIGN THE TRANSMITTER WHILE KEYED. With an over of ours on the air, `I`,
/// `X` and `S 0` are refused and nothing reaches the wire; once the unkey is proven the same
/// verbs go through (the control).
#[test]
fn the_split_slice_is_never_moved_tuned_or_re_moded_while_keyed() {
    let sim = simulator(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_session(&d, "transmitting", |s| {
        s.model
            .interlock
            .sample
            .as_ref()
            .is_some_and(|i| i.state == "TRANSMITTING")
    });
    let before = wire(&sim).len();
    assert_eq!(c.ask("I 14075000", 1), "RPRT -1\n");
    assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT -1\n");
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT -1\n");
    assert!(
        split_wire(&sim, before).is_empty(),
        "{:?}",
        split_wire(&sim, before)
    );
    // The refused `S 0` is owed: the split is still on, as Nexus's own leftover (`TX`), never as
    // a split the operator set.
    assert_eq!(c.ask("s", 2), "1\nTX\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    assert_eq!(c.ask("I 14075000", 1), "RPRT 0\n");
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT 0\n");
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
}

/// ⭐ AN UNCHANGED WRITE WHILE KEYED IS STILL REFUSED. With the split slice already on the
/// frequency and mode the last `I` and `X` took, the same `I` and `X` sent while an over is on the
/// air are refused, never answered OK by the shortcut, and nothing reaches the wire. The control is
/// the same pair unkeyed, answered at once with nothing sent.
#[test]
fn an_unchanged_split_write_while_keyed_is_refused() {
    let sim = simulator(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("I 14075000", 1), "RPRT 0\n");
    assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT 0\n");
    ask_until_answer(&mut c, "i", "14075000\n");
    // The control: unkeyed, the same pair is answered with nothing sent.
    let before = wire(&sim).len();
    assert_eq!(c.ask("I 14075000", 1), "RPRT 0\n");
    assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT 0\n");
    assert_eq!(split_wire(&sim, before), Vec::<String>::new());
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_session(&d, "transmitting", |s| {
        s.model
            .interlock
            .sample
            .as_ref()
            .is_some_and(|i| i.state == "TRANSMITTING")
    });
    let before = wire(&sim).len();
    assert_eq!(c.ask("I 14075000", 1), "RPRT -1\n");
    assert_eq!(c.ask("X PKTUSB -1", 1), "RPRT -1\n");
    assert!(
        split_wire(&sim, before).is_empty(),
        "{:?}",
        split_wire(&sim, before)
    );
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// A rule for `command` that answers success and sends `lines`: a way to have the radio report
/// something at a chosen moment, as another client acting between two verbs would.
fn reports_on(command: &str, lines: &[&str]) -> (Pattern, Vec<Rule>) {
    rule(command, "0", lines)
}

/// The command `L RFPOWER 0.25` sends; aimed at no slice, so it cannot touch the split.
const POKE: &str = "transmit set rfpower=25";

/// ⭐ ANOTHER STATION'S TRANSMITTER IS NEVER TAKEN FOR A SPLIT. On a multiFLEX radio another
/// client's slice may hold the transmit flag: `S 1` is refused and the flag never moves, whether
/// the split is new (nothing is even created) or held from an earlier over and the other client
/// has taken the flag since. The control is the held `S 1` before they took it.
#[test]
fn another_clients_transmitter_is_never_taken_for_a_split() {
    // A new split, with the other client holding the flag from the start.
    let sim = simulator(
        split_session(creates_slice_1(), moves_to_1()),
        vec![Fault::ForeignClient(Foreign::default())],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT -1\n");
    assert!(
        split_wire(&sim, before).is_empty(),
        "{:?}",
        split_wire(&sim, before)
    );
    drop(c);
    drop(d);

    // A held split, and the other client takes the flag between overs.
    let foreign = "S7A3C0001|slice 3 in_use=1 RF_frequency=14.200000 mode=USB tx=1 \
                   client_handle=0x7A3C0001 pan=0x40000001";
    let session = with(
        split_session(creates_slice_1(), moves_to_1()),
        vec![reports_on(POKE, &["S{h}|slice 1 tx=0", foreign])],
    );
    let sim = simulator(session, vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n", "the control: held");
    assert_eq!(c.ask("L RFPOWER 0.25", 1), "RPRT 0\n");
    wait_session(&d, "the other client's flag", |s| {
        s.model.tx_slices() == [3]
    });
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT -1\n");
    assert_eq!(count(&sim, "slice set 1 tx=1"), 1, "{:?}", wire(&sim));
    assert_eq!(d.session().snapshot().model.tx_slices(), [3]);
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
}

/// ⭐ A FAILED `S 0` IS OWED, NEVER FORGOTTEN, AND NEVER READ AS THE OPERATOR'S SPLIT. The radio
/// refuses the move back once: `S 0` answers `RPRT -1`, `s` says the split is on but names the
/// transmit VFO `TX` (Nexus's own leftover), a restore of that (`S 1 TX`) is refused, and nothing
/// is keyed while the flag is still on the split slice. The radio loop's next quiet point
/// finishes it, after which the next over keys on the receive slice.
#[test]
fn a_failed_split_off_is_finished_at_the_next_quiet_point() {
    let session = with(
        split_session(creates_slice_1(), moves_to_1()),
        vec![(
            Pattern::Exact("slice set 0 tx=1".into()),
            vec![
                Rule {
                    code: "5000002D".into(),
                    message: String::new(),
                    items: vec![],
                },
                Rule {
                    code: "0".into(),
                    message: String::new(),
                    items: vec![
                        Item::Send("S{h}|slice 1 tx=0".into()),
                        Item::Send("S{h}|slice 0 tx=1".into()),
                    ],
                },
            ],
        )],
    );
    let sim = simulator(session, vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("I 14075000", 1), "RPRT 0\n");
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT -1\n");
    assert_eq!(c.ask("s", 2), "1\nTX\n");
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 1 TX", 1), "RPRT -1\n");
    assert_eq!(c.ask("T 1", 1), "RPRT -1\n");
    assert!(
        split_wire(&sim, before).is_empty(),
        "nothing keyed or moved: {:?}",
        split_wire(&sim, before)
    );
    let refused = d.key_refused_since(Instant::now() - WAIT);
    assert!(
        refused
            .as_ref()
            .is_some_and(|(why, _)| why.contains("turning split off has not finished")),
        "{refused:?}"
    );
    // The quiet point.
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert_eq!(
        split_wire(&sim, before),
        ["slice set 0 tx=1", "slice remove 1"]
    );
    wait_session(&d, "the split slice gone", |s| {
        s.model.tx_slices() == [0] && !s.model.slices.contains_key(&1)
    });
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(wait_count(&sim, "xmit 1", 1), 1);
    assert_eq!(d.session().snapshot().model.tx_slices(), [0]);
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// The other half: `S 0` refused while an over is on the air is owed too, and `S 1 VFOB` (a
/// split asked for again) takes it back, keeping the same slice pair.
#[test]
fn a_split_off_refused_while_keyed_is_owed_and_a_new_split_on_keeps_the_pair() {
    let sim = simulator(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_session(&d, "keyed", |s| s.keyed);
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT -1\n");
    // Keyed: the quiet point does nothing, and never moves the flag under an over.
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert!(split_wire(&sim, before)
        .iter()
        .all(|c| c.starts_with("xmit")));
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    assert_eq!(c.ask("s", 2), "1\nTX\n");
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("s", 2), "1\nVFOB\n");
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert!(split_wire(&sim, before).is_empty(), "no longer owed");
    assert_eq!(count(&sim, SPLIT_CREATE), 1);
}

/// ⭐ A DIAL ON ANOTHER BAND NEVER LEAVES THE TRANSMITTER ON THE OLD ONE. `F` to 40 m with the
/// split slice on 20 m takes the split down first (the flag back, the slice removed), then tunes.
/// The control: `F` within the band tunes the receive slice and keeps the pair.
#[test]
fn a_band_change_takes_the_split_down_before_the_dial_moves() {
    let session = with(
        split_session(creates_slice_1(), moves_to_1()),
        vec![
            rule(
                "slice tune 0 14.076000",
                "0",
                &["S{h}|slice 0 RF_frequency=14.076000"],
            ),
            rule(
                "slice tune 0 7.074000",
                "0",
                &["S{h}|slice 0 RF_frequency=7.074000"],
            ),
        ],
    );
    let sim = simulator(session, vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    let before = wire(&sim).len();
    assert_eq!(c.ask("F 14076000", 1), "RPRT 0\n");
    assert_eq!(split_wire(&sim, before), ["slice tune 0 14.076000"]);
    assert_eq!(
        c.ask("s", 2),
        "1\nVFOB\n",
        "the control: same band, pair kept"
    );
    let before = wire(&sim).len();
    assert_eq!(c.ask("F 7074000", 1), "RPRT 0\n");
    assert_eq!(
        split_wire(&sim, before),
        [
            "slice set 0 tx=1",
            "slice remove 1",
            "slice tune 0 7.074000"
        ]
    );
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
}

/// A band change that cannot take the split down now (an over on the air) is refused: the dial
/// stays, and the take-down is owed.
#[test]
fn a_band_change_while_keyed_with_a_split_is_refused() {
    let sim = simulator(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_session(&d, "keyed", |s| s.keyed);
    let before = wire(&sim).len();
    assert_eq!(c.ask("F 7074000", 1), "RPRT -1\n");
    assert!(
        !split_wire(&sim, before)
            .iter()
            .any(|c| c.starts_with("slice")),
        "{:?}",
        split_wire(&sim, before)
    );
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    assert_eq!(c.ask("s", 2), "1\nTX\n");
}

/// ⭐ A SLICE CREATE WHOSE ANSWER IS LOST LEAKS NOTHING. The radio answers the create with
/// nothing that names a slice (and, separately, does not answer it at all), then reports a new
/// slice of ours anyway: `S 1` is refused, and the new slice is removed at the quiet point. Slice
/// A, which was ours before the ask, is never touched.
#[test]
fn a_split_create_answered_unreadably_or_not_at_all_leaks_no_slice() {
    let late_slice = "S{h}|slice 1 in_use=1 RF_frequency=14.074000 mode=DIGU tx=0 \
                      client_handle=0x{h} pan=0x40000000 index_letter=B audio_mute=0";
    // Answered, but with no slice number.
    let sim = simulator(
        split_session(
            rule_with(SPLIT_CREATE, "0", "", &[late_slice]),
            moves_to_1(),
        ),
        vec![],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT -1\n");
    wait_session(&d, "the slice the radio made", |s| {
        s.model.slices.contains_key(&1)
    });
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert_eq!(split_wire(&sim, before), ["slice remove 1"]);
    assert_eq!(count(&sim, "slice remove 0"), 0);
    drop(c);
    drop(d);

    // Not answered at all; the radio reports the slice later.
    let session = with(
        split_session(creates_slice_1(), moves_to_1()),
        vec![reports_on(POKE, &[late_slice])],
    );
    let sim = simulator(
        session,
        vec![Fault::Unanswered {
            starting: SPLIT_CREATE.into(),
            then_silent: false,
        }],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT -1\n");
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert!(split_wire(&sim, before).is_empty(), "nothing has appeared");
    assert_eq!(c.ask("L RFPOWER 0.25", 1), "RPRT 0\n");
    wait_session(&d, "the slice the radio made", |s| {
        s.model.slices.contains_key(&1)
    });
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert_eq!(split_wire(&sim, before), ["slice remove 1"]);
    assert_eq!(count(&sim, "slice remove 0"), 0);
}

/// THE QUIET POINT HOLDS THE RADIO LOOP AT MOST ONE REQUEST TIME, whatever it owes. The worst
/// case: a stray slice from a lost create to remove AND an owed take-down, on a radio that answers
/// neither. The removal and the take-down share one deadline, so the radio loop is held about
/// [`shim::REQUEST_TIMEOUT`] (500 ms), never one per command; what is left stays owed, and keys
/// stay refused meanwhile.
#[test]
fn the_quiet_point_holds_the_radio_loop_one_request_time_at_most() {
    let slice_1 = "S{h}|slice 1 in_use=1 RF_frequency=14.074000 mode=DIGU tx=0 \
                   client_handle=0x{h} pan=0x40000000 index_letter=B audio_mute=0";
    let session = with(
        split_session(creates_slice_1(), moves_to_1()),
        vec![
            (
                Pattern::Exact(SPLIT_CREATE.into()),
                vec![
                    // The first create's answer names no slice; the slice appears later.
                    Rule {
                        code: "0".into(),
                        message: String::new(),
                        items: vec![],
                    },
                    Rule {
                        code: "0".into(),
                        message: "2".into(),
                        items: vec![Item::Send(
                            "S{h}|slice 2 in_use=1 RF_frequency=14.074000 mode=DIGU tx=0 \
                             client_handle=0x{h} pan=0x40000000 index_letter=C audio_mute=0"
                                .into(),
                        )],
                    },
                ],
            ),
            rule(
                "slice set 2 tx=1",
                "0",
                &["S{h}|slice 0 tx=0", "S{h}|slice 2 tx=1"],
            ),
            reports_on(POKE, &[slice_1]),
        ],
    );
    let unanswered = |starting: &str| Fault::Unanswered {
        starting: starting.into(),
        then_silent: false,
    };
    let sim = simulator(
        session,
        vec![unanswered("slice set 0 tx=1"), unanswered("slice remove 1")],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT -1\n", "the lost create");
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("L RFPOWER 0.25", 1), "RPRT 0\n");
    wait_session(&d, "the stray slice", |s| s.model.slices.contains_key(&1));
    assert_ne!(c.ask("S 0 VFOA", 1), "RPRT 0\n", "the take-down is owed");
    let before = wire(&sim).len();
    let started = Instant::now();
    d.sync_tx_routing(false, false);
    let held = started.elapsed();
    eprintln!(
        "the quiet point held the radio loop {} ms",
        held.as_millis()
    );
    assert_eq!(
        split_wire(&sim, before).first().map(String::as_str),
        Some("slice remove 1")
    );
    assert!(
        held < shim::REQUEST_TIMEOUT + Duration::from_millis(200),
        "held {held:?}"
    );
    assert_eq!(c.ask("s", 2), "1\nTX\n", "still owed");
    assert_eq!(c.ask("T 1", 1), "RPRT -1\n", "and nothing keys meanwhile");
}

/// ⭐ A SPLIT BELONGS TO THE SESSION THAT MADE IT. A hold from another session (another client
/// handle) is never used: `s` does not report it, `I` does not tune its slice, `S 0` sends nothing
/// for it, and it is dropped. And a session that ends clears the hold.
#[test]
fn a_split_from_another_session_is_never_used_and_an_ended_session_clears_it() {
    let sim = simulator(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(
        c.ask("s", 2),
        "1\nVFOB\n",
        "the control: this session's own"
    );
    {
        let mut hold = d.state.split.lock().unwrap();
        let mine = hold.expect("held");
        *hold = Some(shim::SplitHold {
            handle: 0x5EED_0001,
            ..mine
        });
    }
    let before = wire(&sim).len();
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
    assert_eq!(c.ask("I 14075000", 1), "RPRT -1\n");
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT 0\n");
    assert!(
        split_wire(&sim, before).is_empty(),
        "{:?}",
        split_wire(&sim, before)
    );
    assert_eq!(*d.state.split.lock().unwrap(), None);
    drop(c);
    drop(d);

    // The session ends with a split held.
    let sim = simulator(
        split_session(creates_slice_1(), moves_to_1()),
        vec![Fault::DisconnectMidOver {
            after: Duration::from_millis(100),
            radio_stays_keyed: false,
        }],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert!(d.state.split.lock().unwrap().is_some());
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_dead(&d);
    let deadline = Instant::now() + WAIT;
    while d.state.split.lock().unwrap().is_some() {
        assert!(Instant::now() < deadline, "the hold outlived its session");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// [`moves_to_1`], after which the radio reports the receive slice closed (by the operator in
/// SmartSDR, or by another client).
fn moves_to_1_then_slice_0_closes() -> (Pattern, Vec<Rule>) {
    rule(
        "slice set 1 tx=1",
        "0",
        &[
            "S{h}|slice 0 tx=0",
            "S{h}|slice 1 tx=1",
            "S{h}|slice 0 in_use=0",
        ],
    )
}

/// ⭐ A SPLIT WHOSE RECEIVE SLICE IS CLOSED OUTSIDE NEXUS NEVER WEDGES. Slice A is closed while
/// the split is held: the transmit flag has no slice of ours to go back to, so `S 0` lets the
/// split go and keeps the split slice as a plain slice with the flag, its audio back on. Nothing
/// moves the flag or removes the slice, and from then on the dial is that slice: `F` to another
/// band tunes it. (The control, a normal `S 0`, is
/// `split_off_puts_the_transmitter_back_on_the_receive_slice`.)
#[test]
fn a_split_whose_receive_slice_is_closed_lets_go_and_the_band_changes() {
    let session = with(
        split_session(creates_slice_1(), moves_to_1_then_slice_0_closes()),
        vec![rule(
            "slice tune 1 7.074000",
            "0",
            &["S{h}|slice 1 RF_frequency=7.074000"],
        )],
    );
    let sim = simulator(session, vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    wait_session(&d, "slice A closed", |s| !s.model.slices.contains_key(&0));
    let before = wire(&sim).len();
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT 0\n");
    assert_eq!(split_wire(&sim, before), ["slice set 1 audio_mute=0"]);
    assert_eq!(*d.state.split.lock().unwrap(), None);
    assert_eq!(c.ask("s", 2), "0\nVFOA\n");
    let before = wire(&sim).len();
    assert_eq!(c.ask("F 7074000", 1), "RPRT 0\n");
    assert_eq!(split_wire(&sim, before), ["slice tune 1 7.074000"]);
    ask_until_answer(&mut c, "f", "7074000\n");
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT 0\n");
    assert_eq!(d.session().snapshot().model.tx_slices(), [1]);
}

/// The same with nothing asked of the shim: the radio loop's quiet point lets the split go, never
/// under an over (keyed, it waits for the unkey), and an over after it keys on the slice left.
#[test]
fn a_split_whose_receive_slice_is_closed_is_let_go_at_the_quiet_point() {
    let sim = simulator(
        split_session(creates_slice_1(), moves_to_1_then_slice_0_closes()),
        vec![],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    wait_session(&d, "slice A closed", |s| !s.model.slices.contains_key(&0));
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_session(&d, "keyed", |s| s.keyed);
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert!(
        split_wire(&sim, before)
            .iter()
            .all(|c| c.starts_with("xmit")),
        "nothing under an over: {:?}",
        split_wire(&sim, before)
    );
    assert!(d.state.split.lock().unwrap().is_some());
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert_eq!(split_wire(&sim, before), ["slice set 1 audio_mute=0"]);
    assert_eq!(*d.state.split.lock().unwrap(), None);
    let before = wire(&sim).len();
    d.sync_tx_routing(false, false);
    assert!(split_wire(&sim, before).is_empty(), "nothing owed any more");
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(wait_count(&sim, "xmit 1", 2), 2);
    assert_eq!(d.session().snapshot().model.tx_slices(), [1]);
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

// ── CW through the radio's keyer: switched on in tests only ─────────────────────────────────
//
// Admission refuses every CWX word in production (`tempo_net::flex::admission::BENCHED`) until a
// tester's bench confirms its readback. These tests open the door the way only tests can
// (tempo-net's `flex-unbenched`), so the path behind it runs on the same checks it will run on
// once switched on.

/// [`config`] with the door past the bench's list open.
fn unbenched() -> session::Config {
    let mut c = config(Vec::new());
    c.unbenched = true;
    c
}

/// A daemon on [`unbenched`].
fn cw_daemon(sim: &Simulator) -> FlexDaemon {
    FlexDaemon::start_with(sim.tcp_addr(), 0, unbenched()).expect("the daemon starts")
}

/// The served slice put in CW through the shim, once the radio reports it.
fn in_cw(c: &mut Client, d: &FlexDaemon) {
    assert_eq!(c.ask("M CW 0", 1), "RPRT 0\n");
    wait_session(d, "the slice in CW", |s| {
        s.model.slices.get(&0).and_then(|s| s.mode.as_deref()) == Some("CW")
    });
    wait_session(d, "the readback idle", |s| s.transmit_ready);
}

/// The CWX commands on the wire.
fn cwx_wire(sim: &Simulator) -> Vec<String> {
    wire(sim)
        .into_iter()
        .filter(|c| c.starts_with("cwx ") || c.starts_with("xmit "))
        .collect()
}

/// ⭐ `L KEYSPD` sets the radio's CW keyer speed, `cw wpm`, which keys nothing; `l KEYSPD` reads
/// the speed the radio reports, whoever set it. A speed outside the keyer's 5–100 sends nothing.
#[test]
fn l_keyspd_sets_the_radios_cw_speed() {
    let sim = simulator(
        with(
            SimSession::v4_gui_client(),
            vec![rule("cw wpm 28", "0", &["S0|transmit speed=28"])],
        ),
        vec![],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    assert_eq!(c.ask("l KEYSPD", 1), "20\n", "the radio's own speed");
    let before = wire(&sim).len();
    assert_eq!(c.ask("L KEYSPD 28", 1), "RPRT 0\n");
    ask_until_answer(&mut c, "l KEYSPD", "28\n");
    assert_eq!(c.ask("L KEYSPD 101", 1), "RPRT -1\n");
    assert_eq!(c.ask("L KEYSPD fast", 1), "RPRT -1\n");
    assert_eq!(wire(&sim)[before..], ["cw wpm 28"]);
}

/// How long the session held our CWX keyed after `b <word>` was answered.
fn keyed_for(c: &mut Client, d: &FlexDaemon, word: &str) -> Duration {
    let sent = Instant::now();
    assert_eq!(c.ask(&format!("b {word}"), 1), "RPRT 0\n", "{word}");
    assert!(d.session().snapshot().keyed, "{word} keyed at once");
    wait_session(d, "the word ended", |s| !s.keyed);
    sent.elapsed()
}

/// ⭐ A word goes to the radio's keyer as one `cwx send`, and the session holds it keyed for the
/// word's keying time at the radio's speed plus the break-in window: the simulated radio lets go
/// 0.7 s after it keys, but "W9XYZ" at the radio's 20 WPM keys for 4.38 s, and the end is proven
/// no sooner than 4.38 + 0.3 + 0.3 s after it was sent. Right after Nexus sets a slower speed the
/// radio has not reported yet, the word is timed at that one.
#[test]
fn a_cw_word_goes_out_as_one_cwx_send_timed_at_the_radios_speed() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = cw_daemon(&sim);
    let mut c = Client::connect(&d);
    in_cw(&mut c, &d);
    let word = tempo_core::cw::morse_duration_ms("W9XYZ", 20);
    assert_eq!(word, 4_380.0);
    let held = keyed_for(&mut c, &d, "W9XYZ");
    assert!(
        held >= Duration::from_millis(4_380 + 600) && held < Duration::from_millis(4_380 + 1_600),
        "{held:?}"
    );
    assert_eq!(cwx_wire(&sim), ["cwx send \"W9XYZ\" 1"]);
    // 10 WPM set, not yet reported (the bundled radio does not echo it): "TEST" keys 2.52 s at
    // 10 WPM, 1.26 s at the radio's 20.
    assert_eq!(c.ask("L KEYSPD 10", 1), "RPRT 0\n");
    let held = keyed_for(&mut c, &d, "TEST");
    assert!(held >= Duration::from_millis(2_520 + 600), "{held:?}");
    assert_eq!(
        cwx_wire(&sim),
        ["cwx send \"W9XYZ\" 1", "cwx send \"TEST\" 2"]
    );
    assert_eq!(d.alarm(), None);
}

/// ⭐ A word the client does not send goes nowhere and says why, for the CW line
/// ([`FlexDaemon::key_refused_since`], with no audio cause): on a DIGU slice, where the CW ID after
/// an FT 73 is queued; with the radio's break-in off; and, as it ships, at all. The same word keys
/// on a CW slice with break-in on.
#[test]
fn a_cw_word_the_client_does_not_send_says_why() {
    let refused = |c: &mut Client, d: &FlexDaemon| {
        let asked = Instant::now();
        assert_eq!(c.ask("b CQ", 1), "RPRT -1\n");
        d.key_refused_since(asked)
    };
    let sim = simulator(with_mode_echo(), vec![]);
    let d = cw_daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(
        refused(&mut c, &d),
        Some((
            "CW not sent: the radio's transmit slice is in DIGU, not CW. Nexus sends CW to the \
             radio's keyer only in CW."
                .to_string(),
            None
        ))
    );
    assert_eq!(cwx_wire(&sim), Vec::<String>::new());
    in_cw(&mut c, &d);
    assert_eq!(c.ask("b CQ", 1), "RPRT 0\n", "the control");
    wait_count(&sim, "cwx send \"CQ\" 1", 1);
    assert_eq!(cwx_wire(&sim), ["cwx send \"CQ\" 1"]);

    // Break-in off.
    let mut session = with_mode_echo();
    for (pattern, rules) in &mut session.rules {
        if *pattern == Pattern::Exact("sub tx all".into()) {
            for item in rules.iter_mut().flat_map(|r| r.items.iter_mut()) {
                if let Item::Send(line) = item {
                    *line = line.replace(" break_in=1 ", " break_in=0 ");
                }
            }
        }
    }
    let sim = simulator(session, vec![]);
    let d = cw_daemon(&sim);
    let mut c = Client::connect(&d);
    in_cw(&mut c, &d);
    assert_eq!(
        refused(&mut c, &d),
        Some((
            "CW not sent: break-in is off on the radio. Turn on break-in in SmartSDR, or use \
             another keyer."
                .to_string(),
            None
        ))
    );
    assert_eq!(cwx_wire(&sim), Vec::<String>::new());

    // As it ships: the switch off.
    let sim = simulator(with_mode_echo(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    in_cw(&mut c, &d);
    assert_eq!(refused(&mut c, &d), Some((CW_BETA_OFF.to_string(), None)));
    assert_eq!(cwx_wire(&sim), Vec::<String>::new());
}

/// ⭐ The radio's Beta setting (`RadioProfile::flex_native_unbenched`, off by default) is what the
/// production start hands the client's session. Off, the client neither tunes with the radio's
/// carrier, runs its ATU nor sends CW, and a word is refused with the words it ships with; on, all
/// three are switched on, and a word goes out to the radio's keyer through every other check.
#[test]
fn the_radios_beta_setting_switches_the_clients_cw_tune_and_atu() {
    for beta in [false, true] {
        let sim = simulator(with_mode_echo(), vec![]);
        let d = FlexDaemon::start(sim.tcp_addr(), 0, beta).expect("the daemon starts");
        assert_eq!(
            (d.tunes_natively(), d.runs_atu(), d.sends_cw()),
            (beta, beta, beta)
        );
        let mut c = Client::connect(&d);
        in_cw(&mut c, &d);
        let asked = Instant::now();
        if beta {
            assert_eq!(c.ask("b CQ", 1), "RPRT 0\n");
            wait_count(&sim, "cwx send \"CQ\" 1", 1);
            assert_eq!(cwx_wire(&sim), ["cwx send \"CQ\" 1"]);
        } else {
            assert_eq!(c.ask("b CQ", 1), "RPRT -1\n");
            assert_eq!(
                d.key_refused_since(asked),
                Some((CW_BETA_OFF.to_string(), None))
            );
            assert_eq!(cwx_wire(&sim), Vec::<String>::new());
        }
    }
}

/// ⭐ A word with a character Nexus has no Morse for is not sent, and the CW line names the
/// character: Nexus cannot time it (`morse_duration_ms` skips it), while the radio's keyer may send
/// it, so the word could outlast the window its readback holds open and end in a false alarm. The
/// same word without it goes out.
#[test]
fn a_cw_word_nexus_cannot_time_is_refused_by_name() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = cw_daemon(&sim);
    let mut c = Client::connect(&d);
    in_cw(&mut c, &d);
    for (word, c_) in [("W9XYZ!", '!'), ("OP'S", '\''), ("5NN#", '#')] {
        let asked = Instant::now();
        assert_eq!(c.ask(&format!("b {word}"), 1), "RPRT -1\n", "{word}");
        assert_eq!(
            d.key_refused_since(asked),
            Some((
                format!(
                    "CW not sent: Nexus has no Morse for \"{c_}\", so it cannot tell how long the \
                     radio takes to send it. Take it out of the message, or use another keyer."
                ),
                None
            )),
            "{word}"
        );
    }
    assert_eq!(cwx_wire(&sim), Vec::<String>::new());
    assert_eq!(c.ask("b W9XYZ", 1), "RPRT 0\n", "the control");
    wait_count(&sim, "cwx send \"W9XYZ\" 1", 1);
    assert_eq!(cwx_wire(&sim), ["cwx send \"W9XYZ\" 1"]);
}

/// The tune carrier's and the key's commands on the wire.
fn tune_wire(sim: &Simulator) -> Vec<String> {
    wire(sim)
        .into_iter()
        .filter(|c| c.starts_with("transmit tune") || c.starts_with("xmit "))
        .collect()
}

/// ⭐ THE RADIO'S TUNE CARRIER IS OFF AS IT SHIPS, AND TYPED BEHIND THE DOOR. As it ships the client
/// says so (`tunes_natively`, and `sends_cw` for its CW), and a tune it is asked for is refused
/// before anything reaches the radio, as admission refuses every start no bench has confirmed. With
/// the test-only door open the same typed calls start the carrier (`transmit tune 1`) and end it
/// with its own stop (`transmit tune 0`), its end proven, no alarm; and the client reads what the
/// radio reports beside Tune: the bundled radio's 10 % tune power and its transmit timeout off.
#[test]
fn the_radios_tune_carrier_is_off_as_it_ships_and_typed_behind_the_door() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!((d.tunes_natively(), d.sends_cw()), (false, false));
    assert_eq!(
        d.tune_on(3_000),
        Err(Some(Refusal::NoReadback(StartKind::Tune)))
    );
    assert_eq!(tune_wire(&sim), Vec::<String>::new());

    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = cw_daemon(&sim);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!((d.tunes_natively(), d.sends_cw()), (true, true));
    assert_eq!(
        d.radio_tune(),
        FlexTune {
            power_pct: Some(10),
            tx_timeout_ms: Some(0)
        }
    );
    assert_eq!(d.tune_on(3_000), Ok(()));
    wait_session(&d, "the radio tuned", |s| {
        s.model.transmit.tune == Some(true)
    });
    assert!(matches!(d.tune_off(), StopOutcome::Sent { .. }));
    wait_session(&d, "the end proven", |s| !s.keyed);
    assert_eq!(tune_wire(&sim), ["transmit tune 1", "transmit tune 0"]);
    assert_eq!(d.alarm(), None);
}

// ── The radio's own ATU: switched on in tests only ──────────────────────────────────────────

/// The ATU's commands on the wire, and both stops a cycle can take.
fn atu_wire(sim: &Simulator) -> Vec<String> {
    wire(sim)
        .into_iter()
        .filter(|c| c.starts_with("atu ") || c == "xmit 0" || c.starts_with("transmit tune"))
        .collect()
}

/// The bundled radio answering `sub atu all` with `lines` in place of its own `atu` status.
fn atu_reported(lines: &[&str]) -> SimSession {
    with(
        SimSession::v4_gui_client(),
        vec![rule("sub atu all", "0", lines)],
    )
}

/// ⛔ Nor is a key or a CW word written by the session itself once Stop TX has come, whoever asked
/// for it before; an unkey goes out, and so does a word after the stop.
#[test]
fn a_stop_keeps_a_key_and_a_cw_word_from_the_radio() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = cw_daemon(&sim);
    let stop = tempo_app::engine::StopTx::default();
    d.set_stop_tx(stop.clone());
    let mut c = Client::connect(&d);
    in_cw(&mut c, &d);
    stop.press();
    assert_eq!(c.ask("b CQ", 1), "RPRT -1\n");
    assert_eq!(c.ask("T 1", 1), "RPRT -1\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    assert_eq!(cwx_wire(&sim), Vec::<String>::new());
    assert!(!wire(&sim).contains(&"xmit 1".to_string()));
    // The next word, after a stop the engine has acted on.
    d.set_stop_tx(tempo_app::engine::StopTx::default());
    assert_eq!(c.ask("b CQ", 1), "RPRT 0\n");
    wait_count(&sim, "cwx send \"CQ\" 1", 1);
}

/// ⛔ Nor does a key, a CW word or a tune-up go to a radio no longer in use; its unkey still does.
#[test]
fn nothing_keys_a_flex_no_longer_in_use() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = cw_daemon(&sim);
    d.set_stop_tx(crate::rig::tests::stops_of_a_radio_left());
    let mut c = Client::connect(&d);
    in_cw(&mut c, &d);
    assert_eq!(c.ask("b CQ", 1), "RPRT -1\n");
    assert_eq!(c.ask("T 1", 1), "RPRT -1\n");
    assert_eq!(c.ask("U TUNER 2", 1), "RPRT -1\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    assert_eq!(cwx_wire(&sim), Vec::<String>::new());
    assert!(!wire(&sim).contains(&"xmit 1".to_string()));
    assert!(!atu_wire(&sim).contains(&"atu start".to_string()));
}

/// ⛔ The radio's ATU is not started once Stop TX has come, and nothing is said of it; the next press
/// starts it.
#[test]
fn a_stop_keeps_the_atu_from_starting() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = cw_daemon(&sim);
    let stop = tempo_app::engine::StopTx::default();
    d.set_stop_tx(stop.clone());
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    stop.press_tx_off();
    assert_eq!(c.ask("U TUNER 2", 1), "RPRT -1\n");
    // A start is answered once it is written, which can be before the radio has read it.
    wait_all_read(&d);
    assert_eq!(atu_wire(&sim), Vec::<String>::new());
    assert_eq!(*d.state.atu_refused.lock().unwrap(), None);
    // The next one, after a stop the engine has acted on.
    d.set_stop_tx(tempo_app::engine::StopTx::default());
    assert_eq!(c.ask("U TUNER 2", 1), "RPRT 0\n");
    wait_all_read(&d);
    assert_eq!(atu_wire(&sim), ["atu start"]);
}

/// ⭐ THE ATU BUTTON SHOWS ONLY FOR A FITTED TUNER, FROM THE RADIO'S OWN STATUS. Behind the door,
/// `u TUNER` answers from the radio's `atu` status: `0` while a tuner is fitted and no cycle has
/// matched yet (the bundled radio's `NONE`), `1` once one has, and nothing at all (`RPRT -11`, so
/// no button) for a radio that reports no tuner, by `atu_enabled=0` or by no `atu` status. The
/// client's start-tune capability follows (`starts_atu`). A press on a radio with no tuner is
/// refused by the client, nothing reaches the wire, and the reason is kept for the ATU line. As it
/// ships, `u TUNER` is not answered, as before, whatever the radio reports.
#[test]
fn the_atu_button_shows_only_for_a_fitted_tuner() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = cw_daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(
        (c.ask("u TUNER", 1), d.runs_atu(), d.starts_atu()),
        ("0\n".to_string(), true, true)
    );
    assert_eq!(c.ask("U TUNER 2", 1), "RPRT 0\n");
    wait_session(&d, "the cycle proven", |s| {
        !s.keyed && s.model.atu.status.as_deref() == Some("TUNE_SUCCESSFUL")
    });
    assert_eq!(c.ask("u TUNER", 1), "1\n");
    assert_eq!(atu_wire(&sim), ["atu start"]);
    assert_eq!(d.alarm(), None);

    for lines in [
        vec![],
        vec!["S0|atu status=NONE atu_enabled=0 memories_enabled=0 using_mem=0"],
    ] {
        let sim = simulator(atu_reported(&lines), vec![]);
        let d = cw_daemon(&sim);
        let mut c = Client::connect(&d);
        wait_session(&d, "the readback idle", |s| s.transmit_ready);
        assert_eq!(
            (c.ask("u TUNER", 1), d.starts_atu(), d.radio_atu()),
            ("RPRT -11\n".to_string(), false, None),
            "{lines:?}"
        );
        assert_eq!(c.ask("U TUNER 2", 1), "RPRT -1\n");
        assert_eq!(atu_wire(&sim), Vec::<String>::new());
        assert_eq!(
            *d.state.atu_refused.lock().unwrap(),
            Some("ATU not started: the radio reports no antenna tuner.".to_string())
        );
    }

    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(
        (
            c.ask("u TUNER", 1),
            d.runs_atu(),
            d.starts_atu(),
            d.radio_atu()
        ),
        ("RPRT -11\n".to_string(), false, false, None)
    );
}

/// ⭐ AN ATU START THE RADIO REFUSES ENDS QUIETLY, AND THE ATU LINE SAYS WHY. The radio answers the
/// first `atu start` with an error and keys nothing: no stop, no alarm, the session up, nothing of
/// ours believed on the air, and the ATU line carries the radio's code. The next press clears it
/// and runs a cycle, beside which the radio's tune power, transmit timeout and result are read.
/// (Which code a radio refuses with is not established: the simulator's error code stands in.)
#[test]
fn a_refused_atu_start_ends_quietly_and_the_atu_line_says_why() {
    let bundled = SimSession::v4_gui_client();
    let cycle = bundled.rules[bundled.lookup("atu start").expect("a rule")].1[0].clone();
    let refused = Rule {
        code: tempo_flexsim::fault::REFUSED.to_string(),
        message: String::new(),
        items: Vec::new(),
    };
    let session = with(
        bundled,
        vec![(Pattern::Exact("atu start".into()), vec![refused, cycle])],
    );
    let sim = simulator(session, vec![]);
    let d = cw_daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(
        c.ask("U TUNER 2", 1),
        "RPRT 0\n",
        "written: the radio answers after"
    );
    wait_session(&d, "the start ended", |s| {
        !s.keyed || s.phase == Phase::Closed
    });
    // The watcher keeps the radio's words once it has read them.
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut why = d.radio_atu().and_then(|a| a.refused);
    while why.is_none() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
        why = d.radio_atu().and_then(|a| a.refused);
    }
    assert_eq!(
        (why, d.keyed(), d.is_alive(), d.alarm(), atu_wire(&sim)),
        (
            Some("ATU not started: the radio refused it (0x5000002C).".to_string()),
            false,
            true,
            None,
            vec!["atu start".to_string()]
        )
    );

    assert_eq!(c.ask("U TUNER 2", 1), "RPRT 0\n");
    wait_session(&d, "the cycle proven", |s| {
        !s.keyed && s.model.atu.status.as_deref() == Some("TUNE_SUCCESSFUL")
    });
    assert_eq!(
        d.radio_atu(),
        Some(FlexAtu {
            tune: FlexTune {
                power_pct: Some(10),
                tx_timeout_ms: Some(0)
            },
            status: Some("TUNE_SUCCESSFUL".to_string()),
            refused: None
        })
    );
    assert_eq!(atu_wire(&sim), ["atu start", "atu start"]);
    assert_eq!(d.alarm(), None);
}

/// [`split_session`] where the radio refuses the first move of the flag back to slice A (busy),
/// so an `S 0` stays owed until the quiet point; the second move goes through.
fn split_with_a_slow_take_down() -> SimSession {
    with(
        split_session(creates_slice_1(), moves_to_1()),
        vec![(
            Pattern::Exact("slice set 0 tx=1".into()),
            vec![
                Rule {
                    code: "5000002D".into(),
                    message: String::new(),
                    items: vec![],
                },
                Rule {
                    code: "0".into(),
                    message: String::new(),
                    items: vec![
                        Item::Send("S{h}|slice 1 tx=0".into()),
                        Item::Send("S{h}|slice 0 tx=1".into()),
                    ],
                },
            ],
        )],
    )
}

/// ⭐ THE RADIO'S OWN TUNE CARRIER AND ATU NEVER KEY A SPLIT SLICE BEING TAKEN DOWN, as `T 1` and
/// CW never do: while the flag is still on it, a native tune and an ATU press are refused before
/// anything reaches the radio, with the reason on the PTT and ATU lines. Once the quiet point has
/// put the flag back, both go out (the control).
#[test]
fn a_native_tune_or_atu_start_waits_for_the_split_take_down() {
    let sim = simulator(split_with_a_slow_take_down(), vec![]);
    let d = cw_daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(c.ask("S 0 VFOA", 1), "RPRT -1\n");
    assert_eq!(c.ask("s", 2), "1\nTX\n");
    let refused = d.tune_on(3_000);
    assert!(
        matches!(&refused, Err(Some(Refusal::SplitTakeDown { why }))
            if why.contains("turning split off has not finished")),
        "{refused:?}"
    );
    assert!(super::tune_refusal_words(refused.unwrap_err().as_ref())
        .starts_with("Tune not keyed: the transmitter is still on Nexus's split slice"));
    assert_eq!(c.ask("U TUNER 2", 1), "RPRT -1\n");
    assert!(d.state.atu_refused.lock().unwrap().as_deref().is_some_and(
        |w| w.starts_with("ATU not started: the transmitter is still on Nexus's split slice")
    ));
    assert_eq!(atu_wire(&sim), Vec::<String>::new(), "nothing keyed");

    // The quiet point finishes the take-down; then both start.
    d.sync_tx_routing(false, false);
    wait_session(&d, "the split slice gone", |s| {
        s.model.tx_slices() == [0] && !s.model.slices.contains_key(&1)
    });
    assert_eq!(d.tune_on(3_000), Ok(()));
    wait_session(&d, "the radio tuned", |s| {
        s.model.transmit.tune == Some(true)
    });
    assert!(matches!(d.tune_off(), StopOutcome::Sent { .. }));
    wait_session(&d, "the end proven", |s| !s.keyed);
    assert_eq!(c.ask("U TUNER 2", 1), "RPRT 0\n");
    wait_session(&d, "the cycle proven", |s| {
        !s.keyed && s.model.atu.status.as_deref() == Some("TUNE_SUCCESSFUL")
    });
    assert_eq!(
        atu_wire(&sim),
        ["transmit tune 1", "transmit tune 0", "atu start"]
    );
}

/// ⭐ An amplifier in line (the simulator's PGXL profile: the radio's PTT_REQUESTED carries
/// `reason=AMP:PG-XL`): an over through the client ends on its readback, with no alarm, as it
/// ships. Any other reason on the same report still ends in the alarm.
#[test]
fn an_over_with_an_amplifier_in_line_ends_without_an_alarm() {
    let over = |reason: &str| {
        let sim = simulator(
            SimSession::v4_gui_client(),
            vec![Fault::KeyingReason {
                reason: reason.into(),
            }],
        );
        let d = daemon(&sim);
        let mut c = Client::connect(&d);
        wait_session(&d, "the readback idle", |s| s.transmit_ready);
        assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
        ask_until_answer(&mut c, "t", "1\n");
        assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
        let ended = d
            .session()
            .wait_until(WAIT, |s| !s.keyed || s.phase == session::Phase::Closed);
        assert!(ended, "{reason}");
        (d.is_alive(), d.alarm())
    };
    assert_eq!(over(tempo_flexsim::fault::PGXL), (true, None));
    let (alive, alarm) = over("PA_RANGE");
    assert!(!alive);
    assert!(
        alarm
            .as_deref()
            .is_some_and(|a| a.contains("did not confirm the unkey")),
        "{alarm:?}"
    );
}

// ── The receiver set and the intents ────────────────────────────────────────────────────────

/// A Flex station's engine: model 2036, the client's report observed.
fn flex_engine(d: &FlexDaemon) -> Engine {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    let mut s = e.settings().clone();
    s.rig_model = 2036;
    e.apply_settings(s);
    e.observe_flex_slices(Some(d.slices()));
    e
}

fn receiver_set(e: &Engine) -> serde_json::Value {
    serde_json::to_value(e.snapshot()).unwrap()["radio"]["receivers"]["set"].clone()
}

/// ⭐ THE ROUND TRIP. The radio's slices reach the snapshot as the indexed receiver set, each
/// slice keyed by the radio's index with its owner and transmit flag; an intent for our other
/// slice goes engine → loop → client → radio as one typed command, and the radio's own report
/// brings the result back to the snapshot.
#[test]
fn the_receiver_set_round_trips_from_the_radio_to_the_snapshot_and_back() {
    let echo = |cmd: &str, status: &str| rule(cmd, "0", &[status]);
    let session = with(
        three_slices(),
        vec![
            echo(
                "slice tune 1 7.035500",
                "S{h}|slice 1 RF_frequency=7.035500",
            ),
            echo(
                "slice set 1 mode=USB",
                "S{h}|slice 1 mode=USB filter_lo=100 filter_hi=2900",
            ),
            echo(
                "filt 1 200 2700",
                "S{h}|slice 1 filter_lo=200 filter_hi=2700",
            ),
            echo("slice set 1 agc_mode=fast", "S{h}|slice 1 agc_mode=fast"),
            echo("slice set 1 audio_level=25", "S{h}|slice 1 audio_level=25"),
            echo("slice set 1 audio_mute=1", "S{h}|slice 1 audio_mute=1"),
            echo("slice set 1 nb=1", "S{h}|slice 1 nb=1"),
            echo("slice set 1 nr=0", "S{h}|slice 1 nr=0"),
            echo("slice set 1 anf=1", "S{h}|slice 1 anf=1"),
        ],
    );
    let sim = simulator(session, vec![]);
    let d = daemon(&sim);
    assert!(
        !wire(&sim).iter().any(|c| c.starts_with("slice create")),
        "our transmit slice was there already: no bring-up"
    );
    let mut e = flex_engine(&d);
    let set = receiver_set(&e);
    assert_eq!(set.as_array().map(Vec::len), Some(3), "{set}");
    assert_eq!(
        (
            &set[0]["id"],
            &set[0]["index"],
            &set[0]["transmits"],
            &set[0]["owner"]
        ),
        (&"slice".into(), &0.into(), &true.into(), &"ours".into())
    );
    assert_eq!(set[1]["letter"], "B");
    assert_eq!(set[1]["dialMhz"], 7.074);
    assert_eq!(set[1]["band"], "40m");
    assert_eq!(set[1]["rigMode"], "PKTUSB");
    assert_eq!(set[1]["agc"], "slow");
    assert_eq!(set[1]["afGain"], 0.4_f32 as f64);
    assert_eq!((&set[1]["nr"], &set[1]["ritHz"]), (&true.into(), &0.into()));
    assert_eq!(set[2]["owner"], "foreign");
    assert_eq!(set[2]["letter"], "C");

    // Engine → loop → client → radio: one typed command per intent, in order.
    let before = wire(&sim).len();
    for intent in [
        SliceIntent::Tune { mhz: 7.0355 },
        SliceIntent::Mode { mode: "USB".into() },
        SliceIntent::Filter {
            low_hz: 200,
            high_hz: 2700,
        },
        SliceIntent::Agc {
            speed: "fast".into(),
        },
        SliceIntent::AfGain { gain: 0.25 },
        SliceIntent::Mute { muted: true },
        SliceIntent::NoiseBlanker { on: true },
        SliceIntent::NoiseReduction { on: false },
        SliceIntent::AutoNotch { on: true },
    ] {
        e.request_slice(1, intent.clone())
            .unwrap_or_else(|r| panic!("{intent:?}: {r}"));
        for w in e.take_slice_writes() {
            let outcome = d.apply(w.index, &w.intent);
            assert_eq!(outcome, Ok(()), "{:?}", w.intent);
            e.observe_slice_write(&w, outcome);
        }
    }
    assert_eq!(
        wire(&sim)[before..],
        [
            "slice tune 1 7.035500",
            "slice set 1 mode=USB",
            "filt 1 200 2700",
            "slice set 1 agc_mode=fast",
            "slice set 1 audio_level=25",
            "slice set 1 audio_mute=1",
            "slice set 1 nb=1",
            "slice set 1 nr=0",
            "slice set 1 anf=1",
        ]
    );

    // The radio → the snapshot: its report is the readback.
    wait_session(&d, "the radio's report of every change", |s| {
        s.model.slices.get(&1).is_some_and(|b| b.anf == Some(true))
    });
    e.observe_flex_slices(Some(d.slices()));
    let b = &receiver_set(&e)[1];
    assert_eq!(b["dialMhz"], 7.0355);
    assert_eq!(b["rigMode"], "USB");
    assert_eq!(b["filterWidthHz"], 2500);
    assert_eq!(b["agc"], "fast");
    assert_eq!(b["afGain"], 0.25);
    assert_eq!(
        (&b["muted"], &b["nb"], &b["nr"], &b["notch"]),
        (&true.into(), &true.into(), &false.into(), &true.into())
    );
    assert_eq!(e.last_slice_refusal(), None);
}

/// ⭐ The two doors. The engine refuses intents for the transmit slice and another client's
/// slice; the client refuses them again at the wire, against the radio's latest report. Nothing
/// reaches the radio either way.
#[test]
fn the_transmit_slice_and_another_clients_slice_are_refused_at_both_doors() {
    let sim = simulator(three_slices(), vec![]);
    let d = daemon(&sim);
    let mut e = flex_engine(&d);
    assert_eq!(
        e.request_slice(0, SliceIntent::Tune { mhz: 14.2 }),
        Err(SliceRefusal::TransmitSlice(0))
    );
    assert_eq!(
        e.request_slice(2, SliceIntent::Mute { muted: true }),
        Err(SliceRefusal::NotOurs(2))
    );
    let before = wire(&sim).len();
    assert!(d.apply(0, &SliceIntent::Tune { mhz: 14.2 }).is_err());
    assert!(d.apply(2, &SliceIntent::Mute { muted: true }).is_err());
    assert!(d.apply(7, &SliceIntent::Mute { muted: true }).is_err());
    assert!(
        wire(&sim)[before..].is_empty(),
        "{:?}",
        &wire(&sim)[before..]
    );
}

// ── Start and teardown ──────────────────────────────────────────────────────────────────────

/// The radio refuses Nexus as a GUI client: the start fails with the reason, so the radio loop
/// falls back to SmartSDR CAT, and nothing was made on the radio.
#[test]
fn a_refused_registration_fails_the_start_with_the_reason() {
    let session = with(
        SimSession::v4_gui_client(),
        vec![rule("client gui", "F3000001", &[])],
    );
    let sim = simulator(session, vec![]);
    let err = FlexDaemon::start_with(sim.tcp_addr(), 0, config(Vec::new()))
        .err()
        .expect("the radio refused registration");
    assert!(err.to_string().contains("refused Nexus"), "{err}");
    assert!(
        !wire(&sim)
            .iter()
            .any(|c| c.starts_with("display panafall create") || c.starts_with("slice create")),
        "{:?}",
        wire(&sim)
    );
}

/// Look at the daemon as the radio loop does, once a tick, until it reads dead.
fn wait_dead(d: &FlexDaemon) {
    let deadline = Instant::now() + WAIT;
    while d.is_alive() {
        assert!(Instant::now() < deadline, "the session never ended");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// ⭐ The radio never confirms the unkey: past the deadline the session sends `xmit 0` again and
/// closes, and the operator is told the radio may still be transmitting. The radio loop reads the
/// alarm once, when it first sees the daemon dead (`crate::service`, `daemon_died`), and the
/// session publishes its closed state before it sends the events that carry the alarm, so that one
/// read must already find it.
#[test]
fn an_unconfirmed_unkey_is_the_alarm_the_radio_loop_reads() {
    let sim = simulator(SimSession::v4_gui_client(), vec![Fault::StuckTransmit]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    ask_until_answer(&mut c, "t", "1\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_dead(&d);
    let alarm = d.alarm();
    assert!(
        alarm
            .as_deref()
            .is_some_and(|a| a.contains("did not confirm the unkey")),
        "{alarm:?}"
    );
}

/// The control: a confirmed unkey raises no alarm, past the unkey deadline or once the session
/// has ended.
#[test]
fn a_confirmed_unkey_raises_no_alarm() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    ask_until_answer(&mut c, "t", "1\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    // A whole deadline after the confirmation is past the deadline the stop started.
    std::thread::sleep(Duration::from_millis(config(Vec::new()).unkey_deadline_ms));
    assert!(d.is_alive());
    assert_eq!(d.alarm(), None);
    // The radio goes away.
    drop(sim);
    wait_dead(&d);
    assert_eq!(d.alarm(), None);
}

/// ⭐ The session is LOST during an over (the radio drops the connection mid-over and stays keyed):
/// nothing confirmed the unkey, so the radio may still be transmitting, and the operator is told so,
/// in the words of what happened. The end of the session alone was only logged.
#[test]
fn a_session_lost_mid_over_is_the_alarm_the_radio_loop_reads() {
    let sim = simulator(
        SimSession::v4_gui_client(),
        vec![Fault::DisconnectMidOver {
            after: Duration::from_millis(100),
            radio_stays_keyed: true,
        }],
    );
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_dead(&d);
    let alarm = d.alarm();
    assert!(
        alarm.as_deref().is_some_and(|a| a.starts_with(
            "the connection to the radio was lost during a transmission — it may still be \
             transmitting"
        )),
        "{alarm:?}"
    );
}

/// …and the radio STOPS ANSWERING during an over. The first missed ping unkeys at once and says so,
/// but the radio never answers again, and the fifth miss ends the session four seconds later: inside
/// the production five-second unkey deadline, so the unkey is still unconfirmed and the session never
/// escalates. The missed-ping notice alone says Nexus sent the unkey, which reads as handled; the
/// operator must read that the radio may still be transmitting.
#[test]
fn a_session_that_stops_answering_mid_over_is_the_alarm_the_radio_loop_reads() {
    let sim = simulator(
        SimSession::v4_gui_client(),
        vec![
            // Pings 1 and 2 answered; none from the third on. The key goes in before the first miss.
            Fault::DropPings {
                first: 3,
                count: 100,
            },
            // The radio acknowledges the unkey and never shows it: the readback cannot prove it.
            Fault::StuckTransmit,
        ],
    );
    let mut config = session::Config::new(Station::new(STATION).unwrap());
    config.teardown_timeout_ms = 1000;
    let d = FlexDaemon::start_with(sim.tcp_addr(), 0, config).expect("the daemon starts");
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_dead(&d);
    // These words come only from a session that the keepalive ended while keyed: an escalation
    // would have ended it as an unconfirmed unkey, in that alarm's words.
    let alarm = d.alarm();
    assert!(
        alarm.as_deref().is_some_and(|a| a.starts_with(
            "the radio stopped answering during a transmission — it may still be transmitting"
        )),
        "{alarm:?}"
    );
}

/// ⭐ Teardown order with Nexus's spots up: the unkey FIRST, then ours off the panadapter (by the
/// index the radio reports as Nexus's), then the slice and panadapter it made.
#[test]
fn dropping_the_daemon_unkeys_then_takes_its_spots_down_then_removes_its_slices() {
    use tempo_app::engine::tci_spots::{PanadapterSpot, PanadapterSpots};
    let add = "spot add rx_freq=14.025000 callsign=K1ABC mode=CW color=#FFF23EC0 source=Nexus \
               lifetime_seconds=900 comment=New\u{7f}one trigger_action=None";
    let mut session = with(
        SimSession::v4_gui_client(),
        vec![
            rule("sub spot all", "0", &[]),
            rule("spot remove 1", "0", &["S0|spot 1 removed"]),
        ],
    );
    session.rules.push((
        Pattern::Exact(add.to_string()),
        vec![Rule {
            code: "0".into(),
            message: "1".into(),
            items: vec![Item::Send(
                "S0|spot 1 rx_freq=14.025000 callsign=K1ABC source=Nexus trigger_action=None"
                    .into(),
            )],
        }],
    ));
    let sim = simulator(session, vec![]);
    let d = daemon(&sim);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    let offer = Some(PanadapterSpots {
        generation: 1,
        spots: vec![PanadapterSpot {
            call: "K1ABC".into(),
            hz: 14_025_000,
            mode: "CW".into(),
            argb: 0xFFF2_3EC0,
            text: "New one".into(),
            heard_unix: now,
        }]
        .into(),
    });
    let until = Instant::now() + WAIT;
    while !d.session().read(|s| s.model.spots.contains_key(&1)) {
        assert!(
            Instant::now() < until,
            "the spot never went up: {:?}",
            wire(&sim)
        );
        d.offer_spots(offer.clone());
        std::thread::sleep(Duration::from_millis(20));
    }
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    d.offer_spots(offer);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    let keyed_at = wire(&sim).len();
    drop(d);
    let after = wire(&sim)[keyed_at..].to_vec();
    let at = |text: &str| {
        after
            .iter()
            .position(|c| c == text)
            .unwrap_or_else(|| panic!("no {text:?} in {after:?}"))
    };
    assert!(at("xmit 0") < at("spot remove 1"), "{after:?}");
    assert!(at("spot remove 1") < at("slice remove 0"), "{after:?}");
}

/// ⭐ Teardown unkeys FIRST, then removes the slice and panadapter it made (the waterfall too),
/// then closes.
#[test]
fn dropping_the_daemon_unkeys_first_then_removes_what_it_made() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = daemon(&sim);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    let keyed_at = wire(&sim).len();
    drop(d);
    let after = wire(&sim)[keyed_at..].to_vec();
    let at = |text: &str| {
        after
            .iter()
            .position(|c| c == text)
            .unwrap_or_else(|| panic!("no {text:?} in {after:?}"))
    };
    assert!(at("xmit 0") < at("slice remove 0"), "{after:?}");
    assert!(at("slice remove 0") < at("display pan remove 0x40000000"));
    assert!(at("display pan remove 0x40000000") < at("display panafall remove 0x42000000"));
    assert!(
        sim.wait_for(WAIT, |log| log.iter().any(|l| matches!(
            l.event,
            SimEvent::Closed {
                by: tempo_flexsim::Closer::Client,
                ..
            }
        ))),
        "the session closed"
    );
}

/// The bundled session with the radio reported idle when Nexus subscribes, and no interlock on
/// the new slice: the simulator remembers who holds the transmitter (or the tune carrier) only in
/// its answer to `sub tx all`, which it ends with that holder, so a scripted idle line after it
/// would describe a radio that is not idle.
fn holder_kept() -> SimSession {
    let mut session = SimSession::v4_gui_client();
    for (pattern, rules) in &mut session.rules {
        let ready = "S0|interlock tx_client_handle=0x00000000 state=READY reason= source= \
                     tx_allowed=1 amplifier=";
        match pattern {
            Pattern::Prefix(p) if p == "slice create " => {
                for r in rules.iter_mut() {
                    r.items
                        .retain(|i| !matches!(i, Item::Send(l) if l.contains("|interlock ")));
                }
            }
            Pattern::Exact(p) if p == "sub tx all" => {
                for r in rules.iter_mut() {
                    for item in r.items.iter_mut() {
                        if matches!(item, Item::Send(l) if l.contains("state=RECEIVE")) {
                            *item = Item::Send(ready.to_string());
                        }
                    }
                }
            }
            _ => {}
        }
    }
    session
}

/// An earlier session of ours that started the radio's tune carrier and was lost, as a raw
/// session plays it: keys `transmit tune 1` and drops. Under the simulator's StuckTune the carrier
/// stays up under its handle, which this returns.
fn tune_and_leave(sim: &Simulator) -> u32 {
    let stream = TcpStream::connect(sim.tcp_addr()).expect("connect");
    stream.set_read_timeout(Some(WAIT)).unwrap();
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut line = String::new();
    let handle = loop {
        line.clear();
        reader.read_line(&mut line).expect("the prologue");
        if let Some(h) = line.trim().strip_prefix('H') {
            break u32::from_str_radix(h, 16).expect("a handle");
        }
    };
    (&stream).write_all(b"C1|transmit tune 1\n").unwrap();
    loop {
        line.clear();
        reader.read_line(&mut line).expect("the reply");
        if line.starts_with("R1|") {
            assert_eq!(line.trim(), "R1|0|");
            break;
        }
    }
    handle
}

/// The commands a connection sent, pings left out.
fn on_connection(sim: &Simulator, conn: usize) -> Vec<String> {
    sim.events()
        .into_iter()
        .filter_map(|e| match e {
            SimEvent::Command { conn: c, text, .. } if c == conn && text != "ping" => Some(text),
            _ => None,
        })
        .collect()
}

/// ⭐ Teardown sends every stop of ours first: with an earlier session's tune carrier still up,
/// that is `transmit tune 0`, then the CWX buffer's clear and the unkey, before anything of ours is
/// removed and the session closes. An unkey alone would leave the tune carrier up.
#[test]
fn dropping_the_daemon_sends_every_stop_of_ours() {
    let sim = simulator(holder_kept(), vec![Fault::StuckTune]);
    let lost = tune_and_leave(&sim);
    let d = FlexDaemon::start_with(sim.tcp_addr(), 0, config(vec![lost])).expect("starts");
    wait_session(&d, "the lost session's tune", |s| s.ours_on_air);
    assert!(
        d.keyed(),
        "the client's belief: something of ours is on the air"
    );
    drop(d);
    assert!(
        sim.wait_for(WAIT, |log| log.iter().any(|l| matches!(
            l.event,
            SimEvent::Closed {
                conn: 1,
                by: tempo_flexsim::Closer::Client
            }
        ))),
        "the session closed"
    );
    let sent = on_connection(&sim, 1);
    let at = |text: &str| {
        sent.iter()
            .position(|c| c == text)
            .unwrap_or_else(|| panic!("no {text:?} in {sent:?}"))
    };
    assert!(at("transmit tune 0") < at("cwx clear"), "{sent:?}");
    assert!(at("cwx clear") < at("xmit 0"), "{sent:?}");
    assert!(at("xmit 0") < at("slice remove 0"), "{sent:?}");
}

/// ⭐ `T 0` ends everything of ours, whatever kind: an earlier session's tune carrier gets
/// `transmit tune 0`, the CWX buffer's clear and the unkey, in that order.
#[test]
fn t_0_through_the_shim_ends_an_earlier_sessions_tune() {
    let sim = simulator(holder_kept(), vec![Fault::StuckTune]);
    let lost = tune_and_leave(&sim);
    let d = FlexDaemon::start_with(sim.tcp_addr(), 0, config(vec![lost])).expect("starts");
    wait_session(&d, "the lost session's tune", |s| s.ours_on_air);
    let mut c = Client::connect(&d);
    let before = on_connection(&sim, 1).len();
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_count(&sim, "xmit 0", 1);
    assert_eq!(
        on_connection(&sim, 1)[before..],
        ["transmit tune 0", "cwx clear", "xmit 0"]
    );
    // Another client's tune is never ours to end.
    let sim = simulator(holder_kept(), vec![Fault::StuckTune]);
    tune_and_leave(&sim);
    let d = daemon(&sim);
    wait_session(&d, "the other client's tune", |s| {
        s.model.transmit.tune == Some(true)
    });
    assert!(!d.keyed());
    let mut c = Client::connect(&d);
    let before = on_connection(&sim, 1).len();
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(on_connection(&sim, 1)[before..], [] as [&str; 0]);
}

/// ⭐ A daemon that replaces a lost one knows the lost session's handle: when that session's
/// transmitter is still keyed after a disconnect mid-over, the new one will not key under it, says
/// so, and can stop it — which it could not if the handle were forgotten (a stop never ends
/// another client's transmission).
#[test]
fn a_replacement_daemon_can_stop_the_lost_sessions_stuck_transmitter() {
    let sim = simulator(
        holder_kept(),
        vec![Fault::DisconnectMidOver {
            after: Duration::from_millis(100),
            radio_stays_keyed: true,
        }],
    );
    let first = FlexDaemon::start(sim.tcp_addr(), 0, false).expect("the first daemon starts");
    let mut c = Client::connect(&first);
    wait_session(&first, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    wait_session(&first, "the session lost mid-over", |s| {
        s.phase == Phase::Closed
    });
    assert!(!first.is_alive());
    drop(c);
    drop(first);
    // What the radio loop does with a dead daemon: start another.
    let second = FlexDaemon::start(sim.tcp_addr(), 0, false).expect("the second daemon starts");
    let mut c = Client::connect(&second);
    assert_eq!(
        c.ask("T 1", 1),
        "RPRT -1\n",
        "never key under the lost transmitter"
    );
    let deadline = Instant::now() + WAIT;
    while second.alarm().is_none() {
        assert!(Instant::now() < deadline, "the operator was never told");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(second.alarm().unwrap().contains(&format!("{OURS:08X}")));
    let unkeys = count(&sim, "xmit 0");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    assert_eq!(
        wait_count(&sim, "xmit 0", unkeys + 1),
        unkeys + 1,
        "the stop reached the lost session's transmitter"
    );
    assert_eq!(
        count(&sim, "xmit 1"),
        1,
        "one key in all: the first session's"
    );
}

// ── Audio: DAX on the one session ────────────────────────────────────────────────────────────

use std::sync::Arc as AudioArc;

use tempo_flexsim::{vita as sim_vita, Content, ForeignDax, Start, Stream};

/// The bundled session's DAX receive and transmit stream ids.
const DAX_RX: u32 = 0x0400_0001;
const DAX_TX: u32 = 0x8400_0000;

/// In production the daemon's UDP goes to the radio's own ports: DAX TX to its VITA-49 port 4991
/// (not 4993, where the older native path sent it), the registration datagram to 4992.
#[test]
fn a_radios_dax_goes_to_its_vita_port() {
    let radio: std::net::SocketAddr = "192.0.2.20:4992".parse().unwrap();
    let o = Options::for_radio(radio);
    assert_eq!(o.vita, "192.0.2.20:4991".parse().unwrap());
    assert_eq!(o.registration, "192.0.2.20:4992".parse().unwrap());
}

/// A daemon whose UDP goes to the simulator, with a memory of its own.
fn audio_daemon(sim: &Simulator, memory: AudioArc<routing::FileMemory>) -> FlexDaemon {
    FlexDaemon::start_full(
        sim.tcp_addr(),
        0,
        config(Vec::new()),
        Options {
            vita: sim.udp_addr(),
            registration: sim.udp_addr(),
            memory,
        },
    )
    .expect("the daemon starts")
}

fn memory() -> AudioArc<routing::FileMemory> {
    AudioArc::new(routing::FileMemory::new(None))
}

/// A simulator that streams a DAX receive tone once a `dax_rx` stream is created.
fn with_rx_tone(session: SimSession, faults: Vec<Fault>) -> Simulator {
    Simulator::start(
        session,
        SimConfig {
            faults,
            streams: vec![Stream {
                stream_id: DAX_RX,
                content: Content::DaxAudio {
                    class: sim_vita::class::AUDIO_F32_STEREO,
                    tone_hz: 1000.0,
                    amplitude: 0.5,
                },
                period: Stream::dax_period(),
                ticks: None,
                start: Start::After("stream create type=dax_rx".into()),
                until: Some("stream remove 0x04000001".into()),
            }],
            keepalive_timeout: Duration::from_secs(120),
        },
    )
    .expect("the simulator starts")
}

/// Poll `f` until it answers, or fail.
fn eventually<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + WAIT;
    loop {
        if let Some(v) = f() {
            return v;
        }
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Run the routing at a quiet point, as the radio loop does at the end of a quiet tick, until
/// the wire shows `want`.
fn route_until(d: &FlexDaemon, sim: &Simulator, browser_voice: bool, want: &str, times: usize) {
    eventually(&format!("{want} x{times}"), || {
        d.sync_tx_routing(browser_voice, false);
        (count(sim, want) >= times).then_some(())
    });
}

/// Run the routing at quiet points for `ms`, writing whatever it wants to.
fn route_for(d: &FlexDaemon, browser_voice: bool, ms: u64) {
    let end = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < end {
        d.sync_tx_routing(browser_voice, false);
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// The DAX TX datagrams the daemon sent the radio (the registration byte left out), with when
/// they arrived: a stranger's datagram on the simulator's port is left out, and the daemon's
/// audio from a socket it never named fails the read ([`Simulator::dax_tx_in`]).
fn dax_tx_packets(sim: &Simulator) -> Vec<(Duration, Vec<u8>)> {
    sim.dax_tx_in()
}

/// The left channel of each DAX TX packet, in order, after checking the packet whole.
fn left_samples(packets: &[(Duration, Vec<u8>)]) -> Vec<f32> {
    let mut out = Vec::new();
    for (_, bytes) in packets {
        let v = tempo_net::flexvita::parse_vita(bytes).expect("a VITA-49 packet");
        let stereo = tempo_net::flex::streams::decode_dax_audio(v.packet_class.unwrap(), v.payload)
            .expect("whole float32 stereo frames");
        for lr in stereo.chunks_exact(2) {
            assert_eq!(lr[0], lr[1], "the same audio on both sides");
            out.push(lr[0]);
        }
    }
    out
}

fn peak(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0f32, |m, s| m.max(s.abs()))
}

/// A tone at the modem rate.
fn tone(seconds: f32, amplitude: f32) -> Vec<f32> {
    (0..(seconds * 12_000.0) as usize)
        .map(|i| amplitude * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / 12_000.0).sin())
        .collect()
}

/// Native audio on, the DAX source written for the slice's digital mode, and the transmit route
/// up: what a station on DAX transmit looks like before its first over.
fn dax_tx_ready(sim: &Simulator, d: &FlexDaemon) {
    d.set_native_audio(true);
    route_until(d, sim, false, "transmit set dax=1", 1);
    eventually("the transmit route", || d.tx_route_ready().then_some(()));
}

/// ⭐ Native audio rides the client's ONE session: it registers a UDP port, sends the one-byte
/// registration datagram, gives our slice a DAX channel, creates that channel's receive stream,
/// and the served slice's audio arrives at 12 kHz. Turned off, the stream goes after the broker's
/// grace window, not before.
#[test]
fn native_audio_streams_the_served_slice_on_the_one_session() {
    let sim = with_rx_tone(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    let port = eventually("client udpport", || {
        wire(&sim)
            .iter()
            .find_map(|c| c.strip_prefix("client udpport ").map(str::to_string))
    });
    assert!(port.parse::<u16>().is_ok_and(|p| p != 0));
    // The daemon has sent the datagram by the time it is up, but the simulator logs it on its own
    // UDP thread, which may not have run yet: wait for it, as `wait_count` does for a command.
    assert!(
        sim.wait_for(WAIT, |log| log.iter().any(
            |l| matches!(&l.event, SimEvent::UdpIn { bytes, from } if *bytes == [0u8] && from.port().to_string() == port)
        )),
        "the registration datagram, from the registered port"
    );
    d.set_native_audio(true);
    let mut audio = Vec::new();
    eventually("half a second of receive audio", || {
        audio.extend(d.take_audio());
        (audio.len() >= 6_000).then_some(())
    });
    let sent = wire(&sim);
    let at = |text: &str| {
        sent.iter()
            .position(|c| c == text)
            .unwrap_or_else(|| panic!("no {text:?} in {sent:?}"))
    };
    assert!(at("slice set 0 dax=1") < at("stream create type=dax_rx dax_channel=1"));
    assert_eq!(d.rx_streams(), [(DAX_RX, 1u8)].into_iter().collect());
    // The tone, at its level: 0.5 peak (allow the resampler's settling at the start).
    let steady = &audio[1_000..];
    assert!((peak(steady) - 0.5).abs() < 0.05, "peak {}", peak(steady));
    let connections = sim
        .events()
        .iter()
        .filter(|e| matches!(e, SimEvent::Connected { .. }))
        .count();
    assert_eq!(connections, 1, "one session per radio");
    // Off: the stream goes, after the grace window.
    let off = Instant::now();
    d.set_native_audio(false);
    eventually("stream remove", || {
        (count(&sim, "stream remove 0x04000001") == 1).then_some(())
    });
    assert!(
        off.elapsed() >= Duration::from_millis(tempo_net::flex::streams::REMOVAL_GRACE_MS - 100),
        "removed after {:?}, inside the grace window",
        off.elapsed()
    );
}

/// ⭐ RECEIVE AUDIO STAYS ON THE DIAL WHILE A RIG SPLIT HOLDS THE TRANSMIT FLAG ELSEWHERE. The
/// served slice is the receive slice of the pair, so native audio keeps coming from it: the
/// decoder never hears the split slice, which listens at the transmit frequency, nor goes deaf
/// for as long as split is held.
#[test]
fn native_receive_audio_stays_on_the_receive_slice_during_a_rig_split() {
    let sim = with_rx_tone(split_session(creates_slice_1(), moves_to_1()), vec![]);
    let d = audio_daemon(&sim, memory());
    d.set_native_audio(true);
    let mut audio = Vec::new();
    eventually("receive audio before the split", || {
        audio.extend(d.take_audio());
        (audio.len() >= 6_000).then_some(())
    });
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("S 1 VFOB", 1), "RPRT 0\n");
    assert_eq!(d.session().snapshot().model.tx_slices(), [1]);
    // Past the audio loop's next look at the slices, the tone still arrives.
    std::thread::sleep(Duration::from_millis(500));
    let _ = d.take_audio();
    let mut during = Vec::new();
    eventually("receive audio during the split", || {
        during.extend(d.take_audio());
        (during.len() >= 6_000).then_some(())
    });
    assert!(
        (peak(&during[1_000..]) - 0.5).abs() < 0.05,
        "peak {}",
        peak(&during[1_000..])
    );
}

/// ⭐ THE REGISTRATION DATAGRAM GOES AFTER REGISTRATION, JUST BEFORE `client udpport`, where
/// upstream sends it. The radio learns our UDP endpoint from its source,
/// which firmware that answers `client udpport` with "not supported" needs. The client sent it
/// after its whole bring-up, about 46 ms after the command, and then right after the bind, before
/// the session even connected, to a radio with no client of ours yet.
///
/// The simulator logs datagrams on its own UDP thread, beside each connection's reading thread,
/// so the test waits on the log, never reads it once, and asserts only the orders the log can
/// carry: a radio that never registers Nexus is sent nothing, and a radio that does is sent the
/// datagram after the `client gui` command, which Nexus can only answer once the radio has. Its
/// place among the commands, after `mic list` and before `client udpport`, is the session's own
/// order, pinned in the session's tests
/// (`the_registration_datagram_goes_after_registration_just_before_client_udpport`).
#[test]
fn the_registration_datagram_follows_the_registration() {
    fn udp_in(l: &tempo_flexsim::server::Logged, payload: &[u8]) -> bool {
        matches!(&l.event, SimEvent::UdpIn { bytes, .. } if bytes.as_slice() == payload)
    }
    fn command(l: &tempo_flexsim::server::Logged, prefix: &str) -> bool {
        matches!(&l.event, SimEvent::Command { text, .. } if text.starts_with(prefix))
    }
    let datagram = |l: &tempo_flexsim::server::Logged| udp_in(l, &[0]);

    // A radio that takes the connection and hangs up without a word: Nexus never registered.
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    silent.set_nonblocking(true).unwrap();
    let radio = silent.local_addr().unwrap();
    let options = Options {
        vita: sim.udp_addr(),
        registration: sim.udp_addr(),
        memory: memory(),
    };
    let start = std::thread::spawn(move || {
        FlexDaemon::start_full(radio, 0, config(Vec::new()), options).is_ok()
    });
    drop(eventually("Nexus connecting", || silent.accept().ok()));
    assert!(
        !start.join().unwrap(),
        "premise: a radio that never answered registered Nexus"
    );
    // The simulator reads its UDP port in order: once a datagram sent now is logged, any the start
    // sent is logged before it.
    let after = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    after.send_to(&[0xFF, 0xFF], sim.udp_addr()).unwrap();
    assert!(
        sim.wait_for(WAIT, |log| log.iter().any(|l| udp_in(l, &[0xFF, 0xFF]))),
        "premise: the simulator logs what reaches its UDP port"
    );
    assert!(
        !sim.log().iter().any(datagram),
        "the registration datagram went to a radio that never registered Nexus"
    );

    // A radio that registers Nexus.
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let _d = audio_daemon(&sim, memory());
    assert!(
        sim.wait_for(WAIT, |log| log.iter().any(datagram)
            && log.iter().any(|l| command(l, "client udpport "))),
        "the registration datagram never came"
    );
    let log = sim.log();
    let gui = log
        .iter()
        .position(|l| command(l, "client gui"))
        .expect("premise: Nexus registered");
    let sent = log.iter().position(datagram).unwrap();
    assert!(
        gui < sent,
        "the registration datagram went before the radio registered Nexus"
    );
}

/// The control for the test above: with native audio off, nothing about DAX reaches the wire.
#[test]
fn without_native_audio_no_dax_command_is_sent() {
    let sim = with_rx_tone(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    route_for(&d, false, 800);
    assert!(d.take_audio().is_empty());
    let sent = wire(&sim);
    assert!(
        !sent.iter().any(|c| c.starts_with("stream create")
            || c.starts_with("transmit set dax")
            || (c.starts_with("slice set") && c.contains(" dax="))),
        "a DAX command with native audio off: {sent:?}"
    );
    assert!(!d.tx_route_ready());
}

/// No idle streams: each slice of OURS in use gets a channel no other slice uses, and a stream for
/// that channel; another client's slice is never touched.
#[test]
fn each_slice_of_ours_in_use_gets_its_own_channel_and_no_other_does() {
    let session = with(
        three_slices(),
        vec![
            rule("slice set 1 dax=2", "0", &["S{h}|slice 1 dax=2"]),
            (
                Pattern::Exact("stream create type=dax_rx dax_channel=2".into()),
                vec![Rule {
                    code: "0".into(),
                    message: "0x04000002".into(),
                    items: vec![Item::Send(
                        "S{h}|stream 0x04000002 type=dax_rx dax_channel=2 slice=1 \
                         client_handle=0x{h} ip={peer}"
                            .into(),
                    )],
                }],
            ),
        ],
    );
    let sim = simulator(session, vec![]);
    let d = audio_daemon(&sim, memory());
    d.set_native_audio(true);
    eventually("two receive streams", || {
        (d.rx_streams().len() == 2).then_some(())
    });
    assert_eq!(
        d.rx_streams(),
        [(0x0400_0001, 1u8), (0x0400_0002, 2u8)]
            .into_iter()
            .collect()
    );
    let sent = wire(&sim);
    assert_eq!(count(&sim, "slice set 0 dax=1"), 1, "{sent:?}");
    assert_eq!(count(&sim, "slice set 1 dax=2"), 1, "{sent:?}");
    assert_eq!(
        count(&sim, "slice set 1 dax=1"),
        0,
        "two slices offered one channel: {sent:?}"
    );
    assert!(
        !sent.iter().any(|c| c.starts_with("slice set 2")),
        "another client's slice was touched: {sent:?}"
    );
    assert!(
        !sent
            .iter()
            .any(|c| c.starts_with("stream create type=dax_rx dax_channel=")
                && !c.ends_with('1')
                && !c.ends_with('2')),
        "a stream for a channel no slice uses: {sent:?}"
    );
}

/// The broker's recreate: a receive stream the radio drops while our slice still holds its
/// channel comes back, after the recreate delay and not before.
#[test]
fn a_receive_stream_the_radio_drops_comes_back() {
    let sim = with_rx_tone(
        SimSession::v4_gui_client(),
        vec![Fault::DropDaxRx {
            stream_id: DAX_RX,
            after: Duration::from_millis(300),
        }],
    );
    let d = audio_daemon(&sim, memory());
    d.set_native_audio(true);
    eventually("a second create", || {
        (count(&sim, "stream create type=dax_rx dax_channel=1") == 2).then_some(())
    });
    let log = sim.log();
    let removed = log
        .iter()
        .find(|l| matches!(&l.event, SimEvent::Sent { line, .. } if line == "S0|stream 0x04000001 removed"))
        .expect("the radio's removal")
        .at;
    let again = log
        .iter()
        .filter(|l| matches!(&l.event, SimEvent::Command { text, .. } if text == "stream create type=dax_rx dax_channel=1"))
        .nth(1)
        .expect("the recreate")
        .at;
    assert!(
        again >= removed + Duration::from_millis(tempo_net::flex::streams::RECREATE_DELAY_MS - 50),
        "recreated {:?} after the removal",
        again - removed
    );
    // And the audio comes back on it.
    let _ = d.take_audio();
    eventually("audio again", || (!d.take_audio().is_empty()).then_some(()));
}

/// ⭐ DAX TX in the TESTED format, to the configured VITA-49 destination (the radio's 4991 in
/// production: `Options::for_radio`), at the operator's TX level, paced in real time, and only
/// while our key is held.
#[test]
fn dax_tx_is_the_tested_format_at_the_operators_level_and_paced() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let tee = d.tx_tee().expect("the route");
    tee.set_level(0.25);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    tee.feed(&tone(0.5, 0.8));
    let packets = eventually("half a second of DAX TX", || {
        let p = dax_tx_packets(&sim);
        (p.len() >= 90).then_some(p)
    });
    for (i, (_, bytes)) in packets.iter().enumerate() {
        assert_eq!(bytes.len(), (7 + 256) * 4, "128 stereo float32 frames");
        let w0 = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
        assert_eq!(w0 >> 28, 1, "IF data with a stream id");
        assert_eq!((w0 >> 22) & 3, 3, "TSI 3");
        assert_eq!((w0 >> 20) & 3, 1, "TSF 1");
        assert_eq!(
            (w0 >> 16) & 0xF,
            (i % 16) as u32,
            "the 4-bit count, in order"
        );
        let v = tempo_net::flexvita::parse_vita(bytes).unwrap();
        assert_eq!(v.stream_id, Some(DAX_TX), "our own transmit stream");
        assert_eq!(
            v.packet_class,
            Some(0x03E3),
            "float32 stereo, not int16 mono"
        );
    }
    let left = left_samples(&packets);
    let steady = &left[2_000..left.len() - 2_000];
    assert!(
        (peak(steady) - 0.8 * 0.25).abs() < 0.01,
        "the TX level applied as the audio leaves: peak {}",
        peak(steady)
    );
    // Paced: ninety packets are 0.48 s of audio, and they took about that long to arrive.
    let spread = packets[89].0 - packets[0].0;
    assert!(
        spread >= Duration::from_millis(400),
        "a burst, not a stream: {spread:?}"
    );
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// The level is applied as each packet leaves, so the Pwr slider reaches audio already queued.
#[test]
fn the_tx_level_reaches_audio_already_queued() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let tee = d.tx_tee().unwrap();
    tee.set_level(1.0);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    tee.feed(&tone(1.5, 0.5));
    eventually("the first packets", || {
        (dax_tx_packets(&sim).len() >= 20).then_some(())
    });
    tee.set_level(0.5);
    let start = dax_tx_packets(&sim).len() + 5;
    let packets = eventually("the rest", || {
        let p = dax_tx_packets(&sim);
        (p.len() >= start + 60).then_some(p)
    });
    assert!((peak(&left_samples(&packets[2..15])) - 0.5).abs() < 0.02);
    assert!((peak(&left_samples(&packets[start..start + 60])) - 0.25).abs() < 0.01);
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// ⭐ No key, no packets: audio handed to the route while nothing of ours is keyed never leaves,
/// and is dropped rather than kept for a later key.
#[test]
fn nothing_leaves_without_our_key() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let tee = d.tx_tee().unwrap();
    tee.feed(&tone(0.3, 0.5));
    std::thread::sleep(Duration::from_millis(500));
    assert!(dax_tx_packets(&sim).is_empty(), "DAX TX without a key");
    let tx = d.audio.as_ref().unwrap().tx();
    assert_eq!(audio::queued(&tx), 0, "dropped, not kept for the next key");
    // Control: keyed, the same audio leaves.
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    tee.feed(&tone(0.3, 0.5));
    eventually("packets once keyed", || {
        (!dax_tx_packets(&sim).is_empty()).then_some(())
    });
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// A tone at the modem rate, at `hz`.
fn tone_at(seconds: f32, hz: f32, amplitude: f32) -> Vec<f32> {
    (0..(seconds * 12_000.0) as usize)
        .map(|i| amplitude * (2.0 * std::f32::consts::PI * hz * i as f32 / 12_000.0).sin())
        .collect()
}

/// The 24 kHz audio the route makes of `over` (the pacer's resampler, from its start).
fn resampled(over: &[f32]) -> Vec<f32> {
    crate::capture_resample::CaptureResampler::new(12_000, 24_000).process(over)
}

/// Where `a` and `b` first differ by more than float noise, or `None`.
fn first_difference(a: &[f32], b: &[f32]) -> Option<usize> {
    a.iter().zip(b).position(|(x, y)| (x - y).abs() > 1e-6)
}

/// ⭐ A mid-over switch on the DAX route (WSJT-X's `m_restart`) replaces only what Nexus has not
/// sent the radio yet. The over leaves paced in real time, so the rest of it waits in Nexus: what
/// was sent is the first message to the sample, what follows is the second, spliced at one place
/// as if the over had been built that way, and the over is as long as it was. The rebuild is made
/// while the pacer keeps sending, and the packets keep their real-time cadence across it.
#[test]
fn a_switch_mid_over_on_dax_replaces_only_what_has_not_been_sent() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let tee = d.tx_tee().expect("the route");
    tee.set_level(1.0);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    let first = tone_at(1.5, 1_000.0, 0.5);
    let second = tone_at(1.5, 1_500.0, 0.5);
    tee.feed(&first);
    eventually("a third of a second sent", || {
        (dax_tx_packets(&sim).len() >= 60).then_some(())
    });
    let sent_before = dax_tx_packets(&sim).len();
    let mut asked = None;
    let mut during = 0;
    let switched = tee.retune(&mut |left, before| {
        asked = Some((left, before));
        // Built slowly, so less is queued by the time it lands than when it was asked for.
        let at = dax_tx_packets(&sim).len();
        std::thread::sleep(Duration::from_millis(200));
        during = dax_tx_packets(&sim).len() - at;
        second[second.len() - left - before..].to_vec()
    });
    assert!(switched, "the DAX route switches");
    let (left, before) = asked.expect("the rest was asked for");
    assert_eq!(before, 0, "no look-back: the resampler runs on");
    assert!(
        left + sent_before * 64 <= first.len(),
        "only what was not sent is asked for: {left} left, {sent_before} packets sent"
    );
    assert!(
        during >= 20,
        "the pacer kept sending while the rest was built: {during} packets in 200 ms"
    );
    let unswitched = resampled(&first);
    let total = unswitched.len() / 128;
    let packets = eventually("the whole over", || {
        let p = dax_tx_packets(&sim);
        (p.len() >= total).then_some(p)
    });
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(
        dax_tx_packets(&sim).len(),
        total,
        "the over is as long as it was"
    );
    let sent = left_samples(&packets);
    let splice = first_difference(&sent, &unswitched).expect("the over was switched");
    assert!(
        splice >= (sent_before + during) * 128,
        "what was sent is untouched: first change at {splice}, {} sent",
        (sent_before + during) * 128
    );
    // One splice point, in the modem-rate over, explains every sample sent.
    let at = (splice / 2).saturating_sub(16)..splice / 2 + 96;
    let k = at
        .clone()
        .find(|&k| {
            let mut over = first[..k].to_vec();
            over.extend_from_slice(&second[k..]);
            first_difference(&sent, &resampled(&over)).is_none()
        })
        .unwrap_or_else(|| panic!("no single splice in {at:?} makes what was sent"));
    assert!(k >= sent_before * 64, "spliced after what was sent: {k}");
    // The cadence: each packet within the pacer's catch-up window of its real-time slot, so the
    // radio is never left waiting past it (the switch included).
    let start = packets[0].0;
    let mut gaps: Vec<Duration> = packets.windows(2).map(|w| w[1].0 - w[0].0).collect();
    let late = packets
        .iter()
        .enumerate()
        .map(|(i, (t, _))| (*t - start).saturating_sub(TX_PERIOD * i as u32))
        .max()
        .unwrap();
    gaps.sort();
    eprintln!(
        "dax cadence over {total} packets: gap p50 {:?} p99 {:?} max {:?}; latest packet {late:?} behind its slot",
        gaps[gaps.len() / 2],
        gaps[gaps.len() * 99 / 100],
        gaps[gaps.len() - 1]
    );
    assert!(
        late < Duration::from_millis(100),
        "a packet {late:?} behind its real-time slot"
    );
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// One DAX TX packet's airtime: 128 frames at 24 kHz.
const TX_PERIOD: Duration = Duration::from_nanos(128 * 1_000_000_000 / 24_000);

/// ⭐ Stop TX wins over a switch: a Stop that lands while the rest is being built leaves the queue
/// empty and the switch refused (so nothing is booked as sent), and a Stop just after a switch cuts
/// the new message as it cuts any over.
#[test]
fn stop_tx_cuts_a_dax_over_during_and_after_a_switch() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let tee = d.tx_tee().unwrap();
    let tx = d.audio.as_ref().unwrap().tx();
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    let second = tone_at(1.5, 1_500.0, 0.5);
    let settled = |sim: &Simulator| {
        let mut n = dax_tx_packets(sim).len();
        loop {
            std::thread::sleep(Duration::from_millis(100));
            let now = dax_tx_packets(sim).len();
            if now == n {
                return n;
            }
            n = now;
        }
    };
    for stop_during in [true, false] {
        tee.feed(&tone_at(1.5, 1_000.0, 0.5));
        let base = dax_tx_packets(&sim).len();
        eventually("the over on the air", || {
            (dax_tx_packets(&sim).len() >= base + 30).then_some(())
        });
        let switched = tee.retune(&mut |left, before| {
            if stop_during {
                tee.flush();
            }
            second[second.len() - left - before..].to_vec()
        });
        assert_eq!(
            switched, !stop_during,
            "stop during the build: {stop_during}"
        );
        if !stop_during {
            tee.flush();
        }
        let cut = dax_tx_packets(&sim).len();
        let end = settled(&sim);
        assert!(
            end <= cut + 2,
            "stop during the build: {stop_during}: {} packets after the stop",
            end - cut
        );
        assert_eq!(audio::queued(&tx), 0, "nothing left to send");
    }
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// Nothing to replace, nothing asked: an empty queue refuses without building anything, and a
/// queue that grew while the rest was built is left as it is (where its over ends is not known).
#[test]
fn a_dax_switch_with_nothing_left_or_a_grown_queue_changes_nothing() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let tee = d.tx_tee().unwrap();
    let tx = d.audio.as_ref().unwrap().tx();
    let mut asked = false;
    assert!(!tee.retune(&mut |_, _| {
        asked = true;
        Vec::new()
    }));
    assert!(!asked, "nothing queued: nothing built");
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    let first = tone_at(1.5, 1_000.0, 0.5);
    tee.feed(&first);
    eventually("the over on the air", || {
        (dax_tx_packets(&sim).len() >= 10).then_some(())
    });
    let extra = vec![0.1f32; 6_000];
    let mut queued_after_feed = 0;
    let switched = tee.retune(&mut |left, _| {
        tee.feed(&extra);
        queued_after_feed = audio::queued(&tx);
        vec![0.0; left]
    });
    assert!(!switched, "a grown queue is not replaced");
    let now = audio::queued(&tx);
    assert!(
        now + 300 >= queued_after_feed,
        "the queue left as it was: {now} of {queued_after_feed}"
    );
    let mut whole = first.clone();
    whole.extend_from_slice(&extra);
    let total = resampled(&whole).len() / 128;
    let packets = eventually("the over and what was added", || {
        let p = dax_tx_packets(&sim);
        (p.len() >= total).then_some(p)
    });
    let sent = left_samples(&packets);
    let unswitched = resampled(&first);
    assert_eq!(
        first_difference(&sent[..unswitched.len()], &unswitched),
        None,
        "the first over unchanged"
    );
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// ⭐ No DAX audio rides a CWX word. While the radio keys our CW word (the session holds it keyed
/// until its readback proves the end) audio handed to the route is dropped, not sent, as with
/// nothing keyed: the pacer sends only during an over, whose control is
/// [`nothing_leaves_without_our_key`]'s keyed half.
#[test]
fn no_dax_audio_leaves_during_a_cwx_word() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = FlexDaemon::start_full(
        sim.tcp_addr(),
        0,
        unbenched(),
        Options {
            vita: sim.udp_addr(),
            registration: sim.udp_addr(),
            memory: memory(),
        },
    )
    .expect("the daemon starts");
    dax_tx_ready(&sim, &d);
    let mut c = Client::connect(&d);
    in_cw(&mut c, &d);
    assert!(d.tx_route_ready(), "the route is up on a CW slice too");
    assert_eq!(c.ask("b W9XYZ", 1), "RPRT 0\n");
    let tee = d.tx_tee().unwrap();
    tee.feed(&tone(0.3, 0.5));
    std::thread::sleep(Duration::from_millis(500));
    assert!(d.session().snapshot().keyed, "still inside the word");
    assert_eq!(dax_tx_packets(&sim).len(), 0, "DAX TX during a CWX word");
    let tx = d.audio.as_ref().unwrap().tx();
    assert_eq!(audio::queued(&tx), 0, "dropped, not kept for a later key");
    wait_session(&d, "the word ended", |s| !s.keyed);
}

/// The bundled session, with the slice's mode reported back for the modes these tests set.
fn with_mode_echo() -> SimSession {
    with(
        SimSession::v4_gui_client(),
        ["USB", "DIGU", "CW"]
            .iter()
            .map(|m| {
                let echo = format!("S{{h}}|slice 0 mode={m}");
                rule(&format!("slice set 0 mode={m}"), "0", &[echo.as_str()])
            })
            .collect(),
    )
}

/// ⭐ The operator's ruling of 2026-10-03, "follow the slice's mode": DAX for a digital TX slice (after Nexus's own transmit
/// stream exists), the mic for Phone at the shack, DAX for the stream's browser voice, and CW
/// left alone. Each write once per change.
#[test]
fn the_dax_source_follows_the_tx_slices_mode() {
    let sim = simulator(with_mode_echo(), vec![]);
    let mem = memory();
    let d = audio_daemon(&sim, mem.clone());
    d.set_native_audio(true);
    route_until(&d, &sim, false, "transmit set dax=1", 1);
    let sent = wire(&sim);
    let at = |text: &str| sent.iter().position(|c| c == text).unwrap();
    assert!(
        at("stream create type=dax_tx") < at("transmit set dax=1"),
        "{sent:?}"
    );
    assert_eq!(
        mem.recall(&sim.tcp_addr().to_string()),
        Some(false),
        "the operator's own setting is kept while Nexus has it changed"
    );
    let mut c = Client::connect(&d);
    assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
    route_until(&d, &sim, false, "transmit set dax=0", 1);
    assert_eq!(
        mem.recall(&sim.tcp_addr().to_string()),
        None,
        "back on the operator's"
    );
    // The stream's browser voice.
    route_until(&d, &sim, true, "transmit set dax=1", 2);
    route_until(&d, &sim, false, "transmit set dax=0", 2);
    // Once per change: quiet points with nothing changed write nothing.
    route_for(&d, false, 400);
    assert_eq!(count(&sim, "transmit set dax=0"), 2);
    assert_eq!(count(&sim, "transmit set dax=1"), 2);
    // CW: left alone.
    assert_eq!(c.ask("M CW 0", 1), "RPRT 0\n");
    route_for(&d, true, 500);
    assert_eq!(count(&sim, "transmit set dax=0"), 2);
    assert_eq!(count(&sim, "transmit set dax=1"), 2);
}

/// ⭐ The same ruling, "when SmartSDR's DAX is also connected, never write the flag": beside another
/// program's DAX transmit stream Nexus writes no DAX source, creates no transmit stream of its
/// own and sends no DAX TX, and a key is not refused for the audio route (SmartSDR's DAX carries
/// Nexus's audio from the sound card, as before).
#[test]
fn never_beside_smartsdrs_dax() {
    let sim = simulator(
        SimSession::v4_gui_client(),
        vec![Fault::ForeignDaxTx(ForeignDax::default())],
    );
    let d = audio_daemon(&sim, memory());
    d.set_native_audio(true);
    eventually("the other program seen", || {
        d.other_dax_feeder().then_some(())
    });
    route_for(&d, false, 600);
    route_for(&d, true, 300);
    let sent = wire(&sim);
    assert!(
        !sent
            .iter()
            .any(|c| c.starts_with("transmit set dax") || c == "stream create type=dax_tx"),
        "beside SmartSDR's DAX: {sent:?}"
    );
    assert!(!d.tx_route_ready());
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(
        c.ask("T 1", 1),
        "RPRT 0\n",
        "the sound card route keys as before"
    );
    if let Some(tee) = d.tx_tee() {
        tee.feed(&tone(0.2, 0.5));
    }
    std::thread::sleep(Duration::from_millis(300));
    assert!(
        dax_tx_packets(&sim).is_empty(),
        "DAX TX beside another program's"
    );
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// ⭐ Never while keyed: a mode change while our transmitter is keyed is written only after the
/// radio has proved the unkey (its READY naming no transmitter).
#[test]
fn the_dax_source_is_never_written_while_keyed() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    ask_until_answer(&mut c, "t", "1\n");
    assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
    route_for(&d, false, 400);
    assert_eq!(count(&sim, "transmit set dax=0"), 0, "written while keyed");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    route_until(&d, &sim, false, "transmit set dax=0", 1);
    // The radio logs a line after it has sent it, at the time it went out: Nexus's answer to its
    // READY can be in the log a moment before the READY is, so that is waited for.
    let released_after = |log: &[SimEvent]| {
        let unkey = log
            .iter()
            .position(|e| matches!(e, SimEvent::Command { text, .. } if text == "xmit 0"))?;
        let ready = |e: &SimEvent| matches!(e, SimEvent::Sent { line, .. } if line.contains("tx_client_handle=0x00000000 state=READY"));
        Some(unkey + log[unkey..].iter().position(ready)?)
    };
    eventually("the radio's READY after the unkey", || {
        released_after(&sim.events())
    });
    let log = sim.events();
    let released = released_after(&log).unwrap();
    let written = log
        .iter()
        .position(|e| matches!(e, SimEvent::Command { text, .. } if text == "transmit set dax=0"))
        .unwrap();
    assert!(
        written > released,
        "the flag went before the unkey was proven"
    );
}

/// ⭐ Restore on disconnect: the operator's own setting goes back as the client ends, after the
/// unkey and before Nexus's slices go, and the memory is cleared.
#[test]
fn the_operators_setting_goes_back_at_disconnect() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let mem = memory();
    let d = audio_daemon(&sim, mem.clone());
    dax_tx_ready(&sim, &d);
    drop(d);
    let sent = wire(&sim);
    let at = |text: &str| sent.iter().rposition(|c| c == text);
    let restored = at("transmit set dax=0").expect("the operator's mic back");
    assert!(restored > at("transmit set dax=1").unwrap());
    assert!(restored < at("slice remove 0").expect("our slice removed"));
    assert_eq!(mem.recall(&sim.tcp_addr().to_string()), None);
}

/// ⭐ Restore at the next connect: a session lost mid-over cannot put the setting back, so the
/// next connect to the same radio does, first.
#[test]
fn a_session_lost_mid_over_is_put_back_at_the_next_connect() {
    let sim = simulator(
        SimSession::v4_gui_client(),
        vec![Fault::DisconnectMidOver {
            after: Duration::from_millis(200),
            radio_stays_keyed: false,
        }],
    );
    let mem = memory();
    let a = audio_daemon(&sim, mem.clone());
    dax_tx_ready(&sim, &a);
    let mut c = Client::connect(&a);
    wait_session(&a, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    eventually("the lost session", || (!a.is_alive()).then_some(()));
    drop(c);
    drop(a);
    assert_eq!(
        count(&sim, "transmit set dax=0"),
        0,
        "nothing could be put back"
    );
    let key = sim.tcp_addr().to_string();
    assert_eq!(mem.recall(&key), Some(false), "kept for the next connect");
    // The next connect: the radio still takes DAX, and the operator's mic comes back first.
    let b = audio_daemon(&sim, mem.clone());
    route_until(&b, &sim, false, "transmit set dax=0", 1);
    assert_eq!(mem.recall(&key), None);
    let log = sim.events();
    assert!(log.iter().any(
        |e| matches!(e, SimEvent::Command { conn: 1, text, .. } if text == "transmit set dax=0")
    ));
}

/// ⭐ A digital over never goes out on the radio's mic: with native audio on, `T 1` is refused
/// until the radio takes its audio from Nexus's DAX. The controls: once it does, the same verb
/// keys; with native audio off, it keys as before.
#[test]
fn a_digital_over_is_refused_on_the_mic() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    d.set_native_audio(true);
    assert_ne!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(count(&sim, "xmit 1"), 0, "keyed on the mic");
    route_until(&d, &sim, false, "transmit set dax=1", 1);
    eventually("the echo", || {
        (d.session().snapshot().model.transmit.dax == Some(true)).then_some(())
    });
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(wait_count(&sim, "xmit 1", 1), 1);
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    // Native audio off: the radio's routing is the operator's business, as before.
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// ⭐ NEVER A SILENT OVER: native audio turned off while the radio still takes its transmit audio
/// from the DAX Nexus set, so nothing feeds it. `T 1` is refused, in the shim's words, until the
/// operator's own setting (the mic) is back. The control: once it is, the same verb keys.
#[test]
fn a_key_is_refused_while_nothing_feeds_the_dax_nexus_set() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    eventually("the echo", || {
        (d.session().snapshot().model.transmit.dax == Some(true)).then_some(())
    });
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    d.set_native_audio(false);
    let asked = Instant::now();
    let answer = c.ask("T 1", 1);
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(
        format!(
            "answer={answer:?} xmit1={} refused={:?}",
            count(&sim, "xmit 1"),
            d.key_refused_since(asked)
        ),
        "answer=\"RPRT -1\\n\" xmit1=0 refused=Some((\"not keying a DIGU over: native audio is \
         off, and the radio still takes its transmit audio from the DAX Nexus set, which nothing \
         feeds until its mic input is back\", Some(FlexAudioRefusal { mode: \"DIGU\", cause: \
         DaxUnfed })))"
    );
    route_until(&d, &sim, false, "transmit set dax=0", 1);
    eventually("the mic", || {
        (d.session().snapshot().model.transmit.dax == Some(false)).then_some(())
    });
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(wait_count(&sim, "xmit 1", 1), 1);
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// ⭐ NOR A VOICE OVER ON THE DAX NEXUS SET (operator ruling, 2026-10-08, "Same rule for Phone"):
/// right after the transmit slice goes from a digital mode to Phone, the radio still takes its
/// transmit audio from the DAX Nexus set until the routing's next quiet point puts the mic back,
/// and the operator's voice would not reach the air. `T 1` in between is refused, in the shim's
/// words. The controls: once the mic is back the same verb keys; and while the stream's browser
/// voice is live, Phone wants DAX, which carries that voice, and the key goes out on it.
#[test]
fn a_phone_key_is_refused_until_the_radio_has_its_mic_back() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    eventually("the echo", || {
        (d.session().snapshot().model.transmit.dax == Some(true)).then_some(())
    });
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
    let asked = Instant::now();
    let answer = c.ask("T 1", 1);
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(
        format!(
            "answer={answer:?} xmit1={} refused={:?}",
            count(&sim, "xmit 1"),
            d.key_refused_since(asked)
        ),
        "answer=\"RPRT -1\\n\" xmit1=0 refused=Some((\"not keying a USB over: the radio still \
         takes its transmit audio from the DAX Nexus set, not its mic input, until Nexus puts the \
         mic back\", Some(FlexAudioRefusal { mode: \"USB\", cause: MicNotBack })))"
    );
    route_until(&d, &sim, false, "transmit set dax=0", 1);
    eventually("the mic", || {
        (d.session().snapshot().model.transmit.dax == Some(false)).then_some(())
    });
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(wait_count(&sim, "xmit 1", 1), 1);
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    // The stream's browser voice: Phone wants DAX, and the key goes out on it.
    let sim = simulator(with_mode_echo(), vec![]);
    let d = audio_daemon(&sim, memory());
    d.set_native_audio(true);
    route_until(&d, &sim, true, "transmit set dax=1", 1);
    eventually("the echo", || {
        (d.session().snapshot().model.transmit.dax == Some(true)).then_some(())
    });
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
    route_for(&d, true, 300);
    assert_eq!(
        count(&sim, "transmit set dax=0"),
        0,
        "premise: Phone with the browser voice keeps DAX"
    );
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(wait_count(&sim, "xmit 1", 1), 1);
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
}

/// ⭐ A VOICE-KEYER MESSAGE ONLY ON DAX (operator ruling, 2026-10-12, "Change it now"). In Phone at
/// the shack the radio has its mic, with Nexus's DAX transmit stream there from a digital mode
/// before: a key marked as the keyer's message (Nexus's own audio) is refused, in the shim's words,
/// until the radio takes DAX; then it keys. While the radio is on that DAX, Nexus's own PTT,
/// unmarked, is still refused until the mic is back; and the marked message's stop goes out as
/// every stop does.
#[test]
fn a_key_carrying_the_keyers_message_needs_the_radios_dax() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
    route_until(&d, &sim, false, "transmit set dax=0", 1);
    eventually("the mic", || {
        (d.session().snapshot().model.transmit.dax == Some(false)).then_some(())
    });
    d.set_voice_key(true);
    let asked = Instant::now();
    let answer = c.ask("T 1", 1);
    d.set_voice_key(false);
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(
        format!(
            "answer={answer:?} xmit1={} refused={:?}",
            count(&sim, "xmit 1"),
            d.key_refused_since(asked)
        ),
        "answer=\"RPRT -1\\n\" xmit1=0 refused=Some((\"not keying the voice keyer's USB message: \
         the radio takes its transmit audio from its mic input\", Some(FlexAudioRefusal { mode: \
         \"USB\", cause: NotYetDax })))"
    );

    // The keyer's DAX: Nexus's own PTT still waits for the mic, and the message keys.
    let mut keyer = || {
        d.sync_tx_routing(false, true);
        (count(&sim, "transmit set dax=1") >= 2).then_some(())
    };
    eventually("the keyer's DAX", &mut keyer);
    eventually("the radio on DAX", || {
        (d.session().snapshot().model.transmit.dax == Some(true)).then_some(())
    });
    let asked = Instant::now();
    assert_eq!(c.ask("T 1", 1), "RPRT -1\n", "Nexus's own PTT, unmarked");
    assert_eq!(
        d.key_refused_since(asked)
            .and_then(|(_, r)| r)
            .map(|r| r.cause),
        Some(tempo_app::dto::FlexAudioCause::MicNotBack)
    );
    d.set_voice_key(true);
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n", "the message keys on DAX");
    assert_eq!(wait_count(&sim, "xmit 1", 1), 1);
    // Marked or not, the stop is never gated.
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    d.set_voice_key(false);
    assert_eq!(wait_count(&sim, "xmit 0", 1), 1);
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
}

/// ⛔ Nexus's own write of the mic still in flight: right after a message the routing writes the
/// mic back, and until the radio reports it the radio still says DAX. A key marked as the
/// message's (or a computer-microphone over's) is refused in the shim's words then, and the radio
/// loop's own look says not ready: `xmit 1` after `transmit set dax=0` would put the radio's mic on
/// the air on a radio that applies them in order. CONTROL: the same marked key on the radio's
/// confirmed DAX keys, with the loop's look ready.
#[test]
fn a_marked_key_waits_while_nexuss_mic_write_is_in_flight() {
    let slow_mic = (
        Pattern::Exact("transmit set dax=0".to_string()),
        vec![Rule {
            code: "0".to_string(),
            message: String::new(),
            items: vec![
                Item::Wait(1_500),
                Item::Send("S0|transmit dax=0".to_string()),
            ],
        }],
    );
    let sim = simulator(with(with_mode_echo(), vec![slow_mic]), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
    eventually("the radio on DAX", || {
        (d.session().snapshot().model.transmit.dax == Some(true)).then_some(())
    });

    // CONTROL: on the radio's confirmed DAX the marked key goes out.
    assert!(d.takes_voice_dax(), "CONTROL: the loop's look on DAX");
    d.set_voice_key(true);
    assert_eq!(
        c.ask("T 1", 1),
        "RPRT 0\n",
        "CONTROL: the marked key on DAX"
    );
    assert_eq!(wait_count(&sim, "xmit 1", 1), 1);
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    d.set_voice_key(false);
    assert_eq!(wait_count(&sim, "xmit 0", 1), 1);
    wait_session(&d, "the unkey confirmed", |s| !s.keyed && s.transmit_ready);

    // Phone at the shack wants the mic back: written, not yet reported.
    route_until(&d, &sim, false, "transmit set dax=0", 1);
    assert_eq!(
        d.session().snapshot().model.transmit.dax,
        Some(true),
        "premise: the radio still reports DAX"
    );
    assert!(!d.takes_voice_dax(), "the loop's look keys on a stale DAX");
    d.set_voice_key(true);
    let asked = Instant::now();
    let answer = c.ask("T 1", 1);
    d.set_voice_key(false);
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(
        format!(
            "answer={answer:?} xmit1={} refused={:?}",
            count(&sim, "xmit 1"),
            d.key_refused_since(asked)
        ),
        "answer=\"RPRT -1\\n\" xmit1=1 refused=Some((\"not keying the voice keyer's USB message: \
         Nexus's switch of the radio's transmit audio is not confirmed yet\", \
         Some(FlexAudioRefusal { mode: \"USB\", cause: NotYetDax })))"
    );
}

/// The radio REFUSING Nexus's write of its mic ends that write's flight at once: the flag it reports
/// stands, so the radio is on DAX and does not have the mic, and a marked key may go on that DAX.
/// CONTROL: a write the radio never answers at all (no reply, no report) stays in flight past the
/// routing's confirm window: the radio counts as having the mic, and nothing keys on its stale DAX.
#[test]
fn a_refused_mic_write_is_not_in_flight_and_an_unanswered_one_stays_in_flight() {
    for refused in [true, false] {
        let (session, faults) = if refused {
            (
                with(
                    with_mode_echo(),
                    vec![rule("transmit set dax=0", "50000015", &[])],
                ),
                vec![],
            )
        } else {
            (
                with_mode_echo(),
                vec![Fault::Unanswered {
                    starting: "transmit set dax=0".into(),
                    then_silent: false,
                }],
            )
        };
        let sim = simulator(session, faults);
        let d = audio_daemon(&sim, memory());
        dax_tx_ready(&sim, &d);
        let mut c = Client::connect(&d);
        wait_session(&d, "the readback idle", |s| s.transmit_ready);
        eventually("the radio on DAX", || {
            (d.session().snapshot().model.transmit.dax == Some(true)).then_some(())
        });
        assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
        route_until(&d, &sim, false, "transmit set dax=0", 1);
        // Past the routing's confirm window, without writing again.
        std::thread::sleep(Duration::from_millis(routing::CONFIRM_MS + 500));
        assert_eq!(
            d.session().snapshot().model.transmit.dax,
            Some(true),
            "refused={refused}: premise: the radio still reports DAX"
        );
        assert_eq!(
            format!(
                "has the mic {}, takes DAX {}",
                d.radio_has_mic(),
                d.takes_voice_dax()
            ),
            if refused {
                "has the mic false, takes DAX true"
            } else {
                "has the mic true, takes DAX false"
            },
            "refused={refused}"
        );
    }
}

/// ⛔ The radio has its mic back after a voice-keyer message, and the audio control thread has not
/// read it yet: its copy of the radio's DAX flag still says DAX. The radio loop asks then whether
/// the radio has the mic, and it must still answer yes. Told no for that one tick, the engine lets
/// an APRS beacon or an SSTV picture key with the radio on its own mic. The answer reads the
/// radio's flag, Nexus's mic write and the keyer's DAX from one look at the session. CONTROL, the
/// other way: when the radio switches to DAX for a digital mode while the copy still says mic, the
/// radio keeps the mic until the copy has caught up too (it fails closed). With both on DAX for a
/// digital mode, it does not.
#[test]
fn the_radio_keeps_its_mic_while_the_control_threads_copy_is_late() {
    let sim = simulator(with_mode_echo(), vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    eventually("the copy on DAX", || {
        (d.radio_dax() == Some(true)).then_some(())
    });
    assert!(!d.radio_has_mic(), "CONTROL: a digital mode on DAX");

    // Phone at the shack: the mic.
    assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
    route_until(&d, &sim, false, "transmit set dax=0", 1);
    eventually("the copy on the mic", || {
        (d.radio_dax() == Some(false)).then_some(())
    });
    assert!(d.radio_has_mic(), "premise: Phone at the shack");

    // A voice-keyer message: the keyer's DAX, read by the copy too.
    eventually("the keyer's DAX", || {
        d.sync_tx_routing(false, true);
        (count(&sim, "transmit set dax=1") >= 2).then_some(())
    });
    eventually("the copy on the keyer's DAX", || {
        (d.radio_dax() == Some(true)).then_some(())
    });
    assert!(d.radio_has_mic(), "through the keyer's DAX");

    // The message over: the mic written back and reported, the copy held on DAX.
    d.hold_radio_dax(true);
    route_until(&d, &sim, false, "transmit set dax=0", 2);
    eventually("the radio's mic", || {
        (d.session().snapshot().model.transmit.dax == Some(false)).then_some(())
    });
    assert_eq!(d.radio_dax(), Some(true), "premise: the copy is late");
    assert!(
        d.radio_has_mic(),
        "the radio reports its mic while the copy still says DAX"
    );
    d.hold_radio_dax(false);
    eventually("the copy on the mic", || {
        (d.radio_dax() == Some(false)).then_some(())
    });
    assert!(d.radio_has_mic(), "the copy agrees");

    // CONTROL: a digital mode's DAX, the copy held on the mic: still the mic, until it agrees.
    d.hold_radio_dax(true);
    assert_eq!(c.ask("M PKTUSB 0", 1), "RPRT 0\n");
    route_until(&d, &sim, false, "transmit set dax=1", 3);
    eventually("the radio on DAX", || {
        (d.session().snapshot().model.transmit.dax == Some(true)).then_some(())
    });
    assert_eq!(d.radio_dax(), Some(false), "premise: the copy is late");
    assert!(d.radio_has_mic(), "fails closed while the copy says mic");
    d.hold_radio_dax(false);
    eventually("the copy on DAX", || {
        (d.radio_dax() == Some(true)).then_some(())
    });
    assert!(!d.radio_has_mic(), "CONTROL: both on a digital mode's DAX");
}

/// The mode this shim just commanded counts before the radio reports it: right after `M PKTUSB`,
/// with the radio still reporting USB and the mic as the source, `T 1` is refused.
#[test]
fn a_mode_just_commanded_counts_before_the_radio_reports_it() {
    // USB and its mic are reported back; the switch back to DIGU is not.
    let session = with(
        SimSession::v4_gui_client(),
        vec![rule(
            "slice set 0 mode=USB",
            "0",
            &["S{h}|slice 0 mode=USB"],
        )],
    );
    let sim = simulator(session, vec![]);
    let d = audio_daemon(&sim, memory());
    dax_tx_ready(&sim, &d);
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_eq!(c.ask("M USB 0", 1), "RPRT 0\n");
    route_until(&d, &sim, false, "transmit set dax=0", 1);
    eventually("the mic", || {
        (d.session().snapshot().model.transmit.dax == Some(false)).then_some(())
    });
    // Control: Phone on the mic keys.
    assert_eq!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(c.ask("T 0", 1), "RPRT 0\n");
    wait_session(&d, "the unkey confirmed", |s| !s.keyed);
    let keys = count(&sim, "xmit 1");
    assert_eq!(c.ask("M PKTUSB 0", 1), "RPRT 0\n");
    assert_eq!(
        d.session().snapshot().model.slices[&0].mode.as_deref(),
        Some("USB"),
        "premise: the radio has not reported the digital mode"
    );
    assert_ne!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(
        count(&sim, "xmit 1"),
        keys,
        "keyed a digital over on the mic"
    );
}

/// A refused DAX transmit stream routes nothing: no `transmit set dax=1`, no route, and a digital
/// key refused rather than sent on the mic. The create is asked again, not in a storm.
#[test]
fn a_refused_dax_transmit_stream_routes_nothing() {
    let sim = simulator(SimSession::v4_gui_client(), vec![Fault::DaxTxRefused]);
    let d = audio_daemon(&sim, memory());
    d.set_native_audio(true);
    route_for(&d, false, 2_600);
    let creates = count(&sim, "stream create type=dax_tx");
    assert!((1..=2).contains(&creates), "{creates} creates in 2.6 s");
    assert_eq!(count(&sim, "transmit set dax=1"), 0);
    assert!(!d.tx_route_ready());
    let mut c = Client::connect(&d);
    wait_session(&d, "the readback idle", |s| s.transmit_ready);
    assert_ne!(c.ask("T 1", 1), "RPRT 0\n");
    assert_eq!(count(&sim, "xmit 1"), 0);
}

/// The CW line's words for a word refused because the radio's Beta switch is off: what it is, and
/// the switch that turns it on, so the operator can find it from the refusal alone.
const CW_BETA_OFF: &str =
    "CW not sent: CW through the Flex native client is not bench-tested yet. \
     To try it, turn on \"Let Nexus send CW, Tune and ATU through the native Flex client\" in \
     Settings ▸ Radio ▸ Rig & CAT ▸ Advanced (dummy load first), or turn the Flex native client \
     off (SmartSDR CAT sends CW), or use the WinKeyer or Soundcard keyer.";

/// ⭐ WITH THE BETA SWITCH OFF, CW, TUNE AND THE ATU EACH SAY WHICH SWITCH TURNS THEM ON. The words
/// for the `NoReadback` refusal (the switch off) name the switch and where it is, by value; the
/// other refusals keep their own words (XIT is the control: it reads as it did).
#[test]
fn with_the_beta_switch_off_cw_tune_and_the_atu_name_the_switch() {
    assert_eq!(
        super::shim::cw_refusal_words(&Refusal::NoReadback(StartKind::Cwx)),
        CW_BETA_OFF
    );
    assert_eq!(
        super::tune_refusal_words(Some(&Refusal::NoReadback(StartKind::Tune))),
        "Tune not keyed: Tune through the Flex native client is not bench-tested yet. To try it, \
         turn on \"Let Nexus send CW, Tune and ATU through the native Flex client\" in Settings ▸ \
         Radio ▸ Rig & CAT ▸ Advanced (dummy load first)."
    );
    assert_eq!(
        super::atu_refusal_words(Some(&Refusal::NoReadback(StartKind::Atu))),
        "ATU not started: the ATU through the Flex native client is not bench-tested yet. To try \
         it, turn on \"Let Nexus send CW, Tune and ATU through the native Flex client\" in \
         Settings ▸ Radio ▸ Rig & CAT ▸ Advanced (dummy load first)."
    );
    assert_eq!(
        super::tune_refusal_words(Some(&Refusal::XitOn)),
        "Tune not keyed: XIT is on for the radio's transmit slice, so the radio's carrier would \
         sit off the frequency Nexus checked. Turn XIT off."
    );
    assert_eq!(
        super::atu_refusal_words(Some(&Refusal::XitOn)),
        "ATU not started: XIT is on for the radio's transmit slice, so the radio's carrier would \
         sit off the frequency Nexus checked. Turn XIT off."
    );
}

/// The session's transport, as a test can kill the session's driver through it: once tripped, the
/// driver's next read panics, as a bug in the session would. Writes still go out.
struct Tripwire {
    tcp: TcpStream,
    trip: Arc<AtomicBool>,
}

impl std::io::Read for Tripwire {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        assert!(
            !self.trip.load(Ordering::Relaxed),
            "the session's driver dies"
        );
        std::io::Read::read(&mut self.tcp, buf)
    }
}

impl Write for Tripwire {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.tcp.write(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.tcp.flush()
    }
}

/// ⭐ A SESSION WHOSE DRIVER DIES ENDS ITS WATCHER, AND A DEATH MID-OVER IS AN ALARM. A driver that
/// dies without reaching `Closed` drops the watcher's event channel, which then answers at once,
/// with nothing: a watcher that took that for a quiet radio spun a whole core for the rest of the
/// session. The watcher must end promptly, the session must read closed (so the radio loop sees
/// the daemon gone), the transmitter must get the unkey on the way down, and an over that was on
/// the air must be an alarm. The control: a driver that dies idle ends the watcher with no alarm
/// and no unkey.
#[test]
fn a_session_whose_driver_dies_ends_its_watcher() {
    for keyed in [false, true] {
        let sim = simulator(SimSession::v4_gui_client(), vec![]);
        let tcp = TcpStream::connect(sim.tcp_addr()).expect("connect");
        tcp.set_read_timeout(Some(session::READ_POLL)).unwrap();
        let trip = Arc::new(AtomicBool::new(false));
        let io = Tripwire {
            tcp,
            trip: trip.clone(),
        };
        let conn = Arc::new(Connection::spawn(io, config(Vec::new())).expect("the session"));
        assert!(conn.wait_until(WAIT, |s| s.phase == Phase::Ready));
        if keyed {
            let create = Command::SliceCreate {
                pan: None,
                freq_hz: 14_074_000.0,
                mode: None,
            };
            assert!(conn.request(create, WAIT).expect("answered").is_success());
            assert!(conn.wait_until(WAIT, |s| s.transmit_ready));
            conn.start(TxStart::Key).expect("keyed");
            assert!(sim.wait_for(WAIT, |log| log.iter().any(|l| matches!(
                &l.event,
                SimEvent::Command { text, .. } if text == "xmit 1"
            ))));
        }
        let stop = Arc::new(AtomicBool::new(false));
        let alarm = Arc::new(Mutex::new(Alarm::default()));
        let (ended_tx, ended) = std::sync::mpsc::channel();
        let watcher = {
            let weak = Arc::downgrade(&conn);
            let (stop, alarm) = (stop.clone(), alarm.clone());
            let state = Arc::new(ClientState::default());
            let radio = sim.tcp_addr();
            std::thread::spawn(move || {
                watch(weak, radio, &stop, &alarm, &state);
                let _ = ended_tx.send(());
            })
        };
        trip.store(true, Ordering::Relaxed);
        let watcher_ended = ended.recv_timeout(Duration::from_secs(5)).is_ok();
        // A watcher still spinning is let go here, so the failure below is reported, not hung.
        stop.store(true, Ordering::Relaxed);
        watcher.join().unwrap();
        assert!(watcher_ended, "keyed {keyed}: the watcher ended");
        assert_eq!(conn.snapshot().phase, Phase::Closed, "keyed {keyed}");
        let unkeys = || {
            sim.commands()
                .iter()
                .filter(|c| c.as_str() == "xmit 0")
                .count()
        };
        let alarm = lock(&alarm).text.clone();
        if keyed {
            assert!(
                sim.wait_for(WAIT, |log| log.iter().any(|l| matches!(
                    &l.event,
                    SimEvent::Command { text, .. } if text == "xmit 0"
                ))),
                "the unkey went out as the driver died"
            );
            let alarm = alarm.expect("an alarm");
            assert!(alarm.contains("may still be transmitting"), "{alarm}");
        } else {
            assert_eq!(alarm, None);
            assert_eq!(unkeys(), 0);
        }
        assert_eq!(
            sim.commands()
                .iter()
                .filter(|c| c.as_str() == "xmit 1")
                .count(),
            usize::from(keyed)
        );
    }
}

/// The session's transport, as a test can kill the session's driver in the middle of a step: the
/// write that carries `on` goes out whole, then the driver panics on its way back, before the step
/// publishes what it did. After that, every write fails if `later_fail` (the link went with the
/// driver), and otherwise waits for `gate` to open, if there is one, then goes out.
struct KeyTrap {
    tcp: TcpStream,
    on: &'static str,
    later_fail: bool,
    fired: bool,
    /// Told once a write after the panic is waiting, then waited on (at most `WAIT`).
    gate: Option<(std::sync::mpsc::Sender<()>, std::sync::mpsc::Receiver<()>)>,
}

impl KeyTrap {
    fn new(tcp: TcpStream, on: &'static str, later_fail: bool) -> KeyTrap {
        KeyTrap {
            tcp,
            on,
            later_fail,
            fired: false,
            gate: None,
        }
    }

    fn after_the_panic(&mut self) -> std::io::Result<()> {
        if !self.fired {
            return Ok(());
        }
        if self.later_fail {
            return Err(std::io::Error::new(
                std::io::ErrorKind::BrokenPipe,
                "the link went with the driver",
            ));
        }
        if let Some((waiting, open)) = self.gate.take() {
            let _ = waiting.send(());
            let _ = open.recv_timeout(WAIT);
        }
        Ok(())
    }
}

impl std::io::Read for KeyTrap {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        std::io::Read::read(&mut self.tcp, buf)
    }
}

impl Write for KeyTrap {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.after_the_panic()?;
        let n = self.tcp.write(buf)?;
        if !self.fired && String::from_utf8_lossy(&buf[..n]).contains(self.on) {
            self.fired = true;
            let _ = self.tcp.flush();
            panic!(
                "the session's driver dies right after writing {:?}",
                self.on
            );
        }
        Ok(n)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.after_the_panic()?;
        self.tcp.flush()
    }
}

/// A session over `io`, ready, with a transmit slice the readback can track.
fn transmit_ready(io: KeyTrap) -> Arc<Connection> {
    let conn = Arc::new(Connection::spawn(io, config(Vec::new())).expect("the session"));
    assert!(conn.wait_until(WAIT, |s| s.phase == Phase::Ready));
    let create = Command::SliceCreate {
        pan: None,
        freq_hz: 14_074_000.0,
        mode: None,
    };
    assert!(conn.request(create, WAIT).expect("answered").is_success());
    assert!(conn.wait_until(WAIT, |s| s.transmit_ready));
    conn
}

fn trapped(sim: &Simulator, on: &'static str, later_fail: bool) -> KeyTrap {
    let tcp = TcpStream::connect(sim.tcp_addr()).expect("connect");
    tcp.set_read_timeout(Some(session::READ_POLL)).unwrap();
    tcp.set_write_timeout(Some(session::WRITE_TIMEOUT)).unwrap();
    KeyTrap::new(tcp, on, later_fail)
}

/// ⭐ A DRIVER THAT DIES BETWEEN ITS KEY AND ITS PUBLISH STILL BELIEVES IT KEYED. The key is written
/// in a step that publishes only once it is done, so a driver that dies inside that step leaves the
/// state from before the key published. The radio loop's dead-daemon path reads that belief to
/// decide whether to unkey, and the watcher reads it to decide whether to raise the alarm: a dying
/// driver must publish what its session believed, never less. Every window ends with the belief
/// "may be on the air" and the "may still be transmitting" alarm:
/// - the driver dies just after `xmit 1`, and its own unkey goes out;
/// - the same, but the link went with it, so not even its unkey goes out (the radio stays keyed);
/// - the driver dies just after our own `xmit 0`, which it sends again on the way down.
///
/// Nothing ever keys twice.
#[test]
fn a_driver_that_dies_between_its_key_and_its_publish_still_believes_it_keyed() {
    for (on, later_fail, stop_first) in [
        ("xmit 1", false, false),
        ("xmit 1", true, false),
        ("xmit 0", false, true),
    ] {
        let window = format!("panic after {on:?}, later writes fail {later_fail}");
        let sim = simulator(SimSession::v4_gui_client(), vec![]);
        let conn = transmit_ready(trapped(&sim, on, later_fail));
        let stop = Arc::new(AtomicBool::new(false));
        let alarm = Arc::new(Mutex::new(Alarm::default()));
        let (ended_tx, ended) = std::sync::mpsc::channel();
        let watcher = {
            let weak = Arc::downgrade(&conn);
            let (stop, alarm) = (stop.clone(), alarm.clone());
            let state = Arc::new(ClientState::default());
            let radio = sim.tcp_addr();
            std::thread::spawn(move || {
                watch(weak, radio, &stop, &alarm, &state);
                let _ = ended_tx.send(());
            })
        };
        let _ = conn.start(TxStart::Key);
        if stop_first {
            assert!(conn.wait_until(WAIT, |s| s.ours_on_air), "{window}");
            let _ = conn.stop(TxStop::Unkey);
        }
        let watcher_ended = ended.recv_timeout(WAIT).is_ok();
        stop.store(true, Ordering::Relaxed);
        watcher.join().unwrap();
        assert!(watcher_ended, "{window}: the watcher ended");
        let s = conn.snapshot();
        assert_eq!(s.phase, Phase::Closed, "{window}");
        assert!(
            s.ours_on_air,
            "{window}: the published belief keeps the key"
        );
        assert!(s.keyed, "{window}: and the start it has not seen ended");
        assert!(
            conn.ours_on_air(),
            "{window}: the daemon's keyed() keeps it"
        );
        let alarm = lock(&alarm).text.clone();
        let alarm = alarm.unwrap_or_else(|| panic!("{window}: an alarm"));
        assert!(
            alarm.contains("may still be transmitting"),
            "{window}: {alarm}"
        );
        if later_fail {
            assert_eq!(
                count(&sim, "xmit 0"),
                0,
                "{window}: nothing more reached it"
            );
        } else {
            assert!(
                wait_count(&sim, "xmit 0", 1 + usize::from(stop_first)) > usize::from(stop_first),
                "{window}: the unkey went out as the driver died"
            );
        }
        assert_eq!(count(&sim, "xmit 1"), 1, "{window}: keyed once");
    }
}

/// A stop asked for while a dead driver is still sending its own stops is answered at once, as not
/// connected, rather than after them: the dying driver no longer reads requests, and each of its
/// writes may take up to `WRITE_TIMEOUT`. Its own unkey still goes out.
#[test]
fn a_stop_asked_for_while_the_driver_dies_is_answered_at_once() {
    let sim = simulator(SimSession::v4_gui_client(), vec![]);
    let mut io = trapped(&sim, "xmit 1", false);
    let (waiting_tx, waiting) = std::sync::mpsc::channel();
    let (open, open_rx) = std::sync::mpsc::channel();
    io.gate = Some((waiting_tx, open_rx));
    let conn = transmit_ready(io);
    let _ = conn.start(TxStart::Key);
    // The dying driver's unkey is now held in its write.
    assert!(
        waiting.recv_timeout(WAIT).is_ok(),
        "the dying driver writes its unkey"
    );
    let (answered_tx, answered) = std::sync::mpsc::channel();
    let asker = {
        let conn = conn.clone();
        std::thread::spawn(move || {
            let _ = answered_tx.send(conn.stop(TxStop::Unkey));
        })
    };
    let outcome = answered.recv_timeout(Duration::from_secs(1));
    let _ = open.send(());
    asker.join().unwrap();
    assert_eq!(
        outcome,
        Ok(StopOutcome::NotConnected),
        "answered while the dying driver's write was held"
    );
    assert!(conn.wait_until(WAIT, |s| s.phase == Phase::Closed));
    assert_eq!(wait_count(&sim, "xmit 0", 1), 1, "the driver's own unkey");
    assert!(conn.ours_on_air());
}
