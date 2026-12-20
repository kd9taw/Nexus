// @vitest-environment jsdom
//
// THE BAND FIGURES PAGE (shell/osnRule.ts, shell/OsnStep.tsx): the one page that asks an operator who
// already takes part in the Open Spotting Network whether Nexus may ask it for band figures too. Its box
// is UNTICKED as it opens and the keyboard starts on it; only a tick and Continue is a yes. Offered only
// to an install where the network was agreed to, a switch is on and the figures are not in use, once by
// its own mark, and never over operating or on a computer driving another station.
//
// This mounts the REAL AppShell with the chrome slice it reads staged per case, as AppShell.osn.test.tsx
// does; `onUse` stands for App's save (App.experience.test.tsx holds what that save writes).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EN } from '../i18n'
import { OSN_JOIN, askForFigures, markOsnFiguresSeen, readOsnFiguresSeen } from './osnRule'

const QUIET = {
  mode: 'Normal',
  view: 'awards',
  mycall: 'W9XYZ',
  mygrid: 'EN52wa',
  radio: { transmitting: false, txBusyReason: null as string | null, rigKeyed: false },
  onOpenGuide: () => {},
}
let chrome: typeof QUIET = QUIET
let remote = false
vi.mock('../features/selfFed/shell', () => ({ useShellChrome: () => chrome }))
vi.mock('../features/durableStore', async (actual) => ({ ...(await actual<typeof import('../features/durableStore')>()), drivesAnotherStation: () => remote }))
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

const SEEN = 'nexus.shell.osnFiguresSeen'
const use = vi.fn(async () => true)
const join = vi.fn(async () => true)
const quiet = vi.fn()
let due: boolean | null = true
let used = false
let held = false
let paused: boolean | null = false
let consented: boolean | null | undefined
const shell = () => (
  <AppShell
    tx={{} as never}
    onLaunchQuiet={quiet}
    welcome={{ changes: [], onChooseTheme: () => {}, onChooseLayout: () => {}, osn: { onJoin: join, held, paused, consented, figures: { due, used, onUse: use } } }}
  >
    <div />
  </AppShell>
)
const page = () => screen.queryByRole('dialog', { name: EN['osn.step.figures.title'] })
const step = () => screen.queryByRole('dialog', { name: EN['osn.step.title'] })
const box = () => screen.getByRole('checkbox', { name: EN['osn.step.figures.join'] }) as HTMLInputElement
const go = () => fireEvent.click(screen.getByRole('button', { name: EN['osn.step.continue'] }))
const relaunch = () => {
  cleanup()
  return render(shell())
}
const lastQuiet = () => quiet.mock.calls[quiet.mock.calls.length - 1]?.[0]

beforeEach(() => {
  localStorage.clear()
  // An operator taking part: set up, the welcome closed, the network's step answered.
  for (const k of ['nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.osnSeen']) localStorage.setItem(k, '1')
  chrome = QUIET
  remote = false
  held = false
  paused = false
  consented = undefined
  due = true
  used = false
  for (const f of [use, join, quiet]) f.mockClear()
})
afterEach(cleanup)

describe('who is asked (askForFigures)', () => {
  it('only a station that agreed to the network, has a switch on and does not use the figures', () => {
    const yes = { takePart: true, showScores: true, consented: true }
    expect(askForFigures(yes)).toBe(true)
    expect(askForFigures({ ...yes, takePart: false })).toBe(true)
    expect(askForFigures({ ...yes, showScores: false, figures: false })).toBe(true)
    expect(askForFigures(undefined)).toBe(false)
    expect(askForFigures({ ...yes, takePart: false, showScores: false })).toBe(false)
    expect(askForFigures({ ...yes, consented: false })).toBe(false)
    expect(askForFigures({ takePart: true, showScores: true })).toBe(false)
    expect(askForFigures({ ...yes, figures: true })).toBe(false)
  })
  it('the welcome step’s yes includes the figures, which its text names, so it is never asked again', () => {
    expect(OSN_JOIN).toEqual({ osn: { takePart: true, showScores: true, consented: true, figures: true, sendHeard: true } })
    expect(askForFigures(OSN_JOIN.osn)).toBe(false)
  })
  it('the mark is its own', () => {
    expect(readOsnFiguresSeen()).toBe(false)
    markOsnFiguresSeen()
    expect(readOsnFiguresSeen()).toBe(true)
  })
})

