// @vitest-environment jsdom
//
// ESC STOPS A TRANSMISSION ON THE POTA / SOTA SCREEN, IN THE REAL APP.
//
// With "Stay on this board" the operator works down the spots with the radio in phone or CW, so something can be on the
// air while the board is on show: Esc must stop it there as it does on Phone. It is App's halt on the shared listener
// (useEscStop): heard first whatever has the keyboard, once a press, and it takes the key from nobody, so what Esc
// closes on this screen still closes on the same press. The other half is held too: on a screen that has no Esc stop
// the key sends nothing.
//
// The backend (api) is a stand-in; every call is recorded by name. That haltTx is `halt_tx` on the wire is
// stop-control-wiring.test.tsx's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AppSnapshot, OtaSpot } from './types'

const fx = vi.hoisted(() => ({
  spots: [] as unknown[],
  /** The engine's snapshot, over the testkit's. */
  over: {} as Record<string, unknown>,
  /** Every api function called, in order. */
  calls: [] as string[],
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
      fx.over = {
        ...fx.over,
        radio: { dialMhz, band },
        workTick: ((fx.over.workTick as number | undefined) ?? 0) + 1,
        workView: mode,
        workCall: call ?? null,
      }
      return current()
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
import { getActivation, haltTx, subscribeSnapshot } from './api'
import { APP_SNAPSHOT } from './appCockpits.testkit'
import { t } from './i18n'
import { pressNav } from './shell/nav.testkit'

// App.neededPark.test.tsx's budget, for the same mount.
vi.setConfig({ testTimeout: 15_000 })

const spot = (over: Partial<OtaSpot>): OtaSpot => ({
  program: 'POTA', reference: 'US-1000', name: 'Test Park', activator: 'K9ABC', freqKhz: 14285, mode: 'SSB', spotter: null,
  comment: null, newPark: false, bandOpen: false, ...over,
}) as OtaSpot

const SPOT = spot({})

/** The view itself, not a box of it. */
const VIEW = 'section.pota-view:not([data-ota-box])'
const board = () => document.querySelector<HTMLElement>(VIEW)!
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))))

let push: ((s: AppSnapshot) => void) | null = null
/** The poll delivers a snapshot: the engine's own now, or the one given. */
const poll = (over: Record<string, unknown> = fx.over) =>
  act(() => push!({ ...APP_SNAPSHOT, ...over, radio: { ...APP_SNAPSHOT.radio, ...((over.radio as object) ?? {}) } } as unknown as AppSnapshot))

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { phone: true, cw: true, pota: true } }))
  localStorage.setItem('nexus.needed.autopop', 'off')
  fx.spots = [SPOT, spot({ activator: 'N0XYZ', reference: 'US-1001', freqKhz: 7250 })]
  fx.over = { workTick: 0, hunt: null }
  push = null
  vi.mocked(getActivation).mockResolvedValue({ program: null, reference: null, qsoCount: 0 } as never)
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

/** The board on show with its rows, the radio on the air or not. */
async function boot(onAir: boolean): Promise<void> {
  fx.over = { ...fx.over, radio: { transmitting: onAir, txEnabled: onAir } }
  window.location.hash = '#pota'
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  await waitFor(() => expect(board()?.querySelectorAll('.pota-spot')).toHaveLength(2))
  poll()
  vi.mocked(haltTx).mockClear()
}
/** One press and release of Esc on `el`; false when something cancelled the key. */
const esc = (el: Element = document.activeElement ?? document.body): boolean => {
  const went = fireEvent.keyDown(el, { key: 'Escape', code: 'Escape' })
  fireEvent.keyUp(el, { key: 'Escape', code: 'Escape' })
  return went
}
const halts = () => vi.mocked(haltTx).mock.calls.length

describe.each([['on the air', true], ['with nothing on the air', false]] as const)('%s', (_name, onAir) => {
  it('one Esc sends the halt once, and the board stays', async () => {
    await boot(onAir)
    expect(esc(document.body), 'Esc was cancelled').toBe(true)
    expect(halts()).toBe(1)
    await settle()
    expect(board(), 'Esc left the board').not.toBeNull()
  })

  it('from the reference box: the halt, and what was typed is kept', async () => {
    await boot(onAir)
    const box = board().querySelector<HTMLInputElement>('input.pota-act-ref')!
    box.focus()
    fireEvent.change(box, { target: { value: 'US-1234' } })
    expect(esc(box), 'Esc was cancelled').toBe(true)
    expect(halts()).toBe(1)
    expect(box.value).toBe('US-1234')
    expect(document.activeElement).toBe(box)
  })

  it('a control that keeps the key to itself cannot keep it from the stop', async () => {
    await boot(onAir)
    const hunt = within(board()).getByRole('button', { name: t('ota.hunt.button.aria', { call: SPOT.activator }) })
    hunt.addEventListener('keydown', (e) => e.stopPropagation())
    esc(hunt)
    expect(halts()).toBe(1)
  })

  it("a spot's right-click menu closes, and the halt is sent, on the same press", async () => {
    await boot(onAir)
    fireEvent.contextMenu(board().querySelector('.pota-spot')!)
    const item = (await screen.findAllByRole('menuitem'))[0]
    esc(item)
    expect(halts()).toBe(1)
    await waitFor(() => expect(screen.queryByRole('menuitem'), 'Esc did not close the menu').toBeNull())
  })

  it('the Activation over? dialog closes, ends nothing, and the halt is sent, on the same press', async () => {
    vi.mocked(getActivation).mockResolvedValue({ program: 'POTA', reference: 'US-1000', name: 'Test Park', qsoCount: 3, grid: 'EN52' } as never)
    await boot(onAir)
    fireEvent.click(await within(board()).findByTitle(t('ota.activation.stop.title')))
    const dialog = await screen.findByRole('dialog')
    esc(dialog)
    expect(halts()).toBe(1)
    await waitFor(() => expect(screen.queryByRole('dialog'), 'Esc did not close the dialog').toBeNull())
    expect(fx.calls).not.toContain('clearActivation')
  })
})

it('only while the board is the screen on show: none on the Logbook, one again when it is back', async () => {
  await boot(true)
  pressNav('Logbook')
  await waitFor(() => expect(localStorage.getItem('nexus.view')).toBe('logbook'))
  await settle()
  vi.mocked(haltTx).mockClear()
  esc(document.body)
  expect(halts(), 'Esc on the Logbook halted').toBe(0)
  pressNav('POTA/SOTA')
  await waitFor(() => expect(localStorage.getItem('nexus.view')).toBe('pota'))
  await waitFor(() => expect(board()).not.toBeNull())
  vi.mocked(haltTx).mockClear()
  esc(document.body)
  expect(halts()).toBe(1)
})
