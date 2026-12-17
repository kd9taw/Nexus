// THE DXPEDITIONS SCREEN'S ARITHMETIC — the rows of "On the air now" and the bars of "Coming up",
// worked out from the dashboard the station sends. Pure (no React, no clock of its own: every
// function takes the time), so each rule unit-tests in node.
//
// What this module guarantees:
//   · ONE ROW PER OPERATION ON THE AIR, whether or not the operator still needs it. The station's
//     `onAir` list is the source; a station too old to send it is read from its work-now cards and
//     its list of active calls, so a row never disappears with an upgrade half done.
//   · "YOUR NEXT WINDOW" IS READ FROM THE SAME 24 HOURS EVERY OTHER CHART DRAWS: the band-by-hour
//     outlook of the modelled window (the configured engine), else the announcement's own outlook.
//     Open now names the band that is strongest this hour and when its run of open hours ends;
//     otherwise the earliest hour any band opens. Nothing is invented when no outlook exists: the
//     row then says what its work-now card says, or nothing.
//   · THE WINDOW NAMES ONLY A BAND THE OPERATION ANNOUNCED. The model sweeps every band; a band the
//     operation is not on is no window. Among the announced bands, the ones the operator still needs
//     come first: the window of a needed band is the row's window while one opens today.
//   · THE WINDOW AND THE WORK BUTTON NAME ONE BAND. Work works the window's band, so a row never
//     says one band and offers another. An operation that is open now can be worked whether or not
//     the operator still needs it; one that opens later is offered ahead of time only on a band
//     still needed.
//   · THE ROWS ARE IN THE ORDER OF THE OPERATOR'S NEXT CHANCE: open now first (the strongest need
//     first), then by how soon the window opens, then the ones with no opening today.
//   · A BAR NEVER LEAVES ITS TRACK. A time line clips each operation to the weeks it shows and says
//     on which side it was cut; an operation wholly outside them has no bar and keeps its row.
//   · AN OPERATION'S RECENT SPOTS ARE THE SPOTS OF ITS STATION, under any of its portable forms
//     (3Y0K/P, LA/3Y0K): the engine's own same-station rule (callsign `sameCall`), never a prefix
//     match, so 3Y0KA is not 3Y0K. Newest first, as the call card takes the latest one.
//   · THOSE SPOTS ARE SHOWN ONLY WHILE THE STATION HAS A SPOT FEED: spot networks on, Unassisted mode
//     off, and the feed running (it starts once a real callsign is set). Without one an empty list
//     would read as "nobody is hearing the operation", so the part is left out instead.
import type { BandOutlook, CalendarEntry, DxpedDashboard, DxpedWindow, FeedHealth, NeedKind, Settings, SpotRow, WorkableCard } from '../types'
import { baseCall } from '../callsign'
import { OPEN_THRESHOLD } from '../propViz'

const HOUR = 3600
const DAY = 86_400

/** Strongest first, as the station ranks them. */
const NEED_ORDER: readonly NeedKind[] = ['Atno', 'NewBand', 'NewMode', 'Confirm', 'Satisfied']
const needRank = (n: NeedKind | null | undefined) => (n ? NEED_ORDER.indexOf(n) : NEED_ORDER.length)

/** The strongest of several needs, or null when there are none to judge. */
export function strongestNeed(needs: readonly (NeedKind | null | undefined)[]): NeedKind | null {
  let best: NeedKind | null = null
  for (const n of needs) if (n && needRank(n) < needRank(best)) best = n
  return best
}

/** When the operator can next work an operation. */
export type NextWindow =
  /** Open this hour on `band`; the run of open hours ends at `untilUnix` (null: open all day). */
  | { kind: 'open'; band: string; untilUnix: number | null }
  /** Closed now; `band` opens at `atUnix`. */
  | { kind: 'opens'; band: string; atUnix: number }
  /** The outlook has no open hour in the next 24. */
  | { kind: 'none' }
  /** No outlook to read: what the work-now card says, if there is one. */
  | { kind: 'card'; open: boolean; band: string; hint: string }
  | { kind: 'unknown' }

