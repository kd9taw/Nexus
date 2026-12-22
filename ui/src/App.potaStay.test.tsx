// @vitest-environment jsdom
//
// "STAY ON THIS BOARD" ON THE POTA / SOTA SCREEN (#570), IN THE REAL APP.
//
// HUNT tunes the radio and opens the cockpit. An operator stepping from spot to spot to find one they can hear was
// thrown off the board by every click. With the choice on, HUNT tunes through the same one Work, the board stays with
// the spot it is on marked, and the Hunting line's Open button opens the cockpit with the call and the park filled in
// and nothing tuned again. Off (as it starts), HUNT is what it was.
//
// THE TRAP THIS HOLDS: every Work moves the hint each window follows into the cockpit (`workTick`), and the snapshot
// poll can bring that hint before the Work's own answer, or an older snapshot after it. None of the three may open the
// cockpit for a Work that stays, and a Work from another window still must.
//
// The backend (api) is a stand-in that remembers its hunt and its Work as the engine does; every call is recorded by name.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AppSnapshot, OtaSpot } from './types'

const fx = vi.hoisted(() => ({
  spots: [] as unknown[],
  /** The engine's snapshot, over the testkit's. */
  over: {} as Record<string, unknown>,
  /** Every api function called, in order. */
  calls: [] as string[],
  /** Holds the Work's answer back until released (the engine has already moved). */
  hold: null as Promise<void> | null,
  /** The Work is refused, as with no CAT. */
  refuse: false,
}))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  const current = () => {
    const radio = { ...APP_SNAPSHOT.radio, ...((fx.over.radio as object | undefined) ?? {}) }
    return { ...APP_SNAPSHOT, ...fx.over, radio }
  }
  const all: Record<string, unknown> = {
    ...auto,
    ...appApiAnswers(),
    getSnapshot: vi.fn(async () => current()),
    setOperatingMode: vi.fn(async () => current()),
    setArea: vi.fn(async () => current()),
    setTier: vi.fn(async () => current()),
    selectPeer: vi.fn(async () => current()),
    haltTx: vi.fn(async () => current()),
    setPtt: vi.fn(async () => current()), // Phone lets go of PTT as it is left
    setHoldTxFreq: vi.fn(async () => current()),
    getOtaSpots: vi.fn(async (program: string) => (fx.spots as OtaSpot[]).filter((s) => s.program === program)),
    setHuntTarget: vi.fn(async (call: string, program: string, reference: string) => {
      fx.over = { ...fx.over, hunt: { call, program, reference } }
      return current()
    }),
    clearHuntTarget: vi.fn(async () => {
      fx.over = { ...fx.over, hunt: null }
      return current()
    }),
    workSpot: vi.fn(async (mode: string, dialMhz: number, band: string, call?: string) => {
      if (fx.refuse) return null
      fx.over = {
        ...fx.over,
        radio: { dialMhz, band },
        workTick: ((fx.over.workTick as number | undefined) ?? 0) + 1,
        workView: mode,
        workCall: call ?? null,
      }
      const answer = current()
      if (fx.hold) await fx.hold
      return answer
    }),
    lookupPark: vi.fn(async () => null),
    lookupParkLive: vi.fn(async () => null),
    searchParks: vi.fn(async () => []),
    qrzLookup: vi.fn(async () => null),
  }
  const recorded: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(all)) {
    if (!vi.isMockFunction(v)) {
      recorded[k] = v
      continue
    }
    const answer = v as unknown as (...a: unknown[]) => unknown
    recorded[k] = vi.fn((...a: unknown[]) => {
      fx.calls.push(k)
      return answer(...a)
    })
  }
  return recorded
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))
vi.mock('./components/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

import App from './App'
import { haltTx, setOperatingMode, subscribeSnapshot, workSpot } from './api'
import { APP_SNAPSHOT, COCKPIT_MAIN } from './appCockpits.testkit'
import { t } from './i18n'
import { lastSection, pressNav } from './shell/nav.testkit'

// App.neededPark.test.tsx's budget, for the same mount.
vi.setConfig({ testTimeout: 15_000 })

const spot = (over: Partial<OtaSpot>): OtaSpot => ({
  program: 'POTA', reference: 'US-1000', name: 'Test Park', activator: 'K9ABC', freqKhz: 14285, mode: 'SSB', spotter: null,
  comment: null, newPark: false, bandOpen: false, ...over,
}) as OtaSpot

const PHONE = spot({})
const PHONE2 = spot({ activator: 'N0XYZ', reference: 'US-1001', freqKhz: 7250 })
const CW = spot({ activator: 'N0CWP', reference: 'US-2000', freqKhz: 14032, mode: 'CW' })
const FT8 = spot({ activator: 'W9FTE', reference: 'US-3000', freqKhz: 14074, mode: 'FT8' })

/** The view itself, not a box of it. */
const VIEW = 'section.pota-view:not([data-ota-box])'
const board = () => document.querySelector<HTMLElement>(VIEW)!
const chip = () => within(board()).queryByRole('button', { name: t('ota.stay.label') })
const open = (name: string) => within(board()).queryByRole('button', { name: t('ota.stay.open', { screen: name }) })
const marked = () => [...board().querySelectorAll('.pota-spot[aria-current="true"] .pota-spot-call')].map((e) => e.textContent)
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))))

