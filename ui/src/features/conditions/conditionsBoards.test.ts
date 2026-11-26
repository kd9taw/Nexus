// Conditions' boards: the factory set is valid, the map never remounts, every box can stand on every board,
// the boxes keep the slots' rules, and a window's old arrangement migrates whole.
import { describe, expect, it } from 'vitest'
import { coerceBoard, sizingOf } from '../boards/boardSchema'
import { BOARD_TIERS, columnsWithNoFeed, resolveLayout, type BoardTier } from '../boards/boardGrid'
import { WIDGET_CATALOG } from '../widgets/registry'
import { PANE_IDS, SLOT_IDS, type PaneId, type SlotId } from '../connectConfig'
import { CONDITIONS_BOARD_IDS, GALLERY_BOARD_IDS, MAP_KEY, MAP_WIDGET, conditionsFactoryBoard, stockIdOf } from './conditionsBoards'
import {
  addablePanes,
  addPaneTab,
  assignPane,
  boxesOf,
  boxKeys,
  boxPanes,
  coerceRecord,
  emptyRecord,
  removePaneTab,
} from './conditionsBoardState'
import { migrate, MINE_ID, type OldConditions } from './conditionsMigrate'

const ALL = [...CONDITIONS_BOARD_IDS, ...GALLERY_BOARD_IDS]
const sizing = sizingOf(WIDGET_CATALOG)
/** A canvas width (effective px) per tier, at 16 px type. */
const WIDTH: Record<BoardTier, number> = { xs: 600, sm: 1000, md: 1340, lg: 1890, xl: 3400, xxl: 4000, xxxl: 5000 }

describe('the factory boards', () => {
  it('ships boards 1-5 and the operator’s propagation board, in that order, with DX chase first', () => {
    expect(CONDITIONS_BOARD_IDS).toEqual(['dx', 'pota', 'contest', 'sats', 'bandwatch', 'prop'])
  })

  // What a board shows as it ships: every box at every width class, and every tab of every box.
  const shipped = (id: (typeof ALL)[number]) => {
    const board = conditionsFactoryBoard(id)
    const placed = Object.values(board.layouts).flatMap((l) => l!.cells.flatMap((c) => c.items.map((i) => i.widget)))
    const tabbed = Object.values(board.settings ?? {}).flatMap((s) => s.tabs ?? [])
    return new Set([...placed, ...tabbed])
  }
  it('a board is about its own job: no Needed board on DX chase, POTA/SOTA or Contest (it has its own screen), no HF chase feed on Satellites', () => {
    for (const id of ['dx', 'pota', 'contest'] as const) expect([...shipped(id)], id).not.toContain('neededBoard')
    expect([...shipped('sats')]).not.toContain('chaseFeed')
    // Removed from the boards as they ship, never from what can be placed: both stay in the catalogue, and the
    // picker still offers both on every board (each board's own test below puts every box on it).
    expect(WIDGET_CATALOG.get('neededBoard')).toBeDefined()
    expect(WIDGET_CATALOG.get('chaseFeed')).toBeDefined()
    expect(PANE_IDS).toContain('needed')
    expect(PANE_IDS).toContain('chaseFeed')
  })

  for (const id of ALL) {
    const board = conditionsFactoryBoard(id)
    it(`${id}: passes the board gate as written (nothing dropped, nothing renamed), on the free frame`, () => {
      const res = coerceBoard(board, WIDGET_CATALOG, { factory: true })
      expect(res.ok).toBe(true)
      if (!res.ok) return
      expect(res.dropped).toEqual([])
      expect(res.droppedKeys).toEqual([])
      expect(res.board.frame).toBe('free')
      expect(stockIdOf(res.board.id)).toBe(id)
    })

    it(`${id}: the map leads its own cell under one key at every width class, so a class switch never remounts it`, () => {
      for (const tier of BOARD_TIERS) {
        const r = resolveLayout(board.layouts, { tier, width: WIDTH[tier], fontPx: 16 }, sizing)
        const cell = r.cells.find((c) => c.items.some((i) => i.widget === MAP_WIDGET))
        expect(cell, `${id} at ${tier}: no map`).toBeDefined()
        expect(cell!.items[0].key, `${id} at ${tier}`).toBe(MAP_KEY)
        expect(cell!.key, `${id} at ${tier}`).toBe(MAP_KEY)
      }
    })

    it(`${id}: every authored column ends in a feed or the map`, () => {
      for (const [tier, l] of Object.entries(board.layouts)) expect(columnsWithNoFeed(l!, sizing), `${id} at ${tier}`).toEqual([])
    })

    it(`${id}: every box is a Conditions box, and every Conditions box can be put on it`, () => {
      const boxes = boxesOf(board, undefined)
      const keys = boxKeys(board)
      expect(Object.keys(boxes)).toEqual(keys)
      for (const pane of PANE_IDS) {
        // The picker offers every box (PaneFrame lists them all); picking one shows it in the place picked.
        const next = assignPane(boxes, keys[0], pane)
        expect(next[keys[0]].shown, `${id}: ${pane}`).toBe(pane)
        const onScreen = Object.values(next).flatMap(boxPanes)
        expect(new Set(onScreen).size, `${id}: ${pane} on screen twice`).toBe(onScreen.length)
      }
    })
  }
})

