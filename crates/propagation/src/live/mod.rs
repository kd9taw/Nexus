//! Live feed adapters (the `live` feature): real data from NOAA SWPC, PSK
//! Reporter, and the NG3K/ClubLog DXpedition feed, behind the same model the
//! pure-logic pillars already consume.
//!
//! Kept out of the default build so the intelligence stays dependency-light and
//! unit-testable offline.

pub mod arrival;
pub mod aurora;
pub mod body;
pub mod callook;
pub mod cloudlog;
pub mod clublog;
pub mod contests;
pub mod dxped;
pub mod eqsl;
pub mod geocode;
pub mod hamqth;
pub mod hearham;
pub mod hrdlog;
pub mod iota;
pub mod kc2g;
pub mod lotw;
pub mod lotw_users;
mod neterr;
pub mod pota;
pub mod protons;
pub mod pskreporter;
pub mod qrz;
pub mod repeaterbook;
pub mod rsgb;
pub mod satnogs;
pub mod solar_cycle;
pub mod solar_regions;
pub mod solar_wind;
pub mod swpc;
pub mod swpc_scales;
pub mod tle;
pub mod wrl;
pub mod wspr;
pub mod wwff;

// tempo-app's own file: this crate is below it, and a second copy would drift.
#[cfg(test)]
#[allow(dead_code)] // the UDP half has no test here
#[path = "../../../tempo-app/src/test_ports.rs"]
mod test_ports;

use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::dxped::OperatorNeeds;
use crate::engine::{PropagationEngine, PropagationSnapshot};
use crate::model::{PathSpot, SpaceWx};

/// The version of Nexus that is running, given once at start ([`set_app_version`]): this crate's
/// own version is not it.
static APP_VERSION: OnceLock<String> = OnceLock::new();

/// Tell the fetchers which version of Nexus they ask for. The first call counts.
pub fn set_app_version(version: &str) {
    let _ = APP_VERSION.set(version.to_string());
}

/// What Nexus calls itself to every public feed: `Nexus/<version> (+https://hamradiotools.io)`. Its
/// real name and version and its own page, so the people who run the feed know who asks and where
/// to write; nothing about the operator or the computer. The account services (LoTW, eQSL, QRZ and
/// the others) and RepeaterBook, which approved one fixed name, have their own.
pub fn user_agent() -> String {
    named(APP_VERSION.get().map(String::as_str))
}

