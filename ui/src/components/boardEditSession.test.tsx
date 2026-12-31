// @vitest-environment jsdom
//
// EDIT MODE'S SESSION (components/boardEditSession), over the real board control, the real library and the real
// catalogue:
//   · it cannot begin on the air or under a contest's lock;
//   · NOTHING IT DOES IS APPLIED ON THE AIR OR UNDER A CONTEST'S LOCK, the lock read when the button is pressed: the
//     layer's requests, the bar's Undo, Redo, Revert and one-arrangement, and a removal's Undo line pressed after
//     edit mode has ended;
//   · a factory board is never changed: the first change makes the copy and edit mode carries on with it;
//   · Undo, Redo and Revert put back exactly what the board held;
//   · the radio line is never removed;
//   · it ends when its screen goes, and Done gives the keyboard back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardControl } from './BoardControl'
import { BoardEditBar } from './BoardEditBar'
import {
  __resetBoardEditForTests,
  enterBoardEdit,
  layoutLocked,
  leaveBoardEdit,
  mountBoardEditBar,
  redoBoardEdit,
  paletteFor,
  removeInBoardEdit,
  revertBoardEdits,
  setBoardEditHost,
  setBoardPalette,
  setLayoutLocked,
  undoBoardEdit,
  useArrangementEverywhere,
  useBoardEditSession,
  type BoardEditSession,
} from './boardEditSession'
import { boardEditContext } from './boardActions'
import { resetBoards } from './ownBoard.testkit'
import { watchBoardDrag } from '../features/boards/BoardDrag'
import { useBoardEdit, useLiveGestures, type BoardEditApi, type BoardEditAt, type PanelGestures } from '../features/boards/boardEditMode'
import { resolveLayout } from '../features/boards/boardGrid'
import { sizingOf } from '../features/boards/boardSchema'
import { surfaceSet } from '../features/windowScope'
import { copyOf } from '../features/boards/boardLibrary'
import { addWidget } from '../features/boards/boardEdit'
import { isFactoryBoardId, mayStandInHead, widgetAllowed, widgetsOf, type Board } from '../features/boards/boardSchema'
import { OPERATING_FRAME_IDS, type FrameId } from '../features/boards/frames'
import { WIDGET_GROUPS } from '../features/widgets/palette'
import { WIDGETS, WIDGET_CATALOG, widgetById } from '../features/widgets/registry'
import { boardLibraryState, changeBoardLibrary, showBoard, useBoardInUse, useOwnBoardAt } from '../features/widgets/boardHost'
import { replaceBoard } from '../features/boards/boardLibrary'
import { __resetPlaceLocksForTests, placeLock, setRadioArmed, setRadioOnAir, usePlaceLock, usePlaceLockOf, type BoardLock } from '../features/widgets/boardLocks'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { dismissToast, subscribeToasts, type Toast } from '../toast'

const ROSTER = factoryBoards('ft').find((b) => b.id === 'factory:ft-roster')!
const AT: BoardEditAt = { region: 'canvas', tier: 'lg' }

let api: BoardEditApi | null = null
let session: BoardEditSession | null = null
let current: Board = ROSTER
let setLock: (l: BoardLock) => void = () => {}
let toasts: Toast[] = []
let stopToasts = () => {}

/** A screen as FT is one: the place's lock, the board control (which hosts edit mode), the edit bar. */
function Screen({ withControl = true }: { withControl?: boolean }) {
  const [lock, set] = useState<BoardLock>(null)
  setLock = set
  usePlaceLock('ft', lock)
  current = useBoardInUse('ft') ?? ROSTER
  api = useBoardEdit('ft')
  session = useBoardEditSession()
  return (
    <>
      <BoardEditBar />
      {withControl && <BoardControl place="ft" home="ft" factory={factoryBoards('ft').map((b) => ({ id: b.id, label: b.id === ROSTER.id ? 'Roster' : 'Classic' }))} current={current} locked={lock} />}
    </>
  )
}

const library = () => JSON.stringify(boardLibraryState().library)
const boardItems = (b: Board) => [...Object.values(b.layouts), ...Object.values(b.head ?? {})].flatMap((l) => l.cells.flatMap((c) => c.items))
const own = (): Board[] => boardLibraryState().library.homes.ft?.boards ?? []
const lastToast = () => toasts[toasts.length - 1]
let unmountBar = () => {}

beforeEach(() => {
  resetBoards()
  __resetBoardEditForTests()
  __resetPlaceLocksForTests()
  stopToasts = subscribeToasts((all) => void (toasts = all))
  for (const t of [...toasts]) dismissToast(t.id)
  unmountBar = mountBoardEditBar()
})
afterEach(() => {
  stopToasts()
  unmountBar()
  cleanup()
  __resetBoardEditForTests()
})

const enter = () => act(() => void enterBoardEdit('ft'))

describe('beginning edit mode', () => {
  it('begins off the air; not on the air, not under a contest’s lock, each with the lock’s own line', () => {
    render(<Screen />)
    act(() => setLock('air'))
    let began = true
    act(() => void (began = enterBoardEdit('ft')))
    expect([began, session]).toEqual([false, null])
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
    act(() => setLock('contest'))
    act(() => void (began = enterBoardEdit('ft')))
    expect([began, session]).toEqual([false, null])
    expect(lastToast().message).toBe('A contest is running: boards are locked')
    act(() => setLock(null))
    enter()
    expect(session && [session.place, session.frame, session.boardId, session.lock]).toEqual(['ft', 'ft', ROSTER.id, null])
    expect(api?.frame).toBe('ft')
    // Entering changed no board.
    expect(own()).toEqual([])
  })

  it('the menu’s "Edit this board…" begins it, and is off with its reason on the air', () => {
    render(<Screen />)
    act(() => setLock('air'))
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    const item = screen.getByRole('menuitem', { name: /Edit this board/ })
    expect(item.getAttribute('aria-disabled')).toBe('true')
    expect(item.textContent).toContain('On the air')
    fireEvent.click(item)
    expect(session).toBeNull()
  })

  it('a window without the tools row cannot edit: the entry is not offered and edit mode does not begin', () => {
    unmountBar()
    unmountBar = () => {}
    render(<Screen />)
    expect(enterBoardEdit('ft')).toBe(false)
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    expect(screen.queryByRole('menuitem', { name: /Edit this board/ })).toBeNull()
  })
})

describe('a factory board is never changed', () => {
  it('the first change makes the operator’s own board from the board on screen, shows it, and edit mode carries on with it', () => {
    render(<Screen />)
    enter()
    const victim = widgetsOf({ layouts: ROSTER.layouts }).find((w) => w !== 'radioLine')!
    act(() => removeInBoardEdit(victim))
    expect(own().length).toBe(1)
    const copy = own()[0]
    expect([isFactoryBoardId(copy.id), copy.base, widgetsOf(copy).includes(victim)]).toEqual([false, ROSTER.id, false])
    expect(current.id).toBe(copy.id)
    expect(session!.boardId).toBe(copy.id)
    expect(session!.history.past.length).toBe(1)
    // The factory board itself is as it shipped.
    expect(widgetsOf(factoryBoards('ft').find((b) => b.id === ROSTER.id)!)).toContain(victim)
    // Undo puts the widget back on the COPY (which stays the operator's board).
    act(() => undoBoardEdit())
    expect(own().length).toBe(1)
    expect([own()[0].id, widgetsOf(own()[0]).includes(victim)]).toEqual([copy.id, true])
  })
})

