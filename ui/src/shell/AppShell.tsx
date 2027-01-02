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
import { AboutNexus } from '../components/AboutNexus'
import { Welcome, type WelcomeChange } from './Welcome'
import { BetaAsk } from './BetaAsk'
import { BETAS_ANSWERED_KEY, betasAnswered, countStart, markBetasAnswered } from './betaRule'
import { markWelcomeSeen, readWelcomeState, shouldOfferWelcome } from './welcomeRule'
import { markOsnFiguresSeen, markOsnHeardSeen, markOsnSeen, osnIdentified, readOsnFiguresSeen, readOsnHeardSeen, readOsnSeen, shouldOfferOsnStep } from './osnRule'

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
    /** The ticked boxes' settings on (`osnInvitePatch`): called only for a Continue with a box ticked;
     *  answers whether it was saved. */
    onJoin: (ticked: readonly string[]) => Promise<boolean>
    /** Something of the first run is on screen (the setup wizard, its guide or walk-through), or
     *  Settings is open (Finish may open it): the step waits for it to close. */
    held: boolean
    /** The settings pause the network for a contest: contest mode on or an Unassisted entry, its session
     *  entered or not. Null while they are not read yet: nothing is offered then. */
    paused: boolean | null
    /** The operator already turned the network on from a screen that shows what is sent (`osn.consented`):
     *  the step is answered, and never asked. Null while the settings are not read yet. */
    consented?: boolean | null
    /** The band figures page, for an operator already taking part. `due`: it concerns this station
     *  (`askForFigures`), null while the settings are not read yet. `used`: the figures are in use now. `onUse`: the figures on and nothing
     *  else, called only for a Continue with the box ticked; answers whether it was saved. */
    figures?: { due: boolean | null; used: boolean; onUse: () => Promise<boolean> }
    /** The decodes page, for an operator already sharing how their calls end, the same way: `due` is
     *  `askForHeard`, `used` that the decodes are shared now, `onUse` sharing them and nothing else. */
    heard?: { due: boolean | null; used: boolean; onUse: () => Promise<boolean> }
  }
  /** The question about beta versions (betaRule.ts). Absent: never asked here. */
  betas?: {
    /** Nexus was set up on this computer before this start; null while the settings that say so are unread. */
    setUp: boolean | null
    /** Beta versions are on. */
    on: boolean
    /** Something of the first run, Settings or a guide is open, or Nexus Remote watches the screen. */
    held: boolean
    /** Beta versions on; answers whether it was saved. */
    onYes: () => Promise<boolean>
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
  /** The launch is quiet: the welcome is decided, neither it nor the Open Spotting Network step is up,
   *  and the step is not still to come at this launch. Told each time it changes (false at first).
   *  App holds its pop-up lines until then, so none is raised under one of these dialogs. */
  onLaunchQuiet?: (quiet: boolean) => void
}

