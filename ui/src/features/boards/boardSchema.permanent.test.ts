// WHAT IS PART OF THE SCREEN IS ON EVERY BOARD OF IT (boardSchema `coerceBoard`, `BoardWidgetSpec.permanent`).
//
// The radio line (and Phone's and CW's radio head) can be moved and resized and never removed: the editor refuses
// (boardEdit). But a board also comes from storage and from a file, and a stored or imported board that lacks it
// would draw a screen with no radio line. So the gate puts it back: at the top of the head, at every size at which
// neither the head nor the canvas the board draws there holds it. Reading the answer again changes nothing.
import { describe, expect, it } from 'vitest'
import { BOARD_TIERS, layoutForTier } from './boardGrid'
import { boardCatalog, coerceBoard, type Board } from './boardSchema'
import { FILL_IDS, SHARED_SPECS, STRIP_IDS } from './boards.testkit'

const [F1, F2] = FILL_IDS
const [S1] = STRIP_IDS
const CAT = boardCatalog([
  ...SHARED_SPECS,
  { id: 'line', role: 'content', frames: ['ft', 'cw'], transmits: 'never', head: true, permanent: true, required: true },
  // Permanent and NOT required: it stays on a board it is on, and no board must hold it (Phone's radio head).
  { id: 'phoneHead', role: 'content', frames: ['phone'], transmits: 'never', head: true, permanent: true },
])
const cell = (x: number, y: number, ...widgets: string[]) => ({ x, y, w: 1, h: 1, items: widgets.map((widget) => ({ key: widget, widget })) })
const read = (raw: unknown, home?: string): Board => {
  const res = coerceBoard(raw, CAT, home ? { home } : {})
  if (!res.ok) throw new Error(res.reason)
  // A fixed point: the answer read again is the answer, with nothing more to say.
  expect(coerceBoard(JSON.parse(JSON.stringify(res.board)), CAT, home ? { home } : {})).toEqual({ ok: true, board: res.board, dropped: [], left: [], moved: [], adjusted: [], droppedKeys: [] })
  return res.board
}
/** The widgets the board draws at a size: the head it resolves there, then the canvas. */
const drawnAt = (b: Board, tier: (typeof BOARD_TIERS)[number]) => [layoutForTier(b.head ?? {}, tier), layoutForTier(b.layouts, tier)].map((l) => (l?.cells ?? []).flatMap((c) => c.items.map((i) => i.widget)))

