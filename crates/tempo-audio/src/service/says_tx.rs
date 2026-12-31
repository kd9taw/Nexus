//! FOR TESTERS: the radio's own answer to "where would you transmit?" ([`Rig::says_tx_hz`]) in the
//! diagnostic log, each time it changes. Only when Nexus is started with `NEXUS_RADIO_SAYS_TX=1` in its
//! environment: without it the radio is not asked, and not one byte more goes out on any link.

use super::*;

/// How often the radio is asked, ms.
const EVERY_MS: f64 = 2_000.0;

#[derive(Default)]
pub(super) struct SaysTx {
    last_asked: Option<f64>,
    said: Option<String>,
}

impl SaysTx {
    /// `value` is what the environment has for `NEXUS_RADIO_SAYS_TX`.
    pub(super) fn wanted(value: Option<&str>) -> Option<Self> {
        value.is_some_and(|v| v.trim() == "1").then(SaysTx::default)
    }

    pub(super) fn from_env() -> Option<Self> {
        Self::wanted(std::env::var("NEXUS_RADIO_SAYS_TX").ok().as_deref())
    }

    /// Receive time, nothing keyed, the radio answering, and no other read of the radio's this tick.
    pub(super) fn ask(&mut self, rig: &mut Rig, now: f64) {
        if self.last_asked.is_some_and(|at| now - at < EVERY_MS) {
            return;
        }
        self.last_asked = Some(now);
        let words = match rig.says_tx_hz() {
            Some(hz) => {
                let (mhz, khz, hz) = (hz / 1_000_000, hz / 1_000 % 1_000, hz % 1_000);
                format!("Radio says TX {mhz}.{khz:03}.{hz:03}")
            }
            None => match rig.why_no_tx_word() {
                Some(why) => format!("Radio does not say TX: {why}"),
                None => "Radio does not say TX".into(),
            },
        };
        if self.said.as_ref() != Some(&words) {
            crate::cat_trace::note(&words);
            self.said = Some(words);
        }
    }
}
