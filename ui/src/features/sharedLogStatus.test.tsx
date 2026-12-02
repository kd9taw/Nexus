// @vitest-environment jsdom
//
// The shared station log in the top bar and the Logbook: nothing on a computer with its own log;
// Home and a Client's lane said in words; and while the station transmits, the pill keeps what it
// showed when the over began (nothing above the transmit strip changes on the air).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { SharedLogPill, SharedLogSummary } from './sharedLogStatus'
import { EN, t } from '../i18n'
import type { SharedLogOverview } from '../types'

const api = vi.hoisted(() => ({ sharedLogOverview: vi.fn() }))
vi.mock('../api', () => api)

const o = (x: Partial<SharedLogOverview>): SharedLogOverview => ({
  role: 'own', station: null, waiting: 0, refused: 0, unavailable: null, ...x,
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('the shared log where the operator looks', () => {
  it('says nothing on a computer with its own log', async () => {
    api.sharedLogOverview.mockResolvedValue(o({}))
    const { container } = render(<><SharedLogPill onAir={false} /><SharedLogSummary /></>)
    await act(async () => { await Promise.resolve() })
    expect(container.textContent).toBe('')
  })

  it('names Home, and a Client with its lane and what waits', async () => {
    api.sharedLogOverview.mockResolvedValue(o({ role: 'home' }))
    render(<SharedLogPill onAir={false} />)
    expect(await screen.findByText(EN['nowbar.sharedLog.home'] as string)).toBeTruthy()
    cleanup()
    api.sharedLogOverview.mockResolvedValue(o({ role: 'client', station: 'x', lane: true, connected: false, waiting: 3, fedUnix: 1_782_000_000 }))
    render(<><SharedLogPill onAir={false} /><SharedLogSummary /></>)
    expect(await screen.findByText(t('nowbar.sharedLog.client.waiting', { count: 3 }))).toBeTruthy()
    expect((await screen.findByRole('status')).textContent).toContain(EN['settings.sharedLog.state.away'] as string)
  })

  it('on the air, keeps what it showed when the over began', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    api.sharedLogOverview.mockResolvedValue(o({ role: 'client', station: 'x', lane: true, connected: true, waiting: 1 }))
    const { rerender } = render(<SharedLogPill onAir={false} />)
    expect(await screen.findByText(t('nowbar.sharedLog.client.waiting', { count: 1 }))).toBeTruthy()
    rerender(<SharedLogPill onAir={true} />)
    api.sharedLogOverview.mockResolvedValue(o({ role: 'client', station: 'x', lane: true, connected: true, waiting: 7 }))
    await act(async () => { vi.advanceTimersByTime(12_000) })
    expect(screen.getByText(t('nowbar.sharedLog.client.waiting', { count: 1 }))).toBeTruthy()
    rerender(<SharedLogPill onAir={false} />)
    await act(async () => { vi.advanceTimersByTime(6_000) })
    expect(await screen.findByText(t('nowbar.sharedLog.client.waiting', { count: 7 }))).toBeTruthy()
  })
})
