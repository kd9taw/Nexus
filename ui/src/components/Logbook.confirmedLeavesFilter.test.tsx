// @vitest-environment jsdom
//
// A CONTACT THE OPERATOR CONFIRMS LEAVES THE UNCONFIRMED-ONLY LIST, AND SAYS SO (#623).
//
// With the toolbar's unconfirmed-only chip on, the list shows only contacts that lack an
// award-eligible confirmation. Marking a paper card received confirms the contact, so the next read
// of the list no longer holds it: the row vanished with no word, and an operator took it for a
// deletion. Now the change that confirms a listed contact says the contact is confirmed and left the
// list, with Show all: the chip off, and the keyboard on that contact in the whole log, scrolled to.
// The chip itself reads as a filter ("Unconfirmed only"), pressed while it narrows the list.
//
// jsdom lays nothing out, so the geometry the list reads is given (as in Logbook.backToTop): the list
// starts 400 px into the scroller under an 80 px sticky block; rows are 53 px; the view 600.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Logbook } from './Logbook'
import { waitOutTheListsScrollTimer } from './Logbook.testkit'
import { chooseRowAction } from './Logbook.rowMenu.testkit'
import { ConfirmHost } from '../confirm'
import { t } from '../i18n'
import * as api from '../api'
import * as toast from '../toast'
import type { LogQuestion } from '../features/logAnswers'
import type { LoggedQso } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const engine = vi.hoisted(() => ({ log: [] as unknown[], revision: 1 }))
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, engine.log as LoggedQso[], engine.revision)),
    deleteQsoById: noop(), editQsoById: noop(), exportGeneralLog: noop(), importAdif: noop(),
    logOperators: vi.fn(() => Promise.resolve([] as string[])), exportLogForOperator: noop(),
    logActivations: vi.fn(() => Promise.resolve([])), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    saveTextToDownloads: noop(), logQso: noop(), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: noop(), markQslCardById: noop(), syncLotwReport: noop(), uploadLotwReport: noop(),
    qrzPushQso: noop(), clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
  }
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn((run: () => Promise<unknown>) => run()) }))

const ROW_PX = 53
const LIST_AT = 400
const STICKY_PX = 80

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      const el = this as HTMLElement
      if (el.classList?.contains('logbook-row')) return ROW_PX
      if (el.classList?.contains('log-sticky')) return STICKY_PX
      return 600
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
    configurable: true,
    get() {
      return (this as HTMLElement).classList?.contains('log-rows') ? LIST_AT : 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
  // The view's own height, which the keyboard's scroll-into-view reads.
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return (this as HTMLElement).classList?.contains('log-scroll') ? 600 : 0
    },
  })
})

/** 300 contacts, newest last in the log; the newest 200 confirmed, the oldest 100 not. Newest first,
 *  the unconfirmed-only list opens on K99ABC — which the whole log holds 200 rows down. */
const log = () =>
  Array.from({ length: 300 }, (_, i) =>
    ({
      id: `id-${i}`,
      call: `K${i}ABC`,
      grid: 'EN37', band: '20m', freqMhz: 14.074, mode: 'FT8', rstSent: '-10', rstRcvd: '-12',
      name: null, qth: null, comment: null, notes: null,
      country: 'United States', whenUnix: 1_700_000_000 + i * 60,
      confirmed: i >= 100, awardConfirmed: i >= 100, qslRcvd: null, qslSent: null, ota: null,
    }) as unknown as LoggedQso,
  )
const WHOLE_LOG_INDEX = 200 // K99ABC's place in the whole log, newest first

