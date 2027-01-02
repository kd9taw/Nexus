// User-defined watch list — "tell me loudly when THIS shows up." Generalizes the
// DXpedition chase-star to arbitrary operator-defined targets: a specific call, a
// wildcard/prefix (VP8*, *ABC), or a whole DXCC entity, optionally gated by CQ-only
// and a minimum SNR. A match fires the loudest alert tier (it's what the operator asked
// to be told about); the station raises it, from the copy App sends it (`setWatchList`).
//
// The same list MARKS the station afterwards (maintainer, 2026-09-23): the Call Roster, the
// Stations list and Spots put a WATCH tile on every row it names. All three ask ONE matcher
// (`useWatchMatch` → `watchedEntry`), so they can never disagree about a station.
//
// Persisted in localStorage (like the chase star) so there's no backend/settings change;
// the matcher is pure so it's fully unit-tested.

import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { durableGet, durableSet } from './features/durableStore'

export type WatchKind = 'call' | 'dxcc' | 'grid'

export interface WatchFilter {
  /** Stable id for list keys + removal. */
  id: string
  kind: WatchKind
  /** For `call`: an exact call or a `*`-wildcard (e.g. `VP8*`, `*ABC`, `3Y0*`). For
   * `dxcc`: a country/entity name matched case-insensitively against the decode's country.
   * For `grid`: an exact 4-char square (`FN31`) or a `*`-wildcard (`EM7*`, `EM*`) — FT8/FT4
   * frames carry 4-char grids, so a 2-char field wants the star. */
  value: string
  /** Only alert on a CQ call (not mid-QSO chatter). Default false. */
  cqOnly?: boolean
  /** Only alert when SNR ≥ this (dB). Null/undefined = any signal. */
  minSnr?: number | null
  /** Optional friendly label shown in the alert (e.g. "Bouvet DXpedition"). */
  label?: string
  /** #390 — the operator's own note on the entry: why it is on the list and when it can come off
   *  ("Samoa DXp 9/27-10/3"). Shown and edited in the Settings manager, and nowhere else. Nothing
   *  matches or gates on it, and the station is never sent it (App sends every other field).
   *  Absent when there is none, never an empty string. */
  notes?: string
  /** #299 — the colour the operator picked for this entry, one of `WATCH_COLORS`, so a watched call
   *  they care about most stands out from the rest. Every list that marks a watched station paints
   *  it in this colour instead of the default lime. Display only: the station is never sent it.
   *  Absent = the default lime. */
  color?: WatchColor
}

/** #299 — the colours a watch entry can wear. A small fixed palette rather than a free picker: each
 *  one is defined twice in styles.css (`--watch-<name>`), a bright value for the dark themes and a
 *  dark ink for the light ones, so it reads in every theme — a free colour could only read in one. */
export const WATCH_COLORS = ['pink', 'red', 'orange', 'yellow', 'cyan', 'violet'] as const
export type WatchColor = (typeof WATCH_COLORS)[number]

/** The inline style that paints a watch entry's mark in the entry's colour: it re-points
 *  `--need-watch`, the one token every watch mark draws with (the tile, the Band Activity row), on
 *  that element. No colour = no style, so the mark keeps the theme's lime. */
export function watchColorStyle(c: WatchColor | null | undefined): CSSProperties | undefined {
  return c && (WATCH_COLORS as readonly string[]).includes(c)
    ? ({ '--need-watch': `var(--watch-${c})` } as CSSProperties)
    : undefined
}

const STORAGE_KEY = 'nexus.watchlist'
/** Dispatched by every writer of the list after it saves — the Settings manager
 *  (`WatchlistPanel`) and the one-time fold of the retired wanted list (`features/watchlistFold`);
 *  App (the copy it sends the station, for its alerts and the Needed board), `useWatchMatch`
 *  and the manager itself re-read the list on it. */
export const WATCHLIST_CHANGED = 'nexus:watchlist-changed'

/** Escape a string for literal use inside a RegExp. */
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Match a callsign against a pattern that may contain `*` wildcards (glob-style). */
export function matchCallPattern(call: string, pattern: string): boolean {
  const c = call.toUpperCase()
  const p = pattern.toUpperCase().trim()
  if (!p) return false
  if (!p.includes('*')) return c === p
  const re = new RegExp('^' + p.split('*').map(escapeRegex).join('.*') + '$')
  return re.test(c)
}

/** What a watch entry can name about a station. A decode, a roster row and a cluster spot each
 *  carry these under names of their own (`from` or `call`, `country` or `entity`); the caller
 *  maps them. */
