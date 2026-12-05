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
//     the scaled-display rule, off. Each one that is so goes back to what a new install has, and each
//     is named, in plain words: in the welcome screen's "Changed on this computer" block where the
//     welcome opened at this launch (shell/Welcome.tsx), else in a notice of its own (a dialog: it is
//     a list and two worded buttons, more than the pop-up column's 340 px holds). Left alone, never
//     counted and never reset:
//       - SHRINK TO FIT. It can only make the UI smaller, so it cannot be why it is too big, and it was
//         on in that tester's working setup.
//       - A MANUAL PIN OF EXACTLY 100 %. It already draws at 100 %.
//       - A MAXIMUM THE DISPLAY SEEDED. On a dense Linux panel a new install's maximum is not 100 but
//         the first launch's seed for this display (useDpiSeed.ts, `dpiSeedCap`); putting it back to
//         100 would draw the app at about half its size, the bug the seed exists to fix. So there a
//         maximum other than the seed is put back to the seed, not to 100. In the desktop app nothing
//         is decided until the display has answered; Windows, macOS and a display with no answer seed
//         nothing, so there it is 100.
//   · KEEP GIVES ALL OF IT BACK AT ONCE: "Keep my old settings", beside the lines, restores exactly
//     what was stored, every field it changed. OK, or closing the notice or the welcome, leaves the
//     defaults. Either way Settings can change any of it afterwards as always.
//   · ONE DIALOG, AND NEVER A SILENT RESET. AppShell says whether it opened the welcome screen at this
//     launch, and nothing is reset before it has. Where it did, the reset is made as the welcome is
//     raised and its lines are the welcome's, with Keep beside them: no second dialog. A reset still to
//     be made brings the welcome back to an install that read it at an earlier launch (`pending`, read
//     by AppShell; welcomeRule.ts), so the reset's own notice is left for where the welcome did not
//     open for another reason, and for a welcome closed before the display has answered: the notice
//     follows it, by itself.
//   · TOLD UNTIL ANSWERED. The reset is recorded as made and not yet answered (`UNTOLD_KEY`: what
//     changed, what was stored, the maximum put in place, the layout it was made on) in the same step that
//     makes it, before its lines are on screen, and the record goes only when the operator answers: Keep,
//     closing the welcome or the notice, or Settings. A UI scale setting chosen in Settings (`settings`)
//     answers THAT SETTING ONLY: its change leaves the record and the lines, and Keep must never
//     overwrite it or a line name a value no longer true; the others stay recorded, told and kept, and
//     the record goes when none is left. THE PIN IS EACH
//     LAYOUT'S OWN (useScale.ts `MODE_KEY`, Full and Simple): Keep gives it back to the layout the reset
//     was made on whichever is on screen (Try Simple, then Keep, in the one welcome), its line names that
//     layout where another is on screen, and a pin or Auto chosen on the other layout answers nothing here
//     (the maximum and the scaled-display rule are shared, so a choice of either answers its own change
//     whichever layout is on screen). So whatever ends a launch
//     before the answer (the welcome taken away when operating begins (AppShell), the window closed, a
//     crash or a kill, which run no code at all), the next launch tells it from the record, with the
//     welcome (AppShell reads `pending`) and a Keep that gives back the stored values; nothing is reset
//     a second time. Taken away, the reset stays on screen: the screen must not change size under the
//     over. A reset not yet made when the welcome is taken waits for the next launch.
//   · IT NEVER RUNS AGAIN. The done mark is stored before the scale is touched and before the notice
//     is raised, so no button, no dismissal and no crash can bring it back; and where the mark cannot
//     be stored nothing is reset at all, rather than on every launch.
//   · NEVER OVER OPERATING (the "what moved" guide's rule, shell/whatMovedRows.ts): on the air or in a
//     running contest when the station is first known, nothing happens in this launch, not the reset
//     either, since the screen must not change size under an over. The next launch asks again. That
//     first state is held: a display that answers after the over has ended does not bring the reset
//     on. And where the reset waited (for AppShell's word, or for the display), it is dropped for this
//     launch if an over or a contest is running when its turn comes.
//   · NOT FOR A NEW INSTALL, AND NOT AT THE DEFAULTS. An install the setup wizard has not been through
//     has no earlier layout to carry a scale from, and one at the defaults has nothing to reset: each is marked done
//     without a word, so a scale chosen later, on this layout, is never touched.
//   · THE MAIN WINDOW'S. A pop-out has no scale of its own to ask about; it follows the main window's.
//
// `useScale` owns the scale; this only calls its setters, the same ones Settings calls. It returns the
// notice for App to draw with its other overlays, or `told` for the welcome screen to draw instead.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { getDisplayMetrics, isTauri } from './api'
import { Dialog } from './components/ui/Dialog'
import { t } from './i18n'
import { surfaceId } from './features/windowScope'
import { useLayout, type Layout } from './features/layout'
import { dpiSeedCap, type FitRule, type Scale, type ScaleMode } from './useScale'

