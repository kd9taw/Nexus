// Durable storage for the browser-storage keys that hold REAL OPERATOR DATA (#28).
//
// The problem, from the audit: 37 keys lived in WebView2 `localStorage`, and while most are
// genuinely cosmetic, some are not — the radio memory channels, the watchlist, the satellite and
// DXpedition chase sets and their armed alarms, the profile list, and the UI scale, which is an
// ACCESSIBILITY setting and so not cosmetic at all. `localStorage` is invisible to the operator,
// does not sit beside settings.json, is not covered by any backup of it, is not per-profile, and
// is origin-scoped — so it is lost by a WebView2 data reset, an uninstall-then-reinstall rather
// than an upgrade in place, or a change of asset protocol. And because WebView2 keys its data
// folder on the bundle identifier, a rename of `com.kd9taw.tempo` would wipe the lot on every
// installed machine with no error and no migration.
//
// So these keys are mirrored into `ui-state.json`, a sibling of settings.json in the current
// profile's config directory. Durable, per-profile, and backed up with everything else.
//
// ── The contract, and why it is shaped like this ────────────────────────────────────────────
// `localStorage` is SYNCHRONOUS and every existing call site depends on that; the Tauri bridge is
// async. Rewriting a dozen modules to be async would be a far larger and riskier change than the
// bug warrants, so instead:
//
//   - `loadDurable()` runs ONCE at boot, before the UI reads anything, and fills an in-memory
//     cache. Call sites keep their synchronous reads.
//   - Writes go to `localStorage` AND to the cache, then schedule an async flush of the whole map.
//     `localStorage` therefore stays a live, current fallback rather than a stale one — which is
//     what makes a failed or slow flush harmless.
//   - On first run the cache is empty and `localStorage` holds everything, so the load MIGRATES:
//     any durable key present in `localStorage` and absent from the store is adopted. Nothing is
//     deleted from `localStorage` — the old copy is a free rollback, and the keys are tiny.
//
// The store is deliberately the SECOND source consulted on read, not the first: whichever copy is
// newer wins by construction, because every write updates both.
//
// ── A second writer ─────────────────────────────────────────────────────────────────────────
// This window is not the file's only writer: a pop-out has a store of its own, and a computer
// driving this station saves the station's keys from afar. A flush of the whole cache put back
// whatever they had written. So a flush reads the file again first and writes only the keys this
// window changed since the file last matched it, each over what the file holds now: merged by
// key. With no other writer the merge is the cache itself, byte for byte. A file that cannot be
// read, or is gone, is written whole, as before, which is what repairs one.
//
// And a list changed in another window of this Nexus is this window's the moment it is heard
// (`HEARD_KEYS`). A list is saved whole, so a window still holding the older one would put it back
// with its next change: a memory saved in the Memories window was gone again after a save in the
// main one.
//
// ── Another Nexus beside this one ───────────────────────────────────────────────────────────
// A window for each radio (`--profile`) is a program of its own with a file of its own, but on
// Windows they all share one `localStorage`. So its `storage` event does not say whose list it
// carries, and in the app no list is taken from it: a window tells the others by an event of the
// shell (programWindows.ts), which never leaves the program. Key and list are one message, so there
// is no moment at which one program's list could pass for another's. A browser page (the Remote
// page, the TV page) has no shell, and there the `storage` event is the one that is heard.
//
// ── Driving another station ─────────────────────────────────────────────────────────────────
// On a computer that drives another station, the station's keys (`STATION_KEYS`) come from that
// station and go back to it, and every other key stays here. This computer's own `localStorage`
// holds ITS station's memories and watch list, so for those keys it is never read, written or
// migrated from: a station whose list is empty must not be handed this computer's.

import { uiStateLoad, uiStateSave } from '../api'

/** The keys that hold operator data rather than preference. Everything NOT on this list stays in
 *  `localStorage`, which is the right home for a collapsed-panel flag or a chosen tab.
 *
 *  ⚠️ Base keys only — anything routed through `windowScope` is per-surface *chrome*, which is
 *  exactly what should NOT be durable. `storage-durability.test.ts` pins this list against the
 *  audit and fails if a key appears in both classifications. */
