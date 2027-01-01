//! Meteor scatter on 6 m and 2 m: the best hours of the next day for one path, and where to point.
//! A forecast from geometry and the meteor calendar. It measures nothing, and says nothing about
//! whether the other station is on the air.
//!
//! **The idea.** A radio wave comes back from a meteor trail only where the trail lies like a mirror
//! between the two stations. So for every cell of the meteor layer, and every direction a trail could
//! have there and still be a mirror ([`Link`]), the echo's strength and how long it lasts are worked
//! out once: they depend on the path and the band, not on the hour. Then, hour by hour, the sum asks
//! how many meteors come from those directions ([`sky_at`]): the six sporadic sources, which keep
//! their place relative to the sun and so wheel round the sky once a day, and a shower's radiant
//! within a day of its peak. The sum is the hour's score; where on the layer it comes from is the
//! side of the path, and the angle to turn.
//!
//! **Where the figures come from.** Echo strength, trail height, radius and decay: Recommendation
//! ITU-R P.843-1, "Communication by meteor-burst propagation" (1997), cited below as P.843 with its
//! equation numbers. The sporadic sources: M. D. Campbell-Brown, Icarus 196 (2008), table 1. The
//! showers' dates, radiants and rates: the International Meteor Organization's 2027 Meteor Shower
//! Calendar. That a trail's density goes as the cosine of its meteor's angle from overhead: T. R.
//! Kaiser, Monthly Notices of the RAS 114 (1954) 39 and 121 (1960) 284. The count of mirror points in
//! a cell ([`Link::new`]) is this module's own derivation.
//!
//! **Three numbers are this module's own judgment, not a source's:** a tenth of the sporadic meteors
//! come from everywhere ([`DIFFUSE_SHARE`], which holds the contrast of a day near the published
//! 4 to 6); the southern sources mirror the northern ones, because that radar, far north, caught few
//! of the southern meteors (the paper does not compare its raw north and south; corrected, its two apex
//! sources are equal); and how a shower's visual rate carries over to radio ([`RADIO_FAINTER_MAG`]),
//! good to a factor of two or three. So a shower's hours can be told and its size cannot.
//!
//! **What it never says.** No pings an hour and no percentages: an hour is only compared with the best
//! hour of the same day. The antennas are a stand-in, a small Yagi 10 m up at both ends, which reads
//! the longest 6 m paths too low for a better station. Its year is wrong (it holds the sporadics
//! constant), which does not change which hours of one day are best.

use std::f64::consts::PI;
use std::ops::Range;

use serde::Serialize;

use crate::geo::{bearing_deg, compass_octant, haversine_km, sun_at};
use crate::sat::gmst_rad;

/// Mean earth radius, km.
const RE: f64 = 6371.0;
/// The obliquity of the ecliptic (degrees), good to 0.02° over this century.
const OBLIQUITY_DEG: f64 = 23.44;

/// The sporadic sources: longitude from the sun and ecliptic latitude (degrees), radius (degrees),
/// share. The north apex and north toroidal rows and their southern mirrors.
const SPORADICS: [(f64, f64, f64, f64); 6] = [
    (202.0, 2.0, 13.0, 29.0),   // antihelion
    (337.0, 2.0, 11.0, 22.0),   // helion
    (269.0, 18.0, 16.0, 21.0),  // north apex
    (269.0, -18.0, 16.0, 21.0), // south apex
    (276.0, 57.0, 12.0, 18.0),  // north toroidal
    (276.0, -57.0, 12.0, 18.0), // south toroidal
];
/// The share of the sporadics that come from no source in particular.
const DIFFUSE_SHARE: f64 = 0.10;

struct Shower {
    name: &'static str,
    /// The sun's ecliptic longitude at the peak (degrees), for the equinox of 2000 as in the calendar.
    peak: f64,
    /// The radiant's right ascension and declination (degrees).
    ra: f64,
    dec: f64,
    /// Zenithal hourly rate at the peak, and how many times more meteors there are one magnitude
    /// fainter.
    zhr: f64,
    r: f64,
}

const fn shower(name: &'static str, peak: f64, ra: f64, dec: f64, zhr: f64, r: f64) -> Shower {
    Shower {
        name,
        peak,
        ra,
        dec,
        zhr,
        r,
    }
}

/// The big showers, by one rule: the calendar's working list (its table 5) gives a rate of 10 or more
/// and a peak. That leaves out one shower at 10, the Puppid-Velids, whose date there is "not
/// necessarily a true maximum", and those that come only in some years, which have no rate.
const SHOWERS: [Shower; 10] = [
    shower("Quadrantids", 283.15, 230.0, 49.0, 80.0, 2.1),
    shower("Lyrids", 32.32, 271.0, 34.0, 18.0, 2.1),
    shower("Eta Aquariids", 45.5, 338.0, -1.0, 50.0, 2.4),
    shower("Arietids", 76.7, 43.0, 24.0, 30.0, 2.8),
    shower("Southern Delta Aquariids", 128.0, 340.0, -16.0, 25.0, 2.5),
    shower("Perseids", 140.0, 48.0, 58.0, 110.0, 2.2),
    shower("Orionids", 208.0, 95.0, 16.0, 20.0, 2.5),
    shower("Leonids", 235.27, 152.0, 22.0, 15.0, 2.5),
    shower("Geminids", 262.2, 112.0, 33.0, 150.0, 2.6),
    shower("Ursids", 270.7, 217.0, 76.0, 10.0, 2.8),
];
/// A shower counts within this much solar longitude of its peak: about a day.
const SHOWER_WINDOW_DEG: f64 = 1.0;
/// How far the equinox moves along the ecliptic in a day (degrees): 1.397 a century.
const PRECESSION_DEG_PER_DAY: f64 = 1.397 / 36_525.0;
/// The radius a shower's radiant is given (degrees).
const SHOWER_RADIUS_DEG: f64 = 5.0;
/// All the sporadics in a shower's units: the calendar gives the antihelion source a rate of 4, and
/// it is 29 of the 129 parts above.
const SPORADIC_ZHR: f64 = 4.0 * 129.0 / 29.0;
const SPORADIC_R: f64 = 3.0;
/// How many magnitudes fainter than the eye a station hears. A shower has fewer faint meteors than
/// the sporadics, so its rate is scaled by `(r / SPORADIC_R)` to this power.
const RADIO_FAINTER_MAG: i32 = 4;

