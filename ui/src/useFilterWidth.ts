// THE RECEIVE FILTER'S WIDTH, AS A COCKPIT SETS IT: the − and + buttons, the wheel over the number and the typed
// number (#674). Phone and CW each hold one. Every write is `setFilterWidth`, as before.
//
// ⭐ WHY A PRESS REMEMBERS WHAT IT ASKED FOR. Most radios have a fixed table of widths and take the nearest one, or the
// next one up. Asked for 2000 from 2100, such a radio with nothing between 1950 and 2100 stays at 2100. The station
// shows the 2000 at once and the radio's own 2100 a few seconds later, so a button that always steps from the number
// shown asks for 2000 for ever and looks dead. So when the radio has put the width back, the next press the same way
// reaches further than the one that failed: 1, 2, 4, 6, then 8 steps. It may pass over a width; typing that width
// gets it. (The 6 is for a radio with 500 and 800 in CW and nothing between: 4 steps down from 800 is not enough and 8
// passes over 500.) No table, no brand: only what was asked and what the radio then reported. A width that moved, the
// other direction, a typed width, the wheel, the scope's edge, and another radio, mode or band each start again at one
// step.
//
// ⚠️ THE OLD WIDTH ON THE SCREEN IS NOT YET AN ANSWER. The radio loop reads the mode and width, and only THEN writes
// the width that waits, so for as long as that write takes the station shows the radio's old width before it shows the
// one asked for again. Taken for an answer, it would double a press made then. So the old width counts as the radio's
// answer once it has stood for ANSWER_MS; until then a press adds one step to the last, as quick presses always have.
//
// ⛔ NOTHING IS SENT THAT NOBODY ASKED FOR. The radio's answer comes seconds after the press, so Nexus does not go on
// stepping by itself until something moves: each width sent is one press, one typed number or one turn of the wheel.
import { useEffect, useRef } from 'react'
import { setFilterWidth } from './api'
import type { AppSnapshot } from './types'
import type { PassbandLimits } from './spectrum/markers'

/** The wheel writes at most once in this long, its last width: the scope's filter edge does the same. */
export const WHEEL_FLUSH_MS = 120
/** The old width, back on the screen this long, is the radio's answer (see the header). */
export const ANSWER_MS = 1000
/** A radio that does not take a width has put its own back by now: its width is read about every 3 s. */
export const TAKEN_MS = 8000

/** How far to reach, in steps, after a reach of `n` that the radio put back. Doubling again past 8, so a radio with few
 *  widths is not stuck. */
const further = (n: number) => (n >= 4 && n < 8 ? n + 2 : 2 * n)

/** The last width asked for, and what is known of its answer. */
interface Asked {
  /** The width the radio had before this run of steps. */
  from: number
  /** The width on the screen at the last press, where that may already have been the radio's own: it can put that one
   *  back as well. `from` otherwise. */
  stood: number
  to: number
  dir: 1 | -1
  /** The wheel had a part in this run: it takes plain steps, and so does the press after it. */
  wheel: boolean
  sent: boolean
  /** When the station took the request; null until it has. */
  takenAt: number | null
  /** Since when the screen has shown `from` or `stood` again; null while it shows another width. */
  backAt: number | null
}

interface Opts {
  /** The width the station reports, null when it has none. */
  hz: number | null
  /** Where a step starts with no width reported. */
  defaultHz: number
  limits: PassbandLimits
  /** The radio, its mode and its band: what was learned of one says nothing about another. */
  of: string
  onSnap?: (s: AppSnapshot) => void
  onError: () => void
}

export interface FilterWidth {
  /** One press of − (−1) or + (+1). */
  step: (dir: 1 | -1) => void
  /** `notches` of the wheel, up positive: one step each, sent at most once per `WHEEL_FLUSH_MS`. */
  wheel: (notches: number) => void
  /** A typed width. */
  set: (hz: number) => void
  /** The width is being set somewhere else (the scope's edge): the next press is one step. */
  forget: () => void
}

/** The screen shows a width the radio had before the one asked for. */
const isBack = (a: Asked, hz: number | null) => hz === a.from || hz === a.stood

export function useFilterWidth(opts: Opts): FilterWidth {
  const live = useRef(opts)
  live.current = opts
  const made = useRef<(FilterWidth & { reported: () => void }) | null>(null)
  made.current ??= (() => {
    let asked: Asked | null = null
    let timer: number | null = null
    const holdWheel = () => {
      if (timer != null) window.clearTimeout(timer)
      timer = null
    }
    const forget = () => {
      holdWheel()
      asked = null
    }
    const write = (hz: number, mine: Asked | null) => {
      if (mine) mine.sent = true
      void setFilterWidth(hz)
        .then((s) => {
          if (mine) {
            mine.takenAt = performance.now()
            mine.backAt = isBack(mine, live.current.hz) ? mine.takenAt : null
          }
          if (s) live.current.onSnap?.(s)
        })
        .catch(() => {
          if (asked === mine) asked = null
          live.current.onError()
        })
    }
    /** Work out the next width and remember it. False at the end of the range. */
    const aim = (dir: 1 | -1, steps: number, wheel: boolean): boolean => {
      const { hz, defaultHz, limits } = live.current
      const now = performance.now()
      const last = asked
      let base = hz ?? defaultHz
      let from = base
      let stood = base
      let reach = steps * limits.stepHz
      let wheeled = wheel
      if (last && (last.takenAt == null || (isBack(last, hz) && (last.backAt == null || now - last.backAt < ANSWER_MS)))) {
        // Not answered yet: go on from the width asked for.
        base = last.to
        from = last.from
        stood = last.stood
        wheeled ||= last.wheel
      } else if (last && isBack(last, hz)) {
        // The radio put it back: reach past the gap.
        if (!wheel && !last.wheel && last.dir === dir) reach = Math.max(reach, further(((last.to - base) * dir) / limits.stepHz) * limits.stepHz)
      } else if (last && hz === last.to && last.takenAt != null && now - last.takenAt < TAKEN_MS) {
        // On the screen, but the radio may still put it back.
        from = last.from
        wheeled ||= last.wheel
      }
      const next = Math.min(limits.maxHz, Math.max(limits.minHz, base + dir * reach))
      // Never let the clamp invert the direction: "wider" must not narrow a width above the range (one from another
      // mode, say).
      if (dir > 0 ? next <= base : next >= base) return false
      asked = { from, stood, to: next, dir, wheel: wheeled, sent: false, takenAt: null, backAt: null }
      return true
    }
    return {
      step: (dir) => {
        if (!aim(dir, 1, false)) return
        holdWheel()
        write(asked!.to, asked)
      },
      wheel: (notches) => {
        if (notches === 0 || !aim(notches > 0 ? 1 : -1, Math.abs(notches), true)) return
        timer ??= window.setTimeout(() => {
          timer = null
          if (asked && !asked.sent) write(asked.to, asked)
        }, WHEEL_FLUSH_MS)
      },
      set: (hz) => {
        forget()
        write(hz, null)
      },
      forget,
      reported: () => {
        if (asked?.takenAt == null) return
        const now = performance.now()
        // A width that changes this late was changed at the radio, not put back.
        if (now - asked.takenAt > TAKEN_MS) asked = null
        else asked.backAt = isBack(asked, live.current.hz) ? now : null
      },
    }
  })()
  useEffect(() => made.current?.reported(), [opts.hz])
  // Another radio, mode or band, or the screen gone: nothing learned carries over, and a wheel turn not sent yet is
  // not for this one.
  useEffect(() => () => made.current?.forget(), [opts.of])
  return made.current
}
