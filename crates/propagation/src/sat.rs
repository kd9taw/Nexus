//! Satellite geometry — sub-satellite points and pass predictions for the
//! amateur birds, from Two-Line Element sets.
//!
//! Everything here is **pure math** over caller-supplied TLEs: the orbital
//! propagation is the `sgp4` crate (a pure-Rust SGP4/SDP4 validated against the
//! official AIAA-2006-6753 test vectors), and the frame work below turns its
//! TEME state into what a map layer and a "next passes" pane need. No network,
//! no fabricated data — a TLE the propagator rejects (decayed/garbage elements)
//! yields `None`/empty, never a guessed position. The live Celestrak fetch lives
//! in [`crate::live::tle`].
//!
//! ## Frames
//! `sgp4` returns position in the **TEME** frame (True Equator, Mean Equinox of
//! date), km. To get a ground point we rotate TEME → an Earth-fixed frame by the
//! Greenwich Mean Sidereal Time about the pole, then convert to geodetic
//! (WGS84). Polar motion and the equation-of-equinoxes nutation terms between
//! TEME and true ECEF are ignored — they are sub-0.01°, far below what a ham
//! antenna or a "point NW" call needs, and the subpoint and the observer look
//! angles use the *same* rotated frame so they stay self-consistent.
//!
//! GMST is the IAU-1982 form (Vallado, *Fundamentals of Astrodynamics and
//! Applications*, eq. 3-47), UT1 approximated by UTC (the sub-second DUT1 is
//! negligible here). Look angles are the standard SEZ (South-East-Zenith)
//! topocentric transform (Vallado §4.4).

use serde::{Deserialize, Serialize};

use crate::geo::days_from_civil;

/// WGS84 ellipsoid: equatorial radius (km) and flattening.
const WGS84_A_KM: f64 = 6378.137;
const WGS84_F: f64 = 1.0 / 298.257_223_563;

/// A satellite's orbital elements as the two (optionally three) lines Celestrak
/// serves. Kept as raw text so the pure math and the fetch/parse layer share one
/// type; `sgp4` re-parses the lines on demand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tle {
    /// The object name (the "0 " / bare name line above the element lines).
    pub name: String,
    /// TLE line 1 (69 ASCII chars beginning `1 `).
    pub line1: String,
    /// TLE line 2 (69 ASCII chars beginning `2 `).
    pub line2: String,
}

/// One workable pass of a satellite over an observer: rise (AOS) to set (LOS),
/// how high it climbs, and the azimuths to point at rise and set.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pass {
    /// Acquisition of signal — the horizon-rise time (unix seconds, UTC).
    pub aos_unix: i64,
    /// Loss of signal — the horizon-set time (unix seconds, UTC).
    pub los_unix: i64,
    /// Peak elevation reached during the pass (degrees above the horizon).
    pub max_el_deg: f64,
    /// Compass azimuth to the bird at AOS (degrees, 0 = N, clockwise).
    pub aos_az_deg: f64,
    /// Compass azimuth to the bird at LOS (degrees, 0 = N, clockwise).
    pub los_az_deg: f64,
}

/// The sub-satellite point (geodetic latitude °, longitude ° in −180..180, and
/// altitude km above the WGS84 ellipsoid) at a UTC instant. `None` if the TLE is
/// unparseable or the propagation diverges (decayed/invalid elements).
pub fn subpoint(tle: &Tle, unix: i64) -> Option<(f64, f64, f64)> {
    let (constants, epoch_unix) = prepare(tle)?;
    let ecef = sat_ecef(&constants, epoch_unix, unix as f64)?;
    Some(ecef_to_geodetic(ecef))
}

/// The ground track around an instant: sub-satellite points from
/// `unix - back_secs` to `unix + ahead_secs`, one per `step_secs`, as
/// `(t, lat°, lon° −180..180)`. The TLE is parsed ONCE (a per-point
/// [`subpoint`] loop would re-parse elements every sample — this is the batch
/// path the map's trail/projection layer uses). Points where the propagation
/// diverges are simply skipped. Empty if the TLE is unparseable.
pub fn track(
    tle: &Tle,
    unix: i64,
    back_secs: i64,
    ahead_secs: i64,
    step_secs: i64,
) -> Vec<(i64, f64, f64)> {
    let Some((constants, epoch_unix)) = prepare(tle) else {
        return Vec::new();
    };
    let step = step_secs.max(10);
    let mut out = Vec::with_capacity(((back_secs + ahead_secs) / step + 1) as usize);
    let mut t = unix - back_secs;
    while t <= unix + ahead_secs {
        if let Some(ecef) = sat_ecef(&constants, epoch_unix, t as f64) {
            let (lat, lon, _alt) = ecef_to_geodetic(ecef);
            out.push((t, lat, lon));
        }
        t += step;
    }
    out
}

