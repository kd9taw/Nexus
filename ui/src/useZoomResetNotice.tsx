// THE ONE-TIME ZOOM RESET, on the first launch of the redesigned layout.
//
// The redesign gives a window 1280 px wide or more a layout made for its size at 100 % (useScale.ts
// `MAIN_AUTO_FLOOR`). A UI scale an operator chose to make the previous layout readable is still
// stored, and now draws everything too big (a tester: "Everything just seemed too big. I went back in
// and reset from 110 … to 100% and voila!"). So, once:
//
//   · WHAT IS RESET: THE UI SCALE GROUP (Settings ▸ Appearance ▸ UI scale), not one number. What made
//     the new layout "look much better" for that tester was Auto with a maximum of 100 % and the
//     scaled-display rule on Auto, so these are judged, and reset, together: Manual with a pinned step
//     other than 100 %; the maximum Auto may reach, other than a new install's on this display; and
//     the scaled-display rule, off. Each one that is so goes back to what a new install has, and a
//     notice (a dialog: it is a list and two worded buttons, more than the pop-up column's 340 px
//     holds) names each one, in plain words. Left alone, never counted and never reset:
//       - SHRINK TO FIT. It can only make the UI smaller, so it cannot be why it is too big, and it was
//         on in that tester's working setup.
//       - A MANUAL PIN OF EXACTLY 100 %. It already draws at 100 %.
//       - A MAXIMUM THE DISPLAY SEEDED. On a dense Linux panel a new install's maximum is not 100 but
//         the first launch's seed for this display (useDpiSeed.ts, `dpiSeedCap`); putting it back to
//         100 would draw the app at about half its size, the bug the seed exists to fix. So there a
//         maximum other than the seed is put back to the seed, not to 100. In the desktop app nothing
//         is decided until the display has answered; Windows, macOS and a display with no answer seed
//         nothing, so there it is 100.
//   · KEEP GIVES ALL OF IT BACK AT ONCE: the notice's "Keep my old settings" restores exactly what
//     was stored, every field it changed. OK, or closing the notice, leaves the defaults. Either way
//     Settings can change any of it afterwards as always.
//   · ONE DIALOG AT A TIME, AND NEVER A SILENT RESET. AppShell says whether it opened the "what
//     moved" guide at this launch. Where it did, the reset waits with its notice until the guide
//     closes: they happen together, so an operator who quits with the guide still up has had nothing
//     reset, and the next launch asks again.
//   · IT NEVER RUNS AGAIN. The done mark is stored before the scale is touched and before the notice
//     is raised, so no button, no dismissal and no crash can bring it back; and where the mark cannot
//     be stored nothing is reset at all, rather than on every launch.
//   · NEVER OVER OPERATING (the "what moved" guide's rule, shell/whatMovedRows.ts): on the air or in a
//     running contest when the station is first known, nothing happens in this launch, not the reset
//     either, since the screen must not change size under an over. The next launch asks again. That
//     first state is held: a display that answers after the over has ended does not bring the reset
//     on. And where the reset waited for the guide, it is dropped for this launch if an over or a
//     contest is running when the guide closes.
//   · NOT FOR A NEW INSTALL, AND NOT AT THE DEFAULTS. An install the setup wizard has not been through
//     has no earlier layout to carry a scale from, and one at the defaults has nothing to reset: each is marked done
//     without a word, so a scale chosen later, on this layout, is never touched.
//   · THE MAIN WINDOW'S. A pop-out has no scale of its own to ask about; it follows the main window's.
//   · THE "MAKE NEXUS YOURS" CARD COMES AFTER IT (AppShell's `lookWaits`): `busy` is true from mount
//     until this launch's reset is settled, either decided against or its notice closed, so the card
//     opens after the notice in the same launch and never beside it.
//
// `useScale` owns the scale; this only calls its setters, the same ones Settings calls. It returns the
// notice for App to draw with its other overlays, and `busy` for the card that waits on it.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { getDisplayMetrics, isTauri } from './api'
import { Dialog } from './components/ui/Dialog'
import { t } from './i18n'
import { surfaceId } from './features/windowScope'
import { dpiSeedCap, type FitRule, type Scale, type ScaleMode } from './useScale'

