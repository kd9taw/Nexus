// @vitest-environment jsdom
//
// FT'S TRANSMIT STRIP IN THE SIMPLE LAYOUT: one line that opens with Full's own ARM cell, everything else of the
// strip one press on ⋯ away, every control on the handler it has in Full, and no state changing the form.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { useRef, type ReactNode } from 'react'
import { OperateQsoStrip, SIMPLE_FORMS, fitSimpleForm, simpleStripLines, stripLines, type SimpleStripWidths } from './OperateQsoStrip'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import { FrameSheetsProvider, useFrameSheetsState } from '../features/boards/frameSheets'
import type { BoardTier } from '../features/boards/boardGrid'
import { __resetLayoutForTests } from '../features/layout'
import { ALARM, QSO, RADIO, stable, stripSpies } from './ftFull.fixture.testkit'
import type { QsoStatus, RadioStatus } from '../types'

vi.mock('../api', () => {
  const ok = vi.fn(async () => ({}))
  return { dismissTxAlarm: ok, requestWindowAttention: ok }
})

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  __resetLayoutForTests()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

const layout = (l: 'simple' | 'full') => {
  if (l === 'simple') localStorage.setItem('nexus-layout', 'simple')
  else localStorage.removeItem('nexus-layout')
  __resetLayoutForTests()
}

