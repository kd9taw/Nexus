// @vitest-environment jsdom
//
// FT'S TRANSMIT STRIP: STOP TX IN THE SAME PLACE IN EVERY STATE, AS FAR AS jsdom CAN COMPUTE IT.
//
// jsdom lays nothing out, so what this file holds is the STRUCTURE that makes Stop TX's box a function of the
// frame's width alone, checked across the strip's whole state list:
//   · the lines and the cells on each line are the same in every state, at every form (no state adds, removes or
//     moves a cell, so none can add a line or move a neighbour);
//   · line 1 opens with the ARM cell, whose five controls are the same five in the same order in every state, and
//     every control before Stop TX shows a label whose every face is drawn (so its width is its widest face's);
//   · the form is decided from widths no state can change (`fitForm`, a pure function of the cells' fixed widths and
//     the room), and before the strip is measured from the frame's width class alone (`stripForm`).
// The real-browser half (Stop TX's box to 0.5 px across the same states, every language, every size) is the
// `ftline` and `alarmcell` probes'.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'

import { GUIDED_DROPS, OperateQsoStrip, fitForm, stripForm, stripLines, type StripForm, type StripWidths } from './OperateQsoStrip'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import type { QsoStatus, RadioStatus, TxAlarm } from '../types'

afterEach(cleanup)

const BASE_RADIO = {
  dialMhz: 14.074,
  band: '20m',
  sideband: 'USB',
  txEnabled: false,
  transmitting: false,
  tuning: false,
  holdTxFreq: false,
  txEven: true,
  txCycleAuto: true,
  atu: null,
} as unknown as RadioStatus

interface StripState {
  radio?: Partial<RadioStatus>
  qso?: Partial<QsoStatus> | null
  alarms?: TxAlarm[]
  logWaiting?: number
  rxOnly?: boolean
  beacon?: boolean
  hound?: boolean
  contest?: boolean
  superFox?: boolean
  noCredit?: boolean
  nextSlotSec?: number
}

const QSO = { state: 'AwaitRoger', dxcall: 'JA1XYZ', rxReport: -15, running: true, cqRunning: true, txNow: 'JA1XYZ KD9TAW R-15', txCount: 2 }
const ALARM: TxAlarm = { id: 7, text: 'High SWR', radioId: 1, radioName: 'IC-7300', atMs: 0 }

/** The state list Stop TX must not move across (the design's list, as far as the strip's props reach). */
const STATES: Record<string, StripState> = {
  'TX off, idle': {},
  'TX on, receiving': { radio: { txEnabled: true } },
  'on the air': { radio: { txEnabled: true, transmitting: true }, qso: QSO },
  tuning: { radio: { txEnabled: true, tuning: true } },
  'ATU present, bypassed': { radio: { atu: false } },
  'ATU in line': { radio: { atu: true } },
  'ATU in line, switch-out offered': { radio: { atu: true, atuSwitchOut: true } },
  'Hold Tx on': { radio: { holdTxFreq: true } },
  'CQ run (AUTO-CQ)': { radio: { txEnabled: true }, qso: { ...QSO, dxcall: null, rxReport: null } },
  'longest DX call, report, a long message, 99 attempts': {
    radio: { txEnabled: true },
    qso: { ...QSO, dxcall: 'VP2V/KD9TAW/MM', txNow: 'VP2V/KD9TAW/MM KD9TAW/VE3 R-15', txCount: 99 },
  },
  stalled: { radio: { txEnabled: true }, qso: { ...QSO, stalled: true } },
  'contacts waiting to log': { logWaiting: 99 },
  'transmitter alarm': { alarms: [ALARM] },
  'two alarms and every caution': {
    alarms: [ALARM, { ...ALARM, id: 8 }],
    radio: { txRefusal: 'This connection does not transmit', rigMode: 'CW', rigConfirmed: true, filterWidthHz: 500 },
    qso: { ...QSO, watchdogStopped: true },
  },
  'TX refusal': { radio: { txRefusal: 'This connection does not transmit' } },
  'watchdog stop': { qso: { ...QSO, watchdogStopped: true } },
  'rig-mode mismatch': { radio: { rigMode: 'CW', rigConfirmed: true } },
  'narrow filter': { radio: { filterWidthHz: 500 } },
  'tune refused': { radio: { tuneToneRefused: true } },
  'receive-only tier': { rxOnly: true },
  'beacon tier': { beacon: true },
  'Hound on': { hound: true },
  'contest running': { contest: true },
  'SuperFox on the air': { superFox: true },
  'mode not credited': { noCredit: true },
  'countdown at one digit': { nextSlotSec: 3 },
}

