// @vitest-environment jsdom
//
// THE FILTER WIDTH AND THE NOTCH, TYPED, WHEELED AND STEPPED (#674), on the real Phone and CW cockpits.
//
// `Station` below plays the station and its radio: `setFilterWidth` answers with a snapshot that shows the width asked
// for at once (`Engine::request_filter_width`), the radio takes the last one at the next poll, 750 ms, and ROUNDS it to
// a width it has, and a read-back up to 3 s later puts the radio's own width on the screen. The tables are Hamlib
// 4.7.1's for the FTDX10 (`newcat_set_rx_bandwidth`: the next width UP) and Nexus's own for an Icom (the nearest one,
// a tie up).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { PhoneCockpit } from './PhoneCockpit'
import { CwCockpit } from './CwCockpit'
import { haltTx, setFilterWidth, setNotchFreq, setPtt } from '../api'
import { useEscStop } from '../useEscStop'
import type { AppSnapshot } from '../types'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    getSettings: vi.fn(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 } })),
    getCatCwUnprovenRigModels: vi.fn(async () => []),
    getBandPlan: vi.fn(async () => []),
    getLicensedBandPlan: vi.fn(async () => []),
    askLog: vi.fn(() => new Promise(() => {})),
    searchParks: vi.fn(async () => []),
    cwDecode: vi.fn(async () => ({ text: '', wpm: 20, sent: [], candidates: [], state: 'listening' })),
    readRotator: vi.fn(async () => null),
    getSatTrackStatus: vi.fn(async () => null),
    getSatTransponder: vi.fn(async () => null),
    setCwKeyer: vi.fn(async () => null),
    selectPeer: vi.fn(async () => null),
    haltTx: vi.fn(async () => null),
  }
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (a: () => Promise<unknown>) => a()) }))
vi.mock('./CockpitHeader', () => ({
  CockpitHeader: ({ children }: { children?: unknown }) => <header className="cockpit-header">{children as never}</header>,
}))
vi.mock('./BandStrip', () => ({ BandStrip: () => null }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => null }))
vi.mock('./LogEntry', () => ({ LogEntry: () => null }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
// The scope's filter edge, for a test to drag.
let dragEdge: ((hz: number) => void) | undefined
vi.mock('./PhoneScope', () => ({
  PhoneScope: (p: { onPassband?: (hz: number) => void }) => {
    dragEdge = p.onPassband
    return null
  },
}))

const width = vi.mocked(setFilterWidth)
const notch = vi.mocked(setNotchFreq)

type Mode = 'phone' | 'cw'
type Rounds = (hz: number) => number
const up = (table: number[]): Rounds => (hz) => table.find((w) => hz <= w) ?? table[table.length - 1]
const FTDX10_SSB = up([300, 400, 600, 850, 1100, 1200, 1500, 1650, 1800, 1950, 2100, 2200, 2300, 2400, 2500, 2600, 2700, 2800, 2900, 3000, 3200, 3500, 4000])
const FTDX10_CW = up([50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 800, 1200, 1400, 1700, 2000, 2400, 3000])
const FT991_SSB = up([200, 400, 600, 850, 1100, 1350, 1500, 1650, 1800, 1950, 2100, 2200, 2300, 2400, 2500, 2600, 2700, 2800, 2900, 3000, 3200])
const FT991_CW = up([50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 800, 1200, 1400, 1700, 2000, 2400, 3000])
const ICOM_WIDTHS = [...Array.from({ length: 10 }, (_, i) => 50 + 50 * i), ...Array.from({ length: 31 }, (_, i) => 600 + 100 * i)]
const ICOM: Rounds = (hz) => ICOM_WIDTHS.reduce((best, w) => (Math.abs(w - hz) <= Math.abs(best - hz) ? w : best))
const ANY: Rounds = (hz) => hz

function snapOf(mode: Mode, radio: Record<string, unknown>): AppSnapshot {
  return {
    mycall: 'KD9TAW', hunt: null, activeRadioId: 'a',
    radio: {
      dialMhz: mode === 'cw' ? 14.05 : 14.25, band: '20m', catOk: true, sideband: 'USB', sidebandOverride: null,
      rigMode: mode === 'cw' ? 'CW' : 'USB', transmitting: false, txEnabled: true, txAllowed: true, qsoRecording: false,
      rfPower: null, micGain: null, nrLevel: 0.3, agc: 'fast', nb: true, nr: true, notch: true, manualNotch: true,
      notchFreqHz: 1500, comp: null, vox: null, filterWidthHz: mode === 'cw' ? 500 : 2400, splitTxMhz: null,
      smeterDb: null, rxLevel: 0, phoneSegLo: null, phoneSegHi: null, operatingMode: mode, cwWpm: 22, cwKeyer: 'cat',
      ...radio,
    },
    aiCw: { enabled: true, status: 'ready' },
  } as unknown as AppSnapshot
}

/** Change what the station reports, from a test. */
let report: (radio: Record<string, unknown>, top?: Record<string, unknown>) => void = () => {}
let now: AppSnapshot

function Station({ mode, radio }: { mode: Mode; radio: Record<string, unknown> }) {
  const [snap, setSnap] = useState(() => snapOf(mode, radio))
  now = snap
  report = (r, top = {}) => {
    now = { ...now, ...top, radio: { ...now.radio, ...r } } as AppSnapshot
    setSnap(now)
  }
  // App binds Phone's Esc stop; CW binds its own.
  useEscStop(mode === 'phone', () => void haltTx())
  return mode === 'phone' ? (
    <PhoneCockpit snap={snap} theme="dark" onSnap={setSnap} onConsumeWork={() => {}} pendingWork={null}
      fieldDay={undefined} wheelSensitivity={1} spots={[]} onWorkSpot={() => {}} />
  ) : (
    <CwCockpit snap={snap} theme="dark" onSnap={setSnap} onWorkSpot={() => {}} spots={[]} />
  )
}

/** Let `ms` pass, a quarter second at a time: React draws a snapshot when its `act` ends, not inside it. */
const tick = async (ms: number) => {
  for (let left = ms; left >= 0; left -= 250) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(left, 250))
    })
    if (left === 0) break
  }
}
async function station(mode: Mode, rounds: Rounds = ANY, radio: Record<string, unknown> = {}) {
  width.mockImplementation(async (hz: number) => {
    window.clearTimeout(poll)
    poll = window.setTimeout(() => {
      // Taken at the poll, then read back.
      window.setTimeout(() => report({ filterWidthHz: rounds(hz) }), 3000)
    }, 750)
    now = { ...now, radio: { ...now.radio, filterWidthHz: hz } } as AppSnapshot
    return now
  })
  render(<Station mode={mode} radio={radio} />)
  await tick(0)
}
let poll = 0

