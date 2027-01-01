// Radix Dialog styled with Nexus tokens — the modal/command-palette primitive
// (the P2 command palette will build on this). Accessible focus-trap + ESC for
// free. See ui/DESIGN.md.
import * as RD from '@radix-ui/react-dialog'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { STOP_CONTROL } from '../stopControl'

interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Hide the visible title but keep it for screen readers. */
  hideTitle?: boolean
  description?: string
  /** Extra class on the dialog BOX, for a dialog that needs a different width or
   * height than the 640px default. Sizing rules on it are the sanctioned raw-unit
   * exception (see the comment inside) — they must measure the real window. */
  className?: string
  /** Where the keyboard goes when the dialog closes. Radix gives it back to a Radix TRIGGER only,
   *  and these dialogs are opened by code, so without this it is left on the page itself. Call
   *  `event.preventDefault()` to take it over (ConfirmHost does). */
  onCloseAutoFocus?: (event: Event) => void
  children: ReactNode
}

const PRESS = ['pointerdown', 'mousedown', 'click', 'dblclick'] as const

/** THE SECOND CLICK OF A DOUBLE CLICK STAYS WITH THE DIALOG. The first click on a button closes it, so the second landed
 *  on what lay under that button: a switch in Settings, the waterfall, the scope that sets the dial. Each click in the
 *  dialog watches what follows it: a press at the same place, within the usual double-click time and outside the
 *  dialog, is that second click and the page never hears it; any other press ends the watch. A click without the browser's count of two (`detail`;
 *  a pointerdown carries none) goes through, so does any press on a stop control, and keys are not looked at. */
function keepSecondClick(first: ReactMouseEvent<HTMLElement>) {
  const box = first.currentTarget
  // The keyboard's own click counts 0; a click in a menu the dialog opened is not in its box.
  if (first.detail < 1 || !box.contains(first.target as Node)) return
  const { clientX, clientY, timeStamp } = first.nativeEvent
  let second = false
  const watch = (e: MouseEvent) => {
    if (e.type === 'pointerdown') {
      const slop = (e as PointerEvent).pointerType === 'touch' ? 20 : 4
      const near = Math.abs(e.clientX - clientX) <= slop && Math.abs(e.clientY - clientY) <= slop
      const on = e.target as Element
      second = near && e.timeStamp - timeStamp < 500 && !box.contains(on) && !on.closest(STOP_CONTROL)
      if (!second) for (const type of PRESS) window.removeEventListener(type, watch, true)
    }
    if (!second || (e.type !== 'pointerdown' && e.detail < 2)) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  for (const type of PRESS) window.addEventListener(type, watch, true)
}

export function Dialog({
  open,
  onOpenChange,
  title,
  hideTitle,
  description,
  className,
  onCloseAutoFocus,
  children,
}: DialogProps) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className="ui-dialog-overlay" />
        <RD.Content
          className={className ? `ui-dialog ${className}` : 'ui-dialog'}
          onCloseAutoFocus={onCloseAutoFocus}
          onClickCapture={keepSecondClick}
        >
          {/* The portal lands on document.body — OUTSIDE `.app`'s zoom:var(--ui-zoom) —
              so dialog content rendered at 1/zoom of the app (1.54x too large at
              auto-65; 0.57x at pinned 175, inverting the accessibility setting).
              Re-apply the zoom on this inner wrapper ONLY: the .ui-dialog box itself
              must stay unzoomed so its top/max-height/width rules keep resolving in
              real viewport units (raw vh/vw is correct there for the same reason it
              is wrong inside .app). Title/description sit inside so they scale too. */}
          <div style={{ zoom: 'var(--ui-zoom, 1)' }}>
            <RD.Title className={hideTitle ? 'sr-only' : 'ui-dialog-title'}>{title}</RD.Title>
            {description && <RD.Description className="ui-dialog-desc">{description}</RD.Description>}
            {children}
          </div>
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  )
}
