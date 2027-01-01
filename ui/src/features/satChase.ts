// Satellite ★ favorites (a.k.a. the chase set — one concept, one storage key):
// which birds the operator cares about. Drives the Passes pane sort, the map
// emphasis (bigger icon + footprint ring), the Satellites section schedule,
// and which birds can carry pass alarms (satAlarm.ts).

import { disarmSatAlarm } from './satAlarm'
import { surfaceGet, surfaceHasOwn, surfaceSet } from './windowScope'
import { durableGet, durableSet } from './durableStore'
import type { SatPass, SatView } from '../types'

const KEY = 'nexus.sats.chasing'
const NORAD_KEY = 'nexus.sats.chasingNorad'
const FAV_ONLY_KEY = 'nexus.sats.favOnly'
/** Present once the operator has starred a satellite themselves. */
const HAND_KEY = 'nexus.sats.starredByHand'

/** Whether the operator has ever set a star themselves on this computer (from this build on). */
export function satStarTouchedByOperator(): boolean {
  try {
    return localStorage.getItem(HAND_KEY) === '1'
  } catch {
    return false
  }
}

/** Same-window change event, fired on every star toggle and ★/All chip flip.
 * localStorage has no same-window event, and the three Connect surfaces (pane,
 * 2-D map, 3-D globe) each hold their own React state over the ONE shared key —
 * without this, a chip flip on one surface reached the others only on their
 * next poll (up to 30 s of visible disagreement on the globe). */
export const SAT_CHASE_EVENT = 'nexus:satchase-changed'

function notifyChanged(): void {
  try {
    window.dispatchEvent(new Event(SAT_CHASE_EVENT))
  } catch {
    /* non-DOM env — same-window sync is best-effort, storage stays truthful */
  }
}

// A star set in another window: every surface here draws it too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === NORAD_KEY) notifyChanged()
  })
}

/** The persisted chased-bird set (uppercase names). Empty when storage is blocked. */
export function satChasingSet(): Set<string> {
  try {
    const raw = durableGet(KEY)
    if (!raw) return new Set()
    const arr = JSON.parse(raw)
    return new Set(Array.isArray(arr) ? arr.map((c) => String(c).toUpperCase()) : [])
  } catch {
    return new Set()
  }
}

/** Has this station EVER had a favorites list? Only [`toggleSatChasing`]
 * writes the key, so its mere PRESENCE — even holding `[]` — is an operator
 * who starred something and then cleared it. That is the only durable proof
 * an UPGRADING operator can have: the name→NORAD map ships with the seed
 * itself, so it is empty on every install that predates it, and reading the
 * map alone would re-star ten birds for every operator who had deliberately
 * emptied theirs. Blocked storage reads as "no record". */
export function satChasingEverSet(): boolean {
  try {
    return durableGet(KEY) != null
  } catch {
    return false
  }
}

/** Recorded NAME → NORAD for starred birds — the UI half of rename survival
 * (phase 4). ADDITIVE, never a key: the chase set above stays name-keyed (a
 * re-key would span alarms, fired keys, dial opt-outs and five command
 * signatures for no added correctness); this map just remembers which catalog
 * number a starred name meant, and entries survive unstars. Empty when
 * storage is blocked/corrupt. */
export function satChasingNorads(): Record<string, number> {
  try {
    const raw = durableGet(NORAD_KEY)
    if (!raw) return {}
    const obj = JSON.parse(raw)
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k.toUpperCase()] = v
    }
    return out
  } catch {
    return {}
  }
}

/** Flip the chase flag for a bird; returns the NEW state (true = now chasing).
 * Callers that know the bird's NORAD pass it so the name→NORAD record stays
 * current (see satChasingNorads); callers that don't simply omit it. */
export function toggleSatChasing(name: string, norad?: number | null, by: 'operator' | 'seed' = 'operator'): boolean {
  const set = satChasingSet()
  const key = name.toUpperCase()
  // Resolve the CURRENT state the way isSatChased does — NORAD first. After an
  // upstream rename the operator's star lives under the OLD name; a name-only
  // toggle would then ADD a second entry instead of unstarring (the stuck-★
  // bug: ★ shows ON via the NORAD match, but clicking it could never turn it
  // off). Matching entries include the clicked name itself plus every starred
  // name whose recorded catalog number is this bird's.
  const n = typeof norad === 'number' && Number.isFinite(norad) ? norad : null
  const norads = satChasingNorads()
  const matches = [...set].filter((s) => s === key || (n != null && norads[s] === n))
  const now = matches.length === 0
  // A star the operator SET, as against one the one-time seed set for them: the shell gives
  // Satellites its own place in the bar only for that (shell/areas.ts). Clearing a star, the seed's
  // or their own, marks nothing: turning a suggestion down is not setting satellites up.
  if (now && by === 'operator') {
    try {
      localStorage.setItem(HAND_KEY, '1')
    } catch {
      /* storage blocked: the stars do not persist either */
    }
  }
  if (now) set.add(key)
  else {
    for (const s of matches) {
      set.delete(s)
      // Alarms only have a disarm surface on the schedule (favorites) — an
      // unstarred bird's alarm would otherwise fire orphaned forever. Disarmed
      // per REMOVED name: post-rename the alarm is armed under the old one.
      disarmSatAlarm(s)
    }
  }
  try {
    durableSet(KEY, JSON.stringify([...set]))
  } catch {
    /* storage blocked — applies this session via the read-back failure mode */
  }
  if (n != null) {
    try {
      durableSet(NORAD_KEY, JSON.stringify({ ...norads, [key]: n }))
    } catch {
      /* storage blocked — degrades exactly like the name set above */
    }
  }
  notifyChanged()
  return now
}

