// THE HOMES — where boards are kept, as CODE. A board belongs to one home: one operating mode (the ten operating
// frames, each its own home), one section that has a board of its own (Needed, Spots, POTA/SOTA, Satellites), or
// the free-board library. The library of boards is filed by home (features/boards/boardStore), and a place on
// screen (an operating screen, Conditions, the side stage, a section, a board's own window) shows one board of
// its home.
//
// WHAT THIS MODULE GUARANTEES
//   · A HOME'S FRAME COMES FROM THIS TABLE (`homeFrame`), never from a record: an operating home's frame is that
//     mode's operating frame, and every other home's is the free frame, which has no transmit strip, no dock and
//     no sender (features/boards/frames). So nothing stored can turn a section's or a free board's home into one
//     that transmits, and a board filed under a home of another frame is not that home's board.
//   · THE LIST IS CLOSED. A home id read from storage that is not on it is not a home.
//
// Pure data: it imports the frames and nothing else.
import { FREE_FRAME_ID, OPERATING_FRAME_IDS, type FrameId, type OperatingFrameId } from './frames'

/** The sections that keep boards of their own. Each is a free-frame home. */
export const SECTION_HOME_IDS = ['section-needed', 'section-spots', 'section-pota', 'section-sats'] as const
export type SectionHomeId = (typeof SECTION_HOME_IDS)[number]

/** The free-board library: the boards Conditions, the side stage and a board's own window show. */
export const FREE_HOME_ID = FREE_FRAME_ID
export type HomeId = OperatingFrameId | typeof FREE_HOME_ID | SectionHomeId

export const HOME_IDS: readonly HomeId[] = [...OPERATING_FRAME_IDS, FREE_HOME_ID, ...SECTION_HOME_IDS]

export const isHomeId = (v: unknown): v is HomeId => typeof v === 'string' && (HOME_IDS as readonly string[]).includes(v)

/** The frame every board of a home has (see the header). */
export function homeFrame(home: HomeId): FrameId {
  return (OPERATING_FRAME_IDS as readonly string[]).includes(home) ? (home as OperatingFrameId) : FREE_FRAME_ID
}
