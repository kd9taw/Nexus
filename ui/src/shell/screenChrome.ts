// WHAT THE SHELL'S CHROME DRAWS ON EACH SCREEN — one table, pure (no React), so the whole of it is
// tested in node (screenChrome.test.ts) and no screen's stop line depends on a prop someone forgot to
// pass. The global bar and its second row read it (ShellBars).
import { ALARM_CELL_VIEWS } from '../features/alarmCellViews'
import type { View } from '../features/registry'
import { areaById, areaOf } from './areas'

/** What the chrome draws on one screen. */
export interface ScreenChrome {
  /** The second row is drawn. Conditions has none: its own board row stands there. */
  row: boolean
  /** Operate and Tempo: the mode tier, the Tx cycle and the slot timing ride the row whole, at
   *  every size. */
  ft: boolean
  /** The mode tier's menu and the Tx cycle are in the row: Tempo, and every screen whose row carries the
   *  transmit buttons. The top bar drew them on those screens, and a control the operator had on a screen
   *  stays on it until its removal has the maintainer's yes. Off the FT screens they are compact. Not on
   *  FT (Operate): its radio line carries the tier and its strip the Tx period, each one home. */
  tierTools: boolean
  /** The slot timing (the slot clock, Sync with Repair clock, DT) is in the row: the FT screens, and every
   *  screen whose row carries the transmit buttons (drawn from md up there, as the top bar drew it). */
  slotTiming: boolean
  /** …with the countdown to the next slot in it: every screen with slot timing. FT too, though its strip's period
   *  cell counts down as well: 1.25.1 drew FT a large countdown in the top bar, and the strip's small "next Ns" alone
   *  was too hard to find (#603). */
  slotCountdown: boolean
  /** The bar's dial is the frequency CONTROL (band menu, editable readout). Off where the screen
   *  has its own frequency authority, and there the bar shows the dial as text. */
  dialControl: boolean
  /** TX Off, Tune, Stop TX and Hold Tx are at the right end of the row. */
  txCluster: boolean
  /** Stop TX alone is at the right end of the row (Satellites). */
  stopTx: boolean
  /** The screen's TX strip draws the transmitter alarm cell, so the bar's lane may be cut. */
  alarmCell: boolean
  /** The row holds a place for the screen's board tools (⊞ Panels and its kind): the screens drawn in a board
   *  frame (FT, Phone, CW, and the digital screens framed so far). Nothing is drawn there until the screen's frame
   *  claims it (shell/shellSlots). The same screens hold the mode tools' place (FT's radio line's station tools, a
   *  digital strip's rotor at md). */
  boardTools: boolean
}

// THE COCKPITS, each with a transmit strip of its own that carries its stop line: the row draws no
// transmit buttons over them.
export const COCKPITS: ReadonlySet<View> = new Set<View>(['operate', 'chat', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8'])

/**
 * One screen's chrome. The whole table, so no screen's stop line depends on a prop someone forgot.
 *
 * ⚠️ THE TRANSMIT BUTTONS. Every screen without a cockpit has the four in the row, with two exceptions
 * that are rulings, not omissions:
 *   · Conditions has no radio control at all (the operator: "remove all radio control from
 *     connect"); a transmission there is stopped by Esc or by leaving the screen.
 *   · Satellites has Stop TX alone (`stopTx`, the operator 2026-12-29): the bird's own surfaces are the
 *     frequency and transmit authority there and nothing on it starts a transmission, but one started
 *     elsewhere can be on the air while it is on show.
 * ⚠️ THE CONTEST SCREEN IS DELIBERATELY NOT A COCKPIT HERE. It is the setup, score and log screen,
 * and draws no header of its own with a Stop TX on it; contest contacts are made in the cockpits.
 * Taking the row's buttons from it would take the only stop on the screen from an operator parked
 * on the scoreboard while the rig is keyed from somewhere else.
 */
/** The keyboard and image screens drawn in a board frame (step six of the redesign), one at a time as each lands.
 *  APRS is among them for its board control (it has no ⊞ Panels list). */
const DIGITAL_FRAMED: ReadonlySet<View> = new Set<View>(['rtty', 'psk', 'jtty', 'sstv', 'js8', 'aprs'])

export function chromeFor(view: View): ScreenChrome {
  const cockpit = COCKPITS.has(view)
  const row = !areaById(areaOf(view)).noRow
  const ft = view === 'operate' || view === 'chat'
  const txCluster = row && !cockpit && view !== 'sats'
  return {
    row,
    ft,
    tierTools: (ft && view !== 'operate') || txCluster,
    slotTiming: ft || txCluster,
    slotCountdown: true,
    // Satellites: the transponder cards and the passband strip ARE the frequency authority there (a
    // band menu offering 14.074 beside a bird on 435 MHz was an operator report). Conditions: no
    // radio control.
    dialControl: !cockpit && view !== 'sats' && view !== 'connect',
    txCluster,
    stopTx: view === 'sats',
    alarmCell: ALARM_CELL_VIEWS.has(view),
    // (Satellites too: its board is edited from the row, features/sections/SectionBoard.)
    boardTools: ft || view === 'phone' || view === 'cw' || DIGITAL_FRAMED.has(view) || view === 'sats',
  }
}
