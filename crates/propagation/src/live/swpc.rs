//! NOAA SWPC space-weather adapter (the `live` feature).
//!
//! Pulls the 10.7 cm solar flux, the 1-minute estimated planetary K-index, the GOES long-band
//! X-ray flux and NOAA's daily planetary A from the public SWPC services (no auth; NOAA SWPC
//! products are US Government works, public domain) and normalizes them into a [`SpaceWx`]
//! plus a [`SpaceWxStamps`] saying when each number was measured.
//!
//! THE HONESTY CONTRACT. Each quantity is fetched and parsed on its own: one product failing
//! leaves that number a stand-in (its stamp `None`) and keeps the others, and a value is a
//! reading only with its own sample time from the product — never the time Nexus fetched it.
//! A missing X-ray is unknown, not a quiet B1.0. The "A" is NOAA's daily planetary A for a
//! dated day, never an estimate; the instantaneous ap from Kp rides beside it as `ap_now`.

use std::time::Duration;

use serde_json::Value;

use crate::model::{SpaceWx, SpaceWxStamps};

/// Penticton 10.7 cm flux, three readings a day, newest first.
const SFI_URL: &str = "https://services.swpc.noaa.gov/json/f107_cm_flux.json";
/// The 1-minute estimated planetary K-index, newest last.
const KP_URL: &str = "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json";
/// GOES primary X-ray flux, 1-minute samples over six hours, newest last.
const XRAY_URL: &str = "https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json";
/// Daily Geomagnetic Data (DGD.txt): thirty days of daily A and K, issued 00:30 UT.
const DGD_URL: &str = "https://services.swpc.noaa.gov/text/daily-geomagnetic-indices.txt";

/// The most any of this module's products is read to. The largest, the observed-SSN history
/// (every day since 1996), was 478 KB on 2026-11-16 and grows about 17 KB a year; the six-hour
/// X-ray file was 163 KB on 2026-11-02 (the 1-minute Kp 28 KB, D-RAP 42 KB, the rest under
/// 25 KB). 1 MB is about twice the biggest, and a server that sends more is refused, never read
/// to the end.
const SWPC_REPLY_BYTES: u64 = 1024 * 1024;

/// The client every fetch here uses: HTTPS only, on [`builder`]'s timeout and redirect policy.
fn client() -> Result<reqwest::blocking::Client, String> {
    builder()
        .https_only(true)
        .build()
        .map_err(|e| e.to_string())
}

/// A timeout, and no redirect followed (SWPC serves each product at its own address, so a
/// redirect is a fault, not a move). The loopback tests build on this (plain HTTP); the fetches
/// themselves always go through [`client`].
fn builder() -> reqwest::blocking::ClientBuilder {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(super::user_agent())
        .redirect(reqwest::redirect::Policy::none())
}

fn get_json(c: &reqwest::blocking::Client, url: &str) -> Result<Value, String> {
    serde_json::from_str(&get_text(c, url)?).map_err(|e| e.to_string())
}

fn get_text(c: &reqwest::blocking::Client, url: &str) -> Result<String, String> {
    let resp = c.get(url).send().map_err(|e| e.to_string())?;
    super::body::read_ok(resp, SWPC_REPLY_BYTES, "NOAA SWPC")
}

/// One measured value and the product's own time for it (Unix seconds, UTC).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    pub value: f32,
    pub at: i64,
}

/// What one SWPC poll measured: the numbers the model runs on (a stand-in from
/// [`SpaceWx::default`] wherever a product did not answer) and when each was measured.
#[derive(Debug, Clone)]
pub struct SwpcReading {
    pub wx: SpaceWx,
    pub stamps: SpaceWxStamps,
    /// The instantaneous ap estimated from the measured Kp (`None` without one).
    pub ap_now: Option<f32>,
    /// Every UT day's daily planetary A in DGD.txt, oldest first ([`parse_daily_planetary_a_by_day`]):
    /// a logged contact takes its OWN day's A from here, never a neighbour's.
    pub a_by_day: Vec<Sample>,
}

