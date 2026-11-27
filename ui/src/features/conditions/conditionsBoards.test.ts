// Conditions' boards: the factory set is valid, the map never remounts, every box can stand on every board,
// the boxes keep the slots' rules, and a window's old arrangement migrates whole.
import { describe, expect, it } from 'vitest'
import { coerceBoard, sizingOf } from '../boards/boardSchema'
import { BOARD_TIERS, columnsWithNoFeed, resolveLayout, type BoardTier } from '../boards/boardGrid'
import { WIDGET_CATALOG } from '../widgets/registry'
import { PANE_IDS, SLOT_IDS, type PaneId, type SlotId } from '../connectConfig'
import { CONDITIONS_BOARD_IDS, GALLERY_BOARD_IDS, MAP_KEY, MAP_WIDGET, boardDefaultMap, conditionsFactoryBoard, stockIdOf } from './conditionsBoards'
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

  // THE BOARDS ANSWER ONE QUESTION EACH. What stands on a board at rest (its boxes, each showing its first
  // tab) is what answers that board's question; what a board had before and its question does not need is
  // one tab away behind a box that stayed, never gone.
  const atRest = (id: (typeof ALL)[number]) => {
    const board = conditionsFactoryBoard(id)
    const of = (key: string) => (board.settings?.[key] ?? {}) as { shown?: string; tabs?: string[] }
    const shown = (key: string) => of(key).shown ?? of(key).tabs?.[0] ?? key
    return new Set(Object.values(board.layouts).flatMap((l) => l!.cells.flatMap((c) => c.items.map((i) => (i.key === MAP_KEY ? MAP_WIDGET : shown(i.key))))))
  }
  const REST: Record<string, { has: string[]; not: string[] }> = {
    // Which band, which way, right now?
    dx: { has: ['activityMatrix', 'pathRegions', 'bestTimes', 'getout', 'spacewx', 'reach'], not: ['bandTiles', 'bandAdvisor', 'openings', 'neededBoard', 'rotor'] },
    // Which activators can I actually hear?
    pota: { has: ['pota', 'reach', 'getout', 'clock', 'activation'], not: ['spacewx', 'bandTiles', 'bandAdvisor', 'neededBoard'] },
    // Where are my rate and my multipliers this hour?
    // (Reach by band is one tab behind Space Wx there: the map's rings carry the reach, and the rate leads the column.)
    contest: { has: ['bandHours', 'activityMatrix', 'spacewx', 'greyline', 'contests', 'operators', 'contestRate', 'contestMults', 'spotsBoard'], not: ['bandTiles', 'neededBoard', 'rotor', 'reach'] },
    // What is the next pass I can work?
    // (The list of passes is one tab behind the time line that draws the same passes.)
    sats: { has: ['satNext', 'satTimeline', 'clock', 'rotor'], not: ['selection', 'chaseFeed', 'getout', 'spacewx', 'bandTiles', 'activityMatrix'] },
    // Is the magic band open, and how?
    vhf: { has: ['esNowcast', 'bandLadder', 'heardNear', 'openingsLog', 'getout', 'kpOutlook'], not: ['bandTiles', 'activityMatrix', 'bandAdvisor', 'bestband'] },
  }
  for (const [id, want] of Object.entries(REST)) {
    it(`${id}: at rest it shows the boxes that answer its question, and none of the general ones`, () => {
      const rest = atRest(id as (typeof ALL)[number])
      for (const w of want.has) expect([...rest], `${id} shows ${w}`).toContain(w)
      for (const w of want.not) expect([...rest], `${id} does not show ${w}`).not.toContain(w)
    })
  }

  it('nothing a board had is gone from it: every box it shipped with is still on it, as a box or one tab away', () => {
    // What each board shipped with before its boxes were chosen for its question (the Needed board, the
    // Satellites board's chase feed and insights box, and DX chase's Chase and chase feed left by the operator's ruling).
    const HAD: Record<string, string[]> = {
      dx: ['spacewx', 'kpOutlook', 'bandTiles', 'bandAdvisor', 'bestband', 'selection', 'bestTimes', 'openings', 'openingsLog', 'getout', 'greyline', 'rotor'],
      pota: ['clock', 'spacewx', 'kpOutlook', 'pota', 'spotsBoard', 'activation', 'bandTiles', 'bandAdvisor', 'getout'],
      contest: ['spacewx', 'kpOutlook', 'bandTiles', 'openings', 'contests', 'activityMatrix', 'bestband', 'rotor', 'spotsBoard', 'bandHours', 'operators', 'reach'],
      sats: ['clock', 'rotor', 'satPasses', 'spacewx', 'kpOutlook', 'getout', 'selection'],
      vhf: ['esNowcast', 'openings', 'bandTiles', 'openingsLog', 'activityMatrix', 'getout', 'insights'],
    }
    for (const [id, had] of Object.entries(HAD)) {
      const now = shipped(id as (typeof ALL)[number])
      expect(had.filter((w) => !now.has(w)), `${id} lost`).toEqual([])
    }
  })

  it('the boards are about conditions: no chase box on DX chase, no HF insights on Satellites', () => {
    for (const w of ['chase', 'chaseFeed']) expect([...shipped('dx')], `dx ships ${w}`).not.toContain(w)
    expect([...shipped('dx')]).toContain('selection')
    expect([...shipped('sats')]).not.toContain('insights')
    // The Contest board keeps its spot table (the operator's ruling), under the multipliers counted from it.
    expect([...shipped('contest')]).toContain('spotsBoard')
  })

  it('the two ring layers: Reach from here on the chase, park and contest maps; the MUF rings on Propagation alone', () => {
    const pins = (id: (typeof ALL)[number]) => ((conditionsFactoryBoard(id).settings?.[MAP_KEY] as { pins?: string[] } | undefined)?.pins ?? [])
    // On the park map Reach from here took over from the plain range rings.
    expect(pins('pota')).not.toContain('rings')
    for (const id of ['dx', 'pota', 'contest', 'rove'] as const) {
      expect(pins(id), id).toContain('reach')
      expect(pins(id), id).not.toContain('mufBands')
    }
    expect(pins('prop')).toContain('mufBands')
    expect(pins('prop')).not.toContain('reach')
    for (const id of ['sats', 'vhf'] as const) expect(pins(id), id).not.toContain('reach')
  })

  it('each board opens on the map that answers its question: bearings on the beam map, the ionosphere on the flat map, passes on the globe', () => {
    expect(boardDefaultMap('dx')).toBe('aeqd')
    expect(boardDefaultMap('contest')).toBe('aeqd')
    expect(boardDefaultMap('pota')).toBe('aeqd')
    expect(boardDefaultMap('vhf')).toBe('aeqd')
    expect(boardDefaultMap('prop')).toBe('world')
    expect(boardDefaultMap('casual')).toBe('world')
    expect(boardDefaultMap('sats')).toBe('3d')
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
    const next = assignPane(boxes, 'reach', 'pathRegions')
    expect(next.reach.shown).toBe('pathRegions')
    expect(boxPanes(next.pathRegions)).toContain('reach')
  })
  it('Add a tab moves a tab from another box, never another box’s only pane', () => {
    expect(addablePanes(boxes, 'pathRegions')).not.toContain('reach')
    const next = addPaneTab(boxes, 'reach', 'openings')!
    expect(boxPanes(next.reach)).toEqual(['reach', 'openings'])
    expect(boxPanes(next.pathRegions)).not.toContain('openings')
    expect(addPaneTab(boxes, 'pathRegions', 'reach')).toBeNull()
  })
  it('Remove takes the shown tab out, and refuses a box’s only pane', () => {
    const next = removePaneTab(boxes, 'pathRegions')!
    expect(boxPanes(next.pathRegions)).toEqual(['openings', 'openingsLog'])
    expect(removePaneTab(boxes, 'reach')).toBeNull()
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
