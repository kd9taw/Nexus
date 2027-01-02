// THE CENSUS FIXTURES: the station states the control census renders the real App in.
//
//   bare        a rig that answers CAT and nothing else: no DSP readings, no ATU, one receiver, no
//               scope stream, no rotator, no amplifier. What a cockpit draws for the least capable
//               radio it supports.
//   capable     every rig-dependent control there is: each DSP reading reported, an ATU, a confirmed
//               commandable sub receiver, a scope stream, a rotator that answers and a linked
//               amplifier; plus the data that row and card controls draw beside: a 40-contact log,
//               decodes and stations, a QSO in progress, three cluster spots, three needs, the
//               propagation snapshot with a DXpedition in each list, four memories, three programming
//               channels, POTA feeds, awards, journey, statistics and satellites. Its settings name the
//               station's grid square (the snapshot's), so the screens that plan from it draw their
//               plans (Satellites' passes, Repeaters' search), and a Repeaters search answers with
//               three machines, so its result rows are walked. The contest calendar has two contests, one of them
//               one Nexus logs.
//   contest     `capable`, with ARRL Field Day running.
//   activation  `capable`, with a POTA activation on the air.
//   satpass     `capable`, with a satellite pass in progress and the bird list loaded.
//   transmitting `capable`, with the station on the air (the snapshot says TX on; nothing is sent).
//   issPath     `capable`, with APRS on the ISS channel and a path the ISS ignores (WIDE1-1), the radio on the
//               channel: the strip's note offers "Use ARISS".
//   ownLog      `capable`, in a window on its profile's own logbook with no window of the station open: the strip about
//               the contacts other programs send, with its Hide.
//
// A fixture is DATA only: the snapshot the backend would send, the answers its api calls would give,
// the settings and the storage keys. Nothing here asserts. The census's manifest is a function of
// these fixtures and the UI, so changing a fixture changes the manifest (regenerate it in the same
// commit, and say why in the message).
import type { AppSnapshot, LoggedQso, SatDetail, SatPass, SatTrackStatus, SatView } from '../types'
import { APP_SNAPSHOT } from '../appCockpits.testkit'
import defaults from '../components/__fixtures__/defaultSettings.json'
import { answerAs } from '../features/logAnswers.testkit'
import type { LogQuestion } from '../features/logAnswers'
// Captured station answers, as the hosted pages' tests replay them.
import insights from '../remote-web/__fixtures__/insights.json'
import fieldDay from '../remote-web/__fixtures__/field-day.json'
import ota from '../remote-web/__fixtures__/ota.json'
import connect from '../remote-web/__fixtures__/navigation-connect.json'
import dxpeditions from '../remote-web/__fixtures__/dxpeditions.json'
import memories from '../remote-web/__fixtures__/memories.json'
import programming from '../remote-web/__fixtures__/configuration-programming.json'

export type FixtureId = 'bare' | 'capable' | 'contest' | 'activation' | 'satpass' | 'transmitting' | 'issPath' | 'ownLog'
export const FIXTURE_IDS: readonly FixtureId[] = ['bare', 'capable', 'contest', 'activation', 'satpass', 'transmitting', 'issPath', 'ownLog']

type Answer = (...args: unknown[]) => unknown
export interface Fixture {
  snapshot: AppSnapshot
  /** Api answers that differ from the shared boot answers. */
  answers: Record<string, Answer>
  /** Extra localStorage keys, set before App mounts. */
  storage: Record<string, string>
}

/** The fixed instant every census render sees as "now", so clocks, ages and countdowns read alike
 *  on every run: two hours into ARRL Field Day 2027, the event the contest fixture runs. */
export const CENSUS_NOW = Date.UTC(2027, 5, 26, 20, 0, 0)
const NOW_S = Math.floor(CENSUS_NOW / 1000)

const answer = (value: unknown): Answer => async () => structuredClone(value)

// ── shared sample data ───────────────────────────────────────────────────────────────────────────

