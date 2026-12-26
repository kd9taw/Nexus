// @vitest-environment jsdom
//
// THE MAIN WINDOW TELLS THE MAPS who is being worked and who is selected (features/mapStation): the FT contact with
// its grid, the engine's active peer, and nothing left over from the last run.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  const snap = { ...APP_SNAPSHOT, activePeer: 'K1ABC', qso: { state: 'report', dxcall: 'VK2ABC', dxgrid: 'QF56' } }
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const answers = appApiAnswers()
  for (const k of ['getSnapshot', 'setOperatingMode', 'setArea', 'selectPeer', 'workSpot', 'setHuntTarget']) answers[k] = vi.fn(async () => snap)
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
})
