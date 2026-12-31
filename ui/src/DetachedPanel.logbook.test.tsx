// @vitest-environment jsdom
//
// THE LOGBOOK IN A WINDOW OF ITS OWN (`?panel=logbook`, #574): the same Logbook as the main window's, over the same
// log. What is held here is what a SECOND window could get wrong: it is seeded from the radio as it is when a contact
// is typed, not as it was when the window opened; the columns and the saved filters of the two windows never overwrite
// each other; the log's own trouble is said in it; and it raises nothing the main window raises, and writes no settings
// but the two narrow ones.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AppSnapshot } from './types'
import type { LogQuestion } from './features/logAnswers'
import { t } from './i18n'

const held = vi.hoisted(() => ({ log: [] as unknown[], rev: 1 }))
const feed = vi.hoisted(() => ({ push: null as null | ((s: unknown) => void), settings: {} as Record<string, unknown> }))
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  return {
    ...auto,
    ...appApiAnswers(),
    subscribeSnapshot: vi.fn((cb: (s: unknown) => void) => {
      feed.push = cb
      cb({ ...APP_SNAPSHOT, logTick: 1 })
      return () => {}
    }),
    askLog: vi.fn(async (q: LogQuestion) => (await import('./features/logAnswers.testkit')).answerAs(q, held.log as never, held.rev)),
    getSettings: vi.fn(async () => feed.settings),
    logOperators: vi.fn(async () => []),
    logActivations: vi.fn(async () => []),
    lotwSatNames: vi.fn(async () => []),
    eqslSentMarkReview: vi.fn(async () => []),
    callbookUpdateStatus: vi.fn(async () => ({ running: false })),
    callbookUpdateTakeEnd: vi.fn(async () => null),
    sharedLogOverview: vi.fn(async () => ({ role: 'own' })),
    setLogbookColumns: vi.fn(async () => {}),
    setLogbookFilters: vi.fn(async () => {}),
    logQso: vi.fn(async () => ({})),
    editQsoById: vi.fn(async () => ({ kind: 'applied', current: { row: CONTACT, editKey: 'k2' } })),
  }
})
vi.mock('./gpu', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), gpuCapableForGlobe: () => false }))

import { DetachedPanel } from './DetachedPanel'
import { Logbook } from './components/Logbook'
import * as api from './api'
import { APP_SNAPSHOT } from './appCockpits.testkit'
import { columnName, LOG_COLUMNS } from './features/logColumns'

vi.setConfig({ testTimeout: 15_000 })

const CONTACT = {
  id: 'id-1', call: 'DL1ABC', grid: 'JO31', band: '20m', freqMhz: 14.074, mode: 'FT8',
  rstSent: '-10', rstRcvd: '-12', name: null, qth: null, comment: null, notes: null,
  country: 'Fed. Rep. of Germany', whenUnix: 1_700_000_000, confirmed: false, awardConfirmed: false,
}
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
/** Another window wrote `key`: what this document hears. */
const heardFromAnotherWindow = async (key: string) => {
  await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key, newValue: String(Date.now()) })) })
  await settle()
}
const radio = (over: Record<string, unknown>, rest: Record<string, unknown> = {}) =>
  act(async () => feed.push!({ ...APP_SNAPSHOT, logTick: 1, ...rest, radio: { ...APP_SNAPSHOT.radio, ...over } } as unknown as AppSnapshot))
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
/** A mode the list does not hold, typed as an operator does: Other…, the mode, Enter. */
const typeMode = (mode: string) => {
  const label = t('logbook.field.mode.label')
  fireEvent.change(field(label), { target: { value: '__other__' } })
  fireEvent.change(field(label), { target: { value: mode } })
  fireEvent.keyDown(field(label), { key: 'Enter' })
  fireEvent.blur(field(label))
}
const seeded = () => [field(t('logbook.field.band.label')).value, field(t('logbook.field.freq.label')).value, field(t('logbook.field.mode.label')).value]
const pressForm = (label: 'logbook.form.open' | 'logbook.form.close') => fireEvent.click(screen.getByRole('button', { name: t(label) }))
const headed = (name: string) => [...document.querySelectorAll('.logbook-row.head [role="columnheader"]')].some((h) => h.textContent?.includes(name))

beforeEach(() => {
  held.log = [CONTACT]
  held.rev += 1
  localStorage.clear()
  sessionStorage.clear()
  feed.settings = {}
  vi.clearAllMocks()
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 1200 })
})
afterEach(cleanup)