const openAt = (o: BandOutlook, hour: number) => (o.hourly[((hour % 24) + 24) % 24] ?? 0) >= OPEN_THRESHOLD

/** The next window in a band-by-hour outlook (24 values per band, by UTC hour). */
export function nextWindow(outlook: readonly BandOutlook[], nowUnix: number): NextWindow {
  const bands = outlook.filter((o) => o.hourly?.length === 24)
  if (bands.length === 0) return { kind: 'unknown' }
  const hourStart = nowUnix - (((nowUnix % HOUR) + HOUR) % HOUR)
  const nowHour = Math.floor((((nowUnix % DAY) + DAY) % DAY) / HOUR)
  const openNow = bands.filter((o) => openAt(o, nowHour))
  if (openNow.length > 0) {
    // The band that is strongest THIS hour, not the one with the best day.
    const best = openNow.reduce((a, b) => ((b.hourly[nowHour] ?? 0) > (a.hourly[nowHour] ?? 0) ? b : a))
    let run = 1
    while (run < 24 && openAt(best, nowHour + run)) run++
    return { kind: 'open', band: best.band, untilUnix: run >= 24 ? null : hourStart + run * HOUR }
  }
  for (let ahead = 1; ahead < 24; ahead++) {
    const opening = bands.filter((o) => openAt(o, nowHour + ahead))
    if (opening.length === 0) continue
    const h = (nowHour + ahead) % 24
    const best = opening.reduce((a, b) => ((b.hourly[h] ?? 0) > (a.hourly[h] ?? 0) ? b : a))
    return { kind: 'opens', band: best.band, atUnix: hourStart + ahead * HOUR }
  }
  return { kind: 'none' }
}

/** The day at a glance: each UTC hour's best likelihood over every band (24 values), or null. */
export function dayStrip(outlook: readonly BandOutlook[]): number[] | null {
  const bands = outlook.filter((o) => o.hourly?.length === 24)
  if (bands.length === 0) return null
  return Array.from({ length: 24 }, (_, h) => Math.max(...bands.map((o) => o.hourly[h] ?? 0)))
}

/** What a Work button hands the app: the call, the band, and the announced modes it routes by. */
export interface WorkTarget {
  call: string
  band: string
  modes: string[]
}

/** An outlook limited to the bands an operation announced (all of it when it announced none). */
export function announcedOutlook(outlook: readonly BandOutlook[], announced: readonly string[]): BandOutlook[] {
  if (announced.length === 0) return [...outlook]
  const on = new Set(announced.map((b) => b.toLowerCase()))
  return outlook.filter((o) => on.has(o.band.toLowerCase()))
}

/** One operation on the air. */
export interface OnAirRow {
  call: string
  /** What its announcement said. Null from a station too old to send it. */
  entry: CalendarEntry | null
  entity: string
  /** What it is for the operator; null when the station did not judge it. */
  need: NeedKind | null
  /** Its work-now cards (one per band still needed), the station's order (best first). */
  cards: WorkableCard[]
  /** What the row's Work button works: the window's own band. Null when there is no window to work. */
  work: WorkTarget | null
  window: DxpedWindow | undefined
  /** The band-by-hour outlook the row reads (the modelled window's, else the announcement's). */
  outlook: BandOutlook[]
  next: NextWindow
  strip: number[] | null
}

/** Sort key: open now, then opening (soonest first), then no opening, then unknown. */
function nextOrder(n: NextWindow): [number, number] {
  switch (n.kind) {
    case 'open':
      return [0, 0]
    case 'card':
      return n.open ? [0, 0] : [2, 0]
    case 'opens':
      return [1, n.atUnix]
    case 'none':
      return [3, 0]
    default:
      return [4, 0]
  }
}