/** A frame at a width class, with the frame's own sheet state, as BoardFrame provides both. */
function Frame({ tier, fold = false, children }: { tier: BoardTier; fold?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const sheets = useFrameSheetsState(ref)
  return (
    <FrameInfoProvider value={{ tier, width: 1264, widgets: new Set<string>(), fold }}>
      <FrameSheetsProvider value={sheets}>
        <main ref={ref}>
          {children}
          <div className="board-canvas" data-testid="canvas" />
        </main>
      </FrameSheetsProvider>
    </FrameInfoProvider>
  )
}

type Spies = ReturnType<typeof stripSpies>
function draw(l: 'simple' | 'full', tier: BoardTier, over: Record<string, unknown> = {}, spies: Spies = stripSpies(), fold = false) {
  layout(l)
  const view = render(
    <Frame tier={tier} fold={fold}>
      <OperateQsoStrip
        qso={QSO}
        radio={RADIO}
        {...spies}
        skipTx1={false}
        nextSlotSec={7}
        rotor={<div className="rotor-strip">rotor <button type="button">Stop rotation</button></div>}
        telemetry={<div className="meters">bars</div>}
        power={<button type="button">Drive</button>}
        metersInDock={l === 'simple'}
        {...over}
      />
    </Frame>,
  )
  const strip = view.container.querySelector<HTMLElement>('.cockpit-ftstrip')!
  return { ...view, strip, spies, form: () => strip.getAttribute('data-strip-form'), more: () => strip.querySelector<HTMLButtonElement>('[data-sheet-button="strip"]') }
}
const cellsOf = (strip: HTMLElement) => [...strip.querySelectorAll(':scope > .ftstrip-line')].map((l) => [...l.children].map((c) => c.getAttribute('data-cell')))

const W: SimpleStripWidths = { room: 1248, gap: 8, arm: 462, role: 133, rotor: 0, stateShort: 130, msg: 140, more: 36 }

describe('the Simple forms are decided from fixed widths, as Full’s are', () => {
  it('line 1 opens with the ARM cell in every Simple form, with or without a rotator', () => {
    for (const form of SIMPLE_FORMS) for (const rotor of [false, true]) expect(simpleStripLines(form, rotor)[0][0], `${form} ${rotor}`).toBe('arm')
  })

  it('the rotator’s cell and ⋯ are on line 1 in both forms: neither is ever a line or a press away', () => {
    for (const form of SIMPLE_FORMS) {
      expect(simpleStripLines(form, true)[0]).toContain('rotor')
      expect(simpleStripLines(form, true)[0]).toContain('more')
      expect(simpleStripLines(form, false).flat()).not.toContain('rotor')
    }
  })

  it('the alarm’s cell (message and note) is on a line in both forms', () => {
    for (const form of SIMPLE_FORMS) expect(simpleStripLines(form, true).flat()).toContain('msgnote')
  })

  it('no free text, period or meters cell is on a Simple line: they are the sheet’s and the dock’s', () => {
    for (const form of SIMPLE_FORMS) for (const id of ['free', 'period', 'meters', 'msg', 'note']) expect(simpleStripLines(form, true).flat(), `${form} ${id}`).not.toContain(id)
  })

  it('one line at 1280 and 1366 with the measured widths; two lines when a wide rotator cell does not fit; none when even line 1 does not', () => {
    expect(fitSimpleForm(W)).toBe('simple')
    expect(fitSimpleForm({ ...W, room: 1334 })).toBe('simple')
    expect(fitSimpleForm({ ...W, rotor: 200 }, true)).toBe('simple')
    expect(fitSimpleForm({ ...W, rotor: 420 }, true)).toBe('simpleTwo')
    expect(fitSimpleForm({ ...W, room: 500 })).toBeNull()
  })

  it('the fit reads no state: the same widths always give the same form (it has no other input)', () => {
    expect(fitSimpleForm.length).toBeLessThanOrEqual(2)
    expect(fitSimpleForm(W, false)).toBe(fitSimpleForm({ ...W }, false))
  })

  it('Full’s own lines are untouched by the Simple forms: the eight forms draw the cells they always drew', () => {
    expect(stripLines('wide', true, true)).toEqual([['arm', 'role', 'rotor', 'state', 'msg', 'free', 'period', 'note', 'meters']])
    expect(stripLines('two', true, false)).toEqual([['arm', 'role', 'note'], ['state', 'free', 'period', 'meters']])
    expect(stripLines('five', false, true)).toEqual([['arm'], ['role', 'note'], ['state'], ['free'], ['period'], ['rotor']])
  })
})

describe('what is drawn with no press', () => {
  it('one line: ARM, role, the rotator, the state, the message cell, ⋯', () => {
    const { strip, form } = draw('simple', 'md')
    expect(form()).toBe('simple')
    expect(cellsOf(strip)).toEqual([['arm', 'role', 'rotor', 'state', 'msgnote', 'more']])
  })

  it('the ARM cell is the same element Full draws: the same markup, control for control', () => {
    const full = draw('full', 'md')
    const fullArm = stable(full.strip.querySelector('[data-cell="arm"]')!.outerHTML)
    const fullRole = stable(full.strip.querySelector('[data-cell="role"]')!.outerHTML)
    cleanup()
    const simple = draw('simple', 'md')
    expect(stable(simple.strip.querySelector('[data-cell="arm"]')!.outerHTML)).toBe(fullArm)
    expect(stable(simple.strip.querySelector('[data-cell="role"]')!.outerHTML)).toBe(fullRole)
  })

  it('TX On/Off, Tune, ATU, Stop TX, Hold Tx, Call CQ, S&P, Resend and the rotator’s Stop are all there, in that order, before any press', () => {
    const { strip } = draw('simple', 'md')
    const names = [...strip.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim())
    expect(names.slice(0, 5)).toEqual(['TX On', 'Tune', 'ATU ON', 'Stop TX', 'Hold Tx'])
    expect(names).toEqual(expect.arrayContaining(['Call CQ', 'S&P', 'Stop rotation', '↻']))
    expect(strip.querySelector('[data-stop-control="stop-tx"]')).not.toBeNull()
  })

  it('an alarm stands on the line, in the message cell, with no press', () => {
    const { strip } = draw('simple', 'md', { alarms: [ALARM] })
    const cell = strip.querySelector('[data-cell="msgnote"]')!
    expect(cell.getAttribute('data-level')).toBe('alarm')
    expect(cell.textContent).toContain('High SWR')
    expect(within(cell as HTMLElement).getByRole('alert')).toBeTruthy()
  })

  it('the strip draws no meters in a Simple form (the dock does), and Drive is not on the line', () => {
    const { strip } = draw('simple', 'md')
    expect(strip.querySelector('[data-cell="meters"]')).toBeNull()
    expect(strip.querySelector(':scope > .ftstrip-line')!.textContent).not.toContain('Drive')
  })
})

// The callsign's room (#750) came out of the message cell: "K1ABC KD9TAW R-10" lost its report on a laptop.
describe('the message going out is never cut while two rows would hold it', () => {
  const widths = (text: number, room: number) => {
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(text)
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(room)
  }
  afterEach(() => vi.restoreAllMocks())
  const msg = (l: 'simple' | 'full') => draw(l, 'lg').strip.querySelector<HTMLElement>('.cq-now-msg')!

  it('too long for its row: two rows, and whole on hover', () => {
    widths(180, 150)
    const m = msg('simple')
    expect(m.classList.contains('two-rows')).toBe(true)
    expect(m.textContent).toBe(QSO.txNow)
    expect(m.title).toBe(QSO.txNow)
  })
  it('fits: one row, as ever', () => {
    widths(150, 150)
    expect(msg('simple').classList.contains('two-rows')).toBe(false)
  })
  it('Full draws the message as it did', () => {
    widths(180, 150)
    expect(msg('full').outerHTML).toBe(`<span class="cq-now-msg mono">${QSO.txNow}</span>`)
  })
})

describe('⋯ opens the sheet and fires nothing', () => {
  it('pressing ⋯ calls no handler, moves no cell, and draws the free text, the period, Skip Tx1, the countdown and Drive', () => {
    const { strip, more, spies } = draw('simple', 'md')
    const before = cellsOf(strip)
    expect(strip.querySelector('[role="dialog"]')).toBeNull()
    fireEvent.click(more()!)
    for (const [name, spy] of Object.entries(spies)) expect(spy, name).not.toHaveBeenCalled()
    expect(cellsOf(strip)).toEqual(before)
    const sheet = strip.querySelector<HTMLElement>(':scope > [role="dialog"]')!
    expect(sheet.getAttribute('aria-label')).toBeTruthy()
    expect(sheet.getAttribute('aria-modal')).toBeNull()
    expect(more()!.getAttribute('aria-expanded')).toBe('true')
    expect(more()!.getAttribute('aria-controls')).toBe(sheet.id)
    expect([...sheet.children].map((c) => c.getAttribute('data-cell'))).toEqual(['free', 'period', 'power'])
    expect(sheet.querySelector('input[maxlength="13"]')).not.toBeNull()
    expect(sheet.textContent).toContain('Drive')
    fireEvent.click(more()!)
    expect(strip.querySelector('[role="dialog"]')).toBeNull()
    for (const [name, spy] of Object.entries(spies)) expect(spy, name).not.toHaveBeenCalled()
  })

  it('the sheet is a child of the strip, after its lines: it is anchored to the strip and is not a line', () => {
    const { strip, more } = draw('simple', 'md')
    fireEvent.click(more()!)
    const sheet = strip.querySelector('[role="dialog"]')!
    expect(sheet.parentElement).toBe(strip)
    expect(sheet.classList.contains('ftstrip-line')).toBe(false)
    expect(sheet.classList.contains('frame-sheet-top')).toBe(true)
  })

  it('with no measurement the sheet is given no height (its cap is the measured room, never a guess)', () => {
    const { strip, more } = draw('simple', 'md')
    fireEvent.click(more()!)
    const sheet = strip.querySelector<HTMLElement>('[role="dialog"]')!
    // jsdom lays nothing out: no dock, no room. The variable is unset or zero; the sheet's rule falls back to 0.
    expect(['', '0px']).toContain(sheet.style.getPropertyValue('--sheet-room'))
  })

  it('a press on the canvas closes it; a press on Stop TX does not, and halts once', () => {
    const { strip, more, spies, getByTestId } = draw('simple', 'md')
    fireEvent.click(more()!)
    const stop = strip.querySelector<HTMLButtonElement>('[data-stop-control="stop-tx"]')!
    fireEvent.pointerDown(stop)
    fireEvent.click(stop)
    expect(spies.onHaltTx).toHaveBeenCalledTimes(1)
    expect(strip.querySelector('[role="dialog"]')).not.toBeNull()
    fireEvent.pointerDown(getByTestId('canvas'))
    expect(strip.querySelector('[role="dialog"]')).toBeNull()
  })
})

describe('every control keeps its handler, in the sheet as on the line', () => {
  /** Press the same named controls in a layout; hand back what each spy was called with. */
  function drive(l: 'simple' | 'full') {
    const v = draw(l, 'md')
    if (l === 'simple') fireEvent.click(v.more()!)
    const root = v.strip
    const btn = (name: string) => [...root.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name)!
    fireEvent.click(btn('TX On'))
    fireEvent.click(btn('Tune'))
    fireEvent.click(btn('ATU ON'))
    fireEvent.click(btn('Stop TX'))
    fireEvent.click(btn('Hold Tx'))
    fireEvent.click(btn('Call CQ'))
    fireEvent.click(btn('S&P'))
    fireEvent.click(btn('↻'))
    const box = root.querySelector<HTMLInputElement>('.cq-free input')!
    fireEvent.change(box, { target: { value: 'tnx 73' } })
    fireEvent.submit(root.querySelector('.cq-free')!)
    fireEvent.click(root.querySelector('.cq-period')!)
    fireEvent.click(root.querySelector('.cq-skiptx1')!)
    // A handler given the click itself (Resend's) is compared by its count: an event is never the same object twice.
    const calls = Object.fromEntries(Object.entries(v.spies).map(([k, s]) => [k, s.mock.calls.map((args) => args.map((x) => (x != null && typeof x === 'object' && 'nativeEvent' in x ? 'event' : x)))]))
    cleanup()
    return calls
  }

  it('each control pressed in Simple calls what it calls in Full, with the same argument', () => {
    const full = drive('full')
    const simple = drive('simple')
    expect(simple).toEqual(full)
    expect(full.onHaltTx).toHaveLength(1)
    expect(full.onFreetext).toEqual([['TNX 73']])
    expect(full.onSetTxEven).toEqual([[true]])
    expect(full.onSkipTx1).toEqual([[true]])
  })

  it('the period cycles Auto, 1st, 2nd, Auto from the sheet', () => {
    const cases: Array<[Partial<RadioStatus>, keyof Spies, unknown]> = [
      [{ txCycleAuto: true, txEven: true }, 'onSetTxEven', true],
      [{ txCycleAuto: false, txEven: true }, 'onSetTxEven', false],
      [{ txCycleAuto: false, txEven: false }, 'onSetTxCycleAuto', true],
    ]
    for (const [r, spy, arg] of cases) {
      const v = draw('simple', 'md', { radio: { ...RADIO, ...r } })
      fireEvent.click(v.more()!)
      fireEvent.click(v.strip.querySelector('.cq-period')!)
      expect(v.spies[spy], JSON.stringify(r)).toHaveBeenCalledWith(arg)
      cleanup()
    }
  })

  it('Send is refused on a tier with nothing to send, and an empty box sends nothing, as in Full', () => {
    const v = draw('simple', 'md', { beacon: true })
    fireEvent.click(v.more()!)
    fireEvent.change(v.strip.querySelector<HTMLInputElement>('.cq-free input')!, { target: { value: 'X' } })
    expect(v.strip.querySelector<HTMLButtonElement>('.cq-free button[type="submit"]')!.disabled).toBe(true)
    cleanup()
    const w = draw('simple', 'md')
    fireEvent.click(w.more()!)
    fireEvent.submit(w.strip.querySelector('.cq-free')!)
    expect(w.spies.onFreetext).not.toHaveBeenCalled()
  })
})

describe('the form never depends on state', () => {
  const STATES: Array<[string, Record<string, unknown>]> = [
    ['idle', { qso: null }],
    ['a contact', {}],
    ['on the air', { radio: { ...RADIO, transmitting: true } }],
    ['an alarm', { alarms: [ALARM] }],
    ['a refusal', { radio: { ...RADIO, txEnabled: false, txRefusal: 'TX is refused: band edge' } }],
    ['a watchdog stop', { qso: { ...QSO, watchdogStopped: true } as QsoStatus }],
    ['no tuner', { radio: { ...RADIO, atu: null } }],
    ['a contest’s run', { qso: null, contestRunning: true, contest: { state: 'Running', dxcall: 'W1AW', txNow: 'CQ FD KD9TAW' } }],
    ['Hound', { specialOpBadge: <span>HOUND</span> }],
  ]

  it('through a contact, an alarm, a refusal, a watchdog stop, a tuner and a contest’s run: one form, the same cells', () => {
    const base = draw('simple', 'md')
    const cells = cellsOf(base.strip)
    cleanup()
    for (const [name, over] of STATES) {
      const v = draw('simple', 'md', over)
      expect(v.form(), name).toBe('simple')
      expect(cellsOf(v.strip), name).toEqual(cells)
      expect(v.strip.querySelector('[data-stop-control="stop-tx"]'), name).not.toBeNull()
      cleanup()
    }
  })

  it('the Hound pin and a refusal each show in the message cell, not behind ⋯', () => {
    const hound = draw('simple', 'md', { specialOpBadge: <span>HOUND</span>, alarms: [ALARM] })
    expect(hound.strip.querySelector('[data-cell="msgnote"]')!.textContent).toContain('HOUND')
    cleanup()
    const refused = draw('simple', 'md', { radio: { ...RADIO, txEnabled: false, txRefusal: 'TX is refused: band edge' } })
    expect(refused.strip.querySelector('[data-cell="msgnote"]')!.getAttribute('data-note')).toBe('refusal')
  })
})

describe('where neither Simple form fits (a window too narrow for line 1): Full’s last resorts, and Drive is still drawn', () => {
  /** A layout in which line 1 cannot hold the ARM cell: every box reports a width, the ARM cell more than the line. */
  function tooNarrow() {
    const rect = (w: number) => ({ x: 0, y: 0, left: 0, top: 0, right: w, bottom: 20, width: w, height: 20, toJSON: () => ({}) }) as DOMRect
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('ftstrip-line')) return rect(300)
      if (this.getAttribute('data-cell') === 'arm') return rect(462)
      return rect(60)
    })
    const off = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
    return () => {
      box.mockRestore()
      off.mockRestore()
    }
  }

  it('the strip is Full’s four or five lines, with no ⋯ and no sheet; the dock still draws the meters, so Drive and the amplifier’s controls stand on a line of the strip', () => {
    const restore = tooNarrow()
    try {
      const v = draw('simple', 'md')
      expect(['four', 'five']).toContain(v.form())
      expect(v.more()).toBeNull()
      // Line 1 still opens with the ARM cell, Stop TX in it.
      expect(cellsOf(v.strip)[0][0]).toBe('arm')
      // Drive: on a line of the strip, once, with no press.
      const drive = [...v.strip.querySelectorAll(':scope > .ftstrip-line button')].filter((b) => b.textContent === 'Drive')
      expect(drive, 'Drive is drawn nowhere in the fallback').toHaveLength(1)
      expect(drive[0].closest('[data-cell]')!.getAttribute('data-cell')).toBe('power')
      // The free text, the period and Skip Tx1 are Full's own cells on their lines.
      expect(v.strip.querySelector(':scope > .ftstrip-line > [data-cell="free"]')).not.toBeNull()
      expect(v.strip.querySelector(':scope > .ftstrip-line > [data-cell="period"]')).not.toBeNull()
      // The meters themselves are the dock's still: not drawn twice.
      expect(v.strip.querySelector('[data-cell="meters"]')).toBeNull()
    } finally {
      restore()
    }
  })

  it('in Full the same narrow window draws no such line: Full’s strip is what it was', () => {
    const restore = tooNarrow()
    try {
      const v = draw('full', 'md', { metersInDock: true })
      expect(v.strip.querySelector('[data-cell="power"]')).toBeNull()
    } finally {
      restore()
    }
  })
})

