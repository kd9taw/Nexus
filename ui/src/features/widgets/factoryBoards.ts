// THE FACTORY BOARDS, BY HOME — the boards each operating mode ships with, in the order its board control lists
// them (the first is the one a home shows until the operator picks another). They are code: each lives beside
// the renderer that draws it (ft/ftBoards, radio/radioBoards, digital/digitalBoards), and this module only says
// which belong to which home, so the library (features/boards/boardStore), a copy's `base` and "Restore factory
// board" all read one list.
//
// WHAT IT GUARANTEES
//   · A HOME'S FACTORY BOARDS HAVE THAT HOME'S FRAME, and every operating home has at least one
//     (factoryBoards.test.ts): a place always has a board to fall back to, with its transmit strip and its dock.
//   · A HOME'S SIMPLE BOARD (features/layout) IS ONE OF ITS FACTORY BOARDS, in both layouts: the library is one, so
//     it is listed and can be picked from Full too. What differs by layout is only WHICH IS THE STOCK ONE
//     (`factoryBoardsFor`): in Simple the Simple board comes first, so a place that remembers nothing shows it and
//     "Restore factory board" of a board with no base returns to it. A home with no Simple board yet (the keyboard
//     and image modes, until theirs are drawn) shows its stock board in both layouts. FT, Phone and CW have one.
//   · THE SECTIONS' AND THE FREE LIBRARY'S FACTORY BOARDS ARE NOT HERE YET: a section's board is worked out from
//     the frame's width (features/sections/sectionBoard) and Conditions' from its own record; each joins this
//     list when its home starts drawing from the library.
import type { Board } from '../boards/boardSchema'
import type { FrameId } from '../boards/frames'
import { homeFrame, type HomeId } from '../boards/homes'
import { APRS_BOARD, JS8_BOARD, JTTY_BOARD, PSK_BOARD, RTTY_BOARD, SSTV_BOARD, TEMPO_BOARD } from './digital/digitalBoards'
import { currentLayout, type Layout } from '../layout'
import { FT_CLASSIC_BOARD, FT_EME_BOARD, FT_GUIDED_BOARD, FT_ROSTER_BOARD, FT_SIMPLE_BOARD } from './ft/ftBoards'
import { CW_BOARD, CW_SIMPLE_BOARD, PHONE_BOARD, PHONE_SIMPLE_BOARD, RADIO_ARRANGEMENTS, radioBoardArranged } from './radio/radioBoards'

const BY_HOME: Readonly<Partial<Record<HomeId, readonly Board[]>>> = {
  // Roster is FT's stock board; Classic is one click away, and so is Guided (stations first), in both layouts.
  ft: [FT_ROSTER_BOARD, FT_CLASSIC_BOARD, FT_SIMPLE_BOARD, FT_GUIDED_BOARD, FT_EME_BOARD],
  phone: [PHONE_BOARD, PHONE_SIMPLE_BOARD],
  cw: [CW_BOARD, CW_SIMPLE_BOARD],
  rtty: [RTTY_BOARD],
  psk: [PSK_BOARD],
  jtty: [JTTY_BOARD],
  tempo: [TEMPO_BOARD],
  sstv: [SSTV_BOARD],
  aprs: [APRS_BOARD],
  js8: [JS8_BOARD],
}

/** Each home's Simple board, where it has one (see the header). */
const SIMPLE: Readonly<Partial<Record<HomeId, Board>>> = { ft: FT_SIMPLE_BOARD, phone: PHONE_SIMPLE_BOARD, cw: CW_SIMPLE_BOARD }

/** A home's Simple board, or null where it has none yet. */
export function simpleBoard(home: HomeId): Board | null {
  return SIMPLE[home] ?? null
}

/** Whether an id is a home's Simple board's. */
export function isSimpleBoardId(home: HomeId, id: string): boolean {
  return SIMPLE[home]?.id === id
}

/** A home's factory boards as a layout lists them, the stock one first: in Simple its Simple board leads. */
export function factoryBoardsFor(home: HomeId, layout: Layout): readonly Board[] {
  const all = BY_HOME[home] ?? []
  const simple = SIMPLE[home]
  return layout === 'simple' && simple ? [simple, ...all.filter((b) => b !== simple)] : all
}

/** A home's factory boards in the layout on screen, the stock one first; none for a home that does not draw from
 *  the library yet. */
export function factoryBoards(home: HomeId): readonly Board[] {
  return factoryBoardsFor(home, currentLayout())
}

/** The ids of the factory boards of a frame: what a stored `base` may name (boardSchema `CoerceOptions.factoryIds`). */
export function factoryIdsOf(frame: FrameId): readonly string[] {
  return (Object.keys(BY_HOME) as HomeId[]).filter((h) => homeFrame(h) === frame).flatMap((h) => BY_HOME[h]!.map((b) => b.id))
}

/** Every factory board of a home, Phone's and CW's stock board in each of its arrangements: where a panel put back on a
 *  board goes (features/boards/boardEdit `EditContext.factory`), whichever of them the board was made from. */
export function factoryPlaces(home: HomeId): readonly Board[] {
  return (BY_HOME[home] ?? []).flatMap((b) => (b === PHONE_BOARD || b === CW_BOARD ? RADIO_ARRANGEMENTS.map((a) => radioBoardArranged(b, a)) : [b]))
}
