// THE WIDGET REGISTRY — every widget a board may place, one entry each. No React state of its own, so
// every rule unit-tests without rendering.
//
// TWO SOURCE LISTS, ONE REGISTRY. The registry is the union of the shared list (features/sharedPanes:
// the Conditions boxes, `source: 'box'`) and the cockpit list (features/widgets/cockpitWidgets: a
// cockpit's own panes, each a self-fed component, `source: 'cockpit'`), shared entries first. A
// cockpit entry carries its own title, sizes, frames, transmit class and links (that module's header
// says what each is); everything below about DERIVING is about the shared entries.
//
// ONE TRUTH, DERIVED. The shared widgets are the shared list's entries, and this
// registry is computed FROM that list at import, never copied: an entry's id, the Conditions box it is,
// its sizing role, its weight and its remote flag are the shared list's own values, so the old UI (which
// keeps reading sharedPanes) and a board can never disagree about one. What the shared list does not
// carry — the transmit class and the default settings — is added here, the same for every entry until a
// widget needs otherwise; the title and the sizing minimums are read off the code that already defines
// them (below), never invented.
//
// WHAT AN ENTRY CARRIES
//   · `id` — what a board file records. The shared list's id, so a box's stored choice and a board's
//     name the same widget the same way.
//   · `pane` — the Conditions box it draws (components/connect/panes): its title, body and one-line state.
//   · `role` and `weight` — how it shares a column, exactly the cockpit pane frame's two roles
//     (components/panes/CockpitPaneFrame): `content` is its own height (`fit="content"`), `fill` shares the
//     surplus by `weight`. `paneFrameRole` hands them over as that frame's props.
//   · `title` — the Conditions box's own name (components/connect/panes), read through its getter at
//     every access, so it follows the language as the box's head does.
//   · `minHeight` / `minWidth` — the floors the cockpit pane frame gives the role TODAY, read off
//     `paneRoleStyle` (components/panes/CockpitPaneFrame) rather than restated: a `fill` widget floors at
//     `var(--cockpit-fill-min, 0)` (the host's stock fill floor, `min(10em, 100%)` where cockpit-panes.css
//     sets it, else zero); a `content` widget has NO minimum (it is exactly its own height). No pane
//     declares a minimum of its own, and none declares a minimum width (`.pane-frame` is `min-width: 0`),
//     so `minWidth` is null for every entry. A number here would be a new decision, not a derivation.
//   · `remote` — whether the hosted Remote page has everything it draws (the shared list's header says
//     how that was read).
//   · `transmits` — `'never'` for every shared entry. A cockpit entry may be `'starts'` (a double-click
//     works a station), and then it lists the operating frames it may stand in; a widget that STOPS a
//     transmission is not representable at all: see THE STOP LINE below.
//   · `frames` — where it may stand: `'any'` for every shared entry.
//   · `links` — the selection-bus values it reads and publishes: both, for every shared entry (each reads
//     and sets them through its pane context).
//   · `defaults` — the per-instance settings a fresh placement starts with (features/widgets/settings).
//
// PLACEABLE MEANS LISTED. An entry of the two source lists becomes a widget only where the placeable
// manifest (features/widgets/placeable.manifest) names it with the same transmit class and the same
// frames; one that the manifest lacks, or that disagrees with its line, is LEFT OUT and reported, like
// every other refusal below. The registry therefore equals the manifest (registry.test.tsx holds the two
// equal, both ways), and nothing becomes placeable, or becomes a sender, without a line changing there.
//
// THE STOP LINE, BY CONSTRUCTION. A transmit or safety control (PTT, Stop TX, send, abort, the macros)
// can never have a registry id, so no board, import or stored blob can name one. Held three ways, under
// the allow-list above:
//   · by TYPE: an id written as a literal (`defineWidgetId`) that
//     normalises to a word of the stop line's name guard (panelState STOP_CONTROL_WORDS) is a type error;
//     Both source lists are typed `as const`, so their ids are literals, and `SharedIdsNameNoStopControl`
//     and `CockpitIdsNameNoStopControl` below fail to compile if one of them is a stop word. A cockpit
//     entry that starts a transmission with no operating frame to stand in does not compile either
//     (cockpitWidgets `WidgetPlacement`). What the type compares: case-insensitively, after
//     taking out `_`, `-` and spaces. Digits and other punctuation are NOT taken out by the type
//     (`stop.tx`, `ptt2` pass it); the runtime check below compares exactly as the name guard does;
//   · at IMPORT: every entry is screened as the board catalogue would screen it (boardSchema
//     `specRefusal`: an id named for a transmit control or a part of the frame's transmit chrome, a
//     sender with no operating frame, a size that is not a size) and against the ids already taken; an
//     entry that fails is LEFT OUT of the registry and reported with console.error — never thrown,
//     because a throw at import would blank the whole window, Stop TX with it. So the board catalogue
//     built from the registry (`WIDGET_CATALOG`) cannot throw either. `excludedWidgetIds()` lists what
//     was left out, and registry.test.tsx fails CI unless it is empty;
//   · by RENDER: registry.test.tsx renders every entry alone and fails if any of them draws a control the
//     name guard would treat as a transmit control. That is the one that reads what a widget DRAWS, not
//     what it is called.
//
// BOARD FILES are checked only through `knownWidgetIds()` (an id this build does not know is not a widget)
// and `isStopControlId`; `defineWidgetId` is for ids written in code and checks nothing at runtime. A board
// engine imports nothing else from here: it is handed `WIDGET_CATALOG`, the board catalogue of this
// registry (each entry's id, role, frames, transmit class and sizes, `boardSpecOf`).
import type { ComponentType } from 'react'
import type { PaneId } from '../connectConfig'
import { STOP_CONTROL_WORDS } from '../panelState'
import { SHARED_PANES, type SharedPane } from '../sharedPanes'
import { paneById } from '../../components/connect/panes'
import { paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { boardCatalog, specRefusal, type BoardCatalog, type BoardWidgetSpec } from '../boards/boardSchema'
import type { FrameId } from '../boards/frames'
import { BOX_OPTIONS, NO_OPTIONS, OWN_OPTIONS, WIDGET_PALETTE, type WidgetGroup, type WidgetOption } from './palette'
import { WIDGET_DEFAULT_SETTINGS, type WidgetSettings } from './settings'
import { COCKPIT_WIDGETS, type CockpitWidgetDef, type CockpitWidgetProps, type WidgetLinks } from './cockpitWidgets'
import { PLACEABLE, manifestIndex, matchesManifest, type PlaceableEntry } from './placeable.manifest'

type StopWord = (typeof STOP_CONTROL_WORDS)[number]

/** `S` with every `_`, `-` and space taken out. Narrower than the name guard's normaliser, which keeps
 *  lower-case letters only: digits and other punctuation stay in here (see the header). */
type Squash<S extends string> = S extends `${infer A}_${infer B}`
  ? Squash<`${A}${B}`>
  : S extends `${infer A}-${infer B}`
    ? Squash<`${A}${B}`>
    : S extends `${infer A} ${infer B}`
      ? Squash<`${A}${B}`>
      : S

/** A literal id the type comparison matches to a stop word is `never`, so writing one is a type error.
 *  Distributes over a union, each member on its own. */
export type NotAStopControl<S extends string> = S extends string ? (Lowercase<Squash<S>> extends StopWord ? never : S) : never

/** The members of `S` that are stop words, by the type comparison. */
type StopIdsIn<S extends string> = S extends string ? (Lowercase<Squash<S>> extends StopWord ? S : never) : never

type AssertTrue<T extends true> = T

/** `true` when no id in a list is a stop word, by the type comparison; `false` otherwise. */
export type ListNamesNoStopControl<L extends readonly { readonly id: string }[]> = [StopIdsIn<L[number]['id']>] extends [never] ? true : false

/** COMPILE-TIME: no id in the shared list is a stop word. A stop-word id there makes this fail to compile. */
export type SharedIdsNameNoStopControl = AssertTrue<ListNamesNoStopControl<typeof SHARED_PANES>>

/** COMPILE-TIME: no id in the cockpit list is a stop word. A stop-word id there makes this fail to compile. */
export type CockpitIdsNameNoStopControl = AssertTrue<ListNamesNoStopControl<typeof COCKPIT_WIDGETS>>

/** A widget id written in code: `defineWidgetId('stopTx')` does not compile. Type-only — it checks nothing
 *  at runtime and never throws; an id read from a file is checked with `isStopControlId` and
 *  `knownWidgetIds()`. */
export function defineWidgetId<const S extends string>(id: NotAStopControl<S>): S {
  return id as S
}

/** The name guard's comparison: lower-case letters only. */
function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z]/g, '')
}

