// THE BOARD FORMAT — what a board is on disk and in an exported file, and the one gate everything
// read from either passes through. Pure, like features/panelState's coercion, so every rule is
// unit-tested without React.
//
//   Board = id + name + frame + one snap-grid layout per size tier + per-widget settings + version
//
// WHAT THIS MODULE GUARANTEES
//   · READING IS VALIDATION, NOT TRUST. `coerceBoard` takes anything (a stored record, an imported
//     file, a hand-edited blob) and returns either a board every later step can rely on, or a
//     refusal with its reason. A widget id the catalogue does not have is DROPPED; so is a widget
//     its frame may not host (a sender outside its own section, anything that transmits on a free
//     board). Every size is clamped (features/boards/boardGrid `normalizeLayout`). What comes back
//     ROUND-TRIPS: coercing it again changes nothing.
//   · THE KNOWN WIDGETS ARE INJECTED. This module never imports a widget registry: the caller
//     hands it a `BoardCatalog`. A board is only ever as wide as the catalogue it was read with.
//   · THE STOP LINE. Transmit controls are frame, never widget (features/boards/frames). They have
//     no catalogue entry, so a board cannot name one. That is held three ways: `boardCatalog`
//     REFUSES TO BUILD a catalogue with an id named for one; a board that asks for one AS A WIDGET
//     is REFUSED WHOLE, not repaired (a file that reaches for the dock is not a file to load the
//     rest of), while a mere NAME that is such a word (a widget's key on its board, a settings
//     key) is dropped and reported, so that a label does not cost the operator a whole board; and
//     the frame's parts come from code by the frame's id, so nothing a board carries can describe,
//     move or hide them.
//   · ONE KEY IS ONE WIDGET on a board, in every tier: a key that names another widget in another
//     tier's layout is renumbered, so settings and React keys never cross widgets.
//   · NOTHING IS LOST SILENTLY. Whatever the gate does not keep as it was written is named in its
//     answer: `dropped` (widgets: unknown, not allowed in the frame, or a second copy of one that
//     stands once) and `droppedKeys` (names: a key that was a transmit control's word or not a key
//     at all, a key that named two widgets, settings filed under no widget). Where a widget is
//     only RENAMED (its key was such a word, or no key), its settings move to its new key.
//   · VERSION 1 CHANGED SHAPE ONCE WITHOUT A BUMP: a cell was one widget (`{key, widget, x, y, w,
//     h}`) and is now a stack (`{x, y, w, h, items: [{key, widget, weight?}]}`). That is acceptable
//     only because version 1 had never shipped: no record of the flat shape exists outside a test.
//     From the first build that writes a board for an operator, any change of shape is a new
//     version with a step in `MIGRATIONS`.
//   · A VERSION THIS BUILD CANNOT READ IS REFUSED AND LEFT ALONE. A board written by a newer build
//     (or by a version with no migration here) is not guessed at, and the store that held it keeps
//     the record byte for byte (features/boards/boardStore).
import { STOP_CONTROL_WORDS } from '../panelState'
import { BOARD_TIERS, MAX_ITEMS, normalizeLayout, trackWeight, type BoardCell, type BoardItem, type BoardLayout, type BoardTier, type SizingOf, type WidgetRole } from './boardGrid'
import { FRAMES, FRAME_TX_WORDS, isFrameId, type FrameId } from './frames'

/** The version this build writes. A change of shape bumps it and adds a step to `MIGRATIONS`. */
export const BOARD_SCHEMA_VERSION = 1

/** What the engine needs to know about a widget. The widget registry's entries carry more; a
 *  catalogue is built from whichever of them a caller wants boards to be able to hold. */
