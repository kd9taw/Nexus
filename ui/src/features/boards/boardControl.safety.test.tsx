// @vitest-environment jsdom
//
// PANEL CONTROL AND THE STOP LINE. Whatever a swap, an edge drag or "arrange for this size" does to a board, the
// transmit strip and the dock are the same elements, in the same place among the frame's children, with the same
// content, and nothing in them is inert or disabled for it; and no new operation can be handed a name that is not
// the head or the canvas, or a key that is not a panel of the board.
//
// jsdom lays nothing out: that Stop TX stands at the same pixels and is topmost through a drag is Chrome's to hold
// (the boardedit probe). What is held here is identity and order, over EVERY swap and EVERY edge of every panel of a
// real board, to both limits.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { BoardFrame } from './BoardFrame'
import { BOARD_TIERS, type BoardTier } from './boardGrid'
import { arrangeForSize, arrangementAt, moveWidget, panelAcross, panelSize, resizeEdge, resizePanel, type BoardRegion, type EditContext, type EditResult, type PanelEdge } from './boardEdit'
import { namesTxControl, widgetsOf, type Board } from './boardSchema'
import { WIDGET_CATALOG } from '../widgets/registry'
import { factoryBoardsFor, factoryIdsOf } from '../widgets/factoryBoards'
import { OPERATING_FRAME_IDS, type OperatingFrameId } from './frames'

afterEach(() => {
  delete document.documentElement.dataset.viewport
  cleanup()
})

const strip = (
  <div className="cockpit-txstrip" data-testid="strip">
    <button type="button">TX On</button>
    <button type="button" className="op-btn stop">
      Stop TX
    </button>
  </div>
)
const dock = (
  <div className="cockpit-txdock" data-testid="dock">
    <button type="button">PTT</button>
    <button type="button">Send</button>
  </div>
)
const frameOf = (frame: OperatingFrameId, board: Board) => <BoardFrame frame={frame} strip={strip} dock={dock} board={board} catalog={WIDGET_CATALOG} renderWidget={({ item }) => <div data-content={item.key} />} headDivider />

/** Every board a panel-control edit answers from one board at one size: every swap, and every edge of every panel
 *  taken as far as the engine lets it go, each way, its own segment and the whole line. */
function editsOf(board: Board, ctx: EditContext, tier: BoardTier): Board[] {
  const out: Board[] = []
  const take = (res: EditResult) => void (res.ok && out.push(res.board))
  for (const region of ['head', 'canvas'] as const) {
    const keys = (arrangementAt(board, region, tier)?.cells ?? []).flatMap((c) => c.items.map((i) => i.key))
    for (const key of keys) {
      for (const anchor of keys) take(moveWidget(board, key, { to: 'swap', anchor }, ctx, tier, region))
      for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
        for (const dir of [1, -1]) {
          for (const line of [false, true]) {
            // To the limit: the last step the engine takes.
            let last: EditResult | null = null
            for (let n = 1; n <= 24; n++) {
              const res = resizeEdge(board, key, edge, dir * n, ctx, tier, region, line)
              if (!res.ok) break
              last = res
            }
            if (last) take(last)
          }
        }
      }
    }
  }
  return out
}

describe('every swap and every edge of every panel, to both limits: the strip and the dock are untouched', () => {
  for (const frame of ['phone', 'cw', 'ft'] as const satisfies readonly OperatingFrameId[]) {
    it(`${frame}: the same strip and dock elements, in the same place, with the same content, after every edit`, () => {
      document.documentElement.dataset.viewport = 'lg'
      const ctx: EditContext = { catalog: WIDGET_CATALOG, home: frame, factoryIds: factoryIdsOf }
      const board = factoryBoardsFor(frame, 'full')[0]
      const tier = (['lg', 'xl', 'md'] as const).find((t) => board.layouts[t]) ?? BOARD_TIERS.find((t) => board.layouts[t])!
      const edits = editsOf(board, ctx, tier)
      expect(edits.length, 'the case is vacuous: no swap and no edge drag was taken').toBeGreaterThan(20)
      const { container, getByTestId, rerender } = render(frameOf(frame, board))
      const main = container.querySelector<HTMLElement>('.board-frame')!
      const kids = () => [...main.children].map((el) => el.getAttribute('data-testid') ?? el.className.split(' ')[0])
      const [stripEl, dockEl] = [getByTestId('strip'), getByTestId('dock')]
      const was = { kids: kids(), strip: stripEl.outerHTML, dock: dockEl.outerHTML }
      expect(was.kids.filter((k) => k === 'strip' || k === 'dock')).toEqual(['strip', 'dock'])
      for (const [n, edited] of edits.entries()) {
        rerender(frameOf(frame, edited))
        // The same elements, not equal ones.
        expect([getByTestId('strip'), getByTestId('dock')], `edit ${n}`).toEqual([stripEl, dockEl])
        expect([stripEl.outerHTML, dockEl.outerHTML], `edit ${n}`).toEqual([was.strip, was.dock])
        // In the same place among the frame's children (a head a swap emptied would draw no head: none does here).
        expect(kids().filter((k) => k !== 'board-head' && k !== 'pane-splitter'), `edit ${n}`).toEqual(was.kids.filter((k) => k !== 'board-head' && k !== 'pane-splitter'))
        expect(kids().indexOf('strip')).toBeLessThan(kids().indexOf('board-canvas'))
        expect(kids().indexOf('board-canvas')).toBeLessThan(kids().indexOf('dock'))
        expect(main.querySelector('.cockpit-txstrip [inert], .cockpit-txdock [inert], .cockpit-txstrip :disabled, .cockpit-txdock :disabled'), `edit ${n}`).toBeNull()
        expect(stripEl.closest('[inert]') ?? dockEl.closest('[inert]')).toBeNull()
        // No panel of the board stands inside the strip or the dock, and neither holds a handle or a ghost.
        expect(main.querySelector('.cockpit-txstrip .board-widget, .cockpit-txdock .board-widget, .cockpit-txstrip [class*="board-edit"], .cockpit-txdock [class*="board-edit"]'), `edit ${n}`).toBeNull()
      }
      // Dozens of full rerenders: about 2 s alone, past vitest's 5 s default on a loaded CI runner.
    }, 15_000)
  }
})

