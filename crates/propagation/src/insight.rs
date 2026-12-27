//! Plain-language predictive insights — the "MUF is building, 6m may open soon"
//! layer. Turns the modeled band states + space-weather trend + observed openings
//! into a small ranked list of dual-audience lines: a `plain` sentence any operator
//! gets, and a `technical` detail a seasoned chaser trusts. Pure logic over the
//! existing primitives (no new physics): the trend ([`crate::WxTrend`]), the NOAA
//! R-scale ([`crate::model::r_scale`]), the greyline terminator ([`solar_elevation_deg`]),
//! and Es season ([`is_es_season`]).

use serde::Serialize;

use crate::engine::OpeningView;
use crate::geo::{km_range_token, solar_elevation_deg};
use crate::likelihood::is_es_season;
use crate::model::{flare_haf_mhz, r_scale, Band, SpaceWx};
use crate::solar_wind::SolarWind;
use crate::space_wx::{TrendDir, WxTrend};

/// How urgently/positively an insight reads (drives color + ordering).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InsightLevel {
    /// An opportunity opening up (green).
    Good,
    /// Neutral context (dim).
    Info,
    /// Degrading conditions worth noting (amber).
    Caution,
    /// Active disruption now (red).
    Alert,
}

impl InsightLevel {
    /// Sort key — most prominent first: Alert, then Caution, then Good, then Info.
    fn rank(self) -> u8 {
        match self {
            InsightLevel::Alert => 0,
            InsightLevel::Caution => 1,
            InsightLevel::Good => 2,
            InsightLevel::Info => 3,
        }
    }
}

/// What an insight is about (drives the icon).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InsightKind {
    MufTrend,
    SolarFlux,
    Geomagnetic,
    Flare,
    Greyline,
    EsWatch,
    /// Which band sits at today's MUF ceiling + how close the next one is to opening.
    BandHeadroom,
    /// A fresh/accelerating opening — the "go now" moment.
    OpeningMomentum,
    /// Whether the strongest opening is two-way, or a one-way path to stop calling into.
    Reciprocity,
    /// Real-time solar wind (Bz south / fast stream) — the leading geomagnetic warning.
    SolarWind,
}

/// One predictive insight line.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Insight {
    pub kind: InsightKind,
    pub level: InsightLevel,
    /// Plain sentence for any operator.
    pub plain: String,
    /// What the sentence leaves out, in the words hams use on the air: no name or score of the
    /// detector's own. A distance in it is a
    /// [`crate::geo::km_token`], which the UI writes in the operator's units.
    pub technical: String,
    /// The band this is about, if specific (lets the UI link/highlight it).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub band: Option<String>,
}

/// The band ladder used for "which band is the MUF at / next" — HF plus 6 m (the
/// F2-reachable top), but not 4 m / 2 m (Es/MS, not MUF-driven) or the UHF bands.
fn ladder() -> impl Iterator<Item = Band> {
    Band::ALL
        .iter()
        .copied()
        .filter(|b| !b.is_vhf() || *b == Band::B6)
}

/// Highest ladder band whose center frequency is at or below the MUF (the band
/// sitting at the ceiling now).
fn band_at_or_below(muf_mhz: f32) -> Option<&'static str> {
    ladder()
        .filter(|b| b.center_mhz() as f32 <= muf_mhz)
        .last()
        .map(|b| b.label())
}

/// The next ladder band above the MUF (the one that "may follow" as MUF rises).
fn next_band_above(muf_mhz: f32) -> Option<&'static str> {
    ladder()
        .find(|b| b.center_mhz() as f32 > muf_mhz)
        .map(|b| b.label())
}

fn dir_suffix(dir: TrendDir) -> &'static str {
    match dir {
        TrendDir::Rising => " and rising",
        TrendDir::Falling => " and falling",
        TrendDir::Steady => "",
    }
}

/// How fast a reading moves, for the end of a detail line; nothing when it rounds to standing still.
fn per_hour(delta: f32) -> String {
    let size = format!("{:.1}", delta.abs());
    if size == "0.0" {
        return String::new();
    }
    let way = if delta > 0.0 { "up" } else { "down" };
    format!(", {way} {size} an hour")
}

/// A flare's class as it is quoted, "M5.0": the letter and how many times that letter's floor.
/// Cut, not rounded, so an M9.97 is never an "M10.0". For M and X, the only classes with a line.
fn flare_class(wx: &SpaceWx) -> String {
    let class = wx.xray_class();
    let floor = if class == 'X' { 1e-4 } else { 1e-5 };
    let tenths = (f64::from(wx.xray_long) / floor * 10.0 + 1e-3).floor();
    format!("{class}{:.1}", tenths / 10.0)
}

/// A count as said on the air: exact under a hundred, then to the ten, from a thousand to the
/// hundred, with "about" where that changed it.
fn said(n: u32) -> String {
    let step = match n {
        0..=99 => 1,
        100..=999 => 10,
        _ => 100,
    };
    let round = (n + step / 2) / step * step;
    if round == n {
        n.to_string()
    } else {
        format!("about {round}")
    }
}

/// "40 stations active". Active, not heard: the count holds every call on either end of a report,
/// so stations that only heard the operator, and the operator's own call, are in it. It gives no
/// time, because a busy feed's reports reach back minutes and a quiet one's hours.
fn active(n: u32) -> String {
    format!(
        "{} station{} active",
        said(n),
        if n == 1 { "" } else { "s" }
    )
}

/// Generate the ranked insight list (cap 6). `trend` is optional so an offline
/// snapshot (no history yet) still emits the threshold-only insights (flux, Kp,
/// flare, greyline, Es); the live command layer passes the real trend for the
/// "building/falling" lines.
/// Whether a line already built into a served snapshot may still be shown at `now`: a storm line
/// needs a Kp, and a flare line an X-ray, that may speak for now
/// ([`crate::model::SpaceWxStamps::usable`]). For a reader of the cached snapshot that does not
/// rebuild its lines (the TV page); every other line is kept.
pub fn insight_speaks_now(
    insight: &Insight,
    stamps: &crate::model::SpaceWxStamps,
    now: i64,
) -> bool {
    use crate::model::WxKey;
    match insight.kind {
        InsightKind::Geomagnetic => stamps.usable(WxKey::Kp, now),
        InsightKind::Flare => stamps.usable(WxKey::Xray, now),
        _ => true,
    }
}

