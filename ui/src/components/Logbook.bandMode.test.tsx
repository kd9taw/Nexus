// @vitest-environment jsdom
//
// BAND AND MODE ARE LISTS IN THE LOGBOOK'S FORM (#765). They were two plain text boxes: a contact
// from a radio not connected to the PC had its band and mode typed out each time. They now offer the
// lists the log strip's "Log a contact from another radio" has, and still take a value that is in
// neither: a satellite's 13cm, a mode only another program logs.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, fireEvent, cleanup, within, act } from '@testing-library/react'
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

async function openForm({ press = t('logbook.form.open'), band = '20m', stored = {} } = {}) {
  engineLog.mockResolvedValue([{ ...RARE, ...stored }])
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
    expect(values(form, BAND)).toEqual(expect.arrayContaining(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '4m', '2m', '70cm', '23cm']))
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

const FREQ = t('logbook.field.freq.label')
const freq = (form: HTMLElement) => within(form).getByLabelText(FREQ) as HTMLInputElement
const typeFreq = (form: HTMLElement, value: string) => fireEvent.change(freq(form), { target: { value } })
const pickBand = (form: HTMLElement, value: string) => fireEvent.change(box(form, BAND), { target: { value } })
const misfit = (form: HTMLElement) => form.querySelector('.le-ov-warn')?.textContent ?? null
const outside = (f: string, band: string) => t('logEntry.override.offBand', { freq: f, band })
const loggedAs = async (form: HTMLElement) => {
  enterCall(form)
  press(form, /^Log$/)
  await waitFor(() => expect(api.logQso).toHaveBeenCalled())
  const { band, freqMhz } = vi.mocked(api.logQso).mock.calls[0][0]
  return [band, freqMhz]
}

// The radio's frequency stands in the box, so a contact from another radio went in the log as 80m beside
// 14.074 MHz: a pair nobody typed. 0 is the log's "no frequency": the ADIF then carries the band alone.
describe('a band and a frequency that do not fit', () => {
  it('a band picked over the radio’s frequency empties it, and the contact is logged on the band alone', async () => {
    const form = await openForm()
    pickBand(form, '80m')
    expect([box(form, BAND).value, freq(form).value, misfit(form)]).toEqual(['80m', '', null])
    expect(await loggedAs(form)).toEqual(['80m', 0])
  })

  it('a band that holds the radio’s frequency leaves it, however it is spelled', async () => {
    const form = await openForm({ band: '' })
    const typed = other(form, BAND)
    fireEvent.change(typed, { target: { value: '20M' } })
    fireEvent.blur(typed)
    expect(freq(form).value).toBe('14.0740')
    pickBand(form, '20m')
    expect(await loggedAs(form)).toEqual(['20m', 14.074])
  })

  it('a typed frequency is never changed by a band, nor the band picked: both are logged, and the form says so', async () => {
    const form = await openForm()
    typeFreq(form, '3.65')
    pickBand(form, '80m')
    expect([freq(form).value, misfit(form)]).toEqual(['3.65', null])
    pickBand(form, '40m')
    expect([freq(form).value, misfit(form)]).toEqual(['3.65', outside('3.65', '40m')])
    expect(await loggedAs(form)).toEqual(['40m', 3.65])
  })

  it('a frequency typed for another band than the one standing changes no band, and the form says so', async () => {
    const form = await openForm()
    expect(misfit(form)).toBeNull()
    typeFreq(form, '3.65')
    expect([box(form, BAND).value, misfit(form)]).toEqual(['20m', outside('3.65', '20m')])
    expect(await loggedAs(form)).toEqual(['20m', 3.65])
  })

  it.each([
    ['a contact on two bands holds its uplink in the box', { freqMhz: 2400.0417, freqRxMhz: 10489.5417 }, null],
    ['a band no table names', { band: '6mm', freqMhz: 47088 }, null],
    ['a contact with no frequency', { band: '40m', freqMhz: 0 }, null],
    ['CONTROL: a contact that does not fit', { band: '40m', freqMhz: 14.074 }, outside('14.0740', '40m')],
  ])('on a contact opened to be corrected: %s', async (_which, stored, line) => {
    const form = await openForm({ press: 'Edit VE3ABC', stored })
    expect(misfit(form)).toBe(line)
  })
})

