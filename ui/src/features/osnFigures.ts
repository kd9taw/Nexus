// THE OPEN SPOTTING NETWORK'S BAND FIGURES, as the three Conditions boxes read them: "Next hour by area",
// "Entities heard here" and "Who may hear me".
//
// WHAT IT GUARANTEES
//   · THIS WINDOW NEVER ASKS THE NETWORK. It reads what the station holds, through ONE seam
//     (`OsnFiguresSource`). Whether anything is asked at all (the switches, the accepted text, a contest)
//     is the station's decision and comes back as `gate`; a box only draws it.
//   · A BOX'S READ IS WHAT KEEPS ITS FIGURES WANTED. The feeds poll only while a box is on screen
//     (features/connectFeeds), so a closed box stops being read and the station stops asking for it.
//   · OLD FIGURES ARE NEVER SHOWN AS CURRENT. The station drops them at their limit, and `figuresOf` checks
//     the age again here, because a window whose reads fail would otherwise keep the last answer up.
//   · NO CREDIT, NO FIGURES. A reply with no `attribution` of its own is drawn as no figures; nothing here
//     holds a copy of that line.
//   · Nothing here reaches tuning, transmit or the call queue, and nothing about the log is in any read.
//
// ⚠️ THE STATION'S COMMANDS ARE NOT BUILT YET. `NO_STATION` stands in for them and says "off", which is what a
// station with the network off says. Joining them is replacing that one object.
import { gridToLatLon, bearingDeg, haversineKm } from '../grid'
import { fmtDistanceKm, type Units } from '../units'
import { t } from '../i18n'
import { useFeed, type Feed, type KeyedFeed } from './connectFeeds'
import { getDxccEntities } from '../api'
import type { DxccEntityOption } from '../types'
import { utcClock } from './zoneTime'

/** The bands the network has figures for, in wavelength order. */
export const OSN_BANDS = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m'] as const
export const isOsnBand = (band: string | null | undefined): band is string => (OSN_BANDS as readonly string[]).includes(band ?? '')

/** off: not taking part. notInUse: taking part, the band figures not accepted. paused: in use, and a contest,
 *  Field Day or an Unassisted entry is running. on: in use. */
export type OsnGate = 'off' | 'notInUse' | 'paused' | 'on'

export interface OsnFiguresState {
  gate: OsnGate
  field: string | null
  notices: boolean
  /** The far areas (two-letter fields) the operator gets notices for; the stock list until they change it. */
  watch: string[]
  watchIsDefault: boolean
}

/** A route as the station holds it: the server's reply as received, or why there is none. */
export interface OsnAnswer<R> {
  gate: OsnGate
  phase: 'asking' | 'current' | 'aged' | 'none'
  reply: R | null
  why: string | null
}

export interface OsnReplyBase {
  v: number
  asOf: number
  nextAsOf: number
  attribution: string
}
export interface OsnBandEntry {
  band: string
  /** null: no measure for the hour. */
  open: boolean | null
  /** The chance, 0 to 1; null: no figure. */
  next: number | null
  usual: number
  days: number
}
export interface OsnRegion {
  field: string
  out: OsnBandEntry[]
  in: OsnBandEntry[]
  best: string | null
  highest: string | null
}
export interface OsnBandsReply extends OsnReplyBase {
  field: string
  regions: OsnRegion[]
}
export interface OsnEntityBand {
  band: string
  heard: boolean | null
  next: number | null
  usual: number
  days: number
}
export interface OsnEntity {
  id: number
  name: string | null
  bands: OsnEntityBand[]
}
export interface OsnDxccReply extends OsnReplyBase {
  field: string
  modes: string[]
  measured: boolean
  nextWhy: string | null
  entities: OsnEntity[]
}
export interface OsnReachField {
  field: string
  chance: number | null
  receivers: number | null
}
export interface OsnReachReply extends OsnReplyBase {
  band: string
  mode: string
  fields: OsnReachField[]
}

