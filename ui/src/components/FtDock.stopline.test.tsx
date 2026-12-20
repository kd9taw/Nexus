// @vitest-environment jsdom
//
// FT'S STOP LINE IN ITS BOARD FRAME, WITH THE REAL DOCK: whatever the board holds, hiding any FT widget or all of them,
// the transmit chrome is all there, outside the canvas, and no control of it is more disabled than with the empty board.
// The strip's Stop TX, Tune, TX On and Hold Tx; the dock's six Tx rows and Log QSO. The chrome is the frame's
// (OperateQsoStrip, FtDock over the cockpit's Tx machine), never a widget's, so no board can remove or disable it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { BoardFrame } from '../features/boards/BoardFrame'
import { REGISTRY_CATALOG, emptyRaw, fullestRaw, gated, requiredFor, widgetsFor, widgetsOn } from '../features/boards/boardGen.testkit'
import type { Board } from '../features/boards/boardSchema'
import { OperateQsoStrip } from './OperateQsoStrip'
import { FtDock } from './FtDock'
import { useFtTxMachine } from './useFtTxMachine'
import type { AppSnapshot, QsoStatus, RadioStatus } from '../types'

vi.mock('../api', () => {
  const ok = vi.fn(async () => ({}))
  return { setDxBox: ok, clearDxCall: ok, startCq: ok, startRunning: ok, openQrzPage: ok, dismissTxAlarm: ok, requestWindowAttention: ok }
})

afterEach(cleanup)
beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true,
  atu: null, holdTxFreq: false, txBusyReason: null, rigKeyed: false, txEven: true, txCycleAuto: true,
} as unknown as RadioStatus
const qso = { state: 'AwaitReport', dxcall: 'JA1XYZ', dxgrid: 'PM95', rxReport: -12, running: false, cqRunning: false, txNow: null, txCount: 1 } as unknown as QsoStatus
const SNAP = { mycall: 'KD9TAW', mygrid: 'EN52', stations: [], qso, radio } as unknown as AppSnapshot

function Dock() {
  const tx = useFtTxMachine({ snap: SNAP, tier: 'FT8' as never, preferRrr: false, dxClearTick: 0, onOverrideTx: () => {} })
  return <FtDock tx={tx} qso={qso} qsoMacros={[]} onLog={() => {}} />
}

function Frame({ board }: { board: Board }) {
  const noop = () => {}
  return (
    <div className="app">
      <BoardFrame
        frame="ft"
        board={board}
        catalog={REGISTRY_CATALOG}
        strip={<OperateQsoStrip qso={qso} radio={radio} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={noop} onSetHoldTxFreq={noop} />}
        dock={<Dock />}
        renderWidget={({ item }) => <div data-widget={item.widget} />}
      />
    </div>
  )
}

/** The fullest FT board without the given widgets, wherever it places them: its canvas (`layouts`) and its head
 *  (`head`), the two regions a board has. The fullest board puts the widgets its canvas cannot hold in its head, so a
 *  hide that reads the canvas alone leaves those on screen and sweeps nothing for them. */
function without(ids: readonly string[]): Board {
  type Region = Record<string, { cells: Array<{ items: Array<{ widget: string }> }> }>
  const raw = fullestRaw('ft') as { layouts: Region; head?: Region }
  for (const region of [raw.layouts, raw.head ?? {}]) {
    for (const l of Object.values(region)) for (const c of l.cells) c.items = c.items.filter((i) => !ids.includes(i.widget))
    for (const l of Object.values(region)) l.cells = l.cells.filter((c) => c.items.length > 0)
  }
  // A head tier with nothing left in it is no head at that tier, as `digitalBoardShown` leaves it.
  if (raw.head) for (const [tier, l] of Object.entries(raw.head)) if (l.cells.length === 0) delete raw.head[tier]
  return gated(raw)
}

const CHROME: Array<[string, RegExp]> = [
  ['Stop TX', /^stop tx$/i],
  ['Tune', /^tune$/i],
  ['TX On', /^tx on$|^tx off$/i],
  ['Hold Tx', /^hold tx$/i],
  ...[1, 2, 3, 4, 5, 6].map((n): [string, RegExp] => [`Tx ${n}`, new RegExp(`^tx ${n}$`, 'i')]),
  // Log QSO, by the strip's label for it (`Log`): the dock carries it, the strip here is given none.
  ['Log QSO', /^log$/i],
]
const nameOf = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()

/** Each chrome control: found once, outside the canvas, and whether it is disabled. */
function census(): Record<string, boolean> {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('button')]
  const out: Record<string, boolean> = {}
  for (const [label, re] of CHROME) {
    const hits = buttons.filter((b) => re.test(nameOf(b)))
    expect(hits.length, `${label}: exactly once`).toBe(1)
    expect(hits[0].closest('.board-canvas'), `${label}: outside the canvas`).toBeNull()
    out[label] = hits[0].disabled
  }
  return out
}

describe('FT’s transmit chrome stands whatever the board holds', () => {
  const ids = widgetsFor('ft')
  it('the frame holds FT’s widgets to hide', () => {
    expect(ids.length).toBeGreaterThan(5)
  })
  it('CONTROL: a frame drawn with an empty dock fails the census', () => {
    const noop = () => {}
    render(
      <BoardFrame frame="ft" board={gated(emptyRaw('ft'))} catalog={REGISTRY_CATALOG} renderWidget={() => null} dock={<section className="cockpit-txdock" />}
        strip={<OperateQsoStrip qso={qso} radio={radio} onSetMode={noop} onResend={noop} onFreetext={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={noop} onSetHoldTxFreq={noop} />} />,
    )
    expect(() => census()).toThrow(/Tx 1: exactly once/)
  })
  // One case per board, each one render (the empty board's census is taken once): the sweep was
  // one case of some seventy full renders, which a loaded machine pushed past the 5 s a case has.
  let base: Record<string, boolean> | undefined
  /** The census with the empty board: what no board may make more disabled. */
  function baseline(): Record<string, boolean> {
    if (!base) {
      render(<Frame board={gated(emptyRaw('ft'))} />)
      base = census()
      cleanup()
    }
    return base
  }
  it('with no widget, every control is there and Tx 1 and Stop TX are live', () => {
    const b = baseline()
    expect(b['Tx 1'], 'a contact in the box: Tx 1 is live').toBe(false)
    expect(b['Stop TX']).toBe(false)
  })
  const boards: Array<[string, Board, readonly string[]]> = [
    ['the fullest board', gated(fullestRaw('ft')), []],
    ['every widget hidden', without(ids), ids],
    ...ids.map((id): [string, Board, readonly string[]] => [`${id} hidden`, without([id]), [id]]),
  ]
  it('the fullest board holds every FT widget, so each hide below takes one off', () => {
    expect(widgetsOn(gated(fullestRaw('ft'))).sort()).toEqual([...ids].sort())
  })
  it.each(boards)('%s: the same controls, no more disabled', (name, board, hidden) => {
    // The hide is real: what it names is in neither region of the board drawn (the gate may put a required one back).
    const left = widgetsOn(board)
    for (const id of hidden) if (!requiredFor('ft').includes(id)) expect(left, `${name}: ${id} still on the board`).not.toContain(id)
    const b = baseline()
    render(<Frame board={board} />)
    const now = census()
    for (const [label] of CHROME) expect(now[label] && !b[label], `${name}: ${label} disabled by the board`).toBe(false)
  })
})