async function open() {
  const r = render(<DetachedPanel panel="logbook" />)
  await waitFor(() => expect(document.querySelector('.logbook')).toBeTruthy())
  await waitFor(() => expect(document.body.textContent).toContain('DL1ABC'))
  await settle()
  return r
}

describe('the Logbook’s window', () => {
  it('is the Logbook, with the log in it, and offers no second window of itself', async () => {
    await open()
    expect(document.querySelector('.log-popout')).toBeNull()
  })

  it.each([
    ['digital', {}, 'FT8'],
    ['cw', {}, 'CW'],
    ['phone', {}, 'SSB'],
    ['rtty', {}, 'RTTY'],
    ['keyboard', { keyboardMode: 'QPSK31' }, 'QPSK31'],
    ['keyboard', {}, 'PSK31'],
    ['keyboard', { keyboardMode: 'JTTY' }, 'JTTY'],
  ])('a contact typed in it starts on the radio’s own section: %s %o is %s', async (operatingMode, over, mode) => {
    await open()
    await radio({ operatingMode, ...over })
    pressForm('logbook.form.open')
    expect(seeded()[2]).toBe(mode)
  })

  it('left open while the radio moved, Log QSO takes the band, frequency and mode of now', async () => {
    await open()
    await radio({ operatingMode: 'cw', band: '40m', dialMhz: 7.025 })
    pressForm('logbook.form.open')
    expect(seeded()).toEqual(['40m', '7.0250', 'CW'])
  })

  // The sums are the RTTY screen's log line's (RttyCockpit.log.test.tsx): the dial and the mark's distance from it.
  it.each([
    ['AFSK on LSB', { operatingMode: 'rtty', dialMhz: 14.085125, rttyMarkOffsetHz: -2125 }, '14.0830', 'RTTY'],
    ['AFSK on USB', { operatingMode: 'rtty', dialMhz: 14.080705, rttyMarkOffsetHz: 2295 }, '14.0830', 'RTTY'],
    ['true FSK', { operatingMode: 'rtty', dialMhz: 14.083, rttyMarkOffsetHz: 0 }, '14.0830', 'RTTY'],
    ['an older station', { operatingMode: 'rtty', dialMhz: 14.085125 }, '14.0851', 'RTTY'],
    ['RTTY’s screen, the radio held in FM by a repeater', { operatingMode: 'rtty', band: '2m', dialMhz: 146.94, heldLogMode: 'fm', rttyMarkOffsetHz: -2125 }, '146.9400', 'FM'],
    ['PSK', { operatingMode: 'keyboard', dialMhz: 14.07 }, '14.0700', 'PSK31'],
  ])('starts on the frequency the contact is logged on, on RTTY the mark: %s', async (_how, over, freq, mode) => {
    await open()
    await radio(over)
    pressForm('logbook.form.open')
    expect(seeded().slice(1)).toEqual([freq, mode])
  })

  it('never over a contact being typed: closed and opened again, it is as it was left', async () => {
    await open()
    pressForm('logbook.form.open')
    fireEvent.change(field(t('logbook.field.call.label')), { target: { value: 'K1ABC' } })
    pressForm('logbook.form.close')
    await radio({ operatingMode: 'cw', band: '40m', dialMhz: 7.025 })
    pressForm('logbook.form.open')
    expect(field(t('logbook.field.call.label')).value).toBe('K1ABC')
    expect(seeded()).toEqual(['20m', '14.0740', 'FT8'])
  })

  it('a band typed for old contacts stays while the radio stays', async () => {
    await open()
    pressForm('logbook.form.open')
    fireEvent.change(field(t('logbook.field.band.label')), { target: { value: '2m' } })
    pressForm('logbook.form.close')
    pressForm('logbook.form.open')
    expect(seeded()[0]).toBe('2m')
  })

  it.each([
    ['a change it could not save', { logSaveTrouble: { reason: 'No space left on device', retrying: 1 } }, { logSaveTrouble: null }],
    ['contacts waiting for a folder that is away', { logWaits: [{ folder: '/away', contacts: 2 }] }, { logWaits: [] }],
  ])('says when the log has %s, and stops when it has not', async (_what, trouble, over) => {
    await open()
    expect(document.querySelector('.log-unsaved')).toBeNull()
    await radio({}, trouble as never)
    await settle()
    expect(document.querySelector('.log-unsaved')).toBeTruthy()
    await radio({}, over as never)
    await settle()
    expect(document.querySelector('.log-unsaved')).toBeNull()
  })

  it('raises nothing of the main window’s and writes no settings by being open', async () => {
    await open()
    await radio({ operatingMode: 'cw', band: '40m', dialMhz: 7.025 })
    await settle()
    const wrote = Object.entries(api)
      .filter(([n, fn]) => /^(set|save|work|callStation|log(Qso|Current)|start|stop|halt|tune|upload|sync|clublog|qrz|hrdlog|wrl|discard|confirm|ack|open)/.test(n) && (fn as { mock?: { calls: unknown[] } }).mock?.calls.length)
      .map(([n]) => n)
    expect(wrote).toEqual([])
    expect(document.querySelectorAll('.toast')).toHaveLength(0)
  })
})

