// THE DIGITAL SCREENS IN THEIR BOARD FRAMES — the hosts' own parts around the frame (each keyboard or image cockpit
// draws the frame itself, `framed`): the board tools in the shell's second row, the radio line's one order, and the
// head's stored height.
//
// WHAT IT GUARANTEES
//   · THE BOARD TOOLS NEITHER KEY NOR STOP ANYTHING: ⊞ Panels (which panes the board shows, Undo, and Reset back to the
//     factory board). They stand in the shell's second row (shell/shellSlots `boardTools`) only while the screen is the
//     one on screen, so a hidden RTTY never draws into another screen's row.
//   · THE RADIO LINE HAS ONE ORDER ON EVERY DIGITAL SCREEN: the band preset and chip · the mode group · the dial · the
//     mode's tuning fields · [spring] · the mode's own tools. A screen leaves out a group it has nothing for and never
//     reorders. Its height is one line from md and depends on nothing the radio does; every control in it is the
//     screen's own, on the screen's handlers, and none keys or stops a transmission.
//   · WHAT THE LINE'S ROW CLIPS, THE KEYBOARD CANNOT REACH: the row cuts what it cannot hold at its right end, as
//     FT's does, and a control the cut reaches is `inert` while it is cut (RadioLine `useClippedInert`).
//   · THE HEAD'S HEIGHT IS STORED PER WINDOW, PER WIDTH CLASS, IN EM, one record per screen (ftScreen `useHeadFill`).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { addWidget, boardHas, removeWidget, type EditContext, type EditResult } from '../features/boards/boardEdit'
import { isFactoryBoardId, mayStandInHead, type Board } from '../features/boards/boardSchema'
import type { OperatingFrameId } from '../features/boards/frames'
import type { PanelState } from '../features/panelState'
import { showBoard, useBoardInUse } from '../features/widgets/boardHost'
import { placeLock, usePlaceLock } from '../features/widgets/boardLocks'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { boardEditContext, editOwnBoard, makeOwnBoard, refuseLocked, sameHead } from './boardActions'
import { BoardControl, type BoardLock } from './BoardControl'
import { useShellSlot } from '../shell/shellSlots'
import { useFrameInfo } from '../features/boards/BoardFrame'
import { radioLineRows, useClippedInert } from '../features/widgets/ft/RadioLine'
import '../features/widgets/ft/radioLine.css'

/** The board tools in the shell's second row (see the header): the board control (components/BoardControl), then ⊞ Panels. */
export function DigitalBoardTools({ active, panels, control }: { active: boolean; panels?: ReactNode; control?: ReactNode }) {
  const slot = useShellSlot('boardTools', active)
  if (!slot.el || (panels == null && control == null)) return null
  return createPortal(
    <>
      {control}
      {panels}
    </>,
    slot.el,
  )
}

/** Whether a widget stands in the head of one of a home's factory boards, at any size. */
function inFactoryHead(home: OperatingFrameId, widget: string): boolean {
  return factoryBoards(home).some((b) => Object.values(b.head ?? {}).some((l) => l.cells.some((c) => c.items.some((i) => i.widget === widget))))
}

/**
 * THE BOARD A KEYBOARD OR IMAGE SCREEN SHOWS, AND WHAT ITS ⊞ PANELS LIST DOES TO IT (features/widgets/boardHost,
 * components/boardActions), as Phone's and CW's (components/radioScreen `useRadioBoardInUse`). The screen's place shows
 * one of the operator's own boards once one is picked; until then the factory board, drawn from this window's record
 * as before.
 *   · ON AN OWN BOARD what is on screen is the board's alone: an entry that is a widget of the board (`widgetOf`), and
 *     that pane's close button, read and write the board (on at its default place, a head widget in the head; off at
 *     every size).
 *   · ON THE FACTORY BOARD the first such change makes the copy (`factoryWith`: the board on screen with that one
 *     change in it), shown at once and said in one line with Undo.
 *   · NOTHING ABOVE THE TRANSMIT STRIP CHANGES ON THE AIR: a change to a widget of the head (the waterfall, the radio's
 *     scope, RTTY's tuning scope) is refused with the reason. A pane of the canvas comes and goes as before.
 * TX On, Tune, ATU, Stop TX, the mode's arming switches and its abort, the keys, the send line, the latches, Esc Stop
 * and the log box are the frame's own strip and dock: on no board, in no list.
 */