const shown = () => document.querySelector('.ph-filter-val')!.textContent
const number = () => screen.getByRole('button', { name: /^Filter width/ })
const widthBox = () => screen.getByRole('textbox', { name: 'Filter width in hertz' }) as HTMLInputElement
const notchNumber = () => screen.getByRole('button', { name: /^Manual notch \d/ })
const notchBox = () => screen.getByRole('textbox', { name: 'Manual notch frequency in hertz' }) as HTMLInputElement
const type = (el: HTMLInputElement, v: string) => fireEvent.change(el, { target: { value: v } })
const enter = (el: HTMLElement) => fireEvent.keyDown(el, { key: 'Enter', code: 'Enter' })
const esc = (el: HTMLElement) => fireEvent.keyDown(el, { key: 'Escape', code: 'Escape' })
const boxes = () => document.querySelectorAll('.hz-entry-input').length
const typeWidth = async (v: string) => {
  fireEvent.click(number())
  type(widthBox(), v)
  enter(widthBox())
  await tick(0)
}
const press = async (which: '−' | '+') => {
  fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.ph-filter-step')].find((b) => b.textContent === which)!)
  await tick(0)
}
const asks = () => width.mock.calls.map(([hz]) => hz)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver
  for (const f of [width, notch, vi.mocked(haltTx), vi.mocked(setPtt)]) f.mockClear()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('typed and entered, the value goes to the radio once', () => {
  it.each([['phone', '1950', 1950], ['cw', '380', 380]] as const)('%s filter width', async (mode, typed, hz) => {
    await station(mode)
    await typeWidth(typed)
    expect(boxes()).toBe(0)
    await tick(10_000)
    expect(asks()).toEqual([hz])
  })
  it('Phone notch frequency', async () => {
    await station('phone')
    fireEvent.click(notchNumber())
    type(notchBox(), '1234')
    enter(notchBox())
    await tick(20_000)
    expect(notch.mock.calls).toEqual([[1234]])
  })
})

