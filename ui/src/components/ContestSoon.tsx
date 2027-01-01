// THE QUIET LINE FOR A CONTEST THIS WEEK, AND THE ASK IT MAKES — "<contest> this weekend: it starts … Set up…",
// where contests are shown. This module is the PANEL's half: the Contests panel (a shared panel that may stand on
// any board) draws the line from here.
//
// WHAT IT GUARANTEES
//   · A PANEL NEVER HOLDS THE CONTEST SETUP. The setup (components/ContestSetupWizard) writes the station's
//     settings and enters a contest, so it is the window's own, not a panel's: this module does not import it,
//     and nothing a panel can reach does (features/widgets/txSeam.test.ts walks the imports). The line's button
//     only ASKS for the setup, and the window's host (`ContestSetupHost`, mounted by the app's frame) opens it.
//   · NO HOST, NO BUTTON. Where no window host is mounted the line is words alone: never a button that does
//     nothing.
//   · A screen that owns the setup itself (the Contest screen) passes `onSetUp` and opens its own.
//
// The codebase's store pattern (module state + listeners + useSyncExternalStore): one per window.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { t } from '../i18n'
import { zonePair } from '../features/zoneTime'
import { contestWindows, getSnapshot, type ContestWindow, type CustomContestDef } from '../api'
import { contestName } from '../fdEvent'
import { contestEntries } from '../features/contestTable'

const DAY = 86_400
/** How far ahead a contest counts as "this week": first in the pick list, and the quiet line. */
export const SOON_SECS = 7 * DAY
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A contest time: the UTC date as a contest calendar writes it (a token, never translated), then
 *  the time in UTC and local — "Oct 25 14:00 UTC · 09:00 local". */
export function contestStamp(unix: number): string {
  const d = new Date(unix * 1000)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${zonePair(unix)}`
}

/** The contest this week, for the quiet line: the soonest one on the picker that STARTS within seven
 *  days of `now` — not one already running, nor one further off. Null when there is none. */
export function contestSoon(windows: readonly ContestWindow[], now: number): ContestWindow | null {
  const offered = new Set(contestEntries().filter((c) => !c.needsBuild).map((c) => c.id))
  const soon = windows
    .filter((w) => offered.has(w.id) && w.startUnix > now && w.startUnix - now <= SOON_SECS)
    .sort((a, b) => a.startUnix - b.startUnix)
  return soon[0] ?? null
}

// ── the ask ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** The contest whose setup was asked for (its id), or null. */
let asked: string | null = null
/** What "Build your own…" was asked to start from (the Calendar screen), or null. */
let askedBuild: CustomContestDef | null = null
/** Window hosts mounted now: with none, nothing would answer an ask. */
let hosts = 0
const listeners = new Set<() => void>()
const tell = () => {
  for (const l of [...listeners]) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** Ask the window to open the contest setup on a contest. Opens nothing by itself. */
export function askContestSetup(event: string): void {
  asked = event
  tell()
}

/** Ask the window to open the contest builder on `def`. Opens and saves nothing by itself. */
export function askContestBuild(def: CustomContestDef): void {
  askedBuild = def
  tell()
}

/** The host's side: the contest asked for (null: none), the way to end the ask, and what the builder was asked
 *  for with. Mounting it is what makes the line's button appear. */
export function useContestSetupAsk(): [event: string | null, done: () => void, build: CustomContestDef | null] {
  useEffect(() => {
    hosts++
    tell()
    return () => {
      hosts--
      // The last host gone: an ask nobody can answer is dropped, not kept for a later window.
      if (hosts === 0) asked = askedBuild = null
      tell()
    }
  }, [])
  const event = useSyncExternalStore(subscribe, () => asked, () => null)
  const build = useSyncExternalStore(subscribe, () => askedBuild, () => null)
  return [
    event,
    () => {
      asked = askedBuild = null
      tell()
    },
    build,
  ]
}

function useHosted(): boolean {
  return useSyncExternalStore(subscribe, () => hosts > 0, () => false)
}

/** Tests: no ask, no host. */
export function __resetContestSetupAskForTests(): void {
  asked = askedBuild = null
  hosts = 0
  tell()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(__resetContestSetupAskForTests)

/** ⭐ THE QUIET LINE: "<contest> this weekend — Set up…", when a contest on the picker starts within
 *  seven days and none is running. No pop-up: it is a line where contests are shown, and its button
 *  asks for the setup (`onSetUp` where the screen opens its own, else the window's host). */
export function ContestSoonLine({ onSetUp }: { onSetUp?: (event: string) => void }) {
  const [soon, setSoon] = useState<ContestWindow | null>(null)
  const hosted = useHosted()
  useEffect(() => {
    let live = true
    // A passive line: whatever the station cannot answer (an older one, a host that lends no bridge),
    // the screen it sits on goes on without it.
    try {
      Promise.all([contestWindows(), getSnapshot().catch(() => null)])
        .then(([w, s]) => live && setSoon(s?.fieldDay || !Array.isArray(w) ? null : contestSoon(w, Date.now() / 1000)))
        .catch(() => {})
    } catch {
      // no line
    }
    return () => {
      live = false
    }
  }, [])
  if (!soon) return null
  const open = onSetUp ?? (hosted ? askContestSetup : null)
  return (
    <p className="contest-soon" role="status">
      {t('contestSetup.soon', { contest: contestName(soon.id), when: contestStamp(soon.startUnix) })}
      {open && (
        <>
          {' '}
          <button type="button" className="settings-linkbtn" onClick={() => open(soon.id)}>
            {t('contestSetup.soon.action')}
          </button>
        </>
      )}
    </p>
  )
}
