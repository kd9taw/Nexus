// @vitest-environment jsdom
//
// The question at the start when the log's folder is gone, through the station's answers.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogFolderQuestion } from '../api'

const api = vi.hoisted(() => ({
  logFolderQuestion: vi.fn(),
  logFolderTryAgain: vi.fn(),
  logFolderPick: vi.fn(),
  logFolderUse: vi.fn(),
  logFolderStartNew: vi.fn(),
  logFolderOpenThere: vi.fn(),
}))
vi.mock('../api', () => api)

import { LogFolderAsk } from './LogFolderAsk'

const GONE: LogFolderQuestion = {
  why: 'missing',
  folder: '/media/usb/nexus-log',
  detail: null,
  locked: null,
  newLogIn: '/home/op/.config/tempo',
  logInStandard: null,
  kept: 0,
  watching: false,
}
const LOST = 'Nexus cannot find your log'
const TITLES: Record<LogFolderQuestion['why'], string> = {
  missing: LOST,
  noLog: LOST,
  emptied: LOST,
  unreadable: LOST,
  lost: LOST,
  another: 'This is another log',
  notWhole: 'Your log is not complete',
  notSure: 'Your last contacts may be missing',
}
const open = async (q: Partial<LogFolderQuestion> = {}) => {
  api.logFolderQuestion.mockResolvedValue({ ...GONE, ...q })
  render(<LogFolderAsk />)
  await screen.findByRole('heading', { name: TITLES[q.why ?? 'missing'] })
}
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
})
afterEach(cleanup)

