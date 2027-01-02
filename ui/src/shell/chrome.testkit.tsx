// TEST HOSTS FOR THE SHELL'S CHROME: the global bar and its second row, and the navigation alone,
// drawn from plain props the way a test hands them over. Each host stages the chrome slice as App
// does (features/selfFed/shell) and renders the REAL components, so a test of the bar is a test of
// what App draws.
//
// `ChromeBars` takes the screen as a `view`, or, for the tests written against the old top bar, as
// that bar's four flags, which it turns into a screen of the same kind:
//   ftScreen → Tempo · hideDigitalChrome → Phone · hideTxControls alone → Operate · none → Logbook
// (`ftScreen` was Operate until FT's radio line and strip took its tier and Tx cycle out of the row; Tempo is the FT
// screen whose row still carries them whole, so the tests of that presentation read it there.)
import type { ReactNode } from 'react'
import type { BandChannel, LinkState, OpMode, RadioStatus, RadioSummary, StationProfileChoice, Tier } from '../types'
import type { FeatureId, View } from '../features/registry'
import { sectionFeatures } from '../features/registry'
import { stageShellChrome, type DigitalMode, type ShellChrome } from '../features/selfFed/shell'
import { useCommitSlices } from '../features/selfFed/sliceStore'
import { GlobalBar, SectionRow, type ShellTx } from './ShellBars'
import { AreaNav, ModeBadge, SectionNav } from './ShellNav'

const noop = () => {}

/** Every section switched on. */
export const ALL_ON = Object.fromEntries(sectionFeatures().map((f) => [f.id, true])) as Record<FeatureId, boolean>

/** A quiet radio: every field the chrome reads, nothing keyed. */
export const QUIET_RADIO = {
  dialMhz: 14.074, band: '20m', sideband: 'USB', rigMode: 'USB', rigConfirmed: true,
  nextSlotMs: 0, txCycleAuto: true, txEven: true, txEnabled: false, txAllowed: true,
  transmitting: false, tuning: false, txBusyReason: null, rigKeyed: false, holdTxFreq: false,
  qsoRecording: false, catOk: true, clockOffsetMs: 0, timeSyncOk: true,
} as unknown as RadioStatus

interface BarsProps extends Partial<ShellTx> {
  view?: View
  hideTxControls?: boolean
  hideFrequencyControl?: boolean
  hideDigitalChrome?: boolean
  ftScreen?: boolean
  alarmCell?: boolean
  mycall?: string
  mygrid?: string
  radio?: RadioStatus
  radios?: RadioSummary[]
  radioPegged?: boolean
  onSetActiveRadio?: (id: number) => void
  stationProfiles?: StationProfileChoice[]
  activeStationProfile?: string
  stationProfileLocked?: boolean
  onSwitchStationProfile?: (id: string) => void
  onSetPegLock?: (on: boolean) => void
  link?: LinkState
  bandPlan?: BandChannel[]
  onSetFrequency?: (dialMhz: number, band: string, mode: string) => void
  onStopRecording?: () => void
  tier?: Tier
  cwReverse?: boolean
  onTierChange?: (t: Tier) => void
  onOpenGuide?: () => void
  onOpenWalk?: () => void
  onOpenReport?: () => void
  onOpenCalendar?: ShellChrome['onOpenCalendar']
  onOpenSettings?: (where: string) => void
  pluggedIn?: string
  field?: boolean
  onFieldChange?: (on: boolean) => void
  operator?: string
  operatorRoster?: string[]
  onSetOperator?: (call: string) => void
  fdActive?: boolean
  showLocalClock?: boolean
  listenLevel?: { level: number; onCommit: (level: number) => Promise<unknown> }
  /** Accepted and ignored: the NOW chips are the bar's own now. */
  nowBar?: ReactNode
  enabled?: Record<FeatureId, boolean>
  mode?: OpMode
  onSelect?: (v: View) => void
  onDigitalMode?: (m: DigitalMode) => void
  onOpenWelcome?: () => void
  onOpenAbout?: () => void
  now?: Partial<ShellChrome['now']>
}

function viewOf(p: BarsProps): View {
  if (p.view) return p.view
  if (p.ftScreen) return 'chat'
  if (p.hideDigitalChrome) return 'phone'
  if (p.hideTxControls) return 'operate'
  return 'logbook'
}

