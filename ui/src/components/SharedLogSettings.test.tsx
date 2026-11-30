// @vitest-environment jsdom
//
// Settings ▸ App ▸ Shared station log: the operator-facing half of the shared log. What the panel
// says for each part this computer plays (its own log, Home, a Client), that each press asks first
// and calls exactly its one command, that leaving with changes unsent says how many and leaves only
// when told to keep them here, and that the list of changes the station log did not take names each
// contact and why.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { SharedLogSettings } from './SharedLogSettings'
import { ConfirmHost } from '../confirm'
import { EN, t } from '../i18n'
import type { SharedLogNotTaken, SharedLogOverview } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => ({
  sharedLogOverview: vi.fn(),
  sharedLogNotTaken: vi.fn(),
  shareStationLog: vi.fn(() => Promise.resolve()),
  stopSharingStationLog: vi.fn(() => Promise.resolve()),
  stopLoggingToHome: vi.fn(() => Promise.resolve(0)),
  logToStation: vi.fn(() => Promise.resolve(3)),
}))
vi.mock('../api', () => api)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}))

const overview = (o: Partial<SharedLogOverview>): SharedLogOverview => ({
  role: 'own',
  station: null,
  waiting: 0,
  refused: 0,
  unavailable: null,
  ...o,
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const mount = (o: SharedLogOverview) => {
  api.sharedLogOverview.mockResolvedValue(o)
  return render(
    <>
      <SharedLogSettings />
      <ConfirmHost />
    </>,
  )
}

/** Answer the confirmation that is open with its affirmative button. */
const confirm = async (label: string) => fireEvent.click(await screen.findByRole('button', { name: label }))

describe('Shared station log in Settings', () => {
  it('on its own log: says so, and Share asks first, then makes this computer Home', async () => {
    mount(overview({}))
    expect(await screen.findByText(EN['settings.sharedLog.own'] as string)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: EN['settings.sharedLog.share'] as string }))
    expect(await screen.findByText(EN['settings.sharedLog.share.confirm.title'] as string)).toBeTruthy()
    expect(api.shareStationLog).not.toHaveBeenCalled()
    api.sharedLogOverview.mockResolvedValue(overview({ role: 'home' }))
    await confirm(EN['settings.sharedLog.share.confirm.yes'] as string)
    await waitFor(() => expect(api.shareStationLog).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(EN['settings.sharedLog.home'] as string)).toBeTruthy()
  })

  it('at Home: Stop sharing asks first and calls only its command', async () => {
    mount(overview({ role: 'home' }))
    fireEvent.click(await screen.findByRole('button', { name: EN['settings.sharedLog.stop'] as string }))
    await confirm(EN['settings.sharedLog.stop.confirm.yes'] as string)
    await waitFor(() => expect(api.stopSharingStationLog).toHaveBeenCalledTimes(1))
    expect(api.shareStationLog).not.toHaveBeenCalled()
  })

  it('on a Client: what waits and what was not taken; leaving with changes unsent says how many', async () => {
    const listed: SharedLogNotTaken[] = [
      { n: 3, why: 'changed', call: 'W1AW', band: '20m', whenUnix: 1_782_000_000, atUnix: 1_782_000_100 },
      { n: 4, why: 'gone', call: 'K1ABC', band: '40m', whenUnix: 1_782_000_000, atUnix: 1_782_000_200 },
    ]
    api.sharedLogNotTaken.mockResolvedValue(listed)
    api.stopLoggingToHome.mockResolvedValueOnce(2).mockResolvedValueOnce(0)
    mount(overview({ role: 'client', station: 'x', waiting: 2, refused: 2 }))
    expect(await screen.findByText(EN['settings.sharedLog.client'] as string)).toBeTruthy()
    expect(screen.getByText(t('settings.sharedLog.waiting', { count: 2 }))).toBeTruthy()
    // The list of what was not taken: each contact, and why.
    fireEvent.click(screen.getByRole('button', { name: t('settings.sharedLog.notTaken', { count: 2 }) }))
    expect(await screen.findByText(/W1AW/)).toBeTruthy()
    expect(screen.getByText(EN['settings.sharedLog.notTaken.changed'] as string)).toBeTruthy()
    expect(screen.getByText(EN['settings.sharedLog.notTaken.gone'] as string)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: EN['settings.sharedLog.notTaken.close'] as string }))
    // Leaving: refused for two waiting, then left only when told to keep them here.
    fireEvent.click(screen.getByRole('button', { name: EN['settings.sharedLog.leave'] as string }))
    await waitFor(() => expect(api.stopLoggingToHome).toHaveBeenCalledWith(false))
    expect(await screen.findByText(t('settings.sharedLog.leave.waiting.title', { count: 2 }))).toBeTruthy()
    await confirm(EN['settings.sharedLog.leave.keepHere'] as string)
    await waitFor(() => expect(api.stopLoggingToHome).toHaveBeenLastCalledWith(true))
  })

  it('a log that cannot be shared says why and offers nothing to press', async () => {
    mount(overview({ unavailable: 'x' }))
    expect(await screen.findByText(EN['settings.sharedLog.unavailable'] as string)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('Logging to another computer’s log', () => {
  it('pairs for logging with the address and code typed, asked first, then reads the part again', async () => {
    mount(overview({}))
    fireEvent.change(await screen.findByLabelText(EN['settings.sharedLog.join.address'] as string), {
      target: { value: '192.168.1.20' },
    })
    fireEvent.change(screen.getByLabelText(EN['settings.sharedLog.join.code'] as string), {
      target: { value: '0123 4567 89ab cdef' },
    })
    api.sharedLogOverview.mockResolvedValue(overview({ role: 'client', station: 'x', lane: true }))
    fireEvent.click(screen.getByRole('button', { name: EN['settings.sharedLog.join'] as string }))
    expect(api.logToStation).not.toHaveBeenCalled()
    await confirm(EN['settings.sharedLog.join.confirm.yes'] as string)
    await waitFor(() => expect(api.logToStation).toHaveBeenCalledWith('192.168.1.20', '0123 4567 89ab cdef'))
    expect(await screen.findByText(EN['settings.sharedLog.client'] as string)).toBeTruthy()
  })

  it('a code made for operating is refused by name, saying which press to make at the station', async () => {
    api.logToStation.mockRejectedValueOnce('codeForOperating')
    mount(overview({}))
    fireEvent.change(await screen.findByLabelText(EN['settings.sharedLog.join.address'] as string), {
      target: { value: '192.168.1.20' },
    })
    fireEvent.change(screen.getByLabelText(EN['settings.sharedLog.join.code'] as string), {
      target: { value: '0123456789abcdef' },
    })
    fireEvent.click(screen.getByRole('button', { name: EN['settings.sharedLog.join'] as string }))
    await confirm(EN['settings.sharedLog.join.confirm.yes'] as string)
    expect((await screen.findByRole('alert')).textContent).toBe(EN['settings.sharedLog.join.error.codeForOperating'])
  })

  it('says how the lane stands: copying, connected, or away with worked-before as of a time', async () => {
    mount(overview({ role: 'client', station: 'x', lane: true, copying: [41_200, 150_000] }))
    expect(await screen.findByText(t('settings.sharedLog.state.copying', { done: '41200', of: '150000' }))).toBeTruthy()
    cleanup()
    mount(overview({ role: 'client', station: 'x', lane: true, connected: true }))
    expect(await screen.findByText(EN['settings.sharedLog.state.connected'] as string)).toBeTruthy()
    cleanup()
    mount(overview({ role: 'client', station: 'x', lane: true, fedUnix: 1_782_000_000 }))
    expect(await screen.findByText(EN['settings.sharedLog.state.away'] as string)).toBeTruthy()
    expect(screen.getByText(/2026-06-21 00:00Z/)).toBeTruthy()
    cleanup()
    mount(overview({ role: 'client', station: 'x', lane: true, refusedBy: 'notLogging' }))
    expect(await screen.findByText(EN['settings.sharedLog.state.notLogging'] as string)).toBeTruthy()
  })
})
