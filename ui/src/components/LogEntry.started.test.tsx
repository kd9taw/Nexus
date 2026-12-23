// @vitest-environment jsdom
//
// A CONTACT THAT IS STARTED AND NOT LOGGED SAYS SO (#737): Start pressed, the button is a filled mark
// reading "Started 14:33" until the contact is logged or cleared, and it is still that after a trip to
// another screen, which unmounts the strip. The ring plays on the press and at no other time.
// Where else the contact is marked: the Form key (radioScreen.started.test.tsx) and the tabs
// (shell/ShellNav.waiting.test.tsx).
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { LogEntry } from './LogEntry'
import { logQso } from '../api'
import type { AppSnapshot } from '../types'
import { readLogDraft } from '../features/logDraft'
import { TOKENS, css, loadSheets } from '../cssCascade.testkit'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return { ...auto, searchParks: vi.fn(async () => []), logQso: vi.fn(async (rec: unknown) => rec), askLog: vi.fn(() => new Promise(() => {})) }
})

const T0 = 1_790_000_000 // 2026-09-21 14:13:20 UTC
const START = T0 + 1200 // 14:33
const mockedLog = vi.mocked(logQso)
const now = vi.spyOn(Date, 'now')
const snapAt = (tick = 1, band = '20m') =>
  ({ mycall: 'KD9TAW', mygrid: 'EN52', radio: { band, dialMhz: band === '20m' ? 14.25 : 7.2 }, hunt: null, bandChangeTick: tick }) as unknown as AppSnapshot
const strip = (props: Partial<ComponentProps<typeof LogEntry>> = {}) => (
  <LogEntry snap={snapAt()} mode="SSB" defaultRst="59" exchange="terrestrial" draft="phone" startButton clearCallOnBandChange {...props} />
)
const call = () => document.querySelector<HTMLInputElement>('input.le-call')!
const startBtn = () => document.querySelector<HTMLButtonElement>('.le-start')!
const shown = () => startBtn().querySelector('.le-start-label > :not([data-off])')!.textContent
const marked = () => startBtn().hasAttribute('data-started')
const ringing = () => startBtn().hasAttribute('data-ring')
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
/** K1ABC typed at 14:13 and started at 14:33. */
function started() {
  now.mockReturnValue(T0 * 1000)
  fireEvent.change(call(), { target: { value: 'K1ABC' } })
  now.mockReturnValue(START * 1000)
  fireEvent.click(startBtn())
}

beforeAll(() => {
  loadSheets(['styles.css'])
  // The accent is each theme's own, which the kit's token table does not hold: named, to be read back.
  TOKENS.set('--accent', 'ACCENT')
  TOKENS.set('--accent-ink', 'ACCENT INK')
})
beforeEach(() => {
  mockedLog.mockClear()
  now.mockReturnValue(T0 * 1000)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Start pressed: a filled mark until the contact is logged or cleared', () => {
  it('reads "Started 14:33" in the theme’s accent, and is plain before the press', () => {
    render(strip())
    expect(marked(), 'an empty line is marked').toBe(false)
    fireEvent.change(call(), { target: { value: 'K1ABC' } })
    expect(marked(), 'a contact nobody started is marked').toBe(false)
    expect(shown()).toBe('Start')
    started()
    expect(shown()).toBe('Started 14:33')
    expect(startBtn().getAttribute('aria-label')).toBe('Started 14:33')
    expect(marked()).toBe(true)
    expect(css(startBtn(), 'background-color')).toBe('ACCENT')
    expect(css(startBtn(), 'color')).toBe('ACCENT INK')
  })

  it('Log takes it away, and wrote the start', async () => {
    render(strip())
    started()
    expect(marked()).toBe(true)
    now.mockReturnValue((START + 900) * 1000)
    fireEvent.click(screen.getByRole('button', { name: 'Log' }))
    await settle()
    expect(mockedLog.mock.calls[0][0].whenUnix).toBe(START)
    expect(marked()).toBe(false)
    expect(shown()).toBe('Start')
  })

  it('Clear takes it away', () => {
    render(strip())
    started()
    expect(marked()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(marked()).toBe(false)
    expect(shown()).toBe('Start')
  })

  it('the mark changes no width: both labels keep the one weight and share one cell', () => {
    render(strip())
    const before = css(startBtn(), 'font-weight')
    started()
    expect(css(startBtn(), 'font-weight')).toBe(before)
    expect([...startBtn().querySelectorAll('.le-start-label > *')].map((l) => l.textContent)).toEqual(['Start', 'Started 14:33'])
  })
})

describe('the sign survives a screen change', () => {
  it('back on the screen the button still reads "Started 14:33", with no new ring, and Log writes that start', async () => {
    const view = render(strip())
    started()
    view.unmount()
    now.mockReturnValue((START + 600) * 1000)
    render(strip())
    expect(call().value).toBe('K1ABC')
    expect(shown()).toBe('Started 14:33')
    expect(marked()).toBe(true)
    expect(ringing(), 'the ring played on the way back').toBe(false)
    now.mockReturnValue((START + 900) * 1000)
    fireEvent.click(screen.getByRole('button', { name: 'Log' }))
    await settle()
    expect(mockedLog.mock.calls[0][0].whenUnix).toBe(START)
    expect(mockedLog.mock.calls[0][0].timeOffUnix).toBe(START + 900)
  })

  it('a contact never started comes back with a plain Start', () => {
    const view = render(strip())
    fireEvent.change(call(), { target: { value: 'K1ABC' } })
    view.unmount()
    render(strip())
    expect(call().value).toBe('K1ABC')
    expect(shown()).toBe('Start')
    expect(marked()).toBe(false)
  })

  it('a decoder’s call the operator pressed Start on is the operator’s contact: it is kept, and still started', () => {
    const cw = { draft: 'cw', mode: 'CW', defaultRst: '599' }
    const view = render(strip({ ...cw, cwLive: { call: 'K1ABC', rst: null, name: null, confirmed: false } }))
    now.mockReturnValue(START * 1000)
    fireEvent.click(startBtn())
    view.unmount()
    render(strip(cw))
    expect(call().value).toBe('K1ABC')
    expect(shown()).toBe('Started 14:33')
  })
})

describe('the ring plays on the press only', () => {
  it('it is over in under a second and a render does not play it again; a second press does', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const view = render(strip())
    started()
    expect(ringing()).toBe(true)
    expect(css(startBtn(), 'animation')).toMatch(/le-start-ring 0\.7s/)
    act(() => void vi.advanceTimersByTime(1000))
    expect(ringing()).toBe(false)
    expect(css(startBtn(), 'animation') ?? 'none', 'the steady mark is animated').toBe('none')
    view.rerender(strip({ snap: snapAt() }))
    expect(ringing()).toBe(false)
    fireEvent.click(startBtn())
    expect(ringing()).toBe(true)
  })
})

describe('a contact a band change set aside', () => {
  it('is not kept as the contact in the line; Restore brings its Start back with it', async () => {
    const view = render(strip())
    started()
    await act(() => new Promise((r) => setTimeout(r, 750))) // the press's own ring is over
    view.rerender(strip({ snap: snapAt(2, '40m') }))
    await settle()
    expect(call().value).toBe('')
    expect(marked()).toBe(false)
    expect(readLogDraft('phone')?.call, 'the line kept is the empty one').toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
    await settle()
    expect(call().value).toBe('K1ABC')
    expect(shown()).toBe('Started 14:33')
    expect(ringing()).toBe(false)
  })
})
