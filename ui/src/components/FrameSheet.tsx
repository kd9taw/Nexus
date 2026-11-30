// THE SIMPLE LAYOUT'S SHEETS — the button that opens one, and the three boxes one can be (features/boards/frameSheets
// says which is open; this draws them).
//
//   SheetButton     the toggle: `aria-expanded`, `aria-controls`. It opens and closes its sheet and does nothing else.
//   AnchoredSheet   a child of the transmit strip (edge `top`: it hangs under the strip) or of the dock (edge
//                   `bottom`: it stands on the dock), out of the flow, over the canvas.
//   CanvasDrawer    a box inside the frame's canvas, at its top, drawn through a portal from a panel in the head.
//   PanelSheet      a panel's own tools, over the top of that panel's own box.
//
// WHAT THIS MODULE GUARANTEES
//   · OPENING MOVES NOTHING. Every sheet is out of the flow: no box of the head, the strip, the canvas or the dock
//     changes size or place when one opens or closes.
//   · A SHEET IS AN OVERLAY TO THE STOP LAYER: a non-modal `role="dialog"` with a name. A stop control that one ever
//     did cover would get its mirror (components/StopLayer), and one click on it would halt.
//   · AN ANCHORED SHEET NEVER COVERS THE STRIP OR THE DOCK: it is capped at the measured room between them
//     (features/boards/useSheetRoom), and with no measurement it has no height. A canvas drawer and a panel's sheet
//     are inside the canvas or the head, which are stacking contexts under both.
//   · ESC IS NOT READ HERE. Esc halts (useEscStop, on the window, first); it closes no sheet. A sheet closes on its
//     button or on a press outside it.
//   · FOCUS DOES NOT MOVE ON OPEN; ON CLOSE IT RETURNS TO THE BUTTON, without scrolling, where the keyboard was
//     inside the sheet (a control that is about to be unmounted).
//   · A CANVAS DRAWER HOLDS ONLY PANELS THAT TRANSMIT NOTHING. Its content is the caller's; FrameSheet.test renders
//     every drawer the app draws and finds no stop marker, no transmit surface and no transmit command asked.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SHEET_ATTR, SHEET_BUTTON_ATTR, useFrameSheets, type FrameSheetId } from '../features/boards/frameSheets'
import { useSheetRoom } from '../features/boards/useSheetRoom'
import './frameSheet.css'

/** A sheet's DOM id, shared by its button's `aria-controls`. One sheet of a kind per frame, and the frame on screen
 *  is one, so the kind names it; `scope` is per panel and takes its panel's own id. */