/** The rows of "On the air now", in the order of the operator's next chance. */
export function onAirRows(
  dash: Pick<DxpedDashboard, 'workableNow' | 'active' | 'onAir'>,
  windows: ReadonlyMap<string, DxpedWindow>,
  nowUnix: number,
): OnAirRow[] {
  const cardsBy = new Map<string, WorkableCard[]>()
  for (const c of dash.workableNow) {
    const k = c.call.toUpperCase()
    cardsBy.set(k, [...(cardsBy.get(k) ?? []), c])
  }
  const entries = new Map((dash.onAir ?? []).map((e) => [e.call.toUpperCase(), e]))
  // The station's own order first, then anything only a card or the active list names.
  const calls: string[] = []
  for (const k of [...entries.keys(), ...dash.active.map((c) => c.toUpperCase()), ...cardsBy.keys()]) if (!calls.includes(k)) calls.push(k)

  const rows = calls.map((k): OnAirRow => {
    const entry = entries.get(k) ?? null
    const cards = cardsBy.get(k) ?? []
    const window = windows.get(k)
    const outlook = announcedOutlook(window?.outlook?.length ? window.outlook : (entry?.outlook ?? []), entry?.bands ?? [])
    // A card exists only for a band still needed.
    const needed = new Set(cards.map((c) => c.band.toLowerCase()))
    const ofNeeded = nextWindow(outlook.filter((o) => needed.has(o.band.toLowerCase())), nowUnix)
    let next = ofNeeded.kind === 'open' || ofNeeded.kind === 'opens' ? ofNeeded : nextWindow(outlook, nowUnix)
    // Live reports toward its region outrank a model that calls the band closed this hour.
    const heard = cards.find((c) => c.status === 'WorkNow' && c.liveConfirmed)
    if (next.kind !== 'open' && heard) next = { kind: 'card', open: true, band: heard.band, hint: heard.windowHint }
    if (next.kind === 'unknown' && cards.length > 0) {
      const c = cards.find((x) => x.status !== 'NotOpen') ?? cards[0]
      next = { kind: 'card', open: c.status === 'WorkNow', band: c.band, hint: c.windowHint }
    }
    const call = entry?.call ?? cards[0]?.call ?? dash.active.find((c) => c.toUpperCase() === k) ?? k
    const band = next.kind === 'open' || next.kind === 'opens' || next.kind === 'card' ? next.band : null
    const onNeeded = band != null && needed.has(band.toLowerCase())
    const openNow = next.kind === 'open' || (next.kind === 'card' && next.open)
    const work: WorkTarget | null =
      band != null && (openNow || onNeeded) ? { call, band, modes: entry?.modes ?? cards.find((c) => c.band === band)?.modes ?? cards[0]?.modes ?? [] } : null
    return {
      call,
      entry,
      entity: entry?.entity ?? cards[0]?.entity ?? '',
      // A card exists only for a band still needed, so with no entry and no card the station has
      // said it is on the air and nothing is left to work: worked.
      need: entry ? (entry.need ?? null) : (strongestNeed(cards.map((c) => c.need)) ?? (dash.onAir ? null : 'Satisfied')),
      cards,
      work,
      window,
      outlook,
      next,
      strip: dayStrip(outlook),
    }
  })
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => {
      const [ka, ta] = nextOrder(a.row.next)
      const [kb, tb] = nextOrder(b.row.next)
      return ka - kb || ta - tb || needRank(a.row.need) - needRank(b.row.need) || a.i - b.i
    })
    .map((x) => x.row)
}

/** Which operations a time line lists. */
export type TimelineFilter = 'all' | 'needed' | 'soon'

/** Whether an entry passes a filter. "Needed" keeps what the station did not judge: unknown is not worked. */
export function passesFilter(e: CalendarEntry, filter: TimelineFilter, nowUnix: number): boolean {
  if (filter === 'needed') return e.need !== 'Satisfied'
  if (filter === 'soon') return e.startUnix <= nowUnix + 7 * DAY
  return true
}

