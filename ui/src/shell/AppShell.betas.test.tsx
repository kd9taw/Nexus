// @vitest-environment jsdom
//
// "WANT TO TRY NEW FEATURES EARLY?" (shell/betaRule.ts, shell/BetaAsk.tsx): who is asked, when, how often, and what
// each answer does. An install from before this version is asked at its first start, a new one at its third; either
// button, Escape or closing settles it for the computer; only Yes turns beta versions on, and only once that was
// saved; it is the last of the launch dialogs, at a start where no other was due; and operating takes it away.
//
// This mounts the REAL AppShell with the chrome slice it reads staged per case, as AppShell.osnInvite.test.tsx does;
// `onYes` stands for App's write (App.betas.test.tsx has the real App).
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { __resetDurableForTest, loadDurable } from '../features/durableStore'

interface Chrome {
  mode: string
  view: string
  mycall: string
  mygrid: string
  radio: { transmitting: boolean; txBusyReason: string | null; rigKeyed: boolean }
  onOpenGuide: () => void
}
const QUIET: Chrome = {
  mode: 'Normal',
  view: 'operate',
  mycall: 'W9XYZ',
  mygrid: 'EN52wa',
  radio: { transmitting: false, txBusyReason: null, rigKeyed: false },
  onOpenGuide: () => {},
}
const ON_AIR: Chrome = { ...QUIET, radio: { transmitting: true, txBusyReason: null, rigKeyed: true } }
let chrome: Chrome | undefined = QUIET
let drives = false

vi.mock('../features/selfFed/shell', () => ({ useShellChrome: () => chrome }))
vi.mock('../features/durableStore', async (actual) => ({ ...(await actual<typeof import('../features/durableStore')>()), drivesAnotherStation: () => drives }))
let file: Record<string, string> = {}
vi.mock('../api', async (actual) => ({
  ...(await actual<typeof import('../api')>()),
  uiStateLoad: async () => ({ ...file }),
  uiStateSave: async (now: Record<string, string>) => {
    file = { ...now }
    return true
  },
}))
vi.mock('./ShellBars', () => ({
  GlobalBar: () => null,
  SectionRow: ({ onOpenWelcome }: { onOpenWelcome?: () => void }) => (
    <button type="button" onClick={onOpenWelcome}>
      help-welcome
    </button>
  ),
}))
vi.mock('./SideStage', () => ({ SideStage: () => null }))

import { AppShell } from './AppShell'

const ANSWERED = 'nexus.shell.betasAnswered'
const STARTS = 'nexus.shell.betasStarts'
const TITLE = 'Want to try new features early?'
const YES = 'Yes, offer me betas'
const NO = 'No, regular versions only'

const onYes = vi.fn(async () => true)
const quiet = vi.fn()
/** What App knows at this launch. */
let betas: { setUp: boolean | null; on: boolean; held: boolean } | undefined
let osn: { paused: boolean | null; consented: boolean | null; figuresDue: boolean | null; held: boolean }
const shell = () => (
  <AppShell
    tx={{} as never}
    onLaunchQuiet={quiet}
    welcome={{
      changes: [],
      onChooseTheme: () => {},
      onChooseLayout: () => {},
      osn: {
        onJoin: async () => true,
        held: osn.held,
        paused: osn.paused,
        consented: osn.consented,
        figures: { due: osn.figuresDue, used: false, onUse: async () => true },
      },
      betas: betas && { ...betas, onYes },
    }}
  >
    <div />
  </AppShell>
)
const ask = () => screen.queryByRole('dialog', { name: TITLE })
const dialogs = () => screen.queryAllByRole('dialog')
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const start = () => {
  cleanup()
  return render(shell())
}