/** The operator's own board on screen, in edit mode, its size known, with a step to undo and a step to redo. */
function editingOwn(): { victim: string; before: string } {
  render(<Screen />)
  enter()
  // Rx Frequency shares the decode windows' column, so its removal leaves the roster a column beside it to widen into.
  const victim = 'rxfreq'
  act(() => removeInBoardEdit(victim))
  act(() => api!.widen(widgetsOf({ layouts: own()[0].layouts })[0], 1, AT))
  act(() => api!.widen(widgetsOf({ layouts: own()[0].layouts })[0], 1, AT))
  act(() => undoBoardEdit())
  act(() => api!.arranging('lg'))
  expect([session!.history.past.length, session!.history.future.length, session!.tier], 'the case is vacuous: nothing to undo, to redo or to arrange').toEqual([2, 1, 'lg'])
  return { victim, before: library() }
}

describe('nothing is applied on the air or under a contest’s lock, read when the button is pressed', () => {
  it.each(['air', 'contest'] as const)('%s: every request of the layer and every button of the bar is refused, and the library is untouched', (lock) => {
    const { before } = editingOwn()
    const head = widgetsOf({ layouts: {}, head: own()[0].head } as Board)
    const canvas = widgetsOf({ layouts: own()[0].layouts })
    act(() => setLock(lock))
    expect(api!.paused).toBe(true)
    const line = lock === 'air' ? 'On the air: boards switch when the transmission ends' : 'A contest is running: boards are locked'
    const asks: Array<[string, () => void]> = [
      ['remove', () => api!.remove(canvas[0])],
      ['remove (session)', () => removeInBoardEdit(canvas[1])],
      ['wider', () => api!.widen(canvas[0], 1, AT)],
      ['narrower', () => api!.widen(canvas[0], -1, AT)],
      ['taller', () => api!.heighten(canvas[0], 1, AT)],
      ['head height', () => api!.headFill('lg', 14)],
      ['head height reset', () => api!.headFill('lg', null)],
      ['head wider', () => api!.widen(head[0], 1, { region: 'head', tier: 'lg' })],
      ['undo', () => undoBoardEdit()],
      ['undo (layer)', () => api!.undo()],
      ['redo', () => redoBoardEdit()],
      ['revert', () => revertBoardEdits()],
      ['every size', () => useArrangementEverywhere()],
    ]
    for (const [name, ask] of asks) {
      const n = toasts.length
      const steps = session!.history
      act(ask)
      expect(library(), `${name} changed a board under the lock`).toBe(before)
      expect(session!.history, `${name} moved the steps under the lock`).toBe(steps)
      expect([toasts.length > n, lastToast().message], name).toEqual([true, line])
    }
    // The bar's own buttons, pressed.
    for (const name of ['Undo', 'Revert']) {
      act(() => void fireEvent.click(screen.getByRole('button', { name })))
      expect(library(), `the bar’s ${name}`).toBe(before)
    }
    // The lock lifts: the same requests go through.
    act(() => setLock(null))
    expect(api!.paused).toBe(false)
    act(() => undoBoardEdit())
    expect(library()).not.toBe(before)
  })

  it('a lock that begins AFTER a button was drawn is still read when it is pressed (no state of the render is trusted)', () => {
    const { before } = editingOwn()
    const undo = screen.getByRole('button', { name: 'Undo' })
    expect(undo.getAttribute('aria-disabled')).toBeNull()
    act(() => setLock('air'))
    act(() => void fireEvent.click(undo))
    expect(library()).toBe(before)
  })

  it('a removal’s Undo line pressed after edit mode ended reads the lock then: refused on the air, done off it', () => {
    const { before } = editingOwn()
    const victim = widgetsOf({ layouts: own()[0].layouts })[1]
    act(() => removeInBoardEdit(victim))
    const line = lastToast()
    // Named as the operator knows it (the widget's title), whatever key it stands under on the board.
    expect(line.message).toBe(`Removed ${widgetById(own().length ? (boardItems(JSON.parse(before).homes.ft.boards[0]).find((i) => i.key === victim)?.widget ?? victim) : victim)!.title}`)
    expect(line.actionLabel).toBe('Undo')
    const removed = library()
    expect(removed).not.toBe(before)
    act(() => leaveBoardEdit())
    expect(session).toBeNull()
    act(() => setLock('air'))
    act(() => line.action!())
    expect(library(), 'the line’s Undo changed a board on the air').toBe(removed)
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
    act(() => setLock(null))
    act(() => line.action!())
    expect(widgetsOf(own()[0])).toContain(victim)
  })
})

describe('a place this window no longer draws', () => {
  it('is still locked while the radio is on the air: a removal’s Undo line pressed after Done and a change of screen changes no board (another window may be drawing it under the transmission)', () => {
    const { before } = editingOwn()
    const victim = widgetsOf({ layouts: own()[0].layouts })[1]
    act(() => removeInBoardEdit(victim))
    const line = lastToast()
    const removed = library()
    expect(removed).not.toBe(before)
    act(() => leaveBoardEdit())
    // The screen goes (an area click): nothing of this window answers for the place any more.
    cleanup()
    expect(placeLock('ft')).toBeNull()
    act(() => setRadioOnAir(true))
    expect(placeLock('ft')).toBe('air')
    act(() => line.action!())
    expect(library(), 'the line’s Undo changed a board while the radio was on the air').toBe(removed)
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
    act(() => setRadioOnAir(false))
    expect(placeLock('ft')).toBeNull()
    act(() => line.action!())
    expect(widgetsOf(own()[0])).toContain(victim)
  })

  it('a screen’s own answer stands beside the radio’s: a contest’s lock is still a lock off the air, and on the air the answer is the air’s', () => {
    render(<Screen />)
    act(() => setLock('contest'))
    expect(placeLock('ft')).toBe('contest')
    act(() => setRadioOnAir(true))
    expect(placeLock('ft')).toBe('air')
    act(() => setRadioOnAir(false))
    expect(placeLock('ft')).toBe('contest')
  })
})

describe('Undo, Redo and Revert', () => {
  it('put back exactly what the board held; Revert is the board as edit mode found it, and can be undone', () => {
    render(<Screen />)
    enter()
    // As `editingOwn`: the roster keeps a column beside it to widen into.
    const victim = 'rxfreq'
    act(() => removeInBoardEdit(victim))
    const one = JSON.stringify(own()[0])
    const mover = widgetsOf({ layouts: own()[0].layouts })[0]
    act(() => api!.widen(mover, 1, AT))
    const two = JSON.stringify(own()[0])
    expect(two).not.toBe(one)
    act(() => undoBoardEdit())
    expect(JSON.stringify(own()[0])).toBe(one)
    act(() => redoBoardEdit())
    expect(JSON.stringify(own()[0])).toBe(two)
    act(() => revertBoardEdits())
    // As edit mode found it: the factory board's arrangement, on the operator's own board.
    const reverted = own()[0]
    expect(widgetsOf(reverted).sort()).toEqual(widgetsOf(ROSTER).sort())
    expect([reverted.id, reverted.base]).toEqual([JSON.parse(one).id, ROSTER.id])
    act(() => undoBoardEdit())
    expect(JSON.stringify(own()[0])).toBe(two)
  })

  it('"Use at every size" keeps the one arrangement on screen, and Undo brings the others back', () => {
    render(<Screen />)
    enter()
    act(() => api!.arranging('lg'))
    const sizes = Object.keys(ROSTER.layouts)
    expect(sizes.length, 'the case is vacuous: the factory board has one arrangement').toBeGreaterThan(1)
    act(() => useArrangementEverywhere())
    expect(Object.keys(own()[0].layouts).length).toBe(1)
    act(() => undoBoardEdit())
    expect(Object.keys(own()[0].layouts)).toEqual(sizes)
  })
})

