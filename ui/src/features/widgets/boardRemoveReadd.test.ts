import { describe, it, expect } from 'vitest'
import { BOARD_GAP_PX, BOARD_TIERS, cellMinEm, rowCount, type BoardLayout, type BoardTier } from '../boards/boardGrid'
import { coerceBoard, mayStandInHead, namesTxControl, sizingOf, widgetsOf, type Board } from '../boards/boardSchema'
import { GUIDE_UNITS, addWidget, columnUnits, moveWidget, removeWidget, resizeColumnOf, resizeEdge, type EditContext, type EditResult } from '../boards/boardEdit'
import { OPERATING_FRAME_IDS } from '../boards/frames'
import { factoryIdsOf, factoryPlaces } from './factoryBoards'
import { PHONE_BOARD, radioBoardArranged } from './radio/radioBoards'
import { WIDGET_CATALOG } from './registry'

// A PANEL TAKEN OFF A BOARD AND PUT BACK (#587): its slot closes when it goes, so no edit leaves room nothing can
// use, and it comes back where the factory board had it, so it can be widened beside its neighbour as before.
// Read with the real catalogue and the real factory boards.

const ctxOf = (home: (typeof OPERATING_FRAME_IDS)[number]): EditContext => ({ catalog: WIDGET_CATALOG, home, factoryIds: factoryIdsOf, factory: factoryPlaces(home) })
const phone = ctxOf('phone')
const ok = (res: EditResult): Board => {
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
const own = (b: Board): Board => ({ ...b, id: 'mine', name: 'Mine', base: b.id })
const cells = (l: BoardLayout | undefined) => (l?.cells ?? []).map((c) => `${c.x},${c.y} ${c.w}x${c.h} ${c.items.map((i) => i.key).join('+')}`)

/** The grid slots no cell covers: room nothing can use. */
function holes(l: BoardLayout): string[] {
  const rows = rowCount(l)
  const out: string[] = []
  for (let y = 0; y < rows; y++) for (let x = 0; x < l.cols; x++) if (!l.cells.some((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)) out.push(`${x},${y}`)
  return out
}
function holesOf(b: Board): string[] {
  return (['head', 'layouts'] as const).flatMap((r) => BOARD_TIERS.flatMap((t) => (b[r]?.[t] ? holes(b[r]![t]!).map((h) => `${r}.${t} ${h}`) : [])))
}
const regionHolding = (b: Board, key: string): 'head' | 'canvas' =>
  BOARD_TIERS.some((t) => b.head?.[t]?.cells.some((c) => c.items.some((i) => i.key === key))) ? 'head' : 'canvas'

describe('#587: VFO B off and back on, on My board', () => {
  it('in the Strip at xl: VFO A takes its slot, VFO B comes back beside VFO A, and widens there', () => {
    const b = own(radioBoardArranged(PHONE_BOARD, 'strip'))
    const off = ok(removeWidget(b, 'vfoB', phone))
    expect(holesOf(off), 'nothing left where VFO B stood').toEqual([])
    expect(cells(off.head!.xl)).toEqual(['0,0 1x1 bandGrid+modeGrid', '1,0 1x1 meterNeedle', '2,0 1x1 meterBars', '3,0 1x1 vfoA', '0,1 4x1 tuning', '0,2 4x1 radioScope'])
    const on = ok(addWidget(off, 'vfoB', phone, 'head'))
    expect(holesOf(on)).toEqual([])
    expect(cells(on.head!.xl), 'beside VFO A, not stacked on the tuning row').toEqual(['0,0 1x1 bandGrid+modeGrid', '1,0 1x1 meterNeedle', '2,0 1x1 meterBars', '3,0 1x1 vfoA', '4,0 1x1 vfoB', '0,1 5x1 tuning', '0,2 5x1 radioScope'])
    // Widened as far as the guide goes: VFO B takes from VFO A, step by step, and nothing is left over.
    let cur = on
    for (let i = 0; i < 4; i++) cur = ok(resizeColumnOf(cur, 'vfoB', 1, phone, 'xl', 'head'))
    const l = cur.head!.xl!
    expect(l.colWeights![4]).toBeGreaterThan(l.colWeights![3])
    expect(holes(l)).toEqual([])
  })

  it('in the Console at lg: no hole at (3,1), and VFO B comes back beside VFO A, not onto the Levels column', () => {
    const b = own(radioBoardArranged(PHONE_BOARD, 'console'))
    const off = ok(removeWidget(b, 'vfoB', phone))
    expect(holesOf(off)).toEqual([])
    const on = ok(addWidget(off, 'vfoB', phone, 'head'))
    expect(holesOf(on)).toEqual([])
    const lg = on.head!.lg!
    const vfoA = lg.cells.find((c) => c.items.some((i) => i.key === 'vfoA'))!
    const vfoB = lg.cells.find((c) => c.items.some((i) => i.key === 'vfoB'))!
    expect(vfoB.items.map((i) => i.key), 'a cell of its own').toEqual(['vfoB'])
    expect([vfoB.x, vfoB.y], 'right of VFO A, in its row').toEqual([vfoA.x + vfoA.w, vfoA.y])
    expect(lg.cells.find((c) => c.items.some((i) => i.key === 'levels'))!.items.map((i) => i.key)).toEqual(['levels'])
  })

  it('a stored board that already has the hole is whole as soon as it is read, and VFO B still goes back beside VFO A', () => {
    const b = own(radioBoardArranged(PHONE_BOARD, 'strip'))
    // What 1.26.0-beta.2 stored: VFO B gone and its slot left empty.
    const head = Object.fromEntries(Object.entries(b.head!).map(([t, l]) => [t, { ...l, cells: l.cells.filter((c) => c.items[0].key !== 'vfoB') }]))
    const holed = coerceBoard({ ...b, head }, WIDGET_CATALOG, { home: 'phone', factoryIds: factoryIdsOf })
    if (!holed.ok) throw new Error(holed.reason)
    // The record as written had a slot nobody covered at three sizes (the control: this is the hole the issue saw)…
    const written = (t: 'md' | 'lg' | 'xl') => head[t].cells.reduce((n, c) => n + c.w * c.h, 0)
    expect((['md', 'lg', 'xl'] as const).map((t) => written(t) < b.head![t]!.cells.reduce((n, c) => n + c.w * c.h, 0))).toEqual([true, true, true])
    // …and the gate closes it on the way in: the panel beside the slot takes it (boardGrid `normalizeLayout`).
    expect(holesOf(holed.board)).toEqual([])
    const on = ok(addWidget(holed.board, 'vfoB', phone, 'head'))
    expect(holesOf(on)).toEqual([])
    const xl = on.head!.xl!
    const vfoA = xl.cells.find((c) => c.items.some((i) => i.key === 'vfoA'))!
    const vfoB = xl.cells.find((c) => c.items.some((i) => i.key === 'vfoB'))!
    expect([vfoB.x, vfoB.y]).toEqual([vfoA.x + vfoA.w, 0])
  })
})

describe('#587 at its limit: VFO B widened beside VFO A in the head never pushes a panel under its minimum', () => {
  // The tester's window: 4K at 175 %, the head 2194 CSS px wide. VFO B carried to the right of VFO A, then widened
  // as far as it goes, by its left edge's handle and by the keyboard's width step.
  const WINDOW = { widthPx: 2194, fontPx: 17 }
  const inHand: EditContext = { ...phone, canvas: WINDOW }
  /** Each head cell at lg whose stored share (its units on the guide, as the engine reads it) is narrower than its
   *  catalogue minimum on the window: what the browser would draw clipped or pinned. */
  function squeezed(b: Board): string[] {
    const l = b.head!.lg!
    const u = columnUnits(l)
    const unitPx = (WINDOW.widthPx - (l.cols - 1) * BOARD_GAP_PX) / GUIDE_UNITS
    return l.cells.flatMap((c) => {
      const px = u.slice(c.x, c.x + c.w).reduce((a, n) => a + n, 0) * unitPx + (c.w - 1) * BOARD_GAP_PX
      const min = cellMinEm(c, sizingOf(WIDGET_CATALOG)) * WINDOW.fontPx
      return px + 0.5 < min ? [`${c.items.map((i) => i.key).join('+')} ${Math.round(px)} px < ${min} px`] : []
    })
  }
  const besideVfoA = (): Board => {
    const off = ok(removeWidget(own(PHONE_BOARD), 'vfoB', phone))
    const back = ok(addWidget(off, 'vfoB', phone, regionHolding(own(PHONE_BOARD), 'vfoB')))
    const moved = moveWidget(back, 'vfoB', { to: 'split', anchor: 'vfoA', side: 'right' }, inHand, 'lg', 'head')
    const b = moved.ok ? moved.board : back
    const l = b.head!.lg!
    const a = l.cells.find((c) => c.items.some((i) => i.key === 'vfoA'))!
    const v = l.cells.find((c) => c.items.some((i) => i.key === 'vfoB'))!
    expect([v.x, v.y], 'the case is vacuous: VFO B is not right of VFO A').toEqual([a.x + a.w, a.y])
    expect(squeezed(b), 'squeezed before the drag').toEqual([])
    return b
  }
  const toLimit = (b: Board, step: (cur: Board) => EditResult): { board: Board; steps: number } => {
    let cur = b
    let n = 0
    for (; n < GUIDE_UNITS; n++) {
      const r = step(cur)
      if (!r.ok) break
      cur = r.board
    }
    return { board: cur, steps: n }
  }

  it('by its left edge’s handle: the push stops where VFO A, and every panel past it, reaches its minimum', () => {
    const b = besideVfoA()
    const { board, steps } = toLimit(b, (cur) => resizeEdge(cur, 'vfoB', 'left', -1, inHand, 'lg', 'head'))
    expect(steps, 'the case is vacuous: VFO B could not widen at all').toBeGreaterThan(0)
    expect(squeezed(board)).toEqual([])
    // The control: with no window in hand the same drag reaches the guide's last unit and squeezes VFO A (what the
    // head did while it was edited without its width).
    expect(squeezed(toLimit(b, (cur) => resizeEdge(cur, 'vfoB', 'left', -1, phone, 'lg', 'head')).board).length).toBeGreaterThan(0)
  })

  it('by the keyboard’s width step (Shift with an arrow, the Size dialog), VFO A and VFO B each way: the same minimums hold', () => {
    const b = besideVfoA()
    let moved = 0
    for (const key of ['vfoA', 'vfoB']) {
      for (const dir of [1, -1]) {
        const { board, steps } = toLimit(b, (cur) => resizeColumnOf(cur, key, dir, inHand, 'lg', 'head'))
        moved += steps
        expect(squeezed(board), `${key} ${dir > 0 ? 'wider' : 'narrower'} to its limit`).toEqual([])
      }
    }
    expect(moved, 'the case is vacuous: no width step was taken').toBeGreaterThan(0)
  })
})

describe('a panel spanning other rows or columns beside it is put back in its own rows and columns', () => {
  it('VFO A comes back beside VFO B, in the VFO row, not beside the tall band column (Console md and lg)', () => {
    const b = own(radioBoardArranged(PHONE_BOARD, 'console'))
    const on = ok(addWidget(ok(removeWidget(b, 'vfoA', phone)), 'vfoA', phone, 'head'))
    expect(holesOf(on)).toEqual([])
    for (const t of ['md', 'lg'] as const) {
      const l = on.head![t]!
      const vfoA = l.cells.find((c) => c.items.some((i) => i.key === 'vfoA'))!
      const vfoB = l.cells.find((c) => c.items.some((i) => i.key === 'vfoB'))!
      expect([vfoA.x + vfoA.w, vfoA.y, vfoA.h], t).toEqual([vfoB.x, vfoB.y, vfoB.h])
    }
  })

  it('the scope comes back as the factory had it: a row across under the tuning row (Strip), under it between the side columns (Console)', () => {
    for (const a of ['strip', 'console'] as const) {
      const b = own(radioBoardArranged(PHONE_BOARD, a))
      const on = ok(addWidget(ok(removeWidget(b, 'radioScope', phone)), 'radioScope', phone, 'head'))
      for (const t of BOARD_TIERS) expect(cells(on.head?.[t]), `${a} ${t}`).toEqual(cells(b.head?.[t]))
    }
  })
})

describe('the head is tidied like the canvas at a size an edit changed', () => {
  it('a strip moved off the row over the scope: the scope takes its room, no slot is left, other sizes stay as they were', () => {
    const b = own(radioBoardArranged(PHONE_BOARD, 'console'))
    const moved = ok(moveWidget(b, 'tuning', { to: 'stack', anchor: 'meterBars', where: 'after' }, phone, 'md', 'head'))
    expect(cells(moved.head!.md)).toEqual(['0,0 1x3 bandGrid+modeGrid+filterDsp', '1,0 2x1 meterBars+tuning', '3,0 1x3 levels', '1,1 1x1 vfoA', '2,1 1x1 vfoB', '1,2 2x1 radioScope'])
    expect(holesOf(moved)).toEqual([])
    for (const t of BOARD_TIERS) if (t !== 'md') expect(moved.head?.[t], t).toEqual(b.head?.[t])
  })
})

describe('every stock board, every panel: off and back on (generated over the real factory boards)', () => {
  it('leaves no hole, puts the panel back beside its factory neighbour, and it can still be resized', () => {
    let checked = 0
    const astray: string[] = []
    for (const home of OPERATING_FRAME_IDS) {
      const ctx = ctxOf(home)
      for (const [n, factory] of ctx.factory!.entries()) {
        const b = own(factory)
        expect(holesOf(b), `${factory.id}: a factory board has no hole`).toEqual([])
        const keys = [...new Set((['head', 'layouts'] as const).flatMap((r) => BOARD_TIERS.flatMap((t) => (b[r]?.[t]?.cells ?? []).flatMap((c) => c.items.map((i) => i.key)))))]
        for (const key of keys) {
          const widget = (['head', 'layouts'] as const).flatMap((r) => BOARD_TIERS.flatMap((t) => (b[r]?.[t]?.cells ?? []).flatMap((c) => c.items))).find((i) => i.key === key)!.widget
          const spec = WIDGET_CATALOG.get(widget)!
          const off = removeWidget(b, key, ctx)
          if (!off.ok) {
            expect(off.reason, `${factory.id} ${key}`).toBe('permanent')
            continue
          }
          const tag = `${home} ${factory.id}#${n} ${key}`
          expect(holesOf(off.board), `${tag}: off`).toEqual([])
          const region = regionHolding(b, key) === 'head' && mayStandInHead(spec) ? 'head' : 'canvas'
          const on = addWidget(off.board, widget, ctx, region, key)
          if (!on.ok) continue
          checked++
          expect(holesOf(on.board), `${tag}: back on`).toEqual([])
          // No transmit control comes onto a board by this route: every panel is a catalogue widget, none a TX word.
          for (const w of widgetsOf(on.board)) {
            expect(WIDGET_CATALOG.get(w), `${tag}: ${w}`).toBeDefined()
            expect(namesTxControl(w), `${tag}: ${w}`).toBe(false)
          }
          for (const t of BOARD_TIERS as readonly BoardTier[]) {
            const before = region === 'head' ? b.head?.[t] : b.layouts[t]
            const after = region === 'head' ? on.board.head?.[t] : on.board.layouts[t]
            if (!before || !after) continue
            const was = before.cells.find((c) => c.items.some((i) => i.key === key))
            const now = after.cells.find((c) => c.items.some((i) => i.key === key))
            if (!was || !now) continue
            // Alone in its cell with a neighbour of exactly its rows on either side, as the factory had it: beside
            // one of them again, in its row, and a column that can be widened or narrowed.
            const sides = was.items.length === 1 ? before.cells.filter((c) => c.y === was.y && c.h === was.h && (c.x + c.w === was.x || c.x === was.x + was.w)) : []
            const sidesNow = sides.map((s) => after.cells.find((c) => c.items.some((i) => i.key === s.items[0].key))).filter((c): c is NonNullable<typeof c> => c != null)
            if (sidesNow.length > 0) {
              expect(now.items.map((i) => i.key), `${tag} ${t}: a cell of its own`).toEqual([key])
              const beside = sidesNow.some((c) => c.y === now.y && c.h === now.h && (c.x + c.w === now.x || now.x + now.w === c.x))
              if (!beside) astray.push(`${tag} ${t}: not beside ${sides.map((s) => s.items[0].key).join(' or ')}, now ${now.x},${now.y} ${now.w}x${now.h}`)
              const wider = resizeColumnOf(on.board, key, 1, ctx, t, region)
              const narrower = resizeColumnOf(on.board, key, -1, ctx, t, region)
              expect(wider.ok || narrower.ok, `${tag} ${t}: resizable`).toBe(true)
            }
          }
        }
      }
    }
    expect(astray).toEqual([])
    expect(checked).toBeGreaterThan(100)
  })
})

describe('every stock board: two panels off and back on in a row (generated over the real factory boards)', () => {
  it('never leaves a slot nothing can use', () => {
    const keysOf = (b: Board) => {
      const m = new Map<string, { widget: string; head: boolean }>()
      for (const r of ['head', 'layouts'] as const) for (const t of BOARD_TIERS) for (const c of b[r]?.[t]?.cells ?? []) for (const i of c.items) if (!m.has(i.key)) m.set(i.key, { widget: i.widget, head: r === 'head' })
      return m
    }
    const offOn = (b: Board, key: string, w: { widget: string; head: boolean }, ctx: EditContext): Board | null => {
      const off = removeWidget(b, key, ctx)
      if (!off.ok) return null
      const on = addWidget(off.board, w.widget, ctx, w.head && mayStandInHead(WIDGET_CATALOG.get(w.widget)!) ? 'head' : 'canvas', key)
      return on.ok ? on.board : null
    }
    let pairs = 0
    const holed: string[] = []
    for (const home of OPERATING_FRAME_IDS) {
      const ctx = ctxOf(home)
      for (const [n, factory] of ctx.factory!.entries()) {
        const b0 = own(factory)
        for (const [k1, w1] of keysOf(b0)) {
          const b1 = offOn(b0, k1, w1, ctx)
          if (!b1) continue
          for (const [k2, w2] of keysOf(b1)) {
            const b2 = offOn(b1, k2, w2, ctx)
            if (!b2) continue
            pairs++
            const h = holesOf(b2)
            if (h.length) holed.push(`${factory.id}#${n} ${k1} then ${k2}: ${h.join(' ')}`)
          }
        }
      }
    }
    expect(holed).toEqual([])
    expect(pairs).toBeGreaterThan(2000)
  }, 120000)
})
