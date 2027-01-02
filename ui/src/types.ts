// Shared JSON DTO contract (camelCase).
// These shapes MUST match the Rust app-logic layer exactly so the web UI
// interoperates with the Tempo core over Tauri `invoke`.

import type { EsmRoleMap } from './features/esmRoles'
import type { MacroSetId } from './features/macroSets'
import type { PopupCorner } from './features/popupCorner'

export type Presence = 'active' | 'idle' | 'stale'

export type Tier = 'TempoFast' | 'TempoDeep' | 'FT8' | 'FT4' | 'FT2' | 'FST4' | 'FST4W' | 'Q65' | 'MSK144' | 'JT65' | 'WSPR' | 'JS8'

/** Tiers Nexus DECODES but will not transmit. Mirrors `Capabilities { tx: false }`
 * in the `modes` crate — the engine is the enforcement (it refuses to arm TX or
 * start a CQ run on these); this list exists so the UI does not OFFER controls the
 * engine will refuse. Keep the two in step when a mode gains a transmitter. */
// EMPTY — every shipped tier transmits, as the modes crate's `rx_only()` says. JS8 sat here
// while its modem shipped receive-only, and stayed after `Js8Mode` became transmit-capable,
// greying out the top bar's TX On and Tune on the JS8 tier. Kept so the next receive-only
// mode has somewhere to go.
export const RX_ONLY_TIERS: readonly Tier[] = []

/** BEACON tiers: they transmit, but on a SCHEDULE and with no QSO sequence — the
 * payload is callsign, grid and power. Mirrors `Capabilities { beacon_only: true }`.
 * Distinct from RX_ONLY: these can key the radio, so TX controls stay live, but the
 * QSO controls (Call CQ, S&P, free text, Log) have nothing to act on. */
export const BEACON_TIERS: readonly Tier[] = ['WSPR', 'FST4W']

export function isBeacon(tier: Tier | null | undefined): boolean {
  return !!tier && BEACON_TIERS.includes(tier)
}

export function isRxOnly(tier: Tier | null | undefined): boolean {
  return !!tier && RX_ONLY_TIERS.includes(tier)
}

/** Is the transmitter on the air, whoever keyed it — one answer for the cockpit header's ON AIR
 * sign, the top bar's TX plate, Operate's strip, the TX meters, the S-meter's pause, the spoken TX
 * state and its earcon, and when a Remote Stop may say "stopped", so they cannot disagree.
 * `transmitting` alone is the FT slot flag, and only the slot/beacon path writes it, so a voice
 * over, CW, the tune carrier, RTTY, PSK, SSTV and a held mic key all read as receive through it
 * (#57). `txBusyReason` is the engine's `tx_owner()` arbiter, set for all seven owners;
 * `rigKeyed` is the rig's own PTT read back over CAT, for a key Nexus did not press. Nothing is
 * keyed on this answer, and the one thing refused on it is the amplifier strip's buttons
 * (AmpStrip's courtesy lock: it only ever refuses more). */
export function isOnAir(radio: Pick<RadioStatus, 'transmitting' | 'txBusyReason' | 'rigKeyed'>): boolean {
  return radio.transmitting || radio.txBusyReason != null || radio.rigKeyed === true
}

// ---- Propagation & opening intelligence (matches the `propagation` crate) ----
export type ActivityTier = 'Active' | 'Moderate' | 'Quiet' | 'Closed'
export type Confidence = 'Strong' | 'Likely' | 'Marginal'
export type NeedKind = 'Atno' | 'NewBand' | 'NewMode' | 'Confirm' | 'Satisfied'
export type WorkStatus = 'WorkNow' | 'OpeningPredicted' | 'NotOpen'

export interface RegionReport {
  region: string
  octant: string
  bearingDeg: number
  stations: number
  bidirectional: boolean
}

/** One region's best band right now (inverse of BandReport.bestRegion) — the best-band
 *  recommender. Operator-anchored. */
export interface RegionBest {
  region: string
  octant: string
  bearingDeg: number
  band: string
  tier: ActivityTier
  /** Absent when the station advised without the model (its solar flux was not measured). */
  modeled?: BandModeled
  stations: number
  bidirectional: boolean
  score: number
}

/** One (region, band) cell of the operator-anchored activity matrix. */
export interface RegionBandCell {
  region: string
  band: string
  stations: number
  hearMe: number
  iHear: number
}

/** One ionosonde's live measured ionosphere (prop.kc2g.com). MUF/foF2 null when the
 *  station didn't report; ageSecs = how stale the reading is. */
export interface MufStation {
  lat: number
  lon: number
  mufMhz: number | null
  fof2Mhz: number | null
  ageSecs: number
  confidence: number | null
}

/** NOAA SWPC R/S/G scales (0..5): radio blackout / solar radiation / geomagnetic, now,
 *  plus a forecast G with the UTC day it is for — null when NOAA's file has no block dated
 *  tomorrow (unknown; today's forecast never stands in). The date travels with the level
 *  because a kept copy outlives midnight: it is "tomorrow" only while `date` is UTC today + 1. */
export interface NoaaScalesView {
  r: number
  s: number
  g: number
  gTomorrow: { level: number; date: string } | null
  /** Stamped only on a real fetch — null/absent = never loaded (an all-zero
   * default must not render as a genuinely quiet sun). */
  asOf?: number | null
}

/** One SWPC space-weather alert/watch/warning. `issued` = Unix seconds. */
export interface AlertView {
  productId: string
  issued: number
  kind: string
  message: string
}
export interface BandReport {
  band: string
  tier: ActivityTier
  score: number
  nHearMe: number
  nIHear: number
  bestRegion: RegionReport | null
  confidence: Confidence
  reason: string
  /** MODELED openness from physics (MUF vs band freq + absorption/aurora/greyline),
   * independent of observed spots: "Open" | "Marginal" | "Closed". Lets the UI show
   * "open per model, no spots heard" so a quiet band never reads as dead. */
  modeled?: BandModeled
  /** One-clause reason for the modeled state ("open per model" / "below MUF"). */
  modeledReason?: string
}

/** Coarse modeled band openness (collapses the engine's 5-bucket workability). */
export type BandModeled = 'Open' | 'Marginal' | 'Closed'

/** Geography-based rarity of a Maidenhead grid square (Natural Earth-derived):
 * ultraRare = open water (rover/maritime/DXpedition-only), rare = islet/sliver,
 * uncommon = mostly water or polar wilderness. */
export type GridRarity = 'common' | 'uncommon' | 'rare' | 'ultraRare'

/** Direction of a space-weather quantity's recent change. */
export type TrendDir = 'rising' | 'steady' | 'falling'

/** One scalar's current value + recent slope. */
export interface ScalarTrend {
  now: number
  deltaPerHr: number
  dir: TrendDir
}

/** Rolling space-weather trend (so the UI can say "MUF building / Kp rising"). */
export interface WxTrend {
  sfi: ScalarTrend
  kp: ScalarTrend
  muf: ScalarTrend
  xray: ScalarTrend
  windowSecs: number
  samples: number
}

/** How urgently/positively an insight reads (drives colour + ordering). */
export type InsightLevel = 'good' | 'info' | 'caution' | 'alert'

/** What a predictive insight is about (drives the icon). */
export type InsightKind =
  | 'mufTrend'
  | 'solarFlux'
  | 'geomagnetic'
  | 'flare'
  | 'greyline'
  | 'esWatch'
  | 'bandHeadroom'
  | 'openingMomentum'
  | 'reciprocity'
  | 'solarWind'

/** One plain-language predictive insight line (dual-audience: plain + technical). */
export interface Insight {
  kind: InsightKind
  level: InsightLevel
  plain: string
  /** May carry a km token (the sporadic-E watch's hop span) — render through `fmtKmTokens`. */
  technical: string
  band?: string
}
export interface PropAdvisory {
  headline: string
  bands: BandReport[]
  banners: string[]
}
export interface OpeningView {
  band: string
  mode: string
  octant: string
  bearingDeg: number
  maxKm: number
  /** The distance within which 8 of 10 of the stations behind the opening are: how far the maps draw
   *  it (features/openingWedges). Absent from an older station. */
  typicalKm?: number
  /** When the band rose above its usual (Unix seconds); with the band it names the opening. Null for a
   *  band listed as open without that being known; absent from an older station. */
  openedUtc?: number | null
  /** What can be said of a band that is only listed as open: null for an opening, absent from an older
   *  station. `quiet`: the stations of either have been gone for up to ten minutes, and the row shows what
   *  it last had. Every place that shows the band as open says it (openingAlert.ts `standingWords`), and
   *  one with no room for the words does not call a quiet band open. */
  standing?: 'unknown' | 'usual' | 'above' | 'quiet' | null
  probability: number
  stations: number
  confidence: string
  /** Numeric combined confidence in [0,1] (the v2 detector score). */
  confidenceScore: number
  /** Far stations confirmed two-way with the operator in the window. */
  reciprocalPairs: number
  /** Onset anomaly z-score (how far above the band's own baseline). */
  anomalyZ: number
  /** Seconds since onset (stamped by the tracker in the command layer). */
  onsetSecs: number
  /** Opened within the last ten minutes (from an older station: at this poll). A window that alerts
   *  announces each opening once (openingAlert.ts `openingsToAnnounce`). */
  isNew: boolean
  note: string
}
/** One completed opening episode from the persistent openings log
 * (get_openings_log; mirrors propagation::OpeningEpisode). */
export interface OpeningEpisode {
  band: string
  /** Propagation-mode label: "Tropo" | "Sporadic-E" | "Aurora" | "F2" | "Unknown". */
  mode: string
  startedUtc: number
  endedUtc: number
  durationSecs: number
  /** False when the opening was already live at startup — duration under-counts. */
  onsetKnown: boolean
  peakZ: number
  maxKm: number
  peakStations: number
  bearingDeg: number
  octant: string
}
export interface WorkableCard {
  call: string
  entity: string
  need: NeedKind
  band: string
  bearingDeg: number
  octant: string
  distanceKm: number
  status: WorkStatus
  /** Modelled contact-likelihood word (Closed/Marginal/Fair/Good/Excellent). */
  likelihood: string
  /** Likelihood score 0..1 (model, possibly upgraded by live evidence). */
  likelihoodScore: number
  /** Live PSK Reporter spots confirm this band toward the DX region. */
  liveConfirmed: boolean
  howToCall: string
  /** The announced FT8 DXpedition protocol (propagation::Ft8DxpMode), kept structured
   * beside the English `howToCall` sentence. `SuperFox` is the one Nexus does not decode
   * in this version — the interface says so before the operator calls, and it branches on
   * this field rather than on the wording of that sentence. Absent = none announced. */
  ft8Mode?: 'FoxHound' | 'Mshv' | 'SuperFox' | null
  windowHint: string
  priority: number
  /** Announced modes (NG3K) — routes map click-to-work to the right cockpit.
   * Empty/missing = unannounced (treated as digital). */
  modes?: string[]
}
/** One band's outlook on a path: best workability + window + per-UTC-hour grid. */
export interface BandOutlook {
  band: string
  workability: string
  score: number
  window: string
  /** True when the best window is a short low-band greyline (terminator) spike. */
  grayline: boolean
  /** Per-UTC-hour likelihood (24 values, hour 0..23) — the heatmap row. */
  hourly: number[]
  /** Circuit reliability: % of the 24 h the band is usable (≥ Fair) — a coverage metric. */
  reliability: number
  /** Per-mode workability right now (P.533 engine only — real SNR statistics vs
   * each mode's required SNR). Empty/absent on the heuristic → the UI hides it. */
  modeNow?: { mode: string; score: number }[]
  /** Per-UTC-hour path detail (24 entries; null = no mode carries this band that hour):
   * the P.533 model's layer, hops and take-off angle. P.533 engine only — a monthly
   * median, not today's measurement. Absent on the heuristic. */
  detail?: (PathHour | null)[]
}
/** How one hour's signal travels on a path, per the P.533 model. */
export interface PathHour {
  layer: 'E' | 'F2'
  hops: number
  takeoffDeg: number
  /** The hour's median SNR (dB in the model's 1 Hz bandwidth): only meaningful as a difference
   * between two routes. Absent from an older shack. */
  snrDb?: number
  /** Beyond 7000 km: the hop geometry the long-path method assumes from distance alone (the
   * same every hour and band) — an estimate, not a modelled ray. */
  estimated: boolean
}
/** One UTC hour of model-free path geometry (propagation::pathgeo). */
export interface PathGeoHour {
  /** Start of the hour described: the NEXT occurrence of that UTC hour (unix s). */
  unix: number
  /** null exactly when `kpSource` is `unknown`, and so are `capLatDeg` and `polarFrac`. */
  kp: number | null
  /** `forecast` = SWPC's prediction; `measured` = observed; `current` = no outlook sample
   * covers the hour, so SWPC's latest reading is carried forward; `unknown` = no space-weather
   * data held at all. Word a forecast as a forecast, and an unknown Kp as unknown. */
  kpSource: 'measured' | 'forecast' | 'current' | 'unknown'
  capLatDeg: number | null
  /** Shares of the path (0..1): poleward of the cap, on the grey line, sunlit. */
  polarFrac: number | null
  greylineFrac: number
  sunlitFrac: number
  greyMe: boolean
  greyDx: boolean
  /** The stretches of the arc inside the polar cap or on the grey line in this hour (fractions
   * from the operator, 0, to the far end, 1) — what the map draws when the day is scrubbed to it.
   * Absent when none, and from an older shack. */
  segments?: { from: number; to: number; kind: 'polar' | 'grey' }[]
}
/** One route's geometry over the next 24 h (polar cap, auroral oval, grey line, Kp). */
export interface PathGeometry {
  distKm: number
  bearingDeg: number
  maxGmlatDeg: number
  nowHour: number
  /** Crosses the live auroral oval now; absent when no oval is held (unknown, not "no"). */
  ovalNow?: boolean
  /** 24 entries, UTC hour 0..23. */
  hours: PathGeoHour[]
  /** The stretches of the arc inside the polar cap or on the grey line in the request's hour, as
   * fractions of its length from the operator (0) to the far end (1). Absent from an older shack. */
  segmentsNow?: { from: number; to: number; kind: 'polar' | 'grey' }[]
}
/** Which way round the great circle the model favours for one band at the request's hour
 * (propagation::route). The model's opinion only: never "confirmed". */
export interface RouteCall {
  band: string
  verdict: 'short' | 'long' | 'either' | 'unknown'
  confidence?: 'likely' | 'possible'
  /** Long-path minus short-path median SNR (dB), when the model gives both. */
  marginDb?: number
  shortBcr: number
  longBcr: number
  reasons: (
    | { kind: 'oneClosed'; open: 'short' | 'long' }
    | { kind: 'margin'; better: 'short' | 'long' }
    | { kind: 'withinMargin' }
    | { kind: 'bothClosed' }
    | { kind: 'greyLine'; route: 'short' | 'long' }
  )[]
}
/** What a logged contact's path grade is asked from: the fields the grade reads. */
export interface PathGradeAsk {
  whenUnix: number
  band: string
  grid?: string | null
  myGrid?: string | null
  /** ADIF PROP_MODE: a contact not by the ionosphere (satellite, EME …) is never graded. */
  propMode?: string | null
  /** The passthrough fields the grade reads (SFI, K_INDEX, ANT_AZ, the stamp's). */
  extra: [string, string][]
}
/** A logged contact's path grade as the Logbook shows it. `why` holds reason tokens
 * (`MARGIN_S`, `HEARD_L:3`, `LATEDT:60/12` …), put into words by features/pathGrade. */
export interface PathGrade {
  verdict: 'short' | 'long' | 'either' | 'unknown'
  confidence?: 'likely' | 'possible'
  why: string[]
  /** `logged`: stamped on the contact when it was logged. `modelled`: graded later, model only. */
  tier: 'logged' | 'modelled'
  /** The route named (the short path when none is) crosses the polar cap. */
  polar: boolean
  /** Where the sunspot number came from: the flux the contact logged, or today's (recent). */
  ssnSource?: 'logged' | 'recent'
  /** The contact's own stamp was made for another grid or band (edited since). */
  stampStale?: boolean
}
/** One contact's path over the day it was made (the contact card). */
export interface ContactPathDay {
  pred: PathPrediction
  ssnSource: 'logged' | 'recent'
  grade?: PathGrade
}
export interface PathCoverage {
  graded: number
  open: number
  outside: number
}
/** The success measures over graded contacts (the expert's check on the grading). */
export interface PathValidation {
  all: PathCoverage
  polar: PathCoverage
  nonPolar: PathCoverage
  byBand: [string, PathCoverage][]
  headingJudged: number
  headingAgree: number
}
export interface PathGradingStatus {
  running: boolean
  contacts: number
  graded: number
  ungradable: number
  cellsDone: number
  cellsTotal: number
  finishedUnix?: number
  last30Days?: PathValidation
}
/** Per-path HF prediction (the PathPredictor seam): operator↔DX, best-first. */
/** The storm correction laid over a P.533 answer (`propagation::storm::StormNote`). */
export interface StormNote {
  /** The highest Kp that lowered any hour. */
  kp: number
  /** Some hour had no Kp, measured or forecast, and was left as P.533 gave it. */
  hoursWithoutKp: boolean
}

/** The transmit power a prediction assumes (`propagation::AssumedPower`). */
export interface AssumedPower {
  watts: number
  source: 'setting' | 'rig' | 'amplifier' | 'default'
  /** An amplifier is set up on the radio. */
  amplifier: boolean
}

export interface PathPrediction {
  /** Engine that produced it: "p533" or "heuristic". */
  engine: string
  /** P.533 could not run, so `engine` is the heuristic that answered. Absent when false. */
  engineFallback?: boolean
  /** The storm correction laid over this P.533 answer. Absent when it changed nothing. */
  storm?: StormNote
  /** The transmit power the answer assumes and where it came from. */
  power?: AssumedPower
  bands: BandOutlook[]
  /** Controlling MUF (MHz) on the path now — the band ceiling. */
  mufNow: number
  /** Per-UTC-hour MUF (24 values) — the ceiling line above the heatmap. */
  mufHourly: number[]
  /** Path geometry, on a per-path outlook only (never the DX ring). */
  geometry?: PathGeometry
  /** The same request along the long path, with its own geometry — P.533 only, and
   * unvalidated for the long path (the reference implementation is short-path only). */
  longPath?: PathPrediction
  /** Per band, the route the model favours now; present only beside `longPath`. */
  routes?: RouteCall[]
  /** The request's day as the path-over-the-day strip draws it; per-path outlook only. */
  day?: PathDay
  /** What a flare or a proton event does to this route NOW (propagation::pathnow), display only:
   * never folded into the model's numbers. Per-path outlook only; absent when nothing is happening. */
  overlay?: PathHourOverlay
  /** The "now" line beside the climatology (propagation::pathnow::space_now): a flare, a proton
   * event, a NOAA watch, each with its own time. Absent when nothing is happening. */
  spaceNow?: SpaceNow
}
/** Where a flare footprint came from: NOAA's current D-RAP grid, or the analytic field from GOES. */
export type HafSource = 'noaa' | 'goes'
/** When HF is estimated to recover, and whose estimate: NOAA's own (its grid), or NOAA's rule of
 * thumb from the X-ray level. */
export interface FlareRecoveryAt {
  at: number
  source: 'noaa' | 'ruleOfThumb'
}
/** One band's overlay on a route now. Every figure is an estimate from NOAA's inputs. */
export interface BandNow {
  band: string
  /** Hops the D-region crossings were counted for; `hopsModelled` false = assumed 4000 km F2 hops. */
  hops: number
  hopsModelled: boolean
  /** Estimated flare absorption over the path (dB), while a flare (M1+) footprint stands. */
  flareDb?: number
  /** Estimated polar-cap (proton) absorption over the path (dB), during an S1+ event. */
  pcaDb?: number
  /** Where `flareDb` came from: NOAA's grid at every crossing, the GOES estimate (no current grid,
   * or the split kept the grid's proton part out), or both. Absent from an older shack. */
  flareFrom?: 'noaa' | 'goes' | 'both'
  /** Stretches the map draws on the ribbon for this band now. */
  segments?: PathSegmentNow[]
}
export interface PathSegmentNow {
  from: number
  to: number
  kind: 'polar' | 'grey' | 'flareWeak' | 'flareOut' | 'pca'
}
/** A route's "now" overlay (propagation::pathnow::PathHourOverlay). */
export interface PathHourOverlay {
  unix: number
  kp: number | null
  kpSource: PathGeoHour['kpSource']
  capLatDeg: number | null
  source: {
    xrayAt?: number
    xrayLong?: number
    haf?: HafSource
    drapValidAt?: number
    recovery?: FlareRecoveryAt
    protonsAt?: number
    j10?: number
    sScale?: number
    /** During a proton event with NOAA's grid as the footprint: the geomagnetic latitude poleward
     * of which the flare figure took no more than the GOES X-ray part (the grid's proton part is
     * counted once, as polar-cap absorption). */
    flareCapGeomag?: number
  }
  bands: BandNow[]
}
/** The "now" line's facts (propagation::pathnow::SpaceNow). */
export interface SpaceNow {
  flare?: {
    r: number
    xrayLong: number
    xrayAt: number
    haf: HafSource
    drapValidAt?: number
    hafSubMhz: number
    out?: string
    weak?: string
    recovery?: FlareRecoveryAt
  }
  protons?: { s: number; j10: number; at: number }
  watch?: { g: number; from: number; to: number; issued: number }
}
/** One band at one UTC hour of a path's day (propagation::pathday). Modelled, never measured. */
export interface PathDayCell {
  /** Short-path modelled reliability, whole percent. */
  shortPct: number
  /** Long-path modelled reliability, when the engine models the long path (unvalidated). */
  longPct?: number
  /** The route the model favours that hour; absent without a long path to compare. */
  verdict?: RouteCall['verdict']
  confidence?: RouteCall['confidence']
}
/** One UTC hour's band-independent geometry in a path's day. */
export interface PathDayHour {
  unix: number
  /** null exactly when `kpSource` is `unknown` (no space-weather data held). */
  kp: number | null
  /** Where the hour's Kp came from (see PathGeoHour.kpSource). */
  kpSource: PathGeoHour['kpSource']
  polarShort: boolean
  polarLong?: boolean
  greyMe: boolean
  greyDx: boolean
}
/** A path over the day: band rows (highest first) × 24 UTC hours, both routes, plus the hours. */
export interface PathDay {
  nowHour: number
  mufShort: number[]
  mufLong?: number[]
  /** Each route's highest geomagnetic latitude (degrees): the polar cap proper from 70°, below
   * that only the auroral zone. Absent from an older shack. */
  maxGmlatShort?: number
  maxGmlatLong?: number
  bands: { band: string; cells: PathDayCell[] }[]
  hours: PathDayHour[]
}
/** A word the path model gives an hour (never a number: the figures are relative). */
export type Workability = 'Closed' | 'Marginal' | 'Fair' | 'Good' | 'Excellent'
/** The mode a Best times answer is for. */
export type BestMode = 'FT8' | 'FT4' | 'CW' | 'SSB'
/** What a Best times answer can be asked for: a mode, or meteor scatter on one band. */
export type BestChoice = BestMode | 'Meteors 6m' | 'Meteors 2m'
/** A band and its word (`get_best_times`). */
export interface BestBandWord {
  band: string
  word: Workability
}
/** Estimated absorption now (a flare, a proton event) on one band, whole dB. */
export interface BestAbsorbed {
  band: string
  db: number
}
/** What "now" says in a Best times answer. */
export interface BestNow {
  kind: 'try' | 'longShot' | 'notNow'
  band?: string
  word?: Workability
  route?: 'short' | 'long'
  /** The top of the hour the band's run ends (unix seconds); absent with `allDay`. */
  untilUnix?: number
  allDay: boolean
  runnerUp?: BestBandWord
  passedOver?: BestAbsorbed
  absorbed?: BestAbsorbed
}
/** One window over the next 24 hours: a run of hours at Fair or better on one band. */
export interface BestWindow {
  band: string
  fromUnix: number
  toUnix: number
  word: Workability
  route?: 'short' | 'long'
  greyline: boolean
  longShot: boolean
  stormKp?: number
}
/** The answer folded from the path prediction (`propagation::besttimes`). */
export interface BestTimes {
  engine: string
  mode: BestMode
  perMode: boolean
  now: BestNow
  windows: BestWindow[]
  week: { forecastUntilUnix?: number; flags: { dayUnix: number; kp: number }[] }
  /** Highest band first; cells by UTC hour. `word` is the favoured path's; `short` and `long` are each
   *  path's own (no `long` where the engine models none, neither from an older shack). */
  chart: {
    band: string
    licensed: boolean
    cells: { word: Workability; route?: 'short' | 'long'; short?: Workability; long?: Workability }[]
  }[]
  hours: PathDayHour[]
  nowHour: number
  longUsed: boolean
  /** The licence has no transmit band in this mode: the answer is empty for that, not the path. */
  noTxBand?: boolean
}
/** What an answer's location rests on. */
export interface BestBasis {
  kind: 'grid' | 'position' | 'entity'
  from?: 'typed' | 'logForm' | 'heard' | 'callbook' | 'callbookBase' | 'logged'
  grid?: string
  /** The home call whose callbook record answered a stroked call: used (`callbookBase`), or left out
   *  because it is in another country (with an entity centre). */
  base?: string
}
/** One hour of a meteor-scatter answer. */
export interface MeteorHour {
  /** The top of the hour (unix seconds UTC). */
  unix: number
  /** Against the best of the 24, which is 100: the height of a bar, never printed. */
  score: number
  word: 'best' | 'good' | 'fair' | 'poor'
  /** The side of the direct line with more of the trails, a compass octant. */
  side: string
  /** One of the shower's own hours on this path. */
  shower?: boolean
}
/** Meteor scatter over the next 24 hours (`propagation::meteor`): geometry and the calendar. */
export interface MeteorHours {
  band: '6m' | '2m'
  /** 24 entries, this hour first. */
  hours: MeteorHour[]
  /** How high the trails stand over the horizon this hour (degrees). */
  lift: number
  /** This hour's turn off the direct bearing and the two headings (degrees); absent: point straight. */
  turn?: { off: number; you: number; they: number }
  /** The shower near its peak; the hour its radiant is overhead, when that is none of its hours. */
  shower?: { name: string; overheadUnix?: number }
}
/** `get_best_times`: an answer, or the code of a case with no answer. */
export interface BestTimesView {
  state:
    | 'answer'
    | 'noGrid'
    | 'enterCall'
    | 'unplaceable'
    | 'sameEntity'
    | 'maritime'
    | 'you'
    | 'tooClose'
    | 'meteorClose'
    | 'meteorCentre'
    | 'meteorFar'
  call: string
  entity?: string
  basis?: BestBasis
  /** The operator's own grid the answer was worked out from (present with an answer). */
  myGrid?: string
  km?: number
  bearing?: number
  answer?: BestTimes
  /** The answer to a meteor ask, in place of `answer`. */
  meteor?: MeteorHours
  /** With `meteorFar`: the longest path one trail spans on the band. */
  limitKm?: number
  engine: string
  engineFallback?: boolean
  power?: AssumedPower
  /** The antenna gain (dBi, transmit plus receive) the answer assumed. */
  antGainDbi?: number
  storm?: StormNote
  spaceNow?: SpaceNow
}
/** One of the fixed DX regions with its path over the day (`get_path_regions`). */
export interface RegionPathDay {
  id: string
  lat: number
  lon: number
  /** CQ zones the region counts (for ordering by the operator's needs and contacts). */
  zones: number[]
  day: PathDay
}
export interface PathRegions {
  engine: string
  /** P.533 could not run, so `engine` is the heuristic that answered. Absent when false. */
  engineFallback?: boolean
  storm?: StormNote
  power?: AssumedPower
  /** When the model part was computed (unix s); the hours are current at every ask. */
  computedUnix: number
  regions: RegionPathDay[]
}
/** One receiver who decoded the operator ("getting out"). */
export interface HeardMe {
  call: string
  grid: string | null
  band: string
  snr: number | null
  bearingDeg: number
  km: number
  octant: string
  ageSecs: number
}
/** One receiver's newest report of the operator on one band in one mode. */
export interface HeardMeOn {
  call: string
  band: string
  mode: string
  /** When the report reached Nexus (Unix seconds), not when they heard the operator. */
  time: number
  snr: number | null
}
/** "Am I getting out?" — who is hearing the operator now (observed). */
export interface GettingOut {
  count: number
  maxKm: number
  reports: HeardMe[]
  /** The same reports, the newest per station, band and mode: what a decode or roster row is marked
   *  with (features/heardMe). Absent from an older station. */
  marks?: HeardMeOn[]
}
/** One OVATION aurora-oval sample (probability 0..100 %) for the map overlay. */
export interface AuroraPoint {
  lat: number
  lon: number
  prob: number
}
/** The OVATION oval (get_aurora) and what it is: a FORECAST for `forecastAt`, made from the
 *  solar wind observed at `observedAt` (both NOAA's own stamps, Unix seconds UTC, null when the
 *  file carried none), in the copy fetched at `fetchedAt`. */
export interface AuroraOval {
  points: AuroraPoint[]
  observedAt: number | null
  forecastAt: number | null
  fetchedAt?: number | null
  /** OVATION's own equatorward edge (its 10 % line): one latitude per 15° of longitude from
   *  −180 (bin centres −172.5 + 15·i), null where OVATION never reaches it. Absent from an older
   *  station. */
  edge?: { north: (number | null)[]; south: (number | null)[] }
}
/** A forward-calendar entry — an announced DXpedition to plan for. */
export interface CalendarEntry {
  call: string
  entity: string
  region: string
  startUnix: number
  endUnix: number
  bands: string[]
  modes: string[]
  octant: string
  bearingDeg: number
  distanceKm: number
  /** Best-band outlooks (modelled daily windows + heatmap rows). */
  outlook: BandOutlook[]
  /** One-line headline, e.g. "20m Good 1400–1700Z". */
  best: string
  /** The operation's own website when the calendar source published one (about a
   * third do). Absent → the UI falls back to the callsign's QRZ page. */
  website?: string | null
  /** What the operation is for this operator: the strongest need over every band it announced
   * (`Satisfied` = worked on all of them). Null = not judged (no announced band, or not a DXCC
   * entity); absent from an older station. */
  need?: NeedKind | null
  /** Which announced modes are new, as announced, while `need` is `NewMode` (else empty), so the
   * panel names them instead of a bare "new mode". Absent from an older station. */
  newModes?: string[]
  /** Club Log's most-wanted rank of the entity (1 = rarest), when the source carried one. */
  mostWantedRank?: number | null
}
export interface DxpedDashboard {
  workableNow: WorkableCard[]
  active: string[]
  upcoming: CalendarEntry[]
  /** Every operation on the air now with what its announcement said (dates, bands, modes, page):
   * the calls of `active`, in that order. Absent from an older station, where an operation on
   * the air is known only by its call and its work-now cards. */
  onAir?: CalendarEntry[]
}

/** One DXpedition's modelled contact windows from YOUR grid ("Your Window") —
 * computed by the configured prediction engine (get_dxped_windows). */
export interface DxpedWindow {
  call: string
  /** Which model produced it: "p533" → the badge shows P.533, else modelled. */
  engine: string
  /** P.533 could not run, so `engine` is the heuristic that answered. Absent when false. */
  engineFallback?: boolean
  storm?: StormNote
  /** One-line headline, e.g. "17m Good 0230–0430Z" (same format as CalendarEntry.best). */
  best: string
  /** Top bands' 24 h outlooks, best first — feeds LikelihoodHeatmap. */
  outlook: BandOutlook[]
  /** Week planner: per-day best shot, index 0 = today (empty/absent for 1-day calls). */
  days?: DxpedDayBest[]
  /** Announced on-air dates (forward-calendar entries only; null = active NOW,
   * no date gate). The wake-me alarm fires only inside these. */
  startUnix?: number | null
  endUnix?: number | null
}
/** One day of the week planner: best-band headline + 0..1 score for the strip. */
export interface DxpedDayBest {
  dayUnix: number
  best: string
  score: number
}
/** Polar-cap absorption (PCA) view — GOES protons through the D-RAP2 model
 * (get_pca). Null command result = no proton data ever fetched (offline);
 * empty `points` = quiet sky (draw nothing). */
export interface PcaView {
  /** J(≥10 MeV) pfu — the NOAA S-scale driver (S1=10, S2=100, …). */
  j10: number
  /** Day/night 30 MHz polar-cap absorption (dB). */
  a30Day: number
  a30Night: number
  /** Polar-cap cutoff (geomagnetic latitude, °) at the measured Kp; null without a measured Kp
   *  (the edge is unknown, and `points` is drawn at the quiet-field cap). */
  cutoffDeg: number | null
  points: { lat: number; lon: number; db30: number }[]
  /** The GOES proton sample's own time (Unix seconds); absent from an older station. */
  protonsAt?: number | null
  /** NOAA's S-scale from `j10`; absent from an older station. */
  sScale?: number
  /** NOAA's rule of thumb for how long the event lasts (hours); null where it says nothing. */
  sepRecoveryH?: number | null
  /** The approximate cap edge at `cutoffDeg`, [north, south] closed [lon, lat] rings; null without
   *  a measured Kp. */
  edge?: [number, number][][] | null
  /** Whether a proton event is held now, by the shack's one rule (`pca::proton_event`: S1+, dated,
   *  under 30 min). Absent from an older station, which counts as no event. */
  protonEvent?: boolean
  /** When the held event stops being held (the sample time + 30 min, from the shack); present exactly
   *  when `protonEvent` is. The map stops drawing it then on its own clock. */
  protonEventUntil?: number | null
  /** The shack's reason (`pca::proton_state`): held, or why not. Absent from an older station. */
  protonWhy?: 'held' | 'quiet' | 'stale' | 'ahead' | 'undated'
}

/** Satellites view (get_satellites): amateur-bird subpoints now + next-24h passes
 * over the QTH. Null = no orbital elements (or all >30 d stale) — draw nothing. */
export interface SatView {
  /** MEDIAN age (days) of the element sets INSIDE the 30 d ceiling — the sets
   * this view was built from, whether or not each produced a `birds` row (a
   * bird sgp4 refused is counted here and named in `excluded` as
   * `noPosition`). Badge stale when > 14. Median, never the oldest: the 30 d
   * ceiling that decides which birds are usable also bounds the oldest usable
   * one just under itself, so a max badges a current catalog stale forever. */
  tleAgeDays: number
  /** The set-wide bands behind `tleAgeDays`, the same three `TleStatus`
   * carries and from the same backend partition — the Satellites chip and the
   * Connect Passes pane read them here, Settings and the Now-Bar lane read
   * them there, and one catalog described two ways is the bug class this
   * readout came from. `usableCount` is what the ceiling admits (`agingCount`
   * of them past the 14 d line and drifting); `heldBackCount` sits out
   * entirely and is disjoint from it, each of those birds named in
   * `excluded`. */
  usableCount: number
  agingCount: number
  heldBackCount: number
  /** When the serving element snapshot was FETCHED (unix; 0 = never/legacy/
   * bundled) and where it came from ("mirror" | "celestrak" | "import" |
   * "legacy" | "bundled" — the installer's seed snapshot) —
   * pipe health, a different fact from tleAgeDays' physics quality. */
  tleFetchedAt: number
  tleSource: string
  birds: {
    name: string
    /** NORAD catalog number — the stable identity recorded beside a ★'d name
     * (upstream renames change names, never catalog numbers). */
    norad?: number | null
    lat: number
    lon: number
    altKm: number
    footprintKm: number
    /** Ground track ±now ([unix, lat, lon] per minute): past = trail, future =
     * projection; the map interpolates along it for real-time motion. */
    track: [number, number, number][]
    /** SatNOGS status ('in orbit' | 're-entered' | 'launch failed' | 'future'; older
     * catalogs say 'alive' | 'dead' — read it through isInOrbitStatus) from the
     * mirror's amateur catalog. Absent when the serving snapshot predates the
     * catalog or came from the Celestrak fallback leg — never guessed. */
    status?: string | null
    /** The catalog says this bird carries at least one LIVE amateur
     * transmitter. Only meaningful beside a `status`: absent/undefined means
     * the catalog was never asked, `false` means it answered "nothing left to
     * work". Seeding requires it true; the Birds list marks alive-but-false
     * birds silent (satHealth.ts). */
    amateur?: boolean
    /** What an operator WORKS this bird with, derived by the mirror publisher
     * from the bird's live amateur transmitters: any of `'linear'` (an
     * SSB/CW transponder passband), `'fm'` (an FM voice repeater),
     * `'digital'` (a packet/data channel pair) and `'beacon'` (downlink only
     * — nothing to work). A SET, not one label: QO-100 really does carry
     * three at once (a linear transponder, digital segments and a beacon),
     * and a bird with both an FM repeater and a linear transponder must not
     * have half of itself thrown away.
     *
     * ABSENT = the catalog never classified this bird, and is NEVER a guess.
     * That happens on an old mirror payload, on the installer's bundled seed
     * snapshot until it is re-cut, on the Celestrak fallback leg, and after a
     * downgrade round-trip (a build that predates this field rewrites the
     * on-disk catalog without it). Every consumer must degrade to its
     * pre-classification behaviour, never to a guessed class. An EMPTY array
     * is a different answer: classified, with nothing live to work. */
    classes?: string[] | null
    /** A satellite that only sends: a weather satellite with pictures on 137 MHz. `amateur` is
     * false and `classes` empty beside it. Absent otherwise. */
    receiveOnly?: boolean
  }[]
  /** Sorted by AOS; geometry only — no transponder/workability claim. */
  passes: SatPass[]
  /** Amateur birds with NO row in `birds`, each with its reason. Existence is
   * elements-driven, so a bird nothing carries current elements for used to
   * vanish silently; these are the ones a surface should be able to name
   * ("no current elements") rather than quietly omit. Empty before the
   * catalog lands. */
  excluded: SatExcluded[]
}

/** A known amateur bird the current view cannot place, and why. */
export interface SatExcluded {
  name: string
  norad: number
  /** SatNOGS status when the catalog knows the bird. */
  status?: string | null
  /** Does the catalog still list a LIVE amateur transmitter? Absent when the
   * catalog does not know this bird — which must read as NOT ASKED, never as
   * "no transmitters" (satHealth.ts believes only an explicit `false`). */
  amateur?: boolean | null
  /** noElements — no source had elements at all. staleElements — past the
   * 30 d ceiling where SGP4 accuracy is gone. noPosition — current elements
   * that sgp4 still refused (a decaying orbit does this). */
  reason: 'noElements' | 'staleElements' | 'noPosition'
}
export interface SatPass {
  name: string
  /** NORAD catalog number — the stable identity recorded beside a ★'d name
   * (upstream renames change names, never catalog numbers). */
  norad?: number | null
  aosUnix: number
  losUnix: number
  maxElDeg: number
  aosAzDeg: number
  losAzDeg: number
  /** SatNOGS operational status. On schedule rows the live weekly cache
   * answers first and the mirror's amateur catalog seeds the birds it has no
   * answer for; SatView passes carry the catalog's. Absent when neither knows
   * the bird — never guessed. */
  status?: string | null
  /** What this pass could EARN (needed grids/entities reachable through the
   * footprint). Stamped ONLY by get_sat_pass_needs; absent everywhere else. */
  earn?: SatPassEarn | null
  /** The pass OUT-LASTED the backend's 6 h backscan: `aosUnix` is the scan
   * window's edge, not a rise time the sky ever saw (AO-10-class multi-hour
   * passes). Stamped by get_satellites so a surface can say "already up"
   * instead of printing a fabricated clock time — report what was done,
   * never a sentinel the consumer must guess about. Absent when false. */
  aosClamped?: boolean
}

/** One window in which THIS station and another can both see the same bird at
 * or above the floor — the sked answer. Times are unix SECONDS. */
export interface SatSkedWindow {
  satName: string
  norad?: number | null
  startUnix: number
  endUnix: number
  /** The instant the window is at its best (where `mutualElDeg` is attained). */
  peakUnix: number
  /** THE quality number: the highest elevation the WORSE-OFF end reaches at any
   * single instant. Never above either station's own maximum — a window is only
   * as good as the end that has it lower. */
  mutualElDeg: number
  /** How high the bird gets for THIS station inside the window. */
  maxElHereDeg: number
  /** …and for the other station. The two are routinely tens of degrees apart:
   * one end can have an overhead pass while the other scrapes the treeline. */
  maxElThereDeg: number
  /** Where to point at `peakUnix`, from HERE (° from N, clockwise). */
  peakAzHereDeg: number
  /** How old the elements will be (days) when this window happens. */
  elementAgeDays: number
  /** False once the elements would be over 14 days old by then: still shown,
   * to be re-checked nearer the time rather than relied on. */
  firm: boolean
}

/** The sked answer. An EMPTY `windows` is a real answer for most pairs, which
 * is why the separation and the birds scanned ride along — they are what tells
 * the operator "impossible" apart from "nothing was looked at". */
export interface SatSked {
  /** The square the answer is about (a callsign may have resolved it). */
  theirGrid: string
  separationKm: number
  /** The elevation floor applied at BOTH ends. */
  minElDeg: number
  days: number
  birds: string[]
  windows: SatSkedWindow[]
}

/** One pass's earn summary (spec §3 needs-aware ranking). Counts are complete;
 * the sample lists are capped at 8 (sorted). */
export interface SatPassEarn {
  /** Reachable 4-char grids not yet worked via satellite (Satellite-VUCC slots). */
  newGrids: number
  gridSample: string[]
  /** Reachable current-DXCC entities never worked at all (ATNO candidates). */
  newEntities: number
  entitySample: string[]
  /** Sort key, not a quantity: an ATNO outranks any number of grids. */
  score: number
}

/** One SatNOGS DB transmitter/transponder entry (data CC-BY-SA 4.0). */
export interface SatTransmitter {
  description: string
  /** SatNOGS's curated "still transmitting" flag — measured community truth. */
  alive: boolean
  mode: string | null
  uplinkLowHz: number | null
  downlinkLowHz: number | null
  /** Linear INVERTING transponder: the uplink runs BACKWARDS relative to the
   * downlink and the sidebands swap (LSB up / USB down). Per-transponder data,
   * never a global setting — a station that gets it wrong lands on a different
   * QSO. False when SatNOGS doesn't say (the safe reading). */
  invert: boolean
  /** Passband edges. A linear transponder is a BAND, not a frequency; null on a
   * single-frequency transmitter. */
  uplinkHighHz: number | null
  downlinkHighHz: number | null
  /** Per-leg modes — `mode` above cannot express USB-down / LSB-up. */
  uplinkMode: string | null
  downlinkMode: string | null
  /** SatNOGS `type`: "Transmitter" (beacon, downlink only), "Transponder"
   * (linear passband), "Transceiver" (FM repeater). */
  kind: string | null
  /** The DOWNLINK's symbol rate as SatNOGS lists it — it qualifies `mode`, never
   * `uplinkMode`. May be fractional (45.45). null = not known (the backend reads
   * SatNOGS's 0 as not known too); absent = a station that predates the field. */
  baud?: number | null
}

/** Which VFO carries the UPLINK during a pass (Settings.satVfoMap).
 * "off" = no uplink mapping, so nothing is written to a transmit VFO; the
 * downlink is corrected without one. */
export type SatVfoMap =
  | 'off'
  | 'downlink-only'
  | 'uplink-only'
  | 'a-down-b-up'
  | 'a-up-b-down'
  | 'main-down-sub-up'
  | 'main-up-sub-down'

/** Per-bird detail (get_sat_detail): SatNOGS data + the current/next pass geometry. */
export interface SatDetail {
  name: string
  /** NORAD catalog number parsed from the TLE; null if unparseable. */
  norad: number | null
  /** SatNOGS operational status ("in orbit"/"re-entered"/"launch failed"/"future";
   * older data says "alive"/"dead" — read it through isInOrbitStatus);
   * null = no data yet (offline since install) — render nothing, never guess. */
  status: string | null
  transmitters: SatTransmitter[]
  /** When the SatNOGS snapshot was fetched (unix secs); null = never. */
  dataFetchedAt: number | null
  /** The snapshot was fetched FOR this bird. false = not fetched yet, so empty
   * `transmitters` means "not known", never "none listed". Absent = a station
   * that predates the field (read as covered). */
  transmittersCovered?: boolean
  /** Age (days) of THIS bird's element set — the >14 d arm-confirm's input.
   * Absent when the bird has no elements; never >30 (that case is refused
   * wholesale — the command errors naming the age). */
  elementAgeDays?: number | null
  /** The pass in progress, or the next one over the operator (24 h); null = none/no grid. */
  pass: SatPass | null
  /** (unix, az°, el°) samples across `pass` for the polar plot; empty without a pass. */
  passTrack: [number, number, number][]
  /** The range rate (km/s, positive while the bird recedes) at `pass`'s rise, its closest approach and its
   *  set, each `[unix, km/s]`: what a planning table shifts the bird's frequencies by. Empty without a pass;
   *  absent from a station that predates the field. For planning only: the tracker reads the range rate
   *  itself on every tick. */
  passRates?: [number, number][]
}

/** Live pass auto-track state (sat_track_status); null = not tracking. */
export interface SatTrackStatus {
  name: string
  /** armed = waiting (no rotor commands until 5 min before AOS);
   * prepositioning = slewing to the AOS azimuth; tracking = following.
   * A rotor-less track never reports 'prepositioning' — there is nothing to
   * slew, so it stays 'armed' until AOS. */
  state: 'armed' | 'prepositioning' | 'tracking'
  /** Which steering surfaces this track is allowed to drive. The rotor half
   * is fixed at arm time; the Doppler half follows the live consents (EITHER
   * leg driven + a HELD transponder — without one the tick tunes nothing, and
   * the label must not claim a dial the operator kept), so a mid-pass change
   * or a transponder release moves the label exactly when it moves the
   * behaviour. 'pass-only' = neither surface: pass state/geometry only —
   * legal, useful for timing, and the UI should say exactly that rather than
   * implying the radio or mast is driven.
   *
   * ROTOR-vs-RADIO only. WHICH leg is driven is dopplerDownlink /
   * dopplerUplink — the legs are separately consented, and one string cannot
   * carry two facts without lying about one of them. */
  mode: 'rotor+doppler' | 'rotor-only' | 'doppler-only' | 'pass-only'
  /** Is Doppler correcting the RECEIVE dial, and the TRANSMIT VFO? Read from
   * the engine's own legs derivation (the one the tick writes by), every
   * tick, so they report what is being DONE. They come apart routinely: the
   * downlink is automatic once a transponder is held; the uplink waits for a
   * mapping confirmed for the radio in play AND for a transponder with an
   * uplink leg at all — on a simplex (one-channel) bird or a beacon,
   * dopplerUplink is false even under a confirmed mapping, because the engine
   * writes no split there. Neither says a correction has been SENT —
   * downlinkHz / uplinkHz do that, and only once one has. */
  dopplerDownlink: boolean
  dopplerUplink: boolean
  /** What can be offered for the uplink on the radio in play, when Doppler is
   * not already driving it. 'confirm' = uplinkOfferMap was derived from the
   * connected rig and needs one confirmation; 'confirm-mapping' =
   * uplinkOfferMap is the mapping ALREADY IN FORCE, unconfirmed for this
   * radio (a second rig, a reused id, or an upgraded uplink-only file) —
   * confirming keeps the operator's choice, never replaces it;
   * 'switch-mapping' = the mapping in force is confirmed and CANNOT carry this
   * pass on this radio, while uplinkOfferMap can — the one offer that appears
   * over a settled choice, because a choice that cannot work is not one this
   * correction overwrites (the operator still clicks); 'ask' = full duplex, but
   * the wiring is the operator's to state (no pre-fill); 'none' = one VFO, or a
   * rig we cannot identify — nothing to propose. */
  uplinkOffer: 'confirm' | 'confirm-mapping' | 'switch-mapping' | 'ask' | 'none'
  /** The mapping for 'confirm'/'confirm-mapping'/'switch-mapping'; null
   * otherwise — a guess here is the wrong-uplink generator the enumeration
   * exists to prevent. */
  uplinkOfferMap: SatVfoMap | null
  /** The radio the offer (and any uplink write) is about, by name. Routing and
   * peg-lock can change it mid-pass. '' when no profile names it. */
  uplinkRadio: string
  /** …and by RadioProfile.id — what a confirmation must be RECORDED for. The
   * confirm button and the rail's mapping select pass THIS id to
   * confirmSatUplink, never the active radio at click time: the copy names
   * uplinkRadio, and the grant has to land on the rig the operator saw named
   * even if the active radio moved between the poll and the click. */
  uplinkRadioId: number
  /** The sideband the engine will command the TX (split) VFO into while this
   * pass owns the uplink (the inverting-bird swap), or null when nothing is
   * commanded. THE display source for the TX-sideband claim — never re-derive
   * it from the SatNOGS record (the record and the command disagree exactly
   * where it matters: CW/data downlinks, downlink-only mappings, an operator
   * mode take-back). */
  txMode?: string | null
  /** Did a rotator this track WAS driving stop answering mid-pass? The track
   * carries on — the pass clock, Doppler and the transponder hold are a
   * different surface from the mast — but it stops claiming an antenna, so
   * `mode` demotes and azDeg/elDeg go null.
   *
   * Its own field because 'no rotator in this track' and 'the rotator quit'
   * are different facts that the demoted `mode` cannot tell apart: one is how
   * the operator armed the pass, the other is something that happened to him,
   * and only the second is worth a toast. */
  rotorLost?: boolean
  /** Where the ANTENNA was last actually COMMANDED — after the flip, the
   * calibration trim and the deadband. NOT a read-back: it is what the rotator
   * was told. Null until a command has genuinely been sent (the armed phase
   * drives nothing), and `elDeg` is null for the whole pass on an az-only
   * rotator, which is never told an elevation — so nothing has to infer
   * az-only from a sentinel value. Inside the deadband these are the LAST SENT
   * pair, which is what makes the gap below a real tracking error. */
  azDeg: number | null
  elDeg: number | null
  /** Where the bird RISES — from the pass, not a command. Honest during the
   * armed phase, under its own name. */
  aosAzDeg: number
  /** How high the pass PEAKS (degrees) — from the pass geometry like aosAzDeg,
   * so it is known for the whole track. The AOS alert (satPassAlert.ts) states
   * the pass facts from this, without a second IPC fetch. */
  maxElDeg: number
  /** Where the BIRD is, unrounded by rotator policy. The gap between this and
   * the commanded pair IS the tracking error — with a deadband in play the two
   * legitimately differ by a couple of degrees. Null until AOS: below the
   * horizon there is no look angle. */
  satAzDeg: number | null
  satElDeg: number | null
  /** Slant range (km) and range-rate (km/s, positive receding); null before
   * AOS, when there is nothing to measure. */
  rangeKm: number | null
  rangeRateKmS: number | null
  /** How high the bird is above the earth (km) — its ALTITUDE, not the slant
   * range above, which is measured from the operator. Recomputed each tick
   * because it genuinely moves (an elliptical bird runs hundreds of km between
   * perigee and apogee, and that shape is what a fast or a lazy Doppler shift
   * looks like from the ground). Absent until the bird is up, on the same
   * terms as `rangeKm` — a surface shows no altitude at all rather than 0 km. */
  altKm?: number | null
  /** What Doppler has the radio tuned to, and by how much (Hz). All null
   * unless a transponder is held AND Doppler is enabled — never a fabricated
   * frequency (the plain dial is NOT the downlink under an uplink-only map). */
  downlinkHz: number | null
  uplinkHz: number | null
  downlinkShiftHz: number | null
  uplinkShiftHz: number | null
  /** The transponder the ENGINE holds, not what this browser last clicked. */
  transponder: string | null
  transponderIndex: number | null
  /** True when the held transponder mirrors the passband (uplink runs backwards). */
  inverting: boolean
  /** Where the operator sits INSIDE the passband, signed from its centre (Hz),
   * and how wide that passband is either side. This is the coordinate the two
   * legs genuinely share — they are on different bands, so absolute frequency
   * is not one — and it is the whole of what `inverting` means: the uplink
   * sits at the NEGATED offset, so tuning up the band walks the uplink down
   * it. `halfWidthHz` is 0 for a CHANNEL — an FM bird or a beacon, which has no
   * passband to sit inside — and nothing may draw a passband of zero width.
   * Both null unless Doppler is actually tuning. */
  offsetHz: number | null
  halfWidthHz: number | null
  /** Age (days, at ARM time) and epoch (unix) of the element set this track
   * FROZE — the per-pass freeze is kept (one set drives the whole pass) and
   * this makes the frozen set's age visible (the rail's Elements row).
   * Arming past 30 d is refused outright, so these never describe a rotten set. */
  elementAgeDays: number
  elementEpochUnix: number
  aosUnix: number
  losUnix: number
}

/** The transponder the ENGINE holds right now (get_sat_transponder) — the
 * read-back for setSatTransponder. The hold is released backend-side at LOS
 * and on a live-track stop, so a UI trusting only its own last click shows a
 * hold that no longer exists; poll this instead. */
export interface SatTransponderHeld {
  /** The bird the hold belongs to. */
  name: string
  /** Raw index into the getSatDetail list (dead entries included). */
  index: number | null
  description: string
  /** Which radio the pick BOUND to and what it actually wrote. Null when no
   * pick has been made. */
  binding: SatBinding | null
  /** While the pick waits for an over to end (`binding.waits`): the bird that
   * over is on, null for none. */
  working?: string | null
}

/** Which rig a satellite pick routed to, and what the tune-on-pick actually
 * wrote to it. The confirmed frequency fields fill in only when the RIG
 * ACKNOWLEDGED the command on the wire (the radio loop's report) — until then
 * the leg sits in `pending*` (the honest "tuning…" state the 2 s poll resolves)
 * and a leg that never lands turns into a `note`. A line printing computed
 * centres beside a radio that never moved is the exact dishonesty the
 * readiness rail exists to kill — 0.24.2 shipped it. */
export interface SatBinding {
  radioId: number | null
  radioName: string
  /** The band the downlink lands in — the routing input, shown so the operator
   * can see WHY this rig was chosen. */
  band: string
  /** The mode class routed on: true = FM (an FM bird follows the FM rule). */
  fm: boolean
  /** Uplink and downlink are the SAME frequency — the 145.825 ISS/APRS
   * digipeater class. One dial carries both legs: no split is written, nothing
   * engages the rig's cross-band satellite mode, and this line shows ONE
   * frequency rather than the same number twice. */
  simplex: boolean
  /** Confirmed on the wire; null until the rig acknowledged (or refused). */
  downlinkMhz: number | null
  uplinkMhz: number | null
  /** Requested but not yet acknowledged — rendered as a leg still tuning. */
  pendingDownlinkMhz: number | null
  pendingUplinkMhz: number | null
  /** Why nothing (or one leg only) moved. Null = it all landed. */
  note: string | null
  /** Picked while the radio transmits: nothing has been sent yet, and all of it
   * goes out when the transmission ends. */
  waits?: boolean
}

/** Real-time solar wind (DSCOVR) — the leading geomagnetic indicator (leads Kp/A). */
export interface SolarWind {
  /** Bz (GSM), nT. Negative = southward = geoeffective. */
  bzNt: number
  /** Total field magnitude Bt, nT. `null` = not known (the magnetometer row carried Bz without it;
   *  an older station sends 0). */
  btNt: number | null
  /** Bulk speed, km/s. `null` = not known (the plasma feed did not answer, or its newest reading
   *  is not from this sample's moment). ⚠️ An OLDER station sends 0 for the same thing — the Sun's
   *  wind never blows below ~250 km/s, so a reader treats a speed ≤ 0 as not known too. */
  speedKms: number | null
  /** Proton density, p/cm³. `null` = not known (an older station sends 0). */
  density: number | null
  /** When the magnetometer reading was made, Unix seconds UTC. Absent from an OLDER station, whose
   *  sample's age cannot be known — see `solarWindAgeSecs` in propViz. */
  timeUnix?: number
}

export interface SpaceWxView {
  sfi: number
  kp: number
  aIndex: number
  xrayClass: string
  flare: boolean
  /** Raw GOES long-band (0.1–0.8 nm) X-ray flux, W/m² — the true flare magnitude
   * behind `xrayClass`/`flare` (drives the map's D-RAP flare layer). */
  xrayLong?: number
  /** Real-time solar wind; absent when the DSCOVR feed is unavailable. */
  solarWind?: SolarWind | null
  /** Whether any number above is a reading NOAA answered rather than the model's stand-in.
   *  Absent from an older station, whose numbers read as they always did. */
  fetched?: boolean
  /** When each number was measured, NOAA's own sample time (Unix seconds UTC). null = that
   *  number is a stand-in, never a reading: it is drawn as "no data". `aDay` is 00:00 UT of the
   *  day the daily planetary A (`aIndex`) belongs to. See propViz `wxReading`. */
  sfiAt?: number | null
  kpAt?: number | null
  xrayAt?: number | null
  aDay?: number | null
  /** The instantaneous ap estimated from the measured Kp — an estimate, shown on hover only. */
  apNow?: number | null
}

/** The 60 s X-ray fast lane (`get_xray_now`) — fresher than the 5-min prop
 * snapshot so flare onset shows in ~1 min. */
export interface XrayNow {
  /** GOES long-band X-ray flux, W/m². */
  flux: number
  /** The GOES sample's own time (Unix seconds, UTC), not the fetch time — a feed gap shows
   *  as an old sample (propViz `xrayFastFresh`). */
  asOf: number
  /** The six-hour trace, `[unix, flux]` per five minutes (each bucket's peak), oldest first: the
   *  sparkline. Absent from an older station. */
  series?: [number, number][]
  /** The raw GOES minutes of the last 70 minutes, `[unix, flux]`, oldest first: the direction word.
   *  Absent from an older station, which then gets no direction word (never one from the peaks). */
  recent?: [number, number][]
  /** NOAA's newest flare event, when its list answered. */
  event?: FlareEvent | null
  /** NOAA's D-RAP grid — sent only while the flux is M1 or above. */
  drap?: DrapGrid | null
}

/** One flare as NOAA's event list reports it (Unix seconds, UTC). A time NOAA has not called
 *  yet is null, never a guess. */
export interface FlareEvent {
  /** When NOAA last updated the entry. */
  at: number
  beginAt: number
  beginClass: string | null
  maxAt: number | null
  maxClass: string | null
  maxFlux: number | null
  endAt: number | null
  currentClass: string | null
}

/** NOAA's D-RAP global grid of Highest Affected Frequency (MHz). Rows north first, columns west
 *  first, regular spacing, columns round the whole globe. */
export interface DrapGrid {
  /** NOAA's `Product Valid At`. */
  validAt: number
  /** NOAA's `Estimated Recovery Time`, when it gives one. */
  recoveryAt: number | null
  lats: number[]
  lons: number[]
  /** `lats.length × lons.length`, row-major. */
  haf: number[]
}
export interface PropagationSnapshot {
  advisory: PropAdvisory
  openings: OpeningView[]
  dxpeditions: DxpedDashboard
  spaceWx: SpaceWxView
  /** Provenance: 'live' (both feeds fresh), 'partial' (some feeds live, others
   *  unreachable), 'cached' (stale last-good), or 'offline' (no live data — an
   *  honest empty snapshot; NEVER fabricated/demo data). */
  source: 'live' | 'partial' | 'cached' | 'offline'
  /** When this data was produced (Unix seconds, UTC). */
  asOf: number
  /** Located spots for the map (own-call + region + cluster/RBN + own decodes). */
  spots?: MapSpot[]
  /** "Worldwide activity" band ranking (the same advisor over the GLOBAL firehose),
   *  shown beside the operator-reachable `advisory` so a chaser sees busy-worldwide
   *  vs workable-for-you. Absent when the firehose adds nothing beyond reachable. */
  worldwide?: PropAdvisory
  /** Rolling space-weather trend (SFI/MUF/Kp/X-ray rising/steady/falling) — drives the
   *  "MUF building" insight + trend arrows. All-steady until the buffer fills. */
  wxTrend?: WxTrend
  /** Ranked plain-language predictive insights ("MUF building → 6m soon", flare, Kp,
   *  greyline, Es watch). */
  insights?: Insight[]
  /** Best band PER reachable region — the best-band recommender (operator-anchored). */
  bestToRegion?: RegionBest[]
  /** The operator-anchored (region, band) activity matrix. */
  regionBand?: RegionBandCell[]
  /** The stations a receiver near the operator is copying right now (the last 15 minutes). Empty with no
   *  grid set; absent from a station that predates the field. */
  heardNear?: HeardNearList
  /** The big meteor shower near its peak now, by name: the one Best times names. Absent with none, and from
   *  a station that predates the field. */
  shower?: string
}

/** Heard near you, as the station sends it (`propagation::heardnear`). Near is decided there, per band
 *  group: 500 km on HF, 400 km on 6 m and up. `rows` is freshest first and holds at most 40 of each group,
 *  so a busy HF window never pushes a 6 m station out; the totals count every station of each group. */
export interface HeardNearList {
  rows: HeardNear[]
  hfTotal: number
  vhfTotal: number
}

/** One station a receiver near the operator is copying (`propagation::heardnear`). A measurement: the
 *  receiver has a known place (a PSK Reporter monitor's own grid, an RBN skimmer's from the published
 *  table), and the operator's own decodes are not in it. */
export interface HeardNear {
  call: string
  /** Band label ('20m'). */
  band: string
  /** The freshest report's mode, when its source named one. */
  mode?: string | null
  /** The freshest report's frequency (MHz), when its source carried one. */
  freqMhz?: number | null
  /** The station's own grid, when a report carried it. */
  grid?: string | null
  /** The NEAREST receiver copying it, and how far that receiver is from the operator (km). */
  rxCall: string
  rxKm: number
  /** How many distinct receivers inside the band group's distance have it. */
  receivers: number
  /** The best signal report among them (dB), when any carried one. */
  snr?: number | null
  /** Seconds since the freshest report. */
  ageSecs: number
}

/** One located spot for the map (placed by grid, or DXCC centroid if grid-less). */
export interface MapSpot {
  call: string
  lat: number
  lon: number
  band: string
  heardMe: boolean
  ageSecs: number
  /** When the report was made (Unix secs). Not `asOf - ageSecs`: a cached snapshot keeps its
   *  `asOf` while its spots are rebuilt on every poll. */
  time: number
  approx: boolean
  /** Exact spot frequency (MHz) when the source carried one (cluster/RBN, PSKR
   * HTTP) — what map click-to-work tunes to. Null = band-level only. */
  freqMhz?: number | null
  /** Mode named by the source ("CW", "FT8", "SSB"…) — routes click-to-work to the
   * right cockpit. Null = unknown (treated as digital). */
  mode?: string | null
  /** The mode the skimmer whose spot this is named, where a click goes by it; `mode` is then the
   * band plan's guess from the frequency. Absent for every other dot. */
  skimmed?: string | null
  /** DXCC entity name (cty.dat) — the selected-spot card's "who/where". */
  entity?: string | null
  /** Rarity of the station's grid — only for spots placed by a real grid. */
  gridRarity?: GridRarity | null
  /** CQ zone from the same resolution. */
  cqZone?: number | null
}

/** Top-level operating mode reflected in the snapshot. */
export type OpMode = 'chat' | 'qso' | 'fieldDay'

/** How PTT (transmit keying) is asserted. */
export type PttMethod = 'cat' | 'rts' | 'dtr' | 'vox'

/** SSB sideband / phone mode used for a channel. */
export type RadioMode = 'USB' | 'FM'

/** The licence-class band edges a scope tints (`get_privilege_spans`): where the station's class may
 *  transmit a section's emission, from the transmit gate's own table. Display only — the gate decides. */
export interface PrivilegeSpans {
  /** The class the spans are for ('novice' | 'technician' | 'general' | 'advanced' | 'extra' | 'open'). */
  class: string
  /** The section whose emission they judge ('digital' | 'phone' | 'cw' | 'rtty' | 'keyboard'). */
  mode: string
  /** No edges: the gate allows every frequency (`open`), and `spans` is empty. */
  unrestricted: boolean
  /** `[lo, hi)` MHz, ascending: inside one the class may key that emission, outside every one it may not. */
  spans: [number, number][]
}

/** A preset entry in the band plan (one tap to QSY there). */
export interface BandChannel {
  band: string
  group: 'HF' | 'VHF' | 'UHF'
  dialMhz: number
  mode: RadioMode
  label: string
  note: string
  /** May this licence class transmit here? FALSE means RECEIVE-ONLY, not hidden — no
   *  licence restricts listening, and the radio tunes there regardless. Display only: the
   *  transmit gate is in Rust and refuses the over on its own. Optional so an older
   *  backend (or a stored plan) reads as transmit-capable, which is what it used to mean. */
  tx?: boolean
}

/**
 * One selectable audio device: the value to STORE plus the text to SHOW.
 *
 * Identical strings on Windows/macOS (cpal reports the OS's friendly name). On Linux
 * `name` is the ALSA PCM name (`plughw:CARD=CODEC,DEV=0`) and `label` its card description
 * (`USB AUDIO CODEC`) — the string the operator's system, `aplay -l`, KDE, pavucontrol and
 * WSJT-X all show. ⚠️ Only `name` is ever written to settings: two identical rig codecs
 * share a label, so a label cannot address a device.
 */
export interface AudioDeviceInfo {
  name: string
  label: string
  /**
   * Which USB device (parent hub) this card is inside — i.e. WHICH RADIO, when that is
   * resolvable. Two rigs with the same codec chip both enumerate as "USB Audio Device" and the
   * `" #2"` that separates them is assigned by enumeration order, so a stored name silently
   * means the OTHER rig after one is moved to a different socket; this is the fact that does not
   * move with it.
   *
   * ⚠️ Validation and display only, never persisted. `undefined`/`null` wherever topology is
   * unavailable (every non-macOS platform today), so nothing may be REFUSED on its absence.
   */
  usbHub?: number | null
}

/** Audio input + output devices discovered on the host. */
export interface AudioDevices {
  input: AudioDeviceInfo[]
  output: AudioDeviceInfo[]
}

/** A Parks/Summits On The Air activator currently on the air (hunter feed). */
export interface OtaSpot {
  program: string
  reference: string
  name: string
  activator: string
  freqKhz: number
  mode: string
  spotter: string | null
  comment: string | null
  grid: string | null
  /** Exact park position when the feed carries one. POTA sends it on every row;
   *  SOTA sends no position at all, so a summit is null here AND in `grid`. */
  lat?: number | null
  lon?: number | null
  /** This park/summit has never been logged (hunter side) — a NEW PARK. */
  newPark?: boolean
  /** Your own signal is being received on this band right now (live PSKR). */
  bandOpen?: boolean
  /** You have logged this activator AT THIS REFERENCE since 0000Z on the station clock — the
   *  activation running now is hunted. The board hides these by default and counts what it hid.
   *  Absent on a station that does not send it (an observed Remote feed), and the board then
   *  offers no Hide worked chip at all rather than hiding rows it cannot judge. */
  huntedToday?: boolean
  /** The US states (and DC) and Canadian provinces the activator is in, country first ("US-ND",
   *  "CA-ON"): a park's, each of them for a park on a state line, or a summit's from its SOTA
   *  association. Empty anywhere else. Absent on a station that does not send it (a Remote feed
   *  from a station or page before application v18), and the row then shows no state. */
  states?: string[]
  /** Those of `states` a contact here would add to Worked All States on this spot's band: the
   *  station's need scorer, from the log. The row lights its state when any is listed. */
  neededStates?: string[]
  /** Where the activator is: the DXCC entity as cty.dat names it ("Canada" for VE3/KD9TAW, a
   *  summit by its SOTA association) and its continent code ("NA", "EU", "SA", "AF", "AS", "OC").
   *  null when the station could not place the spot; absent on a station that does not send it.
   *  The board's continent and country filters show such a row under All only. */
  country?: string | null
  continent?: string | null
}

/** One activator placed for the Connect map's parks layer (`get_ota_map_spots`).
 *  POTA only — a SOTA spot carries no position to plot. */
export interface OtaMapSpot {
  program: string
  reference: string
  name: string
  activator: string
  freqMhz: number
  mode: string
  lat: number
  lon: number
  /** Placed by grid square (~4 km) rather than the feed's own coordinates. */
  approx: boolean
  ageSecs: number
  /** Never logged before — a new park for the hunter. */
  newRef: boolean
}

/** How a Kp sample was arrived at — SWPC's own word, not our inference.
 *  Only `observed` is measured; `estimated` is SWPC's fill for a period whose
 *  observations are not final, so it belongs with the modelled half. */
export type KpKind = 'observed' | 'estimated' | 'predicted'

/** One 3-hourly planetary-K sample. */
export interface KpPoint {
  timeUnix: number
  kp: number
  kind: KpKind
  /** NOAA G-scale for the period ("G1".."G5"), null on a quiet sky. */
  noaaScale: string | null
}

/** The NOAA planetary-K outlook: about a week back and three days forward. */
export interface KpForecast {
  points: KpPoint[]
  /** When the station fetched this copy (Unix seconds); absent from an older station. */
  fetchedAt?: number | null
}

/** "Coming" (`get_arrival_outlook`): what NOAA expects to reach Earth, three ways of knowing
 *  kept apart — the watch (NOAA's call), the model run (WSA-Enlil) and the measurement at L1 —
 *  each with its own time. Every part is absent when it is not known; nothing is filled in.
 *  Times are Unix seconds UTC. */
export interface ArrivalWatch {
  serial: number
  code: string
  issued: number
  days: { day: number; g: number }[]
  comment: string | null
  /** First G1+ day's 00Z … the last one's end. */
  window: [number, number] | null
  maxG: number
}
export interface ArrivalModelPoint {
  at: number
  speed: number
  density: number
  cloud: boolean
}
export interface ArrivalModel {
  /** The model file's own publication time, when the server sent one. */
  runAt: number | null
  fetchedAt: number
  peak: ArrivalModelPoint | null
  arrival: { riseAt: number; start: number; end: number; speedFrom: number; speedTo: number; cloud: boolean } | null
}
export interface ArrivalL1Sample {
  at: number
  arrives: number
  speed: number | null
  bt: number | null
}
export interface ArrivalL1 {
  latest: ArrivalL1Sample | null
  jump: {
    at: number
    arrives: number
    speedBefore: number | null
    speedAfter: number | null
    btBefore: number | null
    btAfter: number | null
  } | null
}
/** One of NOAA's numbered active regions on the visible disc (the shack's `get_solar_regions`). */
export interface SolarRegion {
  region: number
  /** Heliographic latitude, degrees (positive north). */
  latDeg: number
  /** Heliographic longitude from the central meridian, degrees (positive EAST, as NOAA gives it). */
  lonDeg: number
  location: string | null
  magClass: string | null
  spotClass: string | null
  area: number | null
  numberSpots: number | null
  mFlareProbability: number | null
  xFlareProbability: number | null
}

/** NOAA's region list as the shack judges it on its own clock: regions only while `held`. */
export interface SolarRegionsView {
  held: boolean
  /** `held`, `stale`, `ahead`, or `none` (no list held). */
  why: 'held' | 'stale' | 'ahead' | 'none' | string
  /** The observed day, Unix seconds of its 00:00 UTC. */
  observedDay: number | null
  /** Until when a held list is drawn (Unix seconds); present exactly when `held` is. */
  until: number | null
  regions: SolarRegion[]
}

export interface ArrivalOutlook {
  watch: ArrivalWatch | null
  model: ArrivalModel | null
  l1: ArrivalL1 | null
  /** The 3-day forecast's geomagnetic rationale: NOAA's own words, untranslated. */
  rationale: { issued: number; text: string } | null
}

/** One day of NOAA SWPC's daily solar indices. `null` = SWPC published no value for that day —
 *  never a zero. A sunspot number of 0 is a real reading (a spotless Sun). */
export interface DailySolarIndex {
  /** 00:00 UTC of the day, Unix seconds. */
  dayUnix: number
  /** Observed 10.7 cm solar flux (SFI). */
  sfi: number | null
  /** SESC daily sunspot number — a daily count, not the smoothed number the model uses. */
  ssn: number | null
}

/** The last ~30 days of NOAA's daily solar indices, oldest first. EMPTY = the file has never
 *  arrived, which the Space Wx box says rather than draw a line. */
export interface DailySolarIndices {
  days: DailySolarIndex[]
  /** Today's running sunspot count from NOAA's observed-SSN file, or null/absent: no row for the
   *  current UTC day yet, the file has not arrived, or an older station. Never one of `days`. */
  today?: SsnToday | null
}

/** The current UTC day's sunspot count so far. NOAA revises it during the day, so it travels
 *  with the time the station fetched it. */
export interface SsnToday {
  /** 00:00 UTC of the day the count is for, Unix seconds. */
  dayUnix: number
  ssn: number
  /** When the station fetched it, Unix seconds. */
  fetchedAt: number
}

/** The operator's current activation state (POTA/SOTA). */
export interface Activation {
  /** "POTA" | "SOTA", or null when not activating. */
  program: string | null
  reference: string | null
  qsoCount: number
  /** Where the park or summit is ("US-ND"; two or more for a park on a state line). */
  states?: string[]
  /** The state the activation's contacts carry as ADIF MY_STATE ("ND"), or null: none known. */
  myState?: string | null
  /** Each park (one, or a two-fer's) with its distinct contacts on the current UTC day — a dupe
   *  adds nothing — and how many were park to park. */
  parks?: ActivationPark[]
  /** The grid the contacts carry as MY_GRIDSQUARE while activating, or null: none. */
  grid?: string | null
  /** When it started, Unix seconds. */
  startedAt?: number
  /** The UTC day the counts are of (unix / 86400): when it moves on, they start again. */
  utcDay?: number
  /** Taken up at launch from the activation the last session left running, and PAUSED until the
   *  operator answers "Still activating" (`resumeActivation`): nothing is tagged with the park,
   *  keyed or spotted meanwhile. */
  restored?: boolean
  /** Only on the answer to a Stop pressed here that could not take the station back to the
   *  "My station" profile it was on before the park's (a run, a contact or a queued message under
   *  way): that profile, to pick in the top bar once it has ended. */
  stationProfileBack?: StationProfileChoice
}

/** One park of the running activation and what it holds today. */
export interface ActivationPark {
  reference: string
  count: number
  p2p: number
  /** The calls this park's contacts today were worked under (STATION_CALLSIGN, else OPERATOR;
   *  null for neither), each with its own distinct contacts — one activation file each, as
   *  signed — most first. More than one: POTA counts each call separately, not as `count`. */
  calls?: { callsign: string | null; count: number }[]
}

/** A zero-config auto-detected USB radio (from `detect_rigs`). */
export interface DetectedRig {
  portName: string
  vid: number
  pid: number
  product: string
  manufacturer: string
  /** Hamlib model guessed from the USB product string (null = chip known, rig not). */
  suggestedModel: number | null
  suggestedModelName: string | null
  /** Bridge-chip name (e.g. "Silicon Labs CP210x") or "USB (native)". */
  chip: string
  /** Driver guidance + official link when one is needed on this OS. */
  driverNote: string | null
  driverUrl: string | null
  driverBundled: boolean
  /** The radio's own CAPTURE device, told by where it is plugged in. */
  suggestedAudio: string | null
  /** Its own PLAYBACK device, from the output list: another name than the capture one on Windows. */
  suggestedAudioOut: string | null
  /** Is its sound card known? "likely": the only one here that looks like a radio's, for the only
   * radio: filled in, and the operator is asked to check it. "missing": none here is its own. "unclear": the system does not say. */
  soundCard?: 'found' | 'likely' | 'missing' | 'unclear' | null
  /** Set when this port is a recognised sound-card INTERFACE CABLE (Digirig, RIGblaster)
   * rather than a radio. It never implies a rig model — an interface can be wired to any
   * radio, so the operator still picks one. */
  interfaceName: string | null
  /** PTT method to pre-fill for that interface ("rts"). Null when not an interface. */
  interfacePttMethod: string | null
  /** Does keying share the CAT serial port? true = leave PTT Serial Port blank; false = it has
   * its own; null = varies by model, so ask rather than pre-fill (guessing keys the wrong rig). */
  interfaceSharesCatPort: boolean | null
  /** One plain sentence about this interface for the operator. */
  interfaceNote: string | null
  /** Two-port rigs: true = the CI-V/CAT side of the pair, false = the second port that never
   * answers CAT, null = single-port/unknown. Breaks the tie between two rows that otherwise
   * both say "Icom IC-7610". */
  civSide: boolean | null
  /** The other port of the same radio, when that is certain. */
  pairPort?: string | null
  /** The second port of this radio keys the transmitter. */
  secondKeys?: boolean
  /** The name of the radio already set up on this device. */
  knownRadio?: string | null
  /** The device's own name when Nexus has no model for it ("Icom IC-R8600"). */
  deviceName?: string | null
  /** Whose radio it looks like when USB does not name the model. Never a model to fill in. */
  looksLike?: string[]
  /** Only a bridge chip shows: a radio, a cable or something else. */
  purposeUnknown?: boolean
  /** The USB facts of this port in one line, for the copy button. No serial number, no path. */
  usbReport?: string
}

/**
 * Mode-change request variants accepted by `set_mode`. The "-run" / "-monitor"
 * / "-sp" suffixes pick the operator role within QSO / Field Day modes.
 */
export type ModeRequest =
  | 'chat'
  | 'qso-run'
  | 'qso-monitor'
  | 'fieldday-run'
  | 'fieldday-sp'

/** When, and on which band and mode, a B4 station was last worked (#753): on this band where the mark
 *  says this band, on any where it says another. */
export interface WorkedLast {
  whenUnix: number
  band: string
  mode: string
}

export interface Station {
  call: string
  grid: string | null
  snr: number
  lastHeardSlot: number
  heardCount: number
  presence: Presence
  /** True if this callsign has been worked (logged) before. */
  worked: boolean
  /** Worked before ON THE CURRENT BAND (and mode when b4MatchMode is set) — WSJT-X's
   * stronger CallBand scope, shown as the solid B4 chip; call-anywhere is the hollow one. */
  workedBand?: boolean
  /** The contact behind that mark. Absent: not worked, a contest's own mark, or an older station. */
  workedLast?: WorkedLast
  /** Worked on the current band, but only before the B4 cutoff (Settings b4Since), so `workedBand`
   *  is false. A needed confirmation asks it beside `workedBand`: needs go by the whole log. */
  workedBandEarlier?: boolean
  /** Seconds since your most recent QSO with this station, any band or mode (base call), as on a
   *  spot row — for the roster's timed Hide worked. Null/absent = never worked, or an older
   *  station that does not send it. */
  workedAgoSecs?: number | null
  /** That QSO fell on today's UTC day, by the station's clock. */
  workedTodayUtc?: boolean
  /** DXCC entity name (country), resolved from the callsign. */
  country?: string | null
  /** Tier/protocol last heard on — 'TempoFast' = Tempo, 'FT8'/'FT4' = digital ops. The Tempo
   * roster shows only Tempo (TempoFast) stations; Operate shows all. */
  tier?: Tier | null
  /** Geography-based rarity of the station's grid. */
  gridRarity?: GridRarity | null
  /** Uploads to LoTW within the recency window (see DecodeRow.lotwUser). */
  lotwUser?: boolean
  /** Audio offset (Hz) of the station's last decode — where they were heard on the
   * waterfall. A roster click passes it so RX/TX move there like a Band Activity
   * double-click. Null for stations known only from free-text attribution. */
  freqHz?: number | null
  /** Who this station is calling — the addressee of its last decoded frame. Null when
   * it addressed nobody, i.e. it is calling CQ (the roster renders that as "CQ"). */
  calling?: string | null
  /** The CQ modifier when the last frame was a CQ — 'DX', 'NA', 'POTA', 'TEST', a zone
   *  number. Null for a plain CQ or a station working somebody. Shown beside "CQ" so a
   *  directed call is not mistaken for one you can answer. */
  cqDir?: string | null
  /** The kind of the station's last decoded frame: a CQ, a call to someone (grid), a report, a rogered
   *  report (R-12, or RRR: `roger`), a sign-off (RR73 or 73), or anything else (free text). Read-only; absent
   *  from an engine that does not send it, and null where it is not known. The Guided board's words tell
   *  "Calling K1ABC" from "In a contact with K1ABC" by it, and fall back to "Busy with K1ABC" without it. */
  lastKind?: 'cq' | 'call' | 'report' | 'roger' | 'signoff' | 'other' | null
  /** Primary administrative subdivision as its ADIF `STATE` code — a US state from the
   * callsign (FCC index) or the heard grid, or a Canadian province from the regional
   * numeral. The same hint the needed board uses. Null elsewhere in the world, or when
   * the FCC index isn't loaded. */
  state?: string | null
}

export interface ContestEvent {
  name: string
  startUnix: number
  endUnix: number
  url: string | null
}

export interface ChatMessage {
  from: string | null
  to: string | null
  text: string
  slot: number
  directedToMe: boolean
  outbound: boolean
  snr: number | null
  freqHz: number | null
  dtSec: number | null
  tier: Tier | null
  /** Outbound directed message the recipient acknowledged (an RR73 ACK came back) —
   * a REAL delivery confirmation, not the "a later reply implies they heard us" guess. */
  /** `[have, tot]` for an INBOUND message that never fully arrived — the chunks that did land.
   * The thread shows what came through and "2 of 3 received", instead of the message simply
   * never appearing. A chat client does not silently swallow a message. */
  incomplete?: [number, number] | null
  delivered?: boolean
  /** Outbound directed message still HELD in the store-and-forward queue — never yet
   * released on the air, because the recipient hasn't been heard. Cleared on its first
   * transmission. Distinguishes "going nowhere" from "sent, awaiting ACK". */
  stored?: boolean
  /** Outbound directed message that was still HELD when the app last closed. The
   * store-and-forward queue does not survive a restart, so it will NEVER transmit —
   * the operator must re-send. Shown as "Not sent" rather than a misleading "Sent". */
  abandoned?: boolean
  /** Outbound: chunk-id of the queued store entry (matches an id-bearing ACK). */
  ackId?: string | null
  /** Outbound: transmit cycles used (bounded by chatMaxCycles) — "sending k/N". */
  attempts?: number
  /** Outbound: implicitly confirmed — the peer sent a complete directed message back
   * after ours transmitted (they hear us; resends stopped). NOT "Delivered ✓". */
  confirmed?: boolean
  /** Outbound terminal: sent its full cycle budget, never acknowledged. Resends
   * stopped; tap to re-send. A late RR73 can still flip it to delivered. */
  noAck?: boolean
}

export interface Conversation {
  peer: string
  messages: ChatMessage[]
}

export interface LinkState {
  tier: Tier
  /** The active tier's T/R period (s). MSK144's is a 5/10/15/30 setting — never hardcode. */
  periodSecs: number
  snrDb: number
  dtSec: number
  freqHz: number
  rv: number
  state: string
  quality: number
}

/** One amplifier reading — mirrors Rust `AmpStatusDto` exactly (this file is hand-written,
 * so a key that disagrees compiles clean on BOTH sides and renders '—' forever).
 *
 * This DTO reports measurements; separate guarded commands control the amplifier.
 * Standby does not stop the exciter transmitting, so these readings and amplifier
 * controls must never stand in for a transmitter Stop.
 *
 * Two things are deliberately NOT here and their absence is the honest reading: the band index
 * (its SPE ladder is an inference, and it tells an operator nothing their rig does not show),
 * and any unit on the temperature unless `tempCelsius` says so. */
export interface AmpStatus {
  /** 'spe' | 'kpa'. */
  family: string
  /** SPE's raw model id ('13K', '20K', and whatever a 1.5K-FA reports) — kept raw, because an
   * id we do not recognise is a newer amplifier, not a bad frame. Empty for the KPA. */
  model: string
  /** True after a successful poll. Repeated misses or a failed control write
   * mark the link down; readings clear on the first miss. */
  linked: boolean
  /** Why the link is down: 'portBusy' | 'noAnswer' | 'wrongModel' | 'malformed'. Empty while
   * linked. A TOKEN the UI switches on, never text to render — the wording is ours so it can
   * be translated. 'wrongModel' is an EXPERT 1K-FA: a working link on a protocol Nexus does
   * not speak, which must never read as 'no amplifier'. */
  reason: string
  /** True = OPERATE, false = STANDBY. */
  operate?: boolean | null
  /** The amplifier sees the exciter keyed. SPE only. */
  transmitting?: boolean | null
  outputWatts?: number | null
  /** The band the AMPLIFIER says it is on, named ("80m"). Null when it reports an index outside
   *  the ladder, or on a KPA, which reports no band on any polled verb. Never derived from the
   *  radio — this field means "what the amplifier said", and filling it from elsewhere would
   *  make an operator read our inference as their amplifier's own state. */
  bandLabel?: string | null
  /** SWR at the antenna. Absent when not transmitting — a zero is 'no reading', never 0:1. */
  swr?: number | null
  /** SWR measured BEFORE the ATU. SPE only. */
  swrAtu?: number | null
  volts?: number | null
  amps?: number | null
  /** Heatsink / PA temperature — a bare number whose scale is `tempCelsius`. */
  temp?: number | null
  /** Is `temp` known to be Celsius? TRUE FOR THE KPA ONLY. When false, render the number with
   * a degree sign and NO scale letter: the SPE protocol does not state the unit (§5 says
   * 'Temp in °C or F' — the amplifier reports whatever its own front panel is set to). */
  tempCelsius: boolean
  /** Alarm tag: 'none' | 'swrExceedingLimits' | 'amplifierProtection' | 'inputOverdriving' |
   * 'excessOverheating' | 'combinerFault' | 'unknown' (SPE), or 'none' | 'fault' (KPA).
   * Empty = this family has no alarm channel. */
  alarm: string
  /** The amplifier's OWN judgement, and the only thing to colour from — an alarm letter a later
   * firmware ships arrives as `alarm: 'unknown'` with this TRUE. Never colour from a tag
   * comparison: an unrecognised fault would go quiet, in front of a kilowatt. */
  alarmRaised: boolean
  /** Warning tag (SPE). Empty = this family has no warning channel. */
  warning: string
  warningRaised: boolean
  /** Elecraft `^FL` fault identifier; 0 = no fault. KPA only. */
  kpaFault?: number | null
}

/** Which receiver — the radio's Main, its Sub, or a receiver the radio numbers itself (a Flex
 *  slice; its number is the receiver's `index`). */
export type ReceiverId = 'main' | 'sub' | 'slice'
/** Whose a numbered receiver is. Nexus never touches one that is not `ours`. */
export type ReceiverOwner = 'ours' | 'foreign' | 'unknown'
/** What Nexus may ask of a Flex slice of ours that is not the transmit slice (`setSlice`):
 *  the engine's `SliceIntent`, by `kind`. Modes are rigctld words (`USB`, `PKTUSB`, `CW`, …);
 *  filter edges are Hz from the slice's frequency; gains are 0..1. */
export type SliceIntent =
  | { kind: 'tune'; mhz: number }
  | { kind: 'mode'; mode: string }
  | { kind: 'filter'; lowHz: number; highHz: number }
  | { kind: 'agc'; speed: 'fast' | 'mid' | 'slow' | 'off' }
  | { kind: 'afGain'; gain: number }
  | { kind: 'mute'; muted: boolean }
  | { kind: 'noiseBlanker'; on: boolean }
  | { kind: 'noiseReduction'; on: boolean }
  | { kind: 'autoNotch'; on: boolean }
/** Whose receive stage it is (`dualrx::StageOwner`). `unknown` is NEVER a "no". */
export type StageOwner = 'own' | 'sharedWithMain' | 'unknown'
/** The three-state capability answer — the same words and the same rule as `rigControls.ts`'s
 *  `CapState`: collapsing `unknown` into `absent` is forbidden. */
export type SubCapability = 'present' | 'absent' | 'unknown'

/** ONE RECEIVER'S VALUES, each named exactly as the flat `RadioStatus` field it mirrors.
 *  `null` / absent = NOT KNOWN — never "off", never zero. On the Sub that is nearly everything:
 *  nothing reads the Sub back over CAT in this build. */
export interface ReceiverStatus {
  id: ReceiverId
  /** D7 — which receive stages THIS receiver may be credited with. Attribution, never
   *  existence: `own` on a DSP does not say the radio has one. */
  stages: { frontEnd: StageOwner; dsp: StageOwner; audio: StageOwner }
  dialMhz?: number | null
  band?: string | null
  sideband?: string | null
  sidebandOverride?: string | null
  rigMode?: string | null
  /** This receiver's own A/B selection, 'A' | 'B'. */
  activeVfo?: string | null
  ritHz?: number | null
  refusedDialMhz?: number | null
  /** Receive coverage, MHz. null = unknown, which fails OPEN. */
  rxRangesMhz?: [number, number][] | null
  smeterDb?: number | null
  agc?: string | null
  refusedAgc?: string | null
  filterWidthHz?: number | null
  nb?: boolean | null
  nr?: boolean | null
  nrLevel?: number | null
  notch?: boolean | null
  manualNotch?: boolean | null
  notchFreqHz?: number | null
  rfGain?: number | null
  squelch?: number | null
  attDb?: number | null
  preampDb?: number | null
  attStepsDb?: number[] | null
  preampStepsDb?: number[] | null
  afGain?: number | null
  scopeModeCode?: number | null
  scopeFixStartMhz?: number | null
  scopeSpanRefused?: string | null
  scopeError?: string | null
  /** A numbered receiver's own, absent on Main and the Sub: the radio's index (0 is slice
   *  A), its letter, whose it is, whether the radio transmits from it, and its mute. */
  index?: number
  letter?: string
  owner?: ReceiverOwner
  transmits?: boolean
  muted?: boolean
}

/** THE RADIO'S RECEIVERS — Main always, the Sub only where this build offers one. ADDITIVE:
 *  every flat `RadioStatus` field stays, and `main` is those values read again.
 *
 *  ⚠️ ABSENT on a station older than this field — which a relay deploy makes routine, since it
 *  puts the hosted page ahead of every station. Absent means "this station does not say",
 *  NEVER "one receiver". */
/** How Nexus reads a dual-receiver radio's Sub back — `Settings.subReadMode`. */
export type SubReadMode = 'off' | 'onRequest' | 'slowly'

export interface ReceiversStatus {
  main: ReceiverStatus
  /** Present only where this build offers a Sub for the active radio (a confirmed independent
   *  second receiver). */
  sub?: ReceiverStatus | null
  /** Does the radio HAVE a second receiver — the reason whenever `sub` is missing. `unknown`
   *  shows no Sub UI and says nothing about the radio lacking one. */
  subCapability: SubCapability
  /** D6 — may the two receivers sit where they sit. Only `refused` may stop anything. */
  pairing?: { state: 'allowed' | 'refused' | 'unknown'; reason?: string | null } | null
  /** Can Nexus command the Sub's controls on the CAT path serving this radio. null = not
   *  known, which offers nothing. */
  subCommandable?: boolean | null
  /** How the Sub is READ BACK on this CAT path: `live` (named on the wire, read every second —
   *  the IC-7610) or `onRequest` (each read selects the Sub band and hands it back — the IC-9700:
   *  read on Read, or slowly while the dial is still). Absent where nothing reads the Sub. */
  subReadRoute?: 'live' | 'onRequest' | null
  /** The operator pressed Read and the station has not answered yet. */
  subReadPending?: boolean | null
  /** The operator's "Read the sub receiver" choice (`Settings.subReadMode`), sent with
   *  `subReadRoute`: `off` reads nothing (the row says so), `onRequest` reads a selecting Sub only
   *  on Read, `slowly` also reads it slowly while the dial is still. */
  subReadMode?: SubReadMode | null
  /** The receivers the radio numbers itself — a Flex's slices, ours and other clients', in
   *  the radio's order. Absent on every radio whose receivers are Main and the Sub. */
  set?: ReceiverStatus[]
}

/** The controlling device's transmit hold, as the station's snapshot says it (`radio.txHold`). */
export interface TxHold {
  ownerNotified: boolean
  /** Seconds, rounded up, until the hold lifts by itself; absent unless the owner was notified. */
  leftSecs?: number
}

/** The radio scope's delivery rate (`RadioStatus.scopeRate`). */
export type ScopeRate = { sweepsPerSec: number; dropped: number; speed: 'slow' | 'mid' | 'fast' | null }

/** Why the US license locks transmit where this radio transmits: an Extra blocked there too means the mode or the
 *  band, otherwise it is the class. */
export interface TxLockReason {
  why: 'wrongMode' | 'outsideBands' | 'classTooLow' | 'pastAnEdge'
  mode: TxLockMode
  /** What the operator's class may send on this frequency instead. */
  here: TxLockMode[]
  /** A higher class may send more here than that. */
  hereForClass: boolean
  /** The class set in Settings. */
  class: LicenseClass
  /** The lowest class that may send this mode on this frequency; null = none. */
  needs: LicenseClass | null
  way:
    | 'startsAt' | 'endsAt' | 'tuneUp' | 'tuneDown' | 'otherBand' | 'pickABand'
    | 'sixtyMeters' | 'sixtyPhone' | 'sixtyCw' | 'sixtySoundcardCw' | 'tenMeterSsb'
  /** The edge `way` names. */
  wayMhz: number | null
  /** That edge is the class's own: the mode goes on past it for an Extra. */
  wayForClass: boolean
  /** The signal that goes out is inside, and this, which the gate checks beside it, is not; null = the signal is the reason. */
  also: 'usb' | 'lsb' | 'dial' | null
}
export type TxLockMode = 'cw' | 'digital' | 'phone'
export type LicenseClass = 'novice' | 'technician' | 'general' | 'advanced' | 'extra' | 'open'

export interface RadioStatus {
  dialMhz: number
  band: string
  sideband: string
  /** The active operating SECTION ('digital' | 'phone' | 'cw' | 'rtty') — live engine
   * state, so section-dependent surfaces (the Satellites log strip's mode fold) don't
   * need a settings round-trip. */
  operatingMode?: string
  /** The mode the Keyboard section's contacts log under: 'JTTY' on the JTTY modem, else the PSK
   * cockpit's sub-mode ('PSK31' | 'QPSK31'). PSK and JTTY are ONE section ('keyboard'), so the
   * section alone cannot say which is on the air. Read it while `operatingMode` is 'keyboard'.
   * Absent from a station older than it. */
  keyboardMode?: string
  /** The phone mode Nexus has the radio in ('ssb' | 'fm' | 'am'), of the same moment as the dial above. Not the
   * saved `Settings.phoneMode`, which a pick in the Mode panel leaves as it was. Read it while `operatingMode`
   * is 'phone'. Absent from a station older than it. */
  phoneMode?: string
  /** The mode something other than the section holds the radio in, outside Phone ('fm' | 'ssb' | 'cw'): a repeater
   * tuned on the Repeaters screen, a satellite (after its pass too), APRS. A contact logged by hand starts on it, before
   * the section's own mode (`handLogMode`). Empty while the section's mode stands; absent from an older station. */
  heldLogMode?: string
  /** A satellite's contact was made in the section's own mode: its screen was opened with the bird held. Stays after
   * the pass. Read by the Satellites screen's log strip, to which an empty `heldLogMode` says only that nothing is
   * known. Absent from an older station. */
  satSectionMode?: boolean
  /** SSTV is the operating screen in use, on Phone's section (`operatingMode` 'phone'), which it has none of its
   * own to name. Absent when it is not, and from an older station. */
  sstv?: boolean
  /** The rig keyed by something that is NOT Nexus (mic PTT / straight key), read back
   * over CAT (#57). Display-only — the TX badge and meter pane light for it. */
  rigKeyed?: boolean
  /** HRD Logbook link: true = delivered, false = HRD unreachable (queued), null = off. */
  hrdLinkUp?: boolean | null
  /** QSOs queued for HRD because it was unreachable; 0 when caught up. */
  hrdQueued?: number
  /** #529 TCP ADIF output's link: true = the logger took the last contact, false = no logger
   *  there (contacts queued), null/absent = the output is off or nothing was sent yet. */
  adifTcpLinkUp?: boolean | null
  /** Contacts queued for the TCP ADIF output; 0 when caught up. */
  adifTcpQueued?: number
  /** The amplifier on the ACTIVE radio's amp port. THREE STATES, and the absence carries
   * the first: undefined/null = no amplifier configured (render nothing at all);
   * `{linked:false}` = configured and not answering (stay on screen, every reading '—');
   * `{linked:true}` = live. Display-only — nothing here may gate or stop a transmission. */
  amp?: AmpStatus | null
  /** Main and (where offered) Sub — see `ReceiversStatus`. Absent on an older station. */
  receivers?: ReceiversStatus | null
  transmitting: boolean
  slot: number
  nextSlotMs: number
  timeSyncOk: boolean
  /** Incoming audio level, 0–1 (drives the RX meter; ~1.0 = clipping). */
  /** RF output power 0.0–1.0: rig read-back when CAT reports it, else the last
   * commanded value; absent until either exists. */
  rfPower?: number | null
  /** Mic gain as a 0.0–1.0 fraction (rig read-back, or the commanded value). Absent when
   * the rig doesn't report it. Pairs with the ALC meter for SSB mic-gain setup. */
  micGain?: number | null
  /** Noise-reduction level 0.0–1.0 (rig read-back or commanded); absent when unsupported. */
  nrLevel?: number | null
  /** Speech-processor depth 0..1 (#95 — the COMP toggle had no level behind it). */
  compLevel?: number | null
  /** MANUAL-notch frequency in HZ — not a 0..1 level. Null when the rig has no NOTCHF. */
  notchFreqHz?: number | null
  /** AF gain (the rig's volume) 0.0–1.0 — rig read-back or commanded; absent when the rig
   * doesn't report it. ⚠️ On a station whose soundcard is fed from the rig's speaker or
   * headphone jack this is ALSO the decoder's audio level, so zero here stops FT8/RTTY/PSK.
   * Nexus cannot tell that path from a fixed-level USB codec, so the control warns. */
  afGain?: number | null
  /** RF gain 0.0–1.0 — RECEIVE front-end gain, NOT `rfPower` above. */
  rfGain?: number | null
  /** Squelch 0.0–1.0. Normal practice on FM; on every other mode a raised squelch is the
   * classic reason a station goes silently deaf to its own decoder. */
  squelch?: number | null
  /** MANUAL notch (Hamlib MN), distinct from `notch` which is the AUTOMATIC notch (ANF).
   *  A radio may report either, both or neither; each toggle renders only when non-null. */
  manualNotch?: boolean | null
  /** TRANSMIT MONITOR on/off (Hamlib MON) — the rig playing your own audio back while you
   *  talk. Absent when the rig doesn't report it, so the toggle hides. */
  monitor?: boolean | null
  /** …and how loud, 0.0–1.0 (Hamlib MONITOR_GAIN). ⚠️ NOT `afGain`: this one is heard only
   *  while TRANSMITTING, so turning it down can never silence a decoder. */
  monitorGain?: number | null
  /** ATTENUATOR, in whole dB (0 = off). ⚠️ NOT a 0.0–1.0 fraction like the levels above —
   *  an input pad is decibels, and it is one of `attStepsDb`, never a free number. */
  attDb?: number | null
  /** PREAMP by the dB LABEL this radio gives it (0 = off). ⚠️ On an Icom the labels are
   *  `1`/`2` — the P.AMP1/P.AMP2 selectors — so they are names, not gains. */
  preampDb?: number | null
  /** ⭐ THE PADS AND PREAMPS THIS RADIO ACTUALLY HAS, ascending, without the implicit 0
   *  (off) every rig has — read from the radio's own `\dump_state`.
   *
   *  ⚠️ AN ATTENUATOR IS A LIST, NOT A SLIDER, and the lists differ by rig: an IC-7300 has
   *  one 20 dB pad, an IC-7610 has 6/12/18. Absent/null = the radio never told us, and the
   *  UI must then render NO control — a step that is not on the rig gets NAKed or silently
   *  rounded, and either way the front end moves by an amount the operator did not choose.
   *  An EMPTY array is the different, positive answer: no pad fitted. */
  attStepsDb?: number[] | null
  preampStepsDb?: number[] | null
  /** AGC time constant, one of `Engine::AGC_SPEEDS` ("auto" | "fast" | "mid" | "slow" |
   * "off"); absent when the rig doesn't report it. */
  agc?: string | null
  /** CAT S-meter in dB relative to S9 (S9 = 0, S1 ≈ -48, S9+20 = +20). Absent when
   * the rig doesn't report STRENGTH over CAT (RX-only; not updated during TX). */
  smeterDb?: number | null
  /** Transmit meters from the rig's CAT poll — the mirror of smeterDb: present ONLY while
   * transmitting, absent while receiving (or when the rig doesn't report that meter).
   * txSwr = SWR ratio (1.0–6.0), txAlc = ALC 0–1, txPoW = output watts, txCompDb = COMP dB. */
  txSwr?: number | null
  txAlc?: number | null
  /** Where the radio's own ALC zone ends on the `txAlc` bar: 0.5 on the FT-991A, FT-710 and
   * FTDX10, whose bar is the radio's own and whose zone ends at half scale. Absent where 1.0 is
   * the top of the zone. Display only: it moves the bar's colours, never the bar. */
  txAlcZone?: number | null
  txPoW?: number | null
  /** `txPoW` is DERIVED (#489): the radio's Hamlib backend reports its power only as a share of
   * its meter (`RFPOWER_METER`, no watts), shown as that share of `ratedWatts`. The meter marks
   * it as an estimate; it is never written to the log. Absent = the radio's own watts. */
  txPoDerived?: boolean
  txCompDb?: number | null
  /** The radio's own PA (finals) temperature in °C, as its CAT interface last reported it.
   * Absent where the radio reports none (most do not). Read while receiving and kept across
   * overs — not a transmit meter. Display converts to °F under the Imperial units setting. */
  paTempC?: number | null
  /** The radio's own TEMP meter position, 0–1, where the radio reports a meter and no degrees
   * (the FTDX101: Yaesu publishes no degree scale for it). Shown as the meter, never as °C/°F. */
  paTempMeter?: number | null
  /** The radio's SSB transmit-bandwidth steps in its own order and front-panel words (an
   * Icom's WIDE/MID/NAR; a Yaesu's is parked for now). Absent where Nexus has no CAT command for
   * it on this radio, or the radio has not answered a read yet: the selector is then hidden. */
  txBwSteps?: string[]
  /** Which of `txBwSteps` the radio read back as. */
  txBw?: string | null
  /** May the TX meters offer the speech-processor (PROC) switch: true only where its write is the
   * radio maker's own command (the native Icom link's `16 44`). Absent = not offered. */
  txProcSwitch?: boolean
  /** Can Nexus put a NUMBER to this radio's SWR — i.e. may the high-SWR cutoff be offered?
   * True only on the native Icom CI-V daemon and a FlexRadio's own VITA meter stream, the two
   * paths that convert the raw meter with a scale we can point at. Elsewhere `txSwr` is
   * whatever Hamlib's `l SWR` printed, unscaled — a Xiegu reads 1.2:1 on its own meter and
   * 6:1 here (#292) — so Settings shows the cutoff disabled and says so. The engine refuses it
   * regardless of what the UI does. */
  swrScaleVerified?: boolean
  /** The rig's actual mode read back over CAT (e.g. "USB"/"LSB"/"FM"); display-only,
   * used to flag when the rig's mode knob disagrees with the commanded mode. */
  rigMode?: string | null
  /** A CAT read succeeded — dial/mode are the rig's own values, not the persisted seed. */
  rigConfirmed?: boolean
  /** Native Flex DAX audio is LIVE and carrying transmit audio, which means the radio's
   * modulator takes DAX and the physical microphone is disconnected — radio-wide, on every
   * slice and in every program. Display-only; the Phone cockpit warns on it. */
  flexDaxTx?: boolean
  /** The radio has the mic while Nexus's native Flex audio is on (Phone at the shack, or APRS
   * in FM): a recorded message, a packet or a picture would go out over DAX, which the radio
   * then ignores, so the voice keyer, APRS and SSTV refuse with a message and key nothing.
   * Absent when false. */
  flexRadioHasMic?: boolean
  /** While Nexus's own Flex client tunes with the radio's own carrier (Beta, off until a
   * tester's bench): the radio's tune power and its own transmit timeout, shown beside Tune
   * (`RadioTuneNote`). Absent on every other station. */
  flexTune?: FlexTune | null
  /** Tune is the radio's own carrier here, and the licence refuses it where the radio transmits
   * (judged as CW there too) though it allows the mode's own emission: Tune keys nothing, and the
   * note beside it says why. Absent when false. */
  flexTuneRefused?: boolean
  /** Tune is Nexus's own tone here, and the licence refuses it where the tone goes out (1500 Hz
   * from the transmit dial) though it allows the mode's own emission: Tune keys nothing, and the
   * note beside it says why. Absent when false. */
  tuneToneRefused?: boolean
  /** The radio in use is keyed by its own VOX (PTT Method VOX): Nexus sends it no key, so a PTT
   * press on Phone says so (`sayVoxKeysNothing`). Absent when false, and from a station older than it. */
  pttVox?: boolean
  /** A Tune press was refused because a slot over was on the air with Split Operation Rig or Fake
   * It: shown beside Tune while that over is on the air. Absent when false. */
  tuneOverRefused?: boolean
  /** The Tune power (percent) a Tune left the radio on, because its own power was not known and so
   * could not be given back: shown beside Tune until a power is set. Absent otherwise. */
  tuneLeftAtPct?: number | null
  /** The Tune now on, or one of the last seconds, went out at the power set on the radio though a
   * Tune power is set: Nexus cannot set this radio's (no CAT, or the radio has no power setting).
   * Shown beside Tune. Absent when false. */
  tunePowerNotSettable?: boolean
  /** The radio is keyed for an over of Nexus's own and reports no power going out (the station's "keyed but no RF"
   * watch): the transmit strip says so while it is true. Absent when false. */
  noPowerOut?: boolean
  /** While `noPowerOut`: the item of an Icom's own menu that decides whether it takes this over's audio from the USB
   * cable ("DATA MOD"). Absent where that is not known. */
  noPowerMenu?: string
  /** The radio reports a tuner, and the licence refuses its own ATU carrier at the transmit dial
   * (this MHz) though it allows the section's emission: an ATU press keys nothing, and the note
   * beside it says why. Absent otherwise. */
  atuCarrierRefusedMhz?: number | null
  /** While Nexus's own Flex client runs the radio's own ATU (Beta, off until a tester's bench)
   * and the radio reports a tuner fitted: the radio's tune power and transmit timeout, as beside
   * Tune, and the ATU line (a cycle's result, or why a press started none), shown beside the ATU
   * (`RadioTuneNote`). Absent on every other station. */
  flexAtu?: FlexAtu | null
  /** The ATU is the client's here, and the licence refuses its carrier where the radio transmits
   * (judged as CW there too) though it allows the mode's own emission: ATU keys nothing, and the
   * note beside it says why. Absent when false. */
  flexAtuRefused?: boolean
  /** The Flex VITA **meter** worker is running — on a Flex the only producer of a
   * FlexLib-scaled SWR. Observed from the worker, never read from `flexNativePan` (the toggle
   * stands with no radio address, or with a start that failed). Read it WITH
   * `swrScaleVerified`: that says the SCALE is one Nexus can stand behind, this says whether
   * anything is producing it. On a Flex with the native panadapter off — the shipped default
   * — the first is true and this is false, which is a cutoff the operator was told they had
   * and does not; Settings warns on exactly that pair. Display-only; it gates nothing. */
  flexMeterStream?: boolean
  /** The high-SWR stop is on, and for two seconds of a transmission (this one, or the last) no SWR
   * reading came in: it cannot act. The next reading takes it back. Absent when false. */
  swrStopUnread?: boolean
  /** The ACTIVE radio's rated output in watts — full scale for the analog meter's PO arc, so a
   *  QRP set does not sit on the first tick and an amp does not pin. Follows a radio switch.
   *  ⚠️ NOT the power cap: that is a FRACTION of this, and is drawn as a mark ON the scale. */
  ratedWatts?: number | null
  /** Transient Phone mode override ("USB"/"LSB"/"FM"), or null/absent = AUTO (band-derived). */
  sidebandOverride?: string | null
  /** The operator's phone (SSB) sub-band on the current band as [lo, hi) MHz, per license class
   * — the band-strip shades it. Both absent for no-phone-privilege / Open / off-plan bands. */
  phoneSegLo?: number | null
  phoneSegHi?: number | null
  /** Rig DSP-function states over CAT; null/absent = the rig doesn't report it (hide the toggle).
   * `notch` is the auto-notch (ANF). Same null=unsupported idiom as smeterDb. */
  nb?: boolean | null
  nr?: boolean | null
  notch?: boolean | null
  comp?: boolean | null
  vox?: boolean | null
  /** The rig's BUILT-IN ANTENNA TUNER: null/absent = this radio doesn't report one, so no ATU
   * control is shown at all; a boolean = it has one, and the value is whether it's switched
   * in-line. NOT a DSP toggle — running it keys the transmitter, so it rides the gated
   * `atuTune()` command, never `setRigFunc`. */
  atu?: boolean | null
  /** The rig has a tuner, but THIS CAT connection cannot START a tune-up on it — Hamlib's Icom
   * and Kenwood backends only switch the tuner in and out. The ATU button stays (the tuner and
   * its in-line state are real) and is disabled with a reason pointing at the radio's own TUNER
   * button. Absent = nothing says it can't, which is how every station behaved before 1.14. */
  atuStartTuneUnsupported?: boolean
  /** The ATU button's menu offers "Switch tuner out" (#344): a tuner, and a CAT path that can
   * switch it out — never Nexus's own Flex client, never the native Icom path. Absent (an older
   * station) = not offered. */
  atuSwitchOut?: boolean
  /** Rig RX passband / filter width in Hz over CAT; null/absent = unknown or the rig's default. */
  filterWidthHz?: number | null
  /** The rig's IF shift in signed Hz: read back, or the one just asked for. null/absent = unknown. */
  ifShiftHz?: number | null
  /** The IF shift range and step this radio declared. null/absent = no shift on this radio: no control. */
  ifShiftRange?: { minHz: number; maxHz: number; stepHz: number } | null
  /** Where the MANUAL notch sits as a POSITION, 0.0 to 1.0 across the radio's notch knob, on a radio that reports no
   *  frequency for it (an Icom, #768): read back, or the one just asked for. null/absent = not reported. */
  notchPos?: number | null
  /** The radio's CONTOUR (#696), on a radio that declared one over CAT; null/absent = none on this radio: no control.
   *  Each number is what the radio reports (or the one just asked for), null until read; a range that is null means
   *  the radio declared no range for that number, so it is not offered. */
  contour?: {
    on: boolean | null
    freqHz: number | null
    levelDb: number | null
    freqRange: { min: number; max: number; step: number } | null
    levelRange: { min: number; max: number; step: number } | null
  } | null
  /** RIT (receive incremental tuning) offset in Hz — last commanded (0 = off). */
  ritHz?: number
  /** XIT (transmit incremental tuning) offset in Hz — last commanded (0 = off). */
  xitHz?: number
  /** This radio has NO XIT at all (the IC-9700), so nothing that draws XIT draws it, and the
   * station refuses one aimed at it. Absent = offered, which is how every station behaved
   * before the field existed. */
  xitUnsupported?: boolean
  /** Active VFO ("A" / "B") — last commanded. */
  activeVfo?: string
  /** Which receiver the dial belongs to, on a radio that says which one is selected; absent on every other. */
  receiver?: 'main' | 'sub' | null
  /** Goes up each time a retune was not sent because the receiver had been changed at the radio. Absent = never. */
  receiverMovedTick?: number
  /** Goes up each time a retune was not sent because the radio did not say which receiver is selected. Absent = never. */
  receiverUnsaidTick?: number
  /** Goes up each time a split pressed on was not sent because the receiver had been changed at the radio. Absent = never. */
  splitDroppedTick?: number
  /** Goes up each time a satellite picked while transmitting was refused once the key went up. Absent = never. */
  satPickRefusedTick?: number
  /** …the last one, and why. */
  satPickRefused?: string
  rxLevel: number
  /** Whether transmit is enabled (Monitor on). Off = muted/listening only. */
  txEnabled: boolean
  /** Whether the operator's license class permits TX at the current dial+mode. False = TX
   * hard-blocked (outside privileges); the cockpit shows a lock indicator. */
  txAllowed: boolean
  /** Why the radio's CAT connection refuses every transmission, when it does (the Icom network
   *  connection is receive and control only in its Beta). `txAllowed` is false with it; name this
   *  reason rather than the licence's. */
  txRefusal?: string | null
  /** The dial the next over would be EMITTED on — the confirmed split TX frequency when the rig
   *  has acknowledged one, else the operator's dial. Lets the lock NAME the frequency it is
   *  judging instead of saying "this frequency" about one you may not be transmitting on. */
  txEmissionMhz?: number | null
  /** The radio does not hold the FM repeater (or simplex channel) shown: it refused it, or gets it when the key is
   *  up. `holds`: it transmits on `txEmissionMhz`, by the shift it last confirmed. `unknown`: its shift is not known,
   *  so neither is where it transmits. Absent when the radio holds what is shown. */
  repeaterNotTaken?: 'holds' | 'unknown'
  /** Upper sideband is the only phone the licence allows where this radio transmits (60 m, every
   *  US class): the Phone cockpit greys its LSB, AM and FM picks. Absent when false. */
  phoneUsbOnly?: boolean
  /** The licence lock is the phone MODE alone: LSB, AM or FM on 60 m, where a USB pick would key.
   *  Name that rule instead of the frequency. `txAllowed` is false with it. Absent when false. */
  phoneModeRefused?: boolean
  /** The licence lock is another dial than the one shown: one the radio may transmit on while the
   *  operator listens on the other receiver. `mhz` null = the radio has not said what it is. Name
   *  that dial (`features/txOtherDial.ts`). `txAllowed` is false with it. Absent otherwise. */
  txOtherDial?: { receiver: 'main' | 'sub'; mhz: number | null } | null
  /** The lock is that the radio is on a memory channel, where it does not say on which frequency it
   *  transmits. Say that (`features/txOtherDial.ts`), never the licence. `txAllowed` is false with
   *  it. Absent when false. */
  txLockedOnMemory?: boolean
  /** The lock is that B was pressed in Nexus and the radio has not said that it transmits on VFO B.
   *  Say that (`features/txOtherDial.ts`), never the licence. `txAllowed` is false with it. Absent
   *  when false. */
  txVfoBUnconfirmed?: boolean
  /** …or that the radio has not confirmed VFO A, which an A press or a split asks for. */
  txVfoAUnconfirmed?: boolean
  /** …or that it has not confirmed the split behind VFO A. */
  txSplitUnconfirmed?: boolean
  /** …or that the satellite picked only sends: nothing is keyed while it is picked. */
  txSatReceiveOnly?: boolean
  /** …or that the uplink of the satellite held is not set on the radio. */
  txSatUplinkMissing?: boolean
  /** Beside it: the radio, or Nexus for it, refused that uplink, so SPLIT on is no way out. */
  txSatUplinkRefused?: boolean
  /** The lock is an XIT Nexus only remembers from before a change of radio: the radio may have lost it, and
   *  without it, or with another it may have, the next over is outside the licence. Absent when false. */
  txXitRemembered?: boolean
  /** The licence lock is the data MODE alone: the same over in another mode would key. `rule`
   *  names why — wider than 2.8 kHz below 28.3 MHz, faster than 300 baud on 2200 m and 630 m, or
   *  MSK144's signal at its fixed 1500 Hz centre — and `mode` is the mode as picked ("Q65-30E").
   *  `txAllowed` is false with it. Absent otherwise. */
  dataModeRefusal?: { rule: 'tooWide' | 'tooFast' | 'fixedCentre'; mode: string } | null
  /** The lock is the US license and no reason above: the mode, the band or the class, and the way out
   *  (`features/txOtherDial.ts` has the words). `txAllowed` is false with it. Absent otherwise. */
  txLockReason?: TxLockReason | null
  /** The rig is held on an FM channel at or above 29 MHz, so FM is commanded whatever the
   *  section's own policy says: in Phone, the FM channel kept from the SSTV screen. The Phone
   *  cockpit's AUTO reads FM from it. Absent when false. */
  fmChannel?: boolean
  /** Whether a tune carrier is currently keyed. */
  tuning: boolean
  /** ⭐ WHO HOLDS THE TRANSMITTER, or null/undefined when nobody does — the engine's
   * `tx_owner()` arbiter, carrying the sentence to show the operator.
   *
   * ⚠️ EVERY UI GATE THAT ASKS "may I move/act on the radio right now?" READS THIS.
   * Do NOT write `!transmitting && !tuning` — that pair knows only 2 of the 7 owners
   * (`transmitting` is set solely by the FT slot-TX path), so it is blind to manual PTT,
   * the voice keyer, CW, RTTY and SSTV. It let the dial move under a held mic key. */
  txBusyReason?: string | null
  /** A streamed Remote operator's microphone over, null/absent without one: `armed` by their press
   * and waiting for their voice, then `keyed` by it. DISPLAY ONLY — the Phone cockpit's PTT reads
   * "Armed" for a press it made through the stream until this says `keyed`, and the header's ON AIR
   * sign waits while it says `armed`, which the station says only while that over owns the
   * transmitter. */
  streamMic?: 'armed' | 'keyed' | null
  /** The last streamed microphone over ended because the station stalled, on the radio or by itself;
   * absent otherwise. DISPLAY ONLY: the driving computer's banner says it (`ClientOver`). */
  streamMicEnded?: 'radioSlow' | 'stationSlow'
  /** True if the TX watchdog has auto-halted transmit (needs a re-enable). */
  txWatchdog: boolean
  /** The radio did not accept the key for a slot over (FT8, FT4, JS8 …), so it was not sent and
   *  transmit halted, as WSJT-X halts on a rig failure. Kept until TX is turned on again; absent
   *  otherwise, and from a station older than it. */
  slotKeyRefused?: SlotKeyRefused | null
  /** The radio did not accept the unkey that ended a slot over (FT8, FT4, JS8 …), so transmit
   *  halted, as WSJT-X halts on a rig failure; the station keeps sending the unkey until the radio
   *  takes it. Kept until TX is turned on again; absent otherwise, and from a station older than
   *  it. */
  slotUnkeyFailed?: SlotUnkeyFailed | null
  /** A slot over (FT8, FT4, JS8 …) lost its audio part way through: the route carrying it (Flex
   *  native DAX audio, or Nexus's transmit audio over TCI) went, so the station ended it there and
   *  halted transmit.
   *  Kept until TX is turned on again; absent otherwise, and from a station older than it. */
  slotAudioLost?: SlotAudioLost | null
  /** WSJT-X is the chosen signal source, its UDP address could not be opened, and the station
   *  decodes by itself meanwhile. Until a source is opened or picked; absent otherwise. */
  companionNotOpened?: CompanionNotOpened | null
  /** The last FT8 or FT4 over the station dropped because the radio keyed it only after its period
   *  had ended (a slow CAT link): it was unkeyed at once, nothing was sent, and TX was left on for
   *  the next over, however many in a row, as WSJT-X does. Cleared by the next over the radio keys
   *  in its period, or by turning TX on again, and absent while TX is off; absent otherwise, and
   *  from a station older than it. */
  slotOverDropped?: SlotOverDropped | null
  /** The operator's last PTT press did not key: right after the transmit slice left a digital mode,
   *  or native audio went off, the radio still took its transmit audio from the DAX Nexus set, not
   *  its mic, so Nexus's own Flex client kept the key off the air. Cleared by the next press that
   *  keys or fails for another reason; absent otherwise, and from a station older than it. */
  pttRefused?: PttRefused | null
  /** True while the operator still holds a PTT press that a stop, TX Off or anything else that
   *  turned TX off has ended: nothing is on the air from it, and TX On does not bring it back.
   *  Gone once PTT is let go; absent otherwise, and from a station older than it. */
  pttDropped?: boolean
  /** The last computer-microphone over that ended, or never keyed, for a reason the operator did not
   *  choose (crates/tempo-app/src/engine/pc_mic.rs). Absent until it happens. */
  pcMicEnded?: PcMicEnded | null
  /** The last voice-keyer message Nexus's own Flex client dropped without keying the radio (Phone
   *  at the shack with native audio on, where a message waits for the radio to take DAX). Cleared by
   *  the next message the keyer accepts; absent otherwise, and from a station older than it. */
  voiceDropped?: VoiceDropped | null
  /** The last ATU press that came to nothing after the button accepted it: dropped before it was
   *  sent, refused by the radio, or sent with no answer. Cleared by the next press the button
   *  accepts; absent otherwise, and from a station older than it. */
  atuFailed?: AtuFailed | null
  /** FT8/FT4 decode depth (1=Fast, 2=Normal, 3=Deep) — live-settable from the Operate cockpit. */
  decodeDepth: number
  /** MSK144's F Tol, Hz: how far either side of the Rx marker the decoder searches (WSJT-X's
   *  20 to 500, default 50). Absent from a station older than it. */
  msk144FtolHz?: number
  /** JT65's or Q65's own controls (submode 0 for A, F Tol in Hz, JT65's Sync threshold): there on those two tiers
   *  only, and on none while the station does not show them, or is older than them. */
  emeDecode?: { submode: number; ftolHz: number; sync?: number }
  /** The receiver following the Moon: absent while no Doppler method is picked and none ended by itself. */
  moonSteer?: MoonSteer
  /** Whether a QSO recording (audio bridge) is streaming live RX to disk. Persists across
   * nav — drives the Phone cockpit's REC badge. */
  qsoRecording: boolean
  /** Rig/CAT health: null/undefined = N/A (VOX); true = connected; false = failing. */
  catOk?: boolean | null
  /** Human-readable rig/CAT status (read frequency, or a specific error). */
  catDetail?: string
  /** The radio's RECEIVE coverage as `[loMhz, hiMhz]` pairs, from Hamlib's capability table.
   * **EMPTY/absent = UNKNOWN, which means ALLOW** — no CAT, caps not polled yet, or a
   * `\dump_state` we couldn't parse. Never render an empty list as "covers nothing": it is how
   * the UI avoids offering a "move the radio" control at a frequency the radio provably cannot
   * reach (an HF-only rig and the 2 m APRS channel) WITHOUT blocking anything on a guess. */
  rxRangesMhz?: [number, number][]
  /** The dial (MHz) the radio most recently REFUSED, so the UI can name it. */
  refusedDialMhz?: number | null
  /** The AGC speed (`Engine::AGC_SPEEDS`) the radio most recently REFUSED. Hamlib's AGC is an
   * enum and not every backend implements every step (MEDIUM least of all), so a pick can be
   * rejected outright. The cockpits' segmented AGC chip is optimistic — the rig read-back lags
   * a poll — and this is what stops it claiming a speed the radio never took. */
  refusedAgc?: string | null
  /** The CW keyer backend the engine is actually using: 'cat' (rig in CW) or
   * 'soundcard' (rig in USB/LSB). Lets the CW cockpit toggle show the REAL state. */
  cwKeyer?: string
  /** The keyer speed (WPM) the engine is actually using — the cockpit slider's
   * source of truth across navigation. */
  cwWpm?: number
  /** Rig split TX dial (MHz) when a pile-up spot configured split; null/absent =
   * simplex. Drives the SPLIT badge. */
  splitTxMhz?: number | null
  /** A split change the radio does not have yet: asked for while it transmits, and sent when it stops
   *  (`txMhz` null = split off). `splitTxMhz` is then still the split the radio has. Absent otherwise. */
  splitWaiting?: { txMhz: number | null } | null
  /** That split is the uplink of a satellite pass, which Nexus steers: neither VFO B's digits nor SPLIT − and + move it.
   *  Absent otherwise. */
  splitUplinkSteered?: boolean
  /** The radio's VFO B with split OFF, as the radio reports it: display only, never a TX frequency
   *  (that is `splitTxMhz`). Absent until there is something to say. `unreadable`: Nexus cannot read
   *  it on this radio; `splitOff`: the radio itself has just said it transmits on VFO A. */
  vfoB?: { mhz?: number | null; mode?: string | null; unreadable: boolean; splitOff?: boolean } | null
  /** The station's audio-error line: a sound card that failed, a PTT the rig did not accept, a
   *  headphone monitor held off … The sentence is shown whole, as data. */
  audioError?: string | null
  /** Which kind of problem `audioError` is (mirror of the Rust AudioErrorKind). Absent while there
   *  is none, and from a station older than the field. The words are the UI's, in
   *  features/audioError.ts. */
  audioErrorKind?: AudioErrorKind | null
  /** Why this station is NOT sharing its radio: the CAT broker asked for its port and was
   *  refused (#165). Absent/null = it is serving, or sharing is switched off. The share block
   *  renders this INSTEAD of the address, because with the bind refused that address is one
   *  nothing is listening on. */
  catShareError?: string | null
  /** The port the CAT broker is actually serving on (#165); absent while it is not serving.
   *  Settings' "Sharing port" unless another program already held that, in which case sharing
   *  stepped aside to the next free port and this is the address programs must use. */
  catSharePort?: number | null
  /** "Share by TCI" as the station runs it: where programs connect, why it is not serving, and the
   *  programs connected. Absent while the server is off (mirror of the Rust TciServerStatus). */
  tciServer?: TciServerStatus | null
  /**
   * What is wrong with the RF SCOPE source, separate from `audioError` — different problem, different
   * cure, and both can be true at once.
   *
   * The FT-710 case: its spectrum only exists once SCU-LAN10 and the external display are enabled in
   * the radio's own EX menu, and Nexus cannot set those over CAT. So this is an INSTRUCTION to the
   * operator, not a fault being retried, and it is deliberately not `critical`: the waterfall keeps
   * working on sound-card audio throughout.
   */
  scopeError?: string | null
  /**
   * The radio's answer to the last scope-SPAN command Nexus sent it: a sentence when the rig
   * refused it (or did not answer), null when it took it. Separate from `scopeError`, which is
   * about the scope SOURCE not delivering — here the scope streams fine and one CONTROL was
   * rejected (#275: an IC-7300 with its scope in Fixed mode rejects a span).
   */
  scopeSpanRefused?: string | null
  /**
   * How fast the radio's own scope reaches Nexus: sweeps a second, sweeps dropped, and the radio's
   * scope SPEED setting where it can be read (null when it cannot). null = no rig scope streaming.
   * Absent from a station that does not report it yet; the scope's slow hint then falls back to the
   * rate it measures itself (`spectrum/sweepRate.ts` `scopeIsSlow`).
   */
  scopeRate?: ScopeRate | null
  /** The rig scope's MODE code (`SS` P3) as read back, or null before one is known. */
  scopeModeCode?: number | null
  /** The FIX start the operator stated, in MHz — null until they do. */
  scopeFixStartMhz?: number | null
  /** Set when two radios are on the same serial COM port (explains a red pill). */
  radioConfigWarning?: string | null
  /** The radio reports essentially no RF power while transmit is armed — it will key and put
   *  nothing on the air. A flag, not a message: the wording lives in the UI so it translates. */
  txPowerZero?: boolean
  /** The last per-QSO recording failed, with the path it failed at. Surfaced in the status lane;
   * cleared by the next recording that succeeds. */
  recordingWarning?: string | null
  /** Transmit on even/"1st" slots (true) or odd/"2nd" (false). */
  txEven: boolean
  /** Smart auto-cycle on: answering a heard station auto-picks the opposite cycle
   * (FT8-style). False = the operator fixed the cycle manually. */
  txCycleAuto?: boolean
  /** Active T/R period (s) — TempoFast 4s, FT8 15s, FT4 7.5s — so the UI labels the cycle
   * with the real period. */
  trPeriodSecs?: number
  /** Presence heartbeat on — a periodic beacon so listening stations are deliverable
   * (drives the Tempo Heartbeat toggle). */
  beacon?: boolean
  /** Receive audio offset (Hz) — the green waterfall marker. */
  rxOffsetHz: number
  /** Transmit audio offset (Hz) — the red waterfall marker. */
  txOffsetHz: number
  /** RTTY's mark from the dial (Hz, negative = below), which is what an RTTY contact is logged on.
   *  Only while the station is on RTTY; absent from an older station too: then the dial is logged. */
  rttyMarkOffsetHz?: number
  /** Keep the TX offset fixed when RX changes ("Hold Tx Freq"). */
  holdTxFreq: boolean
  /** Skip Tx1: answering a CQ opens with the report. The station's own session flag, so a
   *  computer driving it shows the station's value. Absent from an older station: off. */
  skipTx1?: boolean
  /** TX audio drive level (0.0–1.0) — the "Drive" slider. */
  txLevel: number
  /** Measured PC-clock-vs-UTC offset in ms (positive = fast) that Nexus **is
   *  already applying** to TX keying and decode windows. Not a "go fix your
   *  clock" number — the station's slot timing is right while this is present.
   *  Null when the check is off, no round of servers agreed, or the last
   *  measurement aged out of its hold window. */
  clockOffsetMs?: number | null
  /** Seconds since that measurement was taken. Counts up off-grid until the hold
   *  window ends, at which point `clockOffsetMs` goes null and this stays — that
   *  pair is how the chip says "expired" instead of just going quiet. */
  clockAgeSecs?: number | null
  /** How many NTP servers agreed on it (the probe needs at least two). */
  clockServers?: number | null
  /** An offset too large to steer by (|offset| > 60 s). Present exactly when the
   *  operator has to fix the machine's clock themselves. */
  clockGrossMs?: number | null
  /** Who owns this machine's clock, in one line — the third-party client doing
   *  the work, the OS service that is stopped, or the off-grid machine that has
   *  never checked its clock against anything. Empty until a detection pass has
   *  run. Appended to the clock chip's tooltip: "your clock is 0.4 s out" and
   *  "NetTime is managing this clock" are different facts and the operator needs
   *  both to know whether anything is theirs to do. */
  clockOwnerNote?: string
  /** The clock check found a real fault Windows can repair (its time service stopped, not
   *  synchronised, or the clock just jumped; never on Linux or macOS), and the repair has not been
   *  run. The top bar then shows Repair clock beside the clock chip; nothing runs the repair
   *  unless the operator presses it, because it asks Windows for administrator rights. */
  clockRepairAvailable?: boolean
  /** A clock repair is running and holds transmit: the station starts no transmission until it
   *  ends, two minutes at most, so the clock cannot move in the middle of an over. The status
   *  lane says so, and Phone's PTT says why it did not key. */
  clockRepairTxHeld?: boolean
  /** A TX On was refused because a newly signed-in device that is not yet approved controls the
   *  station, and that hold still stands. Display only: the status lane says why the latch did
   *  not light. Absent when false, and on an older station build. */
  txOnHeld?: boolean
  /** The device driving the station from afar is held from transmit, in any mode, or absent when
   *  it is not. Display only: the station's own authority decides every transmission. `leftSecs`
   *  is there only when the station would lift the hold by itself (its owner notified, the window
   *  all that holds it); otherwise only Allow to transmit at the shack lifts it. */
  txHold?: TxHold | null
  /** A voice-keyer message is queued or on the air at the station. Display only. Absent when
   *  false, and on an older station build, which never shows the voice keyer a message start, so
   *  none of its messages reads as ended. */
  voicePlaying?: boolean
  /** Where decodes come from: the native engine or a WSJT-X/JTDX/MSHV companion. */
  source: SourceKind
  /** Human-readable source label, e.g. "Native (FT8)" or "WSJT-X UDP". */
  sourceLabel: string
}

/** Signal source: decode locally ('native') or ride an upstream WSJT-X over UDP. */
export type SourceKind = 'native' | 'companion'

/** Result of a "Test CAT" probe: reachable + a human-readable detail line. */
export interface CatTestResult {
  ok: boolean
  detail: string
}

/** A single-signal CW decode of the recent RX audio (live readout). */
export interface CwDecodeResult {
  text: string
  /** The AI decoder's unconfirmed tail: letters drawn dimmed after `text`, replaced or confirmed by
   *  the next pass. Display only; never read as data. Absent from an older station. */
  pending?: string
  wpm: number
  /** TX echo: recent expanded CW transmissions (oldest→newest) — what actually went out. */
  sent: string[]
  /** A CW-keyer failure to surface (e.g. the rig rejected CAT keying), else null. */
  keyerError: string | null
  /** The operator's own paddle took over from Nexus's CW and the rest of the message was dropped
   *  (Nexus's Flex client): an information line until the next send. Absent from an older station. */
  paddleTookOver?: boolean
  /** The characters the keyer left out of the last message, each once, or empty: an information
   *  line until the next send. Absent from an older station. */
  leftOut?: string
  /** CW copilot: ranked worked-station callsign candidates from the decode (click to confirm). */
  candidates: { call: string; best: boolean }[]
  /** RST they sent us, read from the decode (e.g. "599"), else null. */
  rst: string | null
  /** The other station's name, read from the decode (e.g. "BOB"), else null. */
  name: string | null
  /** Whose turn it is and what fits, for the turn cue (`tempo_core::cw_turn`): null unless the
   *  AI decoder is on and keeping up, and in an unassisted entry. Absent from an older station. */
  turn?: CwTurn | null
  /** The operator-confirmed worked callsign (active peer), if any. */
  workedCall: string | null
  /** An unassisted contest entry is declared at the station: no CW decoder runs, so every field the
   *  decoder fills is empty, and the Decode pane says why. Absent from an older station. */
  unassisted?: boolean
}

/** Where a CW contact stands, as the station reads it from the AI decoder's copy. */
export type CwTurnState =
  | 'idle'
  | 'theySend'
  | 'finishing'
  | 'yourTurn'
  | 'hold'
  | 'unsure'
  | 'youSend'
  | 'listen'
  | 'closing'

/** The KIND of message that fits; the cockpit finds the key that sends it in the set in use. */
export type CwTurnRole = 'cq' | 'answer' | 'reply' | 'myCall' | 'exchange' | 'tu' | 'close' | 'again' | 'repeat'

/** What the lamp says beside the state. */
export type CwTurnHint = 'type' | 'fiveNnTu' | 'partial' | 'splitOff' | 'noReply' | 'late'

/** The CW turn read. It never sends: the cockpit lights a key, and the operator presses it. */
export interface CwTurn {
  state: CwTurnState
  role: CwTurnRole | null
  hint: CwTurnHint | null
  /** The station the lamp names: the one sending, or the one the over was for. */
  call: string | null
  /** Which over: its first letter's stream time in ms. A turn is announced once per over. */
  over: number | null
  /** What the lamp counts down (seconds): our listening after a CQ or a call, or a race. */
  window: { total: number; left: number } | null
}

/** One signal found by the wideband CW skimmer (audio pitch + text + WPM). */
export interface SkimHit {
  pitchHz: number
  text: string
  wpm: number
}

/** The RTTY tuning scope's newest frame (`get_rtty_scope`): the crossed-ellipse picture from a
 * mark/space resonator pair on the decoder's AFC-corrected tones. */
export interface RttyScope {
  /** Armed and receiving; false while disarmed and while we transmit. */
  live: boolean
  /** Counts every point kept: a frame with the number last drawn is not new. */
  seq: number
  /** The frame's largest |x| or |y| in audio units — the drawing's auto-scale follows it. */
  peak: number
  /** Interleaved x (mark), y (space) pairs scaled so `peak` is ±127. */
  xy: number[]
  /** How far the signal sits from the decoder's tones (Hz, positive = higher); null with no signal. */
  offsetHz: number | null
}

/** Live RTTY RX decoder state (poll get_rtty_state while the RTTY cockpit is
 * visible). RX decode only — arming never touches any TX path. */
export interface RttyState {
  armed: boolean
  /** AFC offset from the nominal mark/space pair (Hz). */
  afcHz: number
  /** AFC has acquired-then-frozen on a signal. */
  afcLocked: boolean
  /** Current mark/space audio tones (Hz) the demod is netted on — the waterfall
   * mark/space cursor positions. Un-netted = the nominal 2125/2295 pair. */
  markHz: number
  spaceHz: number
  /** The decoded-text ring tail (caps at ~4000 chars; oldest drop off). */
  text: string
  /** Per-character confidence 0–100, parallel to `text`'s chars — render low
   * values faint (the ATC soft metric). */
  charConf: number[]
  /** Parallel to `text`: true where WE keyed the character. The stream shows a sent over
   * beside the replies, in the order it happened, drawn so the two are distinguishable.
   * Optional so a station older than this field degrades to an all-received transcript
   * rather than throwing. */
  charTx?: boolean[]
  /** Configured baud rate (true 45.45 by default). */
  baud: number
  /** Configured mark/space shift (Hz). */
  shiftHz: number
  /** Keying backend: 'afsk' (soundcard tones, rig in LSB) | 'fsk' (serial keyline,
   * rig in RTTY mode). */
  backend: string
  /** An RTTY over is on the air or queued behind one (the TX indicator). */
  sending: boolean
  /** Continuous TX is latched (the TX button) — keyed, idling on diddle between
   * keystrokes. Separate from `sending` so the Stop control is live from the
   * instant the latch goes up, one tick before the first chunk is keyed. */
  latched: boolean
  /** A keyer failure to surface (FSK port wouldn't open / rig refused PTT), else null. */
  keyerError: string | null
  /** The RTTY auto-sequencer is active (the operator's Auto toggle is on). */
  auto: boolean
  /** Live sequencer state: 'idle' | 'calling_cq' | 'answering' | 'exchange_sent' |
   * 'confirmed' | 'done'. */
  seqState: string
  /** The station currently being worked, once one is locked, else null. */
  peer: string | null
  /** The peer's copied exchange in schema order, as [key, value] pairs. */
  peerExchange: [string, string][]
  /** A CQ surfaced from the transcript for the operator to click-to-answer (only
   * while Auto is on), else null. Surfacing only — clicking it is the human gate. */
  heardCq: string | null
  /** THE TX LINE (#379): the over going out now — or the last one — then anything still
   * waiting behind it (latched type-ahead, queued overs). Empty before the first over.
   * Optional, like `charTx`: a station older than the field sends none, and the dock's TX
   * line then stays empty rather than throwing. */
  txText?: string
  /** How many characters at the start of `txText` have gone to the air (code points —
   * every RTTY character is ASCII, so they are also UTF-16 units). */
  txKeyed?: number
  /** The over was stopped before its end: `txText` past `txKeyed` was never keyed. */
  txCut?: boolean
}

/** Live PSK state (the `get_psk_state` poll): the RX decoder + transcript,
 * the selected sub-mode, and the TX side (sending / continuous-TX latch /
 * keyer error) — `RttyState`'s shape for the Keyboard Modes cockpit. */
export interface PskState {
  armed: boolean
  /** AFC correction from the netted center (Hz; slew-limited, clamped ±25). */
  afcHz: number
  /** The demodulator's quality squelch reads a signal right now. */
  signal: boolean
  /** Audio center (Hz) the decoder is netted on (the waterfall cursor). */
  centerHz: number
  /** Selected sub-mode slug ('psk31' | 'qpsk31' | 'psk63') — engine truth for the
   * cockpit's selector. Optional: absent reads as 'psk31' (the default). */
  mode?: string
  /** QPSK sideband-reverse (LSB) toggle state. Optional: absent = normal. */
  reverse?: boolean
  /** The decoded-text ring tail (caps at ~4000 chars; oldest drop off). */
  text: string
  /** Per-character confidence 0–100, parallel to `text`'s chars — render low
   * values faint (the phase-margin soft metric). */
  charConf: number[]
  /** A PSK over is on the air, queued behind one, or the latched stream is
   * running — the TX indicator and the Esc/Stop macro's enable. */
  sending: boolean
  /** Continuous TX is latched (reported separately from `sending` so Stop is
   * live from the instant the latch goes up — the RTTY rule). */
  latched: boolean
  /** The last TX failure to surface (PTT refused, the ceiling note). */
  keyerError: string | null
  /** THE TX LINE: the over going out now — or the last one — then anything still waiting
   * behind it. RttyState's `txText` contract; optional for the same reason (an older station
   * sends none, and the line stays empty). */
  txText?: string
  /** How many characters at the start of `txText` have gone to the air (code points — PSK
   * sends ASCII only, so they are also UTF-16 units). */
  txKeyed?: number
  /** The over was stopped before its end: `txText` past `txKeyed` was never keyed. */
  txCut?: boolean
}

// ---- JTTY (the `get_jtty_state` poll; mirrors tempo_app::dto::JttyState field for field) ----

/** One message in the JTTY receive window (`tempo_app::dto::JttyLine`). */
export interface JttyLine {
  /** The decoder's message id: stable while the message grows. */
  id: number
  /** When its first frame started, UTC milliseconds. */
  startUtcMs: number
  /** Audio frequency (Hz) and the dial it was heard on (Hz). */
  freqHz: number
  dialHz: number
  /** SNR of its first frame, dB in 2500 Hz. */
  snr: number
  /** The text so far, as WSJT-X shows it. */
  text: string
  /** The line exactly as WSJT-X's decode pane prints it, without the optional time label:
   *  frequency, SNR and the text wrapped at 40 characters (continuations indented). */
  line: string
  /** Still arriving, ended by its sender, timed out, or cut off by the reception ending. */
  state: 'growing' | 'complete' | 'expired' | 'ended'
  /** The message belongs to the QSO-frequency pane: within F Tol of Rx when first heard. */
  rx: boolean
  /** The calls in this line decoded in two separate messages a short time apart: the only
   *  ones a click may look up. A call not listed here has been heard once. */
  confirmedCalls: string[]
  /** A message this station SENT (WSJT-X shows it in the QSO Frequency pane, its SNR blank);
   *  absent on a received one. */
  tx?: boolean
  /** Found by decoding again (WSJT-X's review): which review, numbered from 1. The panes show
   *  each review's lines together under a heading. Absent for live reception. */
  review?: number
}

/** A JTTY station decoded in two separate messages (`tempo_app::dto::JttyHeard`). */
export interface JttyHeard {
  call: string
  /** RF frequency, Hz. */
  freqHz: number
  band: string
  snr: number
  grid: string | null
  atUtcMs: number
}

/** The live JTTY receive state (poll while the JTTY cockpit is visible). RECEIVE ONLY. */
export interface JttyState {
  armed: boolean
  /** WSJT-X's Rx frequency and F Tol: the audio channel always searched. */
  rxHz: number
  ftolHz: number
  /** The waterfall range the fixed 1200-1500 and 1500-1800 Hz channels are searched inside. */
  lowHz: number
  highHz: number
  /** The receive window, oldest first. */
  lines: JttyLine[]
  /** Confirmed stations of the last ten minutes, newest first. */
  heard: JttyHeard[]
  /** Why receiving stopped or restarted, to show the operator; null when there is nothing. */
  notice: string | null
  /** The transmitter (`tempo_app::dto::JttyTxState`). The engine always sends it; a state without
   *  it (an older fixture) reads as nothing going. */
  tx?: JttyTxState
}

/** What JTTY's transmitter is doing. */
export interface JttyTxState {
  /** Why a send would be refused right now (the engine's words); null when it would go. */
  refusal: string | null
  /** The Tx frequency, Hz. */
  txHz: number
  /** The serial number the next send carries: the contest log's in a contest that sends one, else
   *  JTTY's own. */
  serial: number
  /** JTTY audio is on the air. */
  sending: boolean
  /** A live session is running. */
  live: boolean
  /** Segments still to go, the one on the air included ("Send (3 left)"). */
  left: number
  /** Their text, one per line. */
  pending: string
  /** WSJT-X's queue notice: replaced characters, complete, cancelled, or why it stopped. */
  notice: string | null
  /** WSJT-X's "Frames: sent/total" for this over (the filler in neither). Absent in an older
   *  fixture. */
  framesSent?: number
  framesTotal?: number
  /** The newest Log QSO prompt: a send starting "TU " went out (WSJT-X's `logQSOTimer`). A
   *  prompt only; nothing is logged unless the operator logs it. Absent in an older fixture. */
  logPrompt?: JttyLogPrompt | null
  /** WSJT-X's "Message style": which of the two F-key sets F1-F8 send. Absent in an older
   *  fixture, which reads as Contest. */
  style?: JttyMessageStyle
  /** The eight templates F1-F8 send in that style: the messages Edit keys edits. */
  fkeys?: string[]
  /** The keys' captions: the templates, in a contest with the exchange they send in place of `%E`.
   *  Absent in an older fixture, which shows the templates. */
  fkeyCaptions?: string[]
}

/** The Log QSO prompt after a JTTY "TU " send (`tempo_app::dto::JttyLogPrompt`). */
export interface JttyLogPrompt {
  /** Numbered from 1 each session: the cockpit asks once per prompt. */
  id: number
  /** The DX call the send was made with; empty when there was none. */
  call: string
  /** The serial number the exchange sent, before it moved on. */
  serial: number
  atUtcMs: number
  /** The station whose prompt this one replaced while it was still unanswered: that contact is
   *  logged from the log strip. Absent in an older engine's answer. */
  replaced?: string | null
}

/** How an answer of a JTTY Log QSO prompt went (`tempo_app::dto::JttyLogPromptAnswer`): `taken`
 *  lets this screen log; the rest say why not. */
export type JttyLogPromptAnswer = 'taken' | 'answered' | 'logged' | 'replaced' | 'expired'

/** WSJT-X's two JTTY F-key sets (`Jtty::MessageStyle`): Contest, and FT8 style. */
export type JttyMessageStyle = 'contest' | 'ft8'

/** What a JTTY send did: how much of the typed text it took (UTF-16 units), what goes in its
 *  place (the macros expanded), and the state after it. */
export interface JttySent {
  consumed: number
  sent: string
  state: JttyState
}

// ---- JS8 (the `get_js8_state` poll; mirrors tempo_app::dto::Js8State field for field) ----

/** JS8 speed, lowercase on the wire (serde `rename_all = "lowercase"`). `turbo` and `ultra` are
 * the enum's names for what JS8Call 3.0 calls JS8 40 and JS8 60 (js8Vocab). */
export type Js8Speed = 'slow' | 'normal' | 'fast' | 'turbo' | 'ultra'
/** Who originated a queued/pending frame (serde camelCase). A CQ the operator CLICKS is
 * `operator`; a CQ the repeat schedule produced is `cqRepeat`, an automatic origin. An APRS-IS
 * message relayed to a heard station (`js8AprsRelay`) is `aprsRelay`, automatic as well. */
export type Js8Origin =
  | 'operator'
  | 'heartbeat'
  | 'hbAck'
  | 'autoReply'
  | 'relay'
  | 'cqRepeat'
  | 'aprsRelay'
/** The second act of the two-act rule: three persisted switches + the session-only HB, and the
 * persisted heartbeat networking (`hbnet`), which keys nothing by itself. */
export type Js8Switch = 'autoreply' | 'relay' | 'hback' | 'hb' | 'hbnet'
/** Inbox row state, lowercase on the wire. */
export type Js8InboxState = 'unread' | 'read' | 'store' | 'delivered'

/** Which automatic origins may key RIGHT NOW: the switch on and the station's own answer that
 * it would act (no idle trip, TX on, and what the origin needs besides its switch: HB and
 * AUTOREPLY for HB ACK, AUTOREPLY for a relay, a schedule for HB and the repeating CQ). Paint
 * "armed" from THIS, never from the persisted switch alone. */
export interface Js8Armed {
  autoreply: boolean
  /** The repeating CQ — the session switch AND the TX latch AND no idle trip AND a call scheduled. */
  cq: boolean
  relay: boolean
  hbAck: boolean
  hb: boolean
}

/** Why an automatic origin whose switch is on is not armed: the station's own reason. */
export type Js8Unarmed = 'idle' | 'txOff' | 'needsHb' | 'needsAuto' | 'needsHbAndAuto' | 'unscheduled'

/** Per origin, why it is not armed while its switch is on; null when it is armed or off. */
export interface Js8NotArmed {
  autoreply: Js8Unarmed | null
  cq: Js8Unarmed | null
  relay: Js8Unarmed | null
  hbAck: Js8Unarmed | null
  hb: Js8Unarmed | null
}

/** One activity-pane row: a decoded frame (or a reassembled multi-frame message). */
export interface Js8ActivityRow {
  /** Unix ms of the cycle the frame was decoded in. */
  atMs: number
  speed: Js8Speed
  freqHz: number
  snrDb: number
  dtS: number
  /** The sending station as the frame names it (empty for a continuation data frame). */
  from: string
  /** JS8Call's display line, byte-exact, or the reassembled text. */
  text: string
  /** Addressed to my call, @ALLCALL, or a group I have joined. */
  directedToMe: boolean
  /** My own transmission (always false in the receive-only build). */
  mine: boolean
  /** False for a message the reassembler force-closed or dropped incomplete. */
  complete: boolean
  /** Decode quality below JS8Call's 0.17 low-confidence threshold. */
  lowConf: boolean
  /** Where the row stands in its message: the frame's i3 First/Last bits, or the reassembled line
   *  of a multi-frame message. Absent from a station older than this key (on the Remote page). */
  flags?: Js8RowFlags
}
/** JS8Call's `JS8CallFirst`/`JS8CallLast` bits of a frame row, or `assembled` for the reassembled
 *  line of a multi-frame message (never a frame of its own). */
export interface Js8RowFlags {
  first: boolean
  last: boolean
  assembled: boolean
}

/** A heard station (the message layer's own row, serde camelCase). */
export interface Js8Heard {
  call: string
  grid: string | null
  snrDb: number
  freqHz: number
  speed: Js8Speed
  lastMs: number
  lastHb: boolean
  lastCq: boolean
  storedMsgs: number
  /** JS8Call's `ackTimestamp` (★ "Hearing your station"): when this station last sent something
   *  addressed to my call. Absent until it has, and from a station older than this key. */
  ackMs?: number
  /** JS8Call's `cqTimestamp` (☎ for five minutes): when this station last called CQ. Absent until
   *  it has, and from a station older than this key. */
  cqMs?: number
}

/** One inbox row. */
export interface Js8InboxEntry {
  id: number
  from: string
  to: string
  text: string
  /** Relay hops, sender first. */
  path: string[]
  state: Js8InboxState
  atMs: number
  freqHz: number
  snrDb: number
}

/** Which cap took a message out of the inbox: the count (100 a half) or the bytes (64 KB). */
export type Js8DropReason = 'count' | 'bytes'

/** A message a cap took out of the inbox: when, why, and the row itself (its `state` says whose
 * mail it was). Kept until the operator clears the notes. */
export interface Js8InboxDrop {
  atMs: number
  why: Js8DropReason
  entry: Js8InboxEntry
}

/** A held message too long to hand over at the current speed, which the station does not offer:
 * its hand-over needs `frames`, one transmission at this speed holds `max`, and it goes at
 * `fitsAt` (null: at no speed). */
export interface Js8InboxTooLong {
  id: number
  frames: number
  max: number
  fitsAt: Js8Speed | null
}

/** One outbox row (empty in the receive-only build). */
export interface Js8QueueRow {
  origin: Js8Origin
  display: string
  first: boolean
  last: boolean
}

/** An automatic reply waiting out its countdown (cancellable until `firesAtMs`). */
/** A reply the station put in the composer (AUTO off, as JS8Call types it into its compose
 * box). Native only, never part of Js8State. */
export interface Js8ComposerPrefill {
  id: number
  text: string
}

/** The compose box's typeahead, JS8Call's: what has gone of the operator's message going out and
 * what is still to go, as its frames render, and whether the box may change it (not a MSG or relay).
 * Native only, never part of Js8State. */
export interface Js8Typeahead {
  sent: string
  unsent: string
  locked: boolean
}

export interface Js8PendingReply {
  origin: Js8Origin
  to: string
  display: string
  firesAtMs: number
}

/** The live JS8 state (poll ~500 ms while the cockpit is visible). Every field is engine
 * truth at poll time. */
/** JS8Call's decode filter: on, the decoder searches only centre ± width/2 (Hz). */
export interface Js8Filter {
  enabled: boolean
  centerHz: number
  widthHz: number
}

/** One row of the operator's own JS8 frequency list: a dial (MHz) and its description. */
export interface Js8Freq {
  mhz: number
  description: string
}

/** One row of JS8Call's Frequency Schedule: switch the dial to `mhz` while the UTC time of day is
 *  inside [fromMin, untilMin] (minutes after 00:00 UTC; both ends count, and a window that ends
 *  before it starts runs over midnight). */
export interface Js8Hop {
  mhz: number
  fromMin: number
  untilMin: number
  description: string
}

/** A scheduled frequency change waiting out its notice. `firesAtMs` is 0 once "Change now" was
 *  pressed; `held` = due, and waiting for a transmission or a message going out to end. */
export interface Js8HopNotice {
  mhz: number
  firesAtMs: number
  description: string
  held: boolean
}

/** JS8Call's waterfall controls as stored, and the schedule's change waiting out its notice. */
export interface Js8Controls {
  filter: Js8Filter
  qsyCenterHz: number
  hop: Js8HopNotice | null
}

export interface Js8State {
  /** The TRANSMIT speed (= the slot clock). */
  speed: Js8Speed
  /** Bitmask of decoded speeds: slow 1 · normal 2 · fast 4 · turbo 8 · ultra 16. */
  rxSpeeds: number
  /** JS8Call's waterfall controls and the band schedule's notice. Absent from a station older than
   *  this key (on the Remote page). */
  controls?: Js8Controls | null
  txEnabled: boolean
  sending: boolean
  hbOn: boolean
  hbNextAtMs: number | null
  hbIntervalMin: number
  /** JS8Call's checkable auto-repeating CQ: session-only, its next fire time (drives the
   * live countdown ON the CQ button), and the persisted interval that decides whether the
   * button is a one-shot (0) or the repeat toggle (> 0). */
  cqOn: boolean
  cqNextAtMs: number | null
  cqIntervalMin: number
  /** The persisted switches (the second act), echoed so the chips render engine truth. */
  autoreply: boolean
  relay: boolean
  hbAck: boolean
  armed: Js8Armed
  /** Why each switch that is on is not armed, named on its chip. Absent from an older station's
   * sample on the Remote page: that station's `armed` is the switch with TX on and no idle trip. */
  notArmed?: Js8NotArmed
  idleMinutes: number
  idleLimitMin: number
  idleTripped: boolean
  activity: Js8ActivityRow[]
  stations: Js8Heard[]
  inbox: Js8InboxEntry[]
  /** What a cap took out of the inbox, oldest first, at most ten. Absent while there are none. */
  inboxDropped?: Js8InboxDrop[]
  /** Held messages too long to hand over at the current speed. Absent while there are none, and
   * from a station older than this key. */
  inboxTooLong?: Js8InboxTooLong[]
  queue: Js8QueueRow[]
  pendingReply: Js8PendingReply | null
  /** The last refused verb's reason, cleared by the next successful verb. */
  lastError: string | null
  /** Heartbeat networking, the QSO pause and what holds an HB ACK back. A station older than this
   * key sends none (on the Remote page), and the cockpit then shows the HB controls as before. */
  presence?: Js8Presence
}

/** Why a heartbeat heard now would draw no acknowledgement although HB ACK is armed. */
export type Js8HbAckSuppressed = 'speed' | 'arriving' | 'qsoPause'

/** The desktop cockpit's view of heartbeat networking and presence (JS8Call 3.0.3). */
export interface Js8Presence {
  /** JS8Call's "Enable Heartbeat Networking": the HB button shows only with it on. */
  hbNetworking: boolean
  /** The TX speed sends heartbeats (Slow, Normal, Fast): false at Turbo, where JS8Call hides HB. */
  hbSpeed: boolean
  /** The QSO pause holds the HB repeat until the To box is cleared. */
  hbPaused: boolean
  /** Why an armed HB ACK would not answer a heartbeat heard now; null when it would. */
  hbAckSuppressed: Js8HbAckSuppressed | null
  /** Stations the 55-minute rule has stopped acknowledging, oldest first. */
  hbAckRateBlocked: string[]
  /** The QSO pause setting: turning the HB repeat on then clears the To box, as JS8Call clears
   * its selected call. */
  qsoPause: boolean
  /** "Do not participate in the @ALLCALL group": @ALLCALL leaves the To box's list. */
  avoidAllcall: boolean
}

/** One saved SSTV image in the local gallery (a BMP in the sstv-gallery folder
 * of the Nexus local data dir, beside its gallery.json metadata). */
export interface SstvGalleryEntry {
  /** Absolute path of the saved image file. */
  path: string
  /** Mode label, e.g. "Scottie 1". */
  mode: string
  /** ISO-8601 UTC completion time, e.g. "2026-07-17T15:30:00Z". */
  finishedUtc: string
  /** Dial frequency (MHz) when the image finished. */
  freqMhz: number
  /** Decoded scan lines (= image height). */
  lines: number
  /** Decoded FSK callsign ID trailing the image (best-effort), if recovered. */
  fskId?: string | null
}

/** What the SSTV receiver is actually HEARING — the readout that tells a
 * picture-less screen apart from a picture-less band.
 *
 * Exists because of a field report ("I hear a signal but the SSTV is not
 * decoding"): only a finished image ever reached the UI, so a receiver nobody
 * armed, a dead capture device, a silent input and an unsupported mode all
 * rendered the same idle screen. Counters are cumulative SINCE ARMING; the
 * `last*Unix` stamps carry their age so the view never states a stale fact in
 * the present tense. Mirrors `AprsHealth`. */
export interface SstvHealth {
  armed: boolean
  /** Peak |sample| of the last drain that CARRIED samples (silence included —
   * that is a level of zero, not an absence of audio). */
  audioPeak: number
  /** Unix seconds audio last ARRIVED, at any level. Null = never. */
  lastAudioUnix: number | null
  /** Drains the decode thread has reported since arming, carrying audio or not —
   * so "never heard audio" is distinguishable from "has not looked yet". */
  drains: number
  /** VIS headers resolved to a decodable mode since arming (one per image started). */
  visSeen: number
  lastVisUnix: number | null
  /** VIS headers that parsed cleanly but map to no mode this build decodes. */
  unknownVis: number
  /** The 7-bit code of the most recent such header, so the view can name it. */
  lastUnknownVisCode: number | null
  lastUnknownVisUnix: number | null
  /** Images completed since arming. */
  images: number
  lastImageUnix: number | null
  /** We are transmitting (or within the short receive tail after): the engine hands the decoder
   * nothing on purpose, since the radio's audio is then our own picture. Read live. */
  transmitting: boolean
}

/** Live SSTV RX state: armed flag, in-flight decode progress + preview, receiver
 * health, and the saved-image gallery (oldest first). RX decode only. */
export interface SstvState {
  armed: boolean
  /** Mode label while an image is in flight, else null. */
  mode: string | null
  linesDone: number
  linesTotal: number
  /** Base64 of previewWidth×previewHeight×3 raw RGB bytes (the in-progress
   * thumbnail, ≤160 px wide), else null. */
  previewRgbBase64: string | null
  previewWidth: number
  previewHeight: number
  /** Radio mistuning in Hz (`observed_leader_hz - 1900`) for the in-flight image.
   * The band view replaces the spectrum with decoded pixels while an image comes
   * in, so this states the one thing the spectrum would have shown that the
   * picture cannot. 0 when idle. */
  hedrShiftHz: number
  gallery: SstvGalleryEntry[]
  /** What the receiver is hearing — level, VIS headers, unsupported modes. */
  health: SstvHealth
  /** An image is queued or streaming to the rig (the cockpit's TX indicator). */
  sending: boolean
  /** Mode label of the image being (or last) transmitted, else null. */
  txMode: string | null
  /** TX progress 0..1 (elapsed / total key-down), 0 when idle. */
  txProgress: number
  /** Seconds of key-down elapsed / total for the in-flight image. */
  txElapsedSecs: number
  txTotalSecs: number
  /** Why the last picture ended without going out whole — the cockpit's warning line: one that
   * waited for the transmitter and was dropped instead of sent (TX off, outside the licence
   * privileges, or the Phone screen left), or one the radio loop cut short on the air (transmit
   * went off under it, or a tune, a radio switch or another stop ended its transmission). Absent
   * when there is nothing to say since a picture last keyed, and always absent on the Remote (the
   * station strips it). */
  txNotice?: string
}

/** Where the station's data + log folder is, and where it came from (#289). */
/** The shared station log as this computer stands in it (`shared_log_overview`). */
export interface SharedLogOverview {
  /** Its own log, the log's Home, or a Client logging to another computer's log. */
  role: 'own' | 'home' | 'client'
  /** On a Client, the Home it logs to (its LAN station id). */
  station: string | null
  /** On a Client, the changes still to send. */
  waiting: number
  /** On a Client, the changes Home did not take. */
  refused: number
  /** This session's log cannot be shared (it is on the 1.13 path): why, in words. */
  unavailable: string | null
  /** On a Client: its lane runs in this window's process. */
  lane?: boolean
  /** Its session with the station is open. */
  connected?: boolean
  /** While the copy is taken from the start: feed numbers taken, of the station's head. */
  copying?: [number, number] | null
  /** When the copy last took in the station's changes, Unix seconds. */
  fedUnix?: number | null
  /** Contacts sent back after the station's log was replaced. */
  sentBack?: number
  /** The station refused this computer. */
  refusedBy?: 'notLogging' | 'notHome' | 'version' | 'malformed' | null
}

/** One change the shared log's Home did not take (`shared_log_not_taken`). */
export interface SharedLogNotTaken {
  n: number
  /** Home's reason. */
  why: 'changed' | 'gone' | 'notAllowed' | 'unreadable'
  /** The contact it named; empty when nothing says. */
  call: string
  band: string
  whenUnix: number
  /** When Home's answer came, Unix seconds. */
  atUnix: number
}

export interface DataFolderInfo {
  /** The folder in use for THIS run. A change applies at the next launch. */
  current: string
  /** Where the default would be. */
  default: string
  /** 'env' (NEXUS_DATA_DIR), 'chosen' (Settings) or 'default'. */
  source: 'env' | 'chosen' | 'default'
  /** The folder Settings has chosen, when one is set — may differ from `current` until restart. */
  chosen: string | null
  /** Why this window may not change the station's folder: it was started with a profile of its own,
   *  or NEXUS_DATA_DIR names the folder for this launch. Null when it may. */
  locked: 'profile' | 'env' | null
  /** Is there a log.adi in the folder in use? */
  logPresent: boolean
  /** The folder in use is certainly on network storage, where the logbook database is at risk. */
  network: boolean
  /** The folder in use looks like a consumer sync folder. A guess — it warns, never refuses. */
  syncSuspected: boolean
}

/** The logbook of a profile the operator named (#738): the station's, or one of its own. */
export interface OwnLogbook {
  profile: string
  /** This window works on the profile's own logbook now. */
  open: boolean
  /** What the profile's next start opens: its own (true) or the station's. */
  next: boolean
  /** Where the profile's own logbook is, or will be. */
  folder: string
  /** Where the station's logbook is. */
  stationFolder: string
  /** The file of a contact made on the logbook that is not open, and not logged yet. */
  waiting: string | null
  /** The port that brings other programs' contacts to the station's logbook, if one does. */
  stationPort: number | null
  /** That port, while this window is on its own logbook and no window takes what comes to it. */
  unloggedPort: number | null
}

/** Why the log's copy was not made, or a folder not taken: `logcopy::Why`. */
export type LogCopyWhy =
  | 'noFolder' | 'folderGone' | 'nexusFolder' | 'readOnly' | 'full' | 'held' | 'logUnread' | 'busy' | 'other'

/** What a log copy command rejects with: `logcopy::Refused`. */
export interface LogCopyRefusal {
  why: LogCopyWhy
  /** The system's own words. */
  detail: string
}

/** How the automatic log copy stands: `logcopy::View`. Times are Unix seconds. */
export interface LogCopyView {
  on: boolean
  folder: string | null
  /** The last good copy. */
  last: { at: number; contacts: number; path: string } | null
  /** The newest try, when it failed. */
  failed: { at: number; why: LogCopyWhy; detail: string } | null
  /** The last copy set aside because the log had become empty or much smaller. */
  kept: { at: number; path: string; had: number; has: number } | null
  /** The last copy that was not in the folder when the next one was made. */
  missing: { at: number; path: string } | null
  /** Changes the logbook refused, so in no copy: `LogExport.held`, as it is now. */
  held: number
}

/** What a verified data-folder copy carried. */
export interface DataCopyReport {
  files: number
  bytes: number
  /** The log in the chosen folder that a copy would have replaced: nothing was copied. */
  there?: DataFolderLogThere
}

/** What stands in the way of a copy (mirror of Rust log_folder::LogThere): a log with contacts, one
 *  that cannot be read, one another Nexus has open, one from a copy that was cut off, or what is left of an emptied one. */
export type DataFolderLogThere =
  | { what: 'contacts'; contacts: number }
  | { what: 'unreadable' | 'inUse' | 'cutOff' | 'remains' }

/** Result of "Auto-test ports": the working (port, baud, Hamlib model) the prober
 * auto-selected, or found=false with a detail message. */
export interface CatProbeResult {
  found: boolean
  portName: string
  baud: number
  model: number
  modelName: string
  freqMhz: number
  detail: string
  /** The model was a GUESS (a seeded common-rig probe) — apply port/baud but keep picking Rig Model. */
  modelSeeded?: boolean
}

export interface Spectrum {
  row: number[]
  /** The window the row spans (Hz) — data-driven, never hardcode 200/2900. For a native RF
   * panadapter this is the absolute RF span. */
  loHz?: number
  hiHz?: number
  /** Feed source: "audio" (soundcard FFT), "flex" (SmartSDR VITA), or "civ" (Icom CI-V scope). */
  source?: string
}

/** What a frame's 0..1 values mean (`SpectrumScale` in dto.rs; `kind` is the serde tag). `dbfs`: linear
 *  in dB from `loDb` (0) to `hiDb` (1), relative to digital full scale. `relative`: the radio's own
 *  display scale, with no calibrated axis known. There is no dBm kind: no source is calibrated yet. */
export type SpectrumScale = { kind: 'dbfs'; loDb: number; hiDb: number } | { kind: 'relative' }

/** One numbered spectrum frame (`SpectrumFrame` in dto.rs), as the backend's frame command answers it.
 *  `spectrum/scale.ts`'s `rendererFrame` turns it into the renderer's own frame. */
export interface SpectrumFrameWire {
  /** The feed's frame counter; 0 = unsequenced (nobody published it). */
  seq: number
  /** Unix ms when the producer handed it over. Wall clock: order frames by `seq`, not this. */
  tMs: number
  /** "audio" | "civ" | "flex" | "yaesu", as `Spectrum.source`. */
  source: string
  loHz: number
  hiHz: number
  scale: SpectrumScale
  /** 0 = Main / slice A; absent = not one receiver's RF span. */
  slice?: number
  /** The RF scope pane's empty frame only: the radio said its own scope is switched off at the
   *  radio (#644: Nexus never switches it on). Absent otherwise. */
  radioScopeOff?: boolean
  /** 0..1 at the producer's own resolution. */
  bins: number[]
}

/** What the receive audio's level asks of the operator (`get_rx_level_advice`): mirrors
 *  tempo-app's `dto::RxLevelAdvice`. */
export interface RxLevelAdvice {
  state: 'checking' | 'nothing' | 'quiet' | 'good' | 'loud' | 'clipping'
  /** Too loud, or clipping, only through Nexus's own RX Gain. */
  byGain: boolean
}

/** Live meter readout (`get_meters`) — polled fast; lock-free backend-side, so a
 * CAT stall can never freeze it (unlike the snapshot, whose engine lock the radio loop holds
 * across blocking CAT). */
export interface MeterReadout {
  /** RX input level (0..1 RMS, instrument ballistics applied). 0 when no capture is open. */
  rxLevel: number
  /** CAT S-meter (dB relative to S9); null = the rig reports no STRENGTH (meter shows "—"). */
  smeterDb: number | null
  /** The received CW tone measured around the operator's pitch (Hz) — the CW cockpit's
   * zero-beat indicator. null = the measurement is off (any section but CW) or nothing
   * stands above the noise, and the indicator reads "nothing to tune to". A DISPLAY ONLY:
   * nothing consumes this to move a radio. */
  cwToneHz: number | null
  /** The transmit meters, the same values as the snapshot's `RadioStatus` tx fields, published the
   * moment the engine takes them, so a keyed needle waits on no snapshot. All blank while receiving.
   * Absent from a station too old to send them (and from a test or probe that mocks the readout):
   * the meters then read the snapshot, as they always did. A DISPLAY ONLY. */
  tx?: TxMeterReadout
  /** How often the S-meter moves, measured: only while "Extra detail in the diagnostic log" is on. */
  stats?: MeterStats
}

/** Whether the S-meter is read on a connection of its own (`on`), or why not just now. */
export type SmeterPath =
  | 'on'
  | 'notQuiet'
  | 'measuring'
  | 'tooSlow'
  | 'slowSerial'
  | 'virtualPort'
  | 'otherLink'
  | 'noMeter'
  | 'linkDown'

/** The last whole ten seconds of S-meter readings (`MeterReadout.stats`), transmit time left out. */
export interface MeterStats {
  readsPerS: number
  /** Readings that differed from the one before. */
  distinctPerS: number
  missed: number
  readMedianMs: number
  readP90Ms: number
  readMaxMs: number
  /** Waits over 150 ms between two readings. */
  gaps: number
  longestGapMs: number
  pollsPerS: number
  path: SmeterPath
}

/** The transmit meters on the live meter bus (`MeterReadout.tx`); each field means what its namesake
 * on `RadioStatus` means (`swr` = `txSwr`, `poW` = `txPoW`, …). null = no reading, never a zero. */
export interface TxMeterReadout {
  swr: number | null
  alc: number | null
  alcZone: number | null
  poW: number | null
  poDerived: boolean
  compDb: number | null
}

/** The period a band or mode change caught while it was being decoded, which WSJT-X shows and so
 *  does Nexus: display only, under the band, dial and mode it was heard on, never the new ones. */
export interface LateDecodes {
  /** The band it was received on ('' off the bands). */
  band: string
  /** The dial it was received on (MHz). */
  dialMhz: number
  /** The mode it was received in. */
  tier: Tier
  /** The received period's start, Unix ms — what its separator shows. */
  periodStartMs: number
  /** Where it sorts among the panes' rows: its boundary in the CURRENT mode's slot numbering. */
  slot: number
  rows: DecodeRow[]
}

/** The received decodes a decode pane missed (#452), from the station's decode history
 *  (`get_decode_refill`). Mirrors dto.rs `DecodeRefill`. */
export interface DecodeRefill {
  /** The oldest slot whose decodes are all still held; a missed period before it cannot be
   *  refilled. 0 while nothing has been dropped. */
  coveredFrom: number
  /** Oldest first, each with the slot it was ingested at (`radio.slot` numbering). */
  rows: { slot: number; row: DecodeRow }[]
}

/** A single decoded signal in the most-recent RX slot (WSJT-X style row). */
export interface DecodeRow {
  from: string | null
  snr: number
  dtSec: number
  freqHz: number
  message: string
  isCq: boolean
  directedToMe: boolean
  /** QSO-ending signoff (RR73/73), classified by the engine's message parse
   * (token-positional — a DM73 grid never counts). Drives the CQ+73 chip. */
  signoff?: boolean
  worked: boolean
  /** Worked before ON THE CURRENT BAND (and mode when b4MatchMode is set) — WSJT-X's
   * stronger CallBand scope, shown as the solid B4 chip; call-anywhere is the hollow one. */
  workedBand?: boolean
  /** The contact behind that mark, as on a Station. */
  workedLast?: WorkedLast
  /** Sender's DXCC entity name (country), resolved from the callsign. */
  country?: string | null
  /** Sender resolves to a DXCC entity never worked on ANY band — a true all-time new one (ATNO). */
  newDxcc?: boolean
  /** Entity worked before, but never on THIS band — a new band-slot (dimmer than newDxcc). */
  newBand?: boolean
  /** Entity confirmed (award-grade) on this band — for the hide-confirmed filter. */
  confirmedBand?: boolean
  /** Decode carries a Maidenhead grid never worked before. */
  newGrid?: boolean
  /** The grid the decode carried (CQ/grid messages) — for alert copy + rarity. */
  grid?: string | null
  /** Geography-based rarity of that grid (rare ones alert loudly). */
  gridRarity?: GridRarity | null
  /** The sender uploads to LoTW within your recency window (Settings) — the
   * "this contact will confirm" mark. False until the ARRL list is fetched. */
  lotwUser?: boolean
  /** True if this row is OUR OWN transmitted message (yellow, one per cycle). */
  mine?: boolean
  /** For `mine` rows: Unix-second the message was transmitted — the stable
   * per-cycle key + timestamp (so own-TX rows don't drift/duplicate). */
  txAt?: number | null
  tier: Tier
  /** WSJT-X 'a' marker — AP-assisted decode. */
  ap?: boolean
  /** WSJT-X '?' marker — low-confidence decode. */
  lowConf?: boolean
  /** JTDX '^' marker — the JTDX-style FT8 decoder accepted the expected message on correlation,
   * with no LDPC or CRC check. Shown only: nothing automatic acts on it (the engine's
   * `error_checked`); a double-click still works the station. */
  unchecked?: boolean
  /** IR-HARQ redundancy versions combined to recover this decode: 0 = decoded
   * from the initial transmission alone; 1/2 = recovered by joint-combining that
   * many retransmissions; -1 = not applicable. Used to badge HARQ rescues. */
  rv: number
}

/** A logged contact in the general ADIF logbook (separate from Field Day). */
export interface LoggedQso {
  /**
   * The row's stable identity (`APP_NEXUS_ID`), as OPAQUE text: carry it back to address
   * this row, never parse or construct one.
   *
   * Absent on a draft that is not in the log yet, and on every row served by a station
   * older than 1.14, which minted no ids — so a reader must still cope without one.
   */
  id?: string | null
  call: string
  grid: string | null
  /** DXCC entity name (country), resolved from the callsign — the key DXer field. */
  country?: string | null
  /** US state (ADIF STATE, 2-letter) for WAS, when known. */
  state?: string | null
  band: string
  freqMhz: number
  /**
   * ADIF FREQ_RX — the RECEIVE frequency of a split contact (MHz), present only when it
   * differs from `freqMhz`. Display only: the edit form has no control for it, and the
   * station drops an incoming value rather than letting a column become a write path.
   */
  freqRxMhz?: number | null
  mode: string
  /** Signal report as a string: CW "599" / phone "59" / digital "-12" dB. */
  rstSent: string | null
  rstRcvd: string | null
  /** Operator name (ADIF NAME) — callbook autofill / ragchew logging. */
  name?: string | null
  /** QSO location / city (ADIF QTH). */
  qth?: string | null
  /** Short sharable remark (ADIF COMMENT). */
  comment?: string | null
  /** Free-form multi-line operator notes (ADIF NOTES). */
  notes?: string | null
  /** Transmit power in watts (ADIF TX_PWR). */
  txPower?: number | null
  /**
   * The cty.dat-RESOLVED entity for this row's callsign — the award identity
   * every "new one"/entity-count comparison keys on. `country` is display
   * text whose spelling depends on who wrote it (QRZ vs cty.dat differ).
   */
  entity?: string | null
  /** Contact time, seconds since the Unix epoch (UTC). */
  whenUnix: number
  /**
   * #329: when the contact ENDED (ADIF TIME_OFF / QSO_DATE_OFF), seconds since the Unix
   * epoch (UTC), or absent when it was never recorded.
   *
   * ⚠️ Sending it back absent means LEAVE ALONE, not "clear it" — `Logbook::update_record`
   * restores the stored value, so an edit that omits the field cannot wipe an end time.
   */
  timeOffUnix?: number | null
  /**
   * Whether the time of day is actually KNOWN. `false` for imported date-only
   * records — whenUnix then anchors at midnight for ordering only, and
   * LoTW/eQSL sends exclude the record (both services match on time).
   * Optional: older payloads mean "known".
   */
  timeKnown?: boolean
  /** Confirmed via ANY channel (LoTW / eQSL / paper QSL). */
  confirmed: boolean
  /** Award-eligible confirmation (LoTW or paper only — eQSL excluded). */
  awardConfirmed: boolean
  /** WHICH channel(s) confirmed — per-source truth behind the booleans
   * (all-false on legacy records whose sync predates the split). */
  qslRcvd?: { card: boolean; lotw: boolean; eqsl: boolean; qrz?: boolean }
  /** Operator-declared OUTBOUND QSL-request state (did I send a card, how, when).
   * `via` is the ADIF QSL_SENT_VIA letter: "B"(ureau) / "D"(irect) / "E"(lectronic).
   * A request is NOT a confirmation. */
  qslSent?: { sent: boolean; via: string | null; dateUnix: number | null }
  /** Awards credit granted by ARRL (normalized ADIF codes, e.g. "DXCC"). */
  creditGranted?: string[]
  /** Awards credit applied/submitted but not yet granted. */
  creditSubmitted?: string[]
  /** Per-source outbound upload state (drives the "Upload to LoTW" count). */
  upload?: UploadState
  /** POTA/SOTA references — my activation (my*) and the station I hunted (their*). */
  ota?: Ota
  /** Import-carried award identity + the unmodelled-field remainder — carried
   * through the DTO so per-row pushes and edits never strip a satellite QSO's
   * credit fields or a master log's foreign fields. Not edited by the form. */
  dxcc?: number | null
  propMode?: string | null
  satName?: string | null
  operator?: string | null
  stationCallsign?: string | null
  /** #239: the operator's own grid square for this contact (ADIF MY_GRIDSQUARE). */
  myGrid?: string | null
  /** #239: the radio used for this contact (ADIF MY_RIG). */
  myRig?: string | null
  extra?: [string, string][]
  /** The contest block of a contact logged in a contest (CONTEST_ID, STX/SRX and the exchange as
   *  logged); absent on an ordinary contact. Display only: sent back, it is ignored, and an edit
   *  keeps the stored block. */
  contest?: LoggedContest | null
}

/** A contest contact's contest fields, as the Logbook shows them. */
export interface LoggedContest {
  /** ADIF `CONTEST_ID` ("ARRL-FIELD-DAY"). */
  contestId: string
  /** ADIF `STX` / `SRX`: the serial sent and received. */
  stx?: number | null
  srx?: number | null
  /** ADIF `STX_STRING` / `SRX_STRING`. */
  stxString?: string | null
  srxString?: string | null
  /** The exchange as logged, field by field: `[field, value]`. */
  sent?: [string, string][]
  rcvd?: [string, string][]
  /** The exchange's own standard ADIF columns, `[tag, value]` (`CNTY`, `ARRL_SECT`, `CQZ` …): what
   *  exports, uploads and awards read for those fields on this contact. */
  adif?: [string, string][]
}

/** On-the-air (POTA/SOTA) references for a QSO. POTA maps to ADIF SIG/SIG_INFO, SOTA to SOTA_REF. */
export interface Ota {
  myProgram?: string | null
  myRef?: string | null
  theirProgram?: string | null
  theirRef?: string | null
  /** The worked station's IOTA island-group reference ("NA-001"). */
  iota?: string | null
}

/**
 * One activation offered by the per-activation export (mirror of the Rust `ActivationDto`).
 *
 * The unit is (your park) × (UTC day) × (the callsign you signed) — what POTA credits, and what
 * its submission filename `CALL@REF-YYYYMMDD.adi` names. `qsos` rides along because POTA needs
 * ten for a day to count and the operator should see that before uploading, not after.
 */
export interface LoggedActivation {
  /** "POTA" | "SOTA", or null on a record that carried a reference with no program. */
  program?: string | null
  /** Your park/summit reference, uppercased ("US-1234"). */
  reference: string
  /** 00:00:00 UTC of the activation day, Unix seconds — the export's day selector. */
  dayStartUnix: number
  /** The same day as YYYY-MM-DD. */
  date: string
  /** The callsign it was worked under, or null when the records carry none. */
  callsign?: string | null
  /** Contacts in this activation. */
  qsos: number
}

/** A Logbook export (mirror of the Rust LogExportDto): the file, and the recent changes it lacks
 *  because the logbook database did not hold them yet. The file is written either way — what the
 *  database holds — and the screen says what it lacks. */
export interface LogExport {
  /** The file. */
  text: string
  /** Changes still being saved: on their way to the database, or sent again until it takes
   *  them. */
  saving: number
  /** Changes the database refused for what they are: kept in memory for the session, and asked
   *  about when Nexus quits. */
  held: number
}

/** Per-source upload status (mirror of the Rust UploadStatusDto). */
export interface UploadStatus {
  /** "pending" | "accepted" | "duplicate" | "rejected" | "authfail". */
  outcome: string
  whenUnix: number
  /**
   * The failure CLASS as a token — "credentials" | "cert" | "station-location" | "record" |
   * "partial" | "unclassified" | "declared" | "account-dates" | "qth-nickname" | "resend" (not a
   * failure: corrected, not sent yet) — not prose. It
   * rides `log.adi`, which is what TQSL signs and uploads to ARRL, so it is never the service's
   * own words; anything else is dropped on the way back into Rust. Render it through a label of
   * your own, not verbatim.
   */
  detail?: string | null
}
export interface UploadState {
  lotw?: UploadStatus
  eqsl?: UploadStatus
  qrz?: UploadStatus
  clublog?: UploadStatus
}
/** Result of a LoTW upload (TQSL sign+upload). */
export interface UploadReport {
  dispatched: number
  /** "pending" | "duplicate" | "rejected" | "authfail" | "retry" | "none" | "askCall" (nothing
   *  sent: `noCall` is the question). */
  outcome: string
  detail?: string | null
  /** Contacts of the batch EDITED while TQSL was signing it: the outcome is not recorded on
   *  them, and they are offered again with the next upload. Absent from an older station. */
  skippedEdited?: number
  /** Contacts of the batch DELETED from the log while TQSL was signing it. Absent from an
   *  older station. */
  skippedDeleted?: number
  /** Contacts held back because TQSL does not know their mode yet (a JTTY contact, written
   *  `MODE=MFSK SUBMODE=JTTY`): not sent, still marked not uploaded. Absent from an older station. */
  heldMode?: number
  /** Contacts signed with the Station Location in Settings because they fit two station profiles
   *  naming different TQSL Station Locations. Absent from an older station. */
  locationTie?: number
  /** Contacts signed with the Station Location in Settings because they fit none of the station
   *  profiles while one names a location. Absent from an older station. */
  locationUnmatched?: number
  /** The tie and no-match contacts were signed from the call, grid and place fields they carry
   *  (signing from the ADIF), not with the Station Location in Settings. Absent from an older station. */
  locationFromAdif?: boolean
  /** Contacts not sent because a later TQSL run could not run after earlier runs had sent
   *  theirs: still marked not uploaded. Absent from an older station. */
  unsentAfterError?: number
  /** What stopped them (English, from the station), when `unsentAfterError` or
   *  `unconfirmedAfterError` is not 0. */
  unsentError?: string | null
  /** Contacts of a later TQSL run that went to LoTW, whose upload mark could not be shown to be
   *  saved to disk (one not saved is sent again). Counted in `dispatched`. Absent from an older
   *  station. */
  unconfirmedAfterError?: number
  /** With the outcome "askCall": what the operator is asked before anything is sent
   *  (features/lotwNoCall). Absent from an older station, which does not ask. */
  noCall?: LotwNoCall | null
  /** Contacts left out because they record no station call and the operator did not say to send
   *  them: still marked not uploaded. Absent from an older station. */
  leftNoCall?: number
}

/** The contacts of a LoTW upload signed from the ADIF that do not record the call they were made
 *  under, and the station's call and grid they would be signed with. */
export interface LotwNoCall {
  count: number
  /** How many of them name an operator other than `call`. */
  operators: number
  call: string
  /** The station's grid, where one of them records none either; else empty. */
  grid: string
  /** Which contacts they are, by id: a yes is for these and no others. */
  ids: string[]
}

/** The operator's answer: send them as asked, or leave them out and send the rest. */
export interface LotwNoCallAnswer extends LotwNoCall {
  send: boolean
}

/** A confirmation in a synced report with no matching logged QSO (diagnostic). */
export interface LotwOrphan {
  call: string
  band: string
  mode: string
  whenUnix: number
  reason: string
}

/** Result of reconciling a LoTW (or any ADIF) confirmation report into the log. */
export interface LotwSyncResult {
  matched: number
  newlyConfirmed: number
  /** Newly confirmed by any channel (incl. eQSL) — the eQSL sync's headline count
   *  (newlyConfirmed is award-grade and always 0 for eQSL). */
  newlyConfirmedAny: number
  newlyCredited: number
  newlySubmitted: number
  /** Uploads the own-echo pull promoted Pending→Accepted (your side now on file).
   *  0 for a paste-reconcile (only the online sync runs the own-echo pull). */
  promoted: number
  /** New QSOs pulled down and added to the log (QRZ two-way sync only). 0 otherwise. */
  added?: number
  orphans: LotwOrphan[]
}

/** Per-band DXCC entity progress (worked vs confirmed). */
export interface BandAward {
  band: string
  worked: number
  confirmed: number
}

/** Per-mode DXCC entity progress (CW / Phone / Digital — separate awards). */
export interface ModeAward {
  mode: string
  worked: number
  confirmed: number
}

/** A worked-but-unconfirmed DXCC entity — the "new one" chase. */
export interface EntityNeed {
  entity: string
  /** Bands the entity is worked-but-unconfirmed on. */
  bands: string[]
}

/** A contact LoTW confirmed under another DXCC entity than the log records for it. The awards
 * count it by LoTW's; the log keeps its own. An entity name is absent when the number is one the
 * station's table does not know. */
export interface DxccDisagreement {
  call: string
  whenUnix: number
  band: string
  mode: string
  loggedDxcc: number
  loggedEntity?: string | null
  lotwDxcc: number
  lotwEntity?: string | null
}

/** A contact LoTW confirmed with another state than the log records for it (kept beside the log's
 * own, never replacing it). WAS counts it by LoTW's; the log keeps its own. */
export interface StateDisagreement {
  call: string
  whenUnix: number
  band: string
  mode: string
  loggedState: string
  lotwState: string
}

/** One DXCC entity a contact can be set to count toward (the station's `dxcc_entities`): its
 * ARRL number, the name Nexus gives it — cty.dat's for a current entity, the ARRL's for a deleted
 * one — and whether it is one of the deleted entities. */
export interface DxccEntityOption {
  code: number
  name: string
  deleted: boolean
}

/** A gamification milestone (unlocked, or locked-with-progress). */
export interface Achievement {
  /** Stable id (e.g. "dxcc-100") — the key the UI tracks "seen" by. */
  id: string
  title: string
  detail: string
  /** Grouping label, e.g. QSOs / DXCC / DXpeditions / Challenge / WAZ / WAS. */
  category: string
  unlocked: boolean
  /** Progress toward `target` (the live stat). */
  current: number
  target: number
  /** Celebrate with a toast when newly unlocked (a big moment). */
  critical: boolean
}

// --- Journey: the in-app, beginner-first achievement layer (get_journey) ---

export type JourneyTier = 'bronze' | 'silver' | 'gold' | 'platinum' | 'legendary'

/** An auto-detected "first" — the hobby's biggest unfilled recognition gap. */
export interface JourneyFirst {
  id: string
  title: string
  /** Plain "what it means for the operator". */
  meaning: string
  /** A sentence of ham heritage/context. */
  heritage: string
  unlocked: boolean
  /** When it happened (Unix s), once unlocked. */
  whenUnix: number | null
  /** The call/entity/distance that earned it. A distance is a km token: render through
   *  `fmtKmTokens`. */
  detail: string | null
}

/** A named rung on a sub-award ladder. */
export interface JourneyRung {
  label: string
  target: number
  tier: JourneyTier
}

/** A tiered ladder climbing toward a big official award. */
export interface JourneyLadder {
  id: string
  title: string
  meaning: string
  heritage: string
  worked: number
  confirmed: number
  rungs: JourneyRung[]
  /** Nearest unmet rung by worked count (the "N to go" target). */
  nextRung: JourneyRung | null
  max: number
}

export interface JourneyCell {
  key: string
  label: string
  worked: boolean
  /** Worked before ON THE CURRENT BAND (and mode when b4MatchMode is set) — WSJT-X's
   * stronger CallBand scope, shown as the solid B4 chip; call-anywhere is the hollow one. */
  workedBand?: boolean
  confirmed: boolean
}

export interface JourneyCollection {
  id: string
  title: string
  meaning: string
  cells: JourneyCell[]
  worked: number
  total: number
}

export interface JourneyFeat {
  id: string
  title: string
  /** May carry a km token (a feat's distance threshold) — render through `fmtKmTokens`. */
  meaning: string
  heritage: string
  tier: JourneyTier
  unlocked: boolean
  current: number
  target: number
  unit: string
  detail: string | null
  /** True when it can't be evaluated yet (e.g. miles-per-watt with no power set). */
  gated: boolean
  gateHint: string | null
}

export interface JourneyPersonalBest {
  id: string
  title: string
  value: string
  detail: string | null
  /** Raw km for a best that is a distance (#244) — format through Units, not `value`. Optional
   *  so an older backend (or a Remote station on one) degrades to the `value` string. */
  distanceKm?: number | null
}

export interface JourneyStreak {
  enabled: boolean
  weeks: number
  activeThisWeek: boolean
}

export interface JourneyNextMilestone {
  ladderId: string
  title: string
  current: number
  target: number
  remaining: number
}

/** The full Journey snapshot (the in-app achievement layer). */
export interface JourneySummary {
  level: number
  xp: number
  xpIntoLevel: number
  xpForLevel: number
  totalQsos: number
  nextMilestone: JourneyNextMilestone | null
  firsts: JourneyFirst[]
  ladders: JourneyLadder[]
  collections: JourneyCollection[]
  feats: JourneyFeat[]
  bests: JourneyPersonalBest[]
  streak: JourneyStreak
  /** Annual personal DX marathon (entities + zones worked THIS calendar year). */
  marathon?: JourneyMarathon
}

/** The annual marathon scoreboard — resets every Jan 1, best year remembered. */
export interface JourneyMarathon {
  year: number
  entities: number
  zones: number
  score: number
  bestYear: number | null
  bestScore: number
}

/** DXCC-first award progress, computed from the logbook (cty.dat-resolved). */
/** Why a heard station is worth working (need-aware spotting). */
export type NeedTag =
  | 'NewEntity'
  | 'NewZone'
  | 'NewBand'
  | 'NewMode'
  | 'NewGrid'
  | 'NewState'
  /** An IOTA island group never worked, on any band. Set only when the station's group is known:
   * a spot comment that names it, or a callbook answer for exactly that call (needalert.rs). */
  | 'NewIota'
  /** A POTA/SOTA reference not yet worked in the activation running right now — a genuine
   * need, unlike the Pota/Sota labels below. See HuntedActivations (needalert.rs). */
  | 'NewPark'
  | 'Confirm'
  | 'Dxped'
  | 'Pota'
  | 'Sota'
  /** A live WWFF (World Wide Flora & Fauna) activator — a label, like Pota/Sota. */
  | 'Wwff'
  | 'Wanted'

/** One phone voice-keyer slot: an F-key-numbered label bound to a recorded WAV.
 * `file` is empty until the operator records or imports a message. */
export interface VoiceMessage {
  slot: number
  label: string
  file: string
}

/** A scored need opportunity for a station heard right now. */
export interface NeedAlert {
  call: string
  entity: string
  band: string
  zone: number
  tags: NeedTag[]
  priority: number
  headline: string
  /** Operating-mode class — 'CW' | 'Phone' | 'Digital' | 'RTTY'. Routes a click-to-work to
   * the matching cockpit and drives the row's mode badge. 'RTTY' is a Digital submode label
   * (RBN skimmer spots only) that routes to the RTTY cockpit; it filters as Digital. */
  mode: string
  /** The mode the station was heard in, folded as `modeKey` folds it ('FT8', 'SSB'), or absent/null
   * when its source named only a class (a cluster spot placed by its frequency). A NewMode need is a
   * need for THIS mode, so its chip shows only where the surface is that mode (`tagsForSurface`). */
  exactMode?: string | null
  /** The NewMode here is a need for any mode of `mode`'s class (CW / Phone / Digital), not for
   * `exactMode` alone: the operator counts a new mode by class (Settings `newModeByClass`). Absent
   * otherwise. */
  newModeByClass?: boolean
  /** Exact spot frequency in MHz when known (cluster/RBN), else null (band-level
   * reception needs). Lets click-to-work QSY to the spot, not just the band default. */
  freqMhz: number | null
  /** Unix seconds of the most recent admitting evidence — drives "N min ago". */
  admittedAt?: number | null
  /** Which rule put the station on the board, as a short fixed name ('nearRx', 'cluster'). */
  rule?: string
  /** Working this row leaves Enable TX as it is (`spotMode`). Never sent by the station. */
  keepTx?: boolean
  /** The board shows its work: "heard by K9LC (EN52, 26 km) + N9CO (62 km)". Each distance in it
   *  arrives as a km token (`{km:26.4}`), written in the operator's units by `fmtKmTokens`. */
  evidence?: string | null
  /** Geography-based rarity of the heard grid (when the source carried one) —
   * drives the gem + a NewGrid priority boost. */
  gridRarity?: GridRarity | null
  /** The park or summit this row is an ACTIVATION of, when it is one, so the contact working the
   *  row leads to is logged with the reference: the Phone or CW log line the Work opens fills it
   *  with the call, and a row that opens none sets the hunt target with it, the way HUNT and a map
   *  double-click do. Absent/null on every other need: a row that names no activation must never
   *  tag one. */
  park?: { program: string; reference: string } | null
  /** Where the US state this row was scored in came from, when it had one: the park or summit the
   *  station is activating, its licence, or its grid. The STATE chip's tooltip says which. Absent
   *  from an older station, and a newer one may send a value this window does not know. */
  stateFrom?: 'park' | 'license' | 'grid' | null
  /** The US state itself (ADIF STATE code), when something placed the station in one — what the
   *  board's state chips filter on, as the Spots board's do on a spot's. Absent otherwise. */
  state?: string | null
  /** The operator may transmit here under their licence class (the Spots row's `licensed`, from
   *  the same tables). Sent only when FALSE: absent means allowed, and an older station's row
   *  is kept — the "My privileges" chip tests `=== false`, never falsiness. */
  licensed?: boolean
  /** The WPX prefix this station would be new on this band in this mode class. Sent only while
   *  "Show WPX prefix needs" is on (off as it ships); the board shows a WPX chip for it. */
  wpxNeed?: string | null
  /** The WAE country this station would be new in on this band in this mode class. Sent only
   *  while "Show WAE country needs" is on (off as it ships); the board shows a WAE chip for it. */
  waeNeed?: string | null
  /** The US county (`ST,County`) this station is in and the log has not worked. Sent only while
   *  "Show US county needs" is on (off as it ships), from callbook answers already kept; the board
   *  shows a USA-CA chip for it. */
  countyNeed?: string | null
  /** The IOTA island group the station is on, when its spot's comment or a callbook answer named
   * one — present on a NewIota row, and on a Confirm row the group raised. */
  iota?: string | null
}

/** One raw cluster/RBN spot for the Spots panel (the firehose).
 *  NOT needs-gated — every recent spot; the panel filters client-side. */
export interface SpotRow {
  call: string
  /** DXCC entity, '' if unresolved. */
  entity: string
  /** CQ zone, 0 if unknown. */
  zone: number
  /** US state (WAS code), best-effort from the roster's cached grid for a station heard before;
   * null for a cluster/RBN spot of an unheard station or a non-US station. */
  state?: string | null
  /** The station's own Maidenhead grid, when one is known: the roster's cached decode grid,
   * else the grid token off the RBN skimmer comment (machine wire only — human free-text is
   * never mined). Drives the row's exact heading; null falls back to the ~entity centroid. */
  grid?: string | null
  /** Band label ('20m'), '' if off the band plan. */
  band: string
  freqMhz: number
  /** Frequency-derived class: 'CW' | 'Phone' | 'Digital' (drives the filter chips). */
  mode: string
  /** Specific mode from the RBN skimmer wire ('FT8'/'FT4'/'RTTY'/'PSK'/'CW'), when carried;
   * null for human-node spots. Shown as `submode ?? mode` so digital modes don't all read 'Digital'. */
  submode?: string | null
  spotter: string
  /** Other spotters of the same DX (multi-endpoint evidence). */
  corroborators: string[]
  /** Seconds since received; -1 if unknown. */
  ageSecs: number
  comment: string
  /** The IOTA island group the comment names, when it names exactly one (`iota::in_comment`). */
  iota?: string
  /** Operator may transmit at this freq+mode (license privileges; Open class ⇒ true). */
  licensed: boolean
  /** At least one voice for this spot — the spotter or a corroborator — is on the operator's
   *  own continent. True when locality cannot be judged (fail open).
   *
   *  OPTIONAL on purpose: a row from an older backend, or any fixture that predates the flag,
   *  is "not judged" and must be KEPT rather than silently filtered out. The panel tests
   *  `=== false`, never falsiness, for exactly that reason. */
  spotterLocal?: boolean
  /** #174: continent codes (AF/AS/EU/NA/OC/SA) of every voice for this spot — spotter, then
   *  corroborators — de-duplicated and cty.dat-resolved in Rust. Optional for the same reason
   *  as `spotterLocal`; the spotted-from filter treats a missing list as matching nothing. */
  spotterConts?: string[]
  /** #174: the DXCC entity names of those voices, same order and rules. */
  spotterEntities?: string[]
  /** #811: a voice for this spot is in the operator's own CQ zone, and in their own ITU zone. Optional and true
   *  when it cannot be judged, as `spotterLocal`. */
  spotterInMyCqZone?: boolean
  spotterInMyItuZone?: boolean
  /** Set when this spot is a ONE-WAY transmission and so not workable: an NCDXF/IARU beacon
   * slot or a W1AW bulletin. Still displayed (an audible beacon is real propagation evidence)
   * but badged, and never painted with a need colour. Score suppression happens in the
   * backend (propagation::needalert::rank), so this is a display flag only. */
  beacon?: BeaconKind | null
  /** Seconds since your most recent QSO with this station, on ANY band or mode, matched on the
   *  base call (`W6A/P` in the log answers for `W6A` here). Null/absent = never worked.
   *
   *  OPTIONAL for the reason `spotterLocal` is: a row from an older station carries no flag and
   *  must be SHOWN, never hidden — the panel tests for a value, not for falsiness. */
  workedAgoSecs?: number | null
  /** That QSO fell on today's UTC day, since 0000Z on the STATION's clock — the default window.
   *  Decided there rather than in the browser so every window, and a Remote browser in another
   *  time zone, agree on when the day turns. */
  workedTodayUtc?: boolean
  /** One of those contacts, or the running contest's, was on this spot's band, in any mode. Absent (an older station) = not
   *  known, so a confirmation still counts as a need and the row shows. */
  workedBand?: boolean
  /** While a contest runs: this station is already in the CONTEST's log for this spot's band and mode, by that
   *  contest's own dupe rule (`FieldDayLog::worked_key`), so Hide worked asks this and none of the three above.
   *  Always false where the rule also counts what a spot does not name (a county, a grid). Absent outside a contest
   *  and from an older station. */
  contestDupe?: boolean
  /** The contact behind `contestDupe` was on this spot's own band and mode, so a need the Needed board still names
   *  here is out of date (it knows no contest contact before the merge). Absent on a dupe = worked on another band or
   *  mode, where the station can still be needed. */
  contestWorkedHere?: boolean
  /** ⭐ While a contest runs: the multipliers working this station on this spot's band and mode
   *  would add, by the contest's own scoring (`FieldDayLog::spot_mults`) — the rule id
   *  (`county`, `country`) and the value. Absent outside a contest, for a station that adds
   *  none, and from an older station. */
  contestMults?: SpotContestMult[]
  /** While a contest runs, for a station this log has never worked: the multipliers the
   *  operator's call-history file PREDICTS it would add (the county the file says it sends,
   *  counted by the same scoring). Never one `contestMults` lists. Absent with no file, no entry,
   *  call history off, outside a contest, and from an older station. */
  contestPredicted?: SpotPredictedMult[]
  /** The program on Nexus's TCI server that sent this spot, by its connection's number (as Settings
   *  ▸ Share by TCI lists it), when a program did (`getTciSpots`). ⛔ A click on such a spot only
   *  tunes (`clickTciSpot`), never a Work. Absent on every cluster and skimmer spot. */
  tci?: number | null
  /** What the FreeDV list says of this station, when the row came from it: it sends now, it sent, or
   *  its spotter decoded it this well. `api.getAllSpots` words the spotter and the comment from it.
   *  Absent on every other spot. */
  freedv?: { sending: boolean; sentAgoSecs?: number; snr?: number }
}

/** One multiplier the call history predicts for a spotted station (`SpotRow.contestPredicted`). */
export interface SpotPredictedMult extends SpotContestMult {
  /** Every county of a county-line entry, when the prediction came from one. */
  countyLine?: string[]
}

/** One multiplier a spotted station would add (`SpotRow.contestMults`). Both are invariant
 *  tokens: the rule id is the one the multiplier boards are headed with. */
export interface SpotContestMult {
  id: string
  value: string
}

/** Kind of one-way transmission a spot's frequency identified — mirrors
 *  `propagation::beacons::BeaconKind`. */
export type BeaconKind = 'ncdxf' | 'w1aw'

/** A QRZ.com callsign-lookup result. grid/state are subscriber-only and routinely
 *  null for free QRZ accounts. */
export interface QrzLookup {
  call: string
  name: string | null
  /** QRZ nickname — shown in place of the full name when set (null for HamQTH). */
  nickname: string | null
  qth: string | null
  grid: string | null
  state: string | null
  country: string | null
  dxcc: number | null
  cqZone: number | null
  ituZone: number | null
  /** Profile photo URL (QRZ image / HamQTH picture) — routinely null. */
  image: string | null
  /** The station's EXACT position when the callbook vouched for one — what QRZ
   *  computes its own distance/bearing from, so the caller card can stop deriving
   *  them from the center of a grid square. Always both or neither; absent (the
   *  normal case) means "fall back to the locator", never "0, 0". */
  lat?: number | null
  lon?: number | null
  /** The rest of what a contact can hold, each routinely null: county, IOTA, e-mail, web page,
   *  QSL route, whether the station confirms by LoTW / eQSL / paper card, and its UTC offset in
   *  hours. The log copies them into a contact itself; nothing here has to. */
  county?: string | null
  iota?: string | null
  email?: string | null
  web?: string | null
  qslVia?: string | null
  lotw?: boolean | null
  eqsl?: boolean | null
  paperQsl?: boolean | null
  utcOffset?: number | null
}

/** The Rotor pane's poll (`read_rotator_state`): the azimuth the rotator reports, and what the
 *  read found — a position; a rotator whose backend has none to give (the Hy-Gain DCU-1:
 *  pointing and STOP still work); or nothing answering at all (the controller is off or
 *  unplugged, or rotctld is not running). */
export interface RotatorState {
  azDeg: number | null
  reading: 'position' | 'noPosition' | 'notAnswering'
  /** The elevation the rotator reports; null when it reports none, and whenever its backend
   *  declares no elevation axis. */
  elDeg?: number | null
  /** The elevation range that backend declares (a G-5500 on a GS-232B: 0–180), from rotctld's
   *  own `\dump_state`: null when it has no elevation axis, and ABSENT when rotctld did not answer
   *  that question this time, so the pane keeps what it last knew instead of blinking the
   *  elevation out while a busy rotctld catches up. */
  elRange?: [number, number] | null
}

/** The rotator's Moon follow (`MoonTrackDto`): following, holding while the Moon is below the
 *  horizon, or waiting on a rotator that stopped answering. `elevation` is whether the elevation is
 *  driven; `azDeg`/`elDeg` where the antenna was last commanded (absent until a command went out). */
export interface MoonTrack {
  state: 'following' | 'belowHorizon' | 'rotorLost'
  elevation: boolean
  azDeg: number | null
  elDeg: number | null
}

/** The Moon from the station (`moon_status`): topocentric, geometric. `window` is the next EME window
 *  with the grid asked about (unix seconds), null when none was asked for or there is none in 48 h. */
export interface MoonStatus {
  azDeg: number
  elDeg: number
  track: MoonTrack | null
  window: MoonWindow | null
  /** The Moon above this station's own horizon, now or next (48 h); absent from an older station, as are the rest. */
  pass?: MoonWindow | null
  /** Moonbounce on the dial frequency: the shift of the station's own echo (WSJT-X's SelfDop) and how long it takes. */
  selfDopplerHz?: number
  echoDelayS?: number
  /** The Moon from the grid asked about, and the shift between the two stations (WSJT-X's DxDop). */
  dx?: { azDeg: number; elDeg: number; dopplerHz: number } | null
}
/** WSJT-X's Doppler methods offered beside None: "Constant frequency on Moon" and "Full Doppler to DX Grid". */
export type MoonMethod = 'constant' | 'full'
/** The receiver following the Moon (`radio.moonSteer`). With a method TX is locked and `radio.dialMhz` is the Sked
 *  frequency; `rxHz` is WSJT-X's Rx figure in the radio's dial, `dialMhz` that dial. `state`: `follows`, `waiting` or
 *  `catDown`; with `none`, why the steering ended by itself (`whyNotSteering`). */
export interface MoonSteer {
  method: 'none' | MoonMethod
  rxHz: number
  dialMhz: number
  state: string
}
/** A span with the Moon up, in unix seconds; `start` is now while it is open. */
export interface MoonWindow {
  start: number
  end: number
  openNow: boolean
}

/** What a point-at-call aimed at (`point_rotator_at_call`): the bearing, and what it was taken
 *  to — the station's own grid (`grid` names it), the position its callbook gives, or, when
 *  Nexus knows neither, the centre of its country (`country` names it). The toast says which. */
export interface PointedAt {
  bearing: number
  to: 'grid' | 'position' | 'country'
  grid: string | null
  country: string | null
}

/** What `rotator_bearing_to_call` answers for a call, without turning anything: what a short-path
 *  point at it answers (`pointed`, the same resolver), and the great-circle distance to the same
 *  point in km. When there is no bearing it refuses with a code instead: `noGrid` (the operator's
 *  own grid is not set) or `unknownStation` (nothing places the station). */
export interface CallBearing {
  pointed: PointedAt
  km: number
}

/** Result of a QRZ Logbook push (one-QSO upload). `result` is the outcome tag;
 *  `duplicate` is the benign "already in your QRZ logbook". */
export interface QrzPushResult {
  result: 'ok' | 'replace' | 'duplicate' | 'authFail' | 'fail'
  logid: string | null
  reason: string | null
}

/** Result of a ClubLog realtime push. `duplicate` is the benign "already on
 *  ClubLog"; `authFail` means a 403 (auto-upload is then suppressed until creds change). */
export interface ClubLogPushResult {
  result: 'ok' | 'modified' | 'duplicate' | 'rejected' | 'authFail' | 'serverError' | 'unknown'
  message: string | null
}

/** Result of an HRDLog.net upload. `duplicate` is the benign "already on HRDLog";
 *  `authFail` means a bad callsign/upload code. HRDLog.net is a live-logging/awards
 *  site — it is NOT an ARRL confirmation source (never DXCC/WAS credit). */
export interface HrdLogPushResult {
  result: 'ok' | 'duplicate' | 'authFail' | 'rejected' | 'unknown'
  message: string | null
}

/** Liveness of one background live feed, for the Now-Bar connector pills. */
export interface FeedStatus {
  /** The feed's daemon is running. Started once a real callsign (and, for the
   *  cluster, its toggle) is set, then runs until app exit — so it can stay true
   *  after the cluster toggle is later turned off. When false the UI hides the pill. */
  enabled: boolean
  /** Seconds since the last parsed spot/report; null if none yet this session. */
  lastEventSecs: number | null
  /** Only meaningful when `enabled`. 'connected' = session up but quiet (normal —
   * NOT broken); 'connecting' = no session yet; 'reconnecting' = had events, session
   * currently down. ('waiting' is the legacy pre-connected-flag label.) */
  state: 'off' | 'connecting' | 'connected' | 'live' | 'idle' | 'reconnecting' | 'waiting'
}

/** One connectivity event for the Settings ▸ Connections log. */
export interface ConnEvent {
  tsUnix: number
  connector: string
  level: 'ok' | 'info' | 'warn' | 'error' | string
  message: string
}

/** One assistance source and whether it was EFFECTIVELY running at a journaled instant. */
export interface AssistanceSourceState {
  name: string
  active: boolean
}

/** One journaled change in the operator's QSO-finding-assistance posture — the evidence a
 *  contester can point at for what was running during an event. Each row is self-contained:
 *  it names every source and its state, so it proves its own claim. */
export interface AssistanceEvent {
  tsUnix: number
  /** Whether Unassisted mode was declared at this instant. */
  unassisted: boolean
  sources: AssistanceSourceState[]
  /** What happened ('UNASSISTED entry declared by the operator', 'Nexus started', …). */
  note: string
}

/** What Nexus holds of the Super Check Partial list (`tempo_app::scp::ScpMeta`). */
export interface ScpStatus {
  etag?: string | null
  lastModified?: string | null
  /** When the list in use was downloaded (Unix seconds; 0 = never). */
  fetchedAt: number
  /** When Nexus last asked the site, whatever the answer (0 = never). */
  checkedAt: number
  /** No automatic check before this. */
  nextCheckAt: number
  /** Calls in the list in use (0 = no list yet). */
  count: number
  /** Why the last check failed, until one succeeds. The list in use is kept. */
  lastError?: string | null
}

/** What was imported as call history (`tempo_app::call_history::HistoryMeta`). */
export interface CallHistoryStatus {
  fileName: string
  /** The contest it is for: a `FieldDayStatus.event` id. */
  contest: string
  importedAt: number
  count: number
  /** Its N1MM columns, in file order. */
  fields: string[]
}

/** The imported call history as the strip reads it: call → N1MM column → value. */
export interface CallHistoryFile {
  contest: string
  fileName: string
  entries: Record<string, Record<string, string>>
}

/** One row of a mail folder (`WinlinkRow` in dto.rs). */
export interface WinlinkRow {
  mid: string
  from: string
  to: string[]
  subject: string
  /** The `Date:` header verbatim: the sender's clock. */
  date: string
  bodyLen: number
  attachments: string[]
  blobLen: number
  /** False: the file on disk is not a readable message. It is still listed. */
  parsed: boolean
  /** When it reached this folder here, or null when that cannot be accounted for. */
  arrivedUnix: number | null
  /** Never true in the outbound folders. */
  unread: boolean
  /** The folder's key, on a search hit across every folder. */
  folder?: string
}

/** One folder in the Mail screen's folder list (`WinlinkFolder` in dto.rs). */
export interface WinlinkFolder {
  /** A built-in folder's name, or `u-` and an id for one of the operator's own. */
  key: string
  /** The operator's name for their own folder; empty for a built-in one. */
  name: string
  total: number
  unread: number
}

/** One message for the reader (`WinlinkMessage` in dto.rs). */
export interface WinlinkMessage {
  mid: string
  headers: [string, string][]
  body: string
  /** Each under the name a save writes, and whether its type can run a program when opened. At most the
   *  first hundred: `attachmentsTotal` says how many the message holds. */
  attachments: { name: string; len: number; program: boolean }[]
  attachmentsTotal: number
}

/** One person in the mail address book. */
export interface WinlinkContact {
  name: string
  /** A callsign or an email address, as typed. */
  address: string
  note: string
}

/** Several people under one name. */
export interface WinlinkGroup {
  name: string
  /** Each a contact's name, or an address. Never a group. */
  members: string[]
}

/** The mail address book: no two entries share a name. */
export interface WinlinkBook {
  contacts: WinlinkContact[]
  groups: WinlinkGroup[]
  /** The name a file that could not be understood was set aside under. */
  damaged: string | null
}

/** The boxes of a mail message being written, as typed. */
export interface WinlinkDraftText {
  to: string
  cc: string
  subject: string
  body: string
}

/** `winlink_draft`'s answer. */
export interface WinlinkDraft {
  draft: WinlinkDraftText | null
  files: { name: string; data: string }[]
  /** Files that could not be understood, by the names they were set aside under. */
  damaged: string[]
}

/** The mail session (`WinlinkSession` in dto.rs). */
export interface WinlinkSession {
  /** A session has been started and has not ended. */
  running: boolean
  connected: boolean
  loggedIn: boolean
  bytesIn: number
  bytesOut: number
  lastByteUnix: number
  received: string[]
  sent: number
  declined: number
  /** Started crossing this session, and nothing has confirmed them. */
  unconfirmed: number
  /** The protocol's own log lines, shown as they are. */
  traces: string[]
  outcome: 'complete' | 'stopped' | 'peerClosed' | 'io' | null
  failed: string | null
}

/** Per-connector status: whether a credential is stored, and — the part the dot is painted
 *  from — what happened the last time Nexus actually talked to the service. The displayed
 *  state is derived in `settings/connHealth.ts`, not sent as a string, so the derivation is
 *  unit-testable and cannot drift from a Rust enum.
 *
 *  These Options carry no `skip_serializing_if` on the Rust side, so serde emits explicit
 *  `null` — declared `| null`, not `?:`. */
export interface CredStatus {
  /** Stable slug: 'lotw' | 'qrz-xml' | 'qrz-logbook' | 'eqsl' | 'clublog' | 'hrdlog' | 'wrl' |
   *  'cloudlog' | 'repeaterbook' | 'winlink'. Branch on THIS, never on `connector` (a display label). */
  id: string
  /** Display label. */
  connector: string
  /** A secret exists in the OS keychain. Still the right answer for "you never entered
   *  this" — but on its own it is what made a revoked password read as healthy. */
  stored: boolean
  /** The OS keyring is locked or not running, so whether a secret is stored cannot be told
   *  (`stored` is then false). Never "no credential". Absent from an older backend. */
  keyringUnavailable?: boolean
  /** The keyring refused this key while another read fine in the same pass: that item's own
   *  refusal (on a Mac, "Deny" for it), not a locked keyring. Set only with `keyringUnavailable`.
   *  Absent from an older backend. */
  keyUnreadable?: boolean
  /** Nexus stopped asking the keyring for this key after a day of refusals, until the operator
   *  saves or tests it, switches the service off and on, or restarts Nexus. Absent from an older
   *  backend. */
  keyNotAllowed?: boolean
  /** The upload worker stopped asking the keyring after a day in which it stayed locked, until the
   *  operator saves or tests a key, switches a service, or restarts Nexus. Set on the rows of the
   *  services whose uploads wait for it. Absent from an older backend. */
  keyringNotAsked?: boolean
  /** The operator set this service up, as far as can be told without the keyring (a username,
   *  email or address, or its upload switched on). A locked keyring turns only such a row red.
   *  Always false for RepeaterBook and Winlink, which keep nothing outside the keyring. */
  configured?: boolean
  identity: string
  /** Does this connector push QSOs outward at all? False for lookup-only (QRZ callbook,
   *  RepeaterBook), where "never uploaded" is not a fault. */
  uploads: boolean
  /** Is its auto-upload switched on? Separates "off on purpose" from "broken". */
  enabled: boolean
  /** Newest accepted upload, unix seconds. null = never verified — amber, never green.
   *  Survives a restart for lotw/eqsl/qrz/clublog (read off the per-QSO log stamps);
   *  session-only for hrdlog/cloudlog, which leave no stamp. */
  lastSuccessUnix: number | null
  /** Newest failure, unix seconds. */
  lastFailureUnix: number | null
  /** Why it last failed, in NEXUS's own words — the sentence for the failure class, never
   *  the service's prose (see `UploadDetail` on the Rust side, and the `conn-health.json`
   *  allow-list for the connectors that leave no per-QSO stamp). Safe to render verbatim. */
  lastFailureDetail: string | null
  /** Session kill-switch tripped (ClubLog's 403 latch): every leg is being skipped. */
  paused: boolean
}

/** Why a callbook's last answer was not a working lookup (`LookupFailureKind` in src-tauri). Only
 *  `loginRefused` is a sign-in the callbook turned down; the other two are a sign-in that worked. */
export type LookupFailureKind = 'loginRefused' | 'freeAccountOnly' | 'noRecord'

/** `get_callbook_logins`: per callbook, the kind of its last failed answer this session, or null
 *  (a working lookup, or none yet). Two kinds and nothing else — no credential, no wording. */
export interface CallbookLogins {
  qrzFailureKind: LookupFailureKind | null
  hamqthFailureKind: LookupFailureKind | null
}

/** Why a DX-cluster node is not working — a code from the backend's node pool. */
export type ClusterNodeFailure = 'unreachable' | 'noGreeting' | 'noPrompt' | 'droppedAfterLogin'

/** One human DX-cluster node's standing (`get_cluster_nodes`), for Settings ▸ Spot Sources. */
export interface ClusterNode {
  host: string
  /** The node's own callsign — set only for a node built into this release. */
  callsign?: string
  /** Its software — set only for a node built into this release. */
  software?: 'dxSpider' | 'ccCluster'
  /** A feed is running for it now. */
  running: boolean
  /** Logged in now. */
  connected: boolean
  /** Its latest failure, if it has failed since it last worked. */
  failure?: ClusterNodeFailure
  /** While automatic choice skips it: when the skip ends (Unix seconds). */
  skippedUntilUnix?: number
}

/** How the connection to the FreeDV list stands (`get_freedv_list_status`). */
export interface FreedvListStatus {
  state: 'off' | 'connecting' | 'connected' | 'waiting'
  /** Stations connected to it, and how many of them are sending. */
  stations: number
  sending: number
  /** While waiting: seconds to the next try. */
  retrySecs: number
}

/** Every cluster node Settings can show: the built-in nodes in shipped order, then the operator's own. */
export interface ClusterNodes {
  /** The SAVED choice — the form may hold an unsaved one. */
  auto: boolean
  nodes: ClusterNode[]
  /** Another Nexus window on this computer holds this callsign's cluster logins: its node list
   * and SSID are the ones in use, and this window logs into no node. */
  viaOtherWindow?: boolean
}

/** Liveness of the background live feeds (DX cluster/RBN + PSK Reporter MQTT). */
export interface FeedHealth {
  cluster: FeedStatus
  pskr: FeedStatus
  /** The human DX-cluster node alone — the SSB/phone source, separate from `cluster`
   * (which the RBN CW/digital firehose keeps green on its own). `enabled: false` when
   * no human node is configured (RBN-only operator). */
  phoneCluster: FeedStatus
  /** The phone-source label: the human DX-cluster nodes logged in right now ("host" or
   * "host +N"), or while none is, the ones being tried; null when no node is running. */
  phoneClusterHost: string | null
  /** PHONE-classed spots received from human nodes this session — for the Needed board's
   * "N SSB spots" diagnostic (0 = SSB not arriving; >0 with no phone rows = arriving but
   * not a need). */
  phoneSpotsSeen: number
  /** This window holds no cluster login of its own: another Nexus window on this computer holds
   * them for this callsign, under its own cluster list and SSID, and relays its spots here.
   * `cluster` and `phoneCluster` then say what reaches THIS window. */
  clusterViaOtherWindow?: boolean
}

/** Worked All States progress (50 US states; LoTW/paper confirmed). */
export interface WasProgress {
  worked: number
  confirmed: number
  /** States still to confirm (postal codes, sorted) — the WAS chase. */
  needed: string[]
  /** 5-Band WAS standing: the WEAKEST award band's state count (50 = 5BWAS). */
  fiveBandWorked: number
  fiveBandConfirmed: number
}

/** Grid-square progress. `worked`/`confirmed` are an ALL-BAND tracker (HF
 * included); the real ARRL VUCC standings (50 MHz-up, per-band thresholds)
 * are in `awards`. */
export interface VuccProgress {
  /** Terrestrial counts — satellite QSOs live in satWorked/satConfirmed only. */
  worked: number
  confirmed: number
  /** Per-band grid-square counts (160m → 23cm; label-keyed). */
  bands: BandAward[]
  /** Satellite VUCC — grids worked/confirmed via satellite (PROP_MODE=SAT),
   * band-independent (ARRL counts sat QSOs toward this category only). */
  satWorked: number
  satConfirmed: number
  /** Real per-band VUCC standings: 6m/4m/2m need 100, 1.25m/70cm 50, 33cm/23cm 25. */
  awards: VuccBandStanding[]
}

/** One band's standing against its ARRL VUCC threshold. */
export interface VuccBandStanding {
  band: string
  worked: number
  confirmed: number
  threshold: number
  achieved: boolean
}

/** ARRL Fred Fish Memorial Award: the 488 grid squares of the 48 contiguous US states, worked
 * and confirmed on 6 m (terrestrial; confirmed as VUCC counts it). */
export interface FfmaProgress {
  worked: number
  confirmed: number
  /** 488. */
  total: number
  /** Squares never worked on 6 m, in the ARRL list's order. */
  unworked: string[]
  /** Squares worked on 6 m but not confirmed. */
  unconfirmed: string[]
}

/** Worked All Provinces: the 13 Canadian provinces and territories (ADIF codes). */
export interface WapProgress {
  worked: number
  confirmed: number
  /** The provinces still to confirm, sorted. */
  needed: string[]
}

/** CQ WPX: distinct prefixes worked / confirmed (LoTW or a card), overall and per band. */
export interface WpxProgress {
  worked: number
  confirmed: number
  bands: BandAward[]
  /** Prefixes worked but not confirmed, sorted. */
  unconfirmed: string[]
}

/** One country on DARC's WAE list. Prefix and name are data. */
export interface WaeCountry {
  prefix: string
  name: string
}

/** DARC's Worked All Europe: countries, and band points (one per confirmed country per band, at
 *  most five bands a country). */
export interface WaeProgress {
  worked: number
  confirmed: number
  /** 73. */
  total: number
  points: number
  pointsWorked: number
  /** The highest class reached ("TOP", "I", "II", "III"), or null. */
  class: string | null
  trophy: boolean
  unworked: WaeCountry[]
  unconfirmed: WaeCountry[]
}

/** WWFF references worked. WWFF credits only its own log search, so nothing here is confirmed. */
export interface WwffProgress {
  worked: number
  /** DX entities among them (DXFF-H). */
  entities: number
  programmes: number
  /** The highest WWFF-H level reached, or null. */
  level: number | null
  nextLevel: number
}

/** The whole-log DXCC chart: every current entity × every DXCC band. A cell is six bits —
 *  worked/confirmed for CW (1, 2), Phone (4, 8) and Digital (16, 32). */
export interface DxccChart {
  bands: string[]
  rows: DxccChartRow[]
}

export interface DxccChartRow {
  entity: string
  /** The entity on any band, a band with no DXCC slot (70 cm) included. */
  any: number
  cells: number[]
}

/** The awards a QSL can be wanted for, most valuable first. */
export type QslFor = 'dxccEntity' | 'dxccBand' | 'waz' | 'was' | 'wap' | 'wae' | 'vucc' | 'wpx'

export interface QslSlot {
  award: QslFor
  /** The entity, zone, state, province, country, grid or prefix, with the band where per band. */
  item: string
}

/** An unconfirmed contact whose confirmation fills a slot an award still needs. */
export interface QslWant {
  call: string
  whenUnix: number
  band: string
  mode: string
  qslVia: string | null
  slots: QslSlot[]
}

export type CustomKind = 'call' | 'prefix' | 'grid' | 'reference' | 'field'
export type CustomConfirm = 'lotwCard' | 'any'

/** An award the operator defines: what to work, one slot per item, with band and mode filters. */
export interface CustomAward {
  id: string
  name: string
  kind: CustomKind
  /** The ADIF field a `field` award reads. */
  field: string
  targets: string[]
  /** Band labels; empty = every band. */
  bands: string[]
  /** ADIF modes or a class (CW, PHONE, DIGITAL); empty = every mode. */
  modes: string[]
  confirmation: CustomConfirm
}

export interface CustomAwardProgress {
  id: string
  name: string
  kind: CustomKind
  total: number
  worked: number
  confirmed: number
  unworked: string[]
  unconfirmed: string[]
}

/** The custom awards and their standing in the log. */
export interface CustomAwardsView {
  awards: CustomAward[]
  progress: CustomAwardProgress[]
}

/** IOTA (Islands On The Air) progress — distinct island groups worked / confirmed
 * (basic IOTA = 100 confirmed). */
export interface IotaProgress {
  worked: number
  /** Confirmed by LoTW or card (never eQSL) — what the IOTA programme credits. */
  confirmed: number
  /** Confirmed by card alone, shown beside it. */
  cardConfirmed: number
}

/** The US Counties award (CQ's USA-CA): the 3,077 counties, by the contact's CNTY. Confirmed by
 * the award's rule: a card, or an eQSL from an Authenticity-Guaranteed member. */
export interface UsacaProgress {
  worked: number
  confirmed: number
  total: number
  /** The highest level reached (500, 1000 … 3077) and the next one. */
  level: number | null
  nextLevel: number | null
  /** Contacts whose CNTY names no county of the award: left uncounted. */
  unplaced: number
}

/** DXCC Honor Roll standing — current-entity, confirmed. (ARRL: confirmed ≥
 * currentTotal − 9 = Honor Roll; all current entities = #1 Honor Roll.) */
export interface HonorRollProgress {
  /** Current DXCC entities (denominator) — derived from cty.dat (non-WAE). */
  currentTotal: number
  /** Confirmed current DXCC entities (numerator). */
  confirmed: number
  /** Entry threshold = currentTotal − 9. */
  threshold: number
  /** True once confirmed ≥ threshold. */
  achieved: boolean
  /** Confirmed entities still needed to reach Honor Roll entry (0 if achieved). */
  needed: number
  /** True once every current entity is confirmed (#1 Honor Roll). */
  numberOne: boolean
  /** Confirmed entities still needed for #1 Honor Roll (0 if achieved). */
  numberOneNeeded: number
}

/** A structured fix-action for a confirmation diagnostic (only the fields
 * relevant to `kind` are present). */
export interface DiagAction {
  kind: string
  source?: string
  detail?: string
  field?: string
  found?: string
  expected?: string
  logged?: string
  suggested?: string
  call?: string
  otherIndex?: number
  untilUnix?: number
  /** The id of the contact at `otherIndex` — the desktop's report only (SPEC-2 v3 C17a). */
  otherId?: string
}
export interface DiagReason {
  code: string
  confidence: string
  explanation: string
  action: DiagAction
}
export interface QsoDiagnosis {
  index: number
  award: string
  status: string
  reasons: DiagReason[]
  /** The desktop's report names the diagnosed contact (SPEC-2 v2 §3, C17a): its id — ask for its
   *  row, upload it by id — and the call, band, mode and time its list shows. Absent from the
   *  Remote's report. */
  id?: string
  call?: string
  band?: string
  mode?: string
  whenUnix?: number
}
export interface DiagActionBucket {
  kind: string
  count: number
  qsoIndices: number[]
  /** The id of each contact at `qsoIndices`, in the same order — the desktop's report only. */
  qsoIds?: (string | null)[]
}
/** One entity a single award-grade fix away from a new slot / new entity. */
export interface OneAway {
  entity: string
  bands: string[]
  newEntity: boolean
}
/** "Why isn't this QSO confirmed" diagnostics report (Phase 1a). */
export interface DiagnosticsReport {
  diagnoses: QsoDiagnosis[]
  buckets: DiagActionBucket[]
  oneAway: OneAway[]
  waitingOnPartner: number
  pendingLag: number
}

export interface AwardSummary {
  qsos: number
  confirmedQsos: number
  /** Distinct CURRENT DXCC entities worked / confirmed (100 confirmed = basic DXCC). */
  dxccWorked: number
  dxccConfirmed: number
  /** The same, the deleted entities included — LoTW's "total". Absent from a station older
   * than the count by each record's own DXCC number. */
  dxccWorkedTotal?: number
  dxccConfirmedTotal?: number
  /** Contacts LoTW confirmed under another DXCC entity than the log records, in log order. */
  dxccDisagreements?: DxccDisagreement[]
  /** Contacts LoTW confirmed with another state than the log records, in log order. Absent from
   * a station older than the count by LoTW's state. */
  stateDisagreements?: StateDisagreement[]
  /** Distinct DXCC entities with ARRL credit granted (official standing). */
  dxccCredited: number
  /** Confirmed-but-not-credited entities (confirmed − credited) — ready to submit. */
  readyToSubmit: number
  /** Entity×band "DXCC Challenge" slots worked / confirmed. */
  slotsWorked: number
  slotsConfirmed: number
  /** Per-band entity progress, band-ordered (160m → 2m). */
  bands: BandAward[]
  /** Per-mode DXCC progress (CW / Phone / Digital). */
  modes: ModeAward[]
  /** Worked-but-unconfirmed entities (new-DXCC-entity chase), most-bands first. */
  needed: EntityNeed[]
  /** DXCC-Challenge chase: already-confirmed entities still needing band slots
   * (worked-but-unconfirmed), most-bands first. */
  slotNeeded: EntityNeed[]
  /** Gamification milestones (unlocked + locked-with-progress). */
  achievements: Achievement[]
  /** 5-Band DXCC standing: the WEAKEST award band's entity count (ARRL: 100 on
   * EACH of 80/40/20/15/10m independently). */
  fiveBandWorked: number
  fiveBandConfirmed: number
  /** Satellite DXCC — entities via satellite (excluded from Mixed/band/mode DXCC,
   * like LoTW's Satellite column). */
  satDxccWorked: number
  satDxccConfirmed: number
  /** Worked All Zones (CQ WAZ): distinct CQ zones worked / confirmed, out of 40. */
  wazWorked: number
  wazConfirmed: number
  /** DXCC Honor Roll standing (current-entity, confirmed). */
  honorRoll: HonorRollProgress
  /** Worked All States (50 US states) + 5-Band WAS. */
  was: WasProgress
  /** VUCC — Maidenhead grid squares worked / confirmed, overall and per band. */
  vucc: VuccProgress
  /** FFMA — the 488 squares of the 48 states on 6 m. Absent from a station older than FFMA. */
  ffma?: FfmaProgress
  /** IOTA — island groups worked / confirmed. */
  iota: IotaProgress
  /** The US Counties award. Absent from an older station. */
  usaca?: UsacaProgress
  /** Worked All Provinces (Canada). Absent from an older station. */
  wap?: WapProgress
  /** CQ WPX, DARC WAE and WWFF. Absent from a station older than them. */
  wpx?: WpxProgress
  wae?: WaeProgress
  wwff?: WwffProgress
  /** WORK chase: entities worked on most award bands but missing a few — the
   * listed bands are ones to WORK (a new contact). Closest-to-complete first. */
  bandTargets: EntityNeed[]
  /** DXCC, WAS and WAZ needed per band. Absent from a station older than the Stats pane. */
  bandNeeds?: AwardBandNeeds
}

/** One band's chase for one award: never worked there, and worked there but not confirmed by
 *  anything the award credits. Entities and states alphabetical, zones 1 to 40. */
export interface BandNeed {
  band: string
  unworked: string[]
  unconfirmed: string[]
}

/** The per-band chase (`AwardSummary.bandNeeds`). DXCC lists only the bands that earn DXCC credit
 *  (not 60 m or 4 m); WAZ counts an Authenticity-Guaranteed eQSL as a confirmation. */
export interface AwardBandNeeds {
  dxcc: BandNeed[]
  was: BandNeed[]
  waz: BandNeed[]
}

/** Where one slot of a Stats pane grid stands for its award. */
export type StatsSlot = 'unworked' | 'worked' | 'confirmed' | 'noCredit'

/** The channels a confirmation came through. */
export interface QslChannels {
  card: boolean
  lotw: boolean
  eqsl: boolean
  /** The eQSL came from an Authenticity-Guaranteed member (WAZ credits it). */
  eqslAg: boolean
  qrz: boolean
}

/** One award's grid in the Stats pane: a row per mode class, a slot per band. */
export interface StatsGrid {
  /** The entity's name, the state's postal code, or the zone's number. */
  label: string
  /** The entity's DXCC number (DXCC only). */
  code: number | null
  rows: StatsSlot[][]
}

/** What the log holds for the call typed in a log entry (`get_call_stats`). */
export interface CallStats {
  call: string
  /** The grids' columns, 160 m to 2 m. */
  bands: string[]
  /** The grids' rows: CW, Phone, Digital. */
  modes: string[]
  newOne: boolean
  newBand: boolean
  newMode: boolean
  dxcc: StatsGrid | null
  /** The station is in the United States, Alaska or Hawaii, so it has a state for WAS. */
  wasFamily: boolean
  was: StatsGrid | null
  waz: StatsGrid | null
  countryQsl: QslChannels | null
  callQsl: QslChannels
}

/** QSOs worked on one WAC continent, with the distinct-entity span. */
export interface ContinentTally {
  /** WAC code: NA / SA / EU / AS / OC / AF. */
  continent: string
  qsos: number
  /** Distinct DXCC entities worked on this continent. */
  entities: number
}

/** QSOs worked in one CQ zone (1–40). */
export interface ZoneTally {
  zone: number
  qsos: number
}

/** The geographic slice of the logbook (from `get_log_stats`, cty.dat-resolved per callsign).
 * Descriptive, not award credit — WAE/CQ-only entities count too. Named `GeoLogStats` to stay
 * distinct from `features/logStats.ts`'s `LogStats` (the frontend-computed dashboard shape). */
export interface GeoLogStats {
  /** All QSOs scanned. */
  total: number
  /** QSOs whose callsign resolved to a DXCC entity (the base for every breakdown). */
  resolved: number
  /** Resolved QSOs with an entity different from the operator's own (DX). */
  dx: number
  /** Resolved QSOs with the operator's own entity (domestic). */
  domestic: number
  /** By WAC continent, canonical NA→AF order (empties omitted). */
  byContinent: ContinentTally[]
  /** By CQ zone, ascending; only zones with a QSO. */
  byZone: ZoneTally[]
}

/** The Statistics view's timeline windows (`get_log_timeline`), each ending with the current UTC
 * hour, day or month: 24 hourly, 30 daily or 12 monthly buckets. */
export type TimelineRange = 'pastDay' | 'past30Days' | 'pastYear'

/** Contacts per mode over a timeline window (`get_log_timeline`, counted where the log is). */
export interface LogTimeline {
  /** Each bucket's first instant (Unix seconds, UTC), oldest first, then the window's end — one
   * more edge than buckets. A bucket holds the contacts from its first instant up to the next. */
  edges: number[]
  /** Each mode's contacts per bucket, labelled as the "By mode" card labels it, in first-seen
   * order; a mode with no contact in the window is not here. */
  modes: { label: string; counts: number[] }[]
}

/** Result of importing an external ADIF logbook (deduped merge). */
export interface ImportStats {
  added: number
  skipped: number
  /** Records already in the log that this import upgraded (confirmations, credits,
   *  STATE/COUNTRY) — invisible in the QSO count, but it is what fixes the awards. */
  updated: number
  total: number
  /** The import's run in the log's history: what its Undo undoes, and nothing else. */
  run?: string | null
  /** The confirmations of a LoTW report that match no contact in the log: reported, and added
   *  only when the operator presses Add. 0 for any other file; absent from an older station. */
  unmatched?: number
}

/** Sequencer status for a 1:1 QSO. */
export interface QsoStatus {
  state: string
  dxcall: string | null
  /** The DX's grid: what the exchange carried, else what we decoded from them earlier this
   * session. Resolved exactly as the logged GRIDSQUARE is, so screen and log agree. */
  dxgrid?: string | null
  rxReport: number | null
  running: boolean
  /** True while a CQ RUN is actually in progress — what the CQ/S&P toggle shows.
   * `running` above is also true through an S&P QSO and indefinitely after it. */
  cqRunning: boolean
  /** On-air text of the message queued for the next TX slot ("Now sending"). */
  txNow?: string | null
  /** True when the sequencer has retransmitted to its limit without the partner
   * advancing — withholding further TX until Resend or a new decode. */
  stalled?: boolean
  /** Times the current message has been sent this step ("called them N times"). */
  txCount?: number
  /** True when the TX watchdog turned transmit off with this call still queued: the watchdog
   *  ended it, not an answer and not the call cap. Clears at TX On. */
  watchdogStopped?: boolean
}

/**
 * Coordinated-QSY ("move together") status — present only while the opt-in
 * feature is enabled. Announced in the clear: NOT private, NOT encrypted.
 */
export interface QsyStatus {
  enabled: boolean
  paused: boolean
  /** "initiator" (announces moves) | "follower" (auto-follows) | "idle" (no partner). */
  role: string
  partner: string | null
  /** Home channel token (where the conversation started). */
  home: string | null
  /** Channel token we're currently on. */
  current: string | null
  /** Next scheduled move's target channel token (HOME = return home), if any. */
  nextChannel: string | null
  /** Absolute UTC slot the next move executes on, if scheduled. */
  nextSlot: number | null
  /** True after a "lost sync → home" fall-back fired. */
  lostSync: boolean
}

/** A single logged Field Day contact. */
export interface FieldDayQso {
  call: string
  class: string
  section: string
  band: string  /** Scoring class: 'DIG' | 'CW' | 'PH'. */
  mode?: string
  /** The ACTUAL on-air mode behind the scoring class — 'RTTY'/'FT4'/'SSTV'… behind 'DIG', and
   *  'USB'/'LSB'/'FM'/'AM' behind 'PH', which covers all four. Empty/absent for CW (its class IS
   *  the mode), for rows logged before submode was recorded, and for a phone contact worked with
   *  no CAT read-back to say which sideband — Nexus never guesses one from the band. */
  submode?: string
  whenUnix?: number
  /** ⭐ The BIRD this contact was worked through — the satellite's own catalogue name,
   *  `''`/absent for the terrestrial contact that is almost every row. The while-typing
   *  verdict needs it: under a ruleset that lists a bird as a separate band, a satellite
   *  row must not read as a duplicate of a terrestrial one on the downlink's band. */
  sat?: string
  /** ⭐ The exchange THIS CONTACT SENT, rendered in Rust from the row itself.
   *
   *  It is on the row because it MOVES: a mobile station changes county mid-session, and
   *  a contact worked before the move sent the old one. Absent on a snapshot from a
   *  build older than this field. */
  mex?: string
  /** What THIS contact received — one value per entry of `FieldDayStatus.receives`, in
   *  that order: the contest log table's columns. Absent for Field Day, whose two slots
   *  are `class` and `section`, and on a build older than the field. */
  rcvd?: string[]
  /** ⭐ This row's dupe key under the running ruleset's own rule, built in Rust by the
   *  one builder the engine's refusal also uses.
   *
   *  It is on the row because the UI CANNOT build it: every QSO party's rule names SENT
   *  slots, and a row's sent exchange arrives here only as the rendered `mex` string,
   *  which cannot be split back into slots without guessing. Compare a typed candidate
   *  key (built with `dupeRule`) against these. Absent on a build older than the field. */
  dkey?: string[]
  /** ⭐ This row is a DUPLICATE the ruleset asked us to log anyway, and it scores zero.
   *
   *  In the ten cross-checked contests a dupe is logged and zeroed rather than refused,
   *  so the log carries rows worth nothing. Without this an operator reviewing their log
   *  cannot tell one from a real contact, nor an intended dupe from a logging mistake.
   *
   *  ⚠️ Do NOT re-derive this from repeated callsigns. The engine answers it from the row,
   *  under the ruleset's own key; a client-side guess got both the key and the semantics
   *  wrong. **Absent means false** — it is skipped on the wire for ordinary rows. */
  dupe?: boolean
  /** ⭐ This row was worked in a mode the running contest BANS (FT8 at the Illinois QSO Party,
   *  the WSJT modes at Winter Field Day): logged and in the files, and it counts for nothing,
   *  so `qsoCount` leaves it out. The engine's answer from the row, never re-derived here.
   *  **Absent means false**, as for `dupe`, and on a station older than the mark. */
  banned?: boolean
  /** ⭐ This contact's QSO number: 1, 2, 3… in every contest, the serial it was sent in a contest
   *  that sends one, its place in the run otherwise. A removed contact's number stays spent, so
   *  the numbers can have gaps. Absent on a station older than the field. */
  nr?: number
}

/** ⭐ The running ruleset's DUPE RULE — what makes a contact count again.
 *
 *  The entry strip's while-typing badge must build the same key the engine will refuse
 *  on. It used to hardcode `(call, band, mode class)`, which is the rule for two of the
 *  eighteen shipped rulesets: Sweepstakes keys on the CALL ALONE, CQ WW and ARRL VHF
 *  drop the mode class, and every QSO party adds the county in both directions. For the
 *  QSO parties the hardcoded triple was wrong in the expensive direction — it showed
 *  DUPE for a legal contact with a mobile in a new county.
 *
 *  ⚠️ The ENGINE remains the authority at log time. This exists so the badge stops
 *  contradicting it before the over, not as a second place to decide dupes.
 *
 *  Absent on a build older than the field; what that build meant is the triple
 *  (`byCall`/`byBand`/`byModeClass` all true, both lists empty). */
export interface DupeRule {
  byCall: boolean
  byBand: boolean
  byModeClass: boolean
  /** RECEIVED slot ids — working someone else's mobile. */
  byFields: string[]
  /** SENT slot ids — being the mobile. */
  bySentFields: string[]
  /** Mode classes this ruleset counts as ONE. Same data as
   *  `FieldDayStatus.dupeModeGroups`, which predates this block and still ships. */
  modeClassGroups: string[][]
  /** ⭐ This sponsor wants a duplicate LOGGED and scored zero rather than refused.
   *
   *  A dupe warning has to say the right thing here, and the wrong thing is worse than
   *  imprecise: CQ asks entrants NOT to drop a duplicate, because a contact missing from
   *  your log costs the station that worked you its credit — a Not-In-Log penalty worth
   *  twice the contact. So a card must not tell an operator in one of these ten contests
   *  that the contact "will be refused"; that advises the one thing the sponsor forbids. */
  logDupes: boolean
  /** ⭐ **A BIRD IS ITS OWN BAND** — ARRL Field Day 7.3.8: *"Satellite QSOs also count for
   *  regular QSO credit. Show them listed separately on the summary sheet as a separate
   *  'band.'"* So a station worked on 70 cm terrestrially and again through a 70 cm bird
   *  is two contacts, and a verdict that compared only the band would call the second a
   *  dupe the engine is about to accept. Absent on a station too old to send it, which
   *  means exactly what `false` does: the shipped behaviour. */
  satelliteIsABand?: boolean
  /** ⭐ **ONE QSO PER SINGLE-CHANNEL FM SATELLITE** — ARRL: *"Stations are limited to one
   *  (1) completed QSO on any single channel FM satellite."* Carried for a surface that
   *  wants to explain the refusal; the verdict below does not need it, because a contact
   *  typed into a log strip is judged terrestrial either way. */
  fmSatelliteOnce?: boolean
}

/** Field Day operating + scoring status. */
/** What a W/VE location warning says: the state the operator typed (`''` = none) and the listed
 *  codes it most likely means (several = ambiguous; the operator picks). */
export interface ContestLocationWarning {
  typed: string
  hints: string[]
  /** The DXCC entity the station's own call is in (cty.dat's spelling, `Mexico` for a Mexican
   *  call), so the words name the right country. Absent from an older engine. */
  entity?: string
}

export interface FieldDayStatus {
  /* ⛔ NO SESSION-LEVEL SENT EXCHANGE LIVES HERE. The `myClass`/`mySection` pair that
     used to head this interface was DELETED, not renamed: two interop emitters read it
     inside their per-QSO loops, so a mobile station that changed county relabelled every
     contact already logged. What the session composes is `composing` below (a vector);
     a row's own sent exchange is `FieldDayQso.mex`. */
  running: boolean
  state: string
  /** The call this contest entry is operated and logged under (its Cabrillo CALLSIGN). Settings
   *  names it when a save would change the station's call mid-entry. */
  entryCall?: string
  /** The station currently being worked (quiets decode popups about them). */
  dxcall?: string | null
  qsoCount: number
  sections: number
  /** The distinct sections worked (identities behind `sections`), for the board. */
  workedSections?: string[]
  points: number
  log: FieldDayQso[]  /** Which event: 'arrlfd' | 'wfd'. */
  event?: string
  /** QSO points × the power multiplier. */
  poweredPoints?: number
  /** Claimed bonus points. */
  bonusPoints?: number
  /** The claimed total: poweredPoints + bonusPoints, or, for a contest that scores by
   *  objectives (Winter Field Day), QSO points × (objectiveMultiplier + 1). */
  totalScore?: number
  /** The objective multiplier (OM) the ticked objectives earn — present only for a contest
   *  that scores by objectives (Winter Field Day). */
  objectiveMultiplier?: number
  /** `false` when this contest gives a satellite contact no credit (Winter Field Day 2027): a
   *  row with a `sat` then counts for nothing and is no dupe of anything. Absent otherwise. */
  satelliteCredit?: boolean
  /** The active-or-next occurrence of this event's window (Unix UTC), computed in Rust
   *  from the ruleset data — the single source the banner/countdown reads (the old TS
   *  date math hardcoded 24 h and dropped WFD's final six hours). */
  eventStartUnix?: number
  eventEndUnix?: number
  /** ⭐ An i18n key naming what this contest's computed score LEAVES OUT, or empty
   *  when the score is complete (both Field Day events, OhQP, CQP). It comes off the
   *  RULESET rather than a table here: TNQP and TXQP award bonus points computed from
   *  the log, which the claimed-bonus model cannot express, so their total is honestly
   *  short of the sponsor's — and an operator must not read a claimed score off a
   *  number that silently omits their bonuses. */
  /** ⭐ How many multipliers this log has earned, by the ruleset's own rules and scopes.
   *
   *  **Absent means this contest has no multiplier concept** (both Field Day events);
   *  `0` means it has one and none has been worked yet. The score line and the tile
   *  switch on which of the two it is, so a Field Day log never shows "0 Mults" and a
   *  QSO party with no contacts yet never shows Field Day's "Sections". */
  multCount?: number | null
  scoreNoteKey?: string
  /** The active ruleset's rules year + the rules data's `generated` stamp. */
  rulesYear?: number
  rulesGenerated?: string
  /** The assistance sources EFFECTIVELY ON right now — display labels from the
   *  backend's `Settings::assistance_sources()`. The warn-only assistance
   *  advisory reads this list; the UI never re-derives what counts as
   *  assistance from raw toggles. */
  assistanceOn?: string[]
  /** The entry strip's "RST sent" box: the report a CW or digital contact sends unless the
   *  operator types another (`599`; a phone contact's is `59`). Present only while the box is
   *  turned on in Settings (`contestRstSentBox`) and the contest sends a report. */
  rstSentBox?: string
  /** Club-sync state (the Nexus↔Nexus event sync). Absent while neither
   *  hosting nor joined — a solo Field Day pays nothing for the feature. */
  club?: FdClubStatus | null
  /** Where THIS SESSION's merged contacts go — per session, default OFF. */
  upload?: FdUploadControl
  /** ⭐ The slots this session RECEIVES, in receive order — the entry strip renders
   *  Call plus one box per entry here, never a hardcoded Class/Section pair.
   *  Field Day: CLASS, SECTION. */
  receives?: ContestFieldSpec[]
  /** ⭐ What the session is COMPOSING right now — the read-only sent exchange the
   *  strip shows beside the entry boxes, and what "I moved" edits.
   *
   *  A VECTOR, never a preformatted string: a rendered session-level exchange is the
   *  thing three emitters got wrong by stamping it on rows it did not describe. */
  composing?: ContestFieldValue[]
  /** The whole composing exchange as the operator READS IT ALOUD — every sent slot in send
   *  order, report included, with the ISSUED serial rather than `composing`'s `"0"`
   *  placeholder. Render this; never join `composing` yourself. `composing` stays raw because
   *  it is also the "I moved" edit surface, and committing a live serial through `move_to`
   *  freezes the run at that number. */
  composingText?: string
  /** The same exchange as a PHONE contact sends it: the report at two digits (`'59 MCHE'` where
   *  `composingText` reads `'599 MCHE'`), as the engine stamps a phone row. What the phone
   *  cockpit's Give line and a phone strip's Sending line read. Absent from an older station and
   *  from the hosted page (which is not sent it yet): read `composingText` then. */
  composingTextPhone?: string
  /** ⭐ The Cabrillo header lines this contest's sponsor requires that the file exported now
   *  would leave out (`'CATEGORY-POWER'`…), in the ruleset's order — read in Rust off the header
   *  the export writes. Names, not prose: the Contest screen words each one. Absent when nothing
   *  is missing, for a contest whose requirements this build does not read, and on Remote. */
  cabrilloMissing?: string[]
  /** This session sends a serial number (CQ WPX, Sweepstakes), so Clear test contacts starts the
   *  serials again at 001 and says so. Absent for a contest that sends none (both Field Days, a QSO
   *  party sending a county), from an older station, and on Remote. */
  sendsSerial?: boolean
  /** ⭐ What `{EXCH}` keys right now: this session's sent exchange WITHOUT the signal
   *  report, as macro text — `'5'` in CQ WW CW, `'5 MA'` for a W/VE station in CQ WW
   *  RTTY, `'3A WI'` in Field Day. The CW keyer's `{EXCH}` is the same string.
   *
   *  ⚠️ It describes the NEXT transmission only. A logged row's own sent exchange is its
   *  `mex`; never label a row with this. Absent on a build older than the field. */
  sentExchange?: string
  /** The bands this contest runs on (`'20m'`) — advisory: the strip warns when the rig is on
   *  another band and never refuses the contact. Absent when the ruleset names none. */
  bands?: string[]
  /** ⭐ Mode classes this contest's dupe rule counts as ONE mode — ILQP's "once per band and
   *  mode (phone and CW/digital)" is `[['CW', 'DIG']]`. The DUPE badge folds the mode through
   *  it so it asks the same question the engine will answer at log time. Absent for every
   *  contest that counts its three classes separately. */
  dupeModeGroups?: string[][]
  /** ⭐ The WHOLE dupe rule — see [`DupeRule`]. `dupeModeGroups` above is one of its six
   *  components and keeps shipping on its own for the readers that already take it;
   *  everything else about the rule was unreachable from the UI until this. */
  dupeRule?: DupeRule
  /** ⭐ This station's call is in the USA or Canada, and the contest state it was given would
   *  send the DX exchange (no QTH) — a WARNING the strip shows, never a refusal. Absent when it
   *  does not apply. Worded by `features/contestLocation.ts`. */
  locationWarning?: ContestLocationWarning
  /** The session's role id — `''` for a symmetric contest (both Field Day events).
   *  Shown beside the exchange only when it names something. */
  role?: string
  /** One block per multiplier board — the generalised worked-sections display. */
  boards?: ContestBoard[]
  /** The contacts in this computer's contest journal this session did not load: another
   *  contest's, and another running of this one's (a rehearsal before it). They stay in the
   *  journal, untouched. Absent when nothing was kept out, and from an older station. */
  keptOut?: { otherContest: number; otherRunning: number }
  /** ⭐ The contest journal's last writes FAILED: the contacts since the last good one
   *  (`lastSavedUnix`, Unix UTC; absent when none landed this run) are in memory only. The
   *  Contest screen and the log strip say so in red. Absent when the last write was good, from
   *  an older station, and on Remote. Worded by `features/contestUnsaved.ts`. */
  unsaved?: { failedWrites: number; lastSavedUnix?: number }
  /** Who is at the key now: the operator the next contact is stamped with, '' when nobody is
   *  named. Absent from an older station. */
  operatorNow?: string
  /** ⭐ Per-operator statistics, best first (`FieldDayLog::operator_stats`): the contacts that
   *  count, grouped by the operator stamped on each. Absent from an older station. */
  operators?: FdOperatorStat[]
}

/** One operator's share of the contest log (FieldDayStatus.operators). */
export interface FdOperatorStat {
  /** The operator stamp; '' for the contacts that name nobody. */
  operator: string
  qsos: number
  /** QSO points, before multipliers, power and bonuses. */
  points: number
  /** The multipliers this operator worked first. */
  newMults: number
  /** Contacts per hour over the last 10 minutes, and over the last hour. */
  rate10: number
  rate60: number
  /** The best UTC clock hour: its start (Unix seconds) and its contacts; 0/0 with none. */
  bestHourStartUnix: number
  bestHourQsos: number
  bandMode: { band: string; mode: string; qsos: number }[]
}

/** One exchange slot, as the entry strip renders a box for it.
 *
 *  `key` is a SLOT ID and an invariant technical token — never translated. The box's
 *  caption is prose and comes from the catalog. */
export interface ContestFieldSpec {
  key: string
  /** 'rst' | 'serial' | 'enum' | 'pattern' | 'number' | 'grid' | 'text' | 'call' |
   *  'oneOf'. An unknown tag gets a plain box and no while-typing verdict — never an
   *  approximated one. */
  kind: string
  required: boolean
  /** For an `enum` slot, the domain id whose membership is the while-typing verdict.
   *  The VALUES live in the UI (`features/contestDomains.ts`), because the verdict runs
   *  on every keystroke and must cost no IPC. */
  domain?: string
  /** ⭐ Every domain this slot can draw a value from — one for an `enum`, one per `enum`
   *  arm of a `oneOf`, absent for a slot with none. `domain` is the VERDICT (a `oneOf`
   *  has none, because its free-text arm accepts what no domain holds); this is what the
   *  strip SUGGESTS from, which is how "Cook" can offer the county code COOK. */
  domains?: string[]
  /** A `oneOf` with a free-text arm: `domains` is not every value it takes (the Texas and
   *  Tennessee QSO Parties list their counties only, and everyone else sends a state, a province
   *  or a country through that arm). Absent for every other slot. */
  open?: boolean
  /** For a `number` slot, its inclusive bounds — a CQ zone is 1–40. Absent for every other
   *  kind, and a number slot without them gets the non-blank test only. */
  min?: number
  max?: number
  /** The ADIF tag a RECEIVED value of this slot exports under (`'CQZ'`, `'RST_RCVD'`), when
   *  it has one. It says what a slot MEANS without the UI guessing from a slot id — the
   *  zone hint is offered on the slot tagged `CQZ`. */
  adif?: string
  /** The rules file's own word for this slot, the on-air label that introduces it (`NAME` in
   *  "NAME ALEX"), when it declares one. A box shows it in place of the words the strip derives
   *  (`receivedCaption`). Absent for a positional slot, which is every slot shipped today. */
  label?: string
}

/** One copied exchange value. */
export interface ContestFieldValue {
  key: string
  raw: string
  domain?: string
}

/** One block of the multiplier display. */
export interface ContestBoard {
  /** Stable id — one id, one block. */
  id: string
  /** The received slot this board is over. */
  slot: string
  /** The domain supplying the cell universe, when the slot has one. */
  domain?: string
  /** 'perLog' | 'perBand' | 'perMode' | 'perBandMode'. */
  scope: string
  /** The distinct values worked, sorted. */
  worked: string[]
  /** ⭐ The distinct values the CLUB has worked, sorted — every position's contacts, this laptop's
   *  included (the host's club log, or what the host sent a position). The board lights each and
   *  marks this laptop's own (`worked`) apart. Absent without club sync, from a host older than the
   *  list, and on Remote, which is sent nothing new: the board is then this laptop's own. */
  club?: string[]
}

/** The per-session upload control: what the end-of-contest merge queues, and where.
 *
 *  Session state, not a setting. The answer to "how do I stop the QSO party going to
 *  my general logbook?" is a property of the run, and it ends with the run instead of
 *  being a global the operator has to remember to change back. */
export interface FdUploadControl {
  /** The switch. False on every new session. */
  enabled: boolean
  /** Destination logbooks, by connector id. */
  destinations: string[]
  /** Every connector id the merge understands — the picker's options, from the one
   *  place the backend builds the mask. */
  available: string[]
  /** ⚠️ The limitation this control does NOT close: ClubLog's catch-up sweep re-queues
   *  every logged QSO it never accepted the next time a ClubLog password is saved,
   *  regardless of this switch. Show it beside the switch — an operator who reads
   *  "upload: off" and gets a ClubLog upload anyway has been misled by us. */
  hint: string
}

/** What one merge into the general logbook did (§3.2).
 *
 *  The merge is IDEMPOTENT — a row already in the logbook is skipped, not duplicated —
 *  so a second press is a real no-op, and this is what lets the operator SEE that
 *  instead of wondering whether the button worked. */
export interface FdMergeReport {
  /** Rows written to the general logbook by this run. */
  added: number
  /** Rows already there. On a second press of the same merge, all of them. */
  already: number
  /** Rows with no stable identity, refused rather than duplicated. Reported so a count
   *  that does not add up is visible instead of silent. */
  refused: number
  /** Whether those rows were also QUEUED for upload — this session's own control,
   *  off unless the operator turned it on. */
  queued: boolean
}

/** One club band-board row (host-computed, pushed to every position). */
export interface FdClubBoardRow {
  /** Stable identity — the row key, never shown to an operator. */
  posid: string
  /** Friendly label ("CW tent"). EMPTY when the position has not been named. */
  posName: string
  band: string
  mode: string
  operator: string
  /** Merged rows from this position (raw). */
  qsos: number
  /** Merged rows in the trailing 60 min. */
  rate: number
  /** Seconds since the host last heard from it — stale-mark past 15 s
   *  (readings are never silently stale). */
  lastSeenSecs: number
  /** That position's clock minus the host's, in ms, as it measured it over the club link
   *  and reported it to the host. Filled on the HOST's board only (the board's Clock column);
   *  absent on a position's, for a position that has not measured one, and from a station
   *  older than the field. Shown, never applied. */
  clockMs?: number | null
  /** Where this position's link stands, as the HOST's own screen says it
   *  (`fdevent::PositionLink`): `host` is the host's own position. On the host's board only:
   *  absent on a position's, and Remote's copy leaves it out. */
  link?: 'host' | 'connected' | 'reconnecting' | 'lost' | 'removed'
  /** Seconds since the host last heard this position on its own socket, beside `link`; absent
   *  when this run of the host has not heard it (a position from before a restart). */
  heardSecs?: number
}

/** This laptop's club link (`ClubLinkDto`): where its join stands and, on the host, its hosting
 *  line. Shown in Settings' club section and on the Contest screen whatever the Field Day mode
 *  switch says (the words are `features/clubLink.ts`). This laptop's screen only: Remote's
 *  snapshot leaves it out. */
export interface ClubLink {
  role: 'host' | 'position'
  /** The address this laptop's position joins, with the port it uses. */
  addr: string
  state: 'looking' | 'joined' | 'turnedAway' | 'unreachable' | 'lost'
  /** Why the last attempt did not reach the host, in 'unreachable' and in 'lost' once one has. */
  why?: 'badAddress' | 'refused' | 'noAnswer'
  /** The host's own words, in 'turnedAway'. */
  told?: string
  /** When the link went down (unix seconds), in 'lost'; 0 otherwise. */
  downSinceUnix: number
  event: string
  hostCall: string
  /** This laptop's position, by the name the host's board shows it under. */
  position: string
  clubCode: string
  hosting?: ClubHosting
  /** A position's link to its host in the host board's words, once it has been in the event at
   *  this address; absent before then and while turned away (the state and the host's words say
   *  why), and on the host. */
  status?: 'connected' | 'reconnecting' | 'lost'
  /** Seconds since this laptop last heard its host, beside `status`. */
  heardSecs?: number
  /** How many of this laptop's contacts the club's log does not take because they were logged on
   *  another call than the club's: each stays in this laptop's own log, never sent, and the club
   *  chip does not count it. Absent when there are none. */
  otherCall?: number
  /** In a Field Day club this laptop is set to another class or section than the host: the club's
   *  and this laptop's ("3O WI", "1H WI"), and how many contacts here were sent with another than
   *  the club's. Absent when they agree, and with a host too old to say its own. */
  otherExchange?: { club: string; mine: string; logged: number }
}

/** The host's line: whether the club is open, where a position joins it, and who is in. */
export interface ClubHosting {
  up: boolean
  port: number
  /** Each of this laptop's network addresses with the port, and the adapter it is on. */
  addrs: { addr: string; adapter: string }[]
  /** Other positions connected now (this laptop's own is left out): the host board's rows that
   *  read Connected. */
  connected: number
  failed?: 'start' | 'portInUse' | 'port'
  detail?: string
  /** Why this laptop's disk does not take the club's contacts now, in the system's words; absent
   *  while it does. */
  unsaved?: string
  /** It took them again within the last minute. */
  savedAgain?: boolean
}

/** Where Nexus's club sync rules stand in Windows Firewall on this laptop
 *  (`tempo_net::fdfirewall::Status`, `club_firewall_status`); the words are
 *  `features/clubFirewall.ts`. */
export interface ClubFirewall {
  /** `off`: the firewall is off for Private and Public networks, so there is nothing to allow.
   *  `missing`: none of Nexus's rules is there. `stale`: some are, not as a press would make them
   *  now (another port, another copy of Nexus). `inPlace`: all three are. */
  state: 'off' | 'missing' | 'stale' | 'inPlace'
  /** A rule of Nexus's is there, so there is something to remove. */
  ours: boolean
  /** Windows' own rule blocks Nexus on that kind of network, and a block wins over every allow. */
  blockedPrivate: boolean
  blockedPublic: boolean
  /** The firewall blocks every incoming connection on that kind of network. */
  blocksAllPrivate: boolean
  blocksAllPublic: boolean
  /** The ports Nexus's rules are for: the Host port, Find club events', the scoreboard's. */
  hostPort: number
  searchPort: number
  boardPort: number
}

/** What a press of Allow Nexus through Windows Firewall, or of its Remove, did: whether the
 *  command ran and exited 0, and the firewall read back afterwards (`null` when unreadable). */
export interface ClubFirewallPress {
  ran: boolean
  status: ClubFirewall | null
}

/** The club block on FieldDayStatus: sync honesty + the down-flowed club state. */
export interface FdClubStatus {
  /** 'disabled' | 'offline' | 'behind' | 'synced' — derived from (link, queue),
   *  so the chip can never disagree with the queue. */
  syncState: string
  /** Own contacts the host has not acked yet. */
  queued: number
  /** Unix seconds the link went down (0 unless offline). */
  offlineSinceUnix: number
  /** True when this instance is the host. */
  hosting: boolean
  event: string
  hostCall: string
  /** Club counters: claimed score, raw merged QSOs, distinct sections. */
  score: number
  qsos: number
  sections: number
  /** This PC's clock minus the host's, whole seconds — measured over the club link (the
   *  welcome's coarse value until the first round trip, or from an older host). The club
   *  line says it from 2 s and warns past 30 s; never adjusted. */
  skewSecs: number
  /** The last host error line, verbatim (version refusal etc.). */
  lastError?: string | null
  /** Club dupe keys [call, band, modeClass] NOT already in the own log —
   *  the entry-field warning checks own ∪ these. */
  dupes: [string, string, string][]
  /** ⭐ The club keys under the running ruleset's OWN rule — what the strip should
   *  actually compare against. `dupes` above is the legacy `(call, band, mode class)`
   *  projection of the same contacts, which is the right key for Field Day and the
   *  wrong one for the other fifteen rulesets.
   *
   *  Club-only like `dupes`, each list dropping what the own log already carries — but
   *  each under ITS OWN key, so the two are not row-for-row equal outside Field Day.
   *  Absent on a build older than the field. */
  dkeys?: string[][]
  board: FdClubBoardRow[]
  /** The HOST's alone, from the moment its board is as big as one club line carries: how
   *  many positions it has, and how many of them each position's board shows (`shown`
   *  below `positions` = already cut to the ones heard from most recently). */
  boardFull?: { positions: number; shown: number }
  /** The HOST's alone: laptops it turned away, and the sentence each was sent. `handle` only on
   *  an entry for a laptop turned away because another laptop holds its position: the number
   *  the host's Give button sends back (`fdClubGivePosition`), never a key. `clubCode` is the
   *  code that laptop's own screen shows (absent for a JOIN with no key): the one thing on the
   *  entry the laptop cannot choose. Neither reaches Remote. */
  refused?: { posName: string; call: string; reason: string; handle?: number; clubCode?: string }[]
  /** The HOST's alone, for the rest of the event: how many contacts it kept out of the club's
   *  log, and the newest of them (at most 16), each with the position that sent it (its name
   *  and call) and the sentence saying why. Each stays in that position's own log. */
  keptOut?: { total: number; latest: { posName: string; call: string; reason: string }[] }
  /** The HOST's alone: each position whose newest contact sent another county (or state,
   *  province or section) than the club sends, named as its line on the board names it (its
   *  name, else who is at it), with what it sent and what the club sends; in a Field Day club,
   *  each position whose class or section differs, as it reports them. A warning: its
   *  contacts are still taken. Absent when there is none, and never on Remote. */
  otherLocation?: { posName: string; operator: string; sent: string; club: string }[]
  /** This laptop's own club code, for its club line: what the host compares with the code on
   *  its turned-away list before it gives this laptop a position. Absent with no club key, and
   *  never on Remote. */
  clubCode?: string
}

/** The club log, as the host's own screen lists it (`fdClubLogNewest`, Rust `FdClubLogDto`): how
 *  many contacts the club holds, and the newest of them, newest first. A joined laptop answers the
 *  same list, as the host sent it over club sync. Nothing of it rides the snapshot, so Remote is sent
 *  none of it. */
export interface FdClubLog {
  /** Every contact in the club's log, duplicates included: the count the club line says. */
  total: number
  /** The newest of them, at most a hundred, newest first. */
  rows: FdClubLogRow[]
}

/** One contact of the club log: the contest log table's columns, read as `FieldDayQso`'s are,
 *  and the position that logged it. */
export interface FdClubLogRow {
  call: string
  class: string
  section: string
  /** One value per received slot of the club's contest, in `FieldDayStatus.receives` order;
   *  absent for Field Day, whose two ride `class` and `section`. */
  rcvd?: string[]
  band: string
  /** Scoring class: 'DIG' | 'CW' | 'PH'. */
  mode: string
  submode: string
  whenUnix: number
  /** The position that logged it, by id: the key of its line on the host's board, never shown. */
  posid: string
  /** Its seq at that position: `(posid, seq)` is the row's identity in the club's log. Never shown. */
  seq: number
  /** …and by the name the host's board shows it under; empty for a position with none. */
  posName: string
  /** A later contact of a key the club already holds, by the earliest-wins dedupe the club's files
   *  are written by. Absent means false. */
  dupe?: boolean
}

/** One club event heard on the LAN (the "Find club events" scan). */
export interface FdEventBeacon {
  event: string
  call: string
  /** ip:port, ready for the join-address field. */
  host: string
}

/** Result of the release-feed update check (Phase 1: notify + open the download page). */
export interface UpdateInfo {
  /** The running build's version. */
  current: string
  /** The newest version on offer (a beta only where the notice offers betas), or null if it
   *  couldn't be read. */
  latest: string | null
  /** True only when `latest` is strictly newer than `current`. */
  updateAvailable: boolean
  /** The page `latest` is on (GitHub Releases). */
  downloadUrl: string
}

/** One keyboard-mode F-key macro as the operator saved it (Rust `KeyboardMacro`) — RTTY's
 *  sets and PSK's alike; the modes differ in their built-ins and their on-air conventions,
 *  never in what a saved key IS. */
export interface KeyboardMacro {
  key: string
  label: string
  text: string
}

/** One keyboard-mode macro set's saved overrides (Rust `KeyboardMacroProfile`). */
export interface KeyboardMacroProfile {
  name: string
  macros: KeyboardMacro[]
}

/** Persistent operator + radio settings. */
/** The eight settings a contest weekend changes, as they were before it changed them (Rust
 *  `ContestBefore`). Each field is the Settings field of the same name. */
export interface ContestBefore {
  mycall: string
  fdOperator: string
  fdPositionName: string
  contestCategoryOperator: string
  contestEntryClass: string
  contestCategoryPower: string
  /** Blank in a note an earlier build wrote: the band category's own "not declared". */
  contestCategoryBand: string
  unassistedMode: boolean
}

/** Which FT8 decoder runs the full pass (`Settings.ft8Decoder`). */
export type Ft8DecoderStyle = 'jtdx' | 'standard'
/** The JTDX-style decoder's presets (`Settings.jtdxPreset`). */
export type JtdxPreset = 'easy' | 'keen' | 'ludicrous' | 'custom'
/** The JTDX-style decoder's knobs (`Settings.jtdxCustom`; the engine's `JtdxCustom`). */
export interface JtdxKnobs {
  /** Decoding cycles 1..3. */
  cycles: number
  /** FT8 sensitivity 1..3: minimum, low thresholds, low thresholds + sub-pass. */
  sensitivity: number
  /** QSO RX-frequency sensitivity 1..3. */
  rxFreqSensitivity: number
  /** Threads: 0 = automatic, 1..12. */
  threads: number
  /** The band-wide DX-call search. */
  wideDxSearch: boolean
  /** Candidate thinning, percent (100 keeps every candidate). */
  candThin: number
  /** JTDX's SWL mode. */
  swl: boolean
}

/** The JTDX-style decoder's full pass took longer than `budgetMs`: the preset steps down to `to`, or
 *  `to` is null and it stays on `from` (the pass was only late for a reply, or `from` was Easy, the
 *  floor). */
export interface Ft8StepDown {
  seq: number
  chosen: JtdxPreset
  from: JtdxPreset
  to: JtdxPreset | null
  decodeMs: number
  budgetMs: number
}

/** How much room the typical full decode pass leaves against its budget (engine `DecodeHeadroom`):
 *  up to 45 % of the budget, up to 75 %, up to 100 %, past it. */
export type DecodeHeadroom = 'roomToSpare' | 'comfortable' | 'tight' | 'runningLate'

/** What the current FT mode's full decode pass costs this computer (engine `DecodeLoad`), for the
 *  readout in Settings ▸ Digital ▸ Decoder. Measured and shown, never acted on. */
export interface DecodeLoad {
  tier: Tier
  /** The JTDX-style preset the last pass ran; absent for the standard decoder. */
  preset?: JtdxPreset
  /** The decoder had stepped that preset down from the one chosen. */
  steppedDown?: boolean
  /** Decoder threads the last pass ran on, and the computer's logical cores. */
  threads: number
  cores: number
  /** The typical pass (median of the last few) and the last one, ms. */
  medianMs: number
  lastMs: number
  /** The budget and the headroom against it: FT8 only (FT4 and FT2 show the time alone). */
  budgetMs?: number
  passes: number
  headroom?: DecodeHeadroom
  /** Passes over budget and periods dropped since this mode began. */
  lateCount: number
  droppedCount: number
  /** A period was dropped in the last ten minutes. */
  droppedRecently?: boolean
  /** FT2 on Decode depth Deep keeps running past the end of its period on this computer. */
  deepLate?: boolean
}

export interface Settings {
  mycall: string
  mygrid: string
  /** Operator first name — the CW {NAME} macro + logging. */
  opName: string
  /** Operator US state/province — the CW {MYSTATE} macro (ragchew QTH exchange). */
  opState: string
  /** LEGACY single DX-cluster node (host:port) — kept for back-compat; `clusterHosts` is
   * the live source of truth (the backend seeds the list from this on upgrade). */
  clusterHost: string
  /** DX-cluster nodes (host:port) — the SSB/phone aggregator. We connect to ALL of them
   * and union their human spots; RBN CW/digital connect automatically. */
  clusterHosts: string[]
  /** SSID appended to your callsign at cluster login ("2" -> W9XYZ-2), so a second Nexus
   * (or another cluster client) on the same call does not knock this one off. 1-99, digits
   * only; empty = log in with the bare call. */
  clusterSsid?: string
  /** Let Nexus choose the human DX-cluster nodes (true: two kept connected from the list built
   * into the release, moving off one that stops working), or connect to exactly `clusterHosts`
   * (false: never switched). New installs and installs still on a shipped list start true. */
  clusterNodesAuto?: boolean
  /** Connect to APRS-IS and plot internet-reported stations beside the ones your antenna hears.
   * Independent of the APRS RF decoder's arm state: the feed costs no RF resource and can key
   * nothing, and internet stations arriving while the RF side stays silent is the diagnostic
   * that proves a radio-chain fault. */
  aprsIsEnabled?: boolean
  /** APRS-IS server hostname (a regional Tier 2 rotate, or `rotate.aprs2.net`). */
  aprsIsHost?: string
  /** APRS-IS port. 14580 is the user-defined filter port clients and iGates should use. */
  aprsIsPort?: number
  /** Radius (km) around your station for the server-side range filter. 0 = no range limit. */
  aprsIsRadiusKm?: number
  /** Watched callsigns passed regardless of distance (the APRS-IS budlist). */
  aprsIsWatchCalls?: string[]
  /** Include weather stations and positionless weather reports. */
  aprsIsWeather?: boolean
  /** Include objects and items (repeaters, NWS alerts, event markers). */
  aprsIsObjects?: boolean
  /** Include APRS text messages. Display only — Nexus does not reply to an internet message. */
  aprsIsMessages?: boolean
  /** Run as a receive-only iGate: contribute packets THIS station heard on the air to APRS-IS.
   * Publishes under your callsign, so it is a separate opt-in from the feed itself. */
  aprsIsUplink?: boolean
  /** Minutes a heard APRS station stays on the map after its last packet (default 60). Stations
   * fade after a third of this. Shorter windows make slow fixed stations blink off between their
   * own beacons — the bug the per-station store exists to fix. */
  aprsStationTtlMin?: number
  /** The regional 2 m FM APRS channel (MHz), or null to FOLLOW MY GRID — `aprsBeacon.ts`
   * resolves null to a real channel on every read, so the operator never meets an empty box.
   * The `| null` matters: `Option<f64>` serialises as null and `set_settings` deserialises
   * `Settings` directly. */
  aprsChannelMhz?: number | null
  /** Beacon symbol code — the character picking the icon within the table below ('>' = Car). */
  aprsSymbolCode?: string
  /** Beacon symbol table: '/' (primary) or '\\' (alternate — digipeater `\#`, iGate `\&`). */
  aprsSymbolTable?: string
  /** The free-text beacon comment. Goes ON THE AIR; APRS caps it at 43 characters. */
  aprsComment?: string
  /** The digipeater path, e.g. ['WIDE1-1','WIDE2-1']. Empty is a real value: direct, no hops. */
  aprsPath?: string[]
  /** Doppler correction on the APRS cockpit's ISS channel (default on; no other channel is
   * corrected). */
  aprsIssDoppler?: boolean
  /** The SSID every APRS frame we originate carries (-9 mobile, -10 iGate, -7 HT …), or
   * null/undefined to FOLLOW MY CALLSIGN — whatever `mycall` already spells out. Applied in
   * Rust only; the UI never sends a source address. */
  aprsSsid?: number | null
  /** Companion-mode UDP listen address (WSJT-X/JTDX). */
  companionAddr: string
  /** CW keyer backend: 'cat' | 'serial' | 'winkeyer' | 'soundcard'. Persisted (Rust `cwKeyer`);
   * the CW cockpit also edits it live. Optional here as older saved settings may omit it. */
  cwKeyer?: string
  /** CW sidetone/tone pitch (Hz) — the soundcard keyer tone + the CW scope marker. */
  cwPitchHz: number
  /** Command the rig's REVERSE CW mode (Hamlib `CWR`) instead of plain `CW`, on EVERY band.
   * Off by default; a preference, not a band rule (operator 2026-09-11). Only the rig-shaped
   * keyers consult it — the soundcard keyer never enters the rig's CW mode. It deliberately
   * carries no band term: `CW`/`CWR` name no sideband (Yaesu's CW-L is the LSB side, but a
   * factory-default Icom's CW-R is the UPPER side), so no band rule in these words is right
   * for both brands. Optional here as older saved settings omit it. */
  cwReverse?: boolean
  /** CW speed match: an answer to a station keys at the decoder's measured speed for it, held to
   *  the min/max below; a CQ keys at the operator's own speed. OFF by default; the contest strip's
   *  switch saves it alone (`setCwSpeedMatch`), Settings ▸ CW with the form. */
  cwSpeedMatch?: boolean
  /** The slowest / fastest speed (WPM) CW speed match keys an answer at. */
  cwSpeedMatchMin?: number
  cwSpeedMatchMax?: number
  /** Serial port for the K1EL WinKeyer (when the CW keyer backend is WinKeyer). */
  winkeyerPort: string
  /** Serial port for the DTR/RTS CW keyline (when cwKeyer === 'serial') — a SEPARATE port
   * from CAT, into the rig's KEY jack. */
  cwKeyPort?: string
  /** Which line the serial keyline toggles: 'dtr' (default, CW convention) or 'rts'. */
  cwKeyLine?: string
  /** RTTY keying backend: 'afsk' (default — soundcard tones, rig in LSB) or 'fsk'
   * (true FSK serial keyline, rig in RTTY mode — unlocks its narrow filters). */
  rttyBackend?: string
  /** Which control line carries the FSK data bits: 'dtr' (default) or 'rts'.
   * PTT rides its OWN path (CAT or the PTT serial line) — never this line. */
  rttyFskLine?: string
  /** Serial port for the FSK keying line (on a two-port Yaesu such as the FT-991A or FTDX10, the
   * Standard COM port; the Enhanced one is CAT). Empty = the CAT serial port. */
  rttyFskPort?: string
  /** RTTY baud rate — true 45.45 by default (never 45); 50 and 75 are the other rates offered. */
  rttyBaud?: number
  /** RTTY mark/space shift in Hz (170 = the HF standard). TX + RX demod both. */
  rttyShiftHz?: number
  /** The saved RTTY tone pair's LOWER tone (Hz; 2125 = 2125/2295). Where the decoder and the
   * AFSK transmitter sit until a waterfall net; a change re-homes both onto it. */
  rttyLowToneHz?: number
  /** Reverse the mark/space sense (TX tones + RX demod) — for copying an
   * upside-down station. The sideband is `rttyAfskSideband`'s job. */
  rttyReverse?: boolean
  /** The sideband AFSK RTTY runs on: 'lsb' (the convention, default) or 'usb'.
   * USB commands the upper DATA submode and swaps the tones itself, so mark
   * stays high on RF. FSK ignores it. 'rtty' is a FlexRadio's own RTTY mode on
   * the same tones, behind Nexus's own Flex client only; LSB on any other radio. */
  rttyAfskSideband?: string
  band: string
  dialMhz: number
  sideband: string
  /** Phone sub-mode: 'ssb' (sideband by band) or 'fm' (FM voice + repeater shift/CTCSS). */
  phoneMode: string
  /** FM repeater shift: 'simplex' | 'plus' | 'minus'. */
  rptrShift: string
  /** FM CTCSS (PL) tone in Hz; 0 = off. */
  ctcssToneHz: number
  /** Q65 T/R period in seconds: 15 | 30 | 60 | 120 | 300. Only used at the Q65
   * tier. The period sets both the slot clock and the decode frame length. */
  q65PeriodS: number
  /** Q65 submode 0..4 for A..E (tone spacing). Wider tolerates more Doppler
   * spread at the cost of sensitivity. */
  q65Submode: number
  /** FST4 / FST4W T/R period in seconds: 15|30|60|120|300|900|1800. Shared by
   * both tiers — one decoder, one slot clock. */
  fst4PeriodS: number
  /** MSK144 T/R period in seconds: 5|10|15|30. 15 is the 6 m workhorse. */
  msk144PeriodS: number
  /** Percentage of BEACON intervals to transmit on (WSPR / FST4W), 0..100.
   * Defaults to 0 — beaconing is off until the operator asks for it, because it
   * keys the radio unattended. */
  beaconTxPercent: number
  /** Beacon transmit power in dBm. ⚠️ Published to a public propagation database,
   * so it has to be the real figure; the beacon refuses to transmit until set.
   * 23 = 200 mW, 30 = 1 W, 37 = 5 W, 43 = 20 W. */
  beaconPowerDbm: number
  /** FST4W Round Robin slot, 1-based; 0 = use the transmit-percentage scheduler. */
  beaconRrSlot: number
  /** How many Round Robin slots are in the rotation. Ignored when slot is 0. */
  beaconRrSlots: number
  /** JT65 submode 0/1/2 for A/B/C (tone spacing 1x/2x/4x). */
  jt65Submode: number
  /** WSJT-X's "Enable VHF and submode features", off at first: JT65 and Q65 decoded the moonbounce way. Receive only.
   *  Absent from a station of an earlier version. */
  vhfFeatures?: boolean
  /** WSJT-X's "Decode after EME delay", off at first: Q65 found up to 5.5 s late, JT65 and Q65-30 decoded a little
   *  later. Receive only. Absent from a station of an earlier version. */
  emeDelay?: boolean
  /** JS8 TRANSMIT speed as an index: 0 Slow (30 s) | 1 Normal (15 s) | 2 Fast (10 s) |
   * 3 Turbo / JS8 40 (6 s) | 4 Ultra / JS8 60 (4 s). Receive decodes every speed in
   * `js8RxSpeeds` regardless. */
  js8Speed: number
  /** Bitmask of speeds the receiver decodes: Slow 1 · Normal 2 · Fast 4 · Turbo 8 · Ultra 16.
   * Default 31 (all five — JS8Call 3.0's SubModeMultiDecode). */
  js8RxSpeeds: number
  /** The operator's own JS8 frequency list (JS8Call's working frequencies with descriptions);
   *  null/absent = JS8Call 3.0.3's own table. */
  js8Frequencies?: Js8Freq[] | null
  /** JS8Call's "Monitor returns to last used frequency": entering JS8 tunes back to the dial last
   *  used there. Off by default. */
  js8ReturnToLastDial?: boolean
  /** The dial last used on JS8 (MHz; 0 = none). Engine-owned: a form save keeps the live one. */
  js8LastDialMhz?: number
  /** JS8Call's decode filter. Engine-owned (the cockpit's waterfall controls write it). */
  js8Filter?: Js8Filter
  /** The passband centre "QSY to centre" moves the TX offset to (Hz). Engine-owned. */
  js8QsyCenterHz?: number
  /** JS8Call's "Automatically switch bands / frequencies at specific times of day". Off by
   *  default; on, the rig's frequency changes by itself with nobody at the radio. */
  js8BandHop?: boolean
  /** JS8Call's Frequency Schedule. */
  js8Schedule?: Js8Hop[]
  /** Heartbeat repeat interval in minutes; 0 = on demand. HB on/off itself is
   * session-only and is NOT here — the app can never launch beaconing. */
  js8HbIntervalMin: number
  /** CQ repeat interval in minutes; 0 = on demand, which leaves the cockpit's CQ button
   * the one-shot it has always been. Whether the repeat is ON is session-only and is NOT
   * here — the app can never launch calling CQ. */
  js8CqIntervalMin: number
  /** Answer heard heartbeats with HEARTBEAT SNR (JS8Call default off). The persisted
   * second act of the two-act rule; the session TX latch is the first. */
  js8HbAck: boolean
  /** Autoreply to directed queries addressed to me / @ALLCALL / a joined group
   * (JS8Call default on). Second act of the two-act rule. */
  js8Autoreply: boolean
  /** JS8Call's AutoreplyConfirmation (default on): every automatic reply waits in the cockpit for
   * the operator's Yes and is not sent after 89 s without one. Off, replies go by themselves. */
  js8AutoreplyConfirmation: boolean
  /** JS8Call's "Only autoreply to these callsigns" (empty = everyone): anyone else is acted on in
   * no way. Matched by the call as heard or its base call. */
  js8AutoreplyAllow: string[]
  /** JS8Call's "Never autoreply to these callsigns": a station on it is acted on in no way. */
  js8AutoreplyDeny: string[]
  /** JS8Call's "Never acknowledge heartbeats from these callsigns". */
  js8HbAckDeny: string[]
  /** Relay `>` traffic for other stations (third-party traffic; JS8Call default on). */
  js8Relay: boolean
  /** JS8Call's idle watchdog in minutes (default 60, floor 5, 0 = off): HB/autoreply/
   * relay switch OFF after this long without an operator act. */
  js8IdleWatchdogMin: number
  /** JS8Call's callsign aging in minutes (0 = off, the default; JS8Call's field runs 0-1440): a
   * station not heard for this long leaves the Stations list, unless it is selected or has an
   * unread message for me, and HEARING? replies. */
  js8CallsignAgingMin: number
  /** JS8Call's band-activity aging in minutes (2, the default; 0 = off; JS8Call's field runs
   * 0-1440): a Band activity row whose newest decode is this old leaves the pane, unless RX is on
   * its offset. Display only. */
  js8ActivityAgingMin: number
  /** JS8Call's CQ message (default `CQ CQ CQ <MYGRID4>`): what the CQ button and the CQ repeat
   * send, its macros replaced. Empty sends `CQ CQ CQ` and the square, as JS8Call does. */
  js8CqText: string
  /** JS8Call's reply message (default `HW CPY?`): REPLY sends it to the call in the To box. */
  js8ReplyText: string
  /** JS8Call's saved messages (default the one `TNX 73 GL`): the dock's Saved menu, in order. */
  js8SavedMessages: string[]
  /** JS8Call's "Immediately transmit CQ, Reply, Info, Saved, and Directed messages from the menu"
   * (default on). Off, those buttons and a station row's asks only fill the compose box. */
  js8SendAtOnce: boolean
  /** JS8Call 3.0's pills for calls and commands in the compose box (default on). */
  js8Pills: boolean
  /** JS8Call's word suggestions from the JSC dictionary in the compose box (default on). */
  js8WordSuggestions: boolean
  /** Free text answered to INFO?. */
  js8Info: string
  /** Free text answered to STATUS?; empty = JS8Call's `IDLE <min> VERSION …`. */
  js8Status: string
  /** Joined @GROUP names the station answers directed traffic for. */
  js8Groups: string[]
  /** JS8Call's "Enable Heartbeat Networking" (default off): the HB button shows only with it on,
   * and no heartbeat or heartbeat acknowledgement goes out without it. */
  js8HbNetworking: boolean
  /** JS8Call's "Allow heartbeat transmissions outside of heartbeat sub-channel (500Hz - 1000Hz)"
   * (default off): heartbeats and their acknowledgements key on the TX offset. */
  js8HbAnywhere: boolean
  /** JS8Call's QSO pause (default ON): while the To box holds a call the HB repeat pauses, no
   * heartbeat is acknowledged and the repeating CQ stops. */
  js8HbQsoPause: boolean
  /** JS8Call 3.0's "Suppress ACK to stations that send heartbeats at less than 55 minute
   * intervals" (default off). */
  js8HbAckRateLimit: boolean
  /** JS8Call's "Do not participate in the @ALLCALL group" (default off). */
  js8AvoidAllcall: boolean
  /** JS8Call's "Hold PTT between frames" (off by default): the radio stays keyed from the end of
   * one frame of a message to the key of its next, while frames of it remain. */
  js8HoldPtt: boolean
  /** JS8Call's "Allow Tx frequency changes while transmitting", for the TX offset (off by
   * default): off, the offset cannot be moved while a message is queued or going out; on, a move
   * applies from the next frame. */
  js8TxOffsetWhileSending: boolean
  /** JS8Call's "Tx delay" in ms (0.2 s by default, 0.1 to 0.5 s): a JS8 frame keys this long before
   * its period, its first tone still at the period's start delay. */
  js8TxDelayMs: number
  /** JS8Call's "spot @APRSIS messages to APRS-IS" (default off; JS8Call ships it on): a heard
   * @APRSIS GRID becomes an APRS-IS position and an @APRSIS CMD a raw packet, under this callsign.
   * Needs PSK Reporter on. */
  js8SpotAprs: boolean
  /** JS8Call 3.0's inbound APRS-IS relay (default OFF): an APRS message for a heard station is
   * keyed as `@APRSIS MSG TO:<call> <text> DE <sender>` with nobody at the radio. */
  js8AprsRelay: boolean
  /** JS8Call's "never spot these callsigns": sent to no network, and relayed no APRS message. */
  js8SpotNever: string[]
  /** JS8Call 3.0's "Hide messages from these callsigns in the RX pane" (empty by default): matched by
   *  the call as heard or its base call; such a station is marked ✕ in the call list. Display only. */
  js8RxBlocklist: string[]
  /** JS8Call's primary highlight words or callsigns (empty by default): Band activity rows holding
   *  one, and the call list rows of those calls. Display only. */
  js8HighlightPrimary: string[]
  /** The same with the secondary highlight; the primary wins a row both name. */
  js8HighlightSecondary: string[]
  /** JS8Call's end-of-transmission mark (♢ by default), after a message's last frame. */
  js8Eot: string
  /** JS8Call's missing-frame mark (…… by default). */
  js8Mfi: string
  /** The JS8 events that play a sound (JS8Call's notifications, all off by default): cq, hb, ack,
   *  directed, inbox, callNew, callOld. */
  js8Sounds: string[]
  /** JS8Call's "Reset the Band Activity, Call Activity, and RX history at startup" (off by
   *  default): the cockpit starts each run with its three lists empty. Display only. */
  js8ResetActivity: boolean
  /** JS8Call's colours and fonts for the RX pane, the two lists and the compose box (empty by
   *  default: every pane follows the theme). Colours by theme, then by element, each `#rrggbb`;
   *  fonts by pane. Read through features/js8PaneStyle, which checks every entry. */
  js8PaneStyle: {
    light: Record<string, string>
    dark: Record<string, string>
    fonts: Record<string, { family: string; sizePt: number }>
  }
  /** The WAV file each of those plays, by event (JS8Call's notification paths). None, the default,
   *  plays the built-in tone. Paths on this computer: the Remote page never has them. */
  js8SoundFiles?: Record<string, string>
  /** The output the JS8 sounds play on, by device name; empty or absent is the system default. A
   *  device the station transmits from is refused at every play (VOX safety). */
  js8SoundDevice?: string
  /** JS8Call's TCP API for programs on this computer: read-only, on 127.0.0.1 only. Off by
   * default, as in JS8Call. */
  js8ApiTcp?: boolean
  /** Its port (JS8Call's 2442). */
  js8ApiTcpPort?: number
  /** JS8Call's UDP API: datagrams to a program on this computer, read-only. Off by default. */
  js8ApiUdp?: boolean
  /** The port on 127.0.0.1 they go to (JS8Call's 2242). */
  js8ApiUdpPort?: number
  /** Answer requests a TCP program sends ("Accept TCP requests"). Off by default, as in JS8Call:
   * the program hears what the station sends and is answered nothing. */
  js8ApiTcpAccept?: boolean
  /** Answer requests a UDP program sends ("Accept UDP requests"). Off by default, as in JS8Call. */
  js8ApiUdpAccept?: boolean
  /** FM repeater offset override in Hz (0 = band convention). Set by the
   * Program section's tune-now for odd-split machines. */
  rptrOffsetOverrideHz?: number
  /** Receive frequency (MHz) of the memory or repeater the shift, offset and tone came from: they end
   * with its band. 0 = set by hand, and they stand on every band. */
  rptrMemoryMhz?: number
  /** The last repeaters left, the engine's own: a save from a screen does not change them. */
  rptrLeft?: unknown[]
  fdClass: string
  fdSection: string
  /** The current operator at the key (call/initials) — FD rotates ops, so this
   * differs from mycall. Pushed to N3FJP as the QSO operator; empty = use mycall. */
  fdOperator?: string
  /** Field Day master switch (persisted). Default false; ONLY the operator's toggle sets it
   * true (never date/default). Drives all Field Day visibility (nav item, FD-detail tab) and
   * the backend operating mode. */
  fdActive: boolean
  /** UNASSISTED MODE (persisted) — the operator's declaration that this contest entry uses no
   * QSO-finding assistance. One switch: while on, the backend suppresses the AI CW decoder,
   * DX cluster / RBN ingestion, and the PSK Reporter needs feed together, and journals each
   * change. It OVERRIDES rather than overwrites — aiCwEnabled / clusterEnabled / pskreporter
   * keep the operator's own values, so ending it restores their station exactly. Default false;
   * only the operator's toggle sets it. */
  unassistedMode?: boolean
  /** Super Check Partial in the contest strip. Default true: the list downloads the first time a
   *  contest starts. Unassisted mode overrides it. */
  scpEnabled?: boolean
  /** The once-a-day check for a newer Super Check Partial list. Default true. */
  scpAutoUpdate?: boolean
  /** Fill the contest strip's exchange from the imported call history. Default true. Unassisted
   *  mode overrides it. */
  callHistoryEnabled?: boolean
  /** Amateur license class: 'novice' | 'technician' | 'general' | 'advanced' | 'extra' | 'open' (no TX limits). */
  licenseClass: string
  /** Active operating mode ('digital' | 'phone' | 'cw') — set live via the section nav, but
   * declared here so the settings round-trip ({...form}) preserves it on Save. */
  operatingMode?: string
  /** Phone voice-keyer slots — declared so a settings Save round-trips them (don't wipe). */
  voiceMessages?: VoiceMessage[]
  /** ENTER SENDS MESSAGE on the voice keyer: the slots the operator mapped to ESM's steps, over
   * the built-in slot convention. Absent = the convention as it is. */
  voiceEsmRoles?: EsmRoleMap
  // --- rig control ---
  /** PTT keying method: CAT (rigctld) / serial RTS / serial DTR / VOX. */
  pttMethod: string
  /** Hamlib rig model number (0 = none / not selected). */
  rigModel: number
  /** Human-readable rig model name, paired with rigModel. */
  rigModelName: string
  /** Serial/COM port for rig control (e.g. "COM3" / "/dev/ttyUSB0"). */
  serialPort: string
  /** Dedicated serial/COM port for RTS/DTR PTT when it differs from the CAT port
   * (SO2R controllers key on their own COM port). Empty = key on `serialPort`. */
  pttSerialPort: string
  /** "My interface keys PTT on the CAT port's RTS line" — a fact only the operator can supply.
   *
   * A one-cable interface (Digirig class) keys RTS on the same port that carries CAT, so RTS
   * must be held low or the rig transmits from the moment the port opens. Nexus cannot detect
   * this: a stock Digirig enumerates with the same USB identity as an FTDX10, so no rule can
   * separate "cable that keys RTS" from "radio that needs its hardware handshake". Ticking this
   * lets Nexus drop the declared handshake to hold the line — which is why it defaults off. */
  catRtsKeysPtt: boolean
  /** Serial baud rate. */
  baud: number
  /** The ACTIVE radio's rated output in watts — the flat mirror of the per-radio
   *  `RadioProfilePatch.ratedWatts`, kept in step by the backend's `sync_flat_from_active`
   *  exactly as `baud` is. Full scale for the Phone cockpit's analog PO arc. */
  ratedWatts?: number
  /** The flat mirror of `RadioProfilePatch.ratedWattsTyped`: the operator typed `ratedWatts`. */
  ratedWattsTyped?: boolean
  /** Rig connection: "serial" (default), "network" (rigctld → rigAddr over TCP, e.g. a
   * FlexRadio via SmartSDR), "omnirig" (VE3NEA's Windows COM rig-control server drives the
   * radio; Nexus serves the rigctld protocol over it — Windows only), "icomlan" (the Icom
   * network connection), or "tci" (an SDR program's TCI server at tciHost:tciPort; the radio
   * stores TCI's own model, `TCI_RIG_MODEL` in tci.ts). */
  rigConn: string
  /** Network rig address host:port when rigConn === "network" (e.g. "192.168.1.50:4992"). */
  rigAddr: string
  /** Which OmniRig slot to drive when rigConn === "omnirig": 1 = RIG 1 (default), 2 = RIG 2. */
  omnirigSlot: number
  /** Let Nexus set the rig's mode (forces the DATA submode). Off by default —
   * Nexus obeys whatever mode the rig is already in (max compatibility). */
  /** TCP port that rigctld listens on / Tempo launches it with. */
  rigctldPort: number
  /** Native Icom CI-V: Nexus owns the CI-V serial port itself (real scope waveform +
   * instant dial tracking) instead of launching rigctld. Per-radio; default off. */
  icomNativeCat: boolean
  /** Which Icom DATA mode to select for digital (1|2|3). 1 = today's behaviour. */
  icomDataMode: number
  /** The radio's CI-V address where it was changed on the radio (#528), hex as typed (`94`,
   * `0x94`); '' = the model's own address (`parse_civ_addr` / `parseCivAddr`). */
  civAddr: string
  /** This radio's waterfall source where Nexus streams an Icom's own scope: 'auto' (the default,
   * the radio's scope) or 'audio' (the sound card's audio waterfall; the scope stream stops and
   * CI-V keeps serving CAT). Per radio (flat mirror of `RadioProfile.nativeScope`); absent = 'auto'. */
  nativeScope?: string
  /** "Transmit audio source (CAT PTT)" (#381): 'front' keys as every release has (`T 1`, the MIC
   * input on most radios), 'rear' keys the DATA input (`T 3`). Offered only for CAT PTT on a radio
   * whose Hamlib driver has mic/data PTT (`getPttMicDataRigModels`). Per radio; absent = 'front'. */
  txAudioSource?: string
  /** Command plain SSB (USB/LSB by band) instead of the DATA submode on the soundcard modes —
   * Digital, RTTY-AFSK and SSTV. Per radio. Off by default.
   *
   * ⚠️ Wiring-dependent and wrong for most rigs: on a normal setup plain SSB takes TX audio from
   * the MIC, so the radio transmits with no RF. Correct only when the audio reaches the mic path
   * (an interface wired into the mic jack). RTTY-FSK is unaffected. */
  /** Fold MODE into the worked-before (B4) and Dupe checks — WSJT-X's HighlightByMode,
   * default off: worked on 40m marks B4-on-band for 40m in every mode. */
  b4MatchMode?: boolean
  /** How far back the B4 marks look: '' all time, 'year' since January 1, 00:00 UTC of the year
   * running, 'YYYY-MM-DD' since that UTC day. Anything else reads as all time. */
  b4Since?: string
  dataModesPlainSsb: boolean
  /** Hold the FM DATA submode for as long as the SSTV receiver is running, rather than only
   * around a send. Per radio (flat mirror of the active radio). Off by default. */
  sstvHoldDataSubmode: boolean
  /** APRS in this radio's DATA-FM mode instead of plain FM (#393). Per radio, off by default;
   * obeyed only on a radio that has one (`APRS_DATA_FM_MODELS`). */
  aprsDataFm: boolean
  /** Log Station power instead of the radio's measured power: an amplifier Nexus can't read is
   * inline (#534). Per radio, off by default; logging only. */
  logStationPowerWithAmp: boolean
  /** Send the power set in Nexus again after a band or mode change, on a radio that brings its own
   * back (the FT-991/991A, #707). Per radio, off by default; an amplifier can be overdriven by it. */
  keepSetPower: boolean
  /** Phone's PTT feeds THIS computer's microphone to the radio (its transmit audio route), instead
   * of keying the radio's own microphone. Per radio (flat mirror of the active radio), off by
   * default; Phone only. */
  pcMic?: boolean
  /** The input device the computer's microphone is captured from; empty = none chosen (never the
   * system default). Per radio. */
  pcMicDevice?: string
  /** The computer microphone's gain in dB, -20 to +20. Per radio. */
  pcMicGainDb?: number
  /** Antenna rotator: rotctld daemon `host:port` (empty = no rotator). */
  /** Integrated rotator: Hamlib rotator model # (0 = none) + serial port +
   * baud — Nexus launches the bundled rotctld itself, like the rig. */
  rotatorModel?: number
  rotatorPort?: string
  rotatorBaud?: number
  /** Amplifier on this radio's amp port: '' = none, 'spe' = SPE Expert 1.3K/1.5K/2K-FA,
   * 'kpa' = Elecraft KPA500/KPA1500. The flat mirror of the ACTIVE radio's profile. */
  ampModel?: string
  ampPort?: string
  ampFollowBand?: boolean
  /** Amplifier TX delay in ms, 0 = off (flat mirror of the ACTIVE radio's). */
  ampTxDelayMs?: number
  /** ADVANCED: external rotctld host:port override (wins over the integrated
   * spawn). Empty + model 0 = no rotator. */
  rotatorHost: string
  /** Rotator pointing policy (see `tempo_core::rotator`). Park = the stow
   * position, Ready = where it waits for the next pass; both degrees. */
  rotParkAz?: number
  rotParkEl?: number
  rotReadyAz?: number
  rotReadyEl?: number
  /** What to do when a pass ends: "stop" (default — leave it where the pass
   * finished) | "park" | "ready". Anything else is read as "stop". */
  rotPostPass?: string
  /** Deadband (degrees, az and el separately). Below this a new target is not
   * commanded — without it the rotator hunts and the relays chatter. */
  rotTolAzDeg?: number
  rotTolElDeg?: number
  /** Mechanical trim (degrees) added to every command: the difference between
   * where the controller thinks it points and where the boom points. */
  rotCalAzDeg?: number
  rotCalElDeg?: number
  /** May the rotator run past 90° elevation (flip)? Off by default — plenty of
   * rotators physically cannot. */
  rotAllowFlip?: boolean
  /** SATELLITE DOPPLER — the operator's OFF switch. Absent/false = the
   * downlink is corrected during a pass, which is what arming one and holding
   * a transponder asks for. (Inverted on purpose: it replaced a satDoppler
   * opt-in that every pre-0.26 settings file carries as false whether or not
   * its operator ever saw the switch.) */
  satDopplerOff?: boolean
  /** Which VFO carries the UPLINK. A WRONG MAPPING TRANSMITS ON YOUR OWN
   * DOWNLINK, so it is explicit and defaults to "off" (no transmit-VFO
   * writes). Half the consent — satUplinkRadios is the other half.
   * READ-ONLY here: the pair is backend-owned live state written only by
   * `confirmSatUplink` (api.ts); a value sent through setSettings is
   * discarded, so a stale form can never re-point where the radio
   * transmits. */
  satVfoMap?: SatVfoMap
  /** The radio ids (RadioProfile.id) satVfoMap has been CONFIRMED for. The
   * satellite path routes, so the rig under the split is not always the one
   * the operator was looking at; the uplink is driven only on a radio in this
   * list. null = transient pre-migration state (the backend resolves it on
   * load; a live pre-0.26 grant is materialized into concrete ids there).
   * READ-ONLY like satVfoMap — write through `confirmSatUplink`, never
   * setSettings. */
  satUplinkRadios?: number[] | null
  /** Minimum correction (Hz) worth sending to the radio; below it the dial is
   * left alone. 0 = write every update. */
  satMinShiftHz?: number
  /** Minimum interval (ms) between corrections — the other half of the rate
   * limit. The radio is a serial device, not a socket. */
  satUpdateMs?: number
  /** Audible AOS/LOS tones for the ARMED pass track (satPassAlert.ts). An OFF
   * switch, inverted like satDopplerOff: absent/false = tones ON (the operator
   * asked for audible). Silences only the tones — the popups always fire. */
  satPassAlertSoundOff?: boolean
  /** Run the rigctld-compatible CAT broker so other apps share the radio. */
  catBroker: boolean
  /** TCP port the CAT broker listens on (Hamlib NET rigctl default 4532). */
  catBrokerPort: number
  /** Nexus as a TCI server for programs on this computer (127.0.0.1 and ::1 only). Off by default.
   *  The station's, not a radio's, and set at the station only, as are the four after it. */
  tciServer?: boolean
  /** The TCP port the TCI server listens on: 40001 unless moved. */
  tciServerPort?: number
  /** "Programs on TCI may transmit". Off by default; every Nexus transmit gate still applies. */
  tciServerTx?: boolean
  /** Programs' CW macros, keyed by Nexus in the CW section only, and only while tciServerTx is on.
   *  On by default. */
  tciServerCw?: boolean
  /** Programs' spots on the band map, and a click on a spot told back to them. On by default; a
   *  spot or a click never transmits. */
  tciServerSpots?: boolean
  /** Where the RF scope's picture comes from: `radio` (the radio's own panadapter, the default) or
   *  `sdrconnect` (an SDRplay receiver through SDRplay's SDRconnect). Any other word reads as
   *  `radio`. The station's, like the TCI server's. */
  scopeSource?: string
  /** The computer SDRconnect runs on (default 127.0.0.1). */
  sdrconnectHost?: string
  /** SDRconnect's WebSocket API port (default 5454). */
  sdrconnectPort?: number
  /** How the SDR's centre follows the rig's dial: `centre` (default) or `scroll`. */
  sdrconnectFollow?: string
  /** Listen on 127.0.0.1:`freedvLogPort` for the contacts FreeDV's own app logs, and put each
   *  in the log as a FreeDV contact (`tempo_app::freedv`). ON by default; receive only. */
  freedvLog?: boolean
  /** UDP port for FreeDV's logged contacts (2239; 2237 is Nexus's own telemetry). Since the port
   *  takes every program's logged contacts (`tempo_app::log_intake`), `freedvLog` /
   *  `freedvLogPort` are "Accept contacts other programs log". */
  freedvLogPort?: number
  /** "Accept from devices on my network": bind the contact port on every adapter and take
   *  contacts from private network addresses too. OFF by default. */
  logIntakeLan?: boolean
  /** The one network address allowed to send contacts while `logIntakeLan` is on; empty = any
   *  private address. */
  logIntakePeer?: string
  /** List the calls FreeDV hears (its callsign broadcast) in the Phone FreeDV pane. OFF by
   *  default: it joins FreeDV's group, so Windows may ask once about the network. */
  freedvHeard?: boolean
  /** Bring the operator's voice to RADEV2's level before it is sent. ON by default. */
  radev2MicLevel?: boolean
  /** UDP port of FreeDV's callsign broadcast (FreeDV's default 7177). */
  freedvHeardPort?: number
  /** The rig's serial HANDSHAKE as the operator DECLARES it (`cat_serial_handshake`):
   *  `auto` | `none` | `hardware` | `xonxoff`. `auto` (the default) is today's behaviour to the
   *  byte — Nexus infers it exactly as before. Anything else REPLACES that inference.
   *
   *  ⚠️ Part of the #145 fix, and opt-in for a reason: see `catPttLineState`. */
  catSerialHandshake?: string
  /** What the KEYING line (serial RTS/DTR PTT) is held at while idle (`cat_ptt_line_state`):
   *  `auto` | `untouched` | `low` | `high`. `auto` is the default and touches nothing.
   *
   *  ⚠️ #145 — A RIG THAT KEYS THE TRANSMITTER AT APP LAUNCH. Hamlib's `rig_open` refuses
   *  `<line>_state` on the line it is keying with, and THE REFUSAL IS SILENT: it returns
   *  `-RIG_ECONF`, rigctld does not exit, and it serves a rig it never opened — CAT that
   *  connects and does nothing. So a non-`auto` value can fix a keyed-at-launch rig on one
   *  backend and cost CAT entirely on another, and which it does cannot be determined from
   *  here (NEEDS-BENCH: no serial rig on the dev box, and CI cannot watch a pin). */
  catPttLineState?: string
  /** A FlexRadio's IP for the SmartSDR API (port 4992), for the native panadapter. Empty = off. */
  flexRadioIp: string
  /** Opt-in to the Flex native SmartSDR panadapter (unverified on hardware; off by default). */
  flexNativePan: boolean
  /** Read the FT-710's own spectrum over its internal USB-SPI bridge. Per radio. */
  yaesuRfScope: boolean
  flexNativeAudio: boolean
  /** Opt-in to Nexus's own Flex client as the radio's CAT (Beta; off by default). SmartSDR CAT
   *  stays the default and the fallback. */
  flexNativeCat?: boolean
  /** Let the Flex client send CW, Tune and ATU before a tester's bench has confirmed them (Beta;
   *  off by default). Means something only where the client serves the radio. */
  flexNativeUnbenched?: boolean
  /** The radio's own address for the Icom network connection (Beta): its "IP Address (LAN)". */
  icomLanHost?: string
  /** The network user the radio was set up with. Not secret; the password is in the OS keychain. */
  icomLanUser?: string
  /** The radio's control port (UDP), 50001 unless moved on the radio. */
  icomLanPort?: number
  /** The radio in use's TCI connection (the "TCI" Connection choice): the SDR program's server
   *  address (127.0.0.1 unless moved) and port (50001), which of its transceivers (from 0), its
   *  dialect ('auto' | 'expertsdr3' | 'thetis' | 'pihpsdr'), Nexus's audio over it, both ways (on
   *  by default), the SDR program's spectrum in Nexus's scope and Nexus's spots on its panadapter
   *  (both off). Per radio: see RadioProfile. */
  tciHost?: string
  tciPort?: number
  tciTrx?: number
  tciDialect?: string
  tciAudio?: boolean
  tciPan?: boolean
  tciSpots?: boolean
  /** Nexus's spots on a Flex radio's own panadapter, through Nexus's Flex client (off by default;
   *  a click there tunes nothing). Per radio. */
  flexSpots?: boolean
  /** Let a broker client (WSJT-X/N1MM) key PTT when Nexus is idle. OFF by
   * default — Nexus owns TX unless the operator opts in. */
  catBrokerPtt?: boolean
  // --- audio ---
  /** Input (RX) audio device name. "" = system default. */
  audioIn: string
  /** Output (TX) audio device name. "" = system default. */
  audioOut: string
  /** The USB model of the sound card each TX device was on when it was chosen (Linux), written by
   *  the station only. A form may name a device it just chose with "" to have the station read its
   *  card now; any other value it sends is ignored (`tx_card_models_after`, notify_sound.rs). */
  txCardModels?: Record<string, string>
  /** Microphone device for RECORDING voice-keyer messages. "" (default) = record from
   * audioIn (the shared input) — but on a digital setup that's the rig's RX codec, so a
   * voice message would capture the band, not the operator. Set to the real mic and each
   * recording opens a separate input on it; a device that fails to open falls back to
   * the shared input. The decode path is never affected. */
  voiceMicDevice?: string
  /** Transmit drive level, 0–1 (default 0.9). */
  txLevel: number
  /** RX capture gain, ≥1.0 multiplier on received audio before decode (default 1.0). */
  rxGain: number
  /** Headphone monitor (DARK, off by default): live pass-through of the RX audio the
   * decoder hears to a chosen output device. Refuses to open on the rig's TX device. */
  monitorEnabled?: boolean
  /** Headphone-monitor output device name. "" = system default output. */
  monitorDevice?: string
  /** Headphone-monitor playback level, 0–1 (default 0.5). */
  monitorLevel?: number
  /** Station transmit power in WATTS (RF out) — unlocks the Journey miles-per-watt
   * + QRP feats. `null` until set (those feats stay gated). */
  stationPowerW?: number | null
  /** Log the space weather on each contact (ADIF K_INDEX, A_INDEX, SFI) from a reading no more
   *  than 3 h old. Off by default. */
  logSpaceWeather?: boolean
  /** Display units: 'auto' (OS locale) | 'metric' | 'imperial'. Display-only (F4MQS). */
  units?: string
  /** Per-mode RF-power CEILING (0.0–1.0 fraction of the rig's max) — a SAFETY cap for
   * duty-cycle-heavy modes. `null`/absent = uncapped. Enforced backend-side at the set_rf_power
   * chokepoint and re-applied on mode change. */
  /** The fixed low power a TUNE-UP keys at, as a percent (`tune_power_pct`, `Option<u8>`).
   *  `null`/absent = never touch the operator's power, which is today's behaviour.
   *
   *  ⚠️ SAFE DIRECTION ONLY. The radio loop commands `min(this, the level already commanded)`,
   *  so it can turn the rig DOWN for a tune and never up — setting 50 % while running 25 %
   *  tunes at 25 %. It also declines entirely when Nexus has never commanded a level on this
   *  rig, because there would be nothing to put back afterwards. */
  tunePowerPct?: number | null
  /** Stop transmitting when the rig reports a high SWR. Default OFF. Honoured only while
   *  `radio.swrScaleVerified` is true for the active radio; elsewhere the control is disabled.
   *  Two consecutive keyed readings above `swrStopThreshold` run the same halt as Stop TX. */
  swrStopEnabled?: boolean
  /** The SWR ratio the cutoff trips above (default 2.5). Clamped to 1.0–99.0 on READ in Rust,
   *  so a hand-edited 0 or NaN can never reach the transmit path. */
  swrStopThreshold?: number
  /** Parsec presence mode. Default OFF. When the Parsec session that was connected drops (or
   *  Parsec's log stops being readable), stop a latched Phone PTT, continuous RTTY/PSK and Tune
   *  through their own stop paths. Stop-only; FT auto-sequencing is not covered. The watcher
   *  runs on a Windows station only (the Parsec host). */
  parsecPresenceStop?: boolean
  /** Remote as a stream. Default OFF. A browser holding station control may be shown this
   *  station's own Nexus window and drive it; while one is attached, every transmission stops
   *  within five seconds of the stream going away or its picture going stale. Windows only. */
  remoteStream?: boolean
  /** Remote as a stream, lower-bandwidth through the relay. Default OFF. While on, a stream that
   *  reaches its browser only through the TURN relay is sent at a lower bit rate; receive audio,
   *  direct paths and the shack's own network are untouched. */
  remoteRelayLighter?: boolean
  maxPowerPhone?: number | null
  maxPowerCw?: number | null
  maxPowerDigital?: number | null
  /** Opt-in: track a gentle weekly "on the air" streak on the Journey board. */
  journeyStreakEnabled?: boolean
  /** TX watchdog timeout in minutes (default 6, 0 = disabled). */
  txWatchdogMin: number
  // --- timing & tuning ---
  /** Transmit on even/"1st" slots (true) or odd/"2nd" (false). */
  txEven: boolean
  /** Receive audio offset (Hz). */
  rxOffsetHz: number
  /** Transmit audio offset (Hz). */
  txOffsetHz: number
  /** Keep TX offset fixed when RX changes ("Hold Tx Freq"). */
  holdTxFreq: boolean
  /** Periodically check the PC clock against an NTP server (default on). */
  clockCheck: boolean
  // --- network integrations ---
  /** Expose the WSJT-X-compatible UDP API (for loggers etc.). */
  wsjtxUdp: boolean
  /** Address:port for the WSJT-X UDP API. */
  wsjtxUdpAddr: string
  /** Take a Reply, FreeText or Location from another computer ("Accept requests from other
   * computers"). Off by default; a program sending from loopback never needs it. */
  wsjtxUdpAcceptOtherComputers?: boolean
  /** Append every decode to a WSJT-X-format ALL.TXT decode log (loggers/GridTracker tail it). */
  writeAllTxt: boolean
  /** Write the DEBUG tier to the diagnostic log. Off by default; a session switch, not a
   *  better log. */
  diagDebugLog: boolean
  /** Auto-save a WAV of the recent RX audio when a QSO is logged (per-contact recording). */
  saveQsoWav: boolean
  /** Log each QSO to Ham Radio Deluxe Logbook over its QSO-Forwarding UDP port. */
  hrdLogging: boolean
  /** HRD Logbook QSO-Forwarding address (UDP); HRD default 127.0.0.1:2333. */
  hrdUdpAddr: string
  /** Upload spots to PSK Reporter's global map. */
  pskreporter: boolean
  /** Connect to a DX cluster / RBN for need-aware spots (opt-in; needs restart). */
  clusterEnabled?: boolean
  /** Show stations from the FreeDV project's list (qso.freedv.org) as spots. Off as it ships. */
  freedvList?: boolean
  /**
   * Periodically call CQ to announce presence. OFF = passive (hunt & pounce):
   * Tempo only transmits when the operator acts. This is the ONLY auto-TX path.
   */
  beacon: boolean
  /**
   * IR-HARQ: combine RV1/RV2 retransmissions at the receiver and escalate the
   * redundancy version on unacknowledged QSO transmissions. ON by default; off
   * forces RV0-only (each frame decoded independently).
   */
  harqEnabled: boolean
  // --- logbook & alerts ---
  /** Automatically log completed QSOs to the ADIF logbook. */
  autoLog: boolean
  /** Prompt to confirm/edit a completed QSO before logging (WSJT-X "Prompt me
   * to log QSO"). No effect unless autoLog. */
  promptToLog?: boolean
  /** Roger the final report with a bare RRR (partner still owes a 73) instead of
   * the combined RR73. Off by default (RR73 — modern FT8 practice). */
  preferRrr?: boolean
  /** Stop a CQ run after N unanswered calls; null/undefined = stock WSJT-X
   * (CQ repeats until you stop it — the Tx watchdog is the backstop). */
  cqMaxCalls?: number | null
  cqPauseSecs?: number | null
  /** Tempo chat: max transmit cycles per message before terminal no-ack (null = default 3). */
  chatMaxCycles?: number | null
  /** Tempo chat: a peer's completed reply implicitly confirms in-flight messages (default on). */
  chatImplicitAck?: boolean
  /** Auto-CQ run: abandon a caller who answered then went silent, after N unanswered
   * overs, and resume CQ. null/undefined = default (3); 0 = never abandon (wait for you). */
  cqStallOvers?: number | null
  /** WSJT-X Settings ▸ Behavior parity. */
  disableTxAfter73?: boolean
  /** Play a ding/dong audio cue when the dial crosses your TX privileges (default on). */
  bandEdgeTones?: boolean
  /** WSJT-X "CW ID after 73" — key MYCALL in CW after the final over (default off). */
  cwIdAfter73?: boolean
  clearDxAfterLog?: boolean
  /** WSJT-X "Erase decodes after band change" (default off): on, a band change wipes Band Activity
   *  and Rx Frequency; off, their rows stay, marked with the band they were heard on and never worked
   *  from. A mode change never wipes them. The engine's own answer context is cleared either way. */
  eraseDecodesAfterBandChange?: boolean
  doubleClickSetsTx?: boolean
  /** Tune carrier auto-release (seconds). */
  tuneTimeoutSecs?: number
  /** Days the Logbook's history keeps a deleted contact whole for Recently deleted and Undo
   *  (90 by default; 0 keeps them for good). Edits are kept for good regardless. */
  historySnapshotDays?: number
  /** Field Day event: 'arrlfd' (default when empty) | 'wfd'. */
  fdEvent?: string
  /** ⭐ The entry declaration Cabrillo's `CATEGORY-OPERATOR` header states:
   *  'SINGLE-OP' | 'MULTI-OP' | 'CHECKLOG'. Empty = SINGLE-OP, which is the honest
   *  default — the header used to be the literal 'MULTI-OP', so every solo entry
   *  claimed more than one operator was at the station. A new SESSION reads it; the
   *  exporter reads the session, because one run under one callsign IS the entry. */
  contestCategoryOperator?: string
  /** Cabrillo `CATEGORY-POWER` — 'HIGH' | 'LOW' | 'QRP', '' = undeclared. */
  contestCategoryPower?: string
  /** Cabrillo `CATEGORY-ASSISTED` — 'ASSISTED' | 'NON-ASSISTED', '' = undeclared. */
  contestCategoryAssisted?: string
  /** Cabrillo `CATEGORY-STATION` — 'SCHOOL', '' = the ordinary entry. */
  contestCategoryStation?: string
  /** Cabrillo `EMAIL` for a contest log, '' = the header is left out. Not the ClubLog login.
   *  Withheld from Remote. */
  contestEmail?: string
  /** Cabrillo `CLUB` for a contest log whose rules list it, '' = the header is left out. */
  contestClub?: string
  /** Cabrillo `ENTRY-CLASS`: one of the selected contest's own classes
   *  (`FdRulesetDto.entryClasses`), '' = undeclared. Written only when it is one of them. */
  contestEntryClass?: string
  /** More Cabrillo `OPERATORS`, typed (calls separated by spaces or commas). The header lists
   *  the operators the contacts were stamped with (`fdOperator`), then these. */
  contestOperators?: string
  /** Cabrillo `CATEGORY-TRANSMITTER`, a multi-operator entry's class: one of the selected
   *  contest's own (`FdRulesetDto.transmitterCategories`), '' = undeclared. Written only for a
   *  MULTI-OP entry, with the OPERATORS line. */
  contestCategoryTransmitter?: string
  /** Cabrillo `CATEGORY-OVERLAY`: one of the selected contest's own overlays
   *  (`FdRulesetDto.overlayCategories`), '' = undeclared. */
  contestCategoryOverlay?: string
  /** The mailing address the Cabrillo ADDRESS lines carry, for a contest whose template names
   *  them: the street lines, one per line, then its four parts. Withheld from Remote. */
  contestAddress?: string
  contestAddressCity?: string
  contestAddressState?: string
  contestAddressPostalcode?: string
  contestAddressCountry?: string
  /** Cabrillo `SOAPBOX`, as typed, for a contest whose template has one. */
  contestSoapbox?: string
  /** Cabrillo `CATEGORY-BAND`: `ALL`, or the one band a single-band entry is entered on, from the
   *  selected contest's own list (`FdRulesetDto.bandCategories`), '' = undeclared. Written only
   *  when it is one of them. A declaration, never read off the log. */
  contestCategoryBand?: string
  /** ⭐ The station data a SENT exchange needs (spec §3.4) — added BESIDE the frozen
   *  `fd*` names, never replacing them (§8c). Every one of these is what a rules file
   *  may name as the SOURCE of a slot its role sends; a ruleset naming anything else
   *  is refused by the loader, which is what stops a contest shipping with an exchange
   *  the operator cannot fill. */
  /** The county I am in, as the sponsor abbreviates it (`FRAN`, `DAVI`, `BEE`) — a QSO
   *  party's in-state role. Half of the session's location; `contestQthState` is the
   *  other half, and the role decides which one goes on the air. */
  contestQthCounty?: string
  /** My state / province / territory, as the sponsor abbreviates it (`WI`, `ON`, `DX`).
   *  ⚠️ NOT `fdSection`: an ARRL/RAC section is not a state (`WNY` is not `NY`). */
  contestQthState?: string
  /** Sweepstakes' CHECK — the last two digits of the year I was first licensed, and the
   *  same two on every row of my log. */
  contestCheck?: string
  /** My CQ zone, 1–40 (CQ WW). 0 = not set. */
  contestCqZone?: number
  /** My ITU zone, 1–90 (IARU). 0 = not set. */
  contestItuZone?: number
  /** The power I SEND as an exchange field (ARRL DX: `KW`, `500`, `5`) — free text, and
   *  ⚠️ not `fdPowerMult`, which is a scoring tier picked from a legal set. */
  contestPower?: string
  /** What the operator types for an own contest's exchange (age, name, text), by contest id
   *  then slot id: `{ custom_club_sprint: { AGE: '42' } }`. Never in the shared definition. */
  contestEntered?: Record<string, Record<string, string>>
  /** ENTER SENDS MESSAGE in the CW cockpit's contest strip: Enter sends the contact's next
   *  message. OFF by default, and only the operator's own switch turns it on. */
  contestEsmCw?: boolean
  /** The same for the RTTY cockpit's contest strip. OFF by default. */
  contestEsmRtty?: boolean
  /** The same for the Phone cockpit's contest strip, through the voice keyer. OFF by default. */
  contestEsmPhone?: boolean
  /** ESM's "call once" in Search and Pounce: my call goes once per station, and the next Enter
   *  asks for a repeat. OFF by default. */
  contestEsmCallOnce?: boolean
  /** The contest entry's optional "RST sent" box (N1MM's Snt), pre-filled with the report the
   *  contact sends; a typed one replaces it for that contact only. OFF by default. */
  contestRstSentBox?: boolean
  /** FD power multiplier tier: 5 QRP-battery, 2 <=100W, 1 >100W. */
  fdPowerMult?: number
  /** Claimed FD bonus ids (the checklist). */
  fdBonuses?: string[]
  /** PLANNED FD bonus ids — the club's intent, never the score. `fdBonuses` above stays
   *  the EARNED set scoring reads; nothing on any scoring path reads this one. */
  fdBonusesPlanned?: string[]
  /** The count typed beside each per-unit bonus (transmitters on emergency power, youth
   *  participants, messages handled), by bonus id. Read only for a claimed id; a claimed box
   *  with no count is one unit. */
  fdBonusCounts?: Record<string, number>
  /** This station is on natural power now: each contact logged is marked for ARRL Field
   *  Day 7.3.8's separate list. This laptop's own. */
  fdNaturalPower?: boolean
  /** Ticked OBJECTIVE ids — Winter Field Day's completed objectives, what its claimed score
   *  multiplies by. Its own list: a bonus adds points, an objective multiplies them. */
  fdObjectives?: string[]
  /** PLANNED objective ids — the club's intent; nothing that scores reads this one. */
  fdObjectivesPlanned?: string[]
  /** Host a Nexus↔Nexus club event: while on, the sync listener binds the LAN
   * (this toggle IS the opt-in — data-plane only) + a discovery beacon runs. */
  fdHostEnable?: boolean
  /** Club-sync host TCP port (default 42073). */
  fdHostPort?: number
  /** Operator-facing club event name ("W9ABC Field Day") — beacon + welcome. */
  fdEventName?: string
  /** Join a club event at host:port ('' = not joining; ignored while hosting —
   * the host joins itself over loopback). */
  fdJoinAddr?: string
  /** Friendly position label for the club band board ("CW tent"). */
  fdPositionName?: string
  /** Persistent 8-hex club-sync position id (generated at startup; no UI edit —
   * QSO ids are (posid, seq), so a changed id re-pushes everything as new). */
  fdPositionId?: string
  /** ⭐ The station as it was before the contest changed it, or null when no contest has changed it
   *  since the last one ended — what the contest-over checklist offers back. The ENGINE's
   *  (`engine/contest_before.rs`): a Settings save never writes or clears it. */
  contestBefore?: ContestBefore | null
  /** Serve the read-only spectator scoreboard page on the LAN (this toggle IS
   * the opt-in; real data only in the host role). Default off. */
  fdScoreboard?: boolean
  /** Spectator scoreboard TCP port (default 7373 — "73 73"). */
  fdScoreboardPort?: number
  /** Serve Connect as a read-only page on the LAN. The toggle IS the opt-in. */
  connectWeb?: boolean
  connectWebPort?: number
  /** Opt in to auto-update through beta (pre-release) builds; off = stable channel only.
   * READ-ONLY through this struct: the backend keeps the live value across every settings
   * save, so putting it in a `setSettings` payload does nothing. Write it with `setBetaUpdates`
   * (api.ts), which is the ONE writer — see that function for why. */
  betaUpdates?: boolean
  /** Start Nexus when the operator signs in to this computer. Off by default. READ-ONLY through
   * this struct, like `betaUpdates`: write it with `setLaunchAtLogin` (api.ts), which changes the
   * operating system's login entry and persists only on success. */
  launchAtLogin?: boolean
  /** Remote's one-time offer to turn on `launchAtLogin` has been answered (either way), so it is
   * never shown again. READ-ONLY through this struct: write it with `answerRemoteAutostartOffer`. */
  remoteAutostartOfferAnswered?: boolean
  /** The Logbook's column choice (features/logColumns.ts): the default columns turned off, the
   *  others turned on, and dragged widths in px. Absent = the default table. READ-ONLY through
   *  this struct, like `betaUpdates`: write it with `setLogbookColumns` (api.ts), its one writer,
   *  so a settings form saved from an older copy cannot put an old choice back. */
  logbookColumns?: import('./features/logColumns').LogColumnsSaved | null
  /** The Logbook's named filters (features/logFilter.ts). READ-ONLY through this struct: write
   *  them with `setLogbookFilters` (api.ts), their one writer. Read through `cleanSavedFilters`,
   *  since another version of Nexus may have written them. */
  logbookFilters?: unknown
  /** N3FJP real-time push (club master log). Empty host = off. */
  n3fjpHost?: string
  n3fjpPort?: number
  /** DXKeeper (DXLab) TCP push. Empty host = off. */
  dxkeeperHost?: string
  /** DXLab BASE port as shown in DXKeeper's own config panel; it listens on base + 1. */
  dxkeeperBasePort?: number
  dxkeeperUploads?: boolean
  /** #529 TCP ADIF output, as JTDX sends it to a logger. Empty host = off. */
  adifTcpHost?: string
  /** Its TCP port; JTDX's default is 52001. */
  adifTcpPort?: number
  /** Field Day push uses the contest-correct ENTER sequence (N3FJP scores it) vs ADDDIRECT. Default on. */
  n3fjpUseEnter?: boolean
  /** Report this position's band to N3FJP (no CAT) for the club Network Status Display board. Default off. */
  n3fjpReportBand?: boolean
  /** Auto-forward EVERY logged QSO to N3FJP ACLog (not just Field Day). Uses the host/port above. */
  n3fjpUpload?: boolean
  /** Cloudlog / Wavelog self-hosted logbook: base URL, station-profile id, instance API key. */
  cloudlogUrl?: string
  cloudlogStationId?: string
  /** Auto-forward each logged QSO to the Cloudlog/Wavelog instance above. */
  cloudlogUpload?: boolean
  /** N1MM contact broadcast target ("host" or "host:port"). Empty = off. */
  n1mmAddr?: string
  /** Broadcast the N1MM contact datagram for EVERY logged QSO, not just Field Day. Default off. */
  n1mmUpload?: boolean
  /** DXpedition special op: 'none' | 'hound' | 'superhound' (SuperFox hound). */
  specialOp?: 'none' | 'hound' | 'superhound'
  /** WSJT-X Split Operation: keep TX audio 1500-2000 Hz via dial shifts. */
  splitMode?: 'none' | 'rig' | 'fakeit'
  /** Follow the radio's OWN split (Rust `split_detect_enabled`): the loop reads the split of a
   *  radio that can report it without being moved, and the licence gate judges the split TX
   *  frequency it reads. Station-wide; default off, and absent in a file that predates it. */
  splitDetectEnabled?: boolean
  /** Operator overrides of the working-frequency table (empty = stock). */
  workingFrequencies?: { band: string; mode: string; mhz: number }[]
  /** FT8/FT4 decode depth: 1=Fast 2=Normal 3=Deep (stock Deep). */
  decodeDepth?: number
  /** Which FT8 decoder runs the full pass: the JTDX-style one (WSJT-X 3.0's multithreaded
   *  decoder, its port of JTDX's; the default) or WSJT-X's standard decoder. */
  ft8Decoder?: Ft8DecoderStyle
  /** Which FT4 decoder runs the full pass: JTDX 2.2.159's own FT4 decoder or WSJT-X's (engine
   *  `Settings::ft4_decoder`). It follows the same preset as FT8's. */
  ft4Decoder?: Ft8DecoderStyle
  /** The JTDX-style decoder's preset (default Easy). */
  jtdxPreset?: JtdxPreset
  /** The JTDX-style decoder's knobs under Custom. */
  jtdxCustom?: JtdxKnobs
  /** Decoder passband (Hz) — WSJT-X F Low / F High. */
  decodeFLowHz?: number
  decodeFHighHz?: number
  /** A-priori decoding (WSJT-X "Enable AP"). FT8 only — FT4 has no AP off-switch. Stock on. */
  apDecode?: boolean
  /** Restrict AP to the CQ hypothesis (lapcqonly; FT8 + FT4). Stock off. */
  apCqOnly?: boolean
  /** Decode only near the RX offset (± 25 Hz) instead of the full passband. Stock off. */
  singleDecode?: boolean
  /** WSJT-X 3.0.2's "Alternate Erase button behavior": Alt+E (its Erase button) erases Band Activity first, off Rx
   *  Frequency first (components/ftKeys `eraseWindows`). Each window's own Erase is untouched by it. On unless false,
   *  as 3.0.2 ships it. */
  alternateEraseButton?: boolean
  // --- coordinated QSY ("move together") — separate, opt-in, off by default ---
  /** Master opt-in for coordinated QSY (announced-in-the-clear roaming). */
  qsyEnabled: boolean
  /** Band-plan channel tokens the initiator round-robins through when hopping. */
  qsySet: string[]
  /** Announce cadence: the initiator hops every this-many of its TX overs. */
  qsyCadence: number
  /** Opt-in (off by default): at ISS AOS auto-tune 145.800 FM + arm SSTV RX, and
   * restore the dial at LOS. Every rig-touching action is gated on this. */
  issSstvAutoArm: boolean
  /** Whether opening the SSTV view starts the receiver. Default TRUE (today's
   * behaviour), so an ABSENT key must read as on — `!== false`, never `!!`. The gate
   * is in the engine; the ISS pass arm is an explicit act and is unaffected. */
  sstvRxAutoArm?: boolean
  /** #451: opening the SSTV view tunes to the band's SSTV frequency (off by default; an absent
   * key reads as off). The view decides the channel (`sstvChannelOnOpen`). */
  sstvTuneOnOpen?: boolean
  /** The transmit mode the SSTV screen starts on: a `sstvModes.ts` slug, or 'auto'
   * for the band-aware pick. Named `default` because `SstvState.txMode` is the live
   * "mode currently going out" and the two must not be confusable. */
  sstvDefaultTxMode?: string
  /** SSTV drive, percent. null/undefined = never touch the rig's power (the shipped
   * behaviour); a value both seeds the screen's slider and is applied at Send. */
  sstvTxPowerPct?: number | null
  /** Send the operator's callsign as an FSK ID burst after each transmitted picture.
   * Default FALSE and it stays false on upgrade — this is a TRANSMIT-PATH change that
   * lengthens the over by about a second, and nobody's transmission may grow because
   * they updated. Rides alongside the callsign burned into the picture, never instead
   * of it. */
  sstvTxFskId?: boolean
  /** Whether opening the PSK view starts the receiver. Default TRUE, so an ABSENT
   * key must read as on — `!== false`, never `!!`. The gate is in the engine
   * (`Engine::psk_auto_arm`), beside the session decline memory. */
  pskRxAutoArm?: boolean
  /** Whether opening the JTTY view starts its receiver (`jtty_rx_auto_arm`): PSK's twin, default
   *  TRUE, so an absent key reads as on (`!== false`). */
  jttyRxAutoArm?: boolean
  /** JTTY's F Tol, Hz (`jtty_ftol_hz`, WSJT-X's `JTTY_FTol`). The JTTY cockpit is its one
   *  writer, through `jtty_set_rx`; a form save keeps the live value. */
  jttyFtolHz?: number
  /** JTTY's F1-F8 templates in WSJT-X's Contest style (`jtty_fkeys`, WSJT-X's `JTTY_msg1..8`) and
   *  in its FT8 style (`jtty_ft8_fkeys`, `JTTY_FT8_msg1..8`), and which set the keys send
   *  (`jtty_message_style`). The JTTY cockpit edits them, through the patch seam. */
  jttyFkeys?: string[]
  jttyFt8Fkeys?: string[]
  jttyMessageStyle?: JttyMessageStyle
  /** The Keyboard section's modem (`keyboard_modem`): written by entering the PSK or JTTY
   *  cockpit, never by the form. */
  keyboardModem?: 'psk' | 'jtty'
  /** Arm the RTTY decoder on entering the RTTY view. Default TRUE — RTTY was the only
   *  decode mode with no auto-arm, which is very likely what "RTTY is not decoding" was.
   *  Absent = on (`rtty_rx_auto_arm`, settings.rs). */
  rttyRxAutoArm?: boolean
  /** Start and end every RTTY over on a new line (CR LF), never doubling one an `{NL}` already
   *  put there — typed sends, F-keys and the auto-sequencer alike, applied by the engine.
   *  Absent = on (`rtty_over_newlines`, settings.rs). */
  rttyOverNewlines?: boolean
  /** RTTY **Auto call**: the seconds it listens before repeating itself — the cq/listen/cq
   *  cadence of #304, and equally the wait before AGN inside a contact. Absent = 30, the
   *  sequencer's shipped constant, so an operator who never opens Settings is unaffected.
   *  Clamped 5..120 where it is consumed (`Settings::rtty_seq_config`), not only here. */
  rttyAutoListenSecs?: number
  /** RTTY **Auto call**: unanswered cycles a CONTACT gets before the sequencer gives up.
   *  Absent = 3. An unanswered CQ is not bounded by this and never was — it repeats until
   *  the operator stops it. Clamped 1..10 where it is consumed. */
  rttyAutoRepeats?: number
  /** Alert (beep + flash) when a decode is directed at my callsign. */
  alertMyCall: boolean
  /** Alert when any station is calling CQ. */
  alertCq: boolean
  /** The decode alert for a new DXCC, a new grid or a rare grid 💎: its sound and its pop-up
   *  (decided at the station, `needed_alert.rs`). Its own switch in Settings; the boards never
   *  read it. */
  alertNew: boolean
  /** Show the worked-but-unconfirmed "Confirm" tier (LoTW confirmation opportunities)
   *  on the Needed board and the decode/roster chips. Ships ON; this is the opt-out. */
  alertConfirmTier?: boolean
  /** Mark Needed-board rows whose station would be a new WPX prefix on that band and mode. Off as
   *  it ships: almost every station heard is an unworked prefix. A chip only, never an alert. */
  showWpxNeeds?: boolean
  /** The same for a new WAE country. Off as it ships; a chip only. */
  showWaeNeeds?: boolean
  /** The same for a US county not yet worked (USA-CA). Off as it ships; a chip only. */
  showCountyNeeds?: boolean
  /** Count a "new mode" by class (CW / Phone / Digital), as the DXCC mode awards do, everywhere one
   *  is shown. Off as it ships: each mode counts on its own. */
  newModeByClass?: boolean
  /** WSJT-X's "dB reports to comments": the logged QSO's COMMENT carries
   *  "<mode>  Sent: <rpt>  Rcvd: <rpt>". Opt-in, exactly as WSJT-X ships it. */
  logReportsToComments?: boolean
  /** Beep when a park is freshly spotted on the air (the station's own look at the parks on
   *  the map, gated on this — `watch_fresh_parks`). Off by default. */
  potaNewActivationAlert?: boolean
  /** #391: pop-up notifications in the bottom-right corner. Ships ON; `false` takes the
   *  confirmations and the alerts out of the corner (`popsUpWhenOff` in toast.ts says what stays).
   *  Optional: a station without the field, or the Remote page, which is never sent it, is ON. */
  popupNotifications?: boolean
  /** #321: the least time, in seconds, a pop-up stays before it goes by itself. 0 or absent
   *  (an old station, the Remote page) leaves each pop-up its own time; see `setPopupMinSeconds`. */
  popupMinSecs?: number
  /** #445: the window corner the pop-ups stand in. Optional: absent (an old station, the Remote
   *  page) or a value this build does not know is bottom right (`popupCornerOf` in features/popupCorner.ts). */
  popupCorner?: PopupCorner
  /** Band scope for a new DXCC: 'off' | 'hf' | 'vhf' | 'all'. The Needed boards and the need icons
   *  follow it, and so does the alert while `alertNew` is on. */
  alertDxccBands: string
  /** Band scope for plain new-grid alerts. Default 'vhf' — grid chasing is VHF-centric. */
  alertGridBands: string
  /** Band scope for the rare/ultra 💎 grid alerts (separate so HF-quiet keeps the gems). */
  alertRareGridBands: string
  /** GEOGRAPHIC alert scope (#174): cty.dat continent codes ('EU', 'NA', …) worth being
   *  interrupted about. EMPTY/absent = every continent alerts — the shipped default, and
   *  indistinguishable from the behaviour before this setting existed. */
  alertContinents?: string[]
  /** The entity-name half of the geographic scope — 'France only' rather than 'Europe only'.
   *  cty.dat entity NAMES, exactly what `DecodeRow.country` carries. UNIONS with
   *  `alertContinents` (a decode has one entity, so requiring both would match nothing).
   *  Someone calling you and a watch-list hit are exempt from both. See features/dxccGeo.ts. */
  alertEntities?: string[]
  /** Mouse-wheel tuning sensitivity (1.0 = stock; <1 less sensitive, >1 more). */
  wheelTuneSensitivity?: number
  /** Stepping a digit of the dial sets the digits below it to 0 (`features/zeroLowerDigits.ts`, #647). Off as it ships. */
  zeroLowerDigits?: boolean
  /** Screen-reader speech for arriving decodes: 'off' | 'needed' (alerts only)
   * | 'all' (adds a per-batch summary with CQ callers). Silent without a
   * screen reader running. */
  announceVerbosity?: string
  /** Earcon on TX key/unkey (eyes-free TX pill). Off by default. */
  soundTxState?: boolean
  /** Soft tick when a decode batch lands. Off by default. */
  soundDecodeTick?: boolean
  /** A short rising chirp when the CW turn cue says it is your turn. Off by default. */
  soundCwTurn?: boolean
  /** A short falling two-tone when the log prompt comes up, or Auto-log writes a contact with no
   *  prompt to show it (`useLogPromptSound`). Off by default. */
  soundLogPrompt?: boolean
  /** #637: how loud the alert sounds and cues play, in percent of the level they always had
   *  (0–200). Absent (an old station) is 100; see `setAlertSounds` in alerts.ts. */
  soundVolumePct?: number
  /** #637: the tone chosen per sound, keyed by `SOUND_IDS` with a value from `SOUND_TONES`
   *  (alerts.ts). A sound not in it, or a tone this build does not know, plays the standard tone. */
  soundTones?: Record<string, string>
  /** The operator's own WAV file for an alert sound or cue (#637), by the sound's name; it plays
   *  while that sound's `soundTones` entry is `file`. Paths on this computer: the Remote page and a
   *  computer driving the station never have them. */
  soundFiles?: Record<string, string>
  /** #637: whether someone calling you beeps as well as popping up. Absent is on, as it always
   *  was; the alert itself is `alertMyCall`. */
  alertMyCallSound?: boolean
  /** #637: the same for a new DXCC or a rare grid (`alertNew`). */
  alertNewSound?: boolean
  /** #637: the same for a CQ call (`alertCq`). */
  alertCqSound?: boolean
  /** #637: the same for a new park on the air (`potaNewActivationAlert`). */
  potaNewActivationSound?: boolean
  /** How a calendar date is DISPLAYED (`features/dateFormat.ts`): '' or 'auto' = every screen as
   *  it always showed it, 'iso' = YYYY-MM-DD, 'dmy' = DD-MM-YYYY, 'mdy' = MM-DD-YYYY. Display
   *  only; the log, ADIF and file names keep their own formats. */
  dateFormat?: string
  /** How big the frequency scale's digits under every waterfall and scope are, in percent of the
   *  size UI scale gives them (`features/scaleDigits.ts`, #586): 80-160, 100 as it ships. */
  scaleDigitsPct?: number
  /** "My bands" (`features/myBands.ts`, #588): the bands this station does not use, left out of the
   *  band buttons, the band menus, the band filter rows and the rows of the Needed, Spots and POTA/SOTA
   *  boards. Empty or absent shows every band; the band the radio is on always shows. */
  hiddenBands?: string[]
  /** "My bands": the bands beyond 160 m to 6 m and 2 m this station turned on, so they join the band buttons
   *  and the band filter rows (the band menus list them anyway). Empty or absent adds none. */
  addedBands?: string[]
  // --- Auto-CQ caller selection (W1.4) ---
  /** When several stations answer your CQ, which to work first:
   *  'first' (stock), 'strongest', 'farthest', or 'cq_first'. */
  bestCaller: string
  /** Ignore answering stations weaker than this SNR (dB) when picking. null = no floor. */
  bestCallerMinSnr: number | null
  /** Blocked callsigns: the auto-responder never answers these when they reply to your CQ,
   * and the panes hide/dim them. Base-call matched, stored normalized. ONE writer:
   * api.setBlockedCalls (the Alt-double-click gesture + the Settings editor) — a
   * whole-struct settings save deliberately cannot change it. */
  blockedCalls?: string[]
  // --- Wanted watch list / alert filters (W1.5) ---
  /** RETIRED (2026-09-24): the old "Wanted watch list" — exact calls or trailing-* prefixes —
   * with no editor since the watch list (`watchlist.ts`) replaced it. Read once, by the fold that
   * adds its entries to the watch list (`features/watchlistFold`), then emptied through its one
   * writer (`retireWantedCalls`); a whole-struct settings save cannot change it. Still sent by the
   * station, because every Remote page in the field requires the key. */
  wantedCalls: string[]
  /** Pounce — how rare a spot must be before Nexus interrupts you the moment it appears. */
  pounceThreshold?: 'off' | 'atno' | 'atnoOrZone' | 'atnoZoneOrState'
  /** "Read the sub receiver" (Settings ▸ More radio settings, and the SUB row): `off` = never;
   *  `onRequest` (the default; absent reads the same) = a read that moves the radio's selection
   *  (the IC-9700's) only on Read; `slowly` = also slowly while the dial is still. A Sub named on
   *  the wire (the IC-7610's) is read live unless `off`. */
  subReadMode?: SubReadMode
  // --- confirmations (LoTW) ---
  /** LoTW account username (often, but not always, the callsign). The password is
   *  NOT here — it lives in the OS keychain (set via setLotwPassword). */
  lotwUsername: string
  /** Incremental-sync high-water cursor (APP_LoTW_LASTQSL). Managed by the app;
   *  not user-edited. Empty = next sync is a full pull. */
  lotwLastQsl: string
  /** LoTW upload Station Location name (the TQSL -l arg). Non-secret. Empty =
   *  upload not configured. */
  lotwStationLocation: string
  /** Sign LoTW uploads from the location embedded in the ADIF (STATION_CALLSIGN /
   *  MY_GRIDSQUARE) instead of a named TQSL Station Location — for travelers. */
  lotwUseAdifLocation: boolean
  /** Optional path to the tqsl binary (overrides auto-detect). */
  tqslPath: string
  /** Hand the un-uploaded batch to TQSL on a timer instead of waiting for the Logbook's
   *  "Upload to LoTW (N)" button. NOT a per-QSO push like the sibling upload toggles: one
   *  batch, one TQSL run, one outcome. Refused outright while lotwUseAdifLocation is on. */
  lotwAutoUpload: boolean
  /** Hours between automatic batches (default 6). Settings-file only — no UI control,
   *  exactly like qrzSyncHours. Clamped >= 1 at use. */
  lotwAutoUploadHours: number
  /** Unix seconds of the last automatic batch attempt; 0 = never. A rate limiter, not a
   *  sync cursor. Managed by the app; not user-edited. */
  lotwLastAutoUploadUnix: number
  /** eQSL account username (callsign or login). Password is in the OS keychain
   *  (set via setEqslPassword). */
  eqslUsername: string
  /** The eQSL QTH Nickname — required by eQSL when one callsign has several QTH
   *  profiles; such accounts cannot authenticate without it. Empty for most. */
  eqslQthNickname?: string
  /** eQSL incremental-sync cursor (YYYYMMDDHHMM). Managed by the app; not
   *  user-edited. Empty = next sync is a full pull. */
  eqslLastSync: string
  /** QRZ.com account username for callsign lookup. Password is in the OS keychain
   *  (set via setQrzPassword); the session key is cached in memory only. */
  qrzUsername: string
  /** HamQTH.com account username — the FREE fallback for callsign lookup, used when
   *  QRZ isn't configured or has no match. Password is in the OS keychain (set via
   *  setHamqthPassword); the session id is cached in memory only. */
  hamqthUsername: string
  /** Days a callbook answer kept on disk answers a lookup before the callbook is asked again
   *  (default 30). Offline, a kept answer is used at any age. */
  callbookCacheDays: number
  /** The Logbook's Update from callbook: the least seconds before each network lookup (default 2,
   *  1 to 60). */
  callbookUpdatePaceSecs?: number
  /** The most network lookups Update from callbook makes in 24 hours, across runs (default 250). */
  callbookUpdateDailyCap?: number
  /** Ask callook.info (free, no account, US calls only) when QRZ and HamQTH have no answer. */
  callookLookup: boolean
  /** Auto-upload each logged QSO to the QRZ.com logbook. Needs the QRZ Logbook API
   *  key in the keychain (distinct from the lookup password). */
  qrzLogbookUpload: boolean
  /** Pull confirmations down from QRZ on a timer (the manual sync always existed). */
  qrzAutoSync: boolean
  /** Hours between automatic pulls. */
  qrzSyncHours: number
  /** Unix seconds of the last successful automatic pull; 0 = never. */
  qrzLastSyncUnix: number
  /** The AFTERLOGID a whole QRZ logbook download in progress resumes from; 0 = none. */
  qrzFetchAfterLogid: number
  /** Unix seconds that download began. */
  qrzFetchStartedUnix: number
  /** The keychain user of the QRZ Logbook key whose book the three places above are in. */
  qrzSyncBook: string
  /** The places in the other keys' QRZ books, by keychain user. */
  qrzSyncBooks: Record<
    string,
    { lastSyncUnix: number; fetchAfterLogid: number; fetchStartedUnix: number }
  >
  /** ClubLog account email (not a callsign); app-password is in the keychain. */
  clublogEmail: string
  /** ClubLog logbook callsign to upload into (empty → your callsign). */
  clublogCallsign: string
  /** ClubLog developer/app API key (never committed). Empty → a
   *  build-time default if the installer baked one in. Read from afar it is
   *  blank, and `secretsSavedAtStation` says whether the station has one. */
  clublogApiKey: string
  /** Only on a read from a computer driving the station: whether the station
   *  has each stored key saved, the keys themselves staying there (blank in
   *  this read, and a save from afar keeps the station's own). */
  secretsSavedAtStation?: { clublogApiKey?: boolean; cloudlogKey?: boolean }
  /** Only on a read from a computer driving the station: every setting a save
   *  from there keeps as the station has it, so the form shows each read-only,
   *  "Set at the station". */
  stationOnlySettings?: string[]
  /** Auto-upload each logged QSO to ClubLog (realtime push). */
  clublogUpload: boolean
  /** Auto-upload each logged QSO to eQSL.cc (ImportADIF). eQSL username is
   *  `eqslUsername`; the password is in the keychain. */
  eqslUpload: boolean
  /** Auto-upload each logged QSO to HRDLog.net (the online logging/awards site,
   *  NOT the HRD Logbook UDP push). Station callsign is `mycall`; the upload code
   *  is in the keychain. Not an ARRL confirmation source. */
  hrdlogUpload: boolean
  /** Auto-push each logged QSO to World Radio League. Flipped by saving/clearing the key. */
  wrlUpload?: boolean
  /** Resolved WRL destination logbook id (empty = the account default). Set at key save. */
  wrlLogbookId?: string
  /** Watch near-region spots (not just your own paths) so opening detection can
   *  flag "a band is open around you" before you've worked anyone. */
  openingRegional: boolean
  /** Path-prediction engine: 'p533' (the default) or 'heuristic' (physics-lite)
   * (native ITU-R P.533 — real circuit-reliability physics). */
  propEngine: string
  /** The one-time move to P.533 changed this station's engine and its note is still to be
   *  dismissed. Set by the shack alone; no form changes it. */
  propEngineNoteDue?: boolean
  /** Save each RX period as a WAV: 'none' | 'all' | 'decodes' (WSJT-X Save menu). */
  saveWav?: string
  /** LoTW-user highlight window (days; default 365) — calls with an ARRL
   * activity-list upload within this window get the LoTW mark. */
  lotwMaxAgeDays?: number
  /** The antenna's gain (dBi) as the operator typed it, 0 = isotropic: a plain dB adder in the P.533
   * predictions (`predictionGainDbi`, settings/antenna.ts); the heuristic ignores it. */
  antTxGainDbi?: number
  /** The gain once typed in an RX box of its own: kept, and the antenna's gain where no other was typed
   * (`predictionGainDbi`). Never sent. */
  antRxGainDbi?: number
  /** The station's antenna type (settings/antenna.ts), blank for none. Never sent: the Open Spotting Network
   * trial is told the station profile's own type. */
  antennaKind?: string
  /** The usual gain Nexus filled in for `antennaKind`, 0 for none: never the operator's own figure. */
  antTypeGainDbi?: number
  /** The one gain box was typed in or cleared: `antRxGainDbi` no longer stands in. */
  antGainAnswered?: boolean
  /** Editable quick-reply macros, per context. */
  macros: {
    chat: string[]
    qso: string[]
    band: string[]
    /** LEGACY flat CW F-key list — kept for back-compat; migrated into `cwProfiles`
     * (a "Default" profile) on load. New reads/writes go through the profiles. */
    cw?: { key: string; label: string; text: string }[]
    /** Named CW cockpit F-key macro sets (one per operator/purpose). Each profile's
     * empty macro list = the cockpit's built-in defaults. `esmRoles` — which of the set's keys
     * Enter Sends Message sends for each step, as the operator mapped them; absent = none. */
    cwProfiles?: { name: string; macros: { key: string; label: string; text: string }[]; esmRoles?: EsmRoleMap }[]
    /** Index into `cwProfiles` of the active set. */
    activeCwProfile?: number
    /** The RTTY cockpit's F1–F8 sets by name (`everyday`, `contest`), each holding ONLY the keys
     * the operator changed — a key with no entry is the built-in, and an empty list is the whole
     * built-in set. Written only by `setRttyMacros`; a Settings save keeps the live value. */
    rttyProfiles?: KeyboardMacroProfile[]
    /** The RTTY set the cockpit shows: `contest`, or Everyday for anything else. */
    activeRttyProfile?: string
    /** ENTER SENDS MESSAGE on the RTTY sets, by set id: the steps the operator mapped to that
     * set's keys, over the contest set's built-in layout. Written by the Settings form (the
     * cockpit's `setRttyMacros` leaves it as it is); absent = nothing mapped. */
    rttyEsmRoles?: Partial<Record<MacroSetId, EsmRoleMap>>
    /** The PSK cockpit's F1–F8 sets, exactly as `rttyProfiles` above — and SEPARATE STORAGE on
     * purpose: the two modes' built-in texts differ (PSK is mixed-case full ASCII), so one
     * shared field would make an edit in one cockpit rewrite the other's keys. Written only by
     * `setPskMacros`; a Settings save keeps the live value. */
    pskProfiles?: KeyboardMacroProfile[]
    /** The PSK set the cockpit shows: `contest`, or Everyday for anything else. */
    activePskProfile?: string
    /** How many macro keys each keyboard dock shows: 8 (absent — the default), 12 or 16
     *  (`features/macroSets.ts` `macroCount`). The Settings form writes them; the cockpits'
     *  macro saves keep them. Fewer hides the keys past the count and keeps what they hold. */
    cwMacroCount?: number
    rttyMacroCount?: number
    pskMacroCount?: number
  }
  // --- dual-radio ---
  /** Configured radios (dual-radio). Migrated to a single profile for a one-radio station; the flat
   * rig/audio fields above mirror whichever is active. Absent on very old records. */
  radios?: RadioProfile[]
  /** The id of the active radio (the one the flat rig fields describe). */
  activeRadio?: number
  /** Peg-lock: band selection won't auto-switch the active radio when true. */
  radioPegged?: boolean
  /** "My station" profiles (Home, a portable kit, a club call). Absent until the operator makes
   *  one. Written only by their own verbs (`saveStationProfile`, `switchStationProfile`,
   *  `removeStationProfile`); a settings save keeps the live list and active id. */
  stationProfiles?: StationProfile[]
  /** The id of the profile the station is on; the flat call, grid, state and power are its. */
  activeStationProfile?: string
  /** Opt-in: run two radios at once (one per window). When on with ≥2 radios, launch shows a
   *  "which radio?" picker. Off by default so single-radio stations are never bothered. */
  simultaneousRadios?: boolean
  /** Band+mode → radio routing rules, FIRST-MATCH-WINS in list order. Lets one band go to two
   *  rigs by mode (2 m FT8 → IC-9700, 2 m FM/APRS → FT-991A), which `bands` coverage can't. */
  routingRules?: RoutingRule[]
  /** Fallback radio when no rule and no band coverage claims a (band, mode). Absent = stay put. */
  defaultRadio?: number | null
  /** Whether a radio switch Nexus makes by itself is said on screen: `tell` (a notice with Undo,
   *  a new install's default) or `act` (silent, what an existing settings file keeps). Not written
   *  by a settings save: write it with `setRadioSwitchPolicy` (api.ts), its one writer. */
  radioSwitchPolicy?: RadioSwitchPolicy
  /** The first-run wizard's answer to "How much have you done?". Absent = never asked (an
   *  existing station, or a skipped wizard), which behaves as every earlier build did. Not
   *  written by a settings save: write it with `setExperienceLevel` (api.ts), its one writer. */
  experienceLevel?: ExperienceLevel
  /** Whether the first-run setup wizard was done (finished or skipped). `false` only on a new
   *  install (there was no settings file); absent or `true` = an existing station, which the
   *  wizard never opens for by itself. Write it with `markSetupWizardSeen` (api.ts), its one writer. */
  setupWizardSeen?: boolean
  /** The Open Spotting Network (Settings ▸ App ▸ Open Spotting Network). Both off as they ship
   *  and when absent: nothing is asked, kept or sent until one is on. The welcome screen's step turns
   *  both on only when the operator continues past it with its box ticked (shell/osnRule.ts). Mirrors
   *  the Rust `OsnSettings`; what is EFFECTIVELY on (paused in every contest, off without a callsign
   *  and a four-character locator) is the backend's to say. */
  osn?: OsnSettings
}

/** Mirrors the Rust `OsnSettings`. */
export interface OsnSettings {
  /** "Share how my calls end": ask for scores with the server keeping its reply, and write and send
   *  one record of how each call ended. */
  takePart: boolean
  /** "Show scores": ask for scores, and show those the server says to show. */
  showScores: boolean
  /** The operator turned the network on from a screen that shows what is sent (the welcome's step, or
   *  a switch in Settings ▸ App ▸ Open Spotting Network). Until then the station sends nothing. Absent
   *  in a file from before it existed: read as not given. */
  consented?: boolean
  /** The operator agreed to Nexus asking the network for band figures, from a screen that says what
   *  asking sends (the welcome's step, the page for those already taking part, or Settings). Absent or
   *  false: none are asked for, whatever the two switches say. False again once the operator stops them in
   *  Settings, or turns both switches off there. An earlier `consented` never counts as it. */
  figures?: boolean
  /** Notices of a band likely to open or close, while the figures are in use. Absent reads as on. */
  notices?: boolean
  /** The areas (two-letter fields) the notices watch; null or absent = the station's own default list. */
  watchFields?: string[] | null
  /** "Share what my radio decodes": while taking part, the FT8 and FT4 messages the radio decodes are
   *  sent, period by period. Its own yes, given on a screen that says what it sends (the welcome's step,
   *  where it follows taking part; the page for those already taking part; its switch in Settings).
   *  Absent or false: none is sent. An earlier `consented` never counts as it. */
  sendHeard?: boolean
}

/** Periods, and decoded messages in them, of what the radio decodes (`OsnView`). */
export interface OsnHeardCount {
  periods: number
  messages: number
}

/** One score the operator may see (`osn_scores`): the station's base callsign, the band and mode it was
 *  asked in, the score from 0 to 1, and how many seconds from this answer it is good for. */
export interface OsnChip {
  call: string
  band: string
  /** 'FT8' or 'FT4': the score stands only beside a row of this band AND mode. */
  mode: string
  p: number
  leftS: number
}

/** The chips' read: only scores the server said to show, and only while "Show scores" is on. */
export interface OsnScores {
  scores: OsnChip[]
  attribution: string
}

/** The Settings section's read (`osn_view`): the outbox is the file that is posted, exactly. */
export interface OsnView {
  status: string
  /** The moment `status` names (its "HH:MM UTC"), in unix seconds, or null: shown in both clocks. */
  statusAt?: number | null
  /** Records the server has accepted, a running count. */
  countedSent: number
  outbox: string
  /** The operator's callsign while nothing is sent because the network does not take it as an amateur
   *  callsign; the status line then says so in the operator's language. */
  stoppedFor?: string | null
  /** What the radio decodes that the server has taken, a running count. Absent from an older station. */
  heardSent?: OsnHeardCount
  /** What the radio decodes waiting to be sent. Absent from an older station. */
  heardWaiting?: OsnHeardCount
}

/** Mirrors the Rust `ExperienceLevel`. */
export type ExperienceLevel = 'newToHobby' | 'newToDigital' | 'experienced'

/** The mode granularity radio routing decides on — a refinement of the app's CW/Phone/Digital
 * classes (FM and SSB are both Phone; digital and RTTY are both Digital). The refinement is what
 * makes "2 m FT8 to one rig, 2 m FM to another" expressible. Mirrors the Rust `RouteMode`. */
export type RouteMode = 'digital' | 'fm' | 'ssb' | 'cw' | 'rtty'

/** Mirrors the Rust `RadioSwitchPolicy`: `tell` = switch and say so with Undo, `act` = switch
 *  silently. */
export type RadioSwitchPolicy = 'act' | 'tell'

/** One radio switch Nexus made BY ITSELF (the routing handed the band to another radio). Mirrors
 *  the Rust `AutoRadioSwitch`; `seq` grows by one per switch. */
export interface AutoRadioSwitch {
  seq: number
  /** The radio that was active before: what Undo selects again. */
  fromId: number
  toId: number
  /** The band asked for ("2m"); empty for a dial off the band plan. */
  band: string
  mode: RouteMode
  /** The routing chose `toId`, but another Nexus window runs that radio: the station stayed on
   *  `fromId`. Said always, whatever the switch-notice policy. */
  refused?: boolean
}

/** Non-mode context a routing rule can be DESIGNATED for instead of a mode class: satellite work.
 * A satellite rule is matched only by satellite-originated tunes (a transponder pick), at a tier
 * above the mode rules; terrestrial tunes never match it. Mirrors the Rust `RouteContext`. */
export type RouteContext = 'satellite'

/** One band+mode → radio routing rule. Both selectors are "empty = any": `bands: []` matches every
 * band, `mode: null` every mode class. Mirrors the Rust `RoutingRule`. */
export interface RoutingRule {
  /** Bands this rule covers, e.g. `['2m','70cm']`. Empty = any band. */
  bands: string[]
  /** Mode class this rule covers. `null` = any mode class. */
  mode: RouteMode | null
  /** `'satellite'` designates this rule for satellite passes; absent/null = a plain mode rule
   * (every rule stored before the field existed). */
  context?: RouteContext | null
  /** The `RadioProfile.id` to route to. */
  radio: number
}

/** One radio's complete connection profile (dual-radio). Mirrors the Rust `RadioProfile`; the flat
 * `Settings` rig/audio fields are a mirror of whichever profile is active. The Settings roster edits
 * `name`/`bands` per radio; CAT/audio are edited via the flat form on the active radio. */
export interface RadioProfile {
  id: number
  name: string
  enabled: boolean
  pttMethod: string
  rigModel: number
  rigModelName: string
  serialPort: string
  /** Dedicated RTS/DTR PTT port for THIS radio; empty = key on the CAT port. */
  pttSerialPort?: string
  baud: number
  rigConn: string
  rigAddr: string
  /** Which OmniRig slot this radio drives when rigConn === "omnirig" (1 = RIG 1, 2 = RIG 2).
   * PER-RADIO because it names WHICH radio inside OmniRig this profile is. */
  omnirigSlot: number
  rigctldPort: number
  /** Native Icom CI-V: Nexus owns the CI-V serial port itself (real scope waveform +
   * instant dial tracking) instead of launching rigctld. Per-radio; default off. */
  icomNativeCat: boolean
  /** Which Icom DATA mode to select for digital (1|2|3). 1 = today's behaviour. */
  icomDataMode: number
  /** The radio's CI-V address where it was changed on the radio (#528), hex as typed (`94`,
   * `0x94`); '' = the model's own address (`parse_civ_addr` / `parseCivAddr`). */
  civAddr: string
  /** "Transmit audio source (CAT PTT)" (#381): 'front' keys as every release has (`T 1`, the MIC
   * input on most radios), 'rear' keys the DATA input (`T 3`). Offered only for CAT PTT on a radio
   * whose Hamlib driver has mic/data PTT (`getPttMicDataRigModels`). Per radio; absent = 'front'. */
  txAudioSource?: string
  /** Command plain SSB (USB/LSB by band) instead of the DATA submode on the soundcard modes —
   * Digital, RTTY-AFSK and SSTV. Per radio. Off by default.
   *
   * ⚠️ Wiring-dependent and wrong for most rigs: on a normal setup plain SSB takes TX audio from
   * the MIC, so the radio transmits with no RF. Correct only when the audio reaches the mic path
   * (an interface wired into the mic jack). RTTY-FSK is unaffected. */
  dataModesPlainSsb: boolean
  /** Hold the FM DATA submode (FM-D / PKTFM) for as long as the SSTV receiver is running,
   * instead of only while an image is queued or on the air. Per radio. Off by default.
   *
   * ⚠️ The receiver stays armed after you leave the SSTV view, so with this on an FM VOICE
   * call made without stopping it first is commanded in the data submode and modulates from
   * the data port, not the microphone. */
  sstvHoldDataSubmode: boolean
  /** APRS in this radio's DATA-FM mode instead of plain FM (#393). Per radio, off by default;
   * obeyed only on a radio that has one (`APRS_DATA_FM_MODELS`). */
  aprsDataFm: boolean
  /** Log Station power instead of the radio's measured power: an amplifier Nexus can't read is
   * inline (#534). Per radio, off by default; logging only. */
  logStationPowerWithAmp: boolean
  /** Send the power set in Nexus again after a band or mode change, on a radio that brings its own
   * back (the FT-991/991A, #707). Per radio, off by default; an amplifier can be overdriven by it. */
  keepSetPower: boolean
  /** Phone's PTT feeds this computer's microphone to this radio. Off by default. */
  pcMic: boolean
  pcMicDevice: string
  pcMicGainDb: number
  audioIn: string
  audioOut: string
  txLevel: number
  rxGain: number
  rotatorModel: number
  rotatorPort: string
  rotatorBaud: number
  /** Amplifier family ('' | 'spe' | 'kpa') and its serial port. PER RADIO, like the rotator:
   * an SO2R station has an amplifier per radio. */
  ampModel: string
  ampPort: string
  ampFollowBand: boolean
  ampTxDelayMs: number
  rotatorHost: string
  rotctldPort: number
  /** Bands this radio covers (empty = all) — for auto band-routing (P4). */
  bands: string[]
  lastDialMhz: number
  lastBand: string
  lastSideband: string
  /** Waterfall source where Nexus streams an Icom scope: "auto" (the radio's scope, default) or "audio". */
  nativeScope: string
  /** This radio's FlexRadio LAN IP (SmartSDR API :4992) — per-radio since 2026-08-18. */
  flexRadioIp?: string
  /** This radio's native SmartSDR panadapter opt-in. */
  flexNativePan?: boolean
  /** See RadioProfile.yaesuRfScope. Optional on the PATCH: an absent field means LEAVE IT ALONE,
   *  because omitting it used to switch a working RF scope off (station, 2026-08-20). */
  yaesuRfScope?: boolean
  /** This radio's native DAX audio opt-in (both directions). */
  flexNativeAudio?: boolean
  /** This radio's opt-in to Nexus's own Flex client as its CAT (Beta). */
  flexNativeCat?: boolean
  /** This radio's Beta setting for the Flex client's CW, Tune and ATU (off by default). */
  flexNativeUnbenched?: boolean
  /** This radio's Icom network address, user and control port (Beta). */
  icomLanHost?: string
  icomLanUser?: string
  icomLanPort?: number
  /** This radio's TCI connection: see Settings.tciHost and the six after it. */
  tciHost?: string
  tciPort?: number
  tciTrx?: number
  tciDialect?: string
  tciAudio?: boolean
  tciPan?: boolean
  tciSpots?: boolean
  /** Nexus's spots on a Flex radio's own panadapter, through Nexus's Flex client (off by default;
   *  a click there tunes nothing). Per radio. */
  flexSpots?: boolean
  /** This radio's own serial lines, split, scope source and headphone monitor (the flat `Settings` fields of the same
   *  names are the radio in use's). */
  catRtsKeysPtt?: boolean
  catSerialHandshake?: string
  catPttLineState?: string
  splitMode?: 'none' | 'rig' | 'fakeit'
  splitDetectEnabled?: boolean
  scopeSource?: string
  sdrconnectHost?: string
  sdrconnectPort?: number
  sdrconnectFollow?: string
  monitorEnabled?: boolean
  monitorDevice?: string
  monitorLevel?: number
}

/** A compact per-radio summary for the multi-radio switcher (dual-radio). One per configured
 * radio; the active radio carries live band/frequency/S-meter, the others their last-known tune.
 * `radios` on the snapshot is empty or 1-element for a single-radio station (no switcher shown). */
export interface RadioSummary {
  id: number
  name: string
  band: string
  dialMhz: number
  sideband: string
  isActive: boolean
  /** Live CAT health for the active radio; null for a not-connected radio. */
  catOk: boolean | null
  /** A non-active radio whose CAT Nexus refused to start (Hardware handshake where RTS keys a
   * transmitter). Absent when false. */
  catRefused?: boolean
  /** A non-active radio whose serial port Nexus kept shut because it could not confirm that RTS and
   * DTR would be held low. Absent when false. */
  catUnconfirmed?: boolean
  /** Live S-meter (dB rel S9) for the active radio; null otherwise. */
  smeterDb: number | null
  transmitting: boolean
  /** Bands this radio covers (empty = all) — for auto-routing (P4) + a coverage hint. */
  bands: string[]
}

/** The id of the implicit Home profile: today's Settings ▸ Station. */
export const HOME_STATION_PROFILE = 'home'

/** One "My station" profile (`crates/tempo-app/src/settings/station_profiles.rs`). Blank fields
 *  stamp nothing on a contact. */
export interface StationProfile {
  /** `home` for Home, `p1`… for the others; empty when adding one. */
  id: string
  /** Blank for Home, which the screen names in its language. */
  name: string
  call: string
  grid: string
  state: string
  county: string
  cqZone: number | null
  ituZone: number | null
  iota: string
  park: string
  powerW: number | null
  rig: string
  antenna: string
  /** The antenna's type, for the Open Spotting Network trial's station details only: one of the
   *  trial server's kinds (`ANTENNA_KINDS`), or blank/absent = not chosen, when the type read from
   *  `antenna` is sent instead. Never logged. Absent on the wire while not chosen. */
  antennaKind?: string
  /** The TQSL Station Location its contacts are signed with on a LoTW upload; blank = the
   *  station's own (Settings ▸ Logging). */
  lotwLocation: string
}

/** One profile as the top bar offers it. */
export interface StationProfileChoice {
  id: string
  name: string
  call: string
}

export interface AppSnapshot {
  mycall: string
  mygrid: string
  mode: OpMode
  radio: RadioStatus
  /** Multi-radio switcher summaries (dual-radio); empty/1-element ⇒ single-radio, no switcher. */
  radios?: RadioSummary[]
  /** The id of the active radio (matches one of `radios`). */
  activeRadioId?: number
  /** Peg-lock: band selection won't auto-switch the active radio when true. */
  radioPegged?: boolean
  /** The "My station" profiles the top bar picks from; absent for a station with none. */
  stationProfiles?: StationProfileChoice[]
  /** The id of the profile the station is on. */
  activeStationProfile?: string
  /** A run, a contact or an over is under way, so the profile cannot change now. */
  stationProfileLocked?: boolean
  /** The last radio switch Nexus made by itself this session (absent until one happens). */
  autoRadioSwitch?: AutoRadioSwitch
  /** The JTDX-style FT8 decoder's last CPU-guard step this session (engine `Ft8StepDown`), for
   *  its notice. Absent until one happens. */
  ft8StepDown?: Ft8StepDown
  /** What the current FT mode's full decode pass costs this computer (engine `DecodeLoad`), for
   *  the decoder readout. Absent until a pass of this mode has been measured. */
  decodeLoad?: DecodeLoad
  /** Mirror of Settings b4MatchMode — the B4/Dupe scope every surface applies. */
  b4MatchMode?: boolean
  /** Where the B4 marks start counting, unix seconds (Settings b4Since). Absent = all time. */
  b4Since?: number
  /** Mirror of Settings newModeByClass, for the callsign cards' "New mode-slot". Absent = off. */
  newModeByClass?: boolean
  /** AI CW decoder (beta): toggle state, status line, rolling stitched transcript. */
  aiCw: { enabled: boolean; status: string; text: string }
  link: LinkState
  /** Chat CQ run state (Tempo keep-calling loop): 'off' | 'calling' | 'paused'. */
  chatCq?: 'off' | 'calling' | 'paused'
  /** Tempo still has something to send, its CQ run apart: a message, a confirmation, or its beacon
   * while TX is on. Absent when it has not, and from an older station. */
  chatBusy?: boolean
  stations: Station[]
  conversations: Conversation[]
  activePeer: string | null
  qso: QsoStatus | null
  fieldDay: FieldDayStatus | null
  /** This laptop's club link, whatever the Field Day mode switch says; absent while club sync
   *  does not run. */
  clubLink?: ClubLink | null
  /** Your contest exchange, for a screen whose text is typed (JS8, Tempo, SSTV) to put in it: what
   *  RTTY's F2 sends for it. Here and not in `fieldDay` because Tempo runs outside the contest.
   *  Absent with no contest on, no exchange, or a serial number in it, and on Remote. */
  contestExchange?: string
  /** The most-recent RX slot's decoded signals (drives the live decode feed). */
  recentDecodes: DecodeRow[]
  /** What the earlier decode passes over `recentDecodes`' period found: with it, every station of the
   *  period, for the calls over the waterfall. No new decode. Absent when there is none. */
  earlierDecodes?: DecodeRow[]
  /** The period a band or mode change caught while it was decoding (see `LateDecodes`). Absent
   *  unless there is one, until the first period of the new band or mode decodes. */
  lateDecodes?: LateDecodes
  /** UDP callsign highlights for the decode panes. */
  highlights?: { call: string; bg?: string | null; fg?: string | null }[]
  /** Bumped by an inbound UDP Clear of Band Activity — that pane erases on change. */
  clearTick?: number
  /** The last FreeText a logger sent (JTAlert, GridTracker), as Tx5 took it: Tx5 shows `fill`
   *  (empty clears it; null leaves it), `refused` says why its over was not sent. `seq` grows by
   *  one per FreeText, so the cockpit applies each once. Absent until a logger sends one. */
  udpFreeText?: { seq: number; fill?: string | null; refused?: string | null }
  /** Bumped by an inbound UDP Clear of Rx Frequency — that pane erases on change. */
  rxFreqClearTick?: number
  /** Bumped every time a QSO is logged, by any path (backend auto-log included).
   * App fires the "clear DX call after logging" wipe on change. */
  loggedTick?: number
  /** Bumped when Auto-log writes a completed contact with no confirm popup to show it; a contact
   *  the operator logs, or one held for the popup, leaves it alone. The log prompt's sound plays
   *  on change (`useLogPromptSound`). */
  autoLoggedTick?: number
  /** The last contact logged with the park or summit its station's live spot named; `tick` moves
   *  with each. Absent until there is one. */
  spottedParkLogged?: { tick: number; call: string; program: string; reference: string } | null
  /** Bumped on every band change, by any route (a move within one band never bumps it). The
   * cockpits clear their call boxes on change: the FT8/FT4 DX call and grid, the JS8 To box,
   * the JTTY Call box and the log strip's un-logged call. */
  bandChangeTick?: number
  /** Bumped on every change to the log by ANY writer — the shack, a Remote browser, another
   * instance, a connector stamp. The Logbook reloads its list on change. */
  logTick?: number
  /** Bumped each time a spot is worked — App navigates to `workView`'s cockpit
   * on change (lets a pop-out window's click land the main window there). */
  workTick?: number
  /** The section the last Work told `work_spot` ('digital', 'phone', 'cw', 'rtty', 'keyboard' for
   *  PSK, 'js8'): App opens the screen it names (`workHintView`). */
  workView?: string | null
  /** The last worked spot's callsign — a pop-out window's click prefills the log Call from this. */
  workCall?: string | null
  /** The park or summit of the last worked spot, when a Needed row named one: the log line fills it
   *  with `workCall`. Never a hunt. Absent when there is none. */
  workPark?: { program: string; reference: string } | null
  /** The last Work came from afar (a computer driving this station) and entered its section without
   *  arming Enable TX: App opens its cockpit without re-asserting the section, which from the
   *  station's own screen would arm the latch. Absent for a Work made at the station. */
  workAfar?: boolean
  /** Moves on with every change to the cluster and RBN spots: a window reads them, and the needs, then
   *  (features/spotFeed). Absent until the first spot and from a station older than it. */
  spotsRev?: number
  /** Pending one-click POTA/SOTA hunt (next QSO with this call auto-tags). */
  /** `states`: where the hunted park or summit is ("US-ND"; two or more for a park on a state
   *  line), absent when the hunt could not place it. */
  hunt?: { program: string; reference: string; call: string; states?: string[] } | null
  /** The activation running now (the strip, the log form's POTA dupe badge). Null = none. */
  activation?: Activation | null
  /** Coordinated-QSY status — present only while the opt-in feature is enabled. */
  qsy?: QsyStatus | null
  /** Session count of IR-HARQ rescues (decodes recovered by combining
   * retransmissions). Drives the HARQ stats readout. */
  harqRescues: number
  /** A completed QSO awaiting confirm-before-log (WSJT-X "Prompt me to log
   * QSO"). Present with promptToLog on, and whatever it says for a contact that may only be
   * offered (our 73 after a click on the station's RR73 or RRR); drives the confirm popup. */
  pendingLog?: LoggedQso | null
  /** How many contacts have been logged WITHOUT the operator's confirmation since they last
   * answered the popup, because the confirm-before-log queue was full (the cap logs the
   * oldest WAITING contact rather than losing it). The popup shows this; the Connections log
   * carries the same event with the call, band, mode and time.
   *
   * Answering the popup — confirm OR discard — resets it to 0, because that is the
   * acknowledgement. NOT a session total: a number that never cleared would leave a warning
   * on screen forever after one cap event. Absent/0 = nothing was logged unreviewed, which is
   * also what a relaunch shows, since the count is session-scoped while the queue is not. */
  pendingLogsAutoLogged?: number
  /** Identifies the held contact the popup is showing — the HEAD of the queue. It changes
   *  whenever the head does (confirm, discard, restore, replacement), and rides back with
   *  confirm/discard on EVERY transport: the engine refuses an answer that names a different
   *  hold, so an answer can never be applied to a contact the operator was not looking at. */
  pendingQsoLogKey?: string | null
  /** How many MORE completed contacts are queued behind the one the popup shows (operator
   *  ruling 2026-09-19: queue them, never replace). 0 or absent = this is the only one. */
  pendingLogsWaiting?: number
  /** How many finished contacts wait for Log QSO with Auto-log and the popup both off (ones a
   *  click, Call CQ or a mode change replaced): the Log button shows the count. Absent/0 = none. */
  logQsoWaiting?: number
  /** Last connector auto-upload outcome (QRZ/ClubLog/eQSL) from the backend
   * upload funnel; uploadTick bumps per outcome so the UI toasts it. */
  uploadNote?: string | null
  uploadOk?: boolean
  uploadTick?: number
  /** Why the logbook database is not in use this session: set at launch when it could not be
   *  opened, and the session then keeps the log in log.adi. Null while the database owns the
   *  log; absent from a station older than the database. */
  logStoreProblem?: LogStoreProblem | null
  /** Changes to the logbook the database refused, which the station holds in memory: sent
   *  again when the refusal can pass, held for the quit when it cannot. Null while every change
   *  is in the database or on its way there; absent from a station older than the re-send. */
  logSaveTrouble?: LogSaveTrouble | null
  /** Contacts kept on the station's computer for a log that is not the one open. Absent while there
   *  are none, from the Remote, which never receives these folders, and from a station older than
   *  the rule. */
  logWaits?: LogWaits[]
  /** Files this run could not read and KEPT rather than save over (tempo_core::keep_aside).
   *  Empty on a healthy launch; absent from the Remote, which never receives these paths, and
   *  from a station older than the rule. */
  keptFiles?: KeptFile[]
  /** Parsec presence mode (Settings ▸ Radio ▸ Transmit limits & sharing). Null while it is
   *  switched off, which is the default; absent from a station older than the mode. */
  parsecPresence?: ParsecPresence | null
  /** The transmitter alarms the operator has not dismissed, oldest first (dismiss_tx_alarm).
   *  Absent while there are none, and from a station older than the alarm. */
  txAlarms?: TxAlarm[]
  /** The contest strip's contact in progress, the same in the main window and the contest
   *  logger window while that window is open. Absent while it is closed, from the Remote (which
   *  never receives it), and from a station older than the logger window. */
  contestEntry?: ContestEntryShared
  /** The CQ the contest's Running calls, as it goes on the air ("CQ FD K1ABC FN42"), while a
   *  contest runs whose own FT8/FT4 messages apply and that WSJT-X has an activity for, for a
   *  standard call (`Engine::contest_running_cq`): the Tx6 row shows it then and calls it through
   *  the contest's Running, as Call CQ does. Absent everywhere else, from the Remote (which never
   *  receives it), and from an older station. */
  contestCq?: string
  /** A contest runs whose Running calls the CQ typed in the Tx6 row, where WSJT-X has no activity
   *  for it (`Engine::contest_cq_typed`): the row stays the operator's, and Tx 6 and Call CQ hand
   *  its direction to that Running. Absent everywhere else, from the Remote, and from an older
   *  station. */
  contestCqTyped?: boolean
  /** The CQ word Tx6 carries ("DX", "POTA", "040"), WSJT-X's `m_CQtype`, as the engine holds it
   *  (`Engine::set_cq_type`, and a POTA or SOTA activation's): the dock's CQ chip follows it.
   *  Absent for a plain CQ, and from an older station. */
  cqType?: string | null
  /** The over the contest's sequencer sends next while a contest runs (`Engine::contest_tx_now`):
   *  the Operate strip's TX line there, as `qso.txNow` is outside one. Absent everywhere else, from
   *  the Remote, and from an older station. */
  contestTxNow?: string
  /** The text of the slot over on the air (`Engine::tx_on_air`), while it is: the Operate strip's
   *  TX line until the over ends. Absent between overs, and from an older station. */
  txOnAir?: string | null
  /** FreeDV's own app beside Nexus (`tempo_app::freedv`): its two listeners, the last contact it
   *  logged, the last refusal and the calls it heard. Absent while neither listener is wanted,
   *  from the Remote, and from an older station. */
  freedv?: FreedvState
  /** FreeDV inside Nexus itself, a mode of the Phone screen. Absent from a station that has no such
   *  mode: the Phone screen then draws no FreeDV button, pane or mark. */
  freedvNative?: FreedvNative
}

/** FreeDV as a mode of the Phone screen (features/freedvNative reads it). Received values are smoothed by the
 *  station; every `…Unix` is this station's own clock, in seconds. */
export interface FreedvNative {
  /** FreeDV is Phone's mode now. */
  selected: boolean
  /** The FreeDV program Nexus runs: `notAnswering` = it runs, but no status came for 1 s while it was given audio;
   *  `gaveUp` = it did not come back after 3 tries, and the radio's plain sound is in the speaker again; `absent` = not in this build. */
  helper: 'off' | 'starting' | 'ready' | 'notAnswering' | 'restarting' | 'gaveUp' | 'absent'
  /** While `restarting`: seconds to the next try, and which try it is (1 to 3). */
  retryInSecs: number | null
  attempt: number | null
  /** The last thing the program said before it stopped. */
  lastWords: string | null
  /** It hears and sends callsigns. */
  callsigns: boolean
  inSync: boolean
  /** Signal to noise in 3 kHz, in dB; null out of sync. */
  snrDb: number | null
  /** Where the signal's middle is against 1500 Hz: positive = the signal is high. Null out of sync. */
  offsetHz: number | null
  /** A signal is there but too far off to lock: 1 above, -1 below, 0 none. */
  mistuned: -1 | 0 | 1
  /** In sync for 15 s without a break and without a call: a signal tuned right brings its call sooner, one tuned
   *  about 100 Hz off never does, and its voice is garbled. */
  callOverdue: boolean
  /** When the other station's over last ended, and whose it was. */
  overEndedUnix: number | null
  overEndedCall: string | null
  squelchOpen: boolean
  /** null = the squelch is off. */
  squelchDb: number | null
  /** The speaker plays the undecoded band. */
  hearBand: boolean
  /** The call heard in the over being received, and whether it was heard twice without doubt. */
  liveCall: string | null
  liveCallSure: boolean
  /** The calls heard this session, newest first. */
  heard: FreedvNativeHeard[]
  /** Times in the last minute the computer did not keep up. */
  gapsLastMinute: number
  speakerOn: boolean
  micOk: boolean
  txState: 'idle' | 'armed' | 'onAir' | 'tail'
  overStartUnix: number | null
  /** This over has carried the operator's call. */
  callSent: boolean
  /** When an over ended before it had carried the call. */
  shortOverUnix: number | null
  /** The loudest the microphone brings now, in dB of full scale, before anything is done to it. Null: it is not open;
   *  Nexus opens it for an over only. */
  micDb: number | null
  /** What the microphone of this over, or of the last one, was like. Null: not known yet. */
  micWord: 'quiet' | 'good' | 'loud' | null
  /** Nexus brings the voice to its level (`Settings.radev2MicLevel`). */
  micLeveled: boolean
  /** Why a press of PTT is refused in FreeDV now. `notYet`: this way of keying never sends it. */
  refusal: 'notYet' | 'licence' | 'txOff' | 'noCall' | 'notRunning' | 'noMic' | null
  /** The channels of FreeDV's list on every band, while this is the mode. `locked`: why it cannot be picked; `check`:
   *  some countries do not allow it, and Nexus does not know whether the station's does. */
  channels: { band: string; mhz: number; locked: 'license' | 'country' | null; check: boolean }[]
}

/** One call FreeDV inside Nexus heard this session. */
export interface FreedvNativeHeard {
  call: string
  /** The best signal it was heard at. */
  snrDb: number
  lastUnix: number
  /** How often it was heard in one over without doubt, at least 1: noise can look like a call, once. */
  times: number
  /** So far it was only heard with the program's own doubt about the call: it counts as heard once, however often,
   *  until it is heard again without that mark. */
  uncertain: boolean
  frequencyHz: number | null
}

/** What the screens show of FreeDV's app beside Nexus (`FreedvDto`). */
export interface FreedvState {
  /** The port the contact listener is bound to on 127.0.0.1, while it is. */
  logPort: number | null
  /** Why the contact listener is not listening, when its bind was refused. */
  logError: string | null
  /** When FreeDV last sent anything on the contact port (Unix seconds). */
  aliveUnix: number | null
  /** The last contact FreeDV logged, as the screen names it. */
  lastContact: string | null
  lastContactUnix: number | null
  /** The last contact refused, and why. */
  notice: string | null
  heardPort: number | null
  heardError: string | null
  /** The calls FreeDV heard this session, newest first. */
  heard: FreedvHeard[]
  /** The contact port is bound on every adapter ("Accept from devices on my network"). */
  logLan?: boolean
  /** The program the last contact added through the contact port came from (FreeDV, WSJT-X,
   *  N1MM, a network device's address), its call and when. */
  intakeProgram?: string | null
  intakeCall?: string | null
  intakeUnix?: number | null
  /** Moves once per contact added through the contact port: the shell toasts each. */
  intakeTick?: number
}

/** One call FreeDV heard. */
export interface FreedvHeard {
  call: string
  /** FreeDV's mode name (RADEV1); empty when it did not say. */
  mode: string
  snr: number | null
  frequencyHz: number | null
  heardUnix: number
}

/** The contest strip's contact in progress, shared by the main window and the contest logger
 *  window (the engine's `contest_entry.rs`; the strip's half is `features/contestEntryShare.ts`). */
export interface ContestEntryShared {
  /** Bumped by every change: a window shows the entry as of this rev. */
  rev: number
  /** Which contact the entry holds: the number logged from it since the window opened. Every log
   *  moves it on, and a put names the contact it was made on. */
  contact: number
  /** The Call box, as typed. */
  call: string
  /** The received boxes by slot id, as typed. A box nobody has touched is absent. */
  fields: Record<string, string>
  /** The strip's marks (the call-history fill, the take-back line): kept by the engine, read only
   *  by `features/contestEntryShare.ts`. */
  marks: unknown
}

/** What a FlexRadio reports about its own tune carrier (mirror of the Rust FlexTune,
 *  `RadioStatus.flexTune`). Read and shown; Nexus writes neither. */
export interface FlexTune {
  /** The radio's tune power, 0–100 %, as SmartSDR sets it; null until the radio reports it. */
  powerPct?: number | null
  /** The radio's own transmit timeout in milliseconds, 0 when it is off; null until reported. */
  txTimeoutMs?: number | null
}

/** Which kind of problem the station's audio-error line reports (mirror of the Rust
 *  AudioErrorKind, by its wire names). The words and the tier are the UI's, in
 *  features/audioError.ts. */
export type AudioErrorKind =
  | 'engineStopped'
  | 'soundCard'
  | 'noReceiveAudio'
  | 'ptt'
  | 'pttUnconfirmed'
  | 'unkeyUnconfirmed'
  | 'splitOffHeld'
  | 'flexAudio'
  | 'flexAddress'
  | 'monitor'
  | 'voiceMic'
  | 'recording'
  | 'decodeCrash'

/** The TCI server while it is switched on (mirror of the Rust TciServerStatus,
 *  `RadioStatus.tciServer`). */
export interface TciServerStatus {
  /** The port programs connect to on the station's computer (127.0.0.1 and ::1) while it serves:
   *  the one asked for, or the next one when another Nexus window holds that. Null while it cannot
   *  serve. */
  port: number | null
  /** Why it is not serving although switched on, in the station's words; null while it serves. */
  error: string | null
  /** The programs connected now, in the order they connected. */
  programs: TciProgramStatus[]
  /** Moves on with every change to the spots programs sent, so a window asks for them
   *  (`getTciSpots`) only when they changed; 0 until the first. Absent from an older station. */
  spots?: number
}

/** One program connected to the TCI server (mirror of the Rust TciProgramStatus). */
export interface TciProgramStatus {
  /** Its number, from 1 in the order programs connected; what a Disconnect names. */
  id: number
  /** Where it connects from (`127.0.0.1:53412`). TCI carries no program name. */
  peer: string
  /** It is being sent receive audio. */
  audio: boolean
  /** A key of its was admitted and has not ended. */
  keyed: boolean
  /** The last thing Nexus refused it, in the station's connection-log words; null when nothing. */
  refused: string | null
}

/** What is shown beside the ATU while Nexus's Flex client runs a FlexRadio's own tuner (mirror of
 *  the Rust FlexAtu, `RadioStatus.flexAtu`). Read and shown; Nexus writes none of it. */
export interface FlexAtu {
  /** The radio's tune power and transmit timeout, as beside Tune. */
  tune: FlexTune
  /** The radio's ATU status in its own word (`TUNE_SUCCESSFUL`, `TUNE_FAIL`, …): data, never
   *  translated. Null until the radio reports one. */
  status?: string | null
  /** Why the last ATU press started no cycle, in the station's words (the radio's refusal with its
   *  code, or the client's): data, shown as it is. Null once a press goes out. */
  refused?: string | null
}

/** A slot over's key the radio did not accept (mirror of the Rust SlotKeyRefused). The words are
 *  the UI's, in features/slotKeyRefused.ts. */
export interface SlotKeyRefused {
  /** When it happened (unix seconds). */
  at: number
  /** What came back for the key, in the rig link's own words: data, never translated. */
  why: string
  /** Set when Nexus's own Flex client kept the key off the air itself, for where the radio takes
   *  its transmit audio from: the lane then says that in its own words. Absent otherwise. */
  flexAudio?: FlexAudioRefusal | null
  /** Set when Nexus kept the key off the air itself because the sound card's transmit audio output
   *  would not open (`why` is then the sound card's own error): the lane says that in its own
   *  words. Absent otherwise. */
  txAudioFailed?: boolean
  /** Set when Nexus kept the key off the air itself because the radio did not take Split
   *  Operation's TX frequency (`why` is then the rig link's answer to that write): the lane says
   *  that in its own words. Absent otherwise. */
  splitFailed?: boolean
  /** With splitFailed: Nexus could not confirm the radio's SPLIT is off after letting go of its
   *  own split, so the lane says how to clear it. Absent otherwise. */
  splitOffUnconfirmed?: boolean
  /** With splitFailed: Split operation Fake It read the radio's SPLIT on, so the lane says to turn
   *  it off on the radio. Absent otherwise. */
  splitReadsOn?: boolean
  /** With splitReadsOn: that ON is only remembered (Nexus could not read the split for this
   *  over), so the lane points at the CAT connection too. Absent otherwise. */
  splitOnRemembered?: boolean
  /** With splitReadsOn: that ON is OmniRig's answer for a split it has not read yet, so the radio
   *  may well be simplex and the lane says OmniRig has not read it. Absent otherwise. */
  splitUnread?: boolean
  /** Set when Nexus kept the key off the air itself because the radio did not take Nexus's mode,
   *  or the frequency behind it, again before the over (`why` names both, with the rig link's
   *  answer): the lane has its own headline and words. Absent otherwise. */
  modeFailed?: boolean
}

/** Why Nexus's own Flex client kept a slot over's key off the air (mirror of the Rust
 *  FlexAudioRefusal). */
export interface FlexAudioRefusal {
  /** The transmit slice's mode, in the radio's own word (DIGU): data, never translated. */
  mode: string
  /** `notYetDax`: native audio is on, and the radio does not take its transmit audio from Nexus's
   *  DAX yet. `daxUnfed`: native audio is off, and the radio still takes its transmit audio from
   *  the DAX Nexus set, which nothing feeds until its mic input is back. `micNotBack`: a voice
   *  over, and the radio still takes its transmit audio from the DAX Nexus set in place of its
   *  mic input (the PTT press's, in PttRefused). */
  cause: 'notYetDax' | 'daxUnfed' | 'micNotBack'
}

/** The operator's PTT press Nexus's own Flex client kept off the air because the radio still took
 *  its transmit audio from the DAX Nexus set, not its mic (mirror of the Rust PttRefused). The
 *  words are the UI's, in features/pttRefused.ts. */
export interface PttRefused {
  /** When it happened (unix seconds). */
  at: number
  /** The transmit slice's mode, in the radio's own word (USB): data, never translated. */
  mode: string
}

/** A voice-keyer message Nexus's own Flex client dropped without keying the radio (mirror of the
 *  Rust VoiceDropped). The words are the UI's, in features/voiceDropped.ts. */
export interface VoiceDropped {
  /** When it happened (unix seconds). */
  at: number
  /** `noDax`: the radio did not take its transmit audio from DAX within 2 seconds of the press, or
   *  no longer took it when the message was to key. `keyed`: something else keyed the radio, or held
   *  the transmitter, before the message could key. */
  cause: 'noDax' | 'keyed'
}

/** An ATU press the button accepted that came to nothing in the radio loop (mirror of the Rust
 *  AtuFailed). The words are the UI's, in features/atuFailed.ts. */
export interface AtuFailed {
  /** When it happened (unix seconds). */
  at: number
  /** `dropped`: nothing was sent (stale, a gate closed, the connection was changing over).
   *  `refused`: the radio answered with an error. `noAnswer`: it went out and nothing came back. */
  cause: 'dropped' | 'refused' | 'noAnswer'
  /** Why a dropped press was dropped, in the station's words (English, as the gate wrote it). */
  why?: string | null
  /** `noAnswer` only: the Digital section stood transmit down in case the radio is tuning. */
  stoodDown?: boolean
}

/** A slot over's unkey the radio did not accept (mirror of the Rust SlotUnkeyFailed). The words
 *  are the UI's, in features/slotUnkeyFailed.ts. */
export interface SlotUnkeyFailed {
  /** When it happened (unix seconds). */
  at: number
  /** What came back for the unkey, in the rig link's own words: data, never translated. */
  why: string
}

/** WSJT-X is the chosen signal source and its UDP address could not be opened (mirror of the Rust
 *  CompanionNotOpened). The words are the UI's, in features/companionNotOpened.ts. */
export interface CompanionNotOpened {
  addr: string
  /** Another program had the port. Which one, the system does not say. */
  inUse: boolean
  /** The system's own error: data, never translated. */
  why: string
}

/** A slot over the station ended part way through because its audio stopped reaching the radio
 *  (mirror of the Rust SlotAudioLost). The words are the UI's, in features/slotAudioLost.ts. */
export interface SlotAudioLost {
  /** When it happened (unix seconds). */
  at: number
}

/** The last FT8 or FT4 over the station dropped because the radio keyed it only after its period
 *  had ended (mirror of the Rust SlotOverDropped). The words are the UI's, in
 *  features/slotOverDropped.ts. */
export interface SlotOverDropped {
  /** When it happened (unix seconds). */
  at: number
  /** How long after the period's end the radio keyed it ("1.2 s"): data, never translated. */
  late: string
  /** How many in a row, this one included. */
  count: number
}

/** What Parsec presence mode knows (mirror of the Rust ParsecPresenceDto). Tokens only — the
 *  words are the UI's, in features/parsecPresence.ts. */
export interface ParsecPresence {
  /** What the watcher last found in Parsec's log: 'starting' (not read yet) | 'connected' |
   *  'notConnected' | 'unreadable'. */
  status: string
  /** When presence mode last stopped a transmission (unix seconds). Kept until the operator
   *  transmits again, so the reason is still on screen when they reconnect. */
  stoppedAt: number | null
  /** What that stop ended: 'tune' | 'ptt' | 'rtty' | 'psk'. */
  stopped: string[]
}

/** A transmitter alarm, on screen until the operator dismisses it (mirror of the Rust TxAlarm). */
export interface TxAlarm {
  /** What dismiss_tx_alarm clears: this alarm, never one raised since. */
  id: number
  /** The station's own words, as its CAT status said them. */
  text: string
  /** The radio it is about, and that radio's name when it was raised ('' when it has none). */
  radioId: number
  radioName: string
  /** When it was raised (unix ms). */
  atMs: number
  /** Words the screen has for this alarm in every language, in place of `text` (mirror of the Rust
   *  TxAlarmWords); absent for an alarm in the station's own words. */
  words?: 'unkeyLeftUnconfirmed'
}

/** A file the station could not read, and kept (mirror of the Rust KeptFile). */
export interface KeptFile {
  /** Which store: 'pendingQso', … (tokens; the words are the UI's). */
  store: string
  /** Where the file is now: the name it was moved aside to, or its own path when it could not
   *  be moved. */
  path: string
  /** It could not be moved, so it is where it was and nothing writes over it this run. */
  keptInPlace: boolean
}

/** Why the logbook database could not be opened at launch (mirror of the Rust
 *  LogStoreProblem). */
export interface LogStoreProblem {
  /** The data folder is on network storage — the one cause the operator fixes in Settings. */
  networkFolder: boolean
  /** Why, as the station's diagnostic log records it (English, from the station). */
  reason: string
  /** log.adi cannot be kept in its place either: this session's contacts are in memory only. Absent
   *  from a station that does not say. */
  notKept?: boolean
}

/** Changes the logbook database refused, held in the station's memory (mirror of the Rust
 *  LogSaveTrouble). */
export interface LogSaveTrouble {
  /** Being sent again: refused for a reason that can pass (another program holding the
   *  database, a full or failing disk). */
  retrying: number
  /** Refused for what they are: kept until the quit, which asks about them. */
  held: number
  /** The latest refusal, as the station's diagnostic log records it (English). */
  reason: string
  /** The log's folder cannot be reached or has another log in it, and what was logged since is on the
   *  station's disk. Absent otherwise. */
  away?: LogWaits
}

/** Contacts kept until the log they are for can take them (mirror of the Rust LogWaits). */
export interface LogWaits {
  /** The log's folder. */
  folder: string
  contacts: number
}

// ── Program section (radio programming): repeater search + channel projects ──
// DTO mirrors of crates/propagation/src/{repeaters,memchan}.rs (serde camelCase)
// and the src-tauri radioprog commands. Keys MUST match the Rust serde names.

/** One repeater from a directory search, normalized across sources. */
export interface RepeaterRecord {
  /** The directory: 'rsgb' (the UK coordinator's list), 'repeaterbook' or 'hearham'. */
  source: 'rsgb' | 'repeaterbook' | 'hearham'
  sourceId: string
  callsign: string
  /** Repeater output (you listen here), MHz. */
  outputMhz: number
  /** Repeater input (you transmit here), MHz. */
  inputMhz: number
  ctcssEncHz?: number | null
  ctcssDecHz?: number | null
  dcs?: number | null
  /** The downlink's DCS code, when the source gives one; the same code as `dcs` = both ways. */
  dcsDec?: number | null
  lat: number
  lon: number
  city: string
  county: string
  state: string
  fm: boolean
  dmr: boolean
  dstar: boolean
  fusion: boolean
  dmrColorCode?: number | null
  bandwidthKhz?: number | null
  operational: boolean
  openUse: boolean
  /** The source's own date for this entry, as it writes it (RepeaterBook's "Last Update",
   * `2026-05-14`). Absent when it gives none: hearham and the RSGB list have no per-machine date. */
  updated?: string | null
  /** How the machine links beyond its own coverage (`repeaters::Link`): hearham's internet node,
   * on the network its directory names. Absent when there is none. */
  links?: RepeaterLink[]
  distanceKm: number
  bearingDeg: number
}

/** One way onto a machine beyond its own coverage: the network (`allStar`, `irlp`, `dmrId` = the
 * machine's DMR ID, `node` = a node whose network the directory does not name) and the number. */
export interface RepeaterLink {
  network: 'allStar' | 'irlp' | 'dmrId' | 'node'
  node: string
}

/** One directory row behind a merged machine (`repeaters::SourceRef`). */
export interface RepeaterSourceRef {
  source: RepeaterRecord['source']
  sourceId: string
  /** The channel id this row gives, so a channel saved from any of a machine's rows finds it. */
  channelId: string
  updated?: string | null
}

/** A field a machine's sources disagree on (`repeaters::Disagreement`): what each said, as
 * tokens ("88.5", "D023", "438.525", "FM+DMR", "CC1"). The FIRST is the value the row programs;
 * the rest are shown beside it, never silently dropped. */
export interface RepeaterDisagreement {
  field: 'tone' | 'input' | 'mode' | 'colorCode'
  said: { source: RepeaterRecord['source']; value: string }[]
}

/** One search row: one MACHINE after the merge (one row per machine, every source kept) as the
 * record (display) + the ready-to-add channel (derived in the tested Rust domain — never
 * re-derived in TS). */
export interface RepeaterSearchRow {
  record: RepeaterRecord
  channel: ProgChannel
  /** Every directory row behind this machine, the one it programs from first. */
  sources: RepeaterSourceRef[]
  /** Fields those rows disagree on: shown on the row, never silently resolved. */
  disagreements: RepeaterDisagreement[]
  /** On a route search: how far along the route the machine is, km from the start. The record's
   * distance and bearing are then from its nearest point of the route. */
  alongKm?: number | null
  /** Where Program's map puts the machine: its hearham row's own place, callsign, output and town,
   * never the record's (which may be RepeaterBook's or RSGB's). Absent when no hearham row lists
   * it, and then the map leaves it off. */
  map?: RepeaterMapPoint | null
}

/** A machine on Program's map, from its hearham row alone (propagation::repeaters::MapPoint). */
export interface RepeaterMapPoint {
  lat: number
  lon: number
  callsign: string
  outputMhz: number
  city: string
}

/** One directory a search read, and how old its list is. */
export interface RepeaterListStamp {
  source: RepeaterRecord['source']
  /** The list's fetch time (unix secs): its age stamp, and the date of a row with none. */
  fetchedUtc: number
  /** True when a fetch failed/rate-limited and stale cache was served. */
  stale: boolean
}

/** A repeater search response: the directories it read + rows (nearest first, or in order along
 * the route). */
export interface RepeaterSearchResult {
  /** A route search: the rows are the corridor's, in order along the route. Absent = a radius
   * search. */
  route?: boolean
  /** Every directory this search read, in precedence order (RSGB, RepeaterBook, hearham). */
  lists: RepeaterListStamp[]
  /**
   * A major band ("2 m", "70 cm", "2 m or 70 cm") the source lists nothing on
   * here while listing other machines — hearham has real rural holes, and a
   * channel list missing a whole band looks complete when it isn't. Only ever
   * set on the hearham path.
   */
  coverageGap: string | null
  /**
   * States this search planned to read but heard nothing from (2-letter codes).
   * A directory that failed to fetch leaves a SHORT list that otherwise looks
   * complete, so the panel has to name the absent state rather than let it read
   * as "there are no repeaters near you": all of them when RepeaterBook refused the
   * operator's token or did not answer. Empty with no token stored and on a route,
   * when RepeaterBook is not asked.
   */
  missingStates: string[]
  /** A UK origin whose RSGB list could not be read (the endpoint is a beta): the rows are
   * hearham's alone, and the panel says so. */
  rsgbUnavailable: boolean
  /** The hearham list could not be read while another directory answered: the rows are that
   * directory's alone, and the panel says so, in the list's place when nothing is shown, since
   * the area is then not known to be empty. Absent from a station that predates it. */
  hearhamUnavailable?: boolean
  /** Locator squares the radius reaches that RSGB was not asked about (nine per search are). */
  rsgbBeyond: string[]
  /** A route with an end in the US: the panel points to RepeaterBook's own route search, since a
   * route shows nothing of RepeaterBook here. Absent from a station that predates it. */
  rbRouteSearch?: boolean
  rows: RepeaterSearchRow[]
}

/** One geocoding candidate (OSM Nominatim). */
export interface GeoCandidate {
  displayName: string
  lat: number
  lon: number
}

/** One memory channel (mirror of propagation::memchan::Channel). */
export interface ProgChannel {
  id: string
  name: string
  rxMhz: number
  duplex: 'simplex' | 'plus' | 'minus' | 'split'
  offsetMhz: number
  toneMode: 'none' | 'tone' | 'tsql' | 'dtcs'
  rtoneHz: number
  ctoneHz: number
  dtcsCode: number
  /** With toneMode 'dtcs': the code on transmit only, the receiver open (CHIRP Cross "DTCS->"). */
  dtcsTxOnly?: boolean
  mode: 'fm' | 'nfm' | 'am' | 'dmr' | 'dstar' | 'fusion'
  comment: string
  /** How the machine links beyond its own coverage ("IRLP 3570", "DMR ID 314158"): tokens the
   *  exports write after the comment (`Channel::export_comment`). Absent when there are none. */
  links?: string[]
  dmrColorCode?: number | null
  dmrTimeslot?: number | null
  dmrTalkgroup?: number | null
  dstarRpt1?: string | null
  dstarRpt2?: string | null
  source?: { source: string; sourceId: string; callsign: string } | null
}

/** Program could not read its saved-projects file this run (mirror of src-tauri's
 * `RadioProgFileNotice`). The file is never deleted or saved over. */
export interface RadioProgFileNotice {
  /** Where the file is now: the timestamped name it was moved aside to, or its own path when it
   * could not be moved. */
  path: string
  /** It could not be moved, so it is still radioprog.json and Program refuses to save over it. */
  keptInPlace: boolean
}

/** Where a programming project's repeaters were searched from. */
export interface ProgOrigin {
  kind: 'station' | 'grid' | 'city'
  grid: string
  label: string
  lat: number
  lon: number
}

/** One saved programming project (a curated channel list). */
export interface RadioProgProject {
  id: string
  name: string
  createdUtc: number
  updatedUtc: number
  origin: ProgOrigin
  radiusKm: number
  channels: ProgChannel[]
}

/** Why a computer-microphone over ended or never keyed (`PcMicCause`, crates/tempo-app/src/dto.rs).
 *  The operator's words are in features/pcMic.ts. */
export type PcMicCause =
  | 'noDevice'
  | 'sameAsReceive'
  | 'openFailed'
  | 'deviceLost'
  | 'noAudio'
  | 'radioSlow'
  | 'stationSlow'
  | 'silent'
  | 'ceiling'
  | 'watchdog'
  | 'busy'
  | 'flexMic'
  | 'radioReceive'
  | 'loopback'
  | 'gateDown'
  | 'interrupted'
  | 'keyRefused'
  | 'txAudio'
  | 'unsure'

export interface PcMicEnded {
  /** When, in Unix seconds. */
  at: number
  cause: PcMicCause
}
