// @vitest-environment jsdom
//
// The Logbook by your own call (#679): the My call filter lists every call the log was made under,
// each once with its contacts, and the export can hold one call's contacts between two dates. The
// engine filters and writes the file (tempo-core's `my_call_*` tests); this pins what the window
// offers, what it asks, and that the count on a button is the count the engine gave.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Logbook } from './Logbook'
import { openLogGroup } from './Logbook.testkit'
import * as api from '../api'
import type { LogQuestion } from '../features/logAnswers'
import { addedColumnText } from '../features/logColumns'
import type { LoggedQso } from '../types'

vi.setConfig({ testTimeout: 15_000 })

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
})

const engineLog = vi.hoisted(() => vi.fn())
const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, await engineLog())),
    getSettings: vi.fn(async () => settings.value),
    setLogbookFilters: vi.fn(async () => undefined),
    exportGeneralLog: vi.fn(async () => ({ text: '<eor>\n', saving: 0, held: 0 })),
    saveTextToDownloads: vi.fn(async (name: string) => `/tmp/${name}`),
    deleteQsoById: noop(), importAdif: noop(), editQsoById: vi.fn(async () => ({})),
    logOperators: vi.fn(async () => [] as string[]), exportLogForOperator: noop(),
    logActivations: vi.fn(async () => []), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    logQso: vi.fn(async () => ({})), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: noop(), markQslCardById: noop(),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
  }
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn((run: () => Promise<unknown>) => run()),
}))

const DAY = Date.UTC(2026, 8, 14) / 1000
/** One contact a day from 2026-09-14: [station call, operator]. */
const MADE: [string | null, string | null][] = [
  ['KD9TAW', null],
  ['KD9TAW/P', null],
  ['K9EVT', 'KD9TAW'],
  [null, 'kd9taw'],
  [null, null],
  ['K9EVT', null],
]
const logOf = (made: [string | null, string | null][]) =>
  made.map(([stationCallsign, operator], i) => ({
    id: `id-${i}`, call: `W1AA${'ABCDEF'[i]}`, grid: 'FN31', band: '20m', freqMhz: 14.074, mode: 'FT8',
    rstSent: '-10', rstRcvd: '-12', name: null, qth: null, comment: null, notes: null, country: 'United States',
    whenUnix: DAY + i * 86_400 + 3600, confirmed: false, awardConfirmed: false, stationCallsign, operator,
  }))

