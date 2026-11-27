// THE SATELLITES BOARD'S ONE READ OF THE PASSES — its boxes (the pass time line, the next pass, its
// frequencies) and the board's answer line share one poll of the station's satellite view and one clock.
//
// What it guarantees:
//   · ONE POLL, however many boxes are on screen: the view is asked for once a minute while anything reads
//     it, and not at all while nothing does. A box mounted later shows what the others already have.
//   · THE ★ CHOICE FOLLOWS AT ONCE: a star or the ★/All chip flipped on another satellite surface announces
//     itself (features/satChase), and a star set in the Satellites section is re-read on every poll.
//   · A PER-BIRD DETAIL (the pass's sky track, the bird's frequencies) is asked for once per bird and kept
//     five minutes, shared the same way.
//   · A failed read keeps what was shown; nothing is invented.
import { useEffect, useState } from 'react'
import type { SatDetail, SatView } from '../../types'
import { getSatDetail, getSatellites } from '../../api'
import { satChaseKeys, satFavOnly, SAT_CHASE_EVENT } from '../satChase'
import { plannedPasses, type PlannedPass } from './satPlan'

const POLL_MS = 60_000
const DETAIL_MS = 300_000

let view: SatView | null = null
let timer: number | undefined
const readers = new Set<() => void>()

function poll(): void {
  getSatellites()
    .then((s) => {
      view = s
      for (const r of readers) r()
    })
    .catch(() => {})
}

/** The station's satellite view while `on`, re-read once a minute; null until it answers. */
export function useSatView(on = true): SatView | null {
  const [, bump] = useState(0)
  useEffect(() => {
    if (!on) return
    const r = () => bump((n) => n + 1)
    readers.add(r)
    if (readers.size === 1) {
      poll()
      timer = window.setInterval(poll, POLL_MS)
    }
    return () => {
      readers.delete(r)
      if (readers.size === 0) {
        window.clearInterval(timer)
        timer = undefined
        view = null
      }
    }
  }, [on])
  return on ? view : null
}

/** The time, in whole seconds, moving every `everyMs` (0 = not at all: read once). */
export function useNowUnix(everyMs: number): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (everyMs <= 0) return
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), everyMs)
    return () => window.clearInterval(id)
  }, [everyMs])
  return everyMs > 0 ? now : Math.floor(Date.now() / 1000)
}

/** The passes the board plans with (features/conditions/satPlan), with the view they came from. */
export function useSatPlan(everyMs = 30_000, on = true): { sats: SatView | null; passes: PlannedPass[]; now: number } {
  const sats = useSatView(on)
  const now = useNowUnix(everyMs)
  const [, bump] = useState(0)
  useEffect(() => {
    const onChange = () => bump((n) => n + 1)
    window.addEventListener(SAT_CHASE_EVENT, onChange)
    return () => window.removeEventListener(SAT_CHASE_EVENT, onChange)
  }, [])
  return { sats, passes: sats ? plannedPasses(sats, now, satChaseKeys(), satFavOnly()) : [], now }
}

const details = new Map<string, { at: number; detail: SatDetail }>()

/** One bird's detail (its next pass's sky track, its frequencies); null until it answers or with no name. */
export function useSatDetail(name: string | null): SatDetail | null {
  const [, bump] = useState(0)
  useEffect(() => {
    if (!name) return
    let live = true
    const load = () => {
      const have = details.get(name)
      if (have && Date.now() - have.at < DETAIL_MS) return
      getSatDetail(name)
        .then((d) => {
          if (d) details.set(name, { at: Date.now(), detail: d })
          if (live) bump((n) => n + 1)
        })
        .catch(() => {})
    }
    load()
    const id = window.setInterval(load, POLL_MS)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [name])
  return name ? (details.get(name)?.detail ?? null) : null
}

/** Forget every kept answer (tests). */
export function forgetSatPlan(): void {
  view = null
  details.clear()
}
