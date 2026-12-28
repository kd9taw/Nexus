// @vitest-environment jsdom
//
// THE LOGBOOK'S OWN WINDOW ASKS BEFORE IT CLOSES with something typed that is not in the log. Closing it used to lose
// the typing without a word. The shell holds the close of a window whose page says it holds unsaved typing, and sends
// the page the question to put (src-tauri/src/ask_before_close.rs, whose tests hold its half: the hold itself, a page
// that does not answer, Nexus quitting). Held here is the page's half: when it says so, and what each answer does.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { LogQuestion } from './features/logAnswers'
import { t } from './i18n'

const held = vi.hoisted(() => ({ log: [] as unknown[], rev: 1 }))
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  return {
    ...auto,
    ...appApiAnswers(),
    subscribeSnapshot: vi.fn((cb: (s: unknown) => void) => {
      cb({ ...APP_SNAPSHOT, logTick: 1 })
      return () => {}
    }),
    askLog: vi.fn(async (q: LogQuestion) => (await import('./features/logAnswers.testkit')).answerAs(q, held.log as never, held.rev)),
    getSettings: vi.fn(async () => ({})),
    logOperators: vi.fn(async () => []),
    logActivations: vi.fn(async () => []),
    lotwSatNames: vi.fn(async () => []),
    eqslSentMarkReview: vi.fn(async () => []),
    callbookUpdateStatus: vi.fn(async () => ({ running: false })),
    callbookUpdateTakeEnd: vi.fn(async () => null),
    sharedLogOverview: vi.fn(async () => ({ role: 'own' })),
    logQso: vi.fn(async () => ({})),
    editQsoById: vi.fn(async () => ({ kind: 'applied', current: { row: CONTACT, editKey: 'k2' } })),
  }
})
vi.mock('./gpu', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), gpuCapableForGlobe: () => false }))

import { DetachedPanel } from './DetachedPanel'
import { Logbook } from './components/Logbook'
import { confirmDialog, ConfirmHost } from './confirm'
import * as api from './api'

vi.setConfig({ testTimeout: 15_000 })

const CONTACT = {
  id: 'id-1', call: 'DL1ABC', grid: 'JO31', band: '20m', freqMhz: 14.074, mode: 'FT8',
  rstSent: '-10', rstRcvd: '-12', name: null, qth: null, comment: null, notes: null,
  country: 'Fed. Rep. of Germany', whenUnix: 1_700_000_000, confirmed: false, awardConfirmed: false,
}

/** The shell's half, as ask_before_close.rs has it: what the page last said, and the X. */
const shell = { unsaved: false, ask: [] as (() => void)[], closed: 0 }
/** The operator presses the window's X. */
const pressX = async () => {
  await act(async () => {
    if (!shell.unsaved) shell.closed += 1
    else for (const ask of shell.ask) ask()
  })
  await settle()
}
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
const question = () => screen.queryByRole('dialog', { name: t('logbook.closeWindow.title') })
const answer = async (key: 'contactCard.discard.keep' | 'logbook.closeWindow.confirm') => {
  fireEvent.click(within(question()!).getByRole('button', { name: t(key) }))
  await settle()
}
const form = () => document.querySelector<HTMLElement>('.logbook-form')
const field = (label: string) => within(form()!).getByLabelText(label) as HTMLInputElement
const CALL = t('logbook.field.call.label')
const BAND = t('logbook.field.band.label')
const COMMENT = t('logbook.field.comment.label')
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
const press = (label: 'logbook.form.open' | 'logbook.form.close') => fireEvent.click(screen.getByRole('button', { name: t(label) }))

beforeEach(() => {
  held.log = [CONTACT]
  held.rev += 1
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
  Object.assign(shell, { unsaved: false, ask: [], closed: 0 })
  vi.mocked(api.windowUnsaved).mockImplementation(async (unsaved) => void (shell.unsaved = unsaved))
  vi.mocked(api.closePanelWindow).mockImplementation(async (panel) => {
    if (panel === 'logbook' && !shell.unsaved) shell.closed += 1
  })
  ;(window as unknown as Record<string, unknown>).__TAURI__ = {
    event: {
      listen: async (name: string, cb: () => void) => {
        if (name === 'ask-before-close') shell.ask.push(cb)
        return () => void (shell.ask = shell.ask.filter((a) => a !== cb))
      },
    },
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 1200 })
})
afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__TAURI__
  Object.assign(window, { innerWidth: 1024, innerHeight: 768 })
})

async function open() {
  render(<DetachedPanel panel="logbook" />)
  await waitFor(() => expect(document.body.textContent).toContain('DL1ABC'))
  await settle()
}
const edit = async () => {
  fireEvent.click(screen.getByRole('button', { name: t('logbook.row.edit', { call: 'DL1ABC' }) }))
  await waitFor(() => expect(form()).not.toBeNull())
}

describe('the Logbook’s window, closed with nothing typed, closes at once', () => {
  it.each<[string, () => Promise<unknown> | void]>([
    ['as it opened', () => {}],
    ['Log QSO open and empty', () => press('logbook.form.open')],
    ['only the band chosen: that is no contact', () => { press('logbook.form.open'); type(BAND, '40m') }],
    ['a contact opened to be corrected, and nothing changed', edit],
    ['a call typed and taken out again', () => { press('logbook.form.open'); type(CALL, 'K1ABC'); type(CALL, '') }],
    ['a correction left with Close', async () => { await edit(); type(COMMENT, 'x'); press('logbook.form.close') }],
  ])('%s', async (_what, before) => {
    await open()
    await before()
    await settle()
    await pressX()
    expect([shell.closed, question()]).toEqual([1, null])
  })

  it('a contact typed and logged, its park kept in the form for the next one', async () => {
    await open()
    press('logbook.form.open')
    type(CALL, 'K1ABC')
    type(t('logbook.field.parkMine.label'), 'US-0001')
    await settle()
    expect(shell.unsaved, 'CONTROL: typed, not logged').toBe(true)
    fireEvent.submit(form()!)
    await settle()
    expect(vi.mocked(api.logQso)).toHaveBeenCalledTimes(1)
    await pressX()
    expect([shell.closed, question()]).toEqual([1, null])
  })

  it('a correction saved', async () => {
    await open()
    await edit()
    type(COMMENT, 'saved')
    fireEvent.submit(form()!)
    await settle()
    expect(vi.mocked(api.editQsoById)).toHaveBeenCalledTimes(1)
    await pressX()
    expect([shell.closed, question()]).toEqual([1, null])
  })
})

