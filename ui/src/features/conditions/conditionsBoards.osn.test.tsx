// @vitest-environment jsdom
//
// THE BAND FIGURES ON THE STOCK BOARDS: tabs only, and only where they are in use. Everywhere else each stock board
// is exactly the board that shipped before them, held by a golden written from that code.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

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
import { boardsOf, boxesOf, boxPanes, emptyRecord, hasRecord, loadRecord, saveRecord, STAGE_RECORD_KEY, stockBoards, type BoardEdits, type BoxState } from './conditionsBoardState'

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
  const props = { myGrid: 'EN52', myCall: '', theme: 'dark' as const, stations: [], prop: null, selectedCall: null, onSelectCall: () => {}, needByCall: new Map() }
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
})

// A change of any box stores every box of the board, so "stored" never means "the operator's own tab list".
describe('a stock board the operator has touched', () => {
  beforeAll(() => {
    // The box menu (Radix) measures and captures pointers; jsdom has neither.
    Element.prototype.hasPointerCapture = () => false
    Element.prototype.setPointerCapture = () => {}
    Element.prototype.releasePointerCapture = () => {}
    Element.prototype.scrollIntoView = () => {}
  })
  const props = { myGrid: 'EN52', myCall: '', theme: 'dark' as const, stations: [], prop: null, selectedCall: null, onSelectCall: () => {}, needByCall: new Map() }
  const NAMES = { osnBands: 'Next hour by area', osnDxcc: 'Entities heard here', osnReach: 'Who may hear me' }
  const ALL_THREE = Object.values(NAMES).sort()
  const open = async (gate: OsnGate, stage = false) => {
    cleanup()
    setOsnFiguresSource(osnStation({ state: async () => stateOf({ gate }) }))
    const { container } = render(<ConditionsScreen {...props} stage={stage} />)
    for (let i = 0; i < 4; i++) await act(async () => {})
    const tabs = () => [...container.querySelectorAll<HTMLElement>('.pane-tab')]
    const box = (tab: string) => tabs().find((e) => e.textContent === tab)!.closest<HTMLElement>('.pane-frame')!
    return {
      osn: () => tabs().map((e) => e.textContent!).filter((n) => ALL_THREE.includes(n)).sort(),
      list: (tab: string) => [...box(tab).querySelectorAll('.pane-tab')].map((e) => e.textContent!),
      shown: (tab: string) => box(tab).querySelector('.pane-tab[aria-selected="true"]')!.textContent!,
      scale: (tab: string) => box(tab).querySelector<HTMLElement>('.pane-body')!.style.getPropertyValue('--box-text-scale'),
      click: (tab: string) => fireEvent.click(tabs().find((e) => e.textContent === tab)!),
      menu: (tab: string, item: RegExp) => {
        fireEvent.pointerDown(within(box(tab)).getByRole('button', { name: /^Options for / }), { button: 0, ctrlKey: false, pointerType: 'mouse' })
        fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: item }))
      },
    }
  }
  const DX = conditionsFactoryBoard('dx').id
  const stored = (boxes: Record<string, BoxState>, id = DX) => saveRecord({ ...emptyRecord(), active: id, edits: { [id]: { boxes, hidden: [] } } })
  const asShipped = (id: StockBoardId, osn = false) => boxesOf(conditionsFactoryBoard(id, osn), undefined)

  it('gains the tabs when the figures come into use and loses them when they go, however often, after a tab click', async () => {
    let s = await open('off')
    s.click('Kp outlook')
    expect(hasRecord(), 'control: the click was stored').toBe(true)
    for (let round = 0; round < 2; round++) {
      s = await open('on')
      expect(s.osn(), `in use, round ${round}`).toEqual(ALL_THREE)
      expect(s.shown('Kp outlook'), 'the tab the operator picked is still the one shown').toBe('Kp outlook')
      s.click('Space Wx')
      s.click('Kp outlook')
      s = await open('off')
      expect(s.osn(), `not in use, round ${round}`).toEqual([])
      s.click('Space Wx')
      s.click('Kp outlook')
    }
  })

  it('the same after a text size change, which is kept', async () => {
    let s = await open('off')
    s.menu('Kp outlook', /Larger/i)
    const scale = s.scale('Kp outlook')
    expect(Number(scale), 'control: the size changed').toBeGreaterThan(1)
    s = await open('on')
    expect(s.osn()).toEqual(ALL_THREE)
    expect(s.scale('Kp outlook')).toBe(scale)
    s.menu(NAMES.osnReach, /Larger/i)
    s = await open('off')
    expect(s.osn()).toEqual([])
    expect(Number(s.scale('Greyline'))).toBeGreaterThan(1)
  })

  it('the same where a box rotates its tabs, and it goes on rotating', () => {
    const boxes = asShipped('dx')
    const edits: BoardEdits = { boxes: { ...boxes, getout: { ...boxes.getout, shown: 'greyline', rotate: 30 } }, hidden: [] }
    expect(boxesOf(conditionsFactoryBoard('dx', true), edits).getout).toEqual({ shown: 'greyline', tabs: ['getout', 'osnReach', 'greyline'], rotate: 30 })
    const on = asShipped('dx', true)
    const inUse: BoardEdits = { boxes: { ...on, getout: { ...on.getout, shown: 'greyline', rotate: 30 } }, hidden: [] }
    expect(boxesOf(conditionsFactoryBoard('dx'), inUse).getout).toEqual({ shown: 'greyline', tabs: ['getout', 'greyline'], rotate: 30 })
  })

  it('shows the box’s first tab when the one shown leaves, and that one again when it is back', async () => {
    let s = await open('on')
    s.click(NAMES.osnReach)
    s = await open('off')
    expect(s.osn()).toEqual([])
    expect(s.shown('Greyline')).toBe(s.list('Greyline')[0])
    s = await open('on')
    expect(s.shown('Greyline')).toBe(NAMES.osnReach)
  })

  it('a tab the operator removed stays removed, whatever else is changed, in use or not; Reset layout brings it back', async () => {
    let s = await open('on')
    s.click(NAMES.osnReach)
    s.menu(NAMES.osnReach, /^−?\s*Remove /)
    const two = ALL_THREE.filter((n) => n !== NAMES.osnReach)
    expect(s.osn()).toEqual(two)
    s = await open('on')
    expect(s.osn()).toEqual(two)
    s = await open('off')
    s.click('Kp outlook')
    expect(s.osn()).toEqual([])
    s = await open('on')
    expect(s.osn(), 'the other two still come and go').toEqual(two)
    const rec = loadRecord()
    saveRecord({ ...rec, edits: {} })
    s = await open('on')
    expect(s.osn()).toEqual(ALL_THREE)
  })

  it('a tab the operator removed stays removed where its box is no longer in the record, too', () => {
    const { getout: _gone, ...others } = asShipped('dx', true)
    const edits: BoardEdits = { boxes: others, hidden: ['osnReach'] }
    expect(osnTabs('dx', { ...edits, hidden: [] }).getout, 'control: not removed, it is there').toEqual(['getout', 'osnReach', 'greyline'])
    const boxes = boxesOf(conditionsFactoryBoard('dx', true), edits)
    expect(boxPanes(boxes.getout)).toEqual(['getout', 'greyline'])
    expect(Object.keys(osnTabs('dx', edits)), 'the other two are left alone').toEqual(['activityMatrix', 'pathRegions'])
  })

  it('a tab list the operator changed is never touched, in use or not', () => {
    const own: BoxState = { shown: 'bandTiles', tabs: ['activity', 'bandTiles'] }
    const ownOn: BoxState = { shown: 'osnReach', tabs: ['getout', 'osnReach', 'clock'] }
    const edits: BoardEdits = { boxes: { ...asShipped('dx'), activityMatrix: own, getout: ownOn }, hidden: [] }
    for (const inUse of [true, false]) {
      const boxes = boxesOf(conditionsFactoryBoard('dx', inUse), edits)
      expect(boxes.activityMatrix, `in use ${inUse}`).toEqual(own)
      expect(boxes.getout, `in use ${inUse}`).toEqual(ownOn)
      expect(boxPanes(boxes.pathRegions).includes('osnDxcc'), 'a box beside them still follows').toBe(inUse)
    }
  })

  it('a figure tab the operator adds while the figures are not in use stays, even where that makes the stock list', async () => {
    stored(asShipped('prop'), conditionsFactoryBoard('prop').id)
    let s = await open('off')
    expect(s.osn()).toEqual([])
    // Getting Out on this board has no tabs: the box's own menu, then Add a tab.
    const frame = document.querySelector<HTMLElement>('.pane-frame[data-pane="getout"]')!
    fireEvent.pointerDown(within(frame).getByRole('button', { name: /^Options for / }), { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /Add a tab/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: NAMES.osnReach }))
    expect(s.osn()).toEqual([NAMES.osnReach])
    s = await open('off')
    expect(s.osn()).toEqual([NAMES.osnReach])
  })

  it('the side stage’s own record follows the same rule, and the screen’s is left alone', async () => {
    let s = await open('off', true)
    s.click('Kp outlook')
    expect(hasRecord(STAGE_RECORD_KEY), 'control: the stage has a record of its own').toBe(true)
    const screenRecord = JSON.stringify(loadRecord())
    s = await open('on', true)
    expect(s.osn()).toEqual(ALL_THREE)
    s.click('Space Wx')
    s = await open('off', true)
    expect(s.osn()).toEqual([])
    expect(JSON.stringify(loadRecord())).toBe(screenRecord)
  })

  it('stores nothing an older build does not know how to read: the same version and the same fields', async () => {
    const s = await open('on')
    s.click(NAMES.osnReach)
    s.menu(NAMES.osnReach, /^−?\s*Remove /)
    const rec = JSON.parse(JSON.stringify(loadRecord())) as ReturnType<typeof loadRecord>
    expect(rec.v).toBe(1)
    expect(Object.keys(rec).sort()).toEqual(['active', 'edits', 'v'])
    expect(Object.keys(rec.edits[DX]).sort()).toEqual(['boxes', 'hidden'])
    for (const b of Object.values(rec.edits[DX].boxes)) for (const k of Object.keys(b)) expect(['shown', 'tabs', 'rotate', 'scale']).toContain(k)
  })
})
