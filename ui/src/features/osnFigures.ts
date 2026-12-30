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
//   · THE SAVED SETTINGS LOWER THE GATE AT ONCE (`noteOsnSettings`). Stopped, both switches off, or a contest
//     begun, a box stops showing figures and stops reading them as soon as this window has the saved settings,
//     without waiting for the station's next answer. They never raise it: only the station says "on", so a
//     computer driving a station, whose station answers "off" here, never shows a figure or a tab. There a box's
//     line comes from the station's saved settings instead (`useOsnHeldGate`), so it never calls the network off
//     where the station takes part.
//
// The station's commands are installed by the app's entry (main.tsx, `features/osnStation`), so this module and
// the boxes never reach the settings seam; until then, and in the tests, `NO_STATION` answers "off".
import { gridToLatLon, bearingDeg, haversineKm } from '../grid'
import { fmtDistanceKm, type Units } from '../units'
import { t } from '../i18n'
import { refreshFeed, refreshKeyedFeed, useFeed, type Feed, type KeyedFeed } from './connectFeeds'
import { useSyncExternalStore } from 'react'
import { getDxccEntities } from '../api'
import type { DxccEntityOption, Settings } from '../types'
import { utcClock } from './zoneTime'
import { drivesAnotherStation } from './durableStore'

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
  /** The station is outside North America, which is then one of the regions named (`areaLabel`). */
  northAmerica?: boolean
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
/** The stand-in where no station's commands are installed (see the header). */
const NO_STATION: OsnFiguresSource = {
  state: async () => ({ gate: 'off', field: null, notices: false, watch: [], watchIsDefault: true }),
  bands: async () => OFF,
  dxcc: async () => OFF,
  reach: async () => OFF,
  notices: async () => [],
  setWatch: async () => {},
}

let source: OsnFiguresSource = NO_STATION
/** Whether the station last said that North America is one of its far regions. */
let northAmerica = false
/** Answer from another source: the station's (main.tsx), the tests' and the browser probe's. No argument: none. */
export function setOsnFiguresSource(next: OsnFiguresSource = NO_STATION): void {
  source = next
  northAmerica = false
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => setOsnFiguresSource())

const EVERY_MS = 30_000
async function readState(): Promise<OsnFiguresState> {
  const state = await source.state()
  northAmerica = state.northAmerica === true
  return state
}
export const OSN_STATE: Feed<OsnFiguresState> = { name: 'osnState', load: readState, everyMs: EVERY_MS }
export const OSN_BANDS_NOW: Feed<OsnAnswer<OsnBandsReply>> = { name: 'osnBands', load: () => source.bands(), everyMs: EVERY_MS }
export const OSN_DXCC: Feed<OsnAnswer<OsnDxccReply>> = { name: 'osnDxcc', load: () => source.dxcc(), everyMs: EVERY_MS }
export const OSN_REACH: KeyedFeed<OsnAnswer<OsnReachReply>> = { name: 'osnReach', load: (band) => source.reach(band), everyMs: EVERY_MS }
export const OSN_NOTICES: Feed<OsnNotice[]> = { name: 'osnNotices', load: () => source.notices(0), everyMs: EVERY_MS }
/** Nexus's own entity names by DXCC number: a table, asked once while shown. */
export const DXCC_ENTITIES: Feed<DxccEntityOption[]> = { name: 'dxccEntities', load: () => getDxccEntities(), everyMs: null }

/** The station takes a changed setting at its next wake, about a second on: what it answers is read again then. */
const STATION_WAKE_MS = 1500

/** Ask every band-figure feed again now and once the station has taken a change in, where something shows it. */
function refreshOsnFeeds(): void {
  const all = () => {
    for (const f of [OSN_STATE, OSN_BANDS_NOW, OSN_DXCC, OSN_NOTICES]) void refreshFeed(f as Feed<unknown>)
    for (const b of OSN_BANDS) void refreshKeyedFeed(OSN_REACH, b)
  }
  all()
  setTimeout(all, STATION_WAKE_MS)
}

/** Keep this watch list (`settings.osn.watchFields`); the station's state is read again once it has it. */
export async function saveOsnWatch(fields: string[] | null): Promise<void> {
  await source.setWatch(fields)
  refreshOsnFeeds()
}

const RANK: Record<OsnGate, number> = { off: 0, notInUse: 1, paused: 2, on: 3 }
const lower = (a: OsnGate, b: OsnGate | null): OsnGate => (b != null && RANK[b] < RANK[a] ? b : a)