/// The grid of the sum: km between cells, degrees between trail directions.
const STEP_KM: f64 = 20.0;
const DIRECTION_DEG: f64 = 4.0;
/// An echo must still be there when a frame that began with it ends: MSK144's 72 ms.
const FRAME_S: f64 = 0.072;
/// The stand-in antenna: a horizontal Yagi this high, its gain falling as these powers of the cosine.
const ANTENNA_M: f64 = 10.0;
const BEAM_AZ_POWER: i32 = 7;
const BEAM_EL_POWER: i32 = 5;
/// Turning both beams is worth saying when it adds a quarter or more.
const WORTH_TURNING: f64 = 1.25;
/// A shower's hours: at least this much of its own best hour, and this much of all the hour's meteors.
const SHOWER_HOUR: f64 = 0.4;
const SHOWER_COUNTS: f64 = 0.25;
/// From this elevation a radiant is called overhead (degrees).
const OVERHEAD_DEG: f64 = 65.0;

/// The bands the sum is made for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum MeteorBand {
    #[serde(rename = "6m")]
    Six,
    #[serde(rename = "2m")]
    Two,
}

impl MeteorBand {
    /// The MSK144 calling frequency, MHz.
    fn mhz(self) -> f64 {
        match self {
            MeteorBand::Six => 50.26,
            MeteorBand::Two => 144.36,
        }
    }

    /// The mean height of the trails that count on this band, km (P.843 eq. 15).
    fn height_km(self) -> f64 {
        124.0 - 17.0 * self.mhz().log10()
    }

    /// The longest path one trail can span, km: past it no trail is above both horizons.
    pub fn limit_km(self) -> f64 {
        2.0 * RE * (RE / (RE + self.height_km())).acos()
    }
}

/// How an hour compares with the best hour of the same 24.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HourWord {
    Best,
    Good,
    Fair,
    Poor,
}

impl HourWord {
    fn of(score: f64) -> HourWord {
        match score {
            s if s >= 70.0 => HourWord::Best,
            s if s >= 40.0 => HourWord::Good,
            s if s >= 20.0 => HourWord::Fair,
            _ => HourWord::Poor,
        }
    }
}

/// One hour of the next 24.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeteorHour {
    /// The top of the hour (unix seconds UTC).
    pub unix: i64,
    /// Against the best of the 24, which is 100. For the height of a bar, never for print.
    pub score: u8,
    pub word: HourWord,
    /// The side of the direct line with more of the trails, as a compass octant.
    pub side: &'static str,
    /// One of the shower's own hours on this path.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub shower: bool,
}

/// Turning both beams to the same spot beside the line (degrees).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    /// How far off the direct bearing the operator turns.
    pub off: u16,
    /// The headings: the operator's and the other station's.
    pub you: u16,
    pub they: u16,
}

/// The shower near its peak in these 24 hours.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowerNote {
    pub name: &'static str,
    /// The hour its radiant is overhead at mid-path, when that is not one of its hours.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overhead_unix: Option<i64>,
}

/// The answer for one path and band.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeteorHours {
    pub band: MeteorBand,
    /// 24 entries, this hour first.
    pub hours: Vec<MeteorHour>,
    /// How high the trails stand over the horizon this hour (degrees).
    pub lift: u16,
    /// This hour's turn, when it is worth it; absent means point straight at them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn: Option<Turn>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shower: Option<ShowerNote>,
}

type V3 = [f64; 3];

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// `a * s + b * t`.
fn mix(a: V3, s: f64, b: V3, t: f64) -> V3 {
    std::array::from_fn(|i| a[i] * s + b[i] * t)
}

