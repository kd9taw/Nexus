// THE OPEN SPOTTING NETWORK'S SCORES, as the chips read them (components/OsnScoreChip.tsx).
//
// The station holds the scores (src-tauri `osn.rs`); this window asks for the ones it may show while a
// pane that can draw a chip is mounted, and not otherwise.
//
// What it guarantees:
//   · A HIDDEN SCORE IS INDISTINGUISHABLE FROM NONE. The station's answer carries only the scores the
//     server said to show, and only while "Show scores" is on: a score withheld from the operator
//     never reaches this window, so nothing here or in a chip can tell the two apart.
//   · A STALE NUMBER IS NEVER SHOWN. Each score comes with the seconds it is good for; it is dropped
//     at that moment by a timer of its own, whether or not the next answer has come.
//   · BAND- AND MODE-MATCHED ONLY. A score is for a call to that station, now, on that band in that
//     mode: `scoreFor` finds it by the station's base callsign, the band AND the mode, so a 20 m score
//     never stands beside a 40 m row, nor an FT8 score beside an FT4 row (or a row of any other mode).
//   · INFORMATION ONLY. Nothing here sorts, filters, alerts or selects: it answers a number or null.
//   · NOTHING IS ASKED OUTSIDE THE DESKTOP APP, and a failed read keeps quiet: the chips simply go.
import { useSyncExternalStore } from 'react'
import { getOsnScores, isTauri } from '../api'
import type { OsnScores } from '../types'

/** How often a window with a chip pane asks. The station asks the server once a minute. */
export const OSN_POLL_MS = 5000

export interface OsnBook {
  /** By `key(base call, band, mode)`: the score and when it goes, in this window's clock (ms). */
  scores: ReadonlyMap<string, { p: number; until: number }>
  /** The credit line of the reply the scores came in. */
  attribution: string
}

const EMPTY: OsnBook = { scores: new Map(), attribution: '' }
let book: OsnBook = EMPTY
const listeners = new Set<() => void>()
let poll: ReturnType<typeof setInterval> | null = null
let expiry: ReturnType<typeof setTimeout> | null = null

/** Shaped as an amateur callsign can be, as the shared rules judge a part: capitals and digits,
 *  ends in a letter, does not start with two digits, has a digit second, third or fourth, and has
 *  no run of six digits. */
const amateurShaped = (p: string) =>
  /^[A-Z0-9]+$/.test(p) && /[A-Z]$/.test(p) && !/^\d\d/.test(p) && /^.{1,3}\d/.test(p) && !/\d{6}/.test(p)

/** The station's base callsign, as the Open Spotting Network's shared rules make it (`base_call`),
 *  in capitals, without the `<>` of a hashed call: of the parts between `/`, the longest shaped as
 *  an amateur callsign, the later on a tie (a prefix goes before the callsign, so VE3/K1A is K1A);
 *  with no such part, the longest, the first on a tie. */
export function osnBaseCall(call: string): string {
  const parts = call.trim().replace(/^[<>]+|[<>]+$/g, '').toUpperCase().split('/')
  let best: string | null = null
  for (const p of parts) if (amateurShaped(p) && (best === null || p.length >= best.length)) best = p
  if (best !== null) return best
  best = ''
  for (const p of parts) if (p.length > best.length) best = p
  return best
}

const key = (call: string, band: string, mode: string) =>
  `${osnBaseCall(call)}|${band.trim().toLowerCase()}|${mode.trim().toUpperCase()}`

function emit(next: OsnBook) {
  book = next
  for (const l of listeners) l()
}

/** Drops what has run out, and sets the timer for the next one to go. */
function prune(now: number) {
  if (expiry) clearTimeout(expiry)
  expiry = null
  let next = Infinity
  const kept = new Map<string, { p: number; until: number }>()
  for (const [k, v] of book.scores) {
    if (v.until > now) {
      kept.set(k, v)
      next = Math.min(next, v.until)
    }
  }
  if (kept.size !== book.scores.size) emit({ scores: kept, attribution: kept.size ? book.attribution : '' })
  if (next !== Infinity) expiry = setTimeout(() => prune(Date.now()), Math.max(0, next - now))
}

/** Takes in one answer of the station's, read at `now` (ms). Exported for the tests and probes. */
export function publishOsnScores(read: OsnScores | null, now = Date.now()): void {
  const scores = new Map<string, { p: number; until: number }>()
  for (const s of read?.scores ?? []) {
    if (!(s.leftS > 0) || !Number.isFinite(s.p)) continue
    if (typeof s.mode !== 'string') continue
    scores.set(key(s.call, s.band, s.mode), { p: s.p, until: now + s.leftS * 1000 })
  }
  const attribution = scores.size || read?.attribution ? (read?.attribution ?? '') : ''
  // The same numbers as before: only their times move, so no pane re-renders for a repeat answer.
  const same =
    attribution === book.attribution &&
    scores.size === book.scores.size &&
    [...scores].every(([k, v]) => book.scores.get(k)?.p === v.p)
  if (same) for (const [k, v] of scores) (book.scores as Map<string, { p: number; until: number }>).set(k, v)
  else emit(scores.size || attribution ? { scores, attribution } : EMPTY)
  prune(now)
}

function ask() {
  getOsnScores().then(
    (read) => publishOsnScores(read),
    () => publishOsnScores(null),
  )
}

/** In the desktop app only. A host that cannot say (a test's stand-in for the data layer) is not. */
function desktop(): boolean {
  try {
    return isTauri() === true
  } catch {
    return false
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  if (listeners.size === 1 && desktop()) {
    ask()
    poll = setInterval(ask, OSN_POLL_MS)
  }
  return () => {
    listeners.delete(l)
    if (listeners.size === 0 && poll) {
      clearInterval(poll)
      poll = null
    }
  }
}

/** The scores this window may show now. Re-renders its caller when they change. */
export function useOsnScores(): OsnBook {
  return useSyncExternalStore(subscribe, () => book, () => EMPTY)
}

/** The score shown for `call` on `band` in `mode`, from 0 to 1, or null: no score and a hidden one
 *  alike. A row whose mode is not known has none. */
export function scoreFor(
  b: OsnBook,
  call: string | null | undefined,
  band: string | null | undefined,
  mode: string | null | undefined,
): number | null {
  if (!call || !band || !mode) return null
  return b.scores.get(key(call, band, mode))?.p ?? null
}

/** The credit line to show beside chips: only while there is a score to show. */
export function creditOf(b: OsnBook): string {
  return b.scores.size > 0 ? b.attribution : ''
}