describe('Log QSO left open, a new contact', () => {
  const CW40 = { operatingMode: 'cw', band: '40m', dialMhz: 7.025 }
  const CW30 = { operatingMode: 'cw', band: '30m', dialMhz: 10.115 }
  const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
  const CALL = t('logbook.field.call.label')
  /** Press Log; the contact handed to the log. */
  const logged = async () => {
    fireEvent.submit(document.querySelector('.logbook-form')!)
    await settle()
    const calls = vi.mocked(api.logQso).mock.calls
    expect(calls).toHaveLength(1)
    return calls[0][0]
  }

  it('follows the radio until a call is typed: the contact is logged on the band, frequency, mode and time of now', async () => {
    await open()
    pressForm('logbook.form.open')
    expect(seeded()).toEqual(['20m', '14.0740', 'FT8'])
    await radio(CW40)
    expect(seeded()).toEqual(['40m', '7.0250', 'CW'])
    // An hour later.
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000)
    type(CALL, 'K1ABC')
    const at = Math.floor(Date.now() / 1000)
    const q = await logged()
    now.mockRestore()
    expect([q.call, q.band, q.freqMhz, q.mode, q.whenUnix]).toEqual(['K1ABC', '40m', 7.025, 'CW', at])
  })

  it('in the main window’s Logbook too', async () => {
    const at = (b: string, f: number, m: string) => <Logbook logTick={1} defaultBand={b} defaultFreqMhz={f} defaultMode={m} />
    const r = render(at('20m', 14.074, 'FT8'))
    await settle()
    pressForm('logbook.form.open')
    r.rerender(at('40m', 7.025, 'CW'))
    expect(seeded()).toEqual(['40m', '7.0250', 'CW'])
  })

  it('stands still from the first letter of the call', async () => {
    await open()
    pressForm('logbook.form.open')
    type(CALL, 'K')
    await radio(CW40)
    expect(seeded()).toEqual(['20m', '14.0740', 'FT8'])
    type(CALL, 'K1ABC')
    const q = await logged()
    expect([q.call, q.band, q.freqMhz, q.mode]).toEqual(['K1ABC', '20m', 14.074, 'FT8'])
  })

  it('a call taken out to type it again keeps the contact’s band; the radio’s next move is followed', async () => {
    await open()
    pressForm('logbook.form.open')
    type(CALL, 'K1ABX')
    await radio(CW40)
    type(CALL, '')
    await settle()
    expect(seeded()).toEqual(['20m', '14.0740', 'FT8'])
    await radio(CW30)
    expect(seeded()).toEqual(['30m', '10.1150', 'CW'])
  })

  // The band's own rows: 2 m does not hold the radio's 14.0740, which nobody typed, so the box is emptied and stays so.
  it.each([
    ['band', t('logbook.field.band.label'), '2m', ['2m', '', 'FT8'], ['20m', '', 'FT8']],
    ['frequency', t('logbook.field.freq.label'), '14.0800', ['20m', '14.0800', 'FT8'], ['20m', '14.0740', 'FT8']],
    ['mode', t('logbook.field.mode.label'), 'SSB', ['20m', '14.0740', 'SSB'], ['20m', '14.0740', 'FT8']],
  ])('a %s set by hand holds all three, and set back to what the radio had it is still the hand’s', async (_which, label, value, stands, back) => {
    await open()
    pressForm('logbook.form.open')
    const was = field(label).value
    type(label, value)
    await radio(CW40)
    expect(seeded()).toEqual(stands)
    type(label, was)
    await radio(CW30)
    expect(seeded()).toEqual(back)
  })

  it('a radio that says the same again changes nothing, and one tuned off the bands leaves the band empty', async () => {
    await open()
    pressForm('logbook.form.open')
    await radio({})
    expect(seeded()).toEqual(['20m', '14.0740', 'FT8'])
    await radio({ band: '', dialMhz: 5 })
    expect(seeded()).toEqual(['', '5.0000', 'FT8'])
    await radio(CW40)
    expect(seeded()).toEqual(['40m', '7.0250', 'CW'])
  })

  /** The listed contact opened in the form, by its row's own button. */
  const edit = async () => {
    fireEvent.click(document.querySelector<HTMLElement>('.logbook-row:not(.head) .log-rowedit')!)
    await settle()
    expect(field(CALL).value).toBe('DL1ABC')
  }

  it('an old contact being corrected never follows the radio', async () => {
    await open()
    await edit()
    await radio(CW40)
    expect(seeded()).toEqual(['20m', '14.0740', 'FT8'])
  })

  it('nor on RTTY: it is saved on its own frequency, not on the mark', async () => {
    await open()
    await edit()
    await radio({ operatingMode: 'rtty', dialMhz: 14.085125, rttyMarkOffsetHz: -2125 })
    expect(seeded()).toEqual(['20m', '14.0740', 'FT8'])
    fireEvent.submit(document.querySelector('.logbook-form')!)
    await settle()
    expect(JSON.stringify(vi.mocked(api.editQsoById).mock.calls)).not.toContain('14.083')
  })

  it('nor while its call is cleared to be typed again', async () => {
    await open()
    await edit()
    type(CALL, '')
    await radio(CW40)
    expect(seeded()).toEqual(['20m', '14.0740', 'FT8'])
  })

  it.each([
    ['Close', () => pressForm('logbook.form.close')],
    ['Esc', () => fireEvent.keyDown(field(CALL), { key: 'Escape' })],
  ])('a correction left with %s, then Log QSO: an empty contact, on the radio’s band and today’s date', async (_how, leave) => {
    await open()
    await radio(CW40)
    await edit()
    type(t('logbook.field.comment.label'), 'not saved')
    leave()
    pressForm('logbook.form.open')
    expect(seeded()).toEqual(['40m', '7.0250', 'CW'])
    const texts = [...document.querySelectorAll<HTMLInputElement>('.logbook-form input:not([type="checkbox"]), .logbook-form select, .logbook-form textarea')]
    expect(texts.length).toBeGreaterThan(12)
    expect(texts.map((i) => i.value).filter(Boolean)).toEqual(['40m', '7.0250', 'CW'])
    type(CALL, 'K1ABC')
    const before = Math.floor(Date.now() / 1000)
    const q = await logged()
    expect([q.call, q.band, q.mode, q.comment]).toEqual(['K1ABC', '40m', 'CW', null])
    expect(q.whenUnix).toBeGreaterThanOrEqual(before)
  })

  it('a correction saved, then Log QSO: on the radio’s band, not the corrected contact’s', async () => {
    await open()
    await radio(CW40)
    await edit()
    fireEvent.submit(document.querySelector('.logbook-form')!)
    await settle()
    expect(vi.mocked(api.editQsoById)).toHaveBeenCalledTimes(1)
    pressForm('logbook.form.open')
    expect([field(CALL).value, ...seeded()]).toEqual(['', '40m', '7.0250', 'CW'])
  })
})