fn cross(a: V3, b: V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn unit(a: V3) -> V3 {
    let n = dot(a, a).sqrt().max(1e-12);
    a.map(|x| x / n)
}

/// The unit vector of a latitude and longitude, or of a declination and right ascension (degrees).
fn direction(lat_deg: f64, lon_deg: f64) -> V3 {
    let (la, lo) = (lat_deg.to_radians(), lon_deg.to_radians());
    [la.cos() * lo.cos(), la.cos() * lo.sin(), la.sin()]
}

/// One cell of the meteor layer that both stations see.
struct Cell {
    /// Its bearing off the direct line from the operator's end and from the far end (radians, left +).
    off_you: f64,
    off_they: f64,
    /// Its elevation from the operator's end (radians).
    elev: f64,
    /// Its distance to the left of the direct line (km).
    left_km: f64,
    /// Its trail directions, in [`Link::trails`].
    trails: Range<usize>,
}

/// A direction a trail can have in a cell and be a mirror there, and how much one such trail counts.
struct Trail {
    from: V3,
    weight: f64,
}

/// Everything about one path and band that does not change with the hour.
struct Link {
    cells: Vec<Cell>,
    trails: Vec<Trail>,
    /// Straight up at mid-path.
    mid: V3,
}

impl Link {
    fn new(
        me: (f64, f64),
        dx: (f64, f64),
        band: MeteorBand,
        step_km: f64,
        direction_deg: f64,
    ) -> Link {
        let (a, c) = (direction(me.0, me.1), direction(dx.0, dx.1));
        let km = haversine_km(me, dx);
        let h = band.height_km();
        let wave = 299.792_458 / band.mhz(); // metres
        let mid = unit(mix(a, 1.0, c, 1.0));
        let along = unit(mix(c, 1.0, a, -1.0));
        let left = cross(mid, along);
        // Trail physics at the mean height: initial radius (P.843 eq. 7), diffusion (eq. 9) and
        // diffusion over the meteor's speed (eq. 13).
        let r0 = 10f64.powf(0.035 * h - 3.45);
        let diffusion = 10f64.powf(0.067 * h - 5.6);
        let diffusion_per_speed = (0.0015 * h + 0.035 + 0.0013 * (h - 90.0).powi(2)) * 1e-3;
        let turn = direction_deg.to_radians();
        let directions: Vec<(f64, f64)> = (0..(360.0 / direction_deg).round() as usize)
            .map(|k| (k as f64 * turn).sin_cos())
            .collect();
        let (mut cells, mut trails) = (Vec::new(), Vec::new());
        let nx = ((km / 2.0 + 500.0) / step_km).ceil() as i32;
        let ny = (700.0 / step_km).ceil() as i32;
        for (i, j) in (-nx..=nx).flat_map(|i| (-ny..=ny).map(move |j| (i, j))) {
            let (x, left_km) = (f64::from(i) * step_km, f64::from(j) * step_km);
            let on_line = mix(mid, (x / RE).cos(), along, (x / RE).sin());
            let up = mix(on_line, (left_km / RE).cos(), left, (left_km / RE).sin());
            let at = up.map(|v| v * (RE + h));
            let (to_me, to_dx) = (mix(a, RE, at, -1.0), mix(c, RE, at, -1.0));
            let (r1, r2) = (dot(to_me, to_me).sqrt(), dot(to_dx, to_dx).sqrt());
            let (t, r) = (to_me.map(|v| v / r1), to_dx.map(|v| v / r2));
            let (el1, el2) = (-dot(t, a), -dot(r, c)); // sines
            if el1 <= 0.0 || el2 <= 0.0 {
                continue; // under one of the horizons
            }
            let (el1, el2) = (el1.min(1.0).asin(), el2.min(1.0).asin());
            // The mirror rule: a trail works here when it is at right angles to t + r. `cos_phi` is
            // the cosine of half the angle between the rays.
            let both = mix(t, 1.0, r, 1.0);
            let cos_phi = dot(both, both).sqrt() / 2.0;
            let sin_phi = (1.0 - cos_phi * cos_phi).max(1e-12).sqrt();
            let bisector = unit(both);
            let e1 = unit(mix(t, 1.0, bisector, -dot(t, bisector)));
            let e2 = cross(bisector, e1);
            // Horizontal antennas: each takes its own part of what the trail sends on (eq. 6, with
            // the receiving antenna's polarization added).
            let polar = dot(unit(cross(a, t.map(|v| -v))), unit(cross(c, r.map(|v| -v)))).powi(2);
            let wave2 = wave * wave / (cos_phi * cos_phi); // wavelength squared times sec² phi
            let thick = (-8.0 * PI * PI * r0 * r0 / wave2).exp(); // eq. 7
            let lasts = (-32.0 * PI * PI * diffusion * FRAME_S / wave2).exp(); // eq. 8
            let gain = elevation_gain(el1, wave) * elevation_gain(el2, wave);
            let area = step_km * step_km * (left_km / RE).cos() * ((RE + h) / RE) * ((RE + h) / RE);
            let first = trails.len();
            for &(sin, cos) in &directions {
                let from = mix(e1, cos, e2, sin);
                // The meteor comes from above the horizon, and a steeper one leaves a denser trail
                // (Kaiser).
                let steep = dot(from, up);
                if steep <= 0.0 {
                    continue;
                }
                let k = 1.0 - (sin_phi * cos).powi(2);
                let zone = (wave * 1e3 * r1 * r2 / (r1 + r2) / k).sqrt(); // metres, eq. 3
                let forms = (-32.0 * PI * PI * diffusion_per_speed * zone / wave2).exp(); // eq. 8
                let power = gain * polar * thick * lasts * forms / (r1 * r2 * (r1 + r2) * k); // eq. 5
                                                                                              // How many trails of one direction have their mirror point in this cell: along a
                                                                                              // trail, the mirror condition changes at the rate k (r1 + r2) / (r1 r2), summed over
                                                                                              // the circle of directions at right angles to t + r.
                let mirrors = k * (r1 + r2) / (r1 * r2) / (2.0 * cos_phi);
                // Trails above a line density number as its inverse (eq. 1), so the count goes as the
                // square root of the power.
                let weight = mirrors * power.sqrt() * steep * area * turn;
                if weight > 0.0 {
                    trails.push(Trail { from, weight });
                }
            }
            cells.push(Cell {
                off_you: off_line(a, c, t.map(|v| -v)),
                off_they: off_line(c, a, r.map(|v| -v)),
                elev: el1,
                left_km,
                trails: first..trails.len(),
            });
        }
        Link { cells, trails, mid }
    }

    /// Per cell, the rate from the sporadics and from a shower, for antennas that hear all round.
    fn rates(&self, sky: &[Radiant]) -> Vec<(f64, f64)> {
        self.cells
            .iter()
            .map(|cell| {
                let (mut sporadic, mut shower) = (0.0, 0.0);
                for trail in &self.trails[cell.trails.clone()] {
                    for s in sky {
                        let Some((at, radius)) = s.at else {
                            sporadic += trail.weight * s.weight / (4.0 * PI);
                            continue;
                        };
                        // The small-angle square of the separation, over twice the radius squared.
                        let x = (1.0 - dot(trail.from, at)) / (radius * radius);
                        if x > 20.0 {
                            continue;
                        }
                        let r = trail.weight * s.weight * (-x).exp() / (2.0 * PI * radius * radius);
                        if s.shower.is_some() {
                            shower += r;
                        } else {
                            sporadic += r;
                        }
                    }
                }
                (sporadic, shower)
            })
            .collect()
    }

    /// Both beams turned by these angles off the direct line (radians, left +).
    fn aimed(&self, rates: &[f64], you: f64, they: f64) -> f64 {
        let gain = |off: f64, aim: f64| {
            let d = ((off - aim + PI).rem_euclid(2.0 * PI) - PI).abs();
            d.min(PI / 2.0).cos().powi(BEAM_AZ_POWER).max(0.01)
        };
        self.cells
            .iter()
            .zip(rates)
            .map(|(c, r)| r * gain(c.off_you, you) * gain(c.off_they, they))
            .sum()
    }

    /// The side of the line with more of the rate, and the middle of the rate on that side.
    fn spot(&self, rates: &[f64]) -> Spot {
        let side = |left: bool| {
            // A cell on the line itself counts half to each side.
            let on_side = |c: &Cell| match c.left_km {
                0.0 => 0.5,
                y => f64::from(u8::from((y > 0.0) == left)),
            };
            let mut s = Spot {
                left,
                share: 0.0,
                off_you: 0.0,
                off_they: 0.0,
                elev: 0.0,
            };
            for (c, r) in self.cells.iter().zip(rates) {
                let w = r * on_side(c);
                s.share += w;
                s.off_you += w * c.off_you;
                s.off_they += w * c.off_they;
                s.elev += w * c.elev;
            }
            let sum = s.share.max(f64::MIN_POSITIVE);
            s.off_you /= sum;
            s.off_they /= sum;
            s.elev /= sum;
            s.share /= rates.iter().sum::<f64>().max(f64::MIN_POSITIVE);
            s
        };
        let (l, r) = (side(true), side(false));
        if l.share >= r.share {
            l
        } else {
            r
        }
    }
}

/// Where the rate on one side of the line has its middle (radians, left +).
struct Spot {
    left: bool,
    share: f64,
    off_you: f64,
    off_they: f64,
    elev: f64,
}

/// The stand-in antenna's gain at an elevation: the ground lobe up to its first peak, flat above it,
/// times the Yagi's own vertical pattern.
fn elevation_gain(el: f64, wave: f64) -> f64 {
    let lobe = (2.0 * PI * ANTENNA_M / wave * el.sin()).min(PI / 2.0);
    lobe.sin().powi(2) * el.cos().powi(BEAM_EL_POWER)
}

/// The angle at `here` from the line to `there` to `ray`, along the ground (radians, left +).
fn off_line(here: V3, there: V3, ray: V3) -> f64 {
    let ahead = unit(mix(there, 1.0, here, -dot(there, here)));
    dot(ray, cross(here, ahead)).atan2(dot(ray, ahead))
}

/// One place meteors come from: its direction and radius (radians), `None` for everywhere.
struct Radiant {
    at: Option<(V3, f64)>,
    weight: f64,
    shower: Option<&'static Shower>,
}

fn everywhere(weight: f64) -> Radiant {
    Radiant {
        at: None,
        weight,
        shower: None,
    }
}

/// The showers within [`SHOWER_WINDOW_DEG`] of their peak at one instant.
fn showers_at(unix: i64) -> impl Iterator<Item = &'static Shower> {
    // The sun's longitude is of date and the calendar's are for the equinox of 2000.
    let sun_2000 = sun_at(unix).ecliptic_lon_deg
        - PRECESSION_DEG_PER_DAY * (unix as f64 / 86_400.0 - 10_957.5);
    SHOWERS.iter().filter(move |s| {
        ((sun_2000 - s.peak + 540.0).rem_euclid(360.0) - 180.0).abs() <= SHOWER_WINDOW_DEG
    })
}

