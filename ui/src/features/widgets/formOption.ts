// A PANEL'S FORM: FULL OR COMPACT — reading the one per-placement option of the panels a Simple board holds. The
// option is DECLARED in features/widgets/palette (`FORM_OPTION`, on the panels of `FORM_WIDGETS`), the way every
// per-placement option is; the board engine clamps what a board stores by that declaration wherever a board is read
// (features/boards/boardSchema `clampOptions`), and a panel's ⚙ in edit mode offers it, generated.
//
// WHAT THIS MODULE GUARANTEES
//   · THE OPTION IS THE PANEL'S, NOT THE LAYOUT'S. A panel placed with `form: 'compact'` draws compact on any board,
//     in either layout; a Simple board is only a board that stores it on its panels. It reaches nothing but the
//     panel's own drawing: the transmit strip's and the dock's forms are chosen in code from the layout and the
//     frame's width (features/boards/simpleForm), and nothing here is read there.
//   · IT IS READ THROUGH THE DECLARATION, NEVER GUESSED: `formOf` holds a stored record to the widget's declared
//     options again (a renderer may be handed a board that did not come through the gate), so a panel that does not
//     declare the option is `full` whatever its record says, and a value that is not one of the two choices is `full`.
//   · THE DEFAULT IS NEVER STORED. The gate drops a value at its default, and a factory board writes `form` only
//     where it is `compact`, so no Full board's stored record gains a byte.
//   · COMPACT ADDS NO CONTROL FULL LACKS. It folds a panel's own controls behind that panel's own one press.
import { clampOptions, type BoardSettings } from '../boards/boardSchema'
import { FORM_OPTION, FORM_WIDGETS } from './palette'

export type PanelForm = 'full' | 'compact'

/** A stored value held to the declaration: one of its choices, else its default. Pure. */
export function clampForm(v: unknown): PanelForm {
  return clampOptions({ [FORM_OPTION.key]: v }, [FORM_OPTION])[FORM_OPTION.key] === 'compact' ? 'compact' : 'full'
}

/** The form a placement of `widget` draws in, from what its board stores for it. Pure. */
export function formOf(widget: string, settings: BoardSettings | undefined | null): PanelForm {
  if (!FORM_WIDGETS.includes(widget) || settings == null) return 'full'
  return clampForm(Object.prototype.hasOwnProperty.call(settings, FORM_OPTION.key) ? settings[FORM_OPTION.key] : undefined)
}

/** `formOf` for a panel a cockpit builds itself, by its key on the board on screen. */
export function boardFormOf(board: { settings?: Record<string, BoardSettings> } | null | undefined, widget: string, key = widget): PanelForm {
  const own = board?.settings
  return formOf(widget, own && Object.prototype.hasOwnProperty.call(own, key) ? own[key] : undefined)
}
