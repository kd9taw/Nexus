// @vitest-environment jsdom
//
// THE LOGBOOK ON A WIDE WINDOW: ONE CLICK ON A CONTACT FILLS THE RIGHT SIDE WITH ITS FULL CARD. The docked
// card used to be a short summary over a large blank, with an "Open card" button that put the full card in a
// pop-up over the window. Where the window holds the table at its useful width AND the full card at its least
// (DOCK_CARD_MIN_REM), the dock IS the full card: the callbook photo, the QRZ page, every box, the call's last
// contacts and the history, saved by the same one writer. Pinned here, through the Logbook as it mounts it:
//   · a click (the row's focus) shows the full card in the dock, with no "Open card" button and no dialog;
//   · a double-click and Enter open no pop-up there: they put the keyboard in the card;
//   · Save is the card's one save (`editQsoById`), from the dock;
//   · moving to another contact with unsaved typing asks first, and keeps the card when told to;
//   · a window that holds only the short dock keeps it, with Open card; a narrow one keeps the pop-up alone.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, waitFor, fireEvent, cleanup, screen, within, act } from '@testing-library/react'
import { Logbook, DOCK_CARD_MIN_REM } from './Logbook'
import { DEFAULT_LOG_COLUMNS, logTableUsefulPx, renderedColumns } from '../features/logColumns'
import { ConfirmHost } from '../confirm'
import * as api from '../api'
import { pushToast } from '../toast'
import { t } from '../i18n'
import type { LogQuestion } from '../features/logAnswers'
import type { LoggedQso } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const engine = vi.hoisted(() => ({ log: [] as unknown[], revision: 1 }))
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) =>
      (await import('../features/logAnswers.testkit')).answerAs(q, engine.log as LoggedQso[], engine.revision),
    ),
    deleteQsoById: noop(),
    editQsoById: vi.fn(async (target: api.RowRef) => ({
      kind: 'applied',
      current: { row: (engine.log as LoggedQso[]).find((r) => r.id === target.id), editKey: 'k2' },
    })),
    exportGeneralLog: noop(), importAdif: noop(),
    logOperators: vi.fn(async () => [] as string[]), exportLogForOperator: noop(),
    logActivations: vi.fn(async () => []), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    saveTextToDownloads: noop(), logQso: noop(), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: noop(), markQslCardById: noop(), syncLotwReport: noop(), uploadLotwReport: noop(),
    qrzPushQso: noop(), clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
    qsoHistory: vi.fn(async () => []), undoQsoChange: noop(), openQrzPage: noop(),
    getSettings: noop(), downloadLotwReport: noop(), downloadEqslReport: noop(), syncQrz: noop(),
  }
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (run: () => Promise<unknown>) => {
    try {
      return await run()
    } catch {
      return null
    }
  }),
  failureText: (f: string) => f,
}))

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
})
afterEach(cleanup)

/** The contact the card opens on: values a box cannot show exactly, and fields kept as written. */
const DL: LoggedQso = {
  id: 'id-dl', call: 'DL1ABC', grid: 'JO31AB', band: '20m', freqMhz: 14.074123, mode: 'FT8',
  rstSent: '-10', rstRcvd: '-12', name: null, qth: 'Koln', comment: 'line one\nline two', notes: 'dipole',
  state: null, txPower: 50, country: 'Germany', whenUnix: 1_700_000_007, timeOffUnix: 1_700_000_067,
  confirmed: true, awardConfirmed: true, qslRcvd: { card: false, lotw: true, eqsl: false, qrz: false },
  qslSent: { sent: true, via: 'B', dateUnix: 1_700_100_000 },
  ota: { theirProgram: 'SOTA', theirRef: 'DM/NS-001', myProgram: null, myRef: null, iota: null },
  myGrid: 'EN52', myRig: 'FT-710',
  extra: [['CNTY', 'X,Y'], ['CQZ', '14'], ['ITUZ', '28']],
}
/** Earlier contacts with the same call, an hour apart, and others with other calls. */
const earlier = (n: number): LoggedQso => ({
  ...DL, id: `id-dl-${n}`, whenUnix: 1_700_000_007 - 3600 * (n + 1), band: n % 2 ? '40m' : '20m',
  freqMhz: n % 2 ? 7.074 : 14.074, comment: null, extra: [], qslRcvd: { card: false, lotw: false, eqsl: n === 0, qrz: false },
})
const OTHER: LoggedQso = { ...DL, id: 'id-k1', call: 'K1XYZ', whenUnix: 1_700_000_500 }

