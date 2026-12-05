// @vitest-environment jsdom
//
// THE WELCOME SCREEN (shell/Welcome.tsx, shell/welcomeRule.ts): an operator who used Nexus before this
// layout is shown ONE screen, once, where there were three dialogs in a row and two pop-up lines. It
// holds what changed on this computer, where everything went, and the ways to make Nexus theirs.
// Closing it is for good by any route, it never opens over operating, an operator who already ran this
// layout is not shown it by itself, and it is always under Help.
//
// This mounts the REAL AppShell, which is where it is offered, with the chrome slice it reads (the
// mode, the radio, the screen) staged per case; the bars are left out but for Help's way in.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { EN } from '../i18n'
import { isOnAir } from '../types'
import { useScale } from '../useScale'
import { useZoomResetNotice, type WelcomeAtLaunch } from '../useZoomResetNotice'
import { useScaleFitNotice } from '../useScaleFitNotice'
import { useLayoutOffer } from '../useLayoutOffer'
import { LAYOUT_OFFERED_KEY, __resetLayoutForTests, setLayout } from '../features/layout'
import { pushToast } from '../toast'
import { MOVED_GROUPS, MOVED_ROWS, groupOfScreen, groupsInOrder } from './whatMovedRows'
import { markWelcomeSeen, readWelcomeState, shouldOfferWelcome } from './welcomeRule'
import { welcomeChanges } from './welcomeChanges'
import { RELEASE_NOTES_URL, type WelcomeChange } from './Welcome'

interface Chrome {
  mode: string
  view: string
  radio: { transmitting: boolean; txBusyReason: string | null; rigKeyed: boolean }
  onOpenGuide: () => void
  onOpenWalk?: () => void
  onOpenReport?: () => void
}
const openGuide = vi.fn()
const openWalk = vi.fn()
const openReport = vi.fn()
const QUIET: Chrome = {
  mode: 'Normal',
  view: 'awards',
  radio: { transmitting: false, txBusyReason: null, rigKeyed: false },
  onOpenGuide: openGuide,
  onOpenWalk: openWalk,
  onOpenReport: openReport,
}
const ON_AIR: Chrome = { ...QUIET, radio: { ...QUIET.radio, transmitting: true } }
let chrome: Chrome | undefined = QUIET
let remote = false

vi.mock('../features/selfFed/shell', () => ({ useShellChrome: () => chrome }))
vi.mock('../features/durableStore', async (actual) => ({ ...(await actual<typeof import('../features/durableStore')>()), drivesAnotherStation: () => remote }))
// The bars are not under test; Help's entry is, so the row is its one button.
vi.mock('./ShellBars', () => ({
  GlobalBar: () => null,
  SectionRow: ({ onOpenWelcome }: { onOpenWelcome?: () => void }) => (
    <button type="button" onClick={onOpenWelcome}>
      help-welcome
    </button>
  ),
}))
vi.mock('./SideStage', () => ({ SideStage: () => null }))
vi.mock('../toast', async (actual) => ({ ...(await actual<typeof import('../toast')>()), pushToast: vi.fn() }))

import { AppShell } from './AppShell'

const WIZARD = 'nexus.features.wizardSeen'
const WELCOME = 'nexus.shell.welcomeSeen'
const MOVED = 'nexus.shell.movedSeen'
const LOOK = 'nexus.shell.lookSeen'
const MARKS = [WELCOME, MOVED, LOOK]

const chooseTheme = vi.fn()
const chooseLayout = vi.fn()
const decided = vi.fn()
const closed = vi.fn()
const shell = (changes: WelcomeChange[] = []) => (
  <AppShell tx={{} as never} onWelcomeDecided={decided} onWelcomeClose={closed} welcome={{ changes, onChooseTheme: chooseTheme, onChooseLayout: chooseLayout }}>
    <div />
  </AppShell>
)
const launch = (changes?: WelcomeChange[]) => render(shell(changes))
// `hidden: true`: a modal dialog hides everything else from the accessibility tree, a second dialog
// under it included, so a plain role query would not see two at once.
const welcome = () => screen.queryByRole('dialog', { name: EN['frame.welcome.title'] })
const dialogs = () => screen.queryAllByRole('dialog', { hidden: true }).length
const marks = () => MARKS.map((k) => localStorage.getItem(k))
const fromHelp = () => fireEvent.click(screen.getByRole('button', { name: 'help-welcome', hidden: true }))
const press = (name: string) => fireEvent.click(within(welcome() as HTMLElement).getByRole('button', { name }))

/** An install set up under the previous layout, launching this one for the first time. */
const upgrader = () => localStorage.setItem(WIZARD, '1')

beforeEach(() => {
  localStorage.clear()
  chrome = QUIET
  remote = false
  for (const f of [openGuide, openWalk, openReport, chooseTheme, chooseLayout, decided, closed]) f.mockClear()
  vi.mocked(pushToast).mockClear()
})
afterEach(cleanup)

