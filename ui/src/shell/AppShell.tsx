// THE APP SHELL — the frame every screen lives in:
//
//   ┌ global bar ────────────────────────────────────────────────────────────────────────┐
//   ├ second row (not on Conditions) ────────────────────────────────────────────────────┤
//   │ notices (update, pounce, onboarding)                                                │
//   │ the screen                                                 │ side stage (the dashboard) │
//   └────────────────────────────────────────────────────────────────────────────────────┘
//
// App keeps the data and the handlers and builds the screen; this file is the frame it is drawn in.
// What it guarantees:
//   · THE CHROME IS TWO BARS, in this order, above everything a screen draws. There is no rail: the
//     screen has the window's whole width (less the side stage where it is open).
//   · THE SCREEN'S HOSTS ARE NOT REMOUNTED BY THE SHELL. `children` is drawn in one place, the body,
//     whose element never changes type or position, so the keep-alive cockpits stay mounted.
//   · App is never rendered in a concurrent lane from here (no transition, deferred value, Suspense
//     or lazy): the self-fed slices are correct only while App's renders always commit.
//   · The transmit handlers pass through as props (`tx`), untouched.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isOnAir } from '../types'
import { useShellChrome } from '../features/selfFed/shell'
import { drivesAnotherStation } from '../features/durableStore'
import { GlobalBar, SectionRow, type ShellTx } from './ShellBars'
import { SideStage } from './SideStage'
import { Welcome, type WelcomeChange } from './Welcome'
import { markWelcomeSeen, readWelcomeState, shouldOfferWelcome } from './welcomeRule'
import { markOsnSeen, osnIdentified, readOsnReasked, readOsnSeen, shouldOfferOsnStep } from './osnRule'

/** What App hands the welcome screen (Welcome.tsx): what changed on this computer at this launch, and
 *  the ways on that are App's to open. */
export interface WelcomeHere {
  changes: WelcomeChange[]
  /** The theme gallery (Settings ▸ Appearance ▸ Theme). */
  onChooseTheme: () => void
  /** Full or Simple (Settings ▸ Appearance ▸ Workspace). */
  onChooseLayout: () => void
  /** The Open Spotting Network step (osnRule.ts). Absent: the step is never shown here. */
  osn?: {
    /** Both settings on: called only for a Continue with the box ticked. */
    onJoin: () => void
    /** Both settings off: called for any other answer to the once-more ask (`unconsented`). */
    onDecline?: () => void
    /** The station's switches are on from before the step showed what is sent, so it sends nothing
     *  until it is asked again (osnRule.ts). */
    unconsented?: boolean
    /** Something of the first run is on screen (the setup wizard, its guide or walk-through), or
     *  Settings is open (Finish may open it): the step waits for it to close. */
    held: boolean
  }
}

interface Props {
  /** The transmit handlers of the chrome, straight from App. */
  tx: ShellTx
  /** Above the bars: what speaks for the whole window (driving another station, keys held back). */
  top?: ReactNode
  /** Between the bars and the screen: the update, pounce and onboarding notices. */
  notices?: ReactNode
  /** The dashboard rail is taking width beside the cockpit (Operate's QSO strip reads it). */
  dashRail?: boolean
  /** The screen. */
  children: ReactNode
  /** The side stage's board (the dashboard beside the cockpit), or nothing while it is shut. */
  stage?: ReactNode
  /** Over everything: toasts, prompts and dialogs. */
  overlays?: ReactNode
  /** Whether the welcome screen opened by itself at this launch, once, when it is decided. */
  onWelcomeDecided?: (opened: boolean) => void
  /** The welcome that opened by itself is gone: `closed` by the operator, or `taken` away by operating
   *  that began (what it told is then carried to the next launch, to be told again). */
  onWelcomeClose?: (how: 'closed' | 'taken') => void
  /** The UI scale reset is to be made at this launch (useZoomResetNotice.tsx), null while that is not
   *  known yet. It brings the welcome back to an install that has seen it (welcomeRule.ts). */
  scaleResetPending?: boolean | null
  /** The welcome's blocks that are App's: the changes on this computer and the ways on. */
  welcome?: WelcomeHere
}