beforeEach(() => {
  engine.log = [OTHER, DL, ...Array.from({ length: 12 }, (_, n) => earlier(n))]
  engine.revision += 1
  vi.mocked(api.editQsoById)
    .mockReset()
    .mockImplementation(async (target: api.RowRef) => ({
      kind: 'applied',
      current: { row: (engine.log as LoggedQso[]).find((r) => r.id === target.id)!, editKey: 'k2' },
    }) as never)
  vi.mocked(api.qsoHistory).mockResolvedValue([])
  vi.mocked(pushToast).mockClear()
})

async function mounted() {
  const r = render(
    <>
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />
      <ConfirmHost />
    </>,
  )
  await waitFor(() => expect(rowOf('DL1ABC')).not.toBeNull())
  return r
}
const rowOf = (call: string) =>
  [...document.querySelectorAll<HTMLElement>('.logbook-row:not(.head)')].find((r) => r.textContent?.includes(call)) ?? null

/** The window as useViewport publishes it: its size class and its width in the app's own px. */
function windowOf(cls: string, width: number) {
  document.documentElement.setAttribute('data-viewport', cls)
  document.documentElement.style.setProperty('--vw-eff', String(width))
  document.documentElement.style.setProperty('--vh-eff', '1300')
}
afterEach(() => {
  document.documentElement.removeAttribute('data-viewport')
  document.documentElement.style.removeProperty('--vw-eff')
  document.documentElement.style.removeProperty('--vh-eff')
})
const useful = logTableUsefulPx(renderedColumns(DEFAULT_LOG_COLUMNS, false), DEFAULT_LOG_COLUMNS)
/** A window that holds the table and the full card (its least width at Normal text, and the panel's edges). */
const WIDE = useful + DOCK_CARD_MIN_REM * 16 + 56 + 4
const dock = () => screen.getByRole('complementary', { name: 'Contact' })
const dialogCard = () => document.querySelector('.contact-card-dialog')

