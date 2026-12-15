// THE RECEIVE FILTER'S WIDTH, AS A COCKPIT SETS IT: the − and + buttons, the wheel over the number and the typed
// number (#674). Phone and CW each hold one. Every write is `setFilterWidth`, as before.
//
// ⭐ WHY A STEP REMEMBERS WHAT IT ASKED FOR. Most radios have a fixed table of widths and take the nearest one, or the
// next one up. Asked for 2000 from 2100, such a radio with nothing between 1950 and 2100 stays at 2100. The station
// shows the 2000 at once and the radio's own 2100 a few seconds later, so a button that always steps from the number
// shown asks for 2000 for ever and looks dead. So when the width is back where a step started, the next step the same
// way reaches TWICE as far as the one that failed: 1, 2, 4, then 8 steps. No table, no brand: only what was asked and
// what the radio then reported.
//
// ⛔ NOTHING IS SENT THAT NOBODY ASKED FOR. The radio's answer comes seconds after the press, so Nexus does not go on
// stepping by itself until something moves: each width sent is one press, one typed number or one turn of the wheel.
import { useEffect, useRef } from 'react'
import { setFilterWidth } from './api'
import type { AppSnapshot } from './types'
import type { PassbandLimits } from './spectrum/markers'

/** The wheel writes at most once in this long, its last width: the scope's filter edge does the same. */
export const WHEEL_FLUSH_MS = 120
/** After the station has answered, this long for its snapshot to be drawn. Until then the number shown is the old one. */
const DRAWN_MS = 250
/** A radio that does not take a width has put its own back by now: its width is read about every 3 s. */
export const TAKEN_MS = 8000

interface Asked {
  /** The width shown when this run of steps began, and the one last asked for. */
  from: number
  to: number
  dir: 1 | -1
  /** The radio and mode it was asked of. */
  of: string
  sent: boolean
  /** When the station answered the request; null until it has. */
  answeredAt: number | null
}

interface Opts {
  /** The width the station reports, null when it has none. */
  hz: number | null
  /** Where a step starts with no width reported. */
  defaultHz: number
  limits: PassbandLimits
  /** The radio and its mode: what was learned of one says nothing about another. */
  of: string
  onSnap?: (s: AppSnapshot) => void
  onError: () => void
}

export interface FilterWidth {
  /** One press of − (−1) or + (+1). */
  step: (dir: 1 | -1) => void
  /** `notches` of the wheel, up positive: the same steps, sent at most once per `WHEEL_FLUSH_MS`. */
  wheel: (notches: number) => void
  /** A typed width. */
  set: (hz: number) => void
}

export function useFilterWidth(opts: Opts): FilterWidth {
  const live = useRef(opts)
  live.current = opts
  const made = useRef<(FilterWidth & { reported: () => void; stop: () => void }) | null>(null)
  made.current ??= (() => {
    let asked: Asked | null = null
    let timer: number | null = null
    const stop = () => {
      if (timer != null) window.clearTimeout(timer)
      timer = null
    }
    const write = (hz: number, mine: Asked | null) => {
      if (mine) mine.sent = true
      void setFilterWidth(hz)
        .then((s) => {
          if (mine) mine.answeredAt = performance.now()
          if (s) live.current.onSnap?.(s)
        })
        .catch(() => {
          if (asked === mine) asked = null
          live.current.onError()
        })
    }
    /** Work out the next width and remember it. False at the end of the range. */
    const aim = (dir: 1 | -1, steps: number): boolean => {
      const { hz, defaultHz, limits, of } = live.current
      const by = steps * limits.stepHz
      const last = asked?.of === of ? asked : null
      const along = last?.dir === dir ? last : null
      const since = last?.answeredAt == null ? null : performance.now() - last.answeredAt
      let base = hz ?? defaultHz
      let from = base
      let reach = by
      if (last && (since == null || (since < DRAWN_MS && base === last.from))) {
        // The last width is not on the screen yet: go on from it.
        base = last.to
        from = along ? last.from : last.to
      } else if (along && hz === along.from) {
        // The radio put it back: reach past the gap.
        reach = Math.max(by, 2 * Math.abs(along.to - along.from))
      } else if (along && hz === along.to && since != null && since < TAKEN_MS) {
        // Shown, but the radio may still put it back, to where the run began.
        from = along.from
      }
      const next = Math.min(limits.maxHz, Math.max(limits.minHz, base + dir * reach))
      // Never let the clamp invert the direction: "wider" must not narrow a width above the range (one from another
      // mode, say).
      if (dir > 0 ? next <= base : next >= base) return false
      asked = { from, to: next, dir, of, sent: false, answeredAt: null }
      return true
    }
    const flush = () => {
      timer = null
      // Gone to another radio or mode since the wheel turned: that width is not for this one.
      if (asked && !asked.sent && asked.of === live.current.of) write(asked.to, asked)
    }
    return {
      step: (dir) => {
        if (!aim(dir, 1)) return
        stop()
        write(asked!.to, asked)
      },
      wheel: (notches) => {
        if (notches === 0 || !aim(notches > 0 ? 1 : -1, Math.abs(notches))) return
        timer ??= window.setTimeout(flush, WHEEL_FLUSH_MS)
      },
      set: (hz) => {
        stop()
        asked = null
        write(hz, null)
      },
      // A width that changes this late was changed at the radio or on the scope, not put back.
      reported: () => {
        if (asked?.answeredAt != null && performance.now() - asked.answeredAt > TAKEN_MS) asked = null
      },
      stop,
    }
  })()
  useEffect(() => made.current?.reported(), [opts.hz])
  useEffect(() => () => made.current?.stop(), [])
  return made.current
}