describe('a panel is named as the operator knows it', () => {
  it('a line about a panel says its title, whatever key it stands under on its board', () => {
    render(<Screen />)
    enter()
    // The operator's own board, with the clock on it under a key of its own.
    act(() => removeInBoardEdit(widgetsOf({ layouts: ROSTER.layouts }).find((w) => w !== 'radioLine')!))
    act(
      () =>
        void changeBoardLibrary((l) => {
          const res = addWidget(own()[0], 'clock', { catalog: WIDGET_CATALOG, home: 'ft' }, 'canvas', 'wallClock')
          if (!res.ok) throw new Error(res.reason)
          const saved = replaceBoard(l, 'ft', res.board)
          return saved.ok ? saved.library : null
        }),
    )
    expect(boardItems(own()[0]).find((i) => i.key === 'wallClock')?.widget).toBe('clock')
    act(() => removeInBoardEdit('wallClock'))
    expect(session!.said.text).toBe(`Removed ${widgetById('clock')!.title}`)
    expect(lastToast().message).toBe(`Removed ${widgetById('clock')!.title}`)
  })
})

describe('what is part of the screen stays', () => {
  it('the radio line is not removed by edit mode, and the refusal is said', () => {
    render(<Screen />)
    enter()
    expect(widgetsOf(ROSTER)).toContain('radioLine')
    act(() => removeInBoardEdit('radioLine'))
    expect(own()).toEqual([])
    expect(session!.said.text).toBe('This is part of the screen and stays on the board')
    // …nor from the operator's own board.
    const victim = widgetsOf({ layouts: ROSTER.layouts }).find((w) => w !== 'radioLine')!
    act(() => removeInBoardEdit(victim))
    const before = library()
    act(() => api!.remove('radioLine'))
    expect(library()).toBe(before)
  })
})

describe('the palette lists exactly what the board may hold', () => {
  const ids = (frame: FrameId, home: string) => paletteFor(frame, home, undefined).map((e) => e.id).sort()
  const allowed = (frame: FrameId, home: string) =>
    WIDGETS.filter((w) => {
      const spec = WIDGET_CATALOG.get(w.id)!
      // A panel never offered (the Simple layout's one-line radio head) is no list's, and the engine refuses it.
      return !spec.unlisted && widgetAllowed(spec, frame) && (!spec.homes || spec.homes.includes(home))
    })
      .map((w) => w.id)
      .sort()

  it.each([...OPERATING_FRAME_IDS.map((f) => [f, f] as const), ['free', 'free'] as const, ['free', 'section-sats'] as const])('%s in %s: the list is `widgetAllowed`, no more and no less, and everything on it can be added to an empty board', (frame, home) => {
    expect(ids(frame, home)).toEqual(allowed(frame, home))
    expect(ids(frame, home).length, 'the case is vacuous: nothing may stand here').toBeGreaterThan(5)
    const empty: Board = { v: 1, id: 'e', name: 'E', frame, layouts: {} }
    for (const id of ids(frame, home)) {
      const res = addWidget(empty, id, { catalog: WIDGET_CATALOG, home })
      expect(res.ok, `${frame}: the palette lists "${id}" and the engine refuses it`).toBe(true)
    }
  })

  it('a free place lists no sender and nothing that needs a cockpit; a mode’s board lists no other mode’s own panel', () => {
    for (const home of ['free', 'section-sats', 'section-needed']) {
      for (const e of paletteFor('free', home, undefined)) {
        const w = WIDGETS.find((x) => x.id === e.id)!
        expect(w.transmits, `${home}: "${e.id}" transmits`).toBe('never')
        expect(w.frames === 'any' || w.frames.includes('free'), `${home}: "${e.id}" is another frame’s`).toBe(true)
      }
    }
    expect(paletteFor('ft', 'ft', undefined).map((e) => e.id)).not.toContain('decode')
    expect(paletteFor('cw', 'cw', undefined).map((e) => e.id)).not.toContain('callRoster')
    expect(paletteFor('phone', 'phone', undefined).map((e) => e.id)).not.toContain('rttyStream')
    // A Satellites part is listed on the Satellites section's board alone.
    expect(paletteFor('free', 'section-sats', undefined).map((e) => e.id)).toContain('satPass')
    expect(paletteFor('free', 'free', undefined).map((e) => e.id)).not.toContain('satPass')
  })

  it('it is grouped in the palette’s order, and a widget already on the board says so', () => {
    const list = paletteFor('ft', 'ft', ROSTER)
    const order = list.map((e) => WIDGET_GROUPS.indexOf(e.group as never))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(list.find((e) => e.id === 'radioLine')!.on).toBe(true)
    expect(list.filter((e) => !e.on).length).toBeGreaterThan(10)
  })
})

