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
    askLog: vi.fn(async (q: LogQuestion) => (await import('./features/logAnswers.testkit')).answerAs(q, [CONTACT] as never)),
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
  }
})
vi.mock('./gpu', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), gpuCapableForGlobe: () => false }))

import { DetachedPanel } from './DetachedPanel'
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
const seeded = () => [field(t('logbook.field.band.label')).value, field(t('logbook.field.freq.label')).value, field(t('logbook.field.mode.label')).value]
const pressForm = (label: 'logbook.form.open' | 'logbook.form.close') => fireEvent.click(screen.getByRole('button', { name: t(label) }))
const headed = (name: string) => [...document.querySelectorAll('.logbook-row.head [role="columnheader"]')].some((h) => h.textContent?.includes(name))

beforeEach(() => {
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
})
