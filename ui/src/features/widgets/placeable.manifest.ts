// THE PLACEABLE MANIFEST — every panel a board may hold, by name: its id, whether it may start a
// transmission, and the frames it may stand in. ONE frozen literal list, written out by hand.
//
// WHAT THIS MODULE GUARANTEES
//   · PLACEABLE MEANS LISTED HERE. The widget registry (features/widgets/registry `buildWidgets`)
//     takes an entry of its source lists only where this list has the same id with the same transmit
//     class and the same frames; anything else is left out of the registry, and so out of the board
//     catalogue, the palette, every import and every stored board. An entry added to a source list
//     alone does not exist for a board.
//   · THE REGISTRY EQUALS THIS LIST, exactly and in this order, or CI is red (registry.test.tsx). So a
//     new panel, a panel that changes where it may stand, and above all a panel that becomes a sender
//     are each a visible one-line change to THIS file, which is read for transmit safety.
//   · IT IS AN ALLOW-LIST, NOT A WORD LIST. A transmit or stop control (PTT, Stop TX, Tune, TX On/Off,
//     send, abort, the macros, the Tx rows, the voice keyer, the TX latch) is not placeable because it
//     is not here, whatever it is called. The word guards (features/panelState `STOP_CONTROL_WORDS`,
//     features/boards/frames `FRAME_TX_WORDS`) stay as a second net; a word list can miss the next word.
//   · A SENDER (`starts`) is also on its frame's closed list (features/boards/frames `FRAME_SENDERS`);
//     the board catalogue refuses one that is not.
//
// Pure data: it imports the frame ids' type and nothing else, so nothing a panel does can reach it.
import type { FrameId } from '../boards/frames'

/** One placeable panel (see the header). */
export interface PlaceableEntry {
  readonly id: string
  /** `starts`: it may start a transmission, in its own frame only. `never`: it transmits nowhere. */
  readonly transmits: 'never' | 'starts'
  /** The frames it may stand in; `any`: every frame its transmit class allows. */
  readonly frames: 'any' | readonly FrameId[]
}

