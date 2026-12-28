// @vitest-environment jsdom
//
// THE CONTACT READ IN THE LOGBOOK IS THE STATION THE MAPS FOLLOW (features/mapStation), until the Logbook closes. It
// is told to the maps alone: reading a row selects no peer.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, waitFor, cleanup, act } from '@testing-library/react'
import { Logbook } from './Logbook'
import { ConfirmHost } from '../confirm'
import * as api from '../api'
import { mapFollow } from '../features/mapStation'
import { pushToast } from '../toast'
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
const OTHER: LoggedQso = { ...DL, id: 'id-k1', call: 'K1XYZ', whenUnix: 1_700_000_500 }

beforeEach(() => {
  engine.log = [OTHER, DL]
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

describe('reading a row in the Logbook', () => {
  it('tells the maps its call and grid, the next row in its place, and nobody once the Logbook closes', async () => {
    const r = await mounted()
    expect(mapFollow().log).toBeNull()
    await act(async () => rowOf('DL1ABC')!.focus())
    expect(mapFollow().log).toEqual({ call: 'DL1ABC', grid: 'JO31AB' })
    await act(async () => rowOf('K1XYZ')!.focus())
    expect(mapFollow().log?.call).toBe('K1XYZ')
    r.unmount()
    expect(mapFollow().log).toBeNull()
  })
})
