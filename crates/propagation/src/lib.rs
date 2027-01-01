//! Propagation & opening intelligence for the Nexus nerve center.
//!
//! Three pillars over a shared spot + space-weather substrate:
//! - **Opening detection** ([`opening`]) — a rigorous, unit-tested detection core
//!   (operator-anchored reciprocity, per-band anomaly/onset features, an
//!   ordered-rule Es/F2-TEP/Aurora/Tropo classifier, and an anti-flap tracker),
//!   folding in the heuristic from the earlier `weak-signal-sleuth` 6 m port. (The
//!   original `detector` module it superseded has been removed.)
//! - **Adaptive propagation** (`advisor`, upcoming) — data-driven, plain-language
//!   "what's open now / point here" from observed spots + space weather, with no
//!   VOACAP expertise required.
//! - **DXpedition tracking** (`dxpedition`, upcoming) — needed + workable-now.
//!
//! The intelligence is pure logic over pluggable data-source traits so it is
//! unit-testable with synthetic data; live feed adapters (PSK Reporter MQTT,
//! RBN, NOAA SWPC) wire in behind the same traits later.

pub mod achievements;
pub mod advisor;
pub mod arrival;
pub mod award_status;
pub mod awards;
pub mod awards_more;
pub mod beacons;
pub mod besttimes;
pub mod callstats;
pub mod chirp;
pub mod contact_path;
pub mod custom;
pub mod dxcc;
pub mod dxped;
pub mod engine;
pub mod fccstate;
pub mod ffma;
pub mod flare;
pub mod geo;
pub mod gettingout;
pub mod gridrarity;
pub mod gridstate;
pub mod heardnear;
pub mod insight;
pub mod iota;
pub mod journey;
pub mod kc2g;
pub mod kpforecast;
pub mod likelihood;
pub mod mapspots;
pub mod memchan;
pub mod meteor;
pub mod model;
pub mod moon;
pub mod needalert;
pub mod opening;
pub mod oval;
pub mod p533;
pub mod pathday;
pub mod pathgeo;
pub mod pathnow;
pub mod pca;
pub mod pota;
pub mod pounce;
pub mod predict;
pub mod province;
pub mod pskr_mqtt;
pub mod regions;
pub mod repeaters;
pub mod route;
pub mod sat;
pub mod satneeds;
pub mod satsked;
pub mod solar_cycle;
pub mod solar_indices;
pub mod solar_wind;
pub mod space_wx;
pub mod spot;
pub mod stats;
pub mod storm;
pub mod swpc_scales;
pub mod us_counties;
pub mod wae;
pub mod wmm;
pub mod wpx;
pub mod wwff;

/// Live feed adapters (NOAA SWPC + PSK Reporter). Opt-in via the `live` feature.
#[cfg(feature = "live")]
pub mod live;

#[cfg(test)]
mod proptests;

