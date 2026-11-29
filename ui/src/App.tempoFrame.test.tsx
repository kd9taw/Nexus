// @vitest-environment jsdom
//
// TEMPO IN ITS BOARD FRAME, mounted where it really renders: App's `chat` view. The three-pane screen it replaced had
// two rail dividers (the stations rail's and band activity's widths) and a waterfall-height divider; the operator ruled
// the rail dividers dropped until the board editor brings placing panes back, and the waterfall's height is the board
// head's seam, as on every framed screen. What App must hand the frame: the waterfall in the head, the stations, the
// conversation and band activity as the board's widgets, one waterfall on the screen, and no rail divider left over.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, fireEvent, act } from '@testing-library/react'
import type { AppSnapshot } from './types'

const snapshot = {
  mycall: 'KD9TAW',
  mygrid: 'EN52',
  mode: 'Normal',
  radio: {
    dialMhz: 14.078,
    band: '20m',
    catOk: true,
    sideband: 'USB',
    transmitting: false,
    txEnabled: false,
    txAllowed: true,
    rxOffsetHz: 1500,
    txOffsetHz: 1500,
    txLevel: 0.5,
    slot: 0,
  },
  aiCw: { enabled: false, status: '', text: '' },
  link: { tier: 'TempoFast', periodSecs: 15, snrDb: -8, dtSec: 0.1, freqHz: 1500, rv: 0, state: 'idle', quality: 1 },
  stations: [],
  conversations: [],
  activePeer: null,
  qso: null,
  fieldDay: null,
  recentDecodes: [],
  harqRescues: 0,
} as unknown as AppSnapshot

// Every export auto-stubbed from the real module (App.js8workspace.test.tsx's pattern); the few App
// needs a SHAPE from on mount are given one.
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) {
    auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  }
  return {
    ...auto,
    // A computer running its own station: the backend answers None, and the banner asks once. The
    // catch-all's `{}` would read as driving a remote station, asked every half second.
    clientStatus: vi.fn(async () => null),
    askLog: vi.fn(async () => {
      throw new Error('no log in this test')
    }),
    getSnapshot: vi.fn(async () => snapshot),
    subscribeSnapshot: vi.fn(() => () => {}),
    getAwards: vi.fn(async () => ({ achievements: [] })),
    getJourney: vi.fn(async () => ({ firsts: [], feats: [], ladders: [] })),
    getSettings: vi.fn(async () => null),
    getBandPlan: vi.fn(async () => []),
    getLicensedBandPlan: vi.fn(async () => []),
    getFdRuleset: vi.fn(async () => null),
    logOperators: vi.fn(async () => []),
    logActivations: vi.fn(async () => []),
    radioLaunchInfo: vi.fn(async () => ({ showPicker: false })),
    getKpForecast: vi.fn(async () => ({ points: [] })),
    uiStateLoad: vi.fn(async () => ({})),
    uiStateSave: vi.fn(async () => ({})),
    getAllSpots: vi.fn(async () => []),
    getNeedAlerts: vi.fn(async () => []),
    getPropagation: vi.fn(async () => null),
    getFeedHealth: vi.fn(async () => null),
    getXrayNow: vi.fn(async () => null),
    getDxpedWindows: vi.fn(async () => []),
    getSatSchedule: vi.fn(async () => []),
    getSatTrackStatus: vi.fn(async () => null),
    getIssPass: vi.fn(async () => null),
    getTleStatus: vi.fn(async () => null),
    setOperatingMode: vi.fn(async () => snapshot),
    setArea: vi.fn(async () => snapshot),
    appVersion: vi.fn(async () => '0.0.0-test'),
  }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
// The stub keeps the real root's class and ref: Tempo's strip divider sizes the Waterfall's own root (2026-10-26).
vi.mock('./components/Waterfall', () => ({
  Waterfall: ({ stripRef }: { stripRef?: import('react').Ref<HTMLDivElement> }) => <div className="waterfall-wrap" ref={stripRef} data-testid="waterfall" />,
}))

import App from './App'

// THE BUDGET (2026-10-04). The App this file mounts is real work, and it scales with the CPU a test gets: the
// slowest test takes 0.47 s on a quiet box, 2.3–2.4 s with a fifth of a CPU and 4.5–4.9 s with a tenth, against
// vitest's 5 s default. 15 s is over twice the tenth; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })


