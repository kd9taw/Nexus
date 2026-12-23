// @vitest-environment jsdom
//
// The Awards upload buttons sign a chosen set of contacts through the SAME LoTW batch as the
// Logbook's button, so a contact edited or deleted while TQSL signs is skipped here too — the
// case the batch's delete test models is exactly this one. Its counts reach the operator the
// same way: a toast beside the panel's own result line.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AwardsJourney } from './AwardsJourney'
import { Toasts } from './Toasts'
import { dismissToast, subscribeToasts, type Toast } from '../toast'
import { ConfirmHost } from '../confirm'
import { t } from '../i18n'
import { getConfirmationDiagnostics, uploadLotwReportByIds } from '../api'
import type { DiagnosticsReport } from '../types'
import fixture from '../remote-web/__fixtures__/insights.json'

// THE BUDGET (2026-10-09). The slowest case here, "an Awards upload that skipped contacts shows the same…", takes
// 0.20 s and 0.31 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than
// one core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', () => ({
  // The Awards view's own panels (AwardsMore) read these; left reading, they change nothing here.
  getDxccChart: vi.fn(() => new Promise(() => {})),
  getWhatToQsl: vi.fn(() => new Promise(() => {})),
  getPotaActivator: vi.fn(() => new Promise(() => {})),
  getCustomAwards: vi.fn(() => new Promise(() => {})),
  getAwards: vi.fn(async () => fixture.awards),
  getConfirmationDiagnostics: vi.fn(async (): Promise<DiagnosticsReport | null> => null),
  getLogStats: vi.fn(async () => fixture.geography),
  getJourney: vi.fn(async () => { throw new Error('unsupported') }),
  uploadLotwReportByIds: vi.fn(), qrzPushQso: vi.fn(), clublogPushQso: vi.fn(), eqslPushQso: vi.fn(),
}))

/** One contact the diagnostics say LoTW needs — so the panel offers its bulk upload. */
const report = {
  diagnoses: [{ index: 0, id: 'id-0', award: 'DXCC', status: 'actionable', reasons: [{ code: 'R1', confidence: 'high', explanation: 'Upload needed', action: { kind: 'uploadToLotw' } }] }],
  buckets: [{ kind: 'uploadToLotw', count: 1, qsoIndices: [0], qsoIds: ['id-0'] }], oneAway: [], waitingOnPartner: 0, pendingLag: 0,
} as unknown as DiagnosticsReport

let toasts: Toast[] = []
let unsubscribe: () => void = () => {}
beforeEach(() => {
  unsubscribe = subscribeToasts((now) => {
    toasts = now
  })
  vi.mocked(getConfirmationDiagnostics).mockResolvedValue(report)
})
afterEach(() => {
  cleanup()
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
  vi.clearAllMocks()
  localStorage.clear()
})

it('an Awards upload that skipped contacts shows the same counts', async () => {
  vi.mocked(uploadLotwReportByIds).mockResolvedValue({ dispatched: 1, outcome: 'pending', skippedEdited: 0, skippedDeleted: 1 })
  const view = render(
    <>
      <AwardsJourney showGamification={false} />
      <Toasts />
    </>,
  )
  await waitFor(() => expect(view.container.querySelector('.conf-btn-bulk')).toBeTruthy())
  fireEvent.click(view.container.querySelector('.conf-btn-bulk')!)
  // The panel's own result line is the control: the upload ran and was answered.
  await screen.findByText(t('awards.upload.pending', { count: 1 }))
  const said = t('logbook.lotw.skipped.changed', { count: 1 }) + t('logbook.lotw.skipped.deleted', { count: 1 })
  expect(await screen.findByText(said)).toBeTruthy()
  expect(said).toMatch(/^1 QSO changed while TQSL was signing this upload/)
})

it('an Awards upload that recorded every contact adds nothing', async () => {
  vi.mocked(uploadLotwReportByIds).mockResolvedValue({ dispatched: 1, outcome: 'pending' })
  const view = render(
    <>
      <AwardsJourney showGamification={false} />
      <Toasts />
    </>,
  )
  await waitFor(() => expect(view.container.querySelector('.conf-btn-bulk')).toBeTruthy())
  fireEvent.click(view.container.querySelector('.conf-btn-bulk')!)
  await screen.findByText(t('awards.upload.pending', { count: 1 }))
  expect(toasts.filter((x) => x.message.includes('TQSL was signing'))).toHaveLength(0)
})

const noCall = { count: 1, operators: 0, call: 'KD9TAW', grid: 'FN31', ids: ['id-0'] }

it('an Awards upload asks about contacts that record no station call before any is sent', async () => {
  vi.mocked(uploadLotwReportByIds)
    .mockResolvedValueOnce({ dispatched: 0, outcome: 'askCall', noCall })
    .mockResolvedValueOnce({ dispatched: 1, outcome: 'pending' })
  const view = render(
    <>
      <AwardsJourney showGamification={false} />
      <ConfirmHost />
    </>,
  )
  await waitFor(() => expect(view.container.querySelector('.conf-btn-bulk')).toBeTruthy())
  fireEvent.click(view.container.querySelector('.conf-btn-bulk')!)
  fireEvent.click(await screen.findByRole('button', { name: t('logbook.lotw.noCall.send', { count: 1, call: 'KD9TAW' }) }))
  await screen.findByText(t('awards.upload.pending', { count: 1 }))
  expect(vi.mocked(uploadLotwReportByIds).mock.calls).toEqual([[['id-0']], [['id-0'], { ...noCall, send: true }]])
})

it('with those left out and nothing else to send, Awards says they were left out, not "Nothing to upload."', async () => {
  vi.mocked(uploadLotwReportByIds)
    .mockResolvedValueOnce({ dispatched: 0, outcome: 'askCall', noCall })
    .mockResolvedValueOnce({ dispatched: 0, outcome: 'none', leftNoCall: 1 })
  const view = render(
    <>
      <AwardsJourney showGamification={false} />
      <Toasts />
      <ConfirmHost />
    </>,
  )
  await waitFor(() => expect(view.container.querySelector('.conf-btn-bulk')).toBeTruthy())
  fireEvent.click(view.container.querySelector('.conf-btn-bulk')!)
  fireEvent.click(await screen.findByRole('button', { name: t('logbook.lotw.noCall.leave') }))
  await screen.findByText(t('logbook.lotw.noCall.left', { count: 1 }))
  await waitFor(() => expect(view.container.querySelector<HTMLButtonElement>('.conf-btn-bulk')!.disabled).toBe(false))
  expect(document.body.textContent).not.toContain(t('awards.upload.none'))
})

it('an Awards upload whose question is dismissed sends nothing and says nothing', async () => {
  vi.mocked(uploadLotwReportByIds).mockResolvedValue({ dispatched: 0, outcome: 'askCall', noCall })
  const view = render(
    <>
      <AwardsJourney showGamification={false} />
      <ConfirmHost />
    </>,
  )
  await waitFor(() => expect(view.container.querySelector('.conf-btn-bulk')).toBeTruthy())
  const before = view.container.textContent
  fireEvent.click(view.container.querySelector('.conf-btn-bulk')!)
  fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(view.container.querySelector<HTMLButtonElement>('.conf-btn-bulk')!.disabled).toBe(false))
  expect(vi.mocked(uploadLotwReportByIds).mock.calls).toEqual([[['id-0']]])
  expect(toasts).toHaveLength(0)
  expect(view.container.textContent, 'no result line, and no error').toBe(before)
})
