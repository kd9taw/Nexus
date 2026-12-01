// THE ONE-TIME ZOOM RESET, on the first launch of the redesigned layout.
//
// The redesign gives a window 1280 px wide or more a layout made for its size at 100 % (useScale.ts
// `MAIN_AUTO_FLOOR`). A UI scale an operator chose to make the previous layout readable is still
// stored, and now draws everything too big (a tester: "Everything just seemed too big. I went back in
// and reset from 110 … to 100% and voila!"). So, once:
//
//   · WHAT IS RESET. The scale this install has stored for the main window: the pinned step
//     (Settings ▸ Appearance ▸ UI scale ▸ Manual) or, under Auto, the maximum Auto may reach. If that
//     is not 100 %, both go back to what a new install has (Auto, maximum 100 %), and a notice says so:
//     "The new layout fits your screen at 100% — your zoom was reset from 110%."
//   · KEEP GIVES IT BACK AT ONCE: the notice's "Keep 110%" restores exactly what was stored. OK, or
//     closing the notice, leaves 100 %. Either way Settings can change it afterwards as always.
//   · IT NEVER RUNS AGAIN. The done mark is stored before the scale is touched and before the notice
//     is raised, so no button, no dismissal and no crash can bring it back; and where the mark cannot
//     be stored nothing is reset at all, rather than on every launch.
//   · NEVER OVER OPERATING (the "what moved" guide's rule, shell/whatMovedRows.ts): on the air or in a
//     running contest when the station is first known, nothing happens in this launch, not the reset
//     either, since the screen must not change size under an over. The next launch asks again.
//   · NOT FOR A NEW INSTALL, AND NOT AT 100 %. An install the setup wizard has not been through has no
//     earlier layout to carry a scale from, and one at 100 % has nothing to reset: each is marked done
//     without a word, so a scale chosen later, on this layout, is never touched.
//   · THE MAIN WINDOW'S. A pop-out has no scale of its own to ask about; it follows the main window's.
//
// `useScale` owns the scale; this only calls its setters, the same ones Settings calls.
import { useEffect, useRef } from 'react'
import { t } from './i18n'
import { pushToast } from './toast'
import { surfaceId } from './features/windowScope'
import type { Scale, ScaleMode } from './useScale'

// SHARED: the reset was decided on this install (done, or never needed).
const DONE_KEY = 'nexus.shell.zoomResetDone'
// Written by the setup wizard when it is finished or skipped: an install that has it was in use
// before this launch (the "what moved" guide reads the same mark).
const USED_BEFORE_KEY = 'nexus.features.wizardSeen'

/** What a new install has: Auto, reaching 100 % at most. */
const DEFAULT_SCALE: Scale = 100

/** What to do at this launch: nothing (`skip`, already decided), mark it decided and touch nothing
 *  (`mark`), leave it for the next launch (`wait`), or reset from the stored scale `from`. Pure. */
export type ZoomResetPlan = 'skip' | 'mark' | 'wait' | { from: Scale }

export function zoomResetPlan(s: {
  done: boolean
  usedBefore: boolean
  mode: ScaleMode
  cap: Scale
  contestRunning: boolean
  onAir: boolean
}): ZoomResetPlan {
  if (s.done) return 'skip'
  if (!s.usedBefore) return 'mark'
  // A pin is the scale in use; under Auto it is the maximum Auto may reach.
  const stored = s.mode === 'auto' ? s.cap : s.mode
  if (stored === DEFAULT_SCALE) return 'mark'
  if (s.contestRunning || s.onAir) return 'wait'
  return { from: stored }
}

/** What this computer remembers. A store that cannot be read reads as done: never reset blind. */
function readState(): { done: boolean; usedBefore: boolean } {
  try {
    return { done: localStorage.getItem(DONE_KEY) === '1', usedBefore: localStorage.getItem(USED_BEFORE_KEY) === '1' }
  } catch {
    return { done: true, usedBefore: false }
  }
}

/** Store the done mark; false where it could not be stored. */
function markDone(): boolean {
  try {
    localStorage.setItem(DONE_KEY, '1')
    return localStorage.getItem(DONE_KEY) === '1'
  } catch {
    return false
  }
}

export function useZoomResetNotice(o: {
  /** The station is known (the first snapshot is in): `onAir` and `contestRunning` can be trusted. */
  ready: boolean
  contestRunning: boolean
  onAir: boolean
  /** The stored scale, and its setters (`useScale`). */
  mode: ScaleMode
  cap: Scale
  setMode: (m: ScaleMode) => void
  setCap: (c: Scale) => void
}): void {
  const { ready, contestRunning, onAir, mode, cap, setMode, setCap } = o
  // Once per launch, when the station is first known: an over that ends later in this launch does not
  // bring the reset on (the window would change size mid-session); the next launch does.
  const asked = useRef(false)
  useEffect(() => {
    if (!ready || asked.current || surfaceId() !== 'main') return
    asked.current = true
    const plan = zoomResetPlan({ ...readState(), mode, cap, contestRunning, onAir })
    if (plan === 'skip' || plan === 'wait') return
    if (!markDone() || plan === 'mark') return
    const { from } = plan
    setMode('auto')
    // The maximum is written only where it was raised: an install that never chose one keeps that
    // fact (useScale.ts `capNeverChosen`).
    if (cap !== DEFAULT_SCALE) setCap(DEFAULT_SCALE)
    pushToast(t('settings.workspace.scale.reset.notice', { from }), 'info', 0, {
      action: () => {},
      actionLabel: t('settings.workspace.scale.reset.ok'),
      secondaryAction: () => {
        setMode(mode)
        if (cap !== DEFAULT_SCALE) setCap(cap)
      },
      secondaryLabel: t('settings.workspace.scale.reset.keep', { from }),
    })
  }, [ready, contestRunning, onAir, mode, cap, setMode, setCap])
}