// Band and frequency stay in the form for a run of contacts typed in from paper. A frequency typed for one of them is
// the next one's only while its band is.
describe('the next contact after a typed frequency', () => {
  const openAgain = async () => {
    await waitFor(() => expect(document.querySelector('.logbook-form')).toBeNull())
    fireEvent.click(within(document.body).getByRole('button', { name: t('logbook.form.open') }))
    await waitFor(() => expect(document.querySelector('.logbook-form')).not.toBeNull())
    return document.querySelector('.logbook-form') as HTMLElement
  }
  const logOn80 = async () => {
    const form = await openForm()
    pickBand(form, '80m')
    typeFreq(form, '3.65')
    expect(await loggedAs(form)).toEqual(['80m', 3.65])
    vi.mocked(api.logQso).mockClear()
    return openAgain()
  }

  it('on another band does not take it', async () => {
    const form = await logOn80()
    pickBand(form, '40m')
    expect([freq(form).value, misfit(form)]).toEqual(['', null])
    expect(await loggedAs(form)).toEqual(['40m', 0])
  })

  it('on the same band keeps it', async () => {
    const form = await logOn80()
    expect([box(form, BAND).value, freq(form).value]).toEqual(['80m', '3.65'])
    expect(await loggedAs(form)).toEqual(['80m', 3.65])
  })

  it('after a Log that failed, the contact still in the form keeps it', async () => {
    const form = await openForm()
    pickBand(form, '80m')
    typeFreq(form, '3.65')
    vi.mocked(api.logQso).mockRejectedValueOnce(new Error('disk full'))
    expect(await loggedAs(form)).toEqual(['80m', 3.65])
    await act(() => new Promise((r) => setTimeout(r))) // the failure has been answered
    pickBand(form, '40m')
    expect([form.isConnected, freq(form).value]).toEqual([true, '3.65'])
  })

  it('a band picked for a new contact stays without a frequency while another contact is corrected', async () => {
    let form = await openForm()
    pickBand(form, '80m')
    press(form, new RegExp(`^${t('logbook.form.cancel')}$`))
    fireEvent.click(within(document.body).getByRole('button', { name: 'Edit VE3ABC' }))
    await waitFor(() => expect(document.querySelector('.logbook-form')).not.toBeNull())
    form = document.querySelector('.logbook-form') as HTMLElement
    expect(box(form, BAND).value, 'fixture: the other contact').toBe('3cm')
    press(form, /save/i)
    form = await openAgain()
    expect([box(form, BAND).value, freq(form).value]).toEqual(['80m', ''])
  })
})