/** The ★ set resolved for MATCHING: starred names plus the catalog numbers
 * recorded for names that are starred RIGHT NOW. The NORAD record survives
 * unstars (see satChasingNorads), so it must never be read raw as a match
 * set — that would resurrect every bird the operator ever starred. */
export interface SatChaseKeys {
  names: Set<string>
  norads: Set<number>
}

export function satChaseKeys(): SatChaseKeys {
  const names = satChasingSet()
  const norads = new Set<number>()
  for (const [name, n] of Object.entries(satChasingNorads())) if (names.has(name)) norads.add(n)
  return { names, norads }
}

/** Is this bird starred? NORAD first (upstream renames change names, never
 * catalog numbers), name fallback for norad-less rows. */
export function isSatChased(
  name: string,
  norad: number | null | undefined,
  keys: SatChaseKeys,
): boolean {
  if (typeof norad === 'number' && keys.norads.has(norad)) return true
  return keys.names.has(name.toUpperCase())
}

/** The passes a planning surface offers: every bird's, but a weather satellite's (receive only) only
 * once it is a ★. Someone who never asked for them is not shown them as the next pass. */
export function passesToOffer(view: SatView, keys: SatChaseKeys): SatPass[] {
  const sending = new Set((view.birds ?? []).filter((b) => b.receiveOnly).map((b) => b.name))
  return (view.passes ?? []).filter((p) => !sending.has(p.name) || isSatChased(p.name, p.norad, keys))
}

/** The ★-only view of a bird/pass list. ZERO stars must never render an empty
 * sky on a fresh install, so it falls back to every bird that can be WORKED: it
 * drops only a bird the catalog positively classed as nothing but a beacon
 * (`classes` holding no other class, `[]` included). That fallback used to be the
 * whole list, a rule written on 2026-08-01 for Celestrak's 97-bird amateur group,
 * which the catalog stopped being three hours later. The mirror's union carries
 * 347 birds with elements today, 280 of them beacon-only telemetry cubesats
 * (measured 2026-10-04), and an operator with nothing starred saw all of them
 * ("every satellite ever launched", 2026-10-04). An unclassified bird stays (absent
 * `classes` is never a guess), and a pass row carries no classes, so the Passes
 * pane's list is unchanged. */
export function filterSatsToChased<
  T extends { name: string; norad?: number | null; classes?: string[] | null },
>(items: T[], keys: SatChaseKeys): T[] {
  if (keys.names.size === 0)
    return items.filter((it) => !it.classes || it.classes.some((c) => c !== 'beacon'))
  return items.filter((it) => isSatChased(it.name, it.norad, keys))
}

/** The ★/All chip choice for the Connect satellite surfaces — ONE surface-scoped
 * key that the Passes pane, the 2-D map layer, and the 3-D globe all read (three
 * keys would let the pane and the sky disagree about which birds exist). Shared
 * WITHIN a surface: a pop-out diverges after its first write — the documented
 * windowScope design, not an accident. Default
 * ON: the operator asked Connect to track the ★ birds; with zero stars the
 * filter falls back to the birds that can be worked (filterSatsToChased), so ON
 * is safe on day one. */
export function satFavOnly(): boolean {
  return surfaceGet(FAV_ONLY_KEY) !== '0'
}

export function setSatFavOnly(on: boolean): void {
  surfaceSet(FAV_ONLY_KEY, on ? '1' : '0')
  notifyChanged()
}

/** Make the ★/All choice this surface shows its own, if it is still the main
 * window's (ConnectView, on a pop-out's first show): read again on every open,
 * the borrowed value made a reload follow whatever the main window had flipped
 * to since. The value is unchanged, so nobody needs telling. */
export function keepSatFavOnly(): void {
  if (!surfaceHasOwn(FAV_ONLY_KEY)) surfaceSet(FAV_ONLY_KEY, satFavOnly() ? '1' : '0')
}