fn named(version: Option<&str>) -> String {
    let nexus = version.map_or("Nexus".to_string(), hrdlog::product);
    format!("{nexus} (+https://hamradiotools.io)")
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Build a **live** [`PropagationSnapshot`] from real NOAA SWPC space weather +
/// the operator's PSK Reporter reception reports over the last `window_secs` +
/// the NG3K announced-DXpedition calendar overlaid with ClubLog's live active
/// set.
///
/// Every live feed degrades **independently**: a DXpedition-feed failure yields an
/// empty board, a SWPC blip drops space weather, and a PSK Reporter outage/429
/// drops the XML spots — none of them fails the whole nowcast as long as *some*
/// data is present. The snapshot is stamped `"live"` only when both primary feeds
/// (space weather + spots) answered, else `"partial"`. The call returns `Err` only
/// when EVERYTHING is unreachable, so the command layer can fall back to its cache
/// or an honest offline empty-state — never to fabricated data.
///
/// `needs` is the operator's needs model — typically a [`crate::LogNeeds`] built
/// from their ADIF logbook by the caller (which owns the log). Pass an empty
/// `LogNeeds` for a newcomer: every active DXpedition then shows as an ATNO
/// candidate.
pub fn snapshot(
    mycall: &str,
    mygrid: &str,
    window_secs: i64,
    needs: &dyn OperatorNeeds,
) -> Result<PropagationSnapshot, String> {
    let xml = pskreporter::fetch_paths(mycall, window_secs).ok();
    snapshot_with_spots(mycall, mygrid, xml.as_deref(), needs, &[])
}

/// As [`snapshot`], with the PSK Reporter XML reports supplied by the caller (`None` when the
/// query failed), so it can poll incrementally ([`pskreporter::ReportFeed`]) and keep what it
/// fetched, and merging `extra_spots` (e.g. the live PSK Reporter MQTT firehose) before
/// scoring. The advisor dedupes paths by callsign, so overlap between the two sources is
/// harmless — the firehose just makes "who hears me / who I hear" richer and more current.
pub fn snapshot_with_spots(
    mycall: &str,
    mygrid: &str,
    xml_spots: Option<&[PathSpot]>,
    needs: &dyn OperatorNeeds,
    extra_spots: &[PathSpot],
) -> Result<PropagationSnapshot, String> {
    // Each feed degrades on its own — one source being down must NOT blank the whole
    // nowcast (this was the bug behind "stays in demo": a single PSK Reporter 429
    // `?`-aborted the entire snapshot).
    let reading = swpc::fetch_space_wx().ok();
    let xml_ok = xml_spots.is_some();
    let mut spots = xml_spots.unwrap_or_default().to_vec();
    spots.extend_from_slice(extra_spots);
    let plans = dxped::fetch_plans().unwrap_or_default();

    // Nothing at all from any source → let the caller fall back to its cache or an
    // honest offline empty-state. Never fabricate.
    if reading.is_none() && spots.is_empty() {
        return Err(
            "no live propagation data: space weather and spot feeds unreachable".to_string(),
        );
    }

    // Absent space weather degrades to NEUTRAL mid-cycle values, per quantity (a product that
    // did not answer leaves its number a stand-in with no stamp), not all-zero — zero SFI reads
    // as a dead band and would wrongly close the high bands when real spots are present.
    let wx = reading.as_ref().map_or_else(SpaceWx::default, |r| r.wx);
    let stamps = reading.as_ref().map(|r| r.stamps).unwrap_or_default();
    let now = now_unix();
    // The band advisor's modelled words need a usable solar flux and Kp: otherwise it reports
    // only what was heard ([`PropAdvisor::without_model`]). The insights, banners and model run
    // on only the Kp and X-ray that may speak for now (a GOES gap keeps its last flux, stamped
    // with its own old time).
    let mut snap = PropagationEngine::new(mycall, mygrid).snapshot_measured(
        now,
        &spots,
        &wx.speaking_now(&stamps, now),
        stamps.model_usable(now),
        &plans,
        needs,
    );
    // The gauges show each number as NOAA gave it, beside its stamp; the UI ages it.
    snap.space_wx.kp = wx.kp;
    snap.space_wx.xray_long = wx.xray_long;
    snap.space_wx.xray_class = format!("{}-class", wx.xray_class());
    snap.space_wx.flare = wx.flare_in_progress();
    // Which numbers are SWPC's and when each was measured, not the neutral stand-ins above:
    // only a real reading may be shown as one or reach a logged contact.
    snap.space_wx.fetched = stamps.any();
    snap.space_wx.stamps = stamps;
    snap.space_wx.ap_now = reading.as_ref().and_then(|r| r.ap_now);
    // Every published day's planetary A, for a logged contact's own date (never on the wire).
    snap.space_wx.a_by_day = reading
        .as_ref()
        .map(|r| r.a_by_day.iter().map(|s| (s.at, s.value)).collect())
        .unwrap_or_default();
    // "live" only when BOTH primary feeds answered; otherwise we served partial data.
    snap.source = if reading.is_some() && xml_ok {
        "live"
    } else {
        "partial"
    }
    .to_string();
    Ok(snap)
}

#[cfg(test)]
mod name_tests {
    use super::*;

    #[test]
    fn nexus_gives_its_name_its_version_and_its_page() {
        assert_eq!(
            named(Some("1.28.0-beta.1")),
            "Nexus/1.28.0-beta.1 (+https://hamradiotools.io)"
        );
        // Not told its version, it says none rather than a wrong one.
        assert_eq!(named(None), "Nexus (+https://hamradiotools.io)");
        // It lands in a header line: nothing in the version can end it.
        assert!(!named(Some("1.0\r\nX: 1")).contains(['\r', '\n']));
    }

    /// The services asked under the operator's own account or key, and RepeaterBook, whose approval
    /// is for one fixed name: no public feeds.
    const OWN_NAMES: [&str; 9] = [
        "cloudlog.rs",
        "clublog.rs",
        "eqsl.rs",
        "hamqth.rs",
        "hrdlog.rs",
        "lotw.rs",
        "qrz.rs",
        "repeaterbook.rs",
        "wrl.rs",
    ];

    /// ⭐ Every public feed in this folder is asked under [`user_agent`]: each client built outside
    /// the tests has it. A new fetcher that names itself otherwise, or not at all, is red here.
    #[test]
    fn every_public_feed_is_asked_under_the_same_name() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/live");
        let (mut asked, mut wrong) = (0, Vec::new());
        for entry in std::fs::read_dir(&dir).expect("src/live") {
            let path = entry.expect("entry").path();
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            if OWN_NAMES.contains(&name.as_str()) || name == "body.rs" {
                continue;
            }
            let source = std::fs::read_to_string(&path).expect("source");
            let shipped = source.split("#[cfg(test)]").next().unwrap();
            let count = |what: &str| shipped.matches(what).count();
            // The pota.app spot post names itself on the request (`spot_request`).
            let clients = count("Client::builder()") - usize::from(name == "pota.rs");
            if count(".user_agent(super::user_agent())") != clients {
                wrong.push(name);
            }
            asked += clients;
        }
        wrong.sort();
        assert!(wrong.is_empty(), "another name, or none: {wrong:?}");
        assert!(asked >= 24, "only {asked} clients: is the scan looking?");
    }
}
