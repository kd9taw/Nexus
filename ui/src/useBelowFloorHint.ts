// The one-line hint for a window under the floor.
//
// With Shrink to fit on, the layout's density and no-clip promises hold from an effective working area
// of 1366×768 up (useScale.ts `COMFORT_FLOOR`): Nexus's own scale never takes the main window below that
// (`scaleCeiling`), and Auto shrinks the UI to give a small window that room — but a window that is
// itself too small even at the smallest scale (a laptop screen under heavy OS display scaling, 1366×768
// at 175 % is a 780×438 window) is best effort: Stop TX stays drawn and reachable, the rest may crowd.
//
// With Shrink to fit off (the default), Auto holds 100 % in a window 1280 CSS px wide or more and lays
// it out for its own size (useScale.ts `MAIN_AUTO_FLOOR`): such a window is what the laptop has (1920×1080
// at 150 % maximises to about 1280×670), so the hint never speaks there. Below 1280 wide Auto shrinks
// as before, and the hint speaks only when even that leaves less than the 1280×720 the layouts are
// designed for (`DESIGN_FLOOR`).
//
// Either way it is said at most once per screen and scaling (`SEEN_KEY` remembers which), the first time
// the main window lands there; a different monitor or scaling may say it again.
//
// Desktop app only: in a browser (Remote) the window is often a phone, whose own layout is the
// design there, and the "display scaling" would be the browser's zoom. And only on a scaled display
// (devicePixelRatio above 1): with none there is no scaling to lower — a maximised 1366×768 laptop
// pinned at 100 % is 1366×689, and the advice would be wrong there.
import { useEffect, useRef } from 'react'
import { t } from './i18n'
import { pushToast } from './toast'
import { COMFORT_FLOOR, MAIN_HOLD_WIDTH, type Natural } from './useScale'
import { surfaceId } from './features/windowScope'

/** The smallest window the layouts are designed for, in effective CSS px. */
export const DESIGN_FLOOR: Natural = { w: 1280, h: 720 }

// SHARED: the screen and scaling the hint was last said for (`screenTag`).
const SEEN_KEY = 'nexus-below-floor-seen'

/** Whether `innerW × innerH` at UI scale `scalePct` leaves the layout less than the floor. Pure. */
export function belowComfortFloor(
  innerW: number,
  innerH: number,
  scalePct: number,
  floor: Natural = COMFORT_FLOOR,
): boolean {
  const z = scalePct / 100
  return innerW / z < floor.w - 0.5 || innerH / z < floor.h - 0.5
}

/** This screen and its scaling, as the hint remembers them. */
function screenTag(): string {
  return `${window.screen?.width ?? 0}x${window.screen?.height ?? 0}@${window.devicePixelRatio}`
}

function seenHere(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === screenTag()
  } catch {
    return false
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, screenTag())
  } catch {
    /* storage blocked: the per-launch guard still holds */
  }
}

/** Raise the hint once per screen and scaling when the main window's effective area falls under the
 *  floor: with Shrink to fit off, the design floor and only under 1280 wide; with it on, the comfort floor. */
export function useBelowFloorHint(scalePct: number, shrink = false): void {
  const shown = useRef(false)
  useEffect(() => {
    if (shown.current || surfaceId() !== 'main' || window.__TAURI_INTERNALS__ === undefined) return
    const check = () => {
      if (shown.current || !(window.devicePixelRatio > 1)) return
      if (!shrink && window.innerWidth >= MAIN_HOLD_WIDTH) return
      const floor = shrink ? COMFORT_FLOOR : DESIGN_FLOOR
      if (!belowComfortFloor(window.innerWidth, window.innerHeight, scalePct, floor)) return
      shown.current = true
      if (seenHere()) return
      markSeen()
      pushToast(t('settings.workspace.scale.belowFloor'), 'info')
    }
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [scalePct, shrink])
}
