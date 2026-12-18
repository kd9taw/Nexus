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
//   · CLARIFIERS (RIT and XIT, the tuning strip's last two groups): in the line, except at md and lg, where they
//     stand in the line's More ▾. Measured on the real screen at 1280×720 and 1366×768 at 100 % in English: the
//     band, tiers, dial, step and Split need 1436 px on a 1248 / 1334 px row, and SPLIT's − and + were cut at its
//     end; the clarifiers' ~256 px are what brings the row inside. At 1920×1080 (lg) the line with the decode tools
//     needed 1962 px in Russian, 1959 in German and 1917 in Spanish on a 1888 px row, more with touch density, and
//     cut Decode at its end; without the clarifiers every shipped language fits, touch included. FT works split,
//     not on the clarifiers.
//   · WHERE THE LINE IS COMPACT (its placement's form, features/widgets/formOption) it is one row of the band, the
//     tier pills, the dial and ⋯ Radio, at every width: the decode tools stand in the waterfall's own ⚙ sheet where
//     the board holds a waterfall, else in the line's ⋯ Radio drawer; the station tools stand in the drawer. The
//     clarifiers stay with the step, which the drawer holds whole ('line': in the tuning strip, never More ▾).
//   · ON MSK144 THE WATERFALL HAS NO TITLE BAR: the Fast Graph stands in its place, whole (a graph of two periods,
//     each a frequency picture over a power trace, has no rows to give a bar). The decode tools, which there are Rx,
//     F Tol and Decode, then stand where they stand on a board with no waterfall: More ▾, or the drawer.
//   · NOR WHILE IT IS POPPED OUT: its slot holds the re-dock bar alone (the board keeps the slot while transmit is armed,
//     so it can still be on the board). The decode tools then stand in More ▾, or the drawer; the popped-out window
//     draws the Rx and Tx boxes in its own title bar as well, so they are always on screen somewhere.
// A tool has exactly one home at a time: what is not drawn in a home is not drawn there at all.
import type { BoardTier } from '../../boards/boardGrid'

export type DecodeToolsHome = 'line' | 'waterfall' | 'more' | 'drawer'
export type StationToolsHome = 'line' | 'shell' | 'more' | 'drawer'
export type ClarifiersHome = 'line' | 'more'

export interface ToolHomes {
  decode: DecodeToolsHome
  station: StationToolsHome
  clarifiers: ClarifiersHome
}

const WIDE: ReadonlySet<BoardTier> = new Set<BoardTier>(['lg', 'xl', 'xxl', 'xxxl'])
/** Where the station tools fit in the line too. */
const WIDEST: ReadonlySet<BoardTier> = new Set<BoardTier>(['xl', 'xxl', 'xxxl'])
/** Where the clarifiers stand in More ▾. */
const CLARIFIER_MORE_TIERS: ReadonlySet<BoardTier> = new Set<BoardTier>(['md', 'lg'])
/** Where the station tools stand in the shell's row when it offers its slot. */
export const SHELL_TIERS: ReadonlySet<BoardTier> = new Set<BoardTier>(['md', 'lg'])

/** Whether the waterfall widget draws a title bar: not on MSK144, where it is the Fast Graph, and not while it is
 *  popped out, where its slot holds the re-dock bar. */
export const waterfallHasBar = (mode: string | undefined, state?: 'docked' | 'popped' | 'removed'): boolean => mode !== 'MSK144' && state !== 'popped'

/** The homes of the radio line's two tool groups (see the header). An unknown width class is the
 *  narrowest reading: nothing is placed on a line that may not hold it. */
export function toolHomes(frameTier: BoardTier | null, widgetsOnBoard: ReadonlySet<string>, hasShellSlot: boolean, compact = false, waterfallBar = true): ToolHomes {
  const inWaterfall = waterfallBar && widgetsOnBoard.has('waterfall')
  if (compact) return { decode: inWaterfall ? 'waterfall' : 'drawer', station: 'drawer', clarifiers: 'line' }
  const wide = frameTier != null && WIDE.has(frameTier)
  return {
    decode: wide ? 'line' : inWaterfall ? 'waterfall' : 'more',
    station: frameTier != null && WIDEST.has(frameTier) ? 'line' : frameTier != null && SHELL_TIERS.has(frameTier) && hasShellSlot ? 'shell' : 'more',
    clarifiers: frameTier != null && CLARIFIER_MORE_TIERS.has(frameTier) ? 'more' : 'line',
  }
}