describe('adding from the palette, and a panel’s options', () => {
  const missing = () => paletteFor('ft', 'ft', current).find((e) => !e.on && WIDGETS.find((w) => w.id === e.id)!.source === 'box')!.id

  it('＋ Add panel opens the palette; a row adds its widget to the board (the first one makes the operator’s own board), selects it and marks it as on the board', () => {
    render(<Screen />)
    enter()
    expect(api!.palette.open).toBe(false)
    act(() => void fireEvent.click(screen.getByRole('button', { name: /Add panel/ })))
    expect(api!.palette.open).toBe(true)
    const id = missing()
    act(() => api!.palette.add(id))
    expect(own().length).toBe(1)
    expect(widgetsOf(own()[0])).toContain(id)
    expect(session!.selected).toBe(id)
    // The layer is asked to bring it into view and give it the keyboard.
    expect(api!.reveal?.key).toBe(id)
    const asked = api!.reveal!.n
    expect(api!.palette.entries.find((e) => e.id === id)!.on).toBe(true)
    expect(session!.said.text).toContain('Added')
    // A second add of the same widget is refused and said.
    act(() => api!.palette.add(id))
    expect(session!.said.text).toBe('That panel is already on the board')
    // Its row now finds it.
    act(() => api!.select(null))
    act(() => api!.palette.find(id))
    expect(session!.selected).toBe(id)
    expect([api!.reveal?.key, api!.reveal!.n > asked]).toEqual([id, true])
    // Every row says the least width its panel is useful at.
    for (const e of api!.palette.entries) expect(e.minWidthEm, e.id).toBeGreaterThan(0)
  })

  it('the keyboard goes back to ＋ Add panel when the palette closes: by its own close, and by a lock', () => {
    render(<Screen />)
    enter()
    const add = screen.getByRole('button', { name: /Add panel/ })
    act(() => setBoardPalette(true))
    // (The drawer is the canvas's; this screen draws none: the focus is on the page, as it is once a drawer is gone.)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    act(() => api!.palette.close())
    expect(document.activeElement).toBe(add)
    add.blur()
    act(() => setBoardPalette(true))
    act(() => setLock('air'))
    expect(api!.palette.open).toBe(false)
    expect(document.activeElement).toBe(add)
    act(() => setLock(null))
    // A control that has the keyboard elsewhere keeps it.
    const done = screen.getByRole('button', { name: 'Done' })
    act(() => setBoardPalette(true))
    done.focus()
    act(() => setBoardPalette(false))
    expect(document.activeElement).toBe(done)
  })

  it('on the air nothing is added, the palette does not open, and one that is open closes', () => {
    render(<Screen />)
    enter()
    act(() => setBoardPalette(true))
    const id = missing()
    const before = library()
    act(() => setLock('air'))
    expect(api!.palette.open, 'the palette stayed open on the air').toBe(false)
    act(() => api!.palette.add(id))
    expect(library()).toBe(before)
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
    act(() => setBoardPalette(true))
    expect(api!.palette.open).toBe(false)
    act(() => void fireEvent.click(screen.getByRole('button', { name: /Add panel/ })))
    expect(api!.palette.open).toBe(false)
  })

  it('a placement’s option is set on the board, clamped by what its widget declares, undone like any step, and refused on the air', () => {
    render(<Screen />)
    enter()
    const id = missing()
    act(() => api!.palette.add(id))
    expect(api!.optionsOf(id).map((o) => [o.key, o.value])).toEqual([['textScale', 1]])
    // The radio line draws itself: no text size. Its one option is its form, at its default.
    expect(api!.optionsOf('radioLine').map((o) => [o.key, o.value])).toEqual([['form', 'full']])
    act(() => api!.setOption(id, 'textScale', 1.3))
    expect(own()[0].settings).toEqual({ [id]: { textScale: 1.3 } })
    expect(api!.optionsOf(id)[0].value).toBe(1.3)
    act(() => api!.setOption(id, 'textScale', 99))
    expect(own()[0].settings).toEqual({ [id]: { textScale: 1.6 } })
    act(() => undoBoardEdit())
    expect(own()[0].settings).toEqual({ [id]: { textScale: 1.3 } })
    const before = library()
    act(() => api!.setOption(id, 'colour', 'red'))
    expect(library()).toBe(before)
    act(() => setLock('air'))
    act(() => api!.setOption(id, 'textScale', 1))
    expect(library()).toBe(before)
  })
})

describe('the callsign card’s switch, "Close up when nobody is picked"', () => {
  const shut = (b: Board) => Object.entries(b.settings ?? {}).flatMap(([k, s]) => ('closeUp' in s ? [[k, s.closeUp]] : [])).sort()

  it('is off, on the card’s ⚙, and set once for every width: where the card is one line it is the same card', () => {
    act(() => showBoard('ft', 'factory:ft-eme'))
    render(<Screen />)
    enter()
    expect([...new Set(boardItems(current).filter((i) => i.widget === 'recall').map((i) => i.key))].sort()).toEqual(['recall', 'recallLine'])
    expect(api!.optionsOf('recall')).toEqual([expect.objectContaining({ key: 'closeUp', value: false, label: 'Close up when nobody is picked' })])
    act(() => api!.setOption('recall', 'closeUp', true))
    expect(shut(own()[0])).toEqual([['recall', true], ['recallLine', true]])
    expect(['recall', 'recallLine'].map((k) => api!.optionsOf(k)[0].value)).toEqual([true, true])
    // Off again from the one line, and it is as if it had never been on; Undo puts both back.
    act(() => api!.setOption('recallLine', 'closeUp', false))
    expect(shut(own()[0])).toEqual([])
    act(() => undoBoardEdit())
    expect(shut(own()[0])).toEqual([['recall', true], ['recallLine', true]])
  })

  it('is on FT’s card alone: on Phone, whose card does not close, it is not offered', () => {
    const phone = factoryBoards('phone')[0]
    const res = addWidget(phone, 'recall', boardEditContext('phone'), 'canvas')
    if (!res.ok) throw new Error(res.reason)
    let there: BoardEditApi | null = null
    const Phone = () => ((there = useBoardEdit('phone')), null)
    render(<Phone />)
    act(() => setBoardEditHost({ place: 'phone', home: 'phone', current: { ...res.board, id: 'mine' }, from: 'Phone' }))
    act(() => void enterBoardEdit('phone'))
    expect(there, 'the control is vacuous: Phone is not being edited').not.toBeNull()
    expect(boardItems(res.board).some((i) => i.key === 'recall')).toBe(true)
    expect(there!.optionsOf('recall')).toEqual([])
  })
})

describe('a panel carried to a place', () => {
  it('a panel of the board is moved there at the size on screen, as one step; a dry run changes nothing; on the air nothing moves', () => {
    const { before } = editingOwn()
    const [a, b] = widgetsOf({ layouts: { lg: own()[0].layouts.lg! } })
    expect(api!.move({ kind: 'panel', key: a }, { to: 'tab', anchor: b }, AT, true)).toBe(true)
    expect(api!.move({ kind: 'panel', key: a }, { to: 'tab', anchor: 'nope' }, AT, true)).toBe(false)
    expect(library()).toBe(before)
    const n = session!.history.past.length
    let done = false
    act(() => void (done = api!.move({ kind: 'panel', key: a }, { to: 'tab', anchor: b }, AT)))
    expect(done).toBe(true)
    const cell = own()[0].layouts.lg!.cells.find((c) => c.items.some((i) => i.key === a))!
    expect([cell.tabs, cell.items.map((i) => i.key).includes(b)]).toEqual([true, true])
    expect(session!.history.past.length).toBe(n + 1)
    expect(api!.reveal?.key).toBe(a)
    const moved = library()
    act(() => setLock('air'))
    expect(api!.move({ kind: 'panel', key: a }, { to: 'edge', side: 'left' }, AT, true)).toBe(false)
    act(() => void (done = api!.move({ kind: 'panel', key: a }, { to: 'edge', side: 'left' }, AT)))
    expect([done, library()]).toEqual([false, moved])
  })

  it('a widget carried from the palette is added to the board and stood at the place, as ONE step; a sender of another mode has no place', () => {
    editingOwn()
    const id = paletteFor('ft', 'ft', current).find((e) => !e.on && WIDGETS.find((w) => w.id === e.id)!.source === 'box')!.id
    const anchor = widgetsOf({ layouts: { lg: own()[0].layouts.lg! } })[0]
    const n = session!.history.past.length
    act(() => void api!.move({ kind: 'new', widget: id }, { to: 'stack', anchor, where: 'before' }, AT))
    const cell = own()[0].layouts.lg!.cells.find((c) => c.items.some((i) => i.key === anchor))!
    const keys = cell.items.map((i) => i.widget)
    expect(keys.indexOf(id), 'the widget does not stand where it was dropped').toBe(keys.indexOf(anchor) - 1)
    expect(session!.history.past.length).toBe(n + 1)
    act(() => undoBoardEdit())
    expect(widgetsOf(own()[0])).not.toContain(id)
    // Not a widget of this frame: refused, dry and for real, and the board is not touched.
    const before = library()
    expect(api!.move({ kind: 'new', widget: 'decode' }, { to: 'tab', anchor }, AT, true)).toBe(false)
    act(() => void api!.move({ kind: 'new', widget: 'decode' }, { to: 'tab', anchor }, AT))
    expect(library()).toBe(before)
  })

  it('above the transmit strip only what may stand there has a place', () => {
    editingOwn()
    const head = { region: 'head' as const, tier: 'lg' as const }
    const anchor = 'radioLine'
    // A strip that does not say it may stand there (the clock) has no place in the head; a feed has.
    expect(mayStandInHead(WIDGET_CATALOG.get('clock')!), 'the case is vacuous: the clock may stand in the head').toBe(false)
    expect(api!.move({ kind: 'new', widget: 'clock' }, { to: 'stack', anchor, where: 'after' }, head, true)).toBe(false)
    expect(api!.move({ kind: 'new', widget: 'clock' }, { to: 'stack', anchor: widgetsOf({ layouts: { lg: own()[0].layouts.lg! } })[0], where: 'after' }, AT, true)).toBe(true)
    const feed = widgetsOf({ layouts: { lg: own()[0].layouts.lg! } }).find((w) => mayStandInHead(WIDGET_CATALOG.get(w)!))!
    // …beside the radio line, in half of its column. Not stacked onto it: nothing is stacked or tabbed with what every
    // board must hold, where it could end up a hidden tab.
    expect(api!.move({ kind: 'panel', key: feed }, { to: 'split', anchor, side: 'right' }, head, true)).toBe(true)
    expect(api!.move({ kind: 'panel', key: feed }, { to: 'stack', anchor, where: 'after' }, head, true)).toBe(false)
    expect(api!.move({ kind: 'panel', key: feed }, { to: 'tab', anchor }, head, true)).toBe(false)
  })
})

