// @vitest-environment jsdom
//
// Settings ▸ Logbook ▸ Automatic log copy (#700). The copy itself is Rust's (tempo-app logcopy); this holds
// the section: what it says of the last good copy and of a failed one, what each control calls, and that
// a folder is never picked through the Remote stream or from a computer that drives another station.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import type { LogCopyView } from '../types'
import { t } from '../i18n'
import { LogCopySettings } from './SettingsLogCopy'

const m = vi.hoisted(() => ({
  get: vi.fn(), set: vi.fn(), pick: vi.fn(), now: vi.fn(), stream: vi.fn(() => false), driving: vi.fn(() => false),
}))
vi.mock('../api', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getLogCopy: m.get, setLogCopy: m.set, pickLogCopyFolder: m.pick, logCopyNow: m.now,
}))
vi.mock('../remote-native/stream-input', () => ({ isStreamInput: m.stream }))
vi.mock('../features/durableStore', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  drivesAnotherStation: m.driving,
}))

const OFF: LogCopyView = { on: false, folder: null, last: null, failed: null, kept: null, missing: null, held: 0 }
const FILE = 'Nexus log W9XYZ 3f9a1c.adi'
const ON: LogCopyView = {
  ...OFF,
  on: true,
  folder: 'C:\\Users\\op\\OneDrive\\Funk',
  last: { at: 1_787_000_000, contacts: 1234, path: `C:\\Users\\op\\OneDrive\\Funk\\${FILE}` },
}

const show = async (view: LogCopyView) => {
  m.get.mockResolvedValue(view)
  render(<LogCopySettings />)
  const toggle = screen.getByRole('switch')
  await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false))
  return toggle
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

beforeEach(() => {
  for (const f of [m.get, m.set, m.pick, m.now]) f.mockReset()
  m.stream.mockReturnValue(false)
  m.driving.mockReturnValue(false)
})
afterEach(cleanup)

describe('the automatic log copy in Settings', () => {
  it('is off with no folder at first, and turning it on asks for the folder', async () => {
    const toggle = await show(OFF)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    screen.getByText('No folder chosen yet')
    screen.getByText('No copy made yet.')
    expect(button('Copy now').disabled).toBe(true)
    m.pick.mockResolvedValue(ON)
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
    expect(m.set).not.toHaveBeenCalled()
    screen.getByText(ON.folder!)
  })

  it('a cancelled folder dialog changes nothing', async () => {
    const toggle = await show(OFF)
    m.pick.mockResolvedValue(null)
    fireEvent.click(button('Choose folder…'))
    await waitFor(() => expect(button('Choose folder…').disabled).toBe(false))
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says when the last copy was made, of how many contacts, in which file; off and Copy now call the station', async () => {
    const toggle = await show(ON)
    screen.getByText(new RegExp(`^Last copy: .+ Contacts: ${(1234).toLocaleString()}\\. File: ${FILE}$`))
    m.now.mockResolvedValue(ON)
    fireEvent.click(button('Copy now'))
    await waitFor(() => expect(m.now).toHaveBeenCalledOnce())
    await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false))
    m.set.mockResolvedValue({ ...ON, on: false })
    fireEvent.click(toggle)
    await waitFor(() => expect(m.set).toHaveBeenCalledWith(false))
    await waitFor(() => expect(button('Copy now').disabled).toBe(true))
  })

  it('a failed copy stands beside the last good one, with the reason', async () => {
    await show({ ...ON, failed: { at: 1_787_000_600, why: 'folderGone', detail: 'os error 2' } })
    screen.getByText(/^Last copy: /)
    screen.getByText(/^The newest copy failed \(.+\): The folder is not there\..+ The last good copy is untouched/)
    cleanup()
    await show({ ...ON, failed: { at: 1_787_000_600, why: 'other', detail: 'os error 5' } })
    screen.getByText(/os error 5/)
  })

  it('says which copy was kept, and why', async () => {
    await show({ ...ON, kept: { at: 1_787_000_600, path: '/nas/log/Nexus log W9XYZ 3f9a1c kept 2026-12-22 0716.adi', had: 950, has: 3 } })
    screen.getByText(/the log held 3 contacts and its copy held 950.+ kept as Nexus log W9XYZ 3f9a1c kept 2026-12-22 0716\.adi\./)
  })

  it('says how many contacts the logbook refused, in the words the Export uses, and nothing at none', async () => {
    await show({ ...ON, held: 2 })
    const words = t('logbook.export.lacks.held', { count: 2 }).replace('the export', 'the copy')
    expect(words).toContain('the copy')
    screen.getByText(words)
    cleanup()
    await show(ON)
    expect(screen.queryByText(/the logbook refused/)).toBeNull()
  })

  it('says that the last copy was missing from the folder', async () => {
    await show({ ...ON, missing: { at: 1_787_000_600, path: `/nas/log/${FILE}` } })
    screen.getByText(/^On .+ the earlier copy, Nexus log W9XYZ 3f9a1c\.adi, was not in the folder, so Nexus wrote a new one\./)
  })

  it('a choice the station cannot read is said, and is not shown as off', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const toggle = await show(ON)
      m.get.mockRejectedValue({ why: 'other', detail: 'log-copy.json: Permission denied' })
      await act(() => vi.advanceTimersByTimeAsync(10_000))
      screen.getByText(/could not read .+ log-copy\.json: Permission denied/)
      expect(toggle.getAttribute('aria-checked')).toBe('true')
      m.get.mockResolvedValue(ON)
      await act(() => vi.advanceTimersByTimeAsync(10_000))
      expect(screen.queryByText(/Permission denied/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says a refused folder in the section', async () => {
    await show(ON)
    m.pick.mockRejectedValue({ why: 'nexusFolder', detail: '' })
    fireEvent.click(button('Choose folder…'))
    expect((await screen.findByRole('alert')).textContent).toBe('That folder is Nexus’s own. Choose one outside it.')
  })

  it.each([['the Remote stream', m.stream], ['a computer driving the station', m.driving]])(
    'no folder is picked through %s, and the section says so', async (_, from) => {
      from.mockReturnValue(true)
      const toggle = await show(OFF)
      fireEvent.click(button('Choose folder…'))
      expect((await screen.findByRole('alert')).textContent).toBe('Only at the station itself: this can’t be done through a stream.')
      fireEvent.click(toggle)
      expect(m.pick).not.toHaveBeenCalled()
      cleanup()
      // The control: Copy now is the station's own act, and works from there.
      await show(ON)
      m.now.mockResolvedValue(ON)
      fireEvent.click(button('Copy now'))
      await waitFor(() => expect(m.now).toHaveBeenCalledOnce())
    })
})
