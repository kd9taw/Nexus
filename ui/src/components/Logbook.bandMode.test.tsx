// @vitest-environment jsdom
//
// BAND AND MODE ARE LISTS IN THE LOGBOOK'S FORM (#765). They were two plain text boxes: a contact
// from a radio not connected to the PC had its band and mode typed out each time. They now offer the
// lists the log strip's "Log a contact from another radio" has, and still take a value that is in
// neither: a satellite's 13cm, a mode only another program logs.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, fireEvent, cleanup, within } from '@testing-library/react'
import { Logbook } from './Logbook'
import * as api from '../api'
import { t } from '../i18n'
import type { LogQuestion } from '../features/logAnswers'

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
    deleteQsoById: noop(), exportGeneralLog: noop(), importAdif: noop(),
    editQsoById: vi.fn(() => Promise.resolve({ kind: 'applied' })),
    logOperators: vi.fn(() => Promise.resolve([] as string[])), exportLogForOperator: noop(),
    logActivations: vi.fn(() => Promise.resolve([])), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    logQso: vi.fn(() => Promise.resolve({})), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: noop(), markQslCardById: noop(),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
  }
})

const RARE = {
  id: 'id-rare', call: 'VE3ABC', grid: 'FN03', band: '3cm', freqMhz: 10368.1, mode: 'LSB',
  rstSent: '59', rstRcvd: '59', name: null, qth: null, comment: null, notes: null,
  country: 'Canada', whenUnix: 1_790_000_000, confirmed: false, awardConfirmed: false,
  qslRcvd: null, qslSent: null, ota: null, upload: undefined,
}

async function openForm({ press = t('logbook.form.open'), band = '20m' } = {}) {
  engineLog.mockResolvedValue([RARE])
  const { container } = render(<Logbook defaultBand={band} defaultFreqMhz={14.074} defaultMode="FT8" />)
  await waitFor(() => expect(container.querySelector('button[aria-label="Edit VE3ABC"]')).not.toBeNull())
  fireEvent.click(within(container).getByRole('button', { name: press }))
  await waitFor(() => expect(container.querySelector('.logbook-form')).not.toBeNull())
  return container.querySelector('.logbook-form') as HTMLElement
}
const BAND = t('logbook.field.band.label')
const MODE = t('logbook.field.mode.label')
const box = (form: HTMLElement, label: string) => within(form).getByLabelText(label) as HTMLSelectElement
const values = (form: HTMLElement, label: string) => {
  const list = box(form, label)
  expect(list.tagName, `${label} offers no list`).toBe('SELECT')
  return [...list.options].map((o) => o.value)
}
/** Pick the list's last line, "Other…", and return the box it opens. */
const other = (form: HTMLElement, label: string) => {
  const list = box(form, label)
  expect(list.tagName, `${label} offers no list`).toBe('SELECT')
  fireEvent.change(list, { target: { value: list.options[list.options.length - 1].value } })
  const typed = within(form).getByLabelText(label) as unknown as HTMLInputElement
  expect(typed.tagName).toBe('INPUT')
  return typed
}
const press = (form: HTMLElement, name: RegExp) => fireEvent.click(within(form).getByRole('button', { name }))
const enterCall = (form: HTMLElement) =>
  fireEvent.change(within(form).getByLabelText(t('logbook.field.call.label')), { target: { value: 'K1ABC' } })

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  localStorage.clear()
})

describe('Band and Mode in Log QSO are lists', () => {
  it('offer every usual value, open on the radio’s own, and log what is picked', async () => {
    const form = await openForm()
    expect(values(form, BAND)).toEqual(expect.arrayContaining(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m', '70cm', '23cm']))
    expect(values(form, MODE)).toEqual(expect.arrayContaining(['SSB', 'FM', 'AM', 'CW', 'RTTY', 'PSK31', 'FT8', 'FT4']))
    expect([box(form, BAND).value, box(form, MODE).value]).toEqual(['20m', 'FT8'])
    enterCall(form)
    fireEvent.change(box(form, BAND), { target: { value: '80m' } })
    fireEvent.change(box(form, MODE), { target: { value: 'CW' } })
    press(form, /^Log$/)
    await waitFor(() => expect(api.logQso).toHaveBeenCalled())
    expect(vi.mocked(api.logQso).mock.calls[0][0]).toMatchObject({ call: 'K1ABC', band: '80m', mode: 'CW' })
  })

  it('take a value that is not listed, and show it from then on', async () => {
    const form = await openForm()
    enterCall(form)
    for (const [label, value] of [[BAND, '13cm'], [MODE, 'OLIVIA']]) {
      const typed = other(form, label)
      fireEvent.change(typed, { target: { value } })
      fireEvent.blur(typed)
      expect(box(form, label).value).toBe(value)
      expect(values(form, label)).toContain(value)
    }
    press(form, /^Log$/)
    await waitFor(() => expect(api.logQso).toHaveBeenCalled())
    expect(vi.mocked(api.logQso).mock.calls[0][0]).toMatchObject({ band: '13cm', mode: 'OLIVIA' })
  })

  it('Enter takes the typed value without logging the contact, and the keyboard stays on the list', async () => {
    const form = await openForm()
    enterCall(form)
    const typed = other(form, BAND)
    fireEvent.change(typed, { target: { value: '13cm' } })
    // The browser's own Enter in a text box logs the contact unless the key is taken.
    expect(fireEvent.keyDown(typed, { key: 'Enter' }), 'Enter was left to the form').toBe(false)
    expect(box(form, BAND).value).toBe('13cm')
    expect(document.activeElement).toBe(box(form, BAND))
    expect(api.logQso).not.toHaveBeenCalled()
  })

  it('Esc drops what was typed: the value before it stays, the form stays open, the keyboard is on the list', async () => {
    const form = await openForm()
    const typed = other(form, BAND)
    fireEvent.change(typed, { target: { value: '13c' } })
    fireEvent.keyDown(typed, { key: 'Escape' })
    expect(form.isConnected, 'Esc closed the form').toBe(true)
    expect(box(form, BAND).value).toBe('20m')
    expect(document.activeElement).toBe(box(form, BAND))
  })

  it('a contact on a band and mode of neither list keeps both when something else is corrected', async () => {
    const form = await openForm({ press: 'Edit VE3ABC' })
    expect(values(form, BAND)).toContain('3cm')
    expect([box(form, BAND).value, box(form, MODE).value]).toEqual(['3cm', 'LSB'])
    fireEvent.change(within(form).getByLabelText(t('logbook.field.name.label')), { target: { value: 'Ann' } })
    press(form, /save/i)
    await waitFor(() => expect(api.editQsoById).toHaveBeenCalled())
    expect(vi.mocked(api.editQsoById).mock.calls[0][1]).toMatchObject({ name: 'Ann', band: '3cm', mode: 'LSB' })
  })

  it('a frequency on no band reads as no band, not as the first of the list', async () => {
    const form = await openForm({ band: '' })
    const list = box(form, BAND)
    expect(values(form, BAND)).toContain('')
    expect([list.value, list.selectedOptions[0].textContent]).toEqual(['', '—'])
  })
})
