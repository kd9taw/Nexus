//! "Keyed, and no power goes out", for the screen the operator is looking at.
//!
//! The radio loop judges it (`tempo_audio`'s `TxRfWatch`: an over of Nexus's own in a DATA or RTTY
//! mode, on a radio that reports watts, reading zero for two seconds) and tells the engine once
//! per over. This holds that answer for as long as it is true: until a reading shows power, or the
//! over ends and its meters are blanked. It measures nothing itself, and it keys, stops and sends
//! nothing.
//!
//! On an Icom it also names the menu item that decides where the over's audio comes from. An
//! IC-7300 leaves the factory with DATA MOD on ACC, so FT8 over its USB cable keys it in silence.

use super::{Engine, TxOwner, ZERO_RF_POWER};
use crate::dto::RadioStatus;

/// The item of an Icom's MOD Input menu that chooses the audio source of `data_mode` (1–3), on the
/// models whose own manual lists USB among its choices. Read in Icom's manuals, never assumed for
/// a sister model:
///
/// | Model | Item | From the factory | Manual |
/// |---|---|---|---|
/// | IC-7300 | DATA MOD | ACC | Full Manual A7292-4EX-12 p. 12-10 |
/// | IC-9700 | DATA MOD | ACC | Basic Manual rev 7; CI-V guide A7508-3EX-4 |
/// | IC-7300MK2 | DATA MOD | USB | Basic Manual rev 2b; CI-V guide rev 0 |
/// | IC-705 | DATA MOD | USB | Basic Manual rev 9; CI-V guide A7560-8EX-6 |
/// | IC-905 | DATA MOD | USB | Basic Manual rev 1c; CI-V guide A7711-9EX-2 |
/// | IC-7610 | DATA1–DATA3 MOD | ACC for DATA1 | Basic Manual rev 10; CI-V guide A7380-7EX-4 |
/// | IC-7760 | DATA1–DATA3 MOD | not read | CI-V guide A7788-8EX-2 |
///
/// All seven have it under SET › Connectors.
fn icom_data_mod_item(rig_model: u32, data_mode: u8) -> Option<&'static str> {
    match (rig_model, data_mode) {
        (3073 | 3081 | 3085 | 3090 | 3094, _) => Some("DATA MOD"),
        (3078 | 3092, 2) => Some("DATA2 MOD"),
        (3078 | 3092, 3) => Some("DATA3 MOD"),
        (3078 | 3092, _) => Some("DATA1 MOD"),
        _ => None,
    }
}

/// Is this sound card named as a radio's own USB one: "USB Audio CODEC", or after the radio? An
/// outboard interface with the same chip has the same name, so the words shown say what holds for
/// the ACC socket too.
fn is_radio_usb_audio(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    name.contains("CODEC") || name.contains("IC-")
}

impl Engine {
    /// The radio loop's watch found this over keyed with no power going out.
    pub fn observe_no_power_out(&mut self) {
        self.no_power_out = true;
    }

    /// The menu item that decides whether the radio takes this over's audio from its USB cable;
    /// `None` where the radio, the connection, the sound card or the mode does not say so.
    fn no_power_menu(&self) -> Option<&'static str> {
        let s = &self.settings;
        (s.rig_conn.eq_ignore_ascii_case("serial")
            && is_radio_usb_audio(&s.audio_out)
            && self.rig_mode_effective().starts_with("PKT"))
        .then(|| icom_data_mod_item(s.rig_model, s.icom_data_mode))
        .flatten()
    }

    /// Silent in a tune, which the watch never judges, and with the power set to 0 W, where no
    /// power is what was asked for.
    pub(super) fn fill_no_power(&self, r: &mut RadioStatus) {
        let set_to_zero = self
            .rig_rf_power
            .or(self.rf_power)
            .is_some_and(|p| p <= ZERO_RF_POWER);
        r.no_power_out =
            self.no_power_out && !set_to_zero && self.tx_owner() != Some(TxOwner::Tune);
        r.no_power_menu = r
            .no_power_out
            .then(|| self.no_power_menu().map(str::to_string))
            .flatten();
    }
}