const LIST = [
  // The shared panels (features/sharedPanes): the Conditions boxes. None transmits; each may stand in any frame.
  { id: 'advisory', transmits: 'never', frames: 'any' },
  { id: 'bandAdvisor', transmits: 'never', frames: 'any' },
  { id: 'selection', transmits: 'never', frames: 'any' },
  { id: 'outlook', transmits: 'never', frames: 'any' },
  { id: 'openings', transmits: 'never', frames: 'any' },
  { id: 'openingsLog', transmits: 'never', frames: 'any' },
  { id: 'spacewx', transmits: 'never', frames: 'any' },
  { id: 'getout', transmits: 'never', frames: 'any' },
  { id: 'bestband', transmits: 'never', frames: 'any' },
  { id: 'activityMatrix', transmits: 'never', frames: 'any' },
  { id: 'beacons', transmits: 'never', frames: 'any' },
  { id: 'insights', transmits: 'never', frames: 'any' },
  { id: 'chase', transmits: 'never', frames: 'any' },
  { id: 'greyline', transmits: 'never', frames: 'any' },
  { id: 'bandHours', transmits: 'never', frames: 'any' },
  { id: 'esNowcast', transmits: 'never', frames: 'any' },
  { id: 'measuredMuf', transmits: 'never', frames: 'any' },
  { id: 'chaseFeed', transmits: 'never', frames: 'any' },
  { id: 'satPasses', transmits: 'never', frames: 'any' },
  { id: 'rotor', transmits: 'never', frames: 'any' },
  { id: 'contests', transmits: 'never', frames: 'any' },
  { id: 'awards', transmits: 'never', frames: 'any' },
  { id: 'bandScope', transmits: 'never', frames: 'any' },
  { id: 'amp', transmits: 'never', frames: 'any' },
  { id: 'kpOutlook', transmits: 'never', frames: 'any' },
  { id: 'bandTiles', transmits: 'never', frames: 'any' },
  { id: 'clock', transmits: 'never', frames: 'any' },
  { id: 'spotsBoard', transmits: 'never', frames: 'any' },
  { id: 'pota', transmits: 'never', frames: 'any' },
  { id: 'neededBoard', transmits: 'never', frames: 'any' },
  { id: 'operators', transmits: 'never', frames: 'any' },
  { id: 'activation', transmits: 'never', frames: 'any' },
  { id: 'pathDay', transmits: 'never', frames: 'any' },
  { id: 'pathRegions', transmits: 'never', frames: 'any' },
  { id: 'bestTimes', transmits: 'never', frames: 'any' },
  // Conditions v2's boxes (features/sharedPanes): placeable like every other Conditions box, so they stay on
  // Conditions' own boards and may be added to any board.
  { id: 'reach', transmits: 'never', frames: 'any' },
  { id: 'contestRate', transmits: 'never', frames: 'any' },
  { id: 'contestMults', transmits: 'never', frames: 'any' },
  { id: 'satTimeline', transmits: 'never', frames: 'any' },
  { id: 'satNext', transmits: 'never', frames: 'any' },
  { id: 'coming', transmits: 'never', frames: 'any' },
  { id: 'bandLadder', transmits: 'never', frames: 'any' },
  { id: 'satDoppler', transmits: 'never', frames: 'any' },
  { id: 'heardNear', transmits: 'never', frames: 'any' },
  // The Open Spotting Network's band figures: lists of figures, with no control that reaches the rig.
  { id: 'osnBands', transmits: 'never', frames: 'any' },
  { id: 'osnDxcc', transmits: 'never', frames: 'any' },
  { id: 'osnReach', transmits: 'never', frames: 'any' },
  // FT's own panes (features/widgets/cockpitWidgets). The five that work a station on a double-click are FT's senders
  // (features/boards/frames `FRAME_SENDERS`) and stand in the FT frame only.
  { id: 'radioLine', transmits: 'never', frames: ['ft', 'rtty', 'psk', 'jtty', 'js8', 'tempo', 'sstv', 'aprs'] },
  { id: 'waterfall', transmits: 'never', frames: ['ft', 'rtty', 'psk', 'jtty', 'js8', 'tempo', 'sstv', 'free'] },
  { id: 'rfScope', transmits: 'never', frames: ['ft', 'rtty', 'psk', 'jtty', 'js8', 'tempo', 'sstv', 'free'] },
  { id: 'callRoster', transmits: 'starts', frames: ['ft'] },
  { id: 'bandActivity', transmits: 'starts', frames: ['ft'] },
  { id: 'rxfreq', transmits: 'starts', frames: ['ft'] },
  { id: 'neededBand', transmits: 'starts', frames: ['ft'] },
  // The Guided board's four (features/widgets/ft/guided): Call, Answer and a row's double-click are the roster's own call,
  // Send again the strip's Resend. End contact is the dock's Clear. None is a stop control.
  { id: 'guidedContact', transmits: 'starts', frames: ['ft'] },
  { id: 'guidedCallers', transmits: 'starts', frames: ['ft'] },
  { id: 'guidedWorkable', transmits: 'starts', frames: ['ft'] },
  { id: 'guidedWatching', transmits: 'starts', frames: ['ft'] },
  // The moonbounce figures (features/widgets/ft/MoonPanel): it reads, and moves no radio.
  { id: 'moon', transmits: 'never', frames: ['ft'] },
  { id: 'stations', transmits: 'starts', frames: ['ft'] },
  { id: 'recall', transmits: 'never', frames: 'any' },
  { id: 'stats', transmits: 'never', frames: 'any' },
  { id: 'recent', transmits: 'never', frames: 'any' },
  { id: 'txMetersPane', transmits: 'never', frames: ['ft', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'js8', 'tempo', 'sstv', 'free'] },
  // The Phone and CW radio panes and readouts (features/widgets/radio/radioWidgetEntries). None transmits: PTT, Lock, the
  // voice keyer, the CW keys and send line, VOX, Split, Tune and Stop TX are the frame's strip and dock.
  { id: 'meterNeedle', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'meterBars', transmits: 'never', frames: ['phone', 'cw', 'free'] },
  { id: 'filterShape', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'bandPlan', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'bandGrid', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'modeGrid', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'vfoA', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'vfoB', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'tuning', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'filterDsp', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'levels', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'contact', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'lastContacts', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'radioHeadLine', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'radioScope', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'spots', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'needed', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'rigscope', transmits: 'never', frames: ['phone'] },
  { id: 'freedv', transmits: 'never', frames: ['phone'] },
  { id: 'decode', transmits: 'never', frames: ['cw'] },
  { id: 'sent', transmits: 'never', frames: ['cw'] },
  { id: 'copilot', transmits: 'never', frames: ['cw'] },
  { id: 'cockpitBoxes', transmits: 'never', frames: ['phone', 'cw'] },
  { id: 'compass', transmits: 'never', frames: 'any' },
  // The keyboard and image screens' own panes (features/widgets/digital/digitalWidgets). Tempo's three and JS8's
  // station list are their frames' senders; they stand in their own frame only.
  { id: 'rttyStream', transmits: 'never', frames: ['rtty'] },
  { id: 'rttyTuning', transmits: 'never', frames: ['rtty'] },
  { id: 'pskStream', transmits: 'never', frames: ['psk'] },
  { id: 'jttyAll', transmits: 'never', frames: ['jtty'] },
  { id: 'jttyQso', transmits: 'never', frames: ['jtty'] },
  { id: 'tempoStations', transmits: 'starts', frames: ['tempo'] },
  { id: 'tempoConversation', transmits: 'starts', frames: ['tempo'] },
  { id: 'tempoBandActivity', transmits: 'starts', frames: ['tempo'] },
  { id: 'sstvReceive', transmits: 'never', frames: ['sstv'] },
  { id: 'sstvGallery', transmits: 'never', frames: ['sstv'] },
  { id: 'sstvComposer', transmits: 'never', frames: ['sstv'] },
  { id: 'aprsMap', transmits: 'never', frames: ['aprs'] },
  { id: 'aprsStations', transmits: 'never', frames: ['aprs'] },
  { id: 'aprsMessages', transmits: 'never', frames: ['aprs'] },
  { id: 'aprsStationCard', transmits: 'never', frames: ['aprs'] },
  { id: 'js8Rx', transmits: 'never', frames: ['js8'] },
  { id: 'js8Band', transmits: 'never', frames: ['js8'] },
  { id: 'js8Stations', transmits: 'starts', frames: ['js8'] },
  { id: 'js8Inbox', transmits: 'never', frames: ['js8'] },
  // The Conditions map and the sections' tables and places (features/widgets/cockpitWidgets): free boards only, but
  // for the map, which may stand in any frame.
  { id: 'conditionsMap', transmits: 'never', frames: 'any' },
  { id: 'neededTable', transmits: 'never', frames: ['free'] },
  { id: 'spotsTable', transmits: 'never', frames: ['free'] },
  { id: 'bandMap', transmits: 'never', frames: ['free'] },
  { id: 'otaHunt', transmits: 'never', frames: ['free'] },
  { id: 'otaActivate', transmits: 'never', frames: ['free'] },
  { id: 'satSchedule', transmits: 'never', frames: ['free'] },
  { id: 'satPass', transmits: 'never', frames: ['free'] },
  { id: 'satRadio', transmits: 'never', frames: ['free'] },
  { id: 'satLog', transmits: 'never', frames: ['free'] },
  { id: 'satBirds', transmits: 'never', frames: ['free'] },
  { id: 'satGlobe', transmits: 'never', frames: ['free'] },
] as const satisfies readonly PlaceableEntry[]

function freeze(e: PlaceableEntry): PlaceableEntry {
  return Object.freeze({ ...e, frames: e.frames === 'any' ? e.frames : Object.freeze([...e.frames]) })
}

/** Every placeable panel, in the registry's order. Frozen through: nothing can add to it at run time. */
export const PLACEABLE: readonly PlaceableEntry[] = Object.freeze(LIST.map(freeze))

/** A manifest as the registry reads it: the entry for an id, or undefined for a panel that is not placeable. */
export function manifestIndex(list: readonly PlaceableEntry[]): ReadonlyMap<string, PlaceableEntry> {
  return new Map(list.map((e) => [e.id, e]))
}

/** Whether a source-list entry says exactly what its manifest line says: the same transmit class and the
 *  same frames (as a set: a frame list's order carries no meaning). */
export function matchesManifest(line: PlaceableEntry, entry: { transmits: string; frames: 'any' | readonly string[] }): boolean {
  if (line.transmits !== entry.transmits) return false
  if (line.frames === 'any' || entry.frames === 'any') return line.frames === entry.frames
  const a = [...line.frames].sort()
  const b = [...entry.frames].sort()
  return a.length === b.length && a.every((f, i) => f === b[i])
}
