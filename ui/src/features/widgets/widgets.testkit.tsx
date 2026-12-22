// THE WIDGET TEST HOST — a widget rendered ALONE, with no App: the stores a widget reads are filled from
// fixtures here, and the widget is given its id and its instance and nothing else. Nothing here is a test
// of its own; registry.test.tsx (and the board safety tests) use it.
//
// ⚠️ A test file that renders widgets mocks the api module itself, BEFORE it imports this (the feeds a pane
// context subscribes to and the self-fetching panes answer from that mock): see registry.test.tsx.
//
// The two lent fixtures are what App would lend (features/widgets/appLent, the named debt): EMPTY lends
// the least a station has (its grid and theme, nothing heard, no feeds), FULL lends a live snapshot, a
// decoded station, an amplifier, a running contest and a
// call in the log entry, and FULL_FEEDS the Spots, POTA/SOTA and Needed boards' wiring (self-fed, not
// lent), so the panes draw their full panels and every control they have.
import { act, render } from '@testing-library/react'
import { WidgetView } from './WidgetView'
import { lendAppWidgetData, type AppLentWidgetData } from './appLent'
import { clearWidgetSelection } from './selectionBus'
import { hydrateWidgetSettings } from './settings'
import { publishFeedBoards, type FeedBoards } from '../selfFed/feeds'
import { ftSlicesFrom, publishFtSlices, type FtSlices } from '../selfFed/ft'
import { publishRadio } from '../selfFed/radio'
import { APP_SNAPSHOT } from '../../appCockpits.testkit'
import type { AmpStatus, AppSnapshot, DecodeRow, FieldDayStatus, NeedAlert, PropagationSnapshot, RadioStatus, SpotRow, Station } from '../../types'

const NOW = Math.floor(Date.now() / 1000)

const LIVE = {
  advisory: {
    headline: 'Bands are fair',
    bands: [{ band: '20m', tier: 'Active', modeled: 'Open', score: 0.8, stations: 6, bidirectional: true, modeledReason: 'open per model' }],
    banners: [],
  },
  // One opening: with none, the Openings box draws an empty body (its strip returns null where the frame
  // cannot fall back to the one line) — the box's own behaviour today, not a widget's.
  openings: [
    { band: '6m', mode: 'Sporadic-E', octant: 'SE', bearingDeg: 140, maxKm: 1850, probability: 0.7, stations: 9, confidence: 'Likely', confidenceScore: 0.7, reciprocalPairs: 3, anomalyZ: 4.2, onsetSecs: 600, isNew: false, note: '' },
  ],
  dxpeditions: { workableNow: [], active: [], upcoming: [] },
  spaceWx: { sfi: 97, kp: 2, aIndex: 7, xrayClass: 'B3.1-class', flare: false, solarWind: null },
  source: 'live',
  asOf: NOW,
  spots: [
    { call: 'DL1ABC', lat: 50, lon: 8, band: '20m', heardMe: true, ageSecs: 90, approx: false, freqMhz: 14.074, mode: 'FT8', entity: 'Germany', cqZone: 14 },
  ],
} as unknown as PropagationSnapshot

const SPOT = {
  call: 'K1CW', entity: 'United States', zone: 5, state: null, band: '20m', freqMhz: 14.025, mode: 'CW', submode: 'CW',
  spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: 'up 1', licensed: true, spotterLocal: true,
} as unknown as SpotRow

const NEED = {
  call: 'K1CW', entity: 'United States', band: '20m', zone: 5, tags: ['NewBand'], priority: 50,
  headline: 'New band — United States 20m', mode: 'CW', freqMhz: 14.025,
} as unknown as NeedAlert

const STATION = {
  call: 'K1CW', grid: 'FN42', snr: -8, lastHeardSlot: 0, heardCount: 3, presence: 'active', worked: false, country: 'United States',
} as unknown as Station

const AMP = {
  family: 'spe', model: '13K', linked: true, reason: '', operate: true, transmitting: false, outputWatts: 850, bandLabel: '20m',
  swr: 1.4, swrAtu: 1.2, volts: 48.2, amps: 22.5, temp: 41, tempCelsius: false, alarm: 'none', alarmActive: false, warning: '',
} as unknown as AmpStatus

const FIELD_DAY = {
  composing: [],
  running: true,
  state: 'running',
  qsoCount: 12,
  sections: 4,
  points: 24,
  workedSections: ['WI'],
  log: [],
  operators: [],
} as unknown as FieldDayStatus

const noop = () => {}

