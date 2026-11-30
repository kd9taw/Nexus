// THE LAYOUT — Full or Simple: how much of Nexus is on screen. One stored word per computer, one attribute on
// <html> (`data-layout`), and the few records each layout keeps for itself.
//
//   Full     everything, as designed for a desk monitor.
//   Simple   less on screen at full size, for a laptop or a simple job. Nothing is removed from the product: what
//            Simple does not draw is one named press or one ⊞ Panels tick away.
//
// (The word is "layout", never "profile": features/profiles owns that one for the feature sets.)
//
// WHAT THIS MODULE GUARANTEES
//   · SWITCHING WRITES ONE KEY AND NOTHING ELSE (`nexus-layout`). Each layout reads and writes its OWN copy of
//     the records below, so nothing of Full's is written while Simple is on, and switching back shows Full
//     exactly as it was left (WSJT-X's rule for its views: each remembers its own arrangement).
//       the board each place shows   features/boards/boardStore (`BOARD_PLACES_KEY`)
//       the UI scale choice          useScale (`nexus-ui-scale-mode`)
//       the Logbook's columns        features/logColumns (Simple's are kept on this computer)
//     Full's copy is the key as it always was, byte for byte (`layoutKey`), so an install that never switches
//     reads and writes exactly what it did before there were layouts. The board LIBRARY, every setting, the
//     feature switches, the Look and the theme are shared by both.
//   · IT IS PER COMPUTER, like density and the UI scale: a fact about this screen, not about the station. Every
//     window of the computer follows it (the browser's `storage` event), and it is not in the backup.
//   · THE SWITCH IS REFUSED ON THE AIR AND UNDER A CONTEST'S LOCK (`switchLayout`), with the reason, exactly as a
//     switch of boards is (features/widgets/boardLocks): a layout shows other boards, and the board under a
//     transmission never changes. The lock is read when the control is pressed, never when it was drawn. A switch
//     made in ANOTHER window is followed only once this window's own lock is clear (`onStorage`).
//   · NOTHING HERE DRAWS, KEYS OR NAMES A TRANSMIT CONTROL. The transmit strip and the dock are the frame's, from
//     code, in both layouts.
//   · NO SIZE IS STORED IN THE KEY. Which layout a NEW install is offered is worked out from the screen it is
//     opened on (`suggestedLayout`); an existing install is never switched by an update.
//
// index.html's preseed carries the first-paint copy of `readLayout` and of `layoutKey` (index-preseed.test.ts).
import { useSyncExternalStore } from 'react'
import { anyBoardLock, subscribePlaceLocks, type BoardLock } from './widgets/boardLocks'

export type Layout = 'full' | 'simple'
export const LAYOUTS: readonly Layout[] = ['full', 'simple']

/** The one key a switch writes. Absent, or anything but `simple`, is Full. */
export const LAYOUT_KEY = 'nexus-layout'
/** Set once the small-screen offer has been made on this computer (`useLayoutOffer`). */
export const LAYOUT_OFFERED_KEY = 'nexus-layout-offered'

/** The working area under which a NEW install is offered Simple: every laptop screen below 1920×1080, and
 *  1920×1080 at 125 % Windows scaling. */
export const SMALL_SCREEN = { w: 1600, h: 900 } as const

function readLayout(): Layout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'simple' ? 'simple' : 'full'
  } catch {
    return 'full'
  }
}

let layout: Layout | null = null
const listeners = new Set<() => void>()

function paint(l: Layout): void {
  try {
    document.documentElement.setAttribute('data-layout', l)
  } catch {
    /* no document: nothing to paint */
  }
}

/** The layout now. */
export function currentLayout(): Layout {
  if (layout == null) {
    layout = readLayout()
    paint(layout)
  }
  return layout
}

function adopt(next: Layout): void {
  if (next === currentLayout()) return
  layout = next
  paint(next)
  for (const l of [...listeners]) l()
}

/** Stops waiting for this window's lock to lift, while a follow is held back (see `onStorage`). */
let heldFollow: (() => void) | null = null

/** Another window of this computer switched: follow it, BUT NEVER UNDER A TRANSMISSION OR A CONTEST'S LOCK IN THIS
 *  WINDOW. The other window read its own lock when it was pressed; this one may be on the air on its own screen (a
 *  pop-out, a second window on another radio's screen), and a layout shows other boards. So a follow that arrives
 *  while this window is locked is held, and lands when the lock lifts, as whatever the stored word is THEN (a switch
 *  taken back meanwhile changes nothing here). */
function onStorage(e: StorageEvent): void {
  if (e.key !== null && e.key !== LAYOUT_KEY) return
  if (!layoutLock()) {
    adopt(readLayout())
    return
  }
  if (heldFollow) return
  heldFollow = subscribePlaceLocks(() => {
    if (layoutLock()) return
    heldFollow?.()
    heldFollow = null
    adopt(readLayout())
  })
}

/** Told when the layout changes (a per-layout record reads its own copy again). */
export function subscribeLayout(l: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage)
  listeners.add(l)
  return () => {
    listeners.delete(l)
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
  }
}

/** The layout, in a component. */
export function useLayout(): Layout {
  return useSyncExternalStore(subscribeLayout, currentLayout, () => 'full' as const)
}

/** Set the layout: the one key, the attribute, and every reader told. Nothing else is written (see the header).
 *  The callers that an operator presses go through `switchLayout`, which reads the lock first. */
export function setLayout(next: Layout): void {
  try {
    localStorage.setItem(LAYOUT_KEY, next)
  } catch {
    /* storage blocked: the layout still changes for this run */
  }
  adopt(next)
}

/** Why the layout cannot be switched now (on the air, a running contest's lock), or null. */
export function layoutLock(): BoardLock {
  return anyBoardLock()
}

/** Switch the layout as the operator asked, unless a transmission is on the air or a contest holds the boards:
 *  then nothing changes and the reason is handed back for the one line that says so. */
export function switchLayout(next: Layout): { ok: true } | { ok: false; lock: Exclude<BoardLock, null> } {
  const lock = layoutLock()
  if (lock) return { ok: false, lock }
  setLayout(next)
  return { ok: true }
}

/** A per-layout record's storage key: Full's is the key as it always was; Simple's is its own. The suffix is a
 *  hyphen, never a dot: a dot is the window scope's separator (features/windowScope `surfaceKey`). */
export function layoutKey(key: string, l: Layout = currentLayout()): string {
  return l === 'simple' ? `${key}-simple` : key
}

/** The layout a new install is offered on a screen with this working area (CSS px): Simple where it is under
 *  `SMALL_SCREEN` in either direction, else Full. Unknown sizes are Full. */
export function suggestedLayout(availW: number, availH: number): Layout {
  if (!Number.isFinite(availW) || !Number.isFinite(availH) || availW <= 0 || availH <= 0) return 'full'
  return availW < SMALL_SCREEN.w || availH < SMALL_SCREEN.h ? 'simple' : 'full'
}

/** This screen's working area, as the browser reports it. */
export function screenWorkArea(): { w: number; h: number } {
  try {
    return { w: window.screen.availWidth, h: window.screen.availHeight }
  } catch {
    return { w: 0, h: 0 }
  }
}

/** Tests: forget what is in memory, so the next read is the disk's. */
export function __resetLayoutForTests(): void {
  layout = null
  heldFollow?.()
  heldFollow = null
  try {
    document.documentElement.removeAttribute('data-layout')
  } catch {
    /* no document */
  }
  for (const l of [...listeners]) l()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(__resetLayoutForTests)
