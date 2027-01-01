//! Why the US license locks transmit, in facts a screen can put in one sentence: the mode, the band
//! or the class, and the way out.
//!
//! An Extra in LSB on 7.1136 MHz read "outside your license privileges", although the mode was what
//! was wrong there. THE RULE: if an Extra would be blocked too, it is the mode or the band;
//! otherwise it is the class.
//!
//! ⛔ DISPLAY ONLY. It explains a refusal [`Engine::tx_allowed`] has already made, and nothing keys
//! or refuses on it. The gate judges the class that is set and cannot be asked about another, so
//! [`Engine::signals_mhz`] says where the signal goes out as the gate's models do, and
//! `lock_reason_tests` holds the two to one answer for every class, section and band edge. Where
//! they ever differed, no reason is given and the screen keeps its general sentence.
//!
//! `None` too wherever another reason has its own words (a connection, a dial the radio has not
//! confirmed, another receiver, a remembered XIT, 60 m's USB rule, 10 m's single-sideband rule, a
//! data mode's own rule), and always for `Open`, whose rules Nexus does not know.

use super::{Engine, TxFreqVerdict};
use crate::bandplan::{band_for_dial, phone_is_lsb};
use crate::dto::{TxLockMode, TxLockReason, TxLockWay, TxLockWhy};
use crate::privileges::{allowed_spans, tx_allowed, tx_span_allowed, SSB_BW_MHZ, US_CLASSES};
use crate::settings::{LicenseClass, OperatingMode};

impl Engine {
    pub(super) fn licence_lock_reason(&self) -> Option<TxLockReason> {
        if self.tx_allowed_but_for_freedv()
            || self.connection_tx_refusal().is_some()
            || self.tx_dial_unknown().is_some()
            || self.tx_freq_verdict() == TxFreqVerdict::SplitUnverified
            || self.remembered_xit_refused()
            || self.other_dial_refused().is_some()
            || self.phone_mode_refused()
            || self.phone_ssb_only_refused()
            || self.data_mode_refusal().is_some()
        {
            return None;
        }
        let (om, carrier) = (self.settings.operating_mode, self.tx_emission_mhz());
        reason(
            self.settings.license_class,
            om,
            carrier,
            &self.signals_mhz(om, carrier),
        )
    }

    /// Every stretch, `(lowest, highest)` MHz, that the gate judges for an over of section `om` with
    /// its carrier on `carrier`: on the side the section's own model puts it, and on the side of each
    /// word the transmitting VFO is commanded ([`Engine::emission_in_use_allowed_as`]).
    fn signals_mhz(&self, om: OperatingMode, carrier: f64) -> Vec<(f64, f64)> {
        let side = |lsb: bool, (near, far): (f64, f64)| {
            if lsb {
                (carrier - far / 1e6, carrier - near / 1e6)
            } else {
                (carrier + near / 1e6, carrier + far / 1e6)
            }
        };
        let words: Vec<String> = [Some(self.tx_mode_effective()), self.sat_uplink_word()]
            .into_iter()
            .flatten()
            .collect();
        let commanded = words.iter().filter_map(|w| Self::side_is_lsb(w));
        match om {
            OperatingMode::Cw => {
                let pitch = f64::from(self.cw_pitch_hz());
                let tone = commanded.filter(|_| self.cw_soundcard());
                std::iter::once((carrier, carrier))
                    .chain(tone.map(|lsb| side(lsb, (pitch, pitch))))
                    .collect()
            }
            OperatingMode::Phone => {
                let voice = (0.0, SSB_BW_MHZ * 1e6);
                let both = (carrier - SSB_BW_MHZ, carrier + SSB_BW_MHZ);
                let in_use = words.iter().map(|word| match Self::side_is_lsb(word) {
                    Some(lsb) => side(lsb, voice),
                    None if matches!(word.as_str(), "FM" | "PKTFM") => (carrier, carrier),
                    None => both,
                });
                std::iter::once(side(phone_is_lsb(carrier), voice))
                    .chain(in_use)
                    .collect()
            }
            OperatingMode::Digital => {
                let frame = self.tx_data_frame();
                let stored = self.settings.sideband.eq_ignore_ascii_case("LSB");
                std::iter::once(stored)
                    .chain(commanded)
                    .flat_map(|lsb| {
                        [Some(frame), frame.keyed_signal()]
                            .into_iter()
                            .flatten()
                            .map(move |f| (lsb, (f.f0_hz, f.f0_hz + f.bw_hz)))
                    })
                    .map(|(lsb, span)| side(lsb, span))
                    .collect()
            }
            OperatingMode::Keyboard => {
                let span = self.keyboard_emission_span_hz();
                std::iter::once(false)
                    .chain(commanded)
                    .map(|lsb| side(lsb, span))
                    .collect()
            }
            OperatingMode::Rtty => {
                let shift = f64::from(self.rtty_air().shift_hz);
                if self.rtty_fsk() {
                    return vec![side(true, (0.0, shift))];
                }
                let mark = self.rtty_mark_from_dial_hz();
                let own = match self.rtty_afsk_usb_side() {
                    Some(usb) => vec![!usb],
                    None => vec![true, false],
                };
                own.into_iter()
                    .chain(commanded)
                    .map(|lsb| side(lsb, (mark, mark + shift)))
                    .collect()
            }
        }
    }
}