/** The least a station lends: its grid and theme, nothing heard and no boards. */
export const EMPTY_LENT: AppLentWidgetData = {
  myGrid: 'EN52',
  myCall: '',
  theme: 'dark',
  stations: [],
  prop: null,
  needByCall: new Map(),
}

/** A live station: every slice a pane reads, so the panes draw their full panels and their controls. */
export const FULL_LENT: AppLentWidgetData = {
  myGrid: 'EN52',
  myCall: '',
  stationPowerW: 100,
  antGainDbi: 2,
  theme: 'dark',
  stations: [STATION],
  prop: LIVE,
  needByCall: new Map([['K1CW', 'NewBand']]),
  needAlerts: [NEED],
  amp: AMP,
  radioOnAir: false,
  rigBand: '20m',
  onWorkSpot: noop,
  onPoint: noop,
  fieldDay: FIELD_DAY,
  activation: { act: null, logTick: 1 },
  entryCall: 'DL1ABC',
}

/** The Spots, POTA/SOTA and Needed boards' wiring a live station has: self-fed (features/selfFed/feeds), no
 *  longer lent, so published beside FULL_LENT. */
export const FULL_FEEDS: FeedBoards = {
  spotsFeed: { rows: [SPOT], board: { bandPlan: [], selectedCall: null, myGrid: 'EN52', onSelect: noop, onWork: noop } },
  otaBoard: { snap: APP_SNAPSHOT as unknown as AppSnapshot, onHunt: noop, onSnap: noop },
  neededBoard: { alerts: [NEED], bandPlan: [], selectedCall: null, myGrid: 'EN52', onQsy: noop, onSelect: noop, onWork: noop },
}

/** A decode of the station FULL hears: a CQ, so the decode windows draw a row and its controls. */
const DECODE = {
  from: 'K1CW', snr: -8, dtSec: 0.2, freqHz: 1500, message: 'CQ K1CW FN42', isCq: true, directedToMe: false, worked: false, grid: 'FN42', tier: 'FT8', rv: 1,
} as unknown as DecodeRow

/** FT's slices (self-fed, features/selfFed/ft) for a live station: a decode, the heard station, its need,
 *  the radio, the waterfall's inputs and the log. What FT's widgets draw. */
export const FULL_FT: FtSlices = ftSlicesFrom(
  { ...(APP_SNAPSHOT as unknown as AppSnapshot), recentDecodes: [DECODE], stations: [STATION], fieldDay: FIELD_DAY },
  'FT8',
  { needByCall: new Map([['K1CW', 'NewBand']]), needAlertsByCall: new Map([['K1CW', [NEED]]]) },
  { markerWidthHz: null, theme: 'dark' },
  false,
)

/** A live station's radio (self-fed, features/selfFed/radio): on 20 m with a split, the manual notch on and
 *  every meter reading, so the Phone/CW radio widgets draw everything they draw. It rides with FULL_LENT. */
export const FULL_RADIO: RadioStatus = {
  ...(APP_SNAPSHOT as unknown as AppSnapshot).radio,
  band: '20m',
  dialMhz: 14.25,
  splitTxMhz: 14.255,
  operatingMode: 'phone',
  rigMode: 'USB',
  smeterDb: 5,
  filterWidthHz: 2400,
  manualNotch: true,
  notchFreqHz: 1640,
  rfPower: 0.8,
  ratedWatts: 100,
  txPoW: 78,
  txSwr: 1.3,
  txAlc: 0.4,
  txCompDb: 13,
  swrScaleVerified: true,
}

/** Empty every store a widget reads, then lend `lent` (null lends nothing), publish `feeds` (none by
 *  default: EMPTY's station has no feeds), FT's slices `ft` (none by default) and the radio (the live
 *  station's with FULL_LENT, none otherwise). */
export function resetWidgetStores(lent: AppLentWidgetData | null, feeds: FeedBoards = {}, ft?: FtSlices): void {
  clearWidgetSelection()
  hydrateWidgetSettings(null)
  lendAppWidgetData(lent)
  publishFeedBoards(feeds)
  publishFtSlices(ft)
  // A live station's radio rides with the live station; anything else has none.
  publishRadio(lent === FULL_LENT ? FULL_RADIO : undefined)
}

/** One widget alone — its id and its instance, nothing else — settled, every mocked fetch landed. */
export async function renderWidgetAlone(id: string, instance = `test.${id}`) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(<WidgetView id={id} instance={instance} />)
  })
  for (let i = 0; i < 4; i++) await act(async () => {})
  return r
}