// WHAT WAS TYPED BY HAND STAYS FOR THE RUN, whatever the radio does and however the form was left; a form nobody touched is
// where the radio is. Every state of the form against every move of the radio, in the main window's Logbook.
describe('Log QSO: the band, frequency and mode in every state of the form', () => {
  type Radio = [band: string, mhz: number, mode: string]
  const START: Radio = ['20m', 14.25, 'SSB']
  const TYPED = ['2m', '144.3000', 'FM']
  const MOVES: [string, Radio][] = [
    ['the dial moved 100 Hz', ['20m', 14.2501, 'SSB']],
    ['the band changed', ['40m', 7.2, 'SSB']],
    ['the mode changed', ['20m', 14.25, 'CW']],
    ['another radio chosen', ['6m', 50.313, 'FT8']],
  ]
  const boxes = (r: Radio) => [r[0], r[1].toFixed(4), r[2]]
  const at = (r: Radio) => <Logbook logTick={1} defaultBand={r[0]} defaultFreqMhz={r[1]} defaultMode={r[2]} />
  const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
  const CALL = t('logbook.field.call.label')
  const byHand = () => {
    type(t('logbook.field.band.label'), TYPED[0])
    type(t('logbook.field.freq.label'), TYPED[1])
    type(t('logbook.field.mode.label'), TYPED[2])
  }
  const log = async (call: string) => {
    type(CALL, call)
    fireEvent.submit(document.querySelector('.logbook-form')!)
    await settle()
    const calls = vi.mocked(api.logQso).mock.calls
    const q = calls[calls.length - 1][0]
    expect(q.call).toBe(call)
    return [q.band, q.freqMhz.toFixed(4), q.mode]
  }
  const openForm = () => pressForm('logbook.form.open')
  const closeForm = () => pressForm('logbook.form.close')
  const correct = async () => {
    fireEvent.click(document.querySelector<HTMLElement>('.logbook-row:not(.head) .log-rowedit')!)
    await settle()
    expect(field(CALL).value).toBe('DL1ABC')
  }
  type State = { before: () => unknown; after?: () => unknown; untouched: 'now' | 'start' }
  const STATES: [string, State][] = [
    ['open', { before: () => {}, untouched: 'now' }],
    ['closed and opened', { before: closeForm, after: openForm, untouched: 'now' }],
    ['two logged, opened', { before: async () => { await log('W1AW'); openForm(); await log('W2AW') }, after: openForm, untouched: 'now' }],
    ['a contact corrected and closed, opened', { before: async () => { closeForm(); await correct(); closeForm() }, after: openForm, untouched: 'now' }],
    ['a contact corrected and saved, opened', {
      before: async () => { closeForm(); await correct(); fireEvent.submit(document.querySelector('.logbook-form')!); await settle() },
      after: openForm, untouched: 'now',
    }],
    ['a contact’s own band corrected over the open form, closed, opened', {
      before: async () => { await correct(); type(t('logbook.field.band.label'), '80m'); closeForm() }, after: openForm, untouched: 'now',
    }],
    ['call typed', { before: () => type(CALL, 'K1ABX'), after: () => type(CALL, ''), untouched: 'start' }],
  ]
  const ROWS = STATES.flatMap(([state, s]) => MOVES.flatMap(([move, to]) => [true, false].map((hand) => ({ state, s, move, to, hand, fields: hand ? 'typed by hand' : 'untouched' }))))

  it.each(ROWS)('$state, $fields, $move', async ({ s, to, hand }) => {
    const v = render(at(START))
    await waitFor(() => expect(document.body.textContent).toContain('DL1ABC'))
    await settle()
    openForm()
    if (hand) byHand()
    await s.before()
    v.rerender(at(to))
    await settle()
    await s.after?.()
    await settle()
    const want = hand ? TYPED : boxes(s.untouched === 'now' ? to : START)
    expect(seeded()).toEqual(want)
    expect(await log('W3AW')).toEqual(want)
  })

  it.each(MOVES)('never opened, %s, then Log QSO: the radio’s', async (_move, to) => {
    const v = render(at(START))
    await settle()
    v.rerender(at(to))
    openForm()
    expect(await log('W3AW')).toEqual(boxes(to))
  })

  it('in its own window: a run typed by hand stays on its band while the radio moves between two contacts', async () => {
    await open()
    openForm()
    byHand()
    expect(await log('W1AW')).toEqual(TYPED)
    await radio({ dialMhz: 14.0741 })
    openForm()
    expect(await log('W2AW')).toEqual(TYPED)
    await radio({ operatingMode: 'cw', band: '40m', dialMhz: 7.025 })
    openForm()
    expect(await log('W3AW')).toEqual(TYPED)
  })

  it('two windows: a run typed in one does not hold the other', async () => {
    const both = (r: Radio) => <><div data-testid="window">{at(r)}</div><div data-testid="window">{at(r)}</div></>
    const v = render(both(START))
    await settle()
    const [one, two] = screen.getAllByTestId('window').map((w) => within(w))
    const press = (w: typeof one, k: 'logbook.form.open' | 'logbook.form.close') => fireEvent.click(w.getByRole('button', { name: t(k) }))
    const band = (w: typeof one) => (w.getByLabelText(t('logbook.field.band.label')) as HTMLInputElement).value
    press(one, 'logbook.form.open')
    press(two, 'logbook.form.open')
    fireEvent.change(one.getByLabelText(t('logbook.field.band.label')), { target: { value: '2m' } })
    press(one, 'logbook.form.close')
    v.rerender(both(['40m', 7.2, 'SSB']))
    await settle()
    press(one, 'logbook.form.open')
    expect([band(one), band(two)]).toEqual(['2m', '40m'])
  })
})

