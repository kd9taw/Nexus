// MY BANDS (#588) — the bands this station does not use, taken out of every place bands are offered:
// the Phone/CW band buttons, the band menus, and the band filter rows of the POTA/SOTA, Spots and
// Needed boards; and the stations on those bands, out of those three boards' rows. An operator with a
// 40/20 m antenna should not have to look past ten bands they cannot use.
//
// The list is `settings.hiddenBands`, stored with the station and empty as it ships (every band
// shows). Beside it, `settings.addedBands`: the bands beyond 160 m to 6 m and 2 m the station turned
// on, empty as it ships. A band menu lists every band of its plan that is not hidden (`shows`); the
// band buttons and the band filter rows are the STATION'S BANDS (`offers`): 160 m to 6 m and 2 m,
// plus the added ones, less the hidden ones — so a band ticked in Settings ▸ Station ▸ My bands is a
// band button in every Phone and CW grid and a chip in every filter row, in band order. Both are
// mirrored to localStorage on settings load/save, as `scaleDigits.ts` mirrors its
// setting, so every surface in every window reads it synchronously and follows a change; and it is
// written from two places through the SAME writer here: Settings ▸ Station ▸ My bands, and
// "Hide this band" / "Show all bands" on a right-click (or a long press, or the menu key) of any
// band button or band chip (components/BandHideMenu.tsx).
//
// What this module guarantees:
//   · THE BAND THE RADIO IS ON ALWAYS SHOWS, whatever the list says (`bandShows`), and `hideBand`
//     refuses it. The list may still name it (hidden first, tuned to later): it shows while the
//     radio is there and hides again when the radio leaves.
//   · NEVER LOCKED OUT. `hideBand` refuses the last band a surface still shows; a surface left
//     empty anyway (Settings can hide every band a board offers) says "All bands hidden" with a
//     Show all bands button (components/BandHideMenu `AllBandsHidden`).
//   · HIDDEN IS NOT "NOT LICENSED". Nothing here reads or changes the licence gate, and nothing
//     the transmit path reads is written: the two settings keys this module writes are on the
//     panel-side allow-list (settings/panelSettings) and is display only.
//   · ANY stored value reads as a clean list: only the band names `band.ts` knows, once each, low
//     to high; an unknown name is ignored and anything that is not a list is no hidden band.
//   · ONE ROW RULE for the three boards' band filters (`bandChipRow`): 160 m to 6 m and 2 m and every
//     added band always, in band order, each with how many rows the board's OTHER filters let through on it (faceted: the
//     host counts with every filter but the band one, so a click on a chip shows exactly that many
//     rows); a band with none is still there (the chip dims it) and still pickable.
//   · ONE RULE for the three boards' rows (`hiddenBandRows`): a hidden band's rows leave the board, and
//     NOTHING LEAVES SILENTLY: the board's note (components/HiddenBandsNote) counts them and a press
//     brings them back there, for the session. A row on the radio's band, on a band picked on that
//     board (or followed by that pane), or on an unknown band always shows. Only those boards' rows:
//     alerts, the log, the maps and the spots sent to a panadapter read none of this.
import { useSyncExternalStore } from 'react'
import { BAND_LABELS, bandRangeForLabel } from '../band'
import { patchPanelSettings } from '../settings/panelSettings'

/** The bands a board's filter row always offers: 160 m to 6 m, and 2 m (#594). */
export const CHIP_BANDS: readonly string[] = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m']

/** localStorage key the setting is mirrored to (App writes it on load/save). */
export const HIDDEN_BANDS_KEY = 'nexus.hiddenBands'
/** localStorage key the added bands (`settings.addedBands`) are mirrored to, the same way. */
export const ADDED_BANDS_KEY = 'nexus.addedBands'

