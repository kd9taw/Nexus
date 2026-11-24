// @vitest-environment jsdom
//
// THE BOXES IN THE REAL APP (any pane in any area, 2026-10-07): what App lends a cockpit's boxes, by what
// the screen does with it.
//   · ⛔ A click in a box never selects a station app-wide. The selected station is the one a CW macro's
//     `!` sends, so a stray click on a Getting Out row mid-QSO would re-target the next macro from a
//     display — the dashboard rail's rule (App.dashRail.test.tsx), here inside the CW cockpit itself.
//   · A Spots box's row click works the spot through the board's own Work and keys nothing.
//   · The hosted Remote page keeps its own panes: the same stored record draws no box there.
//   · FT (2026-10-07) got the same boxes in its arranged columns. FT's screen is a board frame now: its board
//     holds widgets, not the stored boxes, which the migration of FT's stored layout turns into widgets on the
//     operator's board. Until then the frame draws none of them, and nothing it draws is a box (held here, so
//     the migration has to turn this case round on purpose).
// Each case asserts the cockpit itself rendered, so nothing here can pass over a crash panel.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, waitFor, within, fireEvent } from '@testing-library/react'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers } = await import('./appCockpits.testkit')
  return { ...auto, ...appApiAnswers() }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))
vi.mock('./components/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

import * as api from './api'
import App from './App'

// The real App mounts per case; under the full suite's load that outruns vitest's default 5 s.
vi.setConfig({ testTimeout: 30_000 })

const SECTIONS_ON = { phone: true, cw: true, rtty: true, psk: true, sstv: true, aprs: true, js8: true, connect: true }
/** CW's record with two boxes in column 2: the Selection box, so the boxes' own selection is visible,
 *  and a list a station can be clicked in. */
const cwBoxes = (second: string) =>
  JSON.stringify({ v: 2, state: { box1: 'docked', box2: 'docked' }, share: {}, boxes: { box1: 'selection', box2: second } })

async function mountOn(view: string): Promise<void> {
  localStorage.setItem('nexus.workspace', 'dx')
  window.location.hash = `#${view}`
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  await act(async () => {})
}
const cockpit = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="cw"]')
const box = (b: string) => cockpit()?.querySelector<HTMLElement>(`.pane-frame[data-pane="${b}"]`) ?? null

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: SECTIONS_ON }))
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 1080, configurable: true })
  vi.mocked(api.selectPeer).mockClear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
})