pub fn generate_insights(
    now: i64,
    wx: &SpaceWx,
    trend: Option<&WxTrend>,
    _bands: &[crate::advisor::BandReport],
    openings: &[OpeningView],
    me: Option<(f64, f64)>,
    solar_wind: Option<&SolarWind>,
) -> Vec<Insight> {
    let mut out: Vec<Insight> = Vec::new();

    // 1. Flare / radio blackout (most urgent).
    let r = r_scale(wx.xray_long);
    if r >= 1 {
        out.push(Insight {
            kind: InsightKind::Flare,
            level: if r >= 3 {
                InsightLevel::Alert
            } else {
                InsightLevel::Caution
            },
            plain: format!(
                "Solar flare (R{r}) — dayside HF below ~{:.0} MHz degraded, estimated from GOES (night side unaffected)",
                flare_haf_mhz(wx.xray_long)
            ),
            technical: format!(
                "X-ray class {}; degraded most where the sun is overhead, less where it is lower",
                flare_class(wx)
            ),
            band: Some("40m".to_string()),
        });
    }

    // 2. Geomagnetic (Kp).
    let kp_rising = trend.map(|t| t.kp.dir == TrendDir::Rising).unwrap_or(false);
    if wx.kp >= 5.0 {
        out.push(Insight {
            kind: InsightKind::Geomagnetic,
            level: InsightLevel::Alert,
            plain: format!(
                "Geomagnetic storm (Kp {:.0}{}) — polar paths fading, watch for aurora",
                wx.kp,
                if kp_rising { " and climbing" } else { "" }
            ),
            technical: format!(
                "Kp {:.1}, A {:.0} — auroral absorption on high-latitude HF; auroral VHF possible",
                wx.kp, wx.a_index
            ),
            band: None,
        });
    } else if wx.kp >= 4.0 || kp_rising {
        out.push(Insight {
            kind: InsightKind::Geomagnetic,
            level: InsightLevel::Caution,
            plain: "Unsettled geomagnetic field — high-latitude paths degraded".to_string(),
            technical: format!(
                "Kp {:.1}{}",
                wx.kp,
                trend
                    .map(|t| per_hour(t.kp.delta_per_hr))
                    .unwrap_or_default()
            ),
            band: None,
        });
    }

    // 2b. Solar wind — the LEADING geomagnetic warning. Kp/A lag real conditions by hours;
    // a southward IMF (Bz negative) or a fast stream tells the operator polar/high-latitude
    // paths are about to fade before Kp catches up. Only from a sample young enough to lead
    // anything: the station keeps its last good sample while DSCOVR is unreachable, and past
    // SOLAR_WIND_STALE_SECS that sample is history, not "turned stormy".
    if let Some(sw) = solar_wind.filter(|sw| !sw.is_stale(now)) {
        if sw.bz_nt <= -5.0 {
            let strong = sw.bz_nt <= -10.0;
            out.push(Insight {
                kind: InsightKind::SolarWind,
                level: if strong {
                    InsightLevel::Alert
                } else {
                    InsightLevel::Caution
                },
                plain: format!(
                    "Solar wind turned stormy (magnetic field tilted south) — polar paths to EU/Asia will fade over the next 1–2 h{}",
                    if strong { "; watch for aurora on 6m/2m" } else { "" }
                ),
                // Each quantity only when it is known: with the plasma feed down there is no speed
                // to print ("wind 0 km/s" read as a solar wind that had stopped), and a row without
                // the total field has no Bt ("Bt 0.0 nT" read as a field that had vanished).
                technical: {
                    let mut parts = vec![format!("IMF Bz {:.1} nT south", sw.bz_nt)];
                    if let Some(bt) = sw.bt_nt {
                        parts.push(format!("Bt {bt:.1} nT"));
                    }
                    if let Some(speed) = sw.speed_kms {
                        parts.push(format!("wind {speed:.0} km/s"));
                    }
                    format!("{} (DSCOVR real-time — leads Kp)", parts.join(", "))
                },
                band: None,
            });
        } else if let Some(speed_kms) = sw.speed_kms.filter(|&speed_kms| speed_kms >= 600.0) {
            out.push(Insight {
                kind: InsightKind::SolarWind,
                level: InsightLevel::Caution,
                plain: "Fast solar-wind stream arriving — high-latitude paths may get unsettled in the next few hours".to_string(),
                technical: format!(
                    "solar wind {:.0} km/s, Bz {:.1} nT (DSCOVR real-time — leads Kp)",
                    speed_kms, sw.bz_nt
                ),
                band: None,
            });
        }
    }

    // 3. MUF trend ("building" / "falling").
    if let Some(t) = trend {
        if t.muf.dir == TrendDir::Rising && t.muf.now > 0.0 {
            // Use the REAL oldest in-window value (not a slope extrapolation over the
            // nominal window, which overstates the swing until the buffer fills).
            let from = t.muf.start.max(0.0);
            let at = band_at_or_below(t.muf.now).unwrap_or("the low bands");
            let next = next_band_above(t.muf.now);
            out.push(Insight {
                kind: InsightKind::MufTrend,
                level: InsightLevel::Good,
                plain: format!(
                    "MUF building ({:.0}→{:.0} MHz) — {} strengthening{}",
                    from,
                    t.muf.now,
                    at,
                    next.map(|b| format!(", {b} may follow"))
                        .unwrap_or_default()
                ),
                technical: format!(
                    "controlling MUF {:.1} MHz, +{:.1} MHz/hr",
                    t.muf.now, t.muf.delta_per_hr
                ),
                band: next.map(|b| b.to_string()),
            });
        } else if t.muf.dir == TrendDir::Falling && t.muf.now > 0.0 {
            out.push(Insight {
                kind: InsightKind::MufTrend,
                level: InsightLevel::Caution,
                plain: format!(
                    "Bands closing from the top (MUF {:.0} MHz, falling) — work the high bands now",
                    t.muf.now
                ),
                technical: format!(
                    "controlling MUF {:.1} MHz, {:.1} MHz/hr",
                    t.muf.now, t.muf.delta_per_hr
                ),
                band: band_at_or_below(t.muf.now).map(|b| b.to_string()),
            });
        }
    }

    // 3b. Band headroom — the persistent "what's my top open band, and what's about to
    // open next" readout. Only on a STEADY MUF: when the MUF is moving, 3 above already
    // tells that story (avoids two MUF lines competing for the 6-line cap).
    if let Some(t) = trend {
        let muf = t.muf.now;
        if muf > 0.0 && t.muf.dir == TrendDir::Steady {
            let at = ladder().filter(|b| b.center_mhz() as f32 <= muf).last();
            let next = ladder().find(|b| b.center_mhz() as f32 > muf);
            match (at, next) {
                (Some(at), Some(nb)) => {
                    let gap = nb.center_mhz() as f32 - muf;
                    let close = gap <= 3.0;
                    out.push(Insight {
                        kind: InsightKind::BandHeadroom,
                        level: if close {
                            InsightLevel::Good
                        } else {
                            InsightLevel::Info
                        },
                        plain: if close {
                            format!(
                                "{} is your top open band — and {} is on the edge of opening; check it shortly",
                                at.label(),
                                nb.label()
                            )
                        } else {
                            format!(
                                "{} is your top open band right now; {} needs the bands to lift before it opens",
                                at.label(),
                                nb.label()
                            )
                        },
                        technical: format!(
                            "controlling MUF {:.1} MHz; next band {} ({:.1} MHz) is {:.1} MHz above the ceiling",
                            muf,
                            nb.label(),
                            nb.center_mhz(),
                            gap
                        ),
                        band: Some(if close { nb.label() } else { at.label() }.to_string()),
                    });
                }
                (Some(at), None) => {
                    out.push(Insight {
                        kind: InsightKind::BandHeadroom,
                        level: InsightLevel::Good,
                        plain: format!(
                            "The bands are open all the way up to {} — take your pick up high",
                            at.label()
                        ),
                        technical: format!(
                            "controlling MUF {muf:.1} MHz (above the {} ceiling)",
                            at.label()
                        ),
                        band: Some(at.label().to_string()),
                    });
                }
                _ => {}
            }
        }
    }

    // 4. Solar flux level (+ trend suffix when known).
    let sfi_dir = trend.map(|t| t.sfi.dir).unwrap_or(TrendDir::Steady);
    let flux = if wx.sfi >= 150.0 {
        Some((
            InsightLevel::Good,
            format!(
                "SFI {:.0}{} — 10m/12m open for DX",
                wx.sfi,
                dir_suffix(sfi_dir)
            ),
        ))
    } else if wx.sfi >= 100.0 {
        Some((
            InsightLevel::Info,
            format!(
                "SFI {:.0}{} — solid 20–15m, upper bands marginal",
                wx.sfi,
                dir_suffix(sfi_dir)
            ),
        ))
    } else if wx.sfi < 80.0 {
        Some((
            InsightLevel::Caution,
            format!(
                "Low SFI {:.0}{} — high bands weak, favour 40/30/20m",
                wx.sfi,
                dir_suffix(sfi_dir)
            ),
        ))
    } else {
        None
    };
    if let Some((level, plain)) = flux {
        out.push(Insight {
            kind: InsightKind::SolarFlux,
            level,
            plain,
            technical: format!(
                "10.7 cm flux {:.0}{}",
                wx.sfi,
                trend
                    .map(|t| per_hour(t.sfi.delta_per_hr))
                    .unwrap_or_default()
            ),
            band: None,
        });
    }

    // 5. Greyline (operator terminator crossing).
    if let Some(me) = me {
        let elev = solar_elevation_deg(me.0, me.1, now);
        if elev.abs() < 6.0 {
            out.push(Insight {
                kind: InsightKind::Greyline,
                level: InsightLevel::Good,
                plain: "Greyline now — 80/40m long-path enhancement for ~30–60 min".to_string(),
                technical: match format!("{:.0}", elev.abs()).as_str() {
                    "0" => "sun on your horizon".to_string(),
                    deg if elev > 0.0 => format!("sun {deg}° above your horizon"),
                    deg => format!("sun {deg}° below your horizon"),
                },
                band: Some("40m".to_string()),
            });
        }
    }

    // 6. 6 m Es watch — suppressed if a live 6 m opening already exists (it's its own
    // card / the advisor already lit it).
    let six_open = openings.iter().any(|o| o.band == "6m");
    let lat = me.map(|p| p.0);
    if is_es_season(now, lat) && !six_open {
        let season = if lat.is_some_and(|l| l < 0.0) {
            "southern Es season, November to February"
        } else {
            "northern Es season, May to August"
        };
        out.push(Insight {
            kind: InsightKind::EsWatch,
            level: InsightLevel::Info,
            plain: "6m: watch 50.313 for sudden DX (sporadic-E season)".to_string(),
            // One hop's reach, as a km span the UI writes in the operator's units.
            technical: format!(
                "{season}; openings can last only minutes, {} in one hop",
                km_range_token(500.0, 2500.0)
            ),
            band: Some("6m".to_string()),
        });
    }

    // 7. Opening momentum — a FRESH opening is a "go now" moment the static openings card
    // doesn't convey. Newest strong opening only (avoid feed spam); two-way status folded in.
    // Any other young opening is said to be open, never to be building: nothing here measures that.
    // With no station an opening has no bearing either, and no line.
    if let Some(o) = openings
        .iter()
        .filter(|o| o.stations > 0 && (o.is_new || o.onset_secs < 600))
        .max_by(|a, b| {
            a.confidence_score
                .partial_cmp(&b.confidence_score)
                .unwrap_or(std::cmp::Ordering::Equal)
                // Deterministic final tiebreak — which of two tied openings gets
                // THE "go now" alert must not re-roll each poll. Through the
                // Band enum's Ord (higher band wins): the field is a String
                // LABEL, and comparing labels ranks "6m" over "15m" by the
                // accident of the first digit.
                .then_with(|| Band::from_label(&a.band).cmp(&Band::from_label(&b.band)))
        })
    {
        let two_way = o.reciprocal_pairs > 0;
        // What Nexus holds now, not what happened: a band change clears the operator's own decodes,
        // so an opening that was two-way minutes ago can stand here with no pair.
        let counts = format!(
            "{}, {}",
            active(o.stations),
            match o.reciprocal_pairs {
                0 => "no two-way reports with you right now".to_string(),
                n => format!("{} both ways with you", said(n)),
            }
        );
        // The tracker's start is when Nexus first took the band as open, so the time since is the
        // least it can have been. (Under a minute and not new it is no start at all: the app hands
        // over no such band.)
        // An opening is new for ten minutes, so that every window is told of it; "just" is its first.
        let (plain, technical) = if o.is_new && o.onset_secs < 60 {
            (
                format!(
                    "{} just opened toward your {} — jump on it now{}",
                    o.band,
                    o.octant,
                    if two_way {
                        "; stations there can hear you back"
                    } else {
                        ""
                    }
                ),
                counts,
            )
        } else {
            (
                format!("{} to your {} is open — {counts}", o.band, o.octant),
                match o.onset_secs / 60 {
                    m if m < 1 => "how long it has been open is not known".to_string(),
                    1 => "open for at least 1 minute".to_string(),
                    m => format!("open for at least {m} minutes"),
                },
            )
        };
        out.push(Insight {
            kind: InsightKind::OpeningMomentum,
            level: InsightLevel::Good,
            plain,
            technical,
            band: Some(o.band.clone()),
        });
    }

    // 8. Reciprocity — warn when an ESTABLISHED opening has no two-way report now (it may have
    // had some, see 7): change something, don't keep calling into a dead path. A fresh
    // opening is covered by 7 above; a two-way opening needs no warning.
    if let Some(o) = openings
        .iter()
        .filter(|o| !o.is_new && o.onset_secs >= 600 && o.stations > 0 && o.reciprocal_pairs == 0)
        .max_by_key(|o| o.stations)
    {
        out.push(Insight {
            kind: InsightKind::Reciprocity,
            level: InsightLevel::Caution,
            plain: format!(
                "{} to your {} is open, but Nexus has no two-way reports with you right now. Try more power or another band.",
                o.band, o.octant
            ),
            technical: active(o.stations),
            band: Some(o.band.clone()),
        });
    }

    // Rank most-prominent first, cap the feed.
    out.sort_by_key(|i| i.level.rank());
    out.truncate(6);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::space_wx::{ScalarTrend, WxTrend};

    const NOW: i64 = 1_700_000_000; // Nov — not Es season

    fn wx(sfi: f32, kp: f32, xray: f32) -> SpaceWx {
        SpaceWx {
            sfi,
            ssn: None,
            kp,
            a_index: 8.0,
            xray_long: xray,
        }
    }

    /// The flare line's ceiling is the GOES formula, and it says so: the map's chip and the toast
    /// quote NOAA's own D-RAP grid when it is current, so an unlabelled number here could
    /// contradict them silently.
    #[test]
    fn the_flare_line_says_its_ceiling_is_estimated_from_goes() {
        let flare = generate_insights(NOW, &wx(150.0, 2.0, 5e-5), None, &[], &[], None, None)
            .into_iter()
            .find(|i| i.kind == InsightKind::Flare)
            .expect("an M5 raises the flare line");
        assert!(
            flare.plain.contains("estimated from GOES"),
            "{}",
            flare.plain
        );
        assert!(
            flare
                .plain
                .contains(&format!("~{:.0} MHz", flare_haf_mhz(5e-5))),
            "{}",
            flare.plain
        );
    }

    /// A cached snapshot (served at any age) carrying a Kp 6 and an X1 flux stamped two hours
    /// ago raises no storm or flare line and no banner: the station's lines run on the numbers
    /// that may speak for now ([`SpaceWx::speaking_now`]). The same readings fresh raise both.
    #[test]
    fn a_cached_hours_old_storm_and_flare_raise_nothing() {
        use crate::model::SpaceWxStamps;
        let storm = wx(150.0, 6.0, 1e-4);
        let stamped = |age: i64| SpaceWxStamps {
            sfi_at: Some(NOW - 3600),
            kp_at: Some(NOW - age),
            xray_at: Some(NOW - age),
            a_day: None,
        };
        let lines = |age: i64| {
            let now_wx = storm.speaking_now(&stamped(age), NOW);
            let kinds: Vec<InsightKind> =
                generate_insights(NOW, &now_wx, None, &[], &[], Some((43.0, -89.0)), None)
                    .into_iter()
                    .map(|i| i.kind)
                    .collect();
            let banners = crate::advisor::PropAdvisor::new("K1ABC", "EN53").banners(&now_wx);
            (kinds, banners)
        };
        let (kinds, banners) = lines(2 * 3600);
        assert!(!kinds.contains(&InsightKind::Geomagnetic), "{kinds:?}");
        assert!(!kinds.contains(&InsightKind::Flare), "{kinds:?}");
        assert!(banners.is_empty(), "{banners:?}");
        let (kinds, banners) = lines(60);
        assert!(kinds.contains(&InsightKind::Geomagnetic), "{kinds:?}");
        assert!(kinds.contains(&InsightKind::Flare), "{kinds:?}");
        assert_eq!(banners.len(), 2, "{banners:?}");
        // A reader of the cached snapshot that keeps its built lines drops exactly those two once
        // their readings are old, and keeps the rest.
        let built = generate_insights(NOW, &storm, None, &[], &[], Some((43.0, -89.0)), None);
        let kept = |age: i64| -> Vec<InsightKind> {
            built
                .iter()
                .filter(|i| insight_speaks_now(i, &stamped(age), NOW))
                .map(|i| i.kind)
                .collect()
        };
        let all: Vec<InsightKind> = built.iter().map(|i| i.kind).collect();
        assert_eq!(kept(60), all);
        let old = kept(2 * 3600);
        assert!(!old.contains(&InsightKind::Geomagnetic) && !old.contains(&InsightKind::Flare));
        assert_eq!(
            old.len(),
            all.iter()
                .filter(|k| !matches!(k, InsightKind::Geomagnetic | InsightKind::Flare))
                .count()
        );
    }

    fn rising_muf(now_mhz: f32, per_hr: f32) -> WxTrend {
        WxTrend {
            muf: ScalarTrend {
                now: now_mhz,
                start: now_mhz - per_hr * 3.0,
                delta_per_hr: per_hr,
                dir: TrendDir::Rising,
            },
            window_secs: 3 * 3600,
            samples: 3,
            ..Default::default()
        }
    }

    #[test]
    fn muf_building_names_the_next_band() {
        // MUF at 25 MHz rising → 12m (24.9) at the ceiling, 10m (28.5) may follow.
        let t = rising_muf(25.0, 3.0);
        let ins = generate_insights(NOW, &wx(150.0, 2.0, 1e-7), Some(&t), &[], &[], None, None);
        let muf = ins
            .iter()
            .find(|i| i.kind == InsightKind::MufTrend)
            .unwrap();
        assert_eq!(muf.level, InsightLevel::Good);
        assert_eq!(muf.band.as_deref(), Some("10m"));
        assert!(muf.plain.contains("building") && muf.plain.contains("10m may follow"));
        assert!(!muf.technical.is_empty());
    }

    #[test]
    fn muf_building_to_6m_is_the_north_star() {
        // MUF ~29 MHz rising → 10m at ceiling, 6m may follow (the magic-band moment).
        let t = rising_muf(29.0, 2.0);
        let ins = generate_insights(NOW, &wx(190.0, 1.0, 1e-7), Some(&t), &[], &[], None, None);
        let muf = ins
            .iter()
            .find(|i| i.kind == InsightKind::MufTrend)
            .unwrap();
        assert_eq!(muf.band.as_deref(), Some("6m"));
    }

    #[test]
    fn m_and_x_flares_map_to_r_scale() {
        let m = generate_insights(NOW, &wx(140.0, 2.0, 2e-5), None, &[], &[], None, None);
        let mf = m.iter().find(|i| i.kind == InsightKind::Flare).unwrap();
        assert_eq!(mf.level, InsightLevel::Caution); // R1
        assert!(mf.plain.contains("R1"));
        let x = generate_insights(NOW, &wx(140.0, 2.0, 2e-4), None, &[], &[], None, None);
        let xf = x.iter().find(|i| i.kind == InsightKind::Flare).unwrap();
        assert_eq!(xf.level, InsightLevel::Alert); // R3
        assert!(xf.plain.contains("R3"));
    }

    #[test]
    fn storm_kp_raises_an_alert() {
        let ins = generate_insights(NOW, &wx(140.0, 6.0, 1e-7), None, &[], &[], None, None);
        let g = ins
            .iter()
            .find(|i| i.kind == InsightKind::Geomagnetic)
            .unwrap();
        assert_eq!(g.level, InsightLevel::Alert);
        assert!(g.plain.contains("aurora"));
    }

    #[test]
    fn es_watch_suppressed_when_6m_already_open() {
        const JUNE: i64 = 1_687_000_000; // Es season
        let none = generate_insights(JUNE, &wx(120.0, 2.0, 1e-7), None, &[], &[], None, None);
        assert!(none.iter().any(|i| i.kind == InsightKind::EsWatch));
        let open = OpeningView {
            band: "6m".to_string(),
            mode: "Es".to_string(),
            octant: "W".to_string(),
            bearing_deg: 270.0,
            max_km: 1500.0,
            typical_km: 1500.0,
            opened_utc: None,
            standing: None,
            probability: 0.8,
            stations: 9,
            confidence: "likely".to_string(),
            confidence_score: 0.8,
            reciprocal_pairs: 3,
            anomaly_z: 4.0,
            onset_secs: 0,
            is_new: false,
            note: String::new(),
        };
        let suppressed =
            generate_insights(JUNE, &wx(120.0, 2.0, 1e-7), None, &[], &[open], None, None);
        assert!(!suppressed.iter().any(|i| i.kind == InsightKind::EsWatch));
    }

    #[test]
    fn es_watch_gives_one_hops_reach_as_a_km_token() {
        // "500–2500 km" was written here, so the watch read in kilometres on an Imperial screen.
        // The span crosses as a `{km:LO-HI}` token the UI writes in the operator's units.
        const JUNE: i64 = 1_687_000_000; // Es season
        let ins = generate_insights(JUNE, &wx(120.0, 2.0, 1e-7), None, &[], &[], None, None);
        let es = ins.iter().find(|i| i.kind == InsightKind::EsWatch).unwrap();
        assert_eq!(
            es.technical,
            "northern Es season, May to August; openings can last only minutes, {km:500-2500} in one hop"
        );
    }

    #[test]
    fn es_watch_follows_the_stations_own_summer() {
        const JUNE: i64 = 1_782_043_200; // 2026-06-21 12:00 UTC
        const DECEMBER: i64 = 1_797_854_400; // 2026-12-21 12:00 UTC
        let watch = |me: Option<(f64, f64)>, now: i64| {
            generate_insights(now, &wx(120.0, 2.0, 1e-7), None, &[], &[], me, None)
                .into_iter()
                .find(|i| i.kind == InsightKind::EsWatch)
                .map(|i| i.technical)
        };
        let south = Some((-41.5, 175.0)); // RE78
        assert_eq!(
            watch(south, DECEMBER).as_deref(),
            Some("southern Es season, November to February; openings can last only minutes, {km:500-2500} in one hop")
        );
        assert_eq!(watch(south, JUNE), None);
        for me in [Some((42.5, -89.0)), None] {
            assert_eq!(watch(me, DECEMBER), None);
            assert_eq!(
                watch(me, JUNE).as_deref(),
                Some(
                    "northern Es season, May to August; openings can last only minutes, {km:500-2500} in one hop"
                )
            );
        }
    }

    #[test]
    fn ranking_orders_alert_before_info() {
        // An X-flare (Alert) + benign SFI 120 (Info) — the alert must come first, and
        // both plain + technical are always populated.
        let ins = generate_insights(NOW, &wx(120.0, 2.0, 2e-4), None, &[], &[], None, None);
        assert!(ins.len() >= 2);
        assert_eq!(ins[0].level, InsightLevel::Alert);
        assert!(ins
            .iter()
            .all(|i| !i.plain.is_empty() && !i.technical.is_empty()));
    }

    fn steady_muf(now_mhz: f32) -> WxTrend {
        WxTrend {
            muf: ScalarTrend {
                now: now_mhz,
                start: now_mhz,
                delta_per_hr: 0.0,
                dir: TrendDir::Steady,
            },
            window_secs: 3 * 3600,
            samples: 3,
            ..Default::default()
        }
    }

    fn opening(
        band: &str,
        stations: u32,
        reciprocal_pairs: u32,
        onset_secs: i64,
        is_new: bool,
    ) -> OpeningView {
        OpeningView {
            band: band.to_string(),
            mode: "F2".to_string(),
            octant: "NE".to_string(),
            bearing_deg: 45.0,
            max_km: 8000.0,
            typical_km: 8000.0,
            opened_utc: None,
            standing: None,
            probability: 0.7,
            stations,
            confidence: "likely".to_string(),
            confidence_score: 0.7,
            reciprocal_pairs,
            anomaly_z: 3.0,
            onset_secs,
            is_new,
            note: String::new(),
        }
    }

    #[test]
    fn band_headroom_flags_the_next_band_to_open() {
        // Steady MUF 16 MHz → 20m is the ceiling; 17m (~18 MHz) is ~2 MHz off = on the edge.
        let t = steady_muf(16.0);
        let ins = generate_insights(NOW, &wx(120.0, 2.0, 1e-7), Some(&t), &[], &[], None, None);
        let h = ins
            .iter()
            .find(|i| i.kind == InsightKind::BandHeadroom)
            .expect("headroom insight on a steady MUF");
        assert_eq!(h.band.as_deref(), Some("17m"));
        assert!(h.plain.contains("20m") && h.plain.contains("17m"));
        assert!(!h.plain.is_empty() && !h.technical.is_empty());
    }

    #[test]
    fn fresh_opening_emits_go_now_momentum() {
        let o = opening("10m", 5, 2, 30, true);
        let ins = generate_insights(NOW, &wx(150.0, 2.0, 1e-7), None, &[], &[o], None, None);
        let m = ins
            .iter()
            .find(|i| i.kind == InsightKind::OpeningMomentum)
            .expect("momentum insight for a fresh opening");
        assert_eq!(m.level, InsightLevel::Good);
        assert!(m.plain.contains("just opened") && m.plain.contains("10m"));
        // A fresh two-way opening isn't a one-way warning.
        assert!(!ins.iter().any(|i| i.kind == InsightKind::Reciprocity));
    }

    /// The sentence and the small line of one young opening; the detector's score, however large,
    /// changes neither.
    fn momentum(mut o: OpeningView) -> (String, String) {
        let mut line = |z: f32| {
            o.anomaly_z = z;
            generate_insights(
                NOW,
                &wx(120.0, 2.0, 1e-7),
                None,
                &[],
                std::slice::from_ref(&o),
                None,
                None,
            )
            .into_iter()
            .find(|i| i.kind == InsightKind::OpeningMomentum)
            .map(|i| (i.plain, i.technical))
            .expect("a line for a young opening")
        };
        let calm = line(0.0);
        assert_eq!(line(72716.0), calm);
        calm
    }

    #[test]
    fn a_young_opening_is_open_and_the_small_line_says_since_when() {
        let (plain, small) = momentum(opening("20m", 2107, 62, 0, false));
        assert_eq!(
            plain,
            "20m to your NE is open — about 2100 stations active, 62 both ways with you"
        );
        assert_eq!(small, "how long it has been open is not known");
        let small = |secs| momentum(opening("20m", 40, 3, secs, false)).1;
        // A clock set back gives a start in the future.
        for secs in [-120, 30, 59] {
            assert_eq!(small(secs), "how long it has been open is not known");
        }
        assert_eq!(small(60), "open for at least 1 minute");
        assert_eq!(small(599), "open for at least 9 minutes");
    }

    #[test]
    fn a_new_opening_puts_its_counts_in_the_small_line() {
        assert_eq!(
            momentum(opening("20m", 1, 0, 0, true)),
            (
                "20m just opened toward your NE — jump on it now".to_string(),
                "1 station active, no two-way reports with you right now".to_string()
            )
        );
        assert_eq!(
            momentum(opening("20m", 40, 3, 0, true)),
            (
                "20m just opened toward your NE — jump on it now; stations there can hear you back"
                    .to_string(),
                "40 stations active, 3 both ways with you".to_string()
            )
        );
    }

    #[test]
    fn the_grey_line_says_which_side_of_the_horizon_the_sun_is_on() {
        const DAY: i64 = 1_687_000_000;
        let said_at = |deg: f64| {
            let now = (DAY..DAY + 86_400)
                .step_by(60)
                .find(|&t| (solar_elevation_deg(42.5, -89.0, t) - deg).abs() < 0.3)
                .expect("the sun passes each of these twice a day");
            generate_insights(
                now,
                &wx(120.0, 2.0, 1e-7),
                None,
                &[],
                &[],
                Some((42.5, -89.0)),
                None,
            )
            .into_iter()
            .find(|i| i.kind == InsightKind::Greyline)
            .expect("a grey line")
            .technical
        };
        assert_eq!(said_at(3.0), "sun 3° above your horizon");
        assert_eq!(said_at(0.0), "sun on your horizon");
        assert_eq!(said_at(-3.0), "sun 3° below your horizon");
    }

    #[test]
    fn the_flare_lines_do_not_repeat_or_contradict_each_other() {
        let flare = generate_insights(NOW, &wx(150.0, 2.0, 5e-5), None, &[], &[], None, None)
            .into_iter()
            .find(|i| i.kind == InsightKind::Flare)
            .expect("an M5 raises the flare line");
        assert!(flare.plain.contains(" degraded, "), "{}", flare.plain);
        assert_eq!(
            flare.technical,
            "X-ray class M5.0; degraded most where the sun is overhead, less where it is lower"
        );
    }

    /// Every line this module can write, in ham words: none of the detector's or the model's own.
    #[test]
    fn no_line_uses_the_programs_inner_words() {
        const JUNE: i64 = 1_687_000_000; // Es season
        let me = Some((42.5, -89.0));
        let moving = |dir, per_hr| {
            let t = |now: f32| ScalarTrend {
                now,
                start: now - per_hr,
                delta_per_hr: per_hr,
                dir,
            };
            WxTrend {
                sfi: t(120.0),
                kp: t(4.0),
                muf: t(21.0),
                ..Default::default()
            }
        };
        let trends = [
            moving(TrendDir::Rising, 2.0),
            moving(TrendDir::Falling, -2.0),
            moving(TrendDir::Steady, 0.0),
            moving(TrendDir::Steady, -0.01),
        ];
        let openings = [
            vec![opening("20m", 2107, 62, 0, false)],
            vec![opening("20m", 5, 0, 0, true)],
            vec![opening("20m", 5, 1, 300, false)],
            vec![opening("20m", 6, 0, 1800, false)],
        ];
        let mut kinds = std::collections::HashSet::new();
        // The sun three degrees up, on the horizon and three down: each has its own words.
        let sun_at = |deg: f64| {
            (JUNE..JUNE + 86_400)
                .step_by(60)
                .find(|&t| (solar_elevation_deg(42.5, -89.0, t) - deg).abs() < 0.3)
                .expect("the sun passes each of these twice a day")
        };
        for now in [JUNE, sun_at(3.0), sun_at(0.0), sun_at(-3.0), NOW] {
            for (kp, xray) in [(2.0, 1e-7), (4.0, 5e-5), (6.0, 2e-3)] {
                for t in &trends {
                    for o in &openings {
                        for i in
                            generate_insights(now, &wx(120.0, kp, xray), Some(t), &[], o, me, None)
                        {
                            for line in [&i.plain, &i.technical] {
                                for inner in [
                                    "onset",
                                    "anomaly",
                                    " z ",
                                    "reciprocal",
                                    "Δ",
                                    "cos(",
                                    "χ",
                                    "declination",
                                    "terminator",
                                    "subsolar",
                                    "boreal",
                                    "austral",
                                    "window",
                                    " 0 s",
                                    "+0.0",
                                    "-0.0",
                                    "HAF",
                                    "absorbed",
                                    "usual",
                                    "2 hours",
                                ] {
                                    assert!(!line.contains(inner), "{inner:?} in {line:?}");
                                }
                            }
                            kinds.insert(format!("{:?}", i.kind));
                        }
                    }
                }
            }
        }
        // Control: the sweep really drew every line except the solar wind's (measured names only).
        assert_eq!(kinds.len(), 9, "{kinds:?}");
    }

    #[test]
    fn counts_and_flare_classes_read_as_they_are_said() {
        let said_as = [
            (0, "0"),
            (99, "99"),
            (120, "120"),
            (347, "about 350"),
            (996, "about 1000"),
            (2107, "about 2100"),
        ];
        for (n, words) in said_as {
            assert_eq!(said(n), words);
        }
        for (flux, class) in [
            (1e-5, "M1.0"),
            (5e-5, "M5.0"),
            (9.97e-5, "M9.9"),
            (1e-4, "X1.0"),
            (1.2e-3, "X12.0"),
        ] {
            assert_eq!(flare_class(&wx(120.0, 2.0, flux)), class);
        }
        assert_eq!(per_hour(0.04), "");
        assert_eq!(per_hour(-0.04), "");
        assert_eq!(per_hour(-1.5), ", down 1.5 an hour");
    }

    #[test]
    fn established_one_way_opening_warns() {
        let o = opening("20m", 6, 0, 1800, false);
        let ins = generate_insights(NOW, &wx(150.0, 2.0, 1e-7), None, &[], &[o], None, None);
        let r = ins
            .iter()
            .find(|i| i.kind == InsightKind::Reciprocity)
            .expect("one-way warning for an established no-reciprocal opening");
        assert_eq!(r.level, InsightLevel::Caution);
        assert_eq!(
            r.plain,
            "20m to your NE is open, but Nexus has no two-way reports with you right now. Try more power or another band."
        );
        assert_eq!(r.technical, "6 stations active");
        // An established (not fresh) opening isn't a "go now" momentum line.
        assert!(!ins.iter().any(|i| i.kind == InsightKind::OpeningMomentum));
    }

    /// Both opening lines: a two-way opening gets no one-way warning at any age, and an opening the
    /// tracker still holds after its reports are gone (no station, so no bearing) gets no line.
    #[test]
    fn a_two_way_opening_gets_no_warning_and_an_empty_one_no_line() {
        let lines = |stations, pairs, secs, new| -> Vec<InsightKind> {
            let o = opening("20m", stations, pairs, secs, new);
            generate_insights(NOW, &wx(120.0, 2.0, 1e-7), None, &[], &[o], None, None)
                .into_iter()
                .map(|i| i.kind)
                .filter(|k| matches!(k, InsightKind::OpeningMomentum | InsightKind::Reciprocity))
                .collect()
        };
        for (secs, new) in [(0, true), (300, false), (600, false), (1800, false)] {
            assert_eq!(lines(0, 0, secs, new), [], "empty, {secs} s");
        }
        for pairs in [1, 5] {
            assert_eq!(lines(6, pairs, 599, false), [InsightKind::OpeningMomentum]);
            assert_eq!(lines(6, pairs, 600, false), [], "{pairs} both ways");
        }
        // Control: the same opening without them is warned about.
        assert_eq!(lines(6, 0, 600, false), [InsightKind::Reciprocity]);
    }

    #[test]
    fn southward_bz_warns_polar_paths_and_calm_wind_is_quiet() {
        let sw = crate::solar_wind::SolarWind {
            bz_nt: -12.0,
            bt_nt: Some(14.0),
            speed_kms: Some(650.0),
            density: Some(6.0),
            time_unix: NOW,
        };
        let ins = generate_insights(NOW, &wx(150.0, 2.0, 1e-7), None, &[], &[], None, Some(&sw));
        let s = ins
            .iter()
            .find(|i| i.kind == InsightKind::SolarWind)
            .expect("solar-wind warning on a strongly southward Bz");
        assert_eq!(s.level, InsightLevel::Alert); // Bz <= -10 nT
        assert!(s.plain.contains("stormy") && !s.technical.is_empty());

        // Northward Bz + slow wind = quiet → no solar-wind line.
        let calm = crate::solar_wind::SolarWind {
            bz_nt: 2.0,
            bt_nt: Some(5.0),
            speed_kms: Some(380.0),
            density: Some(4.0),
            time_unix: NOW,
        };
        let none = generate_insights(
            NOW,
            &wx(150.0, 2.0, 1e-7),
            None,
            &[],
            &[],
            None,
            Some(&calm),
        );
        assert!(!none.iter().any(|i| i.kind == InsightKind::SolarWind));
    }

    /// A solar-wind sample from the magnetometer alone — the plasma product down — with `bz` at
    /// `tag`, built by the parser the live feed uses, so the test sees what the station sees.
    fn wind_without_plasma(tag: &str, bz: f64) -> crate::solar_wind::SolarWind {
        crate::solar_wind::assemble(
            &serde_json::json!([{"time_tag": tag, "active": true, "bz_gsm": bz, "bt": 14.0}]),
            &serde_json::Value::Null,
        )
        .expect("a dated magnetometer reading is a sample")
    }

    /// NOW (1_700_000_000) is 22:13:20 UTC on 14 Nov 2023; this reading is a minute before it.
    const A_MINUTE_AGO: &str = "2023-11-14T22:12:20";

    #[test]
    fn a_southward_bz_with_the_plasma_feed_down_never_reports_a_wind_of_zero() {
        let sw = wind_without_plasma(A_MINUTE_AGO, -12.0);
        let ins = generate_insights(NOW, &wx(150.0, 2.0, 1e-7), None, &[], &[], None, Some(&sw));
        let s = ins
            .iter()
            .find(|i| i.kind == InsightKind::SolarWind)
            .expect("control: a strongly southward Bz still warns");
        assert!(
            !s.technical.contains(" 0 km/s"),
            "the technical line reported a solar wind of zero: {}",
            s.technical
        );
        assert!(
            !s.technical.contains("km/s"),
            "no speed is known, so none may be printed: {}",
            s.technical
        );
    }

    #[test]
    fn a_southward_bz_without_a_total_field_never_reports_bt_zero() {
        // A magnetometer reading with Bz and no Bt field, the plasma feed down as well.
        let sw = crate::solar_wind::assemble(
            &serde_json::json!([{"time_tag": A_MINUTE_AGO, "active": true, "bz_gsm": -12.0}]),
            &serde_json::Value::Null,
        )
        .expect("a dated magnetometer reading is a sample");
        let ins = generate_insights(NOW, &wx(150.0, 2.0, 1e-7), None, &[], &[], None, Some(&sw));
        let s = ins
            .iter()
            .find(|i| i.kind == InsightKind::SolarWind)
            .expect("control: a strongly southward Bz still warns");
        assert!(
            !s.technical.contains("Bt 0.0"),
            "the technical line reported a total field of zero: {}",
            s.technical
        );
        assert!(
            s.technical.contains("Bz -12.0 nT south"),
            "control: the line still names the field it knows: {}",
            s.technical
        );
    }

    /// The solar-wind lines LEAD Kp by an hour or two, which a reading from two hours ago cannot do:
    /// it is history, and presenting it as "turned stormy" is the stale value this feed must not show.
    #[test]
    fn a_solar_wind_reading_older_than_half_an_hour_warns_nothing() {
        let old = wind_without_plasma("2023-11-14T20:13:20", -12.0); // two hours before NOW
        let ins = generate_insights(NOW, &wx(150.0, 2.0, 1e-7), None, &[], &[], None, Some(&old));
        assert!(
            !ins.iter().any(|i| i.kind == InsightKind::SolarWind),
            "a two-hour-old reading was presented as a leading indicator"
        );
        // Control: the same field, a minute old, does warn.
        let fresh = wind_without_plasma(A_MINUTE_AGO, -12.0);
        let ins = generate_insights(
            NOW,
            &wx(150.0, 2.0, 1e-7),
            None,
            &[],
            &[],
            None,
            Some(&fresh),
        );
        assert!(ins.iter().any(|i| i.kind == InsightKind::SolarWind));
    }
}