describe('the radio line is on every board of its screen', () => {
  it('a stored board with no radio line anywhere gets it back as the head’s first row, at every size', () => {
    const b = read({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', layouts: { md: { cols: 1, cells: [cell(0, 0, F1)] }, xl: { cols: 2, cells: [cell(0, 0, F1), cell(1, 0, F2)] } } })
    for (const tier of BOARD_TIERS) expect(drawnAt(b, tier)[0], tier).toEqual(['line'])
    // The canvas is as it was written.
    expect(b.layouts.xl!.cells.map((c) => c.items.map((i) => i.widget))).toEqual([[F1], [F2]])
  })

  it('it goes ABOVE what the head already holds, which keeps its order under it', () => {
    const b = read({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', head: { lg: { cols: 2, cells: [cell(0, 0, F1), cell(1, 0, F2)] } }, layouts: { lg: { cols: 1, cells: [cell(0, 0, S1)] } } })
    const head = b.head!.lg!
    const top = head.cells.find((c) => c.y === 0)!
    expect(top.items.map((i) => i.widget)).toEqual(['line'])
    expect([top.x, top.w]).toEqual([0, head.cols])
    expect(head.cells.filter((c) => c !== top).map((c) => [c.items[0].widget, c.x, c.y])).toEqual([[F1, 0, 1], [F2, 1, 1]])
  })

  it('a board that holds it, in the head or in the canvas, at every size it draws, is left exactly as written', () => {
    const inHead = { v: 1, id: 'a', name: 'A', frame: 'ft', head: { xs: { cols: 1, cells: [cell(0, 0, 'line')] } }, layouts: { xs: { cols: 1, cells: [cell(0, 0, F1)] }, xl: { cols: 1, cells: [cell(0, 0, F1)] } } }
    const inCanvas = { v: 1, id: 'b', name: 'B', frame: 'ft', layouts: { lg: { cols: 1, cells: [cell(0, 0, 'line'), cell(0, 1, F1)] } } }
    for (const raw of [inHead, inCanvas]) {
      const res = coerceBoard(raw, CAT)
      expect(res.ok && res.adjusted, raw.id).toEqual([])
      expect(res.ok && JSON.stringify([res.board.head ?? null, res.board.layouts]), raw.id).toBe(JSON.stringify([(raw as { head?: unknown }).head ?? null, raw.layouts]))
    }
  })

  it('missing at ONE size only, it becomes the head’s first row at every size, once: the canvas that held it gives it up, so no size draws it twice', () => {
    // The canvas holds it at lg; at xs the canvas written for xs does not, and no head holds it. A head written for xs
    // is drawn at lg too (the nearest one written), so a copy left in the lg canvas would be a second radio line.
    const raw = { v: 1, id: 'mine', name: 'Mine', frame: 'ft', layouts: { xs: { cols: 1, cells: [cell(0, 0, F1)] }, lg: { cols: 1, cells: [cell(0, 0, 'line'), cell(0, 1, F1)] } } }
    const res = coerceBoard(raw, CAT)
    if (!res.ok) throw new Error(res.reason)
    for (const tier of BOARD_TIERS) expect(drawnAt(res.board, tier), tier).toEqual([['line'], [F1]])
    expect(res.adjusted).toContain('lg')
    read(raw)
  })

  it('held by the head written for one size AND by the canvas written for another, it is drawn once: in the head, at every size', () => {
    // The head is written at xl and holds the line; the canvas is written at xs and holds it too. Neither written
    // size holds it twice, but every size draws the nearest head and the nearest canvas written, so from xs up both
    // were drawn: two radio lines.
    const raw = { v: 1, id: 'mine', name: 'Mine', frame: 'ft', head: { xl: { cols: 1, cells: [cell(0, 0, 'line')] } }, layouts: { xs: { cols: 1, cells: [cell(0, 0, 'line'), cell(0, 1, F1)] } } }
    const res = coerceBoard(raw, CAT)
    if (!res.ok) throw new Error(res.reason)
    for (const tier of BOARD_TIERS) expect(drawnAt(res.board, tier), tier).toEqual([['line'], [F1]])
    expect(res.adjusted).toContain('xs')
    read(raw)
    // The other way round (the canvas written wide, the head narrow) is the same board in the end.
    const other = read({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', head: { xs: { cols: 1, cells: [cell(0, 0, 'line')] } }, layouts: { xl: { cols: 1, cells: [cell(0, 0, 'line'), cell(0, 1, F1)] } } })
    for (const tier of BOARD_TIERS) expect(drawnAt(other, tier), tier).toEqual([['line'], [F1]])
  })

  it('tabbed behind another panel, or stacked with one, it is not held: it comes out of the stack and is the head’s first row, drawn whole, once', () => {
    // In a tab stack only the first panel is drawn until a tab is clicked, and a feed leads its stack: a radio line
    // tabbed with a waterfall was a hidden tab, and the screen had no radio line to see.
    const items = (...widgets: string[]) => widgets.map((widget) => ({ key: widget, widget }))
    for (const [what, raw] of [
      ['tabbed in the head', { head: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: items(F2, 'line'), tabs: true }] } }, layouts: { lg: { cols: 1, cells: [cell(0, 0, F1)] } } }],
      ['tabbed in the canvas', { layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: items(F1, 'line'), tabs: true }] } } }],
      ['first tab of two', { layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: items('line', F1), tabs: true }] } } }],
      ['stacked in the head', { head: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: items(F2, 'line') }] } }, layouts: { lg: { cols: 1, cells: [cell(0, 0, F1)] } } }],
    ] as const) {
      const b = read({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', ...raw })
      for (const tier of BOARD_TIERS) {
        const head = layoutForTier(b.head ?? {}, tier)!
        const top = head.cells.find((c) => c.y === 0)!
        expect(top.items.map((i) => i.widget), `${what} / ${tier}: the head's first row`).toEqual(['line'])
        const everywhere = [head, layoutForTier(b.layouts, tier)!].flatMap((l) => l.cells)
        expect(everywhere.filter((c) => c.items.some((i) => i.widget === 'line')).length, `${what} / ${tier}: drawn once`).toBe(1)
        // No cell is left tabbed with one panel in it.
        expect(everywhere.filter((c) => c.tabs && c.items.length < 2), `${what} / ${tier}`).toEqual([])
      }
    }
  })

  it('with the head written at one size holding it and at another not, the head that lacks it gets it and the other is left', () => {
    const b = read({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', head: { xs: { cols: 1, cells: [cell(0, 0, F2)] }, lg: { cols: 1, cells: [cell(0, 0, 'line'), cell(0, 1, F2)] } }, layouts: { xs: { cols: 1, cells: [cell(0, 0, F1)] } } })
    for (const tier of BOARD_TIERS) expect(drawnAt(b, tier), tier).toEqual([['line', F2], [F1]])
  })

  it('only where the screen has it and only what every board must hold: not on Phone, whose radio head is permanent and not required; not on a free board', () => {
    const on = (frame: string) => read({ v: 1, id: 'mine', name: 'Mine', frame, layouts: { lg: { cols: 1, cells: [cell(0, 0, F1)] } } })
    expect(drawnAt(on('phone'), 'lg')).toEqual([[], [F1]])
    expect(on('phone').head).toBeUndefined()
    expect(drawnAt(on('cw'), 'lg')).toEqual([['line'], [F1]])
    expect(drawnAt(on('free'), 'lg')).toEqual([[], [F1]])
    expect(on('free').head).toBeUndefined()
  })

  it('a key the board already uses for another panel is not taken: the line stands under a key of its own', () => {
    const b = read({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'line', widget: F1 }] }] } } })
    const keys = [...(b.head?.lg?.cells ?? []), ...b.layouts.lg!.cells].flatMap((c) => c.items.map((i) => [i.key, i.widget]))
    expect(new Set(keys.map((k) => k[0])).size).toBe(keys.length)
    expect(keys.filter((k) => k[1] === 'line').length).toBe(1)
  })
})