const CALLS = ['DL1XYZ', 'JA1ABC', 'VK3DEF', 'G4ABC', 'EA8XX', 'K1ABC', 'W5XYZ', 'PY2AB']
const GRIDS = ['JO62', 'PM95', 'QF22', 'IO91', 'IL18', 'FN42', 'EM12', 'GG66']

const DECODES = CALLS.map((c, i) => ({
  from: c,
  snr: -20 + i * 3,
  dtSec: 0.1,
  freqHz: 400 + i * 250,
  message: i % 2 === 0 ? `CQ ${c} ${GRIDS[i]}` : i === 3 ? `KD9TAW ${c} -12` : `K1ABC ${c} R-05`,
  isCq: i % 2 === 0,
  directedToMe: i === 3,
  worked: i === 5,
  country: 'United States',
  grid: GRIDS[i],
  newDxcc: i === 2,
  newBand: false,
  tier: 'FT8',
  rv: 0,
}))
const STATIONS = CALLS.map((c, i) => ({
  call: c,
  grid: GRIDS[i],
  snr: -20 + i * 3,
  lastHeardSlot: 0,
  heardCount: 1 + i,
  presence: 'active',
  worked: i === 5,
  country: 'United States',
  tier: 'FT8',
}))

// ── the rigs ─────────────────────────────────────────────────────────────────────────────────────

const BARE_RADIO = {
  ...APP_SNAPSHOT.radio,
  nextSlotMs: 9000,
  timeSyncOk: true,
  rxLevel: 0.2,
  tuning: false,
  txWatchdog: false,
  decodeDepth: 2,
  qsoRecording: false,
  txEven: false,
  holdTxFreq: false,
  source: 'native',
  sourceLabel: 'Native',
}

/** An IC-7610's worth of readings and stages, with an ATU, a commandable Sub, a scope stream and an
 *  SPE amplifier linked. */
const CAPABLE_RADIO = {
  ...BARE_RADIO,
  rigMode: 'USB',
  rigConfirmed: true,
  smeterDb: -93,
  filterWidthHz: 2400,
  attStepsDb: [6, 12, 18],
  attDb: 0,
  preampStepsDb: [1, 2],
  preampDb: 0,
  monitor: false,
  monitorGain: 0.4,
  rfGain: 1,
  afGain: 0.5,
  squelch: 0,
  micGain: 0.5,
  nrLevel: 0.3,
  notchFreqHz: 1500,
  compLevel: 0.35,
  rfPower: 0.5,
  agc: 'fast',
  nb: false,
  nr: false,
  notch: false,
  manualNotch: false,
  comp: true,
  vox: false,
  atu: false,
  atuSwitchOut: true,
  txBwSteps: ['narrow', 'mid', 'wide'],
  txBw: 'mid',
  txProcSwitch: true,
  ratedWatts: 100,
  ritHz: 0,
  xitHz: 0,
  activeVfo: 'A',
  scopeRate: { sweepsPerSec: 25, dropped: 0, speed: 'fast' },
  receivers: {
    main: { id: 'main', stages: { frontEnd: 'own', dsp: 'own', audio: 'own' }, dialMhz: 14.074 },
    sub: { id: 'sub', stages: { frontEnd: 'own', dsp: 'unknown', audio: 'own' }, dialMhz: 14.2 },
    subCapability: 'present',
    subCommandable: true,
  },
  amp: {
    family: 'spe',
    model: '13K',
    linked: true,
    reason: '',
    operate: false,
    transmitting: false,
    outputWatts: 0,
    bandLabel: '20m',
    swr: null,
    swrAtu: null,
    volts: 48,
    amps: 0,
    temp: 31,
    tempCelsius: false,
    alarm: 'none',
    alarmRaised: false,
    warning: '',
    warningRaised: false,
  },
}

const BARE_SNAPSHOT = {
  ...APP_SNAPSHOT,
  radio: BARE_RADIO,
} as unknown as AppSnapshot

