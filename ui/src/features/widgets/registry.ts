// THE WIDGET REGISTRY — every widget a board may place, one entry each. No React state of its own, so
// every rule unit-tests without rendering.
//
// ONE TRUTH, DERIVED. The first widgets are the shared list's entries (features/sharedPanes), and this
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
//   · `transmits` — `'never'` and nothing else. A widget that keys, or one that stops a transmission, is
//     not representable: see THE STOP LINE below.
//   · `defaults` — the per-instance settings a fresh placement starts with (features/widgets/settings).
//
// THE STOP LINE, BY CONSTRUCTION. A transmit or safety control (PTT, Stop TX, send, abort, the macros)
// can never have a registry id, so no board, import or stored blob can name one. Held three ways:
//   · by TYPE: `transmits` admits only `'never'`, and an id written as a literal (`defineWidgetId`) that
//     normalises to a word of the stop line's name guard (panelState STOP_CONTROL_WORDS) is a type error;
//     The shared list is typed `as const`, so its ids are literals and `SharedIdsNameNoStopControl` below
//     fails to compile if one of them is a stop word. What the type compares: case-insensitively, after
//     taking out `_`, `-` and spaces. Digits and other punctuation are NOT taken out by the type
//     (`stop.tx`, `ptt2` pass it); the runtime check below compares exactly as the name guard does;
//   · at IMPORT: every derived id is checked against the same word list, and an entry that matches is LEFT
//     OUT of the registry and reported with console.error — never thrown, because a throw at import would
//     blank the whole window, Stop TX with it. `excludedWidgetIds()` lists what was left out, and
//     registry.test.tsx fails CI unless it is empty;
//   · by RENDER: registry.test.tsx renders every entry alone and fails if any of them draws a control the
//     name guard would treat as a transmit control. That is the one that reads what a widget DRAWS, not
//     what it is called.
//
// BOARD FILES are checked only through `knownWidgetIds()` (an id this build does not know is not a widget)
// and `isStopControlId`; `defineWidgetId` is for ids written in code and checks nothing at runtime. A board
// engine imports nothing else from here.
//
// NOT YET ON THE ENTRY: the frames a widget may stand in and the selection values it links to. Both wait
// for the board engine's frame vocabulary to land; every widget today may stand anywhere and links to both
// selection-bus values through its pane context.
import type { PaneId } from '../connectConfig'
import { STOP_CONTROL_WORDS } from '../panelState'
import { SHARED_PANES, type SharedPane } from '../sharedPanes'
import { paneById } from '../../components/connect/panes'
import { paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { WIDGET_DEFAULT_SETTINGS, type WidgetSettings } from './settings'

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

/** COMPILE-TIME: no id in the shared list is a stop word. A stop-word id there makes this fail to compile. */
export type SharedIdsNameNoStopControl = AssertTrue<[StopIdsIn<(typeof SHARED_PANES)[number]['id']>] extends [never] ? true : false>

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
  readonly pane: PaneId
  /** The Conditions box's name, in the language now (see the header). */
  readonly title: string
  /** The frame's minimum height for this role today, as CSS, or null for none (see the header). */
  readonly minHeight: string | null
  /** No pane declares a minimum width today (see the header). */
  readonly minWidth: null
  readonly remote: boolean
  /** Only `'never'`: see THE STOP LINE in the header. */
  readonly transmits: 'never'
  readonly defaults: Readonly<WidgetSettings>
}

/** One widget a board may place (see the header). */
export type WidgetEntry =
  | (WidgetBase & { readonly role: 'content' })
  | (WidgetBase & { readonly role: 'fill'; readonly weight: number })

function fromSharedPane(e: SharedPane): WidgetEntry {
  const role = e.role === 'fill' ? ({ role: 'fill', weight: e.weight } as const) : ({ role: 'content' } as const)
  const floor = paneRoleStyle(role.role === 'fill' ? { weight: role.weight } : { fit: 'content' }).minHeight
  const entry = {
    id: e.id,
    pane: e.pane,
    get title() {
      return paneById(e.pane)?.title ?? e.id
    },
    minHeight: floor == null ? null : String(floor),
    minWidth: null,
    remote: e.remote,
    transmits: 'never',
    defaults: WIDGET_DEFAULT_SETTINGS,
    ...role,
  } as const
  return entry
}

/** The registry built from a list: its widgets, and the entries left out for naming a stop control. */
export function buildWidgets(list: readonly SharedPane[]): { widgets: WidgetEntry[]; excluded: string[] } {
  const widgets: WidgetEntry[] = []
  const excluded: string[] = []
  for (const e of list) {
    if (isStopControlId(e.id)) {
      excluded.push(e.id)
      console.error(`widget id "${e.id}" names a stop control: left out of the widget registry (a transmit or safety control can never be a widget)`)
    } else widgets.push(fromSharedPane(e))
  }
  return { widgets, excluded }
}

const BUILT = buildWidgets(SHARED_PANES)

/** Every widget, in the shared list's order. */
export const WIDGETS: readonly WidgetEntry[] = BUILT.widgets

/** The shared-list ids left out for naming a stop control. Empty, or CI is red (registry.test.tsx). */
export function excludedWidgetIds(): readonly string[] {
  return BUILT.excluded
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
