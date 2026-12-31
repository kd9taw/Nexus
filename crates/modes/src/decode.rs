//! The unified decode record produced by every [`Mode`](crate::Mode) and every
//! [`SignalSource`](crate::SignalSource).
//!
//! Each mode crate (`ft1`/`ft8`/`ft4`) has its own near-identical `Decode`
//! struct; this normalizes them into one type the rest of the app (roster, log,
//! spots, map, UI) consumes without caring which mode or source produced it.

use crate::mode::ModeKind;

/// A single decoded signal, normalized across all modes (FT8/FT4/FT1) and
/// signal sources (native decode engine, or an upstream WSJT-X over UDP).
#[derive(Debug, Clone, PartialEq)]
pub struct Decode {
    /// Decoded message text.
    pub message: String,
    /// Sync correlation metric (0.0 when not reported, e.g. UDP decodes).
    pub sync: f32,
    /// SNR estimate (dB, 2500 Hz BW).
    pub snr: i32,
    /// Time offset in seconds (WSJT-X convention `xdt = t − 0.5`).
    pub dt: f32,
    /// Audio carrier frequency (Hz).
    pub freq: f32,
    /// A-priori decode type used (0 = none; [`Decode::NAP_UNTOLD`] = used, type not known).
    pub nap: i32,
    /// Decode quality in `[0, 1]` (1.0 = perfect; not meaningful for UDP decodes).
    pub qual: f32,
    /// IR-HARQ redundancy version recovered (FT1 only): `Some(0/1/2)`. `None` for
    /// FT8/FT4, UDP decodes, or when not reported.
    pub rv: Option<i32>,
    /// The mode that produced this decode, when known. A [`NativeSource`] tags
    /// its own [`ModeKind`]; a companion (WSJT-X UDP) source tags the upstream
    /// app's mode. `None` when the mode is unknown (e.g. DX1's robust path, which
    /// has no [`ModeKind`], or an unrecognized companion mode) — consumers then
    /// fall back to the operator's selected tier.
    ///
    /// [`NativeSource`]: crate::NativeSource
    pub mode: Option<ModeKind>,
    /// The 11 raw `Word87` bytes of a JS8 decode — 87 info bits MSB-first (72 payload +
    /// 3 i3 + 12 CRC-12), CRC-verified by the modem. `Some` ONLY from `Js8Mode`; every other
    /// `From` impl and every companion/UDP row leaves it `None`. Rides beside `message` (the
    /// JS8Call-rendered line) so ALL.TXT, the roster and UDP need no JS8 knowledge while the
    /// engine's JS8 adapter parses the typed word instead of re-parsing text.
    pub raw: Option<[u8; 11]>,
    /// No error check accepted the message: the JTDX-style FT8 decoder's FT8S/FT8SD and matched
    /// filters accept on correlation with the message they expected, without LDPC or CRC (JTDX
    /// marks them `^`). Shown, marked; never moves an automatic QSO, never logged or reported
    /// automatically. False from every other decoder and source.
    pub unchecked: bool,
}

impl Decode {
    /// [`nap`](Self::nap) of a line another program sent marked low-confidence: WSJT-X marks only
    /// a decode made with a-priori information, and its UDP Decode does not say which type.
    pub const NAP_UNTOLD: i32 = -1;

    /// WSJT-X's `?`, the one rule for the decode list and for what other programs are told: a
    /// decode made with a-priori information whose quality is under 0.17 (WSJT-X 3.0.2
    /// `lib/decoder.f90`, inside `if(nap.ne.0)` in the FT8, FT4 and FST4 callbacks). A decode made
    /// without it never is, however weak, nor for want of a quality: several modes hand over 0.0.
    ///
    /// JS8 has no a-priori decodes; JS8Call marks its lines by the quality alone.
    pub fn low_confidence(&self) -> bool {
        let by_quality_alone = matches!(self.mode, Some(ModeKind::Js8 { .. }));
        (self.nap != 0 || by_quality_alone) && self.qual < 0.17
    }
}

impl From<tempo_fast::Decode> for Decode {
    fn from(d: tempo_fast::Decode) -> Self {
        Self {
            message: d.message,
            sync: d.sync,
            snr: d.snr,
            dt: d.dt,
            freq: d.freq,
            nap: d.nap,
            qual: d.qual,
            // ft1 reports rv = -1 when not applicable; normalize that to None.
            rv: (d.rv >= 0).then_some(d.rv),
            // The source (NativeSource / WsjtxUdpSource) tags the mode; the raw
            // type conversion can't tell native FT1 from DX1's reuse of it.
            mode: None,
            raw: None,
            unchecked: false,
        }
    }
}

impl From<fst4::Decode> for Decode {
    fn from(d: fst4::Decode) -> Self {
        Self {
            message: d.message,
            sync: d.sync,
            snr: d.snr,
            dt: d.dt,
            freq: d.freq,
            nap: d.nap,
            qual: d.qual,
            // FST4 has no redundancy-version concept (that is FT1's IR-HARQ).
            rv: None,
            mode: None,
            raw: None,
            unchecked: false,
        }
    }
}