describe('a box keeps the slots’ rules', () => {
  const board = conditionsFactoryBoard('dx')
  const boxes = boxesOf(board, undefined)
  it('a pane picked from another box swaps places with the one shown here', () => {
    const next = assignPane(boxes, 'rotor', 'chase')
    expect(next.rotor.shown).toBe('chase')
    expect(boxPanes(next.chase)).toContain('rotor')
  })
  it('Add a tab moves a tab from another box, never another box’s only pane', () => {
    expect(addablePanes(boxes, 'rotor')).not.toContain('bestTimes')
    const next = addPaneTab(boxes, 'rotor', 'chaseFeed')!
    expect(boxPanes(next.rotor)).toEqual(['rotor', 'chaseFeed'])
    expect(boxPanes(next.chase)).not.toContain('chaseFeed')
    expect(addPaneTab(boxes, 'rotor', 'bestTimes')).toBeNull()
  })
  it('Remove takes the shown tab out, and refuses a box’s only pane', () => {
    const next = removePaneTab(boxes, 'chase')!
    expect(boxPanes(next.chase)).toEqual(['chaseFeed', 'selection'])
    expect(removePaneTab(boxes, 'rotor')).toBeNull()
  })
})

describe('the record', () => {
  it('reads junk, an unknown board and a newer version as the default, and round-trips what it wrote', () => {
    expect(coerceRecord(null)).toEqual(emptyRecord())
    expect(coerceRecord({ v: 99, active: 'factory:conditions-pota' })).toEqual(emptyRecord())
    expect(coerceRecord({ v: 1, active: 'factory:nope', edits: {} }).active).toBe(emptyRecord().active)
    const rec = { ...emptyRecord(), active: 'factory:conditions-sats', edits: { 'factory:conditions-sats': { boxes: { rotor: { shown: 'rotor', tabs: ['rotor', 'amp'], scale: 1.2 } }, hidden: ['clock'] } } }
    expect(coerceRecord(JSON.parse(JSON.stringify(rec)))).toEqual(rec)
  })
  it('drops an unknown pane, a repeated tab, a tab list of one and an out-of-range text size', () => {
    const r = coerceRecord({ v: 1, active: 'factory:conditions-dx', edits: { 'factory:conditions-dx': { boxes: { a: { shown: 'nope' }, b: { shown: 'clock', tabs: ['clock', 'clock'], scale: 9 } }, hidden: [] } } })
    expect(r.edits['factory:conditions-dx'].boxes).toEqual({ b: { shown: 'clock' } })
  })
})

describe('the migration from layouts and intents', () => {
  const slots = Object.fromEntries(SLOT_IDS.map((s, i) => [s, PANE_IDS[i]])) as Record<SlotId, PaneId>
  const old = (o: Partial<OldConditions>): OldConditions => ({ intent: 'dx', slots, tabs: {}, rotate: {}, hidden: [], scale: {}, isDefault: false, ...o })

  it('a window on the default layout opens on its goal’s factory board, with no board of its own', () => {
    expect(migrate(old({ isDefault: true, intent: 'dx' })).active).toBe(conditionsFactoryBoard('dx').id)
    expect(migrate(old({ isDefault: true, intent: 'pota' })).active).toBe(conditionsFactoryBoard('pota').id)
    expect(migrate(old({ isDefault: true, intent: 'casual' })).active).toBe(conditionsFactoryBoard('bandwatch').id)
    expect(migrate(old({ isDefault: true, intent: 'vhf' })).active).toBe(conditionsFactoryBoard('vhf').id)
    expect(migrate(old({ isDefault: true })).mine).toBeUndefined()
  })

  it('any other arrangement is kept whole as the window’s own board: every slot, its tabs, its closed slots, its text sizes and its goal', () => {
    const rec = migrate(old({ intent: 'pota', tabs: { left1: [slots.left1, 'clock'] }, rotate: { left1: 30 }, hidden: ['bottom3'], scale: { right2: 1.2 } }))
    expect(rec.active).toBe(MINE_ID)
    const mine = rec.mine!
    expect(coerceBoard(mine, WIDGET_CATALOG).ok).toBe(true)
    expect(boxKeys(mine).sort()).toEqual([...SLOT_IDS].sort())
    expect(mine.settings?.map?.intent).toBe('pota')
    const e = rec.edits[MINE_ID]
    expect(e.hidden).toEqual(['bottom3'])
    expect(e.boxes.left1).toEqual({ shown: slots.left1, tabs: [slots.left1, 'clock'], rotate: 30 })
    expect(e.boxes.right2.scale).toBe(1.2)
    // …and it reads back through the record's gate unchanged.
    expect(coerceRecord(JSON.parse(JSON.stringify(rec)))).toEqual(rec)
  })
})
