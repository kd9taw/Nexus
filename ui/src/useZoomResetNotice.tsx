// THE ONE-TIME ZOOM RESET, on the first launch of the redesigned layout.
//
// The redesign gives a window 1280 px wide or more a layout made for its size at 100 % (useScale.ts
// `MAIN_AUTO_FLOOR`). A UI scale an operator chose to make the previous layout readable is still
// stored, and now draws everything too big (a tester: "Everything just seemed too big. I went back in
// and reset from 110 … to 100% and voila!"). So, once:
//
//   · WHAT IS RESET: THE WHOLE UI SCALE GROUP (Settings ▸ Appearance ▸ UI scale), not one number. What
//     made the new layout "look much better" for that tester was the group as a new install has it,
//     so the four settings are judged, and reset, together: Manual with a pinned step other than
//     100 %; the maximum Auto may reach, other than 100 %; Shrink to fit, on; and the scaled-display
//     rule, off. If any one of them is so, all four go back to what a new install has (Auto, maximum
//     100 %, Shrink to fit off, scaled display Auto), and a notice (a dialog: it is a list and two
//     worded buttons, more than the pop-up column's 340 px holds) names each one that changed, in
//     plain words. A Manual pin of exactly 100 % with nothing else changed is already at 100 %: left.
//   · KEEP GIVES ALL OF IT BACK AT ONCE: the notice's "Keep my old settings" restores exactly what
//     was stored, every field. OK, or closing the notice, leaves the defaults. Either way Settings can
//     change any of it afterwards as always.
//   · IT NEVER RUNS AGAIN. The done mark is stored before the scale is touched and before the notice
//     is raised, so no button, no dismissal and no crash can bring it back; and where the mark cannot
//     be stored nothing is reset at all, rather than on every launch.
//   · NEVER OVER OPERATING (the "what moved" guide's rule, shell/whatMovedRows.ts): on the air or in a
//     running contest when the station is first known, nothing happens in this launch, not the reset
//     either, since the screen must not change size under an over. The next launch asks again.
//   · NOT FOR A NEW INSTALL, AND NOT AT THE DEFAULTS. An install the setup wizard has not been through
//     has no earlier layout to carry a scale from, and one at the defaults has nothing to reset: each is marked done
//     without a word, so a scale chosen later, on this layout, is never touched.
//   · THE MAIN WINDOW'S. A pop-out has no scale of its own to ask about; it follows the main window's.
//
// `useScale` owns the scale; this only calls its setters, the same ones Settings calls. It returns the
// notice for App to draw with its other overlays.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog } from './components/ui/Dialog'
import { t } from './i18n'
import { surfaceId } from './features/windowScope'
import type { FitRule, Scale, ScaleMode } from './useScale'

// SHARED: the reset was decided on this install (done, or never needed).
const DONE_KEY = 'nexus.shell.zoomResetDone'
// Written by the setup wizard when it is finished or skipped: an install that has it was in use
// before this launch (the "what moved" guide reads the same mark).
const USED_BEFORE_KEY = 'nexus.features.wizardSeen'

/** The UI scale group as stored: Auto or a pinned step, the maximum Auto may reach, Shrink to fit,
 *  and the scaled-display rule ('classic' is Off; undefined where the rule does not exist, a browser). */
export interface ScaleGroup {
  mode: ScaleMode
  cap: Scale
  shrink: boolean
  fitRule: FitRule | undefined
}

/** What a new install has (useScale.ts: `readMode`, `DEFAULT_CAP`, `readShrink`, `readFitRule`). */
export const FRESH_SCALE_GROUP: ScaleGroup = { mode: 'auto', cap: 100, shrink: false, fitRule: 'scaled' }

/** One setting of the group that is not a new install's, with the stored value the notice names. */
export type ScaleChange = { field: 'pin'; from: Scale } | { field: 'cap'; from: Scale } | { field: 'shrink' } | { field: 'fit' }

/** The settings of `g` that differ from a new install's, in the order Settings shows them. Pure. */
export function scaleChanges(g: ScaleGroup): ScaleChange[] {
  const out: ScaleChange[] = []
  // A pin of exactly 100 % draws what the default draws: already at 100 %, not a change by itself.
  if (g.mode !== 'auto' && g.mode !== FRESH_SCALE_GROUP.cap) out.push({ field: 'pin', from: g.mode })
  if (g.cap !== FRESH_SCALE_GROUP.cap) out.push({ field: 'cap', from: g.cap })
  if (g.shrink) out.push({ field: 'shrink' })
  if (g.fitRule === 'classic') out.push({ field: 'fit' })
  return out
}