// BAND, FREQUENCY AND MODE OF ONE MOMENT. This window reads the settings only every 15 s, while the band and the frequency come
// with every snapshot. So the snapshot carries the phone mode too, the one the radio is commanded (engine/mode_entry.rs): nowhere here does any time pass
// between the change in the main window and the contact logged, and the settings still say the old mode.
describe('SSB or FM changed in the main window', () => {
  type Phone = 'ssb' | 'fm'
  const BOX = { ssb: 'SSB', fm: 'FM' }
  const CALL = t('logbook.field.call.label')
  const phone = (phoneMode: Phone | undefined, band: string, dialMhz: number) => radio({ operatingMode: 'phone', phoneMode, band, dialMhz })
  const openForm = () => pressForm('logbook.form.open')
  const logNow = async () => {
    fireEvent.change(field(CALL), { target: { value: 'K1ABC' } })
    fireEvent.submit(document.querySelector('.logbook-form')!)
    await settle()
    const calls = vi.mocked(api.logQso).mock.calls
    expect(calls).toHaveLength(1)
    return [calls[0][0].band, calls[0][0].freqMhz.toFixed(4), calls[0][0].mode]
  }
  const WAYS: [string, [string, number]][] = [
    ['a memory recalled', ['2m', 145.5]],
    ['only the mode, in Settings', ['2m', 144.3]],
  ]
  const FORMS: [string, { before: () => void; after: () => void }][] = [
    ['open', { before: openForm, after: () => {} }],
    ['closed, opened right after', { before: () => { openForm(); pressForm('logbook.form.close') }, after: openForm }],
    ['first opened right after', { before: () => {}, after: openForm }],
  ]
  const READS: [string, (old: Phone) => void][] = [
    ['not read again yet', (old) => { feed.settings = { phoneMode: old } }],
    ['never answered', () => { vi.mocked(api.getSettings).mockImplementation(() => new Promise(() => {})) }],
    ['refused', () => { vi.mocked(api.getSettings).mockImplementation(async () => { throw new Error('busy') }) }],
  ]
  const ROWS = (['ssb', 'fm'] as const).flatMap((from) =>
    WAYS.flatMap(([way, to]) => FORMS.flatMap(([form, f]) => READS.map(([read, reads]) => ({ from, into: from === 'ssb' ? ('fm' as const) : ('ssb' as const), way, to, form, f, read, reads })))),
  )
  afterEach(() => { vi.mocked(api.getSettings).mockImplementation(async () => feed.settings as never) })

  it.each(ROWS)('$from to $into, $way, the form $form, the settings $read: logged as the radio is', async ({ from, into, to, f, reads }) => {
    reads(from)
    await open()
    await phone(from, '2m', 144.3)
    f.before()
    await phone(into, ...to)
    f.after()
    const now = [to[0], to[1].toFixed(4), BOX[into]]
    expect(seeded()).toEqual(now)
    expect(await logNow()).toEqual(now)
  })

  // What the status says for each way that leaves the saved phone mode as it was. Main's own form: App.logbookMode.test.tsx.
  it.each([
    ['FM in the Mode panel, or by Remote', 'ssb', { band: '2m', dialMhz: 144.3, phoneMode: 'fm', sidebandOverride: 'FM' }, ['2m', '144.3000', 'FM']],
    ['AM in the Mode panel, or by Remote', 'ssb', { band: '2m', dialMhz: 144.3, phoneMode: 'am', sidebandOverride: 'AM' }, ['2m', '144.3000', 'AM']],
    ['USB in the Mode panel while Settings say FM', 'fm', { band: '2m', dialMhz: 144.3, phoneMode: 'ssb', sidebandOverride: 'USB' }, ['2m', '144.3000', 'SSB']],
    ['a repeater, then the band changed to 20 m', 'fm', { band: '20m', dialMhz: 14.25, phoneMode: 'ssb' }, ['20m', '14.2500', 'SSB']],
    ['an FM channel kept from the SSTV screen', 'ssb', { band: '2m', dialMhz: 144.5, phoneMode: 'fm', fmChannel: true }, ['2m', '144.5000', 'FM']],
  ].flatMap((way) => FORMS.map(([form, f]) => ({ what: way[0] as string, saved: way[1], over: way[2] as Record<string, unknown>, want: way[3], form, f }))))(
    '$what, the form $form: logged as the radio is',
    async ({ saved, over, want, f }) => {
      feed.settings = { phoneMode: saved }
      await open()
      await phone(saved as Phone, '2m', 144.2)
      f.before()
      await radio({ operatingMode: 'phone', ...over })
      f.after()
      expect(seeded()).toEqual(want)
      expect(await logNow()).toEqual(want)
    },
  )

  // The Repeaters, Satellites and APRS screens enter no section: the status names the mode they hold the radio in.
  const HELD: [string, Record<string, unknown>, string][] = [
    ['a repeater or an FM bird', { heldLogMode: 'fm' }, 'FM'],
    ['a linear bird by voice', { heldLogMode: 'ssb' }, 'SSB'],
    ['a bird worked in CW', { heldLogMode: 'cw' }, 'CW'],
  ]
  const SECTIONS: [string, Record<string, unknown>, string][] = [
    ['FT8', { operatingMode: 'digital' }, 'FT8'],
    ['CW', { operatingMode: 'cw' }, 'CW'],
    ['RTTY', { operatingMode: 'rtty' }, 'RTTY'],
    ['PSK', { operatingMode: 'keyboard', keyboardMode: 'QPSK31' }, 'QPSK31'],
    ['JTTY', { operatingMode: 'keyboard', keyboardMode: 'JTTY' }, 'JTTY'],
  ]
  it.each(SECTIONS.flatMap(([after, section, own]) => HELD.flatMap(([what, hold, want]) => FORMS.map(([form, f]) => ({ after, section, own, what, hold, want, form, f })))))(
    '$what after $after, the form $form: $want, and $own again when the hold ends',
    async ({ section, own, hold, want, f }) => {
      await open()
      await radio({ ...section, heldLogMode: '', band: '20m', dialMhz: 14.074 })
      f.before()
      await radio({ ...section, ...hold, band: '2m', dialMhz: 146.94 })
      f.after()
      expect(seeded()).toEqual(['2m', '146.9400', want])
      await radio({ ...section, heldLogMode: '', band: '20m', dialMhz: 14.074 })
      expect(seeded()).toEqual(['20m', '14.0740', own])
      await radio({ ...section, ...hold, band: '2m', dialMhz: 146.94 })
      expect(await logNow()).toEqual(['2m', '146.9400', want])
    },
  )

  it.each(SECTIONS.flatMap(([after, section]) => HELD.map(([what, hold, want]) => ({ after, section, what, hold, want }))))(
    '$what after $after, a call typed, then the hold ends: $want',
    async ({ section, hold, want }) => {
      await open()
      openForm()
      await radio({ ...section, ...hold, band: '70cm', dialMhz: 436.795 })
      fireEvent.change(field(CALL), { target: { value: 'K1ABC' } })
      await radio({ ...section, heldLogMode: '', band: '20m', dialMhz: 14.074 })
      expect(await logNow()).toEqual(['70cm', '436.7950', want])
    },
  )

  it('a mode typed in the Mode box is never written over, whatever the radio does', async () => {
    await open()
    await phone('ssb', '2m', 144.3)
    openForm()
    typeMode('DIGITALVOICE')
    await phone('fm', '2m', 145.5)
    await radio({ operatingMode: 'phone', phoneMode: 'am', sidebandOverride: 'AM', band: '2m', dialMhz: 144.4 })
    await radio({ operatingMode: 'digital', heldLogMode: 'fm', band: '2m', dialMhz: 146.94 })
    expect((await logNow())[2]).toBe('DIGITALVOICE')
  })

  it('a call already typed keeps the mode it was typed on', async () => {
    await open()
    await phone('ssb', '2m', 144.3)
    openForm()
    fireEvent.change(field(CALL), { target: { value: 'K1' } })
    await phone('fm', '2m', 145.5)
    expect(await logNow()).toEqual(['2m', '144.3000', 'SSB'])
  })

  it.each(['ssb', 'fm'] as const)('a station too old to say it in the snapshot: the settings’ own, %s', async (saved) => {
    feed.settings = { phoneMode: saved }
    await open()
    await phone(undefined, '2m', 145.5)
    openForm()
    expect(await logNow()).toEqual(['2m', '145.5000', BOX[saved]])
  })
})

