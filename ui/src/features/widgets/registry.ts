// THE WIDGET REGISTRY — every widget a board may place, one entry each. Pure, so every rule unit-tests
// without React.
//
// ONE TRUTH, DERIVED. The first widgets are the shared list's entries (features/sharedPanes), and this
// registry is computed FROM that list at import, never copied: an entry's id, the Conditions box it is,
// its sizing role, its weight and its remote flag are the shared list's own values, so the old UI (which
// keeps reading sharedPanes) and a board can never disagree about one. What the shared list does not
// carry — the transmit class and the default settings — is added here, the same for every entry until a
// widget needs otherwise.
//
// WHAT AN ENTRY CARRIES
//   · `id` — what a board file records. The shared list's id, so a box's stored choice and a board's
//     name the same widget the same way.
//   · `pane` — the Conditions box it draws (components/connect/panes): its title, body and one-line state.
//   · `role` and `weight` — how it shares a column, exactly the cockpit pane frame's two roles
//     (components/panes/CockpitPaneFrame): `content` is its own height (`fit="content"`), `fill` shares the
//     surplus by `weight`. `paneFrameRole` hands them over as that frame's props.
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
//   · at IMPORT: every derived id is checked against the same word list and the registry refuses to build
//     (it throws, so every test and the app fail at once) if one matches;
//   · by RENDER: registry.test.tsx renders every entry alone and fails if any of them draws a control the
//     name guard would treat as a transmit control. That is the one that reads what a widget DRAWS, not
//     what it is called.
//
// A board engine validates its files against `knownWidgetIds()` and imports nothing else from here.
import type { PaneId } from '../connectConfig'
import { STOP_CONTROL_WORDS } from '../panelState'
import { SHARED_PANES, type SharedPane } from '../sharedPanes'
import { WIDGET_DEFAULT_SETTINGS, type WidgetSettings } from './settings'

type StopWord = (typeof STOP_CONTROL_WORDS)[number]

/** `S` with every `_`, `-`, space and digit taken out, as the name guard's normaliser does. */
type Squash<S extends string> = S extends `${infer A}_${infer B}`
  ? Squash<`${A}${B}`>
  : S extends `${infer A}-${infer B}`
    ? Squash<`${A}${B}`>
    : S extends `${infer A} ${infer B}`
      ? Squash<`${A}${B}`>
      : S

/** A literal id the stop line's name guard would reject is `never`, so writing one is a type error. */
export type NotAStopControl<S extends string> = Lowercase<Squash<S>> extends StopWord ? never : S

/** A widget id written in code. `defineWidgetId('stopTx')` does not compile; the runtime check below
 *  catches what the type cannot (ids that arrive as plain strings). */
export function defineWidgetId<const S extends string>(id: NotAStopControl<S>): S {
  return assertNotAStopControl(id)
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

function assertNotAStopControl<S extends string>(id: S): S {
  if (isStopControlId(id)) throw new Error(`widget id "${id}" names a stop control: a transmit or safety control can never be a widget`)
  return id
}

interface WidgetBase {
  readonly id: string
  readonly pane: PaneId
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
  const base: WidgetBase = {
    id: assertNotAStopControl(e.id),
    pane: e.pane,
    remote: e.remote,
    transmits: 'never',
    defaults: WIDGET_DEFAULT_SETTINGS,
  }
  return e.role === 'fill' ? { ...base, role: 'fill', weight: e.weight } : { ...base, role: 'content' }
}

/** Every widget, in the shared list's order. */
export const WIDGETS: readonly WidgetEntry[] = SHARED_PANES.map(fromSharedPane)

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