describe('the question at the start when the log is gone', () => {
  it('names the folder and offers the three answers, Try again first', async () => {
    await open()
    expect(screen.getByText('/media/usb/nexus-log')).toBeTruthy()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Try again',
      'Choose another folder…',
      'Start a new log…',
    ])
    // The focus comes just after the heading is drawn.
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Try again'))
  })

  it('Try again: still gone says so and stays, and there again starts Nexus', async () => {
    await open()
    api.logFolderTryAgain.mockResolvedValueOnce({ ...GONE, why: 'noLog' })
    await press('Try again')
    expect(screen.getByRole('alert').textContent).toMatch(/still not there/)
    expect(screen.getByText(/there is no log in it/)).toBeTruthy()
    api.logFolderTryAgain.mockResolvedValueOnce(null)
    await press('Try again')
    expect(screen.getByText('Nexus is starting…')).toBeTruthy()
  })

  it('⛔ a new log is started only by a second press, on a page that names the folder', async () => {
    await open()
    await press('Start a new log…')
    expect(api.logFolderStartNew).not.toHaveBeenCalled()
    expect(screen.getByText('/home/op/.config/tempo')).toBeTruthy()
    expect(document.activeElement?.textContent).toBe('Back')
    api.logFolderStartNew.mockResolvedValue({ did: 'taken' })
    await press('Start a new log there')
    expect(api.logFolderStartNew).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Nexus is starting…')).toBeTruthy()
  })

  it('a picked folder with no log in it is asked about, never taken as it is', async () => {
    await open()
    api.logFolderPick.mockResolvedValue('/data/bare')
    api.logFolderUse.mockResolvedValueOnce({ did: 'noLog', folder: '/data/bare' })
    await press('Choose another folder…')
    expect(api.logFolderUse).toHaveBeenCalledWith('/data/bare', false)
    expect(screen.getByText('There is no log in this folder:')).toBeTruthy()
    api.logFolderUse.mockResolvedValueOnce({ did: 'taken' })
    await press('Start a new log there')
    expect(api.logFolderUse).toHaveBeenLastCalledWith('/data/bare', true)
  })

  it('a cancelled dialog changes nothing, and a refusal is said', async () => {
    await open()
    api.logFolderPick.mockResolvedValueOnce(null)
    await press('Choose another folder…')
    expect(api.logFolderUse).not.toHaveBeenCalled()
    api.logFolderPick.mockResolvedValueOnce('/net/share')
    api.logFolderUse.mockRejectedValueOnce('a network drive')
    await press('Choose another folder…')
    expect(screen.getByRole('alert').textContent).toMatch(/a network drive/)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  it('says that Nexus looks again by itself only when it does', async () => {
    await open()
    expect(screen.queryByText(/looks again every few seconds/)).toBeNull()
    cleanup()
    await open({ watching: true })
    expect(screen.getByText(/starts by itself, with transmit off/)).toBeTruthy()
  })

  it('another log in the place of the station’s: says so, and opens it only on its own button', async () => {
    await open({ why: 'another' })
    expect(screen.getByText(/another log in this folder/)).toBeTruthy()
    expect(api.logFolderOpenThere).not.toHaveBeenCalled()
    api.logFolderOpenThere.mockRejectedValueOnce('gone again')
    await press('Open this log')
    expect(screen.getByRole('alert').textContent).toMatch(/gone again/)
    api.logFolderOpenThere.mockResolvedValueOnce(undefined)
    await press('Open this log')
    expect(screen.getByText('Nexus is starting…')).toBeTruthy()
    cleanup()
    await open()
    expect(screen.queryByRole('button', { name: 'Open this log' }), 'control').toBeNull()
  })

  it('⛔ a log not known to be complete: only its own button opens it, and it says contacts may be missing', async () => {
    for (const [why, says] of [
      ['another', /none of the contacts/],
      ['notWhole', /lacks contacts or changes it had the last time/],
      ['notSure', /cannot tell whether your last contacts are in it/],
    ] as const) {
      await open({ why, watching: false })
      expect(screen.getByText(says), why).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Try again' }).getAttribute('aria-describedby')).toBe('log-folder-try')
      expect(document.getElementById('log-folder-try')?.textContent, why).toMatch(/never opens a log that is not known/)
      expect(document.getElementById('log-folder-there')?.textContent, why).toMatch(/Contacts may be missing/)
      // Try again only looks: the station answers that it is still so, and nothing starts.
      api.logFolderTryAgain.mockResolvedValueOnce({ ...GONE, why })
      await press('Try again')
      expect(api.logFolderOpenThere, why).not.toHaveBeenCalled()
      expect(screen.getByRole('alert').textContent, why).toMatch(
        why === 'another' ? /still not there/ : /still cannot tell that all of your log is there/,
      )
      api.logFolderOpenThere.mockResolvedValueOnce(undefined)
      await press('Open this log')
      expect(screen.getByText('Nexus is starting…'), why).toBeTruthy()
      cleanup()
      api.logFolderOpenThere.mockReset()
    }
  })

  it('asks whether the drive is connected only where no log is in the folder', async () => {
    for (const why of ['missing', 'noLog', 'emptied', 'unreadable'] as const) {
      await open({ why })
      expect(screen.getByText(/network folder connected\?/), why).toBeTruthy()
      cleanup()
    }
    for (const why of ['another', 'notWhole', 'notSure'] as const) {
      await open({ why })
      expect(screen.queryByText(/network folder connected/), why).toBeNull()
      expect(screen.getByText(/^Nexus has opened and changed nothing, and it does not transmit/), why).toBeTruthy()
      cleanup()
    }
  })

  it('a window that may not change the folder offers only what it may do', async () => {
    await open({ locked: 'profile' })
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Try again'])
    cleanup()
    // Another log is chosen in the main window; the station's own, whole or not, opens in any.
    await open({ locked: 'profile', why: 'another' })
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Try again'])
    cleanup()
    await open({ locked: 'profile', why: 'notWhole' })
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Try again', 'Open this log'])
    cleanup()
    await open({ locked: 'env', newLogIn: '/mnt/nas' })
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Try again', 'Start a new log…'])
    expect(screen.getByText(/NEXUS_DATA_DIR/)).toBeTruthy()
    cleanup()
    // The variable's folder has a log: it can be opened, and none is started over it.
    await open({ locked: 'env', newLogIn: null, why: 'another' })
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Try again', 'Open this log'])
  })

  it('says how many contacts other programs sent meanwhile', async () => {
    await open({ kept: 4, why: 'lost', folder: null })
    expect(screen.getByRole('status').textContent).toMatch(/: 4\./)
    expect(screen.getByText(/data-dir\.json/)).toBeTruthy()
  })
})