export const DURABLE_KEYS: readonly string[] = [
  'nexus.memory.bank.v2',
  'nexus.memory.bank.v1', // the orphaned predecessor: carried so an old install is not stranded
  'nexus.watchlist',
  'nexus.mail.callsign',
  'nexus.sats.chasing',
  'nexus.dxped.chasing',
  'nexus.sats.alarms',
  'nexus.sats.alarms.fired',
  // The transponder picked last on each bird, and its ★ favorite (features/satTransponderPref).
  'nexus.sats.transponders',
  'nexus.dxped.alarms',
  'nexus.dxped.alarms.fired',
  'nexus.profiles',
  'nexus.navOrder',
  // Accessibility, not decoration. An operator who needs a larger UI should not have to find
  // this setting again because a reinstall cleared a browser store they never knew existed.
  //
  // ⚠️ The CAP only. `nexus-ui-scale-mode` is in `PER_SURFACE` — a detached panel deliberately
  // carries its own scale mode — so a single durable global copy would fight the per-surface
  // scoping and its guard. The audit in #28 named both; the codebase has since split them, and
  // the split wins. The cap is the station-wide ceiling and is global.
  'nexus-ui-scale-cap',
  // Shrink to fit (useScale.ts `MAIN_AUTO_FLOOR`): the cap's companion, the same kind of eyesight
  // choice. An operator who turned it on for the large layout should not lose it to a reinstall.
  'nexus-ui-scale-shrink',
  // WHICH MODES THE OPERATOR RUNS. Turning CW, SSTV, RTTY and the rest off is a deliberate
  // setup of the station, not a preference — an operator who has pruned the rail to the four
  // things he actually uses should not find all fifteen back after an upgrade. Reported
  // 2026-08-21 against 1.7.5, alongside the panel layout below: settings.json survived and
  // these did not, which is exactly the split this file exists to correct.
  'nexus.features.v1',
  // THE ONE-TIME SWITCH TO FRAME + BAR (Conditions, step 5) — the main window's record that it ran, and
  // the layout it kept for one tap back. Durable so a reinstall or a restore from a backup can never run
  // the switch a second time, and so the kept layout is as safe as the panel record it replaced. The
  // MAIN window's only, the panel record's split: it carries its surface in the key (ConnectView
  // `switchKey`), so a pop-out's `nexus.connect.switch.<surface>` is not on this list and stays in
  // localStorage, per-surface chrome.
  'nexus.connect.switch.main',
  // THE LIBRARY OF BOARDS (features/boards/boardStore): every board the operator made, for every mode, section
  // and free board. Hours of arranging, and one library for all the station's windows, so it is beside the
  // settings and in the backup. Which board each place of a window shows is that window's own and stays in
  // localStorage (`nexus.boards.place`), like every other per-window choice. It stays on the computer the
  // operator sits at: a board is how THIS screen is arranged, not the station's data (not a `STATION_KEYS` entry).
  'nexus.boards.library',
  // That the operator answered whether to show FreeDV stations (useFreedvListAsk): a question about a connection to
  // an outside server, so a reinstall does not put it again. Asked at the station only.
  'nexus.freedv.listAsked',
  // The contests starred for a reminder (features/calendar). On the computer the operator sits at: that is where
  // the reminder shows.
  'nexus.contests.starred',
  // That the question about beta versions was answered (shell/betaRule): once per computer, so neither a lost browser
  // store nor a restored backup brings it back.
  'nexus.shell.betasAnswered',
]

/** The MAIN window's pane layout is durable; a detached panel's is not.
 *
 *  Panel keys are `nexus.panels.<view>.<instance>` ([`panelStorageKey`]), and the instance is
 *  what decides. Which panes you have hidden in the main window is a deliberate arrangement
 *  that takes real time to rebuild — the same operator report that moved `nexus.features.v1`
 *  above lost it on an upgrade. A POPPED-OUT panel's layout is genuinely per-surface chrome,
 *  which is what this file's header means by "the right home for a collapsed-panel flag", and
 *  it stays in localStorage where a second window's arrangement cannot fight the first's.
 *
 *  A prefix rule rather than an entry per view, because the alternative is a list that must be
 *  edited every time a cockpit is added — and the cockpit that gets forgotten is the one whose
 *  operator loses their layout. */
function isMainWindowPanelLayout(key: string): boolean {
  return key.startsWith('nexus.panels.') && key.endsWith('.main')
}

/** The station's own data among the durable keys: on a computer driving another station they
 *  live at that station, and every other durable key stays on the computer the operator sits at
 *  (the rail, its order, the UI scale's cap, the main window's layouts). The same list as
 *  `STATION_KEYS` in `crates/tempo-client/src/dispatch.rs`, which a test in
 *  `src-tauri/src/command_dispatch/tests.rs` holds to this one. */
