// The one-line hint for a window under the comfort floor.
//
// The layout's density and no-clip promises hold from an effective working area of 1366×768 up
// (useScale.ts `COMFORT_FLOOR`). Nexus's own scale never takes the main window below that
// (`scaleCeiling`), and Auto shrinks the UI to give a small window that room — but a window that is
// itself too small even at the smallest scale (a laptop screen under heavy OS display scaling, 1366×768
// at 175 % is a 780×438 window) is best effort: Stop TX stays drawn and reachable, the rest may
// crowd. This says so, once per launch, the first time the main window lands there, with the one
// lever that helps: the operating system's display scaling.
//
// Desktop app only: in a browser (Remote) the window is often a phone, whose own layout is the
// design there, and the "display scaling" would be the browser's zoom. And only on a scaled display
// (devicePixelRatio above 1): with none there is no scaling to lower — a maximised 1366×768 laptop
// pinned at 100 % is 1366×689, and the advice would be wrong there.
import { useEffect, useRef } from 'react'
import { t } from './i18n'
import { pushToast } from './toast'
import { COMFORT_FLOOR } from './useScale'
import { surfaceId } from './features/windowScope'

/** Whether `innerW × innerH` at UI scale `scalePct` leaves the layout less than the floor. Pure. */
export function belowComfortFloor(innerW: number, innerH: number, scalePct: number): boolean {
  const z = scalePct / 100
  return innerW / z < COMFORT_FLOOR.w - 0.5 || innerH / z < COMFORT_FLOOR.h - 0.5
}

/** Raise the hint once per launch when the main window's effective area falls under the floor. */
export function useBelowFloorHint(scalePct: number): void {
  const shown = useRef(false)
  useEffect(() => {
    if (shown.current || surfaceId() !== 'main' || window.__TAURI_INTERNALS__ === undefined) return
    const check = () => {
      if (shown.current || !(window.devicePixelRatio > 1)) return
      if (!belowComfortFloor(window.innerWidth, window.innerHeight, scalePct)) return
      shown.current = true
      pushToast(t('settings.workspace.scale.belowFloor'), 'info')
    }
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [scalePct])
}