describe('a panel’s edge dragged', () => {
  const first = () => widgetsOf({ layouts: { lg: own()[0].layouts.lg! } })[0]

  it('a dry run says what the engine would leave and changes nothing; the release changes the board once, as a step that can be undone', () => {
    const { before } = editingOwn()
    const steps = session!.history
    const key = first()
    const now = api!.sizeOf(key, AT)!
    expect(now.right, 'the case is vacuous: the first panel has no panel on its right').toBe(true)
    const dry = api!.resize(key, { right: 1 }, AT, { dry: true })
    // The readout's numbers: the panel one unit wider, the panel across it by name and one unit narrower.
    expect(dry?.size.units).toBe(now.units + 1)
    expect(dry?.across && typeof dry.across.key === 'string' && dry.across.units > 0).toBe(true)
    expect(api!.resize(key, { right: 99 }, AT, { dry: true })).toBeNull()
    expect(api!.resize(key, { left: 1 }, AT, { dry: true }), 'the canvas’s own edge moved').toBeNull()
    expect(api!.resize('nope', { right: 1 }, AT, { dry: true })).toBeNull()
    expect([library(), session!.history]).toEqual([before, steps])
    let done: unknown = null
    act(() => void (done = api!.resize(key, { right: 1 }, AT)))
    expect(done).toEqual(dry)
    expect(library()).not.toBe(before)
    expect(api!.sizeOf(key, AT)!.units).toBe(now.units + 1)
    act(() => undoBoardEdit())
    expect(library()).toBe(before)
  })

  it('on the air a dry run says no and a release changes nothing', () => {
    const { before } = editingOwn()
    const key = first()
    act(() => setLock('air'))
    expect(api!.resize(key, { right: 1 }, AT, { dry: true })).toBeNull()
    let done: unknown = 1
    act(() => void (done = api!.resize(key, { right: 1 }, AT)))
    expect([done, library()]).toEqual([null, before])
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
  })

  it('a swap is a move like any other: dry first, then one step that says both names, refused on the air', () => {
    const { before } = editingOwn()
    const [a, b] = widgetsOf({ layouts: { lg: own()[0].layouts.lg! } })
    expect(api!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT, true)).toBe(true)
    expect(library()).toBe(before)
    act(() => setLock('air'))
    let done = true
    act(() => void (done = api!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT)))
    expect([done, library()]).toEqual([false, before])
    act(() => setLock(null))
    act(() => void (done = api!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT)))
    expect(done).toBe(true)
    expect(session!.said.text).toMatch(/^Swapped .+ and .+$/)
    expect(widgetsOf({ layouts: { lg: own()[0].layouts.lg! } }).slice(0, 2)).toEqual([b, a])
  })
})

describe('a free board, edited where it is shown', () => {
  /** A free place as Conditions is one: no lock of its own, the board control as host. */
  function FreeScreen() {
    const lock = usePlaceLockOf('conditions')
    const mine = useOwnBoardAt('conditions')
    current = mine ?? FREE_STOCK
    api = useBoardEdit('conditions')
    session = useBoardEditSession()
    return <BoardControl place="conditions" home="free" factory={[]} factorySegments={false} current={current} locked={lock} />
  }
  const FREE_STOCK: Board = { v: 1, id: 'factory:conditions-dx', name: 'DX', frame: 'free', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'clock', widget: 'clock' }] }] } } }
  const mine = (): Board[] => boardLibraryState().library.homes.free?.boards ?? []
  const makeOwn = () => {
    act(
      () =>
        void changeBoardLibrary((l) => {
          const res = copyOf(l, 'free', FREE_STOCK, 'My DX')
          return res.ok ? res.library : null
        }),
    )
    act(() => showBoard('conditions', mine()[0].id))
  }

  it('a stock board of the free place is not edited here; a board of the operator’s own is, at that place and no other', () => {
    render(<FreeScreen />)
    let began = true
    act(() => void (began = enterBoardEdit('conditions')))
    expect([began, session]).toEqual([false, null])
    makeOwn()
    act(() => void (began = enterBoardEdit('conditions')))
    expect(began).toBe(true)
    expect([session!.place, session!.frame, session!.home, api?.place]).toEqual(['conditions', 'free', 'free', 'conditions'])
  })

  it('a deleted board’s Undo line reads the lock when it is pressed, even after the screen that offered it has gone: on the air the board is not put back', () => {
    const { unmount } = render(<FreeScreen />)
    makeOwn()
    const kept = library()
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /Delete this board/ })))
    expect(mine()).toEqual([])
    const line = lastToast()
    expect(line.actionLabel).toBe('Undo')
    const gone = library()
    // The operator leaves the screen (its board control goes), and then a transmission begins.
    unmount()
    act(() => setRadioOnAir(true))
    act(() => line.action!())
    expect(library(), 'a deleted board was put back on the air').toBe(gone)
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
    act(() => setRadioOnAir(false))
    act(() => line.action!())
    expect(library()).toBe(kept)
  })

  it('"Restore factory board" is off where the place has no factory board to go back to', () => {
    render(<FreeScreen />)
    makeOwn()
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    expect(screen.getByRole('menuitem', { name: /Restore factory board/ }).getAttribute('aria-disabled')).toBe('true')
  })

  it('its palette lists nothing that transmits and no cockpit’s own panel; a panel is added to the library’s board; the head has no place; on the air nothing changes', () => {
    render(<FreeScreen />)
    makeOwn()
    act(() => void enterBoardEdit('conditions'))
    act(() => setBoardPalette(true))
    const listed = api!.palette.entries.map((e) => e.id)
    expect(listed.length).toBeGreaterThan(20)
    for (const id of listed) {
      const w = WIDGETS.find((x) => x.id === id)!
      expect(w.transmits, `"${id}" transmits and is offered on a free board`).toBe('never')
      expect(w.frames === 'any' || w.frames.includes('free'), `"${id}" is a cockpit’s own`).toBe(true)
    }
    for (const sender of ['callRoster', 'bandActivity', 'decode', 'js8Rx']) expect(listed).not.toContain(sender)
    const id = api!.palette.entries.find((e) => !e.on && e.id !== 'clock')!.id
    act(() => api!.palette.add(id))
    expect(widgetsOf(mine()[0])).toContain(id)
    // A sender asked for by hand is refused by the engine, and the board is untouched.
    const before = library()
    expect(api!.move({ kind: 'new', widget: 'callRoster' }, { to: 'edge', side: 'left' }, AT, true)).toBe(false)
    act(() => void api!.move({ kind: 'new', widget: 'callRoster' }, { to: 'edge', side: 'left' }, AT))
    act(() => api!.headFill('lg', 12))
    expect(api!.move({ kind: 'panel', key: id }, { to: 'edge', side: 'top' }, { region: 'head', tier: 'lg' }, true)).toBe(false)
    expect(library()).toBe(before)
    expect(mine()[0].head).toBeUndefined()
    // The radio on the air locks a free place too.
    act(() => setRadioOnAir(true))
    expect(api!.paused).toBe(true)
    act(() => api!.remove(id))
    expect(library()).toBe(before)
    act(() => setRadioOnAir(false))
  })
})

