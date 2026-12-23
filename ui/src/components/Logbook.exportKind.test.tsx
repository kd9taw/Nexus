// @vitest-environment jsdom
//
// Which ADIF the Logbook's whole-log and selected-rows exports write (#600).
//
// The full file carries Nexus's own application-defined fields so a backup loads back in with
// nothing lost; a logging program that does not know them may warn on every one. The export row
// offers the choice: the full backup by default, or standard fields only for another logging
// program. The choice reaches the station with the export; the station writes the file
// (crates/tempo-core `plain_export_tests` pin its bytes).
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, fireEvent, cleanup, screen } from '@testing-library/react'
import { openLogGroup } from './Logbook.testkit'
import { Logbook } from './Logbook'
import { t } from '../i18n'
import * as api from '../api'
import type { LogQuestion } from '../features/logAnswers'
import type { LoggedQso } from '../types'

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
})

const engineLog = vi.hoisted(() => vi.fn())
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, await engineLog())),
    exportGeneralLog: vi.fn(async () => ({ text: '<CALL:5>W1AAA<EOR>\n', saving: 0, held: 0 })),
    exportSelectedLog: vi.fn(async () => ({ text: '<CALL:5>W1AAA<EOR>\n', saving: 0, held: 0 })),
    saveTextToDownloads: vi.fn(async () => '/tmp/nexus-log.adi'),
    deleteQsoById: noop(), importAdif: noop(), editQsoById: vi.fn(async () => ({})),
    logOperators: vi.fn(async () => [] as string[]), exportLogForOperator: noop(),
    logActivations: vi.fn(async () => []), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    logQso: vi.fn(async () => ({})), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: noop(), markQslCardById: noop(),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
  }
})

const contact = (call: string, minute: number): LoggedQso =>
  ({
    id: `id-${call}`, call, grid: null, band: '40m', freqMhz: 7.074, mode: 'FT8',
    rstSent: '-10', rstRcvd: '-12', name: null, qth: null, comment: null, notes: null,
    country: null, whenUnix: Math.floor(Date.UTC(2026, 8, 14, 1, minute) / 1000),
    confirmed: false, awardConfirmed: false,
  }) as LoggedQso

async function openLogbook() {
  engineLog.mockResolvedValue([contact('W1AAA', 1), contact('W2BBB', 2)])
  render(<Logbook defaultBand="40m" defaultFreqMhz={7.074} defaultMode="FT8" />)
  await waitFor(() => expect(rowOf('W1AAA')).toBeTruthy())
  await openLogGroup('Export')
  await waitFor(() => expect(adifButton().disabled, 'the log size never reached the export').toBe(false))
}

const rowOf = (call: string) =>
  [...document.querySelectorAll<HTMLElement>('.logbook-row:not(.head)')].find((r) =>
    r.textContent?.includes(call),
  )
const adifButton = () => screen.getByRole('button', { name: 'Export ADIF' }) as HTMLButtonElement
const selectedButton = () =>
  screen.getByRole('button', { name: /^Export selected/ }) as HTMLButtonElement
const kindPicker = () =>
  screen.getByRole('combobox', { name: new RegExp(`^${t('logbook.export.kind.label')}`) }) as HTMLSelectElement

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  localStorage.clear()
})

describe('the ADIF export offers a file for another logging program', () => {
  it('offers the two files, the full backup chosen', async () => {
    await openLogbook()
    const picker = kindPicker()
    expect([...picker.options].map((o) => o.textContent)).toEqual([
      t('logbook.export.kind.backup'),
      t('logbook.export.kind.otherLogger'),
    ])
    expect(picker.selectedOptions[0]?.textContent).toBe(t('logbook.export.kind.backup'))
  })

  it('exports the full backup unless the other file is picked', async () => {
    await openLogbook()
    fireEvent.click(adifButton())
    await waitFor(() => expect(api.exportGeneralLog).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.exportGeneralLog).mock.calls[0]?.[3]).toBe(false)
  })

  it('sends the choice with the whole-log export', async () => {
    await openLogbook()
    fireEvent.change(kindPicker(), { target: { value: 'otherLogger' } })
    fireEvent.click(adifButton())
    await waitFor(() => expect(api.exportGeneralLog).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.exportGeneralLog).mock.calls[0]).toEqual(['adif', '', '', true, undefined])
    await waitFor(() => expect(api.saveTextToDownloads).toHaveBeenCalled())
  })

  it('sends the choice with the selected-rows export, and back to the backup when picked', async () => {
    await openLogbook()
    fireEvent.click(rowOf('W2BBB')!, { ctrlKey: true })
    fireEvent.change(kindPicker(), { target: { value: 'otherLogger' } })
    fireEvent.click(selectedButton())
    await waitFor(() => expect(api.exportSelectedLog).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.exportSelectedLog).mock.calls[0]).toEqual([['id-W2BBB'], true])
    fireEvent.change(kindPicker(), { target: { value: 'backup' } })
    fireEvent.click(selectedButton())
    await waitFor(() => expect(api.exportSelectedLog).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.exportSelectedLog).mock.calls[1]).toEqual([['id-W2BBB'], false])
  })

  it('leaves the CSV export as it was', async () => {
    await openLogbook()
    fireEvent.change(kindPicker(), { target: { value: 'otherLogger' } })
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() => expect(api.exportGeneralLog).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.exportGeneralLog).mock.calls[0]).toEqual(['csv', '', '', false, undefined])
  })
})
