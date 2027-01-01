//! Why the US license locks transmit, in facts a screen can put in one sentence: the mode, the band
//! or the class, and the way out.
//!
//! An Extra in LSB on 7.1136 MHz read "outside your license privileges", although the mode was what
//! was wrong there. THE RULE: where an Extra may not send the mode either, it is the mode or the
//! band; otherwise it is the class. And where the dial is inside the class's own segment, it is
//! neither: the signal reaches past the segment's edge.
//!
//! ⛔ DISPLAY ONLY. It explains a refusal [`Engine::tx_allowed`] has already made, and nothing keys
//! or refuses on it. The gate judges the class that is set and cannot be asked about another, so
//! [`Engine::signals_mhz`] says where the signal goes out as the gate's models do, and
//! `lock_reason_tests` holds the two to one answer for every class, section and band edge, and
//! every sentence to the FCC's own table. Where they ever differed, no reason is given and the
//! screen keeps its general sentence.
//!
//! The gate judges more than the signal that goes out (below 10 MHz a USB over on the LSB side
//! too, but RADEV2 on the side the radio says it is on, [`Engine::radev2_side_read`]). Where only
//! that is past the edge, the reason says so ([`TxLockReason::also`]).
//!
//! `None` too wherever another reason has its own words (a connection, a dial the radio has not
//! confirmed, another receiver, a remembered XIT, 60 m's USB rule, 10 m's single-sideband rule, a
//! data mode's own rule), and always for `Open`, whose rules Nexus does not know.

use super::{Engine, TxFreqVerdict};
use crate::bandplan::{band_for_dial, phone_is_lsb};
use crate::dto::{TxLockAlso, TxLockMode, TxLockReason, TxLockWay, TxLockWhy};
use crate::privileges::{allowed_spans, tx_allowed, tx_span_allowed, SSB_BW_MHZ, US_CLASSES};
use crate::settings::{LicenseClass, OperatingMode};

/// A stretch of spectrum, `(lowest, highest)` MHz, and what it is where it is not what goes out.
type Stretch = (TxLockAlso, (f64, f64));

/// What the gate judges for one over: what the radio sends, and what it checks beside that.
struct Judged {
    sent: Vec<Stretch>,
    checked: Vec<Stretch>,
}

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
        let class = self.settings.license_class;
        let mut told = reason(class, om, carrier, &self.signals_mhz(om, carrier))?;
        let one_sideband = Self::side_is_lsb(&self.tx_mode_effective()).is_some();
        if told.way == TxLockWay::SixtyMeters {
            told.way = match om {
                OperatingMode::Phone => TxLockWay::SixtyPhone,
                OperatingMode::Cw if self.cw_soundcard() => TxLockWay::SixtySoundcardCw,
                OperatingMode::Cw => TxLockWay::SixtyCw,
                _ => TxLockWay::SixtyMeters,
            };
        } else if om == OperatingMode::Phone
            && !one_sideband
            && matches!(class, LicenseClass::Novice | LicenseClass::Technician)
            && band_for_dial(carrier) == Some("10m")
        {
            // FM and AM are refused in that segment too, so its edge alone is no way out.
            (told.way, told.way_mhz, told.way_for_class) = (TxLockWay::TenMeterSsb, None, false);
        }
        Some(told)
    }

    /// Every stretch that the gate judges for an over of section `om` with its carrier on `carrier`:
    /// on the side the section's own model puts it, and on the side of each word the transmitting
    /// VFO is commanded ([`Engine::emission_in_use_allowed_as`]), which is the side it goes out on.
    fn signals_mhz(&self, om: OperatingMode, carrier: f64) -> Judged {
        let side = |lsb: bool, (near, far): (f64, f64)| {
            if lsb {
                let below = (carrier - far / 1e6, carrier - near / 1e6);
                (TxLockAlso::Lsb, below)
            } else {
                let above = (carrier + near / 1e6, carrier + far / 1e6);
                (TxLockAlso::Usb, above)
            }
        };
        let words: Vec<Option<bool>> = [Some(self.tx_mode_effective()), self.sat_uplink_word()]
            .into_iter()
            .flatten()
            .map(|word| Self::side_is_lsb(&word))
            .collect();
        let commanded: Vec<bool> = words.iter().copied().flatten().collect();
        // The section's own side is checked too; it is what goes out where no word names a side.
        let beside = |own: bool, spans: &[(f64, f64)]| {
            let on = |sides: &[bool]| -> Vec<Stretch> {
                let each = |&lsb: &bool| spans.iter().map(move |&span| side(lsb, span));
                sides.iter().flat_map(each).collect()
            };
            let own = [own];
            let sent = if commanded.is_empty() {
                &own[..]
            } else {
                &commanded
            };
            Judged {
                sent: on(sent),
                checked: on(&own),
            }
        };
        match om {
            OperatingMode::Cw => {
                let pitch = f64::from(self.cw_pitch_hz());
                let dial = vec![(TxLockAlso::Dial, (carrier, carrier))];
                if self.cw_soundcard() && !commanded.is_empty() {
                    let tone = commanded.iter().map(|&lsb| side(lsb, (pitch, pitch)));
                    Judged {
                        sent: tone.collect(),
                        checked: dial,
                    }
                } else {
                    Judged {
                        sent: dial,
                        checked: Vec::new(),
                    }
                }
            }
            OperatingMode::Phone => {
                let voice = (0.0, SSB_BW_MHZ * 1e6);
                // AM is both sidebands, and FM is no narrower, though the gate has no width for it.
                let sides = words.iter().flat_map(|word| match word {
                    Some(lsb) => vec![*lsb],
                    None => vec![true, false],
                });
                // RADEV2 goes out on the side the radio says, whatever it was told.
                let read = self.radev2_side_read();
                Judged {
                    sent: (read.into_iter().chain(sides))
                        .map(|lsb| side(lsb, voice))
                        .collect(),
                    checked: vec![side(phone_is_lsb(carrier), voice)],
                }
            }
            OperatingMode::Digital => {
                let frame = self.tx_data_frame();
                let spans: Vec<(f64, f64)> = [Some(frame), frame.keyed_signal()]
                    .into_iter()
                    .flatten()
                    .map(|f| (f.f0_hz, f.f0_hz + f.bw_hz))
                    .collect();
                beside(self.settings.sideband.eq_ignore_ascii_case("LSB"), &spans)
            }
            OperatingMode::Keyboard => beside(false, &[self.keyboard_emission_span_hz()]),
            OperatingMode::Rtty => {
                let shift = f64::from(self.rtty_air().shift_hz);
                if self.rtty_fsk() {
                    return Judged {
                        sent: vec![side(true, (0.0, shift))],
                        checked: Vec::new(),
                    };
                }
                let mark = self.rtty_mark_from_dial_hz();
                let on = |lsb: bool| side(lsb, (mark, mark + shift));
                // The side the radio reports is the one it sends on.
                let own = match self.rtty_afsk_usb_side() {
                    Some(usb) => vec![!usb],
                    None => vec![true, false],
                };
                Judged {
                    sent: own.into_iter().map(on).collect(),
                    checked: commanded.iter().copied().map(on).collect(),
                }
            }
        }
    }
}