beforeEach(() => {
  engine.log = log()
  engine.revision = 1
  // The card received, as the engine answers it: the contact confirmed by the card, the log moved on.
  vi.mocked(api.markQslCardById).mockImplementation(async (ref, received) => {
    const rows = engine.log as LoggedQso[]
    const i = rows.findIndex((r) => r.id === ref.id)
    const row = { ...rows[i], qslRcvd: { card: received, lotw: false, eqsl: false, qrz: false }, confirmed: received, awardConfirmed: received }
    engine.log = rows.map((r, k) => (k === i ? row : r))
    engine.revision += 1
    return { kind: 'applied', current: { row, editKey: `e${engine.revision}` } } as api.RowAnswer
  })
  vi.mocked(api.markQslSentById).mockImplementation(async (ref) => {
    const rows = engine.log as LoggedQso[]
    const row = rows.find((r) => r.id === ref.id)!
    return { kind: 'applied', current: { row, editKey: 'e' } } as api.RowAnswer
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  localStorage.clear()
})
afterAll(waitOutTheListsScrollTimer)

const chip = () => screen.getByRole('button', { name: t('logbook.filter.unconfirmedOnly.label') })
const drawn = (index: number) => document.querySelector(`.log-rows .logbook-row[data-index="${index}"]`)
const callAt = (index: number) => drawn(index)?.querySelector('.qrz-link-call')?.textContent
const leftSaid = (call: string) => t('logbook.filter.unconfirmedOnly.left', { call })
/** The toasts raised, as (message, options). */
const toasts = () => vi.mocked(toast.pushToast).mock.calls.map(([message, , , opts]) => ({ message, opts }))

/** The Logbook open, the unconfirmed-only chip on, its list drawn (K99ABC first). */
async function openUnconfirmed(logTick = 1) {
  const r = render(
    <>
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" logTick={logTick} />
      <ConfirmHost />
    </>,
  )
  await waitFor(() => expect(callAt(0)).toBe('K299ABC'))
  fireEvent.click(chip())
  await waitFor(() => expect(callAt(0)).toBe('K99ABC'))
  return r
}

describe('the unconfirmed-only chip reads as a filter (#623)', () => {
  it('is named for what it shows, and pressed while it narrows the list', async () => {
    render(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />)
    await waitFor(() => expect(callAt(0)).toBe('K299ABC'))
    const c = chip()
    expect(c.textContent).toBe('Unconfirmed only')
    expect(c.getAttribute('aria-pressed')).toBe('false')
    expect(c.classList.contains('active')).toBe(false)
    fireEvent.click(c)
    expect(chip().getAttribute('aria-pressed')).toBe('true')
    expect(chip().classList.contains('active')).toBe(true)
  })
})

describe('a contact confirmed while the unconfirmed-only list is on says it left the list (#623)', () => {
  it('FIX: a card marked received says the contact is confirmed and left the list, with Show all', async () => {
    await openUnconfirmed()
    await chooseRowAction('K99ABC', 'QSL', t('logbook.row.qslRcvd.card'))
    await waitFor(() => expect(toasts().map((x) => x.message)).toContain(leftSaid('K99ABC')))
    const said = toasts().find((x) => x.message === leftSaid('K99ABC'))!
    expect(said.opts?.actionLabel).toBe(t('logbook.filter.unconfirmedOnly.showAll'))
    expect(typeof said.opts?.action).toBe('function')
  })

  it('FIX: Show all turns the chip off and puts the keyboard on that contact in the whole log', async () => {
    await openUnconfirmed()
    await chooseRowAction('K99ABC', 'QSL', t('logbook.row.qslRcvd.card'))
    await waitFor(() => expect(toasts().map((x) => x.message)).toContain(leftSaid('K99ABC')))
    const said = toasts().find((x) => x.message === leftSaid('K99ABC'))!
    ;(document.activeElement as HTMLElement | null)?.blur()
    act(() => said.opts!.action!())
    await waitFor(() => expect(chip().getAttribute('aria-pressed')).toBe('false'))
    // Scrolled to and focused: the whole log's row 200, K99ABC, now confirmed.
    await waitFor(() => expect(document.activeElement).toBe(drawn(WHOLE_LOG_INDEX)))
    expect(callAt(WHOLE_LOG_INDEX)).toBe('K99ABC')
    const scroller = document.querySelector('.log-scroll') as HTMLElement
    const rowTop = LIST_AT + WHOLE_LOG_INDEX * ROW_PX
    expect(rowTop, 'the row is below the sticky block').toBeGreaterThanOrEqual(scroller.scrollTop + STICKY_PX)
    expect(rowTop + ROW_PX, 'and above the bottom of the view').toBeLessThanOrEqual(scroller.scrollTop + 600)
  })

  it('FIX: the edit form ticking the card received says the same', async () => {
    await openUnconfirmed()
    vi.mocked(api.editQsoById).mockImplementation(async (ref) => {
      const rows = engine.log as LoggedQso[]
      const row = { ...rows.find((r) => r.id === ref.id)!, confirmed: true, awardConfirmed: true }
      engine.log = rows.map((r) => (r.id === ref.id ? row : r))
      engine.revision += 1
      return { kind: 'applied', current: { row, editKey: 'e' } } as api.RowAnswer
    })
    fireEvent.click(screen.getByRole('button', { name: t('logbook.row.edit', { call: 'K99ABC' }) }))
    fireEvent.click(await screen.findByLabelText(t('logbook.field.qslCard.label')))
    fireEvent.click(screen.getByRole('button', { name: t('logbook.form.save') }))
    await waitFor(() => expect(toasts().map((x) => x.message)).toContain(leftSaid('K99ABC')))
  })

  it('says nothing of the sort with the chip off: the contact stays on screen', async () => {
    render(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />)
    await waitFor(() => expect(callAt(0)).toBe('K299ABC'))
    act(() => {
      const s = document.querySelector('.log-scroll') as HTMLElement
      s.scrollTop = LIST_AT + 195 * ROW_PX
      s.dispatchEvent(new Event('scroll'))
    })
    await waitFor(() => expect(callAt(WHOLE_LOG_INDEX)).toBe('K99ABC'))
    await chooseRowAction('K99ABC', 'QSL', t('logbook.row.qslRcvd.card'))
    await waitFor(() => expect(toasts().map((x) => x.message)).toContain(t('logbook.qsl.cardMarked', { call: 'K99ABC' })))
    expect(toasts().map((x) => x.message)).not.toContain(leftSaid('K99ABC'))
  })

  it('says nothing of the sort for a mark that does not confirm (a QSL request sent)', async () => {
    await openUnconfirmed()
    await chooseRowAction('K99ABC', 'QSL', t('logbook.row.qslSent.bureau'))
    await waitFor(() => expect(vi.mocked(toast.pushToast)).toHaveBeenCalled())
    expect(toasts().map((x) => x.message)).not.toContain(leftSaid('K99ABC'))
  })
})

describe('Show all lands on the contact, or says why it cannot (#623)', () => {
  it('FIX: a Show all the chip overtook before the contact was found does not move the keyboard later', async () => {
    // The place of the contact in the whole log is held back, and the chip is turned on again before
    // it comes: Show all is withdrawn. A later chip-off by hand must not jump to that old contact.
    const answer = vi.mocked(api.askLog).getMockImplementation()!
    let release = () => {}
    const held = new Promise<void>((r) => (release = r))
    vi.mocked(api.askLog).mockImplementation(async (q: LogQuestion) => {
      if (q.kind === 'locate') await held
      return answer(q)
    })
    try {
      await openUnconfirmed()
      await chooseRowAction('K99ABC', 'QSL', t('logbook.row.qslRcvd.card'))
      await waitFor(() => expect(toasts().map((x) => x.message)).toContain(leftSaid('K99ABC')))
      const said = toasts().find((x) => x.message === leftSaid('K99ABC'))!
      act(() => said.opts!.action!())
      await waitFor(() => expect(chip().getAttribute('aria-pressed')).toBe('false'))
      fireEvent.click(chip())
      await waitFor(() => expect(callAt(0)).toBe('K98ABC'))
      release()
      ;(document.activeElement as HTMLElement | null)?.blur()
      const asked = vi.mocked(api.askLog).mock.calls.length
      fireEvent.click(chip())
      await waitFor(() => expect(callAt(0)).toBe('K299ABC'))
      await new Promise((r) => setTimeout(r, 300))
      const located = vi.mocked(api.askLog).mock.calls.slice(asked).filter(([q]) => q.kind === 'locate')
      expect(located, 'no contact is looked for after the chip-off by hand').toHaveLength(0)
      expect(document.activeElement).not.toBe(drawn(WHOLE_LOG_INDEX))
    } finally {
      vi.mocked(api.askLog).mockImplementation(answer)
    }
  })

  it('FIX: Show all on a contact the search also hides says so', async () => {
    await openUnconfirmed()
    await chooseRowAction('K99ABC', 'QSL', t('logbook.row.qslRcvd.card'))
    await waitFor(() => expect(toasts().map((x) => x.message)).toContain(leftSaid('K99ABC')))
    const said = toasts().find((x) => x.message === leftSaid('K99ABC'))!
    // The operator searches for something else before pressing Show all.
    fireEvent.change(screen.getByPlaceholderText(t('logbook.search.placeholder')), { target: { value: 'K2' } })
    await waitFor(() => expect(callAt(0)).toBe('K29ABC'))
    act(() => said.opts!.action!())
    await waitFor(() => expect(chip().getAttribute('aria-pressed')).toBe('false'))
    await waitFor(() => expect(toasts().map((x) => x.message)).toContain(t('logbook.filter.unconfirmedOnly.hidden', { call: 'K99ABC' })))
  })
})