/** A stored value as a clean hidden-bands list: known band names, once each, low to high. */
export function asHiddenBands(v: unknown): string[] {
  let list: unknown = v
  if (typeof v === 'string') {
    try {
      list = JSON.parse(v)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  const named = new Set(list.filter((x): x is string => typeof x === 'string').map((x) => x.trim()))
  return BAND_LABELS.filter((b) => named.has(b))
}

/** Does `band` show, given the hidden list and the band the radio is on? The radio's band always does. */
export function bandShows(band: string, hidden: readonly string[], rigBand: string): boolean {
  return band === rigBand || !hidden.includes(band)
}

/** Is `band` one of the station's bands: on the band buttons and in the filter rows? The radio's band always is;
 *  else a band that is not hidden and is either one of 160 m to 6 m and 2 m or a band the station added. */
export function bandOffered(band: string, hidden: readonly string[], added: readonly string[], rigBand: string): boolean {
  return band === rigBand || (!hidden.includes(band) && (CHIP_BANDS.includes(band) || added.includes(band)))
}

// ── The store: the hidden list (mirrored, every window) and the radio's band (this window) ────────
const EMPTY: readonly string[] = []
let hidden: readonly string[] | null = null
let added: readonly string[] | null = null
let rigBand = ''
let state: MyBands | null = null
const listeners = new Set<() => void>()

export interface MyBands {
  /** The stored hidden list (it may name the radio's band; `shows` is what a surface asks). */
  hidden: readonly string[]
  /** The bands beyond 160 m to 6 m and 2 m the station added (`offers` is what a surface asks). */
  added: readonly string[]
  /** The band the radio is on in this window, '' when unknown or off every band. */
  rigBand: string
  /** Whether a band menu lists a band it holds right now: every band that is not hidden. */
  shows: (band: string) => boolean
  /** Whether a band is one of the station's bands right now (`bandOffered`): the band buttons and the filter
   *  rows offer exactly these, in band order. */
  offers: (band: string) => boolean
}

function readKey(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
  } catch {
    return null
  }
}
function changed() {
  state = null
  for (const l of listeners) l()
}
if (typeof window !== 'undefined') {
  // Another window saved the list (a `storage` event never reaches the window that wrote).
  window.addEventListener('storage', (e) => {
    if (e.key === HIDDEN_BANDS_KEY || e.key === ADDED_BANDS_KEY || e.key === null) {
      hidden = null
      added = null
      changed()
    }
  })
}

/** The stored hidden list right now. */
export function getHiddenBands(): readonly string[] {
  if (hidden == null) {
    const read = asHiddenBands(readKey(HIDDEN_BANDS_KEY))
    hidden = read.length > 0 ? read : EMPTY
  }
  return hidden
}

/** The stored added list right now (read clean exactly as the hidden list is). */
export function getAddedBands(): readonly string[] {
  if (added == null) {
    const read = asHiddenBands(readKey(ADDED_BANDS_KEY))
    added = read.length > 0 ? read : EMPTY
  }
  return added
}

function snapshot(): MyBands {
  if (state == null) {
    const h = getHiddenBands()
    const a = getAddedBands()
    const rig = rigBand
    state = { hidden: h, added: a, rigBand: rig, shows: (band) => bandShows(band, h, rig), offers: (band) => bandOffered(band, h, a, rig) }
  }
  return state
}
function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** The hidden list and the radio's band, re-rendering when either changes. */
export function useMyBands(): MyBands {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** Mirror the persisted setting so every surface in every window reads it. */
export function setHiddenBandsMirror(setting: unknown): void {
  const next = asHiddenBands(setting)
  const prev = getHiddenBands()
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(HIDDEN_BANDS_KEY, JSON.stringify(next))
  } catch {
    /* private mode / quota: the list still holds for this window, and again once settings load */
  }
  if (next.length === prev.length && next.every((b, i) => b === prev[i])) return
  hidden = next.length > 0 ? next : EMPTY
  changed()
}

/** Mirror the persisted added bands, as `setHiddenBandsMirror` mirrors the hidden ones. */
export function setAddedBandsMirror(setting: unknown): void {
  const next = asHiddenBands(setting)
  const prev = getAddedBands()
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ADDED_BANDS_KEY, JSON.stringify(next))
  } catch {
    /* as the hidden list's */
  }
  if (next.length === prev.length && next.every((b, i) => b === prev[i])) return
  added = next.length > 0 ? next : EMPTY
  changed()
}

/** Tell this window's surfaces which band the radio is on (App and a torn-off window, from the snapshot). */
export function setRigBand(band: string | null | undefined): void {
  const next = band ?? ''
  if (next === rigBand) return
  rigBand = next
  changed()
}

// ── The writer ───────────────────────────────────────────────────────────────────────────────────
interface Lists {
  hidden: readonly string[]
  added: readonly string[]
}
function mirror(lists: Lists) {
  setHiddenBandsMirror(lists.hidden)
  setAddedBandsMirror(lists.added)
}

/** Save an edit of the hidden and added lists, made against the lists the station holds NOW. The mirror moves
 *  at once so the band leaves under the pointer; a save that fails puts it back and rejects. */