describe('no panel-control operation can name the strip, the dock or a transmit control', () => {
  const frame = 'phone'
  const ctx: EditContext = { catalog: WIDGET_CATALOG, home: frame, factoryIds: factoryIdsOf, canvas: { widthPx: 1600, fontPx: 13 } }
  const board = factoryBoardsFor(frame, 'full')[0]
  const tier = (['lg', 'xl', 'md'] as const).find((t) => board.layouts[t])!
  const key = arrangementAt(board, 'canvas', tier)!.cells[0].items[0].key
  const refused = (res: EditResult) => (res.ok ? JSON.stringify(res.board) === JSON.stringify(board) : true)

  it('a region that is not the head or the canvas is nobody’s arrangement: every operation refuses it and answers no board', () => {
    for (const bad of ['strip', 'dock', 'txstrip', 'frame', '', '__proto__'] as unknown as BoardRegion[]) {
      // (A name the type does not hold reads as the canvas at worst: the panel is then found there or not at all, and
      // no arrangement of that name is ever written.)
      const answers: EditResult[] = [
        moveWidget(board, key, { to: 'swap', anchor: key }, ctx, tier, bad),
        resizeEdge(board, 'nope', 'right', 1, ctx, tier, bad),
        resizePanel(board, 'nope', { right: 1, bottom: 1 }, ctx, tier, bad),
      ]
      for (const res of answers) {
        expect(refused(res), String(bad)).toBe(true)
        if (res.ok) for (const k of Object.keys(res.board)) expect(['v', 'id', 'name', 'frame', 'base', 'tags', 'layouts', 'head', 'headFill', 'settings']).toContain(k)
      }
    }
  })

  it('a key that names a transmit or stop control is no panel: swap, an edge, a corner, a size and a neighbour all answer that it is not there', () => {
    const names = ['stopTx', 'ptt', 'tx1', 'txEnable', 'haltTx', 'sendMacro', 'abort', 'tune']
    expect(names.filter(namesTxControl).length, 'the case is vacuous: the gate does not know these as transmit names').toBeGreaterThan(3)
    for (const name of names) {
      for (const region of ['head', 'canvas'] as const) {
        expect(moveWidget(board, name, { to: 'swap', anchor: key }, ctx, tier, region)).toEqual({ ok: false, reason: 'missing' })
        expect(moveWidget(board, key, { to: 'swap', anchor: name }, ctx, tier, 'canvas').ok).toBe(false)
        for (const edge of ['left', 'right', 'top', 'bottom'] as PanelEdge[]) expect(resizeEdge(board, name, edge, 1, ctx, tier, region)).toEqual({ ok: false, reason: 'missing' })
        expect(resizePanel(board, name, { right: 1 }, ctx, tier, region)).toEqual({ ok: false, reason: 'missing' })
        expect(panelSize(board, name, ctx, tier, region)).toBeNull()
        expect(panelAcross(board, name, 'right', tier, region)).toBeNull()
      }
    }
  })

  it('what any of them answers holds only what the board held: no widget is added, and none that the frame may not host', () => {
    const before = [...widgetsOf(board)].sort()
    const every: EditResult[] = [arrangeForSize(board, { ...ctx, canvas: { widthPx: 500, fontPx: 13 } }, 'xs'), ...editsOf(board, ctx, tier).map((b): EditResult => ({ ok: true, board: b }))]
    let n = 0
    for (const res of every) {
      if (!res.ok) continue
      n++
      expect([...widgetsOf(res.board)].sort()).toEqual(before)
      expect(res.board.frame).toBe(board.frame)
    }
    expect(n).toBeGreaterThan(20)
    expect(OPERATING_FRAME_IDS).toContain(frame)
  })
})