describe('where edit mode ends', () => {
  it('the screen going ends it; a board switched from under it starts the steps again', () => {
    const { rerender } = render(<Screen />)
    enter()
    const victim = widgetsOf({ layouts: ROSTER.layouts }).find((w) => w !== 'radioLine')!
    act(() => removeInBoardEdit(victim))
    expect(session!.history.past.length).toBe(1)
    // Another hand shows the factory board again (a line's Undo, a pick in the menu).
    act(() => showBoard('ft', ROSTER.id))
    expect([session!.boardId, session!.history.past.length]).toEqual([ROSTER.id, 0])
    // The control leaves the screen.
    rerender(<Screen withControl={false} />)
    return Promise.resolve().then(() => act(() => {})).then(() => expect(session).toBeNull())
  })

  it('Done leaves and gives the keyboard back to the control that asked; nothing is asked and nothing changes', () => {
    render(<Screen />)
    const button = screen.getByRole('button', { name: /Boards/ })
    act(() => void enterBoardEdit('ft', button))
    const before = library()
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Done' })))
    expect(session).toBeNull()
    expect(document.activeElement).toBe(button)
    expect(library()).toBe(before)
  })

  it('the bar says what is being edited, and its one live region is polite', () => {
    render(<Screen />)
    enter()
    const bar = screen.getByRole('toolbar', { name: 'Board editing' })
    expect(bar.textContent).toContain('Editing board')
    const live = bar.querySelector('[aria-live]')!
    expect([live.getAttribute('aria-live'), live.getAttribute('role')]).toEqual(['polite', 'status'])
    expect(bar.querySelector('[aria-live="assertive"], [role="alert"]')).toBeNull()
    act(() => setLock('air'))
    expect(bar.textContent).toContain('Transmitting: editing resumes after')
    // Done is never off.
    expect(screen.getByRole('button', { name: 'Done' }).getAttribute('aria-disabled')).toBeNull()
  })
})

// ── OUTSIDE EDIT MODE: A BOARD OF THE OPERATOR'S OWN ─────────────────────────────────────────────────────────────

describe('TX armed holds edit mode as it holds the gestures', () => {
  const ARMED = 'TX is on: panels move when you turn TX off'

  it('armed: Arrange does not begin, with the armed line; disarmed it does', () => {
    render(<Screen />)
    act(() => setRadioArmed(true))
    let began = true
    act(() => void (began = enterBoardEdit('ft')))
    expect([began, session]).toEqual([false, null])
    expect(lastToast().message).toBe(ARMED)
    act(() => setRadioArmed(false))
    act(() => void (began = enterBoardEdit('ft')))
    expect([began, session?.lock]).toEqual([true, null])
  })

  it('armed during edit mode: the handles pause, the palette closes and does not open, the bar says why, and every move, edge, add and remove is refused; disarmed they go through', () => {
    const { before } = editingOwn()
    act(() => setBoardPalette(true))
    expect(api!.palette.open).toBe(true)
    act(() => setRadioArmed(true))
    expect([session!.lock, api!.paused, api!.palette.open]).toEqual(['armed', true, false])
    expect(document.querySelector('.shell-edit-paused')?.textContent).toBe(ARMED)
    act(() => setBoardPalette(true))
    expect(api!.palette.open, 'the palette opened while armed').toBe(false)
    expect(lastToast().message).toBe(ARMED)
    const canvas = widgetsOf({ layouts: { lg: own()[0].layouts.lg! } })
    expect(api!.move({ kind: 'panel', key: canvas[0] }, { to: 'swap', anchor: canvas[1] }, AT, true), 'a dry move while armed').toBe(false)
    const asks: Array<[string, () => unknown]> = [
      ['move', () => api!.move({ kind: 'panel', key: canvas[0] }, { to: 'swap', anchor: canvas[1] }, AT)],
      ['wider', () => api!.widen(canvas[0], 1, AT)],
      ['edge', () => api!.resize(canvas[0], { right: 1 }, AT)],
      ['add', () => api!.palette.add(paletteFor('ft', 'ft', current).find((e) => !e.on && WIDGETS.find((w) => w.id === e.id)!.source === 'box')!.id)],
      ['remove', () => removeInBoardEdit(canvas[1])],
      ['undo', () => undoBoardEdit()],
      ['revert', () => revertBoardEdits()],
    ]
    for (const [name, ask] of asks) {
      for (const t of [...toasts]) dismissToast(t.id)
      const steps = session!.history
      act(() => void ask())
      expect(library(), `${name} changed a board while armed`).toBe(before)
      expect(session!.history, `${name} moved the steps while armed`).toBe(steps)
      expect(lastToast()?.message, name).toBe(ARMED)
    }
    // A board still switches while armed: the place's own lock is not the gestures'.
    expect(placeLock('ft')).toBeNull()
    act(() => setRadioArmed(false))
    expect([session!.lock, api!.paused]).toEqual([null, false])
    let moved = false
    act(() => void (moved = api!.move({ kind: 'panel', key: canvas[0] }, { to: 'swap', anchor: canvas[1] }, AT)))
    expect(moved).toBe(true)
    expect(library()).not.toBe(before)
  })

  it('a removal’s Undo line pressed while armed is refused and STAYS, saying why; pressed again once TX is off it puts the panel back', async () => {
    const { before } = editingOwn()
    const victim = widgetsOf({ layouts: own()[0].layouts })[1]
    act(() => removeInBoardEdit(victim))
    const line = lastToast()
    const removed = library()
    expect(removed).not.toBe(before)
    act(() => leaveBoardEdit())
    act(() => setRadioArmed(true))
    let out: unknown
    act(() => void (out = line.action!()))
    await expect(out, 'a refused Undo must reject, so its line stays up').rejects.toThrow(ARMED)
    expect(library(), 'the line’s Undo changed a board while armed').toBe(removed)
    act(() => setRadioArmed(false))
    act(() => void line.action!())
    expect(widgetsOf(own()[0])).toContain(victim)
  })
})