export interface OsnNotice {
  id: number
  /** Unix seconds. */
  at: number
  kind: 'opening' | 'closing'
  band: string
  areas: string[]
  /** The chance in percent, when the notice is about one area. */
  pct: number | null
}

/** THE SEAM: everything a window asks the station about the band figures, and the one thing it tells it. */
export interface OsnFiguresSource {
  state(): Promise<OsnFiguresState>
  bands(): Promise<OsnAnswer<OsnBandsReply>>
  dxcc(): Promise<OsnAnswer<OsnDxccReply>>
  reach(band: string): Promise<OsnAnswer<OsnReachReply>>
  /** The notices of this run with an id above `after`, oldest first. */
  notices(after: number): Promise<OsnNotice[]>
  /** Keep this watch list (a setting of the station's); null puts the stock list back. */
  setWatch(fields: string[] | null): Promise<void>
}

const OFF: OsnAnswer<never> = { gate: 'off', phase: 'none', reply: null, why: null }
/** The stand-in until the station's commands exist (see the header). */
const NO_STATION: OsnFiguresSource = {
  state: async () => ({ gate: 'off', field: null, notices: false, watch: [], watchIsDefault: true }),
  bands: async () => OFF,
  dxcc: async () => OFF,
  reach: async () => OFF,
  notices: async () => [],
  setWatch: async () => {},
}

let source: OsnFiguresSource = NO_STATION
/** Answer from another source: the tests' and the browser probe's. No argument: the app's own. */
export function setOsnFiguresSource(next: OsnFiguresSource = NO_STATION): void {
  source = next
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => setOsnFiguresSource())

const EVERY_MS = 30_000
export const OSN_STATE: Feed<OsnFiguresState> = { name: 'osnState', load: () => source.state(), everyMs: EVERY_MS }
export const OSN_BANDS_NOW: Feed<OsnAnswer<OsnBandsReply>> = { name: 'osnBands', load: () => source.bands(), everyMs: EVERY_MS }
export const OSN_DXCC: Feed<OsnAnswer<OsnDxccReply>> = { name: 'osnDxcc', load: () => source.dxcc(), everyMs: EVERY_MS }
export const OSN_REACH: KeyedFeed<OsnAnswer<OsnReachReply>> = { name: 'osnReach', load: (band) => source.reach(band), everyMs: EVERY_MS }
export const OSN_NOTICES: Feed<OsnNotice[]> = { name: 'osnNotices', load: () => source.notices(0), everyMs: EVERY_MS }
/** Nexus's own entity names by DXCC number: a table, asked once while shown. */
export const DXCC_ENTITIES: Feed<DxccEntityOption[]> = { name: 'dxccEntities', load: () => getDxccEntities(), everyMs: null }

export const saveOsnWatch = (fields: string[] | null): Promise<void> => source.setWatch(fields)

/** Whether the band figures are in use on this station: what puts their tabs on the stock boards. A contest
 *  pauses them and takes no tab away. Not known yet, or not answered, is no. */
export function useOsnFiguresInUse(): boolean {
  const gate = useFeed(OSN_STATE).value?.gate
  return gate === 'on' || gate === 'paused'
}

/** How old figures may be on screen, in seconds: the server's own limits. */
export const OSN_MAX_AGE = { bands: 45 * 60, dxcc: 75 * 60, reach: 45 * 60 } as const

/** A box's state: a line alone, or a reply whose figures may be drawn. `line: null` is "not answered yet",
 *  for which a box says what it is for. */
export type OsnView<R> = { reply: R; line?: undefined } | { reply?: undefined; line: string | null }