/// The next passes of `tle` over `observer` (geodetic lat, lon in degrees) in the
/// `[from_unix, from_unix + hours·3600)` window.
///
/// A pass is any interval the bird is above the horizon (elevation > 0). The
/// scan steps one minute at a time (ample for a ~10-minute LEO pass), then
/// refines each horizon crossing to 10-second resolution for the AOS/LOS times
/// and azimuths — no root-finding, per the spec. Peak elevation is the maximum
/// over the minute samples. Callers filter to a minimum elevation for display;
/// this returns every above-horizon pass so a grazer isn't silently dropped.
///
/// Empty if the TLE is unparseable/decayed. These are **geometry only** — no
/// claim the transponder is on; that needs a separate status feed.
pub fn passes(tle: &Tle, observer: (f64, f64), from_unix: i64, hours: u32) -> Vec<Pass> {
    let Some((constants, epoch_unix)) = prepare(tle) else {
        return Vec::new();
    };
    let (obs_lat_deg, obs_lon_deg) = observer;
    let obs_ecef = geodetic_to_ecef(obs_lat_deg, obs_lon_deg, 0.0);
    let obs_lat = obs_lat_deg.to_radians();
    let obs_lon = obs_lon_deg.to_radians();
    let end = from_unix + hours as i64 * 3600;

    // Elevation/azimuth of the bird from the observer at a given instant.
    let look = |unix: i64| -> Option<(f64, f64)> {
        let sat = sat_ecef(&constants, epoch_unix, unix as f64)?;
        Some(look_angles(sat, obs_ecef, obs_lat, obs_lon))
    };

    let mut out = Vec::new();
    let mut in_pass = false;
    let mut aos_unix = from_unix;
    let mut aos_az = 0.0;
    let mut max_el = f64::MIN;

    let mut prev_unix = from_unix;
    let (mut prev_el, first_az) = look(from_unix).unwrap_or((-90.0, 0.0));
    // Already above the horizon at the window start: a pass in progress whose
    // true AOS is before the window — report it from the window edge.
    if prev_el > 0.0 {
        in_pass = true;
        aos_unix = from_unix;
        aos_az = first_az;
        max_el = prev_el;
    }

    let mut t = from_unix + 60;
    while t <= end {
        let Some((el, _az)) = look(t) else {
            // A single divergent step: keep scanning rather than truncate.
            prev_unix = t;
            t += 60;
            continue;
        };
        if !in_pass {
            if prev_el <= 0.0 && el > 0.0 {
                // Upward crossing between prev_unix and t → refine AOS to 10 s.
                let (au, aa) = refine_crossing(&look, prev_unix, t, true);
                in_pass = true;
                aos_unix = au;
                aos_az = aa;
                max_el = el;
            }
        } else {
            if el > max_el {
                max_el = el;
            }
            if el <= 0.0 {
                // Downward crossing → refine LOS to 10 s and close the pass.
                let (lu, la) = refine_crossing(&look, prev_unix, t, false);
                out.push(Pass {
                    aos_unix,
                    los_unix: lu,
                    max_el_deg: max_el,
                    aos_az_deg: aos_az,
                    los_az_deg: la,
                });
                in_pass = false;
                max_el = f64::MIN;
            }
        }
        prev_unix = t;
        prev_el = el;
        t += 60;
    }
    // A pass still open at the window end: close it honestly at the boundary.
    if in_pass {
        let la = look(prev_unix).map(|(_, a)| a).unwrap_or(0.0);
        out.push(Pass {
            aos_unix,
            los_unix: prev_unix,
            max_el_deg: max_el,
            aos_az_deg: aos_az,
            los_az_deg: la,
        });
    }
    out
}

/// Azimuth and elevation of `tle` seen from `observer` (geodetic lat, lon in
/// degrees) at `unix`, as `(azimuth °, elevation °)` — azimuth 0 = N clockwise,
/// elevation ° above the horizon (negative = below). The one-shot form of the
/// same propagate-then-SEZ transform [`passes`] runs at every step, so a map
/// hover or a rotor's "point at it now" reads a single instant directly. `None`
/// if the TLE is unparseable or the propagation diverges at `unix`.
pub fn look_at(tle: &Tle, observer: (f64, f64), unix: i64) -> Option<(f64, f64)> {
    let (constants, epoch_unix) = prepare(tle)?;
    let (obs_lat_deg, obs_lon_deg) = observer;
    let obs_ecef = geodetic_to_ecef(obs_lat_deg, obs_lon_deg, 0.0);
    let sat = sat_ecef(&constants, epoch_unix, unix as f64)?;
    let (el, az) = look_angles(
        sat,
        obs_ecef,
        obs_lat_deg.to_radians(),
        obs_lon_deg.to_radians(),
    );
    Some((az, el))
}

/// Slant range and RANGE-RATE of `tle` from `observer` at `unix` —
/// `(range km, range-rate km/s)`, the two numbers Doppler correction is built
/// from. `None` if the TLE is unparseable or the propagation diverges.
///
/// ⭐ SIGN CONVENTION, asserted by test: range-rate is **POSITIVE while the
/// satellite is RECEDING** (range increasing). A receding bird's signal arrives
/// LOW, so the downlink correction is `f × (1 − ṙ/c)`. Getting this backwards is
/// invisible in review and doubles the error on the air, which is why the
/// convention is pinned here rather than left to the caller.
///
/// The observer is NOT stationary: the ground station rotates with the Earth at
/// up to ~0.46 km/s at the equator, which is ~10% of a LEO range-rate and tens of
/// hertz at 435 MHz — real error, not rounding. Both bodies' velocities are
/// therefore taken in the Earth-fixed frame: the satellite's TEME velocity is
/// rotated to ECEF *and* corrected for the frame's own rotation
/// (`v_ecef = R(θ)·v_teme − ω × r_ecef`), and the observer's Earth-fixed velocity
/// is then identically zero.
pub fn range_rate(tle: &Tle, observer: (f64, f64), unix: i64) -> Option<(f64, f64)> {
    range_rate_at(tle, observer, unix as f64)
}

/// [`range_rate`] at a SUB-SECOND instant.
///
/// Whole seconds are fine for pointing a rotator — a mount's own resolution is
/// a degree or two, and a satellite moves far less than that in a second. They
/// are not fine for Doppler: the shift changes by up to ~100 Hz per second on
/// a 70 cm LEO downlink around closest approach, so evaluating half a second
/// off is tens of hertz of avoidable error in exactly the part of the pass
/// where the correction matters most.
///
/// The two entry points share one implementation; this is the honest one to
/// measure a predictor against, because otherwise the comparison is dominated
/// by our own time quantisation rather than by the geometry under test.
pub fn range_rate_at(tle: &Tle, observer: (f64, f64), unix_secs: f64) -> Option<(f64, f64)> {
    let (constants, epoch_unix) = prepare(tle)?;
    let (obs_lat_deg, obs_lon_deg) = observer;
    let obs = geodetic_to_ecef(obs_lat_deg, obs_lon_deg, 0.0);
    let (sat, vel) = sat_ecef_with_velocity(&constants, epoch_unix, unix_secs)?;

    let d = [sat[0] - obs[0], sat[1] - obs[1], sat[2] - obs[2]];
    let range = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
    if !(range.is_finite() && range > 0.0) {
        return None;
    }
    // ṙ = (d · v) / |d| — the component of relative velocity along the line of
    // sight. The observer is fixed in this frame, so relative velocity IS `vel`.
    let rate = (d[0] * vel[0] + d[1] * vel[1] + d[2] * vel[2]) / range;
    rate.is_finite().then_some((range, rate))
}

