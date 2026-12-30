//! The Doppler of a moonbounce signal is the rate the range to the Moon changes at, so that rate is
//! held to JPL Horizons here: 249 times over a month from each of three public observatories
//! (`fixtures/horizons-moon-range-rate-2027-01.txt`, its source and settings in its head).

use propagation::moon;

const FIXTURE: &str = include_str!("fixtures/horizons-moon-range-rate-2027-01.txt");

/// 0.5 m/s is 2.2 Hz one way at 1296 MHz.
const LIMIT_M_S: f64 = 0.5;

struct Row {
    unix: i64,
    el_deg: f64,
    range_km: f64,
    rate_km_s: f64,
}

struct Station {
    name: &'static str,
    at: (f64, f64),
    rows: Vec<Row>,
}

fn stations() -> Vec<Station> {
    let mut out: Vec<Station> = Vec::new();
    for line in FIXTURE.lines().filter(|l| !l.starts_with('#')) {
        let f: Vec<&'static str> = line.split_whitespace().collect();
        let n = |i: usize| f[i].parse::<f64>().expect("a number");
        if f[0] == "station" {
            out.push(Station {
                name: f[1],
                at: (n(2), n(3)),
                rows: Vec::new(),
            });
        } else {
            out.last_mut()
                .expect("a station line first")
                .rows
                .push(Row {
                    unix: f[0].parse().expect("a time"),
                    el_deg: n(1),
                    range_km: n(2),
                    rate_km_s: n(3),
                });
        }
    }
    out
}

/// The largest miss, in m/s, over a station's rows when Nexus is told the station is at `at`.
fn worst_m_s(st: &Station, at: (f64, f64)) -> f64 {
    st.rows
        .iter()
        .map(|r| (moon::range_rate_km_s(at, r.unix) - r.rate_km_s).abs() * 1_000.0)
        .fold(0.0, f64::max)
}

#[test]
fn the_range_rate_matches_jpl_horizons_over_a_month_from_three_stations() {
    let all = stations();
    assert_eq!(all.len(), 3);
    for st in &all {
        // What the figures are used for is in the rows: a Moon rising or setting, where the rate is
        // largest, and one crossing the meridian, where it passes through zero.
        let near_horizon = st.rows.iter().filter(|r| r.el_deg.abs() < 5.0).count();
        let top = st.rows.iter().map(|r| r.el_deg).fold(f64::MIN, f64::max);
        let near_transit = st
            .rows
            .iter()
            .filter(|r| r.el_deg > 10.0 && r.rate_km_s.abs() < 0.03)
            .count();
        assert!(
            st.rows.len() == 249 && near_horizon >= 12 && near_transit >= 4 && top > 40.0,
            "{}: {} rows, {near_horizon} near the horizon, {near_transit} near transit, top {top}",
            st.name,
            st.rows.len()
        );
        let worst = worst_m_s(st, st.at);
        println!("{}: worst miss {worst:.3} m/s", st.name);
        assert!(worst < LIMIT_M_S, "{}: {worst:.3} m/s off", st.name);
        // The control: the same check, one degree of longitude away, must not pass.
        let moved = worst_m_s(st, (st.at.0, st.at.1 + 1.0));
        assert!(
            moved > LIMIT_M_S,
            "{}: a degree away still passes ({moved:.3} m/s)",
            st.name
        );
    }
}

#[test]
fn the_range_itself_is_near_enough_for_the_echo_delay() {
    for st in &stations() {
        for r in &st.rows {
            let km = moon::look(st.at, r.unix).range_km;
            // 50 km is a third of a millisecond of a 2.5 s echo.
            assert!(
                (km - r.range_km).abs() < 50.0,
                "{} {}: {km}",
                st.name,
                r.unix
            );
        }
    }
}

/// The figures against what WSJT-X's own lines (`lib/astro.f90`) make of the Horizons rates:
/// one way `-freq*vr/c`, SelfDop twice the own one, DxDop the two added, Delay twice the range over
/// c. The three moments: the Moon coming up at Greenwich, on its meridian there, and going down.
#[test]
fn self_doppler_dx_doppler_and_echo_delay_are_wsjtx_arithmetic_and_sign() {
    const C: f64 = 299_792.458;
    let all = stations();
    let (own, dx) = (&all[0], &all[2]);
    let row = |st: &Station, unix: i64| {
        let r = st.rows.iter().find(|r| r.unix == unix).expect("a row");
        (r.range_km, r.rate_km_s)
    };
    for (unix, rising) in [
        (1_798_772_400, Some(true)),
        (1_798_783_200, None),
        (1_798_794_000, Some(false)),
    ] {
        for freq in [144.120e6, 1_296.065e6] {
            let ((range, vr), (_, vr_dx)) = (row(own, unix), row(dx, unix));
            let want_self = 2.0 * -freq * vr / C;
            let want_dx = -freq * vr / C - freq * vr_dx / C;
            let got = moon::eme_figures(own.at, Some(dx.at), freq, unix);
            // 0.5 m/s at each end, on this frequency.
            let tol = 2.0 * freq * (LIMIT_M_S / 1_000.0) / C;
            assert!(
                (got.self_doppler_hz - want_self).abs() < tol,
                "{unix} {freq}: self {} not {want_self}",
                got.self_doppler_hz
            );
            let got_dx = got.dx_doppler_hz.expect("a DX station was given");
            assert!(
                (got_dx - want_dx).abs() < tol,
                "{unix} {freq}: dx {got_dx} not {want_dx}"
            );
            assert!((got.echo_delay_s - 2.0 * range / C).abs() < 0.001);
            // An echo comes back high while the Moon comes up and low while it goes down.
            if let Some(up) = rising {
                assert_eq!(got.self_doppler_hz > 0.0, up, "{unix}");
            }
            // Without a DX station there is no DX figure, and the own ones do not change.
            let alone = moon::eme_figures(own.at, None, freq, unix);
            assert_eq!(alone.dx_doppler_hz, None);
            assert_eq!(alone.self_doppler_hz, got.self_doppler_hz);
        }
    }
}