describe('a board of the operator’s own, outside edit mode', () => {
  let live: PanelGestures | null = null
  function LiveProbe() {
    live = useLiveGestures('ft')
    return null
  }
  /** The operator's own board on screen, not in edit mode. */
  function ownOnScreen(): { before: string; keys: string[] } {
    render(
      <>
        <Screen />
        <LiveProbe />
      </>,
    )
    enter()
    act(() => removeInBoardEdit('rxfreq'))
    act(() => leaveBoardEdit())
    for (const t of [...toasts]) dismissToast(t.id)
    expect([session, isFactoryBoardId(current.id)], 'the case is vacuous: the board on screen is not the operator’s own, out of edit mode').toEqual([null, false])
    return { before: library(), keys: widgetsOf({ layouts: { lg: own()[0].layouts.lg! } }) }
  }

  it('a stock board offers nothing; a board of the operator’s own does; while it is edited, edit mode’s requests are the only ones', () => {
    render(
      <>
        <Screen />
        <LiveProbe />
      </>,
    )
    expect([isFactoryBoardId(current.id), live]).toEqual([true, null])
    enter()
    act(() => removeInBoardEdit('rxfreq'))
    expect([isFactoryBoardId(current.id), live], 'offered while the board is being edited').toEqual([false, null])
    act(() => leaveBoardEdit())
    expect(live?.place).toBe('ft')
  })

  it('a panel moved: the board changes once, through the engine, with one line that says so and an Undo that puts it back', () => {
    const { before, keys } = ownOnScreen()
    const [a, b] = keys
    expect(live!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT, true)).toBe(true)
    expect(library(), 'a dry run changed the board').toBe(before)
    let done = false
    act(() => void (done = live!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT)))
    expect(done).toBe(true)
    expect(widgetsOf({ layouts: { lg: own()[0].layouts.lg! } }).slice(0, 2)).toEqual([b, a])
    expect(lastToast().message).toMatch(/^Swapped .+ and .+$/)
    expect(lastToast().actionLabel).toBe('Undo')
    act(() => lastToast().action!())
    expect(library()).toBe(before)
    // Nothing is added outside edit mode: the palette is edit mode's.
    expect(live!.move({ kind: 'new', widget: 'clock' }, { to: 'edge', side: 'right' }, AT, true)).toBe(false)
    act(() => void live!.move({ kind: 'new', widget: 'clock' }, { to: 'edge', side: 'right' }, AT))
    expect(library()).toBe(before)
  })

  it('an edge dragged: the same engine edit as in edit mode, said in one line with Undo', () => {
    const { before, keys } = ownOnScreen()
    const now = live!.sizeOf(keys[0], AT)!
    const dry = live!.resize(keys[0], { right: 1 }, AT, { dry: true })
    expect(dry?.size.units).toBe(now.units + 1)
    expect(library()).toBe(before)
    act(() => void live!.resize(keys[0], { right: 1 }, AT))
    expect(live!.sizeOf(keys[0], AT)!.units).toBe(now.units + 1)
    expect(lastToast().message).toMatch(/^Resized /)
    act(() => lastToast().action!())
    expect(library()).toBe(before)
  })

  it('REFUSED ON THE AIR AND UNDER A CONTEST’S LOCK, read when the gesture is made: a dry run says no, a release changes nothing and says the lock’s own line', () => {
    const { before, keys } = ownOnScreen()
    const [a, b] = keys
    for (const [lock, line] of [['air', 'On the air: boards switch when the transmission ends'], ['contest', 'A contest is running: boards are locked']] as const) {
      act(() => setLock(lock))
      expect(live!.paused, lock).toBe(true)
      expect(live!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT, true), lock).toBe(false)
      expect(live!.resize(a, { right: 1 }, AT, { dry: true }), lock).toBeNull()
      let moved = true
      act(() => void (moved = live!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT)))
      expect([moved, library()], lock).toEqual([false, before])
      expect(lastToast().message).toBe(line)
      let sized: unknown = 1
      act(() => void (sized = live!.resize(a, { right: 1 }, AT)))
      expect([sized, library()], lock).toEqual([null, before])
      for (const t of [...toasts]) dismissToast(t.id)
      act(() => live!.sayPaused!())
      expect(lastToast().message).toBe(line)
    }
    act(() => setLock(null))
    expect(live!.paused).toBe(false)
  })

  it('REFUSED WHILE TRANSMIT IS ARMED AND NOT KEYED (TX On, waiting for its slot): a drag, an edge, a corner and a swap are refused with the armed line; disarmed they are taken', () => {
    const { before, keys } = ownOnScreen()
    const [a, b] = keys
    const line = 'TX is on: panels move when you turn TX off'
    act(() => setRadioArmed(true))
    // The place's own lock (what a board switch reads) is the air's and the contest's: armed holds the gestures and edit mode.
    expect([placeLock('ft'), live!.paused]).toEqual([null, true])
    expect(live!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT, true), 'a dry swap').toBe(false)
    expect(live!.move({ kind: 'panel', key: a }, { to: 'edge', side: 'right' }, AT, true), 'a dry drag').toBe(false)
    expect(live!.resize(a, { right: 1 }, AT, { dry: true }), 'a dry edge').toBeNull()
    expect(live!.resize(a, { right: 1, bottom: 1 }, AT, { dry: true }), 'a dry corner').toBeNull()
    for (const [what, go] of [
      ['a swap', () => live!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT)],
      ['a drag', () => live!.move({ kind: 'panel', key: a }, { to: 'edge', side: 'right' }, AT)],
      ['an edge', () => live!.resize(a, { right: 1 }, AT)],
      ['a corner', () => live!.resize(a, { right: 1, bottom: 1 }, AT)],
    ] as const) {
      for (const t of [...toasts]) dismissToast(t.id)
      let out: unknown = 1
      act(() => void (out = go()))
      expect([out === false || out === null, library()], what).toEqual([true, before])
      expect(lastToast()?.message, what).toBe(line)
    }
    for (const t of [...toasts]) dismissToast(t.id)
    act(() => live!.sayPaused!())
    expect(lastToast().message).toBe(line)
    // Keyed as well, the air's line is the one said.
    act(() => setRadioOnAir(true))
    act(() => live!.sayPaused!())
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
    act(() => setRadioOnAir(false))
    act(() => setRadioArmed(false))
    expect(live!.paused).toBe(false)
    let moved = false
    act(() => void (moved = live!.move({ kind: 'panel', key: a }, { to: 'swap', anchor: b }, AT)))
    expect(moved).toBe(true)
    expect(library()).not.toBe(before)
  })

  it('a carried panel is dropped AT ONCE when transmit is armed under it: no mark stays, and the release changes nothing', () => {
    const { before, keys } = ownOnScreen()
    const main = document.createElement('main')
    main.className = 'board-frame'
    document.body.appendChild(main)
    const pointer = (type: string, x: number, y: number) => act(() => void window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1, buttons: 1 })))
    try {
      watchBoardDrag({ button: 0, clientX: 100, clientY: 100, currentTarget: null }, { kind: 'panel', key: keys[0] }, main, 'ft')
      pointer('pointermove', 160, 100)
      expect(main.hasAttribute('data-board-dragging'), 'the case is vacuous: no drag began').toBe(true)
      act(() => setRadioArmed(true))
      expect(main.hasAttribute('data-board-dragging'), 'the drag outlived TX being armed').toBe(false)
      pointer('pointerup', 160, 100)
      expect(library()).toBe(before)
    } finally {
      act(() => setRadioArmed(false))
      main.remove()
    }
  })

  it('the lock is read again when Undo is pressed: a line left over from before a transmission undoes nothing during it', () => {
    const { keys } = ownOnScreen()
    act(() => void live!.move({ kind: 'panel', key: keys[0] }, { to: 'swap', anchor: keys[1] }, AT))
    const moved = library()
    const undo = lastToast().action!
    act(() => setLock('air'))
    act(() => undo())
    expect(library(), 'an Undo was applied on the air').toBe(moved)
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
  })

  it('Undo of a gesture pressed while TX is armed is refused and its line STAYS, saying why; pressed again once TX is off it puts the panels back', async () => {
    const { before, keys } = ownOnScreen()
    act(() => void live!.move({ kind: 'panel', key: keys[0] }, { to: 'swap', anchor: keys[1] }, AT))
    const moved = library()
    expect(moved).not.toBe(before)
    const undo = lastToast().action!
    act(() => setRadioArmed(true))
    let out: unknown
    act(() => void (out = undo()))
    await expect(out, 'a refused Undo must reject, so its line stays up').rejects.toThrow('TX is on: panels move when you turn TX off')
    expect(library(), 'an Undo rearranged the panels while armed').toBe(moved)
    act(() => setRadioArmed(false))
    act(() => void undo())
    expect(library()).toBe(before)
  })

  it('THE HEAD IS NEVER CHANGED OUTSIDE EDIT MODE: a request that names it is refused, dry or not, whatever it asks', () => {
    const { before, keys } = ownOnScreen()
    const head: BoardEditAt = { region: 'head', tier: 'lg' }
    const inHead = widgetsOf({ layouts: {}, head: { lg: own()[0].head!.lg ?? Object.values(own()[0].head!)[0]! } })
    expect(inHead.length, 'the case is vacuous: the board has no head').toBeGreaterThan(0)
    const feed = keys.find((w) => mayStandInHead(WIDGET_CATALOG.get(w)!))!
    expect(live!.move({ kind: 'panel', key: feed }, { to: 'split', anchor: inHead[0], side: 'right' }, head, true)).toBe(false)
    expect(live!.resize(inHead[0], { right: 1 }, head, { dry: true })).toBeNull()
    act(() => void live!.move({ kind: 'panel', key: feed }, { to: 'split', anchor: inHead[0], side: 'right' }, head))
    act(() => void live!.resize(inHead[0], { right: 1 }, head))
    expect(library()).toBe(before)
  })

  it('LOCK LAYOUT takes the gestures away, in this window, and gives them back; it is a tick in the Boards menu, off for a stock board', () => {
    const { before, keys } = ownOnScreen()
    expect(layoutLocked('ft')).toBe(false)
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /^Lock layout/ })))
    expect([layoutLocked('ft'), live]).toEqual([true, null])
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    expect(screen.getByRole('menuitem', { name: /Lock layout/ }).textContent).toContain('✓')
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /Lock layout/ })))
    expect(layoutLocked('ft')).toBe(false)
    expect(live?.place).toBe('ft')
    act(() => setLayoutLocked('ft', true))
    expect(live).toBeNull()
    expect(library()).toBe(before)
    expect(keys.length).toBeGreaterThan(1)
    act(() => setLayoutLocked('ft', false))
  })

  it('a stored lock that is not a list of names is no lock', () => {
    surfaceSet('nexus.boards.layoutLocked', '{"ft":true}')
    expect(layoutLocked('ft')).toBe(false)
    surfaceSet('nexus.boards.layoutLocked', '["ft", 7, ""]')
    expect(layoutLocked('ft')).toBe(true)
    surfaceSet('nexus.boards.layoutLocked', 'junk')
    expect(layoutLocked('ft')).toBe(false)
  })
})