/// Sampled look-angle trajectory of `tle` over `observer` from `aos_unix` to
/// `los_unix` **inclusive**, one `(unix, azimuth °, elevation °)` per `step_secs`
/// (clamped to ≥ 5 s so a zero step can't spin). The TLE is parsed ONCE — this is
/// the batch path a polar-plot trajectory and a rotor tracking loop share, so a
/// per-sample [`look_at`] loop (which re-parses elements each call) is avoided.
/// The `los_unix` endpoint is always sampled even when the stride overshoots it.
/// Samples where the propagation diverges are skipped; empty if the TLE is
/// unusable.
pub fn pass_track(
    tle: &Tle,
    observer: (f64, f64),
    aos_unix: i64,
    los_unix: i64,
    step_secs: u32,
) -> Vec<(i64, f64, f64)> {
    let Some((constants, epoch_unix)) = prepare(tle) else {
        return Vec::new();
    };
    let (obs_lat_deg, obs_lon_deg) = observer;
    let obs_ecef = geodetic_to_ecef(obs_lat_deg, obs_lon_deg, 0.0);
    let obs_lat = obs_lat_deg.to_radians();
    let obs_lon = obs_lon_deg.to_radians();
    let step = step_secs.max(5) as i64;
    let sample = |t: i64| -> Option<(i64, f64, f64)> {
        let sat = sat_ecef(&constants, epoch_unix, t as f64)?;
        let (el, az) = look_angles(sat, obs_ecef, obs_lat, obs_lon);
        Some((t, az, el))
    };

    let mut out = Vec::new();
    let mut t = aos_unix;
    loop {
        if let Some(s) = sample(t) {
            out.push(s);
        }
        if t >= los_unix {
            break;
        }
        // Clamp the last stride onto LOS so the endpoint is always represented.
        t = (t + step).min(los_unix);
    }
    out
}

/// The range rate (km/s, positive while the bird recedes: [`range_rate`]'s convention) at the
/// three instants a pass is planned by: its rise (`aos_unix`), its closest approach, and its set
/// (`los_unix`), each as `(unix, km/s)`.
///
/// The closest approach is the whole second of the pass at which the range is smallest, found
/// on a 5 s walk refined to 1 s round its minimum: it is where the Doppler shift passes
/// through zero, and it need not be the instant of peak elevation's sample on a coarser track. `None` when the window is empty or
/// the element set cannot be propagated across it.
///
/// For PLANNING a pass (a frequency table). Steering a radio through one reads
/// [`range_rate_at`] every tick, never this.
pub fn pass_rates(
    tle: &Tle,
    observer: (f64, f64),
    aos_unix: i64,
    los_unix: i64,
) -> Option<[(i64, f64); 3]> {
    if los_unix <= aos_unix {
        return None;
    }
    // The elements are parsed ONCE for the whole walk (a pass is hundreds of samples, a
    // high bird's thousands). The line-of-sight math is [`range_rate_at`]'s own, restated
    // on the parsed constants; the test holds the two equal to the bit.
    let (constants, epoch_unix) = prepare(tle)?;
    let obs = geodetic_to_ecef(observer.0, observer.1, 0.0);
    let at = |t: i64| -> Option<(f64, f64)> {
        let (sat, vel) = sat_ecef_with_velocity(&constants, epoch_unix, t as f64)?;
        let d = [sat[0] - obs[0], sat[1] - obs[1], sat[2] - obs[2]];
        let range = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
        if !(range.is_finite() && range > 0.0) {
            return None;
        }
        let rate = (d[0] * vel[0] + d[1] * vel[1] + d[2] * vel[2]) / range;
        rate.is_finite().then_some((range, rate))
    };
    let (_, rise) = at(aos_unix)?;
    let (_, set) = at(los_unix)?;
    // Coarse, then to the second round the coarse minimum.
    const COARSE_SECS: i64 = 5;
    let mut near = (aos_unix, f64::INFINITY);
    let mut t = aos_unix;
    while t <= los_unix {
        let (range, _) = at(t)?;
        if range < near.1 {
            near = (t, range);
        }
        t += COARSE_SECS;
    }
    let lo = (near.0 - COARSE_SECS).max(aos_unix);
    let hi = (near.0 + COARSE_SECS).min(los_unix);
    for t in lo..=hi {
        let (range, _) = at(t)?;
        if range < near.1 {
            near = (t, range);
        }
    }
    let (_, at_tca) = at(near.0)?;
    Some([(aos_unix, rise), (near.0, at_tca), (los_unix, set)])
}

/// The epoch of a TLE (unix seconds, fractional) from line 1's columns 19–32:
/// a two-digit year (57–99 ⇒ 19xx, 00–56 ⇒ 20xx, the conventional window) and
/// a fractional day-of-year. `None` if the line is too short or the columns
/// don't parse. The one epoch parser the age/currency surfaces share — pinned
/// against [`prepare`]'s sgp4-derived epoch by test (they must agree to <1 ms
/// on a real corpus, or two parts of the app would claim two different ages
/// for the same bird).
pub fn tle_epoch_unix(line1: &str) -> Option<f64> {
    let l = line1.trim_end();
    let yy: i64 = l.get(18..20)?.trim().parse().ok()?;
    let doy: f64 = l.get(20..32)?.trim().parse().ok()?;
    if !(doy.is_finite() && doy >= 1.0) {
        return None;
    }
    let year = if yy < 57 { 2000 + yy } else { 1900 + yy };
    // Day-of-year 1.0 is Jan 1 00:00 UTC, so seconds-into-year = (doy − 1)·86400.
    Some(days_from_civil(year, 1, 1) as f64 * 86_400.0 + (doy - 1.0) * 86_400.0)
}

