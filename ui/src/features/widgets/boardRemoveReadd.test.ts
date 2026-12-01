import { describe, it, expect } from 'vitest'
import { BOARD_TIERS, rowCount, type BoardLayout, type BoardTier } from '../boards/boardGrid'
import { coerceBoard, mayStandInHead, namesTxControl, widgetsOf, type Board } from '../boards/boardSchema'
import { addWidget, removeWidget, resizeColumnOf, type EditContext, type EditResult } from '../boards/boardEdit'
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

describe('every stock board, every panel: off and back on (generated over the real factory boards)', () => {
  it('leaves no hole, puts the panel back beside its factory neighbour, and it can still be resized', () => {
    let checked = 0
    for (const home of OPERATING_FRAME_IDS) {
      const ctx = ctxOf(home)
      for (const factory of ctx.factory!) {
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
          const tag = `${home} ${factory.id} ${key}`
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
            // Alone in its cell with a neighbour on its left in the same row, as the factory had it: beside that
            // neighbour again, and a column that can be widened or narrowed.
            const left = was.items.length === 1 ? before.cells.find((c) => c.x + c.w === was.x && c.y === was.y && c.h === was.h) : undefined
            if (left) {
              const leftNow = after.cells.find((c) => c.items.some((i) => i.key === left.items[0].key))!
              expect(now.items.map((i) => i.key), `${tag} ${t}: a cell of its own`).toEqual([key])
              expect([now.x, now.y], `${tag} ${t}: beside ${left.items[0].key}`).toEqual([leftNow.x + leftNow.w, leftNow.y])
              const wider = resizeColumnOf(on.board, key, 1, ctx, t, region)
              const narrower = resizeColumnOf(on.board, key, -1, ctx, t, region)
              expect(wider.ok || narrower.ok, `${tag} ${t}: resizable`).toBe(true)
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100)
  })
})