function save(edit: (live: Lists) => Lists): Promise<void> {
  const before = { hidden: getHiddenBands(), added: getAddedBands() }
  mirror(edit(before))
  return patchPanelSettings((current) => {
    const next = edit({ hidden: asHiddenBands(current.hiddenBands), added: asHiddenBands(current.addedBands) })
    return { hiddenBands: asHiddenBands(next.hidden), addedBands: asHiddenBands(next.added) }
  }).then(
    () => undefined,
    (err: unknown) => {
      mirror(before)
      throw err
    },
  )
}

/** Hide a band. `shownHere` are the bands the surface it is hidden from shows now. The band the radio
 *  is on is never hidden, nor the last band a surface still shows (a grid, a row or a menu with no
 *  band left has nothing to right-click for Show all bands): either resolves false and writes nothing. */
export function hideBand(band: string, shownHere: readonly string[]): Promise<boolean> {
  if (band === rigBand || !BAND_LABELS.includes(band) || !shownHere.some((b) => b !== band)) return Promise.resolve(false)
  // Hidden everywhere, the band menus too; a band the station had added is no longer one of its bands.
  return save((live) => ({ hidden: [...live.hidden, band], added: live.added.filter((b) => b !== band) })).then(() => true)
}

/** Show a band again, and make it one of the station's bands: a band beyond 160 m to 6 m and 2 m is added, so
 *  it joins the band buttons and the filter rows. */
export function showBand(band: string): Promise<void> {
  return save((live) => ({
    hidden: live.hidden.filter((b) => b !== band),
    added: CHIP_BANDS.includes(band) || live.added.includes(band) ? live.added : [...live.added, band],
  }))
}

/** Show every hidden band: the hidden list as it ships. The bands the station added stay added. */
export function showAllBands(): Promise<void> {
  return save((live) => ({ hidden: [], added: live.added }))
}

// ── The filter rows ──────────────────────────────────────────────────────────────────────────────
export interface BandChip {
  band: string
  /** How many rows the board's filters other than the band one let through on the band. */
  count: number
}

/** Band order, low to high; a label with no known edges goes last, in the order given. */
const low = (band: string) => bandRangeForLabel(band)?.lo ?? Infinity

/**
 * A board's band filter row: 160 m to 6 m and 2 m always, and every band the station added (My bands), then any
 * other band the board holds something on,
 * all in band order, each with its count. `keep` are the bands that have a chip whatever else is
 * true (a picked band, the band a pane follows): a filter with no chip empties a board that cannot
 * say why. A hidden band leaves the row unless it is the radio's band or one of `keep`.
 */
export function bandChipRow(
  counts: ReadonlyMap<string, number>,
  keep: readonly string[],
  my: Pick<MyBands, 'shows' | 'added'>,
): BandChip[] {
  const kept = new Set(keep)
  const bands = new Set<string>([...CHIP_BANDS, ...my.added])
  for (const [band, n] of counts) if (band && n > 0) bands.add(band)
  for (const band of keep) if (band) bands.add(band)
  return [...bands]
    .filter((band) => kept.has(band) || my.shows(band))
    .sort((a, b) => low(a) - low(b))
    .map((band) => ({ band, count: counts.get(band) ?? 0 }))
}

/** Is a row on `band` kept off a board because My bands hides the band? Never on an unknown band, the
 *  radio's, or one of `keep` (as `bandChipRow`'s). */
export function onHiddenBand(band: string | null | undefined, keep: readonly string[], my: Pick<MyBands, 'shows'>): boolean {
  return !!band && !keep.includes(band) && !my.shows(band)
}

/** A board's rows with My bands applied. `items` have passed every other filter of the board; `onHidden`
 *  is how many of them stand on a hidden band, and `rows` leaves those out unless the board is
 *  showing them (`shown`, its note's press). */
export function hiddenBandRows<T>(
  items: readonly T[],
  bandOf: (item: T) => string | null | undefined,
  keep: readonly string[],
  my: Pick<MyBands, 'shows'>,
  shown: boolean,
): { rows: T[]; onHidden: number } {
  const rest = items.filter((item) => !onHiddenBand(bandOf(item), keep, my))
  return { rows: shown ? [...items] : rest, onHidden: items.length - rest.length }
}

/** How many of `items` are on each band. */
export function countByBand<T>(items: readonly T[], bandOf: (item: T) => string | null | undefined): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const band = bandOf(item)
    if (band) counts.set(band, (counts.get(band) ?? 0) + 1)
  }
  return counts
}
