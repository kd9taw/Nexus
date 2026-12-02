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
import { useEffect, useState, type ReactNode } from 'react'
import { isOnAir } from '../types'
import { useShellChrome } from '../features/selfFed/shell'
import { GlobalBar, SectionRow, type ShellTx } from './ShellBars'
import { SideStage } from './SideStage'
import { WhatMoved } from './WhatMoved'
import { markMovedSeen, readMovedState, shouldOfferWhatMoved } from './whatMovedRows'
import { MakeYours } from './MakeYours'
import { markLookSeen, readLookState, shouldOfferMakeYours } from './makeYoursRule'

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
  /** Whether the "what moved" guide opened by itself at this launch, once, when it is decided. */
  onMovedDecided?: (opened: boolean) => void
  /** The "what moved" guide was closed (a notice that waits for it can open now). */
  onMovedClose?: () => void
  /** Open the theme gallery (Settings ▸ Appearance ▸ Theme): the "Make Nexus yours" card's way on. */
  onOpenLook?: () => void
  /** The "Make Nexus yours" card waits while this is true: the one-time UI scale reset is not settled
   *  yet (useZoomResetNotice's `busy`), so the two notices never stand on each other. */
  lookWaits?: boolean
}

export function AppShell({ tx, top, notices, dashRail = false, children, stage, overlays, onMovedDecided, onMovedClose, onOpenLook, lookWaits = false }: Props) {
  const c = useShellChrome()
  // THE "WHAT MOVED" GUIDE: by itself once, at launch, for an operator who used Nexus before; never
  // over a running contest or a transmission (it waits for the next launch). From Help at any time.
  const [moved, setMoved] = useState(false)
  // THE "MAKE NEXUS YOURS" CARD (makeYoursRule.ts): once, at launch, for the same operator, on the same
  // terms. `look` is "due this launch"; it is drawn only once the guide above is put away, and after
  // App's one-time UI scale reset notice (`lookWaits`), so no two of them ever stand on each other.
  const [look, setLook] = useState(false)
  const [asked, setAsked] = useState(false)
  const ready = c != null
  const contestRunning = c?.mode === 'fieldDay'
  const onAir = c != null && isOnAir(c.radio)
  useEffect(() => {
    if (!ready || asked) return
    setAsked(true)
    const open = shouldOfferWhatMoved({ ...readMovedState(), contestRunning, onAir })
    if (open) setMoved(true)
    onMovedDecided?.(open)
    if (shouldOfferMakeYours({ ...readLookState(), contestRunning, onAir })) setLook(true)
    // `onMovedDecided` is told once, with the launch's decision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, asked, contestRunning, onAir])
  // Operating that begins while the card waits its turn, or while it is open, takes it away at once,
  // unmarked: a dialog must not stand over a transmission or a running contest, and the next launch
  // offers it again.
  useEffect(() => {
    if (look && (contestRunning || onAir)) setLook(false)
  }, [look, contestRunning, onAir])
  const closeLook = (choose: boolean) => {
    markLookSeen()
    setLook(false)
    if (choose) onOpenLook?.()
  }
  const closeMoved = () => {
    markMovedSeen()
    setMoved(false)
    onMovedClose?.()
  }
  return (
    <div className="app">
      {top}
      <GlobalBar />
      <SectionRow tx={tx} onOpenMoved={() => setMoved(true)} />
      {notices}
      {/* `data-dash-rail` while the dashboard rail takes width beside the cockpit: Operate's QSO strip
          keeps its two-row arrangement then (styles.css `.cq-break`). */}
      <div className="shell" data-dash-rail={dashRail ? 'on' : undefined}>
        {children}
        <SideStage>{stage || null}</SideStage>
      </div>
      {overlays}
      <WhatMoved open={moved} onClose={closeMoved} />
      <MakeYours open={look && !moved && !lookWaits} onChoose={() => closeLook(true)} onDismiss={() => closeLook(false)} />
    </div>
  )
}