function Strip({ s, tier, width }: { s: StripState; tier: BoardTier | null; width?: number }) {
  const noop = vi.fn()
  const strip = (
    <OperateQsoStrip
      qso={s.qso === undefined ? null : (s.qso as QsoStatus | null)}
      radio={{ ...BASE_RADIO, ...s.radio } as RadioStatus}
      rxOnly={s.rxOnly}
      beacon={s.beacon}
      onSetMode={noop}
      onCallCq={noop}
      onResend={noop}
      onFreetext={noop}
      onLog={noop}
      logWaiting={s.logWaiting}
      onSetTxEnabled={noop}
      onSetTune={noop}
      onAtuTune={noop}
      onAtuBypass={noop}
      onHaltTx={noop}
      onSetHoldTxFreq={noop}
      onSetTxEven={noop}
      onSetTxCycleAuto={noop}
      skipTx1={false}
      onSkipTx1={noop}
      nextSlotSec={s.nextSlotSec ?? 12}
      alarms={s.alarms}
      specialOpBadge={s.hound ? <span className="cockpit-specialop-badge hound">HOUND</span> : undefined}
      contestRunning={s.contest}
      contest={s.contest ? { state: 'Running', dxcall: 'W1AW', txNow: 'CQ FD KD9TAW EN52' } : null}
      contestChip={s.contest ? <button type="button">Contest: FD</button> : undefined}
      superFoxCalls={s.superFox ? ['VP2V'] : undefined}
      noCredit={s.noCredit ? { words: 'FT8 · no credit', title: 'FT8 earns no credit' } : null}
      telemetry={<div data-testid="telemetry-node" />}
    />
  )
  return tier ? <FrameInfoProvider value={{ tier, width: width ?? null, widgets: new Set() }}>{strip}</FrameInfoProvider> : strip
}

/** Each line's cells, by the cell each child is (`data-cell`). */
function census(container: HTMLElement): string[][] {
  const strip = container.querySelector('.cockpit-ftstrip')!
  return [...strip.querySelectorAll(':scope > .ftstrip-line')].map((line) => [...line.children].map((c) => c.getAttribute('data-cell') ?? `loose ${c.className}`))
}

/** The ARM cell's controls, in order, by their accessible faces. */
function arm(container: HTMLElement): HTMLElement[] {
  const first = container.querySelector('.cockpit-ftstrip > .ftstrip-line')!.firstElementChild!
  expect(first.classList.contains('ftstrip-arm'), 'line 1 must open with the ARM cell').toBe(true)
  return [...first.children] as HTMLElement[]
}

// The meters are a frame option drawn here (no dock in these hosts): below md's one-line form they take a last line of
// their own, so the two- and three-line forms draw one line more. A line set by the host, never by state.
const SIZES: Array<{ tier: BoardTier; width: number; form: StripForm; lines: number }> = [
  { tier: 'xs', width: 700, form: 'three', lines: 4 },
  { tier: 'sm', width: 1000, form: 'two', lines: 2 },
  { tier: 'md', width: 1500, form: 'two', lines: 2 },
  { tier: 'lg', width: 1900, form: 'shared', lines: 1 },
  { tier: 'xl', width: 2500, form: 'wide', lines: 1 },
  { tier: 'xxxl', width: 5000, form: 'wide', lines: 1 },
]

describe('before the strip is measured, its form is the frame’s width class’s', () => {
  it('xs three lines, sm and md two, lg one (shared cell), xl and wider one', () => {
    for (const { tier, form } of SIZES) expect(stripForm(tier), tier).toBe(form)
  })
  it('before any class the strip is drawn in its widest form', () => {
    expect(stripForm(null)).toBe('wide')
  })
})

