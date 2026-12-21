// @vitest-environment jsdom
//
// A HIDDEN COCKPIT'S SPOTS AND NEEDED BOARDS HOLD NO ROWS AND DO NO WORK (#670), through the REAL App and the
// real RTTY, PSK, JTTY and JS8 screens.
//
// App keeps those screens mounted while another is up, and each builds the two boards. With a busy feed and an
// empty log the window held three hidden Needed boards of thousands of rows, re-sorted on every refresh. Held
// here: a hidden screen draws no row and its boards are handed none to work on; shown again, its boards are full in
// the same paint, with the list as it is now and the sort, filters, search, bar and keyboard row they had; and the
// station's alerts come whether or not a board is drawn. (The scroll is a browser's: ui/probe/hiddenfeeds-probe.mjs.)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, act, fireEvent, within } from '@testing-library/react'
import { pressNav } from './shell/nav.testkit'
import type { AppSnapshot, NeedAlert, SpotRow } from './types'
import type { NeededPanelProps } from './components/NeededPanel'
import defaults from './components/__fixtures__/defaultSettings.json'

const snapshot = {
  mycall: 'W9XYZ',
  mygrid: 'EN52',
  mode: 'Normal',
  radio: {
    dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: false, txAllowed: true,
    rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, slot: 0, nextSlotMs: 9000, rxLevel: 0.2, smeterDb: -100, clockAgeSecs: 4,
  },
  aiCw: { enabled: false, status: '', text: '' },
  link: { tier: 'FT8', periodSecs: 15, snrDb: 0, dtSec: 0, freqHz: 1500, rv: 0, state: 'idle', quality: 1 },
  stations: [], conversations: [], activePeer: null, qso: null, fieldDay: null, recentDecodes: [], harqRescues: 0, hunt: null, b4MatchMode: false,
} as unknown as AppSnapshot

const need = (call: string, priority: number, band = '20m') =>
  ({ call, entity: 'Japan', band, zone: 25, tags: ['NewBand'], priority, headline: 'New band', mode: 'Digital', freqMhz: 14.08 }) as unknown as NeedAlert
const spot = (call: string, submode: string) =>
  ({
    call, entity: 'Japan', zone: 25, state: null, band: '20m', freqMhz: 14.08, mode: 'Digital', submode,
    spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: '', licensed: true, spotterLocal: true,
  }) as unknown as SpotRow

