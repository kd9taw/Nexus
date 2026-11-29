// A PANEL THAT WAS REMOVED FROM NEXUS: "Radio" (`radioHead`), Phone's and CW's one-box radio head.
//
// The head became its parts (band, mode, the dials, tuning, filter, levels), and no cockpit drew the one-box panel any
// more: added to a board it was an empty box that could not be removed. It is gone from the registry. A board that
// still names it, stored or from a file, reads it as a panel this Nexus has not: it is dropped and named, and the
// rest of the board, its radio line included, is as it was.
import { describe, expect, it } from 'vitest'
import { planBoardImport } from './boardImport'
import { WIDGETS, WIDGET_CATALOG } from './registry'
import { PLACEABLE } from './placeable.manifest'
import { coerceBoard, widgetAllowed, type Board } from '../boards/boardSchema'

const GONE = 'radioHead'
const cell = (x: number, y: number, ...widgets: string[]) => ({ x, y, w: 1, h: 1, items: widgets.map((widget) => ({ key: widget, widget })) })
const all = (b: Board) => [...Object.values(b.head ?? {}), ...Object.values(b.layouts)].flatMap((l) => l!.cells.flatMap((c) => c.items.map((i) => i.widget)))

describe('the one-box radio head is not a panel any more', () => {
  it('is in no list a panel is offered from: not the registry, not the manifest of placeable panels, on Phone, CW or anywhere', () => {
    expect(WIDGET_CATALOG.get(GONE)).toBeUndefined()
    expect(WIDGETS.map((w) => w.id)).not.toContain(GONE)
    expect(PLACEABLE.map((p) => p.id)).not.toContain(GONE)
    for (const frame of ['phone', 'cw'] as const) {
      const offered = WIDGET_CATALOG.ids.filter((id) => widgetAllowed(WIDGET_CATALOG.get(id)!, frame))
      expect(offered, frame).not.toContain(GONE)
      expect(offered.length, `${frame}: the case is vacuous`).toBeGreaterThan(20)
    }
  })

  it('a stored Phone board that names it loads without it, named as a panel this Nexus has not; the rest is kept', () => {
    const res = coerceBoard({ v: 1, id: 'mine', name: 'Mine', frame: 'phone', head: { lg: { cols: 2, cells: [cell(0, 0, GONE), cell(1, 0, 'vfoA')] } }, layouts: { lg: { cols: 1, cells: [cell(0, 0, 'clock')] } } }, WIDGET_CATALOG, { home: 'phone' })
    if (!res.ok) throw new Error(res.reason)
    expect(res.left).toEqual([{ widget: GONE, why: 'unknown' }])
    expect(all(res.board).sort()).toEqual(['clock', 'vfoA'])
  })

  it('an FT board that names it keeps its radio line where it stands, and one with no radio line gets it back', () => {
    const kept = coerceBoard({ v: 1, id: 'a', name: 'A', frame: 'ft', head: { lg: { cols: 1, cells: [cell(0, 0, 'radioLine'), cell(0, 1, GONE)] } }, layouts: { lg: { cols: 1, cells: [cell(0, 0, 'clock')] } } }, WIDGET_CATALOG, { home: 'ft' })
    if (!kept.ok) throw new Error(kept.reason)
    expect(kept.board.head!.lg!.cells.map((c) => c.items.map((i) => i.widget))).toEqual([['radioLine']])
    const back = coerceBoard({ v: 1, id: 'b', name: 'B', frame: 'ft', head: { lg: { cols: 1, cells: [cell(0, 0, GONE)] } }, layouts: { lg: { cols: 1, cells: [cell(0, 0, 'clock')] } } }, WIDGET_CATALOG, { home: 'ft' })
    if (!back.ok) throw new Error(back.reason)
    expect(all(back.board).sort()).toEqual(['clock', 'radioLine'])
    expect(Object.values(back.board.head ?? {})[0]!.cells[0].items[0].widget).toBe('radioLine')
  })

  it('a file that names it is imported without it, and the import says so', () => {
    const text = JSON.stringify({ format: 'nexus-board', board: { v: 1, id: 'theirs', name: 'Theirs', frame: 'cw', head: { lg: { cols: 1, cells: [cell(0, 0, GONE)] } }, layouts: { lg: { cols: 1, cells: [cell(0, 0, 'clock')] } } } })
    const plan = planBoardImport(text, 'cw', WIDGET_CATALOG)
    if (!plan.ok) throw new Error(plan.reason)
    expect([plan.home, plan.here]).toEqual(['cw', true])
    expect(plan.left).toEqual([{ widget: GONE, why: 'unknown' }])
    expect(all(plan.board)).toEqual(['clock'])
  })
})

// "Band spots" (`bandSpots`), Phone's and CW's band activity pane: its stations stand on the two VFOs' band displays
// now (VfoBandActivity), and the Band Activity tick shows and hides those markers. Placed on a board it drew
// nothing, so the operator ruled it out the same way as the radio head.
describe('the band activity pane of Phone and CW is not a panel any more', () => {
  const BAND = 'bandSpots'

  it('is in no list a panel is offered from, on Phone, CW or anywhere', () => {
    expect(WIDGET_CATALOG.get(BAND)).toBeUndefined()
    expect(WIDGETS.map((w) => w.id)).not.toContain(BAND)
    expect(PLACEABLE.map((p) => p.id)).not.toContain(BAND)
    for (const frame of ['phone', 'cw'] as const) {
      const offered = WIDGET_CATALOG.ids.filter((id) => widgetAllowed(WIDGET_CATALOG.get(id)!, frame))
      expect(offered, frame).not.toContain(BAND)
      // Phone keeps its Stats pane: the removal takes nothing else with it.
      expect(offered, frame).toContain('stats')
    }
  })

  it('a stored board that names it loads without it, named as a panel this Nexus has not; the rest is kept', () => {
    for (const frame of ['phone', 'cw'] as const) {
      const res = coerceBoard({ v: 1, id: 'mine', name: 'Mine', frame, head: { lg: { cols: 1, cells: [cell(0, 0, 'vfoA')] } }, layouts: { lg: { cols: 2, cells: [cell(0, 0, BAND), cell(1, 0, 'stats')] } } }, WIDGET_CATALOG, { home: frame })
      if (!res.ok) throw new Error(res.reason)
      expect(res.left, frame).toEqual([{ widget: BAND, why: 'unknown' }])
      expect(all(res.board).sort(), frame).toEqual(['stats', 'vfoA'])
    }
  })

  it('a file that names it is imported without it, and the import says so', () => {
    const text = JSON.stringify({ format: 'nexus-board', board: { v: 1, id: 'theirs', name: 'Theirs', frame: 'phone', layouts: { lg: { cols: 2, cells: [cell(0, 0, BAND), cell(1, 0, 'clock')] } } } })
    const plan = planBoardImport(text, 'phone', WIDGET_CATALOG)
    if (!plan.ok) throw new Error(plan.reason)
    expect(plan.left).toEqual([{ widget: BAND, why: 'unknown' }])
    expect(all(plan.board)).toContain('clock')
    expect(all(plan.board)).not.toContain(BAND)
  })
})
