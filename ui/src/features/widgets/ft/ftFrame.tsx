// THE FT FRAME'S HANDLERS, FOR ITS WIDGETS — what FT's board widgets (features/widgets/ft/FtWidgets) are
// handed by the operating frame they stand in, and only by it. Their DATA is self-fed (features/selfFed/ft);
// a handler that keys a transmitter can never ride a slice (the self-fed pattern's rule 6), and working a
// station does key one (a double-click: call_station_ctx enables TX and keys the period). So the frame that
// hosts the widgets provides its section's handlers here, from App's own, passed as props in its JSX where a
// reader sees what each one calls.
//
// WHAT IT GUARANTEES
//   · OUTSIDE AN FT FRAME A WIDGET IS INERT. With no provider, `onCall` does nothing, and the widgets that
//     would fill the DX call, retune or block a call do nothing either: a widget that may start a
//     transmission (`transmits: 'starts'`) can start one only where the FT frame put it, never on a free
//     board, in a side stage or in a test host. The board gate already keeps such widgets out of those
//     places; this makes the same rule hold even for a widget drawn by hand.
//   · THE RADIO LINE'S HANDLERS MOVE THE RIG AT MOST (the tier, the dial, the receive source, a
//     snapshot applied); none keys a transmitter, but for ATU on the Guided board (below).
//   · NOTHING HERE STOPS A TRANSMISSION OR ARMS ONE. There is no Stop TX, no TX enable, no Tune, no Tx row:
//     those are the frame's own strip and dock. Working a station is the one sender here, and it is
//     App's handler unchanged. The Guided card's two are the strip's and the dock's own handlers, unchanged:
//     Resend (sends the queued message again, as ↻ does) and Clear (ends the contact; not a stop). ⋯ Radio's ATU
//     on the Guided board is the strip's ATU button with the strip's handlers: it keys the rig's tuning carrier, as
//     the strip's does, and stops nothing.
import { createContext, useContext, type ReactNode } from 'react'
import type { AppSnapshot, RadioStatus, Settings, SourceKind, Tier } from '../../../types'

/** What holds a popped-out waterfall's cell on the board, named on its re-dock bar: TX On (`tx`), the radio reporting
 *  its own PTT keyed (`rig`), a tune carrier (`tune`), or another transmission or an over still finishing (`busy`). */
export type WaterfallHold = 'tx' | 'rig' | 'tune' | 'busy'

/** The hold that lasts longest, or null: TX On first (the room waits for TX Off whatever else is on the air), then the
 *  radio's own key, then a tune carrier, then anything else on the air. The same fields as OperateCockpit's hold
 *  (`isOnAir` and TX On), so a reason is given exactly while the hold stands. */
export function waterfallHold(radio: Pick<RadioStatus, 'txEnabled' | 'transmitting' | 'txBusyReason' | 'rigKeyed' | 'tuning'>): WaterfallHold | null {
  if (radio.txEnabled) return 'tx'
  if (radio.rigKeyed === true) return 'rig'
  if (radio.tuning) return 'tune'
  if (radio.transmitting || radio.txBusyReason != null) return 'busy'
  return null
}