describe('the page', () => {
  it('opens alone and unticked, with the keyboard on its box', () => {
    render(shell())
    expect(page()).not.toBeNull()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(box().checked).toBe(false)
    expect(document.activeElement).toBe(box())
    expect(use).not.toHaveBeenCalled()
  })

  it('says every sentence of the approved text, in its order, and nothing else', () => {
    render(shell())
    expect(page()?.textContent).toBe(
      ['title', 'what', 'heading', 'sends', 'when', 'kept', 'logbook', 'contest', 'rest', 'join']
        .map((k) => (EN as Record<string, unknown>)[`osn.step.figures.${k}`] + (k === 'when' ? ' ' + EN['osn.consent.notices'] : ''))
        .join('') + EN['osn.step.continue'] + EN['osn.step.figures.unticked'],
    )
  })

  const LEAVE: [string, () => void][] = [
    ['Continue with the box unticked', go],
    ['Escape', () => fireEvent.keyDown(page() as HTMLElement, { key: 'Escape' })],
    ['Escape with the box ticked', () => {
      fireEvent.click(box())
      fireEvent.keyDown(page() as HTMLElement, { key: 'Escape' })
    }],
  ]
  it.each(LEAVE)('%s changes nothing and it does not come back', (_name, leave) => {
    render(shell())
    leave()
    expect(page()).toBeNull()
    expect(use).not.toHaveBeenCalled()
    expect(join).not.toHaveBeenCalled()
    expect(localStorage.getItem(SEEN)).toBe('1')
    relaunch()
    expect(page()).toBeNull()
  })

  it('closed by a press outside it changes nothing and it does not come back', async () => {
    render(shell())
    // The dialog listens for a press outside from the task after it opens.
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.pointerDown(document.querySelector('.ui-dialog-overlay') as HTMLElement)
    fireEvent.click(document.querySelector('.ui-dialog-overlay') ?? document.body)
    expect(page()).toBeNull()
    expect(use).not.toHaveBeenCalled()
    expect(localStorage.getItem(SEEN)).toBe('1')
  })

  it('a yes whose save fails is not an answer: it is asked again at the next launch, not at this one', async () => {
    use.mockResolvedValueOnce(false)
    const { rerender } = render(shell())
    fireEvent.click(box())
    await act(async () => go())
    expect(use).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(SEEN)).toBeNull()
    rerender(shell())
    expect(page()).toBeNull()
    expect(lastQuiet()).toBe(true)
    relaunch()
    expect(page()).not.toBeNull()
    // Saved this time, and marked only once it is.
    let kept: (ok: boolean) => void = () => {}
    use.mockImplementationOnce(() => new Promise((r) => (kept = r)))
    fireEvent.click(box())
    go()
    expect(localStorage.getItem(SEEN), 'not before the save').toBeNull()
    await act(async () => kept(true))
    expect(localStorage.getItem(SEEN)).toBe('1')
  })

  it('ticked and continued is the one yes, given once', async () => {
    render(shell())
    fireEvent.click(box())
    expect(use).not.toHaveBeenCalled()
    await act(async () => go())
    expect(use).toHaveBeenCalledTimes(1)
    expect(join).not.toHaveBeenCalled()
    expect(page()).toBeNull()
    relaunch()
    expect(page()).toBeNull()
  })
})

describe('when it is not offered', () => {
  it('not once the figures were in use: whoever stops them has had the question', () => {
    due = false
    used = true
    const { rerender } = render(shell())
    due = true
    used = false
    rerender(shell())
    expect(page()).toBeNull()
    relaunch()
    expect(page()).toBeNull()
  })
  it('a computer driving another station keeps no mark of that station’s use', () => {
    remote = true
    due = false
    used = true
    render(shell())
    expect(localStorage.getItem(SEEN)).toBeNull()
  })
  it('not to a station it does not concern, nor one that has seen it, nor without a callsign and locator', () => {
    due = false
    render(shell())
    expect(page()).toBeNull()
    due = true
    chrome = { ...QUIET, mygrid: '' }
    relaunch()
    expect(page()).toBeNull()
    chrome = QUIET
    markOsnFiguresSeen()
    relaunch()
    expect(page()).toBeNull()
    expect(use).not.toHaveBeenCalled()
  })

  it('never on a computer driving another station', () => {
    remote = true
    render(shell())
    expect(page()).toBeNull()
    expect(localStorage.getItem(SEEN)).toBeNull()
  })

  const BUSY: [string, typeof QUIET][] = [
    ['a contest is running', { ...QUIET, mode: 'fieldDay' }],
    ['the station transmits', { ...QUIET, radio: { ...QUIET.radio, transmitting: true } }],
    ['the rig is keyed', { ...QUIET, radio: { ...QUIET.radio, rigKeyed: true } }],
    ['another transmission holds the rig', { ...QUIET, radio: { ...QUIET.radio, txBusyReason: 'tune' } }],
  ]
  it.each(BUSY)('not while %s: it waits for the next launch, unmarked', (_name, busy) => {
    chrome = busy
    const { rerender } = render(shell())
    expect(page()).toBeNull()
    chrome = QUIET
    rerender(shell())
    expect(page(), 'not later in the same launch').toBeNull()
    expect(localStorage.getItem(SEEN)).toBeNull()
    relaunch()
    expect(page(), 'the next launch').not.toBeNull()
  })
  it.each(BUSY)('taken away at once, unanswered, when %s', (_name, busy) => {
    const { rerender } = render(shell())
    fireEvent.click(box())
    chrome = busy
    rerender(shell())
    expect(page()).toBeNull()
    expect(use).not.toHaveBeenCalled()
    expect(localStorage.getItem(SEEN)).toBeNull()
  })

  it('not while the station counts as paused for a contest, entered or not: it waits for the next launch, unmarked', () => {
    paused = true
    const { rerender } = render(shell())
    expect(page()).toBeNull()
    expect(lastQuiet()).toBe(true)
    paused = false
    rerender(shell())
    expect(page(), 'not later in the same launch').toBeNull()
    expect(localStorage.getItem(SEEN)).toBeNull()
    relaunch()
    expect(page(), 'the next launch').not.toBeNull()
  })
  it('taken away at once, unanswered, when the station becomes paused for a contest', () => {
    const { rerender } = render(shell())
    fireEvent.click(box())
    paused = true
    rerender(shell())
    expect(page()).toBeNull()
    expect(use).not.toHaveBeenCalled()
    expect(localStorage.getItem(SEEN)).toBeNull()
  })

  it('not over the first run or Settings: it waits until they close', () => {
    held = true
    const { rerender } = render(shell())
    expect(page()).toBeNull()
    held = false
    rerender(shell())
    expect(page()).not.toBeNull()
  })

  it('not in the launch where the network’s own step was answered, whatever the answer', () => {
    localStorage.removeItem('nexus.shell.osnSeen')
    render(shell())
    expect(step()).not.toBeNull()
    expect(page()).toBeNull()
    go()
    expect(step()).toBeNull()
    expect(page()).toBeNull()
    expect(localStorage.getItem(SEEN)).toBeNull()
    relaunch()
    expect(page()).not.toBeNull()
  })
})