impl From<q65::Decode> for Decode {
    fn from(d: q65::Decode) -> Self {
        Self {
            message: d.message,
            sync: d.sync,
            snr: d.snr,
            dt: d.dt,
            freq: d.freq,
            // Q65 reports `idec` (which decode strategy succeeded: 0=q0..3=q3),
            // not FT8's `iaptype`. Both answer "was a-priori information used and
            // how", so idec lands in `nap` — but they are NOT the same scale, and
            // anything comparing nap across modes has to know that. idec==3 in
            // particular means the message was matched against a candidate list
            // built from mycall/hiscall/hisgrid rather than independently
            // recovered.
            nap: d.idec,
            // Q65 has no [0,1] quality metric. Upstream's closest analogue is the
            // sync-curve value already carried in `sync`, so this stays 0.0 rather
            // than inventing a number that would rank against FT8's real one.
            qual: 0.0,
            // No redundancy-version concept (that is FT1's IR-HARQ).
            rv: None,
            mode: None,
            raw: None,
            unchecked: false,
        }
    }
}

impl From<msk144::Decode> for Decode {
    fn from(d: msk144::Decode) -> Self {
        Self {
            message: d.message,
            // MSK144 reports no sync metric — mskrtd's output line carries only
            // UTC, SNR, dt, frequency, a decode-type symbol and the message.
            sync: 0.0,
            snr: d.snr,
            dt: d.dt,
            freq: d.freq,
            // MSK144 has no a-priori decode types. `dtype` says HOW the decode was
            // recovered (single ping vs long average), which is a different axis
            // from FT8's iaptype, so it is deliberately NOT crammed into `nap` —
            // that would make a single-ping decode compare against AP levels it
            // has nothing to do with.
            nap: 0,
            qual: 0.0,
            rv: None,
            mode: None,
            raw: None,
            unchecked: false,
        }
    }
}

impl From<ft2::Decode> for Decode {
    fn from(d: ft2::Decode) -> Self {
        Self {
            message: d.message,
            // FT2's ABI returns no sync metric — Decodium's `ft2_decoded` prints
            // one, but the value the C ABI carries back is the decode record, and
            // sync is not in it.
            sync: 0.0,
            snr: d.snr,
            dt: d.dt,
            freq: d.freq,
            // ⭐ THE ONE MODE HERE WHOSE AP TYPE IS FT8'S. Unlike Q65's `idec` or
            // JT65's `ft`, FT2's `nap` IS an iaptype: 1 to 3 mean what they mean
            // there (CQ, my call, my call and the other station's), and FT2 has no
            // higher ones. The decoder prints it as `a1`..`a3`. So it goes straight
            // into `nap`, and the decode row's WSJT-X 'a' marker (`ap: d.nap > 0` in
            // engine.rs) is correct for it with no further wiring.
            nap: d.ap_type,
            // No [0,1] quality metric crosses the ABI (`Ft2DecodeT` has no qual
            // field), so this stays 0.0 rather than inventing a number that would
            // rank against FT8's real one — the same choice Q65/JT65/MSK144/WSPR
            // already make.
            qual: 0.0,
            // No redundancy-version concept (that is FT1's IR-HARQ).
            rv: None,
            mode: None,
            raw: None,
            unchecked: false,
        }
    }
}

impl From<jt65::Decode> for Decode {
    fn from(d: jt65::Decode) -> Self {
        Self {
            message: d.message,
            sync: d.sync,
            snr: d.snr,
            dt: d.dt,
            freq: d.freq,
            // JT65 reports `ft` — Reed-Solomon vs deep search — which answers the
            // same question FT8's iaptype does: was outside information used. A
            // deep-search decode was matched against candidates built from the
            // callsigns in play, so it is the JT65 analogue of Q65's idec==3.
            nap: match d.dtype {
                jt65::DecodeType::ReedSolomon => 0,
                jt65::DecodeType::DeepSearch => 2,
                jt65::DecodeType::Other(n) => n,
            },
            // JT65's qual is a deep-search confidence COUNT, not a [0,1] fraction,
            // so it is deliberately not crammed into `qual` where it would rank
            // against FT8's normalised metric.
            qual: 0.0,
            rv: None,
            mode: None,
            raw: None,
            unchecked: false,
        }
    }
}

impl From<wspr::Decode> for Decode {
    fn from(d: wspr::Decode) -> Self {
        Self {
            message: d.message,
            sync: d.sync,
            // WSPR reports SNR as a float; the shared record is an int, and a
            // WSPR spot is quoted in whole dB anyway.
            snr: d.snr.round() as i32,
            dt: d.dt,
            // ⚠️ LOSSY, AND THE ONE PLACE THIS CONVERSION LIES A LITTLE. WSPR
            // reports an ABSOLUTE frequency in MHz; the shared Decode carries an
            // audio offset in Hz because every other mode does. Recovering the
            // offset needs the dial frequency, which is not in this struct — so
            // the fractional MHz is converted to Hz and the band is dropped.
            // Anything that needs the true spot frequency must use
            // wspr::Decode directly rather than this normalized form.
            freq: ((d.freq_mhz - d.freq_mhz.floor()) * 1.0e6) as f32,
            // WSPR has no a-priori decoding at all.
            nap: 0,
            // No [0,1] quality metric; `sync` above is the closest thing and is
            // already carried honestly.
            qual: 0.0,
            rv: None,
            mode: None,
            raw: None,
            unchecked: false,
        }
    }
}

