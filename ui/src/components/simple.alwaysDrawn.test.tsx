// @vitest-environment jsdom
//
// WHAT THE SIMPLE LAYOUT PROMISES DRAWN WITH NO PRESS, ON CW AND PHONE. The real cockpits in their board frames, in the
// Simple layout at the laptop's width class, on their Simple boards, with nothing pressed:
//   CW     the latch, Tune, Stop TX, Split, every macro key, His call, the send box and Send, the keyer
//          and profile pickers, the log
//   Phone  the latch, Tune, Stop TX, Split, PTT, Lock, the voice keyer's fold, the log
// each found by its accessible name or its own class, inside the frame's transmit strip or dock: never in the head,
// the canvas or a sheet. And the same set stands with each of the Simple sheets open (⋯ Radio, the scope's ⚙), and on
// CW the dock is the same children in the same order as in Full, in its Simple grid.
// (FT's promise is held by simple.txParity.test.tsx; the boxes of all three by the simplestop probe in real Chrome.)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => ({
  ...(await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
  getVoiceMessages: vi.fn(async () => [{ slot: 1, label: 'CQ', file: '/tmp/cq.wav' }]),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

import { PhoneCockpit } from './PhoneCockpit'
import { CwCockpit } from './CwCockpit'
import { panelsWith, settle, snap, boxSource, spotsBoard, neededBoard } from './stop-line.testkit'
import { ShellSlotHost } from '../shell/shellSlots'
import type { CwPanelId, PhonePanelId } from '../features/panelState'
import { publishFeedBoards } from '../features/selfFed/feeds'
import { __resetLayoutForTests } from '../features/layout'
import { STOP_CONTROL } from './stopControl'

vi.setConfig({ testTimeout: 30_000 })

const html = document.documentElement
beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  publishFeedBoards({ spotsFeed: { rows: [], board: spotsBoard }, neededBoard })
})
afterEach(() => {
  cleanup()
  html.removeAttribute('data-viewport')
  localStorage.clear()
  __resetLayoutForTests()
})

/** A screen in its frame, in a layout, at the window's md class (1280×720 and 1366×768 at 100 %). */
async function draw(screen: 'cw' | 'phone', layout: 'simple' | 'full', store: Record<string, string> = {}) {
  if (layout === 'simple') localStorage.setItem('nexus-layout', 'simple')
  for (const [k, v] of Object.entries(store)) localStorage.setItem(k, v)
  __resetLayoutForTests()
  html.setAttribute('data-viewport', 'md')
  render(
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      {screen === 'cw' ? (
        <CwCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panelsWith<CwPanelId>([])} boxes={boxSource} framed />
      ) : (
        <PhoneCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panelsWith<PhonePanelId>([])} boxes={boxSource} framed />
      )}
    </>,
  )
  await settle()
  await settle()
  const frame = document.querySelector<HTMLElement>(`main.board-frame[data-frame="${screen}"]`)!
  return { frame, strip: frame.querySelector<HTMLElement>(':scope > .cockpit-txstrip')!, dock: frame.querySelector<HTMLElement>(':scope > .cockpit-txdock')! }
}
const names = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('button, input, select, [role="button"]')]
    .map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim())
    // The meters' larger-pane toggle is one button whose name says which way it goes (the pane is on Full's board and a
    // tick away on Simple's): the same control under either name.
    .map((n) => n.replace(/^(Hide|Show) the large TX meters pane$/, 'the large TX meters pane toggle'))
const has = (root: HTMLElement, re: RegExp) => names(root).some((n) => re.test(n))
const sheetBtn = (frame: HTMLElement, id: string) => frame.querySelector<HTMLButtonElement>(`[data-sheet-button="${id}"]`)