// One who turned the network on in Settings, or whose earlier yes the station counted, is never shown the step
// (`consented`), so has no mark of it. They get this page once all the same.
describe('an operator who agreed before this launch without ever answering the step', () => {
  beforeEach(() => {
    localStorage.removeItem('nexus.shell.osnSeen')
    consented = true
  })

  it('gets the page, alone and unticked', () => {
    render(shell())
    expect(step()).toBeNull()
    expect(page()).not.toBeNull()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(box().checked).toBe(false)
    expect([use, join].map((f) => f.mock.calls.length)).toEqual([0, 0])
  })
  it('once: left unticked, it changes nothing and does not come back', async () => {
    render(shell())
    go()
    for (let i = 0; i < 4; i++) {
      relaunch()
      await act(async () => {})
      expect(page()).toBeNull()
    }
    expect(use).not.toHaveBeenCalled()
  })
  it('once the settings are read, and the launch is not quiet before', () => {
    consented = null
    due = null
    paused = null
    const { rerender } = render(shell())
    expect(page()).toBeNull()
    expect(quiet).not.toHaveBeenCalledWith(true)
    consented = true
    due = true
    paused = false
    rerender(shell())
    expect(page()).not.toBeNull()
    expect(quiet).not.toHaveBeenCalledWith(true)
  })
  it('a yes to the network first given during this launch does not bring it until the next', () => {
    consented = false
    due = false
    paused = true
    const { rerender } = render(shell())
    paused = false
    consented = true
    due = true
    rerender(shell())
    expect(page()).toBeNull()
    relaunch()
    expect(page(), 'the next launch').not.toBeNull()
  })
})

describe('the launch is quiet only once the page is gone (App holds its pop-up lines till then)', () => {
  it('not while the settings are unread, nor while it is open; quiet once it is answered', () => {
    due = null
    const { rerender } = render(shell())
    expect(page()).toBeNull()
    expect(quiet).not.toHaveBeenCalledWith(true)
    due = true
    rerender(shell())
    expect(page()).not.toBeNull()
    expect(quiet).not.toHaveBeenCalledWith(true)
    go()
    expect(lastQuiet()).toBe(true)
  })
  it('quiet at once where it is not due, or put off by operating', () => {
    due = false
    render(shell())
    expect(lastQuiet()).toBe(true)
    quiet.mockClear()
    due = true
    chrome = { ...QUIET, mode: 'fieldDay' }
    relaunch()
    expect(lastQuiet()).toBe(true)
  })
})

// A no to the band figures in Settings ("Stop using the band figures"), saved, is the operator's answer (their
// ruling, as for the decodes switch): Settings marks the page as answered (SettingsPanel.osnHeardNo.test.tsx),
// while this shell is up.
describe('after a no saved on the band figures in Settings', () => {
  it.each([
    ['who had answered the step', true],
    ['who agreed without the step', false],
  ])('an operator %s is not asked, in that launch or later', async (_name, stepSeen) => {
    if (!stepSeen) localStorage.removeItem('nexus.shell.osnSeen')
    consented = true
    due = false
    paused = true
    const { rerender } = render(shell())
    paused = false
    rerender(shell())
    markOsnFiguresSeen()
    due = true
    rerender(shell())
    expect(page(), 'the same launch').toBeNull()
    expect(lastQuiet()).toBe(true)
    for (let i = 0; i < 3; i++) {
      relaunch()
      await act(async () => {})
      expect(page(), 'a later launch').toBeNull()
    }
  })
  it('CONTROL: without that answer the same operator is asked', () => {
    consented = true
    due = false
    paused = true
    const { rerender } = render(shell())
    paused = false
    rerender(shell())
    due = true
    rerender(shell())
    expect(page()).not.toBeNull()
  })
})
