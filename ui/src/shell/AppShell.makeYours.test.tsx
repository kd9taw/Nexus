// @vitest-environment jsdom
//
// THE "MAKE NEXUS YOURS" CARD (operator, 2026-11-30): an operator who finished the setup wizard before
// it had its Look and feel step is told ONCE, after updating, that Nexus has a gallery of looks. The
// card links straight to the gallery, closing it is for good, and it never opens over operating: not
// while the station is transmitting and not while a contest is running (it waits for the next launch).
//
// This mounts the REAL AppShell, which is where the card is offered, with the chrome slice it reads
// (the mode and the radio) staged per case; the bars are not under test and are left out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EN } from '../i18n'
import { SKINS } from '../features/skins'
import { readLookState, shouldOfferMakeYours } from './makeYoursRule'
import { useState } from 'react'
import { useScale } from '../useScale'
import { useZoomResetNotice } from '../useZoomResetNotice'

interface Chrome {
  mode: string
  radio: { transmitting: boolean; txBusyReason: string | null; rigKeyed: boolean }
}
const QUIET: Chrome = { mode: 'Normal', radio: { transmitting: false, txBusyReason: null, rigKeyed: false } }
let chrome: Chrome | undefined = QUIET

vi.mock('../features/selfFed/shell', () => ({ useShellChrome: () => chrome }))
vi.mock('./ShellBars', () => ({ GlobalBar: () => null, SectionRow: () => null }))
vi.mock('./SideStage', () => ({ SideStage: () => null }))

import { AppShell } from './AppShell'

const WIZARD = 'nexus.features.wizardSeen'
const MOVED = 'nexus.shell.movedSeen'
const LOOK = 'nexus.shell.lookSeen'

const openLook = vi.fn()
const shell = () => (
  <AppShell tx={{} as never} onOpenLook={openLook}>
    <div />
  </AppShell>
)
const launch = () => render(shell())
const card = () => screen.queryByRole('dialog', { name: EN['frame.look.title'] })
const guide = () => screen.queryByRole('dialog', { name: EN['frame.moved.title'] })

/** An install that was in use before this version, and has already read the "what moved" guide. */
function existingUser() {
  localStorage.setItem(WIZARD, '1')
  localStorage.setItem(MOVED, '1')
}

beforeEach(() => {
  localStorage.clear()
  chrome = QUIET
  openLook.mockClear()
})
afterEach(cleanup)

describe('the rule (makeYoursRule.ts)', () => {
  it('offers only to an install that was used before, has not seen it, and is not operating', () => {
    const base = { seen: false, usedBefore: true, contestRunning: false, onAir: false }
    expect(shouldOfferMakeYours(base)).toBe(true)
    expect(shouldOfferMakeYours({ ...base, seen: true })).toBe(false)
    expect(shouldOfferMakeYours({ ...base, usedBefore: false })).toBe(false)
    expect(shouldOfferMakeYours({ ...base, contestRunning: true })).toBe(false)
    expect(shouldOfferMakeYours({ ...base, onAir: true })).toBe(false)
  })

  it('a store that cannot be read reads as seen: never nag', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readLookState()).toEqual({ seen: true, usedBefore: false })
    get.mockRestore()
  })
})