/// Age (days) of a TLE from its epoch field on line 1, relative to `now_unix`.
/// `None` if line 1 is too short or the epoch columns don't parse. The honesty
/// gate uses this: stale elements (>14 d) get a badge, very stale (>30 d) are
/// treated as no-data (SGP4 accuracy decays hard past a couple of weeks).
pub fn tle_age_days(line1: &str, now_unix: i64) -> Option<f64> {
    Some((now_unix as f64 - tle_epoch_unix(line1)?) / 86_400.0)
}

/// The NORAD catalog number from TLE line 1 (columns 3–7, i.e. `&line1[2..7]`
/// trimmed). `None` if the line is too short or those columns aren't a number.
/// This keys a bird's elements to its SatNOGS transmitter/status record.
///
/// ALPHA-5. The field is five columns wide and the catalog has passed 99999,
/// so for objects 100000–339999 Space-Track writes the FIRST character as a
/// capital letter worth 10–33 ten-thousands, skipping I and O (A=10 … H=17,
/// J=18 … N=22, P=23 … Z=33; space-track.org/documentation, "Alpha-5"):
/// TITANIA, 100900, is `A0900`. A plain digit field reads exactly as before.
/// The sgp4 crate decodes the same scheme when it builds the propagator, so
/// the number here and the one the math checks line 2 against always agree,
/// and every caller keys the bird by the same id the mirror catalog uses.
pub fn norad_id(line1: &str) -> Option<u32> {
    let field = line1.get(2..7)?.trim();
    let mut chars = field.chars();
    let lead = chars.next()?;
    // 'A'..='Z' minus I and O, in order: index + 10 is the leading value.
    const ALPHA5: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    match ALPHA5.find(lead) {
        Some(i) if field.len() == 5 && chars.all(|c| c.is_ascii_digit()) => {
            Some((i as u32 + 10) * 10_000 + field[1..].parse::<u32>().ok()?)
        }
        Some(_) => None,
        None => field.parse().ok(),
    }
}

/// Whether sgp4 can actually build a propagator from these lines — the
/// TLE-validation gate's "will this bird compute" check (parse + constants
/// only, no propagation). A bird failing this would render as silent no-data
/// everywhere downstream, so the validator drops it up front, by name.
pub fn sgp4_constructible(tle: &Tle) -> bool {
    prepare(tle).is_some()
}

// --- internals ---------------------------------------------------------------

/// Parse the TLE into propagator constants + its epoch as unix seconds. `None`
/// on any parse/element error (the caller degrades to no-data).
///
/// ⭐ The epoch is FRACTIONAL and must stay that way. A TLE states its epoch as a
/// fractional day-of-year with eight decimals (`26211.01342813`) — sub-millisecond
/// resolution — and the fractional second is effectively arbitrary from one
/// element set to the next. Truncating it to a whole second (`.timestamp()`)
/// shifts the whole propagation by up to 1 s, and a LEO covers ~7.6 km in that
/// second: kilometres of position error, and up to ~0.05 km/s of range-rate,
/// which is ~75 Hz at 435 MHz and over 1.5 kHz on a 10 GHz downlink.
///
/// This was a real bug, found by `tests/sat_doppler_real.rs` comparing against
/// recorded carriers — the error tracked the discarded fraction with r = 0.96.
/// It is invisible to a model-versus-model check whose reference is fed the same
/// truncated epoch, and invisible in review because the resulting Doppler curve
/// still looks perfectly smooth.
fn prepare(tle: &Tle) -> Option<(sgp4::Constants, f64)> {
    let elements = sgp4::Elements::from_tle(
        Some(tle.name.clone()),
        tle.line1.trim_end().as_bytes(),
        tle.line2.trim_end().as_bytes(),
    )
    .ok()?;
    let constants = sgp4::Constants::from_elements(&elements).ok()?;
    // Microseconds, then to seconds: exact in f64 for any plausible epoch
    // (~1.8e15 µs today, well inside f64's 2^53 integer range).
    let epoch_unix = elements.datetime.and_utc().timestamp_micros() as f64 / 1e6;
    Some((constants, epoch_unix))
}

/// Propagate to `unix` and rotate the TEME position into the Earth-fixed frame.
/// `None` if the elements diverge at this time.
fn sat_ecef(constants: &sgp4::Constants, epoch_unix: f64, unix: f64) -> Option<[f64; 3]> {
    let minutes = (unix - epoch_unix) / 60.0;
    let prediction = constants.propagate(sgp4::MinutesSinceEpoch(minutes)).ok()?;
    let [x, y, z] = prediction.position;
    // TEME → ECEF: rotate about the pole by +GMST (R3(θ)). z is preserved.
    let (s, c) = gmst_rad(unix).sin_cos();
    Some([x * c + y * s, -x * s + y * c, z])
}

/// Earth's rotation rate (rad/s) — the sidereal rate, not 2π/86400. Used to take
/// the TEME→ECEF frame rotation out of the satellite's velocity.
const EARTH_ROT_RAD_S: f64 = 7.292_115_146_7e-5;

/// [`sat_ecef`] plus the Earth-fixed VELOCITY (km/s) at the same instant.
///
/// Rotating a TEME velocity into ECEF is not just `R3(θ)·v`: the target frame is
/// itself rotating, so the frame's contribution `ω × r` must be removed, or the
/// result carries a spurious ~0.46 km/s tangential term at LEO altitudes.
fn sat_ecef_with_velocity(
    constants: &sgp4::Constants,
    epoch_unix: f64,
    unix: f64,
) -> Option<([f64; 3], [f64; 3])> {
    let minutes = (unix - epoch_unix) / 60.0;
    let prediction = constants.propagate(sgp4::MinutesSinceEpoch(minutes)).ok()?;
    let [x, y, z] = prediction.position;
    let [vx, vy, vz] = prediction.velocity;
    let (s, c) = gmst_rad(unix).sin_cos();
    // Same R3(θ) rotation `sat_ecef` applies, to both vectors.
    let r = [x * c + y * s, -x * s + y * c, z];
    let v_rot = [vx * c + vy * s, -vx * s + vy * c, vz];
    // …then subtract the frame rotation: ω × r with ω = (0, 0, ω_e).
    let v = [
        v_rot[0] + EARTH_ROT_RAD_S * r[1],
        v_rot[1] - EARTH_ROT_RAD_S * r[0],
        v_rot[2],
    ];
    (r.iter().chain(v.iter()).all(|c| c.is_finite())).then_some((r, v))
}