describe('the Logbook on a wide window: a click fills the right side with the contact’s full card', () => {
  it('shows the full card in the dock on a click: photo place, QRZ page, every box, the last contacts; no Open card, no pop-up', async () => {
    windowOf('xl', WIDE)
    await mounted()
    expect(dock().querySelector('button, input'), 'nothing picked: no control').toBeNull()
    act(() => rowOf('DL1ABC')!.focus())
    const card = await waitFor(() => {
      const c = dock().querySelector<HTMLElement>('.contact-card')
      expect(c, 'the full card, in the dock').not.toBeNull()
      return c!
    })
    expect(within(card).getByLabelText(t('logbook.field.call.label'))).toHaveProperty('value', 'DL1ABC')
    expect(within(card).getByLabelText(t('logbook.field.freq.label'))).toHaveProperty('value', '14.074123')
    expect(card.querySelector('.callcard-qrz'), 'the QRZ page button').not.toBeNull()
    expect(card.querySelector('.callcard-head'), 'the photo and the name').not.toBeNull()
    expect(card.querySelectorAll('.contact-card-recent tbody tr').length, 'the call’s last contacts').toBe(10)
    expect(screen.queryByRole('button', { name: t('logbook.dock.open') }), 'no Open card').toBeNull()
    expect(dialogCard(), 'no pop-up').toBeNull()
  })

  it('a double-click and Enter open no pop-up there: the keyboard goes to the card', async () => {
    windowOf('xl', WIDE)
    await mounted()
    const row = rowOf('DL1ABC')!
    act(() => row.focus())
    await waitFor(() => expect(dock().querySelector('.contact-card')).not.toBeNull())
    fireEvent.doubleClick(row)
    expect(dialogCard()).toBeNull()
    await waitFor(() => expect(dock().contains(document.activeElement), 'the keyboard is in the card').toBe(true))
    act(() => row.focus())
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(dialogCard()).toBeNull()
    await waitFor(() => expect(dock().contains(document.activeElement)).toBe(true))
  })

  it('saves from the dock through the card’s one writer', async () => {
    windowOf('xl', WIDE)
    await mounted()
    act(() => rowOf('DL1ABC')!.focus())
    const card = await waitFor(() => dock().querySelector<HTMLElement>('.contact-card')!)
    await waitFor(() => expect(card).not.toBeNull())
    fireEvent.change(within(dock()).getByLabelText(t('logbook.field.name.label')), { target: { value: 'Hans' } })
    fireEvent.click(within(dock()).getByRole('button', { name: t('logbook.form.save') }))
    await waitFor(() => expect(api.editQsoById).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.editQsoById).mock.calls[0][0]).toMatchObject({ id: 'id-dl' })
    expect(vi.mocked(api.editQsoById).mock.calls[0][1]).toMatchObject({ call: 'DL1ABC', name: 'Hans' })
  })

  it('moving to another contact with unsaved typing asks first, and keeps the card when told to', async () => {
    windowOf('xl', WIDE)
    await mounted()
    act(() => rowOf('DL1ABC')!.focus())
    await waitFor(() => expect(dock().querySelector('.contact-card')).not.toBeNull())
    fireEvent.change(within(dock()).getByLabelText(t('logbook.field.name.label')), { target: { value: 'Hans' } })
    act(() => rowOf('K1XYZ')!.focus())
    const keep = await screen.findByRole('button', { name: t('contactCard.discard.keep') })
    fireEvent.click(keep)
    await waitFor(() => expect(screen.queryByRole('button', { name: t('contactCard.discard.keep') })).toBeNull())
    expect(within(dock()).getByLabelText(t('logbook.field.call.label'))).toHaveProperty('value', 'DL1ABC')
    expect(within(dock()).getByLabelText(t('logbook.field.name.label'))).toHaveProperty('value', 'Hans')
    // (The question gives the keyboard back to the row it was asked for: that return asks nothing.)
    act(() => rowOf('K1XYZ')!.focus())
    expect(screen.queryByRole('button', { name: t('contactCard.discard.keep') })).toBeNull()
    // Asked again on the next move, and told to discard, the card moves on.
    act(() => rowOf('DL1ABC')!.focus())
    act(() => rowOf('K1XYZ')!.focus())
    fireEvent.click(await screen.findByRole('button', { name: t('contactCard.discard.confirm') }))
    await waitFor(() => expect(within(dock()).getByLabelText(t('logbook.field.call.label'))).toHaveProperty('value', 'K1XYZ'))
  })

  it('a window that holds only the short dock keeps it, with Open card; a narrow one keeps the pop-up alone', async () => {
    windowOf('lg', useful + 400)
    await mounted()
    act(() => rowOf('DL1ABC')!.focus())
    expect(dock().querySelector('.contact-card'), 'the short dock').toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('logbook.dock.open') }))
    await waitFor(() => expect(dialogCard()).not.toBeNull())
    cleanup()
    windowOf('sm', 900)
    await mounted()
    expect(screen.queryByRole('complementary', { name: 'Contact' })).toBeNull()
    fireEvent.doubleClick(rowOf('DL1ABC')!)
    await waitFor(() => expect(dialogCard()).not.toBeNull())
  })
})