const h = vi.hoisted(() => ({
  needs: [] as unknown[],
  spots: [] as unknown[],
  peer: null as string | null,
  /** Every render of a Needed board: whose it is, and how many stations it was handed. */
  drawn: [] as { of: string; handed: number }[],
}))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  // The station as it answers now: the station the operator last selected stays selected.
  const now = () => ({ ...structuredClone(snapshot), activePeer: h.peer })
  const none = (v: unknown) => vi.fn(async () => structuredClone(v))
  const rtty = { armed: true, afcHz: 0, afcLocked: false, text: '', charConf: [], baud: 45.45, shiftHz: 170, backend: 'afsk', sending: false, latched: false,
    keyerError: null, markHz: 2125, spaceHz: 2295, auto: false, seqState: 'idle', peer: null, peerExchange: [], heardCq: null }
  const psk = { armed: true, afcHz: 0, signal: false, centerHz: 1000, text: '', charConf: [], sending: false, latched: false, keyerError: null }
  const jtty = { armed: true, rxHz: 1500, ftolHz: 20, lowHz: 200, highHz: 3000, lines: [], heard: [], notice: null }
  const js8 = { speed: 'normal', rxSpeeds: 15, txEnabled: false, sending: false, hbOn: false, hbNextAtMs: null, hbIntervalMin: 0, autoreply: true, relay: true,
    hbAck: false, armed: { autoreply: false, relay: false, hbAck: false, hb: false }, idleMinutes: 0, idleLimitMin: 60, idleTripped: false,
    activity: [], stations: [], inbox: [], queue: [], pendingReply: null, lastError: null }
  return {
    ...auto,
    clientStatus: none(null),
    askLog: vi.fn(async () => {
      throw new Error('no log in this test')
    }),
    getSnapshot: vi.fn(async () => now()),
    subscribeSnapshot: vi.fn(() => () => {}),
    getAwards: none({ achievements: [] }),
    getJourney: none({ firsts: [], feats: [], ladders: [] }),
    getSettings: vi.fn(async () => structuredClone(defaults)),
    getBandPlan: none([]),
    getLicensedBandPlan: none([]),
    getFdRuleset: none(null),
    logOperators: none([]),
    logActivations: none([]),
    radioLaunchInfo: none({ showPicker: false }),
    uiStateLoad: none({}),
    uiStateSave: none({}),
    getAllSpots: vi.fn(async () => h.spots),
    getNeedAlerts: vi.fn(async () => h.needs),
    getPropagation: none(null),
    getFeedHealth: none(null),
    getXrayNow: none(null),
    getDxpedWindows: none([]),
    getSatSchedule: none([]),
    getSatTrackStatus: none(null),
    getIssPass: none(null),
    getTleStatus: none(null),
    getKpForecast: none(null),
    getMeters: none({ rxLevel: 0, smeterDb: null, cwToneHz: null }),
    getRttyState: none(rtty), rttyAutoArm: none(rtty), rttyArm: none(rtty),
    getPskState: none(psk), pskAutoArm: none(psk), pskArm: none(psk),
    getJttyState: none(jtty), jttyAutoArm: none(jtty), jttyArm: none(jtty), jttySetBand: none(jtty),
    getJs8State: none(js8), js8Enter: none(js8),
    js8SetGroups: vi.fn(async (groups: string[]) => groups),
    setOperatingMode: vi.fn(async () => now()),
    setArea: vi.fn(async () => now()),
    setTier: vi.fn(async () => now()),
    selectPeer: vi.fn(async (call: string) => ((h.peer = call), now())),
    workSpot: vi.fn(async () => now()),
    appVersion: none('0.0.0-test'),
    openPanelWindow: vi.fn(async () => {}),
  }
})
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))
// FT, SSTV and APRS build neither board; FT is the screen the operator looks at here.
vi.mock('./components/OperateCockpit', async (o) => ({ ...(await o<object>()), OperateCockpit: () => <div data-stub="operate" /> }))
vi.mock('./components/SstvView', async (o) => ({ ...(await o<object>()), SstvView: () => <Shown of="sstv" /> }))
vi.mock('./components/AprsCockpit', async (o) => ({ ...(await o<object>()), AprsCockpit: () => <Shown of="aprs" /> }))
/** What a board widget on that screen is told: rows, or none. */
const Shown = ({ of }: { of: string }) => <div data-stub={of}>{useScreenShown() ? 'rows' : 'none'}</div>
// The real Needed board, its renders counted in every host.
vi.mock('./components/NeededPanel', async (o) => {
  const real = await o<typeof import('./components/NeededPanel')>()
  return { ...real, NeededPanel: (p: NeededPanelProps) => (h.drawn.push({ of: p.pane?.filterKey ?? 'view', handed: p.alerts.length }), <real.NeededPanel {...p} />) }
})

import App from './App'
import { useScreenShown } from './components/LiveMeters'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { __resetStationAlertsForTest } from './useStationAlerts'

vi.setConfig({ testTimeout: 30_000 })

/** Each host that builds the boards, its label in the navigation, and the rows its Spots pane opens on. */
const SCREENS = [
  { host: 'rtty', label: 'RTTY', spots: true },
  { host: 'psk', label: 'PSK', spots: true },
  { host: 'jtty', label: 'JTTY', spots: true },
  { host: 'js8', label: 'JS8', spots: false },
] as const
const LIST = [need('JA1AAA', 10), need('JA2BBB', 30, '40m'), need('JA3CCC', 20)]
const SPOTS = [spot('JA4RTY', 'RTTY'), spot('JA5PSK', 'PSK'), spot('JA6DIG', 'Digital')]

/** App's pollers by period, captured so a test can run one now. */
let pollers: { ms: number; fn: () => void }[] = []
const realSetInterval = globalThis.setInterval
let intervals: { mockRestore(): void }
/** The page's clock runs this far ahead: a poll run here comes as long after the last as a real one does, so the
 *  feeds' least gap between two reads (features/spotFeed) is behind it. */
let ahead = 0
let clock: { mockRestore(): void }
const realNow = performance.now.bind(performance)
let alertListeners: ((e: { payload: unknown }) => void)[] = []
let toasts: Toast[] = []
let unsubscribe = () => {}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(
    'nexus.features.v1',
    JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, jtty: true, sstv: true, aprs: true, js8: true, logbook: true } }),
  )
  localStorage.setItem('nexus.workspace', 'dx')
  localStorage.setItem('nexus.needed.autopop', 'off')
  // A wide window: every one of the four boards has its Needed pane there.
  Object.assign(window, { innerWidth: 2560, innerHeight: 1300 })
  h.needs = LIST
  h.spots = SPOTS
  h.peer = null
  pollers = []
  alertListeners = []
  __resetStationAlertsForTest()
  unsubscribe = subscribeToasts((now) => {
    toasts = now
  })
  ahead = 0
  clock = vi.spyOn(performance, 'now').mockImplementation(() => realNow() + ahead)
  intervals = vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
    pollers.push({ ms: ms ?? 0, fn })
    return realSetInterval(fn, ms, ...rest)
  }) as typeof setInterval)
  ;(window as unknown as { __TAURI__?: unknown }).__TAURI__ = {
    event: {
      listen: async (name: string, fn: (e: { payload: unknown }) => void) => {
        if (name === 'alert') alertListeners.push(fn)
        return () => {}
      },
    },
  }
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  for (const t of toasts) dismissToast(t.id)
  unsubscribe()
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__
  intervals.mockRestore()
  clock.mockRestore()
})

