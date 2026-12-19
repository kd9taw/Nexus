// @vitest-environment jsdom
//
// THE DECODES PAGE (shell/osnRule.ts, shell/OsnStep.tsx): the one page that asks an operator who already
// shares how their calls end whether Nexus may send the Open Spotting Network what their radio decodes.
// Until they tick and continue here, none of it is sent: their earlier yes was to a text that did not say
// so. Its box is UNTICKED as it opens and the keyboard starts on it; only a tick and Continue is a yes.
// Offered once by its own mark, alone (never in a launch where the step or the band figures page came),
// and never over operating or on a computer driving another station.
//
// This mounts the REAL AppShell with the chrome slice it reads staged per case, as
// AppShell.osnFigures.test.tsx does; `onUse` stands for App's save (App.experience.test.tsx holds what
// that save writes).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EN } from '../i18n'
import { OSN_JOIN, askForHeard, markOsnHeardSeen, readOsnHeardSeen } from './osnRule'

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
vi.mock('./ShellBars', () => ({ GlobalBar: () => null, SectionRow: () => null }))
vi.mock('./SideStage', () => ({ SideStage: () => null }))

import { AppShell } from './AppShell'

const SEEN = 'nexus.shell.osnHeardSeen'
const use = vi.fn(async () => true)
const useFigures = vi.fn(async () => true)
const join = vi.fn(async () => true)
const quiet = vi.fn()
let due: boolean | null = true
let used = false
let figuresDue: boolean | null = false
let paused: boolean | null = false
let consented: boolean | null = true
const shell = () => (
  <AppShell
    tx={{} as never}
    onLaunchQuiet={quiet}
    welcome={{
      changes: [],
      onChooseTheme: () => {},
      onChooseLayout: () => {},
      osn: { onJoin: join, held: false, paused, consented, figures: { due: figuresDue, used: !figuresDue, onUse: useFigures }, heard: { due, used, onUse: use } },
    }}
  >
    <div />
  </AppShell>
)
const page = () => screen.queryByRole('dialog', { name: EN['osn.step.heard.title'] })
const figuresPage = () => screen.queryByRole('dialog', { name: EN['osn.step.figures.title'] })
const box = () => screen.getByRole('checkbox', { name: EN['osn.step.heard.join'] }) as HTMLInputElement
const go = () => fireEvent.click(screen.getByRole('button', { name: EN['osn.step.continue'] }))
const relaunch = () => {
  cleanup()
  return render(shell())
}
const lastQuiet = () => quiet.mock.calls[quiet.mock.calls.length - 1]?.[0]

beforeEach(() => {
  localStorage.clear()
  // An operator sharing how their calls end: set up, the welcome closed, the network's step answered.
  for (const k of ['nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.osnSeen']) localStorage.setItem(k, '1')
  chrome = QUIET
  remote = false
  paused = false
  consented = true
  due = true
  used = false
  figuresDue = false
  for (const f of [use, useFigures, join, quiet]) f.mockClear()
})
afterEach(cleanup)

