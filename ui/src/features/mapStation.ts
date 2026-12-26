// THE STATION THE MAPS FOLLOW — which one it is and where it is, in one place, so the 2-D map (MapView) and the
// 3-D globe (Globe3D) draw the line, the mark and the reasons for the same station.
//
// WHICH. Three things name a station: the CONTACT (the FT QSO's DX call, or the call in the log strip of the
// section on the air), the SELECTION (a click on a map, a roster or a decode) and the LOGBOOK's row being read.
// The latest one the operator or the radio turned to is followed: a new contact, a new selection or a new row takes
// the map, and when it ends the one before it comes back. A grid that lands later for the same call is no new turn.
//
// WHERE. The square the station itself gave (the exchange, the log row, the roster), a spot placed by its own
// square, then the shack's own answer for the call (features/callBearing, read only: where Point would aim), and
// last the centre of its country, marked `approx`. With none of these there is no position, and the maps say so.
//
// ACROSS WINDOWS. The contact and the Logbook's row are known in the main window; its maps and those of the
// pop-outs read them from one shared key, heard as a `storage` event (the pattern of features/freqMarkers). The key
// is what the operator is looking at now, never a setting: App empties it when it starts.
//
// Nothing here selects a peer, tunes, or reaches a transmitter: App's active peer is only read.
import { useMemo, useSyncExternalStore } from 'react'
import { gridToLatLon, type LatLon } from '../grid'
import { destinationPoint } from '../mapGeo'
import type { PropagationSnapshot, Station } from '../types'
import { useCallBearings, type CallAim } from './callBearing'

/** SHARED (storage-scope.test.ts). */
export const MAP_FOLLOW_KEY = 'nexus.map.follow'

export type StationSource = 'contact' | 'selected' | 'log'
export interface StationSeat {
  call: string
  /** The grid that came with it (the exchange, the log row), if any. */
  grid: string | null
}
export interface MapFollow {
  contact: StationSeat | null
  selected: StationSeat | null
  log: StationSeat | null
  /** Latest turn first. */
  order: readonly StationSource[]
}

const NOBODY: MapFollow = { contact: null, selected: null, log: null, order: ['contact', 'selected', 'log'] }

/** A call as a seat, or null for none (`*` is the band's own channel, not a station). */
export function seatOf(call: string | null | undefined, grid?: string | null): StationSeat | null {
  const c = call?.trim().toUpperCase()
  return c && c !== '*' ? { call: c, grid: grid?.trim() || null } : null
}

/** The follow after `source` named `seat` (or nobody). The same object when nothing changed. */
export function turnTo(was: MapFollow, source: StationSource, seat: StationSeat | null): MapFollow {
  const old = was[source]
  if (old?.call === seat?.call && old?.grid === seat?.grid) return was
  const turned = seat != null && seat.call !== old?.call
  return { ...was, [source]: seat, order: turned ? [source, ...was.order.filter((s) => s !== source)] : was.order }
}

/** The seat a map follows. `selectedCall` is the map's own selection: one the main window does not have (a board's
 *  own, features/widgets/selectionBus) is a click on this very map, and it leads. */
export function seatToFollow(f: MapFollow, selectedCall: string | null): StationSeat | null {
  const selected = seatOf(selectedCall)
  if (selected && selected.call !== f.selected?.call) return selected
  const now = { ...f, selected }
  for (const s of f.order) if (now[s]) return now[s]
  return null
}

const listeners = new Set<() => void>()
let readRaw: string | null = null
let read: MapFollow = NOBODY

function seatFrom(v: unknown): StationSeat | null {
  const s = v as { call?: unknown; grid?: unknown } | null | undefined
  return typeof s?.call === 'string' ? seatOf(s.call, typeof s.grid === 'string' ? s.grid : null) : null
}

/** What is followed now; one object for as long as the stored text is the same. */
export function mapFollow(): MapFollow {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(MAP_FOLLOW_KEY)
    if (raw === readRaw) return read
    const v = JSON.parse(raw ?? 'null') as Partial<Record<keyof MapFollow, unknown>> | null
    const order = Array.isArray(v?.order) ? NOBODY.order.filter((s) => (v.order as unknown[]).includes(s)) : []
    read =
      order.length === NOBODY.order.length
        ? { contact: seatFrom(v?.contact), selected: seatFrom(v?.selected), log: seatFrom(v?.log), order: v!.order as StationSource[] }
        : NOBODY
  } catch {
    read = NOBODY
  }
  readRaw = raw
  return read
}