beforeEach(() => {
  localStorage.clear()
  __resetDurableForTest()
  file = {}
  // An install from before this version, past the other launch dialogs.
  for (const key of ['nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen']) localStorage.setItem(key, '1')
  chrome = QUIET
  drives = false
  betas = { setUp: true, on: false, held: false }
  osn = { paused: false, consented: false, figuresDue: false, held: false }
  onYes.mockClear()
  onYes.mockImplementation(async () => true)
  quiet.mockClear()
})
afterEach(cleanup)

describe('1. who is asked at which start', () => {
  it('an install from before this version: at its first start with it, in the decided words', () => {
    start()
    const box = ask()
    expect(box).not.toBeNull()
    expect(box!.textContent).toContain("Beta versions of Nexus bring new features before everybody gets them. They're less tested, so now and then something may not work right.")
    expect(box!.textContent).toContain('You can change this any time in Settings ▸ Nexus itself ▸ App updates.')
    expect([...box!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([YES, NO])
  })

  it('a new install: not in its first start, where the wizard is, nor its second, but its third', () => {
    localStorage.removeItem('nexus.features.wizardSeen')
    betas = { setUp: false, on: false, held: true }
    const { rerender } = start()
    expect(ask()).toBeNull()
    // The wizard done at this very start: still not now.
    localStorage.setItem('nexus.features.wizardSeen', '1')
    betas = { setUp: true, on: false, held: false }
    rerender(shell())
    expect(ask()).toBeNull()
    start()
    expect(ask()).toBeNull()
    start()
    expect(ask()).not.toBeNull()
  })

  it('a start is counted once, though React runs an effect twice while developing', () => {
    localStorage.removeItem('nexus.features.wizardSeen')
    betas = { setUp: false, on: false, held: false }
    for (let i = 0; i < 2; i++) {
      cleanup()
      render(<StrictMode>{shell()}</StrictMode>)
      expect(ask(), `start ${i + 1}`).toBeNull()
    }
  })

  it('a new install whose wizard stands open again at its third start waits for the next one', () => {
    localStorage.setItem(STARTS, '2')
    betas = { setUp: false, on: false, held: true }
    const { rerender } = start()
    betas = { setUp: true, on: false, held: false }
    rerender(shell())
    expect(ask()).toBeNull()
    start()
    expect(ask()).not.toBeNull()
  })

  it('an install from before, whose browser storage was lost, is no new install', () => {
    localStorage.clear()
    start()
    expect(ask()).not.toBeNull()
  })
})

describe('2. once, and never by accident', () => {
  it.each([
    ['No', () => press(NO)],
    ['Escape', () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })],
  ])('%s is No, for good', (_how, leave) => {
    start()
    expect(ask()).not.toBeNull()
    leave()
    expect(ask()).toBeNull()
    expect(onYes).not.toHaveBeenCalled()
    start()
    expect(ask()).toBeNull()
  })

  it('a click outside is No, for good', async () => {
    start()
    // Radix listens for a press outside from the next turn on.
    await act(async () => new Promise((done) => setTimeout(done, 5)))
    fireEvent.pointerDown(document.querySelector('.ui-dialog-overlay')!, { button: 0, ctrlKey: false })
    fireEvent.click(document.querySelector('.ui-dialog-overlay') ?? document.body)
    expect(ask()).toBeNull()
    expect(onYes).not.toHaveBeenCalled()
    start()
    expect(ask()).toBeNull()
  })

  it('Yes settles it for good', async () => {
    start()
    await act(async () => press(YES))
    expect(onYes).toHaveBeenCalledTimes(1)
    expect(ask()).toBeNull()
    start()
    expect(ask()).toBeNull()
  })

  it('no button is ahead of the other: the same looks, and the keyboard on neither', () => {
    start()
    const [yes, no] = [YES, NO].map((name) => screen.getByRole('button', { name }))
    expect(yes.className).toBe(no.className)
    expect(ask()!.contains(document.activeElement), 'the keyboard is in the dialog').toBe(true)
    expect(document.activeElement!.closest('button')).toBeNull()
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
    expect(onYes).not.toHaveBeenCalled()
  })
})

