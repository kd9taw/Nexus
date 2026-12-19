// @vitest-environment jsdom
//
// A HELD TALK KEY WHOSE KEY-UP GOES TO ANOTHER WINDOW, OR TO A DROPDOWN, MUST NOT LEAVE THE RIG KEYED; and in Lock, one press of
// Space or Enter on the PTT button is one toggle, however long it is held.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import { StreamInputDispatcher } from '../remote-native/stream-input'
import { TextMenu } from './TextMenu'
import type { AppSnapshot } from '../types'

const { setPtt, setTxEnabled, haltTx, stopVoice, setTune, stopRemoteMic } = vi.hoisted(() => ({
  setPtt: vi.fn(async () => ({})),
  setTxEnabled: vi.fn(async () => ({})),
  haltTx: vi.fn(async () => ({})),
  stopVoice: vi.fn(async () => ({})),
  setTune: vi.fn(async () => ({})),
  stopRemoteMic: vi.fn(async () => {}),
}))
vi.mock('../api', async (real) => ({
  ...(await real<object>()), setPtt, setTxEnabled, haltTx, stopVoice, setTune,
  armStreamMic: vi.fn(async () => true), releaseStreamMic: stopRemoteMic,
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
const show = (over = {}) => render(<PhoneCockpit snap={snap(over)} theme="dark" onWorkSpot={() => {}} spots={[]} />)
const pttBtn = () => document.querySelector<HTMLButtonElement>('.ph-ptt')!
const tickLock = () =>
  fireEvent.click([...document.querySelectorAll<HTMLInputElement>('.cockpit-txdock input[type="checkbox"]')].find((b) => /lock/i.test(b.closest('label')!.textContent!))!)
const key = (type: 'keyDown' | 'keyUp', k = ' ', repeat = false) =>
  fireEvent[type](document.activeElement!, { key: k, code: k === ' ' ? 'Space' : k, repeat })
const repeats = (k = ' ') => { for (let i = 0; i < 9; i++) key('keyDown', k, true) }
const leave = () => act(() => void window.dispatchEvent(new FocusEvent('blur')))
const back = () => act(() => void window.dispatchEvent(new FocusEvent('focus')))
const ptt = () => setPtt.mock.calls.map((c) => (c as unknown[])[0])

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('Space held, the window loses focus: unkeyed at once, and the button says so', () => {
  show()
  key('keyDown')
  repeats()
  expect(ptt()).toEqual([true])
  leave()
  expect(ptt()).toEqual([true, false])
  expect(pttBtn().textContent).toBe('PUSH TO TALK')
})

it('coming back does not key again, still holding or not; a new press does', () => {
  show()
  key('keyDown')
  leave()
  back()
  repeats()
  key('keyUp')
  expect(ptt()).toEqual([true, false])
  key('keyDown')
  key('keyUp')
  expect(ptt()).toEqual([true, false, true, false])
})

it('a key-up lost altogether does not stop the next press', () => {
  show()
  key('keyDown')
  leave()
  back()
  key('keyDown')
  expect(ptt()).toEqual([true, false, true])
})

it('focus moving inside the window is not the window losing it', () => {
  show()
  act(() => pttBtn().focus())
  key('keyDown')
  act(() => document.querySelector<HTMLElement>('[aria-label="log"]')!.focus())
  act(() => (document.activeElement as HTMLElement).blur())
  expect(ptt()).toEqual([true])
  key('keyUp')
  expect(ptt()).toEqual([true, false])
})

it('a locked over goes on when the window loses focus', () => {
  show()
  tickLock()
  setPtt.mockClear()
  act(() => pttBtn().focus())
  key('keyDown', 'Enter')
  key('keyUp', 'Enter')
  expect(ptt()).toEqual([true])
  leave()
  expect(ptt()).toEqual([true])
  // Space on the button in Lock too, still held as the window goes.
  key('keyDown')
  key('keyUp')
  key('keyDown')
  leave()
  expect(ptt()).toEqual([true, false, true])
})

it('Space is not down: losing focus sends nothing at all, so a message, tune or another key goes on', () => {
  show()
  leave()
  key('keyDown')
  key('keyUp')
  setPtt.mockClear()
  leave()
  for (const f of [setPtt, haltTx, stopVoice, setTune, setTxEnabled, stopRemoteMic]) expect(f).not.toHaveBeenCalled()
})

it('a press let go of has no hold on a later PTT press', () => {
  show()
  key('keyDown')
  key('keyUp')
  fireEvent.pointerDown(pttBtn())
  leave()
  expect(ptt()).toEqual([true, false, true])
})

it('the Remote stream pressing Space does not take this window\'s hold away', async () => {
  show()
  key('keyDown')
  const stream = new StreamInputDispatcher(window as Window & typeof globalThis)
  await act(async () => stream.handle({ type: 'key', action: 'down', code: 'Space', key: ' ', modifiers: 0, repeat: false }))
  leave()
  expect(ptt()).toContain(false)
  stream.dispose()
})

it('a refused Space press leaves nothing to let go of', () => {
  show({ txEnabled: false })
  key('keyDown')
  leave()
  expect(ptt()).toEqual([])
})

it('a press of the PTT button keeps its own release', () => {
  show()
  // Space let go of, or lost to another window, has no hold on it.
  key('keyDown')
  key('keyUp')
  key('keyDown')
  leave()
  setPtt.mockClear()
  fireEvent.pointerDown(pttBtn())
  leave()
  expect(ptt()).toEqual([true])
  fireEvent.pointerUp(pttBtn())
  expect(ptt()).toEqual([true, false])
})

it('Space held over the Remote stream is the far operator\'s: this window\'s focus does not end it', async () => {
  show()
  const stream = new StreamInputDispatcher(window as Window & typeof globalThis)
  const send = (action: 'down' | 'up') =>
    act(async () => stream.handle({ type: 'key', action, code: 'Space', key: ' ', modifiers: 0, repeat: false }))
  await send('down')
  expect(pttBtn().className).toContain('keyed')
  await act(async () => void window.dispatchEvent(new FocusEvent('blur')))
  expect(pttBtn().className).toContain('keyed')
  expect(stopRemoteMic).not.toHaveBeenCalled()
  await send('up')
  expect(stopRemoteMic).toHaveBeenCalledTimes(1)
  stream.dispose()
})

it.each([' ', 'Enter'])('Lock: %j held on the PTT button toggles once, on and off', (k) => {
  show()
  tickLock()
  setPtt.mockClear()
  act(() => pttBtn().focus())
  key('keyDown', k)
  repeats(k)
  key('keyUp', k)
  expect(ptt()).toEqual([true])
  key('keyDown', k)
  repeats(k)
  key('keyUp', k)
  expect(ptt()).toEqual([true, false])
})

it.each([' ', 'Enter'])('Lock: no repeat of a held %j is left to the browser', (k) => {
  show()
  tickLock()
  act(() => pttBtn().focus())
  expect(key('keyDown', k)).toBe(false)
  expect(key('keyDown', k, true)).toBe(false)
})

it('Lock with TX off: a held press turns TX on and does not go on to key', async () => {
  const { rerender } = show({ txEnabled: false })
  tickLock()
  setPtt.mockClear()
  act(() => pttBtn().focus())
  key('keyDown', 'Enter')
  expect(setTxEnabled).toHaveBeenCalledTimes(1)
  rerender(<PhoneCockpit snap={snap()} theme="dark" onWorkSpot={() => {}} spots={[]} />)
  repeats('Enter')
  expect(ptt()).toEqual([])
})

// WHAT THE SYSTEM DRAWS OVER THE PAGE TAKES THE KEYS WITH NO BLUR: the page sees it open, and never the key-up.
// Each is put in the page beside the cockpit, as the log form's dropdowns and the voice keyer's file box are.
const put = (html: string) => {
  const host = document.createElement('div')
  host.id = 'put'
  host.innerHTML = html
  document.body.append(host)
  return host.firstElementChild as HTMLElement
}
afterEach(() => document.querySelectorAll('#put').forEach((h) => h.remove()))
/** Long enough for what waits for a press's own handlers. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 5)))
const SELECT = '<select><option>SSB</option><option>FM</option></select>'
type Take = [name: string, html: string, take: (el: HTMLElement) => void]
const TAKES: Take[] = [
  ['a dropdown opened with the mouse', SELECT, (el) => fireEvent.mouseDown(el)],
  ['a dropdown opened with Enter', SELECT, (el) => fireEvent.keyDown(el, { key: 'Enter', code: 'Enter' })],
  ['a dropdown opened with Alt and an arrow', SELECT, (el) => fireEvent.keyDown(el, { key: 'ArrowDown', code: 'ArrowDown', altKey: true })],
  ['a dropdown opened with F4', SELECT, (el) => fireEvent.keyDown(el, { key: 'F4', code: 'F4' })],
  ['a right-click menu', '<p>x</p>', (el) => fireEvent.contextMenu(el)],
  ['a drag', '<a href="#x">x</a>', (el) => fireEvent.dragStart(el)],
  ['a file dialog', '<input type="file" hidden>', (el) => el.click()],
]

it.each(TAKES)('Space held, %s: unkeyed, and not keyed again until a new press', async (_n, html, take) => {
  show()
  const el = put(html)
  key('keyDown')
  repeats()
  take(el)
  await settle()
  expect(ptt()).toEqual([true, false])
  expect(pttBtn().textContent).toBe('PUSH TO TALK')
  repeats()
  key('keyUp')
  expect(ptt()).toEqual([true, false])
  key('keyDown')
  expect(ptt()).toEqual([true, false, true])
})

it.each(TAKES)('Space not down, %s: nothing is sent, so a PTT press, a message or a tune goes on', async (_n, html, take) => {
  show()
  key('keyDown')
  key('keyUp')
  fireEvent.pointerDown(pttBtn())
  setPtt.mockClear()
  take(put(html))
  await settle()
  for (const f of [setPtt, haltTx, stopVoice, setTune, setTxEnabled, stopRemoteMic]) expect(f).not.toHaveBeenCalled()
})

it.each(TAKES)('a locked over, %s: goes on', async (_n, html, take) => {
  show()
  tickLock()
  setPtt.mockClear()
  act(() => pttBtn().focus())
  key('keyDown')
  take(put(html))
  await settle()
  expect(ptt()).toEqual([true])
})

// What opens nothing: Space's key-up still comes, so the over is the operator's to end.
const KEEPS: Take[] = [
  ['a button', '<button>x</button>', (el) => { fireEvent.mouseDown(el); fireEvent.click(el) }],
  ['a text box', '<input>', (el) => { fireEvent.mouseDown(el); fireEvent.click(el); fireEvent.keyDown(el, { key: 'Enter' }) }],
  ['a tick box', '<input type="checkbox">', (el) => { fireEvent.mouseDown(el); fireEvent.click(el) }],
  ['a dropdown that is off', SELECT.replace('<select', '<select disabled'), (el) => fireEvent.mouseDown(el)],
  ['a dropdown moved to or stepped by key', SELECT, (el) => { el.focus(); for (const k of ['ArrowDown', 'Tab', 'f']) fireEvent.keyDown(el, { key: k, code: k }) }],
  ['a dropdown, the other mouse buttons', SELECT, (el) => { fireEvent.mouseDown(el, { button: 1 }); fireEvent.mouseDown(el, { button: 2 }) }],
  ["a right-click that opens Nexus's own menu", '<p>x</p>', (el) => { el.oncontextmenu = (e) => e.preventDefault(); fireEvent.contextMenu(el) }],
  ['a drag the page refuses', '<p>x</p>', (el) => { el.ondragstart = (e) => e.preventDefault(); fireEvent.dragStart(el) }],
]

it.each(KEEPS)('Space held, %s: the over goes on until Space comes up', async (_n, html, use) => {
  show()
  const el = put(html)
  key('keyDown')
  use(el)
  await settle()
  expect(ptt()).toEqual([true])
  key('keyUp')
  expect(ptt()).toEqual([true, false])
})

it('a right-click no handler above it hears still lets go', async () => {
  show()
  const el = put('<p>x</p>')
  el.oncontextmenu = (e) => e.stopPropagation()
  key('keyDown')
  fireEvent.contextMenu(el)
  await settle()
  expect(ptt()).toEqual([true, false])
})

it("a dropdown pressed over the Remote stream opens nothing here, so this window's over goes on", async () => {
  show()
  const el = put(SELECT)
  key('keyDown')
  const was = document.elementFromPoint
  document.elementFromPoint = () => el
  const stream = new StreamInputDispatcher(window as Window & typeof globalThis)
  const heard = vi.fn()
  el.addEventListener('mousedown', heard)
  const at = { x: 0.5, y: 0.5, button: 0, modifiers: 0, pointerType: 'mouse' as const, clicks: 1 }
  await act(async () => stream.handle({ type: 'pointer', action: 'down', buttons: 1, ...at }))
  await settle()
  expect(heard).toHaveBeenCalled()
  expect(ptt()).toEqual([true])
  stream.dispose()
  document.elementFromPoint = was
})

// The page's own right-click menu (TextMenu: Copy on highlighted text) takes no key from the over: the webview's
// menu, which would, never opens, and Space's key-up still reaches Phone with the menu open.
it("Space held, a right-click over highlighted text opens Nexus's Copy menu: the over goes on until Space comes up", async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  render(<TextMenu />)
  show()
  const el = put('<p>KD9TAW 59</p>')
  const range = document.createRange()
  range.selectNodeContents(el)
  document.getSelection()!.removeAllRanges()
  document.getSelection()!.addRange(range)
  key('keyDown')
  fireEvent.contextMenu(el)
  await settle()
  expect(document.querySelector('[role="menu"]'), 'the Copy menu is open').toBeTruthy()
  expect(document.activeElement?.closest('[role="menu"]'), 'and has the keyboard').toBeTruthy()
  repeats()
  expect(ptt()).toEqual([true])
  key('keyUp')
  expect(ptt()).toEqual([true, false])
  document.getSelection()!.removeAllRanges()
})
