// THE DIGITAL FRAMES' OWN PANES, FOR THEIR BOARDS — how the keyboard and image cockpits (RTTY, PSK, JTTY, JS8,
// Tempo, SSTV, APRS) hand a board the panes they build. A cockpit's transcript, its tuning scope, its waterfall with
// the mode's own cursors and its radio line are built inside the cockpit, from the cockpit's own state (the decoder
// it polls, the call in its log form, the netting it refuses while keyed) and with its own handlers. A board names
// them by widget id; the cockpit that hosts the board provides the element it already built for that id, and the
// widget draws exactly that element. Phone's and CW's frames do the same (their own provider, radio/radioFrame).
//
// WHAT IT GUARANTEES
//   · THE SAME ELEMENT, THE SAME HANDLERS. A frame pane is the cockpit's own JSX for that pane, built once per render
//     as before, so every control in it is wired exactly as it was in the cockpit's pane region: the board decides
//     only where it stands.
//   · OUTSIDE A DIGITAL FRAME A FRAME PANE DRAWS NOTHING. With no provider there is no element, so a frame pane on a
//     free board, in a side stage or in a test host renders nothing at all: never a made-up decoder, never a control
//     with no handler behind it.
//   · A SHARED ID THE FRAME MUST FILL ITSELF NEVER FALLS BACK. The radio line and the waterfall are registered once
//     (FT's self-fed forms), and a digital frame stands its own in their place; where it hands none over, nothing is
//     drawn, so FT's tier pills or FT's waterfall can never appear on another mode's screen (`FRAME_ONLY`).
//   · NOTHING HERE TRANSMITS OR STOPS A TRANSMISSION. The panes a cockpit may hand over are registered
//     `transmits: 'never'`: TX On, Tune, ATU, Stop TX, the mode's arming switches and its abort, the keys, the send
//     line, the latches and Esc Stop are the frame's own strip and dock and have no id here.
//
// ⚠️ NO CYCLE: the registry imports this module (through the digital widgets' entries), so it imports nothing of the
// registry's; what needs the registry is digitalBoards.
import { createContext, useContext, type ComponentType, type ReactNode } from 'react'
import type { CockpitWidgetProps } from '../cockpitWidgets'

/** The panes a digital cockpit builds itself and hands its board, by widget id. None of them keys a transmitter. */
export const DIGITAL_FRAME_PANES = [
  // RTTY: the decoded text (its head: RX armed, AFC, Re-tune, Clear) and the crossed-ellipse tuning scope.
  'rttyStream',
  'rttyTuning',
  // PSK: the decoded text (its head: RX armed, the carrier and AFC, Re-acquire, Clear).
  'pskStream',
  // JTTY: WSJT-X's two panes, All decodes (its head: RX armed, Lower case, Include time, Erase, Decode) and QSO frequency.
  'jttyAll',
  'jttyQso',
  // Tempo: the stations (App's list), the conversation's thread, band activity (App's decodes rail).
  'tempoStations',
  'tempoConversation',
  'tempoBandActivity',
  // SSTV: the picture being received (its head: Armed, Start in a mode, Start, Slant), the gallery, the composer.
  'sstvReceive',
  'sstvGallery',
  'sstvComposer',
  // APRS: the map (its toolbar: views, age, kinds, Tracks, Labels, Follow, the map's side), the stations (a row selects),
  // the messages heard, the selected station's card.
  'aprsMap',
  'aprsStations',
  'aprsMessages',
  'aprsStationCard',
  // JS8: RX (my offset and what is addressed to me), Band activity (every offset), the stations (a row's quick asks
  // send: it may start a transmission), the inbox (Reply fills the compose box; it sends nothing). Heads unchanged.
  'js8Rx',
  'js8Band',
  'js8Stations',
  'js8Inbox',
] as const
export type DigitalFramePaneId = (typeof DIGITAL_FRAME_PANES)[number]

/** Registered widgets a digital frame always fills with its own element (or nothing), never with their self-fed
 *  form, which reads FT's stores: the radio line, the waterfall with the mode's cursors, the radio's scope, the
 *  callsign card (the log form's own card, LogEntry `recallHost`), the Recent contacts and Stats panes that follow
 *  the log form's call, and the Spots and Needed boards opened on the screen's own mode. Those two are shared
 *  panels: a frame that hands neither over leaves a placed one to its box, drawn over what the window lends
 *  (digitalBoards `DigitalFrameItem`); the others draw nothing there. */
export const FRAME_ONLY: readonly string[] = ['radioLine', 'waterfall', 'rfScope', 'recall', 'recent', 'stats', 'spotsBoard', 'neededBoard']

/** What the cockpit hands over: its element for each pane it builds. An id absent is a pane the frame does not
 *  provide (a shared widget draws in its own form, a frame-only one draws nothing); `null` is provided and not shown. */
export type DigitalFramePanes = Readonly<Record<string, ReactNode>>

const NONE: DigitalFramePanes = Object.freeze({})
const Ctx = createContext<DigitalFramePanes>(NONE)

/** A digital frame, around its board: hands the board the cockpit's own panes, and the frame its side inset
 *  (`.digital-screen`, cockpit-panes.css: no box of its own). */
export function DigitalFrameProvider({ panes, children }: { panes: DigitalFramePanes; children: ReactNode }) {
  return (
    <Ctx.Provider value={panes}>
      <div className="digital-screen">{children}</div>
    </Ctx.Provider>
  )
}

/** The panes the frame this widget stands in hands over (empty outside a digital frame). */
export function useDigitalFramePanes(): DigitalFramePanes {
  return useContext(Ctx)
}

/** A frame pane's registry component: the element the frame hands over, or nothing outside a frame. */
export function digitalFramePane(id: DigitalFramePaneId): ComponentType<CockpitWidgetProps> {
  function DigitalFramePane() {
    return <>{useContext(Ctx)[id] ?? null}</>
  }
  DigitalFramePane.displayName = `DigitalFramePane(${id})`
  return DigitalFramePane
}

/** Whether a widget id is one a digital frame fills with its own element. */
export const isDigitalFramePane = (id: string): boolean => (DIGITAL_FRAME_PANES as readonly string[]).includes(id) || FRAME_ONLY.includes(id)