describe('3. not with beta versions on', () => {
  it('is not asked, and not later either when they are turned off: that was an answer', () => {
    betas = { setUp: true, on: true, held: false }
    start()
    expect(ask()).toBeNull()
    betas = { setUp: true, on: false, held: false }
    start()
    expect(ask()).toBeNull()
  })

  it('waits while the settings that say so are unread', () => {
    betas = { setUp: null, on: false, held: false }
    const { rerender } = start()
    expect(ask()).toBeNull()
    expect(quiet).not.toHaveBeenCalledWith(true)
    betas = { setUp: true, on: true, held: false }
    rerender(shell())
    expect(ask()).toBeNull()
    expect(quiet).toHaveBeenLastCalledWith(true)
  })
})

describe('4. at the start only, alone, and never over operating', () => {
  it('waits for the next start where the welcome came at this one', () => {
    localStorage.removeItem('nexus.shell.welcomeSeen')
    start()
    expect(dialogs()).toHaveLength(1)
    expect(ask()).toBeNull()
    press('Start operating')
    expect(ask()).toBeNull()
    start()
    expect(ask()).not.toBeNull()
  })

  it('waits for the next start where an over kept the welcome from opening at this one', () => {
    localStorage.removeItem('nexus.shell.welcomeSeen')
    localStorage.removeItem('nexus.shell.osnFiguresSeen')
    chrome = ON_AIR
    osn.figuresDue = null
    const { rerender } = start()
    chrome = QUIET
    osn.figuresDue = false
    rerender(shell())
    expect(dialogs()).toHaveLength(0)
  })

  it('waits for the next start where the Open Spotting Network step or the band figures page came', () => {
    localStorage.removeItem('nexus.shell.osnSeen')
    localStorage.removeItem('nexus.shell.osnFiguresSeen')
    start()
    expect(dialogs()).toHaveLength(1)
    press('Not now')
    expect(dialogs()).toHaveLength(0)
    osn.figuresDue = true
    osn.consented = true
    start()
    expect(dialogs()).toHaveLength(1)
    press('Continue')
    expect(dialogs()).toHaveLength(0)
    start()
    expect(ask()).not.toBeNull()
  })

  it('waits while it is not known whether another page is due, then lets that page go first', () => {
    localStorage.removeItem('nexus.shell.osnFiguresSeen')
    osn.figuresDue = null
    const { rerender } = start()
    expect(ask()).toBeNull()
    osn.figuresDue = true
    osn.consented = true
    rerender(shell())
    expect(dialogs()).toHaveLength(1)
    expect(ask()).toBeNull()
  })

  it('never over a dialog of somebody else’s, nor after it at this start', () => {
    const other = document.createElement('div')
    other.setAttribute('role', 'dialog')
    document.body.append(other)
    const { rerender } = start()
    expect(ask()).toBeNull()
    other.remove()
    rerender(shell())
    expect(ask()).toBeNull()
    start()
    expect(ask()).not.toBeNull()
  })

  it.each([
    ['on the air', () => { chrome = ON_AIR }],
    ['in a running contest', () => { chrome = { ...QUIET, mode: 'fieldDay' } }],
    ['with contest mode on', () => { osn.paused = true }],
    ['with Settings or a guide open', () => { betas!.held = true }],
  ])('not at a start %s, nor once that has ended, but at the next', (_when, stage) => {
    stage()
    const { rerender } = start()
    expect(ask()).toBeNull()
    chrome = QUIET
    osn.paused = false
    betas!.held = false
    rerender(shell())
    expect(ask()).toBeNull()
    expect(quiet).toHaveBeenLastCalledWith(true)
    start()
    expect(ask()).not.toBeNull()
  })

  it.each([
    ['a transmission', () => { chrome = ON_AIR }],
    ['a contest', () => { osn.paused = true }],
  ])('%s that begins takes it away unanswered, and the next start asks again', (_what, begin) => {
    const { rerender } = start()
    expect(ask()).not.toBeNull()
    begin()
    rerender(shell())
    expect(dialogs()).toHaveLength(0)
    chrome = QUIET
    osn.paused = false
    rerender(shell())
    expect(ask(), 'back in the gap between two overs').toBeNull()
    expect(onYes).not.toHaveBeenCalled()
    start()
    expect(ask()).not.toBeNull()
  })

  it('the launch is not quiet while it is up, so no pop-up line is raised under it', () => {
    start()
    expect(quiet).not.toHaveBeenCalledWith(true)
    press(NO)
    expect(quiet).toHaveBeenLastCalledWith(true)
  })
})

