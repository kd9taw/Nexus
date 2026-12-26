//! The adaptive PropAdvisor — data-driven, plain-language "what's open now /
//! point here", with **no VOACAP expertise required**.
//!
//! Core move (from the research): replace prediction with *observed-reception
//! inference*. A decoded spot **proves** a path is open; space weather only
//! gates/contextualizes the observed score. Output counts **people, not
//! physics** ("12 EU stations hear you"), names a compass+region, and states an
//! honest confidence word.

use std::collections::HashMap;
use std::collections::HashSet;

use serde::Serialize;

use crate::geo::{bearing_deg, compass_octant, maidenhead_to_latlon};
use crate::likelihood::{is_es_season, Workability};
use crate::model::{ActivityTier, Band, Confidence, PathSpot, Region, Side, SpaceWx};
use crate::predict::{self, ModeledNow};
use crate::space_wx::sfi_closed_reason;

/// The strongest region on a band, with a compass heading from the operator.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionReport {
    pub region: String,
    pub octant: String,
    pub bearing_deg: f32,
    pub stations: u32,
    /// Both directions observed (they hear me AND I hear them).
    pub bidirectional: bool,
}

/// One region's best band right now — the INVERSE of `BandReport.best_region` (keyed on
/// REGION, naming the strongest band TO it). Operator-anchored: built ONLY from the
/// operator's own hear_me/i_hear paths, never the far↔far census, so it can't be lit by a
/// single superstation (the "always 10m" anchoring bug). Drives the best-band recommender.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionBest {
    pub region: String,
    pub octant: String,
    pub bearing_deg: f32,
    /// Best band TO this region now (most anchored stations, tiebroken by band score).
    pub band: String,
    pub tier: ActivityTier,
    /// Empty (and not sent) when the advisor ran without the model.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub modeled: String,
    pub stations: u32,
    pub bidirectional: bool,
    pub score: f32,
}

/// One (region, band) cell of the operator-anchored activity matrix.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionBandCell {
    pub region: String,
    pub band: String,
    /// Distinct anchored far stations (hear_me ∪ i_hear) on this band to this region.
    pub stations: u32,
    pub hear_me: u32,
    pub i_hear: u32,
}

/// The best-band-per-region recommender + the full (region, band) matrix, from one pass.
#[derive(Debug, Clone, Default)]
pub struct RegionBandResult {
    pub best_to_region: Vec<RegionBest>,
    pub cells: Vec<RegionBandCell>,
}

/// One band's nowcast for the band ladder.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BandReport {
    pub band: String,
    pub tier: ActivityTier,
    pub score: f32,
    pub n_hear_me: u32,
    pub n_i_hear: u32,
    pub best_region: Option<RegionReport>,
    pub confidence: Confidence,
    /// One-clause plain-language reason ("12 stations", "solar flux too low").
    pub reason: String,
    /// MODELED openness from physics (MUF vs band freq + absorption/aurora/greyline),
    /// INDEPENDENT of observed spots: "Open" | "Marginal" | "Closed". This is what
    /// keeps a wide-open-but-unheard band from reading "quiet/dead" — the UI shows it
    /// alongside `tier` (observed), so quiet means "open per model, no spots heard".
    /// Empty, and not sent, when there is no model to ask ([`PropAdvisor::without_model`]).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub modeled: String,
    /// One-clause reason for the modeled state ("open per model" / "below MUF").
    #[serde(skip_serializing_if = "String::is_empty")]
    pub modeled_reason: String,
    /// The distinct stations heard on the band in the window: the evidence the score rests on,
    /// kept so a served advisory can be told again with no model ([`PropAdvisor::forget_model`]).
    #[serde(skip)]
    pub observed: u32,
}

/// The full advisory the UI renders.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PropAdvisory {
    /// One prescriptive sentence: the single best action right now.
    pub headline: String,
    /// Bands ranked best-first.
    pub bands: Vec<BandReport>,
    /// Top-level alerts (deteriorating conditions, flare, etc.).
    pub banners: Vec<String>,
}

/// Advisor tuning (the expert knobs behind the gradient model).
pub struct AdvisorConfig {
    /// Sliding observation window (seconds).
    pub window_secs: i64,
    /// Saturation constant for observed→[0,1] (stations for ~63%).
    pub saturate_k: f32,
    /// Ceiling on the physics prior's contribution to a *silent* band's score.
    /// Kept below the Moderate tier threshold (0.25) so a spotless-but-eligible
    /// band reads as a gradient (Quiet) — never Active/Moderate on physics alone,
    /// and never outranking an actually-observed band.
    pub prior_cap: f32,
    /// Unique-station count at which observation is fully trusted (the blend
    /// weight `w` reaches 1). Below it, the physics prior fills in.
    pub obs_full: f32,
}

impl Default for AdvisorConfig {
    fn default() -> Self {
        Self {
            window_secs: 900,
            saturate_k: 6.0,
            prior_cap: 0.2,
            obs_full: 4.0,
        }
    }
}

/// VHF modeled openness ([`crate::likelihood::PathModel`] is HF-only): a season +
/// geomagnetic heuristic. Kept at/below the prior cap so it can never alone promote a
/// VHF band past Quiet — it just makes 6m/4m read "watch for Es" in season and
/// "closed" out of season, instead of a flat year-round Quiet. The UHF bands open by
/// tropo, which neither the season nor Kp predicts, so they read closed until heard.
fn vhf_modeled(band: Band, now: i64, wx: &SpaceWx, lat: Option<f64>) -> (Workability, f32) {
    if band.is_uhf() {
        (Workability::Closed, 0.02)
    } else if wx.kp >= 5.0 {
        (Workability::Marginal, 0.20) // auroral VHF
    } else if band.is_vhf() && is_es_season(now, lat) {
        (Workability::Marginal, 0.18) // Es season — watch
    } else {
        (Workability::Closed, 0.02)
    }
}

/// A band's reason when `observed` (> 0) stations were heard on it.
fn stations_heard(observed: usize) -> String {
    format!("{observed} station{}", if observed == 1 { "" } else { "s" })
}