/** A press on `el`, as a browser does it: the press, the blur, then the click. `takesFocus` false is a Mac's button. */
const pressOn = (el: Element, takesFocus = false) =>
  act(() => {
    fireEvent.pointerDown(el)
    const box = document.querySelector('.hz-entry-input')
    if (box) fireEvent.blur(box, { relatedTarget: takesFocus ? el : null })
    fireEvent.click(el)
  })

const BOXES = [
  ['phone', 'width', number, widthBox, width, 500],
  ['cw', 'width', number, widthBox, width, 380],
  ['phone', 'notch', notchNumber, notchBox, notch, 900],
] as const

describe.each(BOXES)('%s, the %s typed and not entered', (mode, _what, open, box, sent, hz) => {
  const typed = async () => {
    await station(mode)
    fireEvent.click(open())
    type(box(), String(hz))
  }
  const dropped = async () => {
    await tick(20_000)
    expect(sent.mock.calls).toEqual([])
    expect(boxes()).toBe(0)
  }
  it.each([false, true])('a press outside the cockpit drops it (the button takes the focus: %s)', async (takesFocus) => {
    await typed()
    const tab = document.body.appendChild(document.createElement('button'))
    pressOn(tab, takesFocus)
    tab.remove()
    await dropped()
  })
  it('a press on anything in the cockpit that acts drops it', async () => {
    await typed()
    const pressed = ['onClick', 'onDoubleClick', 'onMouseDown', 'onPointerDown', 'onChange']
    const acting = () =>
      [...document.querySelectorAll('main *')].filter((el) => {
        const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
        const props = key ? (el as unknown as Record<string, Record<string, unknown>>)[key] : {}
        return pressed.some((h) => typeof props[h] === 'function') && !el.matches('.hz-entry *, input:not([type]), input[type="text"], input[type="number"], textarea')
      })
    const count = acting().length
    expect(count).toBeGreaterThan(8)
    for (let i = 0; i < count; i++) {
      if (boxes() === 0) fireEvent.click(open())
      type(box(), String(hz))
      const el = acting()[i]
      // Not bubbling: the control itself is not worked, so each is pressed on the same screen.
      act(() => void fireEvent(el, new MouseEvent('pointerdown', { bubbles: false })))
      expect(boxes(), el.outerHTML.slice(0, 120)).toBe(0)
    }
    await dropped()
  })
  it.each(['spots', 'needed', 'bandActivity', 'box1', 'one added later'])('a press on a plain row of the pane "%s" drops it', async (pane) => {
    await typed()
    const frame = document.querySelector('main')!.appendChild(document.createElement('section'))
    frame.dataset.pane = pane
    const row = frame.appendChild(document.createElement('div'))
    pressOn(row)
    frame.remove()
    await dropped()
  })
  it('a press on a plain part of the cockpit sends it, once', async () => {
    await typed()
    pressOn(document.querySelector('.ph-filter-lbl')!)
    await tick(0)
    expect(sent.mock.calls).toEqual([[hz]])
    expect(boxes()).toBe(0)
  })
  it('Tab to the next control sends it, once; Ctrl+Tab does not', async () => {
    await typed()
    fireEvent.keyDown(box(), { key: 'Tab', code: 'Tab' })
    fireEvent.blur(box(), { relatedTarget: document.querySelector('.ph-filter-step') })
    await tick(0)
    expect(sent.mock.calls).toEqual([[hz]])
    fireEvent.click(open())
    type(box(), '700')
    fireEvent.keyDown(box(), { key: 'Tab', code: 'Tab', ctrlKey: true })
    fireEvent.blur(box())
    await tick(0)
    expect(sent.mock.calls).toEqual([[hz]])
  })
  it('a press in another box to type in sends it', async () => {
    await typed()
    const field = document.querySelector('main')!.appendChild(document.createElement('input'))
    pressOn(field, true)
    field.remove()
    await tick(0)
    expect(sent.mock.calls).toEqual([[hz]])
  })
  it('the box going by itself sends nothing: hidden, focus moved, or the screen gone', async () => {
    await typed()
    act(() => box().blur())
    await dropped()
    fireEvent.click(open())
    type(box(), String(hz))
    cleanup()
    await tick(20_000)
    expect(sent.mock.calls).toEqual([])
  })
  it('a press that left the box open does not make a later blur send', async () => {
    await typed()
    act(() => {
      fireEvent.pointerDown(document.querySelector('.ph-filter-lbl')!)
      fireEvent.click(document.querySelector('.ph-filter-lbl')!)
    })
    act(() => box().blur())
    await dropped()
  })
  it('the mode or the band changing under the box drops it', async () => {
    await typed()
    act(() => report({ rigMode: 'PKTUSB' }))
    await dropped()
    // Out of DATA again before reopening: in DATA the width box is dead (the test below).
    act(() => report({ rigMode: mode === 'cw' ? 'CW' : 'USB' }))
    fireEvent.click(open())
    type(box(), String(hz))
    act(() => report({ band: '40m' }))
    await dropped()
  })
})

