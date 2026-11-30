// THE SIDE STAGE — the host for a second, non-transmitting board beside the screen: the dashboard
// (components/DashRail) beside the operating cockpit, at every window size (the operator's "one click at
// EVERY size", 2026-11-20): a narrow column below xxl, the full stage from xxl.
//
// What the host fixes, so that whatever fills it cannot get it wrong:
//   · IT IS THE LAST CHILD OF THE SHELL'S BODY, after the screen, and never inside a cockpit: a cockpit's
//     frame (strip, canvas, dock) is the same with the stage open or shut.
//   · IT IS A SLOT, NOT A BOX: it draws no box of its own (shell.css `.shell-stage`), so the column it holds
//     is the shell's flex item beside the screen and sizes itself exactly as the rail always did (its stored
//     width fitted into the window, cockpit-panes.css `.dash-rail`). It never overlays the screen.
//   · IT SAYS WHICH STAGE IT IS (`data-stage`): `narrow` below xxl, `full` from xxl, from the published
//     viewport class (never a size query). What it holds reads the same class.
//   · IT HOLDS A FREE BOARD ONLY. A free board's widgets cannot transmit, and transmit controls have
//     no id in the widget registry, so nothing placed here can key the rig or hide a stop control.
//   · EMPTY, IT IS `hidden`: zero wide, out of the tab order and the accessibility tree.
import type { ReactNode } from 'react'
import { t } from '../i18n'
import { useViewportClass, viewportAtLeast } from '../useViewport'

/** Whether this window's side stage is the full one (xxl and up) or the narrow column. */
export function useStageFull(): boolean {
  return viewportAtLeast(useViewportClass(), 'xxl')
}

/** The stage's slot. `children` is the board to show; with none the host is there and hidden. */
export function SideStage({ children }: { children?: ReactNode }) {
  const full = useStageFull()
  return (
    <aside className="shell-stage" aria-label={t('frame.stage.aria')} data-stage={full ? 'full' : 'narrow'} hidden={children == null}>
      {children}
    </aside>
  )
}