export function figuresOf<R extends OsnReplyBase>(
  answer: OsnAnswer<R> | undefined,
  now: number,
  maxAge: number,
  wellFormed: (reply: R) => boolean,
): OsnView<R> {
  if (!answer) return { line: null }
  if (answer.gate === 'off') return { line: t('osn.fig.off') }
  if (answer.gate === 'notInUse') return { line: t('osn.fig.notInUse') }
  if (answer.gate === 'paused') return { line: t('osn.fig.paused') }
  const { reply } = answer
  const usable = reply != null && reply.v === 1 && typeof reply.attribution === 'string' && reply.attribution !== '' && wellFormed(reply)
  if (usable && answer.phase !== 'none' && now - reply.asOf < maxAge) return { reply }
  if (answer.phase === 'asking') return { line: t('osn.fig.asking') }
  return { line: answer.why ? t('osn.fig.why', { why: answer.why }) : t('osn.fig.none') }
}

/** "as of 20:30Z", and once the next figures are due, how old these are. */
export function asOfWords(reply: OsnReplyBase, now: number): string {
  const time = osnTime(reply.asOf)
  if (now < reply.nextAsOf) return t('osn.fig.asOf', { time })
  return t('osn.fig.aged', { time, minutes: Math.max(0, Math.floor((now - reply.asOf) / 60)) })
}
export const osnTime = (unix: number): string => `${utcClock(unix)}Z`

/** A chance as it is written: a rounded 0 is not "never" and a rounded 1 is not "certain". */
export function chanceWords(p: number): string {
  const pct = Math.round(p * 100)
  return pct <= 0 ? t('osn.reach.under1') : pct >= 100 ? '99%+' : `${pct}%`
}

/** The fields that hold the ten DX regions' anchor points (propagation `PATH_REGIONS`), by region name. */
export const REGION_OF_FIELD: Readonly<Record<string, () => string>> = {
  JO: () => t('pathDay.region.eu'),
  PM: () => t('pathDay.region.ja'),
  QF: () => t('pathDay.region.vk'),
  RH: () => t('pathDay.region.pacific'),
  GG: () => t('pathDay.region.sa'),
  KI: () => t('pathDay.region.af'),
  FK: () => t('pathDay.region.carib'),
  LL: () => t('pathDay.region.me'),
  ML: () => t('pathDay.region.sas'),
  GC: () => t('pathDay.region.polar'),
}

/** An area as it is named: its field code always, a region's name with it for the ten. */
export function areaLabel(field: string): string {
  const region = REGION_OF_FIELD[field]?.()
  return region ? `${region} (${field})` : field
}

/** The bearing and distance from the grid to the middle of a field, or null without a grid. */
export function areaPath(myGrid: string, field: string, units: Units): string | null {
  const me = gridToLatLon(myGrid)
  // A field's middle is the corner its squares 4,4 and 5,5 share: the centre of 55, half a square back.
  const sq = gridToLatLon(`${field}55`)
  if (!me || !sq) return null
  const mid = { lat: sq.lat - 0.5, lon: sq.lon - 1 }
  return `${Math.round(bearingDeg(me, mid)) % 360}° ${fmtDistanceKm(haversineKm(me, mid), units)}`
}

/** A notice as its sentence. */
export function noticeWords(n: OsnNotice): string {
  const areas = n.areas.map(areaLabel).join(', ')
  const { band, pct } = n
  if (n.kind === 'opening') return pct == null ? t('osn.notice.openingMany', { band, areas }) : t('osn.notice.opening', { band, areas, pct })
  return pct == null ? t('osn.notice.closingMany', { band, areas }) : t('osn.notice.closing', { band, areas, pct })
}

/** Whether a notice also pops up: a preference of this computer's windows, on until turned off. */
export const OSN_POPUPS_KEY = 'nexus.osn.noticePopups'
export function osnPopupsOn(): boolean {
  try {
    return localStorage.getItem(OSN_POPUPS_KEY) !== 'off'
  } catch {
    return true
  }
}
export function setOsnPopups(on: boolean): void {
  try {
    localStorage.setItem(OSN_POPUPS_KEY, on ? 'on' : 'off')
  } catch {
    // No storage: the choice lasts as long as the box does.
  }
}
