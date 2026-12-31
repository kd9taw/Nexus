// FT'S SCREEN IN ITS BOARD FRAME — the host's own parts around the frame (components/OperateCockpit draws the
// frame itself): the strip as the frame's width class wants it, the board tools in the shell's second row, and
// the head's stored height.
//
// WHAT IT GUARANTEES
//   · THE STRIP IS THE COCKPIT'S OWN ELEMENT. `FtFrameStrip` only reads the frame's width class and hands it to
//     the cockpit's strip render (whether the dock draws the meters at this width), so the strip in the frame
//     has the same props and handlers as the strip in the cockpit; it adds no wrapper, so the strip is still
//     a direct child of the frame and parks at its edges.
//   · THE BOARD TOOLS NEITHER KEY NOR STOP ANYTHING: the board control (Classic | Roster, the operator's own board
//     last shown, and Boards ▾: components/BoardControl), ⊞ Panels (which panes the board shows, and Reset back
//     to the factory board), the map and the pop-out. They stand in the shell's second row (shell/shellSlots
//     `boardTools`) only while the FT screen is the one on screen, so a hidden FT never draws into another
//     screen's row. The pick between Classic and Roster stays live on the air: both factory boards stand under
//     the same head, so it moves no part of the frame above the strip and Stop TX stays where it is
//     (features/widgets/ft/ftBoards; its test holds the two heads equal). A switch to or from a board of the
//     operator's own is not made on the air: its head may be another height.
//   · A FACTORY BOARD'S HEAD KEEPS THE HEIGHT THIS WINDOW STORED FOR IT, PER WIDTH CLASS, IN EM (the record a divider
//     wrote before boards could be edited), read back through the board gate's own clamp (boardSchema
//     `headFillValue`); the sheet clamps it again against the window on every resize. The height is CHANGED in edit
//     mode only (features/boards/BoardCanvas), and then on a board of the operator's own, which holds its own.
import { useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { openPanelWindow } from '../api'
import { useFrameInfo } from '../features/boards/BoardFrame'
import { BOARD_TIERS, type BoardTier } from '../features/boards/boardGrid'
import { headFillValue, isFactoryBoardId, type Board } from '../features/boards/boardSchema'
import { FT_EME_BOARD, FT_GUIDED_BOARD, FT_SIMPLE_BOARD, type FtLayoutMode } from '../features/widgets/ft/ftBoards'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { useShellSlot } from '../shell/shellSlots'
import { dockDrawsMeters } from './FtDock'
import { useSimpleForm } from '../features/boards/simpleForm'
import { BoardControl, type BoardLock } from './BoardControl'
import { AmpStrip } from './AmpStrip'
import { CockpitPower } from './CockpitHeader'
import { isOnAir, type RadioStatus } from '../types'

/** The cockpit's strip, given whether the dock draws the meters at the frame's width class. */
export function FtFrameStrip({ render }: { render: (metersInDock: boolean) => ReactElement }) {
  const { tier } = useFrameInfo()
  // In the Simple layout's forms the dock draws the meters at every width (FtDock `dockDrawsMeters`).
  const simple = useSimpleForm()
  return render(dockDrawsMeters(tier, simple))
}

/** DRIVE AND THE AMPLIFIER, at the head of FT's meters cell (the strip's from md, the dock's below): the header's own
 *  slider and amplifier strip, on the same handler (`onSetTxLevel`, App's) and the same square law, the amplifier's
 *  buttons locked on the ON AIR sign's answer as in the header. Drawn nothing for the amplifier where none is
 *  configured. Drive alone takes − / + for one-percent steps (#626). Configuration on the transmit path: Drive sets the
 *  transmit level; nothing here keys or stops. */
export function FtPower({ radio, onSetTxLevel }: { radio: RadioStatus; onSetTxLevel: (level: number) => void }) {
  return (
    <>
      <AmpStrip amp={radio.amp ?? null} radioTransmitting={isOnAir(radio)} />
      <CockpitPower
        power={{
          value: radio.txLevel,
          unit: 'drive',
          onChange: onSetTxLevel,
          label: t('operate.header.power.label'),
          title: t('operate.header.power.title'),
          steps: true,
        }}
      />
    </>
  )
}

/** Where the head's heights are kept, per window: one record for both boards, whose heads are the same. */
const HEAD_FILL_KEY = 'nexus.ft.headFill'

function readHeadFill(key: string): Partial<Record<BoardTier, number>> {
  try {
    const raw = JSON.parse(surfaceGet(key) ?? '{}') as unknown
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
    const out: Partial<Record<BoardTier, number>> = {}
    for (const tier of BOARD_TIERS) {
      const v = headFillValue((raw as Record<string, unknown>)[tier])
      if (v != null) out[tier] = v
    }
    return out
  } catch {
    return {}
  }
}

/** A screen's stored head heights under `key` (its own record, per window), and a setter for a height carried over
 *  from an older record (null: the factory height back). Nothing on screen calls the setter: the head's height is
 *  changed in edit mode, on the board. */
export function useHeadFill(key: string): [Partial<Record<BoardTier, number>>, (tier: BoardTier, em: number | null) => void] {
  const [fill, setFill] = useState(() => readHeadFill(key))
  const set = (tier: BoardTier, em: number | null) => {
    const next = { ...readHeadFill(key) }
    const v = em == null ? null : headFillValue(em)
    if (v == null) delete next[tier]
    else next[tier] = v
    surfaceSet(key, JSON.stringify(next))
    setFill(next)
  }
  return [fill, set]
}

/** FT's head's stored heights, and the divider's setter. */
export function useFtHeadFill(): [Partial<Record<BoardTier, number>>, (tier: BoardTier, em: number | null) => void] {
  return useHeadFill(HEAD_FILL_KEY)
}

/** A FACTORY board with the window's stored head heights over its own: the heights an operator dragged before
 *  boards could be edited. A board of the operator's own has its own heights, set in edit mode, and is drawn as it is
 *  (its first copy is made from the board on screen, so it starts with these). */
export function withHeadFill(board: Board, fill: Partial<Record<BoardTier, number>>): Board {
  if (!isFactoryBoardId(board.id)) return board
  return Object.keys(fill).length === 0 ? board : { ...board, headFill: { ...board.headFill, ...fill } }
}

/** The board tools in the shell's second row (see the header). */
export function FtBoardTools({
  active,
  layout,
  onLayout,
  board,
  locked,
  onUnlock,
  onPopOut,
  onRedockWaterfall,
  redockWaits,
  panels,
}: {
  /** The FT screen is the one on screen: only then does it draw into the row. */
  active: boolean
  layout: FtLayoutMode
  onLayout: (mode: FtLayoutMode) => void
  /** The board the frame draws now (the factory board of the layout pick as this window shows it, or the
   *  operator's own): what the board control marks as on screen and what Duplicate copies. */
  board: Board
  /** Why boards cannot be switched now (on the air, a running contest), or null. */
  locked: BoardLock
  onUnlock?: () => void
  /** Open the FT screen in its own window. Absent: no button. */
  onPopOut?: () => void
  /** Bring the waterfall back from its own window, while the head it left is closed up (#604). Absent: no button. */
  onRedockWaterfall?: () => void
  /** The waterfall is already re-docked but its head waits for transmit to go off, or for this button pressed with
   *  nothing on the air: the button says so. */
  redockWaits?: boolean
  /** The ⊞ Panels menu: which panes this window's board shows, and the way back to the factory board. */
  panels?: ReactNode
}) {
  const slot = useShellSlot('boardTools', active)
  if (!slot.el) return null
  // A factory board picked in the control is the layout pick too (the host's record of it), so the two never differ.
  const modeOf: Readonly<Record<string, FtLayoutMode>> = { 'factory:ft-classic': 'classic', 'factory:ft-roster': 'roster' }
  return createPortal(
    <>
      <BoardControl
        place="ft"
        home="ft"
        factory={[
          { id: 'factory:ft-classic', label: t('operate.header.layout.classic.label'), title: t('operate.header.layout.classic.title') },
          { id: 'factory:ft-roster', label: t('operate.header.layout.roster.label'), title: t('operate.header.layout.roster.title') },
          // The Simple layout's board (features/layout): a default entry of the library, in both layouts.
          { id: FT_SIMPLE_BOARD.id, label: t('layout.simple'), title: t('layout.board.simple.title'), fixed: true },
          // Guided (stations first): drawn as it is, like the Simple board, and a segment beside Classic and Roster. Its head
          // is the Simple board's, so a switch to or from it is a board switch, refused on the air like any other.
          { id: FT_GUIDED_BOARD.id, label: t('operate.header.layout.guided.label'), title: t('operate.header.layout.guided.title'), fixed: true, segment: true },
          // EME (moonbounce): drawn as it is too, and in the list only: it is one operator's board in many.
          { id: FT_EME_BOARD.id, label: t('operate.header.layout.eme.label'), title: t('operate.header.layout.eme.title'), fixed: true },
        ]}
        // Classic and Roster stand under one head (features/widgets/ft/ftBoards; its test holds the two heads equal), so
        // a pick between them moves nothing above the strip and stays live, on the air too, as it always was.
        factorySwitchLive
        current={board}
        locked={locked}
        onUnlock={onUnlock}
        onShow={(id) => {
          const mode = modeOf[id]
          if (mode && mode !== layout) onLayout(mode)
        }}
      />
      {onRedockWaterfall && (
        <button type="button" className="cockpit-map-btn" onClick={onRedockWaterfall} title={redockWaits ? t('operate.waterfall.redock.waitTitle') : t('operate.waterfall.redock.title')}>
          {t('operate.waterfall.redock.short')}
        </button>
      )}
      {panels}
      <button type="button" className="cockpit-map-btn" onClick={() => void openPanelWindow('operatemap')} title={t('operate.header.map.title')}>
        {t('operate.header.map.label')}
      </button>
      {onPopOut && (
        <button type="button" className="cockpit-popout icon" onClick={onPopOut} aria-label={t('operate.header.popOut.aria')} title={t('operate.header.popOut.title')}>
          ⧉
        </button>
      )}
    </>,
    slot.el,
  )
}