/** What this window's saved settings say against the band figures, or null for nothing (see the header). */
let held: OsnGate | null = null
/** Whether this window has the saved settings yet. */
let known = false
const gateListeners = new Set<() => void>()

/** The settings as saved, and whether a contest session runs (the station pauses for one, as for the two switches):
 *  every window that draws a box calls it whenever either changes. */
export function noteOsnSettings(settings: Settings | null, contestSession: boolean): void {
  const osn = settings?.osn
  const next: OsnGate | null =
    settings == null
      ? null
      : !osn?.consented || !(osn.takePart || osn.showScores)
        ? 'off'
        : osn.figures !== true
          ? 'notInUse'
          : settings.fdActive || settings.unassistedMode === true || contestSession
            ? 'paused'
            : null
  const moved = next !== held
  if (!moved && known === (settings != null)) return
  held = next
  known = settings != null
  for (const l of [...gateListeners]) l()
  // Down needs no answer (a box held back reads nothing). Up, the station is read again now and once it has taken it.
  if (moved && next == null) refreshOsnFeeds()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => {
  held = null
  known = false
})

/** Whether this window's saved settings have the figures in use and nothing holding them back (no contest). */
export const osnFiguresOn = (): boolean => known && held == null

/** The station's notices numbered after `after`: the one read the notices' pop-ups make (features/osnNotices). With
 *  no box open nothing else reads the state, which says how North America's area is named. */
export async function readOsnNotices(after: number): Promise<OsnNotice[]> {
  const notices = await source.notices(after)
  if (notices.some((n) => n.areas.includes(NORTH_AMERICA))) await readState().catch(() => {})
  return notices
}

/** What the saved settings in this window hold against the figures now (null: nothing). */
export function useOsnSettingsGate(): OsnGate | null {
  return useSyncExternalStore(
    (l) => {
      gateListeners.add(l)
      return () => gateListeners.delete(l)
    },
    () => held,
  )
}

/** What holds a box's figures back now: the saved settings, or, where the station says less, the station's word.
 *  Null: nothing, and the box reads the station. A computer driving a station answers "off" itself whatever the
 *  station does, so there only the station's saved settings count (`figuresOf` draws its "off" as such). */
export function useOsnHeldGate(): OsnGate | null {
  const saved = useOsnSettingsGate()
  const station = useFeed(OSN_STATE).value?.gate
  if (drivesAnotherStation()) return saved ?? 'off'
  return saved == null ? null : lower(station ?? saved, saved)
}

/** A band-figure feed while a box shows it, and nothing read while the saved settings hold the figures back. */
export function useOsnFeed<T>(feed: Feed<T>): T | undefined {
  return useFeed(feed, useOsnSettingsGate() == null).value
}

/** Whether the band figures are in use on this station: what puts their tabs on the stock boards. A contest
 *  pauses them and takes no tab away. Not known yet, or not answered, is no, and the saved settings take them
 *  away at once. */
export function useOsnFiguresInUse(): boolean {
  const gate = lower(useFeed(OSN_STATE).value?.gate ?? 'off', useOsnSettingsGate())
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
  /** What the saved settings hold against the figures (`useOsnSettingsGate`): it stands for the station's
   *  answer, which a box held back does not read (`useOsnFeed`). */
  saved: OsnGate | null = null,
): OsnView<R> {
  const gate = saved ?? answer?.gate
  // On a computer driving a station whose saved settings hold nothing back, "off" is this computer's own answer.
  if (gate === 'off') return { line: drivesAnotherStation() && known && held == null ? t('osn.fig.driving') : t('osn.fig.off') }
  if (gate === 'notInUse') return { line: t('osn.fig.notInUse') }
  if (gate === 'paused') return { line: t('osn.fig.paused') }
  if (!answer) return { line: null }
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

const NORTH_AMERICA = 'EN'
/** The fields that hold the DX regions' anchor points (propagation `PATH_REGIONS`), by region name. North America's
 *  has none for a station in it, where that field is one of its own areas. */
export const REGION_OF_FIELD: Readonly<Record<string, () => string>> = {
  JO: () => t('pathDay.region.eu'),
  [NORTH_AMERICA]: () => (northAmerica ? t('pathDay.region.na') : ''),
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

/** An area as it is named: its field code always, a region's name with it where one stands on it. */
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