describe('a half-typed value is never sent', () => {
  it.each([['Enter', enter, [1800]], ['Esc', esc, []]] as const)('the blur of the closing box sends nothing after %s', async (_name, leave, sent) => {
    await station('phone')
    fireEvent.click(number())
    type(widthBox(), '1800')
    const box = widthBox()
    act(() => {
      leave(box)
      fireEvent.blur(box)
    })
    await tick(0)
    expect(asks()).toEqual(sent)
  })
  it.each(['phone', 'cw'] as const)('%s: typing sends nothing, and Esc drops it', async (mode) => {
    await station(mode)
    fireEvent.click(number())
    for (const v of ['1', '12', '120', '1200']) type(widthBox(), v)
    await tick(5000)
    expect(asks()).toEqual([])
    esc(widthBox())
    await tick(5000)
    expect(asks()).toEqual([])
    expect(boxes()).toBe(0)
  })
  it('the window losing focus sends nothing and keeps what was typed', async () => {
    await station('phone')
    fireEvent.click(number())
    type(widthBox(), '18')
    vi.mocked(document.hasFocus).mockReturnValue(false)
    fireEvent.blur(widthBox())
    await tick(5000)
    expect(asks()).toEqual([])
    expect(widthBox().value).toBe('18')
  })
  it('a dialog that takes the keyboard sends nothing', async () => {
    await station('phone')
    const dialog = document.body.appendChild(document.createElement('div'))
    dialog.setAttribute('role', 'dialog')
    const field = dialog.appendChild(document.createElement('input'))
    fireEvent.click(number())
    type(widthBox(), '18')
    fireEvent.blur(widthBox(), { relatedTarget: field })
    await tick(0)
    dialog.remove()
    expect(asks()).toEqual([])
  })
  it('words, nothing and zero send nothing', async () => {
    await station('phone')
    for (const v of ['wide', '', '0', '-300', '1 950']) await typeWidth(v)
    expect(asks()).toEqual([])
  })
  it('a box left as it was opened sends nothing, though the radio was turned meanwhile', async () => {
    await station('phone')
    fireEvent.click(number())
    act(() => report({ filterWidthHz: 2700 }))
    pressOn(document.querySelector('.ph-filter-lbl')!)
    await tick(0)
    expect(asks()).toEqual([])
    expect(shown()).toBe('2.7k')
  })
  it('CAT going down, or another radio, closes the box and sends nothing', async () => {
    await station('phone')
    fireEvent.click(number())
    type(widthBox(), '18')
    act(() => report({ catOk: false }))
    expect(boxes()).toBe(0)
    act(() => report({ catOk: true }))
    expect(boxes()).toBe(0)
    fireEvent.click(number())
    type(widthBox(), '18')
    act(() => report({}, { activeRadioId: 'b' }))
    await tick(1000)
    expect(boxes()).toBe(0)
    expect(asks()).toEqual([])
  })
})