pub use achievements::Achievement;
pub use advisor::{BandReport, PropAdvisor, PropAdvisory, RegionReport};
pub use awards::{
    AwardBandNeeds, AwardSummary, Awards, BandAward, BandNeed, ContactExtras, DxccDisagreement,
    EntityNeed, QslChannels, RecordFields, StateDisagreement, UsacaProgress,
};
pub use awards_more::{
    mark_award_needs, DxccChart, DxccChartRow, QslFor, QslSlot, QslWant, WaeCountry, WaeProgress,
    WpxProgress, WpxWaeWorked, WwffProgress,
};
pub use callstats::{CallStats, CallStatsIndex, StatsGrid};
pub use dxped::{
    CalendarEntry, DxpedDashboard, DxpeditionPlan, DxpeditionTracker, Ft8DxpMode, LogNeeds,
    NeedKind, NeedsSet, OperatorNeeds, WorkStatus, WorkableCard,
};
pub use engine::{
    detect_openings_tracked, offline, OpeningView, PropagationEngine, PropagationSnapshot,
    SpaceWxView, OPENING_BANDS,
};
pub use fccstate::FccStates;
pub use gettingout::{getting_out, GettingOut, HeardMe, HeardMeOn};
pub use gridrarity::{grid_rarity, GridRarity};
pub use gridstate::state_for_grid;
pub use heardnear::{heard_near, HeardNear, HeardNearList, NearLimits};
pub use insight::{generate_insights, insight_speaks_now, Insight, InsightKind, InsightLevel};
pub use journey::{
    compute as compute_journey, model as journey_model, Cell as JourneyCell,
    Collection as JourneyCollection, Feat, First, JourneyModel, JourneyQso, JourneySummary, Ladder,
    NextMilestone, PersonalBest, Rung, Streak, Tier as JourneyTier,
};
pub use kc2g::MufStation;
pub use kpforecast::{parse_kp_forecast, KpForecast, KpKind, KpPoint};
pub use likelihood::{
    mode_now_at, BandOutlook, ModeHourly, ModeNow, PathHour, PathLayer, PathModel, PropParams,
    Workability,
};
pub use mapspots::{build_map_spots, MapSpot};
pub use model::{
    band_digital_mhz, classify_spot_mode, classify_vhf_mode, digital_hole_mode, ActivityTier, Band,
    Confidence, ModeClass, PathSpot, PropMode, Region, Side, SpaceWx,
};
pub use needalert::{
    activation_alert, activator_state, add_park_need, grids_from_own_decodes, heard_from_freq,
    heard_near_me, hf_admit_spotters, mark_watched, near_me_radius_km, program_chip,
    rank as rank_needs, skimmer_grid, strip_confirm_tier, vhf_max_terrestrial_km, watched_alert,
    workable_by_getting_out, Heard, HuntedActivations, NeedAlert, NeedTag, ParkRef, StateSource,
    VHF_MIN_DX_KM,
};
pub use opening::{
    classify as classify_opening, detect as detect_openings_v2, reciprocity, BandFeatures,
    BandSignal, Feeds, Listening, OpeningConfig, OpeningEpisode, OpeningEvent, OpeningTracker,
    Receiver, Standing,
};
pub use pathday::{
    day_is_well_formed, in_north_america, path_day, refresh_hours, refresh_regions, sweep_regions,
    PathDay, PathDayBand, PathDayCell, PathDayHour, PathRegion, RegionDay, PATH_REGIONS,
};
pub use pathgeo::{
    path_geometry, path_geometry_route, KpSource, PathGeoHour, PathGeometry, PathSegment,
    SegmentKind,
};
pub use pota::{parse_pota_spots, parse_sota_spots, parse_wwff_spots, OtaSpot};
pub use predict::{
    band_outlook_ring, make_predictor, modeled_now, representative_muf, with_fallback,
    AssumedPower, HeuristicEngine, ModeledNow, PathPrediction, PathPredictor, PowerSource,
};
pub use province::province_for_call;
pub use pskr_mqtt::{
    mqtt_topics as pskr_mqtt_topics, near_region as pskr_near_region,
    parse_mqtt_report as parse_pskr_mqtt, parse_mqtt_report_payload as parse_pskr_mqtt_payload,
    region_topics as pskr_region_topics, LiveSpots, SeenReports as PskrSeenReports,
    REGION_SPOT_CAP,
};
pub use route::{
    compare_routes, compare_routes_at, Route, RouteCall, RouteConfidence, RouteReason, RouteVerdict,
};
pub use sat::{passes as sat_passes, subpoint as sat_subpoint, tle_age_days, Pass, Tle};
pub use satneeds::{pass_earn, SatNeeds, SatPassEarn};
pub use satsked::{mutual_schedule, mutual_windows, MutualWindow, SkedWindow};
pub use solar_indices::{
    parse_daily_solar_indices, parse_observed_ssn, ssn_today, DailySolarIndex, DailySolarIndices,
    ObservedSsn, SsnToday,
};
pub use solar_wind::SolarWind;
pub use space_wx::{ScalarTrend, SpaceWxHistory, SpaceWxSample, TrendDir, WxTrend};
pub use spot::Spot;
pub use stats::{compute_log_stats, ContinentTally, LogStats, ZoneTally};
pub use swpc_scales::{AlertView, GForecast, NoaaScalesView};