let push: ((s: AppSnapshot) => void) | null = null
/** The poll delivers a snapshot: the engine's own now, or the one given. */
const poll = (over: Record<string, unknown> = fx.over) =>
  act(() => push!({ ...APP_SNAPSHOT, ...over, radio: { ...APP_SNAPSHOT.radio, ...((over.radio as object) ?? {}) } } as unknown as AppSnapshot))

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { phone: true, cw: true, pota: true } }))
  localStorage.setItem('nexus.needed.autopop', 'off')
  fx.spots = [PHONE, PHONE2, CW, FT8]
  fx.over = { workTick: 0, hunt: null }
  fx.hold = null
  fx.refuse = false
  push = null
  vi.mocked(subscribeSnapshot).mockImplementation(((fn: (s: AppSnapshot) => void) => {
    push = fn
    return () => {}
  }) as never)
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(cleanup)

/** The board on show with its rows, the choice on or as it starts. */
async function boot(stay: boolean): Promise<void> {
  window.location.hash = '#pota'
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  await waitFor(() => expect(board()?.querySelectorAll('.pota-spot')).toHaveLength(4))
  poll()
  if (stay) {
    expect(chip(), 'the board offers no Stay on this board').not.toBeNull()
    fireEvent.click(chip()!)
    expect(chip()!.getAttribute('aria-pressed')).toBe('true')
  }
  vi.mocked(workSpot).mockClear()
  vi.mocked(setOperatingMode).mockClear()
  fx.calls.length = 0
}
const hunt = (s: OtaSpot) =>
  fireEvent.click(within(board()).getByRole('button', { name: t('ota.hunt.button.aria', { call: s.activator }) }))

async function cockpit(view: 'phone' | 'cw' | 'operate'): Promise<HTMLElement> {
  const main = await waitFor(() => {
    const el = document.querySelector<HTMLElement>(COCKPIT_MAIN[view])
    expect(el, `the ${view} cockpit never opened`).toBeTruthy()
    expect(el!.closest('[hidden]'), `the ${view} cockpit is hidden`).toBeNull()
    return el!
  })
  expect(document.querySelector('.view-crash')).toBeNull()
  return main
}
/** Still on the board, whatever has landed since. */
async function stayed(): Promise<void> {
  await settle()
  expect(localStorage.getItem('nexus.view'), 'the board was left').toBe('pota')
  expect(board(), 'the board is gone').not.toBeNull()
}

const KINDS = [
  { s: PHONE, view: 'phone', name: 'Phone', work: ['phone', 14.285, '20m', 'K9ABC', undefined], section: 'phone' },
  { s: CW, view: 'cw', name: 'CW', work: ['cw', 14.032, '20m', 'N0CWP', undefined], section: 'cw' },
  { s: FT8, view: 'operate', name: 'FT8/FT4', work: ['digital', 14.074, '20m', 'W9FTE', undefined], section: 'digital' },
] as const

describe('the choice as it starts: off, and HUNT is what it was', () => {
  it.each(KINDS)('$name: HUNT tunes and opens the cockpit', async ({ s, view, work, section }) => {
    await boot(false)
    expect(chip()?.getAttribute('aria-pressed'), 'off until asked for').not.toBe('true')
    hunt(s)
    await cockpit(view)
    await settle()
    expect(vi.mocked(workSpot).mock.calls).toEqual([work])
    expect(vi.mocked(setOperatingMode).mock.calls).toEqual([[section, false, false]])
  })
})