/** What to do at this launch: nothing (`skip`, already decided), mark it decided and touch nothing
 *  (`mark`), leave it for the next launch (`wait`), or reset the group, naming `changes`. Pure. */
export type ZoomResetPlan = 'skip' | 'mark' | 'wait' | { changes: ScaleChange[] }

export function zoomResetPlan(
  s: { done: boolean; usedBefore: boolean; contestRunning: boolean; onAir: boolean } & ScaleGroup,
): ZoomResetPlan {
  if (s.done) return 'skip'
  if (!s.usedBefore) return 'mark'
  const changes = scaleChanges(s)
  if (changes.length === 0) return 'mark'
  if (s.contestRunning || s.onAir) return 'wait'
  return { changes }
}

/** A change as the notice's line. */
function changeWords(c: ScaleChange): string {
  if (c.field === 'pin') return t('settings.workspace.scale.reset.change.pin', { from: c.from })
  if (c.field === 'cap') return t('settings.workspace.scale.reset.change.cap', { from: c.from })
  if (c.field === 'shrink') return t('settings.workspace.scale.reset.change.shrink')
  return t('settings.workspace.scale.reset.change.fit')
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

export function useZoomResetNotice(
  o: {
    /** The station is known (the first snapshot is in): `onAir` and `contestRunning` can be trusted. */
    ready: boolean
    contestRunning: boolean
    onAir: boolean
    /** The group's setters (`useScale`), the ones Settings calls. */
    setMode: (m: ScaleMode) => void
    setCap: (c: Scale) => void
    setShrink: (on: boolean) => void
    setFitRule: (r: FitRule) => void
  } & ScaleGroup,
): ReactNode {
  const { ready, contestRunning, onAir, mode, cap, shrink, fitRule, setMode, setCap, setShrink, setFitRule } = o
  // Once per launch, when the station is first known: an over that ends later in this launch does not
  // bring the reset on (the window would change size mid-session); the next launch does.
  const asked = useRef(false)
  // The notice on screen: what changed, and what was stored, for Keep.
  const [shown, setShown] = useState<{ changes: ScaleChange[]; was: ScaleGroup } | null>(null)
  // Each field is written only where it differed: an install that never chose a maximum, or was never
  // asked about a scaled display, keeps that fact (useScale.ts `capNeverChosen`, `readFitRule`).
  const apply = (was: ScaleGroup, to: ScaleGroup) => {
    if (was.mode !== FRESH_SCALE_GROUP.mode) setMode(to.mode)
    if (was.cap !== FRESH_SCALE_GROUP.cap) setCap(to.cap)
    if (was.shrink !== FRESH_SCALE_GROUP.shrink) setShrink(to.shrink)
    if (was.fitRule === 'classic' && to.fitRule) setFitRule(to.fitRule)
  }
  useEffect(() => {
    if (!ready || asked.current || surfaceId() !== 'main') return
    asked.current = true
    const was: ScaleGroup = { mode, cap, shrink, fitRule }
    const plan = zoomResetPlan({ ...readState(), ...was, contestRunning, onAir })
    if (plan === 'skip' || plan === 'wait') return
    if (!markDone() || plan === 'mark') return
    apply(was, FRESH_SCALE_GROUP)
    setShown({ changes: plan.changes, was })
    // `apply` calls the setters only, and `asked` lets this run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, contestRunning, onAir, mode, cap, shrink, fitRule])
  if (!shown) return null
  const close = () => setShown(null)
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close()
      }}
      title={t('settings.workspace.scale.reset.title')}
      description={t('settings.workspace.scale.reset.intro')}
      className="shell-zoomreset"
    >
      <ul className="shell-zoomreset-list">
        {shown.changes.map((c) => (
          <li key={c.field}>{changeWords(c)}</li>
        ))}
      </ul>
      <div className="shell-zoomreset-actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            apply(shown.was, shown.was)
            close()
          }}
        >
          {t('settings.workspace.scale.reset.keep')}
        </button>
        {/* The keyboard starts on OK: Enter on a notice nobody read yet must not undo the reset. */}
        <button type="button" className="btn primary" autoFocus onClick={close}>
          {t('settings.workspace.scale.reset.ok')}
        </button>
      </div>
    </Dialog>
  )
}
