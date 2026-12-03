// @vitest-environment jsdom
//
// THE START'S REOPEN: which windows open again, in what order, without the keyboard, and the one-line notice.
// The pure decision (`windowsToOpenAtStart`) and the routine (`reopenWindowsAtStart`) against a mocked shell.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const calls: string[] = []
let remembered: unknown = []
let moved: unknown = 0

vi.mock('../api', () => ({
  windowsToReopen: vi.fn(async () => {
    calls.push('list')
    return remembered
  }),
  openPanelWindow: vi.fn(async (name: string, opts?: { quiet?: boolean }) => {
    calls.push(`open:${name}:${opts?.quiet === true ? 'quiet' : 'focus'}`)
    if (name === 'broken') throw new Error('no window')
  }),
  windowsMovedToThisScreen: vi.fn(async () => moved),
}))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

import { windowsToOpenAtStart, reopenWindowsAtStart, REOPEN_WINDOWS_KEY, NEEDED_AUTOPOP_KEY } from './windowReopen'
import { pushToast } from '../toast'

const toast = pushToast as unknown as ReturnType<typeof vi.fn>

beforeEach(() => {
  calls.length = 0
  remembered = []
  moved = 0
  localStorage.clear()
  toast.mockClear()
})

const base = { remembered: [] as string[], reopen: true, neededFeature: true, neededTick: true, boards: [] as string[] }

describe('which windows open at start', () => {
  it('the windows open at the last quit, the Needed board first by its own tick', () => {
    expect(windowsToOpenAtStart({ ...base, remembered: ['connect', 'needed', 'spots'] })).toEqual([
      'needed',
      'connect',
      'spots',
    ])
  })

  it('promise 18: with the switch off nothing reopens, and the Needed tick still decides the Needed board', () => {
    expect(windowsToOpenAtStart({ ...base, reopen: false, remembered: ['connect', 'spots'] })).toEqual(['needed'])
    expect(windowsToOpenAtStart({ ...base, reopen: false, neededTick: false, remembered: ['connect'] })).toEqual([])
  })

  it('promise 20: a Needed tick set off is honoured, even when the board was open at the quit', () => {
    expect(windowsToOpenAtStart({ ...base, neededTick: false, remembered: ['needed', 'spots'] })).toEqual(['spots'])
    // …and with the Needed feature off it never opens.
    expect(windowsToOpenAtStart({ ...base, neededFeature: false, remembered: ['needed'] })).toEqual([])
  })

  it('promise 14: a board that is gone, or not known to be there, opens no window', () => {
    const remembered = ['boardmydxH1', 'boardgone', 'spots']
    expect(windowsToOpenAtStart({ ...base, neededTick: false, remembered, boards: ['boardmydxH1'] })).toEqual([
      'boardmydxH1',
      'spots',
    ])
    expect(windowsToOpenAtStart({ ...base, neededTick: false, remembered, boards: null })).toEqual(['spots'])
  })
})

describe('the reopen at start', () => {
  it('opens each window quiet (the shell keeps the keyboard in the main window), one after another', async () => {
    remembered = ['connect', 'boardmydxH1', 'spots']
    await reopenWindowsAtStart({ neededFeature: true, boards: ['boardmydxH1'] })
    expect(calls).toEqual([
      'list',
      'open:needed:quiet',
      'open:connect:quiet',
      'open:boardmydxH1:quiet',
      'open:spots:quiet',
    ])
  })

  it('a window that cannot open is skipped, and the rest still open', async () => {
    remembered = ['broken', 'spots']
    localStorage.setItem(NEEDED_AUTOPOP_KEY, 'off')
    await reopenWindowsAtStart({ neededFeature: true, boards: [] })
    expect(calls).toEqual(['list', 'open:broken:quiet', 'open:spots:quiet'])
  })

  it('with the switch off the shell is not even asked, and the Needed board still opens by its tick', async () => {
    localStorage.setItem(REOPEN_WINDOWS_KEY, 'off')
    remembered = ['connect']
    await reopenWindowsAtStart({ neededFeature: true, boards: [] })
    expect(calls).toEqual(['open:needed:quiet'])
  })

  it('nothing to open: nothing opened and the main window left alone', async () => {
    localStorage.setItem(NEEDED_AUTOPOP_KEY, 'off')
    remembered = {} // a shell that answered something unexpected
    await reopenWindowsAtStart({ neededFeature: true, boards: [] })
    expect(calls).toEqual(['list'])
  })

  it('promise 21: windows moved to this screen are said once, as a notice that takes no focus, never a dialog', async () => {
    remembered = ['connect', 'spots']
    moved = 2
    await reopenWindowsAtStart({ neededFeature: false, boards: [] })
    expect(toast).toHaveBeenCalledTimes(1)
    const [text, kind] = toast.mock.calls[0]
    expect(kind).toBe('info')
    expect(text).toBe('2 windows were on a monitor that is not connected. They are on this screen for now.')
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull()
  })

  it('no notice when nothing was moved, or the count cannot be read', async () => {
    remembered = ['connect']
    await reopenWindowsAtStart({ neededFeature: false, boards: [] })
    moved = 'nonsense'
    await reopenWindowsAtStart({ neededFeature: false, boards: [] })
    expect(toast).not.toHaveBeenCalled()
  })
})
