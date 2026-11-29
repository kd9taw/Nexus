// @vitest-environment jsdom
//
// TX4'S RR73 OR RRR ON THE PANEL (components/useFtTxMachine): WSJT-X 3.0.2's rule, the same as the engine's — a compound
// call off WSJT-X's short list never offers RR73 (in any mode but FT4), FT4 always offers RR73, and otherwise Tx4 is
// what Settings' RRR choice says.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import { useFtTxMachine, type FtTxMachineInput } from './useFtTxMachine'
import type { AppSnapshot } from '../types'

vi.mock('../api', () => ({
  clearDxCall: vi.fn(async () => ({})),
  setDxBox: vi.fn(async () => {}),
  startCq: vi.fn(async () => ({})),
  startRunning: vi.fn(async () => ({})),
}))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

afterEach(cleanup)

function tx4(mycall: string, tier: string, preferRrr: boolean): string {
  const snap = { mycall, mygrid: 'EN52', stations: [], qso: null, radio: { dialMhz: 14.074, transmitting: false } } as unknown as AppSnapshot
  const p: FtTxMachineInput = { snap, tier: tier as never, preferRrr, dxClearTick: 0, onOverrideTx: vi.fn() }
  const h = renderHook((q: FtTxMachineInput) => useFtTxMachine(q), { initialProps: p })
  act(() => h.result.current.selectDecode('W9XYZ', 'EN37'))
  const t = h.result.current.msgs.tx4
  h.unmount()
  return t.split(' ').pop() ?? ''
}

describe("Tx4's RR73 or RRR", () => {
  it('a plain call in FT8 follows Settings', () => {
    expect(tx4('KD9TAW', 'FT8', false)).toBe('RR73')
    expect(tx4('KD9TAW', 'FT8', true)).toBe('RRR')
  })
  it('a compound call off the short list is RRR in FT8 whatever Settings says; one on the list follows Settings', () => {
    expect(tx4('KD9TAW/MM', 'FT8', false)).toBe('RRR')
    expect(tx4('KD9TAW/P', 'FT8', false)).toBe('RR73')
  })
  it('FT4 is always RR73', () => {
    expect(tx4('KD9TAW', 'FT4', true)).toBe('RR73')
    expect(tx4('KD9TAW/MM', 'FT4', false)).toBe('RR73')
  })
})

describe("Tx4 follows a live change, as the engine's sequencer does", () => {
  it('a tier switch on a mounted panel (FT8 -> FT4 -> FT8) and a changed choice re-make Tx4 at once', () => {
    const snap = { mycall: 'KD9TAW', mygrid: 'EN52', stations: [], qso: null, radio: { dialMhz: 14.074, transmitting: false } } as unknown as AppSnapshot
    const p = (tier: string, preferRrr: boolean): FtTxMachineInput => ({ snap, tier: tier as never, preferRrr, dxClearTick: 0, onOverrideTx: vi.fn() })
    const h = renderHook((q: FtTxMachineInput) => useFtTxMachine(q), { initialProps: p('FT8', true) })
    act(() => h.result.current.selectDecode('W9XYZ', 'EN37'))
    const last = () => h.result.current.msgs.tx4.split(' ').pop()
    expect(last()).toBe('RRR')
    h.rerender(p('FT4', true))
    expect(last(), 'FT4').toBe('RR73')
    h.rerender(p('FT8', true))
    expect(last(), 'back to FT8').toBe('RRR')
    h.rerender(p('FT8', false))
    expect(last(), 'choice changed').toBe('RR73')
  })
})
