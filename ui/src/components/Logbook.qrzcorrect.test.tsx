// @vitest-environment jsdom
//
// "Correct at QRZ" — the row action that overwrites QRZ's own copy of ONE contact.
//
// What these hold down is the operator-facing half of the contract; the refusals, the wire
// shapes and the reading of QRZ's answer are the backend's and are tested in
// `tempo_core::qrz_correct`. Here: nothing is sent before the operator has read what changes,
// and QRZ's `RESULT=OK` — which means it added a SECOND copy instead of overwriting — never
// reads as a success on screen.
//
// No test in this tree contacts QRZ: the api module is mocked, so a call that escaped the mock
// would fail rather than reach the network.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { render, waitFor, screen, fireEvent, act, cleanup } from '@testing-library/react'
import { Logbook } from './Logbook'
import * as api from '../api'
import * as toast from '../toast'
import type { LogQuestion } from '../features/logAnswers'
import { t } from '../i18n'
import { menuItem, openRowMenu } from './Logbook.rowMenu.testkit'

// THE BUDGET (2026-10-09). The slowest case here, "renders its own button with its own accessible name", takes 0.26 s
// and 0.54 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than one
// core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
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

/** The log the engine holds: `askLog` answers from it as the engine does (features/logAnswers.testkit). */
const engineLog = vi.hoisted(() => vi.fn())
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, await engineLog())),
    deleteQsoById: noop(), editQsoById: noop(), exportGeneralLog: noop(), importAdif: noop(),
    logOperators: vi.fn(() => Promise.resolve([] as string[])), exportLogForOperator: noop(),
    logActivations: vi.fn(() => Promise.resolve([])), exportLogForActivation: noop(),
    // Empty list => no satellite picker rendered, so this suite's DOM is unchanged.
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    logQso: noop(), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: vi.fn(() => Promise.resolve({})),
    markQslCardById: vi.fn(() => Promise.resolve({})),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
    qrzCorrectPreview: vi.fn(),
    qrzCorrectApply: vi.fn(),
    qrzCorrectUndoMiss: vi.fn(),
  }
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn((run: () => Promise<unknown>) => run()),
}))

function onePhoneContact() {
  return [
    {
      call: 'W1AW', grid: null, band: '20m', freqMhz: 14.25, mode: 'USB',
      rstSent: '59', rstRcvd: '59', name: null, qth: null, comment: null, notes: null,
      country: 'United States', whenUnix: 1_709_303_520,
      confirmed: false, awardConfirmed: false,
      qslRcvd: null, qslSent: null, ota: null, upload: undefined,
    },
  ]
}

const mock = <T,>(f: T) => f as unknown as ReturnType<typeof vi.fn>

/** Click and let the handler's promises settle — these flows are all async. */
async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el)
  })
}

