// THE SHELL'S CHROME, SELF-FED (features/selfFed/sliceStore's pattern): everything the global bar and
// its second row read that is not a transmit handler. App stages ONE object where it has built the
// values; the bar and the row read it here instead of taking forty props, so a value main adds for
// the chrome is one more field of this object and one line in App, in one bounded place.
//
// ⛔ NO HANDLER THAT KEYS OR STOPS A TRANSMITTER, OR SETS WHEN ONE KEYS, RIDES THIS SLICE (the pattern's
// rule 6). TX On/Off, Tune, Stop TX, Hold Tx and the FT period buttons take their handlers as props,
// straight from App (shell/AppShell `tx`), so a reader of the JSX sees what each button calls. What
// rides here moves the rig or the screen at most: the dial, the mode tier, the section on screen.
import type {
  AppSnapshot,
  BandChannel,
  FeedHealth,
  LinkState,
  OpMode,
  PropagationSnapshot,
  RadioStatus,
  RadioSummary,
  StationProfileChoice,
  Tier,
} from '../../types'
import type { FeatureId, View } from '../registry'
import { sliceStore } from './sliceStore'

/** The cockpits grouped as digital modes in the navigation (FT · Tempo · RTTY · PSK · JTTY · SSTV ·
 *  APRS · JS8): what App's digital-mode handler is asked for. */
export type DigitalMode = 'digital' | 'tempo' | 'rtty' | 'psk' | 'jtty' | 'sstv' | 'aprs' | 'js8'

export interface ShellChrome {
  // ── where the operator is ────────────────────────────────────────────────────────────────────
  /** The section on screen. */
  view: View
  /** The Features switches: a section switched off has no button. */
  enabled: Record<FeatureId, boolean>
  /** Open a section (the voice and key cockpits and every non-operating section). */
  onSelect: (view: View) => void
  /** Open a digital cockpit, through App's digital-mode handler. */
  onDigitalMode: (m: DigitalMode) => void
  /** Open the club band board in its own window. */
  onClubBoard?: () => void
  /** Open a section's own window, the section on screen staying (features/popOutScreens). `screen` is its button's name. */
  onPopOut?: (view: View, screen: string) => void
  /** The Field Day master switch: the Club Board button shows, and the operator chip stays up. */
  fdActive: boolean
  /** The picked contest's own name, for the Contest section's tooltip. */
  contest?: string
  /** The operating mode the snapshot reports, the running contest's rules-file id, and the picked
   *  contest's while its switch is on: the mode badge reads all three. */
  mode: OpMode
  runningContest?: string
  contestOn?: string

  // ── the station ──────────────────────────────────────────────────────────────────────────────
  mycall: string
  mygrid: string
  radio: RadioStatus
  link: LinkState
  tier: Tier
  /** Settings ▸ CW ▸ reverse CW: the CW screen's mode readout says CW-R, and judges the rig by it (#593). */
  cwReverse?: boolean
  bandPlan: BandChannel[]
  radios?: RadioSummary[]
  radioPegged?: boolean
  onSetActiveRadio?: (id: number) => void
  onSetPegLock?: (on: boolean) => void
  stationProfiles?: StationProfileChoice[]
  activeStationProfile?: string
  stationProfileLocked?: boolean
  onSwitchStationProfile?: (id: string) => void
  /** Move the dial (the bar's frequency control). */
  onSetFrequency: (dialMhz: number, band: string, mode: string) => void
  onTierChange: (t: Tier) => void
  onStopRecording?: () => void

  // ── the bar's own chips ──────────────────────────────────────────────────────────────────────
  operator?: string
  operatorRoster?: string[]
  onSetOperator?: (call: string) => void
  field?: boolean
  onFieldChange?: (on: boolean) => void
  showLocalClock?: boolean
  listenLevel?: { level: number; onCommit: (level: number) => Promise<unknown> }
  onOpenGuide: () => void
  onOpenWalk?: () => void
  /** Help ▸ Report a problem… (components/ReportProblemDialog). Main window only. */
  onOpenReport?: () => void
  /** A contest reminder was pressed: the Calendar screen on that contest. Absent, no reminder is drawn. */
  onOpenCalendar?: (at: import('../../components/CalendarView').CalendarPick) => void
  /** Open Settings at a section id (`''`: Settings plainly): the gear in the second row. */
  onOpenSettings?: (where: string) => void
  /** A radio was plugged in while a contest runs (usePlugInMessage): the words of a dot on Settings. */
  pluggedIn?: string

  // ── the NOW chips ────────────────────────────────────────────────────────────────────────────
  now: {
    snap: AppSnapshot
    prop: PropagationSnapshot | null
    feedHealth: FeedHealth | null
    connectEnabled: boolean
    dxpedEnabled: boolean
    emphasis?: 'qso' | 'needs' | 'rate' | 'openings' | 'activation'
    rail?: { on: boolean; onToggle: () => void }
  }
}

const chrome = sliceStore<ShellChrome>()

/** App, during its render, where it has the values (see sliceStore `stage`). */
export function stageShellChrome(c: ShellChrome | undefined): void {
  chrome.stage(c)
}

/** Outside a render (a test host, a probe page): the chrome, readers told at once. */
export function publishShellChrome(c: ShellChrome | undefined): void {
  chrome.publish(c)
}

/** The chrome, in the bar and its row. Undefined before App stages it: they draw nothing then. */
export function useShellChrome(): ShellChrome | undefined {
  return chrome.use()
}