describe('the card, in the app shell', () => {
  it('opens once for an existing user, shows every look, and its button goes straight to the gallery', () => {
    existingUser()
    const first = launch()
    const c = card() as HTMLElement
    expect(c, 'the card did not open').toBeTruthy()
    expect(c.textContent).toContain(EN['frame.look.intro'])
    // Light, Dark and every built-in theme, each a picture painted by its own theme.
    const looks = [...c.querySelectorAll('.theme-thumb')].map((t) => t.getAttribute('data-skin') ?? t.getAttribute('data-theme'))
    expect(looks).toEqual(['light', 'dark', ...SKINS.map((s) => s.id)])
    // Each picture names its theme on hover: at this size several dark looks are alike.
    expect([...c.querySelectorAll('.theme-thumb')].map((t) => t.getAttribute('title'))).toEqual([
      EN['theme.light.label'],
      EN['theme.dark.label'],
      ...SKINS.map((s) => EN[s.labelKey]),
    ])
    fireEvent.click(screen.getByRole('button', { name: EN['frame.look.open'] }))
    expect(openLook).toHaveBeenCalledTimes(1)
    expect(card()).toBeNull()
    expect(localStorage.getItem(LOOK)).toBe('1')
    // Once means once: the next launch does not show it.
    first.unmount()
    launch()
    expect(card()).toBeNull()
  })

  it('dismissing it is for good, and opens nothing', () => {
    existingUser()
    const first = launch()
    fireEvent.click(screen.getByRole('button', { name: EN['frame.look.dismiss'] }))
    expect(card()).toBeNull()
    expect(openLook).not.toHaveBeenCalled()
    expect(localStorage.getItem(LOOK)).toBe('1')
    first.unmount()
    launch()
    expect(card()).toBeNull()
  })

  it('Escape is a dismissal too, and as final', () => {
    existingUser()
    const first = launch()
    fireEvent.keyDown(card() as HTMLElement, { key: 'Escape' })
    expect(card()).toBeNull()
    expect(openLook).not.toHaveBeenCalled()
    expect(localStorage.getItem(LOOK)).toBe('1')
    first.unmount()
    launch()
    expect(card()).toBeNull()
  })

  it('a new install is never shown it', () => {
    // No wizard mark: nothing was set up before this launch (the wizard itself shows the looks).
    launch()
    expect(card()).toBeNull()
    expect(localStorage.getItem(LOOK)).toBeNull()
  })

  it.each([
    ['transmitting', { ...QUIET, radio: { ...QUIET.radio, transmitting: true } }],
    ['keyed at the rig', { ...QUIET, radio: { ...QUIET.radio, rigKeyed: true } }],
    ['the transmitter busy', { ...QUIET, radio: { ...QUIET.radio, txBusyReason: 'tune' } }],
    ['a contest running', { ...QUIET, mode: 'fieldDay' }],
  ] as [string, Chrome][])('never opens over operating (%s): it waits for the next launch, unmarked', (_what, operating) => {
    existingUser()
    chrome = operating
    const first = launch()
    expect(card()).toBeNull()
    expect(localStorage.getItem(LOOK), 'marked seen without being shown').toBeNull()
    // The operating ends in the same session: it still does not open over the operator's work.
    chrome = QUIET
    first.rerender(shell())
    expect(card()).toBeNull()
    // The next launch, quiet: now it is offered.
    first.unmount()
    launch()
    expect(card()).toBeTruthy()
  })

  it('a transmission that begins while it is open takes it away, unmarked, and it returns next launch', () => {
    existingUser()
    const first = launch()
    expect(card()).toBeTruthy()
    chrome = { ...QUIET, radio: { ...QUIET.radio, transmitting: true } }
    act(() => first.rerender(shell()))
    expect(card(), 'the card stood over a transmission').toBeNull()
    expect(localStorage.getItem(LOOK)).toBeNull()
    expect(openLook).not.toHaveBeenCalled()
    // The over ends: it does not pop back up mid-session.
    chrome = QUIET
    act(() => first.rerender(shell()))
    expect(card()).toBeNull()
    first.unmount()
    launch()
    expect(card()).toBeTruthy()
  })

  it('waits its turn behind the "what moved" guide, never two dialogs at once', () => {
    localStorage.setItem(WIZARD, '1')
    launch()
    expect(guide()).toBeTruthy()
    expect(card()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: EN['frame.moved.close'] }))
    expect(guide()).toBeNull()
    expect(card()).toBeTruthy()
    expect(localStorage.getItem(LOOK), 'marked before the operator closed it').toBeNull()
  })

  it('waits for the chrome before deciding, and decides once', () => {
    existingUser()
    chrome = undefined
    const first = launch()
    expect(card()).toBeNull()
    chrome = QUIET
    act(() => first.rerender(shell()))
    expect(card()).toBeTruthy()
  })
})

// The one-time UI scale reset notice (useZoomResetNotice.tsx) is offered at the same launch to the same
// operator. Wired as App wires it: it waits for the guide, and the card waits for it (`lookWaits`). The
// order is guide, then the reset notice, then the card; never two dialogs at once.
describe('with the one-time UI scale reset notice, wired as App wires it', () => {
  function Wired() {
    const s = useScale()
    const [whatMoved, setWhatMoved] = useState<'deciding' | 'none' | 'open' | 'closed'>('deciding')
    const zoom = useZoomResetNotice({
      ready: chrome != null,
      contestRunning: chrome?.mode === 'fieldDay',
      onAir: false,
      whatMoved,
      mode: s.mode,
      cap: s.cap,
      fitRule: s.fitRule,
      setMode: s.setMode,
      setCap: s.setCap,
      setFitRule: s.setFitRule,
    })
    return (
      <AppShell
        tx={{} as never}
        onOpenLook={openLook}
        onMovedDecided={(opened) => setWhatMoved(opened ? 'open' : 'none')}
        onMovedClose={() => setWhatMoved('closed')}
        lookWaits={zoom.busy}
        overlays={zoom.notice}
      >
        <div />
      </AppShell>
    )
  }
  // `hidden: true`: a modal dialog hides everything else from the accessibility tree, a second dialog
  // under it included, so a plain role query would not see two at once.
  const reset = () => screen.queryByRole('dialog', { name: EN['settings.workspace.scale.reset.title'], hidden: true })
  const dialogs = () => screen.queryAllByRole('dialog', { hidden: true }).length
  async function launchWired() {
    const r = render(<Wired />)
    await act(async () => {
      await new Promise((res) => requestAnimationFrame(() => res(null)))
    })
    return r
  }

  it('the reset notice first, then the card after it, in the same launch', async () => {
    existingUser()
    localStorage.setItem('nexus-ui-scale-mode', '110')
    await launchWired()
    expect(reset(), 'the reset notice did not open').toBeTruthy()
    expect(card()).toBeNull()
    expect(dialogs()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: EN['settings.workspace.scale.reset.ok'] }))
    expect(reset()).toBeNull()
    expect(card(), 'the card did not follow the notice').toBeTruthy()
    expect(dialogs()).toBe(1)
  })

  it('the guide, then the reset notice, then the card: one at a time', async () => {
    localStorage.setItem(WIZARD, '1')
    localStorage.setItem('nexus-ui-scale-mode', '110')
    await launchWired()
    expect(guide()).toBeTruthy()
    expect(dialogs()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: EN['frame.moved.close'] }))
    expect(reset()).toBeTruthy()
    expect(card()).toBeNull()
    expect(dialogs()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: EN['settings.workspace.scale.reset.ok'] }))
    expect(card()).toBeTruthy()
    expect(dialogs()).toBe(1)
  })

  it('with nothing to reset, the card opens at once', async () => {
    existingUser()
    await launchWired()
    expect(reset()).toBeNull()
    expect(card()).toBeTruthy()
  })
})
