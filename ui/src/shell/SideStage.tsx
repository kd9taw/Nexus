// THE SIDE STAGE — the host for a second, non-transmitting board beside the screen, on a window wide
// enough for one (the xxl tier and up).
//
// This is the host only: nothing fills it yet, so it takes no room. What it fixes now, so that
// whatever fills it later cannot get it wrong:
//   · IT EXISTS ONLY FROM xxl UP. Below that the element is not in the tree at all, so no rule and no
//     stored choice can open a stage on a window with no room for one.
//   · IT IS THE LAST CHILD OF THE SHELL'S BODY, after the screen and the dashboard rail, and never
//     inside a cockpit: a cockpit's frame (strip, canvas, dock) is the same with the stage open or shut.
//   · IT HOLDS A FREE BOARD ONLY. A free board's widgets cannot transmit, and transmit controls have
//     no id in the widget registry, so nothing placed here can key the rig or hide a stop control.
//   · EMPTY, IT IS `hidden`: zero wide, out of the tab order and the accessibility tree.
import type { ReactNode } from 'react'
import { t } from '../i18n'
import { useViewportClass, viewportAtLeast } from '../useViewport'

/** The stage's column. `children` is the board to show; with none the host is there and hidden. */
export function SideStage({ children }: { children?: ReactNode }) {
  const wide = viewportAtLeast(useViewportClass(), 'xxl')
  if (!wide) return null
  return (
    <aside className="shell-stage" aria-label={t('frame.stage.aria')} hidden={children == null}>
      {children}
    </aside>
  )
}