function write(next: MapFollow): void {
  try {
    localStorage.setItem(MAP_FOLLOW_KEY, JSON.stringify(next))
  } catch {
    return // storage off: the maps follow their own selection alone
  }
  listeners.forEach((l) => l())
}

/** The main window says who a source names now. Only a change is written: each write wakes the other windows. */
export function publishStation(source: StationSource, seat: StationSeat | null): void {
  const was = mapFollow()
  const next = turnTo(was, source, seat)
  if (next !== was) write(next)
}

/** The main window has started: whatever the last run followed is over. */
export function clearMapFollow(): void {
  if (mapFollow() !== NOBODY) write(NOBODY)
}

function subscribe(l: () => void): () => void {
  const on = (e: StorageEvent) => {
    if (e.key === MAP_FOLLOW_KEY || e.key === null) l()
  }
  listeners.add(l)
  window.addEventListener('storage', on)
  return () => {
    listeners.delete(l)
    window.removeEventListener('storage', on)
  }
}

/** The station a map follows, placed. */
export interface MapStation {
  call: string
  /** Null: nothing places it. */
  ll: LatLon | null
  /** Placed at the centre of its country (or of the spot's entity) only. */
  approx: boolean
  /** The map's own selection: the host's path outlook is about this station. */
  isSelection: boolean
  /** False while the shack is still being asked where it is. */
  settled: boolean
}

interface Place {
  ll: LatLon
  approx: boolean
}

/** Where what this window already holds puts the station, or null. */
export function knownPlace(
  seat: StationSeat,
  me: LatLon | null,
  stations: readonly Station[],
  prop: PropagationSnapshot | null,
): Place | null {
  const same = (call: string) => call.toUpperCase() === seat.call
  for (const grid of [seat.grid, stations.find((s) => same(s.call))?.grid]) {
    const ll = grid ? gridToLatLon(grid) : null
    if (ll) return { ll, approx: false }
  }
  const spot = prop?.spots?.find((s) => same(s.call))
  if (spot) return { ll: { lat: spot.lat, lon: spot.lon }, approx: !!spot.approx }
  const card = me && prop?.dxpeditions?.workableNow?.find((c) => same(c.call))
  return card ? { ll: destinationPoint(me, card.bearingDeg, card.distanceKm), approx: true } : null
}

/** The shack's answer for the call, as a place. */
export function aimedPlace(aim: CallAim | undefined, me: LatLon | null): Place | null {
  if (!me || !aim || !('bearing' in aim)) return null
  const { pointed, km } = aim.bearing
  return { ll: destinationPoint(me, pointed.bearing, km), approx: pointed.to === 'country' }
}

const NO_CALLS: readonly string[] = []

/** The station this map follows, or null for nobody. `on` false (an embedded map) follows nobody and asks nothing.
 *  One object until something in it changes, so a map may key a redraw on it. */
export function useMapStation(
  me: LatLon | null,
  selectedCall: string | null,
  stations: readonly Station[],
  prop: PropagationSnapshot | null,
  on = true,
): MapStation | null {
  const follow = useSyncExternalStore(subscribe, mapFollow)
  const seat = on ? seatToFollow(follow, selectedCall) : null
  const known = seat ? knownPlace(seat, me, stations, prop) : null
  const ask = seat != null && me != null && (known == null || known.approx)
  const aim = useCallBearings(ask ? [seat.call] : NO_CALLS).get(seat?.call ?? '')
  const aimed = ask ? aimedPlace(aim, me) : null
  // The shack's own fix beats a country's centre; between two centres the one already on the map stays.
  const place = known && (!aimed || aimed.approx) ? known : (aimed ?? known)
  const call = seat?.call ?? null
  const lat = place?.ll.lat ?? null
  const lon = place?.ll.lon ?? null
  const approx = place?.approx ?? false
  const isSelection = call != null && call === selectedCall?.trim().toUpperCase()
  const settled = !ask || aim !== undefined
  return useMemo(
    () => (call == null ? null : { call, ll: lat == null || lon == null ? null : { lat, lon }, approx, isSelection, settled }),
    [call, lat, lon, approx, isSelection, settled],
  )
}
