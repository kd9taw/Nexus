//! FreeDV inside Nexus as Phone's mode: what the operator picks, RECEIVE ONLY. The sound goes past
//! the engine ([`crate::freedv_native`]).
//!
//! ⛔ While it is the mode nothing but Tune keys the radio ([`Engine::freedv_tx_refusal`]): the radio
//! is on USB, and any key would send plain USB voice. What is on the air at the pick ends. A release
//! and every stop are never asked about it. A build that can transmit FreeDV, which nobody is given
//! yet, has one key more, the operator's PTT through its modem (`engine/freedv_tx.rs`), and puts the
//! radio in DATA.
//!
//! While it is the mode the radio is on USB, on every band, by the same transient pick a press on
//! USB makes ([`Engine::request_sideband_override`]), so the licence rules and the radio both see
//! what is really set. Any other pick of a mode ends it, and so does a tune to where the radio is
//! put in FM. A change of band or radio does not.

use super::{Engine, TxOwner};
use crate::freedv_native::FreedvTxRefusal;
use crate::settings::OperatingMode;

/// The squelch may be set between these, in dB.
const SQUELCH_DB: std::ops::RangeInclusive<f32> = -5.0..=15.0;

impl Engine {
    /// For the receive thread and whoever starts it.
    pub fn freedv_link(&self) -> std::sync::Arc<crate::freedv_native::Link> {
        self.freedv_native.clone()
    }

    /// FreeDV on as Phone's mode, or off, back to the band's own sideband.
    pub fn select_freedv(&mut self, on: bool) {
        if on == self.freedv_native.selected() {
            return;
        }
        if on {
            self.request_sideband_override(Some("USB"));
            // An FM channel's hold is stronger than a pick (`rig_mode_effective`).
            self.fm_channel = false;
            self.fm_channel_kept = false;
            self.freedv_native.select(true);
            self.end_keys_for_freedv();
            self.freedv_tick();
        } else {
            self.request_sideband_override(None);
        }
    }

    /// `None`, or a level that is no number: off.
    pub fn set_freedv_squelch(&mut self, db: Option<f32>) {
        let db = db
            .filter(|d| d.is_finite())
            .map(|d| d.clamp(*SQUELCH_DB.start(), *SQUELCH_DB.end()));
        self.freedv_native.change(|w| w.squelch_db = db);
    }

    /// The speaker plays the band as it is, not the voice in it.
    pub fn set_freedv_hear_band(&mut self, band: bool) {
        self.freedv_native.change(|w| w.hear_band = band);
    }

    /// Try again after FreeDV's program gave up.
    pub fn start_freedv_again(&mut self) {
        self.freedv_native.ask_to_start_again();
    }

    /// Why nothing but Tune may key the radio, while FreeDV is the mode of the Phone section. A term
    /// of [`Engine::tx_allowed`], so every way of keying asks it, at the press and on every tick.
    pub(super) fn freedv_tx_refusal(&self) -> Option<FreedvTxRefusal> {
        (self.settings.operating_mode == OperatingMode::Phone && self.freedv_native.selected())
            .then_some(FreedvTxRefusal::NotYet)
    }

    /// FreeDV is the mode from now: what holds the transmitter ends, so that it does not key again
    /// when FreeDV is left, and so does a voice memory a program had the radio play. Not a Tune.
    pub(super) fn end_keys_for_freedv(&mut self) {
        if self.freedv_tx_refusal().is_none() {
            return;
        }
        // The PTTs by themselves: Tune hides them from the arbiter.
        let held = self.manual_ptt || self.broker_ptt;
        if held || self.tx_owner().is_some_and(|o| o != TxOwner::Tune) {
            self.halt_tx_for_context_change("RADEV2 picked");
        }
        if std::mem::take(&mut self.program_voice_mem_sent) {
            self.voice_mem_halt = true;
        }
    }

    /// The sideband Phone goes to when the pick of one ends with a change of band or radio, to
    /// `dial_mhz`: none, the band's own, but USB in FreeDV. Where Phone is in FM, FreeDV ends.
    pub(super) fn sideband_after_a_change(&mut self, dial_mhz: f64) -> Option<String> {
        if self.settings.phone_fm_at(dial_mhz) {
            self.end_freedv_for_fm();
        }
        self.freedv_native.selected().then(|| "USB".to_string())
    }

