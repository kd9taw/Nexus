// @vitest-environment jsdom
//
// A SINGLE CLICK ON A DECODE SHOWS THAT STATION IN THE CALLSIGN CARD (#735). The Stations list and the Call Roster
// always did; Band Activity and Rx Frequency filled the dock's DX boxes and left the card (and Stats) blank.
//   · on every factory board of the frame, from both decode windows, by mouse and by Enter;
//   · it is a look and nothing more: no host handler runs (no call, no TX, no tune, no select_peer), and the only
//     commands sent are the DX box's own, as before, and the card's look-ups;
//   · a double-click is what it was: it acts once, on its row (that no row moves from under it is the browser's to
//     prove: the cardplace probe);
//   · a station the sequencer takes up next has the card, as it has the DX Call box; in a contest too;
//   · a row that names no station, and the operator's own, change nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

import * as api from '../api'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { publishFtSlices } from '../features/selfFed/ft'
import { __resetBoardHostForTests, showBoard } from '../features/widgets/boardHost'
import { FT_GUIDED_BOARD } from '../features/widgets/ft/ftBoards'
import { __resetDurableForTest } from '../features/durableStore'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'
import type { AppSnapshot, DecodeRow } from '../types'

vi.setConfig({ testTimeout: 30_000 })

const decode = (from: string | null, message: string, over: Partial<DecodeRow> = {}): DecodeRow =>
  ({ from, snr: -8, dtSec: 0.2, freqHz: 1500, message, isCq: true, directedToMe: false, worked: false, tier: 'FT8', rv: 1, ...over }) as DecodeRow
const DECODES = [
  decode('K1CW', 'CQ K1CW FN42'),
  decode('W9XYZ', 'CQ W9XYZ EN37'),
  decode(null, 'TNX BOB 73 GL'),
  decode('<...>', 'CQ <...>'),
  decode('KD9TAW', 'CQ KD9TAW EN61', { mine: true, txAt: 1_700_000_000 }),
]
const publish = (qso: AppSnapshot['qso'] = null, contestDx: string | null = null) =>
  publishFtSlices({
    ...FULL_FT,
    decodes: { ...FULL_FT.decodes!, decodes: DECODES, myCall: 'KD9TAW' },
    qso,
    log: { ...FULL_FT.log!, fieldDay: (contestDx ? { ...FULL_FT.log!.fieldDay, dxcall: contestDx } : null) as AppSnapshot['fieldDay'] },
  })

beforeEach(() => {
  localStorage.clear()
  __resetDurableForTest()
  __resetBoardHostForTests()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
  publish()
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

const HANDLERS = [
  'onSourceChange', 'onSetTxLevel', 'onSelect', 'onSetTxEnabled', 'onHaltTx', 'onSetTune', 'onSetTxEven', 'onSetTxCycleAuto', 'onTune', 'onLog',
  'onOverrideTx', 'onCall', 'onFreetext', 'onResend', 'onSetHoldTxFreq', 'onSetMode', 'onTierChange', 'onSetFrequency', 'onSnap', 'onClearSelection', 'onToggleBlocked',
] as const
type Handlers = Record<(typeof HANDLERS)[number], ReturnType<typeof vi.fn<(...a: any[]) => void>>>
type Layout = 'classic' | 'roster' | 'guided'

const snapOf = (dxcall: string | null, contestDx: string | null) =>
  ({
    mycall: 'KD9TAW', mygrid: 'EN61', stations: [], recentDecodes: DECODES, conversations: [], highlights: [], harqRescues: 0, clearTick: 0,
    qso: dxcall ? { dxcall, state: 'report' } : null, fieldDay: contestDx ? { ...FULL_FT.log!.fieldDay, dxcall: contestDx } : undefined,
    link: { tier: 'FT8', periodSecs: 15 },
    radio: {
      dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', slot: 0, source: 'native', sourceLabel: 'Native',
      nextSlotMs: 5000, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, txEven: true, txCycleAuto: true, txEnabled: false,
      txAllowed: true, transmitting: false, tuning: false, atu: true, decodeDepth: 2,
    },
  }) as unknown as AppSnapshot

async function mount(layout: Layout) {
  if (layout === 'guided') showBoard('ft', FT_GUIDED_BOARD.id)
  const h = Object.fromEntries(HANDLERS.map((k) => [k, vi.fn()])) as Handlers
  const el = (dxcall: string | null, contestDx: string | null) => (
    <OperateCockpit
      snap={snapOf(dxcall, contestDx)}
      theme="dark"
      tier="FT8"
      bandPlan={[]}
      roster={<div />}
      needByCall={new Map()}
      selectedCall={null}
      layoutMode={layout === 'classic' ? 'classic' : 'roster'}
      onLayoutMode={() => {}}
      panels={panelsWith<OperatePanelId>((OPERATE_PANELS.defaultRemoved ?? []).filter((p) => p !== 'recall' && p !== 'stats'))}
      active
      framed
      {...h}
    />
  )
  const r = render(el(null, null))
  await wait(300) // the mount's own reads
  vi.clearAllMocks()
  /** The sequencer takes up a station, as a snapshot says it. */
  const working = async (dxcall: string | null, contestDx: string | null = null) => {
    await act(async () => {
      publish(dxcall ? ({ dxcall, state: 'report' } as unknown as AppSnapshot['qso']) : null, contestDx)
      r.rerender(el(dxcall, contestDx))
    })
    await wait(20)
  }
  return { h, working }
}
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))))
const settle = () => wait(50)
const row = (pane: 'bandActivity' | 'rxfreq', text: string) => {
  const el = [...document.querySelectorAll<HTMLElement>(`[data-widget="${pane}"] .decode-row`)].find((x) => x.textContent?.includes(text))
  expect(el, `no ${text} row in ${pane}`).toBeDefined()
  return el!
}
/** What the card's head names; '' with nobody picked. */
const card = () => document.querySelector('[data-widget="recall"] .recall-id')?.textContent?.trim() ?? ''
/** One click of a gesture, as the browser sends it. */
const press = (el: Element, detail: number) => {
  fireEvent.mouseDown(el, { detail })
  fireEvent.mouseUp(el, { detail })
  fireEvent.click(el, { detail })
}
/** Every command sent since the mount. */
const sent = () => Object.entries(api).filter(([, f]) => vi.isMockFunction(f) && f.mock.calls.length > 0).map(([k]) => k)
/** What a look may send: the DX box's own, as it always did, and what the card, Stats and the rotor's button ask to draw. */
const LOOK_UPS = ['setDxBox', 'askLog', 'qrzLookup', 'resolveEntity', 'rotatorBearingToCall', 'getCallStats']
/** What the screen asks by itself, click or no click. */
async function idle(layout: Layout): Promise<string[]> {
  await mount(layout)
  await wait(650) // longer than any check below, so every poll of the screen's own is in it
  const out = sent()
  cleanup()
  return out
}