export function AppShell({ tx, top, notices, dashRail = false, children, stage, overlays, onWelcomeDecided, onWelcomeClose, scaleResetPending = false, welcome, onLaunchQuiet }: Props) {
  const c = useShellChrome()
  // THE WELCOME SCREEN (welcomeRule.ts): by itself once, at launch, for an operator who used Nexus
  // before this layout; never over a running contest or a transmission (it waits for the next launch).
  // From Help at any time. `auto` is "opened by itself": only that one is taken away by operating.
  const [shown, setShown] = useState<'auto' | 'help' | 'osn' | 'figures' | 'heard' | 'betas' | null>(null)
  const [asked, setAsked] = useState(false)
  /** Help ▸ About Nexus. */
  const [about, setAbout] = useState(false)
  const ready = c != null
  const contestRunning = c?.mode === 'fieldDay'
  const onAir = c != null && isOnAir(c.radio)
  // THE OPEN SPOTTING NETWORK STEP (osnRule.ts): the welcome's first page where both are due, else a
  // dialog of its own once the welcome is decided, at most once per launch. `osnPage` is fixed as a
  // dialog opens, so an answer given on it cannot change the page under the operator.
  const [osnSeen, setOsnSeen] = useState(readOsnSeen)
  const [osnPage, setOsnPage] = useState<'first' | 'only' | null>(null)
  const [osnTried, setOsnTried] = useState(false)
  // Only on an install whose setup is done (the wizard's mark, read now: it is written when a new
  // install's wizard closes, at this very launch), so an install still being set up is never asked.
  const osnReady = readWelcomeState().usedBefore && osnIdentified(c?.mycall, c?.mygrid)
  const osnDue = welcome?.osn != null && !osnSeen && osnReady && welcome.osn.consented !== true
  // Neither the step nor the band figures page opens, or stays open, while the station counts as paused
  // for a contest; null while that is not known yet.
  const osnPaused = contestRunning || (welcome?.osn?.paused ?? null)
  const osnLeads = osnDue && osnPaused === false
  // THE BAND FIGURES PAGE (osnRule.ts): for an operator who answered the step before this launch, and for one who
  // had agreed to the network by then without it (in Settings, or an earlier yes the station counted): the
  // step never asks them, so this page and the next must.
  const [osnSeenBefore] = useState(osnSeen)
  const [agreedBefore, setAgreedBefore] = useState<boolean | null>(null)
  const agreed = welcome?.osn?.consented ?? null
  if (agreedBefore == null && agreed != null) setAgreedBefore(agreed)
  const answeredBefore = osnSeenBefore || agreedBefore === true
  const [figuresAnswered, setFiguresSeen] = useState(readOsnFiguresSeen)
  // The mark is read as it stands now: a no saved in Settings writes it during this launch.
  const figuresSeen = figuresAnswered || readOsnFiguresSeen()
  const [figuresTried, setFiguresTried] = useState(false)
  const figures = welcome?.osn?.figures
  const figuresMay = figures != null && answeredBefore && !figuresSeen && !figuresTried && osnReady
  const figuresDue = figuresMay && figures.due === true
  // Once they are in use, however that yes was given, the question is answered: stopping them in Settings
  // does not bring the page. Not on a computer driving another station, whose settings these are.
  const figuresUsed = figures?.used === true
  useEffect(() => {
    if (!figuresUsed || drivesAnotherStation()) return
    markOsnFiguresSeen()
    setFiguresSeen(true)
  }, [figuresUsed])
  // THE DECODES PAGE (osnRule.ts): the same, and alone: never in a launch where the step or the band
  // figures page came, nor while the figures page is still to come (it goes first).
  const [heardAnswered, setHeardAnswered] = useState(readOsnHeardSeen)
  // The mark is read as it stands now: a no saved in Settings writes it during this launch.
  const heardSeen = heardAnswered || readOsnHeardSeen()
  const [heardTried, setHeardTried] = useState(false)
  const heard = welcome?.osn?.heard
  const figuresPending = figuresMay && figures.due !== false
  const heardMay = heard != null && answeredBefore && !heardSeen && !heardTried && !osnTried && !figuresTried && !figuresPending && osnReady
  const heardDue = heardMay && heard.due === true
  const heardUsed = heard?.used === true
  useEffect(() => {
    if (!heardUsed || drivesAnotherStation()) return
    markOsnHeardSeen()
    setHeardAnswered(true)
  }, [heardUsed])
  // THE QUESTION ABOUT BETA VERSIONS (betaRule.ts): the last in the queue, and only at a start where no other page came or
  // was due. This start is counted once, as soon as the settings say whether Nexus was set up before it.
  const betas = welcome?.betas
  const betasHeld = betas?.held === true
  const [betasDue, setBetasDue] = useState<boolean | null>(null)
  const [betasTried, setBetasTried] = useState(false)
  const startCounted = useRef(false)
  const setUpBefore = betas?.setUp ?? null
  useEffect(() => {
    if (setUpBefore == null || startCounted.current || drivesAnotherStation()) return
    startCounted.current = true
    setBetasDue(countStart(setUpBefore || readWelcomeState().usedBefore))
  }, [setUpBefore])
  const betasOn = betas?.on === true
  useEffect(() => {
    if (betasOn && !drivesAnotherStation()) markBetasAnswered()
  }, [betasOn])
  /** A launch dialog came at this start. */
  const pageCame = useRef(false)
  useEffect(() => {
    if (!ready || asked) return
    // Never by itself on a computer driving another station (the Remote page among them): what it
    // tells is about this computer's own install, as the setup wizard's is.
    const drives = drivesAnotherStation()
    const state = readWelcomeState()
    // An install that has seen it is shown it again only for a UI scale reset still to be told: wait
    // until that is known (the display may still be answering).
    if (!drives && state.seen && state.usedBefore && scaleResetPending == null) return
    // The step leads the welcome only where no contest pauses it: wait until that is known.
    if (!drives && osnDue && osnPaused == null) return
    setAsked(true)
    const open = !drives && shouldOfferWelcome({ ...state, resetPending: scaleResetPending === true, contestRunning, onAir })
    if (open) {
      setOsnPage(osnLeads ? 'first' : null)
      if (osnDue) setOsnTried(true)
      setShown('auto')
    }
    onWelcomeDecided?.(open)
    // `onWelcomeDecided` is told once, with the launch's decision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, asked, contestRunning, onAir, scaleResetPending, osnPaused])
  // Operating that begins while the welcome stands by itself takes it away at once, unmarked: a dialog
  // nobody asked for must not stand over a transmission or a running contest, and the next launch
  // offers it again. Opened from Help it stays, over Stop TX until it is closed (Esc closes it).
  // The step alone, the band figures page and the question about beta versions go the same way for a contest that is
  // not entered yet.
  useEffect(() => {
    const alone = shown === 'osn' || shown === 'figures' || shown === 'heard' || shown === 'betas'
    if (shown == null || shown === 'help' || !(contestRunning || onAir || (alone && osnPaused !== false) || (shown === 'betas' && betasHeld))) return
    setShown(null)
    if (shown === 'auto') onWelcomeClose?.('taken')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, contestRunning, onAir, osnPaused, betasHeld])
  // Inside a welcome that stays (opened from Help, or the contest not entered yet) the step's page alone
  // goes, unanswered.
  useEffect(() => {
    if (osnPage === 'first' && osnPaused !== false) setOsnPage(null)
  }, [osnPage, osnPaused])
  // The step on its own: once the welcome is decided and nothing is open, for an install that has not
  // answered it (one that saw the welcome in a 1.26 beta, or a new one once its first run is done).
  // DECIDED ONCE, as the welcome is: at the first moment it is due, operating (a contest running, the
  // station on the air) puts it off to the next launch rather than until operating pauses, which on FT8
  // is the gap between two overs of a contact.
  const osnHeld = welcome?.osn?.held === true
  useEffect(() => {
    if (!asked || shown != null || osnTried || osnHeld || !osnDue || osnPaused == null || drivesAnotherStation()) return
    setOsnTried(true)
    if (!shouldOfferOsnStep({ seen: false, identified: true, contestRunning: osnPaused, onAir, held: false })) return
    setOsnPage('only')
    setShown('osn')
  }, [asked, shown, osnTried, osnDue, osnPaused, onAir, osnHeld])
  // The band figures page, decided once the same way.
  useEffect(() => {
    if (!asked || shown != null || osnHeld || !figuresDue || osnPaused == null || drivesAnotherStation()) return
    setFiguresTried(true)
    if (!shouldOfferOsnStep({ seen: false, identified: true, contestRunning: osnPaused, onAir, held: false })) return
    setShown('figures')
  }, [asked, shown, figuresDue, osnPaused, onAir, osnHeld])
  // The decodes page, decided once the same way.
  useEffect(() => {
    if (!asked || shown != null || osnHeld || !heardDue || osnPaused == null || drivesAnotherStation()) return
    setHeardTried(true)
    if (!shouldOfferOsnStep({ seen: false, identified: true, contestRunning: osnPaused, onAir, held: false })) return
    setShown('heard')
  }, [asked, shown, heardDue, osnPaused, onAir, osnHeld])
  // QUIET once the welcome is decided and nothing of it is up or still to come: the step, while it is
  // due and not yet tried at this launch (held by the first run or Settings, it is still to come), and the
  // band figures page the same, or while the settings that decide it are unread.
  const toCome = (osnDue && !osnTried) || figuresPending || (heardMay && heard.due !== false)
  useEffect(() => {
    if (shown != null) pageCame.current = true
  }, [shown])
  // Decided once, when nothing else is to come. Any other dialog on screen then (the radio picker, a question of its
  // own) puts it off to the next start, as does a welcome that operating kept from opening.
  useEffect(() => {
    if (!asked || shown != null || betasTried || !betasDue || toCome || osnPaused == null) return
    setBetasTried(true)
    const welcomeOwed = !readWelcomeState().seen && readWelcomeState().usedBefore
    if (pageCame.current || osnTried || figuresTried || heardTried || welcomeOwed || osnPaused || onAir || betasHeld || betasAnswered()) return
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    setShown('betas')
  }, [asked, shown, betasTried, betasDue, toCome, osnPaused, onAir, betasHeld, osnTried, figuresTried, heardTried])
  // Answered in the other radio window while it is up here: gone.
  useEffect(() => {
    if (shown !== 'betas') return
    const told = (e: StorageEvent) => {
      if (e.key === BETAS_ANSWERED_KEY && e.newValue !== null) setShown(null)
    }
    window.addEventListener('storage', told)
    return () => window.removeEventListener('storage', told)
  }, [shown])
  const betasToCome = betas != null && !betasTried && betasDue !== false
  const launchQuiet = asked && shown == null && !((toCome || betasToCome) && !drivesAnotherStation())
  useEffect(() => {
    onLaunchQuiet?.(launchQuiet)
    // Told when it changes; the callback is App's setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launchQuiet])
  // A no is an answer at once. A yes (Continue with the box ticked) is one only once its save succeeded:
  // a failed save, which App reports, leaves the page to be offered at the next launch, not again at this one.
  const answerOsn = (ticked: readonly string[]) => {
    const onFigures = shown === 'figures'
    const onHeard = shown === 'heard'
    const join = ticked.length > 0
    const answered = () => {
      if (onFigures) {
        markOsnFiguresSeen()
        setFiguresSeen(true)
      } else if (onHeard) {
        markOsnHeardSeen()
        setHeardAnswered(true)
      } else {
        markOsnSeen()
        setOsnSeen(true)
      }
    }
    if (!join) return answered()
    setOsnTried(true)
    const save = onFigures ? figures?.onUse() : onHeard ? heard?.onUse() : welcome?.osn?.onJoin(ticked)
    void save?.then((saved) => saved && answered())
  }
  /** No is an answer at once; a Yes is one only once it was saved (App says so where it was not). */
  const answerBetas = (yes: boolean) => {
    setShown(null)
    if (!yes) return markBetasAnswered()
    void betas?.onYes().then((saved) => saved && markBetasAnswered())
  }
  /** Help ▸ Welcome: the step leads it too while the step is still unanswered and no contest pauses it. */
  const openFromHelp = () => {
    if (shown != null) return
    setOsnPage(osnLeads ? 'first' : null)
    setShown('help')
  }
  const closeWelcome = () => {
    if (shown == null) return
    // The step alone, the band figures page or the decodes page, is not the welcome: closing it marks only itself
    // (answerOsn has).
    if (shown === 'auto' || shown === 'help') markWelcomeSeen()
    setShown(null)
    if (shown === 'auto') onWelcomeClose?.('closed')
  }
  return (
    <div className="app">
      {top}
      <GlobalBar />
      <SectionRow tx={tx} onOpenWelcome={openFromHelp} onOpenAbout={() => setAbout(true)} />
      {notices}
      {/* `data-dash-rail` while the dashboard rail takes width beside the cockpit: Operate's QSO strip
          keeps its two-row arrangement then (styles.css `.cq-break`). */}
      <div className="shell" data-dash-rail={dashRail ? 'on' : undefined}>
        {children}
        <SideStage>{stage || null}</SideStage>
      </div>
      {overlays}
      <Welcome
        open={shown != null && shown !== 'betas'}
        byItself={shown === 'auto'}
        view={c?.view}
        changes={welcome?.changes ?? []}
        onClose={closeWelcome}
        onChooseTheme={() => welcome?.onChooseTheme()}
        onChooseLayout={() => welcome?.onChooseLayout()}
        onOpenGuide={() => c?.onOpenGuide()}
        onOpenWalk={c?.onOpenWalk}
        onOpenReport={c?.onOpenReport}
        osn={shown == null || shown === 'betas' ? null : shown === 'figures' || shown === 'heard' ? shown : osnPage}
        onOsnAnswer={answerOsn}
      />
      <BetaAsk open={shown === 'betas'} onAnswer={answerBetas} />
      <AboutNexus open={about} onClose={() => setAbout(false)} />
    </div>
  )
}