/// The radiants at one instant, in earth-fixed directions. The sporadics' weights sum to 1.
fn sky_at(unix: i64) -> Vec<Radiant> {
    let sun = sun_at(unix).ecliptic_lon_deg;
    let (spin_sin, spin_cos) = gmst_rad(unix as f64).sin_cos();
    let earth = |v: V3| -> V3 {
        [
            v[0] * spin_cos + v[1] * spin_sin,
            v[1] * spin_cos - v[0] * spin_sin,
            v[2],
        ]
    };
    let (tilt_sin, tilt_cos) = OBLIQUITY_DEG.to_radians().sin_cos();
    let parts: f64 = SPORADICS.iter().map(|s| s.3).sum();
    let mut sky = vec![everywhere(DIFFUSE_SHARE)];
    sky.extend(SPORADICS.iter().map(|&(from_sun, lat, radius, share)| {
        let v = direction(lat, sun + from_sun);
        let v = [
            v[0],
            v[1] * tilt_cos - v[2] * tilt_sin,
            v[1] * tilt_sin + v[2] * tilt_cos,
        ];
        Radiant {
            at: Some((earth(v), radius.to_radians())),
            weight: (1.0 - DIFFUSE_SHARE) * share / parts,
            shower: None,
        }
    }));
    sky.extend(showers_at(unix).map(|s| Radiant {
        at: Some((
            earth(direction(s.dec, s.ra)),
            SHOWER_RADIUS_DEG.to_radians(),
        )),
        weight: s.zhr / SPORADIC_ZHR * (s.r / SPORADIC_R).powi(RADIO_FAINTER_MAG),
        shower: Some(s),
    }));
    sky
}

