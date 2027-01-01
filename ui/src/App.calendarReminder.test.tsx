// @vitest-environment jsdom
//
// A PRESS ON A STARRED CONTEST'S LINE OPENS THE CALENDAR ON THAT CONTEST, from another screen. THE REAL App is mounted;
// only the backend and the waterfall canvas are stubbed. The contest is the second on the list, so a calendar that opened
// on its own first row would be told apart.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers } = await import('./appCockpits.testkit')
  const start = Math.floor(Date.now() / 1000)
  const contest = (id: string, name: string) => ({ id, name, short: id, sponsor: '', modes: ['CW'], bands: [], url: 'https://example.org/', logged: false, needsBuild: null, exchange: '', quote: 'q', read: '2026-12-31' })
  return {
    ...auto,
    ...appApiAnswers(),
    contestCalendarBetween: vi.fn(async () => ({
      contests: [contest('first', 'The First Contest'), contest('dx', 'The DX Contest')],
      runs: [
        { id: 'first', startUnix: start + 600, endUnix: start + 86_400, published: false },
        { id: 'dx', startUnix: start + 1800, endUnix: start + 86_400, published: false },
      ],
    })),
  }
})
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))

import App from './App'
import { pastTheSwitch } from './components/ConnectView.testkit'
import { starContest } from './features/calendar'

vi.setConfig({ testTimeout: 30_000 })

const onShow = () => document.querySelector('.shell-sections > .shell-section[aria-current="page"]')?.getAttribute('data-section')
const line = () => document.querySelector<HTMLButtonElement>('.evcal-chip-open')

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  pastTheSwitch()
  const on = ['logbook', 'pota', 'calendar']
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: Object.fromEntries(on.map((f) => [f, true])) }))
  window.location.hash = ''
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

it('the line in the bar opens Events ▸ Calendar on its contest', async () => {
  starContest('dx', true)
  render(<App />)
  await waitFor(() => expect(line()).toBeTruthy(), { timeout: 20_000 })
  fireEvent.click(document.querySelector('.shell-areas > .shell-area[data-area="operate"]')!)
  await waitFor(() => expect(onShow()).toBe('operate'))
  await act(async () => void fireEvent.click(line()!))
  await waitFor(() => expect(onShow()).toBe('calendar'))
  expect(document.querySelector('.evcal-head h2')!.textContent).toBe('The DX Contest')
})