/// Fetch the current space weather from NOAA SWPC. `Err` only when NO product answered with
/// a value it dates; any one that did becomes a reading and the rest stay stand-ins.
pub fn fetch_space_wx() -> Result<SwpcReading, String> {
    let c = client()?;
    let sfi = get_json(&c, SFI_URL).ok().and_then(|v| parse_sfi(&v));
    let kp = get_json(&c, KP_URL).ok().and_then(|v| parse_kp(&v));
    let xray = get_json(&c, XRAY_URL).ok().and_then(|v| parse_xray(&v));
    let a_by_day = get_text(&c, DGD_URL)
        .map(|b| parse_daily_planetary_a_by_day(&b))
        .unwrap_or_default();
    let a = a_by_day.last().copied();
    reading_from(sfi, kp, xray, a)
        .map(|r| SwpcReading { a_by_day, ..r })
        .ok_or_else(|| "space weather: no SWPC product answered".into())
}

/// Assemble a reading from whichever products answered. Pure. `None` when none did.
pub fn reading_from(
    sfi: Option<Sample>,
    kp: Option<Sample>,
    xray: Option<Sample>,
    a: Option<Sample>,
) -> Option<SwpcReading> {
    let stamps = SpaceWxStamps {
        sfi_at: sfi.map(|s| s.at),
        kp_at: kp.map(|s| s.at),
        xray_at: xray.map(|s| s.at),
        a_day: a.map(|s| s.at),
    };
    if !stamps.any() {
        return None;
    }
    let stand_in = SpaceWx::default();
    Some(SwpcReading {
        wx: SpaceWx {
            sfi: sfi.map_or(stand_in.sfi, |s| s.value),
            ssn: None, // R12 rides the separate solar-cycle feed (LAST_SSN)
            kp: kp.map_or(stand_in.kp, |s| s.value),
            a_index: a.map_or(stand_in.a_index, |s| s.value),
            xray_long: xray.map_or(stand_in.xray_long, |s| s.value),
        },
        stamps,
        ap_now: kp.map(|s| kp_to_ap(s.value)),
        a_by_day: Vec::new(),
    })
}

/// The day's 10.7 cm solar flux from `f107_cm_flux.json` (newest first): Penticton measures
/// three times a day and the canonical daily value is the local-noon (20:00 UT) one, so that is
/// the reading taken — the same number NOAA's daily file and the 30-day trend carry. Falls back
/// to the newest dated reading only if no noon reading is in the file.
pub fn parse_sfi(v: &Value) -> Option<Sample> {
    let rows = v.as_array()?;
    let dated = |r: &Value| -> Option<Sample> {
        Some(Sample {
            value: r.get("flux")?.as_f64()? as f32,
            at: crate::kc2g::parse_naive_utc_unix(r.get("time_tag")?.as_str()?)?,
        })
    };
    rows.iter()
        .filter(|r| r.get("reporting_schedule").and_then(Value::as_str) == Some("Noon"))
        .find_map(dated)
        .or_else(|| rows.iter().find_map(dated))
}

/// The newest 1-minute estimated planetary Kp (`planetary_k_index_1m.json`, newest last).
pub fn parse_kp(v: &Value) -> Option<Sample> {
    v.as_array()?.iter().rev().find_map(|r| {
        let kp = r
            .get("estimated_kp")
            .and_then(Value::as_f64)
            .or_else(|| r.get("kp_index").and_then(Value::as_f64))?;
        Some(Sample {
            value: kp as f32,
            at: crate::kc2g::parse_naive_utc_unix(r.get("time_tag")?.as_str()?)?,
        })
    })
}

/// The newest GOES long-band (0.1–0.8 nm) X-ray sample that carries a flux (newest last). The
/// `flux` field is the electron-corrected value. A gap in the feed leaves the last sample with
/// its own, older time — the caller sees how old it is instead of reading it as now.
pub fn parse_xray(v: &Value) -> Option<Sample> {
    v.as_array()?.iter().rev().find_map(|r| {
        if r.get("energy").and_then(Value::as_str) != Some("0.1-0.8nm") {
            return None;
        }
        Some(Sample {
            value: r.get("flux")?.as_f64()? as f32,
            at: crate::kc2g::parse_naive_utc_unix(r.get("time_tag")?.as_str()?)?,
        })
    })
}

/// NOAA's daily planetary A from `DGD.txt`: the newest day with a value (the current UT day
/// reads `-1` until it is over). `at` is 00:00 UT of that day. The gauge shows this one.
pub fn parse_daily_planetary_a(body: &str) -> Option<Sample> {
    parse_daily_planetary_a_by_day(body).pop()
}