const hostOf = (c: string) => document.querySelector<HTMLElement>(`.${c}-host`)!
const neededIn = (c: string) => [...hostOf(c).querySelectorAll('[role="grid"] .np-row:not(.np-header)')].map((r) => r.querySelector('.qrz-link-call')!.textContent)
const spotsIn = (c: string) => [...hostOf(c).querySelectorAll('.sp-row .qrz-link-call')].map((r) => r.textContent)
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 50))))

async function mount(view: string) {
  window.location.hash = `#${view}`
  render(<App />)
  await waitFor(() => {
    for (const s of SCREENS) expect(hostOf(s.host)?.querySelector('[role="grid"]'), `${s.host} builds its Needed board`).toBeTruthy()
  })
  // Let mount-time effects and their answers land before anything is counted.
  let drawn = -1
  while (drawn !== h.drawn.length) {
    drawn = h.drawn.length
    await act(async () => void (await new Promise((r) => setTimeout(r, 200))))
  }
}
/** The lists the backend answers now, fetched by App's own pollers (the spots' 15 s, the needs' 30 s). */
async function refresh(needs: unknown[], spots: unknown[] = h.spots) {
  h.needs = needs
  h.spots = spots
  ahead += 30_000
  await act(async () => {
    for (const p of pollers) if (p.ms === 15_000 || p.ms === 30_000) p.fn()
  })
  await settle()
}
const go = async (label: string) => {
  pressNav(label)
  await act(async () => {})
}

describe('the Spots and Needed boards of a screen that is mounted but hidden', () => {
  it('hold no rows, on every screen that builds them, and a refresh renders none of them', async () => {
    await mount('operate')
    for (const s of SCREENS) {
      expect(hostOf(s.host).hidden, s.host).toBe(true)
      expect(neededIn(s.host), `${s.host}'s hidden Needed board`).toEqual([])
      expect(spotsIn(s.host), `${s.host}'s hidden Spots board`).toEqual([])
    }
    // Every poll once first, so what is counted is the changed lists and no other poll's first answer.
    await refresh(LIST)
    h.drawn.length = 0
    await refresh([...LIST, need('JA7NEW', 99)], [...SPOTS, spot('JA8NEW', 'RTTY')])
    // JS8's screen is itself handed the needs, for its boxes, so it renders once; its board has no list to work on.
    expect(h.drawn.filter((d) => !d.of.includes('js8')), 'a refresh rendered a hidden Needed board').toEqual([])
    expect(h.drawn.filter((d) => d.handed > 0), 'a hidden Needed board was handed the list').toEqual([])
    for (const s of SCREENS) expect([...neededIn(s.host), ...spotsIn(s.host)], s.host).toEqual([])
  })

  it.each(SCREENS)('$label: shown, both are full in that paint with the lists as they are now; left, empty again', async ({ host, label, spots }) => {
    await mount('operate')
    await refresh([...LIST, need('JA7NEW', 99)], [...SPOTS, spot('JA8NEW', 'Digital')])
    pressNav(label)
    // No wait here: the press's own render is the one that fills them.
    expect(hostOf(host).hidden).toBe(false)
    expect(neededIn(host)).toEqual(['JA7NEW', 'JA2BBB', 'JA3CCC', 'JA1AAA'])
    if (spots) expect(spotsIn(host)).toContain('JA8NEW')
    for (const s of SCREENS) if (s.host !== host) expect(neededIn(s.host), `${s.host} while ${label} is up`).toEqual([])
    // On screen it follows every refresh.
    await refresh([need('JA9ONE', 5)])
    expect(neededIn(host)).toEqual(['JA9ONE'])
    await go('FT')
    expect([...neededIn(host), ...spotsIn(host)]).toEqual([])
  })

  it.each([['sstv', 'SSTV'], ['aprs', 'APRS']])('%s: a board widget placed there has its rows exactly while the screen is up', async (host, label) => {
    await mount('operate')
    const told = () => document.querySelector(`[data-stub="${host}"]`)!.textContent
    expect(told()).toBe('none')
    await go(label)
    expect(hostOf(host).hidden).toBe(false)
    expect(told()).toBe('rows')
    await go('FT')
    expect(told()).toBe('none')
  })

  it('the station’s alert for a needed station comes while every board is hidden', async () => {
    await mount('operate')
    expect(alertListeners.length).toBeGreaterThan(0)
    await act(async () => {
      for (const fn of alertListeners)
        fn({ payload: { v: 1, id: 7, kind: 'needed', alert: { kind: 'newDxcc', call: 'JA1AAA', entity: 'Japan', grid: null, tier: null, watch: null, work: null } } })
    })
    expect(document.querySelectorAll('.np-row:not(.np-header)').length, 'CONTROL: no board is drawn').toBe(0)
    expect(toasts.some((t) => JSON.stringify(t).includes('JA1AAA')), JSON.stringify(toasts)).toBe(true)
  })
})

