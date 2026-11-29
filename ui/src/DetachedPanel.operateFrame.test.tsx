// @vitest-environment jsdom
//
// THE FT POP-OUT IS THE FT FRAME, AND ITS TRANSMIT CONTROLS CANNOT BE TICKED AWAY.
//
// The pop-out window used to draw the cockpit as it stood before the board frame, in which the Tx1–Tx6
// machine (Tx6 is Call CQ) was a pane with an id: a tick in ⊞ Panels, a ✕ on it, a grip to arrange it by.
// It draws the frame now, exactly as the main window does: the head, the transmit strip, the board, and
// the dock with Tx1–Tx6, Generate, Clear and the log box. This file holds that by WIRING, not by name:
//   · with EVERY id of the FT pane vocabulary hidden in this window's stored panel record, one at a time
//     and all at once, in both layouts, every Tx row and every stop control is still on screen, exactly
//     once, and exactly as operable as with nothing hidden;
//   · the window draws the frame (the strip and the dock its own children) and never the old cockpit;
//   · ⊞ Panels stands in this window's own tools row and lists no entry for the Tx rows;
//   · no pane vocabulary and no stored record can carry the machine's old id.
// The real DetachedPanel and the real cockpit are mounted; only the backend is answered.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const SNAP = vi.hoisted(() => ({
  mycall: 'KD9TAW',
  mygrid: 'EN61',
  stations: [],
  recentDecodes: [],
  conversations: [],
  highlights: [],
  harqRescues: 0,
  clearTick: 0,
  qso: null,
  link: { tier: 'FT8', periodSecs: 15 },
  radio: {
    dialMhz: 14.074,
    band: '20m',
    catOk: true,
    sideband: 'USB',
    rigMode: 'USB',
    slot: 0,
    source: 'native',
    sourceLabel: 'Native',
    nextSlotMs: 5000,
    rxOffsetHz: 1500,
    txOffsetHz: 1500,
    txLevel: 0.5,
    txEven: true,
    txCycleAuto: true,
    txEnabled: true,
    txAllowed: true,
    transmitting: false,
    tuning: false,
    atu: true,
    decodeDepth: 2,
  },
}))

