// @vitest-environment jsdom
//
// "CLOSE UP WHEN NOBODY IS PICKED" ON FT'S CALLSIGN CARD (features/widgets/ft/cardCloseUp, features/boards/boardItemEmpty):
//   · off, as it comes and on every board kept before: the card stands there whoever it is about, nobody included;
//   · on: with nobody it is gone from its stack, its own column or as the one-line card, and with a station it is back at
//     its height; behind a tab and while the board is arranged it is always drawn;
//   · it comes and goes ONLY when no row under the mouse moves: not within a second of a press or release, not while a
//     button is held or the mouse moves, taken back if the mouse sets off as it changes, and never where what is under the mouse would move (it is made, measured and
//     taken back with every scroll as it was);
//   · its switch is in the card's ⚙, on FT alone, one for every width, and it is not written to a shared board.
// jsdom lays nothing out, so what is under the mouse is handed to it here; the rows on a real screen, clicked at several
// speeds, are the cardclose probe's (ui/probe/cardclose-probe.mjs).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { CARD_LINE_KEY } from './FtWidgets'
import { FT_CLASSIC_BOARD, FT_EME_BOARD, renderFtWidget } from './ftBoards'
import { FtFrameProvider } from './ftFrame'
import { selectStation } from '../selectionBus'
import { ftSlicesFrom, publishFtSlices } from '../../selfFed/ft'
import { APP_SNAPSHOT } from '../../../appCockpits.testkit'
import { BoardCanvas } from '../../boards/BoardCanvas'
import type { BoardEditApi } from '../../boards/boardEditMode'
import { coerceBoard, exportBoard, type Board } from '../../boards/boardSchema'
import { WIDGET_CATALOG } from '../registry'
import type { AppSnapshot } from '../../../types'

vi.mock('../../../api', async (real) => ({ ...(await real<object>()), askLog: async () => { throw new Error('no log') }, resolveEntity: async () => null, qrzLookup: async () => null }))

const cell = (x: number, y: number, items: Array<string | { key: string; widget: string }>, more = {}) => ({ x, y, items: items.map((i) => (typeof i === 'string' ? { widget: i } : i)), ...more })
const board = (cells: unknown[], cols: number, recall: Record<string, unknown> | null = { closeUp: true }, more = {}): Board => {
  const res = coerceBoard({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', layouts: { lg: { cols, cells } }, ...(recall ? { settings: { recall, [CARD_LINE_KEY]: recall } } : {}), ...more }, WIDGET_CATALOG, { home: 'ft' })
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
/** Band Activity beside the card over Stations, as Classic has them. */
const STACK = (recall?: Record<string, unknown> | null) => board([cell(0, 0, ['bandActivity']), cell(1, 0, ['recall', 'stations'])], 2, recall)
/** The card under Band Activity, whose panel is then that much lower while the card is drawn. */
const UNDER = () => board([cell(0, 0, ['bandActivity', 'recall']), cell(1, 0, ['rxfreq'])], 2)
const COLUMN = () => board([cell(0, 0, ['bandActivity']), cell(1, 0, ['recall']), cell(2, 0, ['rxfreq'])], 3)

const frameOf = (key: string) => document.querySelector<HTMLElement>(`.board-widget[data-item="${key}"]`)!
const drawn = (key = 'recall') => {
  const w = frameOf(key)
  return w.style.display !== 'none' && w.closest<HTMLElement>('.board-cell')!.style.display !== 'none'
}
const pick = (call: string | null) => act(() => selectStation(call))
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
/** Where the mouse stands, and the list there: `follows` says it stands under the card and so moves with it. */
let under: HTMLElement | null = null
const send = (type: string, x: number, y: number, more = {}) => act(() => void window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerType: 'mouse', buttons: 0, ...more })))
const over = (key: string | null, x = 50, y = 50) => {
  under = key ? frameOf(key).querySelector<HTMLElement>('[data-row]')! : null
  send('pointermove', x, y)
}
const leave = () => act(() => void document.documentElement.dispatchEvent(Object.assign(new Event('pointerleave'), { pointerType: 'mouse' })))

const show = (b: Board, edit: BoardEditApi | null = null) => {
  const ui = (e: BoardEditApi | null) => (
    <FtFrameProvider actions={{ onCall: () => {} }}>
      <main className="board-frame">
        <BoardCanvas frame="ft" board={b} catalog={WIDGET_CATALOG} edit={e} renderWidget={(ctx) => (ctx.item.widget === 'recall' ? renderFtWidget(ctx) : <div data-row={ctx.item.key} />)} />
      </main>
    </FtFrameProvider>
  )
  const r = render(ui(edit))
  return (e: BoardEditApi | null) => r.rerender(ui(e))
}
const editApi = { frame: 'ft', place: 'ft', paused: false, selected: null, reveal: null, nameOf: (w: string) => w, palette: { open: false, entries: [] }, optionsOf: () => [], sizeOf: () => null, arranging: () => {} } as unknown as BoardEditApi