describe('two Logbooks open', () => {
  it('a column choice made in the other window is taken up here, over a choice this window made earlier', async () => {
    const [mine, theirs] = LOG_COLUMNS.filter((c) => !c.base && !c.fixed && !headed(columnName(c)))
    await open()
    fireEvent.pointerDown(screen.getByRole('button', { name: t('logbook.columns.label') }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: (n) => n.includes(columnName(mine)) }))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await settle()
    expect(headed(columnName(mine))).toBe(true)
    expect(headed(columnName(theirs))).toBe(false)
    // Saved narrowly, and the other window told.
    expect(vi.mocked(api.setLogbookColumns).mock.calls[0][0]!.shown).toEqual([mine.id])
    expect(localStorage.getItem('nexus.logbook.changed')).toBeTruthy()
    feed.settings = { logbookColumns: { shown: [theirs.id], hidden: [], widths: {} } }
    await heardFromAnotherWindow('nexus.logbook.changed')
    expect(headed(columnName(theirs))).toBe(true)
    expect(headed(columnName(mine))).toBe(false)
  })

  it('in Simple the same, over Simple’s own choice', async () => {
    localStorage.setItem('nexus-layout', 'simple')
    const [theirs] = LOG_COLUMNS.filter((c) => !c.base && !c.fixed)
    await open()
    expect(headed(columnName(theirs))).toBe(false)
    localStorage.setItem('nexus.logbook.columns.simple', JSON.stringify({ shown: [theirs.id], hidden: [], widths: {} }))
    await heardFromAnotherWindow('nexus.logbook.columns.simple')
    expect(headed(columnName(theirs))).toBe(true)
  })

  it('a filter saved in the other window is still there when this one saves its own', async () => {
    feed.settings = { logbookFilters: [{ name: 'Parks', filter: { reference: 'K-' } }] }
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await settle()
    feed.settings = { logbookFilters: [{ name: 'Parks', filter: { reference: 'K-' } }, { name: 'Other window', filter: { band: '40m' } }] }
    await heardFromAnotherWindow('nexus.logbook.changed')
    const panel = within(screen.getByRole('group', { name: 'Log filters' }))
    fireEvent.change(panel.getByLabelText('Band'), { target: { value: '20m' } })
    fireEvent.change(panel.getByLabelText(t('logbook.filters.name')), { target: { value: 'Mine' } })
    fireEvent.click(panel.getByRole('button', { name: t('logbook.filters.save') }))
    const calls = vi.mocked(api.setLogbookFilters).mock.calls
    expect(calls[calls.length - 1][0].map((f) => f.name).sort()).toEqual(['Mine', 'Other window', 'Parks'])
    // …and it told the other window.
    await settle()
    expect(localStorage.getItem('nexus.logbook.changed')).toBeTruthy()
  })

  it('a contact logged while the ✕ of the card asks about unsaved typing: Discard closes it once, onto its own row', async () => {
    const size = [window.innerWidth, window.innerHeight]
    const windowIs = ([innerWidth, innerHeight]: number[]) => Object.assign(window, { innerWidth, innerHeight })
    windowIs([3440, 1300])
    try {
      await open()
      const row = (call: string) => [...document.querySelectorAll<HTMLElement>('.logbook-row:not(.head)')].find((r) => r.textContent?.includes(call))!
      const card = () => screen.queryByRole('complementary', { name: 'Contact' })
      act(() => row('DL1ABC').focus())
      await settle()
      fireEvent.change(within(card()!).getByLabelText(t('logbook.field.name.label')), { target: { value: 'Hans' } })
      const x = within(card()!).getByRole('button', { name: 'Close the contact card' })
      act(() => x.focus())
      fireEvent.click(x)
      const discard = await screen.findByRole('button', { name: t('contactCard.discard.confirm') })
      held.log = [CONTACT, { ...CONTACT, id: 'id-2', call: 'JA1NEW', whenUnix: CONTACT.whenUnix + 9000 }]
      held.rev += 1
      await radio({}, { logTick: 2 })
      await settle()
      expect(row('JA1NEW'), 'the list moved under the question').toBeTruthy()
      fireEvent.click(discard)
      await act(() => new Promise<void>((r) => setTimeout(r, 120)))
      expect(screen.queryByRole('button', { name: t('contactCard.discard.confirm') }), 'no second question').toBeNull()
      expect(card(), 'the panel stays closed').toBeNull()
      expect(document.activeElement).toBe(row('DL1ABC'))
    } finally {
      windowIs(size)
    }
  })
})