const CAPABLE_SNAPSHOT = {
  ...APP_SNAPSHOT,
  radio: CAPABLE_RADIO,
  stations: STATIONS,
  recentDecodes: DECODES,
  qso: { state: 'AwaitReport', dxcall: 'G4ABC', rxReport: -12, running: false, cqRunning: false, txNow: 'G4ABC KD9TAW EN52', txCount: 1 },
} as unknown as AppSnapshot

const BARE_SETTINGS = structuredClone(defaults) as Record<string, unknown>
// A LoTW username too: the log's LoTW confirmations came from somewhere, and while LoTW is not set up
// the Logbook's Upload to LoTW is Set up LoTW instead (features/lotwSetUp).
const CAPABLE_SETTINGS = { ...structuredClone(defaults), mygrid: APP_SNAPSHOT.mygrid, rotatorModel: 202, rotatorHost: '127.0.0.1:4533', lotwUsername: 'K0ABC', freedvList: true } as Record<string, unknown>

// ── the log, awards and statistics ───────────────────────────────────────────────────────────────

const LOG: LoggedQso[] = Array.from({ length: 40 }, (_, n) => ({
  id: `id-${n}`,
  call: CALLS[n % CALLS.length],
  grid: GRIDS[n % GRIDS.length],
  band: n % 2 ? '40m' : '20m',
  freqMhz: n % 2 ? 7.074 : 14.074,
  mode: n % 3 ? 'FT8' : n % 2 ? 'CW' : 'SSB',
  rstSent: '-10',
  rstRcvd: '-12',
  name: 'Pat',
  qth: 'Springfield',
  comment: n % 3 ? null : 'Big signal on the long path',
  notes: null,
  country: 'United States',
  whenUnix: NOW_S - n * 900,
  confirmed: n % 4 === 0,
  awardConfirmed: n % 4 === 0,
  qslRcvd: { card: false, lotw: n % 4 === 0, eqsl: false, qrz: false },
  extra: [],
}))

const JOURNEY = {
  level: 3,
  xp: 240,
  xpIntoLevel: 40,
  xpForLevel: 100,
  totalQsos: LOG.length,
  nextMilestone: { ladderId: 'dxcc', title: 'DXCC', current: 8, target: 10, remaining: 2 },
  firsts: [
    { id: 'first-qso', title: 'First contact', meaning: 'Your first logged contact.', heritage: '', unlocked: true, whenUnix: NOW_S - 86_400, detail: 'DL1XYZ' },
  ],
  ladders: [
    {
      id: 'dxcc',
      title: 'DXCC',
      meaning: 'Countries worked.',
      heritage: '',
      worked: 8,
      confirmed: 2,
      rungs: [{ label: '10', target: 10, tier: 'bronze' }],
      nextRung: { label: '10', target: 10, tier: 'bronze' },
      max: 340,
    },
  ],
  collections: [
    { id: 'continents', title: 'Continents', meaning: 'Every continent.', cells: [{ key: 'EU', label: 'Europe', worked: true, confirmed: false }], worked: 1, total: 6 },
  ],
  feats: [
    { id: 'es-season', title: 'Sporadic-E Summer', meaning: 'Work 6 m over 1000 km.', heritage: '', tier: 'silver', unlocked: true, current: 1, target: 1, unit: 'opening', detail: null, gated: false, gateHint: null },
  ],
  bests: [{ id: 'longest', title: 'Longest distance', value: '16000 km', detail: 'VK3DEF', distanceKm: 16000 }],
  streak: { enabled: true, weeks: 3, activeThisWeek: true },
  marathon: { year: 2027, entities: 8, zones: 5, score: 13, bestYear: 2026, bestScore: 40 },
}

/** A timeline window as the engine answers one: buckets from `first`, `step` seconds wide. */
function timeline(first: number, step: number, n: number) {
  const edges = Array.from({ length: n + 1 }, (_, i) => first + i * step)
  return { edges, modes: [{ label: 'FT8', counts: edges.slice(1).map((_, i) => (i % 3) + 1) }, { label: 'CW', counts: edges.slice(1).map((_, i) => i % 2) }] }
}
const TIMELINE: Record<string, unknown> = {
  pastDay: timeline(NOW_S - 24 * 3_600, 3_600, 24),
  past30Days: timeline(NOW_S - 30 * 86_400, 86_400, 30),
  pastYear: timeline(NOW_S - 360 * 86_400, 30 * 86_400, 12),
}

