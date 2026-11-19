// A WIDGET'S PER-INSTANCE SETTINGS — what one placement of a widget keeps of its own, keyed by its
// instance (the name its board gives the placement), so two placements of the same widget keep their
// own. The codebase's store pattern (module state + listeners + useSyncExternalStore, as
// features/getoutSince and features/popupCorner): one store per window.
//
// WHAT IT GUARANTEES
//   · A read always answers: an instance never written reads as its widget's defaults.
//   · Everything that enters is CLAMPED, whether set by a control or loaded from a stored board: the text
//     size goes through the one validator the Conditions boxes' A− / A+ uses (panelState `boxScaleValue`,
//     80–160 %, rounded to the hundredth), and a key this build does not know is dropped, never guessed at.
//   · A setting at ITS WIDGET'S default is not stored, so a placement nobody touched serialises to nothing.
//     The store does not know which widget an instance is, so the caller says: `setWidgetSettings` and
//     `hydrateWidgetSettings` take the widget's defaults (the registry entry's `defaults`); omitted, the
//     shared default.
//   · A load takes PLAIN OBJECTS only: an array, a class instance or anything else is junk and is dropped,
//     at the top and per record.
//
// NOT PERSISTED HERE. The settings belong to the board that holds the placement, so the board engine
// stores them in its file: `serializeWidgetSettings` is what it writes, `hydrateWidgetSettings` what it
// loads (and clamps). Matching an instance to its placement — that a stored instance is still on the
// board, that two placements never share an instance name — is the board engine's job, not this store's.
// A choice a pane already keeps per box by itself (Getting Out's sort, keyed on the
// same instance name) stays the pane's.
//
// THE TEXT SIZE carries over unchanged: the same factor, the same range and the same inline
// `--box-text-scale` on the body (features/widgets/WidgetView), so the sheet's rule for a box's text
// size sizes a widget's words exactly as it sizes a Conditions box's.
import { useSyncExternalStore } from 'react'
import { boxScaleValue } from '../panelState'

export interface WidgetSettings {
  /** The placement's text size, a factor on the app's Text size (⋯ ▸ A− / A+). */
  readonly textScale: number
}

/** What a fresh placement starts with (every widget, until one needs its own). */
export const WIDGET_DEFAULT_SETTINGS: Readonly<WidgetSettings> = Object.freeze({ textScale: 1 })

type Defaults = Readonly<WidgetSettings>

/** One instance's stored settings: only what differs from its widget's default. */
type Stored = Partial<WidgetSettings>

let byInstance = new Map<string, Stored>()
const listeners = new Set<() => void>()

function notify(): void {
  for (const l of [...listeners]) l()
}

/** A plain object (`{}` or `Object.create(null)`), never an array or a class instance. */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

/** A text size clamped as the A− / A+ menu clamps it (`boxScaleValue`, which answers null for 1), or
 *  undefined for anything that is not a positive number. */
function clampedScale(v: unknown): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return undefined
  return boxScaleValue(v) ?? 1
}

/** A stored or requested settings record, clamped: unknown keys dropped, a value at `defaults` not kept. */
export function coerceWidgetSettings(raw: unknown, defaults: Defaults = WIDGET_DEFAULT_SETTINGS): Stored {
  if (!isPlainObject(raw)) return {}
  const out: { textScale?: number } = {}
  const scale = clampedScale(raw.textScale)
  if (scale != null && scale !== defaults.textScale) out.textScale = scale
  return out
}

/** The settings of `instance`, over `defaults` (its widget's). */
export function widgetSettings(instance: string, defaults: Defaults = WIDGET_DEFAULT_SETTINGS): WidgetSettings {
  return { ...defaults, ...byInstance.get(instance) }
}

/** Change some of an instance's settings; each value is clamped, and one back at its widget's default
 *  (`defaults`) is dropped. */
export function setWidgetSettings(instance: string, patch: Partial<WidgetSettings>, defaults: Defaults = WIDGET_DEFAULT_SETTINGS): void {
  const next = coerceWidgetSettings({ ...byInstance.get(instance), ...patch }, defaults)
  const map = new Map(byInstance)
  if (Object.keys(next).length === 0) map.delete(instance)
  else map.set(instance, next)
  byInstance = map
  notify()
}

/** Forget an instance (its placement left the board). */
export function clearWidgetSettings(instance: string): void {
  if (!byInstance.has(instance)) return
  const map = new Map(byInstance)
  map.delete(instance)
  byInstance = map
  notify()
}

/** Every instance that differs from its defaults, as a board file stores them. */
export function serializeWidgetSettings(): Record<string, Stored> {
  return Object.fromEntries([...byInstance].map(([k, v]) => [k, { ...v }]))
}

/** Replace the store with a board's stored settings, every record clamped against its widget's defaults
 *  (`defaultsOf`, by instance; omitted, the shared default). Junk is dropped. */
export function hydrateWidgetSettings(raw: unknown, defaultsOf: (instance: string) => Defaults = () => WIDGET_DEFAULT_SETTINGS): void {
  const map = new Map<string, Stored>()
  if (isPlainObject(raw)) {
    for (const [instance, rec] of Object.entries(raw)) {
      const v = coerceWidgetSettings(rec, defaultsOf(instance))
      if (Object.keys(v).length > 0) map.set(instance, v)
    }
  }
  byInstance = map
  notify()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** This instance's stored record (stable between changes, for useSyncExternalStore). */
function storedOf(instance: string): Stored | undefined {
  return byInstance.get(instance)
}

/** An instance's settings, re-rendering when they change. */
export function useWidgetSettings(instance: string, defaults: Defaults = WIDGET_DEFAULT_SETTINGS): WidgetSettings {
  const stored = useSyncExternalStore(subscribe, () => storedOf(instance))
  return { ...defaults, ...stored }
}