/// Every UT day's daily planetary A in `DGD.txt` (about the last 30), oldest first, each with
/// 00:00 UT of its day. A day with no value yet (`-1`) is not in it.
///
/// Each data row is `YYYY MM DD`, then Fredericksburg A and eight K, College A and eight K,
/// then the planetary A and eight decimal Kp. The planetary A is the token just before the
/// first decimal one; a fixed token count would break on the unspaced `-1-1-1` of an
/// incomplete day.
pub fn parse_daily_planetary_a_by_day(body: &str) -> Vec<Sample> {
    let mut days: Vec<Sample> = body
        .lines()
        .filter_map(|line| {
            let toks: Vec<&str> = line.split_whitespace().collect();
            let (y, m, d) = (toks.first()?, toks.get(1)?, toks.get(2)?);
            if y.len() != 4 || !y.bytes().all(|b| b.is_ascii_digit()) {
                return None; // a header or comment line
            }
            let first_kp = toks.iter().position(|t| t.contains('.'))?;
            let a: f32 = toks.get(first_kp.checked_sub(1)?)?.parse().ok()?;
            let day = crate::kc2g::parse_naive_utc_unix(&format!("{y}-{m}-{d}T00:00:00"))?;
            (a >= 0.0).then_some(Sample { value: a, at: day })
        })
        .collect();
    days.sort_by_key(|s| s.at);
    days.dedup_by_key(|s| s.at);
    days
}

/// NOAA's flare event list: the newest event with its begin / peak / end.
const FLARES_LATEST_URL: &str =
    "https://services.swpc.noaa.gov/json/goes/primary/xray-flares-latest.json";
/// NOAA's D-RAP global absorption grid, refreshed every minute.
const DRAP_URL: &str = "https://services.swpc.noaa.gov/text/drap_global_frequencies.txt";

/// The GOES long-band reading and its six-hour trace, from one request.
#[derive(Debug, Clone)]
pub struct XrayTrace {
    /// The newest dated sample.
    pub now: Sample,
    /// Peak flux per five minutes over the file's six hours, oldest first (the sparkline).
    pub series: Vec<(i64, f32)>,
    /// The raw minute samples of the last `XRAY_RECENT_SECS`, oldest first (the direction word).
    pub recent: Vec<(i64, f32)>,
}

/// How far back the raw minutes go: the flare chip's longest look back (whether the flux has
/// turned up since NOAA ended a flare, for an hour after the end) plus its 10-minute limit on
/// the age of the newest sample.
const XRAY_RECENT_SECS: i64 = 70 * 60;

/// Standalone GOES X-ray fetch — the 60 s "fast lane" behind `get_xray_now`, so a flare's
/// onset reaches the UI in ~1 min instead of the 5-min snapshot TTL. Carries the sample time,
/// the trace the flare chip's sparkline draws and the raw minutes its direction word reads (the
/// same file, no second request).
pub fn fetch_xray_trace() -> Result<XrayTrace, String> {
    let v = get_json(&client()?, XRAY_URL)?;
    let now = parse_xray(&v).ok_or_else(|| "xray: no dated long-band sample".to_string())?;
    Ok(XrayTrace {
        now,
        series: crate::flare::xray_series(&v, 300),
        recent: crate::flare::xray_recent(&v, XRAY_RECENT_SECS),
    })
}

/// NOAA's newest flare event (`xray-flares-latest.json`).
pub fn fetch_flare_latest() -> Result<crate::flare::FlareEvent, String> {
    let v = get_json(&client()?, FLARES_LATEST_URL)?;
    crate::flare::parse_flare_latest(&v).ok_or_else(|| "flares: no dated event".to_string())
}

/// NOAA's D-RAP grid. An answer that is not a whole, dated grid is an error, so the last good
/// grid keeps being served with its own valid time.
pub fn fetch_drap_grid() -> Result<crate::flare::DrapGrid, String> {
    let body = get_text(&client()?, DRAP_URL)?;
    crate::flare::parse_drap_grid(&body).ok_or_else(|| "drap: not a whole dated grid".to_string())
}

/// Kp → instantaneous ap (the standard Kp-to-ap table, interpolated): the "ap now"
/// estimate. Not the daily A, which is the mean of a whole UT day's eight ap values.
pub fn kp_to_ap(kp: f32) -> f32 {
    const AP: [f32; 10] = [0.0, 4.0, 7.0, 15.0, 27.0, 48.0, 80.0, 140.0, 240.0, 400.0];
    let k = kp.clamp(0.0, 9.0);
    let i = k.floor() as usize;
    if i >= 9 {
        return AP[9];
    }
    AP[i] + (AP[i + 1] - AP[i]) * (k - i as f32)
}