describe('who is asked (askForHeard)', () => {
  it('only a station that agreed to the network, shares how its calls end, and does not share its decodes', () => {
    const yes = { takePart: true, showScores: false, consented: true }
    expect(askForHeard(yes)).toBe(true)
    expect(askForHeard({ ...yes, sendHeard: false })).toBe(true)
    expect(askForHeard({ ...yes, showScores: true })).toBe(true)
    expect(askForHeard(undefined)).toBe(false)
    expect(askForHeard({ ...yes, takePart: false, showScores: true })).toBe(false)
    expect(askForHeard({ ...yes, consented: false })).toBe(false)
    expect(askForHeard({ takePart: true, showScores: true })).toBe(false)
    expect(askForHeard({ ...yes, sendHeard: true })).toBe(false)
  })
  it('the welcome step’s yes includes the decodes, which its text names, following "Share how my calls end"', () => {
    expect(OSN_JOIN).toEqual({ osn: { takePart: true, showScores: true, consented: true, figures: true, sendHeard: true } })
    expect(askForHeard(OSN_JOIN.osn)).toBe(false)
  })
  it('the mark is its own', () => {
    expect(readOsnHeardSeen()).toBe(false)
    markOsnHeardSeen()
    expect(readOsnHeardSeen()).toBe(true)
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

  it('says every sentence of its text, in its order, with the full account linked, and nothing else', () => {
    render(shell())
    const k = (key: string) => (EN as Record<string, unknown>)[key] as string
    expect(page()?.textContent).toBe(
      ['title', 'what', 'heading', 'sends', 'periods', 'kept', 'only', 'contest'].map((x) => k(`osn.step.heard.${x}`)).join('') +
        k('osn.consent.full') + ' openspotting.org/your-data' + k('osn.consent.removal') +
        k('osn.step.heard.rest') + k('osn.step.heard.join') + k('osn.step.continue') + k('osn.step.heard.unticked'),
    )
    const link = page()?.querySelector('a') as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('https://openspotting.org/your-data')
  })

  const LEAVE: [string, () => void][] = [
    ['Continue with the box unticked', go],
    ['Escape', () => fireEvent.keyDown(page() as HTMLElement, { key: 'Escape' })],
    ['Escape with the box ticked', () => {
      fireEvent.click(box())
      fireEvent.keyDown(page() as HTMLElement, { key: 'Escape' })
    }],
  ]
  it.each(LEAVE)('%s sends nothing new and it does not come back', (_name, leave) => {
    render(shell())
    leave()
    expect(page()).toBeNull()
    expect([use, useFigures, join].map((f) => f.mock.calls.length)).toEqual([0, 0, 0])
    expect(localStorage.getItem(SEEN)).toBe('1')
    relaunch()
    expect(page()).toBeNull()
  })

  it('ticked and continued is the one yes, given once, and marked only once it is saved', async () => {
    let kept: (ok: boolean) => void = () => {}
    use.mockImplementationOnce(() => new Promise((r) => (kept = r)))
    render(shell())
    fireEvent.click(box())
    expect(use).not.toHaveBeenCalled()
    go()
    expect(use).toHaveBeenCalledTimes(1)
    expect([useFigures, join].map((f) => f.mock.calls.length)).toEqual([0, 0])
    expect(localStorage.getItem(SEEN), 'not before the save').toBeNull()
    await act(async () => kept(true))
    expect(localStorage.getItem(SEEN)).toBe('1')
    relaunch()
    expect(page()).toBeNull()
  })

  it('a yes whose save fails is not an answer: it is asked again at the next launch, not at this one', async () => {
    use.mockResolvedValueOnce(false)
    const { rerender } = render(shell())
    fireEvent.click(box())
    await act(async () => go())
    expect(localStorage.getItem(SEEN)).toBeNull()
    rerender(shell())
    expect(page()).toBeNull()
    relaunch()
    expect(page()).not.toBeNull()
  })
})

// An operator who turned the network on in Settings, or whose earlier yes the station counted, is never
// shown the step (`consented`), so has no mark of it. They are asked about the decodes all the same.
describe('an operator who agreed before this launch without ever answering the step', () => {
  beforeEach(() => localStorage.removeItem('nexus.shell.osnSeen'))

  it('is asked about the decodes, alone, and nothing is sent until they answer', () => {
    render(shell())
    expect(screen.queryByRole('dialog', { name: EN['osn.step.title'] })).toBeNull()
    expect(page()).not.toBeNull()
    expect(box().checked).toBe(false)
    expect([use, useFigures, join].map((f) => f.mock.calls.length)).toEqual([0, 0, 0])
  })

  it('is asked once the settings are read, and the launch is not quiet before', () => {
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

  it('a yes first given during this launch, the decodes never answered, does not bring it until the next', () => {
    consented = false
    due = false
    paused = true
    const { rerender } = render(shell())
    paused = false
    // Agreed in Settings: "Show scores" saved first, then "Share how my calls end", whose decodes switch then
    // stands off by itself. A no GIVEN on that switch is the answer (the block below).
    consented = true
    due = true
    rerender(shell())
    expect(page()).toBeNull()
    relaunch()
    expect(page(), 'the next launch').not.toBeNull()
  })
})

// A no on the decodes switch in Settings, saved, is the operator's answer (their ruling): Settings marks the
// page as answered (SettingsPanel.osnHeardNo.test.tsx), while this shell is up.
describe('after a no saved on the decodes switch in Settings', () => {
  it.each([
    ['who had answered the step "Not now"', true],
    ['who never answered the step', false],
  ])('an operator %s is not asked, in that launch or later', async (_name, stepSeen) => {
    if (!stepSeen) localStorage.removeItem('nexus.shell.osnSeen')
    consented = false
    due = false
    paused = true
    const { rerender } = render(shell())
    paused = false
    rerender(shell())
    markOsnHeardSeen()
    consented = true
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
    consented = false
    due = false
    const { rerender } = render(shell())
    consented = true
    due = true
    rerender(shell())
    expect(page()).not.toBeNull()
  })
})

describe('when it is not offered', () => {
  it('not in a launch where the band figures page came: that one first, this one at the next launch', async () => {
    figuresDue = true
    render(shell())
    expect(figuresPage()).not.toBeNull()
    expect(page()).toBeNull()
    go()
    expect(figuresPage()).toBeNull()
    await act(async () => {})
    expect(page(), 'not after it, in the same launch').toBeNull()
    expect(localStorage.getItem(SEEN)).toBeNull()
    relaunch()
    expect(page(), 'the next launch').not.toBeNull()
  })

  it('due both pages without the step’s mark: one a launch, the figures first, each once and unticked', async () => {
    localStorage.removeItem('nexus.shell.osnSeen')
    figuresDue = true
    const seen: string[] = []
    render(shell())
    for (let i = 0; i < 5; i++) {
      const open = [figuresPage() ? 'figures' : '', page() ? 'decodes' : ''].filter(Boolean)
      expect(open.length, 'never two at once').toBeLessThan(2)
      seen.push(open[0] ?? '-')
      if (open.length) {
        expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
        go()
        await act(async () => {})
        expect(screen.queryByRole('dialog'), 'none after it in the same launch').toBeNull()
      }
      relaunch()
      await act(async () => {})
    }
    expect(seen).toEqual(['figures', 'decodes', '-', '-', '-'])
    expect([use, useFigures, join].map((f) => f.mock.calls.length)).toEqual([0, 0, 0])
  })

  it('not in the launch where the network’s own step was answered', () => {
    localStorage.removeItem('nexus.shell.osnSeen')
    consented = false
    render(shell())
    expect(screen.queryByRole('dialog', { name: EN['osn.step.title'] })).not.toBeNull()
    go()
    expect(page()).toBeNull()
    expect(localStorage.getItem(SEEN)).toBeNull()
  })

  it('not once the decodes were shared, however that yes was given', () => {
    due = false
    used = true
    const { rerender } = render(shell())
    expect(localStorage.getItem(SEEN)).toBe('1')
    due = true
    used = false
    rerender(shell())
    expect(page()).toBeNull()
  })

  it('never on a computer driving another station, which keeps no mark of it', () => {
    remote = true
    render(shell())
    expect(page()).toBeNull()
    used = true
    relaunch()
    expect(localStorage.getItem(SEEN)).toBeNull()
  })

  it('not while the station counts as paused for a contest: it waits for the next launch, unmarked', () => {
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

  it('taken away at once, unanswered, when the station goes on the air', () => {
    const { rerender } = render(shell())
    fireEvent.click(box())
    chrome = { ...QUIET, radio: { ...QUIET.radio, transmitting: true } }
    rerender(shell())
    expect(page()).toBeNull()
    expect(use).not.toHaveBeenCalled()
    expect(localStorage.getItem(SEEN)).toBeNull()
  })

  it('the launch is not quiet while the settings that decide it are unread, nor while it is open', () => {
    due = null
    const { rerender } = render(shell())
    expect(quiet).not.toHaveBeenCalledWith(true)
    due = true
    rerender(shell())
    expect(page()).not.toBeNull()
    expect(quiet).not.toHaveBeenCalledWith(true)
    go()
    expect(lastQuiet()).toBe(true)
  })
})