/** The promised set of a screen: [what, where ('strip' | 'dock'), how it is found]. */
type Promise_ = [what: string, where: 'strip' | 'dock', find: RegExp | string]
const CW: Promise_[] = [
  ['the latch', 'strip', '.monitor'],
  ['Tune', 'strip', /^tune$|^tuning…$/i],
  ['Stop TX', 'strip', /^stop tx$/i],
  ['Split', 'strip', '.ph-split-toggle'],
  ['a macro key', 'dock', '.cw-macro'],
  ['His call', 'dock', '.cw-hiscall-input'],
  ['the send box', 'dock', '.cw-type'],
  ['Send', 'dock', '.cw-send-btn'],
  ['the keyer and profile pickers', 'dock', '.cw-dock-settings select'],
  ['the log', 'dock', '.radio-dock-log'],
]
const PHONE: Promise_[] = [
  ['the latch', 'strip', '.monitor'],
  ['Tune', 'strip', /^tune$|^tuning…$/i],
  ['Stop TX', 'strip', /^stop tx$/i],
  ['Split', 'strip', '.ph-split-toggle'],
  ['PTT', 'dock', '.ph-ptt'],
  ['Lock', 'dock', '.ph-lock'],
  ['the voice keyer’s fold', 'dock', '.ph-keyer-fold'],
  // The keyer's own ■ Stop (it ends a voice message): drawn while the keyer is unfolded, as it is here and by default.
  ['the voice keyer’s Stop', 'dock', '.vk-stop'],
  ['the log', 'dock', '.radio-dock-log'],
]
function missing(v: Awaited<ReturnType<typeof draw>>, promised: Promise_[]): string[] {
  return promised.filter(([, where, find]) => (typeof find === 'string' ? v[where].querySelector(find) == null : !has(v[where], find))).map(([what]) => what)
}

describe.each([['cw', CW], ['phone', PHONE]] as const)('%s in the Simple layout', (screen, promised) => {
  it('is on its Simple board, under the one-line radio head', async () => {
    const v = await draw(screen, 'simple')
    expect(v.frame.querySelector('.board-canvas')!.getAttribute('data-board')).toBe(`factory:${screen}-simple`)
    expect(v.frame.querySelector('.board-head .radio-head')).not.toBeNull()
    expect(html.getAttribute('data-layout')).toBe('simple')
  })

  it('draws everything it promises with no press, each in the strip or the dock', async () => {
    const v = await draw(screen, 'simple')
    expect(missing(v, promised)).toEqual([])
    // Stop TX is the strip's, marked, and nowhere in the head or the canvas.
    expect(v.strip.querySelector(STOP_CONTROL)).not.toBeNull()
    expect(v.frame.querySelector(`.board-head ${STOP_CONTROL}, .board-canvas ${STOP_CONTROL}`)).toBeNull()
  })

  it('the guard bites: the promised set is not found in the head or the canvas (control)', async () => {
    const v = await draw(screen, 'simple')
    const head = v.frame.querySelector<HTMLElement>('.board-head')!
    expect(missing({ ...v, strip: head, dock: head }, promised).length).toBeGreaterThan(5)
  })

  it('the same set stands with ⋯ Radio open and with the scope’s ⚙ open; neither sheet holds a transmit control', async () => {
    const v = await draw(screen, 'simple')
    for (const id of ['radio', 'scope']) {
      const b = sheetBtn(v.frame, id)
      expect(b, `${id}: its button`).not.toBeNull()
      await act(async () => void fireEvent.click(b!))
      const sheet = [...v.frame.querySelectorAll<HTMLElement>(`[data-frame-sheet="${id}"]`)].find((e) => !e.hidden)
      expect(sheet, `${id}: its sheet`).toBeTruthy()
      expect(missing(v, promised), id).toEqual([])
      expect(sheet!.querySelector(`${STOP_CONTROL}, .op-btn, .ph-ptt, .cw-macro, .cw-send-btn, .vk-slot`), `${id} holds a transmit control`).toBeNull()
      expect(sheet!.closest('.cockpit-txstrip, .cockpit-txdock'), `${id} stands in the strip or the dock`).toBeNull()
      await act(async () => void fireEvent.click(b!))
    }
  })

  it('the strip and the dock hold in Simple every control they hold in Full, by name and count', async () => {
    const count = (root: HTMLElement) => names(root).reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>())
    const full = await draw(screen, 'full')
    const want = [count(full.strip), count(full.dock)]
    cleanup()
    localStorage.clear()
    const simple = await draw(screen, 'simple')
    const got = [count(simple.strip), count(simple.dock)]
    for (const i of [0, 1]) expect([...want[i]].filter(([n, c]) => (got[i].get(n) ?? 0) < c).map(([n]) => n), i === 0 ? 'strip' : 'dock').toEqual([])
    expect(want[0].size + want[1].size).toBeGreaterThan(8)
  })
})

