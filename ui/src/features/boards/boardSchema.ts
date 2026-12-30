// THE BOARD FORMAT — what a board is on disk and in an exported file, and the one gate everything
// read from either passes through. Pure, like features/panelState's coercion, so every rule is
// unit-tested without React.
//
//   Board = id + name + frame + one snap-grid layout per size tier + per-widget settings + version
//           (+ for an operating frame: one HEAD layout per tier and the head's fill height per tier)
//           (+ where it was copied from a factory board: `base`; + its activity `tags`)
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
//   · ONE KEY IS ONE WIDGET on a board, in every tier and across both regions (the head and the
//     canvas): a key that names another widget elsewhere is renumbered, so settings and React keys
//     never cross widgets. A widget that stands once stands once PER TIER ACROSS BOTH REGIONS: the
//     head is read first, so a second copy in the canvas is the one dropped.
//   · THE HEAD (`head`, `headFill`) is the second region of an operating frame, above its transmit
//     strip (features/boards/frames): its layouts pass the same gate as the canvas's, and its fill
//     height per tier, in em, is clamped to [HEAD_FILL_MIN_EM, HEAD_FILL_MAX_EM] here and against the
//     window by the sheet on every resize (cockpit-panes.css `.board-head`); a head that yields (Tempo's)
//     is drawn no taller than the room its frame leaves it (BoardCanvas `headRoom`). A free frame has no head.
//     Adding the head did not bump the version: version 1 has still never been written for an
//     operator (the rule below), and a version-1 record without a head reads as it did.
//   · ABOVE THE TRANSMIT STRIP STANDS ONLY WHAT KEEPS ITS HEIGHT (`mayStandInHead`). Stop TX stands right
//     under the head, so a widget whose height moves with a contact must not be there. A FEED qualifies: the
//     head's fill row is one fixed height, whatever a feed in it draws. A STRIP is its own content's height,
//     so it qualifies only where its entry says its height is fixed for a given width (`BoardWidgetSpec.head`).
//     A strip that does not, found in a head, is MOVED to the foot of the canvas's last column, at every
//     size, and named (`moved`).
//   · A WIDGET BOUND TO A HOME (`BoardWidgetSpec.homes`: the Satellites view's parts, the Activation head, each
//     filled by its own section's view and empty anywhere else) is dropped from a board read for another home,
//     and named. The home is the caller's to say (`opts.home`); a board read for no home keeps them.
//   · `base` AND `tags` ARE LABELS, NEVER BEHAVIOUR. `base` is the factory board a copy was made from: kept only
//     where it is a `factory:` id the caller says this build has for the board's frame (`opts.factoryIds`), and
//     used only to name "Restore factory board" and "from Roster". `tags` come from a fixed list (`BOARD_TAGS`),
//     four at most. Neither adds a field that could describe the strip or the dock: the frame decides those
//     from code. Adding the two did not bump the version, for the head's reason below.
//   · NOTHING IS LOST SILENTLY. Whatever the gate does not keep as it was written is named in its
//     answer: `dropped` (widgets: unknown, not allowed in the frame, bound to another home, a second
//     copy of one that stands once, or past the most a region holds at one size) and `droppedKeys` (names: a key that was a transmit control's word or not a key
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
import { BOARD_TIERS, MAX_ITEMS, layoutForTier, normalizeLayout, trackWeight, type BoardCell, type BoardItem, type BoardLayout, type BoardTier, type SizingOf, type WidgetRole } from './boardGrid'
import { FRAMES, FRAME_SENDERS, FRAME_TX_WORDS, isFrameId, isFrameSender, isOperatingFrame, type FrameId } from './frames'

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
  /** A custom property that raises that minimum on some windows (a CSS length; unset, no raise). */
  readonly minHeightKnob?: string
  /** The width past which more room is no use to it, in em (a table's columns, a form). DECLARED
   *  ONLY: nothing caps a cell at it yet; it is here so that every entry can say it from the start. */
  readonly usefulWidthEm?: number
  /** May stand on one board more than once (each with its own settings). Absent: once per board. */
  readonly multiple?: boolean
  /** A STRIP that may stand in an operating frame's HEAD, above the transmit strip: its height is fixed for a
   *  given width, so Stop TX under it never moves with a contact. Absent: a strip stands in the canvas only. A
   *  feed needs no flag (`mayStandInHead`). */
  readonly head?: boolean
  /** The homes (features/boards/boardStore `HomeId`) it is bound to, where narrower than `frames`: a part its
   *  own section's view fills, empty anywhere else. Absent: any home its frames allow. */
  readonly homes?: readonly string[]
  /** Heavy or stateful (a map, a waterfall, a scope): it is FIRST in its stack at every size, so a change of window
   *  size never remounts it. The edit engine keeps it first (features/boards/boardEdit). */
  readonly leads?: boolean
  /** Part of the screen it stands on (the radio line, Phone's and CW's radio head): it can be moved and resized,
   *  never taken off a board. The edit engine's remove and replace refuse it (features/boards/boardEdit). */
  readonly permanent?: boolean
  /** EVERY board of its screen holds it (the radio line). Narrower than `permanent`, which only says a panel on a
   *  board stays on it: Phone's and CW's radio head is permanent where an operator placed it, and their stock boards
   *  draw the head as its parts and do not hold it at all. A required panel that a stored or imported board lacks is
   *  put back by the gate (`coerceBoard`): the head's first row, at every size. */
  readonly required?: boolean
  /** The screen's own table, which its board is laid round (a section's lead): it is never taken off, moved, put
   *  behind a tab or stacked under another panel, and it gets no edit cap, so everything in it stays live while the
   *  board is edited (a section's table carries controls of its own, the Satellites tracking stop among them). */
  readonly fixed?: boolean
  /** NEVER OFFERED: no Add-panel list names it, and the edit engine never adds it or puts it in another's place. It
   *  stands only where a factory board puts it (the Simple layout's one-line radio head on Phone's and CW's Simple
   *  boards), and a board that holds it, stored or imported, keeps it. */
  readonly unlisted?: boolean
  /** A STRIP WHOSE HEIGHT THE OPERATOR SETS (FT's callsign card): the `scale` option that keeps it, a share of the
   *  strip's usual height, on these frames, except under these keys. Its top or bottom edge changes that option
   *  (features/boards/boardEdit `resizeEdge`). Absent: a strip's height is its own and no edge of it moves. */
  readonly ownHeight?: { readonly option: string; readonly frames: readonly FrameId[]; readonly except: readonly string[] }
  /** The per-placement options it declares. Where it declares a list (even an empty one), what a board stores for a
   *  placement of it is held to that list wherever the board is read: a key not on it is dropped, a value is brought
   *  into its range, and a value at its default is not stored. Absent (a catalogue that says nothing): the stored
   *  record is kept as bounded plain JSON, as before. */
  readonly options?: readonly BoardOptionSpec[]
}