describe('the Logbook’s window, closed with something typed and not saved, asks', () => {
  const TYPED: [string, () => Promise<unknown> | void, () => string][] = [
    ['a new contact', () => { press('logbook.form.open'); type(CALL, 'K1ABC') }, () => field(CALL).value],
    ['a correction', async () => { await edit(); type(COMMENT, 'K1ABC') }, () => field(COMMENT).value],
    ['a band being typed in a correction, its box not left yet', async () => {
      await edit()
      type(BAND, '__other__')
      type(BAND, 'K1ABC')
    }, () => field(BAND).value],
  ]

  it.each(TYPED)('%s: Keep editing leaves the window and the typing, and the next X asks again', async (_what, before, still) => {
    await open()
    await before()
    await settle()
    for (let i = 0; i < 2; i++) {
      await pressX()
      expect(question()).not.toBeNull()
      await answer('contactCard.discard.keep')
      expect([shell.closed, question(), still()]).toEqual([0, null, 'K1ABC'])
    }
  })

  it.each(TYPED)('%s: Discard closes the window, and logs and changes nothing', async (_what, before) => {
    await open()
    await before()
    await settle()
    await pressX()
    await answer('logbook.closeWindow.confirm')
    expect(shell.closed).toBe(1)
    expect(vi.mocked(api.logQso)).not.toHaveBeenCalled()
    expect(vi.mocked(api.editQsoById)).not.toHaveBeenCalled()
  })

  it.each([
    ['over the window', false],
    ['beside the table, on a wide window', true],
  ])('a contact card typed in, %s', async (_where, wide) => {
    if (wide) Object.assign(window, { innerWidth: 3440, innerHeight: 1300 })
    await open()
    const row = document.querySelector<HTMLElement>('.log-rows .logbook-row')!
    if (wide) act(() => row.focus())
    else fireEvent.doubleClick(row)
    await waitFor(() => expect(document.querySelector('.contact-card')).not.toBeNull())
    const card = document.querySelector<HTMLElement>('.contact-card')!
    expect(card.closest('.log-dock-host') !== null).toBe(wide)
    fireEvent.change(within(card).getByLabelText(COMMENT), { target: { value: 'typed' } })
    await settle()
    await pressX()
    await answer('contactCard.discard.keep')
    expect(shell.closed).toBe(0)
    expect((within(card).getByLabelText(COMMENT) as HTMLInputElement).value).toBe('typed')
    await pressX()
    await answer('logbook.closeWindow.confirm')
    expect(shell.closed).toBe(1)
  })

  it('a new contact left with Close, which the form keeps: Keep editing shows it again', async () => {
    await open()
    press('logbook.form.open')
    type(CALL, 'K1ABC')
    press('logbook.form.close')
    await settle()
    await pressX()
    await answer('contactCard.discard.keep')
    expect(field(CALL).value).toBe('K1ABC')
    expect(shell.closed).toBe(0)
  })

  it('X pressed again with the question up: one question, still answered', async () => {
    await open()
    press('logbook.form.open')
    type(CALL, 'K1ABC')
    await settle()
    await pressX()
    await pressX()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    await answer('logbook.closeWindow.confirm')
    expect(shell.closed).toBe(1)
  })

  it('X pressed with another question up: that one is answered no, and this one is asked', async () => {
    await open()
    press('logbook.form.open')
    type(CALL, 'K1ABC')
    await settle()
    let other: boolean | null = null
    act(() => void confirmDialog({ title: 'Another question' }).then((a) => (other = a)))
    await settle()
    await pressX()
    expect(question()).not.toBeNull()
    expect(other).toBe(false)
  })

  it('the contact saved in the moment X was pressed: nothing is asked and the window closes', async () => {
    await open()
    press('logbook.form.open')
    type(CALL, 'K1ABC')
    await settle()
    const asks = [...shell.ask]
    fireEvent.submit(form()!)
    await settle()
    expect(vi.mocked(api.logQso)).toHaveBeenCalledTimes(1)
    act(() => asks.forEach((ask) => ask()))
    await settle()
    expect([shell.closed, question()]).toEqual([1, null])
  })

  it('every X is answered by the page, so the shell knows a question is up', async () => {
    await open()
    press('logbook.form.open')
    type(CALL, 'K1ABC')
    await settle()
    vi.mocked(api.windowUnsaved).mockClear()
    await pressX()
    expect(vi.mocked(api.windowUnsaved).mock.calls).toEqual([[true]])
  })
})

it('the main window’s Logbook says nothing and asks nothing: its close is Nexus quitting', async () => {
  render(<><Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" logTick={1} /><ConfirmHost /></>)
  await waitFor(() => expect(document.body.textContent).toContain('DL1ABC'))
  press('logbook.form.open')
  type(CALL, 'K1ABC')
  await settle()
  expect(vi.mocked(api.windowUnsaved)).not.toHaveBeenCalled()
  expect(shell.ask).toHaveLength(0)
})