// ── satellites ───────────────────────────────────────────────────────────────────────────────────

const pass = (over: Partial<SatPass> = {}): SatPass => ({
  name: 'RS-44',
  norad: 44909,
  aosUnix: NOW_S + 720,
  losUnix: NOW_S + 1500,
  maxElDeg: 62,
  aosAzDeg: 100,
  losAzDeg: 260,
  status: 'alive',
  ...over,
})
const SAT_VIEW = (passes: SatPass[]): SatView => ({
  tleAgeDays: 1,
  usableCount: 300,
  agingCount: 0,
  heldBackCount: 0,
  tleFetchedAt: NOW_S - 86_400,
  tleSource: 'mirror',
  birds: [
    { name: 'RS-44', norad: 44909, lat: 10, lon: -80, altKm: 1300, footprintKm: 7000, track: [], status: 'alive', amateur: true },
    { name: 'AO-91', norad: 43017, lat: -20, lon: 30, altKm: 500, footprintKm: 4000, track: [], status: 'alive', amateur: true },
  ],
  passes,
  excluded: [],
})
const transponder = {
  description: 'SSB/CW linear transponder',
  alive: true,
  mode: 'LSB',
  uplinkLowHz: 145_965_000,
  downlinkLowHz: 435_640_000,
  invert: true,
  uplinkHighHz: 145_995_000,
  downlinkHighHz: 435_670_000,
  uplinkMode: 'LSB',
  downlinkMode: 'USB',
  kind: 'Transponder',
}
const SAT_DETAIL = (p: SatPass): SatDetail =>
  ({
    name: 'RS-44',
    norad: 44909,
    status: 'alive',
    transmitters: [transponder, { ...transponder, description: 'CW beacon', mode: 'CW', uplinkLowHz: null, uplinkHighHz: null, downlinkHighHz: null, uplinkMode: null, downlinkMode: 'CW', kind: 'Transmitter', invert: false }],
    dataFetchedAt: NOW_S - 86_400,
    pass: p,
    passTrack: [
      [p.aosUnix, 100, 0],
      [(p.aosUnix + p.losUnix) / 2, 180, 62],
      [p.losUnix, 260, 0],
    ],
  }) as unknown as SatDetail
/** RS-44 overhead now, the rotator and Doppler following it. */
const IN_PASS = pass({ aosUnix: NOW_S - 300, losUnix: NOW_S + 480 })
const TRACKING: SatTrackStatus = {
  name: 'RS-44',
  state: 'tracking',
  mode: 'rotor+doppler',
  dopplerDownlink: true,
  dopplerUplink: true,
  uplinkOffer: 'none',
  uplinkOfferMap: null,
  uplinkRadio: 'IC-9700',
  uplinkRadioId: 1,
  azDeg: 182,
  elDeg: 58,
  aosAzDeg: 100,
  maxElDeg: 62,
  satAzDeg: 182,
  satElDeg: 58,
  rangeKm: 1600,
  rangeRateKmS: -1.2,
  downlinkHz: 435_655_000,
  uplinkHz: 145_980_000,
  downlinkShiftHz: 4_200,
  uplinkShiftHz: -1_400,
  transponder: 'SSB/CW linear transponder',
  transponderIndex: 0,
  inverting: true,
  offsetHz: 0,
  halfWidthHz: 15_000,
  elementAgeDays: 1,
  elementEpochUnix: NOW_S - 86_400,
  aosUnix: IN_PASS.aosUnix,
  losUnix: IN_PASS.losUnix,
} as unknown as SatTrackStatus

// ── rows for the boards: spots, needs, DXpeditions, memories, programming channels ─────────────────