// SHARED: the reset was decided on this install (done, or never needed).
const DONE_KEY = 'nexus.shell.zoomResetDone'
// Written by the setup wizard when it is finished or skipped: an install that has it was in use
// before this launch (the "what moved" guide reads the same mark).
const USED_BEFORE_KEY = 'nexus.features.wizardSeen'

/** The UI scale group as the reset judges it: Auto or a pinned step, the maximum Auto may reach, and
 *  the scaled-display rule ('classic' is Off; undefined where the rule does not exist, a browser).
 *  Shrink to fit is not in it: the reset never counts or touches it. */
export interface ScaleGroup {
  mode: ScaleMode
  cap: Scale
  fitRule: FitRule | undefined
}

/** What a new install has (useScale.ts: `readMode`, `DEFAULT_CAP`, `readFitRule`), on a display with no
 *  DPI seed. */
export const FRESH_SCALE_GROUP: ScaleGroup = { mode: 'auto', cap: 100, fitRule: 'scaled' }

/** One setting of the group that is not a new install's, with the stored value the notice names. */
export type ScaleChange = { field: 'pin'; from: Scale } | { field: 'cap'; from: Scale } | { field: 'fit' }

/** The settings of `g` that differ from a new install's, in the order Settings shows them. `seedCap` is
 *  the maximum a new install gets on this display (`dpiSeedCap`), null where it seeds none. Pure. */
export function scaleChanges(g: ScaleGroup, seedCap: Scale | null = null): ScaleChange[] {
  const out: ScaleChange[] = []
  // A pin of exactly 100 % draws what the default draws: already at 100 %, not a change.
  if (g.mode !== 'auto' && g.mode !== FRESH_SCALE_GROUP.cap) out.push({ field: 'pin', from: g.mode })
  if (g.cap !== FRESH_SCALE_GROUP.cap && g.cap !== seedCap) out.push({ field: 'cap', from: g.cap })
  if (g.fitRule === 'classic') out.push({ field: 'fit' })
  return out
}

/** What to do at this launch: nothing (`skip`, already decided), mark it decided and touch nothing
 *  (`mark`), leave it for the next launch (`wait`), or reset the group, naming `changes`. Pure. */
export type ZoomResetPlan = 'skip' | 'mark' | 'wait' | { changes: ScaleChange[] }

export function zoomResetPlan(
  s: { done: boolean; usedBefore: boolean; contestRunning: boolean; onAir: boolean; seedCap?: Scale | null } & ScaleGroup,
): ZoomResetPlan {
  if (s.done) return 'skip'
  if (!s.usedBefore) return 'mark'
  const changes = scaleChanges(s, s.seedCap ?? null)
  if (changes.length === 0) return 'mark'
  if (s.contestRunning || s.onAir) return 'wait'
  return { changes }
}