beforeEach(() => {
  vi.useFakeTimers()
  document.documentElement.dataset.viewport = 'lg'
  under = null
  document.elementFromPoint = () => under
  // A row under the card stands 126 px lower while the card is drawn; every other one stands still. The panels that share
  // the card's stack are 126 px less high then.
  HTMLElement.prototype.getBoundingClientRect = function () {
    const top = this.dataset.row === 'stations' && drawn() ? 126 : 0
    const height = !this.dataset.item ? 20 : drawn() && this.closest('.board-cell')!.contains(frameOf('recall')) ? 300 : 426
    return { x: 0, y: top, left: 0, top, right: 100, bottom: top + height, width: 100, height, toJSON: () => ({}) }
  }
  const SNAP = { ...APP_SNAPSHOT, qso: null } as unknown as AppSnapshot
  act(() => publishFtSlices(ftSlicesFrom(SNAP, 'FT8', { needByCall: new Map() }, { markerWidthHz: 50, theme: 'dark' }, false)))
})
afterEach(() => {
  cleanup()
  act(() => {
    selectStation(null)
    publishFtSlices(undefined)
  })
  vi.useRealTimers()
  delete (HTMLElement.prototype as Partial<HTMLElement>).getBoundingClientRect
  delete (document as Partial<Document>).elementFromPoint
  delete document.documentElement.dataset.viewport
})

describe('off, as it comes', () => {
  it.each([['a board that says nothing of it', null], ['one kept with the card’s height', { height: 1.4 }], ['one with it off', { closeUp: false }], ['one with a damaged switch', { closeUp: 'yes' }]] as const)('%s: the card stands there with nobody, with a station and after it', (_, recall) => {
    show(STACK(recall))
    for (const call of [null, 'K1ABC', null]) {
      pick(call)
      wait(5000)
      expect(drawn()).toBe(true)
    }
  })
})

describe('on', () => {
  it('in a stack: gone with nobody, as the board is first drawn too; back with a station; gone after it', () => {
    show(STACK())
    expect(drawn()).toBe(false)
    expect(drawn('stations')).toBe(true)
    pick('K1ABC')
    wait(600)
    expect(drawn()).toBe(true)
    expect(frameOf('recall').textContent).toContain('K1ABC')
    pick(null)
    wait(600)
    expect(drawn()).toBe(false)
  })

  it('back at the height the operator gave it', () => {
    show(STACK({ closeUp: true, height: 1.6 }))
    pick('K1ABC')
    wait(600)
    expect(drawn()).toBe(true)
    expect(frameOf('recall').querySelector<HTMLElement>('.cockpit-recall-box')!.style.getPropertyValue('--card-share')).toBe('1.6')
  })

  it('in a column of its own the column goes, and comes back', () => {
    show(COLUMN())
    const cols = () => document.querySelector('.board-canvas')!.getAttribute('data-board-cols')
    expect([drawn(), cols()]).toEqual([false, '2'])
    pick('K1ABC')
    wait(600)
    expect([drawn(), cols()]).toEqual([true, '3'])
  })

  it('the one-line card too', () => {
    show(board([cell(0, 0, [{ key: CARD_LINE_KEY, widget: 'recall' }]), cell(0, 1, ['callRoster'])], 1))
    expect(drawn(CARD_LINE_KEY)).toBe(false)
    pick('K1ABC')
    wait(600)
    expect(drawn(CARD_LINE_KEY)).toBe(true)
  })

  it('behind a tab it stays: a tab has no room to give', () => {
    show(board([cell(0, 0, ['recall', 'stations'], { tabs: true })], 1))
    expect(drawn()).toBe(true)
  })

  it('while the board is arranged it is drawn, so its ⚙ is always there; after it, gone again', () => {
    const edit = show(STACK(), editApi)
    expect(drawn()).toBe(true)
    edit(null)
    expect(drawn()).toBe(false)
  })
})