describe('CW’s dock in Simple is the same children in another grid', () => {
  const shape = (dock: HTMLElement) => [...dock.children].map((c) => c.className.split(' ').filter((k) => /^(cw-dock|radio-dock|cw-send|cockpit-txdock-keep)/.test(k)).join('.'))

  it('the same direct children in the same order as Full; the send line is still the keep row, the dock’s own child', async () => {
    const full = await draw('cw', 'full')
    const want = shape(full.dock)
    expect(full.dock.getAttribute('data-dock-form')).toBeNull()
    expect(full.dock.classList.contains('radio-dock-cw-simple')).toBe(false)
    cleanup()
    localStorage.clear()
    const simple = await draw('cw', 'simple')
    expect(shape(simple.dock)).toEqual(want)
    expect(simple.dock.getAttribute('data-dock-form')).toBe('simple')
    expect(simple.dock.classList.contains('radio-dock-cw-simple')).toBe(true)
    expect(simple.dock.querySelector(':scope > .cockpit-txdock-keep')!.querySelector('.cw-send-btn')).not.toBeNull()
  })

  it('every macro key the cockpit draws is in the dock, a whole bank of them (the count is the station’s setting: 8, 12 or 16)', async () => {
    const v = await draw('cw', 'simple')
    const keys = v.dock.querySelectorAll('.cw-macro').length
    expect(keys).toBeGreaterThanOrEqual(8)
    expect(keys % 4).toBe(0)
    expect(v.frame.querySelectorAll('.cw-macro').length).toBe(keys)
  })

  it('below md Simple draws Full’s dock: no Simple grid', async () => {
    localStorage.setItem('nexus-layout', 'simple')
    __resetLayoutForTests()
    html.setAttribute('data-viewport', 'sm')
    render(<CwCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panelsWith<CwPanelId>([])} boxes={boxSource} framed />)
    await settle()
    const dock = document.querySelector<HTMLElement>('main.board-frame[data-frame="cw"] > .cockpit-txdock')!
    expect(dock.getAttribute('data-dock-form')).toBeNull()
    expect(dock.classList.contains('radio-dock-cw-simple')).toBe(false)
  })
})

describe('Phone’s dock has no Simple form', () => {
  it('PTT is the same button in the same row with the voice keyer folded and unfolded', async () => {
    const v = await draw('phone', 'simple')
    const ptt = v.dock.querySelector('.ph-ptt')!
    const row = ptt.parentElement!
    const fold = v.dock.querySelector<HTMLButtonElement>('.ph-keyer-fold')!
    const before = fold.getAttribute('aria-expanded')
    await act(async () => void fireEvent.click(fold))
    expect(fold.getAttribute('aria-expanded')).not.toBe(before)
    expect(v.dock.querySelector('.ph-ptt')).toBe(ptt)
    expect(ptt.parentElement).toBe(row)
    expect(v.dock.getAttribute('data-dock-form')).toBeNull()
    expect(within(v.strip).getByRole('button', { name: /^stop tx$/i })).toBeTruthy()
  })
})