describe('clamped, not rounded, and then the radio’s own number', () => {
  it.each([
    ['phone', '1950', 1950], ['phone', '2437', 2437], ['phone', '9000', 4000], ['phone', '20', 300],
    ['cw', '333', 333], ['cw', '9000', 2000], ['cw', '7', 50],
    // Phone draws the width in kilohertz, so it may be typed so. With no decimal mark and no k it is hertz.
    ['phone', '3.0', 3000], ['phone', '3k', 3000], ['phone', '2.1', 2100], ['phone', '2,1', 2100], ['phone', '1.8k', 1800], ['phone', '3', 300],
  ] as const)('%s: %s is sent as %i', async (mode, typed, hz) => {
    await station(mode)
    await typeWidth(typed)
    expect(asks()).toEqual([hz])
  })
  it('a width the radio rounds is shown as the radio has it', async () => {
    await station('phone', FTDX10_SSB)
    await typeWidth('1960')
    await tick(5000)
    expect(asks()).toEqual([1960])
    expect(shown()).toBe('2.1k')
    await typeWidth('1950')
    await tick(5000)
    expect(shown()).toBe('1.95k')
  })
  it('the notch is clamped, unrounded, and shown as the radio reports it, even when that has not changed', async () => {
    await station('phone')
    for (const [typed, hz] of [['50', 300], ['5000', 3400], ['1234', 1234]] as const) {
      fireEvent.click(notchNumber())
      type(notchBox(), typed)
      enter(notchBox())
      await tick(0)
      expect(notch).toHaveBeenLastCalledWith(hz)
    }
    act(() => report({ notchFreqHz: 1230 }))
    expect(notchNumber().textContent).toBe('1230 Hz')
    fireEvent.click(notchNumber())
    type(notchBox(), '1233')
    enter(notchBox())
    await tick(0)
    expect(notchNumber().textContent).toBe('1233 Hz')
    await tick(10_000) // the radio still says 1230
    expect(notchNumber().textContent).toBe('1230 Hz')
  })
})

describe('the keyboard leaves the box, and Esc stops', () => {
  const space = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: ' ', code: 'Space' })
  it.each([['Enter', enter], ['Esc', esc]] as const)('after %s Space is PTT again on Phone; in the box it is not', async (_name, leave) => {
    await station('phone')
    for (const [open, box] of [[number, widthBox], [notchNumber, notchBox]] as const) {
      fireEvent.click(open())
      expect(document.activeElement).toBe(box())
      space()
      expect(setPtt).not.toHaveBeenCalled()
      type(box(), '1800')
      leave(box())
      await tick(0)
      expect(document.activeElement).toBe(document.body)
      space()
      expect(setPtt).toHaveBeenLastCalledWith(true)
      fireEvent.keyUp(window, { key: ' ', code: 'Space' })
      await tick(0)
      vi.mocked(setPtt).mockClear()
    }
  })
  it.each(['phone', 'cw'] as const)('%s: Esc in the box reaches the stop, and every listener it reached before', async (mode) => {
    await station(mode)
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    fireEvent.click(number())
    esc(widthBox())
    window.removeEventListener('keydown', heard)
    expect(haltTx).toHaveBeenCalledTimes(1)
    expect(heard).toHaveBeenCalledTimes(1)
  })
  it('Enter stays in the box', async () => {
    await station('cw')
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    await typeWidth('400')
    window.removeEventListener('keydown', heard)
    expect(heard).not.toHaveBeenCalled()
  })
})

describe('the wheel over the number', () => {
  const roll = (deltaY: number) => fireEvent.wheel(number(), { deltaY })
  it.each([['phone', 2500, 2400], ['cw', 550, 500]] as const)('%s: one notch is one step, up for wider', async (mode, wider, back) => {
    await station(mode)
    roll(-100)
    await tick(120)
    expect(asks()).toEqual([wider])
    await tick(1000)
    roll(100)
    await tick(120)
    expect(asks()).toEqual([wider, back])
  })
  it('a burst is one write of the last width, not one for every notch', async () => {
    await station('phone')
    for (let i = 0; i < 6; i++) roll(100)
    await tick(120)
    expect(asks()).toEqual([1800])
  })
  it('a long spin writes at most once in 120 ms', async () => {
    await station('phone')
    for (let i = 0; i < 12; i++) {
      roll(-100)
      await tick(30)
    }
    await tick(200)
    expect(asks().length).toBeLessThanOrEqual(4)
    expect(asks().pop()).toBe(3600)
  })
  it('does nothing with CAT down, while a width is typed, or for a radio left behind', async () => {
    await station('phone', ANY, { catOk: false })
    roll(100)
    await tick(500)
    act(() => report({ catOk: true }))
    roll(100)
    act(() => report({}, { activeRadioId: 'b' }))
    await tick(500)
    fireEvent.click(number())
    fireEvent.wheel(widthBox(), { deltaY: 100 })
    await tick(500)
    expect(asks()).toEqual([])
  })
})