function chromeOf(p: BarsProps): ShellChrome {
  const radio = p.radio ?? QUIET_RADIO
  const tier = p.tier ?? ('FT8' as Tier)
  const link = p.link ?? ({ tier, dtSec: 0 } as unknown as LinkState)
  return {
    view: viewOf(p),
    enabled: p.enabled ?? ALL_ON,
    onSelect: p.onSelect ?? noop,
    onDigitalMode: p.onDigitalMode ?? noop,
    fdActive: p.fdActive ?? false,
    mode: p.mode ?? 'qso',
    mycall: p.mycall ?? 'KD9TAW',
    mygrid: p.mygrid ?? 'EN52',
    radio,
    link,
    tier,
    cwReverse: p.cwReverse,
    bandPlan: p.bandPlan ?? [],
    radios: p.radios,
    radioPegged: p.radioPegged,
    onSetActiveRadio: p.onSetActiveRadio,
    onSetPegLock: p.onSetPegLock,
    stationProfiles: p.stationProfiles,
    activeStationProfile: p.activeStationProfile,
    stationProfileLocked: p.stationProfileLocked,
    onSwitchStationProfile: p.onSwitchStationProfile,
    onSetFrequency: p.onSetFrequency ?? noop,
    onTierChange: p.onTierChange ?? noop,
    onStopRecording: p.onStopRecording,
    operator: p.operator,
    operatorRoster: p.operatorRoster,
    onSetOperator: p.onSetOperator,
    field: p.field,
    onFieldChange: p.onFieldChange,
    showLocalClock: p.showLocalClock,
    listenLevel: p.listenLevel,
    onOpenGuide: p.onOpenGuide ?? noop,
    onOpenWalk: p.onOpenWalk,
    onOpenReport: p.onOpenReport,
    onOpenCalendar: p.onOpenCalendar,
    onOpenSettings: p.onOpenSettings,
    pluggedIn: p.pluggedIn,
    now: {
      snap: { radio, link, mycall: p.mycall ?? 'KD9TAW', mygrid: p.mygrid ?? 'EN52' } as unknown as ShellChrome['now']['snap'],
      prop: null,
      feedHealth: null,
      connectEnabled: true,
      dxpedEnabled: true,
      ...p.now,
    },
  }
}

function txOf(p: Partial<ShellTx>): ShellTx {
  return {
    onSetTxEnabled: p.onSetTxEnabled ?? noop,
    onSetTune: p.onSetTune ?? noop,
    onHaltTx: p.onHaltTx ?? noop,
    onSetHoldTxFreq: p.onSetHoldTxFreq ?? noop,
    onSetTxEven: p.onSetTxEven ?? noop,
    onSetTxCycleAuto: p.onSetTxCycleAuto ?? noop,
  }
}

/** The global bar and its second row, as App draws them over one screen. */
export function ChromeBars(p: BarsProps) {
  stageShellChrome(chromeOf(p))
  useCommitSlices()
  return (
    <>
      <GlobalBar />
      <SectionRow tx={txOf(p)} onOpenWelcome={p.onOpenWelcome} onOpenAbout={p.onOpenAbout} />
    </>
  )
}

interface NavProps {
  view: View
  mode?: OpMode
  enabled?: Record<FeatureId, boolean>
  onSelect?: (view: View) => void
  tier?: Tier
  onDigitalMode?: (m: DigitalMode) => void
  onClubBoard?: () => void
  contest?: string
  runningContest?: string
  contestOn?: string
  pluggedIn?: string
  /** The Field Day master switch: the Club Board button shows. On unless a test turns it off. */
  clubBoard?: boolean
  now?: Partial<ShellChrome['now']>
}

/** The navigation alone: the areas, the sections of the area on screen, and the mode badge. */
export function ChromeNav(p: NavProps) {
  stageShellChrome({
    ...chromeOf({ view: p.view, mode: p.mode, enabled: p.enabled, onSelect: p.onSelect, onDigitalMode: p.onDigitalMode, tier: p.tier, now: p.now }),
    onClubBoard: p.onClubBoard,
    fdActive: p.clubBoard ?? true,
    contest: p.contest,
    runningContest: p.runningContest,
    contestOn: p.contestOn,
    pluggedIn: p.pluggedIn,
  })
  useCommitSlices()
  return (
    <>
      <AreaNav />
      <SectionNav />
      <ModeBadge />
    </>
  )
}