describe('Arrange: edit mode in one click, and the narrow window’s own arrangement', () => {
  it('the Arrange button begins edit mode, is gone while the board is edited, and is refused under a lock with the lock’s line', () => {
    render(<Screen />)
    const btn = () => screen.queryByRole('button', { name: 'Arrange' })
    expect(btn()).not.toBeNull()
    act(() => setLock('air'))
    expect(btn()!.getAttribute('aria-disabled')).toBe('true')
    act(() => void fireEvent.click(btn()!))
    expect(session).toBeNull()
    expect(lastToast().message).toBe('On the air: boards switch when the transmission ends')
    act(() => setLock(null))
    act(() => void fireEvent.click(btn()!))
    expect(session?.place).toBe('ft')
    expect(btn(), 'Arrange is offered while the board is being arranged').toBeNull()
    act(() => leaveBoardEdit())
    expect(btn()).not.toBeNull()
  })

  it('where the canvas draws the arrangement merged the bar says so and offers "Arrange for this size", which stores what is shown as this size’s own', () => {
    editingOwn()
    expect(screen.queryByRole('button', { name: 'Arrange for this size' })).toBeNull()
    // A canvas far too narrow for the lg arrangement's columns: the board is drawn merged at xs.
    const narrow: BoardEditAt = { region: 'canvas', tier: 'xs', canvas: { widthPx: 420, fontPx: 13 } }
    const hadXs = own()[0].layouts.xs
    act(() => api!.arranging('xs', narrow))
    expect(session!.narrowed).toEqual(narrow)
    expect(screen.getByRole('toolbar').textContent).toContain('This window is showing a narrower arrangement')
    const before = library()
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Arrange for this size' })))
    const stored = own()[0].layouts.xs
    if (JSON.stringify(stored) === JSON.stringify(hadXs)) {
      // The board already had this size's arrangement and draws its own tracks: nothing to store, and it says so.
      expect(library()).toBe(before)
    } else {
      expect(resolveLayout(own()[0].layouts, { tier: 'xs', width: 420, fontPx: 13 }, sizingOf(WIDGET_CATALOG)).reflowed).toBe(false)
      expect(session!.said.text).toBe('This window size now has its own arrangement')
      act(() => undoBoardEdit())
      expect(library()).toBe(before)
    }
    // On the air the button says why and changes nothing.
    act(() => setLock('air'))
    const locked = library()
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Arrange for this size' })))
    expect(library()).toBe(locked)
    // The canvas drawing its own tracks again takes the offer away.
    act(() => setLock(null))
    act(() => api!.arranging('lg', null))
    expect(screen.queryByRole('button', { name: 'Arrange for this size' })).toBeNull()
  })
})
