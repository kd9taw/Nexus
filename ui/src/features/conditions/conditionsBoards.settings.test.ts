import { describe, expect, it } from 'vitest'
import { coerceRecord } from './conditionsBoardState'
import { CONDITIONS_BOARD_IDS, GALLERY_BOARD_IDS, MAP_KEY, conditionsFactoryBoard } from './conditionsBoards'
import { boardIntent } from '../../components/ConditionsScreen'
import { coerceBoard } from '../boards/boardSchema'
import { WIDGET_CATALOG } from '../widgets/registry'

// WHAT A CONDITIONS BOARD STORES FOR ITS PLACEMENTS SURVIVES THE GATE (features/boards/boardSchema holds a placement's
// record to what its widget declares, features/widgets/palette): a box's tabs and the tab it opens on, the map's goal
// and its pinned layers. A board saved before options were declared must read back as it was.
describe('settings a Conditions board stores survive the load', () => {
  it('the personal Conditions board keeps its map’s goal across a reload', () => {
    const factory = conditionsFactoryBoard(CONDITIONS_BOARD_IDS[1])
    const mine = { ...factory, id: 'cond.mine', name: 'Mine', settings: { ...(factory.settings ?? {}), [MAP_KEY]: { intent: 'pota' } } }
    const r = coerceRecord({ v: 1, active: 'cond.mine', edits: {}, mine })
    expect(r.mine).toBeDefined()
    expect(boardIntent(r.mine!)).toBe('pota')
  })

  it.each([...new Set([...CONDITIONS_BOARD_IDS, ...GALLERY_BOARD_IDS])])('%s copied as a board of the operator’s own keeps every tab, the tab it opens on and its map’s pins through the gate', (id) => {
    const factory = conditionsFactoryBoard(id)
    expect(Object.keys(factory.settings ?? {}).length, 'the case is vacuous: the board stores nothing').toBeGreaterThan(0)
    const res = coerceBoard({ ...factory, id: 'own-1' }, WIDGET_CATALOG)
    if (!res.ok) throw new Error(res.reason)
    expect(res.board.settings).toEqual(factory.settings)
  })

  it('a map with no layer pinned stays so: an empty list is a choice, not the default three', () => {
    const factory = conditionsFactoryBoard(CONDITIONS_BOARD_IDS[0])
    const res = coerceBoard({ ...factory, id: 'own-1', settings: { [MAP_KEY]: { pins: [], intent: 'vhf' } } }, WIDGET_CATALOG)
    if (!res.ok) throw new Error(res.reason)
    expect(res.board.settings).toEqual({ [MAP_KEY]: { intent: 'vhf', pins: [] } })
  })

  it('what is stored is still held to its kind: a goal that is none, a tab that is no id, a seventh pin and a key nothing declares are dropped', () => {
    const factory = conditionsFactoryBoard(CONDITIONS_BOARD_IDS[0])
    const box = Object.keys(factory.settings ?? {}).find((k) => k !== MAP_KEY)!
    const res = coerceBoard({ ...factory, id: 'own-1', settings: { [MAP_KEY]: { intent: 'warp', pins: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'a', 7, 'x y'], junk: 1 }, [box]: { tabs: ['chase', { x: 1 }, 'chase', 'has space', 'bandTiles'], shown: ['no'], colour: 'red' } } }, WIDGET_CATALOG)
    if (!res.ok) throw new Error(res.reason)
    expect(res.board.settings).toEqual({ [MAP_KEY]: { pins: ['a', 'b', 'c', 'd', 'e', 'f'] }, [box]: { tabs: ['chase', 'bandTiles'] } })
  })
})