const STOP_WORDS: readonly string[] = STOP_CONTROL_WORDS

/** Is this id one of the stop line's words, compared exactly as the name guard compares (whole word)? */
export function isStopControlId(id: string): boolean {
  return STOP_WORDS.includes(norm(id))
}

/** Does a control's accessible name say it is a stop or transmit control? Stricter than the id guard: an
 *  accessible name is a phrase ("Stop TX", "Hold PTT"), so it is read whole AND word by word. */
export function namesAStopControl(name: string): boolean {
  const words = STOP_WORDS
  if (words.includes(norm(name))) return true
  const parts = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z]+/)
    .map(norm)
    .filter(Boolean)
  return parts.some((p) => words.includes(p))
}

interface WidgetBase {
  readonly id: string
  /** Its name, in the language now (see the header). */
  readonly title: string
  readonly remote: boolean
  /** `'never'` for every shared entry; a cockpit sender's `'starts'`. See THE STOP LINE in the header. */
  readonly transmits: 'never' | 'starts'
  /** Where it may stand (boardSchema `BoardWidgetSpec.frames`). */
  readonly frames: 'any' | readonly FrameId[]
  readonly links: WidgetLinks
  readonly defaults: Readonly<WidgetSettings>
  /** Its own floors and useful width in em, for the board engine; absent is the engine's stock. */
  readonly minWidthEm?: number
  readonly minHeightEm?: number
  readonly minHeightKnob?: string
  readonly usefulWidthEm?: number
  /** A strip that may stand above the transmit strip (boardSchema `BoardWidgetSpec.head`). */
  readonly head?: true
  /** The homes it is bound to (boardSchema `BoardWidgetSpec.homes`). */
  readonly homes?: readonly string[]
  /** First in its stack at every size (boardSchema `BoardWidgetSpec.leads`). */
  readonly leads?: true
  /** Never taken off a board (boardSchema `BoardWidgetSpec.permanent`). */
  readonly permanent?: true
  /** On every board of its screen: the gate puts it back (boardSchema `BoardWidgetSpec.required`). */
  readonly required?: true
  /** The screen's own table (boardSchema `BoardWidgetSpec.fixed`). */
  readonly fixed?: true
  /** Never offered in an Add-panel list (boardSchema `BoardWidgetSpec.unlisted`). */
  readonly unlisted?: true
  /** A strip whose height the operator sets (boardSchema `BoardWidgetSpec.ownHeight`). */
  readonly ownHeight?: BoardWidgetSpec['ownHeight']
  /** The palette's group for it, and the one line that says what it is (features/widgets/palette). */
  readonly group: WidgetGroup
  readonly describe: string
  /** Its per-placement options (features/widgets/palette): the text size for a widget drawn in the shared box
   *  frame (with what a Conditions box stores), none for one that draws itself unless it says so. */
  readonly options: readonly WidgetOption[]
}

