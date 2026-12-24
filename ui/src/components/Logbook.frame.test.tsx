// @vitest-environment jsdom
//
// THE LOGBOOK'S FRAME (redesign): the docked contact card, the table's useful width, the day bands, the
// summary line. The card docks where the window holds the table at its useful width AND the card, and
// reads the contact the keyboard or a click is on; a narrower window has no card. In time order the
// first contact of each UTC day carries the day.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, cleanup, fireEvent, screen, act } from '@testing-library/react'
import { Logbook } from './Logbook'
import { setStatus } from '../status'
import type { LogQuestion } from '../features/logAnswers'
import { logTableUsefulPx, DEFAULT_LOG_COLUMNS, renderedColumns } from '../features/logColumns'

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
})

/** The log the engine holds: `askLog` answers from it as the engine does (features/logAnswers.testkit). */
const engineLog = vi.hoisted(() => vi.fn())
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, await engineLog())),
    deleteQsoById: noop(), exportGeneralLog: noop(), importAdif: noop(), editQsoById: noop(),
    logOperators: vi.fn(() => Promise.resolve([] as string[])), exportLogForOperator: noop(),
    logActivations: vi.fn(() => Promise.resolve([])), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    logQso: noop(), purgeLog: noop(), qrzLookup: noop(), markQslSentById: noop(), markQslCardById: noop(),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
    parkStateReview: vi.fn(async () => []), applyParkStates: noop(),
  }
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn((run: () => Promise<unknown>) => run()),
}))

function contact(call: string, when: number, over: Record<string, unknown> = {}) {
  return {
    id: `id-${call}`, call, grid: 'FN31', band: '20m', freqMhz: 14.285, mode: 'SSB',
    rstSent: '59', rstRcvd: '59', name: null, qth: null, comment: null, notes: null,
    country: 'United States', state: null, whenUnix: when,
    confirmed: false, awardConfirmed: false, qslRcvd: null, qslSent: null, ota: null, upload: undefined,
    ...over,
  }
}
const DAY = 86_400
const D0 = 1_790_035_200 // 2026-09-22 00:00 UTC
const LOG = [
  contact('K1AAA', D0 + DAY + 600),
  contact('K1BBB', D0 + DAY + 300),
  contact('K1CCC', D0 + 7200),
  contact('K1DDD', D0 + 3600),
]

/** The window as useViewport publishes it: its size class and its width in the app's own px. */
function windowOf(cls: string, width: number) {
  document.documentElement.setAttribute('data-viewport', cls)
  document.documentElement.style.setProperty('--vw-eff', String(width))
  document.documentElement.style.setProperty('--vh-eff', '1000')
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  document.documentElement.removeAttribute('data-viewport')
  document.documentElement.style.removeProperty('--vw-eff')
  document.documentElement.style.removeProperty('--vh-eff')
})

const rows = () => [...document.querySelectorAll<HTMLElement>('.logbook-row:not(.head):not(.placeholder)')]
const rowOf = (call: string) => rows().find((r) => r.textContent?.includes(call))!

async function open() {
  engineLog.mockResolvedValue(LOG)
  render(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />)
  await waitFor(() => expect(rows().length).toBe(4))
}

describe('the docked contact card', () => {
  const useful = logTableUsefulPx(renderedColumns(DEFAULT_LOG_COLUMNS, false), DEFAULT_LOG_COLUMNS)

  it('docks where the window holds the table at its useful width and the card, and reads the focused contact', async () => {
    windowOf('lg', useful + 400)
    await open()
    const dock = screen.getByRole('complementary', { name: 'Contact' })
    expect(dock.querySelector('button'), 'nothing picked: no control').toBeNull()
    act(() => rowOf('K1CCC').focus())
    expect(dock.textContent).toContain('K1CCC')
    fireEvent.click(screen.getByRole('button', { name: 'Open card' }))
    await waitFor(() => expect(document.querySelector('.contact-card')).not.toBeNull())
  })

  it('stays away where the card would take a reading width from the table', async () => {
    windowOf('lg', useful + 100)
    await open()
    expect(screen.queryByRole('complementary', { name: 'Contact' })).toBeNull()
  })

  it('stays away on a narrow window', async () => {
    windowOf('sm', 4000)
    await open()
    expect(screen.queryByRole('complementary', { name: 'Contact' })).toBeNull()
  })

  it('holds the table to its useful width, the one it is given', async () => {
    windowOf('lg', useful + 400)
    await open()
    const table = document.querySelector<HTMLElement>('.logbook-table')!
    expect(table.style.getPropertyValue('--log-useful-w')).toBe(`${useful}px`)
    expect(document.querySelector('.log-body')!.classList.contains('docked')).toBe(true)
  })
})

