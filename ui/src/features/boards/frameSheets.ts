// WHICH SHEET IS OPEN IN A FRAME — the Simple layout's folded controls open in one of four sheets, and a frame
// shows at most one of them at a time.
//
//   radio   ⋯ Radio: a drawer at the top of the canvas (the head panes not on the board)
//   scope   ⚙ on the waterfall or the scope: its tools, over the top of its own picture
//   strip   ⋯ on FT's transmit strip: under the strip, over the canvas
//   tx      Tx ▴ on FT's dock: above the dock, over the canvas
//
// WHAT THIS MODULE GUARANTEES
//   · ONE AT A TIME PER FRAME. Opening one closes the other three: the state is one value, not four.
//   · ONLY A PRESS CHANGES IT. A sheet opens on its own button; it closes on that button or on a press outside it.
//     Nothing here reads the radio, a contact, an alarm or a timer, so no sheet opens, closes or changes while the
//     station transmits unless the operator presses something. Esc is not read either: Esc halts, as everywhere.
//   · A PRESS ON A TRANSMIT SURFACE OR A STOP MIRROR IS NOT "OUTSIDE". The frame's strip and dock (where every
//     transmit control stands) and the stop layer are never the press that closes a sheet, so a press on Stop TX
//     with a sheet open halts once and the sheet stays as it was.
//   · NOTHING HERE DRAWS, KEYS OR STOPS ANYTHING, and outside a frame there is no sheet: the hook answers closed.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type RefObject } from 'react'

export type FrameSheetId = 'radio' | 'scope' | 'strip' | 'tx'
export const FRAME_SHEETS: readonly FrameSheetId[] = ['radio', 'scope', 'strip', 'tx']

export interface FrameSheets {
  /** The sheet open in this frame, or null. */
  open: FrameSheetId | null
  /** Open `id` (closing any other), or close it if it is the one open. */
  toggle: (id: FrameSheetId) => void
  /** Close `id` if it is the one open; with no id, whatever is open. */
  close: (id?: FrameSheetId) => void
  /** The frame's own element (its `<main>`): a canvas drawer finds the frame's canvas under it. */
  frame: RefObject<HTMLElement | null>
}

const noop = () => {}
const NONE: FrameSheets = Object.freeze({ open: null, toggle: noop, close: noop, frame: Object.freeze({ current: null }) })
const Ctx = createContext<FrameSheets>(NONE)

export const FrameSheetsProvider = Ctx.Provider

/** The sheets of the frame this component stands in; outside a frame, none can open. */
export function useFrameSheets(): FrameSheets {
  return useContext(Ctx)
}

/** The next state for a press on a sheet's button. Pure. */
export function toggled(open: FrameSheetId | null, id: FrameSheetId): FrameSheetId | null {
  return open === id ? null : id
}

/** What marks a sheet's own box and its button, so a press in either is never "outside". */
export const SHEET_ATTR = 'data-frame-sheet'
export const SHEET_BUTTON_ATTR = 'data-sheet-button'
/** Where a press never closes a sheet (see the header): the sheet, its button, the transmit strip, the dock, and
 *  the stop layer's mirrors. */
const NOT_OUTSIDE = `[${SHEET_ATTR}], [${SHEET_BUTTON_ATTR}], .cockpit-txstrip, .cockpit-ftstrip, .cockpit-txdock, .stop-layer`

/** Whether a press on `target` is outside every sheet (and so closes the open one). Pure over the DOM. */
export function pressIsOutside(target: EventTarget | null): boolean {
  return !(target instanceof Element) || target.closest(NOT_OUTSIDE) == null
}

/** A frame's sheet state (features/boards/BoardFrame holds one per frame). */
export function useFrameSheetsState(frame: RefObject<HTMLElement | null>): FrameSheets {
  const [open, setOpen] = useState<FrameSheetId | null>(null)
  const toggle = useCallback((id: FrameSheetId) => setOpen((cur) => toggled(cur, id)), [])
  const close = useCallback((id?: FrameSheetId) => setOpen((cur) => (id == null || cur === id ? null : cur)), [])
  // A press outside closes the open sheet. Listened for only while one is open.
  useEffect(() => {
    if (open == null) return
    const away = (e: Event) => {
      if (pressIsOutside(e.target)) setOpen(null)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])
  return useMemo(() => ({ open, toggle, close, frame }), [open, toggle, close, frame])
}
