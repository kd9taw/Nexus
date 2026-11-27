// A PANEL'S FORM: FULL OR COMPACT — the one per-placement option of the panels a Simple board holds. The same key
// on every panel that has it:
//
//     { key: 'form', kind: 'choice', default: 'full', choices: ['full', 'compact'], portable: true }
//
// WHAT THIS MODULE GUARANTEES
//   · THE OPTION IS THE PANEL'S, NOT THE LAYOUT'S. A panel placed with `form: 'compact'` draws compact on any board,
//     in either layout; a Simple board is only a board that stores it on its panels. It reaches nothing but the
//     panel's own drawing: the transmit strip's and the dock's forms are chosen in code from the layout and the
//     frame's width (features/boards/simpleForm), and nothing here is read there.
//   · IT IS DECLARED, NEVER GUESSED. Only the panels listed in `FORM_WIDGETS` have it, and `formOf` reads a stored
//     record through the declaration: a panel that does not declare it is `full` whatever its record says, and a
//     value that is not one of the two choices is `full`.
//   · THE DEFAULT IS NEVER STORED. A factory board writes `form` only where it is `compact`, so no Full board's
//     stored record gains a byte.
//   · COMPACT ADDS NO CONTROL FULL LACKS. It folds a panel's own controls behind that panel's own one press.
//
// THE DECLARATION'S SHAPE IS THE BOARD ENGINE'S DECLARED-OPTIONS SHAPE (a `choice` option with its key, default,
// choices and `portable`, and the name a panel's ⚙ shows), so that where the engine clamps a placement's record by
// its widget's declared options this constant is listed as it stands and `formOf` becomes that clamp. Until then
// this module is the one reader, and the board gate keeps the record as the bounded plain JSON it always kept.
import { t } from '../../i18n'
import type { BoardSettings } from '../boards/boardSchema'

export type PanelForm = 'full' | 'compact'

/** A declared per-placement option of the `choice` kind, with the name a panel's ⚙ shows. */
export interface ChoiceOption {
  readonly key: string
  readonly kind: 'choice'
  readonly default: string
  readonly choices: readonly string[]
  readonly portable: boolean
  readonly label?: () => string
}

/** The form option (see the header). */
export const FORM_OPTION: ChoiceOption = Object.freeze({
  key: 'form',
  kind: 'choice',
  default: 'full',
  choices: Object.freeze(['full', 'compact']),
  portable: true,
  label: () => t('palette.option.form'),
})

/** A panel's declared options where it declares the form, for its entry in the cockpit list. */
export const FORM_OPTIONS: readonly ChoiceOption[] = Object.freeze([FORM_OPTION])

/** The panels that declare the option. (The POTA/SOTA hunt joins with its Simple screen.) */
export const FORM_WIDGETS: readonly string[] = ['radioLine', 'waterfall', 'radioScope', 'bandActivity', 'rxfreq', 'spots']

/** A stored value held to the declaration: one of its choices, else its default. Pure. */
export function clampForm(v: unknown): PanelForm {
  return v === 'compact' ? 'compact' : 'full'
}

/** The form a placement of `widget` draws in, from what its board stores for it. Pure. */
export function formOf(widget: string, settings: BoardSettings | undefined | null): PanelForm {
  if (!FORM_WIDGETS.includes(widget) || settings == null) return 'full'
  return Object.prototype.hasOwnProperty.call(settings, FORM_OPTION.key) ? clampForm(settings[FORM_OPTION.key]) : 'full'
}

/** `formOf` for a panel a cockpit builds itself, by its key on the board on screen. */
export function boardFormOf(board: { settings?: Record<string, BoardSettings> } | null | undefined, widget: string, key = widget): PanelForm {
  const own = board?.settings
  return formOf(widget, own && Object.prototype.hasOwnProperty.call(own, key) ? own[key] : undefined)
}