export const STATION_KEYS: readonly string[] = [
  'nexus.dxped.alarms',
  'nexus.dxped.alarms.fired',
  'nexus.dxped.chasing',
  'nexus.mail.callsign',
  'nexus.memory.bank.v1',
  'nexus.memory.bank.v2',
  'nexus.profiles',
  'nexus.sats.alarms',
  'nexus.sats.alarms.fired',
  'nexus.sats.chasing',
  'nexus.sats.transponders',
  'nexus.watchlist',
]

/** The lists an operator changes in more than one window: what another window of this Nexus writes to
 *  them is taken over as it is heard (see "A second writer" above). The transponder kept for each satellite is
 *  changed in two windows too and is NOT here: it decides what a pass tunes. */
const HEARD_KEYS: ReadonlySet<string> = new Set([
  'nexus.memory.bank.v2',
  'nexus.watchlist',
  'nexus.sats.chasing',
  'nexus.sats.alarms',
  'nexus.dxped.chasing',
  'nexus.dxped.alarms',
  'nexus.boards.library',
  'nexus.contests.starred',
])

const durable = new Set(DURABLE_KEYS)
const station = new Set(STATION_KEYS)

/** In-memory mirror of `ui-state.json`. `null` until `loadDurable()` has run — distinct from an
 *  empty map, which is a real and normal first-run answer. */
let cache: Record<string, string> | null = null
/** Writes and removes that arrived BEFORE `loadDurable` filled the cache (`null` = remove).
 *  Without this buffer such a write reached `localStorage` only — the cache was `null` — and
 *  the loaded file then SHADOWED it for the whole session, because `durableGet` prefers the
 *  cache: the stale file value was served, and every flush re-persisted it. That is #205 to
 *  the letter: boot hygiene re-docks a stale popped-out pane before the store loads, and the
 *  waterfall came up "popped out" with no window on every launch, forever. The load applies
 *  these LAST, so a this-session write beats the file copy — the same
 *  whichever-copy-is-newer-wins contract every post-load write already has. */
let preLoad: Map<string, string | null> | null = null
let flushTimer: ReturnType<typeof setTimeout> | null = null
let flushing = false
/** The keys this window changed since the file last matched them, each with the number of its
 *  latest change: what a flush writes over the file. A change made while a flush is on its way
 *  keeps its key here for the next one. */
const dirty = new Map<string, number>()
let changes = 0
/** What another window of this Nexus wrote to a key last (`null` = removed), and when it was
 *  heard. It reaches the file a moment after it is heard (`scheduleFlush`), so a flush of this
 *  window in between reads the older one there: for `HEARD_MS` what was heard stands over it.
 *  After that the file is right again, whoever wrote it (a paired computer saves only there). */
const heard = new Map<string, { value: string | null; at: number }>()
const HEARD_MS = 10_000

/** What one window of the app tells the others of the same program: a list, whole. `from` is the
 *  window, which hears its own words too. */
export interface ListChange {
  from: string
  key: string
  value: string | null
}
const thisWindow = Math.random().toString(36).slice(2)

/** The windows of this program: to tell them a change, and to hear theirs. */
export interface ProgramWindows {
  tell: (change: ListChange) => void
  hear: (told: (change: ListChange) => void) => Promise<void>
}
/** `null` in a browser page. */
let program: ProgramWindows | null = null

/** Handed in by the app's entry before anything awaits: this module is on a panel's graph, so it
 *  never reads the window's backend object itself. */
export function setProgramWindows(windows: ProgramWindows): void {
  program = windows
}

/** Whether the readers have something new to read. Heard while the file is still being read, it waits
 *  for the load. */
function takeOver(key: string, value: string | null): boolean {
  if (!HEARD_KEYS.has(key) || elsewhere(key)) return false
  heard.set(key, { value, at: Date.now() })
  if (cache) putHeard(cache)
  return cache !== null
}

// Registered before any reader's own listener (they import this module), so a reader that reads
// again on the same event gets the new value.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key, newValue }) => {
    if (key !== null && !program) takeOver(key, newValue)
  })
}

function hearChange({ from, key, value }: ListChange): void {
  if (from === thisWindow || !takeOver(key, value)) return
  // The readers read again on the browser's event, and its own may have come before the list did.
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }))
}