describe('the choice on: HUNT tunes the same way and the board stays', () => {
  it.each(KINDS)('$name: the same Work, the row marked; Open opens the cockpit and tunes nothing', async ({ s, view, name, work: off, section }) => {
    // Phone and CW say to leave Enable TX as it is (the operator, 2026-12-22); an FT Work never arms it, and is sent as ever.
    const work = view === 'operate' ? off : [...off, null, true]
    await boot(true)
    hunt(s)
    await waitFor(() => expect(open(name), `no Open ${name} in the Hunting line`).not.toBeNull())
    poll()
    await stayed()
    expect(vi.mocked(workSpot).mock.calls).toEqual([work])
    expect(vi.mocked(setOperatingMode), 'the board entered a section of its own').not.toHaveBeenCalled()
    expect(marked()).toEqual([s.activator])

    fireEvent.click(open(name)!)
    const main = await cockpit(view)
    await settle()
    expect(vi.mocked(workSpot).mock.calls, 'opening the cockpit tuned again').toEqual([work])
    // Exactly the entry a HUNT that opens the cockpit makes: the section, following no frequency.
    expect(vi.mocked(setOperatingMode).mock.calls).toEqual([[section, false, false]])
    if (view !== 'operate') {
      const line = main.querySelector<HTMLElement>('.log-entry')!
      await waitFor(() => expect(line.querySelector<HTMLInputElement>('input.le-call')!.value).toBe(s.activator))
      await waitFor(() => expect(line.querySelector<HTMLInputElement>('input.le-park-ref')!.value).toBe(s.reference))
    }
  })

  it('from spot to spot: each HUNT tunes, and the mark and Open follow', async () => {
    await boot(true)
    hunt(PHONE)
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    hunt(CW)
    await waitFor(() => expect(open('CW')).not.toBeNull())
    expect(open('Phone')).toBeNull()
    hunt(PHONE2)
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    await stayed()
    expect(vi.mocked(workSpot).mock.calls.map((c) => c[3])).toEqual(['K9ABC', 'N0CWP', 'N0XYZ'])
    expect(marked()).toEqual(['N0XYZ'])
  })

  // What arms Enable TX is the section entry a cockpit makes as it opens (`setOperatingMode`), so leaving for a screen
  // that is no cockpit must make none, however many spots were tuned.
  it('several HUNTs, then away by the menu: every Work left Enable TX alone, and no section was entered', async () => {
    await boot(true)
    for (const [s, name] of [[PHONE, 'Phone'], [CW, 'CW'], [PHONE2, 'Phone']] as const) {
      hunt(s)
      await waitFor(() => expect(open(name)).not.toBeNull())
    }
    pressNav('Logbook')
    await waitFor(() => expect(localStorage.getItem('nexus.view')).toBe('logbook'))
    await settle()
    expect(vi.mocked(workSpot).mock.calls.map((c) => c[6])).toEqual([true, true, true])
    expect(vi.mocked(setOperatingMode)).not.toHaveBeenCalled()
  })

  it('is remembered', async () => {
    await boot(true)
    cleanup()
    await boot(false)
    expect(chip()!.getAttribute('aria-pressed')).toBe('true')
  })

  it('a Work the station refused offers no Open, and stays', async () => {
    await boot(true)
    fx.refuse = true
    hunt(PHONE)
    await waitFor(() => expect(workSpot).toHaveBeenCalled())
    await stayed()
    expect(open('Phone')).toBeNull()
  })

  it('Clear hunt target takes Open away with the hunt', async () => {
    await boot(true)
    hunt(PHONE)
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    fireEvent.click(within(board()).getByRole('button', { name: t('ota.hunt.clear') }))
    await waitFor(() => expect(open('Phone')).toBeNull())
  })

  // A cockpit may have taken the radio elsewhere, so nothing offers to open it untuned.
  it('Open is gone once a cockpit has been open, however it was opened', async () => {
    lastSection('phone') // the Operate area reopens there
    await boot(true)
    hunt(PHONE)
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    pressNav('Phone')
    await cockpit('phone')
    pressNav('POTA/SOTA')
    await waitFor(() => expect(board()?.querySelector('.pota-hunt-banner')).toBeTruthy())
    expect(open('Phone')).toBeNull()
  })
})

