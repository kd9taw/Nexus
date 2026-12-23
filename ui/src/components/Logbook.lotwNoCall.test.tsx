// @vitest-environment jsdom
//
// A LoTW upload signed from the ADIF, with contacts that record no station call. The station sends
// nothing and answers with the question; the window asks it once for the upload and sends the
// answer. Only a yes sends them; anything else leaves them out, uploads the rest and says so.
import { it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { Logbook } from './Logbook'
import { Toasts } from './Toasts'
import { ConfirmHost } from '../confirm'
import { openLogGroup } from './Logbook.testkit'
import { dismissToast, subscribeToasts, type Toast } from '../toast'
import { t } from '../i18n'
import type { LoggedQso, LotwNoCallAnswer, UploadReport } from '../types'
import * as api from '../api'
import type { LogQuestion } from '../features/logAnswers'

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
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    logQso: noop(), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: vi.fn(() => Promise.resolve({})),
    markQslCardById: vi.fn(() => Promise.resolve({})),
    syncLotwReport: noop(), uploadLotwReport: vi.fn(), uploadLotwReportByIds: vi.fn(), qrzPushQso: noop(),
    lotwSatBandFixes: vi.fn(async () => [] as string[]), lotwFixSatBands: vi.fn(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
  }
})

/** One contact LoTW has never had — so the Logbook offers "Upload to LoTW (1)". Written the way
 *  the station sends it (nulls where Rust has `None`), hence the cast. */
const unsent = [
  {
    call: 'K0ABC', grid: 'EN37', band: '20m', freqMhz: 14.074, mode: 'FT8',
    rstSent: '-10', rstRcvd: '-12', name: null, qth: null, comment: null, notes: null,
    country: 'United States', whenUnix: 1_700_000_000,
    confirmed: false, awardConfirmed: false,
    qslRcvd: null, qslSent: null, ota: null, upload: undefined,
  },
] as unknown as LoggedQso[]

let toasts: Toast[] = []
let unsubscribe: () => void = () => {}
beforeEach(() => {
  unsubscribe = subscribeToasts((now) => {
    toasts = now
  })
  engineLog.mockResolvedValue(unsent)
})
afterEach(() => {
  cleanup()
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
  vi.clearAllMocks()
})

/** A station that asks about `count` contacts, then uploads as answered. */
function station(count: number, grid = 'FN31') {
  return async (say?: LotwNoCallAnswer): Promise<UploadReport> => {
    if (!say) return { dispatched: 0, outcome: 'askCall', detail: 'asked', noCall: { count, call: 'KD9TAW', grid } }
    return say.send
      ? { dispatched: 5 + count, outcome: 'pending' }
      : { dispatched: 5, outcome: 'pending', leftNoCall: count }
  }
}
const yes = (count: number, grid = 'FN31') => ({ count, call: 'KD9TAW', grid, send: true })

const open = () =>
  render(
    <>
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />
      <Toasts />
      <ConfirmHost />
    </>,
  )
const press = async () => fireEvent.click(await screen.findByRole('button', { name: /Upload to LoTW \(1\)/ }))
const said = (words: string) => toasts.some((x) => x.message.includes(words))

it('asks once, with how many, the call and the grid, and a yes sends them', async () => {
  vi.mocked(api.uploadLotwReport).mockImplementation(station(12))
  open()
  await press()
  const dialog = await screen.findByRole('dialog')
  expect(dialog.textContent).toContain('12 contacts record no station call. Upload them as KD9TAW?')
  expect(dialog.textContent).toContain('signed with your grid now, FN31')
  expect(dialog.textContent).toContain('Clean up the log ▸ Bulk edit')
  expect(toasts, 'nothing is said before the answer').toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'Upload as KD9TAW' }))
  await screen.findByText(t('logbook.lotw.upload.pending', { count: 17 }))
  expect(vi.mocked(api.uploadLotwReport).mock.calls).toEqual([[], [yes(12)]])
  expect(said('left out')).toBe(false)
})

it('Leave out uploads the rest and says how many were left out', async () => {
  vi.mocked(api.uploadLotwReport).mockImplementation(station(12))
  open()
  await press()
  fireEvent.click(await screen.findByRole('button', { name: 'Leave out' }))
  await screen.findByText(t('logbook.lotw.upload.pending', { count: 5 }))
  await screen.findByText(t('logbook.lotw.noCall.left', { count: 12 }))
  expect(vi.mocked(api.uploadLotwReport).mock.calls[1]).toEqual([{ ...yes(12), send: false }])
})

it('Esc is not a yes', async () => {
  vi.mocked(api.uploadLotwReport).mockImplementation(station(1))
  open()
  await press()
  fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(api.uploadLotwReport).toHaveBeenCalledTimes(2))
  expect(vi.mocked(api.uploadLotwReport).mock.calls[1]).toEqual([{ ...yes(1), send: false }])
})

it('with nothing else to send it says they were left out, not that there is nothing new', async () => {
  vi.mocked(api.uploadLotwReport).mockResolvedValue({ dispatched: 0, outcome: 'none', leftNoCall: 1 })
  open()
  await press()
  await screen.findByText(t('logbook.lotw.noCall.left', { count: 1 }))
  expect(said(t('logbook.lotw.upload.nothingNew'))).toBe(false)
})

it('asks again when the answer no longer fits, and names no grid where none is filled in', async () => {
  vi.mocked(api.uploadLotwReport)
    .mockImplementationOnce(station(1))
    .mockImplementationOnce(() => station(2, '')())
    .mockImplementation(station(2, ''))
  open()
  await press()
  fireEvent.click(await screen.findByRole('button', { name: 'Upload as KD9TAW' }))
  const dialog = await waitFor(() => {
    const d = screen.getByRole('dialog')
    expect(d.textContent).toContain('2 contacts record no station call')
    return d
  })
  expect(dialog.textContent).not.toContain('your grid now')
  fireEvent.click(screen.getByRole('button', { name: 'Upload as KD9TAW' }))
  await screen.findByText(t('logbook.lotw.upload.pending', { count: 7 }))
  expect(vi.mocked(api.uploadLotwReport).mock.calls[2]).toEqual([yes(2, '')])
})

it('the satellite re-upload asks too, with the same contacts', async () => {
  vi.mocked(api.lotwSatBandFixes).mockResolvedValue(['a1', 'b2'])
  const answer = station(1)
  vi.mocked(api.lotwFixSatBands).mockImplementation((_ids, say) => answer(say))
  open()
  await openLogGroup('Sync')
  fireEvent.click(await screen.findByRole('button', { name: t('logbook.lotw.satFix.label', { count: 2 }) }))
  fireEvent.click(await screen.findByRole('button', { name: t('logbook.lotw.satFix.confirm.label') }))
  fireEvent.click(await screen.findByRole('button', { name: 'Upload as KD9TAW' }))
  await waitFor(() => expect(vi.mocked(api.lotwFixSatBands).mock.calls).toEqual([[['a1', 'b2']], [['a1', 'b2'], yes(1)]]))
})
