// THE FRAMES — the chrome a board sits in, as CODE. A board names its frame by id and nothing more:
// which parts a frame has, their order, and whether it can transmit are read from this table, never
// from a board, an import or a stored record.
//
// WHAT THIS MODULE GUARANTEES
//   · An OPERATING frame (one per operating section) always has, top to bottom: THE HEAD, the
//     transmit strip, THE CANVAS, the dock. The head and the canvas are the two parts a board
//     arranges: the head holds what stands above the strip (the radio line, the waterfall, a
//     scope), the canvas the feeds. The transmit strip and the dock are frame, drawn by the
//     section's own code (features/boards/BoardFrame takes them as required props), so a board
//     cannot exist in an operating frame without them and cannot say anything about them. The
//     strip's place is "after the head", whatever the head holds: an empty head puts it at the top.
//   · A FREE frame is a canvas and nothing else. It has no transmit strip and no dock, and only
//     widgets that never transmit may stand in it (features/boards/boardSchema `widgetAllowed`).
//   · THE STOP LINE, BY CONSTRUCTION. No frame part has an id in any widget catalogue, so no board
//     can name, move or hide one. The part names below are also on the list of words a widget id
//     may never be (boardSchema `namesTxControl`), next to the pane vocabularies' own list.

/** The operating sections, one frame each. */
export const OPERATING_FRAME_IDS = ['phone', 'cw', 'ft', 'tempo', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8'] as const
export type OperatingFrameId = (typeof OPERATING_FRAME_IDS)[number]

/** The one frame that cannot transmit: a canvas in a window, a side stage or a non-operating section. */
export const FREE_FRAME_ID = 'free'
export type FrameId = OperatingFrameId | typeof FREE_FRAME_ID

export const FRAME_IDS: readonly FrameId[] = [...OPERATING_FRAME_IDS, FREE_FRAME_ID]

/** The parts of a frame, in the order they stand. `head` and `canvas` are the ones a board arranges. */
export type FramePart = 'head' | 'strip' | 'canvas' | 'dock'

export interface FrameSpec {
  readonly id: FrameId
  /** `operating`: has a transmit strip and a dock, and may host widgets that start a transmission in
   *  this section. `free`: a canvas alone; nothing in it transmits. */
  readonly kind: 'operating' | 'free'
  /** The frame's parts, top to bottom. */
  readonly parts: readonly FramePart[]
  /** Phone and CW share the radio strip; the digital sections have the one-line radio line. Which
   *  radio widget the section's head shows; the head itself is the board's. */
  readonly radio?: 'strip' | 'line'
}

const OPERATING_PARTS: readonly FramePart[] = ['head', 'strip', 'canvas', 'dock']

const operating = (id: OperatingFrameId, radio: 'strip' | 'line', parts = OPERATING_PARTS): FrameSpec => ({
  id,
  kind: 'operating',
  parts,
  radio,
})

export const FRAMES: Readonly<Record<FrameId, FrameSpec>> = {
  phone: operating('phone', 'strip'),
  cw: operating('cw', 'strip'),
  ft: operating('ft', 'line'),
  tempo: operating('tempo', 'line'),
  rtty: operating('rtty', 'line'),
  psk: operating('psk', 'line'),
  jtty: operating('jtty', 'line'),
  sstv: operating('sstv', 'line'),
  aprs: operating('aprs', 'line'),
  js8: operating('js8', 'line'),
  free: { id: 'free', kind: 'free', parts: ['canvas'] },
}

export function isFrameId(v: unknown): v is FrameId {
  return typeof v === 'string' && (FRAME_IDS as readonly string[]).includes(v)
}

export function isOperatingFrame(id: FrameId): id is OperatingFrameId {
  return FRAMES[id].kind === 'operating'
}

/** Every word that names a part of a frame's transmit chrome. A widget id that normalises to one
 *  (lower-case letters only) is refused: see boardSchema `namesTxControl`. */
export const FRAME_TX_WORDS = [
  'dock',
  'txdock',
  'strip',
  'txstrip',
  'transmitstrip',
  'txcluster',
  'holdtx',
  'txoff',
  'txon',
  // What the strip and the dock hold, by the words on them.
  'tx',
  'transmit',
  'send',
  'macro',
  'macros',
  'atu',
] as const