/// One hour's sums, the mean of its start and its middle.
struct HourSum {
    /// With both beams on the direct line: everything, and the shower's part.
    direct: f64,
    shower: f64,
    /// With both beams on the spot.
    aimed: f64,
    spot: Spot,
    /// The shower counted, and its radiant's elevation at mid-path (degrees).
    radiant: Option<(&'static Shower, f64)>,
}

fn hour_sum(link: &Link, unix: i64) -> HourSum {
    let skies = [sky_at(unix), sky_at(unix + 1800)];
    let [first, second] = skies.each_ref().map(|s| link.rates(s));
    let both: Vec<(f64, f64)> = first
        .iter()
        .zip(&second)
        .map(|(a, b)| ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0))
        .collect();
    let all: Vec<f64> = both.iter().map(|r| r.0 + r.1).collect();
    let shower: Vec<f64> = both.iter().map(|r| r.1).collect();
    let spot = link.spot(&all);
    HourSum {
        direct: link.aimed(&all, 0.0, 0.0),
        shower: link.aimed(&shower, 0.0, 0.0),
        aimed: link.aimed(&all, spot.off_you, spot.off_they),
        spot,
        radiant: skies.iter().flatten().find_map(|r| {
            let (at, _) = r.at?;
            Some((r.shower?, dot(at, link.mid).asin().to_degrees()))
        }),
    }
}

/// The big shower that counts in any of the 24 hours from the one `now` is in, by name: the one
/// [`meteor_hours`] names for any path. The snapshot carries it, for the band ladder.
pub fn shower_near_peak(now: i64) -> Option<&'static str> {
    let start = now - now.rem_euclid(3600);
    // By the half hour, as the sum reads the sky ([`hour_sum`]).
    let mut day = (0..48).flat_map(|k| showers_at(start + k * 1800));
    day.next().map(|s| s.name)
}

