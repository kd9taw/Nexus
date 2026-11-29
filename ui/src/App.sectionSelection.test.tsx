// @vitest-environment jsdom
//
// THE SELECTED BOX'S ✕ ON A SECTION BOARD (Needed, Spots, POTA/SOTA, Satellites): the box reads the window's
// selection (the engine's active peer), so its ✕ must clear that selection — select_peer(null), the same round trip
// the cockpits' deselect makes. Before, App dropped the null and the ✕ did nothing.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, waitFor, fireEvent } from '@testing-library/react'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  // The window's selection is the engine's active peer, K1ABC; a command that answers a snapshot answers this one.
  const snap = { ...APP_SNAPSHOT, activePeer: 'K1ABC' }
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

import * as api from './api'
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

describe('the Selected box on a section board', () => {
  it('its ✕ clears the window’s selection (select_peer with null)', async () => {
    localStorage.setItem('nexus.workspace', 'dx')
    window.location.hash = '#needed'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    await act(async () => {})
    const close = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('.section-board .connect-sel .cs-close')
      expect(b, 'the Selected box with K1ABC did not stand on the Needed board').not.toBeNull()
      return b!
    })
    vi.mocked(api.selectPeer).mockClear()
    await act(async () => {
      fireEvent.click(close)
    })
    expect(api.selectPeer).toHaveBeenCalledWith(null)
  })
})