/// Greenwich Mean Sidereal Time (radians, 0..2π) at a UTC instant, IAU-1982.
pub(crate) fn gmst_rad(unix: f64) -> f64 {
    // Julian date (UT1 ≈ UTC) and centuries since J2000.0.
    let jd = unix / 86_400.0 + 2_440_587.5;
    let d = jd - 2_451_545.0;
    let t = d / 36_525.0;
    // Vallado eq. 3-47, degrees.
    let deg =
        280.460_618_37 + 360.985_647_366_29 * d + 0.000_387_933 * t * t - t * t * t / 38_710_000.0;
    deg.rem_euclid(360.0).to_radians()
}

/// Earth-fixed (x, y, z) km → geodetic (lat °, lon ° in −180..180, alt km) on the
/// WGS84 ellipsoid, via the standard iterative latitude solution (converges in a
/// few steps for near-Earth orbits).
fn ecef_to_geodetic(ecef: [f64; 3]) -> (f64, f64, f64) {
    let [x, y, z] = ecef;
    let e2 = WGS84_F * (2.0 - WGS84_F);
    let lon = y.atan2(x);
    let p = (x * x + y * y).sqrt();
    let mut lat = z.atan2(p * (1.0 - e2)); // initial guess
    let mut n = WGS84_A_KM;
    for _ in 0..6 {
        let sin_lat = lat.sin();
        n = WGS84_A_KM / (1.0 - e2 * sin_lat * sin_lat).sqrt();
        lat = (z + e2 * n * sin_lat).atan2(p);
    }
    // Altitude: p/cos(lat) is ill-conditioned near the poles, so switch forms.
    let alt = if lat.cos().abs() > 0.1 {
        p / lat.cos() - n
    } else {
        z / lat.sin() - n * (1.0 - e2)
    };
    let lon_deg = (lon.to_degrees() + 180.0).rem_euclid(360.0) - 180.0;
    (lat.to_degrees(), lon_deg, alt)
}

/// Geodetic (lat °, lon °, alt km) → Earth-fixed (x, y, z) km on WGS84.
fn geodetic_to_ecef(lat_deg: f64, lon_deg: f64, alt_km: f64) -> [f64; 3] {
    let e2 = WGS84_F * (2.0 - WGS84_F);
    let (lat, lon) = (lat_deg.to_radians(), lon_deg.to_radians());
    let sin_lat = lat.sin();
    let cos_lat = lat.cos();
    let n = WGS84_A_KM / (1.0 - e2 * sin_lat * sin_lat).sqrt();
    [
        (n + alt_km) * cos_lat * lon.cos(),
        (n + alt_km) * cos_lat * lon.sin(),
        (n * (1.0 - e2) + alt_km) * sin_lat,
    ]
}

/// Elevation (° above horizon) and azimuth (°, 0 = N clockwise) of an Earth-fixed
/// satellite point from an Earth-fixed observer whose geodetic lat/lon (radians)
/// are given. SEZ topocentric transform.
fn look_angles(sat: [f64; 3], obs: [f64; 3], obs_lat: f64, obs_lon: f64) -> (f64, f64) {
    let r = [sat[0] - obs[0], sat[1] - obs[1], sat[2] - obs[2]];
    let (sin_lat, cos_lat) = obs_lat.sin_cos();
    let (sin_lon, cos_lon) = obs_lon.sin_cos();
    // Rotate the range vector into South-East-Zenith at the observer.
    let south = sin_lat * cos_lon * r[0] + sin_lat * sin_lon * r[1] - cos_lat * r[2];
    let east = -sin_lon * r[0] + cos_lon * r[1];
    let zenith = cos_lat * cos_lon * r[0] + cos_lat * sin_lon * r[1] + sin_lat * r[2];
    let range = (south * south + east * east + zenith * zenith).sqrt();
    let el = (zenith / range).asin().to_degrees();
    // North is −South; azimuth is measured from North toward East.
    let az = (east.atan2(-south).to_degrees() + 360.0) % 360.0;
    (el, az)
}

