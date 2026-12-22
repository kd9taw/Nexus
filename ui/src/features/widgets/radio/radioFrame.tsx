// THE PHONE AND CW FRAMES' OWN PANES, FOR THEIR BOARDS — how the Phone and CW cockpits hand a board the
// panes they build. The dials, Filter and DSP, Levels, CW's decode, the scope, the
// band activity strip and the rest are built inside the cockpit, from the cockpit's own state (its filter
// drags, its stickily-learned capabilities, its scope's span, the call in its log form) and with the
// cockpit's own handlers. A board names them by widget id; the cockpit that hosts the board provides the
// element it already built for that id, and the widget draws exactly that element.
//
// WHAT IT GUARANTEES
//   · THE SAME ELEMENT, THE SAME HANDLERS. A frame pane is the cockpit's own JSX for that pane, built once per
//     render as before, so every control in it is wired exactly as it was in the cockpit's pane region: the
//     board decides only where it stands.
//   · OUTSIDE A PHONE OR CW FRAME A FRAME PANE DRAWS NOTHING. With no provider there is no element, so a frame
//     pane on a free board, in a side stage or in a test host renders nothing at all: never a made-up radio,
//     never a control with no handler behind it.
//   · NOTHING HERE TRANSMITS OR STOPS A TRANSMISSION. The panes a cockpit may hand over are the ones that never
//     key (`RADIO_FRAME_PANES`, each registered `transmits: 'never'`): PTT, Lock, the voice keyer, the CW keys
//     and send line, VOX, Split, Tune and Stop TX are the frame's own strip and dock and have no id here.
//   · A widget the frame does not hand over (the self-fed readouts: the meters, the filter shape, the band plan)
//     draws as it does anywhere (radioBoards `renderRadioWidget`), in the one box a host draws round it.
//
// ⚠️ NO CYCLE: the registry imports this module (through the radio widgets' entries), so it imports nothing
// of the registry's; what needs the registry is radioBoards.
import { createContext, useContext, type ComponentType, type ReactNode } from 'react'
import type { CockpitWidgetProps } from '../cockpitWidgets'

/** The panes a Phone or CW cockpit hands its board, by widget id. None of them keys a transmitter. */
export const RADIO_FRAME_PANES = [
  // The head: the radio's own controls, each group a pane (the band grid on the band menu's own pick, the mode
  // buttons, the two dials with their band-plan bars, the tuning row, the filter and DSP, the levels), and the scope.
  'bandGrid',
  'modeGrid',
  'vfoA',
  'vfoB',
  'tuning',
  'filterDsp',
  'levels',
  // The Simple layout's one-line radio head, where its Simple board holds it.
  'radioHeadLine',
  'radioScope',
  // The station in the log line: the log form's own card, drawn beside the feeds.
  'contact',
  // The last contacts as the foot of the third column: the cockpit's own Recent contacts pane, as a feed there (it
  // takes the column's spare height, and its column may span the canvas's rows), under its own ⊞ tick.
  'lastContacts',
  // The canvas, both screens. (Band activity is no pane: its stations stand on the VFOs' band displays.)
  'spots',
  'needed',
  // Phone's.
  'rigscope',
  'freedv',
  // CW's.
  'decode',
  'sent',
  'copilot',
  // The boxes the operator placed in the cockpit (each a Conditions box with its own picker), and the dashboard
  // rail's boxes on a window too small for the rail: one stack, the boxes in their order.
  'cockpitBoxes',
  // Registered widgets with a self-fed form, which the cockpit replaces with its own (its call, its handlers).
  'recent',
  'stats',
  'txMetersPane',
] as const
export type RadioFramePaneId = (typeof RADIO_FRAME_PANES)[number]

/** What the cockpit hands over: its element for each pane it shows. An id absent is a pane the frame does
 *  not provide (its self-fed widget draws instead); `null` is a pane provided and not shown. */
export type RadioFramePanes = Partial<Record<RadioFramePaneId, ReactNode>>

const NONE: RadioFramePanes = Object.freeze({})
const Ctx = createContext<RadioFramePanes>(NONE)

const CallCtx = createContext<string | null | undefined>(undefined)

/** The Phone or CW frame, around its board: hands the board the cockpit's own panes, and the call in its log form
 *  once it has stood there (LogEntry `onEntryCall`, the one the cockpit's Stats pane follows), which the callsign card
 *  follows on these screens (#598). A call, never a handler: nothing here keys. */
export function RadioFrameProvider({ panes, call = null, children }: { panes: RadioFramePanes; call?: string | null; children: ReactNode }) {
  return (
    <Ctx.Provider value={panes}>
      <CallCtx.Provider value={call || null}>{children}</CallCtx.Provider>
    </Ctx.Provider>
  )
}

/** The call in the log form of the Phone or CW frame this widget stands in: null with none typed, undefined in no such
 *  frame. */
export function useRadioFrameCall(): string | null | undefined {
  return useContext(CallCtx)
}

/** A frame pane's registry component: the element the frame hands over, or nothing outside a frame. */
export function framePane(id: RadioFramePaneId): ComponentType<CockpitWidgetProps> {
  function FramePane() {
    return <>{useContext(Ctx)[id] ?? null}</>
  }
  FramePane.displayName = `FramePane(${id})`
  return FramePane
}

/** The panes the frame this widget stands in hands over (empty outside a Phone or CW frame). */
export function useRadioFramePanes(): RadioFramePanes {
  return useContext(Ctx)
}

/** Whether a widget id is one the Phone and CW frames hand over. */
export const isFramePane = (id: string): id is RadioFramePaneId => (RADIO_FRAME_PANES as readonly string[]).includes(id)