// English at 100 % as Chrome draws it (rounded): what the live form is decided from.
const EN: StripWidths = {
  room: 0,
  gap: 8,
  arm: 468,
  role: 132,
  free: 230,
  freeGive: 0,
  period: 264,
  meters: 300,
  rotor: 0,
  state: 241,
  stateShort: 134,
  msg: 214,
  note: 144,
  noteTight: 54,
}
const lineLen = (cells: number[], gap = EN.gap) => cells.reduce((a, b) => a + b, 0) + gap * (cells.length - 1)
const WIDE = lineLen([EN.arm, EN.role, EN.state, EN.msg, EN.free, EN.period, EN.note])
const SHARED = lineLen([EN.arm, EN.role, EN.state, EN.msg, EN.free, EN.period])
const ONE = lineLen([EN.arm, EN.role, EN.stateShort, EN.free, EN.period, EN.note])
const TWO = Math.max(lineLen([EN.arm, EN.role, EN.noteTight]), lineLen([EN.stateShort, EN.free, EN.period]))
const THREE = Math.max(lineLen([EN.arm, EN.role]), lineLen([EN.noteTight, EN.stateShort]), lineLen([EN.free, EN.period]))
const FOUR = Math.max(EN.arm, lineLen([EN.role, EN.noteTight]), lineLen([EN.stateShort, EN.free]), EN.period)
const FIVE = Math.max(EN.arm, lineLen([EN.role, EN.noteTight]), EN.stateShort, EN.free, EN.period)

describe('the strip’s form is decided live from its cells’ fixed widths (`fitForm`)', () => {
  it('the first form whose every line fits: one line before two before three, more words first', () => {
    const at = (room: number) => fitForm({ ...EN, room }, false)
    expect(at(WIDE)).toBe('wide')
    expect(at(WIDE - 1)).toBe('shared')
    expect(at(SHARED - 1)).toBe('one')
    expect(at(ONE - 1)).toBe('two')
    expect(at(TWO - 1)).toBe('three')
    expect(at(THREE - 1)).toBe('four')
    // The free-text cell's line too long for the window: it takes a line of its own (Send was cut at 780×438 @175 %).
    expect(at(FOUR - 1)).toBe('five')
    expect(at(FIVE - 1), 'nothing fits: the shortest lines').toBe('five')
  })
  it('beside the short state cell the free-text box gives way before a line is added; the long forms never count on it', () => {
    const at = (room: number) => fitForm({ ...EN, freeGive: 130, room }, false)
    expect(at(WIDE - 1)).toBe('shared')
    expect(at(SHARED - 1)).toBe('one')
    expect(at(ONE - 130)).toBe('one')
    expect(at(ONE - 131)).toBe('two')
    // CONTROL: with nothing to give, the same rooms take a line more.
    expect(fitForm({ ...EN, room: ONE - 130 }, false)).toBe('two')
  })
  it('the Guided strip at 1366 px, English: one line whatever room the period keeps under 1000 s; the period cell alone can change it', () => {
    // As Chrome draws it there: the period cell at 254.9 with two digits kept, 261.1 with three, 269.1 with four.
    const guided = (period: number) => fitForm({ ...EN, room: 1328, arm: 267.9, role: 74, free: 0, meters: 516.7, note: 168, period }, true, true, GUIDED_DROPS)
    expect(guided(254.9)).toBe('one')
    expect(guided(261.1)).toBe('one')
    // So the room must be the period's, not the countdown's: a count passing 1000 s would add a line and take it away.
    expect(guided(269.1)).toBe('two')
  })
  it('the meters end a one-line form and take a line of their own below it', () => {
    expect(fitForm({ ...EN, room: WIDE }, true), 'the one-line form with the meters is longer').not.toBe('wide')
    expect(fitForm({ ...EN, room: WIDE + EN.gap + EN.meters }, true)).toBe('wide')
    expect(fitForm({ ...EN, room: TWO, meters: TWO + 1 }, true), 'the meters’ own line must fit too').toBe('five')
  })
  it('the same room takes fewer words in a wider language and at Larger text, never more lines with more room', () => {
    const scaled = (k: number): StripWidths => Object.fromEntries(Object.entries(EN).map(([key, v]) => [key, key === 'gap' ? v : v * k])) as unknown as StripWidths
    const rank = (f: StripForm) => ['wide', 'shared', 'one', 'two', 'twoOwn', 'three', 'four', 'five'].indexOf(f)
    for (const room of [900, 1300, 1700, 2100, 2500]) {
      const en = fitForm({ ...EN, room }, false)
      expect(rank(fitForm({ ...scaled(1.1), room }, false)), `German-wide at ${room}`).toBeGreaterThanOrEqual(rank(en))
      expect(rank(fitForm({ ...scaled(1.25), room }, false)), `Larger text at ${room}`).toBeGreaterThanOrEqual(rank(en))
    }
    let last = rank('five')
    for (let room = 300; room <= 4000; room += 7) {
      const r = rank(fitForm({ ...EN, room }, true))
      expect(r, `room ${room}`).toBeLessThanOrEqual(last)
      last = r
    }
  })
})

