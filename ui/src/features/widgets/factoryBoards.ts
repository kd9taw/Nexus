// THE FACTORY BOARDS, BY HOME — the boards each operating mode ships with, in the order its board control lists
// them (the first is the one a home shows until the operator picks another). They are code: each lives beside
// the renderer that draws it (ft/ftBoards, radio/radioBoards, digital/digitalBoards), and this module only says
// which belong to which home, so the library (features/boards/boardStore), a copy's `base` and "Restore factory
// board" all read one list.
//
// WHAT IT GUARANTEES
//   · A HOME'S FACTORY BOARDS HAVE THAT HOME'S FRAME, and every operating home has at least one
//     (factoryBoards.test.ts): a place always has a board to fall back to, with its transmit strip and its dock.
//   · THE SECTIONS' AND THE FREE LIBRARY'S FACTORY BOARDS ARE NOT HERE YET: a section's board is worked out from
//     the frame's width (features/sections/sectionBoard) and Conditions' from its own record; each joins this
//     list when its home starts drawing from the library.
import type { Board } from '../boards/boardSchema'
import type { FrameId } from '../boards/frames'
import { homeFrame, type HomeId } from '../boards/homes'
import { APRS_BOARD, JS8_BOARD, JTTY_BOARD, PSK_BOARD, RTTY_BOARD, SSTV_BOARD, TEMPO_BOARD } from './digital/digitalBoards'
import { FT_CLASSIC_BOARD, FT_ROSTER_BOARD } from './ft/ftBoards'
import { CW_BOARD, PHONE_BOARD } from './radio/radioBoards'

const BY_HOME: Readonly<Partial<Record<HomeId, readonly Board[]>>> = {
  // Roster is FT's stock board; Classic is one click away.
  ft: [FT_ROSTER_BOARD, FT_CLASSIC_BOARD],
  phone: [PHONE_BOARD],
  cw: [CW_BOARD],
  rtty: [RTTY_BOARD],
  psk: [PSK_BOARD],
  jtty: [JTTY_BOARD],
  tempo: [TEMPO_BOARD],
  sstv: [SSTV_BOARD],
  aprs: [APRS_BOARD],
  js8: [JS8_BOARD],
}

/** A home's factory boards, the stock one first; none for a home that does not draw from the library yet. */
export function factoryBoards(home: HomeId): readonly Board[] {
  return BY_HOME[home] ?? []
}

/** The ids of the factory boards of a frame: what a stored `base` may name (boardSchema `CoerceOptions.factoryIds`). */
export function factoryIdsOf(frame: FrameId): readonly string[] {
  return (Object.keys(BY_HOME) as HomeId[]).filter((h) => homeFrame(h) === frame).flatMap((h) => BY_HOME[h]!.map((b) => b.id))
}