/// The next 24 hours of meteor scatter between `me` and `dx` (latitude, longitude in degrees), from
/// the hour `now` is in. `None` when one trail cannot span the path. Under about 300 km the trails
/// stand overhead and the answer means little: the caller refuses those.
pub fn meteor_hours(
    me: (f64, f64),
    dx: (f64, f64),
    band: MeteorBand,
    now: i64,
) -> Option<MeteorHours> {
    if haversine_km(me, dx) > band.limit_km() {
        return None;
    }
    let link = Link::new(me, dx, band, STEP_KM, DIRECTION_DEG);
    let start = now - now.rem_euclid(3600);
    let sums: Vec<HourSum> = (0..24).map(|h| hour_sum(&link, start + h * 3600)).collect();
    let most = |f: fn(&HourSum) -> f64| sums.iter().map(f).fold(0.0, f64::max);
    let (top, shower_top) = (most(|s| s.direct), most(|s| s.shower));
    if top <= 0.0 {
        return None;
    }
    let (there, back) = (bearing_deg(me, dx), bearing_deg(dx, me));
    let hours: Vec<MeteorHour> = (0i64..)
        .zip(&sums)
        .map(|(h, s)| {
            let score = 100.0 * s.direct / top;
            MeteorHour {
                unix: start + h * 3600,
                score: score.round() as u8,
                word: HourWord::of(score),
                side: compass_octant(there + if s.spot.left { -90.0 } else { 90.0 }),
                shower: s.shower > 0.0
                    && s.shower >= SHOWER_HOUR * shower_top
                    && s.shower >= SHOWER_COUNTS * s.direct,
            }
        })
        .collect();
    let now = &sums[0];
    // Left is anticlockwise, so it comes off the bearing. Whole degrees on both sides, so that the
    // bearing shown, less the turn shown, is the heading shown.
    let heading = |bearing: f64, off: f64| {
        (bearing.round() - off.to_degrees().round()).rem_euclid(360.0) as u16
    };
    let highest = sums
        .iter()
        .zip(&hours)
        .filter_map(|(s, h)| s.radiant.map(|(shower, elev)| (shower, elev, h)))
        .max_by(|a, b| a.1.total_cmp(&b.1));
    Some(MeteorHours {
        band,
        lift: now.spot.elev.to_degrees().round() as u16,
        turn: (now.aimed >= WORTH_TURNING * now.direct).then(|| Turn {
            off: now.spot.off_you.abs().to_degrees().round() as u16,
            you: heading(there, now.spot.off_you),
            they: heading(back, now.spot.off_they),
        }),
        shower: highest.map(|(shower, elev, h)| ShowerNote {
            name: shower.name,
            overhead_unix: (elev >= OVERHEAD_DEG && !h.shower).then_some(h.unix),
        }),
        hours,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::{days_from_civil, maidenhead_to_latlon};

    fn at(y: i64, m: u32, d: u32, hour: i64) -> i64 {
        days_from_civil(y, m, d) * 86_400 + hour * 3600
    }

    fn grid(g: &str) -> (f64, f64) {
        maidenhead_to_latlon(g).unwrap()
    }

    fn link(a: (f64, f64), b: (f64, f64), band: MeteorBand) -> Link {
        Link::new(a, b, band, STEP_KM, DIRECTION_DEG)
    }

    fn day(link: &Link, start: i64) -> Vec<HourSum> {
        (0..24).map(|h| hour_sum(link, start + h * 3600)).collect()
    }

    /// The hours (local solar at longitude 0 is UTC) with more of the trails on the left.
    fn left_hours(link: &Link, start: i64, hours: impl IntoIterator<Item = i64>) -> Vec<bool> {
        hours
            .into_iter()
            .map(|h| hour_sum(link, start + h * 3600).spot.left)
            .collect()
    }

    const SEASONS: [u32; 4] = [3, 6, 9, 12];

    #[test]
    fn the_hours_sides_and_angles_are_the_methods_own_figures() {
        // Six paths worked out by the program the method was designed and checked with.
        let text = include_str!("../tests/fixtures/meteor_hours.txt");
        let mut lines = text.lines().filter(|l| !l.starts_with('#'));
        let mut paths = 0;
        while let Some(head) = lines.next() {
            let f: Vec<&str> = head.split_whitespace().collect();
            let band = if f[4] == "2m" {
                MeteorBand::Two
            } else {
                MeteorBand::Six
            };
            let start: i64 = f[3].parse().unwrap();
            let (me, dx) = (grid(f[1]), grid(f[2]));
            let sums = day(&link(me, dx, band), start);
            let answer = meteor_hours(me, dx, band, start).unwrap();
            let top = sums.iter().map(|s| s.direct).fold(0.0, f64::max);
            for (h, s) in sums.iter().enumerate() {
                let w: Vec<&str> = lines.next().unwrap().split_whitespace().collect();
                let n = |i: usize| w[i].parse::<f64>().unwrap();
                let near = |what: &str, got: f64, want: f64, by: f64| {
                    assert!(
                        (got - want).abs() <= by,
                        "{head} {h}: {what} {got:.2}, not {want}"
                    );
                };
                near("score", 100.0 * s.direct / top, n(0), 5.0);
                near("shower share", 100.0 * s.shower / s.direct, n(6), 5.0);
                // Near an even split either side may lead, and the angles are then the other side's.
                if n(1) > 55.0 {
                    near("share", 100.0 * s.spot.share, n(1), 3.0);
                    assert_eq!(answer.hours[h].side, w[2], "{head} {h}");
                    near("your turn", s.spot.off_you.to_degrees(), n(3), 2.0);
                    near("their turn", s.spot.off_they.to_degrees(), n(4), 2.0);
                    near("gain", s.aimed / s.direct, n(5), 0.05);
                }
            }
            paths += 1;
        }
        assert_eq!(paths, 6);
    }

    #[test]
    fn from_the_other_end_the_hours_are_the_same_and_left_and_right_change_places() {
        let (a, b) = (grid("EN52"), grid("FM18"));
        let start = at(2027, 3, 10, 0);
        let here = day(&link(a, b, MeteorBand::Six), start);
        let there = day(&link(b, a, MeteorBand::Six), start);
        for (x, y) in here.iter().zip(&there) {
            assert!((x.direct / y.direct - 1.0).abs() < 1e-6);
            assert_ne!(x.spot.left, y.spot.left);
            assert!((x.spot.off_you - y.spot.off_they).abs() < 1e-6);
        }
    }

    #[test]
    fn on_a_north_south_path_the_west_side_leads_at_night_and_the_east_by_day() {
        // Worked from the south end, the west is on the left.
        let l = link((41.0, 0.0), (50.0, 0.0), MeteorBand::Six);
        for month in SEASONS {
            let start = at(2027, month, 10, 0);
            assert_eq!(
                left_hours(&l, start, [21, 22, 23, 0, 1, 2, 3]),
                [true; 7],
                "{month}"
            );
            assert_eq!(left_hours(&l, start, 9..16), [false; 7], "{month}");
        }
    }

    #[test]
    fn on_an_east_west_path_the_north_leads_in_the_morning_and_south_of_the_equator_the_south() {
        // Worked from the west end, the north is on the left.
        let north = link((45.0, -6.0), (45.0, 6.0), MeteorBand::Six);
        for month in [6, 9, 12] {
            let start = at(2027, month, 10, 0);
            assert_eq!(left_hours(&north, start, 2..10), [true; 8], "{month}");
        }
        let south = link((-45.0, -6.0), (-45.0, 6.0), MeteorBand::Six);
        for month in [6, 12] {
            let start = at(2027, month, 10, 0);
            assert_eq!(left_hours(&south, start, 2..10), [false; 8], "{month}");
        }
    }

    #[test]
    fn with_meteors_from_everywhere_the_best_strips_are_beside_the_line_and_mid_path_gets_nothing()
    {
        let l = link((45.0, -6.0), (45.0, 6.0), MeteorBand::Six);
        let rates: Vec<f64> = l.rates(&[everywhere(1.0)]).iter().map(|r| r.0).collect();
        let strip = |km: f64| -> f64 {
            l.cells
                .iter()
                .zip(&rates)
                .filter(|(c, _)| c.left_km == km)
                .map(|(_, r)| r)
                .sum()
        };
        let best = (0..=35)
            .map(|j| f64::from(j) * STEP_KM)
            .max_by(|a, b| strip(*a).total_cmp(&strip(*b)))
            .unwrap();
        assert!((50.0..=150.0).contains(&best), "{best} km");
        let mid = l
            .cells
            .iter()
            .zip(&rates)
            .filter(|(c, _)| {
                c.left_km == 0.0 && (c.off_you.abs() < 1e-6) && (c.off_they.abs() < 1e-6)
            })
            .map(|(_, r)| *r)
            .fold(f64::MAX, f64::min);
        let peak = rates.iter().copied().fold(0.0, f64::max);
        assert!(mid < peak / 1000.0, "{mid} of {peak}");
    }

    #[test]
    fn a_shower_adds_under_a_tenth_while_its_radiant_is_down_and_most_of_its_hours_while_up() {
        let l = link(grid("EN52"), grid("EM12"), MeteorBand::Two);
        let sums = day(&l, at(2027, 12, 14, 0));
        let down: Vec<f64> = sums
            .iter()
            .filter(|s| s.radiant.unwrap().1 < -10.0)
            .map(|s| s.shower / s.direct)
            .collect();
        assert!(
            !down.is_empty() && down.iter().all(|x| *x < 0.1),
            "{down:?}"
        );
        assert!(sums.iter().any(|s| s.shower > 0.9 * s.direct));
    }

    #[test]
    fn the_best_hour_is_in_the_morning_and_the_worst_late_in_the_day_every_month() {
        let l = link((45.0, -6.0), (45.0, 6.0), MeteorBand::Six);
        for month in 1..=12 {
            let sums = day(&l, at(2027, month, 10, 0));
            let hour = |best: bool| {
                (0..24)
                    .max_by(|a: &usize, b: &usize| {
                        let o = sums[*a].direct.total_cmp(&sums[*b].direct);
                        if best {
                            o
                        } else {
                            o.reverse()
                        }
                    })
                    .unwrap()
            };
            assert!(
                (2..=9).contains(&hour(true)),
                "{month}: best {}",
                hour(true)
            );
            assert!(
                (15..=21).contains(&hour(false)),
                "{month}: worst {}",
                hour(false)
            );
        }
    }

    #[test]
    fn a_path_one_trail_cannot_span_has_no_answer() {
        let now = at(2027, 6, 21, 0);
        let (me, far, near) = (grid("EN52"), grid("DM13"), grid("EM12"));
        assert!(meteor_hours(me, far, MeteorBand::Six, now).is_none());
        assert!(meteor_hours(me, near, MeteorBand::Six, now).is_some());
        assert!((MeteorBand::Six.limit_km() - 2188.0).abs() < 1.0);
        assert!((MeteorBand::Two.limit_km() - 2097.0).abs() < 1.0);
    }

    #[test]
    fn the_answer_starts_this_hour_and_says_a_turn_only_where_it_adds_a_quarter() {
        let (me, dx) = (grid("EN52"), grid("FM18"));
        let ask =
            |hour| meteor_hours(me, dx, MeteorBand::Six, at(2027, 3, 10, hour) + 1234).unwrap();
        // 14 UTC: turning adds a third. North is left of 110 degrees, and right of the way back.
        let a = ask(14);
        assert_eq!(a.hours.len(), 24);
        assert_eq!(a.hours[0].unix, at(2027, 3, 10, 14));
        assert_eq!(a.hours[0].word, HourWord::Best);
        assert_eq!(a.hours[0].side, "N");
        assert_eq!(
            a.turn,
            Some(Turn {
                off: 14,
                you: 96,
                they: 311
            })
        );
        assert_eq!(a.shower, None);
        // 19 UTC: it adds next to nothing.
        let b = ask(19);
        assert_eq!(b.turn, None);
        assert_eq!(b.hours[0].word, HourWord::Good);
        assert_eq!(b.hours[4].word, HourWord::Poor);
    }

    /// The first and the last half hour from `from` on in which this shower counts.
    fn window(name: &str, from: i64) -> (i64, i64) {
        let counted: Vec<i64> = (0..30 * 48)
            .map(|k| from + k * 1800)
            .filter(|t| {
                let sky = sky_at(*t);
                sky.iter().any(|r| r.shower.is_some_and(|s| s.name == name))
            })
            .collect();
        (counted[0], counted[counted.len() - 1])
    }

    #[test]
    fn a_shower_counts_from_a_day_before_to_a_day_after_the_hour_the_calendar_prints() {
        // The hours of the peaks (UTC) as the IMO's 2027 Meteor Shower Calendar prints them, to the
        // nearest hour. Its hour for the Eta Aquariids is left out: it is six hours from the
        // longitude printed beside it.
        for (name, month, day, hour) in [
            ("Quadrantids", 1, 4, 3),
            ("Lyrids", 4, 23, 2),
            ("Perseids", 8, 13, 8),
            ("Leonids", 11, 18, 6),
            ("Geminids", 12, 14, 20),
            ("Ursids", 12, 23, 4),
        ] {
            let peak = at(2027, month, day, hour);
            let (first, last) = window(name, peak - 15 * 86_400);
            let (before, after) = ((peak - first) / 3600, (last - peak) / 3600);
            assert!(
                (22..=26).contains(&before) && (22..=26).contains(&after),
                "{name}: {before} h before the peak to {after} h after"
            );
        }
    }

    #[test]
    fn the_calendars_longitudes_stay_those_of_the_year_2000() {
        // The equinox moves 0.70 degrees along the ecliptic in 50 years, which the sun takes 17 hours over.
        for (year, moved) in [(2000, 0.0), (2050, 0.70)] {
            let (first, last) = window("Geminids", at(year, 12, 1, 0));
            let of_date = sun_at((first + last) / 2).ecliptic_lon_deg;
            assert!(
                (of_date - 262.2 - moved).abs() < 0.05,
                "{year}: {of_date:.2}"
            );
        }
    }

    #[test]
    fn the_night_after_the_perseids_peak_still_has_their_hours() {
        // The peak is 13 August about 08 UTC.
        let ask = |day, hour| {
            let (me, dx) = (grid("EN52"), grid("FM18"));
            meteor_hours(me, dx, MeteorBand::Two, at(2027, 8, day, hour)).unwrap()
        };
        let evening = ask(13, 20);
        let best: Vec<i64> = evening
            .hours
            .iter()
            .filter(|h| h.word == HourWord::Best)
            .map(|h| (h.unix / 3600) % 24)
            .collect();
        assert_eq!(best, [3, 4, 5, 6, 7]);
        assert_eq!(ask(14, 0).shower.unwrap().name, "Perseids");
        assert_eq!(ask(14, 12).shower, None);
    }

    #[test]
    fn the_southern_delta_aquariids_are_named_south_of_the_equator() {
        // Sydney to the north-west, 800 km. At the sun's longitude of 128 degrees a radiant at 340
        // degrees of right ascension is highest 14 hours after the sun: 02 local solar time, 16 UTC.
        let start = at(2027, 7, 31, 0);
        let a = meteor_hours((-33.9, 151.2), (-28.7, 145.3), MeteorBand::Two, start).unwrap();
        assert_eq!(
            a.shower,
            Some(ShowerNote {
                name: "Southern Delta Aquariids",
                overhead_unix: Some(start + 16 * 3600),
            })
        );
    }

    #[test]
    fn every_shower_the_calendar_rates_at_ten_or_more_is_in_the_list_and_no_weaker_one() {
        // The calendar's working list (table 5) in its order, with the rate at the peak; 0 where it
        // gives none, for a shower that comes only in some years.
        const CALENDAR: &str = "Quadrantids 80, Gamma Ursae Minorids 3, Alpha Centaurids 6, \
            Lyrids 18, Pi Puppids 0, Eta Aquariids 50, Eta Lyrids 3, Arietids 30, June Bootids 0, \
            July Pegasids 3, July Gamma Draconids 5, Alpha Capricornids 5, \
            Southern Delta Aquariids 25, Eta Eridanids 3, Perseids 110, Kappa Cygnids 3, \
            Aurigids 6, September Epsilon Perseids 8, September Lyncids 3, Sextantids 5, \
            October Camelopardalids 5, Draconids 5, Epsilon Geminids 3, Orionids 20, \
            Leonis Minorids 2, Southern Taurids 7, Northern Taurids 5, Leonids 15, \
            Alpha Monocerotids 0, November Orionids 3, Phoenicids 0, Andromedids 5, \
            Puppid-Velids 10, Monocerotids 3, Sigma Hydrids 7, Geminids 150, Ursids 10, \
            Comae Berenicids 3";
        let big: Vec<(&str, f64)> = CALENDAR
            .split(", ")
            .map(|row| row.rsplit_once(' ').unwrap())
            .map(|(name, rate)| (name, rate.parse().unwrap()))
            // No peak to be near: the calendar's date for these is "not necessarily a true maximum".
            .filter(|(name, rate)| *rate >= 10.0 && *name != "Puppid-Velids")
            .collect();
        let mut listed: Vec<(&str, f64)> = SHOWERS.iter().map(|s| (s.name, s.zhr)).collect();
        // The calendar's year begins in January, the longitudes at the March equinox.
        listed.sort_by(|a, b| {
            let place = |n: &str| big.iter().position(|(name, _)| *name == n);
            place(a.0).cmp(&place(b.0))
        });
        assert_eq!(listed, big);
    }

    /// 2026 to 2035, by the half hour: the shower the sum counts at each.
    fn ten_years() -> (i64, Vec<Option<&'static str>>) {
        let (from, to) = (at(2026, 1, 1, 0), at(2036, 1, 2, 0));
        let counted = (from..to)
            .step_by(1800)
            .map(|t| sky_at(t).iter().find_map(|r| Some(r.shower?.name)))
            .collect();
        (from, counted)
    }

    #[test]
    fn the_name_without_a_path_is_the_answers_own_at_every_hour_of_ten_years() {
        let (from, counted) = ten_years();
        let mut named = Vec::new();
        for (h, day) in (0i64..).zip(counted.windows(48).step_by(2)) {
            let now = from + h * 3600 + 1234;
            let name = shower_near_peak(now);
            assert_eq!(name, day.iter().flatten().next().copied(), "{now}");
            named.push(name);
        }
        named.dedup();
        // Each of the ten, once a year.
        assert_eq!(named.iter().flatten().count(), 100);
    }

    #[test]
    fn the_name_without_a_path_comes_and_goes_with_the_answers_own() {
        let (me, dx) = (grid("EN52"), grid("EM12"));
        let hours: Vec<i64> = (0..365 * 24)
            .map(|h| at(2027, 1, 1, 0) + h * 3600)
            .collect();
        let mut edges = 0;
        for w in hours.windows(2) {
            if shower_near_peak(w[0]) == shower_near_peak(w[1]) {
                continue;
            }
            edges += 1;
            for t in w {
                let answer = meteor_hours(me, dx, MeteorBand::Two, *t).unwrap();
                assert_eq!(shower_near_peak(*t), answer.shower.map(|s| s.name), "{t}");
            }
        }
        assert_eq!(edges, 20);
    }

    #[test]
    fn the_eight_long_known_showers_are_named_at_their_published_peaks_in_ten_years() {
        // The peaks (UTC) in the International Meteor Organization's 2027 Meteor Shower Calendar, to
        // the nearest hour; noon for the two whose day alone is used. The sun is back at the same
        // place among the stars after a sidereal year.
        const SIDEREAL_YEAR_S: f64 = 365.256_36 * 86_400.0;
        for (name, month, day, hour) in [
            ("Quadrantids", 1, 4, 3),
            ("Lyrids", 4, 23, 2),
            ("Eta Aquariids", 5, 6, 12),
            ("Perseids", 8, 13, 8),
            ("Orionids", 10, 22, 12),
            ("Leonids", 11, 18, 6),
            ("Geminids", 12, 14, 20),
            ("Ursids", 12, 23, 4),
        ] {
            for year in -1..=8 {
                let peak = at(2027, month, day, hour) + (f64::from(year) * SIDEREAL_YEAR_S) as i64;
                let named = |days: i64| shower_near_peak(peak + days * 86_400);
                assert_eq!(named(0), Some(name), "{}", 2027 + year);
                assert_eq!(
                    (named(-4), named(3)),
                    (None, None),
                    "{name} {}",
                    2027 + year
                );
            }
        }
    }

    #[test]
    fn a_shower_near_its_peak_is_named_with_its_own_hours_on_this_path() {
        let start = at(2027, 12, 14, 0);
        let a = meteor_hours(grid("EN52"), grid("EM12"), MeteorBand::Two, start).unwrap();
        let hours: Vec<usize> = (0..24).filter(|h| a.hours[*h].shower).collect();
        assert_eq!(hours, [2, 3, 4, 5, 11, 12, 13, 14]);
        assert_eq!(
            a.shower,
            Some(ShowerNote {
                name: "Geminids",
                overhead_unix: Some(start + 8 * 3600),
            })
        );
    }
}