describe('Stop TX’s line and cells are the same in every state, at every form', () => {
  for (const size of SIZES) {
    it(`${size.tier} at ${size.width} px (${size.form}): the same ${size.lines} line(s), the same cells, the same ARM cell`, () => {
      let first: { census: string; arm: string } | null = null
      for (const [name, s] of Object.entries(STATES)) {
        const { container } = render(<Strip s={s} tier={size.tier} width={size.width} />)
        const c = census(container)
        expect(c.length, `${name}: the line count`).toBe(size.lines)
        const controls = arm(container)
        const names = controls.map((b) => b.getAttribute('data-stop-control') ?? b.className.split(' ').slice(0, 2).join(' '))
        expect(names, `${name}: the ARM cell is TX On/Off · Tune · ATU · Stop TX · Hold Tx`).toEqual([
          'op-btn monitor',
          'op-btn tune',
          'op-btn atu',
          'stop-tx',
          'op-btn hold',
        ])
        const here = { census: JSON.stringify(c), arm: names.join('|') }
        if (!first) first = here
        else expect(here, `${name}: a cell appeared, vanished or moved`).toEqual(first)
        cleanup()
      }
    })
  }
})

describe('every control before Stop TX is its widest face’s width in every state', () => {
  it('TX On/Off, ATU/ATU ON and Hold Tx/Hold Tx ON draw both faces always, one seen; Tune is one word', () => {
    for (const [name, s] of Object.entries(STATES)) {
      const { container } = render(<Strip s={s} tier="lg" width={1900} />)
      const [tx, tune, atu, , hold] = arm(container)
      expect([...tx.querySelectorAll('.ftstrip-face')].map((f) => f.textContent), name).toEqual(['TX On', 'TX Off'])
      expect(tx.querySelectorAll('.ftstrip-face[data-shown]').length, name).toBe(1)
      expect(tune.textContent, name).toBe('Tune')
      expect([...atu.querySelectorAll('.ftstrip-face')].map((f) => f.textContent), name).toEqual(['ATU', 'ATU ON'])
      expect([...hold.querySelectorAll('.ftstrip-face')].map((f) => f.textContent), name).toEqual(['Hold Tx', 'Hold Tx ON'])
      expect(hold.querySelectorAll('.ftstrip-face[data-shown]').length, name).toBe(1)
      cleanup()
    }
  })
  it('the accessible name is the face shown', () => {
    const { getByRole } = render(<Strip s={{ radio: { txEnabled: true, atu: true } }} tier="lg" width={1900} />)
    expect(getByRole('button', { name: 'TX On' })).toBeTruthy()
    expect(getByRole('button', { name: 'ATU ON' })).toBeTruthy()
  })
})

describe('the countdown keeps one room through a whole period', () => {
  /** The digits the kept face reserves, beside the digits the countdown shows. */
  const digits = (trPeriodSecs: number | undefined, nextSlotSec: number) => {
    const { container } = render(<Strip s={{ radio: { trPeriodSecs }, nextSlotSec }} tier="md" width={1366} />)
    const [shown, kept] = [...container.querySelectorAll('.cq-next .ftstrip-face')].map((f) => f.textContent!.replace(/\D/g, '').length)
    cleanup()
    return { shown, kept }
  }
  it('as many digits as the period’s own seconds, from its first second to its last', () => {
    for (const period of [100, 120, 300, 900, 1800]) {
      const kept = String(period).length
      for (const left of [period, 1000, 999, 100, 99, 9, 0].filter((n) => n <= period)) {
        const d = digits(period, left)
        expect(d.kept, `${period} s, ${left} left`).toBe(kept)
        expect(d.shown, `${period} s, ${left} left`).toBeLessThanOrEqual(d.kept)
      }
    }
  })
  it('two for every period under 100 s, as FT8 and FT4 always had, and where the period is not told', () => {
    for (const period of [7.5, 15, 60, undefined]) expect(digits(period, 5).kept, String(period)).toBe(2)
  })
})