vi.mock('./api', async (importOriginal) => {
  const api = (await import('./components/stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>())
  return {
    ...api,
    subscribeSnapshot: vi.fn((cb: (s: unknown) => void) => {
      cb(SNAP)
      return () => {}
    }),
    getBandPlan: vi.fn(async () => []),
    getNeedAlerts: vi.fn(async () => []),
    getPropagation: vi.fn(async () => null),
    getAllSpots: vi.fn(async () => []),
    getFreqMarkers: vi.fn(async () => []),
  }
})
vi.mock('./toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn((f: () => Promise<unknown>) => f().catch(() => null)),
  subscribeToasts: vi.fn(() => () => {}),
  subscribePopups: vi.fn(() => () => {}),
  setPopupNotifications: vi.fn(),
  setPopupMinSeconds: vi.fn(),
  dismissToast: vi.fn(),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./components/SpotDialog', () => ({ SpotDialog: () => null }))

import { DetachedPanel } from './DetachedPanel'
import { ALL_PANEL_VOCABULARIES, OPERATE_PANELS, OPERATE_PANEL_IDS, coercePanelLayout, panelStorageKey, type PanelState } from './features/panelState'
import { surfaceSet } from './features/windowScope'
import { resetWidgetStores } from './features/widgets/widgets.testkit'
import { appLentWidgetData } from './features/widgets/appLent'
import * as api from './api'
import { t } from './i18n'

vi.setConfig({ testTimeout: 60_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

/** The transmit controls of the FT screen, each by its accessible name: what keys, arms, tunes or stops. */
const TX_CONTROLS: Array<[label: string, name: RegExp]> = [
  ['Stop TX', /^stop tx$/i],
  ['Tune', /^tune$|^tuning…$/i],
  ['Hold Tx', /^hold tx$/i],
  ['the TX latch', /^tx on$|^tx off$/i],
  ...([1, 2, 3, 4, 5, 6] as const).map((n): [string, RegExp] => [`Tx ${n}`, new RegExp(`^tx ${n}\\b`, 'i')]),
  ['Generate', new RegExp(`^${t('operate.tx.generate.label')}$`, 'i')],
]

/** What is on screen of each: how many, and whether each is disabled. */
function census(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [label, name] of TX_CONTROLS) {
    out[label] = screen
      .queryAllByRole('button', { name })
      .map((b) => ((b as HTMLButtonElement).disabled ? 'disabled' : 'live'))
      .join(',')
  }
  return out
}

/** Open the pop-out with this window's stored panel record hiding `hidden`, in a layout. */
async function open(layout: 'classic' | 'roster', hidden: readonly string[]) {
  surfaceSet('nexus.operate.layout', layout)
  const state: Record<string, PanelState> = {}
  for (const id of hidden) state[id] = 'removed'
  localStorage.setItem(panelStorageKey('operate'), JSON.stringify({ v: 2, state, share: {} }))
  const r = render(<DetachedPanel panel="operate" />)
  await act(async () => {})
  return r
}

describe('the FT pop-out draws the FT frame', () => {
  for (const layout of ['roster', 'classic'] as const) {
    it(`${layout}: head, strip, canvas, dock; the strip and the dock the frame's own children; never the old cockpit`, async () => {
      const { container } = await open(layout, [])
      const frame = container.querySelector<HTMLElement>('main.board-frame[data-frame="ft"]')
      expect(frame, 'the pop-out did not draw the FT frame').not.toBeNull()
      expect(container.querySelector('.operate-cockpit'), 'the pop-out drew the cockpit as it stood before the frame').toBeNull()
      expect(container.querySelector('.tx-panel'), 'the Tx1–Tx6 machine drew as a pane').toBeNull()
      const strip = frame!.querySelector('[data-stop-control="stop-tx"]')!.closest('.cockpit-ftstrip, .cockpit-txstrip')!
      expect(strip.parentElement, 'the strip is not a direct child of the frame').toBe(frame)
      const dock = frame!.querySelector('.ft-dock')!
      expect(dock.parentElement, 'the dock is not a direct child of the frame').toBe(frame)
      expect(frame!.lastElementChild).toBe(dock)
      // Every Tx row is in the dock, and nowhere else.
      for (const n of [1, 2, 3, 4, 5, 6]) {
        const rows = screen.getAllByRole('button', { name: new RegExp(`^tx ${n}\\b`, 'i') })
        expect(rows.length, `Tx ${n}`).toBe(1)
        expect(dock.contains(rows[0]), `Tx ${n} is not in the dock`).toBe(true)
      }
      // The frame's widgets are fed in this window: the radio line shows this window's own dial.
      expect([...frame!.querySelectorAll<HTMLElement>('.board-head .board-widget')].map((w) => w.dataset.widget)).toEqual(['radioLine', 'waterfall'])
      expect(frame!.querySelector('.board-head')!.textContent).toContain('14.074')
    })
  }
})

describe('no id of the pane vocabulary can take a transmit control off the pop-out', () => {
  for (const layout of ['roster', 'classic'] as const) {
    it(`${layout}: every id hidden, one at a time and all at once: Tx1 to Tx6 and every stop control stay, once each, as operable as before`, async () => {
      await open(layout, [])
      const baseline = census()
      // The baseline is a reading: each control is on screen exactly once.
      // (Read as "exactly one, live or disabled": a control that is not there at all reads as the empty string.)
      for (const [label] of TX_CONTROLS) expect(baseline[label], `${label} is not on screen once with nothing hidden: ${JSON.stringify(baseline)}`).toMatch(/^(live|disabled)$/)
      expect(baseline[TX_CONTROLS[0][0]], 'Stop TX is not live').toBe('live')
      cleanup()
      const cases: Array<[string, readonly string[]]> = [...OPERATE_PANEL_IDS.map((id): [string, readonly string[]] => [id, [id]]), ['every id at once', OPERATE_PANEL_IDS]]
      for (const [what, hidden] of cases) {
        await open(layout, hidden)
        expect(census(), `${layout}, hidden: ${what}`).toEqual(baseline)
        cleanup()
      }
    })
  }

  it('the hide is real: with every id hidden the board is empty of panes, so the sweep is reading a hidden screen', async () => {
    const { container } = await open('roster', OPERATE_PANEL_IDS)
    const widgets = [...container.querySelectorAll<HTMLElement>('main.board-frame .board-canvas .board-widget')].map((w) => w.dataset.widget)
    expect(widgets, 'panes the record hides are still on the board').toEqual([])
    cleanup()
    const shown = await open('roster', [])
    expect(shown.container.querySelectorAll('main.board-frame .board-canvas .board-widget').length).toBeGreaterThan(1)
  })
})

describe('⊞ Panels in the pop-out', () => {
  it('stands in the window\'s own tools row, above the frame, and has no entry for the Tx rows', async () => {
    const { container } = await open('classic', [])
    const row = container.querySelector('.app.detached > .shell-row')
    expect(row, 'the pop-out has no tools row').not.toBeNull()
    const frame = container.querySelector('main.board-frame')!
    expect(row!.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING, 'the tools row is not above the frame').toBeTruthy()
    expect(frame.contains(row), 'the tools row is inside the frame').toBe(false)
    // The layout picker and ⊞ Panels are there.
    expect(row!.querySelector('.cockpit-layout-toggle')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    const ticks = screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label') ?? c.parentElement?.textContent ?? '')
    expect(ticks.length, 'the menu lists nothing: the check below would read nothing').toBeGreaterThan(5)
    expect(screen.queryByRole('checkbox', { name: /tx messages/i }), 'a tick for the Tx rows').toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Band Activity' })).toBeTruthy()
    // Nothing in the tools row keys or stops.
    for (const [label, name] of TX_CONTROLS) expect(screen.getAllByRole('button', { name }).some((b) => row!.contains(b)), label).toBe(false)
  })
})

describe('the FT pop-out lends its board\'s shared panels this window\'s own data', () => {
  it('a Conditions box placed on the board would draw here: the station, its handlers, and the same object poll after poll', async () => {
    let push: (s: unknown) => void = () => {}
    vi.mocked(api.subscribeSnapshot).mockImplementation(((cb: (s: unknown) => void) => {
      push = cb
      cb(SNAP)
      return () => {}
    }) as never)
    await open('roster', [])
    const first = appLentWidgetData()
    expect(first, 'nothing is lent in the pop-out').not.toBeNull()
    expect(first!.myGrid).toBe('EN61')
    expect(first!.rigBand).toBe('20m')
    expect(first!.radioOnAir).toBe(false)
    expect(typeof first!.onWorkSpot).toBe('function')
    // Three polls that change nothing (each a new object graph, as the bridge decodes them): the same lend.
    for (let i = 0; i < 3; i++) {
      await act(async () => push(JSON.parse(JSON.stringify(SNAP))))
      expect(appLentWidgetData(), 'an unchanged poll replaced the lend').toBe(first)
    }
    // A change the panels read is a new lend.
    await act(async () => push({ ...JSON.parse(JSON.stringify(SNAP)), radio: { ...SNAP.radio, band: '40m' } }))
    expect(appLentWidgetData()!.rigBand).toBe('40m')
    expect(appLentWidgetData()).not.toBe(first)
  })
})

describe('the machine has no id anywhere a record or a vocabulary could carry it', () => {
  it('no vocabulary lists it, and a stored record that names it loads without it', () => {
    for (const v of ALL_PANEL_VOCABULARIES) expect((v.panelIds as readonly string[]).includes('txmsgs'), v.view).toBe(false)
    const rec = coercePanelLayout(OPERATE_PANELS, {
      v: 2,
      state: { txmsgs: 'removed', bandActivity: 'removed' },
      share: { txmsgs: 1.4 },
      places: { classic: { txmsgs: { col: 'log', order: 0 }, stations: { col: 'b', order: 0 } } },
      extras: { roster: ['txmsgs', 'stations'] },
    })
    expect(JSON.stringify(rec)).not.toContain('txmsgs')
    expect(rec.state.bandActivity).toBe('removed')
    expect(rec.extras).toEqual({ roster: ['stations'] })
  })
})
