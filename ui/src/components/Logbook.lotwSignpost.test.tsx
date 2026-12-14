// @vitest-environment jsdom
//
// The Logbook's LoTW signpost. A new operator looks for LoTW where the upload button is and found
// no way to its settings; while LoTW is not set up, that button is Set up LoTW and opens
// Settings ▸ Services ▸ Confirmations ▸ LoTW. It takes the upload button's place, never a place
// of its own on the summary line (which it wrapped onto a second line at the larger text sizes).
// The upload button is back once LoTW is set up, before the settings have been read, and where
// there is no Settings to open.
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
const signpost = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('.log-actions > button.log-lotw-setup')
const upload = (c: HTMLElement) =>
  [...c.querySelectorAll('.log-actions > button')].find((b) => b.textContent === t('logbook.lotw.upload.label')) ?? null
const mounted = (c: HTMLElement) => waitFor(() => expect(c.querySelector('.log-summary')).not.toBeNull())

describe("the Logbook's LoTW signpost", () => {
  it("takes the upload button's place while LoTW is not set up, and opens LoTW in Settings", async () => {
    const onOpenSettings = vi.fn()
    const { container } = render(<Logbook {...BASE} lotwSetUp={false} onOpenSettings={onOpenSettings} />)
    await mounted(container)
    expect(signpost(container)).not.toBeNull()
    expect(signpost(container)!.textContent).toBe(t('logbook.lotw.setup'))
    expect(signpost(container)!.getAttribute('title')).toBe(t('logbook.lotw.setup.title'))
    expect(signpost(container)!.disabled).toBe(false)
    expect(upload(container)).toBeNull()
    // Nothing of it on the summary line, which stays as it was.
    expect(container.querySelector('.log-summary .log-lotw-setup')).toBeNull()
    fireEvent.click(signpost(container)!)
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
    expect(onOpenSettings).toHaveBeenCalledWith(LOTW_SETTINGS_TARGET)
  })

  it('gives the upload button back once LoTW is set up', async () => {
    const { container, rerender } = render(<Logbook {...BASE} lotwSetUp={false} onOpenSettings={() => {}} />)
    await mounted(container)
    expect(signpost(container)).not.toBeNull()
    rerender(<Logbook {...BASE} lotwSetUp onOpenSettings={() => {}} />)
    expect(signpost(container)).toBeNull()
    expect(upload(container)).not.toBeNull()
  })

  it('is not drawn before the settings are read, or where there is no Settings to open', async () => {
    const unread = render(<Logbook {...BASE} onOpenSettings={() => {}} />)
    await mounted(unread.container)
    expect(signpost(unread.container)).toBeNull()
    expect(upload(unread.container)).not.toBeNull()
    unread.unmount()
    const nowhere = render(<Logbook {...BASE} lotwSetUp={false} />)
    await mounted(nowhere.container)
    expect(signpost(nowhere.container)).toBeNull()
    expect(upload(nowhere.container)).not.toBeNull()
  })
})