describe('ATU is always drawn', () => {
  it('a radio with no tuner: ATU is there, disabled, and says why; Stop TX is fourth either way', () => {
    const { container } = render(<Strip s={{}} tier="lg" width={1900} />)
    const atu = container.querySelector<HTMLButtonElement>('.ftstrip-arm .op-btn.atu')!
    expect(atu.disabled).toBe(true)
    expect(atu.title).toBe('No tuner reported by this radio.')
    expect(arm(container)[3].getAttribute('data-stop-control')).toBe('stop-tx')
  })
  it('CONTROL: a radio with a tuner: ATU is live', () => {
    const { container } = render(<Strip s={{ radio: { atu: false } }} tier="lg" width={1900} />)
    expect(container.querySelector<HTMLButtonElement>('.ftstrip-arm .op-btn.atu')!.disabled).toBe(false)
  })
})

describe('the note cell: one line, the highest first', () => {
  const words = (c: HTMLElement) => c.querySelector('.ftstrip-note .ftstrip-note-words')!.textContent
  it('alarm > refusal > watchdog > mismatch > filter, with the count of the rest', () => {
    const { container } = render(<Strip s={STATES['two alarms and every caution']} tier="xl" width={2500} />)
    const note = container.querySelector<HTMLElement>('.ftstrip-note')!
    expect(note.getAttribute('data-level')).toBe('alarm')
    expect(words(container)).toContain('High SWR')
    expect(note.querySelector('[role="alert"]')).not.toBeNull()
    expect(note.querySelector('.ftstrip-note-more')!.textContent).toBe('+5')
  })
  it('a caution alone is a caution, announced politely', () => {
    const { container } = render(<Strip s={STATES['narrow filter']} tier="xl" width={2500} />)
    expect(container.querySelector('.ftstrip-note')!.getAttribute('data-level')).toBe('caution')
    expect(container.querySelector('.ftstrip-note [role="status"]')).not.toBeNull()
  })
  it('nothing to say: the cell is drawn, empty', () => {
    const { container } = render(<Strip s={{}} tier="xl" width={2500} />)
    const note = container.querySelector('.ftstrip-note')!
    expect(note.textContent).toBe('')
    expect(note.querySelector('.ftstrip-note-more')).toBeNull()
  })
})

describe('at lg the message and the note share one cell', () => {
  it('the message, until a note takes the cell', () => {
    const { container, rerender } = render(<Strip s={STATES['on the air']} tier="lg" width={1900} />)
    expect(container.querySelector('.ftstrip-msgnote')!.textContent).toContain('JA1XYZ KD9TAW R-15')
    expect(container.querySelector('.ftstrip-msg:not(.ftstrip-msgnote)')).toBeNull()
    rerender(<Strip s={{ ...STATES['on the air'], alarms: [ALARM] }} tier="lg" width={1900} />)
    expect(container.querySelector('.ftstrip-msgnote')!.textContent).toContain('High SWR')
  })
  it('from xl they are two cells', () => {
    const { container } = render(<Strip s={{ ...STATES['on the air'], alarms: [ALARM] }} tier="xl" width={2500} />)
    expect(container.querySelector('.ftstrip-msg')!.textContent).toContain('JA1XYZ KD9TAW R-15')
    expect(container.querySelector('.ftstrip-note')!.textContent).toContain('High SWR')
  })
  it('at md and below there is no message cell (the dock’s lit Tx row is the message)', () => {
    for (const tier of ['md', 'sm', 'xs'] as BoardTier[]) {
      const { container } = render(<Strip s={STATES['on the air']} tier={tier} width={tier === 'xs' ? 700 : 1000} />)
      expect(container.querySelector('.ftstrip-msg'), tier).toBeNull()
      cleanup()
    }
  })
})