describe('what a board had when its screen was left, it has when the screen is back', () => {
  const needed = () => hostOf('rtty').querySelector<HTMLElement>('.np-board:not(.sp-board)')!
  const board = () => hostOf('rtty').querySelector<HTMLElement>('.sp-board')!
  const away = async (needs: unknown[] = LIST) => {
    await go('FT')
    expect(neededIn('rtty'), 'CONTROL: the screen was left').toEqual([])
    await refresh(needs)
    await go('RTTY')
  }

  it('Needed: its sort', async () => {
    await mount('rtty')
    fireEvent.click(needed().querySelector('.np-th[data-col="call"]')!)
    expect(neededIn('rtty')).toEqual(['JA1AAA', 'JA2BBB', 'JA3CCC'])
    await away([need('JA2AAA', 99), ...LIST])
    expect(neededIn('rtty')).toEqual(['JA1AAA', 'JA2AAA', 'JA2BBB', 'JA3CCC'])
  })

  it('Needed: its filters, and the filter bar it had open', async () => {
    await mount('rtty')
    fireEvent.click(needed().querySelector('.np-filter-toggle')!)
    fireEvent.click(within(needed().querySelector<HTMLElement>('.np-filter-bands')!).getByRole('button', { name: /40\s?m/ }))
    expect(neededIn('rtty')).toEqual(['JA2BBB'])
    await away()
    expect(neededIn('rtty')).toEqual(['JA2BBB'])
    expect(needed().querySelector('.np-filter-toggle')!.getAttribute('aria-expanded')).toBe('true')
  })

  it('Needed: its search', async () => {
    await mount('rtty')
    fireEvent.change(needed().querySelector('.np-head input')!, { target: { value: 'JA3' } })
    expect(neededIn('rtty')).toEqual(['JA3CCC'])
    await away()
    expect(neededIn('rtty')).toEqual(['JA3CCC'])
  })

  it('Needed: the row the keyboard was on, wherever the list has it now', async () => {
    await mount('rtty')
    const stop = () => needed().querySelector('.np-row[tabindex="0"] .qrz-link-call')?.textContent
    expect(stop(), 'CONTROL: the first row until one is chosen').toBe('JA2BBB')
    act(() => needed().querySelectorAll<HTMLElement>('.np-row:not(.np-header)')[2].focus())
    expect(stop()).toBe('JA1AAA')
    await away([need('JA7NEW', 99), ...LIST])
    expect(neededIn('rtty')[3]).toBe('JA1AAA')
    expect(stop()).toBe('JA1AAA')
  })

  it('Needed: the station selected', async () => {
    await mount('rtty')
    const selected = () => needed().querySelector('.np-row.selected .qrz-link-call')?.textContent
    fireEvent.click(needed().querySelectorAll('.np-row:not(.np-header)')[1])
    await settle()
    await go('RTTY')
    expect(selected()).toBe('JA3CCC')
    await away()
    expect(selected()).toBe('JA3CCC')
  })

  it('Spots: its sort, its filters and its open bar', async () => {
    await mount('rtty')
    h.spots = [spot('JA9RTY', 'RTTY'), ...SPOTS]
    await refresh(LIST, h.spots)
    expect(spotsIn('rtty')).toEqual(['JA9RTY', 'JA4RTY', 'JA6DIG'])
    fireEvent.click(board().querySelector('.np-th[data-col="call"]')!)
    fireEvent.click(board().querySelector('.np-filter-toggle')!)
    fireEvent.click(within(board()).getByRole('button', { name: 'Digital' }))
    expect(spotsIn('rtty')).toEqual(['JA4RTY', 'JA9RTY'])
    await away()
    expect(spotsIn('rtty')).toEqual(['JA4RTY', 'JA9RTY'])
    expect(board().querySelector('.np-filter-toggle')!.getAttribute('aria-expanded')).toBe('true')
  })
})
