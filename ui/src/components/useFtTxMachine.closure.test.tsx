// @vitest-environment jsdom
//
// THE TX1–TX6 MACHINE OVER RE-RENDERS (components/useFtTxMachine). Its clear (`clearDx`) is created once and runs from
// effects that do not re-subscribe (the after-log tick, the band change), so whatever it calls of the host's must be the
// host's CURRENT callback, read through a ref; and a row fired after the DX boxes change must go to the station now in
// them, with that station's text — never the one a previous render held.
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

const SNAP = { mycall: 'KD9TAW', mygrid: 'EN52', stations: [], qso: null, radio: { dialMhz: 14.074, transmitting: false } } as unknown as AppSnapshot

function mount(over: Partial<FtTxMachineInput> = {}) {
  const base: FtTxMachineInput = { snap: SNAP, tier: 'FT8', preferRrr: false, dxClearTick: 0, onOverrideTx: vi.fn(), ...over }
  return renderHook((p: FtTxMachineInput) => useFtTxMachine(p), { initialProps: base })
}

describe('useFtTxMachine never acts on a previous render', () => {
  it("the after-log clear calls the host's CURRENT onCleared, not the one it was mounted with", () => {
    const first = vi.fn()
    const latest = vi.fn()
    const onOverrideTx = vi.fn()
    const h = mount({ onCleared: first, onOverrideTx })
    h.rerender({ snap: SNAP, tier: 'FT8', preferRrr: false, dxClearTick: 0, onOverrideTx, onCleared: latest })
    h.rerender({ snap: SNAP, tier: 'FT8', preferRrr: false, dxClearTick: 1, onOverrideTx, onCleared: latest })
    expect(first, 'the mount-time onCleared ran: a stale closure').not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledTimes(1)
  })

  it('F4/Clear (clearDxAndContact) calls the CURRENT onCleared too', () => {
    const first = vi.fn()
    const latest = vi.fn()
    const onOverrideTx = vi.fn()
    const h = mount({ onCleared: first, onOverrideTx })
    h.rerender({ snap: SNAP, tier: 'FT8', preferRrr: false, dxClearTick: 0, onOverrideTx, onCleared: latest })
    act(() => h.result.current.clearDxAndContact())
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledTimes(1)
  })

  it('a row fired after the DX changes goes to the NEW station with its text', () => {
    const onOverrideTx = vi.fn()
    const h = mount({ onOverrideTx })
    act(() => h.result.current.selectDecode('JA1XYZ', 'PM95'))
    act(() => h.result.current.selectDecode('W1AW', 'FN31'))
    act(() => h.result.current.doTx(1))
    expect(onOverrideTx).toHaveBeenCalledTimes(1)
    expect(onOverrideTx).toHaveBeenCalledWith('W1AW', 'FN31', 'W1AW KD9TAW EN52')
  })

  it('after the after-log clear, Tx1–Tx5 fire nothing (no stale DX call survives the clear)', () => {
    const onOverrideTx = vi.fn()
    const h = mount({ onOverrideTx })
    act(() => h.result.current.selectDecode('JA1XYZ', 'PM95'))
    h.rerender({ snap: SNAP, tier: 'FT8', preferRrr: false, dxClearTick: 1, onOverrideTx })
    for (const n of [1, 2, 3, 4, 5]) act(() => h.result.current.doTx(n))
    expect(h.result.current.dxCall).toBe('')
    expect(onOverrideTx).not.toHaveBeenCalled()
  })
})