describe('the rotor cell', () => {
  it('stands right of Call CQ | S&P on the first line up to two lines, and below that takes a last line of its own, measured like any cell', () => {
    for (const f of ['wide', 'shared', 'one', 'two', 'twoOwn'] as StripForm[]) {
      const first = stripLines(f, true, true)[0]
      expect(first.slice(0, 3), f).toEqual(['arm', 'role', 'rotor'])
      expect(stripLines(f, true, true).slice(1).flat(), f).not.toContain('rotor')
    }
    for (const f of ['three', 'four', 'five'] as StripForm[]) {
      const lines = stripLines(f, true, true)
      expect(lines[lines.length - 1], f).toEqual(['rotor'])
    }
    expect(stripLines('two', true, false).flat(), 'no rotor from the host: no line for it').not.toContain('rotor')
    expect(fitForm({ ...EN, rotor: 10_000, room: 2_000 }, false, true), 'a rotor wider than every line fits nowhere').toBe('five')
    expect(fitForm({ ...EN, rotor: 200, room: WIDE + 200 + EN.gap }, false, true)).toBe('wide')
    expect(fitForm({ ...EN, rotor: 200, room: WIDE + 199 + EN.gap }, false, true)).not.toBe('wide')
  })
})

describe('the meters cell', () => {
  it('rides the strip unless the frame’s dock draws it', () => {
    const at = (tier: BoardTier, width: number, metersInDock: boolean) => {
      const noop = vi.fn()
      const { container } = render(
        <FrameInfoProvider value={{ tier, width, widgets: new Set() }}>
          <OperateQsoStrip qso={null} radio={BASE_RADIO} onSetMode={noop} onResend={noop} onFreetext={noop} telemetry={<i />} metersInDock={metersInDock} />
        </FrameInfoProvider>,
      )
      const has = container.querySelector('.ftstrip-meters') != null
      cleanup()
      return has
    }
    expect(at('lg', 1900, true)).toBe(false)
    expect(at('lg', 1900, false)).toBe(true)
    expect(at('md', 1300, true)).toBe(false)
    expect(at('md', 1300, false), 'no dock: the strip keeps them').toBe(true)
    expect(at('xs', 700, true)).toBe(false)
  })
})

// THE FIT HEARS EVERY CELL IT MEASURES. The rotator strip fills in from its own poll and re-renders only itself, so a fit
// re-run only on the strip's renders and on its own box's resizes never saw the rotor's width: the one-line form was kept
// with the rotor cell cut and its Stop rotation out of reach (ftline at 1366×768 at the app's 65 %, every language).
describe('the strip’s fit re-runs when any measured cell resizes', () => {
  it('the cells the form is decided from, the rotor’s among them, are watched as well as the strip', () => {
    const watched: Element[] = []
    const prior = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      observe(el: Element) {
        watched.push(el)
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
    try {
      const n = vi.fn()
      const { container } = render(
        <FrameInfoProvider value={{ tier: 'lg', width: 1900, widgets: new Set() }}>
          <OperateQsoStrip qso={null} radio={BASE_RADIO} onSetMode={n} onCallCq={n} onResend={n} onFreetext={n} onSetTxEnabled={n} onSetTune={n}
            onHaltTx={n} onSetHoldTxFreq={n} telemetry={<i />} rotor={<span>rotor</span>} />
        </FrameInfoProvider>,
      )
      expect(watched).toContain(container.querySelector('.cockpit-ftstrip'))
      for (const id of ['arm', 'role', 'free', 'period', 'meters', 'rotor']) expect(watched, id).toContain(container.querySelector(`[data-cell="${id}"]`))
    } finally {
      globalThis.ResizeObserver = prior
    }
  })
})

// A FORM CHANGE MOVES THE ROTOR CELL TO ANOTHER LINE, AND REACT REMOUNTS WHAT IT HOLDS: the rotator strip starts again
// empty (it draws nothing until its own poll answers), so the cell measured nothing, the fit took the one-line form back,
// the rotor moved again, and so on every two seconds. Caught mid-cycle, the one-line form stood with the rotor cut
// (ftline at 2560×1440, alarmcell at 1920×1080). The rotor's width, once seen, is held for the fit.
describe('the rotor’s width, once seen, holds the form through the rotor’s remount', () => {
  it('a rotor that is wide on line 1 and empty once moved does not flip the form back', () => {
    const W: Record<string, number> = { arm: 492, role: 140, free: 418, period: 352, meters: 294 }
    const RULE: Record<string, number> = { freeBox: 418, freeFloor: 418, state: 240, stateShort: 134, msg: 214, note: 144, noteTight: 54 }
    const ROOM = 2213
    const rect = (width: number) => ({ width, height: 32, left: 0, top: 0, right: width, bottom: 32, x: 0, y: 0, toJSON() {} }) as DOMRect
    const spyRect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('ftstrip-line')) return rect(ROOM)
      const k = this.dataset.w
      if (k) return rect(RULE[k] ?? 0)
      const cell = this.dataset.cell
      if (cell === 'rotor') {
        // Wide where it first drew (line 1); moved to a line of its own it has just remounted, empty.
        const line = this.parentElement!
        return rect(line === line.parentElement!.firstElementChild ? 276 : 0)
      }
      return rect(cell ? (W[cell] ?? 0) : 0)
    })
    const spyOffset = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('ftstrip-line') ? ROOM : 0
    })
    try {
      const n = vi.fn()
      const { container } = render(
        <FrameInfoProvider value={{ tier: 'lg', width: 2300, widgets: new Set() }}>
          <OperateQsoStrip qso={null} radio={BASE_RADIO} onSetMode={n} onCallCq={n} onResend={n} onFreetext={n} onSetTxEnabled={n} onSetTune={n}
            onHaltTx={n} onSetHoldTxFreq={n} telemetry={<i />} rotor={<span>rotor</span>} />
        </FrameInfoProvider>,
      )
      expect(container.querySelector('.cockpit-ftstrip')!.getAttribute('data-strip-form')).toBe('two')
    } finally {
      spyRect.mockRestore()
      spyOffset.mockRestore()
    }
  })
})