describe('never under the mouse', () => {
  it('the mouse on a list the card would move: it waits, however long, and comes half a second after the mouse has gone', () => {
    show(STACK())
    over('stations')
    pick('K1ABC')
    wait(60_000)
    expect(drawn()).toBe(false)
    over(null, 900, 5)
    wait(400)
    expect(drawn()).toBe(false)
    wait(200)
    expect(drawn()).toBe(true)
    // …and going: the same.
    wait(400)
    over('stations')
    pick(null)
    wait(60_000)
    expect(drawn()).toBe(true)
    leave()
    wait(600)
    expect(drawn()).toBe(false)
  })

  it('the mouse on a list the card shortens from below: it waits there too, for the list goes back to its newest line', () => {
    show(UNDER())
    over('bandActivity')
    pick('K1ABC')
    wait(60_000)
    expect(drawn()).toBe(false)
    over('rxfreq', 300)
    wait(600)
    expect(drawn(), 'on the list beside it, which keeps its height').toBe(true)
    wait(400)
    over('bandActivity')
    pick(null)
    wait(60_000)
    expect(drawn()).toBe(true)
    leave()
    wait(600)
    expect(drawn()).toBe(false)
  })

  it('a change taken back leaves every list scrolled as it was', () => {
    show(STACK())
    const list = frameOf('stations').querySelector<HTMLElement>('[data-row]')!
    // A list that loses its scroll as it is laid out at another size, as a browser's does.
    let at = 40
    const place = list.getBoundingClientRect.bind(list)
    list.getBoundingClientRect = () => ((at = drawn() ? 0 : at), place())
    Object.defineProperty(list, 'scrollTop', { get: () => at, set: (v: number) => (at = v) })
    over('stations')
    pick('K1ABC')
    wait(5000)
    expect([drawn(), at]).toEqual([false, 40])
  })

  it('the mouse on a list that stays put: it comes there too, a second after the click that picked', () => {
    show(STACK())
    over('bandActivity')
    wait(5000)
    send('pointerdown', 50, 50, { buttons: 1 })
    send('pointerup', 50, 50)
    pick('K1ABC')
    wait(950)
    expect(drawn(), 'within a second of the click').toBe(false)
    wait(100)
    expect(drawn()).toBe(true)
  })

  it('a slow second click starts the second over', () => {
    show(STACK())
    over('bandActivity')
    wait(5000)
    pick('K1ABC')
    for (let i = 0; i < 4; i++) {
      send('pointerdown', 50, 50, { buttons: 1 })
      send('pointerup', 50, 50)
      wait(900)
      expect(drawn()).toBe(false)
    }
    wait(150)
    expect(drawn()).toBe(true)
  })

  it('not while a button is held, nor while the mouse moves', () => {
    show(STACK())
    over('bandActivity')
    wait(5000)
    send('pointerdown', 50, 50, { buttons: 1 })
    pick('K1ABC')
    wait(60_000)
    expect(drawn(), 'a button held').toBe(false)
    send('pointerup', 50, 50)
    for (let i = 0; i < 20; i++) {
      wait(300)
      send('pointermove', 60 + i, 50)
    }
    expect(drawn(), 'the mouse moving').toBe(false)
    wait(600)
    expect(drawn()).toBe(true)
  })

  it('a mouse that sets off within a fifth of a second of the change takes it back, with every scroll; later it stands', () => {
    show(STACK())
    over(null, 900, 5)
    wait(5000)
    pick('K1ABC')
    wait(500)
    expect(drawn(), 'the control is vacuous: the card had not come').toBe(true)
    wait(150)
    send('pointermove', 700, 5)
    expect(drawn(), 'set off before the eye had seen it').toBe(false)
    for (let i = 0; i < 5; i++) {
      wait(100)
      send('pointermove', 600 - i, 5)
      expect(drawn()).toBe(false)
    }
    wait(510)
    expect(drawn()).toBe(true)
    wait(220)
    send('pointermove', 300, 5)
    expect(drawn(), 'set off after it was seen').toBe(true)
  })

  it('the first move taken back is the one that enters another element, which a browser tells first as that', () => {
    show(STACK())
    over(null, 900, 5)
    wait(5000)
    pick('K1ABC')
    wait(650)
    expect(drawn(), 'the control is vacuous: the card had not come').toBe(true)
    send('pointerover', 900, 5)
    expect(drawn(), 'the change itself put another element under a mouse that rests').toBe(true)
    send('pointerover', 700, 5)
    send('pointermove', 700, 5)
    expect(drawn()).toBe(false)
  })

  it('a finger that lands within half a second of the change takes it back, before its tap; later it stands', () => {
    const tap = (x: number) => {
      for (const type of ['pointerover', 'pointerdown', 'pointerup']) send(type, x, 5, { pointerType: 'touch', buttons: type === 'pointerdown' ? 1 : 0 })
    }
    show(STACK())
    tap(900)
    wait(5000)
    pick('K1ABC')
    wait(500)
    expect(drawn(), 'the control is vacuous: the card had not come').toBe(true)
    wait(450)
    tap(700)
    expect(drawn(), 'aimed before the eye had seen it').toBe(false)
    wait(950)
    expect(drawn(), 'within a second of the tap').toBe(false)
    wait(100)
    expect(drawn()).toBe(true)
    wait(550)
    tap(300)
    expect(drawn(), 'landed after it was seen').toBe(true)
  })

  it('a contact that ends and another that starts at once leave it standing', () => {
    show(STACK())
    pick('K1ABC')
    wait(600)
    pick(null)
    wait(300)
    pick('W9XYZ')
    wait(300)
    expect(drawn()).toBe(true)
    wait(5000)
    expect(drawn()).toBe(true)
  })
})

describe('kept', () => {
  it('with the board, and never written to a shared one, which keeps the card’s height', () => {
    const b = STACK({ closeUp: true, height: 1.3 })
    expect(b.settings!.recall).toEqual({ closeUp: true, height: 1.3 })
    const file = JSON.parse(exportBoard(b, undefined, WIDGET_CATALOG)) as { board: Board }
    expect(file.board.settings!.recall).toEqual({ height: 1.3 })
  })

  it('no stock board comes with it', () => {
    for (const b of [FT_CLASSIC_BOARD, FT_EME_BOARD]) expect(JSON.stringify(b)).not.toContain('closeUp')
  })
})