beforeEach(() => {
  localStorage.clear()
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true, writable: true })
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(cleanup)

/** Mount App on Tempo ('chat' needs the 'msg' workspace) at a pinned 100 % UI scale. */
async function mountTempo(): Promise<void> {
  localStorage.setItem('nexus-ui-scale-mode', '100')
  localStorage.setItem('nexus.workspace', 'msg')
  window.location.hash = '#chat'
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  await waitFor(() => expect(frame()).not.toBeNull())
}

const frame = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="tempo"]')

describe('Tempo stands in its board frame', () => {
  it('the waterfall is the head’s, the only one on the screen; stations, conversation and band activity are the board’s', async () => {
    await mountTempo()
    const f = frame()!
    expect(f.querySelector('.board-head [data-testid="waterfall"]'), 'the waterfall is in the board head').not.toBeNull()
    expect(f.querySelectorAll('[data-testid="waterfall"]'), 'one waterfall on Tempo').toHaveLength(1)
    expect(f.querySelector('[data-widget="tempoStations"] .station-list'), 'the stations are a board widget').not.toBeNull()
    expect(f.querySelector('[data-widget="tempoConversation"]'), 'the conversation is a board widget').not.toBeNull()
    expect(f.querySelector('[data-widget="tempoBandActivity"] .right-rail')!.textContent, 'band activity is a board widget').toMatch(/Band Activity/)
  })

  it('has no rail divider left over, as the operator ruled; the waterfall’s height is the head’s, its divider live outside edit mode (the head’s one exception)', async () => {
    await mountTempo()
    expect(document.querySelector('.layout[data-three-pane]'), 'the three-pane screen is gone').toBeNull()
    // Tempo's own: the keep-alive cockpits behind it keep dividers of their own.
    const names = [...frame()!.querySelectorAll('[role="separator"]')].map((e) => e.getAttribute('aria-label'))
    expect(names).not.toContain('stations panel width')
    expect(names).not.toContain('band activity panel width')
    expect(names).not.toContain('waterfall height')
    // Tempo's waterfall drag stays live off the air outside edit mode (the operator's ruling on the waterfall's
    // height): the head's divider is a control on the operating screen, in its one box.
    expect(frame()!.querySelectorAll(':scope > .board-head-seam'), 'the head’s divider, once').toHaveLength(1)
    expect(names).toContain('Waterfall and scope height')
  })

  it('THE ON-AIR GATE OF THE WATERFALL DRAG: off the air a step of the divider changes the head’s height; on the air there is no divider, the box stands where it did, and the height does not move', async () => {
    const fill = () => frame()!.querySelector<HTMLElement>('.board-head')!.style.getPropertyValue('--board-head-fill')
    const seam = () => frame()!.querySelector<HTMLElement>('[role="separator"][aria-label="Waterfall and scope height"]')
    // Off the air (the operator's ruling on the waterfall's height): a step lands.
    await mountTempo()
    const before = fill()
    expect(seam(), 'off the air the divider is live').not.toBeNull()
    await act(async () => void fireEvent.keyDown(seam()!, { key: 'ArrowDown' }))
    expect(fill(), 'control: a step off the air changes the height').not.toBe(before)
    cleanup()
    // On the air: Stop TX stands right under the head, so nothing above the strip changes.
    localStorage.clear()
    const radio = snapshot.radio as unknown as { transmitting: boolean }
    radio.transmitting = true
    try {
      await mountTempo()
      const onAir = fill()
      expect(seam(), 'on the air there is no divider to drag').toBeNull()
      const box = frame()!.querySelector<HTMLElement>(':scope > .board-head-seam')!
      expect(box, 'the box stands in its place').not.toBeNull()
      await act(async () => void fireEvent.keyDown(box, { key: 'ArrowDown' }))
      await act(async () => void fireEvent.pointerDown(box, { button: 0, clientY: 100 }))
      await act(async () => void fireEvent.pointerUp(box, { button: 0, clientY: 300 }))
      expect(fill()).toBe(onAir)
    } finally {
      radio.transmitting = false
    }
  })
})
