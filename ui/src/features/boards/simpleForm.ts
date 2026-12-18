// WHO CHOOSES THE SIMPLE FORM OF A TRANSMIT STRIP OR A DOCK — one rule, in code:
//
//     simpleForm = the layout is Simple AND the frame's width class is md or wider
//
// WHAT THIS MODULE GUARANTEES
//   · THE FORM FOLLOWS THE LAYOUT AND THE FRAME'S WIDTH, NEVER A BOARD. Nothing here reads a board, a placement's
//     options or a stored record: a board cannot ask for the Simple form and cannot refuse it. A Simple board picked
//     while the layout is Full is drawn under Full's strip and dock; a board of the operator's own in Simple is
//     drawn under Simple's.
//     ONE EXCEPTION, AND IT IS NOT HERE: FT's Guided factory board shows Tx1 to Tx6 behind one key at every width (the
//     operator's ruling, 2026-12-16), which the FT cockpit passes to its dock by the board's id (components/FtDock
//     `rowsBehindKey`). It changes where the six rows stand, never what they send; the strip's form and everything
//     this module decides stay the layout's and the width's.
//   · BELOW md SIMPLE DRAWS FULL'S FORMS, unchanged: 1280×720 is the smallest size Simple is designed for, and the
//     fold and park machinery under it is not touched.
//   · A FRAME THAT FOLDS ITS DOCK DRAWS FULL'S FORMS TOO (`useSimpleForm`). The fold is the frame's own, by size
//     alone (features/boards/BoardFrame `dockFolds`: a window shorter than the designed floor): folded, a dock is no
//     box, so nothing could be anchored to it, and Full's forms are the ones that fold and park was built for.
//   · NEVER BY STATE: the layout is one stored word, switched only off the air (features/layout), and the width
//     class is the frame's measured width. No contact, alarm or key-down changes either.
import type { Layout } from '../layout'
import { useLayout } from '../layout'
import type { BoardTier } from './boardGrid'
import { useFrameInfo } from './BoardFrame'

/** The width classes Simple's forms are drawn at: md and wider. */
const SIMPLE_TIERS: ReadonlySet<BoardTier> = new Set<BoardTier>(['md', 'lg', 'xl', 'xxl', 'xxxl'])
/** The width classes a Simple FT dock draws Tx1 to Tx6 as rows at (the operator's ruling): xl and wider. Narrower,
 *  they stand behind the dock's Tx ▴. */
const ROWS_TIERS: ReadonlySet<BoardTier> = new Set<BoardTier>(['xl', 'xxl', 'xxxl'])

/** Whether a strip or a dock is drawn in its Simple form (see the header). Pure. No width class yet: Full's. */
export function simpleFormFor(layout: Layout, tier: BoardTier | null): boolean {
  return layout === 'simple' && tier != null && SIMPLE_TIERS.has(tier)
}

/** Whether a Simple FT dock draws the six Tx rows in place (xl and wider), not behind Tx ▴. Pure. */
export function simpleRowsFor(layout: Layout, tier: BoardTier | null): boolean {
  return simpleFormFor(layout, tier) && tier != null && ROWS_TIERS.has(tier)
}

/** The rule, for a component standing in a board frame. */
export function useSimpleForm(): boolean {
  const layout = useLayout()
  const { tier, fold } = useFrameInfo()
  return fold !== true && simpleFormFor(layout, tier)
}

/** `simpleRowsFor`, for a component standing in a board frame. */
export function useSimpleRows(): boolean {
  const layout = useLayout()
  const { tier, fold } = useFrameInfo()
  return fold !== true && simpleRowsFor(layout, tier)
}