impl From<ft8::Decode> for Decode {
    fn from(d: ft8::Decode) -> Self {
        Self {
            message: d.message,
            sync: d.sync,
            snr: d.snr,
            dt: d.dt,
            freq: d.freq,
            nap: d.nap,
            qual: d.qual,
            rv: None,
            mode: None,
            raw: None,
            unchecked: d.unchecked,
        }
    }
}

impl From<ft4::Decode> for Decode {
    fn from(d: ft4::Decode) -> Self {
        Self {
            message: d.message,
            sync: d.sync,
            snr: d.snr,
            dt: d.dt,
            freq: d.freq,
            nap: d.nap,
            qual: d.qual,
            rv: None,
            mode: None,
            raw: None,
            // The JTDX-style decoder marks low-quality OSD decodes; the Standard one never does.
            unchecked: d.unchecked,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_is_none_for_every_non_js8_source() {
        // `raw` is the JS8 word carrier and NOTHING else; every other From impl leaves it None
        // so a consumer that sees Some(raw) can trust it is a Word87.
        let d: Decode = ft2::Decode {
            message: "CQ KD9TAW EN52".to_string(),
            snr: -5,
            dt: 0.1,
            freq: 1500.0,
            ap_type: 0,
        }
        .into();
        assert_eq!(d.raw, None);
        assert_eq!(d.mode, None);
    }

    /// A strong `CQ K1ABC FN42` through `kind`'s own decoder, no callsign known.
    fn strong_cq(kind: ModeKind) -> Decode {
        const MSG: &str = "CQ K1ABC FN42";
        let mode = crate::make_mode(kind);
        let wave = mode.gen_wave(&mode.encode(MSG), 12_000.0, 1_500.0);
        // Over noise, as off the air: JT65's decoder reads nothing out of a silent minute.
        let mut frame = vec![0i16; mode.frame_samples()];
        let mut seed: u32 = 0xA5A5;
        for (i, to) in frame.iter_mut().enumerate() {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let noise = ((seed >> 16) % 347) as f32 - 173.0;
            *to = (noise + 160.0 * wave.get(i).copied().unwrap_or(0.0)) as i16;
        }
        let heard = mode.decode_frame(
            &frame, 200, 2_900, 3, "", "", 0, 1_500, 0, true, false, false,
        );
        let d = heard.iter().find(|d| d.message == MSG);
        d.unwrap_or_else(|| panic!("{kind:?} heard {heard:?}"))
            .clone()
    }

    /// `kind`'s decoder reads a strong station without a-priori information, and says so: the
    /// line is not marked. CONTROL: the same line, had it been made with a-priori information and
    /// come out under the quality line, is.
    fn a_strong_plain_line_is_not_marked(kind: ModeKind) {
        let d = strong_cq(kind);
        assert_eq!(d.nap, 0, "{kind:?}: {d:?}");
        assert!(!d.low_confidence(), "{kind:?}: {d:?}");
        let ap = Decode {
            nap: 1,
            qual: 0.0,
            ..d
        };
        assert!(ap.low_confidence(), "{kind:?}, a-priori");
    }

    #[test]
    fn a_strong_ft8_line_is_not_marked() {
        a_strong_plain_line_is_not_marked(ModeKind::Ft8);
    }

    #[test]
    fn a_strong_ft4_line_is_not_marked() {
        a_strong_plain_line_is_not_marked(ModeKind::Ft4);
    }

    #[test]
    fn a_strong_ft2_line_is_not_marked() {
        a_strong_plain_line_is_not_marked(ModeKind::Ft2);
    }

    #[test]
    fn a_strong_fst4_line_is_not_marked() {
        a_strong_plain_line_is_not_marked(ModeKind::Fst4 {
            period_s: 15,
            wspr: false,
        });
    }

    #[test]
    fn a_strong_q65_line_is_not_marked() {
        a_strong_plain_line_is_not_marked(ModeKind::Q65 {
            period_s: 15,
            submode: 0,
        });
    }

    #[test]
    fn a_strong_jt65_line_is_not_marked() {
        a_strong_plain_line_is_not_marked(ModeKind::Jt65 { submode: 0 });
    }

    #[test]
    fn a_strong_msk144_line_is_not_marked() {
        a_strong_plain_line_is_not_marked(ModeKind::Msk144 { period_s: 15 });
    }

    #[test]
    fn a_strong_tempo_line_is_not_marked() {
        a_strong_plain_line_is_not_marked(ModeKind::TempoFast);
    }
}
