// @vitest-environment jsdom
//
// ON PHONE ONE PRESS OF SPACE DOES ONE THING: IT TALKS, OR IT PRESSES THE FOCUSED CONTROL, NEVER BOTH; and a Space
// held down presses nothing more until it is let go, wherever the keyboard goes meanwhile. With the keyboard on the
// Help button, holding Space to talk opened Help as well, and its repeats chose the first item, whose dialog covered
// Stop TX with the radio keyed. Letting go always unkeys. Enter presses every control.
import { type ReactNode, useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import { useBandHideMenu } from './BandHideMenu'
import { CallRowMenu } from './CallRowMenu'
import { FrequencyReadout } from './FrequencyReadout'
import { HeaderOverflow } from './HeaderOverflow'
import { RecallPanel } from './RecallPanel'
import { Dialog } from './ui/Dialog'
import { Menu } from './ui/Menu'
import { StreamInputDispatcher } from '../remote-native/stream-input'
import type { CallHistory } from '../features/callHistory'
import type { AppSnapshot } from '../types'

const { setPtt, setTxEnabled } = vi.hoisted(() => ({
  setPtt: vi.fn(async () => ({})),
  setTxEnabled: vi.fn(async () => ({})),
}))
vi.mock('../api', async (real) => ({
  ...(await real<object>()), setPtt, setTxEnabled, armStreamMic: vi.fn(async () => true), releaseStreamMic: vi.fn(async () => {}),
}))
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (f: () => Promise<unknown>) => f()) }))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <input aria-label="log" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