describe('⛔ a click in a box never changes the station the cockpit is working', () => {
  it('a Getting Out row in a CW box selects in the boxes only — no app-wide select, which a macro would send', async () => {
    localStorage.setItem('nexus.panels.cw.main', cwBoxes('getout'))
    await mountOn('cw')
    expect(cockpit(), 'the CW cockpit did not render').not.toBeNull()
    await waitFor(() => expect(within(box('box2')!).getByText('K1ABC')).toBeTruthy())
    vi.mocked(api.selectPeer).mockClear()
    fireEvent.click(within(box('box2')!).getByText('K1ABC'))
    await act(async () => {})
    expect(api.selectPeer, 'a click in a box selected a station app-wide').not.toHaveBeenCalled()
    expect(box('box1')!.querySelector('.cs-call')?.textContent, 'the boxes’ own selection').toBe('K1ABC')
  })

  it('a Spots box works a spot through the board’s own Work, selecting in the boxes only and keying nothing', async () => {
    const K1CW = {
      call: 'K1CW', entity: 'United States', zone: 5, state: null, band: '20m', freqMhz: 14.025, mode: 'CW',
      submode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: '', licensed: true, spotterLocal: true,
    }
    vi.mocked(api.getAllSpots).mockResolvedValue([K1CW] as unknown as Awaited<ReturnType<typeof api.getAllSpots>>)
    try {
      localStorage.setItem('nexus.panels.cw.main', cwBoxes('spotsBoard'))
      await mountOn('cw')
      expect(cockpit(), 'the CW cockpit did not render').not.toBeNull()
      const row = await waitFor(() => {
        const r = [...box('box2')!.querySelectorAll<HTMLElement>('.sp-row')].find((x) => x.querySelector('.np-call')?.textContent === 'K1CW')
        if (!r) throw new Error('the Spots box does not list the spot')
        return r
      })
      const VERBS = ['sendCw', 'atuTune', 'callStation', 'startCq', 'startRunning'] as const
      const SWITCHES = ['setPtt', 'setTune', 'setTxEnabled'] as const
      for (const fn of [api.selectPeer, api.workSpot, ...VERBS.map((v) => api[v]), ...SWITCHES.map((v) => api[v])]) vi.mocked(fn).mockClear()
      await act(async () => {
        fireEvent.click(row)
      })
      await waitFor(() => expect(api.workSpot).toHaveBeenCalled())
      await act(async () => {})
      expect(document.querySelector('.view-crash'), 'the cockpit the Work opened crashed').toBeNull()
      expect(vi.mocked(api.workSpot).mock.calls, 'the Work is not the board’s own').toEqual([['cw', 14.025, '20m', 'K1CW', undefined]])
      const worked = vi.mocked(api.workSpot).mock.invocationCallOrder[0]
      expect(vi.mocked(api.selectPeer).mock.invocationCallOrder.filter((n) => n < worked), 'the click selected the station app-wide').toEqual([])
      for (const v of VERBS) expect(api[v], `the Work keyed through ${v}`).not.toHaveBeenCalled()
      for (const v of SWITCHES) expect(vi.mocked(api[v]).mock.calls.filter(([on]) => on === true), `the Work turned ${v} on`).toEqual([])
    } finally {
      vi.mocked(api.getAllSpots).mockImplementation(async () => [])
    }
  })
})

describe('FT’s stored boxes: its board frame draws each as the box it was (features/widgets/ft/ftMigrate)', () => {
  const ft = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="ft"]')
  it('each stored box stands on FT’s board with what it showed, its picker and its ✕, and the record is left as it was', async () => {
    const stored = cwBoxes('getout')
    localStorage.setItem('nexus.panels.operate.main', stored)
    await mountOn('operate')
    await waitFor(() => expect(ft(), 'the FT screen did not render').not.toBeNull())
    await waitFor(() => expect(ft()!.querySelector('.board-canvas .board-widget'), 'control: FT’s board drew its widgets').not.toBeNull())
    for (const [b, entry] of [['box1', 'selection'], ['box2', 'getout']] as const) {
      const frame = await waitFor(() => {
        const f = ft()!.querySelector<HTMLElement>(`.board-canvas .pane-frame[data-pane="${b}"]`)
        if (!f) throw new Error(`${b} is not on FT's board`)
        return f
      })
      expect(frame.querySelector(`[data-box="${entry}"]`), `${b} does not show ${entry}`).not.toBeNull()
      expect(frame.querySelector('button[aria-label^="Hide"]'), `${b} has no ✕`).not.toBeNull()
    }
    expect(localStorage.getItem('nexus.panels.operate.main'), 'the frame rewrote FT’s stored record').toBe(stored)
  })
})