export interface BoardWidgetSpec {
  readonly id: string
  /** `content`: a strip, exactly its own height. `fill`: a feed, shares the surplus. */
  readonly role: WidgetRole
  /** The frames that may host it. `any`: every frame its `transmits` allows. */
  readonly frames: 'any' | readonly FrameId[]
  /** `starts`: it may start a transmission, so it stands only in an operating frame, and only one
   *  of those it lists. `never`: it transmits nowhere, so a free board may hold it. */
  readonly transmits: 'never' | 'starts'
  /** Its useful minimum width in em; absent is the engine's stock (boardGrid `CELL_MIN_EM`). */
  readonly minWidthEm?: number
  /** A feed's minimum height in em; absent is the sheet's stock (`--board-row-min`). A strip's
   *  minimum is its content, so it names none. */
  readonly minHeightEm?: number
  /** The width past which more room is no use to it, in em (a table's columns, a form). DECLARED
   *  ONLY: nothing caps a cell at it yet; it is here so that every entry can say it from the start. */
  readonly usefulWidthEm?: number
  /** May stand on one board more than once (each with its own settings). Absent: once per board. */
  readonly multiple?: boolean
}

export interface BoardCatalog {
  get(id: string): BoardWidgetSpec | undefined
  readonly ids: readonly string[]
}

const TX_WORDS: ReadonlySet<string> = new Set<string>([...STOP_CONTROL_WORDS, ...FRAME_TX_WORDS])

/**
 * Whether a name means a transmit control or a part of the frame's transmit chrome: the pane
 * vocabularies' own word list (features/panelState `STOP_CONTROL_WORDS`) plus the frame's part
 * names, compared whole after normalising to lower-case letters, so `stopTx`, `stop_tx` and
 * `STOP-TX` are one word. Whole-word for that list's reason: `voiceKeyer` is a pane.
 */
export function namesTxControl(name: string): boolean {
  return TX_WORDS.has(name.toLowerCase().replace(/[^a-z]/g, ''))
}

/**
 * Why a catalogue would refuse this one entry on its own, or null where it would take it: not a
 * widget id, named for a transmit control, a sender listed for no operating frame, or a size that
 * is not a number above 0. A duplicate is a fault of the list, not the entry, so it is not judged
 * here. The widget registry screens its entries with this before it builds its catalogue.
 */
export function specRefusal(s: BoardWidgetSpec): string | null {
  if (!WIDGET_ID.test(s.id)) return `"${s.id}" is not a widget id`
  if (namesTxControl(s.id)) return `"${s.id}" names a transmit control; transmit controls are frame, never widget`
  if (s.transmits === 'starts' && (s.frames === 'any' || s.frames.length === 0 || s.frames.some((f) => FRAMES[f].kind !== 'operating'))) {
    return `"${s.id}" starts a transmission, so it must list the operating frames it belongs to`
  }
  for (const dim of ['minWidthEm', 'minHeightEm', 'usefulWidthEm'] as const) {
    const v = s[dim]
    if (v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v > 0)) {
      return `"${s.id}" has ${dim} ${String(v)}; it must be a finite number above 0, or left out`
    }
  }
  return null
}

/**
 * The catalogue a board is read with. THROWS for an entry named for a transmit control, a
 * duplicate id, or a sender listed for no operating frame: a catalogue is code, so a bad one is a
 * build error to be seen at once, not a record to repair.
 */
export function boardCatalog(specs: readonly BoardWidgetSpec[]): BoardCatalog {
  const byId = new Map<string, BoardWidgetSpec>()
  for (const s of specs) {
    const refused = specRefusal(s)
    if (refused) throw new Error(`board catalogue: ${refused}`)
    if (byId.has(s.id)) throw new Error(`board catalogue: "${s.id}" is listed twice`)
    byId.set(s.id, s)
  }
  return { get: (id) => byId.get(id), ids: [...byId.keys()] }
}

/** Whether a frame may host a widget (see `BoardWidgetSpec`). */
export function widgetAllowed(spec: BoardWidgetSpec, frame: FrameId): boolean {
  if (FRAMES[frame].kind === 'free' && spec.transmits !== 'never') return false
  return spec.frames === 'any' || spec.frames.includes(frame)
}

/** The engine's view of a catalogue. A widget the catalogue lacks sizes as a strip, which is the
 *  narrowest claim; `coerceBoard` has dropped such cells before anything is laid out. */
export function sizingOf(catalog: BoardCatalog): SizingOf {
  return (widget) => {
    const s = catalog.get(widget)
    return s ? { role: s.role, minWidthEm: s.minWidthEm, minHeightEm: s.minHeightEm } : { role: 'content' }
  }
}