async function renderLog() {
  engineLog.mockResolvedValue(onePhoneContact())
  const r = render(<Logbook defaultBand="20m" defaultFreqMhz={14.25} defaultMode="USB" />)
  await waitFor(() => expect(r.container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
  return r
}

beforeEach(() => {
  // This suite renders the Logbook once per test; without an explicit unmount the previous
  // render's rows stay in the document and every query finds two of everything.
  cleanup()
  vi.clearAllMocks()
})

describe('the row offers a correction, distinctly from the ordinary push', () => {
  it('renders its own button with its own accessible name', async () => {
    await renderLog()
    // In the row's ⋯ menu, as an item of its own.
    const menu = await openRowMenu('W1AW')
    const correct = menuItem(menu, t('logbook.row.menu.qrzCorrect'))
    // Positive control: the ordinary push is a DIFFERENT item in the same menu, so the one
    // above is not simply the push found under a new name.
    const push = menuItem(menu, t('logbook.row.menu.qrz'))
    expect(correct).not.toBe(push)
    expect(correct.textContent).toContain('QRZ')
  })
})

describe('nothing is sent until the operator has read what will change', () => {
  it('previews, shows the callsign, the date and the change, and sends nothing yet', async () => {
    mock(api.qrzCorrectPreview).mockResolvedValue({
      call: 'W1AW',
      date: '2024-03-01',
      confirmation:
        'Correct W1AW at QRZ — the contact of 2024-03-01 at 1432Z.\n\nThis will change:\n  SUBMODE: (not set) → USB\n',
    })
    await renderLog()
    await click(menuItem(await openRowMenu('W1AW'), t('logbook.row.menu.qrzCorrect')))

    await waitFor(() => expect(api.qrzCorrectPreview).toHaveBeenCalledTimes(1))
    // ONE contact, always — the count the backend refuses on is what the UI passes.
    expect(mock(api.qrzCorrectPreview).mock.calls[0][1]).toBe(1)

    const dialog = await screen.findByRole('dialog', { name: 'Correct a contact at QRZ' })
    expect(dialog.textContent).toContain('W1AW')
    expect(dialog.textContent).toContain('2024-03-01')
    expect(dialog.textContent).toContain('SUBMODE')
    // And this is the point: reading is not writing.
    expect(api.qrzCorrectApply).not.toHaveBeenCalled()
  })

  it('cancelling sends nothing at all', async () => {
    mock(api.qrzCorrectPreview).mockResolvedValue({
      call: 'W1AW', date: '2024-03-01', confirmation: 'SUBMODE: (not set) → USB',
    })
    await renderLog()
    await click(menuItem(await openRowMenu('W1AW'), t('logbook.row.menu.qrzCorrect')))
    await screen.findByRole('dialog', { name: 'Correct a contact at QRZ' })
    await click(screen.getByRole('button', { name: 'Cancel' }))

    expect(api.qrzCorrectApply).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Correct a contact at QRZ' })).toBeNull(),
    )
    // Positive control: confirming DOES send — so the absence above is the cancel working.
    mock(api.qrzCorrectApply).mockResolvedValue({ ok: true, message: 'corrected', canRecover: false })
    await click(menuItem(await openRowMenu('W1AW'), t('logbook.row.menu.qrzCorrect')))
    await screen.findByRole('dialog', { name: 'Correct a contact at QRZ' })
    await click(screen.getByRole('button', { name: 'Correct it at QRZ' }))
    await waitFor(() => expect(api.qrzCorrectApply).toHaveBeenCalledTimes(1))
  })

  it('a refusal is reported and no correction is attempted', async () => {
    mock(api.qrzCorrectPreview).mockRejectedValue(
      'This contact has no time of day recorded. QRZ matches on a ±30-minute window…',
    )
    await renderLog()
    await click(menuItem(await openRowMenu('W1AW'), t('logbook.row.menu.qrzCorrect')))

    await waitFor(() => expect(toast.pushToast).toHaveBeenCalled())
    expect(mock(toast.pushToast).mock.calls[0][0]).toContain('no time of day')
    expect(mock(toast.pushToast).mock.calls[0][1]).toBe('error')
    expect(api.qrzCorrectApply).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Correct a contact at QRZ' })).toBeNull()
  })
})

describe('QRZ inserting a duplicate is shown as a failure, never a success', () => {
  it('reports the miss and offers to delete exactly the record QRZ added', async () => {
    mock(api.qrzCorrectPreview).mockResolvedValue({
      call: 'W1AW', date: '2024-03-01', confirmation: 'SUBMODE: (not set) → USB',
    })
    // This is QRZ's RESULT=OK: it did not overwrite, it inserted a SECOND copy.
    mock(api.qrzCorrectApply).mockResolvedValue({
      ok: false,
      message:
        'QRZ did NOT correct W1AW on 2024-03-01 at 1432Z. … QRZ added a SECOND copy. The new record is QRZ log id 130877825. Nothing has been deleted yet.',
      canRecover: true,
    })
    await renderLog()
    await click(menuItem(await openRowMenu('W1AW'), t('logbook.row.menu.qrzCorrect')))
    await screen.findByRole('dialog', { name: 'Correct a contact at QRZ' })
    await click(screen.getByRole('button', { name: 'Correct it at QRZ' }))

    const dialog = await screen.findByRole('dialog', { name: 'Correct a contact at QRZ' })
    await waitFor(() => expect(dialog.textContent).toContain('SECOND copy'))
    expect(dialog.textContent).toContain('130877825')
    expect(dialog.textContent).toContain('Nothing has been deleted yet')

    // The recovery is OFFERED, never taken on its own — QRZ's delete is permanent.
    const recover = screen.getByRole('button', { name: 'Delete the duplicate QRZ added' })
    expect(api.qrzCorrectUndoMiss).not.toHaveBeenCalled()
    // Refused once (no key), then done. Each time it is the duplicate this message names, not the last one missed
    // in any window.
    mock(api.qrzCorrectUndoMiss).mockRejectedValueOnce('No QRZ Logbook API key stored').mockResolvedValue('Deleted the duplicate QRZ added for W1AW…')
    await click(recover)
    await waitFor(() => expect(dialog.textContent).toContain('No QRZ Logbook API key stored'))
    await click(screen.getByRole('button', { name: 'Delete the duplicate QRZ added' }))
    await waitFor(() => expect(api.qrzCorrectUndoMiss).toHaveBeenCalledTimes(2))
    for (const [message] of mock(api.qrzCorrectUndoMiss).mock.calls) expect(message).toContain('QRZ log id 130877825')
  })

  it('a real replace reports success and offers no deletion', async () => {
    // The positive control for the test above: the same flow with QRZ's RESULT=REPLACE.
    mock(api.qrzCorrectPreview).mockResolvedValue({
      call: 'W1AW', date: '2024-03-01', confirmation: 'SUBMODE: (not set) → USB',
    })
    mock(api.qrzCorrectApply).mockResolvedValue({
      ok: true,
      message: "QRZ's copy of W1AW on 2024-03-01 at 1432Z is corrected.",
      canRecover: false,
    })
    await renderLog()
    await click(menuItem(await openRowMenu('W1AW'), t('logbook.row.menu.qrzCorrect')))
    await screen.findByRole('dialog', { name: 'Correct a contact at QRZ' })
    await click(screen.getByRole('button', { name: 'Correct it at QRZ' }))

    const dialog = await screen.findByRole('dialog', { name: 'Correct a contact at QRZ' })
    await waitFor(() => expect(dialog.textContent).toContain('is corrected'))
    expect(screen.queryByRole('button', { name: 'Delete the duplicate QRZ added' })).toBeNull()
  })
})