/// The reason `class` may not send an `om` over that the gate judges as `signals`, its carrier on
/// `carrier`.
fn reason(
    class: LicenseClass,
    om: OperatingMode,
    carrier: f64,
    signals: &Judged,
) -> Option<TxLockReason> {
    let refused = |(_, (lo, hi)): &&Stretch| !tx_span_allowed(class, *lo, *hi, om);
    let out = signals.sent.iter().find(refused);
    let &(what, (lo, hi)) = out.or_else(|| signals.checked.iter().find(refused))?;
    // What goes out is inside: the gate refuses it for what it checks beside it.
    let also = out.is_none().then_some(what);
    // "This frequency": the dial, and for tones beside it the lowest one refused.
    let here = if om == OperatingMode::Phone {
        carrier
    } else {
        lo
    };

    let inside = |f: &f64| tx_allowed(class, *f, om);
    let sent = signals.sent.iter().flat_map(|&(_, (lo, hi))| [lo, hi]);
    let good = [carrier, lo, hi]
        .into_iter()
        .chain(sent.filter(|_| also.is_some()))
        .find(inside);
    let may_send = |class: LicenseClass| -> Vec<TxLockMode> {
        [
            (TxLockMode::Cw, OperatingMode::Cw),
            (TxLockMode::Digital, OperatingMode::Digital),
            (TxLockMode::Phone, OperatingMode::Phone),
        ]
        .into_iter()
        .filter(|&(_, m)| tx_allowed(class, here, m))
        .map(|(kind, _)| kind)
        .collect()
    };
    let (own, anyone) = (may_send(class), may_send(LicenseClass::Extra));
    let needs = US_CLASSES
        .into_iter()
        .find(|&c| good.is_none() && tx_allowed(c, here, om));
    let why = if good.is_some() {
        TxLockWhy::PastAnEdge
    } else if needs.is_some() {
        TxLockWhy::ClassTooLow
    } else if anyone.is_empty() {
        TxLockWhy::OutsideBands
    } else {
        TxLockWhy::WrongMode
    };

    let segments = allowed_spans(class, om)?;
    let band = band_for_dial(here);
    let on_band = |span: &&(f64, f64)| band.is_some() && band_for_dial(span.0) == band;
    let (way, way_mhz) = if band == Some("60m") && segments.iter().any(|s| on_band(&s)) {
        (TxLockWay::SixtyMeters, None)
    } else if let Some(good) = good {
        let bad = [lo, hi].into_iter().find(|f| !inside(f))?;
        let &(start, end) = segments.iter().find(|s| good >= s.0 && good < s.1)?;
        if bad < good {
            (TxLockWay::TuneUp, Some(start))
        } else {
            (TxLockWay::TuneDown, Some(end))
        }
    } else if why == TxLockWhy::OutsideBands {
        (TxLockWay::PickABand, None)
    } else {
        segments
            .iter()
            .filter(on_band)
            .map(|&(start, end)| {
                if here < start {
                    (start - here, (TxLockWay::StartsAt, Some(start)))
                } else {
                    (here - end, (TxLockWay::EndsAt, Some(end)))
                }
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map_or((TxLockWay::OtherBand, None), |(_, way)| way)
    };
    // An edge that is not an Extra's is not where the mode starts or ends, only where the class does.
    let everybodys = |edge: f64| {
        allowed_spans(LicenseClass::Extra, om)
            .into_iter()
            .flatten()
            .any(|(start, end)| match way {
                TxLockWay::StartsAt | TxLockWay::TuneUp => start == edge,
                _ => end == edge,
            })
    };

    Some(TxLockReason {
        why,
        mode: match om {
            OperatingMode::Cw => TxLockMode::Cw,
            OperatingMode::Phone => TxLockMode::Phone,
            OperatingMode::Digital | OperatingMode::Rtty | OperatingMode::Keyboard => {
                TxLockMode::Digital
            }
        },
        here_for_class: own != anyone,
        here: own,
        class,
        needs,
        way,
        way_mhz,
        way_for_class: way_mhz.is_some_and(|edge| !everybodys(edge)),
        also,
    })
}