/** A value a cell's settings may hold: plain JSON, bounded. */
export type BoardSetting = string | number | boolean | null | BoardSetting[] | { [k: string]: BoardSetting }
export type BoardSettings = { [k: string]: BoardSetting }

export interface Board {
  v: typeof BOARD_SCHEMA_VERSION
  /** Stable, unique in its store. A factory board's id starts `factory:`, which no stored or
   *  imported id can (see `BOARD_ID`), so nothing read from outside can stand in for one. */
  id: string
  name: string
  frame: FrameId
  /** One layout per size tier it was arranged at; at least one. A tier it lacks is laid out from
   *  the nearest (boardGrid `layoutForTier`). */
  layouts: Partial<Record<BoardTier, BoardLayout>>
  /** Per-widget options, by the widget's key on this board: opaque to the engine, the widget's to
   *  interpret. */
  settings?: Record<string, BoardSettings>
}

const WIDGET_ID = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/
const CELL_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
/** A stored or imported board's id. No `:`, so never a factory id. */
const BOARD_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/
const FACTORY_ID = /^factory:[a-z0-9][a-z0-9_-]{0,47}$/

/** Whether an id is a factory board's: the only ids a store may remember that it does not hold. */
export function isFactoryBoardId(id: string): boolean {
  return FACTORY_ID.test(id)
}
export const BOARD_NAME_MAX = 64
const SETTINGS_MAX_BYTES = 4096
const SETTINGS_MAX_DEPTH = 4
const SETTINGS_MAX_KEYS = 32
const SETTINGS_MAX_ITEMS = 64
const SETTINGS_MAX_STRING = 256
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export type BoardRefusal =
  /** Not an object at all. */
  | 'not-a-board'
  /** A version this build has no reader for (older with no migration, or newer). */
  | 'version'
  /** A frame this build does not have. */
  | 'frame'
  /** It asks for a transmit control, or a part of the frame's transmit chrome, as a widget. */
  | 'names-tx-control'

export type CoercedBoard =
  | {
      ok: true
      board: Board
      /** Widget ids that were dropped: unknown, not allowed in the frame, or a second copy of a
       *  widget that stands once on a board. */
      dropped: string[]
      /** Names that were not kept as written: a widget's key that was a transmit control's word or
       *  not a key at all (the widget stands under its own id, and its settings moved with it); a
       *  key already naming another widget, in this layout or in a narrower tier's (the later one
       *  was renamed; the settings stay with the first); a settings key that names no widget on
       *  the board. For the caller to log or show. */
      droppedKeys: string[]
    }
  | { ok: false; reason: BoardRefusal }

/** Older shapes, each rewritten to the next version's. Empty: 1 is the first version. */
const MIGRATIONS: Readonly<Record<number, (raw: Record<string, unknown>) => Record<string, unknown>>> = {}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function cleanName(v: unknown): string {
  if (typeof v !== 'string') return ''
  // Control characters and the bidi overrides out; runs of white space to one space.
  return v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, BOARD_NAME_MAX)
}

function cleanSetting(v: unknown, depth: number): BoardSetting | undefined {
  if (v === null || typeof v === 'boolean') return v
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string') return v.length <= SETTINGS_MAX_STRING ? v : undefined
  if (depth >= SETTINGS_MAX_DEPTH) return undefined
  if (Array.isArray(v)) {
    return v.slice(0, SETTINGS_MAX_ITEMS).flatMap((item) => {
      const c = cleanSetting(item, depth + 1)
      return c === undefined ? [] : [c]
    })
  }
  if (isObject(v)) return cleanSettings(v, depth + 1)
  return undefined
}

function cleanSettings(v: Record<string, unknown>, depth: number): BoardSettings {
  const out: BoardSettings = {}
  for (const k of Object.keys(v).sort().slice(0, SETTINGS_MAX_KEYS)) {
    if (FORBIDDEN_KEYS.has(k) || k.length > 64) continue
    const c = cleanSetting(v[k], depth)
    if (c !== undefined) out[k] = c
  }
  return out
}