// The box shows a frequency to 100 Hz, and Save sent what the box showed.
describe('a box left as it opened saves the contact’s own value', () => {
  const OWN = {
    freqMhz: 14.076512, band: '20m', mode: 'usb', call: 've3abc', grid: 'fn03 ', state: 'on', name: ' Ann', qth: 'York ',
    comment: 'a\nb ', notes: 'two lines\n', rstSent: '59 ', rstRcvd: ' 57', myGrid: 'dn70kb', myRig: 'rig ',
    txPower: 5, whenUnix: 1_790_000_007, timeOffUnix: 1_789_990_000,
  }
  const saved = async (form: HTMLElement) => {
    press(form, /save/i)
    await waitFor(() => expect(api.editQsoById).toHaveBeenCalled())
    return vi.mocked(api.editQsoById).mock.calls[0][1]
  }
  const EDIT = 'Edit ve3abc'

  it('every one, saved untouched', async () => {
    expect(await saved(await openForm({ press: EDIT, stored: OWN }))).toMatchObject(OWN)
  })

  it('the frequency, when something else is corrected', async () => {
    const form = await openForm({ press: EDIT, stored: OWN })
    fireEvent.change(within(form).getByLabelText(t('logbook.field.name.label')), { target: { value: 'Bob ' } })
    expect(await saved(form)).toMatchObject({ ...OWN, name: 'Bob' })
  })

  it('CONTROL: a frequency typed is saved as typed', async () => {
    const form = await openForm({ press: EDIT, stored: OWN })
    typeFreq(form, '14.0772')
    expect(await saved(form)).toMatchObject({ ...OWN, freqMhz: 14.0772 })
  })

  it('the contact’s new frequency, where it was changed elsewhere while the form was open', async () => {
    const form = await openForm({ press: EDIT, stored: OWN })
    const current = { row: { ...RARE, ...OWN, band: '40m', freqMhz: 7.012345 }, editKey: 'k2' }
    vi.mocked(api.editQsoById).mockResolvedValueOnce({ kind: 'changed', current } as never)
    press(form, /save/i)
    await waitFor(() => expect(freq(form).value).toBe('7.0123'))
    press(form, /save/i)
    await waitFor(() => expect(api.editQsoById).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.editQsoById).mock.calls[1][1]).toMatchObject({ band: '40m', freqMhz: 7.012345 })
  })

  it('CONTROL: an end time follows a contact moved to another day', async () => {
    const stored = { ...OWN, timeOffUnix: OWN.whenUnix + 60 }
    const form = await openForm({ press: EDIT, stored })
    const date = within(form).getByLabelText(t('logbook.field.date.label')) as HTMLInputElement
    const next = new Date((OWN.whenUnix + 86_400) * 1000).toISOString().slice(0, 10)
    fireEvent.change(date, { target: { value: next } })
    expect(await saved(form)).toMatchObject({ whenUnix: OWN.whenUnix + 86_400, timeOffUnix: OWN.whenUnix + 86_460 })
  })
})

// A number box without a step takes whole numbers only, and one with a step nothing finer: the browser then
// refuses to send the form. Nexus itself logs a power below 10 W in tenths.
describe('a power and a frequency are taken to the last digit', () => {
  const POWER = t('logbook.field.txPower.label')
  const power = (form: HTMLElement) => within(form).getByLabelText(POWER) as HTMLInputElement

  it('a contact logged at 4.8 W can be corrected, and keeps its power', async () => {
    const form = await openForm({ press: 'Edit VE3ABC', stored: { txPower: 4.8 } })
    expect(power(form).value).toBe('4.8')
    fireEvent.change(within(form).getByLabelText(t('logbook.field.name.label')), { target: { value: 'Ann' } })
    press(form, /save/i)
    await waitFor(() => expect(api.editQsoById).toHaveBeenCalled())
    expect(vi.mocked(api.editQsoById).mock.calls[0][1]).toMatchObject({ name: 'Ann', txPower: 4.8 })
  })

  it('a new contact is logged with 2.5 W', async () => {
    const form = await openForm()
    enterCall(form)
    fireEvent.change(power(form), { target: { value: '2.5' } })
    press(form, /^Log$/)
    await waitFor(() => expect(api.logQso).toHaveBeenCalled())
    expect(vi.mocked(api.logQso).mock.calls[0][0]).toMatchObject({ call: 'K1ABC', txPower: 2.5 })
  })

  it('a new contact is logged on 14.076512 MHz with Enter in the box', async () => {
    const form = await openForm()
    enterCall(form)
    freq(form).focus()
    typeFreq(form, '14.076512')
    ;(form as HTMLFormElement).requestSubmit() // what the browser's Enter does
    await waitFor(() => expect(api.logQso).toHaveBeenCalled())
    expect(vi.mocked(api.logQso).mock.calls[0][0]).toMatchObject({ band: '20m', freqMhz: 14.076512 })
  })

  // With step="any" the browser's arrow key and wheel move a number by 1: here a whole megahertz.
  it('one step of the frequency box is 1 Hz', async () => {
    const box = freq(await openForm())
    expect(box.value).toBe('14.0740')
    box.stepUp()
    expect(Number(box.value)).toBe(14.074001)
  })

  it('CONTROL: a power below nothing is still refused', async () => {
    const form = await openForm()
    enterCall(form)
    fireEvent.change(power(form), { target: { value: '-1' } })
    press(form, /^Log$/)
    await new Promise((r) => setTimeout(r, 50))
    expect(api.logQso).not.toHaveBeenCalled()
  })
})
