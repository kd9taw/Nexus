// WHERE THE RADIO LINE'S TOOLS STAND — one home per tool group, decided by a pure function of the frame's
// width class, what the board holds and whether the shell offers its slot. Never by measuring content, so a
// tool cannot move because a label grew or a state changed: only a width class, a board edit or the window
// moving the frame between screens moves it.
//
//   · DECODE TOOLS (decode depth, the Rx and Tx offsets, Decode): in the radio line from lg; narrower, in
//     the waterfall's title bar where the board holds a waterfall; else in the radio line's More ▾.
//   · STATION TOOLS (● Rec, Hound, the signal source, Spot, the amplifier, Drive): in the radio line from xl;
//     at md and lg, in the shell's second row when this frame is the window's main screen (the shell has its
//     slot to offer); else in the radio line's More ▾. Measured on the real screen at 1920×1080 (lg) in
//     English: the line's band, tiers, dial, step and Split with the decode tools leave no room for them.
//   · WHERE THE LINE IS COMPACT (its placement's form, features/widgets/formOption) it is one row of the band, the
//     tier pills, the dial and ⋯ Radio, at every width: the decode tools stand in the waterfall's own ⚙ sheet where
//     the board holds a waterfall, else in the line's ⋯ Radio drawer; the station tools stand in the drawer.
// A tool has exactly one home at a time: what is not drawn in a home is not drawn there at all.
import type { BoardTier } from '../../boards/boardGrid'

export type DecodeToolsHome = 'line' | 'waterfall' | 'more' | 'drawer'
export type StationToolsHome = 'line' | 'shell' | 'more' | 'drawer'

export interface ToolHomes {
  decode: DecodeToolsHome
  station: StationToolsHome
}

const WIDE: ReadonlySet<BoardTier> = new Set<BoardTier>(['lg', 'xl', 'xxl', 'xxxl'])
/** Where the station tools fit in the line too. */
const WIDEST: ReadonlySet<BoardTier> = new Set<BoardTier>(['xl', 'xxl', 'xxxl'])
/** Where the station tools stand in the shell's row when it offers its slot. */
export const SHELL_TIERS: ReadonlySet<BoardTier> = new Set<BoardTier>(['md', 'lg'])

/** The homes of the radio line's two tool groups (see the header). An unknown width class is the
 *  narrowest reading: nothing is placed on a line that may not hold it. */
export function toolHomes(frameTier: BoardTier | null, widgetsOnBoard: ReadonlySet<string>, hasShellSlot: boolean, compact = false): ToolHomes {
  if (compact) return { decode: widgetsOnBoard.has('waterfall') ? 'waterfall' : 'drawer', station: 'drawer' }
  const wide = frameTier != null && WIDE.has(frameTier)
  return {
    decode: wide ? 'line' : widgetsOnBoard.has('waterfall') ? 'waterfall' : 'more',
    station: frameTier != null && WIDEST.has(frameTier) ? 'line' : frameTier != null && SHELL_TIERS.has(frameTier) && hasShellSlot ? 'shell' : 'more',
  }
}
