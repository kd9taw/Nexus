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
//   · the form is a function of the width only (`stripForm`).
// The real-browser half (Stop TX's box to 0.5 px across the same states, every language, every size) is the
// `ftline` and `alarmcell` probes'.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'

import { OperateQsoStrip, STRIP_T1_PX, stripForm, type StripForm } from './OperateQsoStrip'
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
  { tier: 'sm', width: 1000, form: 'two', lines: 3 },
  { tier: 'md', width: STRIP_T1_PX - 1, form: 'two', lines: 3 },
  { tier: 'md', width: STRIP_T1_PX, form: 'one', lines: 1 },
  { tier: 'lg', width: 1900, form: 'shared', lines: 1 },
  { tier: 'xl', width: 2500, form: 'wide', lines: 1 },
  { tier: 'xxxl', width: 5000, form: 'wide', lines: 1 },
]

describe('the strip’s form is a function of the frame’s width alone', () => {
  it('xs three lines, sm two, md two below T1 and one from it, lg one (shared cell), xl and wider one', () => {
    for (const { tier, width, form } of SIZES) expect(stripForm(tier, width), `${tier} at ${width}`).toBe(form)
  })
  it('before the first measurement the strip is drawn in its widest form', () => {
    expect(stripForm(null, null)).toBe('wide')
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
  it('TX On/Off and ATU/ATU ON draw both faces always, one seen; Tune is one word', () => {
    for (const [name, s] of Object.entries(STATES)) {
      const { container } = render(<Strip s={s} tier="lg" width={1900} />)
      const [tx, tune, atu] = arm(container)
      expect([...tx.querySelectorAll('.ftstrip-face')].map((f) => f.textContent), name).toEqual(['TX On', 'TX Off'])
      expect(tx.querySelectorAll('.ftstrip-face[data-shown]').length, name).toBe(1)
      expect(tune.textContent, name).toBe('Tune')
      expect([...atu.querySelectorAll('.ftstrip-face')].map((f) => f.textContent), name).toEqual(['ATU', 'ATU ON'])
      cleanup()
    }
  })
  it('the accessible name is the face shown', () => {
    const { getByRole } = render(<Strip s={{ radio: { txEnabled: true, atu: true } }} tier="lg" width={1900} />)
    expect(getByRole('button', { name: 'TX On' })).toBeTruthy()
    expect(getByRole('button', { name: 'ATU ON' })).toBeTruthy()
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

describe('the meters cell', () => {
  it('rides the strip from lg; below lg it is the dock’s where the frame has one', () => {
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
    expect(at('lg', 1900, true)).toBe(true)
    expect(at('md', 1300, true)).toBe(false)
    expect(at('md', 1300, false), 'no dock: the strip keeps them').toBe(true)
    expect(at('xs', 700, true)).toBe(false)
  })
})