describe('the Work’s hint never opens the cockpit for a HUNT that stays', () => {
  it('the poll brings the hint before the answer', async () => {
    await boot(true)
    let release = () => {}
    fx.hold = new Promise<void>((r) => (release = r))
    hunt(PHONE)
    await waitFor(() => expect(fx.over.workTick).toBe(1))
    poll()
    await stayed()
    await act(async () => release())
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    poll()
    await stayed()
  })

  it('an older snapshot lands after the answer, then the new one', async () => {
    await boot(true)
    const before = { ...fx.over }
    hunt(PHONE)
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    poll(before)
    await stayed()
    poll()
    await stayed()
  })

  it('CONTROL: a Work from another window still opens its cockpit, after a stay and during one', async () => {
    await boot(true)
    hunt(PHONE)
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    poll({ ...fx.over, workTick: 2, workView: 'cw', workCall: 'W1AW' })
    await cockpit('cw')

    cleanup()
    fx.over = { workTick: 0, hunt: null }
    await boot(false)
    let release = () => {}
    fx.hold = new Promise<void>((r) => (release = r))
    hunt(PHONE)
    await waitFor(() => expect(fx.over.workTick).toBe(1))
    poll({ ...fx.over, workTick: 2, workView: 'cw', workCall: 'W1AW' })
    await cockpit('cw')
    await act(async () => release())
  })
})

describe('transmit, with the choice on and the radio on a spot', () => {
  // What a press on the board may send, beside the reads (`get…`, and the log's and the park list's). An allowlist, so a new sender is
  // caught by not being on it.
  const BOARD_MAY = new Set(['setHuntTarget', 'clearHuntTarget', 'workSpot', 'openPanelWindow', 'downloadParks'])

  it('Stop TX is on screen, enabled, and halts', async () => {
    fx.over.radio = { txEnabled: true }
    await boot(true)
    hunt(PHONE)
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    const stops = screen.getAllByRole('button', { name: 'Stop TX' }).filter((b) => b.closest('[hidden]') == null) as HTMLButtonElement[]
    expect(stops).toHaveLength(1)
    expect(stops[0].closest('.shell-row'), 'the shell row’s').not.toBeNull()
    expect(stops[0].disabled).toBe(false)
    vi.mocked(haltTx).mockClear()
    fireEvent.click(stops[0])
    await waitFor(() => expect(haltTx).toHaveBeenCalledTimes(1))
  })

  it('every button on the board, and every key an operating screen sends with, starts no transmission', async () => {
    fx.over.radio = { txEnabled: true }
    await boot(true)
    hunt(PHONE)
    await waitFor(() => expect(open('Phone')).not.toBeNull())
    await settle()
    fx.calls.length = 0
    // The keys Phone, CW and the FT screen send with, on the page and on the HUNT button that was just pressed.
    const keys = [' ', 'Enter', ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)]
    const huntBtn = board().querySelector<HTMLElement>('.pota-spot .pota-hunt-btn')!
    for (const on of [document.body, huntBtn]) {
      for (const key of keys) {
        const init = { key, code: key === ' ' ? 'Space' : key }
        fireEvent.keyDown(on, init)
        fireEvent.keyUp(on, init)
      }
    }
    await settle()
    // …and every button drawn on it but Open, which leaves the board (its entry is held above). Last to first: the
    // rows' HUNT before the filters, which take the rows away.
    const buttons = () => [...board().querySelectorAll('button')].filter((b) => !b.matches('.pota-hunt-banner .pota-hunt-btn'))
    const drawn = buttons().length
    expect(drawn, 'control: the board drew its buttons').toBeGreaterThan(12)
    for (let i = drawn - 1; i >= 0; i--) {
      const b = buttons()[i]
      if (b) fireEvent.click(b)
      await act(async () => {})
    }
    await settle()
    expect(fx.calls, 'control: the presses reached the api').toContain('workSpot')
    expect([...new Set(fx.calls)].filter((c) => !BOARD_MAY.has(c) && !/^(get|lookup|ask)[A-Z]/.test(c)), 'the board called').toEqual([])
  })
})