async function renderLog(made = MADE) {
  engineLog.mockResolvedValue(logOf(made))
  const utils = render(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />)
  await waitFor(() => expect(utils.container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
  return utils
}
const options = (label: string) => [...(screen.getByLabelText(label) as HTMLSelectElement).options].map((o) => o.textContent)
const choose = (label: string, text: string) => {
  const select = screen.getByLabelText(label) as HTMLSelectElement
  const option = [...select.options].find((o) => o.textContent === text)
  expect(option, `${label} offers ${text}`).toBeTruthy()
  fireEvent.change(select, { target: { value: option!.value } })
}
const lastFilter = () => {
  const pages = vi.mocked(api.askLog).mock.calls.map(([q]) => q).filter((q) => q.kind === 'page')
  const last = pages[pages.length - 1]
  return last?.kind === 'page' ? last.query.filter : undefined
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  settings.value = {}
  localStorage.clear()
})

describe('the My call filter', () => {
  it('lists every call in the log once with its contacts, and the ones that record none', async () => {
    await renderLog()
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await waitFor(() => expect(options('My call')).toEqual(['Any', 'K9EVT (2)', 'KD9TAW (2)', 'KD9TAW/P (1)', 'None recorded (1)']))
    choose('My call', 'KD9TAW/P (1)')
    await waitFor(() => expect(lastFilter()).toEqual({ myCall: { call: 'KD9TAW/P' } }))
    choose('My call', 'None recorded (1)')
    await waitFor(() => expect(lastFilter()).toEqual({ myCall: 'noneRecorded' }))
    fireEvent.click(screen.getByRole('button', { name: /My call None recorded/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy())
  })

  it('a log made under one call offers Any and that call', async () => {
    await renderLog([['KD9TAW', null], ['KD9TAW', null]])
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await waitFor(() => expect(options('My call')).toEqual(['Any', 'KD9TAW (2)']))
    expect(screen.queryByRole('columnheader', { name: /My call/ })).toBeNull()
  })

  it('a saved filter keeps the call, and still names it when the log has it no longer', async () => {
    settings.value = { logbookFilters: [{ name: 'Old call', filter: { myCall: { call: 'W9OLD' } } }] }
    await renderLog()
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    const saved = screen.getByLabelText('Saved filters') as HTMLSelectElement
    await waitFor(() => expect(saved.options).toHaveLength(2))
    fireEvent.change(saved, { target: { value: 'Old call' } })
    await waitFor(() => expect(lastFilter()).toEqual({ myCall: { call: 'W9OLD' } }))
    const pick = screen.getByLabelText('My call') as HTMLSelectElement
    await waitFor(() => expect(pick.selectedOptions[0].textContent).toBe('W9OLD (0)'))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Again' } })
    fireEvent.click(within(screen.getByRole('group', { name: 'Log filters' })).getByRole('button', { name: 'Save' }))
    expect(vi.mocked(api.setLogbookFilters).mock.lastCall?.[0][1]).toEqual({ name: 'Again', filter: { myCall: { call: 'W9OLD' } } })
  })
})

describe('the My call column', () => {
  it('shows the station call, else the operator, and never a guess', () => {
    const shown = (logOf(MADE) as unknown as LoggedQso[]).map((q) => addedColumnText(q, 'myCall'))
    expect(shown).toEqual(['KD9TAW', 'KD9TAW/P', 'K9EVT', 'KD9TAW', null, 'K9EVT'])
  })
})

describe('the export by your own call', () => {
  const button = (what: string) => screen.getByRole('button', { name: new RegExp(`^Export ${what}`) })
  const date = (which: 'from' | 'to', value: string) => fireEvent.change(screen.getByLabelText(which), { target: { value } })

  it('holds one call’s contacts between the dates, counted on the button and named in the file', async () => {
    await renderLog()
    await openLogGroup('Export')
    await waitFor(() => expect(options('made as')).toEqual(['Any', 'K9EVT (2)', 'KD9TAW (2)', 'KD9TAW/P (1)', 'None recorded (1)']))
    expect(button('ADIF').textContent, 'nothing narrows it').toBe('Export ADIF')
    choose('made as', 'K9EVT (2)')
    expect(button('ADIF').textContent).toBe('Export ADIF (2)')
    expect(button('CSV').textContent).toBe('Export CSV (2)')

    // The dates count too: of K9EVT's two contacts, the 16th's is in the range and the 19th's is not.
    date('from', '2026-09-14')
    date('to', '2026-09-17')
    await waitFor(() => expect(button('ADIF').textContent).toBe('Export ADIF (1)'))
    expect(options('made as')).toEqual(['Any', 'K9EVT (1)', 'KD9TAW (2)', 'KD9TAW/P (1)', 'None recorded (0)'])
    fireEvent.click(button('ADIF'))
    await waitFor(() => expect(api.saveTextToDownloads).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.exportGeneralLog).mock.lastCall).toEqual(['adif', '2026-09-14', '2026-09-17', false, { call: 'K9EVT' }])
    expect(vi.mocked(api.saveTextToDownloads).mock.lastCall?.[0]).toBe('nexus-log-K9EVT-from-2026-09-14-to-2026-09-17.adi')

    choose('made as', 'Any')
    expect(button('CSV').textContent, 'the dates alone').toBe('Export CSV (4)')
  })

  it('a portable call and no call each make a file name a computer takes', async () => {
    await renderLog()
    await openLogGroup('Export')
    await waitFor(() => expect(options('made as')).toHaveLength(5))
    date('from', '2026-09-01')
    await waitFor(() => expect(button('CSV').textContent).toBe('Export CSV (6)'))
    for (const [text, asked, name] of [
      ['KD9TAW/P (1)', { call: 'KD9TAW/P' }, 'nexus-log-KD9TAW-P-from-2026-09-01.csv'],
      ['None recorded (1)', 'noneRecorded', 'nexus-log-no-call-from-2026-09-01.csv'],
    ] as const) {
      vi.mocked(api.saveTextToDownloads).mockClear()
      vi.mocked(api.exportGeneralLog).mockResolvedValueOnce({ text: 'call\nW1AAA\n', saving: 0, held: 0 })
      choose('made as', text)
      fireEvent.click(button('CSV'))
      await waitFor(() => expect(api.saveTextToDownloads).toHaveBeenCalledTimes(1))
      expect(vi.mocked(api.exportGeneralLog).mock.lastCall).toEqual(['csv', '2026-09-01', '', false, asked])
      expect(vi.mocked(api.saveTextToDownloads).mock.lastCall?.[0]).toBe(name)
    }
  })
})