/** A Conditions box, drawn through the box body. */
interface BoxSource {
  readonly source: 'box'
  readonly pane: PaneId
  /** The frame's minimum height for this role today, as CSS, or null for none (see the header). */
  readonly minHeight: string | null
  /** No pane declares a minimum width today (see the header). */
  readonly minWidth: null
}

/** A cockpit's own pane, drawn by its own self-fed component. */
interface CockpitSource {
  readonly source: 'cockpit'
  readonly component: ComponentType<CockpitWidgetProps>
  /** Draws its own frame, or none: a host draws it bare (cockpitWidgets `ownFrame`). */
  readonly ownFrame?: true
}

type Role = { readonly role: 'content' } | { readonly role: 'fill'; readonly weight: number }

/** One widget a board may place (see the header). */
export type WidgetEntry = WidgetBase & Role & (BoxSource | CockpitSource)

/** A shared-list entry: a Conditions box. */
export type BoxWidgetEntry = Extract<WidgetEntry, { source: 'box' }>

/** Every shared widget links to both selection values, through its pane context. */
const BOTH_LINKS: WidgetLinks = Object.freeze({ reads: Object.freeze(['station', 'band'] as const), publishes: Object.freeze(['station', 'band'] as const) })

/** A widget's palette row: its group, and its one line AS A READER, called each time the line is asked for. The entry
 *  carries it as a getter written out (below), never spread in: spreading an object reads its getters once, and the
 *  line then stayed in whatever language Nexus was in when the registry was built. An id with no row (a test's own
 *  list) is filed last, with no line: the registry's test holds that no real entry is. */