// SHARED: the reset was decided on this install (done, or never needed).
const DONE_KEY = 'nexus.shell.zoomResetDone'
// SHARED: the reset was made and the operator has not answered it yet. JSON `{ changes, was, capTo, layout }`;
// written as the reset is made, a Settings choice takes its own change out, the answer removes it; a
// launch that finds it tells what is left in it.
const UNTOLD_KEY = 'nexus.shell.zoomResetUntold'
// Written by the setup wizard when it is finished or skipped: an install that has it was in use
// before this launch (the welcome screen reads the same mark).
const USED_BEFORE_KEY = 'nexus.features.wizardSeen'

/** The welcome screen at this launch, as AppShell says it: not decided yet, not opened by itself, open,
 *  closed by the operator, or taken away by operating that began. What the welcome folds in (this reset, the Simple layout offer, the scaled-display
 *  question) waits while it is `deciding` and is the welcome's to tell while it is `open`. */
export type WelcomeAtLaunch = 'deciding' | 'none' | 'open' | 'closed' | 'taken'

/** The reset as the welcome screen tells it: a line per setting put back, and Keep. */
export interface ScaleResetTold {
  lines: string[]
  /** "Keep my old settings": every field back as it was stored. */
  keep: () => void
}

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

/** A change as the notice's line; `capTo` is the maximum the reset put in place. The pin is the layout's
 *  own, so where the reset was made on `on` and `here` is on screen, its line names that layout. */
