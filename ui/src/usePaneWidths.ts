import { useCallback } from 'react'
import { surfaceSet } from './features/windowScope'

// TEMPO'S RAIL WIDTHS, AS THEY WERE STORED. Tempo's three-pane screen had two rails beside its conversation, sized by
// dividers and kept per window; the screen stands in its board frame now (step six of the redesign) and the rails,
// their fit and their first-paint seed went with it. What is left: Settings ▸ Workspace's "Reset pane sizes" still
// forgets the widths stored for them, and the dashboard rail still measures the window with `effWidth`.

const KEY_RIGHT = 'tempo-right-rail-w'
const KEY_LEFT = 'tempo-left-rail-w'
// Which rail the operator set last.
const KEY_LAST = 'tempo-rail-last'

/** Effective (zoom-adjusted) content width in CSS px: `innerWidth / --ui-zoom`, the width the zoomed `.app` lays
 *  out in. The dashboard rail measures its window with it (features/dashRail). */
export function effWidth(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')
  const z = parseFloat(raw)
  const zoom = Number.isFinite(z) && z > 0 ? z : 1
  return window.innerWidth / zoom
}

// PER-SURFACE: a width in px, as THIS window stored it.
function storeWidth(key: string, px: number | null): void {
  surfaceSet(key, String(px))
}

/** Settings ▸ Workspace's "Reset pane sizes": the stored rail widths forgotten, and no rail set last. */
export function usePaneWidths() {
  const resetWidths = useCallback(() => {
    storeWidth(KEY_LEFT, null)
    storeWidth(KEY_RIGHT, null)
    surfaceSet(KEY_LAST, '')
  }, [])
  return { resetWidths }
}