describe('once per screen, across the cockpit and the dashboard rail beside it', () => {
  // The operator's "Once per screen" (2026-10-07), across the cockpit and its rail, computed in App, which owns
  // both records: the cockpit's own Spots and Needed panes first, then the rail's slots, then the cockpit's
  // boxes. A pick on either side moves the entry there and hands the other side what it showed.
  const RAIL = { rail1: 'clock', rail2: 'bandTiles', rail3: 'spacewx', rail4: 'getout' }
  const railFrame = (pane: string) => document.querySelector<HTMLElement>(`.dash-rail .pane-frame[data-pane="${pane}"]`)
  const railPanes = () => [...document.querySelectorAll<HTMLElement>('.dash-rail .dash-rail-col > .pane-frame')].map((f) => f.dataset.pane)
  const shows = (b: string) => box(b)?.querySelector('[data-box]')?.getAttribute('data-box') ?? null
  const railOn = () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
    localStorage.setItem('nexus.dashrail.config', JSON.stringify({ slots: RAIL }))
  }

  it('a box whose board the rail shows shows another; picked there, it moves into the box and the rail takes what the box showed', async () => {
    railOn()
    localStorage.setItem('nexus.panels.cw.main', JSON.stringify({ v: 2, state: { box1: 'docked' }, share: {}, boxes: { box1: 'clock' } }))
    await mountOn('cw')
    expect(cockpit(), 'the CW cockpit did not render').not.toBeNull()
    await waitFor(() => expect(railPanes()).toEqual(['clock', 'bandTiles', 'spacewx', 'getout']))
    // The rail keeps its Clock; the box shows the first pane not on screen, and its picker marks the Clock.
    const instead = shows('box1')
    expect(instead, 'the Clock is on the screen twice').not.toBe('clock')
    expect(instead).not.toBeNull()
    const pick = box('box1')!.querySelector<HTMLSelectElement>('select.pane-pick')!
    expect([...pick.options].find((o) => o.value === 'clock')?.textContent).toMatch(/on screen/)
    // The record still says the Clock: what the box shows changed, not what it holds.
    expect(JSON.parse(localStorage.getItem('nexus.panels.cw.main')!).boxes.box1).toBe('clock')
    fireEvent.change(pick, { target: { value: 'clock' } })
    await act(async () => {})
    expect(shows('box1')).toBe('clock')
    expect(railFrame('clock'), 'the Clock is still in the rail').toBeNull()
    expect(railPanes()[0], 'the rail’s slot did not take what the box showed').toBe(instead)
  })

  it('a pick in the rail moves a board out of a box, which takes what the slot showed', async () => {
    railOn()
    localStorage.setItem('nexus.panels.cw.main', JSON.stringify({ v: 2, state: { box1: 'docked' }, share: {}, boxes: { box1: 'selection' } }))
    await mountOn('cw')
    await waitFor(() => expect(railPanes()).toEqual(['clock', 'bandTiles', 'spacewx', 'getout']))
    expect(shows('box1')).toBe('selection')
    const slotPick = railFrame('getout')!.querySelector<HTMLSelectElement>('select.pane-pick')!
    expect([...slotPick.options].find((o) => o.value === 'selection')?.textContent, 'the rail’s picker does not mark the box’s').toMatch(/on screen/)
    fireEvent.change(slotPick, { target: { value: 'selection' } })
    await act(async () => {})
    expect(railPanes()).toEqual(['clock', 'bandTiles', 'spacewx', 'selection'])
    expect(shows('box1'), 'the box did not take what the slot showed').toBe('getout')
  })

  it('the cockpit’s own Needed pane comes first: the rail’s Needed slot shows another until the rail’s pick hides the pane', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
    localStorage.setItem('nexus.dashrail.config', JSON.stringify({ slots: { ...RAIL, rail4: 'needed' } }))
    localStorage.setItem('nexus.panels.cw.main', JSON.stringify({ v: 2, state: { needed: 'docked' }, share: {} }))
    await mountOn('cw')
    expect(cockpit()!.querySelector('[data-pane="needed"]'), 'premise: CW shows its own Needed pane').not.toBeNull()
    await waitFor(() => expect(railPanes()).toHaveLength(4))
    expect(railPanes(), 'the Needed board is on the screen twice').not.toContain('needed')
    const slot4 = document.querySelectorAll<HTMLElement>('.dash-rail .dash-rail-col > .pane-frame')[3]
    fireEvent.change(slot4.querySelector<HTMLSelectElement>('select.pane-pick')!, { target: { value: 'needed' } })
    await act(async () => {})
    expect(railPanes()[3]).toBe('needed')
    expect(cockpit()!.querySelector('[data-pane="needed"]'), 'the cockpit still shows its own Needed pane').toBeNull()
    expect(JSON.parse(localStorage.getItem('nexus.panels.cw.main')!).state.needed).toBe('removed')
  })
})