function changeWords(c: ScaleChange, capTo: Scale, on: Layout, here: Layout): string {
  if (c.field === 'pin') {
    if (on === here) return t('settings.workspace.scale.reset.change.pin', { from: c.from })
    if (on === 'simple') return t('settings.workspace.scale.reset.change.pinSimple', { from: c.from })
    return t('settings.workspace.scale.reset.change.pinFull', { from: c.from })
  }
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

/** A reset made and not yet answered, as recorded when it was made. `layout` is the layout it was made
 *  on: the pin is each layout's own (useScale.ts `MODE_KEY`), so Keep gives it back there and only a
 *  choice on that layout answers it. */
interface Untold {
  changes: ScaleChange[]
  was: ScaleGroup
  capTo: Scale
  layout: Layout
}

/** The record of a reset not yet answered, or null. A record that cannot be read is no record. */
function readUntold(): Untold | null {
  try {
    const raw = localStorage.getItem(UNTOLD_KEY)
    if (raw === null) return null
    const u = JSON.parse(raw) as Untold
    // A record written before the layout was recorded is read as Full's.
    return Array.isArray(u.changes) && u.changes.length > 0 && u.was != null && typeof u.capTo === 'number'
      ? { ...u, layout: u.layout === 'simple' ? 'simple' : 'full' }
      : null
  } catch {
    return null
  }
}

function writeUntold(u: Untold): void {
  try {
    localStorage.setItem(UNTOLD_KEY, JSON.stringify(u))
  } catch {
    /* storage blocked: nothing can be carried to the next launch */
  }
}

function clearUntold(): void {
  try {
    localStorage.removeItem(UNTOLD_KEY)
  } catch {
    /* storage blocked */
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
    /** The welcome screen at this launch (AppShell): not decided yet, not opened, open, or closed. */
    welcome: WelcomeAtLaunch
    /** The group's setters (`useScale`), the ones Settings calls; `setMode` takes the layout to set. */
    setMode: (m: ScaleMode, layout?: Layout) => void
    setCap: (c: Scale) => void
    setFitRule: (r: FitRule) => void
  } & ScaleGroup,
): {
  notice: ReactNode
  told: ScaleResetTold | null
  /** The reset is to be made at this launch; null until that is known (the display may be answering).
   *  AppShell opens the welcome for it (welcomeRule.ts). */
  pending: boolean | null
  /** The group's setters for Settings ▸ Appearance ▸ UI scale: a choice made there answers its own
   *  setting's change in a reset not yet answered, so that change leaves the record before the choice is
   *  stored. */
  settings: { setMode: (m: ScaleMode) => void; setCap: (c: Scale) => void; setFitRule: (r: FitRule) => void }
} {
  const { ready, contestRunning, onAir, welcome, mode, cap, fitRule, setMode, setCap, setFitRule } = o
  // The layout on screen: `mode` is its pin, and a reset is made on it.
  const layout = useLayout()
  // A choice in Settings answers its own setting and no other: that change leaves the record (and the
  // lines on screen, so a Keep pressed later gives back only the others), and the record goes when
  // nothing is left in it. The pin is the layout's own: a choice on the other layout answers nothing.
  const answer = (field: ScaleChange['field']) => {
    const u = readUntold()
    if (u && (field !== 'pin' || u.layout === layout)) {
      const rest = u.changes.filter((c) => c.field !== field)
      if (rest.length > 0) writeUntold({ ...u, changes: rest })
      else clearUntold()
    }
    setShown((s) => {
      if (!s || (field === 'pin' && s.layout !== layout)) return s
      const rest = s.changes.filter((c) => c.field !== field)
      return rest.length > 0 ? { ...s, changes: rest } : null
    })
  }
  const settings = {
    setMode: (m: ScaleMode) => {
      answer('pin')
      setMode(m)
    },
    setCap: (c: Scale) => {
      answer('cap')
      setCap(c)
    },
    setFitRule: (r: FitRule) => {
      answer('fit')
      setFitRule(r)
    },
  }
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
  // The reset decided on, until AppShell has said whether the welcome opened; then what is told: what
  // changed, what was stored (for Keep), the maximum put in place, and whether the welcome tells it.
  // `capTo` is set where the reset was made at an earlier launch and is only to be told (`UNTOLD_KEY`).
  const [due, setDue] = useState<{ changes: ScaleChange[]; was: ScaleGroup; layout: Layout; capTo?: Scale } | null>(null)
  // Known at once where there is nothing to decide here (a pop-out, or the reset already decided and
  // told), or where a reset made earlier is still to be told.
  const [pending, setPending] = useState<boolean | null>(() =>
    surfaceId() !== 'main' ? false : readUntold() ? true : readState().done ? false : null,
  )
  const [shown, setShown] = useState<{ changes: ScaleChange[]; was: ScaleGroup; layout: Layout; capTo: Scale; inWelcome: boolean } | null>(null)
  // Only the fields that changed are written: an install that never chose a maximum, or was never
  // asked about a scaled display, keeps that fact (useScale.ts `capNeverChosen`, `readFitRule`). The pin
  // is written to `on`, the layout the reset was made on, whichever is on screen now.
  const apply = (changes: ScaleChange[], to: ScaleGroup, on: Layout) => {
    for (const c of changes) {
      if (c.field === 'pin') setMode(to.mode, on)
      if (c.field === 'cap') setCap(to.cap)
      if (c.field === 'fit' && to.fitRule) setFitRule(to.fitRule)
    }
  }
  useEffect(() => {
    if (!first.current || seedCap === undefined || asked.current || surfaceId() !== 'main') return
    asked.current = true
    // Made at an earlier launch and taken away before it was answered: tell it now, resetting nothing.
    const untold = readUntold()
    if (untold) {
      setPending(true)
      setDue(untold)
      return
    }
    const was: ScaleGroup = { mode, cap, fitRule }
    const plan = zoomResetPlan({ ...readState(), ...was, seedCap, ...first.current })
    setPending(typeof plan === 'object')
    if (plan === 'skip' || plan === 'wait') return
    if (plan === 'mark') {
      markDone()
      return
    }
    setDue({ changes: plan.changes, was, layout })
    // `asked` lets this run once; `first` is set by the effect above, in the same commit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, seedCap, mode, cap, fitRule])
  useEffect(() => {
    if (!due || welcome === 'deciding') return
    setDue(null)
    // An over or a contest begun since launch (the welcome taken away for one included): not now; the
    // next launch asks (a reset already made stays recorded as untold).
    if (welcome === 'taken' || onAir || contestRunning) return
    if (due.capTo !== undefined) {
      // Read again: a choice made in Settings since launch may have answered some of it, or all.
      const u = readUntold()
      if (u) setShown({ changes: u.changes, was: u.was, layout: u.layout, capTo: u.capTo, inWelcome: welcome === 'open' })
      return
    }
    if (!markDone()) return
    // A new install's maximum on this display: the seed where it seeds one.
    const capTo = seedCap ?? FRESH_SCALE_GROUP.cap
    // Recorded before it is made: a launch ended before the answer, by any route, still tells it.
    writeUntold({ changes: due.changes, was: due.was, capTo, layout: due.layout })
    apply(due.changes, { ...FRESH_SCALE_GROUP, cap: capTo }, due.layout)
    setShown({ ...due, capTo, inWelcome: welcome === 'open' })
    // `apply` calls the setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, welcome, onAir, contestRunning])
  // What the welcome told goes with the welcome: closed, the defaults stand and it is answered. Taken
  // away, it was never seen through: the defaults stay on screen (no resize under an over) and the
  // record, written when the reset was made, carries it, Keep and all, to the next launch.
  const toldGone = shown?.inWelcome === true && welcome !== 'open'
  useEffect(() => {
    if (!toldGone || !shown) return
    if (welcome !== 'taken') clearUntold()
    setShown(null)
    // Read as they stand when the welcome goes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toldGone])
  if (!shown || toldGone) return { notice: null, told: null, pending, settings }
  const close = () => {
    clearUntold()
    setShown(null)
  }
  const keep = () => {
    apply(shown.changes, shown.was, shown.layout)
    close()
  }
  if (shown.inWelcome) return { notice: null, told: { lines: shown.changes.map((c) => changeWords(c, shown.capTo, shown.layout, layout)), keep }, pending, settings }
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
          <li key={c.field}>{changeWords(c, shown.capTo, shown.layout, layout)}</li>
        ))}
      </ul>
      <div className="shell-zoomreset-actions">
        <button type="button" className="btn" onClick={keep}>
          {t('settings.workspace.scale.reset.keep')}
        </button>
        {/* The keyboard starts on OK: Enter on a notice nobody read yet must not undo the reset. */}
        <button type="button" className="btn primary" autoFocus onClick={close}>
          {t('settings.workspace.scale.reset.ok')}
        </button>
      </div>
    </Dialog>
  )
  return { notice, told: null, pending, settings }
}