export interface FtFrameActions {
  /** Work a decoded station (a double-click): App's handler, unchanged. THE ONE SENDER. */
  onCall: (call: string, grid?: string, message?: string, snr?: number, freq?: number) => void
  /** The Guided board's contact card: Send again is the strip's Resend (↻), and End contact the dock's Clear (F4,
   *  `clear_dx_call`), each App's or the dock's handler unchanged. Absent: the card draws neither button. */
  onResend?: () => void
  onClearContact?: () => void
  /** FT's Guided board is on screen: the radio line draws one band picker (no band chip beside it) and ATU in ⋯ Radio's
   *  drawer (the operator's picks, 2026-12-16). Absent or false on every other board. */
  guided?: boolean
  /** The radio's ATU, the strip's own handlers (a tune-up; the tuner switched out): ⋯ Radio's ATU on the Guided board.
   *  ATU keys the rig's own tuning carrier; it stops nothing. */
  onAtuTune?: () => void
  onAtuBypass?: () => void
  /** A single click on a station in the roster or the Stations list: the cockpit's own selection, which sets the
   *  backend's active peer (as the cockpit's roster always did), beside the widgets' selection bus. */
  onSelectStation?: (call: string) => void
  /** A single click on a decode: fills the dock's DX call, and shows the station in the callsign card. */
  onSelectDecode?: (call: string, grid?: string, message?: string, snr?: number) => void
  /** A decode window's Erase: the cockpit's (WSJT-X 3.0.2's Erase on that window's right-click menu), which empties
   *  that window alone and tells the loggers when it is Band Activity; and its tooltip. Absent: the window's Erase
   *  wipes that window alone, with no Clear. */
  eraseProps?: (window: 'band' | 'rx') => { onErase: () => void; eraseTitle: string }
  /** Click-to-tune: moves the RX and/or TX audio offset; keys nothing. */
  onTune?: (freqHz: number, target: 'tx' | 'rx' | 'both') => void
  /** The dock's DX call: the row the decode windows and the waterfall's labels mark. */
  dxCall?: string | null
  /** The dock's DX grid: whose Moon the Moon panel shows beside the operator's own. */
  dxGrid?: string | null
  /** The blocked calls, and the toggle (Alt+double-click). */
  ignoredCalls?: ReadonlySet<string>
  onToggleIgnore?: (call: string) => void
  /** Open the spot dialog for a call (the roster's ⋯ Spot). */
  onSpot?: (call: string) => void
  /** Open the Logbook at a call (the card's and the recent list's rows). */
  onOpenLogbook?: (call: string, id?: string | null) => void
  /** Open the Needed section (Hunt ▸ Needed): the Board button of Needed on this band. Moves no rig. Absent: no button. */
  onOpenNeeded?: () => void
  /** A box the operator kept on FT (features/widgets/ft/ftMigrate), as the cockpit draws its boxes: its frame, title,
   *  picker and ✕. Keys nothing (a box's widgets transmit nothing). Absent: the shared widget alone. */
  renderBox?: (box: string, entry: string) => ReactNode
  /** A pane's ✕: hides that widget from this window's board (the ⊞ Panels list's own untick), with the note a hide
   *  that ends something carries. Absent: no ✕. */
  paneClose?: (widget: string) => { onRemove?: () => void; hideNote?: string }
  /** Whether the frame is the view on screen: a hidden one pauses its waterfall and asks the log less. */
  active?: boolean
  /** The waterfall's own window: whether it is out in one (a re-dock bar stands in its place), or was taken off
   *  the screen, and the two moves. The window's (the cockpit's record and its listeners), never the board's.
   *  Absent: no ⧉, and the waterfall always drawn. `held`: what keeps a popped-out waterfall's cell on the board
   *  (OperateCockpit's hold), which the re-dock bar names: TX On, the radio reporting itself keyed, a tune carrier, or
   *  another transmission. Absent: nothing holds it. */
  waterfall?: { state: 'docked' | 'popped' | 'removed'; onPopOut: () => void; onRedock: () => void; held?: WaterfallHold | null }
  // ── the radio line's: each moves the rig at most, and keys nothing ──────────────────────────────
  /** Change the mode tier. */
  onTierChange?: (t: Tier) => void
  /** Move the dial (band, dial and mode as the band plan has them). */
  onSetFrequency?: (dialMhz: number, band: string, mode: string) => void
  /** Switch the receive source (the native engine or the companion over UDP). */
  onSourceChange?: (k: SourceKind) => void
  /** Apply a snapshot a radio-line call returned. */
  onSnap?: (s: AppSnapshot) => void
  /** The DXpedition role (Hound) and its one handler: the cockpit's own state, the one the strip's HOUND badge reads,
   *  so a toggle anywhere in the frame is the toggle everywhere. Absent: no Hound control. */
  specialOp?: NonNullable<Settings['specialOp']>
  onSpecialOp?: (op: NonNullable<Settings['specialOp']>) => void
}

const INERT: FtFrameActions = Object.freeze({ onCall: () => {} })

const Ctx = createContext<FtFrameActions>(INERT)

/** The FT frame, around its canvas: hands its widgets the section's handlers. */
export function FtFrameProvider({ actions, children }: { actions: FtFrameActions; children: ReactNode }) {
  return <Ctx.Provider value={actions}>{children}</Ctx.Provider>
}

/** The handlers of the FT frame this widget stands in; inert outside one (see the header). */
export function useFtFrame(): FtFrameActions {
  return useContext(Ctx)
}