export function AppShell({ tx, top, notices, dashRail = false, children, stage, overlays, onWelcomeDecided, onWelcomeClose, scaleResetPending = false, welcome }: Props) {
  const c = useShellChrome()
  // THE WELCOME SCREEN (welcomeRule.ts): by itself once, at launch, for an operator who used Nexus
  // before this layout; never over a running contest or a transmission (it waits for the next launch).
  // From Help at any time. `auto` is "opened by itself": only that one is taken away by operating.
  const [shown, setShown] = useState<'auto' | 'help' | 'osn' | null>(null)
  const [asked, setAsked] = useState(false)
  const ready = c != null
  const contestRunning = c?.mode === 'fieldDay'
  const onAir = c != null && isOnAir(c.radio)
  // THE OPEN SPOTTING NETWORK STEP (osnRule.ts): the welcome's first page where both are due, else a
  // dialog of its own once the welcome is decided, at most once per launch. `osnPage` is fixed as a
  // dialog opens, so an answer given on it cannot change the page under the operator.
  const [osnSeen, setOsnSeen] = useState(readOsnSeen)
  const [osnReasked, setOsnReasked] = useState(readOsnReasked)
  const [osnPage, setOsnPage] = useState<'first' | 'only' | null>(null)
  const osnTried = useRef(false)
  // Only on an install whose setup is done (the wizard's mark, read now: it is written when a new
  // install's wizard closes, at this very launch), so an install still being set up is never asked.
  const osnUnanswered = !osnSeen || (welcome?.osn?.unconsented === true && !osnReasked)
  const osnDue = welcome?.osn != null && osnUnanswered && readWelcomeState().usedBefore && osnIdentified(c?.mycall, c?.mygrid)
  useEffect(() => {
    if (!ready || asked) return
    // Never by itself on a computer driving another station (the Remote page among them): what it
    // tells is about this computer's own install, as the setup wizard's is.
    const drives = drivesAnotherStation()
    const state = readWelcomeState()
    // An install that has seen it is shown it again only for a UI scale reset still to be told: wait
    // until that is known (the display may still be answering).
    if (!drives && state.seen && state.usedBefore && scaleResetPending == null) return
    setAsked(true)
    const open = !drives && shouldOfferWelcome({ ...state, resetPending: scaleResetPending === true, contestRunning, onAir })
    if (open) {
      setOsnPage(osnDue ? 'first' : null)
      if (osnDue) osnTried.current = true
      setShown('auto')
    }
    onWelcomeDecided?.(open)
    // `onWelcomeDecided` is told once, with the launch's decision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, asked, contestRunning, onAir, scaleResetPending])
  // Operating that begins while the welcome stands by itself takes it away at once, unmarked: a dialog
  // nobody asked for must not stand over a transmission or a running contest, and the next launch
  // offers it again. Opened from Help it stays, over Stop TX until it is closed (Esc closes it).
  useEffect(() => {
    if (!(shown === 'auto' || shown === 'osn') || !(contestRunning || onAir)) return
    setShown(null)
    if (shown === 'auto') onWelcomeClose?.('taken')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, contestRunning, onAir])
  // The step on its own: once the welcome is decided and nothing is open, for an install that has not
  // answered it (one that saw the welcome in a 1.26 beta, or a new one once its first run is done).
  // DECIDED ONCE, as the welcome is: at the first moment it is due, operating (a contest running, the
  // station on the air) puts it off to the next launch rather than until operating pauses, which on FT8
  // is the gap between two overs of a contact.
  const osnHeld = welcome?.osn?.held === true
  useEffect(() => {
    if (!asked || shown != null || osnTried.current || osnHeld || !osnDue || drivesAnotherStation()) return
    osnTried.current = true
    if (!shouldOfferOsnStep({ seen: false, identified: true, contestRunning, onAir, held: false })) return
    setOsnPage('only')
    setShown('osn')
  }, [asked, shown, osnDue, contestRunning, onAir, osnHeld])
  const answerOsn = (join: boolean) => {
    const reask = welcome?.osn?.unconsented === true
    markOsnSeen()
    setOsnSeen(true)
    setOsnReasked(true)
    if (join) welcome?.osn?.onJoin()
    else if (reask) welcome?.osn?.onDecline?.()
  }
  /** Help ▸ Welcome: the step leads it too while the step is still unanswered. */
  const openFromHelp = () => {
    if (shown != null) return
    setOsnPage(osnDue ? 'first' : null)
    setShown('help')
  }
  const closeWelcome = () => {
    if (shown == null) return
    // The step alone is not the welcome: closing it marks only the step (answerOsn has).
    if (shown !== 'osn') markWelcomeSeen()
    setShown(null)
    if (shown === 'auto') onWelcomeClose?.('closed')
  }
  return (
    <div className="app">
      {top}
      <GlobalBar />
      <SectionRow tx={tx} onOpenWelcome={openFromHelp} />
      {notices}
      {/* `data-dash-rail` while the dashboard rail takes width beside the cockpit: Operate's QSO strip
          keeps its two-row arrangement then (styles.css `.cq-break`). */}
      <div className="shell" data-dash-rail={dashRail ? 'on' : undefined}>
        {children}
        <SideStage>{stage || null}</SideStage>
      </div>
      {overlays}
      <Welcome
        open={shown != null}
        byItself={shown === 'auto'}
        view={c?.view}
        changes={welcome?.changes ?? []}
        onClose={closeWelcome}
        onChooseTheme={() => welcome?.onChooseTheme()}
        onChooseLayout={() => welcome?.onChooseLayout()}
        onOpenGuide={() => c?.onOpenGuide()}
        onOpenWalk={c?.onOpenWalk}
        onOpenReport={c?.onOpenReport}
        osn={shown == null ? null : osnPage}
        onOsnAnswer={answerOsn}
      />
    </div>
  )
}