/// Refine a horizon crossing bracketed by (`t0`, `t1`) to 10-second resolution,
/// returning (unix, azimuth) at the crossing. `upward` picks the first sample
/// with elevation > 0 (AOS); otherwise the first with elevation ≤ 0 (LOS).
fn refine_crossing<F: Fn(i64) -> Option<(f64, f64)>>(
    look: &F,
    t0: i64,
    t1: i64,
    upward: bool,
) -> (i64, f64) {
    let mut t = t0 + 10;
    while t < t1 {
        if let Some((el, az)) = look(t) {
            let crossed = if upward { el > 0.0 } else { el <= 0.0 };
            if crossed {
                return (t, az);
            }
        }
        t += 10;
    }
    // No finer crossing found (steps aligned): fall back to the coarse endpoint.
    (t1, look(t1).map(|(_, a)| a).unwrap_or(0.0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::haversine_km;

    // Canonical ISS element set — the AIAA-2006-6753 SGP4 verification vector for
    // catalog 25544 (epoch 2008-09-20 12:25:40 UTC), the same TLE used in the
    // `sgp4` crate's own documentation. Real, published, reproducible.
    const ISS_NAME: &str = "ISS (ZARYA)";
    const ISS_L1: &str = "1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927";
    const ISS_L2: &str = "2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537";
    // ISS epoch as unix seconds (2008-264.51782528 → 2008-09-20 12:25:40 UTC).
    const ISS_EPOCH_UNIX: i64 = 1_221_913_539;

    fn iss() -> Tle {
        Tle {
            name: ISS_NAME.to_string(),
            line1: ISS_L1.to_string(),
            line2: ISS_L2.to_string(),
        }
    }

    #[test]
    fn range_rate_sign_is_positive_while_receding() {
        // THE convention test. Doppler multiplies by (1 − ṙ/c) on the downlink,
        // so a sign error here doesn't cancel — it doubles the error, and it is
        // invisible in review. Pin it against the range actually changing.
        let tle = iss();
        let obs = (0.0, 0.0); // equator/prime meridian: the observer-rotation term is largest here
                              // Walk a full orbit in 30 s steps; at every sample the sign of ṙ must
                              // agree with the direction the measured range is moving.
        let mut checked_receding = 0;
        let mut checked_approaching = 0;
        for k in 0..180 {
            let t = ISS_EPOCH_UNIX + k * 30;
            let (Some((r0, rate)), Some((r1, _))) =
                (range_rate(&tle, obs, t), range_rate(&tle, obs, t + 2))
            else {
                continue;
            };
            let measured = (r1 - r0) / 2.0; // km/s by finite difference
                                            // Only judge samples where the motion is unambiguous (away from the
                                            // turning point at TCA, where the finite difference is dominated by
                                            // curvature rather than by the rate itself).
            if measured.abs() < 0.5 {
                continue;
            }
            assert_eq!(
                rate > 0.0,
                measured > 0.0,
                "t={t}: range-rate {rate:.4} km/s disagrees with the measured \
                 range change {measured:.4} km/s (r0={r0:.1} r1={r1:.1})"
            );
            // And the magnitude must match the finite difference closely.
            assert!(
                (rate - measured).abs() < 0.05,
                "t={t}: analytic {rate:.4} vs measured {measured:.4} km/s"
            );
            if rate > 0.0 {
                checked_receding += 1;
            } else {
                checked_approaching += 1;
            }
        }
        assert!(
            checked_receding > 10 && checked_approaching > 10,
            "the orbit must exercise BOTH directions (receding {checked_receding}, \
             approaching {checked_approaching})"
        );
    }

    #[test]
    fn range_rate_is_bounded_and_agrees_with_range() {
        // A LEO range-rate cannot exceed the orbital velocity (~7.7 km/s); a
        // value outside that means the frame conversion is wrong (the classic
        // symptom of forgetting the ω × r term is a constant offset).
        let tle = iss();
        let obs = (40.0, -88.0); // mid-latitude, like the operator's grid
        let mut saw = 0;
        for k in 0..120 {
            let t = ISS_EPOCH_UNIX + k * 45;
            let Some((range, rate)) = range_rate(&tle, obs, t) else {
                continue;
            };
            assert!(range > 300.0 && range < 45_000.0, "range {range} km at {t}");
            assert!(
                rate.abs() < 8.0,
                "range-rate {rate} km/s at {t} is unphysical"
            );
            // The look_at path must agree that this is the same geometry.
            assert!(look_at(&tle, obs, t).is_some());
            saw += 1;
        }
        assert!(saw > 100, "expected samples across the orbit, saw {saw}");
    }

    #[test]
    fn iss_subpoint_physical_invariants() {
        // Sample the subpoint across three hours from the TLE epoch.
        let mut prev: Option<(f64, f64)> = None;
        for step in 0..=180 {
            let unix = ISS_EPOCH_UNIX + step * 60;
            let (lat, lon, alt) = subpoint(&iss(), unix).expect("ISS subpoint");
            // Ranges valid.
            assert!(lat.is_finite() && lon.is_finite() && alt.is_finite());
            assert!((-180.0..=180.0).contains(&lon), "lon {lon}");
            // Never poleward of the orbital inclination (51.64°) + a hair.
            assert!(lat.abs() <= 52.0, "lat {lat} exceeds inclination bound");
            // ISS altitude for this 2008 element set: mean motion 15.721
            // rev/day ⇒ a ≈ 6721 km ⇒ geocentric mean ~343 km; geodetic altitude
            // runs ~338–361 km over the ±51.6° latitude range (the WGS84 surface
            // sits closer to the centre at high latitude).
            assert!((330.0..=375.0).contains(&alt), "alt {alt} km off ISS band");
            // Ground-track speed check (independent of the propagator): a LEO
            // subpoint moves ~7.2 km/s along the ground ⇒ ~430 km per minute.
            if let Some((plat, plon)) = prev {
                let step_km = haversine_km((plat, plon), (lat, lon));
                assert!(
                    (380.0..=470.0).contains(&step_km),
                    "ground step {step_km} km/min off physical speed"
                );
            }
            prev = Some((lat, lon));
        }
    }

    #[test]
    fn subpoint_latitude_matches_published_ephemeris() {
        // Independent published-ephemeris anchor. Vanguard-1 (catalog 5) is an
        // AIAA-2006-6753 verification satellite; at t = 1080 min past epoch the
        // published TEME position is r = (5568.53901181, 4492.06992591,
        // 3863.87641983) km at 2000-06-28 12:50:19.7 UTC. Rotation TEME→ECEF is
        // about the pole, so it preserves z: the subpoint's GEOCENTRIC latitude
        // must equal asin(z/|r|) = asin(3863.876/8131.16) = 28.37° independent of
        // GMST. Geodetic latitude adds ≤0.2°, well inside the ±1° tolerance.
        let vanguard = Tle {
            name: "VANGUARD 1".to_string(),
            line1: "1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753"
                .to_string(),
            line2: "2 00005  34.2682 348.7242 1859667 331.7664  19.3264 10.82419157413667"
                .to_string(),
        };
        // 2000-06-28 12:50:19 UTC (drop the 0.7 s fraction — ~0.05° of motion).
        let unix = days_from_civil(2000, 6, 28) * 86_400 + 12 * 3600 + 50 * 60 + 19;
        let (lat, _lon, _alt) = subpoint(&vanguard, unix).expect("Vanguard subpoint");
        let (rx, ry, rz) = (5568.53901181_f64, 4492.06992591_f64, 3863.87641983_f64);
        let published_geocentric = (rz / (rx * rx + ry * ry + rz * rz).sqrt())
            .asin()
            .to_degrees();
        assert!(
            (lat - published_geocentric).abs() < 1.0,
            "subpoint lat {lat} vs published {published_geocentric}"
        );
    }

    #[test]
    fn iss_passes_over_midlatitude_are_plausible() {
        // EN52 (south-central Wisconsin, ~42.5 N, −89 W) — a mid-latitude grid
        // well inside the ISS ground track. Over 24 h the station should see a
        // handful of above-horizon passes (not zero, not dozens).
        let observer = (42.5, -89.0);
        let ps = passes(&iss(), observer, ISS_EPOCH_UNIX, 24);
        assert!(
            (3..=12).contains(&ps.len()),
            "expected 3–12 ISS passes in 24 h, got {}",
            ps.len()
        );
        for p in &ps {
            assert!(p.aos_unix < p.los_unix, "AOS must precede LOS");
            assert!(p.max_el_deg > 0.0, "a pass peaks above the horizon");
            assert!(p.max_el_deg <= 90.0, "elevation is bounded");
            assert!((0.0..360.0).contains(&p.aos_az_deg), "aos az in range");
            assert!((0.0..360.0).contains(&p.los_az_deg), "los az in range");
        }
        // At least one genuinely workable (higher than 10°) pass exists in a day.
        assert!(
            ps.iter().any(|p| p.max_el_deg > 10.0),
            "expected at least one >10° pass in 24 h"
        );
    }

    #[test]
    fn tle_age_parses_epoch() {
        // ISS epoch 2008-264.51782528 → 2008-09-20 12:25:40 UTC.
        // now = 2008-09-25 00:00:00 UTC is 4.4822 days later.
        let now = days_from_civil(2008, 9, 25) * 86_400;
        let age = tle_age_days(ISS_L1, now).expect("age parses");
        assert!((age - 4.4822).abs() < 0.01, "age {age} days");
        // Two-digit-year window: 57–99 ⇒ 1900s. A '97' epoch is decades old.
        let old = "1 00005U 58002B   97001.00000000  .00000000  00000-0  00000-0 0  0000";
        let age97 = tle_age_days(old, now).expect("97 epoch parses");
        assert!(
            age97 > 4000.0,
            "1997 epoch age {age97} should be ~10+ years"
        );
    }

    #[test]
    fn tle_epoch_unix_agrees_with_the_sgp4_epoch_across_a_real_corpus() {
        // TWO epoch parsers exist: this module's column parser (tle_epoch_unix,
        // which every age/currency surface uses) and sgp4's own datetime inside
        // prepare() (which the propagation runs on). They are PINNED together
        // here across the committed live corpus (97 birds, 2026-07-31): a
        // drift of even 1 s between them means the app claims one age while
        // propagating another — and a LEO covers ~7.6 km/s.
        let corpus = include_str!("../tests/fixtures/celestrak-amateur-2026-08-01.tle");
        let lines: Vec<&str> = corpus.lines().map(str::trim_end).collect();
        let mut checked = 0;
        for w in lines.chunks(3) {
            let [name, l1, l2] = w else { continue };
            let tle = Tle {
                name: name.trim().to_string(),
                line1: l1.to_string(),
                line2: l2.to_string(),
            };
            let (_, sgp4_epoch) = prepare(&tle).expect("corpus bird constructs");
            let col_epoch = tle_epoch_unix(l1).expect("corpus epoch parses");
            assert!(
                (col_epoch - sgp4_epoch).abs() < 1e-3,
                "{}: column epoch {col_epoch} vs sgp4 epoch {sgp4_epoch}",
                tle.name
            );
            checked += 1;
        }
        assert!(checked >= 90, "the corpus is ~97 birds, checked {checked}");
    }

    #[test]
    fn look_at_is_overhead_at_subpoint_and_below_at_antipode() {
        // The bird sits directly above its own sub-satellite point, so an observer
        // standing there looks essentially straight up (elevation ≈ 90°).
        let (lat, lon, _alt) = subpoint(&iss(), ISS_EPOCH_UNIX).expect("subpoint");
        let (_az, el) = look_at(&iss(), (lat, lon), ISS_EPOCH_UNIX).expect("look_at overhead");
        assert!(el > 89.0, "el {el} should be ~90 directly under the bird");
        // From the antipode the whole Earth is in the way — the bird is well below
        // the horizon (negative elevation).
        let anti = (-lat, (lon + 360.0).rem_euclid(360.0) - 180.0);
        let (_az2, el2) = look_at(&iss(), anti, ISS_EPOCH_UNIX).expect("look_at antipode");
        assert!(
            el2 < 0.0,
            "el {el2} at the antipode should be below the horizon"
        );
    }

    #[test]
    fn pass_track_endpoints_match_look_at() {
        let observer = (42.5, -89.0);
        let ps = passes(&iss(), observer, ISS_EPOCH_UNIX, 24);
        // The highest pass has unambiguous horizon crossings to anchor on.
        let p = ps
            .iter()
            .max_by(|a, b| a.max_el_deg.total_cmp(&b.max_el_deg))
            .expect("at least one pass");
        let track = pass_track(&iss(), observer, p.aos_unix, p.los_unix, 30);
        assert!(
            track.len() >= 2,
            "a multi-minute pass yields several samples"
        );
        let (t0, az0, el0) = track[0];
        let (tn, azn, eln) = *track.last().unwrap();
        assert_eq!(t0, p.aos_unix, "first sample is AOS");
        assert_eq!(tn, p.los_unix, "last sample is LOS (inclusive)");
        // The batch path and the one-shot path are the same math → equal to the bit.
        let (la_az0, la_el0) = look_at(&iss(), observer, p.aos_unix).unwrap();
        let (la_azn, la_eln) = look_at(&iss(), observer, p.los_unix).unwrap();
        assert!((az0 - la_az0).abs() < 1e-9 && (el0 - la_el0).abs() < 1e-9);
        assert!((azn - la_azn).abs() < 1e-9 && (eln - la_eln).abs() < 1e-9);
        // step_secs is clamped to ≥ 5 s: a zero step must neither spin nor divide.
        let clamped = pass_track(&iss(), observer, p.aos_unix, p.aos_unix + 20, 0);
        assert_eq!(clamped[1].0 - clamped[0].0, 5, "step floored to 5 s");
    }

    #[test]
    fn pass_rates_are_the_rise_the_closest_approach_and_the_set() {
        let observer = (42.5, -89.0);
        let ps = passes(&iss(), observer, ISS_EPOCH_UNIX, 24);
        let p = ps
            .iter()
            .max_by(|a, b| a.max_el_deg.total_cmp(&b.max_el_deg))
            .expect("at least one pass");
        let r = pass_rates(&iss(), observer, p.aos_unix, p.los_unix).expect("a usable pass");
        // Three instants, in order: the rise, the closest approach, the set.
        assert_eq!(r[0].0, p.aos_unix);
        assert_eq!(r[2].0, p.los_unix);
        assert!(r[0].0 < r[1].0 && r[1].0 < r[2].0);
        // Approaching at the rise, receding at the set (positive = receding), each a real
        // fraction of orbital speed; and next to nothing at the closest approach.
        assert!(r[0].1 < -2.0, "approaching at AOS: {}", r[0].1);
        assert!(r[2].1 > 2.0, "receding at LOS: {}", r[2].1);
        assert!(
            r[1].1.abs() < 0.1,
            "about zero at closest approach: {}",
            r[1].1
        );
        // The middle instant IS the closest approach: no sample of the pass is nearer.
        let (near, _) = range_rate(&iss(), observer, r[1].0).unwrap();
        let mut t = p.aos_unix;
        while t <= p.los_unix {
            let (range, _) = range_rate(&iss(), observer, t).unwrap();
            assert!(
                range >= near - 0.5,
                "t={t}: {range:.1} km is nearer than {near:.1} km"
            );
            t += 7;
        }
        // Each rate is the one-shot path's, to the bit.
        for (t, rate) in r {
            assert_eq!(range_rate(&iss(), observer, t).unwrap().1, rate);
        }
        // A window with nothing in it, and an unusable element set, give nothing.
        assert!(pass_rates(&iss(), observer, p.los_unix, p.aos_unix).is_none());
        let junk = Tle {
            name: "X".into(),
            line1: "1".into(),
            line2: "2".into(),
        };
        assert!(pass_rates(&junk, observer, p.aos_unix, p.los_unix).is_none());
    }

    #[test]
    fn norad_id_parses_line1_catalog_number() {
        assert_eq!(norad_id(ISS_L1), Some(25544));
        assert_eq!(norad_id("1 00005U 58002B   00179.78495062"), Some(5));
        assert_eq!(norad_id("not a tle"), None);
        assert_eq!(norad_id("1 2"), None); // too short for columns 3–7
    }

    /// TITANIA (catalog 100900) as SatNOGS served it on 2026-11-24 — a real
    /// Alpha-5 pair: the five-column field writes 100900 as `A0900`.
    const TITANIA_L1: &str =
        "1 A0900U 26227T   26327.91052938  .00001328  00000-0  70231-4 0  9996";
    const TITANIA_L2: &str =
        "2 A0900  97.4374  36.4540 0000598  83.5532 276.5769 15.17176689  8062";

    #[test]
    fn norad_id_decodes_alpha5_as_space_track_defines_it() {
        assert_eq!(norad_id(TITANIA_L1), Some(100_900));
        // Space-Track's own published examples, plus both edges of the I/O gaps.
        for (field, want) in [
            ("A0000", 100_000),
            ("E8493", 148_493),
            ("H9999", 179_999),
            ("J2931", 182_931),
            ("N0000", 220_000),
            ("P4018", 234_018),
            ("W1928", 301_928),
            ("Z9999", 339_999),
        ] {
            assert_eq!(norad_id(&format!("1 {field}U")), Some(want), "{field}");
        }
        // I and O are not in the alphabet; a letter anywhere else is no number.
        for bad in ["I0000", "O0000", "a0900", "1A345", "AA900"] {
            assert_eq!(norad_id(&format!("1 {bad}U")), None, "{bad}");
        }
    }

    #[test]
    fn an_alpha5_bird_propagates() {
        let titania = Tle {
            name: "TITANIA".to_string(),
            line1: TITANIA_L1.to_string(),
            line2: TITANIA_L2.to_string(),
        };
        assert!(sgp4_constructible(&titania));
        // An hour past its epoch (2026-11-23 21:51 UTC): a real sun-synchronous
        // subpoint, inside the 97.4° inclination's latitude band.
        let epoch = tle_epoch_unix(TITANIA_L1).unwrap() as i64;
        let (lat, _lon, alt) = subpoint(&titania, epoch + 3600).unwrap();
        assert!(lat.abs() <= 82.7, "lat {lat}");
        assert!((450.0..=650.0).contains(&alt), "alt {alt} km");
    }

    #[test]
    fn malformed_tles_never_panic() {
        let junk = Tle {
            name: "GARBAGE".to_string(),
            line1: "not a tle".to_string(),
            line2: "also not".to_string(),
        };
        assert!(subpoint(&junk, ISS_EPOCH_UNIX).is_none());
        assert!(passes(&junk, (42.5, -89.0), ISS_EPOCH_UNIX, 24).is_empty());
        assert!(look_at(&junk, (42.5, -89.0), ISS_EPOCH_UNIX).is_none());
        assert!(pass_track(
            &junk,
            (42.5, -89.0),
            ISS_EPOCH_UNIX,
            ISS_EPOCH_UNIX + 600,
            30
        )
        .is_empty());
        // Age helper: too short, and non-numeric epoch columns.
        assert!(tle_age_days("1 25544U", 0).is_none());
        assert!(tle_age_days("1 25544U 98067A   xxxxx.xxxxxxxx  .0 0 0 0 0", 0).is_none());
        // Empty everything.
        assert!(subpoint(
            &Tle {
                name: String::new(),
                line1: String::new(),
                line2: String::new()
            },
            0
        )
        .is_none());
    }
}