const snap = (over = {}) =>
  ({
    mycall: 'KD9TAW',
    radio: { dialMhz: 14.25, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', transmitting: false, txEnabled: true, txAllowed: true, rxLevel: 0, ...over },
  }) as unknown as AppSnapshot

const chosen = vi.fn()
const heard = vi.fn()
const closed = vi.fn()
const Help = () => (
  <Menu
    trigger={<button type="button">Help</button>}
    items={[
      { label: 'Welcome', onSelect: () => chosen('Welcome') },
      { label: 'Report', onSelect: () => chosen('Report') },
    ]}
  />
)
const Page = ({ phone = true, over = {}, children }: { phone?: boolean; over?: object; children?: ReactNode }) => (
  <>
    {phone && <PhoneCockpit snap={snap(over)} theme="dark" onWorkSpot={() => {}} spots={[]} />}
    <Help />
    {/* A control that acts on key-down itself and asks nothing first. */}
    <div role="button" tabIndex={0} aria-label="own keys" onKeyDown={(e) => heard(e.key)} />
    {children}
  </>
)
const More = () => (
  <HeaderOverflow label="More" title="More">
    <button type="button">inside</button>
  </HeaderOverflow>
)

// Keys as a browser delivers them: the press and its repeats, then the release. A plain button or a tick box is
// clicked on Space's release (a button on Enter's press) unless the page cancelled the key-down that armed it.
let armed: Element | null = null
const isBox = (el: Element) => el.matches('input[type="checkbox"]')
const step = (k: string, repeat: boolean) => {
  const el = document.activeElement!
  const free = fireEvent.keyDown(el, { key: k, code: k === ' ' ? 'Space' : k, repeat })
  if (!free || !(el instanceof HTMLButtonElement || isBox(el))) return
  if (k === ' ') armed = el
  else if (!isBox(el)) fireEvent.click(el)
}
// An odd number: a menu button toggles its menu, so an even one would leave it as it was.
const repeats = (k = ' ') => { for (let i = 0; i < 7; i++) step(k, true) }
const down = (k = ' ') => { armed = null; step(k, false); repeats(k) }
const up = (k = ' ') => {
  const el = document.activeElement!
  const free = fireEvent.keyUp(el, { key: k, code: k === ' ' ? 'Space' : k })
  if (free && k === ' ' && armed === el) fireEvent.click(el)
  armed = null
}
const press = (k = ' ') => { down(k); up(k) }
const focus = (el: Element) => act(() => (el as HTMLElement).focus())
const help = () => screen.getByText('Help')
const openByMouse = () => fireEvent.pointerDown(help(), { button: 0, ctrlKey: false, pointerType: 'mouse' })
const menu = () => document.querySelector('[role="menu"]')
const item = (name: string) => screen.getByText(name).closest('[role="menuitem"]')!
const dial = () => document.querySelector('.readout.editable')!
const ptt = () => setPtt.mock.calls.map((c) => (c as unknown[])[0])
const pttBtn = () => document.querySelector<HTMLButtonElement>('.ph-ptt')!
const lockBox = () => [...document.querySelectorAll<HTMLInputElement>('.cockpit-txdock input[type="checkbox"]')].find((b) => /lock/i.test(b.closest('label')!.textContent!))!
const tickLock = () => { fireEvent.click(lockBox()); setPtt.mockClear() }
const leaveWindow = () => act(() => void window.dispatchEvent(new FocusEvent('blur')))

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('a Space that talks presses nothing', () => {
  it('on a menu button: keyed once, the menu stays shut, and letting go unkeys', () => {
    render(<Page />)
    focus(help())
    down()
    expect(ptt()).toEqual([true])
    expect(menu()).toBeNull()
    expect(chosen).not.toHaveBeenCalled()
    up()
    expect(ptt()).toEqual([true, false])
    expect(menu()).toBeNull()
  })

  it("on an open menu's item: keyed, and the item is not chosen", () => {
    render(<Page />)
    openByMouse()
    focus(item('Welcome'))
    press()
    expect(ptt()).toEqual([true, false])
    expect(chosen).not.toHaveBeenCalled()
  })

  it.each([{}, { txEnabled: false }, { txAllowed: false }])('a control with keys of its own hears no part of it: %j', (over) => {
    render(<Page over={over} />)
    focus(screen.getByLabelText('own keys'))
    press()
    expect(heard).not.toHaveBeenCalled()
  })

  it("a dialog's close button is not pressed", () => {
    render(
      <Page>
        <Dialog open onOpenChange={() => {}} title="Welcome">
          <button type="button" onClick={closed}>Close</button>
        </Dialog>
      </Page>,
    )
    focus(screen.getByText('Close'))
    press()
    expect(ptt()).toEqual([true, false])
    expect(closed).not.toHaveBeenCalled()
  })

  it('the ⋯ button: a later click opens it as if Space had never been pressed', () => {
    render(<Page><More /></Page>)
    const more = screen.getByRole('button', { name: 'More' })
    focus(more)
    press()
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(more)
  })

  it('held over the Remote stream', async () => {
    render(<Page />)
    focus(help())
    const stream = new StreamInputDispatcher(window as Window & typeof globalThis)
    const send = (action: 'down' | 'up', repeat = false) =>
      act(async () => stream.handle({ type: 'key', action, code: 'Space', key: ' ', modifiers: 0, repeat }))
    await send('down')
    expect(menu()).toBeNull()
    await send('down', true)
    expect(pttBtn().className).toContain('keyed')
    expect(menu()).toBeNull()
    await send('up')
    expect(pttBtn().className).not.toContain('keyed')
    expect(menu()).toBeNull()
    stream.dispose()
  })
})

// Everywhere the keyboard can go while Space is down, the places where Space presses included.
const GOES: [string, ReactNode, () => Element][] = [
  ['a menu button', null, help],
  ['a control with keys of its own', null, () => screen.getByLabelText('own keys')],
  [
    'the ⊞ Panels popover',
    <div className="panels-menu-pop">
      <button type="button" onKeyDown={(e) => heard(e.key)} onClick={() => chosen('undo')}>Undo</button>
    </div>,
    () => screen.getByText('Undo'),
  ],
  ['a tick box', <input type="checkbox" aria-label="tick" onKeyDown={(e) => heard(e.key)} onChange={() => chosen('tick')} />, () => screen.getByLabelText('tick')],
  ['a text box', <input aria-label="call" onKeyDown={(e) => heard(e.key)} />, () => screen.getByLabelText('call')],
  ['the dial', <FrequencyReadout dialMhz={14.25} editable onCommit={() => {}} />, dial],
]
const nothingPressed = () => {
  expect(menu()).toBeNull()
  expect(heard).not.toHaveBeenCalled()
  expect(chosen).not.toHaveBeenCalled()
  expect(document.querySelector('.readout.editing')).toBeNull()
}

describe('a Space already down presses nothing more until it is let go', () => {
  it.each(GOES)('talking, the keyboard goes to %s: nothing pressed, and letting go there unkeys', (_n, extra, to) => {
    render(<Page>{extra}</Page>)
    down()
    focus(to())
    repeats()
    nothingPressed()
    expect(ptt()).toEqual([true])
    up()
    nothingPressed()
    expect(ptt()).toEqual([true, false])
  })

  it('talking, let go on a control that keeps the key-up to itself: it unkeys all the same', () => {
    render(<Page><button type="button" onKeyUp={(e) => e.stopPropagation()}>quiet</button></Page>)
    down()
    focus(screen.getByText('quiet'))
    up()
    expect(ptt()).toEqual([true, false])
  })

  it('talking, Help opened by the mouse and the pointer rests on an item: not chosen, and letting go unkeys', () => {
    render(<Page />)
    down()
    openByMouse()
    focus(item('Welcome'))
    repeats()
    expect(chosen).not.toHaveBeenCalled()
    up()
    expect(chosen).not.toHaveBeenCalled()
    expect(ptt()).toEqual([true, false])
  })

  it.each(GOES)('the over ended by the window losing focus, Space still down on %s: nothing pressed', (_n, extra, to) => {
    render(<Page>{extra}</Page>)
    down()
    leaveWindow()
    expect(ptt()).toEqual([true, false])
    focus(to())
    repeats()
    up()
    nothingPressed()
    expect(ptt()).toEqual([true, false])
  })

  it('Phone left with Space down: nothing on the next screen is pressed, and the next press works there', () => {
    const { rerender } = render(<Page />)
    down()
    rerender(<Page phone={false} />)
    expect(ptt()).toEqual([true, false])
    focus(help())
    repeats()
    expect(menu()).toBeNull()
    expect(chosen).not.toHaveBeenCalled()
    up()
    step(' ', false)
    expect(menu()).not.toBeNull()
    expect(ptt()).toEqual([true, false])
  })

  it('Lock ticked with Space down does not leave the rest of it to the tick box', () => {
    render(<Page />)
    down()
    fireEvent.click(lockBox())
    focus(lockBox())
    repeats()
    up()
    expect(lockBox().checked).toBe(true)
    expect(ptt()).toEqual([true, false])
  })

  it('a key-up lost to another window does not cost the next press', () => {
    render(<Page><FrequencyReadout dialMhz={14.25} editable onCommit={() => {}} /></Page>)
    down()
    leaveWindow()
    down()
    expect(ptt()).toEqual([true, false, true])
    leaveWindow()
    focus(dial())
    down()
    expect(document.querySelector('.readout.editing')).not.toBeNull()
  })
})

describe('with Lock on Space presses the focused control, once, and keys only on PTT', () => {
  it('held on a menu button: the menu opens and no item is chosen; nothing is keyed', () => {
    render(<Page />)
    tickLock()
    focus(help())
    step(' ', false)
    expect(menu()).not.toBeNull()
    focus(item('Welcome'))
    repeats()
    up()
    expect(chosen).not.toHaveBeenCalled()
    press()
    expect(chosen.mock.calls).toEqual([['Welcome']])
    expect(ptt()).toEqual([])
  })

  it('a plain button is pressed once', () => {
    render(<Page><button type="button" onClick={closed}>Close</button></Page>)
    tickLock()
    focus(screen.getByText('Close'))
    press()
    expect(closed).toHaveBeenCalledTimes(1)
    expect(ptt()).toEqual([])
  })

  it('the press that keyed a locked over presses nothing where the keyboard goes next, and the over goes on', () => {
    render(<Page />)
    tickLock()
    focus(pttBtn())
    down()
    focus(help())
    repeats()
    up()
    expect(menu()).toBeNull()
    expect(chosen).not.toHaveBeenCalled()
    expect(ptt()).toEqual([true])
    focus(pttBtn())
    press()
    expect(ptt()).toEqual([true, false])
  })
})

describe('where Space presses, it still presses and keys nothing', () => {
  it('the dial opens for typing, and the held key types nothing in it', () => {
    render(<Page><FrequencyReadout dialMhz={14.25} editable onCommit={() => {}} /></Page>)
    focus(dial())
    step(' ', false)
    const box = document.querySelector<HTMLInputElement>('.readout.editing input')
    expect(box).not.toBeNull()
    focus(box!)
    expect(fireEvent.keyDown(box!, { key: ' ', code: 'Space', repeat: true })).toBe(false)
    up()
    expect(ptt()).toEqual([])
  })

  const CallMenu = () => {
    const [on, setOn] = useState(true)
    return on ? <CallRowMenu call="W1AW" onClose={() => setOn(false)} /> : null
  }
  const BandMenu = () => {
    const bands = useBandHideMenu(['20m', '40m'])
    return (
      <button type="button" data-band="40m" {...bands.on('40m')}>
        40m{bands.at('40m')}
      </button>
    )
  }
  it.each([
    ['a call', <CallMenu />],
    ['a band', <BandMenu />],
  ])('the right-click menu of %s', (_n, card) => {
    render(<Page>{card}</Page>)
    const band = document.querySelector('[data-band="40m"]')
    if (band) fireEvent.contextMenu(band)
    const first = document.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')!
    first.addEventListener('click', () => chosen('item'))
    focus(first)
    press()
    expect(chosen).toHaveBeenCalledTimes(1)
    expect(ptt()).toEqual([])
  })

  it('the comment arrow of a worked-before row', () => {
    const hist = {
      qsos: [{ call: 'W1ABC', grid: 'FN31', band: '20m', freqMhz: 14.25, mode: 'SSB', rstSent: '59', rstRcvd: '57', whenUnix: 1_700_000_000, comment: 'a long comment' }],
      count: 1, workedBefore: true, dupeThisBand: false, lastUnix: 1_700_000_000, confirmedCount: 0, bands: ['20m'], modes: ['SSB'],
    } as unknown as CallHistory
    render(<Page><RecallPanel call="W1ABC" band="20m" hist={hist} onOpenLog={() => chosen('log')} /></Page>)
    const arrow = () => document.querySelector<HTMLElement>('.recall-log-cmt-toggle')!
    focus(arrow())
    press()
    expect(arrow().getAttribute('aria-expanded')).toBe('true')
    expect(chosen).not.toHaveBeenCalled()
    expect(ptt()).toEqual([])
  })
})

describe('Enter presses every control and keys nothing', () => {
  it.each([false, true])('Lock on: %s', (lock) => {
    render(
      <Page>
        <button type="button" onClick={closed}>Close</button>
        <More />
      </Page>,
    )
    if (lock) tickLock()
    focus(help())
    step('Enter', false)
    expect(menu()).not.toBeNull()
    focus(item('Report'))
    step('Enter', false)
    expect(chosen.mock.calls).toEqual([['Report']])
    focus(screen.getByText('Close'))
    step('Enter', false)
    expect(closed).toHaveBeenCalledTimes(1)
    const more = screen.getByRole('button', { name: 'More' })
    focus(more)
    step('Enter', false)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(ptt()).toEqual([])
  })
})