describe('5. a Yes that was not saved', () => {
  it('is no answer: asked again at the next start, not at this one', async () => {
    onYes.mockImplementation(async () => false)
    const { rerender } = start()
    await act(async () => press(YES))
    expect(ask()).toBeNull()
    rerender(shell())
    expect(ask()).toBeNull()
    start()
    expect(ask()).not.toBeNull()
  })
})

describe('6. one computer, one answer', () => {
  it('never where App offers no question (a page in a browser, a pop-out), nor on a computer driving another station', () => {
    betas = undefined
    start()
    expect(ask()).toBeNull()
    expect(quiet).toHaveBeenLastCalledWith(true)
    betas = { setUp: true, on: false, held: false }
    drives = true
    start()
    expect(ask()).toBeNull()
    expect(quiet).toHaveBeenLastCalledWith(true)
    drives = false
    start()
    expect(ask()).not.toBeNull()
  })

  it('an answer given in the other radio window takes it away here, with nothing turned on', () => {
    start()
    expect(ask()).not.toBeNull()
    // The other window's write, as the browser tells this one of it.
    act(() => {
      localStorage.setItem(ANSWERED, '1')
      window.dispatchEvent(new StorageEvent('storage', { key: ANSWERED, newValue: '1' }))
    })
    expect(ask()).toBeNull()
    expect(onYes).not.toHaveBeenCalled()
  })

  it('a computer whose browser storage cannot be read is not asked', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      start()
      expect(ask()).toBeNull()
    } finally {
      read.mockRestore()
    }
  })
})

describe('7. a restored settings backup', () => {
  /** Nexus started anew on the settings folder as it stands. */
  const startOnFile = async () => {
    cleanup()
    __resetDurableForTest()
    await loadDurable()
    return render(shell())
  }
  it('made before the answer does not ask again', async () => {
    await startOnFile()
    press(NO)
    file = {}
    await startOnFile()
    expect(ask()).toBeNull()
  })

  it('made after it, restored on another computer, does not ask there', async () => {
    await startOnFile()
    press(NO)
    // The answer is on its way to the folder the backup is made from: a quarter of a second.
    await act(async () => new Promise((done) => setTimeout(done, 400)))
    expect(file[ANSWERED]).toBe('1')
    localStorage.clear()
    await startOnFile()
    expect(ask()).toBeNull()
    // CONTROL: that other computer without the backup is asked.
    file = {}
    localStorage.clear()
    await startOnFile()
    expect(ask()).not.toBeNull()
  })

  it('made with betas on, restored on a new computer: not asked there, nor once they are turned off', async () => {
    // What the station's restore leaves there: the switch on, and the answer in the settings folder.
    file = { [ANSWERED]: '1' }
    betas = { setUp: true, on: true, held: false }
    await startOnFile()
    expect(ask()).toBeNull()
    betas = { setUp: true, on: false, held: false }
    await startOnFile()
    expect(ask()).toBeNull()
  })

  it('made before the question, with betas on, restored on a new computer: asked there, with betas off', async () => {
    // Such a backup brings neither the switch nor an answer. The third start of that new install.
    betas = { setUp: false, on: false, held: false }
    localStorage.setItem(STARTS, '2')
    await startOnFile()
    expect(ask()).not.toBeNull()
    expect(onYes).not.toHaveBeenCalled()
  })
})