/** One per-placement option: its key in the stored record, its kind, its default, and its range or choices.
 *  `portable`: it may be written to an exported file (a choice that means something on another station). */
export type BoardOptionSpec =
  | { readonly key: string; readonly kind: 'scale'; readonly default: number; readonly min: number; readonly max: number; readonly step: number; readonly portable: boolean }
  | { readonly key: string; readonly kind: 'int'; readonly default: number; readonly min: number; readonly max: number; readonly portable: boolean }
  | { readonly key: string; readonly kind: 'bool'; readonly default: boolean; readonly portable: boolean }
  | { readonly key: string; readonly kind: 'choice'; readonly default: string; readonly choices: readonly string[]; readonly portable: boolean }
  /** A list of ids (a box's tabs, a map's pinned layers): each a short name, none twice, `max` at most. It has no
   *  default to compare with: a list that is stored is kept, the empty one too (no pins is a choice). */
  | { readonly key: string; readonly kind: 'ids'; readonly default: null; readonly max: number; readonly portable: boolean }
  /** One id (the tab a box opens on). No default: stored where given. */
  | { readonly key: string; readonly kind: 'id'; readonly default: null; readonly portable: boolean }

/** A name a list or an id option may hold: a widget's, a layer's. Short, plain, no spaces. */
const OPTION_ID = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/

/** One option's value, clamped as its declaration says, or undefined for a value that is not of its kind. */
export function clampOption(opt: BoardOptionSpec, v: unknown): number | boolean | string | string[] | undefined {
  switch (opt.kind) {
    case 'scale':
      return typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(opt.max, Math.max(opt.min, v)) * 100) / 100 : undefined
    case 'int':
      return typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(opt.max, Math.max(opt.min, v))) : undefined
    case 'bool':
      return typeof v === 'boolean' ? v : undefined
    case 'choice':
      return typeof v === 'string' && opt.choices.includes(v) ? v : undefined
    case 'ids':
      // (Never a name of the transmit chrome: a list of ids is where a board could otherwise smuggle one in.)
      return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && OPTION_ID.test(x) && !namesTxControl(x)))].slice(0, opt.max) : undefined
    case 'id':
      return typeof v === 'string' && OPTION_ID.test(v) && !namesTxControl(v) ? v : undefined
  }
}

