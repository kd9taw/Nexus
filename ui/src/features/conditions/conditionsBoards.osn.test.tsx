// @vitest-environment jsdom
//
// THE BAND FIGURES ON THE STOCK BOARDS: tabs only, and only where they are in use. Everywhere else each stock board
// is exactly the board that shipped before them, held by a golden written from that code.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  auto.getOpeningsLog = vi.fn(async () => [])
  return auto
})
vi.mock('../../components/connect/ConditionsMap', () => ({ ConditionsMap: () => <div data-testid="map" /> }))

import SHIPPED from './__fixtures__/stock-boards.json'
import { ConditionsScreen } from '../../components/ConditionsScreen'
import { WIDGET_CATALOG } from '../widgets/registry'
import { coerceBoard } from '../boards/boardSchema'
import { setOsnFiguresSource, type OsnGate } from '../osnFigures'
import { osnStation, stateOf } from '../../components/osn/osnFixtures.testkit'
import { CONDITIONS_BOARD_IDS, GALLERY_BOARD_IDS, conditionsFactoryBoard, type StockBoardId } from './conditionsBoards'
import { boardsOf, boxesOf, boxPanes, emptyRecord, saveRecord, stockBoards, type BoardEdits } from './conditionsBoardState'

vi.setConfig({ testTimeout: 15_000 })
const ALL: readonly StockBoardId[] = [...CONDITIONS_BOARD_IDS, ...GALLERY_BOARD_IDS]
const OSN = ['osnBands', 'osnDxcc', 'osnReach']
const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown

beforeEach(() => localStorage.clear())
afterEach(cleanup)

/** Every box of a board that holds one of the three, as its tab list. */
const osnTabs = (id: StockBoardId, edits?: BoardEdits) =>
  Object.fromEntries(Object.entries(boxesOf(conditionsFactoryBoard(id, true), edits)).map(([k, b]) => [k, boxPanes(b)] as const).filter(([, p]) => p.some((x) => OSN.includes(x))))

describe('the stock boards', () => {
  it('with the figures not in use, each is exactly the board that ships today', () => {
    expect(Object.keys(SHIPPED)).toEqual(ALL)
    for (const id of ALL) expect(plain(conditionsFactoryBoard(id)), id).toEqual((SHIPPED as Record<string, unknown>)[id])
    expect(plain(stockBoards())).toEqual(Object.values(SHIPPED))
    expect(plain(boardsOf(emptyRecord()).boards)).toEqual(Object.values(SHIPPED))
  })

  it('with them in use, the tabs stand behind their boxes, and nothing else changes: no layout, no box at rest', () => {
    expect(osnTabs('dx')).toEqual({
      activityMatrix: ['activity', 'osnBands', 'heardNear', 'bandTiles', 'bandAdvisor', 'bestband'],
      getout: ['getout', 'osnReach', 'greyline'],
      pathRegions: ['pathRegions', 'osnDxcc', 'openings', 'openingsLog'],
    })
    expect(osnTabs('bandwatch')).toEqual({ coming: ['coming', 'osnBands', 'greyline'], activityMatrix: ['activity', 'osnDxcc', 'bandHours'] })
    expect(osnTabs('prop')).toEqual({ getout: ['getout', 'osnReach'] })
    expect(osnTabs('pota')).toEqual({ getout: ['getout', 'osnReach', 'heardNear'] })
    for (const id of ['contest', 'sats', 'vhf', 'rove'] as const) expect(plain(conditionsFactoryBoard(id, true)), id).toEqual((SHIPPED as Record<string, unknown>)[id])
    for (const id of ALL) {
      const on = conditionsFactoryBoard(id, true)
      expect(plain(on.layouts), id).toEqual((SHIPPED as unknown as Record<string, { layouts: unknown }>)[id].layouts)
      const off = boxesOf(conditionsFactoryBoard(id), undefined)
      for (const [k, b] of Object.entries(boxesOf(on, undefined))) {
        expect(b.shown, `${id} ${k} at rest`).toBe(off[k].shown)
        expect(boxPanes(b).filter((p) => !OSN.includes(p)), `${id} ${k}`).toEqual(boxPanes(off[k]))
      }
      const gate = coerceBoard(on, WIDGET_CATALOG, { factory: true })
      expect(gate.ok && gate.dropped.length === 0 && gate.droppedKeys.length === 0, `${id} passes the board gate whole`).toBe(true)
    }
  })

  it('a box the operator edited keeps its own tabs, and a figure they put somewhere stays there', () => {
    const edits: BoardEdits = { boxes: { activityMatrix: { shown: 'bandTiles', tabs: ['activity', 'bandTiles'] }, bestTimes: { shown: 'osnReach', tabs: ['bestTimes', 'osnReach'] } }, hidden: [] }
    const boxes = boxesOf(conditionsFactoryBoard('dx', true), edits)
    expect(boxPanes(boxes.activityMatrix)).toEqual(['activity', 'bandTiles'])
    expect(boxes.activityMatrix.shown).toBe('bandTiles')
    // Getting Out comes before Best times on the board: its new tab must not take the operator's.
    expect(boxPanes(boxes.bestTimes)).toEqual(['bestTimes', 'osnReach'])
    expect(boxPanes(boxes.getout)).toEqual(['getout', 'greyline'])
    expect(boxPanes(boxes.pathRegions), 'a box left alone gains its tab').toContain('osnDxcc')
  })
})

describe('the Conditions screen', () => {
  const props = { myGrid: 'EN52', theme: 'dark' as const, stations: [], prop: null, selectedCall: null, onSelectCall: () => {}, needByCall: new Map() }
  const tabsFor = async (gate: OsnGate | 'silent') => {
    setOsnFiguresSource(osnStation({ state: gate === 'silent' ? () => Promise.reject(new Error('no such command')) : async () => stateOf({ gate }) }))
    const { container, unmount } = render(<ConditionsScreen {...props} />)
    for (let i = 0; i < 4; i++) await act(async () => {})
    const names = [...container.querySelectorAll('.pane-tab')].map((e) => e.textContent!)
    expect(names.length, 'control: the board drew its tabs').toBeGreaterThan(5)
    unmount()
    return names.filter((n) => ['Next hour by area', 'Entities heard here', 'Who may hear me'].includes(n)).sort()
  }
  it('draws the tabs while the figures are in use, a contest’s pause included, and none otherwise', async () => {
    const all = ['Entities heard here', 'Next hour by area', 'Who may hear me']
    expect(await tabsFor('on')).toEqual(all)
    expect(await tabsFor('paused')).toEqual(all)
    for (const gate of ['off', 'notInUse', 'silent'] as const) expect(await tabsFor(gate), gate).toEqual([])
  })
  it('a whole board the operator has edited keeps every tab list it had', async () => {
    const boxes = boxesOf(conditionsFactoryBoard('dx'), undefined)
    saveRecord({ ...emptyRecord(), edits: { [conditionsFactoryBoard('dx').id]: { boxes, hidden: [] } } })
    expect(await tabsFor('on')).toEqual([])
  })
})