// THE FREE-TEXT CELL IS COUNTED BY WHAT IT HOLDS, NOT AS DRAWN. Its box gives way beside the short state cell, and a cell
// squeezed by a line too long for it measures less than its box and buttons: read as drawn, that line looked like one that
// fits, the form stood, and Send was drawn over the period (1366×768 at Larger text).
describe('a free-text cell already squeezed does not make its own line fit', () => {
  it('the form is the one its box at the floor and its whole buttons fit', () => {
    const RULE: Record<string, number> = { freeBox: 220, freeFloor: 90, state: 300, stateShort: 200, msg: 270, note: 180, noteTight: 60 }
    const W: Record<string, number> = { arm: 500, role: 150, free: 40, period: 300, meters: 400 }
    const formAt = (room: number) => {
      const rect = (width: number) => ({ width, height: 32, left: 0, top: 0, right: width, bottom: 32, x: 0, y: 0, toJSON() {} }) as DOMRect
      const spies = [
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
          if (this.classList.contains('ftstrip-line')) return rect(room)
          if (this.dataset.w) return rect(RULE[this.dataset.w] ?? 0)
          if (this.parentElement?.dataset.cell === 'free' && this.tagName === 'BUTTON') return rect(70)
          return rect(W[this.dataset.cell ?? ''] ?? 0)
        }),
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
          return this.classList.contains('ftstrip-line') ? room : 0
        }),
      ]
      const n = vi.fn()
      const { container } = render(
        <FrameInfoProvider value={{ tier: 'md', width: 1300, widgets: new Set() }}>
          <OperateQsoStrip qso={null} radio={BASE_RADIO} onSetMode={n} onCallCq={n} onResend={n} onFreetext={n} onSetTxEnabled={n} onSetTune={n}
            onHaltTx={n} onSetHoldTxFreq={n} telemetry={<i />} />
        </FrameInfoProvider>,
      )
      const form = container.querySelector('.cockpit-ftstrip')!.getAttribute('data-strip-form')
      spies.forEach((s) => s.mockRestore())
      cleanup()
      return form
    }
    // Line 2 of `two`: 200 + (90 + Send's 70) + 300 + 400 = 1060 (this sheetless host has no gaps).
    expect(formAt(1060)).toBe('two')
    expect(formAt(1050)).toBe('twoOwn')
  })
})
