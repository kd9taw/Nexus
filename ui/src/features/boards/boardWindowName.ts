// A BOARD'S OWN WINDOW, BY NAME — the panel name a free board's window is opened under, and back.
//
// The shell opens a torn-off window by a panel name of letters and digits only (anything else is dropped from it),
// keeps that window's place and size under the name, and puts it back on a monitor that is present when it reopens
// (its own rule, in the shell). A board's id is lower-case letters, digits, `-` and `_`, so the name is `board`
// followed by the id with those two written as capital letters, which an id never holds: `-` as `H`, `_` as `U`.
// One board, one name, one remembered place; and the name reads back to exactly one id.
//
// WHAT IT GUARANTEES
//   · ONLY A STORED BOARD'S ID MAKES A NAME, and only such a name reads back: a factory id (it has a `:`) has no
//     window, and a name that is not one of these is no board's window.
//   · THE WINDOW SHOWS A FREE BOARD. The id is looked up in the library's free home by what draws the window
//     (components/BoardWindow); a name cannot ask for a board of an operating screen, so no window made this way has a
//     transmit strip or a dock.
import { BOARD_ID } from './boardSchema'

const PREFIX = 'board'

/** The panel name of a board's own window, or null for an id that is no stored board's. */
export function boardWindowPanel(boardId: string): string | null {
  if (!BOARD_ID.test(boardId)) return null
  return PREFIX + boardId.replace(/-/g, 'H').replace(/_/g, 'U')
}

/** The board a panel name is the window of, or null where it is no board's window. */
export function boardOfWindowPanel(panel: string): string | null {
  if (!panel.startsWith(PREFIX) || !/^[a-z0-9HU]+$/.test(panel.slice(PREFIX.length))) return null
  const id = panel.slice(PREFIX.length).replace(/H/g, '-').replace(/U/g, '_')
  return BOARD_ID.test(id) ? id : null
}