export function useDigitalBoardInUse<P extends string>(opts: {
  screen: OperatingFrameId
  framed: boolean
  onAir: boolean
  contestRunning: boolean
  /** The ⊞ entries that are a widget of the board each, and that widget's id. */
  widgetOf: Readonly<Partial<Record<P, string>>>
}) {
  const { screen, framed, widgetOf } = opts
  const inUse = useBoardInUse(screen)
  const own = framed && inUse && !isFactoryBoardId(inUse.id) ? inUse : null
  const ownLive = useRef(own)
  ownLive.current = own
  const [unlocked, setUnlocked] = useState(false)
  useEffect(() => {
    if (!opts.contestRunning) setUnlocked(false)
  }, [opts.contestRunning])
  const lock: BoardLock = opts.onAir ? 'air' : opts.contestRunning && !unlocked ? 'contest' : null
  /** The cockpit's, set on every render: the factory board on screen with one entry flipped, or null where the flip
   *  changes nothing on it. */
  const factoryWith = useRef<(tick: P, on: boolean) => Board | null>(() => null)
  // The place's lock, for whatever is pressed later than it was offered (features/widgets/boardLocks).
  usePlaceLock(screen, framed ? lock : null)
  /** The cockpit's, set on every render: the board the frame draws now (what the head on screen is read from). */
  const drawn = useRef<Board | null>(null)
  const editOf = (widget: string, on: boolean) => (b: Board, ctx: EditContext): EditResult => {
    if (!on) return removeWidget(b, widget, ctx)
    const spec = ctx.catalog.get(widget)
    return addWidget(b, widget, ctx, spec && mayStandInHead(spec) && inFactoryHead(screen, widget) ? 'head' : 'canvas')
  }
  /** Whether one entry flipped would change THE HEAD ON SCREEN, read from the board in use, own or factory. */
  const headWouldChange = (tick: P, on: boolean): boolean => {
    const mine = ownLive.current
    if (mine) {
      const widget = widgetOf[tick]
      if (widget == null) return false
      const next = editOf(widget, on)(mine, boardEditContext(screen))
      return next.ok && !sameHead(next.board, mine)
    }
    const next = factoryWith.current(tick, on)
    return next != null && drawn.current != null && !sameHead(next, drawn.current)
  }
  /** One entry changed. True where the board took it (or refused it, on the air); false where it is the record's.
   *  The first change of a canvas pane on the air, or under a contest, still makes the copy and shows it (the
   *  operator's ruling): the head is the same across that switch. */
  const change = (tick: P, on: boolean): boolean => {
    if (!framed) return false
    if (opts.onAir && headWouldChange(tick, on)) {
      refuseLocked('air')
      return true
    }
    const widget = widgetOf[tick]
    if (widget == null) return false
    const id = ownLive.current?.id
    if (id) {
      editOwnBoard(screen, id, editOf(widget, on))
      return true
    }
    const changed = factoryWith.current(tick, on)
    if (!changed) return false
    makeOwnBoard({ place: screen, home: screen, changed, from: t('boards.factory.name'), name: t('boards.name.blank'), lock: () => placeLock(screen) })
    return true
  }
  return {
    own,
    lock,
    factoryWith,
    drawn,
    change,
    /** A panel record's api with the board's own entries read from the board in use and written to it. */
    api: <A extends { stateOf: (id: P) => PanelState; setPanelState: (id: P, s: PanelState) => void }>(api: A): A =>
      framed
        ? {
            ...api,
            stateOf: (id: P) => {
              const widget = widgetOf[id]
              return own && widget != null ? (boardHas(own, widget) ? 'docked' : 'removed') : api.stateOf(id)
            },
            setPanelState: (id: P, s: PanelState) => {
              if (!change(id, s !== 'removed')) api.setPanelState(id, s)
            },
          }
        : api,
    /** ⊞ Reset: the window's record back to stock and, from a board of the operator's own, the factory board on screen
     *  again (the board is kept). Not while boards are locked, as any switch. */
    reset: (resetRecord: () => void) => {
      // Reset may bring a head widget back (the waterfall): never on the air. From an own board it is a switch too.
      if (lock === 'air' || (own && lock)) return refuseLocked(lock)
      resetRecord()
      if (own) showBoard(screen, factoryBoards(screen)[0].id)
    },
    /** The board control for the tools row. `current`: the board the frame draws now. */
    control: (current: Board) => (
      <BoardControl
        place={screen}
        home={screen}
        factory={factoryBoards(screen).map((b) => ({ id: b.id, label: t('boards.factory.name') }))}
        factorySegments={false}
        copyName={t('boards.name.blank')}
        current={current}
        locked={lock}
        onUnlock={() => setUnlocked(true)}
      />
    ),
  }
}

/** A digital screen's radio line (see the header): each group its screen's own element. */
export function DigitalLine({ screen, band, mode, dial, fields, tools }: { screen: string; band?: ReactNode; mode?: ReactNode; dial?: ReactNode; fields?: ReactNode; tools?: ReactNode }) {
  const { tier } = useFrameInfo()
  const rows = radioLineRows(tier)
  const lineRef = useRef<HTMLDivElement>(null)
  useClippedInert(lineRef, true)
  const bandEl = band != null && <div className="rl-band">{band}</div>
  const modeEl = mode != null && <div className="rl-mode">{mode}</div>
  const dialEl = dial != null && <div className="rl-dial">{dial}</div>
  const fieldsEl = fields != null && <div className="rl-fields">{fields}</div>
  const toolsEl = tools != null && <div className="rl-tools">{tools}</div>
  return (
    <div ref={lineRef} className="radio-line digital-line" data-line={screen} data-rows={rows} data-frame-tier={tier ?? undefined}>
      {rows === 1 ? (
        <div className="rl-row">
          {bandEl}
          {modeEl}
          {dialEl}
          {fieldsEl}
          <span className="rl-spring" />
          {toolsEl}
        </div>
      ) : (
        <>
          <div className="rl-row">
            {bandEl}
            {dialEl}
          </div>
          <div className="rl-row">
            {modeEl}
            {fieldsEl}
            {toolsEl}
          </div>
        </>
      )}
    </div>
  )
}
