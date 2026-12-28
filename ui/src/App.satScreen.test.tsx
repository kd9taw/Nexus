// @vitest-environment jsdom
//
// #725: THE SATELLITES SCREEN TELLS THE STATION A BIRD IS WORKED BY HAND THERE. That screen enters
// no section, so the one in force on it is the last one entered (FT8's Digital, often), and a held
// bird's sideband went out DATA-USB, deaf to the microphone. In the real App, by the operator's
// own clicks: entering the Satellites screen says so (`sat_screen_shown`), at launch too; a glance
// at another screen does not.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { pressNav } from './shell/nav.testkit'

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
import { APP_SNAPSHOT } from './appCockpits.testkit'
import defaultSettings from './components/__fixtures__/defaultSettings.json'

vi.setConfig({ testTimeout: 30_000 })

const SECTIONS_ON = { phone: true, sats: true, connect: true }

async function mountOn(view: string): Promise<void> {
  localStorage.setItem('nexus.workspace', 'dx')
  window.location.hash = `#${view}`
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  await act(async () => {})
}

async function navTo(label: string): Promise<void> {
  pressNav(label)
  await act(async () => {})
}

const shown = () => vi.mocked(api.satScreenShown).mock.calls.length

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: SECTIONS_ON }))
  localStorage.setItem('nexus.connect.autopop', 'off')
  localStorage.setItem('nexus.needed.autopop', 'off')
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 1080, configurable: true })
  vi.mocked(api.getSettings).mockImplementation(
    async () => ({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52' }) as never,
  )
  for (const verb of [api.setTier, api.setFrequency]) {
    vi.mocked(verb).mockResolvedValue(APP_SNAPSHOT as never)
  }
  vi.mocked(api.satScreenShown).mockReset()
  vi.mocked(api.satScreenShown).mockResolvedValue(undefined)
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
})

describe('the Satellites screen', () => {
  it('says so when the operator opens it from FT8, and nothing else does', async () => {
    await mountOn('operate')
    expect(shown(), 'FT8 is not the Satellites screen').toBe(0)
    await navTo('Satellites')
    await waitFor(() => expect(shown()).toBe(1))
    await navTo('Conditions')
    await navTo('Phone')
    expect(shown(), 'a glance and a section are not the Satellites screen').toBe(1)
  })

  it('says so when the app opens on it', async () => {
    await mountOn('sats')
    await waitFor(() => expect(shown()).toBe(1))
  })

  // A restart releases the satellite; the log forms stay on its mode, which this window kept.
  it('hands back the log mode it kept as the app opens on it, and only then', async () => {
    localStorage.setItem('nexus.satLogMode', 'ssb')
    await mountOn('sats')
    await waitFor(() => expect(vi.mocked(api.satScreenShown).mock.calls).toEqual([['ssb']]))
    await navTo('Conditions')
    await navTo('Satellites')
    await waitFor(() => expect(vi.mocked(api.satScreenShown).mock.calls).toEqual([['ssb'], [null]]))
  })

  it('keeps the station’s word for the next start, the empty one too', async () => {
    localStorage.setItem('nexus.satLogMode', 'fm')
    const at = (heldLogMode: string) => ({ ...APP_SNAPSHOT, radio: { ...APP_SNAPSHOT.radio, heldLogMode } })
    let push: (s: unknown) => void = () => {}
    vi.mocked(api.subscribeSnapshot).mockImplementationOnce(((cb: (s: unknown) => void) => {
      push = cb
      cb(at('ssb'))
      return () => {}
    }) as never)
    await mountOn('sats')
    await waitFor(() => expect(localStorage.getItem('nexus.satLogMode')).toBe('ssb'))
    await act(async () => push(at('')))
    expect(localStorage.getItem('nexus.satLogMode')).toBe('')
  })
})