export interface TimelineBar {
  entry: CalendarEntry
  /** On the air at `nowUnix`. */
  onAir: boolean
  /** Whole days until it starts (at least 1); null once it has started. */
  startsInDays: number | null
  /** The bar, as fractions of the track (0..1); null when the operation is wholly outside it. */
  bar: { left: number; width: number; cutLeft: boolean; cutRight: boolean } | null
}

export interface Timeline {
  startUnix: number
  endUnix: number
  /** Where "now" stands on the track (0..1). */
  now: number
  /** One tick a week, the first at today's UTC midnight. */
  ticks: { unix: number; at: number }[]
  rows: TimelineBar[]
}

/** How far before today the track starts when it lists the operations on the air, so each shows how
 *  long it has been on. */
const LEAD_DAYS = 7

/** The time line of `weeks` weeks from today, by start date: the operations still to start, and with
 *  `withOnAir` the ones on the air too (they have their own table above, so they are left out unless
 *  asked for: what is coming is then the first thing on the track). */
export function timeline(entries: readonly CalendarEntry[], nowUnix: number, weeks: number, withOnAir = false): Timeline {
  const today = nowUnix - (((nowUnix % DAY) + DAY) % DAY)
  const startUnix = today - (withOnAir ? LEAD_DAYS : 0) * DAY
  const endUnix = today + weeks * 7 * DAY
  const span = endUnix - startUnix
  const at = (unix: number) => (unix - startUnix) / span
  const seen = new Set<string>()
  const rows = [...entries]
    .filter((e) => e.endUnix > nowUnix && (withOnAir || e.startUnix > nowUnix))
    .sort((a, b) => a.startUnix - b.startUnix || a.call.localeCompare(b.call))
    .filter((e) => {
      // An operation the station lists both as on the air and as coming is one row.
      const k = `${e.call.toUpperCase()}|${e.startUnix}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .map((entry): TimelineBar => {
      const onAir = entry.startUnix <= nowUnix
      const from = Math.max(entry.startUnix, startUnix)
      const to = Math.min(entry.endUnix, endUnix)
      return {
        entry,
        onAir,
        startsInDays: onAir ? null : Math.max(1, Math.ceil((entry.startUnix - nowUnix) / DAY)),
        bar: to > from ? { left: at(from), width: at(to) - at(from), cutLeft: entry.startUnix < startUnix, cutRight: entry.endUnix > endUnix } : null,
      }
    })
  const ticks = Array.from({ length: weeks }, (_, i) => today + i * 7 * DAY).map((unix) => ({ unix, at: at(unix) }))
  return { startUnix, endUnix, now: at(nowUnix), ticks, rows }
}

/** The newest `limit` spots of the station `call` names, its portable forms included; a spot of
 *  unknown age (−1) after every one whose age is known. */
export function recentSpotsOf(spots: readonly SpotRow[], call: string, limit = 5): SpotRow[] {
  const key = baseCall(call)
  const age = (s: SpotRow) => (s.ageSecs < 0 ? Number.MAX_SAFE_INTEGER : s.ageSecs)
  return spots
    .filter((s) => baseCall(s.call) === key)
    .sort((a, b) => age(a) - age(b))
    .slice(0, limit)
}

/** Whether the station has a spot feed to read an operation's recent spots from. The feed's running
 *  flag stays up after the spot networks are switched off (its daemon runs until exit), so the setting
 *  is read as well; unread settings or health count as no feed. */
export function hasSpotFeed(
  settings: Pick<Settings, 'clusterEnabled' | 'unassistedMode'> | null | undefined,
  health: FeedHealth | null | undefined,
): boolean {
  return settings?.clusterEnabled === true && settings.unassistedMode !== true && health?.cluster.enabled === true
}
