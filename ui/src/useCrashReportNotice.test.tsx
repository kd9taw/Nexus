// @vitest-environment jsdom
//
// PROMISE 17 — the after-crash notice never stands on screen while the radio is keyed, and comes back when it
// unkeys. And the rest of its manners: nothing for a run that ended cleanly or without its clean-shutdown line
// (Rust decides what a crash is), nothing for a crash already answered, Report it… opens the report, and
// "Don't ask about this one" keeps that crash from being raised again.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { EN } from './i18n'
import * as api from './api'
import { subscribeToasts, dismissToast, type Toast } from './toast'
import { useCrashReportNotice } from './useCrashReportNotice'

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  problemReportLastRun: vi.fn(),
}))

let toasts: Toast[] = []
let unsub = () => {}
beforeEach(() => {
  localStorage.clear()
  unsub = subscribeToasts((t) => (toasts = t))
  vi.mocked(api.problemReportLastRun).mockReset().mockResolvedValue({ kind: 'panic', crashed: true, marker: '2026-12-02 21:12:03Z' })
})
afterEach(() => {
  cleanup()
  for (const t of toasts) dismissToast(t.id)
  unsub()
})

const notices = () => toasts.filter((t) => t.message === EN['report.notice'])

function Host({ ready = true, onAir, onReport = () => {} }: { ready?: boolean; onAir: boolean; onReport?: () => void }) {
  useCrashReportNotice({ ready, onAir, onReport })
  return null
}
const settle = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0))
})

describe('the after-crash notice', () => {
  it('is not on screen while the radio is keyed, comes when it unkeys, and leaves again if it keys', async () => {
    const { rerender } = render(<Host onAir />)
    await settle()
    expect(notices(), 'keyed: no notice').toHaveLength(0)
    rerender(<Host onAir={false} />)
    await settle()
    expect(notices(), 'unkeyed: the notice').toHaveLength(1)
    rerender(<Host onAir />)
    await settle()
    expect(notices(), 'keyed again: it stands down').toHaveLength(0)
    rerender(<Host onAir={false} />)
    await settle()
    expect(notices(), 'and is back, still unanswered').toHaveLength(1)
  })

  it('waits for the station to be known', async () => {
    const { rerender } = render(<Host ready={false} onAir={false} />)
    await settle()
    expect(api.problemReportLastRun).not.toHaveBeenCalled()
    rerender(<Host onAir={false} />)
    await settle()
    expect(notices()).toHaveLength(1)
  })

  it('says nothing for a run that was not a crash', async () => {
    vi.mocked(api.problemReportLastRun).mockResolvedValue({ kind: 'no-clean-shutdown', crashed: false, marker: null })
    render(<Host onAir={false} />)
    await settle()
    expect(notices()).toHaveLength(0)
  })

  it('Report it… opens the report; Don’t ask keeps that crash from coming back', async () => {
    const onReport = vi.fn()
    render(<Host onAir={false} onReport={onReport} />)
    await settle()
    const [n] = notices()
    expect(n.actionLabel).toBe(EN['report.notice.report'])
    expect(n.secondaryLabel).toBe(EN['report.notice.dontAsk'])
    act(() => n.action!())
    expect(onReport).toHaveBeenCalledTimes(1)
    cleanup()
    // (The pop-up column closes a toast whose action ran; there is none here.)
    for (const t of toasts) dismissToast(t.id)
    // The same crash at the next launch: answered, so nothing.
    render(<Host onAir={false} />)
    await settle()
    expect(notices()).toHaveLength(0)
  })

  it('Not now (✕) keeps nothing: the next launch may ask again', async () => {
    render(<Host onAir={false} />)
    await settle()
    act(() => notices()[0].onClose!())
    cleanup()
    for (const t of toasts) dismissToast(t.id)
    render(<Host onAir={false} />)
    await settle()
    expect(notices()).toHaveLength(1)
  })
})
