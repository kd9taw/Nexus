// THE BAND FIGURES' NOTICES AS POP-UPS: each new opening or closing notice the station gives becomes one quiet
// pop-up in the main window. The box "Next hour by area" lists every notice whatever happens here.
//
// WHAT IT GUARANTEES
//   · NOTHING IS READ WHILE THE NOTICES ARE NOT WANTED. The station's notices are read (`osn_notices`) only while
//     this window's saved settings have the band figures in use and not held back, and the notices on; never on a
//     computer driving a station, whose own list is always empty. The station alone asks the network.
//   · A POP-UP IS QUIET: an info toast for 12 s, no beep, not prominent. It is an alert, so it follows the app's
//     pop-up setting (toast.ts `popsUpWhenOff`), and the box's own "Pop-up notices" turns it off alone.
//   · NO DUPLICATE OF NEXUS'S OWN OPENING ALERT. An OPENING notice for a band the opening detector has open now,
//     or alerted within its cooldown, gives no pop-up. A CLOSING notice has no such twin, and the detector having
//     its band open is exactly when it matters, so it always pops up (both pop-up switches still apply). The
//     detector is untouched.
//   · NOTHING OLD POPS UP. The first read of a run only notes where the station's list stands, so turning the
//     notices on, or opening the window, never replays what was already given.
//   · A notice is text: nothing here reaches tuning, transmit or the call queue.
import { pushToast } from '../toast'
import { drivesAnotherStation } from './durableStore'
import { noticeWords, osnFiguresOn, osnPopupsOn, readOsnNotices } from './osnFigures'
import type { Settings } from '../types'

/** How long a notice's pop-up stays. */
export const NOTICE_POPUP_MS = 12_000
/** How often the station's list is read while the notices are wanted: a notice comes at most every 15 minutes. */
const EVERY_MS = 30_000

/** Whether the station's notices are read: the figures in use and not held back, and the notices on. */
export function osnNoticesWanted(settings: Settings | null): boolean {
  return !drivesAnotherStation() && osnFiguresOn() && settings?.osn?.notices !== false
}

/** Whether Nexus's own opening detector has an opening on `band` now, or alerted it within `cooldownMs` (App's
 *  opening alert keeps the last alerts, keyed by the band first: `band|…`). A band it lists as open
 *  without knowing that it opened was never alerted, so it holds no notice back. */
export function openingDetectorHas(
  band: string,
  openings: readonly { band: string; openedUtc?: number | null }[],
  alerted: ReadonlyMap<string, number>,
  nowMs: number,
  cooldownMs: number,
): boolean {
  if (openings.some((o) => o.band === band && o.openedUtc !== null)) return true
  for (const [key, at] of alerted) if (key.slice(0, key.indexOf('|')) === band && nowMs - at < cooldownMs) return true
  return false
}

export interface OsnNoticeWatch {
  /** Whether the notices are wanted now (`osnNoticesWanted` over the window's latest settings). */
  wanted(): boolean
  /** Whether Nexus's own opening detector has this band open now or alerted it within its cooldown (asked for
   *  opening notices only). */
  detectorHas(band: string): boolean
}

/** Read the station's notices while they are wanted and pop up each new one. Returns the stop. */
export function watchOsnNotices(watch: OsnNoticeWatch, everyMs = EVERY_MS): () => void {
  let after: number | null = null
  let busy = false
  let live = true
  const tick = () => {
    if (!watch.wanted()) {
      after = null
      return
    }
    if (busy) return
    busy = true
    readOsnNotices(after ?? 0)
      .then((notices) => {
        if (!live || !watch.wanted()) return
        const first = after == null
        for (const n of notices) {
          after = Math.max(after ?? 0, n.id)
          if (first || !osnPopupsOn() || (n.kind === 'opening' && watch.detectorHas(n.band))) continue
          pushToast(noticeWords(n), 'info', NOTICE_POPUP_MS, { alert: true })
        }
        after ??= 0
      })
      .catch(() => {})
      .finally(() => {
        busy = false
      })
  }
  tick()
  const id = setInterval(tick, everyMs)
  return () => {
    live = false
    clearInterval(id)
  }
}