/** Tell the other windows of this program. As the browser does, not for a value that is the same. */
function tellThisProgram(key: string, value: string | null): void {
  if (program && HEARD_KEYS.has(key) && durableGet(key) !== value) program.tell({ from: thisWindow, key, value })
}

/** Put what was heard in the last `HEARD_MS` over `map`. */
function putHeard(map: Record<string, string>): void {
  for (const [key, { value, at }] of heard) {
    if (Date.now() - at > HEARD_MS) heard.delete(key)
    else if (value === null) delete map[key]
    else map[key] = value
  }
}
/** This computer drives another station ([`setRemoteStation`]). */
let remote = false
/** On such a computer: whether the station's keys have been loaded from it. Until they have, a
 *  change to one is not kept, since it would be made over an empty copy and replace the
 *  station's own. */
let stationLoaded = false

/** Say that this computer drives another station, before [`loadDurable`]. */
export function setRemoteStation(on: boolean): void {
  remote = on
}

/** Whether this computer drives another station (client mode): said once as the app starts,
 *  before its first render. */
export function drivesAnotherStation(): boolean {
  return remote
}

/** A station key on a computer driving another station: never this computer's `localStorage`. */
function elsewhere(key: string): boolean {
  return remote && station.has(key)
}

function markDirty(key: string): void {
  heard.delete(key)
  dirty.set(key, ++changes)
}

/** Is this a key we promise to keep? */
export function isDurable(key: string): boolean {
  return durable.has(key) || isMainWindowPanelLayout(key)
}

/**
 * Load the durable store and migrate anything still only in `localStorage`.
 *
 * Call once, early, and `await` it before the first UI read. Never throws: a bridge that is not
 * there (a test, a plain browser) leaves the cache empty and every call site falls back to
 * `localStorage`, which is exactly the pre-#28 behaviour and is safe.
 */
export async function loadDurable(): Promise<void> {
  // First of all, so that no list is read before its changes are heard.
  await program?.hear(hearChange)
  let loaded: Record<string, string> = {}
  try {
    loaded = (await uiStateLoad()) ?? {}
  } catch {
    // No bridge, or the store could not be read. Fall back to localStorage entirely — but
    // this-session pre-load writes still land in the cache, so reads keep seeing them.
    cache = {}
    if (preLoad) {
      for (const [k, v] of preLoad) {
        if (elsewhere(k)) continue
        if (v !== null) cache[k] = v
        markDirty(k)
      }
      preLoad = null
    }
    return
  }
  // Migration: adopt what is only in localStorage. Absent-from-store is the test, NOT
  // empty-store — a key legitimately deleted by the operator must not come back from the dead
  // every launch just because localStorage still has it.
  let migrated = false
  for (const key of DURABLE_KEYS) {
    if (key in loaded || elsewhere(key)) continue
    const local = safeLocalGet(key)
    if (local !== null) {
      loaded[key] = local
      markDirty(key)
      migrated = true
    }
  }
  // The panel layouts cannot be walked from DURABLE_KEYS — they are matched by PREFIX, and
  // the set of views is not known here. So the migration walks localStorage itself for them.
  // Without this the promotion would be worthless to every EXISTING operator: their layout is
  // sitting in localStorage right now, and a rule that only protects future writes protects
  // nobody who already has one.
  for (const key of safeLocalKeys()) {
    if (!isMainWindowPanelLayout(key) || key in loaded) continue
    const local = safeLocalGet(key)
    if (local !== null) {
      loaded[key] = local
      markDirty(key)
      migrated = true
    }
  }
  putHeard(loaded)
  // This-session writes that arrived before the load beat the file copy (see `preLoad`) —
  // applied AFTER the migration walk, so a pre-load remove also wins over a localStorage
  // copy the migration would otherwise adopt.
  if (preLoad) {
    for (const [k, v] of preLoad) {
      if (v === null) delete loaded[k]
      else loaded[k] = v
      markDirty(k)
    }
    preLoad = null
    migrated = true
  }
  cache = loaded
  stationLoaded = true
  if (migrated) scheduleFlush()
}

/** Every `localStorage` key, or an empty list where storage is unavailable (private modes
 *  throw on access — the same guard `safeLocalGet` carries). */
function safeLocalKeys(): string[] {
  try {
    return Object.keys(window.localStorage)
  } catch {
    return []
  }
}