describe.each(['classic', 'roster', 'guided'] as const)('a decode clicked once on the %s board', (layout) => {
  it.each((layout === 'guided' ? ['bandActivity'] : ['bandActivity', 'rxfreq']) as ('bandActivity' | 'rxfreq')[])('from %s: the card shows it, and nothing else happens', async (pane) => {
    const byItself = await idle(layout)
    const { h } = await mount(layout)
    expect(card()).toBe('')
    press(row(pane, 'CQ W9XYZ'), 1)
    await settle()
    expect(card()).toContain('W9XYZ')
    for (const k of HANDLERS) expect(h[k], k).not.toHaveBeenCalled()
    expect(sent().filter((k) => !LOOK_UPS.includes(k) && !byItself.includes(k))).toEqual([])
  })
})

describe('a decode clicked once', () => {
  it('Enter on the row does as the click does', async () => {
    const { h } = await mount('classic')
    const r = row('bandActivity', 'CQ W9XYZ')
    act(() => r.focus())
    fireEvent.keyDown(r, { key: 'Enter' })
    await settle()
    expect(card()).toContain('W9XYZ')
    for (const k of HANDLERS) expect(h[k], k).not.toHaveBeenCalled()
  })

  it('a row that names no station, and the operator’s own, leave the card as it was', async () => {
    await mount('classic')
    press(row('bandActivity', 'CQ W9XYZ'), 1)
    await settle()
    for (const text of ['TNX BOB', 'CQ <...>', 'CQ KD9TAW']) {
      press(row('bandActivity', text), 1)
      await settle()
      expect(card(), text).toContain('W9XYZ')
    }
  })

  it('a station picked in the roster straight after has the card', async () => {
    await mount('roster')
    press(row('bandActivity', 'CQ W9XYZ'), 1)
    const inRoster = [...document.querySelectorAll('.or-row')].find((x) => x.textContent?.includes('K1CW'))!
    press(inRoster, 1)
    await settle()
    expect(card()).toContain('K1CW')
  })

  it.each(['F4', 'S&P'])('%s straight after leaves the card empty', async (how) => {
    await mount('classic')
    press(row('bandActivity', 'CQ W9XYZ'), 1)
    if (how === 'F4') fireEvent.keyDown(window, { key: 'F4' })
    else fireEvent.click(screen.getByRole('button', { name: /^S&P/ }))
    await settle()
    expect(card()).toBe('')
  })
})

describe('a double-click on a decode is what it was', () => {
  it.each([{}, { altKey: true }, { ctrlKey: true }])('%o: it acts once, however slow, and calls nobody else', async (mods) => {
    const { h } = await mount('guided')
    const r = row('bandActivity', 'CQ W9XYZ')
    press(r, 1)
    expect(card(), 'the card shows it at once').toContain('W9XYZ')
    await wait(700) // a slow double-click
    fireEvent.mouseDown(r, { detail: 2 })
    fireEvent.click(r, { detail: 2, ...mods })
    fireEvent.doubleClick(r, { detail: 2, ...mods })
    await settle()
    const acted = 'altKey' in mods ? h.onToggleBlocked : 'ctrlKey' in mods ? h.onTune : h.onCall
    expect(acted).toHaveBeenCalledTimes(1)
    if (acted === h.onCall) expect(h.onCall).toHaveBeenCalledWith('W9XYZ', undefined, 'CQ W9XYZ EN37', -8, 1500)
    else expect(h.onCall).not.toHaveBeenCalled()
  })
})

describe('the sequencer’s next station has the card', () => {
  it('a caller answered after a look: the card is about the caller, and follows the run', async () => {
    const { working } = await mount('classic')
    press(row('bandActivity', 'CQ W9XYZ'), 1)
    await settle()
    await working('K1CW')
    expect(card()).toContain('K1CW')
    await working('N0AK')
    expect(card()).toContain('N0AK')
  })

  it('a look during a contact stands until the next one', async () => {
    const { working } = await mount('classic')
    await working('K1CW')
    press(row('bandActivity', 'CQ W9XYZ'), 1)
    await settle()
    expect(card()).toContain('W9XYZ')
    await working(null)
    expect(card()).toContain('W9XYZ')
    await working('N0AK')
    expect(card()).toContain('N0AK')
  })

  it('a contest’s station fills the card: a contest has no contact of its own in the snapshot', async () => {
    const { working } = await mount('classic')
    press(row('bandActivity', 'CQ W9XYZ'), 1)
    await settle()
    await working(null, 'N0AK')
    expect(card()).toContain('N0AK')
  })
})