describe('where Simple draws Full’s strip', () => {
  it('below md, and on a frame that folds its dock: Full’s form, no ⋯, no sheet', () => {
    for (const [tier, fold] of [['sm', false], ['xs', false], ['md', true]] as const) {
      const v = draw('simple', tier, {}, stripSpies(), fold)
      expect(SIMPLE_FORMS as readonly string[], `${tier} ${fold}`).not.toContain(v.form())
      expect(v.more(), `${tier} ${fold}`).toBeNull()
      expect(v.strip.querySelector('[data-cell="free"]'), `${tier} ${fold}`).not.toBeNull()
      cleanup()
    }
  })

  it('in Full, at any width: never a Simple form, and no Simple mark on the ruler', () => {
    for (const tier of ['xs', 'sm', 'md', 'lg', 'xl'] as const) {
      const v = draw('full', tier)
      expect(SIMPLE_FORMS as readonly string[], tier).not.toContain(v.form())
      expect(v.more(), tier).toBeNull()
      expect(v.strip.querySelector('.ftstrip-ruler [data-w="more"], .ftstrip-ruler [data-w="msgSimple"]'), tier).toBeNull()
      cleanup()
    }
  })

  it('a sheet left open closes when the layout stops drawing it', () => {
    const v = draw('simple', 'md')
    fireEvent.click(v.more()!)
    expect(v.strip.querySelector('[role="dialog"]')).not.toBeNull()
    act(() => layout('full'))
    expect(v.container.querySelector('[role="dialog"]')).toBeNull()
  })
})