describe('the contact panel closes with its ✕ (#779)', () => {
  const closeName = 'Close the contact card'
  const close = () => within(dock()).getByRole('button', { name: closeName })
  const gone = () => screen.queryByRole('complementary', { name: 'Contact' })
  /** The short card's window, and the full card's. */
  const SIZES: [string, string, number][] = [
    ['the short card', 'lg', useful + 400],
    ['the full card', 'xl', WIDE],
  ]
  const openOn = async (cls: string, width: number) => {
    windowOf(cls, width)
    await mounted()
    act(() => rowOf('DL1ABC')!.focus())
    await waitFor(() => expect(close()).toBeTruthy())
  }

  it.each(SIZES)('%s: the ✕ takes the panel away, the table has the width again and the row has the keyboard', async (_, cls, width) => {
    await openOn(cls, width)
    const x = close()
    expect(x.tagName).toBe('BUTTON')
    expect(x.classList.contains('pane-close'), 'the look every pane’s ✕ has').toBe(true)
    expect(x.tabIndex, 'reached with Tab').toBe(0)
    act(() => x.focus())
    fireEvent.click(x)
    await waitFor(() => expect(gone()).toBeNull())
    expect(document.querySelector('.log-body')!.classList.contains('docked')).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(rowOf('DL1ABC')))
    expect(rowOf('DL1ABC')!.classList.contains('in-card')).toBe(false)
    // The keyboard coming back to that row (from another window, or with Tab) does not open it again.
    act(() => rowOf('DL1ABC')!.blur())
    act(() => rowOf('DL1ABC')!.focus())
    expect(gone()).toBeNull()
  })

  it.each(SIZES)('%s: a click on the same row opens it again, and so does another contact', async (_, cls, width) => {
    await openOn(cls, width)
    fireEvent.click(close())
    await waitFor(() => expect(gone()).toBeNull())
    fireEvent.click(rowOf('DL1ABC')!)
    await waitFor(() => expect(dock().textContent).toContain('DL1ABC'))
    fireEvent.click(close())
    await waitFor(() => expect(gone()).toBeNull())
    act(() => rowOf('K1XYZ')!.focus())
    await waitFor(() => expect(within(dock()).queryByRole('button', { name: closeName })).not.toBeNull())
    expect(rowOf('K1XYZ')!.classList.contains('in-card')).toBe(true)
  })

  it('picking rows with Ctrl or Shift leaves a closed panel closed', async () => {
    await openOn('lg', useful + 400)
    fireEvent.click(close())
    await waitFor(() => expect(gone()).toBeNull())
    fireEvent.click(rowOf('DL1ABC')!, { ctrlKey: true })
    expect(rowOf('DL1ABC')!.getAttribute('aria-selected')).toBe('true')
    expect(gone()).toBeNull()
  })

  it('with the panel closed, Enter on that row still opens the full card in the dock', async () => {
    await openOn('xl', WIDE)
    fireEvent.click(close())
    await waitFor(() => expect(document.activeElement).toBe(rowOf('DL1ABC')))
    fireEvent.keyDown(rowOf('DL1ABC')!, { key: 'Enter' })
    await waitFor(() => expect(dock().contains(document.activeElement)).toBe(true))
    expect(dialogCard()).toBeNull()
  })

  it('unsaved typing on the full card is asked about first: Keep keeps card and typing, Discard closes it', async () => {
    await openOn('xl', WIDE)
    const name = () => within(dock()).getByLabelText(t('logbook.field.name.label'))
    fireEvent.change(name(), { target: { value: 'Hans' } })
    fireEvent.click(close())
    fireEvent.click(await screen.findByRole('button', { name: t('contactCard.discard.keep') }))
    await waitFor(() => expect(screen.queryByRole('button', { name: t('contactCard.discard.keep') })).toBeNull())
    expect(name()).toHaveProperty('value', 'Hans')
    act(() => close().focus()) // as a real click leaves it: the question is asked from the ✕
    fireEvent.click(close())
    fireEvent.click(await screen.findByRole('button', { name: t('contactCard.discard.confirm') }))
    await waitFor(() => expect(gone()).toBeNull())
    expect(api.editQsoById, 'nothing is saved by closing').not.toHaveBeenCalled()
    // Read once the question has given the keyboard back too, which it does a moment after it closes.
    await act(() => new Promise((r) => setTimeout(r, 100)))
    expect(document.activeElement).toBe(rowOf('DL1ABC'))
    expect(gone()).toBeNull()
    // Opened again, it shows the contact as logged, and moves to another with nothing to ask.
    fireEvent.click(rowOf('DL1ABC')!)
    await waitFor(() => expect(name()).toHaveProperty('value', ''))
    act(() => rowOf('K1XYZ')!.focus())
    expect(screen.queryByRole('button', { name: t('contactCard.discard.keep') })).toBeNull()
  })

  it('Escape is not the panel’s: on the row it clears the picked rows and leaves the panel', async () => {
    await openOn('lg', useful + 400)
    fireEvent.click(rowOf('DL1ABC')!, { ctrlKey: true })
    fireEvent.keyDown(rowOf('DL1ABC')!, { key: 'Escape' })
    expect(rowOf('DL1ABC')!.getAttribute('aria-selected')).toBe('false')
    fireEvent.keyDown(rowOf('DL1ABC')!, { key: 'Escape' })
    expect(gone()).not.toBeNull()
  })
})