export function useSheetDomId(): string {
  return `frame-sheet-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
}

interface ButtonProps {
  sheet: FrameSheetId
  /** The sheet's DOM id (`useSheetDomId`), for `aria-controls`. */
  controls: string
  className?: string
  title?: string
  'aria-label'?: string
  children: ReactNode
}

/** The toggle of a sheet. It fires nothing but the toggle. */
export function SheetButton({ sheet, controls, className, title, children, ...rest }: ButtonProps) {
  const sheets = useFrameSheets()
  const open = sheets.open === sheet
  const ref = useRef<HTMLButtonElement>(null)
  // On close the keyboard returns here, if it was in the sheet (its control is gone) or nowhere.
  const wasOpen = useRef(open)
  useLayoutEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement
      if (active == null || active === document.body || !active.isConnected) ref.current?.focus({ preventScroll: true })
    }
    wasOpen.current = open
  }, [open])
  return (
    <button
      ref={ref}
      type="button"
      className={`sheet-btn${className ? ` ${className}` : ''}`}
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      title={title}
      aria-label={rest['aria-label']}
      {...{ [SHEET_BUTTON_ATTR]: sheet }}
      onClick={() => sheets.toggle(sheet)}
    >
      {children}
    </button>
  )
}

/** Close `sheet` when the component that owns it goes away (a layout switch, a narrower frame): a sheet nothing
 *  draws must not be the one "open". */
export function useSheetOwner(sheet: FrameSheetId) {
  const { close } = useFrameSheets()
  useEffect(() => () => close(sheet), [close, sheet])
}

/** Returns the keyboard to the sheet's button as the sheet's box is unmounted with the focus inside it. */
function useFocusBack(ref: React.RefObject<HTMLElement | null>, sheet: FrameSheetId) {
  useLayoutEffect(() => {
    const el = ref.current
    return () => {
      if (el && el.contains(document.activeElement)) {
        const frame = el.closest('main') ?? document
        frame.querySelector<HTMLElement>(`[${SHEET_BUTTON_ATTR}="${sheet}"]`)?.focus({ preventScroll: true })
      }
    }
  }, [ref, sheet])
}

/** A sheet anchored to its parent's edge (see the header). Rendered only while open: the caller says when. */
export function AnchoredSheet({ sheet, id, edge, label, className, children }: { sheet: FrameSheetId; id: string; edge: 'top' | 'bottom'; label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useSheetRoom(ref, true)
  useFocusBack(ref, sheet)
  return (
    <div ref={ref} id={id} className={`frame-sheet ${edge === 'top' ? 'frame-sheet-top' : 'frame-sheet-bottom'} sheet-face${className ? ` ${className}` : ''}`} role="dialog" aria-label={label} {...{ [SHEET_ATTR]: sheet }}>
      {children}
    </div>
  )
}

/** A drawer at the top of the frame's canvas, drawn from wherever its button stands (the head). Rendered only
 *  while open, as a child of the canvas itself: out of the flow there (cockpit-panes.css `.frame-drawer`), inside the
 *  canvas's own box and stacking context, so it moves no cell and can never cover the transmit strip or the dock.
 *  With no frame or no canvas it draws nothing. */
export function CanvasDrawer({ sheet = 'radio', id, label, className, children }: { sheet?: FrameSheetId; id: string; label: string; className?: string; children: ReactNode }) {
  const { frame } = useFrameSheets()
  const [canvas, setCanvas] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    setCanvas(frame.current?.querySelector<HTMLElement>(':scope > .board-canvas') ?? null)
  }, [frame])
  const ref = useRef<HTMLDivElement>(null)
  useFocusBack(ref, sheet)
  if (!canvas) return null
  return createPortal(
    <div ref={ref} id={id} className={`frame-drawer sheet-face${className ? ` ${className}` : ''}`} role="dialog" aria-label={label} {...{ [SHEET_ATTR]: sheet }}>
      {children}
    </div>,
    canvas,
  )
}

/** A panel's own tools over the top of its own box (the waterfall's and the scope's ⚙). The panel's box is the
 *  containing block (`.board-widget`), so the sheet never leaves it. */
export function PanelSheet({ sheet = 'scope', id, label, className, children }: { sheet?: FrameSheetId; id: string; label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusBack(ref, sheet)
  return (
    <div ref={ref} id={id} className={`panel-sheet sheet-face${className ? ` ${className}` : ''}`} role="dialog" aria-label={label} {...{ [SHEET_ATTR]: sheet }}>
      {children}
    </div>
  )
}

/** The face of a compact panel's tools button: a gear, named by its label. */
const TOOLS_FACE = '⚙'

function CompactTools({ label, title, hostRef, children }: { label: string; title: string; hostRef?: (el: HTMLDivElement | null) => void; children: ReactNode }) {
  const sheets = useFrameSheets()
  const id = useSheetDomId()
  useSheetOwner('scope')
  const open = sheets.open === 'scope'
  return (
    <>
      {/* Kept mounted and `hidden` while closed: a host may portal its own toolbar into it (`hostRef`). */}
      <div id={id} className={open ? 'panel-sheet sheet-face panel-tools' : 'panel-sheet panel-sheet-closed'} role="dialog" aria-label={label} hidden={!open} {...{ [SHEET_ATTR]: 'scope' }}>
        {children}
        {hostRef && <div className="panel-tools-host" ref={hostRef} />}
      </div>
      <SheetButton sheet="scope" controls={id} className="panel-tools-btn" aria-label={label} title={title}>
        {TOOLS_FACE}
      </SheetButton>
    </>
  )
}

/** A PANEL'S TOOL ROWS, IN PLACE OR BEHIND ITS ⚙. Not compact: the rows exactly as they are (no box is added).
 *  Compact (the placement's form): the same rows as the sheet a ⚙ at the picture's corner opens over the top of the
 *  panel's own box, with a place a host may portal its own toolbar into (`hostRef`). The panel must be a containing
 *  block; every control is the one the full form draws. */
export function PanelTools({ compact, label, title, hostRef, children }: { compact: boolean; label: string; title: string; hostRef?: (el: HTMLDivElement | null) => void; children: ReactNode }) {
  return compact ? (
    <CompactTools label={label} title={title} hostRef={hostRef}>
      {children}
    </CompactTools>
  ) : (
    <>{children}</>
  )
}