/** Read a durable key: the store first, then `localStorage`. Not so for a list the loaded file does
 *  not have: what `localStorage` held has been adopted, and what it holds since is another program's. */
export function durableGet(key: string): string | null {
  if (cache && key in cache) return cache[key]
  if (elsewhere(key) || (stationLoaded && HEARD_KEYS.has(key))) return null
  return safeLocalGet(key)
}

/** Write a durable key to BOTH stores. `localStorage` stays current so it is a live fallback. */
export function durableSet(key: string, value: string): void {
  if (elsewhere(key)) {
    // The station's, never this computer's: kept only once the station's copy has loaded.
    if (!stationLoaded) return
  } else {
    tellThisProgram(key, value)
    try {
      globalThis.localStorage.setItem(key, value)
    } catch {
      // Quota or a disabled store — the durable copy below is then the only one, which is fine.
    }
  }
  // ⚠️ NON-DURABLE KEYS STOP HERE, and that check belongs in this function rather than at the
  // call sites. Since the panel layouts became durable BY PREFIX, one module now calls this
  // with keys that are durable (the main window) and keys that are deliberately not (a
  // detached panel). Without this line, `durableSet` would quietly promote whatever it was
  // handed — which is how per-surface chrome ends up in a per-profile store, fighting the
  // scoping it was given on purpose. `isDurable` is the single authority; callers just call.
  if (!isDurable(key)) return
  if (cache) {
    cache[key] = value
    markDirty(key)
    scheduleFlush()
  } else {
    ;(preLoad ??= new Map()).set(key, value)
  }
}

/** Remove a durable key from both stores, so a delete actually sticks. */
export function durableRemove(key: string): void {
  if (elsewhere(key)) {
    if (!stationLoaded) return
  } else {
    tellThisProgram(key, null)
    try {
      globalThis.localStorage.removeItem(key)
    } catch {
      /* see durableSet */
    }
  }
  if (cache) {
    if (key in cache) {
      delete cache[key]
      markDirty(key)
      scheduleFlush()
    }
  } else if (isDurable(key)) {
    ;(preLoad ??= new Map()).set(key, null)
  }
}

/** Coalesce writes: a memory-bank edit rewrites the whole bank, and a drag reorder fires many. */
function scheduleFlush(): void {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushDurable()
  }, 250)
}

/** Write this window's changes over what the file holds now (see "A second writer" above), and
 *  take in what others wrote. Exported so a test can flush deterministically instead of waiting. */
export async function flushDurable(): Promise<boolean> {
  if (!cache || flushing) return false
  flushing = true
  try {
    const mine = new Map(dirty)
    let fresh: Record<string, string> | null = null
    try {
      fresh = (await uiStateLoad(true)) ?? {}
    } catch {
      fresh = null // the file does not read: written whole, as it always was
    }
    // A file that is gone reads as an empty one. Nobody emptied every list: written whole too.
    if (fresh && Object.keys(fresh).length === 0) fresh = null
    const merged: Record<string, string> = fresh ? { ...fresh } : { ...cache }
    if (fresh) {
      for (const key of mine.keys()) {
        if (key in cache) merged[key] = cache[key]
        else delete merged[key]
      }
    }
    const landed = await uiStateSave(merged)
    if (landed) {
      for (const [key, change] of mine) if (dirty.get(key) === change) dirty.delete(key)
      // What others wrote is this window's now, except where it has changed a key since.
      const next: Record<string, string> = {}
      for (const [key, value] of Object.entries(merged)) if (!dirty.has(key)) next[key] = value
      for (const key of dirty.keys()) if (key in cache) next[key] = cache[key]
      putHeard(next)
      cache = next
    }
    return landed
  } catch {
    return false // localStorage still holds the value; nothing is lost by a failed flush.
  } finally {
    flushing = false
  }
}

// `globalThis`, not `window`: the node-environment suites shim `globalThis.localStorage` with
// no `window` at all, and reaching through `window` there throws ReferenceError into these
// try/catches — which silently swallowed every write and made four profile tests fail.
function safeLocalGet(key: string): string | null {
  try {
    return globalThis.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Test seam: forget everything loaded, so a case can start from a known state. */
export function __resetDurableForTest(): void {
  cache = null
  preLoad = null
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  flushing = false
  dirty.clear()
  heard.clear()
  changes = 0
  remote = false
  stationLoaded = false
  program = null
}