describe('the rule (welcomeRule.ts)', () => {
  it('offers only to an install that was used before, has not seen it, and is not operating', () => {
    const base = { seen: false, usedBefore: true, contestRunning: false, onAir: false }
    expect(shouldOfferWelcome(base)).toBe(true)
    expect(shouldOfferWelcome({ ...base, seen: true })).toBe(false)
    expect(shouldOfferWelcome({ ...base, usedBefore: false })).toBe(false)
    expect(shouldOfferWelcome({ ...base, contestRunning: true })).toBe(false)
    expect(shouldOfferWelcome({ ...base, onAir: true })).toBe(false)
  })

  it('offers again to an install that has seen it only while its UI scale reset is still to be told', () => {
    const base = { seen: true, usedBefore: true, contestRunning: false, onAir: false }
    expect(shouldOfferWelcome(base)).toBe(false)
    expect(shouldOfferWelcome({ ...base, resetPending: true })).toBe(true)
    expect(shouldOfferWelcome({ ...base, resetPending: true, onAir: true })).toBe(false)
    expect(shouldOfferWelcome({ ...base, resetPending: true, contestRunning: true })).toBe(false)
    expect(shouldOfferWelcome({ ...base, resetPending: true, usedBefore: false })).toBe(false)
  })

  it('an install that already read the "what moved" guide has seen this layout', () => {
    upgrader()
    expect(readWelcomeState()).toEqual({ seen: false, usedBefore: true })
    localStorage.setItem(MOVED, '1')
    expect(readWelcomeState()).toEqual({ seen: true, usedBefore: true })
  })

  it('closing writes its own mark and the marks of the two dialogs it replaced', () => {
    markWelcomeSeen()
    expect(marks()).toEqual(['1', '1', '1'])
  })

  it('a store that cannot be read reads as seen: never nag', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readWelcomeState()).toEqual({ seen: true, usedBefore: false })
    get.mockRestore()
  })
})

describe('the welcome, in the app shell', () => {
  it('opens once for an operator who knew the previous layout, as one dialog, and says transmit is off', () => {
    upgrader()
    const first = launch()
    const w = welcome() as HTMLElement
    expect(w, 'the welcome did not open').toBeTruthy()
    expect(dialogs()).toBe(1)
    expect(decided.mock.calls).toEqual([[true]])
    expect(w.textContent).toContain(EN['frame.welcome.intro'])
    expect(w.textContent).toContain(EN['frame.welcome.txOff'])
    // The blocks are real headings: where things went, and Make Nexus yours. Nothing changed here, so
    // that block is not drawn.
    const heads = within(w)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
    expect(heads).toEqual([EN['frame.welcome.moved.title'], EN['frame.look.title']])
    expect(marks(), 'marked before the operator closed it').toEqual([null, null, null])
    press(EN['frame.welcome.start'])
    expect(welcome()).toBeNull()
    expect(marks()).toEqual(['1', '1', '1'])
    expect(closed).toHaveBeenCalledTimes(1)
    // Once means once: the next launch does not show it.
    first.unmount()
    launch()
    expect(welcome()).toBeNull()
  })

  it('the keyboard starts on Start operating: Enter without reading closes it and undoes nothing', () => {
    upgrader()
    launch()
    expect(document.activeElement).toBe(within(welcome() as HTMLElement).getByRole('button', { name: EN['frame.welcome.start'] }))
  })

  it('Escape closes it, and as finally', () => {
    upgrader()
    const first = launch()
    fireEvent.keyDown(welcome() as HTMLElement, { key: 'Escape' })
    expect(welcome()).toBeNull()
    expect(marks()).toEqual(['1', '1', '1'])
    first.unmount()
    launch()
    expect(welcome()).toBeNull()
  })

  it('a new install is never shown it (the setup wizard is its welcome)', () => {
    launch()
    expect(welcome()).toBeNull()
    expect(decided.mock.calls).toEqual([[false]])
    expect(marks()).toEqual([null, null, null])
  })

  it('an operator who already ran this layout is not shown it by itself, and Help has it', () => {
    upgrader()
    localStorage.setItem(MOVED, '1')
    launch()
    expect(welcome()).toBeNull()
    expect(decided.mock.calls).toEqual([[false]])
    fromHelp()
    expect(welcome()).toBeTruthy()
  })

  it('is never offered by itself on a computer driving another station', () => {
    upgrader()
    remote = true
    launch()
    expect(welcome()).toBeNull()
    expect(marks()).toEqual([null, null, null])
  })

  it.each([
    ['transmitting', ON_AIR],
    ['keyed at the rig', { ...QUIET, radio: { ...QUIET.radio, rigKeyed: true } }],
    ['the transmitter busy', { ...QUIET, radio: { ...QUIET.radio, txBusyReason: 'tune' } }],
    ['a contest running', { ...QUIET, mode: 'fieldDay' }],
  ] as [string, Chrome][])('never opens over operating (%s): it waits for the next launch, unmarked', (_what, operating) => {
    upgrader()
    chrome = operating
    const first = launch()
    expect(welcome()).toBeNull()
    expect(marks(), 'marked seen without being shown').toEqual([null, null, null])
    // The operating ends in the same session: it still does not open over the operator's work.
    chrome = QUIET
    first.rerender(shell())
    expect(welcome()).toBeNull()
    // The next launch, quiet: now it is offered.
    first.unmount()
    launch()
    expect(welcome()).toBeTruthy()
  })

  it('operating that begins while it stands by itself takes it away, unmarked, and it returns next launch', () => {
    upgrader()
    const first = launch()
    expect(welcome()).toBeTruthy()
    chrome = ON_AIR
    act(() => first.rerender(shell()))
    expect(welcome(), 'the welcome stood over a transmission').toBeNull()
    expect(marks()).toEqual([null, null, null])
    // Told as taken away, not as closed: what it folded in is given back for the next launch.
    expect(closed.mock.calls).toEqual([['taken']])
    // The over ends: it does not pop back up mid-session.
    chrome = QUIET
    act(() => first.rerender(shell()))
    expect(welcome()).toBeNull()
    first.unmount()
    launch()
    expect(welcome()).toBeTruthy()
  })

  it('opened from Help it stays through a transmission, and does not say transmit is off', () => {
    upgrader()
    localStorage.setItem(MOVED, '1')
    const first = launch()
    fromHelp()
    const w = welcome() as HTMLElement
    expect(w.textContent).toContain(EN['frame.welcome.intro'])
    expect(w.textContent).not.toContain(EN['frame.welcome.txOff'])
    chrome = ON_AIR
    act(() => first.rerender(shell()))
    expect(welcome(), 'a welcome the operator asked for was taken away').toBeTruthy()
    // Closing the one from Help is not the launch's welcome closing.
    press(EN['frame.welcome.start'])
    expect(welcome()).toBeNull()
    expect(closed).not.toHaveBeenCalled()
  })

  it('for an install that has seen it, waits for the UI scale reset to be decided before deciding', () => {
    upgrader()
    localStorage.setItem(MOVED, '1')
    const at = (pending: boolean | null) => (
      <AppShell tx={{} as never} onWelcomeDecided={decided} onWelcomeClose={closed} scaleResetPending={pending}>
        <div />
      </AppShell>
    )
    const r = render(at(null))
    expect(decided).not.toHaveBeenCalled()
    r.rerender(at(true))
    expect(decided.mock.calls).toEqual([[true]])
    expect(welcome()).toBeTruthy()
  })

  it('waits for the chrome before deciding, and decides once', () => {
    upgrader()
    chrome = undefined
    const first = launch()
    expect(welcome()).toBeNull()
    expect(decided).not.toHaveBeenCalled()
    chrome = QUIET
    act(() => first.rerender(shell()))
    expect(welcome()).toBeTruthy()
    act(() => first.rerender(shell()))
    expect(decided).toHaveBeenCalledTimes(1)
  })
})