/// Produces a [`PropAdvisory`] from a window of [`PathSpot`]s + space weather.
pub struct PropAdvisor {
    pub config: AdvisorConfig,
    me_call: String,
    me_grid: String,
    me_latlon: Option<(f64, f64)>,
    /// Whether the physics model may speak (see [`Self::without_model`]).
    model: bool,
}

impl PropAdvisor {
    pub fn new(me_call: &str, me_grid: &str) -> Self {
        Self {
            config: AdvisorConfig::default(),
            me_call: me_call.to_string(),
            me_grid: me_grid.to_string(),
            me_latlon: maidenhead_to_latlon(me_grid),
            model: true,
        }
    }

    /// An advisor that reports only what was heard: no modelled openness, no model reason and
    /// no model prior in the score. For space weather Nexus did not measure — the model's
    /// stand-in solar flux would otherwise call bands open or closed from a number nobody read.
    /// Each band's `modeled` is then empty, which the UI draws as "no model", never a word.
    pub fn without_model(mut self) -> Self {
        self.model = false;
        self
    }

    pub fn advise(&self, now: i64, spots: &[PathSpot], wx: &SpaceWx) -> PropAdvisory {
        let cutoff = now - self.config.window_secs;
        // Model-only band openness "right now" (zero spots needed) — the physics prior
        // for sparse bands. Computed once over a DX ring, then shared across bands.
        let modeled = self
            .me_latlon
            .filter(|_| self.model)
            .map(|me| predict::modeled_now(me, 9000.0, 8, now, wx));
        let mut reports: Vec<BandReport> = Band::ALL
            .iter()
            .map(|&b| self.band_report(b, now, cutoff, spots, wx, modeled.as_ref()))
            .collect();
        reports.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });

        let headline = self.headline(&reports, self.model);
        let banners = self.banners(wx);
        PropAdvisory {
            headline,
            bands: reports,
            banners,
        }
    }

    fn band_report(
        &self,
        band: Band,
        now: i64,
        cutoff: i64,
        spots: &[PathSpot],
        wx: &SpaceWx,
        modeled: Option<&ModeledNow>,
    ) -> BandReport {
        // Spots on this band, in window, involving the operator.
        let mut hear_me: HashSet<String> = HashSet::new(); // far calls who heard me
        let mut i_hear: HashSet<String> = HashSet::new(); // far calls I heard
                                                          // Per-region far-call sets, split by direction (for region scoring).
        let mut by_region: HashMap<Region, (HashSet<String>, HashSet<String>)> = HashMap::new();
        // Accumulate far-grid lat/lon per region for a mean bearing.
        let mut region_pts: HashMap<Region, (f64, f64, u32)> = HashMap::new();
        // Distinct stations active on the band — INCLUDING far↔far spots near the
        // operator (the regional census). Drives the "is the band alive" score so
        // a band reads open from activity around you, not only your own contacts.
        let mut activity: HashSet<String> = HashSet::new();
        // Distinct far↔far RECEIVER endpoints — the anti-superstation census.
        let mut neither_rx: HashSet<String> = HashSet::new();

        for s in spots {
            if s.band != band || s.time < cutoff {
                continue;
            }
            let side = s.side(&self.me_call);
            if side == Side::Neither {
                // Regional activity (stations near the operator working each other):
                // count both ends toward band liveness, but not toward the
                // operator-anchored hear_me/i_hear or the bearing (which are "where
                // do MY signals go").
                activity.insert(s.tx_call.to_uppercase());
                activity.insert(s.rx_call.to_uppercase());
                neither_rx.insert(s.rx_call.to_uppercase());
                continue;
            }
            let Some(far) = s.far_call(&self.me_call) else {
                continue;
            };
            let far = far.to_uppercase();
            match side {
                Side::HeardMe => {
                    hear_me.insert(far.clone());
                }
                Side::IHeard => {
                    i_hear.insert(far.clone());
                }
                Side::Neither => unreachable!(),
            }
            activity.insert(far.clone());
            if let Some(g) = s.far_grid(&self.me_call) {
                let region = Region::from_grid(g);
                let entry = by_region.entry(region).or_default();
                match side {
                    Side::HeardMe => entry.0.insert(far.clone()),
                    Side::IHeard => entry.1.insert(far.clone()),
                    Side::Neither => false,
                };
                if let Some((lat, lon)) = maidenhead_to_latlon(g) {
                    let p = region_pts.entry(region).or_insert((0.0, 0.0, 0));
                    p.0 += lat;
                    p.1 += lon;
                    p.2 += 1;
                }
            }
        }

        // Band liveness counts ALL distinct stations active on the band (operator
        // paths + regional census), so bands the operator isn't personally on still
        // read open when there's activity around them. Anti-superstation rule (ALL
        // bands, not just VHF): with NO operator-anchored evidence, the census only
        // counts when it spans MULTIPLE distinct receiver endpoints — one tall tower
        // (or a single global RBN skimmer) hearing twenty DX is ONE endpoint, and
        // must not light a band "Active" for an operator who can't hear any of it
        // (weak-signal-sleuth principle). On HF this is what stops the busiest band
        // worldwide (10 m at high solar) from always winning the "best band" headline
        // off raw global spot volume — only operator-reachable, multi-endpoint
        // activity should rank a band.
        let observed = if hear_me.is_empty() && i_hear.is_empty() && neither_rx.len() < 2 {
            0
        } else {
            activity.len()
        };

        let best_region = self.best_region(&by_region, &region_pts);

        // MODELED openness from physics (MUF/absorption/aurora/greyline), independent
        // of spots. HF comes from the shared ring; VHF (Es/aurora) from a season+Kp
        // heuristic since PathModel is HF-only.
        let (modeled_work, mscore) = if !self.model {
            (Workability::Closed, 0.0)
        } else if band.is_vhf() {
            vhf_modeled(band, now, wx, self.me_latlon.map(|p| p.0))
        } else {
            modeled
                .and_then(|m| m.bands.get(&band).copied())
                .unwrap_or((Workability::Closed, 0.0))
        };

        // Gradient fusion: score = w·observation + (1−w)·physics-prior.
        // - obs: evidence strength, saturating with the unique-station count. A
        //   decoded spot PROVES the path, so observation is taken at face value
        //   (NOT gated by space weather — a real opening shows even at low SFI).
        // - prior: the MODELED openness (MUF vs band freq + absorption/aurora/greyline)
        //   discounted by `prior_cap` (0.2 < the 0.25 Moderate threshold) so a
        //   model-open-but-unheard band reads a soft Quiet — never Active/Moderate on
        //   physics alone, and never outranking an actually-observed band. Replaces the
        //   crude `g_sfi·g_kp` gate, which read open-but-unheard bands as dead (the
        //   "everything quiet" complaint).
        // - w: rises with spot count — trust observation as spots accumulate, lean on
        //   the modeled prior when silent.
        let score = self.blend(observed, mscore);
        let tier = ActivityTier::from_score(score);
        let bidirectional = best_region
            .as_ref()
            .map(|r| r.bidirectional)
            .unwrap_or(false);
        let confidence = Confidence::from_evidence(observed, bidirectional);

        let reason = if observed > 0 {
            stations_heard(observed)
        } else if let Some(r) = sfi_closed_reason(band, wx.sfi).filter(|_| self.model) {
            r // physically suppressed (e.g. high band, low flux)
        } else if modeled_work.is_open() {
            "open per model (physics), no spots heard".to_string() // quiet ≠ closed
        } else {
            "no activity heard".to_string()
        };

        let modeled_reason = if !self.model {
            String::new()
        } else if modeled_work.is_open() {
            "open per model".to_string()
        } else if band.is_uhf() {
            "UHF — needs a tropo lift".to_string()
        } else if band.is_vhf() {
            "VHF — needs Es/aurora".to_string()
        } else {
            // A closed HF band is either ABOVE the MUF (high band, low flux) or
            // below-MUF-but-absorbed (low band, daytime). Don't print the inverted
            // "below MUF" for the common high-band ceiling case.
            let muf = modeled.map(|m| m.muf_now).unwrap_or(0.0);
            if band.center_mhz() as f32 > muf {
                "above MUF — too high now".to_string()
            } else {
                "weak path — absorption".to_string()
            }
        };

        BandReport {
            band: band.label().to_string(),
            tier,
            score,
            n_hear_me: hear_me.len() as u32,
            n_i_hear: i_hear.len() as u32,
            best_region,
            confidence,
            reason,
            modeled: if self.model {
                modeled_work.openness3().to_string()
            } else {
                String::new()
            },
            modeled_reason,
            observed: observed as u32,
        }
    }

    /// The gradient fusion `band_report` describes: `observed` stations' evidence blended with
    /// the model's openness `mscore` (0 when there is no model).
    fn blend(&self, observed: usize, mscore: f32) -> f32 {
        let obs = 1.0 - (-(observed as f32) / self.config.saturate_k).exp();
        let prior = self.config.prior_cap * mscore;
        let w = (observed as f32 / self.config.obs_full).clamp(0.0, 1.0);
        w * obs + (1.0 - w) * prior
    }

    /// An advisory a model-on advisor made, told again with no model, from the evidence it was
    /// made from: each band's score, tier and reason are what [`Self::without_model`] gives for
    /// the stations it heard, its model word and reason are cleared, the bands are ranked again
    /// and the headline is the no-model one. For a served snapshot whose model words came from
    /// space weather that may no longer speak; the banners are the caller's.
    pub fn forget_model(&self, advisory: &mut PropAdvisory) {
        for b in &mut advisory.bands {
            let observed = b.observed as usize;
            b.score = self.blend(observed, 0.0);
            b.tier = ActivityTier::from_score(b.score);
            b.reason = if observed > 0 {
                stations_heard(observed)
            } else {
                "no activity heard".to_string()
            };
            b.modeled.clear();
            b.modeled_reason.clear();
        }
        // Ranked as `advise` ranks: by score, ties in band order (a stable sort over band order),
        // never in the order the model's prior left them.
        advisory
            .bands
            .sort_by_key(|b| Band::ALL.iter().position(|x| x.label() == b.band));
        advisory.bands.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        advisory.headline = self.headline(&advisory.bands, false);
    }

    fn best_region(
        &self,
        by_region: &HashMap<Region, (HashSet<String>, HashSet<String>)>,
        region_pts: &HashMap<Region, (f64, f64, u32)>,
    ) -> Option<RegionReport> {
        // Deterministic final tiebreak (HashMap order otherwise — the same rule
        // the per-region band pick states below): a fresh RandomState per poll
        // made a 1–2-station tie return a different region, BEARING and
        // confidence word on every refresh, exactly on the quiet bands where
        // the operator leans on the answer. Ties break on the canonical Region
        // order, so identical data always names the same region.
        let (region, (hm, ih)) = by_region
            .iter()
            .filter(|(r, _)| **r != Region::Unknown)
            .max_by(|a, b| {
                (a.1 .0.union(&a.1 .1).count())
                    .cmp(&b.1 .0.union(&b.1 .1).count())
                    .then_with(|| a.0.cmp(b.0))
            })?;
        let stations = hm.union(ih).count() as u32;
        let bidirectional = !hm.is_empty() && !ih.is_empty();
        let bearing = self
            .me_latlon
            .zip(region_pts.get(region).filter(|p| p.2 > 0))
            .map(|(me, (lat, lon, n))| bearing_deg(me, (lat / *n as f64, lon / *n as f64)) as f32)
            .unwrap_or(0.0);
        Some(RegionReport {
            region: region.label().to_string(),
            octant: compass_octant(bearing as f64).to_string(),
            bearing_deg: bearing,
            stations,
            bidirectional,
        })
    }

    /// Best band PER region + the full (region, band) activity matrix, from ONE pass over
    /// the SAME anchored window `advise` uses. Operator-anchored ONLY (far↔far
    /// `Side::Neither` excluded → anti-superstation-safe by construction, exactly like
    /// `band_report`'s `by_region`); `Region::Unknown` and grid-less spots are skipped
    /// (consistent with `best_region`). `band_reports` supplies each band's tier/modeled/
    /// score (already computed by `advise`). Call ONLY on the anchored window, NEVER
    /// worldwide — folding the far↔far census in would reintroduce the "always 10m" bug.
    pub fn region_band(
        &self,
        now: i64,
        spots: &[PathSpot],
        band_reports: &[BandReport],
    ) -> RegionBandResult {
        let cutoff = now - self.config.window_secs;
        // (region, band) → (far calls who heard me, far calls I heard).
        let mut cells: HashMap<(Region, Band), (HashSet<String>, HashSet<String>)> = HashMap::new();
        // region → accumulated far lat/lon (+ count) for a mean bearing.
        let mut region_pts: HashMap<Region, (f64, f64, u32)> = HashMap::new();
        for s in spots {
            if s.time < cutoff {
                continue;
            }
            let side = s.side(&self.me_call);
            if side == Side::Neither {
                continue; // anchored only — never the far↔far census (superstation guard)
            }
            let (Some(far), Some(g)) = (s.far_call(&self.me_call), s.far_grid(&self.me_call))
            else {
                continue;
            };
            let region = Region::from_grid(g);
            if region == Region::Unknown {
                continue;
            }
            let far = far.to_uppercase();
            let entry = cells.entry((region, s.band)).or_default();
            match side {
                Side::HeardMe => entry.0.insert(far),
                Side::IHeard => entry.1.insert(far),
                Side::Neither => unreachable!(),
            };
            if let Some((lat, lon)) = maidenhead_to_latlon(g) {
                let p = region_pts.entry(region).or_insert((0.0, 0.0, 0));
                p.0 += lat;
                p.1 += lon;
                p.2 += 1;
            }
        }

        // Per-band tier/modeled/score from the already-computed reports (keyed by label).
        let by_label: HashMap<&str, (ActivityTier, &str, f32)> = band_reports
            .iter()
            .map(|r| (r.band.as_str(), (r.tier, r.modeled.as_str(), r.score)))
            .collect();

        // Flatten cells + collect per-region candidate bands.
        let mut out_cells: Vec<RegionBandCell> = Vec::new();
        let mut per_region: HashMap<Region, Vec<(Band, u32, bool)>> = HashMap::new();
        for ((region, band), (hm, ih)) in &cells {
            let stations = hm.union(ih).count() as u32;
            let bidirectional = !hm.is_empty() && !ih.is_empty();
            out_cells.push(RegionBandCell {
                region: region.label().to_string(),
                band: band.label().to_string(),
                stations,
                hear_me: hm.len() as u32,
                i_hear: ih.len() as u32,
            });
            per_region
                .entry(*region)
                .or_default()
                .push((*band, stations, bidirectional));
        }
        // Deterministic cell order (region, then band label) — the matrix UI re-sorts rows.
        out_cells.sort_by(|a, b| a.region.cmp(&b.region).then_with(|| a.band.cmp(&b.band)));

        // Best band per region: most anchored stations, tiebroken by the band's score.
        let score_of = |b: &Band| by_label.get(b.label()).map(|x| x.2).unwrap_or(0.0);
        let mut best: Vec<RegionBest> = Vec::new();
        for (region, bands) in &per_region {
            let Some(&(band, stations, bidirectional)) = bands.iter().max_by(|a, b| {
                a.1.cmp(&b.1)
                    .then_with(|| {
                        score_of(&a.0)
                            .partial_cmp(&score_of(&b.0))
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
                    // Deterministic final tiebreak (HashMap order otherwise): on an exact
                    // station+score tie prefer the HIGHER band, the better DX bet.
                    .then_with(|| {
                        a.0.center_mhz()
                            .partial_cmp(&b.0.center_mhz())
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
            }) else {
                continue;
            };
            let (tier, modeled, score) = by_label.get(band.label()).copied().unwrap_or((
                ActivityTier::Closed,
                "Closed",
                0.0,
            ));
            // Bearing = the region's ALL-band anchored centroid (deliberately band-
            // independent — a continent's heading doesn't vary by band; cf. best_region's
            // per-band centroid).
            let bearing = self
                .me_latlon
                .zip(region_pts.get(region).filter(|p| p.2 > 0))
                .map(|(me, (lat, lon, n))| {
                    bearing_deg(me, (lat / *n as f64, lon / *n as f64)) as f32
                })
                .unwrap_or(0.0);
            best.push(RegionBest {
                region: region.label().to_string(),
                octant: compass_octant(bearing as f64).to_string(),
                bearing_deg: bearing,
                band: band.label().to_string(),
                tier,
                modeled: modeled.to_string(),
                stations,
                bidirectional,
                score,
            });
        }
        // Hero order: the region with the most anchored stations (to its best band) first.
        best.sort_by(|a, b| {
            b.stations
                .cmp(&a.stations)
                .then_with(|| {
                    b.score
                        .partial_cmp(&a.score)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .then_with(|| a.region.cmp(&b.region)) // deterministic on an exact tie
        });

        RegionBandResult {
            best_to_region: best,
            cells: out_cells,
        }
    }

    /// The one-sentence advice. `model`: whether a band nobody heard may be suggested at all —
    /// with no model nothing says one is open, so the quiet case only says nothing was heard.
    fn headline(&self, reports: &[BandReport], model: bool) -> String {
        let best = reports
            .iter()
            .find(|r| matches!(r.tier, ActivityTier::Active | ActivityTier::Moderate));
        let Some(b) = best else {
            if !model {
                return "Nothing heard yet.".to_string();
            }
            // Nothing open: nudge to the most reliable low band.
            let fallback = reports
                .iter()
                .find(|r| r.band == "40m")
                .or_else(|| reports.first());
            return match fallback {
                Some(f) => format!(
                    "Bands are quiet right now — {} is your safest bet. (My grid: {})",
                    f.band, self.me_grid
                ),
                None => "Bands are quiet right now.".to_string(),
            };
        };

        // Loudly surface a VHF (esp. 6 m) opening — newcomers don't know to look.
        let is_vhf = matches!(b.band.as_str(), "6m" | "4m" | "2m");
        let dir = b
            .best_region
            .as_ref()
            .map(|r| format!("point {} at {}", r.octant, r.region))
            .unwrap_or_else(|| "scan the band".to_string());

        if is_vhf {
            format!(
                "⚡ {} IS OPEN — {} ({} hear you, you hear {}). {}.",
                b.band.to_uppercase(),
                dir,
                b.n_hear_me,
                b.n_i_hear,
                b.confidence.label()
            )
        } else {
            format!(
                "RIGHT NOW: {} is your best band — {}. {} stations hear you, you hear {}. {}.",
                b.band,
                dir,
                b.n_hear_me,
                b.n_i_hear,
                b.confidence.label()
            )
        }
    }

    /// The storm and flare banners `wx` raises. Public so the command layer can rebuild them
    /// for a served snapshot from the Kp and X-ray that may speak for now
    /// ([`SpaceWx::speaking_now`]), not the ones it was built from.
    pub fn banners(&self, wx: &SpaceWx) -> Vec<String> {
        let mut v = Vec::new();
        if wx.kp >= 5.0 {
            v.push(format!(
                "Conditions deteriorating — geomagnetic storm (Kp {:.0}). High-latitude paths fading.",
                wx.kp
            ));
        }
        if wx.flare_in_progress() {
            v.push(format!(
                "Solar flare in progress ({}-class) — low bands (80/40 m) may fade out.",
                wx.xray_class()
            ));
        }
        v
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_700_000_000;

    #[test]
    fn best_region_tie_is_deterministic_not_hashmap_order() {
        // A 1-station tie across regions is the NORMAL quiet-band case, and the
        // pick sets the reported region, the BEARING and the confidence word.
        // Before the tiebreak, 2,000 fresh HashMaps returned a different winner
        // per poll (measured: Af 762 / Eu 620 / Sa 618 — a coin flip). The
        // canonical Region order must give the same answer on every build.
        use std::collections::{HashMap, HashSet};
        let mk = || {
            let mut by_region: HashMap<Region, (HashSet<String>, HashSet<String>)> = HashMap::new();
            for r in [Region::Europe, Region::SouthAmerica, Region::Africa] {
                by_region.entry(r).or_default().0.insert("K1JT".to_string());
            }
            by_region
        };
        let pts: HashMap<Region, (f64, f64, u32)> = HashMap::new();
        let adv = PropAdvisor::new("KD9TAW", "EN52");
        let first = adv.best_region(&mk(), &pts).map(|r| r.region);
        for _ in 0..50 {
            assert_eq!(
                adv.best_region(&mk(), &pts).map(|r| r.region),
                first,
                "a tied best_region must not re-roll with HashMap order"
            );
        }
    }

    fn path(tx: &str, txg: &str, rx: &str, rxg: &str, band: Band) -> PathSpot {
        PathSpot {
            time: NOW - 60,
            tx_call: tx.to_string(),
            tx_grid: Some(txg.to_string()),
            rx_call: rx.to_string(),
            rx_grid: Some(rxg.to_string()),
            band,
            mode: Some("FT8".to_string()),
            snr: Some(-12.0),
            freq_mhz: None,
        }
    }

    #[test]
    fn vhf_superstation_alone_does_not_light_the_band_ladder() {
        // One tall-tower receiver (K9BIG, ~100 km away) hearing TEN 6m DX is a
        // single local endpoint — 6m must stay Quiet for the operator. Add a
        // second distinct local receiver and the same activity counts.
        let wx = SpaceWx {
            sfi: 120.0,
            kp: 2.0,
            ..Default::default()
        };
        let mut one_ear: Vec<PathSpot> = Vec::new();
        for i in 0..10 {
            one_ear.push(path(&format!("XE{i}DX"), "EK09", "K9BIG", "EN52", Band::B6));
        }
        let adv = PropAdvisor::new("KD9TAW", "EN61").advise(NOW, &one_ear, &wx);
        let b6 = adv.bands.iter().find(|b| b.band == "6m").unwrap();
        assert!(
            matches!(b6.tier, ActivityTier::Quiet | ActivityTier::Closed),
            "one superstation endpoint must not light 6m, got {:?}",
            b6.tier
        );

        let mut two_ears = one_ear.clone();
        for i in 0..10 {
            two_ears.push(path(&format!("XE{i}DX"), "EK09", "W9EAR", "EN62", Band::B6));
        }
        let adv2 = PropAdvisor::new("KD9TAW", "EN61").advise(NOW, &two_ears, &wx);
        let b6b = adv2.bands.iter().find(|b| b.band == "6m").unwrap();
        assert!(
            b6b.score > b6.score,
            "two distinct local endpoints make the census count: {} > {}",
            b6b.score,
            b6.score
        );
    }

    #[test]
    fn region_band_is_operator_anchored_with_best_band_per_region() {
        let wx = SpaceWx {
            sfi: 150.0,
            kp: 2.0,
            ..Default::default()
        };
        let me = "KD9TAW";
        let spots = vec![
            // I hear two Asia stations on 15m, one Europe station on 20m (anchored).
            path("JA1ABC", "PM95", me, "EN52", Band::B15),
            path("JA2DEF", "PM95", me, "EN52", Band::B15),
            path("DL1XYZ", "JO31", me, "EN52", Band::B20),
            // Far↔far (I'm not on the path) on 10m — MUST be excluded (superstation guard).
            path("XE1DX", "EK09", "K9BIG", "FN20", Band::B10),
        ];
        let advisor = PropAdvisor::new(me, "EN52");
        let advisory = advisor.advise(NOW, &spots, &wx);
        let rb = advisor.region_band(NOW, &spots, &advisory.bands);

        // The far↔far 10m spot never enters the anchored matrix or recommender.
        assert!(
            rb.cells.iter().all(|c| c.band != "10m"),
            "Neither spot leaked in"
        );
        assert!(rb.best_to_region.iter().all(|r| r.band != "10m"));
        // 15m carries 2 distinct anchored stations, 20m carries 1.
        assert_eq!(
            rb.cells
                .iter()
                .find(|c| c.band == "15m")
                .expect("15m cell")
                .stations,
            2
        );
        assert_eq!(
            rb.cells
                .iter()
                .find(|c| c.band == "20m")
                .expect("20m cell")
                .stations,
            1
        );
        // Hero = the region with the most anchored stations → its best band is 15m (2 stns).
        let top = rb.best_to_region.first().expect("a recommended region");
        assert_eq!(top.band, "15m");
        assert_eq!(top.stations, 2);
    }

    #[test]
    fn region_band_excludes_a_pure_far_far_census() {
        // No operator-anchored path → nothing in the matrix (anti-superstation by design).
        let wx = SpaceWx {
            sfi: 150.0,
            kp: 2.0,
            ..Default::default()
        };
        let spots = vec![
            path("XE1DX", "EK09", "K9BIG", "FN20", Band::B10),
            path("JA1ABC", "PM95", "W9EAR", "EN62", Band::B15),
        ];
        let advisor = PropAdvisor::new("KD9TAW", "EN52");
        let advisory = advisor.advise(NOW, &spots, &wx);
        let rb = advisor.region_band(NOW, &spots, &advisory.bands);
        assert!(
            rb.cells.is_empty(),
            "far↔far census must not enter the anchored matrix"
        );
        assert!(rb.best_to_region.is_empty());
    }

    #[test]
    fn hf_superstation_alone_does_not_light_the_band_ladder() {
        // The HF generalization of the anti-superstation rule: one global RBN/cluster
        // skimmer (K9BIG) hearing TWENTY 10m DX is a SINGLE endpoint — 10m must NOT
        // rank Active off that raw volume (this is the "always 10m" bug). A second
        // distinct receiver makes the census legitimate and the score rises.
        let wx = SpaceWx {
            sfi: 120.0,
            kp: 2.0,
            ..Default::default()
        };
        let mut one_ear: Vec<PathSpot> = Vec::new();
        for i in 0..20 {
            one_ear.push(path(
                &format!("XE{i}DX"),
                "EK09",
                "K9BIG",
                "EN52",
                Band::B10,
            ));
        }
        let adv = PropAdvisor::new("KD9TAW", "EN61").advise(NOW, &one_ear, &wx);
        let b10 = adv.bands.iter().find(|b| b.band == "10m").unwrap();
        assert!(
            !matches!(b10.tier, ActivityTier::Active),
            "one superstation endpoint must not light 10m Active, got {:?}",
            b10.tier
        );

        let mut two_ears = one_ear.clone();
        for i in 0..20 {
            two_ears.push(path(
                &format!("XE{i}DX"),
                "EK09",
                "W9EAR",
                "EN62",
                Band::B10,
            ));
        }
        let adv2 = PropAdvisor::new("KD9TAW", "EN61").advise(NOW, &two_ears, &wx);
        let b10b = adv2.bands.iter().find(|b| b.band == "10m").unwrap();
        assert!(
            b10b.score > b10.score,
            "two distinct endpoints make the 10m census count: {} > {}",
            b10b.score,
            b10.score
        );
    }

    #[test]
    fn anchored_reachable_band_outranks_busy_unreachable_band() {
        // 12 operator-anchored 20m paths (reachable) vs a flood of 10m far↔far census
        // all heard by ONE receiver (the global-firehose signature). 20m must rank #1
        // — proving operator-reachable activity beats raw busy-band volume, the core
        // of the "always 10m" fix.
        let wx = SpaceWx {
            sfi: 140.0,
            kp: 2.0,
            ..Default::default()
        };
        let eu = ["JN58", "JO31", "IO91", "JN47"];
        let mut spots = Vec::new();
        for i in 0..12 {
            let g = eu[i % eu.len()];
            spots.push(path("KD9TAW", "EN52", &format!("DL{i}AA"), g, Band::B20));
            if i < 5 {
                spots.push(path(&format!("DL{i}AA"), g, "KD9TAW", "EN52", Band::B20));
            }
        }
        for i in 0..30 {
            spots.push(path(
                &format!("XE{i}DX"),
                "EK09",
                "K9BIG",
                "EN52",
                Band::B10,
            ));
        }
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &spots, &wx);
        assert_eq!(
            adv.bands[0].band, "20m",
            "reachable 20m must outrank busy single-endpoint 10m"
        );
    }

    #[test]
    fn ranks_open_band_and_names_region() {
        // 12 EU stations hear me (I'm in EN52, WI) on 20m; I hear several back.
        let eu = ["JN58", "JO31", "IO91", "JN47", "JO62", "IM98"];
        let mut spots = Vec::new();
        for i in 0..12 {
            let g = eu[i % eu.len()];
            spots.push(path("KD9TAW", "EN52", &format!("DL{i}AA"), g, Band::B20));
            if i < 5 {
                spots.push(path(&format!("DL{i}AA"), g, "KD9TAW", "EN52", Band::B20));
            }
        }
        let wx = SpaceWx {
            sfi: 130.0,
            kp: 2.0,
            ..Default::default()
        };
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &spots, &wx);

        let twenty = adv.bands.iter().find(|b| b.band == "20m").unwrap();
        assert!(matches!(twenty.tier, ActivityTier::Active));
        assert_eq!(twenty.best_region.as_ref().unwrap().region, "Europe");
        assert!(adv.headline.contains("20m") && adv.headline.contains("Europe"));
        assert!(adv.bands[0].band == "20m"); // ranked first
    }

    #[test]
    fn six_meter_opening_is_loud() {
        // 6m Es burst: many stations hear me across distant grids.
        let grids = ["EM12", "FN42", "DM79", "EL96", "EN90", "FM18"];
        let mut spots = Vec::new();
        for i in 0..12 {
            let g = grids[i % grids.len()];
            spots.push(path("KD9TAW", "EN52", &format!("W{i}XYZ"), g, Band::B6));
            spots.push(path(&format!("W{i}XYZ"), g, "KD9TAW", "EN52", Band::B6));
        }
        let wx = SpaceWx::default();
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &spots, &wx);
        assert!(
            adv.headline.contains("6M") && adv.headline.contains("OPEN"),
            "got: {}",
            adv.headline
        );
    }

    #[test]
    fn regional_activity_opens_a_band_the_operator_isnt_on() {
        // Stations NEAR the operator working each other on 15m — the operator is on
        // neither end of any spot. This must still read the band as alive (not
        // "Closed"), the bug behind "only 1-2 bands show open".
        let near = ["EN50", "EN61", "EM49", "FN20", "EN52", "EM48"];
        let mut spots = Vec::new();
        for i in 0..12 {
            let tx = format!("W{i}AA");
            let rx = format!("K{i}BB");
            let g = near[i % near.len()];
            // Neither call is KD9TAW — pure regional census.
            spots.push(path(&tx, g, &rx, near[(i + 1) % near.len()], Band::B15));
        }
        let wx = SpaceWx {
            sfi: 140.0,
            kp: 2.0,
            ..Default::default()
        };
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &spots, &wx);
        let fifteen = adv.bands.iter().find(|b| b.band == "15m").unwrap();
        assert!(
            !matches!(fifteen.tier, ActivityTier::Closed),
            "regional activity should open the band, got {:?} (score {})",
            fifteen.tier,
            fifteen.score
        );
    }

    #[test]
    fn silent_eligible_band_is_a_gradient_not_binary_closed() {
        // The gradient fix: with NO spots and benign conditions, 40m (always
        // physically eligible) must read as a soft "Quiet" — not a flat "Closed" —
        // because absence of spots ≠ band dead. It must NOT masquerade as
        // Active/Moderate (no real activity), so the headline still says quiet.
        let wx = SpaceWx {
            sfi: 120.0,
            kp: 2.0,
            ..Default::default()
        };
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &wx);
        let forty = adv.bands.iter().find(|b| b.band == "40m").unwrap();
        assert!(
            matches!(forty.tier, ActivityTier::Quiet),
            "silent eligible 40m should be a gradient (Quiet), got {:?} (score {})",
            forty.tier,
            forty.score
        );
        assert!(adv.headline.contains("quiet"), "got: {}", adv.headline);
        // A flux-starved high band sits at/below the low band's prior, and its
        // reason explains the physics (not just "no activity").
        let ten = adv.bands.iter().find(|b| b.band == "10m").unwrap();
        assert!(ten.score <= forty.score);
        // 40m's reason should reflect the gradient prior, not a dead-air message.
        assert!(forty.reason.contains("physics") || forty.reason.contains("station"));
    }

    #[test]
    fn quiet_high_band_explains_low_flux() {
        let spots: Vec<PathSpot> = Vec::new();
        let wx = SpaceWx {
            sfi: 65.0,
            kp: 2.0,
            ..Default::default()
        };
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &spots, &wx);
        let ten = adv.bands.iter().find(|b| b.band == "10m").unwrap();
        assert!(matches!(ten.tier, ActivityTier::Closed));
        assert!(ten.reason.contains("solar flux"));
        assert!(adv.headline.contains("quiet"));
    }

    #[test]
    fn a_model_advisory_forgotten_is_the_no_model_advisory_of_the_same_evidence() {
        // Heard: 20m by three stations (two hear me), 40m by one. The rest by nobody.
        let me = "K9ME";
        let now = 1_750_000_000;
        let spot = |rx: &str, band: Band| PathSpot {
            time: now - 60,
            tx_call: me.into(),
            tx_grid: Some("EN52".into()),
            rx_call: rx.into(),
            rx_grid: Some("JO01".into()),
            band,
            mode: None,
            snr: None,
            freq_mhz: None,
        };
        let spots = [
            spot("G1AAA", Band::B20),
            spot("G2BBB", Band::B20),
            spot("G3CCC", Band::B20),
            spot("G4DDD", Band::B40),
        ];
        let wx = SpaceWx::default();
        let with = PropAdvisor::new(me, "EN52").advise(now, &spots, &wx);
        let none = PropAdvisor::new(me, "EN52").without_model();
        let want = none.advise(now, &spots, &wx);
        assert!(
            with.bands.iter().any(|b| b.reason.contains("per model")),
            "control: the model spoke"
        );
        let mut told = with.clone();
        none.forget_model(&mut told);
        let view = |a: &PropAdvisory| -> Vec<String> {
            a.bands
                .iter()
                .map(|b| {
                    format!(
                        "{} {:?} {:.4} {} [{}|{}]",
                        b.band, b.tier, b.score, b.reason, b.modeled, b.modeled_reason
                    )
                })
                .collect()
        };
        assert_eq!(view(&told), view(&want));
        assert_eq!(told.headline, want.headline);
    }

    #[test]
    fn with_no_model_and_nothing_heard_the_headline_names_no_band() {
        let a = PropAdvisor::new("K9ME", "EN52").without_model().advise(
            1_750_000_000,
            &[],
            &SpaceWx::default(),
        );
        assert_eq!(a.headline, "Nothing heard yet.");
        // Negative control: the model's rule of thumb still names a band.
        let m = PropAdvisor::new("K9ME", "EN52").advise(1_750_000_000, &[], &SpaceWx::default());
        assert!(m.headline.contains("safest bet"), "{}", m.headline);
    }

    #[test]
    fn modeled_open_unheard_band_is_quiet_not_closed() {
        // No spots at all, but SFI 150 — the model says 20m is wide open. It must read a
        // soft Quiet ("open per model, no spots heard"), NOT Closed, and carry the
        // modeled openness independently of the (absent) observed activity. This is the
        // core fix for the "everything but 10m/6m is quiet" complaint.
        let wx = SpaceWx {
            sfi: 150.0,
            kp: 2.0,
            ..Default::default()
        };
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &wx);
        let twenty = adv.bands.iter().find(|b| b.band == "20m").unwrap();
        assert!(
            matches!(twenty.tier, ActivityTier::Quiet),
            "modeled-open 20m with no spots should be Quiet, got {:?} (score {})",
            twenty.tier,
            twenty.score
        );
        assert_eq!(twenty.modeled, "Open", "20m modeled openness");
        assert!(
            twenty.reason.contains("open per model"),
            "reason: {}",
            twenty.reason
        );
    }

    /// With no measured solar flux the advisor reports only what was heard: the same sky that
    /// reads "20m open per model" above (the positive control) carries no modelled word, no
    /// model reason and no model prior, and the empty word never reaches the wire.
    #[test]
    fn without_the_model_a_band_says_only_what_was_heard() {
        let wx = SpaceWx {
            sfi: 150.0,
            kp: 2.0,
            ..Default::default()
        };
        let modelled = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &wx);
        let bare = PropAdvisor::new("KD9TAW", "EN52")
            .without_model()
            .advise(NOW, &[], &wx);
        let twenty = |a: &PropAdvisory| a.bands.iter().find(|b| b.band == "20m").cloned().unwrap();
        assert_eq!(twenty(&modelled).modeled, "Open", "positive control");
        let t = twenty(&bare);
        assert_eq!((t.modeled.as_str(), t.modeled_reason.as_str()), ("", ""));
        assert_eq!(t.reason, "no activity heard");
        assert_eq!(t.score, 0.0, "no model prior");
        for b in &bare.bands {
            assert!(b.modeled.is_empty(), "{} kept a model word", b.band);
            let json = serde_json::to_value(b).unwrap();
            assert!(json.get("modeled").is_none() && json.get("modeledReason").is_none());
        }
        // A band someone heard still says so.
        let spots = [path("KD9TAW", "EN52", "G4ABC", "IO91", Band::B20)];
        let heard = PropAdvisor::new("KD9TAW", "EN52")
            .without_model()
            .advise(NOW, &spots, &wx);
        assert_eq!(twenty(&heard).reason, "1 station");
    }

    #[test]
    fn modeled_never_promotes_to_active_without_spots() {
        // Even at a screaming SFI 200, with ZERO spots no band may reach Active/Moderate
        // — the prior cap (0.2 < 0.25) guarantees physics alone can't fake activity.
        let wx = SpaceWx {
            sfi: 200.0,
            kp: 1.0,
            ..Default::default()
        };
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &wx);
        for b in &adv.bands {
            assert!(
                !matches!(b.tier, ActivityTier::Active | ActivityTier::Moderate),
                "{} reached {:?} on physics alone (no spots)",
                b.band,
                b.tier
            );
        }
    }

    #[test]
    fn observed_band_outranks_modeled_open_unheard_band() {
        // 30m with real anchored spots must outrank a modeled-open-but-silent band.
        let wx = SpaceWx {
            sfi: 150.0,
            kp: 2.0,
            ..Default::default()
        };
        let mut spots = Vec::new();
        for i in 0..8 {
            spots.push(path(
                "KD9TAW",
                "EN52",
                &format!("VE{i}AA"),
                "FN20",
                Band::B30,
            ));
            spots.push(path(
                &format!("VE{i}AA"),
                "FN20",
                "KD9TAW",
                "EN52",
                Band::B30,
            ));
        }
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &spots, &wx);
        let thirty = adv.bands.iter().find(|b| b.band == "30m").unwrap();
        let fifteen = adv.bands.iter().find(|b| b.band == "15m").unwrap();
        assert!(
            thirty.score > fifteen.score,
            "observed 30m ({}) must outrank modeled-open silent 15m ({})",
            thirty.score,
            fifteen.score
        );
        assert!(matches!(
            thirty.tier,
            ActivityTier::Active | ActivityTier::Moderate
        ));
    }

    #[test]
    fn vhf_modeled_is_season_aware() {
        // 6m with no spots: "watch" (Marginal) in boreal Es season, Closed out of it —
        // not a flat year-round Quiet.
        const JUNE: i64 = 1_687_000_000; // solar declination > 15° → Es season
        let wx = SpaceWx {
            sfi: 120.0,
            kp: 2.0,
            ..Default::default()
        };
        let summer = PropAdvisor::new("KD9TAW", "EN52").advise(JUNE, &[], &wx);
        let fall = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &wx); // Nov, decl < 15°
        let six_s = summer.bands.iter().find(|b| b.band == "6m").unwrap();
        let six_f = fall.bands.iter().find(|b| b.band == "6m").unwrap();
        assert_eq!(six_s.modeled, "Marginal", "6m in Es season is a watch");
        assert_eq!(six_f.modeled, "Closed", "6m out of Es season is closed");
    }

    #[test]
    fn vhf_modeled_follows_the_stations_own_summer() {
        const JUNE: i64 = 1_782_043_200; // 2026-06-21 12:00 UTC
        const DECEMBER: i64 = 1_797_854_400; // 2026-12-21 12:00 UTC
        const JANUARY: i64 = 1_800_014_400; // 2027-01-15 12:00 UTC
        let wx = SpaceWx {
            sfi: 120.0,
            kp: 2.0,
            ..Default::default()
        };
        let six = |grid: &str, now: i64| {
            let a = PropAdvisor::new("K9ME", grid).advise(now, &[], &wx);
            a.bands
                .into_iter()
                .find(|b| b.band == "6m")
                .unwrap()
                .modeled
        };
        for grid in ["RE78", "QF56", "KG33", "GG66"] {
            assert_eq!(six(grid, DECEMBER), "Marginal", "{grid} in December");
            assert_eq!(six(grid, JANUARY), "Marginal", "{grid} in January");
            assert_eq!(six(grid, JUNE), "Closed", "{grid} in June");
        }
        for grid in ["EN52", "", "ZZ99"] {
            assert_eq!(six(grid, DECEMBER), "Closed", "{grid:?} in December");
            assert_eq!(six(grid, JUNE), "Marginal", "{grid:?} in June");
        }
    }

    #[test]
    fn storm_raises_banner() {
        let adv = PropAdvisor::new("KD9TAW", "EN52").advise(
            NOW,
            &[],
            &SpaceWx {
                kp: 6.0,
                xray_long: 2e-5,
                ..Default::default()
            },
        );
        assert!(adv.banners.iter().any(|b| b.contains("storm")));
        assert!(adv.banners.iter().any(|b| b.contains("flare")));
    }
}