/** A change as the notice's line; `capTo` is the maximum the reset put in place. */
function changeWords(c: ScaleChange, capTo: Scale): string {
  if (c.field === 'pin') return t('settings.workspace.scale.reset.change.pin', { from: c.from })
  if (c.field === 'cap') return t('settings.workspace.scale.reset.change.cap', { from: c.from, to: capTo })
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
    /** The "what moved" guide at this launch (AppShell): not decided yet, not opened, open, or closed. */
    whatMoved: 'deciding' | 'none' | 'open' | 'closed'
    /** The group's setters (`useScale`), the ones Settings calls. */
    setMode: (m: ScaleMode) => void
    setCap: (c: Scale) => void
    setFitRule: (r: FitRule) => void
  } & ScaleGroup,
): { notice: ReactNode; busy: boolean } {
  const { ready, contestRunning, onAir, whatMoved, mode, cap, fitRule, setMode, setCap, setFitRule } = o
  // Once per launch, when the station is first known: an over that ends later in this launch does not
  // bring the reset on (the window would change size mid-session); the next launch does.
  const asked = useRef(false)
  // The station as it was when first known. The reset is decided on it however late the display
  // answers, so an over that ends before the answer does not bring the reset on in this launch.
  const first = useRef<{ onAir: boolean; contestRunning: boolean } | null>(null)
  useEffect(() => {
    if (ready && !first.current) first.current = { onAir, contestRunning }
  }, [ready, onAir, contestRunning])
  // The maximum a new install gets on this display: null for none (100 stands), undefined while the
  // desktop app is still asking the display. Asked only where the reset can still be decided.
  const [seedCap, setSeedCap] = useState<Scale | null | undefined>(() =>
    isTauri() && surfaceId() === 'main' && !readState().done ? undefined : null,
  )
  useEffect(() => {
    if (seedCap !== undefined) return
    let live = true
    getDisplayMetrics()
      // The same arithmetic, with the same divisor, as the seed itself (useDpiSeed.ts).
      .then((m) => dpiSeedCap(m.physicalDpi, window.devicePixelRatio || m.scaleFactor || 1))
      // No answer: no seed, as useDpiSeed.ts then writes none.
      .catch(() => null)
      .then((s) => {
        if (live) setSeedCap(s)
      })
    return () => {
      live = false
    }
    // Asked once, at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // The reset decided on, until the guide lets it happen; then the notice: what changed, what was
  // stored (for Keep), and the maximum put in place.
  const [due, setDue] = useState<{ changes: ScaleChange[]; was: ScaleGroup } | null>(null)
  const [shown, setShown] = useState<{ changes: ScaleChange[]; was: ScaleGroup; capTo: Scale } | null>(null)
  // This launch's reset is not settled yet: undecided, waiting for the guide, or its notice is up.
  const [busy, setBusy] = useState(() => surfaceId() === 'main')
  // Only the fields that changed are written: an install that never chose a maximum, or was never
  // asked about a scaled display, keeps that fact (useScale.ts `capNeverChosen`, `readFitRule`).
  const apply = (changes: ScaleChange[], to: ScaleGroup) => {
    for (const c of changes) {
      if (c.field === 'pin') setMode(to.mode)
      if (c.field === 'cap') setCap(to.cap)
      if (c.field === 'fit' && to.fitRule) setFitRule(to.fitRule)
    }
  }
  useEffect(() => {
    if (!first.current || seedCap === undefined || asked.current || surfaceId() !== 'main') return
    asked.current = true
    const was: ScaleGroup = { mode, cap, fitRule }
    const plan = zoomResetPlan({ ...readState(), ...was, seedCap, ...first.current })
    if (plan === 'skip' || plan === 'wait') {
      setBusy(false)
      return
    }
    if (plan === 'mark') {
      markDone()
      setBusy(false)
      return
    }
    setDue({ changes: plan.changes, was })
    // `asked` lets this run once; `first` is set by the effect above, in the same commit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, seedCap, mode, cap, fitRule])
  useEffect(() => {
    if (!due || whatMoved === 'deciding' || whatMoved === 'open') return
    setDue(null)
    // The guide closed during an over or a contest begun since launch: not now; the next launch asks.
    if (onAir || contestRunning || !markDone()) {
      setBusy(false)
      return
    }
    // A new install's maximum on this display: the seed where it seeds one.
    const capTo = seedCap ?? FRESH_SCALE_GROUP.cap
    apply(due.changes, { ...FRESH_SCALE_GROUP, cap: capTo })
    setShown({ ...due, capTo })
    // `apply` calls the setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, whatMoved, onAir, contestRunning])
  if (!shown) return { notice: null, busy }
  const close = () => {
    setShown(null)
    setBusy(false)
  }
  const notice = (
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
          <li key={c.field}>{changeWords(c, shown.capTo)}</li>
        ))}
      </ul>
      <div className="shell-zoomreset-actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            apply(shown.changes, shown.was)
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
  return { notice, busy }
}