describe('the docked card at each Text size', () => {
  // The card's least width is 18rem in the sheet (`--log-dock-min`), and a rem follows Text size: the
  // dock decision must ask for the same width, or a larger text docks a card the window cannot hold
  // beside the table at its useful width (the card's min-width then squeezes the table).
  const useful = logTableUsefulPx(renderedColumns(DEFAULT_LOG_COLUMNS, false), DEFAULT_LOG_COLUMNS)
  const EDGES = 56
  let sheet: HTMLStyleElement | null = null
  /** Text size as the app applies it: the attribute on <html>, and the root's font size it gives. */
  function textSize(size: 'normal' | 'larger') {
    sheet?.remove()
    sheet = document.createElement('style')
    sheet.textContent = `html { font-size: ${size === 'larger' ? 20 : 16}px; }`
    document.head.appendChild(sheet)
    document.documentElement.setAttribute('data-text-size', size)
  }
  afterEach(() => {
    sheet?.remove()
    sheet = null
    document.documentElement.removeAttribute('data-text-size')
  })
  const docked = () => document.querySelector('.log-body')!.classList.contains('docked')

  it('gives the sheet its least width in rem, the number the decision reads', async () => {
    windowOf('lg', useful + 400)
    await open()
    expect(document.querySelector<HTMLElement>('.log-body')!.style.getPropertyValue('--log-dock-min')).toBe('18rem')
  })

  it('at Normal docks from the table, 18 × 16 px and the edges, and not a px short of it', async () => {
    textSize('normal')
    windowOf('lg', useful + 288 + EDGES)
    await open()
    expect(docked()).toBe(true)
    cleanup()
    windowOf('lg', useful + 288 + EDGES - 1)
    await open()
    expect(docked()).toBe(false)
  })

  it('at Larger asks for 18 × 20 px: no card where only the Normal card fits, a card where the larger one does', async () => {
    textSize('larger')
    windowOf('lg', useful + 288 + EDGES)
    await open()
    expect(docked(), 'the 360 px card would squeeze the table').toBe(false)
    cleanup()
    windowOf('lg', useful + 360 + EDGES - 1)
    await open()
    expect(docked()).toBe(false)
    cleanup()
    windowOf('lg', useful + 360 + EDGES)
    await open()
    expect(docked()).toBe(true)
  })

  it('follows a Text size change made while the Logbook is open', async () => {
    textSize('normal')
    windowOf('lg', useful + 300 + EDGES)
    await open()
    expect(docked()).toBe(true)
    act(() => textSize('larger'))
    await waitFor(() => expect(docked()).toBe(false))
    act(() => textSize('normal'))
    await waitFor(() => expect(docked()).toBe(true))
  })
})

describe('the toolbar trays in the Tab order', () => {
  /** What Tab walks, in document order: every enabled control a key can reach (the hidden file inputs not). */
  const tabbables = () =>
    [...document.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')].filter(
      (el) =>
        !(el as HTMLButtonElement).disabled &&
        el.tabIndex >= 0 &&
        el.style.display !== 'none' &&
        !el.closest('[hidden], [inert]'),
    )

  it.each(['Import', 'Export', 'Sync', 'Tools'])(
    "%s's tray comes right after its button, and Tab goes on along the toolbar after it",
    async (name) => {
      await open()
      const button = screen.getByRole('button', { name })
      const closed = tabbables()
      const after = closed[closed.indexOf(button) + 1]
      fireEvent.click(button)
      const tray = screen.getByRole('group', { name })
      const inTray = [...tray.querySelectorAll<HTMLElement>('*')].filter((el) => tabbables().includes(el))
      expect(inTray.length, 'the tray holds controls').toBeGreaterThan(0)
      const walk = tabbables()
      const at = walk.indexOf(button)
      expect(walk.slice(at + 1, at + 1 + inTray.length), 'Tab from the button walks the tray first').toEqual(inTray)
      expect(walk[at + 1 + inTray.length], 'then on to what followed the button').toBe(after)
      // Esc in the tray closes it and gives the keyboard back to its button.
      act(() => inTray[0].focus())
      fireEvent.keyDown(inTray[0], { key: 'Escape' })
      expect(screen.queryByRole('group', { name })).toBeNull()
      expect(document.activeElement).toBe(button)
    },
  )
})

describe('the day bands', () => {
  it('mark the first contact of each UTC day in time order, and nothing in another order', async () => {
    await open()
    const days = () => rows().map((r) => r.dataset.day ?? null)
    expect(days()).toEqual(['2026-09-23', null, '2026-09-22', null])
    fireEvent.click(screen.getByRole('columnheader', { name: 'Call' }))
    await waitFor(() => expect(rows()[0].textContent).toContain('K1AAA'))
    await waitFor(() => expect(days()).toEqual([null, null, null, null]))
  })
})

describe('changes the log has not taken', () => {
  it('⛔ the summary line says so in plain words for as long as one waits, with the reason on hover', async () => {
    engineLog.mockResolvedValue(LOG)
    render(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />)
    await screen.findByText('ADIF contacts')
    act(() =>
      setStatus('logSave', { tier: 'critical', message: 'LOG NOT SAVED', brief: 'LOG NOT SAVED: leave Nexus open', detail: 'the reason' }),
    )
    const sign = screen.getByText(/LOG NOT SAVED: leave Nexus open/)
    expect(sign.closest('.log-summary')).not.toBeNull()
    expect(sign.getAttribute('title')).toBe('the reason')
    expect(screen.queryByText('ADIF contacts'), 'in the place of the plain words').toBeNull()
    // Contacts kept for another log come after it, and stay.
    act(() => setStatus('logWaits', { tier: 'warning', message: 'CONTACTS WAIT', line: 'CONTACTS WAIT: here (1)', detail: 'for which' }))
    expect(screen.queryByText('CONTACTS WAIT: here (1)')).toBeNull()
    act(() => setStatus('logSave', null))
    expect(screen.getByText('CONTACTS WAIT: here (1)').getAttribute('title')).toBe('for which')
    act(() => setStatus('logWaits', null))
    expect(screen.getByText('ADIF contacts')).toBeTruthy()
  })
})