// WHERE − AND + ARE DEAD, SO IS THE NUMBER: in a DATA mode (DATA on the radio, or CW's soundcard
// keyer, which runs the radio in one) Nexus sets no width, since that filter is FT8's. The number is
// a way to set one too, so it is dead as well: the wheel over it asks for nothing, and a box open
// when it goes dead closes without sending.
const DEAD = [
  ['phone', 'the radio in DATA', { rigMode: 'PKTUSB' }],
  ['cw', 'the radio in DATA', { rigMode: 'PKTUSB' }],
  ['cw', 'the soundcard keyer', { cwKeyer: 'soundcard' }],
] as const
describe.each(DEAD)('%s with %s, the number', (mode, _why, dead) => {
  it('the wheel over it asks for no width', async () => {
    await station(mode, ANY, dead)
    fireEvent.wheel(number(), { deltaY: 100 })
    fireEvent.wheel(number(), { deltaY: -100 })
    await tick(2000)
    expect(asks()).toEqual([])
  })
  it('a box open when it goes dead closes and sends nothing', async () => {
    await station(mode)
    fireEvent.click(number())
    type(widthBox(), mode === 'cw' ? '380' : '1950')
    act(() => report(dead))
    await tick(0)
    expect(boxes()).toBe(0)
    await tick(10_000)
    expect(asks()).toEqual([])
  })
})