function paletteOf(id: string): { readonly group: WidgetGroup; readonly describe: () => string } {
  const row = WIDGET_PALETTE[id]
  return { group: row?.group ?? 'station', describe: () => row?.describe() ?? '' }
}

function fromSharedPane(e: SharedPane): WidgetEntry {
  const role = e.role === 'fill' ? ({ role: 'fill', weight: e.weight } as const) : ({ role: 'content' } as const)
  const floor = paneRoleStyle(role.role === 'fill' ? { weight: role.weight } : { fit: 'content' }).minHeight
  const entry = {
    source: 'box',
    id: e.id,
    pane: e.pane,
    get title() {
      return paneById(e.pane)?.title ?? e.id
    },
    minHeight: floor == null ? null : String(floor),
    minWidth: null,
    remote: e.remote,
    transmits: 'never',
    frames: 'any',
    links: BOTH_LINKS,
    defaults: WIDGET_DEFAULT_SETTINGS,
    group: paletteOf(e.id).group,
    get describe() {
      return paletteOf(e.id).describe()
    },
    options: BOX_OPTIONS,
    ...role,
  } as const
  return entry
}

function fromCockpitDef(d: CockpitWidgetDef): WidgetEntry {
  const role = d.role === 'fill' ? ({ role: 'fill', weight: d.weight } as const) : ({ role: 'content' } as const)
  const sizes = {
    ...(d.minWidthEm !== undefined ? { minWidthEm: d.minWidthEm } : {}),
    ...(d.minHeightEm !== undefined ? { minHeightEm: d.minHeightEm } : {}),
    ...(d.minHeightKnob !== undefined ? { minHeightKnob: d.minHeightKnob } : {}),
    ...(d.usefulWidthEm !== undefined ? { usefulWidthEm: d.usefulWidthEm } : {}),
  }
  return {
    source: 'cockpit',
    id: d.id,
    get title() {
      return d.title()
    },
    remote: d.remote,
    transmits: d.transmits,
    frames: d.frames,
    links: d.links,
    defaults: d.defaults,
    component: d.component,
    group: paletteOf(d.id).group,
    get describe() {
      return paletteOf(d.id).describe()
    },
    // A cockpit entry with no element of its own behind it (a self-fed widget) is drawn in the shared box frame too,
    // but its words are its component's own: no option until it declares one.
    options: OWN_OPTIONS[d.id] ?? NO_OPTIONS,
    ...(d.ownFrame ? { ownFrame: true as const } : {}),
    ...(d.head ? { head: true as const } : {}),
    ...(d.homes ? { homes: d.homes } : {}),
    ...(d.leads ? { leads: true as const } : {}),
    ...(d.permanent ? { permanent: true as const } : {}),
    ...(d.required ? { required: true as const } : {}),
    ...(d.fixed ? { fixed: true as const } : {}),
    ...(d.unlisted ? { unlisted: true as const } : {}),
    ...(d.ownHeight ? { ownHeight: d.ownHeight } : {}),
    ...sizes,
    ...role,
  }
}