const SPOTS = [
  { call: 'JA1ABC', entity: 'Japan', zone: 25, band: '20m', freqMhz: 14.074, mode: 'FT8', spotter: 'K1ABC', corroborators: [], ageSecs: 60, comment: 'FT8 -12 dB', licensed: true },
  { call: 'VK3DEF', entity: 'Australia', zone: 30, band: '40m', freqMhz: 7.025, mode: 'CW', spotter: 'W5XYZ', corroborators: ['G4ABC'], ageSecs: 180, comment: '22 WPM CQ', licensed: true },
  { call: 'EA8XX', entity: 'Canary Islands', zone: 33, band: '15m', freqMhz: 21.25, mode: 'SSB', spotter: 'DL1XYZ', corroborators: [], ageSecs: 420, comment: 'up 5', licensed: true },
]
const NEEDS = [
  { call: 'JA1ABC', entity: 'Japan', band: '20m', zone: 25, tags: ['NewEntity'], priority: 3, headline: 'New one: Japan', mode: 'FT8', freqMhz: 14.074, evidence: 'Spotted by K1ABC' },
  { call: 'VK3DEF', entity: 'Australia', band: '40m', zone: 30, tags: ['NewBand'], priority: 2, headline: 'New band: Australia on 40m', mode: 'CW', freqMhz: 7.025, evidence: 'Spotted by W5XYZ' },
  { call: 'EA8XX', entity: 'Canary Islands', band: '15m', zone: 33, tags: ['NewMode'], priority: 1, headline: 'New mode: Canary Islands SSB', mode: 'SSB', freqMhz: 21.25, evidence: 'Spotted by DL1XYZ' },
]
/** The captured Conditions snapshot, current as of now, with the captured DXpedition lists. The capture's announced
 *  operation is dated when it was captured, which is before the census's clock: it starts three days from now here,
 *  as long as it was announced for, so it is still an operation that is coming (the screen lists none that has ended). */
const PROPAGATION = {
  ...connect.prop,
  asOf: NOW_S,
  dxpeditions: {
    ...dxpeditions.dxpeditions,
    upcoming: dxpeditions.dxpeditions.upcoming.map((e) => ({ ...e, startUnix: NOW_S + 3 * 86_400, endUnix: NOW_S + 3 * 86_400 + (e.endUnix - e.startUnix) })),
  },
}
/** Paths to the regions with one region, whose engine models both paths: the strip and its Best / Short path / Long path
 *  switch are drawn. Every hour is the same 11:00 UTC, which is the same day from UTC-11 to UTC+12: a button names the
 *  day where the local one differs, so other hours would read by the time zone of the computer that runs the census. */
const PATH_REGIONS = {
  engine: 'p533', computedUnix: NOW_S,
  regions: [{
    id: 'eu', lat: 50, lon: 10, zones: [14, 15],
    day: {
      nowHour: 12, mufShort: Array(24).fill(16), mufLong: Array(24).fill(14),
      bands: [{ band: '20m', cells: Array.from({ length: 24 }, (_, h) => ({ shortPct: 40, longPct: 60, verdict: h < 12 ? 'long' : 'short', confidence: 'clear' })) }],
      hours: Array.from({ length: 24 }, () => ({ unix: NOW_S - 9 * 3_600, kp: 2, kpSource: 'forecast', polarShort: false, polarLong: false, greyMe: false, greyDx: false })),
    },
  }],
}
const PROGRAMMING = programming.projects.map((p) => ({ ...p, channels: p.channels.slice(0, 3) }))
/** What a Repeaters search answers: three machines near the station, two on the air and one off it. */
const repeater = (call: string, mhz: number, operational = true) => {
  const record = {
    source: 'hearham', sourceId: call, callsign: call, outputMhz: mhz, inputMhz: mhz > 400 ? mhz + 5 : mhz - 0.6, ctcssEncHz: 100,
    ctcssDecHz: null, dcs: null, lat: 42.3, lon: -88.4, city: 'Harvard', county: '', state: 'IL', fm: true, dmr: false,
    dstar: false, fusion: false, dmrColorCode: null, bandwidthKhz: null, operational, openUse: true, updated: null,
    distanceKm: 10, bearingDeg: 90,
  }
  return {
    record,
    channel: {
      id: `hh:${call}`, name: call, rxMhz: mhz, duplex: mhz > 400 ? 'plus' : 'minus', offsetMhz: mhz > 400 ? 5 : 0.6, toneMode: 'tone',
      rtoneHz: 100, ctoneHz: 100, dtcsCode: 23, mode: 'fm', comment: record.city, source: { source: 'hearham', sourceId: call, callsign: call },
    },
    sources: [{ source: 'hearham', sourceId: call, channelId: `hh:${call}`, updated: null }],
    disagreements: [],
  }
}
const REPEATERS = {
  lists: [{ source: 'hearham', fetchedUtc: NOW_S - 3_600, stale: false }],
  coverageGap: null, missingStates: [], rsgbUnavailable: false, rsgbBeyond: [],
  rows: [repeater('W9AAA', 146.94), repeater('K9CCC', 444.1), repeater('W9OFF', 145.21, false)],
}