/// The NOAA planetary-K outlook (3-hourly, about a week back and three days
/// forward). See [`crate::kpforecast`] for what the samples mean; this is only the
/// wire.
pub fn fetch_kp_forecast() -> Result<crate::kpforecast::KpForecast, String> {
    let body = get_text(
        &client()?,
        "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json",
    )?;
    Ok(crate::kpforecast::parse_kp_forecast(&body))
}

/// NOAA's daily solar indices: the last thirty days of 10.7 cm flux and sunspot number. See
/// [`crate::solar_indices`] for what the rows mean; this is only the wire.
///
/// A body with no dated row is an ERROR, never an empty success: the command caches only what
/// this returns `Ok`, so an error page served with a 200 cannot replace thirty real days with
/// nothing, and the last good copy keeps being served with its own dates on it.
pub fn fetch_daily_solar_indices() -> Result<crate::solar_indices::DailySolarIndices, String> {
    let body = get_text(
        &client()?,
        "https://services.swpc.noaa.gov/text/daily-solar-indices.txt",
    )?;
    crate::solar_indices::parse_daily_solar_indices(&body)
        .ok_or_else(|| "daily solar indices: no dated row in the response".to_string())
}

/// SWPC's observed daily sunspot numbers, oldest first, including a running count for today. See
/// [`crate::solar_indices`] for which record is today's; this is only the wire. A body with no
/// dated record is an error, so the command keeps what it held.
pub fn fetch_observed_ssn() -> Result<Vec<crate::solar_indices::ObservedSsn>, String> {
    let body = get_text(
        &client()?,
        "https://services.swpc.noaa.gov/json/solar-cycle/swpc_observed_ssn.json",
    )?;
    crate::solar_indices::parse_observed_ssn(&body)
        .ok_or_else(|| "observed sunspot numbers: no dated record in the response".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What a feed's server is sent, read off the wire: the request, Nexus's name, and what the HTTP
    /// library adds by itself. Nothing about the operator or the computer.
    #[test]
    fn a_feed_is_sent_nexuss_name_and_nothing_else() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let url = format!("http://{}/x", server.local_addr().expect("addr"));
        let seen = std::thread::spawn(move || {
            let (mut s, _) = server.accept().expect("a request");
            let (mut head, mut b) = (Vec::new(), [0u8; 1]);
            while !head.ends_with(b"\r\n\r\n") && matches!(s.read(&mut b), Ok(1)) {
                head.push(b[0]);
            }
            let _ = s.write_all(&crate::live::body::ok_reply(b"[]"));
            String::from_utf8(head).expect("text")
        });
        crate::live::set_app_version("9.9.9-beta.1");
        get_text(&builder().build().expect("client"), &url).expect("the answer");
        let head = seen.join().expect("the server");
        let mut lines: Vec<(&str, &str)> = head
            .trim_end()
            .lines()
            .filter_map(|l| l.split_once(": "))
            .collect();
        lines.sort_unstable();
        let names: Vec<&str> = lines.iter().map(|l| l.0).collect();
        assert_eq!(names, ["accept", "accept-encoding", "host", "user-agent"]);
        assert_eq!(lines[3].1, "Nexus/9.9.9-beta.1 (+https://hamradiotools.io)");
    }

    /// The raw minutes reach as far back as the flare chip reads them: whether the flux turned up
    /// since NOAA ended a flare, for an hour after the end, beside a newest sample up to 10
    /// minutes old. A shorter window would take the low from a later, higher minute than the dip.
    #[test]
    fn the_raw_minutes_cover_the_chips_longest_look_back() {
        let (hour_after_end, sample_age) = (3600, 600);
        assert!(XRAY_RECENT_SECS >= hour_after_end + sample_age);
    }

    // Live SWPC products captured 2026-10-30 ~02:46 UT, trimmed (public domain, see the URLs above).
    const F107: &str = include_str!("../../tests/fixtures/swpc-f107-cm-flux-2026-10-30.json");
    const KP_1M: &str =
        include_str!("../../tests/fixtures/swpc-planetary-k-index-1m-2026-10-30.json");
    const XRAYS: &str = include_str!("../../tests/fixtures/swpc-xrays-6-hour-2026-10-30.json");
    const DGD: &str =
        include_str!("../../tests/fixtures/swpc-daily-geomagnetic-indices-2026-10-30.txt");

    fn json(s: &str) -> Value {
        serde_json::from_str(s).unwrap()
    }
    fn utc(s: &str) -> i64 {
        crate::kc2g::parse_naive_utc_unix(s).unwrap()
    }

    /// Penticton reads three times a day; the day's SFI is the noon (20:00 UT) reading, which
    /// is what NOAA's daily file and the 30-day trend beside the gauge carry. The newest row
    /// (the 22:00 afternoon reading, 90) is not it.
    #[test]
    fn sfi_is_the_noon_reading_with_its_own_time() {
        let s = parse_sfi(&json(F107)).unwrap();
        assert_eq!(s.value, 89.0);
        assert_eq!(s.at, utc("2026-10-29T20:00:00"));
        // No noon row at all: the newest dated reading, not nothing.
        let only = serde_json::json!([
            {"time_tag": "2026-10-29T22:00:00", "flux": 90.0, "reporting_schedule": "Afternoon"},
        ]);
        assert_eq!(parse_sfi(&only).map(|s| s.value), Some(90.0));
    }

    #[test]
    fn kp_and_xray_carry_the_products_own_sample_time() {
        let kp = parse_kp(&json(KP_1M)).unwrap();
        assert_eq!((kp.value, kp.at), (0.67, utc("2026-10-30T02:40:00")));
        let x = parse_xray(&json(XRAYS)).unwrap();
        assert_eq!(x.at, utc("2026-10-30T02:42:00Z"));
        assert!((x.value - 2.13e-7).abs() < 1e-9, "{}", x.value);
    }

    /// A GOES gap: the newest long-band rows carry no flux. The reading is the last real sample
    /// with ITS time, so the UI can say how old it is, never the fetch time.
    #[test]
    fn an_xray_gap_keeps_the_last_samples_own_time() {
        let v = serde_json::json!([
            {"time_tag": "2026-10-30T01:00:00Z", "flux": 3.0e-6, "energy": "0.1-0.8nm"},
            {"time_tag": "2026-10-30T02:40:00Z", "flux": null, "energy": "0.1-0.8nm"},
            {"time_tag": "2026-10-30T02:41:00Z", "flux": 1.0e-9, "energy": "0.05-0.4nm"},
        ]);
        let x = parse_xray(&v).unwrap();
        assert_eq!((x.value, x.at), (3.0e-6, utc("2026-10-30T01:00:00Z")));
        // An undated value is not a reading.
        let undated = serde_json::json!([{"flux": 3.0e-6, "energy": "0.1-0.8nm"}]);
        assert_eq!(parse_xray(&undated), None);
    }

    /// NOAA's daily planetary A from DGD.txt: the newest COMPLETE day (29 Oct, A 4). Today's row
    /// is all `-1` until the day ends and is skipped.
    #[test]
    fn the_a_is_noaas_daily_planetary_a_for_the_newest_complete_day() {
        let a = parse_daily_planetary_a(DGD).unwrap();
        assert_eq!((a.value, a.at), (4.0, utc("2026-10-29T00:00:00")));
        // A storm day reads its own planetary A, not Fredericksburg's or College's.
        let storm = "2026 10 04    21  3 3 3 4 4 3 4 4    46  2 2 5 6 6 6 5 3    36   3.00  3.33  4.33  5.00  4.67  4.33  5.67  4.67\n";
        assert_eq!(parse_daily_planetary_a(storm).map(|s| s.value), Some(36.0));
        assert_eq!(parse_daily_planetary_a("<html>error</html>"), None);
    }

    /// The per-day table a logged contact looks its own date up in: every dated day with a
    /// planetary A, oldest first, today's `-1` row left out, each day's own A (not its neighbour's).
    #[test]
    fn the_daily_a_table_holds_each_published_day_by_its_date() {
        let days = parse_daily_planetary_a_by_day(DGD);
        assert!(days.len() >= 2, "{days:?}");
        assert!(
            days.windows(2).all(|w| w[0].at < w[1].at),
            "oldest first, one per day"
        );
        assert_eq!(
            days.last().map(|s| (s.value, s.at)),
            Some((4.0, utc("2026-10-29T00:00:00")))
        );
        assert!(
            days.iter().all(|s| s.at < utc("2026-10-30T00:00:00")),
            "today is not published"
        );
        // A day's A is its own row's.
        let two = "2026 10 04    21  3 3 3 4 4 3 4 4    46  2 2 5 6 6 6 5 3    36   3.00  3.33  4.33  5.00  4.67  4.33  5.67  4.67\n\
                   2026 10 05     5  1 1 1 2 2 1 1 1     6  1 1 1 2 2 1 1 1     6   1.00  1.00  1.00  2.00  2.00  1.00  1.00  1.00\n";
        let t = parse_daily_planetary_a_by_day(two);
        assert_eq!(
            t.iter().map(|s| (s.value, s.at)).collect::<Vec<_>>(),
            vec![
                (36.0, utc("2026-10-04T00:00:00")),
                (6.0, utc("2026-10-05T00:00:00"))
            ]
        );
    }

    /// One product failing keeps the others as readings and leaves only its own number a
    /// stand-in, with no stamp. The A is the daily A; the Kp-derived ap rides apart.
    #[test]
    fn each_quantity_is_a_reading_or_a_stand_in_on_its_own() {
        let kp = parse_kp(&json(KP_1M));
        let a = parse_daily_planetary_a(DGD);
        // SFI and X-ray failed: Kp and A are still readings.
        let r = reading_from(None, kp, None, a).expect("Kp and A answered");
        assert_eq!(r.stamps.kp_at, Some(utc("2026-10-30T02:40:00")));
        assert_eq!(r.stamps.a_day, Some(utc("2026-10-29T00:00:00")));
        assert_eq!(r.stamps.sfi_at, None, "SFI is a stand-in");
        assert_eq!(
            r.stamps.xray_at, None,
            "a missing X-ray is unknown, not quiet"
        );
        assert_eq!(r.wx.kp, 0.67);
        assert_eq!(r.wx.a_index, 4.0, "the daily planetary A, not kp_to_ap");
        let ap = r.ap_now.unwrap();
        assert!(
            (ap - kp_to_ap(0.67)).abs() < 1e-6 && (ap - 2.68).abs() < 0.01,
            "{ap}"
        );
        // Nothing answered: no reading at all.
        assert!(reading_from(None, None, None, None).is_none());
        // No Kp: no ap estimate either.
        assert_eq!(
            reading_from(parse_sfi(&json(F107)), None, None, None)
                .unwrap()
                .ap_now,
            None
        );
    }

    #[test]
    fn kp_to_ap_follows_the_standard_table() {
        assert_eq!(kp_to_ap(0.0), 0.0);
        assert_eq!(kp_to_ap(5.0), 48.0);
        assert_eq!(kp_to_ap(9.0), 400.0);
        assert!((kp_to_ap(2.5) - 11.0).abs() < 1e-6);
    }

    /// Every product here is read through `get_text` (`get_json` included) on `client`: HTTPS
    /// only, no redirect followed, at most `SWPC_REPLY_BYTES`.
    #[test]
    fn the_wire_keeps_its_limits() {
        super::super::body::assert_wire_limits(
            builder,
            client,
            get_text,
            SWPC_REPLY_BYTES,
            "NOAA SWPC",
        );
    }

    // ---- Network test: `#[ignore]`d, run on demand with
    // `cargo test -p propagation --features live -- --ignored live::swpc`.

    /// The real file through the real client. The parser's offline tests pin the rows; this pins
    /// the wire: SWPC still serves the text product at this URL, in a shape that parses.
    #[test]
    #[ignore = "network: services.swpc.noaa.gov"]
    fn live_daily_solar_indices_arrive_and_parse() {
        let f = fetch_daily_solar_indices().expect("SWPC answered with a file that parses");
        assert!(
            f.days.len() >= 25,
            "about thirty days, got {}",
            f.days.len()
        );
        assert!(
            f.days.iter().any(|d| d.sfi.is_some() && d.ssn.is_some()),
            "no day carries both a flux and a sunspot number"
        );
        let newest = f.days.last().unwrap();
        println!(
            "SWPC daily indices: {} days, newest day_unix {} sfi {:?} ssn {:?}",
            f.days.len(),
            newest.day_unix,
            newest.sfi,
            newest.ssn
        );
    }

    /// The observed-SSN JSON through the real client: still at this URL, in a shape that parses,
    /// newest record within the last two days.
    #[test]
    #[ignore = "network: services.swpc.noaa.gov"]
    fn live_observed_ssn_arrives_and_parses() {
        let r = fetch_observed_ssn().expect("SWPC answered with a file that parses");
        let newest = r.last().unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        assert!(
            now - newest.day_unix < 2 * 86_400,
            "newest record {newest:?}"
        );
        println!("SWPC observed SSN: {} records, newest {newest:?}", r.len());
    }
}