/** A placement's stored record held to its widget's declared options (see `BoardWidgetSpec.options`). */
export function clampOptions(raw: Record<string, unknown>, options: readonly BoardOptionSpec[]): BoardSettings {
  const out: BoardSettings = {}
  for (const opt of [...options].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    if (!Object.prototype.hasOwnProperty.call(raw, opt.key)) continue
    const v = clampOption(opt, raw[opt.key])
    if (v !== undefined && v !== opt.default) out[opt.key] = v
  }
  return out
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
 * `STOP-TX` are one word. Whole-word for that list's reason: a substring match would refuse
 * `tuneHistory` and `stopwatch`, which name no control.
 */
export function namesTxControl(name: string): boolean {
  return TX_WORDS.has(name.toLowerCase().replace(/[^a-z]/g, ''))
}

/**
 * Why a catalogue would refuse this one entry on its own, or null where it would take it: not a
 * widget id, named for a transmit control, a sender listed for no operating frame, a sender that
 * is not on the closed list of a frame it names (frames `FRAME_SENDERS`), an id on that list that
 * claims it never transmits, or a size that is not a number above 0. A duplicate is a fault of the
 * list, not the entry, so it is not judged here. The widget registry screens its entries with this
 * before it builds its catalogue.
 */
export function specRefusal(s: BoardWidgetSpec): string | null {
  if (!WIDGET_ID.test(s.id)) return `"${s.id}" is not a widget id`
  if (namesTxControl(s.id)) return `"${s.id}" names a transmit control; transmit controls are frame, never widget`
  if (s.transmits === 'starts' && (s.frames === 'any' || s.frames.length === 0 || s.frames.some((f) => FRAMES[f].kind !== 'operating'))) {
    return `"${s.id}" starts a transmission, so it must list the operating frames it belongs to`
  }
  if (s.transmits === 'starts') {
    const stray = (s.frames as readonly FrameId[]).find((f) => !isOperatingFrame(f) || !FRAME_SENDERS[f].includes(s.id))
    if (stray) return `"${s.id}" starts a transmission, but it is not one of the ${stray} frame's senders; a sender is added to that frame's list first`
  } else if (isFrameSender(s.id)) {
    return `"${s.id}" is a frame's sender, so it cannot be listed as a widget that never transmits`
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

/** Whether a widget may stand above the transmit strip (see the header): a feed, whose row in the head is one
 *  fixed height, or a strip whose entry says its own height is fixed. */
export function mayStandInHead(spec: BoardWidgetSpec): boolean {
  return spec.role === 'fill' || spec.head === true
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
    return s ? { role: s.role, minWidthEm: s.minWidthEm, minHeightEm: s.minHeightEm, minHeightKnob: s.minHeightKnob } : { role: 'content' }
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
  /** An operating frame's HEAD: one layout per tier, the region above its transmit strip. */
  head?: Partial<Record<BoardTier, BoardLayout>>
  /** The head's fill-row height per tier, em (`headFillEm` reads it with the factory values). */
  headFill?: Partial<Record<BoardTier, number>>
  /** The factory board this one was copied from (a `factory:` id of its frame). A label: it names "Restore
   *  factory board" and "from Roster", and decides nothing. */
  base?: string
  /** Its activity tags, from `BOARD_TAGS`, in that list's order; four at most. A label too. */
  tags?: BoardTag[]
}

/** The activities a board may be tagged for. A fixed list: a tag is offered in one quiet line when its activity
 *  starts, so a free-text tag would be an operator's word in the app's voice. */
export const BOARD_TAGS = ['contest', 'activation', 'satpass', 'dxchase', 'fieldday'] as const
export type BoardTag = (typeof BOARD_TAGS)[number]
export const BOARD_TAGS_MAX = 4

/** Tags from any input: the listed ones, once each, in the list's order, four at most. */
export function cleanTags(v: unknown): BoardTag[] {
  if (!Array.isArray(v)) return []
  return BOARD_TAGS.filter((tag) => v.includes(tag)).slice(0, BOARD_TAGS_MAX)
}

/** The head's fill height's range in em, as the gate keeps it. The window's own cap is the sheet's (and, for a head
 *  that yields, the room its frame leaves it: BoardCanvas `headRoom`). The bound is a sanity bound, past every window
 *  the cap allows: Tempo's head may take 65 % of the window, 100 em of a 4K screen and 134 em of a 5K one at 14 px, so
 *  a fixed em never stops the drag before the cap or the canvas's floor does. */
export const HEAD_FILL_MIN_EM = 5
export const HEAD_FILL_MAX_EM = 160
/** The head's fill height where a board names none, by tier: the waterfall's height in the mocks. */
export const HEAD_FILL_FACTORY_EM: Readonly<Record<BoardTier, number>> = { xs: 6, sm: 6, md: 8.5, lg: 11, xl: 14, xxl: 14, xxxl: 14 }

/** The head's fill height at a tier: the board's own for that tier, else the factory value. */
export function headFillEm(board: Pick<Board, 'headFill'>, tier: BoardTier | null): number {
  const t = tier ?? 'lg'
  return board.headFill?.[t] ?? HEAD_FILL_FACTORY_EM[t]
}

/** A head fill height from any input: clamped into range, or null for one no writer could produce. */
export function headFillValue(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null
  return Math.round(Math.min(HEAD_FILL_MAX_EM, Math.max(HEAD_FILL_MIN_EM, v)) * 100) / 100
}

const WIDGET_ID = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/
const CELL_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
/** A stored or imported board's id. No `:`, so never a factory id. */
export const BOARD_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/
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

/** Why a widget a board asked for was left out. */
export type LeftOutReason =
  /** This build has no such widget. */
  | 'unknown'
  /** Its frame may not host it (another mode's pane; a free frame has no head for it). */
  | 'frame'
  /** It may start a transmission, and a free board never transmits. */
  | 'transmits'
  /** A second copy of a widget that stands once on a board. */
  | 'copy'
  /** It is bound to another home (a part another section's view fills). */
  | 'home'
  /** Past the most widgets one region of a board holds at one size (boardGrid `MAX_ITEMS`). */
  | 'full'

export type CoercedBoard =
  | {
      ok: true
      board: Board
      /** Widget ids that were dropped: unknown, not allowed in the frame, bound to another home, or a second
       *  copy of a widget that stands once on a board. */
      dropped: string[]
      /** The same widgets, each with why (the first reason met), in `dropped`'s order: what an import says. */
      left: Array<{ widget: string; why: LeftOutReason }>
      /** Widgets found in the head that may not stand above the transmit strip, moved to the canvas. */
      moved: string[]
      /** The size tiers whose layout was not kept as written (a size clamped, an overlap undone, a track
       *  closed up, a widget left out or moved). */
      adjusted: BoardTier[]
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

/** A board's name from any input: control and bidi characters out, white space to single spaces, 64 characters. */
export function cleanName(v: unknown): string {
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

/** Every widget id a raw board asks for, in any tier, in either region. */
function widgetsNamedIn(raw: Record<string, unknown>): string[] {
  const out: string[] = []
  const layouts = [raw.layouts, raw.head].flatMap((r) => (isObject(r) ? Object.values(r) : []))
  for (const layout of layouts) {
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
  /** Why each was dropped: the first reason met. */
  why: Map<string, LeftOutReason>
  /** The home the board is read for, where the caller said one. */
  home?: string
  droppedKeys: Set<string>
  /** The widget each key names, over every tier: one key is one widget on a board. */
  widgetOf: Map<string, string>
  /** A key that could not be kept, and the key its widget stands under instead: where that
   *  widget's settings are looked for. Only where the old name had one owner. */
  renamed: Map<string, string>
}

/** What one tier's two regions share while they are read: the keys taken and the widgets standing. */
interface TierState {
  keys: Set<string>
  seen: Set<string>
}

function coerceLayout(raw: unknown, frame: FrameId, catalog: BoardCatalog, st: ReadState, tier: TierState = { keys: new Set(), seen: new Set() }): BoardLayout | null {
  if (!isObject(raw) || !Array.isArray(raw.cells)) return null
  const cells: BoardCell[] = []
  const { keys, seen } = tier
  let count = 0
  for (const c of raw.cells.slice(0, MAX_ITEMS * 4)) {
    if (!isObject(c) || !Array.isArray(c.items)) continue
    const items: BoardItem[] = []
    for (const it of c.items.slice(0, MAX_ITEMS * 4)) {
      if (!isObject(it) || typeof it.widget !== 'string') continue
      const spec = WIDGET_ID.test(it.widget) ? catalog.get(it.widget) : undefined
      const leave = (why: LeftOutReason) => {
        const id = (spec?.id ?? (it.widget as string)).slice(0, 64)
        st.dropped.add(id)
        if (!st.why.has(id)) st.why.set(id, why)
      }
      if (!spec) {
        leave('unknown')
        continue
      }
      if (!widgetAllowed(spec, frame)) {
        leave(FRAMES[frame].kind === 'free' && spec.transmits !== 'never' ? 'transmits' : 'frame')
        continue
      }
      if (spec.homes && st.home !== undefined && !spec.homes.includes(st.home)) {
        leave('home')
        continue
      }
      if (seen.has(spec.id) && !spec.multiple) {
        leave('copy')
        continue
      }
      // The region is full at this size: what it would have held is named, not cut off in silence.
      if (count >= MAX_ITEMS) {
        leave('full')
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

/** A raw layout as it was written, with the format's defaults filled in: what `adjusted` compares. */
function asWritten(l: unknown): string {
  if (!isObject(l)) return ''
  const item = (i: unknown) => (isObject(i) ? { key: i.key ?? i.widget, widget: i.widget, weight: i.weight ?? 1 } : i)
  const cell = (c: unknown) =>
    isObject(c) ? { x: c.x, y: c.y, w: c.w ?? 1, h: c.h ?? 1, tabs: c.tabs === true, items: Array.isArray(c.items) ? c.items.map(item) : c.items } : c
  return JSON.stringify({ cols: l.cols, cells: Array.isArray(l.cells) ? l.cells.map(cell) : l.cells, colWeights: l.colWeights ?? null, rowWeights: l.rowWeights ?? null })
}

/**
 * The raw head and canvas with every widget that may not stand above the transmit strip taken out of the head
 * and put at the foot of the canvas's last column, at every size it is not already in the canvas (see the
 * header). Only a widget this frame may host is moved: anything else is left for the gate to drop and name.
 */
function spillHead(raw: Record<string, unknown>, frame: FrameId, catalog: BoardCatalog): { head: unknown; layouts: unknown; moved: string[] } {
  const same = { head: raw.head, layouts: raw.layouts, moved: [] as string[] }
  if (!isObject(raw.head)) return same
  const moved = new Map<string, unknown>()
  const head: Record<string, unknown> = {}
  for (const tier of BOARD_TIERS) {
    const l = raw.head[tier]
    if (l === undefined) continue
    if (!isObject(l) || !Array.isArray(l.cells)) {
      head[tier] = l
      continue
    }
    head[tier] = {
      ...l,
      cells: l.cells.slice(0, MAX_ITEMS * 4).map((c) => {
        if (!isObject(c) || !Array.isArray(c.items)) return c
        const items = c.items.slice(0, MAX_ITEMS * 4).filter((it) => {
          if (!isObject(it) || typeof it.widget !== 'string' || !WIDGET_ID.test(it.widget)) return true
          const spec = catalog.get(it.widget)
          if (!spec || mayStandInHead(spec) || !widgetAllowed(spec, frame)) return true
          if (!moved.has(spec.id)) moved.set(spec.id, it)
          return false
        })
        return { ...c, items }
      }),
    }
  }
  if (moved.size === 0) return same
  const src = isObject(raw.layouts) ? raw.layouts : {}
  const layouts: Record<string, unknown> = {}
  let placed = false
  for (const tier of BOARD_TIERS) {
    const l = src[tier]
    if (l === undefined) continue
    if (!isObject(l) || !Array.isArray(l.cells)) {
      layouts[tier] = l
      continue
    }
    placed = true
    const cells = l.cells.slice(0, MAX_ITEMS * 4)
    const here = new Set(cells.flatMap((c) => (isObject(c) && Array.isArray(c.items) ? c.items.flatMap((i) => (isObject(i) && typeof i.widget === 'string' ? [i.widget] : [])) : [])))
    const add = [...moved].filter(([id]) => !here.has(id)).map(([, it]) => it)
    if (add.length === 0) {
      layouts[tier] = l
      continue
    }
    // The last column's lowest cell: the widgets join its stack.
    let last = -1
    cells.forEach((c, i) => {
      if (!isObject(c) || !Array.isArray(c.items)) return
      const at = (j: number) => cells[j] as Record<string, unknown>
      if (last < 0 || num(c.x, 0) > num(at(last).x, 0) || (num(c.x, 0) === num(at(last).x, 0) && num(c.y, 0) >= num(at(last).y, 0))) last = i
    })
    if (last < 0) cells.push({ x: 0, y: 0, w: 1, h: 1, items: add })
    else cells[last] = { ...(cells[last] as Record<string, unknown>), items: [...((cells[last] as Record<string, unknown>).items as unknown[]), ...add] }
    layouts[tier] = { ...l, cells }
  }
  // A board with a head and no canvas at all: the widgets stand in one, at the widest size.
  if (!placed) layouts.xl = { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [...moved.values()] }] }
  return { head, layouts, moved: [...moved.keys()].sort() }
}

export interface CoerceOptions {
  /** The caller is reading a board that ships in code, whose id is a `factory:` one; everything else is held
   *  to a stored id. Said by the caller, never read off the id: an id is data. */
  factory?: boolean
  /** The home the board is read for (features/boards/boardStore `HomeId`): a widget bound to other homes is
   *  dropped. Absent: no home is held against it. */
  home?: string
  /** The factory boards this build has for a frame, by id: a `base` that is none of them is dropped. Absent:
   *  any `factory:` id is kept. */
  factoryIds?: (frame: FrameId) => readonly string[]
}

/** A board from any input, or a refusal (see the header). */
export function coerceBoard(input: unknown, catalog: BoardCatalog, opts: CoerceOptions = {}): CoercedBoard {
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
  const st: ReadState = { dropped: new Set(), why: new Map(), home: opts.home, droppedKeys: new Set(), widgetOf: new Map(), renamed: new Map() }
  const layouts: Partial<Record<BoardTier, BoardLayout>> = {}
  const head: Partial<Record<BoardTier, BoardLayout>> = {}
  const operating = FRAMES[frame].kind === 'operating'
  // What may not stand above the strip leaves the head for the canvas before either is read.
  const spilled = operating ? spillHead(raw, frame, catalog) : { head: raw.head, layouts: raw.layouts, moved: [] }
  const adjusted = new Set<BoardTier>()
  for (const tier of BOARD_TIERS) {
    // The head first, then the canvas, sharing the tier's keys and the widgets standing.
    const shared: TierState = { keys: new Set(), seen: new Set() }
    const rawHead = isObject(raw.head) ? raw.head[tier] : undefined
    const rawCanvas = isObject(raw.layouts) ? raw.layouts[tier] : undefined
    if (isObject(spilled.head) && spilled.head[tier] !== undefined) {
      if (operating) {
        const h = coerceLayout(spilled.head[tier], frame, catalog, st, shared)
        if (h && h.cells.length > 0) head[tier] = h
      } else {
        // A free frame has no head: whatever it names there is dropped, and said.
        for (const id of widgetsNamedIn({ layouts: { [tier]: spilled.head[tier] } })) {
          st.dropped.add(id.slice(0, 64))
          if (!st.why.has(id.slice(0, 64))) st.why.set(id.slice(0, 64), catalog.get(id) ? 'frame' : 'unknown')
        }
      }
    }
    if (isObject(spilled.layouts)) {
      const layout = coerceLayout(spilled.layouts[tier], frame, catalog, st, shared)
      if (layout) layouts[tier] = layout
    }
    if (rawHead !== undefined && asWritten(rawHead) !== asWritten(head[tier])) adjusted.add(tier)
    if ((rawCanvas !== undefined || layouts[tier]) && asWritten(rawCanvas) !== asWritten(layouts[tier])) adjusted.add(tier)
  }
  // A board always has a layout: with none readable it is the empty board at the widest tier.
  if (Object.keys(layouts).length === 0) layouts.xl = { cols: 1, cells: [] }
  // WHAT EVERY BOARD OF THE SCREEN HOLDS IS PUT BACK (`BoardWidgetSpec.required`: the radio line). The editor never
  // takes it off a board, but a board also comes from storage and from a file. Where a board
  // lacks it at ANY size it draws (a size draws the arrangement written for it, else the nearest one written), or
  // draws it TWICE at any (below), it becomes the head's first row at EVERY size: taken out of whatever canvas arrangement held it, and put above
  // whatever each written head holds; a board with no head gets one that holds it alone. One place for all sizes,
  // because a head written for one size is drawn at the sizes around it too, and a second copy in a canvas there
  // would draw it twice. Under its own id as its key, or that id numbered where another panel has the key.
  if (operating) {
    for (const id of catalog.ids) {
      const spec = catalog.get(id)
      if (!spec?.required || !widgetAllowed(spec, frame)) continue
      if (spec.homes && opts.home !== undefined && !spec.homes.includes(opts.home)) continue
      // HELD means ALONE IN ITS CELL. In a tab stack only one panel is drawn until a tab is clicked, and a feed leads
      // its stack, so a required panel tabbed with a waterfall is a hidden tab: on the board, and not on the screen.
      // Stacked or tabbed with anything it is not held, and is mended like a missing one.
      const alone = (c: BoardCell) => c.items.length === 1 && c.items[0].widget === id
      const names = (l: BoardLayout | null | undefined) => l?.cells.some((c) => c.items.some((i) => i.widget === id)) === true
      const holds = (l: BoardLayout | null | undefined) => l?.cells.some(alone) === true
      const shared = (l: BoardLayout | null | undefined) => names(l) && !holds(l)
      // Right as it stands only where every size draws it exactly ONCE, alone. A size draws the nearest head and the
      // nearest canvas written, each on its own, so a head written for one size and a canvas written for another can
      // both hold it without either written size holding it twice: that is two radio lines on screen, and is mended
      // like a missing one.
      if (BOARD_TIERS.every((tier) => !shared(layoutForTier(head, tier)) && !shared(layoutForTier(layouts, tier)) && holds(layoutForTier(head, tier)) !== holds(layoutForTier(layouts, tier)))) continue
      const was = [...Object.values(head), ...Object.values(layouts)].flatMap((l) => l.cells.flatMap((c) => c.items)).find((i) => i.widget === id)
      const taken = new Set([...Object.values(head), ...Object.values(layouts)].flatMap((l) => l.cells.flatMap((c) => c.items.filter((i) => i.widget !== id).map((i) => i.key))))
      let key = was?.key ?? id
      for (let n = 2; taken.has(key); n++) key = `${id}-${n}`
      /** A layout without the panel: out of whatever cell held it, a cell it stood alone in going with it, a tab
       *  stack left with one panel a plain cell again. */
      const without = (l: BoardLayout): BoardLayout =>
        normalizeLayout(
          { ...l, cells: l.cells.map((c) => ({ ...c, items: c.items.filter((i) => i.widget !== id) })).filter((c) => c.items.length > 0).map((c) => (c.tabs && c.items.length < 2 ? (({ tabs: _t, ...rest }) => rest)(c) : c)) },
          sizingOf(catalog),
        )
      for (const tier of BOARD_TIERS) {
        const canvas = layouts[tier]
        if (names(canvas)) {
          layouts[tier] = without(canvas!)
          adjusted.add(tier)
        }
        const h = head[tier]
        if (h && !holds(h)) {
          // Out of any stack it shared in this head, then back as the first row.
          const rest = names(h) ? without(h) : h
          const next: BoardLayout = { ...rest, cells: [{ x: 0, y: 0, w: rest.cols, h: 1, items: [{ key, widget: id }] }, ...rest.cells.map((c) => ({ ...c, y: c.y + 1 }))] }
          if (rest.rowWeights) next.rowWeights = [1, ...rest.rowWeights]
          head[tier] = next
          adjusted.add(tier)
        }
      }
      if (Object.keys(head).length === 0) {
        const tier = BOARD_TIERS.find((t) => layouts[t]) ?? 'xl'
        head[tier] = { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key, widget: id }] }] }
        adjusted.add(tier)
      }
    }
  }
  const idOk = typeof raw.id === 'string' && (opts.factory ? FACTORY_ID : BOARD_ID).test(raw.id)
  const board: Board = {
    v: BOARD_SCHEMA_VERSION,
    id: idOk ? (raw.id as string) : opts.factory ? 'factory:board' : 'board',
    name: cleanName(raw.name),
    frame,
    layouts,
  }
  if (Object.keys(head).length > 0) board.head = head
  if (operating && isObject(raw.headFill)) {
    const fill: Partial<Record<BoardTier, number>> = {}
    for (const tier of BOARD_TIERS) {
      const v = headFillValue(raw.headFill[tier])
      if (v != null) fill[tier] = v
    }
    if (Object.keys(fill).length > 0) board.headFill = fill
  }
  // The two labels (see the header). A factory board is copied from nothing.
  if (!opts.factory && typeof raw.base === 'string' && FACTORY_ID.test(raw.base) && (!opts.factoryIds || opts.factoryIds(frame).includes(raw.base))) board.base = raw.base
  const tags = cleanTags(raw.tags)
  if (tags.length > 0) board.tags = tags
  if (isObject(raw.settings)) {
    const src = raw.settings
    const own = (k: string) => (Object.prototype.hasOwnProperty.call(src, k) && isObject(src[k]) ? (src[k] as Record<string, unknown>) : null)
    const placed = [...Object.values(layouts), ...Object.values(head)].flatMap((l) => l.cells.flatMap((c) => c.items))
    const keys = new Set(placed.map((i) => i.key))
    const widgetOfKey = new Map(placed.map((i) => [i.key, i.widget] as const))
    // A renamed widget's settings, by the key it stands under now.
    const movedTo = new Map<string, string>()
    for (const [was, now] of st.renamed) if (!movedTo.has(now) && own(was)) movedTo.set(now, was)
    const used = new Set<string>()
    const settings: Record<string, BoardSettings> = {}
    for (const key of [...keys].sort()) {
      const from = own(key) ? key : movedTo.get(key)
      if (from == null) continue
      used.add(from)
      // Held to what the widget declares, where it declares (see `BoardWidgetSpec.options`).
      const declared = widgetOfKey.get(key) != null ? catalog.get(widgetOfKey.get(key)!)?.options : undefined
      const clean = declared ? clampOptions(own(from)!, declared) : cleanSettings(own(from)!, 0)
      if (Object.keys(clean).length > 0 && JSON.stringify(clean).length <= SETTINGS_MAX_BYTES) settings[key] = clean
    }
    if (Object.keys(settings).length > 0) board.settings = settings
    // Settings filed under a name that is no widget's on this board.
    for (const k of Object.keys(src).slice(0, MAX_ITEMS * 4)) if (!keys.has(k) && !used.has(k)) st.droppedKeys.add(k.slice(0, 64))
  }
  const dropped = [...st.dropped].sort()
  // A widget taken out of the head and then left out all the same (bound to another home) was not moved anywhere.
  const standing = new Set(Object.values(layouts).flatMap((l) => l.cells.flatMap((c) => c.items.map((i) => i.widget))))
  return {
    ok: true,
    board,
    dropped,
    left: dropped.map((widget) => ({ widget, why: st.why.get(widget) ?? 'unknown' })),
    moved: spilled.moved.filter((id) => standing.has(id)),
    adjusted: BOARD_TIERS.filter((t) => adjusted.has(t)),
    droppedKeys: [...st.droppedKeys].sort(),
  }
}

// ── ONE BOARD AS A FILE ──────────────────────────────────────────────────────────────────────────
// Ids, placements, per-cell settings and the version: no callsign, no credentials, no logbook data,
// because a board holds none. Importing is `coerceBoard`, the same gate as storage.

/** The most text an import reads. A board is a few kilobytes; anything near this is not one. */
export const BOARD_FILE_MAX_CHARS = 256 * 1024
const FILE_MARK = 'nexus-board'

/** A board as a file. `app`: the Nexus version writing it, shown by an import and never used to decide anything.
 *  `catalog`: the panels' declared options. With it, a panel's settings go into the file only where the panel declares
 *  the option PORTABLE (a choice that means something on another station), and settings filed under no panel on the
 *  board do not go at all. An export for someone else passes it; without it the board is written as it stands. */
export function exportBoard(board: Board, app?: string, catalog?: BoardCatalog): string {
  return JSON.stringify({ format: FILE_MARK, ...(app ? { app: cleanAppVersion(app) } : {}), board: catalog ? portable(board, catalog) : board }, null, 2)
}

/** The board with only its portable settings (see `exportBoard`). */
function portable(board: Board, catalog: BoardCatalog): Board {
  if (!board.settings) return board
  const widgetOf = new Map<string, string>()
  for (const region of [board.head ?? {}, board.layouts]) for (const tier of BOARD_TIERS) for (const c of region[tier]?.cells ?? []) for (const i of c.items) widgetOf.set(i.key, i.widget)
  const settings: Record<string, BoardSettings> = {}
  for (const [key, held] of Object.entries(board.settings)) {
    const options = catalog.get(widgetOf.get(key) ?? '')?.options ?? []
    const kept = clampOptions(held, options.filter((o) => o.portable))
    if (Object.keys(kept).length > 0) settings[key] = kept
  }
  const { settings: _all, ...rest } = board
  return Object.keys(settings).length > 0 ? { ...rest, settings } : rest
}

/** A version string as a file may carry it: short, printable, or absent. */
function cleanAppVersion(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const clean = v.replace(/[^A-Za-z0-9.+_-]/g, '').slice(0, 32)
  return clean === '' ? undefined : clean
}

/** What an import read: the gate's answer, the version that wrote the file where it says one, and, for a board
 *  that loaded, the widgets it holds (each once, in reading order), for the import's check list. */
export type ImportedBoard = CoercedBoard & { app?: string; placed?: string[] }

/** A panel's own settings on a board, by its key, or undefined. Its OWN: a key that is also a word every object
 *  answers to (`constructor`, `toString`: both are well-formed keys) reads as no settings, never as that member. */
export function settingsOf(board: Pick<Board, 'settings'> | null | undefined, key: string): BoardSettings | undefined {
  const all = board?.settings
  return all && Object.prototype.hasOwnProperty.call(all, key) ? all[key] : undefined
}

/** Every widget on a board, each once: the head's, then the canvas's, widest size first. */
export function widgetsOf(board: Pick<Board, 'layouts' | 'head'>): string[] {
  const out = new Set<string>()
  for (const region of [board.head ?? {}, board.layouts]) {
    for (const tier of [...BOARD_TIERS].reverse()) for (const c of region[tier]?.cells ?? []) for (const i of c.items) out.add(i.widget)
  }
  return [...out]
}

/** The items of a board that are their screen's own table (`BoardWidgetSpec.fixed`), each once, as they stand at the
 *  widest size that has them: what a blank board of the same screen must still hold. */
export function fixedItemsOf(board: Pick<Board, 'layouts'>, catalog: BoardCatalog): BoardItem[] {
  const out = new Map<string, BoardItem>()
  for (const tier of [...BOARD_TIERS].reverse()) {
    for (const c of board.layouts[tier]?.cells ?? []) for (const i of c.items) if (catalog.get(i.widget)?.fixed === true && !out.has(i.widget)) out.set(i.widget, i)
  }
  return [...out.values()]
}

/** Whether a board holds `widget`, ALONE IN ITS CELL AND FIRST (the top-left cell), at EVERY size it has a layout for
 *  (and has one at all): a screen whose own table is that widget draws no board of which this is false.
 *  Alone, because a cell it shared could be tabbed with it behind another tab. Top-left, because that is the one
 *  place that is first HOWEVER THE BOARD IS DRAWN: with anything above it the table's own toolbar is pushed down,
 *  below the fold of a short window; and a canvas too narrow for the board's columns draws them merged, the left
 *  column's panels first (boardGrid `resolveLayout`), so a panel to the table's left in the top row is above it
 *  there. What is in the table (a stop) must be neither a hidden tab nor a scroll away. The editor keeps all of it
 *  (`fixed`: nothing stacks or tabs with it, nothing goes above it or to its left). */
export function standsAloneAtEverySize(board: Pick<Board, 'layouts'>, widget: string): boolean {
  const layouts = BOARD_TIERS.map((tier) => board.layouts[tier]).filter((l) => l != null)
  return layouts.length > 0 && layouts.every((l) => l.cells.some((c) => c.x === 0 && c.y === 0 && c.items.length === 1 && c.items[0].widget === widget))
}

/**
 * A board from a file's text. The same gate as storage (`coerceBoard`, with the caller's home and factory
 * boards), so an import can hold nothing a stored board cannot. The answer names everything that was not
 * kept as written (`left`, `moved`, `adjusted`, `droppedKeys`), which is what an import shows before it adds.
 */
export function importBoard(text: string, catalog: BoardCatalog, opts: Omit<CoerceOptions, 'factory'> = {}): ImportedBoard {
  if (typeof text !== 'string' || text.length > BOARD_FILE_MAX_CHARS) return { ok: false, reason: 'not-a-board' }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not-a-board' }
  }
  if (!isObject(parsed) || parsed.format !== FILE_MARK) return { ok: false, reason: 'not-a-board' }
  const res = coerceBoard(parsed.board, catalog, { home: opts.home, factoryIds: opts.factoryIds })
  const app = cleanAppVersion(parsed.app)
  return res.ok ? { ...res, ...(app ? { app } : {}), placed: widgetsOf(res.board) } : { ...res, ...(app ? { app } : {}) }
}