    /// The dial goes to `dial_mhz` in the same band: FreeDV ends there too when Phone comes into FM.
    pub(super) fn freedv_moves_within_the_band(&mut self, dial_mhz: f64) {
        let fm = |mhz| self.settings.phone_fm_at(mhz);
        if fm(dial_mhz) && !fm(self.settings.dial_mhz) {
            self.end_freedv_for_fm();
        }
    }

    /// The radio goes to FM, where there is no FreeDV.
    pub(super) fn end_freedv_for_fm(&mut self) {
        if self.freedv_native.selected() {
            self.drop_phone_mode_pick();
        }
    }

    /// Something else is worked now, in its own mode: the operator's pick for Phone ends, and FreeDV.
    pub(super) fn drop_phone_mode_pick(&mut self) {
        self.sideband_override = None;
        self.freedv_native.select(false);
    }

    /// Each tick of the radio loop: what the radio is on now, for the receive thread.
    pub fn freedv_tick(&mut self) {
        if !self.freedv_native.selected() {
            return;
        }
        // SSTV and APRS have screens of their own in the Phone section.
        let listen = self.settings.operating_mode == OperatingMode::Phone
            && !self.sstv_screen
            && !self.aprs_fm;
        let own_tx =
            self.own_tx_on_air() || super::now_unix_millis() < self.own_tx_rx_quiet_until_ms;
        let (radio, dial) = (self.settings.active_radio, self.settings.dial_mhz);
        self.freedv_native.change(|w| {
            (w.listen, w.own_tx) = (listen, own_tx);
            (w.radio, w.dial_hz) = (radio, (dial * 1e6).round().max(0.0) as u64);
        });
    }

