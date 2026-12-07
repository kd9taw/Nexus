import { useEffect, useRef } from 'react'
import { bandEdgeTone } from './alerts'

// A short two-note audio cue when the dial crosses the operator's TX privileges:
//   - back IN band  → a rising  "ding"  (reassuring)
//   - OUT of band   → a falling "dong"  (warning)
// Driven off `txAllowed` (the privilege gate already in the live snapshot), so it fires
// exactly when you dial across your license edge. Web Audio only — no sound files. Fires
// only on a genuine transition (never on load, never while the state is unchanged). The sound
// itself is alerts.ts's `bandEdgeTone`, so it follows the alert sound volume like every beep.
export function useBandEdgeTones(txAllowed: boolean | undefined, enabled: boolean): void {
  const prev = useRef<boolean | undefined>(undefined)

  useEffect(() => {
    if (txAllowed === undefined) return
    const was = prev.current
    prev.current = txAllowed
    // No tone on first read (was === undefined) or when nothing changed.
    if (!enabled || was === undefined || was === txAllowed) return

    bandEdgeTone(txAllowed)
  }, [txAllowed, enabled])
}