/** Every callsign the fixtures put on screen, for the manifest's `<call>` (census.plan.ts normalise).
 *  Harvested from the fixtures' own data rather than kept by hand, so a call added there is covered. */
export const FIXTURE_CALLS: ReadonlySet<string> = new Set(
  JSON.stringify([CALLS, APP_SNAPSHOT.mycall, 'G4ABC', LOG, SPOTS, NEEDS, insights, fieldDay, ota, PROPAGATION, dxpeditions, memories, PROGRAMMING, REPEATERS, JOURNEY])
    .match(/\b(?:[A-Z]{1,2}|\d[A-Z]{1,2}|[A-Z]\d)\d{1,4}[A-Z]{1,4}\b/g),
)

/** Every section switched on, so each one is reachable. */
function allSectionsOn(ids: readonly string[]): string {
  return JSON.stringify({ profile: 'custom', enabled: Object.fromEntries(ids.map((id) => [id, true])) })
}

function base(snapshot: AppSnapshot, settings: Record<string, unknown>): Fixture {
  return {
    snapshot,
    answers: {
      getSnapshot: answer(snapshot),
      setOperatingMode: answer(snapshot),
      setArea: answer(snapshot),
      selectPeer: answer(snapshot),
      getSettings: answer(settings),
    },
    // Settings with "Always show help" on: every help open and every service's line too, so a control is read by the
    // name it has always had here. The "?" buttons and the shut lines have tests and a probe of their own.
    storage: { 'nexus.settings.helpAlways': 'on' },
  }
}

