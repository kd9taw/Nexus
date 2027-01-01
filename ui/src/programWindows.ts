// THE WINDOWS OF THIS NEXUS, AND OF NO OTHER — how a screen in a window of its own and the main window tell each
// other of a changed list (features/durableStore "Another Nexus beside this one").
//
// An event of the shell goes to the windows of the program that raised it. A window for another radio is a program of
// its own and never hears it, where the browser's `storage` event does reach it. Only this one event can be raised
// through what is handed over here. Where it cannot be heard, nothing is taken over from any window.
import { isTauri } from './api'
import { setProgramWindows, type ListChange } from './features/durableStore'

const LIST_EVENT = 'nexus-list-changed'

/** Called by the app's entry before anything awaits, so no list is taken from elsewhere first. */
export function linkProgramWindows(): void {
  if (!isTauri()) return
  setProgramWindows({
    tell: (change) => void window.__TAURI__?.event?.emit?.(LIST_EVENT, change)?.catch(() => {}),
    hear: async (told) => {
      try {
        await window.__TAURI__?.event?.listen?.<ListChange>(LIST_EVENT, ({ payload }) => told(payload))
      } catch {
        // Each window then keeps its own copy until its next save reads the file.
      }
    },
  })
}
