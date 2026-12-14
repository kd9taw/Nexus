// @vitest-environment jsdom
//
// The Logbook's LoTW signpost. A new operator looks for LoTW where the upload button is and found
// no way to its settings; while LoTW is not set up, the summary line says so and links to
// Settings ▸ Services ▸ Confirmations ▸ LoTW. It goes once LoTW is set up, is not drawn before the
// settings have been read, and is not drawn where there is no Settings to open.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, cleanup, fireEvent } from '@testing-library/react'
import { Logbook } from './Logbook'
import type { LogQuestion } from '../features/logAnswers'
import { LOTW_SETTINGS_TARGET } from '../features/lotwSetUp'
import { t } from '../i18n'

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

vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, [])),
    deleteQsoById: noop(), exportGeneralLog: noop(), importAdif: noop(), editQsoById: noop(),
    logOperators: vi.fn(() => Promise.resolve([] as string[])), exportLogForOperator: noop(),
    logActivations: vi.fn(() => Promise.resolve([])), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    logQso: noop(), purgeLog: noop(), qrzLookup: noop(), markQslSentById: noop(), markQslCardById: noop(),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
    parkStateReview: vi.fn(async () => []), applyParkStates: noop(),
  }
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn((run: () => Promise<unknown>) => run()),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const BASE = { defaultBand: '20m', defaultFreqMhz: 14.074, defaultMode: 'FT8' } as const
const signpost = (c: HTMLElement) => c.querySelector('.log-summary .log-lotw-setup')
const mounted = (c: HTMLElement) => waitFor(() => expect(c.querySelector('.log-summary')).not.toBeNull())

describe("the Logbook's LoTW signpost", () => {
  it('shows while LoTW is not set up, and its link opens LoTW in Settings', async () => {
    const onOpenSettings = vi.fn()
    const { container } = render(<Logbook {...BASE} lotwSetUp={false} onOpenSettings={onOpenSettings} />)
    await mounted(container)
    expect(signpost(container)).not.toBeNull()
    expect(signpost(container)!.getAttribute('title')).toBe(t('logbook.lotw.setup.title'))
    fireEvent.click(signpost(container)!.querySelector('button')!)
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
    expect(onOpenSettings).toHaveBeenCalledWith(LOTW_SETTINGS_TARGET)
  })

  it('is gone once LoTW is set up', async () => {
    const { container, rerender } = render(<Logbook {...BASE} lotwSetUp={false} onOpenSettings={() => {}} />)
    await mounted(container)
    expect(signpost(container)).not.toBeNull()
    rerender(<Logbook {...BASE} lotwSetUp onOpenSettings={() => {}} />)
    expect(signpost(container)).toBeNull()
  })

  it('is not drawn before the settings are read, or where there is no Settings to open', async () => {
    const unread = render(<Logbook {...BASE} onOpenSettings={() => {}} />)
    await mounted(unread.container)
    expect(signpost(unread.container)).toBeNull()
    unread.unmount()
    const nowhere = render(<Logbook {...BASE} lotwSetUp={false} />)
    await mounted(nowhere.container)
    expect(signpost(nowhere.container)).toBeNull()
  })
})
