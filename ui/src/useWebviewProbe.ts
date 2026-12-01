// The decoder readout's webview probe: is this window's JavaScript thread being starved while an
// FT decode runs? The native probes (crates/tempo-app/src/screen_probe.rs) time the window's main
// thread and the machine; this one times the page itself, which the decode list and the waterfall
// run on.
//
// Two readings, both in milliseconds, each stamped with its own moment (ms since the Unix epoch):
// how late a 100 ms timer fired, and each long task the webview reports (where it reports them).
// They are kept only around a full pass, by the slot clock (from a second before the pass starts
// until 2.5 s into the next period, which covers the pass, its hand-back and the baseline after
// it), only while the window is visible, and sent in batches every 500 ms. The backend places each
// reading in its segment of the pass by its moment, so a late batch still lands where it belongs.
// It logs only; nothing on screen changes and nothing decides anything from it.
import { useEffect } from 'react'
import { webviewProbe } from './api'
import type { Tier } from './types'

/** Each FT mode's period and its full pass's start, ms. */
const FULL_PASS: Partial<Record<Tier, { period: number; start: number }>> = {
  FT8: { period: 15_000, start: 14_400 },
  FT4: { period: 7_500, start: 6_048 },
  FT2: { period: 3_750, start: 2_600 },
}

/** How often the timer fires, and how often a batch is sent, ms. */
export const PROBE_TICK_MS = 100
export const PROBE_FLUSH_MS = 500

/** Whether `epochMs` falls in the stretch around `tier`'s full pass that the probe keeps: from a
 *  second before the pass starts to 2.5 s into the next period. Never for a mode without one. */
export function probeWindowActive(tier: Tier, epochMs: number): boolean {
  const p = FULL_PASS[tier]
  if (!p) return false
  const phase = ((epochMs % p.period) + p.period) % p.period
  return phase >= p.start - 1_000 || phase < 2_500
}

/** Run the probe while `tier` is an FT mode being decoded (`snap.decodeLoad`). */
export function useWebviewProbe(
  tier: Tier | undefined,
  send: (readings: [number, number][]) => Promise<void> = webviewProbe,
): void {
  useEffect(() => {
    if (!tier || !FULL_PASS[tier]) return
    const batch: [number, number][] = []
    // A performance-clock moment on the wall clock (the backend places readings by wall time).
    const epochOf = (perfMs: number) => Date.now() - (performance.now() - perfMs)
    const keep = (at: number, ms: number) => {
      if (document.visibilityState === 'visible' && probeWindowActive(tier, at) && batch.length < 64) {
        batch.push([at, ms])
      }
    }
    let expected = performance.now() + PROBE_TICK_MS
    const tick = setInterval(() => {
      const now = performance.now()
      keep(epochOf(now), Math.max(0, now - expected))
      expected = now + PROBE_TICK_MS
    }, PROBE_TICK_MS)
    const flush = setInterval(() => {
      if (batch.length) send(batch.splice(0)).catch(() => {})
    }, PROBE_FLUSH_MS)
    let observer: PerformanceObserver | undefined
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) keep(epochOf(e.startTime), e.duration)
      })
      observer.observe({ type: 'longtask' })
    }
    return () => {
      clearInterval(tick)
      clearInterval(flush)
      observer?.disconnect()
    }
  }, [tier, send])
}