describe('− and + get past a width the radio will not leave', () => {
  /** Press, and wait for the radio's own answer, until the width changes. */
  async function pressesToMove(which: '−' | '+') {
    const was = shown()
    for (let n = 1; n <= 8; n++) {
      await press(which)
      await tick(5000)
      if (shown() !== was) return n
    }
    return Infinity
  }
  it('FTDX10, SSB, 2100: the second press is through, to the very next width', async () => {
    await station('phone', FTDX10_SSB, { filterWidthHz: 2100 })
    await press('−')
    await tick(5000)
    expect(shown()).toBe('2.1k') // the radio put it back
    await press('−')
    await tick(5000)
    expect(shown()).toBe('1.95k')
    expect(asks()).toEqual([2000, 1900])
  })
  it.each([
    ['phone', 1950, '1.8k', 2, FTDX10_SSB], ['phone', 1800, '1.65k', 2, FTDX10_SSB], ['phone', 1100, '0.85k', 3, FTDX10_SSB],
    ['phone', 850, '0.6k', 3, FTDX10_SSB], ['cw', 600, '500', 2, FTDX10_CW], ['cw', 800, '600', 3, FTDX10_CW],
    ['cw', 1200, '800', 5, FTDX10_CW], ['cw', 600, '500', 2, ICOM], ['cw', 900, '800', 2, ICOM],
  ] as const)('%s from %i: to %s, in %i presses', async (mode, from, to, presses, rounds) => {
    await station(mode, rounds, { filterWidthHz: from })
    expect(await pressesToMove('−')).toBe(presses)
    expect(shown()).toBe(to)
  })
  it('the FT-991A in CW comes down from 800 to 500, its usual CW width', async () => {
    await station('cw', FT991_CW, { filterWidthHz: 800 })
    expect(await pressesToMove('−')).toBe(4)
    expect(asks()).toEqual([750, 700, 600, 500])
    expect(shown()).toBe('500')
  })
  it('+ gets past a gap too, on a radio that rounds down', async () => {
    await station('phone', (hz) => (hz >= 3000 ? 3000 : 2400), { filterWidthHz: 2400 })
    expect(await pressesToMove('+')).toBe(4)
    expect(shown()).toBe('3.0k')
  })
  it('from the top to the bottom of the table, − never sticks', async () => {
    await station('phone', FTDX10_SSB, { filterWidthHz: 4000 })
    for (let i = 0; i < 60 && shown() !== '0.3k'; i++) expect(await pressesToMove('−')).toBeLessThanOrEqual(4)
    expect(shown()).toBe('0.3k')
  })
  it.each([
    ['FT-991A SSB', 'phone', FT991_SSB, 3200, '0.4k'], ['FT-991A CW', 'cw', FT991_CW, 2000, '50'],
    ['FTDX10 CW', 'cw', FTDX10_CW, 2000, '50'], ['IC-9700 SSB', 'phone', ICOM, 3600, '0.3k'], ['IC-9700 CW', 'cw', ICOM, 2000, '50'],
  ] as const)('%s: − goes all the way down, five presses at most for each width', async (_name, mode, rounds, top, bottom) => {
    await station(mode, rounds, { filterWidthHz: top })
    for (let i = 0; i < 60 && shown() !== bottom; i++) expect(await pressesToMove('−')).toBeLessThanOrEqual(5)
    expect(shown()).toBe(bottom)
  })
  it('quick presses add up, one step each, and after they come back the next reaches further', async () => {
    await station('cw', FTDX10_CW, { filterWidthHz: 1200 })
    await press('−')
    await press('−')
    expect(asks()).toEqual([1150, 1100])
    await tick(5000)
    expect(shown()).toBe('1200')
    await press('−')
    expect(asks()).toEqual([1150, 1100, 1000])
  })
  it('a press made before the station took the last one is remembered from where the run began', async () => {
    await station('cw', FTDX10_CW, { filterWidthHz: 1200 })
    await press('−')
    const minus = document.querySelector('.ph-filter-step')!
    fireEvent.click(minus)
    fireEvent.click(minus)
    await tick(5000)
    expect(shown()).toBe('1200')
    await press('−')
    expect(asks()).toEqual([1150, 1100, 1050, 900])
  })
  it('so do the notches of one spin, and the press after it is one step', async () => {
    await station('cw', FTDX10_CW, { filterWidthHz: 1200 })
    fireEvent.wheel(number(), { deltaY: 100 })
    fireEvent.wheel(number(), { deltaY: 100 })
    await tick(6000)
    expect(shown()).toBe('1200')
    await press('−')
    expect(asks()).toEqual([1100, 1150])
  })
  it('a radio that takes any width moves one step a press, every time', async () => {
    await station('phone')
    for (let i = 0; i < 3; i++) {
      await press('−')
      await tick(5000)
    }
    await press('+')
    await tick(5000)
    expect(asks()).toEqual([2300, 2200, 2100, 2200])
  })
  it('what one radio or mode did is not held against another, nor a later turn of the radio’s own knob', async () => {
    await station('phone', FTDX10_SSB, { filterWidthHz: 2100 })
    await press('−')
    await tick(5000)
    act(() => report({}, { activeRadioId: 'b' }))
    await press('−')
    expect(asks()).toEqual([2000, 2000])
    cleanup()
    width.mockClear()
    await station('phone', ANY, { filterWidthHz: 2100 })
    await press('−')
    await tick(20_000)
    act(() => report({ filterWidthHz: 2100 }))
    await press('−')
    expect(asks()).toEqual([2000, 2000])
  })
  // From 1200 CW, a press the radio put back: the next one would reach two steps, to 1100.
  const stuckOnce = async () => {
    await station('cw', FTDX10_CW, { filterWidthHz: 1200 })
    await press('−')
    await tick(5000)
    expect(shown()).toBe('1200')
  }
  /** The radio goes back to 1200 at once, well inside the time in which that could be its answer to the press. */
  const putBack = async () => {
    act(() => report({ filterWidthHz: 1200 }))
    await tick(1250)
    expect(shown()).toBe('1200')
  }
  it('one step again after the width really moved', async () => {
    await station('cw', FTDX10_CW, { filterWidthHz: 600 })
    await pressesToMove('−')
    expect(shown()).toBe('500')
    width.mockClear()
    await press('−')
    expect(asks()).toEqual([450])
  })
  it('one step again after the other direction', async () => {
    await stuckOnce()
    await press('+')
    await tick(5000)
    act(() => report({ filterWidthHz: 1200 }))
    await tick(5000)
    await press('−')
    expect(asks()).toEqual([1150, 1250, 1150])
  })
  it('one step again after a typed width, though the radio went back to the same one', async () => {
    await stuckOnce()
    await typeWidth('1100')
    await putBack()
    await press('−')
    expect(asks()).toEqual([1150, 1100, 1150])
  })
  it('one step again after the wheel', async () => {
    await stuckOnce()
    fireEvent.wheel(number(), { deltaY: 100 })
    await tick(5000)
    await press('−')
    expect(asks()).toEqual([1150, 1150, 1150])
  })
  it.each([
    ['phone', FTDX10_SSB, 2100, '2.1k', 1800, 2000], ['cw', FTDX10_CW, 1200, '1200', 1050, 1150],
  ] as const)('%s: one step again after a drag of the scope’s edge', async (mode, rounds, from, stuck, dragged, next) => {
    await station(mode, rounds, { filterWidthHz: from })
    await press('−')
    await tick(5000)
    expect(shown()).toBe(stuck)
    act(() => dragEdge!(dragged))
    await tick(250)
    act(() => report({ filterWidthHz: from }))
    await tick(1250)
    await press('−')
    expect(asks()).toEqual([next, dragged, next])
  })
  it.each([
    ['mode', { rigMode: 'CWR' }, {}, { rigMode: 'CW' }, {}],
    ['band', { band: '40m' }, {}, { band: '20m' }, {}],
    ['radio', {}, { activeRadioId: 'b' }, {}, { activeRadioId: 'a' }],
  ] as const)('one step again after another %s, and after coming back from it', async (_name, radio, top, radioBack, topBack) => {
    await stuckOnce()
    act(() => report(radio, top))
    act(() => report(radioBack, topBack))
    await press('−')
    expect(asks()).toEqual([1150, 1150])
  })
  it('quick presses before the radio has answered add one step each, however many', async () => {
    await station('cw', FTDX10_CW, { filterWidthHz: 1200 })
    for (let i = 0; i < 5; i++) {
      await press('−')
      await tick(200)
    }
    expect(asks()).toEqual([1150, 1100, 1050, 1000, 950])
  })
  it('the old width, shown for a moment as the loop reads before it writes, is not an answer', async () => {
    await station('cw', FTDX10_CW, { filterWidthHz: 1200 })
    await press('−')
    await press('−')
    await tick(400)
    act(() => report({ filterWidthHz: 1200 })) // the read that comes before our write
    await tick(250)
    await press('−')
    expect(asks()).toEqual([1150, 1100, 1050]) // one step more, not twice as far
    await tick(5000)
    expect(shown()).toBe('1200') // the radio's answer to that one
    await press('−')
    expect(asks()).toEqual([1150, 1100, 1050, 900])
    cleanup()
    width.mockClear()
    await station('cw', FTDX10_CW, { filterWidthHz: 1200 })
    await press('−')
    await tick(400)
    act(() => report({ filterWidthHz: 1200 }))
    await tick(100)
    act(() => report({ filterWidthHz: 1150 })) // written: the width asked for stands again
    await tick(1000)
    await press('−')
    await press('−')
    expect(asks()).toEqual([1150, 1100, 1050])
  })
  it.each([['−', 300, '2.4k', 2500], ['+', 4000, '2.4k', 2300]] as const)('at the radio’s last width, %s goes no further than %i, and the way back is one step', async (which, limit, at, back) => {
    await station('phone', () => 2400) // one width only
    for (let i = 0; i < 10; i++) {
      await press(which)
      await tick(5000)
      expect(shown()).toBe(at)
    }
    for (const hz of asks()) expect(hz).toBeGreaterThanOrEqual(300)
    for (const hz of asks()) expect(hz).toBeLessThanOrEqual(4000)
    expect(asks().pop()).toBe(limit)
    await press(which === '−' ? '+' : '−')
    expect(asks().pop()).toBe(back)
  })
  it('at the control’s own limit a press sends nothing', async () => {
    await station('phone', ANY, { filterWidthHz: 300 })
    for (let i = 0; i < 3; i++) await press('−')
    expect(asks()).toEqual([])
  })
  it('sends nothing on its own after a press', async () => {
    await station('phone', FTDX10_SSB, { filterWidthHz: 2100 })
    await press('−')
    await tick(60_000)
    expect(asks()).toEqual([2000])
  })
  it('never moves the wrong way from a width outside the range', async () => {
    await station('cw', ANY, { filterWidthHz: 2400 })
    await press('+')
    expect(asks()).toEqual([])
    await press('−')
    expect(asks()).toEqual([2000])
  })
})