describe('where things went', () => {
  const groupsShown = () => [...(welcome() as HTMLElement).querySelectorAll('[data-group]')].map((g) => g.getAttribute('data-group'))

  it('lists every move, each under its group, with What, Where it was and Where it is now', () => {
    upgrader()
    launch()
    const w = welcome() as HTMLElement
    expect(groupsShown()).toEqual(MOVED_GROUPS.map((g) => g.id))
    for (const g of MOVED_GROUPS) {
      const box = w.querySelector(`[data-group="${g.id}"]`) as HTMLElement
      expect(within(box).getByRole('heading', { level: 4 }).textContent).toContain(g.label())
      expect([...box.querySelectorAll('thead th')].map((th) => [th.getAttribute('scope'), th.textContent])).toEqual([
        ['col', EN['frame.moved.col.what']],
        ['col', EN['frame.moved.col.from']],
        ['col', EN['frame.moved.col.to']],
      ])
      expect([...box.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-row'))).toEqual(MOVED_ROWS.filter((r) => r.group === g.id).map((r) => r.id))
    }
    // Every row is in exactly one group that exists, and no sentence is left with a hole in it.
    expect(w.querySelectorAll('tbody tr')).toHaveLength(MOVED_ROWS.length)
    expect(new Set(MOVED_ROWS.map((r) => r.id)).size).toBe(MOVED_ROWS.length)
    expect(w.textContent).not.toMatch(/\{\{|\}\}/)
    for (const tr of w.querySelectorAll('tbody tr')) expect(tr.querySelector('th[scope="row"]')?.textContent, tr.getAttribute('data-row') ?? '').toBeTruthy()
  })

  it('names a control by its own on-screen word', () => {
    upgrader()
    launch()
    const row = (id: string) => (welcome() as HTMLElement).querySelector(`[data-row="${id}"]`)?.textContent ?? ''
    expect(row('ritxit')).toContain(`${EN['radioLine.more.label']} ▾`)
    expect(row('tiers')).toContain(EN['radioLine.moreModes.label'])
    expect(row('logtools')).toContain(EN['logbook.group.sync'])
    expect(row('digital')).toContain(EN['settings.tabs.keyboard'])
  })

  it.each([
    ['operate', 'ft'],
    ['phone', 'voice'],
    ['cw', 'voice'],
    ['rtty', 'ops'],
    ['settings', 'settings'],
    ['connect', 'other'],
  ] as const)('on %s the %s group is first, and says it is the screen you are on', (view, group) => {
    upgrader()
    chrome = { ...QUIET, view }
    launch()
    expect(groupsShown()[0]).toBe(group)
    expect(groupsShown()).toHaveLength(MOVED_GROUPS.length)
    const here = [...(welcome() as HTMLElement).querySelectorAll('.shell-welcome-here')]
    expect(here).toHaveLength(1)
    expect(here[0].closest('[data-group]')?.getAttribute('data-group')).toBe(group)
    expect(here[0].textContent).toContain(EN['frame.welcome.moved.here'])
  })

  it('a screen no group speaks of keeps the order, with none marked', () => {
    expect(groupOfScreen('awards')).toBeNull()
    expect(groupsInOrder(null)).toEqual(MOVED_GROUPS.map((g) => g.id))
    upgrader()
    chrome = { ...QUIET, view: 'awards' }
    launch()
    expect((welcome() as HTMLElement).querySelector('.shell-welcome-here')).toBeNull()
  })

  it('the keyboard change is first in FT: Ctrl+1 to Ctrl+6 is the one move that sends something', () => {
    expect(MOVED_ROWS.filter((r) => r.group === 'ft')[0].id).toBe('memKeys')
  })
})

describe('make Nexus yours, and the foot', () => {
  it.each([
    [EN['frame.look.open'], chooseTheme],
    [EN['frame.welcome.yours.layoutOpen'], chooseLayout],
    [EN['gettingStarted.title'], openGuide],
    [EN['firstContact.title'], openWalk],
    [EN['report.menu'], openReport],
  ] as const)('%s goes to the real place and closes the welcome, for good', (name, there) => {
    upgrader()
    launch()
    press(name)
    expect(there).toHaveBeenCalledTimes(1)
    expect(welcome()).toBeNull()
    expect(marks()).toEqual(['1', '1', '1'])
  })

  it('the boards are a sentence, with no picker and no button', () => {
    upgrader()
    launch()
    const boards = (welcome() as HTMLElement).querySelector('.shell-welcome-boards') as HTMLElement
    expect(boards.textContent).toContain(`${EN['boards.menu.button']} ▾`)
    expect(boards.textContent).toContain(EN['boards.arrange'])
    expect(boards.querySelector('button, select, a')).toBeNull()
  })

  it('the release notes are a link the browser opens on a press, and the welcome stays', () => {
    upgrader()
    launch()
    const link = within(welcome() as HTMLElement).getByRole('link', { name: EN['frame.welcome.notes'] })
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual([RELEASE_NOTES_URL, '_blank'])
    expect(RELEASE_NOTES_URL).toBe('https://hamradiotools.io/whats-new/')
  })

  it('says where to open it again', () => {
    upgrader()
    launch()
    expect((welcome() as HTMLElement).textContent).toContain(`${EN['topbar.help.label']} ▸ ${EN['frame.welcome.menu']}`)
  })

  it('nothing in it is a transmit control', () => {
    upgrader()
    launch()
    const w = welcome() as HTMLElement
    expect(w.querySelector('[data-stop-control]')).toBeNull()
    const names = [...w.querySelectorAll('button, a')].map((b) => b.textContent?.trim())
    expect(names).toEqual([
      EN['frame.look.open'],
      EN['frame.welcome.yours.layoutOpen'],
      EN['gettingStarted.title'],
      EN['firstContact.title'],
      EN['frame.welcome.notes'],
      EN['report.menu'],
      EN['frame.welcome.start'],
    ])
  })
})

describe('changed on this computer', () => {
  it('is not drawn where nothing changed', () => {
    upgrader()
    launch([])
    expect(within(welcome() as HTMLElement).queryByRole('heading', { name: EN['frame.welcome.changed.title'] })).toBeNull()
  })

  it('draws each change with its own answers beside it; one that closes the welcome closes it for good', () => {
    upgrader()
    const keep = vi.fn()
    const theme = vi.fn()
    launch([
      { id: 'scale', lines: ['Manual 110% is now Auto', 'Max scale 125% is now 100%'], actions: [{ label: 'Keep my old settings', run: keep }] },
      { id: 'dark', lines: ['Nexus now opens in Dark unless you chose a theme.'], actions: [{ label: 'Pick', run: theme, closes: true }] },
    ])
    const w = welcome() as HTMLElement
    expect(within(w).getAllByRole('heading', { level: 3 })[0].textContent).toBe(EN['frame.welcome.changed.title'])
    expect([...w.querySelectorAll('[data-change="scale"] li')].map((li) => li.textContent)).toEqual(['Manual 110% is now Auto', 'Max scale 125% is now 100%'])
    press('Keep my old settings')
    expect(keep).toHaveBeenCalledTimes(1)
    expect(welcome(), 'an answer to a line closed the welcome').toBeTruthy()
    press('Pick')
    expect(theme).toHaveBeenCalledTimes(1)
    expect(welcome()).toBeNull()
    expect(marks()).toEqual(['1', '1', '1'])
  })

  it('the builder gives a line only for what is true here, each with its own words', () => {
    const none = welcomeChanges({ scale: null, darkDefault: false, onChooseTheme: chooseTheme, simple: null, fit: null })
    expect(none).toEqual([])
    const pick = vi.fn()
    const answer = vi.fn()
    const keep = vi.fn()
    const all = welcomeChanges({ scale: { lines: ['a', 'b'], keep }, darkDefault: true, onChooseTheme: chooseTheme, simple: { pick }, fit: { scaled: 80, classic: 100, answer } })
    expect(all.map((c) => c.id)).toEqual(['scale', 'dark', 'simple', 'fit'])
    expect(all.map((c) => c.lines)).toEqual([
      ['a', 'b'],
      ['Nexus now opens in Dark unless you chose a theme.'],
      [EN['layout.offer.notice']],
      [EN['settings.workspace.scale.fit.notice'].replace('{{scaled}}', '80')],
    ])
    expect(all.map((c) => c.actions.map((a) => [a.label, a.closes === true]))).toEqual([
      [[EN['settings.workspace.scale.reset.keep'], false]],
      [[EN['frame.look.open'], true]],
      [[EN['layout.offer.try'], false]],
      [
        ['Keep 80%', false],
        ['Use 100%', false],
      ],
    ])
    all[3].actions[1].run()
    expect(answer.mock.calls).toEqual([['classic']])
  })
})

// The one-time rules the welcome folds in, wired as App wires them: each waits for AppShell's word, is
// a line of the welcome at the launch where it opens, and raises nothing of its own then.
describe('with the one-time prompts it folds in, wired as App wires them', () => {
  function Wired() {
    const s = useScale()
    // Operating as App reads it, from the station: the take-away below is driven by it.
    const onAir = chrome != null && isOnAir(chrome.radio)
    const [at, setAt] = useState<WelcomeAtLaunch>('deciding')
    const zoom = useZoomResetNotice({
      ready: chrome != null,
      contestRunning: chrome?.mode === 'fieldDay',
      onAir,
      welcome: at,
      mode: s.mode,
      cap: s.cap,
      fitRule: s.fitRule,
      setMode: s.setMode,
      setCap: s.setCap,
      setFitRule: s.setFitRule,
    })
    const fit = useScaleFitNotice(s.fitOffer, s.setFitRule, at)
    const simple = useLayoutOffer({ ready: true, firstRun: false, onAir, onPick: pickLayout, welcome: at })
    return (
      <AppShell
        tx={{} as never}
        onWelcomeDecided={(opened) => setAt(opened ? 'open' : 'none')}
        onWelcomeClose={(how) => setAt(how)}
        scaleResetPending={zoom.pending}
        welcome={{ changes: welcomeChanges({ scale: zoom.told, darkDefault: false, onChooseTheme: chooseTheme, simple, fit }), onChooseTheme: chooseTheme, onChooseLayout: chooseLayout }}
        overlays={
          <>
            {zoom.notice}
            <output data-testid="mode">{String(s.mode)}</output>
            <output data-testid="scale">{String(s.scale)}</output>
            {/* Settings ▸ Appearance ▸ UI scale, as App wires it: the reset's own setters. */}
            <button type="button" data-testid="settings-pin-125" onClick={() => zoom.settings.setMode(125)} />
            <button type="button" data-testid="settings-cap-125" onClick={() => zoom.settings.setCap(125)} />
            <button type="button" data-testid="settings-fit-classic" onClick={() => zoom.settings.setFitRule('classic')} />
          </>
        }
      >
        <div />
      </AppShell>
    )
  }
  const pickLayout = vi.fn()
  const reset = () => screen.queryByRole('dialog', { name: EN['settings.workspace.scale.reset.title'], hidden: true })
  const mode = () => screen.getByTestId('mode').textContent
  const scaleNow = () => screen.getByTestId('scale').textContent
  const lines = (id: string) => [...(welcome()?.querySelectorAll(`[data-change="${id}"] li`) ?? [])].map((li) => li.textContent)
  const desktop = (on: boolean) => {
    if (on) (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null) }
    else delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  }
  function setScreen(w: number, h: number) {
    Object.defineProperty(window.screen, 'availWidth', { value: w, configurable: true })
    Object.defineProperty(window.screen, 'availHeight', { value: h, configurable: true })
  }
  function setWin(w: number, h: number) {
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
    Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
  }
  async function launchWired() {
    const r = render(<Wired />)
    await act(async () => {
      await new Promise((res) => requestAnimationFrame(() => res(null)))
    })
    return r
  }
  beforeEach(() => {
    __resetLayoutForTests()
    pickLayout.mockReset()
    setWin(1920, 1080)
    setScreen(1920, 1040)
  })
  afterEach(() => {
    desktop(false)
    setWin(1024, 768)
    setScreen(0, 0)
  })

  it('the UI scale reset is made as the welcome is raised and told there, with Keep: no second dialog', async () => {
    upgrader()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    await launchWired()
    expect(welcome()).toBeTruthy()
    expect(dialogs()).toBe(1)
    expect(reset()).toBeNull()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    expect(mode()).toBe('auto')
    expect(localStorage.getItem('nexus.shell.zoomResetDone')).toBe('1')
    // Keep gives it back at once, the line goes, and the welcome stays.
    press(EN['settings.workspace.scale.reset.keep'])
    expect(mode()).toBe('110')
    expect(lines('scale')).toEqual([])
    expect(welcome()).toBeTruthy()
  })

  it('closing the welcome leaves the defaults, and no notice follows it', async () => {
    upgrader()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    await launchWired()
    press(EN['frame.welcome.start'])
    expect(welcome()).toBeNull()
    expect(reset()).toBeNull()
    expect(dialogs()).toBe(0)
    expect(mode()).toBe('auto')
  })

  it('where the welcome was read at an earlier launch and the reset is still to come, the welcome opens and tells it', async () => {
    upgrader()
    localStorage.setItem(MOVED, '1')
    localStorage.setItem('nexus-ui-scale-mode', '110')
    await launchWired()
    expect(welcome(), 'a reset with only the small notice').toBeTruthy()
    expect(reset()).toBeNull()
    expect(dialogs()).toBe(1)
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    press(EN['settings.workspace.scale.reset.keep'])
    expect(mode()).toBe('110')
  })

  it('where the welcome was read at an earlier launch and there is no reset to tell, it is not shown', async () => {
    upgrader()
    localStorage.setItem(MOVED, '1')
    await launchWired()
    expect(welcome()).toBeNull()
    expect(dialogs()).toBe(0)
    // Nor where the reset was already made at an earlier launch.
    cleanup()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    localStorage.setItem('nexus.shell.zoomResetDone', '1')
    await launchWired()
    expect(welcome()).toBeNull()
    expect(dialogs()).toBe(0)
    expect(mode()).toBe('110')
  })

  it('the Simple layout offer on a small screen is a line of the welcome, not a pop-up line', async () => {
    upgrader()
    desktop(true)
    setScreen(1366, 728)
    await launchWired()
    expect(lines('simple')).toEqual([EN['layout.offer.notice']])
    expect(vi.mocked(pushToast)).not.toHaveBeenCalled()
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY), 'not recorded as made').toBe('1')
    press(EN['layout.offer.try'])
    expect(pickLayout.mock.calls).toEqual([['simple']])
    expect(lines('simple')).toEqual([])
    expect(welcome()).toBeTruthy()
  })

  it('the Simple offer left unanswered goes with the welcome and never comes back as a pop-up line', async () => {
    upgrader()
    desktop(true)
    setScreen(1366, 728)
    const first = await launchWired()
    press(EN['frame.welcome.start'])
    expect(vi.mocked(pushToast)).not.toHaveBeenCalled()
    first.unmount()
    await launchWired()
    expect(vi.mocked(pushToast)).not.toHaveBeenCalled()
  })

  it('with nothing to tell, the block is not drawn', async () => {
    upgrader()
    await launchWired()
    expect(welcome()).toBeTruthy()
    expect(within(welcome() as HTMLElement).queryByRole('heading', { name: EN['frame.welcome.changed.title'] })).toBeNull()
  })

  // TAKEN AWAY IS NOT CLOSED. Operating that begins while the launch welcome stands takes it away. The
  // screen does not change size under the over (the reset stays on screen), and the reset is recorded as
  // not yet answered, so it is never silent: the next launch tells it again, with a Keep that works.
  const UNTOLD = 'nexus.shell.zoomResetUntold'
  const OPERATING: Array<[string, Chrome]> = [
    ['the rig keyed at the rig', { ...QUIET, radio: { ...QUIET.radio, rigKeyed: true } }],
    ['a contest starting', { ...QUIET, mode: 'fieldDay' }],
  ]
  /** Launch, see the reset told, start operating, end it, and quit: the reset never answered. */
  async function takenAway(busy: Chrome) {
    const first = await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    expect(mode()).toBe('auto')
    const before = scaleNow()
    const marked = marks()
    chrome = busy
    act(() => first.rerender(<Wired />))
    expect(welcome()).toBeNull()
    expect(reset(), 'no dialog over operating').toBeNull()
    expect([mode(), scaleNow()], 'the window changed size under the over').toEqual(['auto', before])
    expect(marks(), 'marked as seen though taken away').toEqual(marked)
    expect(localStorage.getItem(UNTOLD), 'the reset stood with nothing recorded to tell it').not.toBeNull()
    // Operating ends: nothing pops up mid-session, and still nothing resizes.
    chrome = QUIET
    act(() => first.rerender(<Wired />))
    expect(welcome()).toBeNull()
    expect(reset()).toBeNull()
    expect([mode(), scaleNow()]).toEqual(['auto', before])
    first.unmount()
  }
  for (const [what, busy] of OPERATING) {
    for (const seen of [false, true]) {
      it(`taken away by ${what}${seen ? ' (welcome read at an earlier launch)' : ''}: no resize under it, and the next launch tells the reset with a Keep that works`, async () => {
        upgrader()
        if (seen) localStorage.setItem(MOVED, '1')
        localStorage.setItem('nexus-ui-scale-mode', '110')
        await takenAway(busy)
        await launchWired()
        expect(welcome(), 'the reset went silent').toBeTruthy()
        expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
        expect(reset()).toBeNull()
        expect(mode(), 'reset a second time, or undone').toBe('auto')
        press(EN['settings.workspace.scale.reset.keep'])
        expect(mode()).toBe('110')
        expect(localStorage.getItem(UNTOLD), 'answered, still recorded').toBeNull()
      })
    }
  }

  it('quit with the launch welcome open and unanswered: the next launch tells the reset, with a Keep that works', async () => {
    upgrader()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    const first = await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    // The window closed with the welcome still standing: no answer given.
    first.unmount()
    await launchWired()
    expect(welcome(), 'the welcome did not come back').toBeTruthy()
    expect(lines('scale'), 'the reset went silent after a quit').toEqual(['Manual 110% is now Auto'])
    expect(mode(), 'reset a second time, or undone').toBe('auto')
    press(EN['settings.workspace.scale.reset.keep'])
    expect(mode()).toBe('110')
    expect(localStorage.getItem(UNTOLD), 'answered, still recorded').toBeNull()
  })

  it('a crash or a kill with the launch welcome open: what is stored as it is raised tells the reset next launch', async () => {
    upgrader()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    // A crash runs no code: the next launch finds the store exactly as it stood while the welcome was up.
    const stored = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k) as string]))
    cleanup()
    localStorage.clear()
    for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, v)
    await launchWired()
    expect(lines('scale'), 'the reset went silent after a crash').toEqual(['Manual 110% is now Auto'])
    press(EN['settings.workspace.scale.reset.keep'])
    expect(mode()).toBe('110')
  })

  it('a scale chosen in Settings while the reset is unanswered is the answer: the next launch neither names the reset nor overwrites the choice', async () => {
    upgrader()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    const first = await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    chrome = OPERATING[0][1]
    act(() => first.rerender(<Wired />))
    chrome = QUIET
    act(() => first.rerender(<Wired />))
    // Later in that launch the operator pins 125 % in Settings.
    fireEvent.click(screen.getByTestId('settings-pin-125'))
    expect(mode()).toBe('125')
    expect(localStorage.getItem(UNTOLD), 'a choice in Settings left the reset unanswered').toBeNull()
    first.unmount()
    await launchWired()
    expect(lines('scale'), 'names a value that is no longer true').toEqual([])
    expect(reset()).toBeNull()
    expect(mode()).toBe('125')
  })

  // THE SCALE IS EACH LAYOUT'S OWN (useScale.ts `MODE_KEY`): Full's choice and Simple's are kept apart. The
  // reset is the layout's it was made on, so its Keep gives the pin back to that layout, whichever is on
  // screen when Keep is pressed, and only a choice made on that layout in Settings answers it.
  const FULL_MODE = 'nexus-ui-scale-mode'
  const SIMPLE_MODE = 'nexus-ui-scale-mode-simple'
  const showLayout = (l: 'full' | 'simple') => act(() => setLayout(l))

  it('Try Simple, then Keep, in the one welcome: the pin goes back to Full, where it was reset, and Simple is untouched', async () => {
    upgrader()
    desktop(true)
    setScreen(1366, 728)
    localStorage.setItem(FULL_MODE, '110')
    pickLayout.mockImplementation((l: 'full' | 'simple') => setLayout(l))
    await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    expect(lines('simple')).toEqual([EN['layout.offer.notice']])
    press(EN['layout.offer.try'])
    press(EN['settings.workspace.scale.reset.keep'])
    expect(localStorage.getItem(FULL_MODE), 'Keep pressed, and Full (the layout the reset was made on) is still Auto').toBe('110')
    expect(localStorage.getItem(SIMPLE_MODE), "Keep wrote Simple's own choice").toBeNull()
    expect(localStorage.getItem(UNTOLD)).toBeNull()
    expect(mode(), "Simple's own choice on screen").toBe('auto')
    // Back on Full in the same launch: the pin is there, not only in storage.
    showLayout('full')
    expect(mode()).toBe('110')
  })

  it('a reset made on Full and told at a later launch on Simple: Keep gives the pin back to Full', async () => {
    upgrader()
    localStorage.setItem(FULL_MODE, '110')
    await takenAway(OPERATING[0][1])
    setLayout('simple')
    await launchWired()
    // Read on Simple, the line says whose pin it was.
    expect(lines('scale')).toEqual(['Manual 110% is now Auto (Full layout)'])
    press(EN['settings.workspace.scale.reset.keep'])
    expect(localStorage.getItem(FULL_MODE), 'Keep gave the pin to the wrong layout').toBe('110')
    expect(localStorage.getItem(SIMPLE_MODE)).toBeNull()
    expect(localStorage.getItem(UNTOLD)).toBeNull()
    showLayout('full')
    expect(mode()).toBe('110')
  })

  it("a scale chosen in Settings on Simple is Simple's own: it does not answer Full's reset, which is told next launch", async () => {
    upgrader()
    localStorage.setItem(FULL_MODE, '110')
    const first = await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    chrome = OPERATING[0][1]
    act(() => first.rerender(<Wired />))
    chrome = QUIET
    act(() => first.rerender(<Wired />))
    // Later in that launch the operator moves to Simple and pins 125 % there in Settings.
    showLayout('simple')
    fireEvent.click(screen.getByTestId('settings-pin-125'))
    expect(localStorage.getItem(SIMPLE_MODE)).toBe('125')
    expect(localStorage.getItem(UNTOLD), "a choice on Simple answered Full's reset").not.toBeNull()
    first.unmount()
    await launchWired()
    // Still on Simple: the line says whose pin it was.
    expect(lines('scale'), "Full's reset went silent").toEqual(['Manual 110% is now Auto (Full layout)'])
    press(EN['settings.workspace.scale.reset.keep'])
    expect([localStorage.getItem(FULL_MODE), localStorage.getItem(SIMPLE_MODE)]).toEqual(['110', '125'])
  })

  // A CHOICE IN SETTINGS ANSWERS ITS OWN SETTING, NOT THE WHOLE RESET. The record can hold the pin, the
  // maximum and the scaled-display rule; a choice of one takes that one out, and the others are still told
  // next launch, with a Keep that gives back only them and leaves the choice alone.
  it('a maximum chosen in Settings on Simple does not answer the pin reset made on Full: it is still told, and Keep leaves the maximum alone', async () => {
    upgrader()
    localStorage.setItem(FULL_MODE, '110')
    await takenAway(OPERATING[0][1])
    // The next launch starts on the air, on Simple: nothing is told, and Settings can be reached.
    setLayout('simple')
    chrome = ON_AIR
    const second = await launchWired()
    chrome = QUIET
    act(() => second.rerender(<Wired />))
    fireEvent.click(screen.getByTestId('settings-cap-125'))
    expect(localStorage.getItem(UNTOLD), "a maximum chosen answered Full's pin reset").not.toBeNull()
    second.unmount()
    setLayout('simple')
    await launchWired()
    expect(lines('scale'), "Full's pin reset went silent after a maximum chosen on Simple").toEqual(['Manual 110% is now Auto (Full layout)'])
    press(EN['settings.workspace.scale.reset.keep'])
    expect([localStorage.getItem(FULL_MODE), localStorage.getItem(SIMPLE_MODE)]).toEqual(['110', null])
    expect(localStorage.getItem('nexus-ui-scale-cap'), 'Keep overwrote the maximum chosen in Settings').toBe('125')
    expect(localStorage.getItem(UNTOLD)).toBeNull()
  })

  it('a pin chosen in Settings answers the pin: the maximum reset with it is still told, and Keep gives back only the maximum', async () => {
    upgrader()
    localStorage.setItem(FULL_MODE, '110')
    localStorage.setItem('nexus-ui-scale-cap', '150')
    const first = await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto', 'Max scale 150% is now 100%'])
    chrome = OPERATING[0][1]
    act(() => first.rerender(<Wired />))
    chrome = QUIET
    act(() => first.rerender(<Wired />))
    fireEvent.click(screen.getByTestId('settings-pin-125'))
    expect(localStorage.getItem(UNTOLD), 'a pin chosen answered the maximum as well').not.toBeNull()
    first.unmount()
    await launchWired()
    expect(lines('scale'), 'the maximum reset went silent after a pin chosen in Settings').toEqual(['Max scale 150% is now 100%'])
    press(EN['settings.workspace.scale.reset.keep'])
    expect(localStorage.getItem('nexus-ui-scale-cap')).toBe('150')
    expect(mode(), 'Keep overwrote the pin chosen in Settings').toBe('125')
    expect(localStorage.getItem(UNTOLD)).toBeNull()
  })

  it('the scaled-display rule chosen in Settings does not answer the pin reset: it is still told, and Keep leaves the rule alone', async () => {
    upgrader()
    localStorage.setItem(FULL_MODE, '110')
    const first = await launchWired()
    chrome = OPERATING[0][1]
    act(() => first.rerender(<Wired />))
    chrome = QUIET
    act(() => first.rerender(<Wired />))
    fireEvent.click(screen.getByTestId('settings-fit-classic'))
    expect(localStorage.getItem(UNTOLD), 'the rule chosen answered the pin reset').not.toBeNull()
    first.unmount()
    await launchWired()
    expect(lines('scale'), 'the pin reset went silent after the scaled-display rule was chosen').toEqual(['Manual 110% is now Auto'])
    press(EN['settings.workspace.scale.reset.keep'])
    expect(mode()).toBe('110')
    expect(localStorage.getItem('nexus-ui-scale-fit-rule'), 'Keep overwrote the rule chosen in Settings').toBe('classic')
  })

  it('every setting of the reset answered in Settings, one by one: the record goes only with the last', async () => {
    upgrader()
    desktop(true)
    localStorage.setItem(FULL_MODE, '110')
    localStorage.setItem('nexus-ui-scale-cap', '150')
    localStorage.setItem('nexus-ui-scale-fit-rule', 'classic')
    const first = await launchWired()
    expect(lines('scale')).toHaveLength(3)
    chrome = OPERATING[0][1]
    act(() => first.rerender(<Wired />))
    chrome = QUIET
    act(() => first.rerender(<Wired />))
    const recorded = () => (JSON.parse(localStorage.getItem(UNTOLD) ?? 'null') as { changes: Array<{ field: string }> } | null)?.changes.map((c) => c.field) ?? null
    expect(recorded()).toEqual(['pin', 'cap', 'fit'])
    fireEvent.click(screen.getByTestId('settings-cap-125'))
    expect(recorded()).toEqual(['pin', 'fit'])
    fireEvent.click(screen.getByTestId('settings-fit-classic'))
    expect(recorded()).toEqual(['pin'])
    fireEvent.click(screen.getByTestId('settings-pin-125'))
    expect(localStorage.getItem(UNTOLD), 'every setting answered, still recorded').toBeNull()
    first.unmount()
    await launchWired()
    expect(lines('scale')).toEqual([])
  })

  it('the reset told again after a take-away is answered by closing the welcome too: the defaults stand, and it is not told a third time', async () => {
    upgrader()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    await takenAway(OPERATING[0][1])
    const second = await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
    press(EN['frame.welcome.start'])
    expect(localStorage.getItem(UNTOLD)).toBeNull()
    expect(mode()).toBe('auto')
    second.unmount()
    await launchWired()
    expect(welcome()).toBeNull()
    expect(reset()).toBeNull()
    expect(mode()).toBe('auto')
  })

  it('the reset told again after a take-away waits while the next launch starts on the air, still recorded', async () => {
    upgrader()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    await takenAway(OPERATING[0][1])
    chrome = ON_AIR
    const second = await launchWired()
    expect(welcome()).toBeNull()
    expect(reset()).toBeNull()
    expect(localStorage.getItem(UNTOLD)).not.toBeNull()
    second.unmount()
    chrome = QUIET
    await launchWired()
    expect(lines('scale')).toEqual(['Manual 110% is now Auto'])
  })

  it('taken away, the Simple layout offer is not recorded as made, and is a line of the welcome next launch', async () => {
    upgrader()
    desktop(true)
    setScreen(1366, 728)
    const first = await launchWired()
    expect(lines('simple')).toEqual([EN['layout.offer.notice']])
    chrome = OPERATING[0][1]
    act(() => first.rerender(<Wired />))
    expect(welcome()).toBeNull()
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY), 'recorded as made though never seen through').toBeNull()
    chrome = QUIET
    first.unmount()
    await launchWired()
    expect(lines('simple')).toEqual([EN['layout.offer.notice']])
    expect(vi.mocked(pushToast)).not.toHaveBeenCalled()
  })

  it('taken away, the scaled-display question is not recorded as asked, and is a line of the welcome next launch', async () => {
    upgrader()
    desktop(true)
    localStorage.setItem('nexus-ui-scale-shrink', 'on')
    setWin(1536, 824)
    Object.defineProperty(window, 'devicePixelRatio', { value: 1.25, configurable: true, writable: true })
    try {
      const first = await launchWired()
      await act(async () => {
        await new Promise((res) => requestAnimationFrame(() => res(null)))
      })
      const asked = lines('fit')
      expect(asked).toEqual([EN['settings.workspace.scale.fit.notice'].replace('{{scaled}}', '80')])
      chrome = OPERATING[1][1]
      act(() => first.rerender(<Wired />))
      expect(welcome()).toBeNull()
      expect(localStorage.getItem('nexus-ui-scale-fit-rule'), 'recorded as asked though never seen through').toBeNull()
      chrome = QUIET
      first.unmount()
      await launchWired()
      await act(async () => {
        await new Promise((res) => requestAnimationFrame(() => res(null)))
      })
      expect(lines('fit')).toEqual(asked)
      expect(vi.mocked(pushToast)).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true, writable: true })
    }
  })
})