/** A registry entry as the board engine reads it (boardSchema `BoardWidgetSpec`). */
export function boardSpecOf(w: WidgetEntry): BoardWidgetSpec {
  return {
    id: w.id,
    role: w.role,
    frames: w.frames,
    transmits: w.transmits,
    ...(w.minWidthEm !== undefined ? { minWidthEm: w.minWidthEm } : {}),
    ...(w.minHeightEm !== undefined ? { minHeightEm: w.minHeightEm } : {}),
    ...(w.minHeightKnob !== undefined ? { minHeightKnob: w.minHeightKnob } : {}),
    ...(w.usefulWidthEm !== undefined ? { usefulWidthEm: w.usefulWidthEm } : {}),
    ...(w.head ? { head: true } : {}),
    ...(w.homes ? { homes: w.homes } : {}),
    ...(w.leads ? { leads: true } : {}),
    ...(w.permanent ? { permanent: true } : {}),
    ...(w.required ? { required: true } : {}),
    ...(w.fixed ? { fixed: true } : {}),
    ...(w.unlisted ? { unlisted: true } : {}),
    ...(w.ownHeight ? { ownHeight: w.ownHeight } : {}),
    // What the engine clamps a placement's stored record by: the declaration without its name.
    options: w.options.map(({ label: _label, frames: _frames, ...spec }) => spec),
  }
}

/** The registry built from the two lists and the placeable manifest: its widgets, and the entries left out
 *  (see PLACEABLE MEANS LISTED and THE STOP LINE). */
export function buildWidgets(
  list: readonly SharedPane[],
  cockpit: readonly CockpitWidgetDef[] = COCKPIT_WIDGETS,
  manifest: readonly PlaceableEntry[] = PLACEABLE,
): { widgets: WidgetEntry[]; excluded: string[] } {
  const widgets: WidgetEntry[] = []
  const excluded: string[] = []
  const taken = new Set<string>()
  const placeable = manifestIndex(manifest)
  const leaveOut = (id: string, why: string) => {
    excluded.push(id)
    console.error(`widget "${id}" left out of the widget registry: ${why}`)
  }
  for (const w of [...list.map(fromSharedPane), ...cockpit.map(fromCockpitDef)]) {
    // The name guard's own word list first, in its own words: a transmit or safety control can never be a widget.
    if (isStopControlId(w.id)) leaveOut(w.id, 'it names a stop control (a transmit or safety control can never be a widget)')
    else {
      const refused = specRefusal(boardSpecOf(w))
      const line = placeable.get(w.id)
      if (refused) leaveOut(w.id, refused)
      else if (taken.has(w.id)) leaveOut(w.id, 'its id is already a widget’s')
      // The allow-list: a panel is placeable only as its manifest line says it is.
      else if (!line) leaveOut(w.id, 'it is not in the placeable manifest (a panel is placeable only once it is listed there)')
      else if (!matchesManifest(line, w)) leaveOut(w.id, 'its transmit class or its frames differ from its line in the placeable manifest')
      else {
        taken.add(w.id)
        widgets.push(w)
      }
    }
  }
  return { widgets, excluded }
}

const BUILT = buildWidgets(SHARED_PANES)

/** Every widget: the shared list's, then the cockpit list's, each in its list's order. */
export const WIDGETS: readonly WidgetEntry[] = BUILT.widgets

/** The ids left out of the registry (see THE STOP LINE). Empty, or CI is red (registry.test.tsx). */
export function excludedWidgetIds(): readonly string[] {
  return BUILT.excluded
}

/** The board catalogue of the registry: what a board in the app may hold. Built from screened entries,
 *  so it cannot throw at import. */
export const WIDGET_CATALOG: BoardCatalog = boardCatalog(WIDGETS.map(boardSpecOf))

/** The shared widgets (Conditions boxes), in the shared list's order. */
export function boxWidgets(): BoxWidgetEntry[] {
  return WIDGETS.filter((w): w is BoxWidgetEntry => w.source === 'box')
}

const BY_ID = new Map<string, WidgetEntry>(WIDGETS.map((w) => [w.id, w]))
const KNOWN_IDS: ReadonlySet<string> = new Set(BY_ID.keys())

/** The entry a board names, or undefined for an id this build does not know. */
export function widgetById(id: string): WidgetEntry | undefined {
  return BY_ID.get(id)
}

/** Every id a board file may name — what a board engine validates against. */
export function knownWidgetIds(): ReadonlySet<string> {
  return KNOWN_IDS
}

/** The entry's role as the cockpit pane frame's props (components/panes/CockpitPaneFrame `fit` / `weight`). */
export function paneFrameRole(w: WidgetEntry): { fit: 'content' } | { weight: number } {
  return w.role === 'content' ? { fit: 'content' } : { weight: w.weight }
}