export interface WatchSubject {
  call: string | null | undefined
  /** The cty.dat entity name; '' or null when it could not be resolved. */
  entity?: string | null
  grid?: string | null
}

/** Does this entry name this station — its call or prefix, its DXCC entity, or its grid? The
 *  IDENTITY half of a watch match, which the lists ask (`watchedEntry`). `call` arrives
 *  uppercased. */
function entryNames(
  f: WatchFilter,
  call: string,
  entity: string | null | undefined,
  grid: string | null | undefined,
): boolean {
  if (f.kind === 'call') return matchCallPattern(call, f.value)
  if (f.kind === 'dxcc') {
    const country = (entity ?? '').toUpperCase().trim()
    return country !== '' && country === f.value.toUpperCase().trim()
  }
  if (f.kind === 'grid') {
    // Only frames that carry a grid can match (CQ + first reply, per protocol) — a
    // grid-less row is "unknown", never a hit. matchCallPattern is a general glob.
    const g = (grid ?? '').toUpperCase().trim()
    return g !== '' && matchCallPattern(g, f.value)
  }
  return false
}

/**
 * The entry that puts a station on the watch list, for the lists that MARK it (the Call Roster,
 * the Stations list, Spots): the FIRST entry that names it, or null.
 *
 * IDENTITY ONLY. `cqOnly` and `minSnr` are the alert's gates ("only alert on a CQ call", "only
 * alert when SNR ≥"), which the station applies when it raises the alert. A station does not
 * leave the watch list when it answers somebody or fades a few dB. Gated here, a row would lose its tile — and drop
 * out of Needed only — every time the station stopped calling CQ, and a cluster spot, which
 * carries neither a CQ flag nor an SNR, could never agree with the roster about the same call.
 */
export function watchedEntry(s: WatchSubject, filters: readonly WatchFilter[]): WatchFilter | null {
  const call = (s.call ?? '').toUpperCase()
  if (!call) return null
  for (const f of filters) if (entryNames(f, call, s.entity, s.grid)) return f
  return null
}

/** How many rows one matcher remembers before starting over. A long contest session hears
 *  thousands of distinct stations; a forgotten answer only costs working it out again. */
const MATCH_MEMO_MAX = 5000
const NO_WATCH = (): WatchFilter | null => null

/**
 * `watchedEntry`, memoised per row for ONE watch list. The roster recomputes on every decode
 * period with dozens of rows, and a row's answer depends only on the list and on the row's call,
 * entity and grid — so it is worked out once per distinct row and read back after that. A
 * changed list gets a new matcher (`useWatchMatch` keys it on the list); no list costs nothing.
 */
export function watchMatcher(filters: readonly WatchFilter[]): (s: WatchSubject) => WatchFilter | null {
  if (filters.length === 0) return NO_WATCH
  const memo = new Map<string, WatchFilter | null>()
  return (s) => {
    const key = `${s.call ?? ''}\n${s.entity ?? ''}\n${s.grid ?? ''}`
    const known = memo.get(key)
    if (known !== undefined) return known
    if (memo.size >= MATCH_MEMO_MAX) memo.clear()
    const found = watchedEntry(s, filters)
    memo.set(key, found)
    return found
  }
}

/**
 * The operator's watch list as a live matcher, for the lists that mark watched stations. It
 * reads the list where the alert path does (`loadWatchlist`) and re-reads it on the event the
 * Settings manager dispatches after every edit, so a tile comes and goes with the list: no
 * remount, no second copy.
 */
export function useWatchMatch(): (s: WatchSubject) => WatchFilter | null {
  const list = useWatchlist()
  return useMemo(() => watchMatcher(list), [list])
}

/** The operator's watch list as it is now, re-read on every writer's announcement — for a control
 *  that shows the entries (the Needed board's Countries chip). */
export function useWatchlist(): WatchFilter[] {
  const [list, setList] = useState<WatchFilter[]>(loadWatchlist)
  useEffect(() => {
    const resync = () => setList(loadWatchlist())
    window.addEventListener(WATCHLIST_CHANGED, resync)
    return () => window.removeEventListener(WATCHLIST_CHANGED, resync)
  }, [])
  return list
}

/** A short human label for a matched filter, for the alert toast. */
export function watchLabel(f: WatchFilter): string {
  if (f.label?.trim()) return f.label.trim()
  if (f.kind === 'dxcc') return f.value
  if (f.kind === 'grid') return `grid ${f.value.toUpperCase()}`
  return f.value.toUpperCase()
}

