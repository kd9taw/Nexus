// A SCREEN IN A WINDOW OF ITS OWN, ASKED FOR FROM ITS BUTTON: a right-click on the screen's button in the navigation (or
// the Menu key, or Shift+F10, on it) opens its window, and the screen on show stays where it is (#574, #577).
//
//   · THE SAME WINDOW AS THE SCREEN'S OWN ⧉ Pop out, opened by the same command: one window a screen, brought forward
//     if it is open already. A screen whose Pop out does more than open the window does it here too (Spots hands its
//     filters over; the Contest screen's is App's, `contest`).
//   · NO MENU IS DRAWN. The press is the whole of it, so nothing is laid over the screen, Stop TX included.
//   · A SCREEN WITH NO WINDOW SAYS SO, by name, and a window that could not open is said: never a dead press.
//   · ONE PRESS, ONE WINDOW: the Menu key is followed by the webview's own right-click event, and a slow start draws a
//     second press; both are the same request until it has been answered. "It has none" is not said again while it is up.
//
// Nothing here tunes, keys or stops anything, and the screen on show is not left.
//
// ⚠️ Each window is named at its own `openPanelWindow('…')` call: popout-natural.test.ts and index-preseed.test.ts read
// the call sites as the list of the windows there are.
import { openPanelWindow } from '../api'
import { t } from '../i18n'
import { pushToast, subscribeToasts, withErrorToast } from '../toast'
import { handOffFilters } from '../components/SpotsPanel'
import type { View } from './registry'

const OPEN: Partial<Record<View, () => Promise<void>>> = {
  operate: () => openPanelWindow('operate'),
  connect: () => openPanelWindow('connect'),
  needed: () => openPanelWindow('needed'),
  spots: () => {
    handOffFilters()
    return openPanelWindow('spots')
  },
  dxped: () => openPanelWindow('dxped'),
  sats: () => openPanelWindow('sats'),
  logbook: () => openPanelWindow('logbook'),
  pota: () => openPanelWindow('pota'),
  memories: () => openPanelWindow('memories'),
  calendar: () => openPanelWindow('calendar'),
}

/** The screens being opened now. */
const opening = new Set<View>()

/** Whether a notice that says `message` is on the screen now. */
function isUp(message: string): boolean {
  let up = false
  subscribeToasts((toasts) => (up = toasts.some((x) => x.message === message)))()
  return up
}

/** Open `view`'s window; `screen` is its name on its button. `contest` is the Contest screen's own Pop out. */
export async function popOutScreen(view: View, screen: string, contest: () => Promise<void>): Promise<void> {
  const open = view === 'fieldDay' ? contest : OPEN[view]
  if (!open) {
    const none = t('frame.popOut.none', { screen })
    if (!isUp(none)) pushToast(none, 'info')
    return
  }
  if (opening.has(view)) return
  opening.add(view)
  try {
    await withErrorToast(open, t('frame.popOut.failed', { screen }))
  } finally {
    opening.delete(view)
  }
}