function capable(snapshot: AppSnapshot = CAPABLE_SNAPSHOT, settings = CAPABLE_SETTINGS): Fixture {
  const f = base(snapshot, settings)
  Object.assign(f.answers, {
    askLog: async (q: unknown) => answerAs(q as LogQuestion, LOG),
    readRotator: answer(135),
    // Events ▸ Calendar: one contest Nexus logs, one it does not.
    contestCalendarBetween: async () => ({
      contests: [
        { id: 'arrlfd', name: 'ARRL Field Day', short: 'FD', sponsor: 'ARRL', modes: ['CW', 'PH', 'DIG'], bands: [], url: 'https://contests.arrl.org/', logged: true, needsBuild: null, exchange: '', quote: '', read: '' },
        { id: 'weekly', name: 'The Weekly Test', short: 'WT', sponsor: 'A club', modes: ['CW'], bands: ['40m', '20m'], url: 'https://www.example.org/', logged: false, needsBuild: null, exchange: 'Name and number', quote: 'Every Wednesday', read: '2027-05-01' },
      ],
      runs: [
        { id: 'arrlfd', startUnix: NOW_S - 7200, endUnix: NOW_S + 90_000, published: false },
        { id: 'weekly', startUnix: NOW_S + 4 * 86_400, endUnix: NOW_S + 5 * 86_400, published: false },
      ],
    }),
    // The contest wizard's rules check, as the station answers it: for the contest the answers so far
    // name (the saved one, else Field Day), sending Field Day's class and section. With the boxes
    // filled (CENSUS_FIELD_INPUT) the wizard can be walked to its last step.
    previewFdRuleset: async (patch: unknown) => {
      const event = ((patch as { fdEvent?: string }).fdEvent ?? String(settings.fdEvent ?? '')).trim() || 'arrlfd'
      const fd = event === 'arrlfd' || event === 'wfd'
      return { ...structuredClone(fieldDay.ruleset), event, sentSettings: fd ? ['fd_class', 'fd_section'] : [], enteredSlots: [], problem: '' }
    },
    // The rules data as a build with the rules-signing key reports it, so Contest list and rules
    // updates draws its automatic-check switch (a build without the key draws none).
    getFdRulesStatus: answer({ rulesYear: 2026, activeGenerated: '2026-11-21T08:00:00Z', installedGenerated: '', fetchedAt: NOW_S - 7_200, keyed: true, autoCheck: true, attemptedAt: NOW_S - 7_200, lastResult: 'current', lastDetail: '' }),
    resolveEntity: answer('United States'),
    qrzLookup: async (call: unknown) => ({ call, name: 'Pat Doe', qth: 'Springfield', grid: 'EM69vu', state: 'IN', nickname: null, country: 'United States', dxcc: 291, cqZone: 4, ituZone: 8, image: null }),
    getAwards: answer(insights.awards),
    getConfirmationDiagnostics: answer({ diagnoses: [], buckets: [], oneAway: [], waitingOnPartner: 0, pendingLag: 0 }),
    getDxccChart: answer({ bands: ['20m', '40m'], rows: [{ entity: 'Germany', any: 1, cells: [1, 0] }] }),
    getWhatToQsl: answer([{ call: 'DL1XYZ', whenUnix: NOW_S - 3_600, band: '20m', mode: 'FT8', qslVia: null, slots: [{ award: 'dxccBand', item: 'Germany 20m' }] }]),
    getCustomAwards: answer({
      awards: [{ id: 'club', name: 'Club members', kind: 'call', field: '', targets: ['DL1XYZ', 'K1ABC'], bands: [], modes: [], confirmation: 'any' }],
      progress: [{ id: 'club', name: 'Club members', kind: 'call', total: 2, worked: 1, confirmed: 0, unworked: ['K1ABC'], unconfirmed: ['DL1XYZ'] }],
    }),
    getPotaActivator: answer({ calls: [], parks: [] }),
    getJourney: answer(JOURNEY),
    getLogStats: answer(insights.geography),
    getLogTimeline: async (range: unknown) => structuredClone(TIMELINE[range as string]),
    getSatellites: answer(SAT_VIEW([pass(), pass({ name: 'AO-91', norad: 43017, aosUnix: NOW_S + 2_400, losUnix: NOW_S + 3_000 })])),
    getSatSchedule: answer([pass()]),
    getSatPassNeeds: answer([pass()]),
    getSatDetail: answer(SAT_DETAIL(pass())),
    getOtaSpots: async (program: unknown) => structuredClone(ota.feeds.find((feed) => feed.program === program)?.spots ?? []),
    getAllSpots: answer(SPOTS),
    getNeedAlerts: answer(NEEDS),
    getPropagation: answer(PROPAGATION),
    getPathRegions: answer(PATH_REGIONS),
    getDxpedWindows: answer(dxpeditions.windows),
    radioprogListProjects: answer(PROGRAMMING),
    repeaterSearch: answer(REPEATERS),
    parksCount: answer(ota.parkCount),
    huntedParksCount: answer(ota.huntedCount),
  } satisfies Record<string, Answer>)
  f.storage['nexus.memory.bank.v2'] = JSON.stringify(memories)
  return f
}

/** Field Day running: the station's own contest state, its rules and its settings. */
function contest(): Fixture {
  const snapshot = { ...CAPABLE_SNAPSHOT, fieldDay: fieldDay.fieldDay } as unknown as AppSnapshot
  const f = capable(snapshot, { ...CAPABLE_SETTINGS, fdActive: true, fdEvent: 'arrlfd', fdClass: '1D', fdSection: 'EMA', ...fieldDay.settings })
  f.answers.getFdRuleset = answer(fieldDay.ruleset)
  return f
}