/** Every widget id a raw board asks for, in any tier. */
function widgetsNamedIn(raw: Record<string, unknown>): string[] {
  const out: string[] = []
  if (!isObject(raw.layouts)) return out
  for (const layout of Object.values(raw.layouts)) {
    if (!isObject(layout) || !Array.isArray(layout.cells)) continue
    for (const cell of layout.cells) {
      if (!isObject(cell) || !Array.isArray(cell.items)) continue
      for (const item of cell.items) if (isObject(item) && typeof item.widget === 'string') out.push(item.widget)
    }
  }
  return out
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/** What is carried from one tier's layout to the next while a board is read. */
interface ReadState {
  dropped: Set<string>
  droppedKeys: Set<string>
  /** The widget each key names, over every tier: one key is one widget on a board. */
  widgetOf: Map<string, string>
  /** A key that could not be kept, and the key its widget stands under instead: where that
   *  widget's settings are looked for. Only where the old name had one owner. */
  renamed: Map<string, string>
}

function coerceLayout(raw: unknown, frame: FrameId, catalog: BoardCatalog, st: ReadState): BoardLayout | null {
  if (!isObject(raw) || !Array.isArray(raw.cells)) return null
  const cells: BoardCell[] = []
  const keys = new Set<string>()
  const seen = new Set<string>()
  let count = 0
  for (const c of raw.cells.slice(0, MAX_ITEMS * 4)) {
    if (count >= MAX_ITEMS) break
    if (!isObject(c) || !Array.isArray(c.items)) continue
    const items: BoardItem[] = []
    for (const it of c.items.slice(0, MAX_ITEMS * 4)) {
      if (count >= MAX_ITEMS) break
      if (!isObject(it) || typeof it.widget !== 'string') continue
      const spec = WIDGET_ID.test(it.widget) ? catalog.get(it.widget) : undefined
      if (!spec || !widgetAllowed(spec, frame)) {
        st.dropped.add(it.widget.slice(0, 64))
        continue
      }
      if (seen.has(spec.id) && !spec.multiple) {
        st.dropped.add(spec.id)
        continue
      }
      // An item's key is its own, or its widget's id. A key that is a transmit control's word, or
      // not a key at all, is not kept: the widget stands under its own id and its settings follow
      // it. A key already taken in this layout, or naming another widget in another tier, is
      // numbered from the widget's id, and the settings stay with the key's first owner.
      let key = spec.id
      let was: string | null = null
      if (typeof it.key === 'string') {
        if (CELL_KEY.test(it.key) && !namesTxControl(it.key)) key = it.key
        else {
          st.droppedKeys.add(it.key.slice(0, 64))
          if (it.key.length <= 64) was = it.key
        }
      }
      const taken = (k: string) => keys.has(k) || (st.widgetOf.has(k) && st.widgetOf.get(k) !== spec.id)
      if (taken(key)) {
        if (key === it.key) st.droppedKeys.add(key)
        key = spec.id
      }
      for (let n = 2; taken(key); n++) key = `${spec.id}-${n}`
      if (was != null && !st.renamed.has(was)) st.renamed.set(was, key)
      keys.add(key)
      st.widgetOf.set(key, spec.id)
      seen.add(spec.id)
      count++
      const weight = spec.role === 'fill' ? trackWeight(it.weight) : null
      items.push(weight != null && weight !== 1 ? { key, widget: spec.id, weight } : { key, widget: spec.id })
    }
    if (items.length > 0) cells.push({ x: num(c.x, 0), y: num(c.y, cells.length), w: num(c.w, 1), h: num(c.h, 1), items, ...(c.tabs === true ? { tabs: true as const } : {}) })
  }
  return normalizeLayout(
    {
      cols: num(raw.cols, 1),
      cells,
      colWeights: Array.isArray(raw.colWeights) ? (raw.colWeights as number[]) : undefined,
      rowWeights: Array.isArray(raw.rowWeights) ? (raw.rowWeights as number[]) : undefined,
    },
    sizingOf(catalog),
  )
}

/**
 * A board from any input, or a refusal (see the header). `factory`: the caller is reading a board
 * that ships in code, whose id is a `factory:` one; everything else is held to a stored id. Said by
 * the caller, never read off the id: an id is data.
 */
export function coerceBoard(input: unknown, catalog: BoardCatalog, opts: { factory?: boolean } = {}): CoercedBoard {
  if (!isObject(input)) return { ok: false, reason: 'not-a-board' }
  let raw = input
  let v = raw.v
  while (typeof v === 'number' && Number.isInteger(v) && v < BOARD_SCHEMA_VERSION && MIGRATIONS[v]) {
    raw = MIGRATIONS[v](raw)
    v = raw.v
  }
  if (v !== BOARD_SCHEMA_VERSION) return { ok: false, reason: 'version' }
  if (!isFrameId(raw.frame)) return { ok: false, reason: 'frame' }
  if (widgetsNamedIn(raw).some(namesTxControl)) return { ok: false, reason: 'names-tx-control' }
  const frame = raw.frame
  const st: ReadState = { dropped: new Set(), droppedKeys: new Set(), widgetOf: new Map(), renamed: new Map() }
  const layouts: Partial<Record<BoardTier, BoardLayout>> = {}
  if (isObject(raw.layouts)) {
    for (const tier of BOARD_TIERS) {
      const layout = coerceLayout(raw.layouts[tier], frame, catalog, st)
      if (layout) layouts[tier] = layout
    }
  }
  // A board always has a layout: with none readable it is the empty board at the widest tier.
  if (Object.keys(layouts).length === 0) layouts.xl = { cols: 1, cells: [] }
  const idOk = typeof raw.id === 'string' && (opts.factory ? FACTORY_ID : BOARD_ID).test(raw.id)
  const board: Board = {
    v: BOARD_SCHEMA_VERSION,
    id: idOk ? (raw.id as string) : opts.factory ? 'factory:board' : 'board',
    name: cleanName(raw.name),
    frame,
    layouts,
  }
  if (isObject(raw.settings)) {
    const src = raw.settings
    const own = (k: string) => (Object.prototype.hasOwnProperty.call(src, k) && isObject(src[k]) ? (src[k] as Record<string, unknown>) : null)
    const keys = new Set(Object.values(layouts).flatMap((l) => l.cells.flatMap((c) => c.items.map((i) => i.key))))
    // A renamed widget's settings, by the key it stands under now.
    const movedTo = new Map<string, string>()
    for (const [was, now] of st.renamed) if (!movedTo.has(now) && own(was)) movedTo.set(now, was)
    const used = new Set<string>()
    const settings: Record<string, BoardSettings> = {}
    for (const key of [...keys].sort()) {
      const from = own(key) ? key : movedTo.get(key)
      if (from == null) continue
      used.add(from)
      const clean = cleanSettings(own(from)!, 0)
      if (Object.keys(clean).length > 0 && JSON.stringify(clean).length <= SETTINGS_MAX_BYTES) settings[key] = clean
    }
    if (Object.keys(settings).length > 0) board.settings = settings
    // Settings filed under a name that is no widget's on this board.
    for (const k of Object.keys(src).slice(0, MAX_ITEMS * 4)) if (!keys.has(k) && !used.has(k)) st.droppedKeys.add(k.slice(0, 64))
  }
  return { ok: true, board, dropped: [...st.dropped].sort(), droppedKeys: [...st.droppedKeys].sort() }
}

// ── ONE BOARD AS A FILE ──────────────────────────────────────────────────────────────────────────
// Ids, placements, per-cell settings and the version: no callsign, no credentials, no logbook data,
// because a board holds none. Importing is `coerceBoard`, the same gate as storage.

/** The most text an import reads. A board is a few kilobytes; anything near this is not one. */
export const BOARD_FILE_MAX_CHARS = 256 * 1024
const FILE_MARK = 'nexus-board'

export function exportBoard(board: Board): string {
  return JSON.stringify({ format: FILE_MARK, board }, null, 2)
}

export function importBoard(text: string, catalog: BoardCatalog): CoercedBoard {
  if (typeof text !== 'string' || text.length > BOARD_FILE_MAX_CHARS) return { ok: false, reason: 'not-a-board' }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not-a-board' }
  }
  if (!isObject(parsed) || parsed.format !== FILE_MARK) return { ok: false, reason: 'not-a-board' }
  return coerceBoard(parsed.board, catalog)
}