/// The reason `class` may not send an `om` over that occupies `signals`, its carrier on `carrier`.
fn reason(
    class: LicenseClass,
    om: OperatingMode,
    carrier: f64,
    signals: &[(f64, f64)],
) -> Option<TxLockReason> {
    let may = |c| move |&(lo, hi): &(f64, f64)| tx_span_allowed(c, lo, hi, om);
    let refused: Vec<(f64, f64)> = signals.iter().copied().filter(|s| !may(class)(s)).collect();
    let &(lo, hi) = refused.first()?;
    let needs = US_CLASSES.into_iter().find(|&c| signals.iter().all(may(c)));

    let inside = |f: f64| tx_allowed(class, f, om);
    // Each refused stretch touches the class's own segment: it reaches past an edge.
    let past_an_edge = refused
        .iter()
        .all(|&(lo, hi)| [carrier, lo, hi].into_iter().any(inside));
    let band = band_for_dial(carrier);
    let own = allowed_spans(class, om)?;
    let on_band: Vec<(f64, f64)> = own
        .iter()
        .copied()
        .filter(|span| band.is_some() && band_for_dial(span.0) == band)
        .collect();
    let no_class_may_send = [
        OperatingMode::Cw,
        OperatingMode::Digital,
        OperatingMode::Phone,
    ]
    .into_iter()
    .all(|m| !tx_allowed(LicenseClass::Extra, carrier, m));

    let why = if needs.is_some() {
        TxLockWhy::ClassTooLow
    } else if past_an_edge {
        TxLockWhy::PastAnEdge
    } else if no_class_may_send {
        TxLockWhy::OutsideBands
    } else {
        TxLockWhy::WrongMode
    };

    let (way, way_mhz) = if band == Some("60m") && !on_band.is_empty() {
        (TxLockWay::SixtyMeters, None)
    } else if past_an_edge {
        let points = [carrier, lo, hi];
        let good = points.into_iter().find(|&f| inside(f))?;
        let bad = points.into_iter().find(|&f| !inside(f))?;
        let &(start, end) = own.iter().find(|s| good >= s.0 && good < s.1)?;
        if bad < good {
            (TxLockWay::TuneUp, Some(start))
        } else {
            (TxLockWay::TuneDown, Some(end))
        }
    } else if why == TxLockWhy::OutsideBands {
        (TxLockWay::PickABand, None)
    } else {
        on_band
            .iter()
            .map(|&(start, end)| {
                if carrier < start {
                    (start - carrier, (TxLockWay::StartsAt, Some(start)))
                } else {
                    (carrier - end, (TxLockWay::EndsAt, Some(end)))
                }
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map_or((TxLockWay::OtherBand, None), |(_, way)| way)
    };

    let kinds = [
        (TxLockMode::Cw, OperatingMode::Cw),
        (TxLockMode::Digital, OperatingMode::Digital),
        (TxLockMode::Phone, OperatingMode::Phone),
    ];
    Some(TxLockReason {
        why,
        mode: match om {
            OperatingMode::Cw => TxLockMode::Cw,
            OperatingMode::Phone => TxLockMode::Phone,
            OperatingMode::Digital | OperatingMode::Rtty | OperatingMode::Keyboard => {
                TxLockMode::Digital
            }
        },
        here: kinds
            .into_iter()
            .filter(|&(_, m)| tx_allowed(class, carrier, m))
            .map(|(kind, _)| kind)
            .collect(),
        class,
        needs,
        way,
        way_mhz,
    })
}