/** A POTA activation on the air. */
function activation(): Fixture {
  const f = capable()
  f.answers.getActivation = answer({ ...ota.activation, qsoCount: 12 })
  return f
}

/** RS-44 overhead: the pass in progress, tracked. */
function satpass(): Fixture {
  const f = capable()
  Object.assign(f.answers, {
    getSatellites: answer(SAT_VIEW([IN_PASS])),
    getSatSchedule: answer([IN_PASS]),
    getSatPassNeeds: answer([IN_PASS]),
    getSatDetail: answer(SAT_DETAIL(IN_PASS)),
    getSatTrackStatus: answer(TRACKING),
  } satisfies Record<string, Answer>)
  return f
}

/** `capable`, with the station transmitting: TX enabled, the rig keyed, an over on the air. Only the
 *  snapshot says so; every command is the same mock as in the other fixtures. */
function transmitting(): Fixture {
  const radio = { ...CAPABLE_RADIO, transmitting: true, txEnabled: true, rigKeyed: true, txSwr: 1.2, txAlc: 0.3, txPoW: 50 }
  return capable({ ...CAPABLE_SNAPSHOT, radio } as unknown as AppSnapshot)
}

/** `capable`, with APRS on the ISS channel (145.825 MHz, the radio there too) and a path the ISS ignores: the strip's
 *  note draws the ARISS hint and its button, which nothing else puts on screen. */
function issPath(): Fixture {
  const radio = { ...CAPABLE_RADIO, dialMhz: 145.825, band: '2m', sideband: 'FM' }
  return capable({ ...CAPABLE_SNAPSHOT, radio } as unknown as AppSnapshot, { ...CAPABLE_SETTINGS, aprsChannelMhz: 145.825, aprsPath: ['WIDE1-1'] })
}

/** `capable`, in a window on its profile's own logbook while no window of the station is open: the strip about the
 *  contacts other programs send, with its button, which nothing else puts on screen. */
function ownLog(): Fixture {
  const f = capable()
  f.answers.getOwnLogbook = answer({ profile: 'EVENT-2026', open: true, next: true, folder: '/own', stationFolder: '/station', waiting: null, stationPort: 2239, unloggedPort: 2239 })
  return f
}

/** What the census types into a dialog's empty box, by the box's accessible name, when the walk
 *  inside dialogs reaches it (census.testkit.tsx): the valid answers a wizard needs before its Next
 *  lets it on. Field Day's exchange: a class and an ARRL section. */
export const CENSUS_FIELD_INPUT: Readonly<Record<string, string>> = {
  'FD Class': '1D',
  'ARRL Section': 'EMA',
}

let fixtures: Record<FixtureId, Fixture> | null = null
function build(): Record<FixtureId, Fixture> {
  return {
    bare: base(BARE_SNAPSHOT, BARE_SETTINGS),
    capable: capable(),
    contest: contest(),
    activation: activation(),
    satpass: satpass(),
    transmitting: transmitting(),
    issPath: issPath(),
    ownLog: ownLog(),
  }
}

/** The fixture in use, kept on the global object: the census re-imports the app's modules for every
 *  mount (census.testkit.tsx), and with them this one, so module state would not survive the switch. */
const CURRENT = '__nexusCensusFixture'
const scope = globalThis as unknown as Record<string, FixtureId | undefined>
/** The fixture the next api call answers from. */
export function censusFixture(): Fixture {
  fixtures ??= build()
  return fixtures[scope[CURRENT] ?? 'capable']
}
/** Switch the fixture; returns it. Every answer is re-read at call time, so the switch is immediate. */
export function selectCensusFixture(id: FixtureId, sectionIds: readonly string[]): Fixture {
  scope[CURRENT] = id
  const f = censusFixture()
  f.storage['nexus.features.v1'] ??= allSectionsOn(sectionIds)
  return f
}
