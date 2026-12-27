// @vitest-environment jsdom
//
// THE MAIN WINDOW TELLS THE MAPS who is being worked and who is selected (features/mapStation): the FT contact with
// its grid, the engine's active peer, and nothing left over from the last run.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'

/** What the station answers: the FT contact until a test says otherwise. */
const now = vi.hoisted(() => ({ snap: null as unknown, push: (_: unknown) => {} }))
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  now.snap = { ...APP_SNAPSHOT, activePeer: 'K1ABC', qso: { state: 'report', dxcall: 'VK2ABC', dxgrid: 'QF56' } }
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const answers = appApiAnswers()
  for (const k of ['getSnapshot', 'setOperatingMode', 'setArea', 'selectPeer', 'workSpot', 'setHuntTarget']) answers[k] = vi.fn(async () => now.snap)
  answers.subscribeSnapshot = vi.fn((fn: (s: unknown) => void) => {
    now.push = fn
    return () => {}
  })
  return { ...auto, ...answers }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./components/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

import { mapFollow, publishStation, seatOf } from './features/mapStation'
import App from './App'

vi.setConfig({ testTimeout: 30_000 })

beforeEach(() => {
  cleanup()
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { needed: true, connect: true } }))
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 1080, configurable: true })
  // Every board frame measures 1920 px wide, so the Needed board stands its detail column (the Selected box).
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1920 })
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
})

describe('the station the maps follow, as the main window tells it', () => {
  it('is the contact with its grid and the selected call; the last run’s Logbook row is dropped', async () => {
    publishStation('log', seatOf('ZL1AA', 'RF73'))
    localStorage.setItem('nexus.workspace', 'dx')
    window.location.hash = '#needed'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    await act(async () => {})
    expect(mapFollow().contact).toEqual({ call: 'VK2ABC', grid: 'QF56' })
    expect(mapFollow().selected?.call).toBe('K1ABC')
    expect(mapFollow().log).toBeNull()
  })

  it('in a contest on FT is the contest sequence’s station', async () => {
    const { APP_SNAPSHOT } = await import('./appCockpits.testkit')
    now.snap = { ...APP_SNAPSHOT, qso: null, fieldDay: { state: 'exchange', dxcall: 'VE3XYZ', running: false } }
    window.location.hash = '#needed'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    await waitFor(() => expect(mapFollow().contact?.call).toBe('VE3XYZ'))
  })

  it('with JTTY on the air is the call in JTTY’s strip, never the one left in PSK’s', async () => {
    const { APP_SNAPSHOT } = await import('./appCockpits.testkit')
    const keyboard = (keyboardMode: string) => ({ ...APP_SNAPSHOT, radio: { ...APP_SNAPSHOT.radio, operatingMode: 'keyboard', keyboardMode } })
    const typeIn = async (host: string, value: string) => {
      const box = await waitFor(() => {
        const e = document.querySelector(`${host} input.le-call`)
        if (!e) throw new Error(`no strip in ${host}`)
        return e
      }, { timeout: 15_000 })
      fireEvent.change(box, { target: { value } })
    }
    localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { needed: true, connect: true, psk: true, jtty: true } }))
    now.snap = keyboard('PSK31')
    window.location.hash = '#psk'
    render(<App />)
    await typeIn('.psk-host', 'G4OLD')
    await waitFor(() => expect(mapFollow().contact?.call).toBe('G4OLD'))
    now.snap = keyboard('JTTY')
    await act(async () => now.push(now.snap))
    expect(mapFollow().contact).toBeNull()
    await typeIn('.jtty-host', 'M0NEW')
    await waitFor(() => expect(mapFollow().contact?.call).toBe('M0NEW'))
  })

  it('is the call typed in the contest logger window, once it stands there', async () => {
    const { APP_SNAPSHOT } = await import('./appCockpits.testkit')
    const phone = { ...APP_SNAPSHOT, radio: { ...APP_SNAPSHOT.radio, operatingMode: 'phone' } }
    now.snap = phone
    window.location.hash = '#needed'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    expect(mapFollow().contact).toBeNull()
    await act(async () => now.push({ ...phone, contestEntry: { rev: 1, contact: 0, call: 'n0c', fields: {}, marks: null } }))
    expect(mapFollow().contact).toBeNull()
    await waitFor(() => expect(mapFollow().contact?.call).toBe('N0C'))
    await act(async () => now.push(phone))
    await waitFor(() => expect(mapFollow().contact).toBeNull())
  })
})