    /// The threads an adaptive decoder may use beside FreeDV's modem, which takes one of them.
    pub(super) fn share_beside_freedv(&self) -> Option<u32> {
        use crate::adaptive::{budgets, shares, Claim, CoresFree};
        let mine = Claim {
            radio_id: self.settings.active_radio,
            adaptive: true,
            threads: 0,
            heavy: self.freedv_native.decoding(),
            in_qso: false,
        };
        let cores = crate::decode_load::logical_cores();
        let all = budgets(cores, CoresFree::Automatic, 0).base;
        let share = || shares(all, &[mine]).get(&mine.radio_id).copied();
        mine.heavy.then(share).flatten()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::freedv_native::{FreedvHelper, FreedvNativeDto};
    use crate::settings::Settings;

    /// On the Phone screen at `mhz`, with a receiver to offer.
    fn on_phone(mhz: f64, band: &str) -> Engine {
        let mut e = Engine::with_settings(Settings {
            mycall: "W1AW".into(),
            ..Settings::default()
        });
        e.set_operating_mode("phone", false);
        e.set_frequency(mhz, band, "USB");
        e.freedv_native.provide(true);
        e
    }

    fn shown(e: &Engine) -> FreedvNativeDto {
        e.snapshot().freedv_native.expect("provided")
    }

    #[test]
    fn freedv_is_on_usb_on_every_band_until_another_mode_is_picked() {
        let mut e = on_phone(7.177, "40m");
        assert_eq!(e.rig_mode_effective(), "LSB", "the band's own");
        e.select_freedv(true);
        assert_eq!(e.rig_mode_effective(), "USB");
        for (mhz, band) in [(3.625, "80m"), (14.236, "20m"), (1.87, "160m")] {
            e.set_frequency(mhz, band, "USB");
            assert_eq!(e.rig_mode_effective(), "USB", "{band}");
            assert!(e.freedv_native.selected(), "{band}");
        }
        // The dial at the radio, across a band edge.
        e.observe_rig_freq(7_177_000);
        assert_eq!(e.settings().band, "40m", "or this proves nothing");
        assert_eq!(e.rig_mode_effective(), "USB");
        e.select_freedv(false);
        assert_eq!(e.rig_mode_effective(), "LSB", "the band's own again");

        type End = fn(&mut Engine);
        let ends: [(&str, End); 7] = [
            ("USB", |e| e.request_sideband_override(Some("USB"))),
            ("LSB", |e| e.request_sideband_override(Some("LSB"))),
            ("AM", |e| e.request_sideband_override(Some("AM"))),
            ("automatic", |e| e.request_sideband_override(None)),
            ("a spot", |e| e.work_spot("phone", 7.2, "40m")),
            ("SSTV", |e| e.sstv_tune(7.171, "40m", "LSB")),
            // On the same band, and last: it leaves Phone in FM.
            ("a repeater", |e| {
                e.set_frequency(144.24, "2m", "USB");
                assert!(shown(e).selected);
                e.repeater_tune(146.94, "minus", 600_000, 100.0).unwrap();
            }),
        ];
        for (what, end) in ends {
            e.select_freedv(true);
            assert!(shown(&e).selected);
            end(&mut e);
            assert!(!shown(&e).selected, "{what}");
            assert!(!e.freedv_native.want().listen, "{what}");
            assert!(!e.freedv_native.wants_speaker(), "{what}");
        }
    }

    #[test]
    fn it_listens_on_its_own_screen_only_and_not_to_ourselves() {
        let mut e = on_phone(14.236, "20m");
        e.freedv_tick();
        assert!(!e.freedv_native.want().listen, "not selected");
        e.select_freedv(true);
        let want = e.freedv_native.want();
        assert!(want.listen && !want.own_tx && e.freedv_native.wants_speaker());
        assert_eq!(want.dial_hz, 14_236_000);

        e.set_frequency(14.24, "20m", "USB");
        e.freedv_tick();
        assert_eq!(e.freedv_native.want().dial_hz, 14_240_000);

        e.set_aprs_on_air(true);
        e.freedv_tick();
        assert!(e.freedv_native.want().own_tx);
        e.set_aprs_on_air(false);
        e.freedv_tick();
        assert!(!e.freedv_native.want().own_tx);
        // What the radio still gives of an over of our own just after it.
        for (until, own) in [(u64::MAX, true), (0, false)] {
            e.own_tx_rx_quiet_until_ms = until;
            e.freedv_tick();
            assert_eq!(e.freedv_native.want().own_tx, own);
        }

        e.sstv_screen = true;
        e.freedv_tick();
        assert!(!e.freedv_native.want().listen, "SSTV's screen");
        e.sstv_screen = false;
        e.set_operating_mode("cw", false);
        e.freedv_tick();
        assert!(!e.freedv_native.want().listen, "CW");
        assert!(!e.freedv_native.wants_speaker());
        assert!(e.freedv_native.selected(), "it is Phone's mode still");
        e.set_operating_mode("phone", false);
        e.freedv_tick();
        assert!(e.freedv_native.want().listen);
    }

    #[test]
    fn the_operators_settings_reach_the_receiver_and_the_screen() {
        let mut e = on_phone(14.236, "20m");
        e.select_freedv(true);
        for (asked, got) in [
            (Some(3.0), Some(3.0)),
            (Some(99.0), Some(15.0)),
            (Some(-99.0), Some(-5.0)),
            (Some(f32::NAN), None),
            (None, None),
        ] {
            e.set_freedv_squelch(asked);
            assert_eq!(e.freedv_native.want().squelch_db, got);
            assert_eq!(shown(&e).squelch_db, got);
        }
        e.set_freedv_hear_band(true);
        assert!(shown(&e).hear_band && !e.freedv_native.wants_speaker());
        e.set_freedv_hear_band(false);
        assert!(!shown(&e).hear_band && e.freedv_native.wants_speaker());
        e.start_freedv_again();
        assert!(e.freedv_native.take_start_again());
        assert!(!e.freedv_native.take_start_again(), "once");
        assert_eq!(shown(&e).speaker_on, e.settings().monitor_enabled);
    }

    /// `ui/src/types.ts` reads exactly these.
    #[test]
    fn the_snapshot_has_it_in_the_shape_the_screen_draws() {
        let e = Engine::with_settings(Settings::default());
        let all = serde_json::to_value(e.snapshot()).unwrap();
        assert!(all.get("freedvNative").is_none(), "nobody provides it");
        e.freedv_native.provide(true);
        let it = serde_json::to_value(e.snapshot()).unwrap()["freedvNative"].clone();
        let mut names: Vec<&str> = it.as_object().unwrap().keys().map(String::as_str).collect();
        names.sort_unstable();
        let mut expected = vec![
            "selected",
            "helper",
            "retryInSecs",
            "attempt",
            "lastWords",
            "callsigns",
            "inSync",
            "snrDb",
            "offsetHz",
            "mistuned",
            "overEndedUnix",
            "overEndedCall",
            "squelchOpen",
            "squelchDb",
            "hearBand",
            "liveCall",
            "liveCallSure",
            "heard",
            "gapsLastMinute",
            "speakerOn",
            "micOk",
            "txState",
            "overStartUnix",
            "callSent",
            "shortOverUnix",
            "refusal",
            "channels",
        ];
        expected.sort_unstable();
        assert_eq!(names, expected);
        assert_eq!(
            (&it["helper"], &it["txState"]),
            (&"off".into(), &"idle".into())
        );
        use FreedvHelper::*;
        let words = [
            Off,
            Starting,
            Ready,
            NotAnswering,
            Restarting,
            GaveUp,
            Absent,
        ];
        let words = serde_json::to_value(words).unwrap();
        let expected = [
            "off",
            "starting",
            "ready",
            "notAnswering",
            "restarting",
            "gaveUp",
            "absent",
        ];
        assert_eq!(words, serde_json::json!(expected));
    }

    /// A build without the program says so, before and after it is picked, and leaves the radio's
    /// own sound in the speaker.
    #[test]
    fn a_build_without_freedv_says_so() {
        let mut e = on_phone(14.236, "20m");
        e.freedv_native.provide(false);
        assert_eq!(shown(&e).helper, FreedvHelper::Absent);
        e.select_freedv(true);
        assert_eq!(shown(&e).helper, FreedvHelper::Absent);
        assert!(!e.freedv_native.wants_speaker());
        e.select_freedv(false);
        assert_eq!(shown(&e).helper, FreedvHelper::Absent);
    }

    /// The operator's decision: silence is for a program that comes back. One that has given up
    /// gives the radio's plain sound back by itself, and the screen still says that it gave up.
    #[test]
    fn the_radios_plain_sound_is_back_once_the_program_has_given_up() {
        use FreedvHelper::*;
        let mut e = on_phone(14.236, "20m");
        e.select_freedv(true);
        for (helper, silent) in [
            (Starting, true),
            (Ready, true),
            (NotAnswering, true),
            (Restarting, true),
            (GaveUp, false),
            (Starting, true),
        ] {
            e.freedv_native.show(FreedvNativeDto {
                helper,
                ..Default::default()
            });
            assert_eq!(e.freedv_native.wants_speaker(), silent, "{helper:?}");
            assert_eq!(shown(&e).helper, helper);
            assert!(shown(&e).selected, "{helper:?}");
        }
    }

    #[test]
    fn the_modem_takes_one_thread_from_the_decoder_only_while_it_works() {
        let mut e = on_phone(14.236, "20m");
        assert_eq!(e.share_beside_freedv(), None, "not in use");
        e.select_freedv(true);
        assert_eq!(e.share_beside_freedv(), None, "not at work yet");
        e.freedv_native.show(FreedvNativeDto {
            helper: FreedvHelper::Ready,
            ..Default::default()
        });
        let cores = crate::decode_load::logical_cores();
        let all = crate::adaptive::budgets(cores, crate::adaptive::CoresFree::Automatic, 0).base;
        assert_eq!(e.share_beside_freedv(), Some((all - 1).max(1)));
        let limits = e.adaptive_limits().expect("a preset of the ladder");
        assert_eq!(limits.share, e.share_beside_freedv());
        e.set_operating_mode("cw", false);
        e.freedv_tick();
        assert_eq!(e.share_beside_freedv(), None, "it has nothing to decode");
        e.set_operating_mode("phone", false);
        e.freedv_tick();
        assert!(e.share_beside_freedv().is_some());
        e.select_freedv(false);
        assert_eq!(e.share_beside_freedv(), None);
        assert!(e.adaptive_limits().unwrap().share.is_none());
    }
}