/** Load the saved watch list (empty on first run or any parse error). */
export function loadWatchlist(): WatchFilter[] {
  try {
    const raw = durableGet(STORAGE_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    return arr
      .filter(
        (f): f is WatchFilter =>
          f &&
          typeof f.id === 'string' &&
          (f.kind === 'call' || f.kind === 'dxcc' || f.kind === 'grid') &&
          typeof f.value === 'string',
      )
      .map((f) => {
        // A note that is not text (a hand-edited or damaged file) is dropped, and never the entry
        // it rides on: that is still a station the operator asked to watch. Any other entry comes
        // back as the very object that was stored.
        // The same for a colour that is not one of the palette's.
        const badNotes = f.notes !== undefined && typeof f.notes !== 'string'
        const badColor = f.color !== undefined && !(WATCH_COLORS as readonly unknown[]).includes(f.color)
        if (!badNotes && !badColor) return f
        const kept = { ...f }
        if (badNotes) delete kept.notes
        if (badColor) delete kept.color
        return kept
      })
  } catch {
    return []
  }
}

/** Persist the watch list. */
export function saveWatchlist(filters: WatchFilter[]): void {
  try {
    durableSet(STORAGE_KEY, JSON.stringify(filters))
  } catch {
    // storage full / unavailable — non-fatal; the list just isn't remembered
  }
}

// Changed in another window: announced here as a change made here is, so App hands the station the list
// and no open manager saves an older copy over it.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) window.dispatchEvent(new Event(WATCHLIST_CHANGED))
  })
}

/** Save the list whole and announce it, the way the Settings manager does, so every reader
 *  (App's copy for the station, the lists' marks, an open manager) picks it up. */
function commitWatchlist(next: WatchFilter[]): void {
  saveWatchlist(next)
  window.dispatchEvent(new Event(WATCHLIST_CHANGED))
}

/** #346 — the entry that names exactly this call (not a wildcard, entity or grid), or null: the one
 *  a row's menu can take off the list without taking anyone else with it. */
export function exactCallEntry(list: readonly WatchFilter[], call: string): WatchFilter | null {
  const c = call.trim().toUpperCase()
  return list.find((f) => f.kind === 'call' && f.value.trim().toUpperCase() === c) ?? null
}

/** #346 — put one call on the watch list from a row's menu. Read from storage at the moment of the
 *  edit, so an entry another writer just added is kept. A call already on it by name is left alone. */
export function addCallToWatchlist(call: string): void {
  const list = loadWatchlist()
  const c = call.trim().toUpperCase()
  if (!c || exactCallEntry(list, c)) return
  commitWatchlist([...list, newWatchFilter('call', c)])
}

/** The country entry that names exactly this entity (case and outer spaces aside, as the matchers
 *  compare), or null: the one the Needed board's Countries chip and a row's menu take off again. */
export function entityEntry(list: readonly WatchFilter[], entity: string): WatchFilter | null {
  const e = entity.trim().toUpperCase()
  if (!e) return null
  return list.find((f) => f.kind === 'dxcc' && f.value.trim().toUpperCase() === e) ?? null
}

/** Put one DXCC entity on the watch list, under the name given — the country file's own, as the
 *  pickers and a row's country give it, since an entry matches by that name whole. Read from
 *  storage at the moment of the edit; an entity already on it is left alone. */
export function addEntityToWatchlist(entity: string): void {
  const list = loadWatchlist()
  const e = entity.trim()
  if (!e || entityEntry(list, e)) return
  commitWatchlist([...list, newWatchFilter('dxcc', e)])
}

/** Take a DXCC entity off the watch list: EVERY country entry naming it (case and outer spaces aside, as
 *  the matchers compare), since one left behind keeps the station watched. Two can exist: the Settings
 *  box adds without checking, and older lists may carry both. Every other entry is kept as stored. */
export function removeEntityFromWatchlist(entity: string): void {
  const e = entity.trim().toUpperCase()
  if (!e) return
  const list = loadWatchlist()
  const next = list.filter((f) => !(f.kind === 'dxcc' && f.value.trim().toUpperCase() === e))
  if (next.length !== list.length) commitWatchlist(next)
}

/** #346 — take one entry off the watch list by its id; every other entry is kept as stored. */
export function removeWatchEntry(id: string): void {
  const list = loadWatchlist()
  const next = list.filter((f) => f.id !== id)
  if (next.length !== list.length) commitWatchlist(next)
}

/** Make a new filter with a unique-enough id (no crypto dependency). */
export function newWatchFilter(kind: WatchKind, value: string, extra?: Partial<WatchFilter>): WatchFilter {
  const id = `${kind}-${value}-${Math.random().toString(36).slice(2, 8)}`
  return { id, kind, value: value.trim(), ...extra }
}
