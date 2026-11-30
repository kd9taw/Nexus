// @vitest-environment jsdom
//
// THE TX6 CQ WORD, PICKED AND TYPED, TOLD TO THE ENGINE (components/useFtTxMachine). WSJT-X 3.0.2 has one word, `m_CQtype`,
// set by finishing a Tx6 edit (`on_tx6_editingFinished`, mainwindow.cpp 10075-10087) and read by `genCQMsg` (9466) every
// time Tx6 is written again; its box is what it keys. Nexus keeps the box here and the run in the engine, so a word
// picked from the dock's CQ chip, or left by a finished edit, is told to the engine at once (`setCqType`), and the box
// follows the engine's word when it changes there (an activation started or stopped). Picking sends nothing.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { renderHook, act, cleanup, render, fireEvent } from '@testing-library/react'
import { useFtTxMachine, type FtTxMachineInput } from './useFtTxMachine'
import { TxPanel } from './TxPanel'
import type { AppSnapshot } from '../types'
import * as api from '../api'

vi.mock('../api', () => ({
  clearDxCall: vi.fn(async () => ({})),
  setDxBox: vi.fn(async () => {}),
  startCq: vi.fn(async () => ({})),
  startRunning: vi.fn(async () => ({})),
  rewriteCq: vi.fn(async () => ({})),
  setCqType: vi.fn(async () => ({})),
}))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

afterEach(cleanup)
beforeEach(() => vi.clearAllMocks())

function snapOf(over: Partial<AppSnapshot> = {}): AppSnapshot {
  return { mycall: 'W8NET', mygrid: 'EN91', stations: [], qso: null, radio: { dialMhz: 14.074, transmitting: false }, ...over } as unknown as AppSnapshot
}

function mount(snap = snapOf()) {
  const p = (s: AppSnapshot): FtTxMachineInput => ({ snap: s, tier: 'FT8' as never, preferRrr: false, dxClearTick: 0, onOverrideTx: vi.fn() })
  const h = renderHook((q: FtTxMachineInput) => useFtTxMachine(q), { initialProps: p(snap) })
  return { h, rerender: (s: AppSnapshot) => h.rerender(p(s)) }
}

describe('a word picked from the chip', () => {
  it('writes Tx6 again with it, tells the engine, and sends nothing', () => {
    const { h } = mount()
    expect(h.result.current.tx6).toBe('CQ W8NET EN91')
    act(() => h.result.current.pickCqType('POTA'))
    expect(h.result.current.tx6).toBe('CQ POTA W8NET EN91')
    expect(h.result.current.cqType).toBe('POTA')
    expect(api.setCqType).toHaveBeenCalledWith('POTA')
    expect(api.startCq).not.toHaveBeenCalled()
    expect(api.startRunning).not.toHaveBeenCalled()
    act(() => h.result.current.pickCqType(null))
    expect(h.result.current.tx6).toBe('CQ W8NET EN91')
    expect(api.setCqType).toHaveBeenLastCalledWith(null)
  })
  it('replaces a hand-typed grid or free text, as Generate does', () => {
    const { h } = mount()
    act(() => h.result.current.handleTx6('CQ W8NET EN91AB'))
    act(() => h.result.current.pickCqType('DX'))
    expect(h.result.current.tx6).toBe('CQ DX W8NET EN91')
  })
  it('Tx 6 then calls the CQ with the word, as typed', () => {
    const { h } = mount()
    act(() => h.result.current.pickCqType('POTA'))
    act(() => h.result.current.doTx(6))
    expect(api.startCq).toHaveBeenCalledWith(null, 'CQ POTA W8NET EN91')
  })
  it('a contest that runs typed CQ (no WSJT-X activity) calls the picked word through its Running', () => {
    const { h } = mount(snapOf({ contestCqTyped: true } as Partial<AppSnapshot>))
    act(() => h.result.current.pickCqType('NA'))
    act(() => h.result.current.doTx(6))
    expect(api.startRunning).toHaveBeenCalledWith(null, 'CQ NA W8NET EN91')
  })
  it('a nonstandard call tells the engine nothing (it has no directed CQ)', () => {
    const { h } = mount(snapOf({ mycall: 'PJ4/K1ABC' }))
    act(() => h.result.current.pickCqType('DX'))
    expect(api.setCqType).not.toHaveBeenCalled()
  })
})

describe('a word typed into Tx6', () => {
  it('shows on the chip as it is typed, and reaches the engine when the edit is finished', () => {
    const { h } = mount()
    act(() => h.result.current.handleTx6('CQ NA W8NET EN91'))
    expect(h.result.current.cqType).toBe('NA')
    expect(api.setCqType, 'not on every key').not.toHaveBeenCalled()
    act(() => h.result.current.finishTx6Edit())
    expect(api.setCqType).toHaveBeenCalledWith('NA')
  })
  it('an edit that leaves the engine’s word as it was tells it nothing', () => {
    const { h } = mount(snapOf({ cqType: 'NA' } as Partial<AppSnapshot>))
    act(() => h.result.current.handleTx6('CQ NA W8NET EN91AB'))
    act(() => h.result.current.finishTx6Edit())
    expect(api.setCqType).not.toHaveBeenCalled()
  })
})

describe('the classic Tx panel’s Tx6', () => {
  it('a finished edit (Enter, or the box left) is the machine’s finishTx6Edit there too', () => {
    const done = vi.fn()
    const msgs = { tx1: '', tx2: '', tx3: '', tx4: '', tx5: '', tx6: 'CQ W8NET EN91' }
    const c = render(
      <TxPanel dxCall="" dxGrid="" onDxCall={vi.fn()} onDxGrid={vi.fn()} messages={msgs} tx5="" onTx5={vi.fn()} tx6="CQ NA W8NET EN91"
        onTx6={vi.fn()} onTx6Done={done} nextIndex={null} onTx={vi.fn()} onGenerate={vi.fn()} onClear={vi.fn()} qsoMacros={[]} />,
    ).container
    const box = c.querySelector<HTMLInputElement>('.txp-cq-edit')!
    fireEvent.keyDown(box, { key: 'Enter' })
    fireEvent.blur(box)
    expect(done).toHaveBeenCalledTimes(2)
  })
})

describe('the engine’s word, changed there (an activation, another window)', () => {
  it('a cockpit mounted mid-session starts from it', () => {
    const { h } = mount(snapOf({ cqType: 'DX' } as Partial<AppSnapshot>))
    expect(h.result.current.cqType).toBe('DX')
    expect(h.result.current.tx6).toBe('CQ DX W8NET EN91')
  })
  it('the box and the chip follow it: an activation started, then stopped', () => {
    const { h, rerender } = mount()
    act(() => rerender(snapOf({ cqType: 'POTA' } as Partial<AppSnapshot>)))
    expect(h.result.current.cqType).toBe('POTA')
    expect(h.result.current.tx6).toBe('CQ POTA W8NET EN91')
    act(() => rerender(snapOf({ cqType: null } as Partial<AppSnapshot>)))
    expect(h.result.current.cqType).toBeNull()
    expect(h.result.current.tx6).toBe('CQ W8NET EN91')
    expect(api.setCqType, 'the box tells back nothing').not.toHaveBeenCalled()
  })
  it('the box’s own word coming back does not write the box again (a typed grid stays)', () => {
    const { h, rerender } = mount()
    act(() => h.result.current.handleTx6('CQ NA W8NET EN91AB'))
    act(() => h.result.current.finishTx6Edit())
    act(() => rerender(snapOf({ cqType: 'NA' } as Partial<AppSnapshot>)))
    expect(h.result.current.tx6).toBe('CQ NA W8NET EN91AB')
  })
})

// ⭐ A TX6 EDITED WHILE THE RUN CALLS CQ IS KEYED AS TYPED. WSJT-X keys its box (`guiUpdate`, mainwindow.cpp 7801, 7904):
// `TNX QSO 73` typed mid-run goes out as `TNX QSO 73` at the next period, and the edit leaves its CQ word behind
// (`on_tx6_editingFinished`, 10075-10087) for the CQ after the next contact. It used to reach the engine as the word only,
// so the run keyed `CQ QSO W8NET EN91`.
describe('a Tx6 edited while the run calls CQ', () => {
  const calling = (over: Partial<AppSnapshot> = {}) =>
    snapOf({ qso: { cqRunning: true, state: 'CallingCq' }, ...over } as unknown as Partial<AppSnapshot>)
  // The snapshot the engine answers with: still calling CQ unless told otherwise.
  const engineTakes = (cqType: string | null, rest: object = { qso: { cqRunning: true, state: 'CallingCq' } }) =>
    vi.mocked(api.rewriteCq).mockImplementation(async () => ({ cqType, ...rest }) as unknown as AppSnapshot)

  it('free text goes to the engine as typed, keyed at the next over', async () => {
    engineTakes('QSO')
    const { h } = mount(calling())
    act(() => h.result.current.handleTx6('TNX QSO 73'))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).toHaveBeenCalledWith('TNX QSO 73')
    expect(api.setCqType, 'not the word alone: that keys CQ QSO W8NET EN91').not.toHaveBeenCalled()
  })
  it('a CQ with a word still sets the direction (the engine reads it from the row)', async () => {
    engineTakes('POTA')
    const { h } = mount(calling())
    act(() => h.result.current.handleTx6('CQ POTA W8NET EN91'))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).toHaveBeenCalledWith('CQ POTA W8NET EN91')
    expect(h.result.current.cqType).toBe('POTA')
    expect(api.setCqType).not.toHaveBeenCalled()
  })
  it('Enter, then the box left, hands the text over once', async () => {
    engineTakes('QSO')
    const { h } = mount(calling())
    act(() => h.result.current.handleTx6('TNX QSO 73'))
    await act(async () => h.result.current.finishTx6Edit())
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).toHaveBeenCalledTimes(1)
  })
  it('the box left without an edit hands nothing over', async () => {
    const { h } = mount(calling())
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).not.toHaveBeenCalled()
    expect(api.setCqType).not.toHaveBeenCalled()
  })
  it('a station that had already left calling CQ (a caller answered) still gets the word for the CQ after it', async () => {
    engineTakes(null, { qso: { cqRunning: true, state: 'AwaitReport' } })
    const { h } = mount(calling())
    act(() => h.result.current.handleTx6('TNX QSO 73'))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).toHaveBeenCalledWith('TNX QSO 73')
    expect(api.setCqType).toHaveBeenCalledWith('QSO')
  })
  // With a doubled, trailing or leading space the word is WSJT-X's `split(' ')` field (none, none, the old one), on both
  // sides, while the engine still calls CQ. Telling it the word again would re-queue a generated CQ over the text just
  // handed over.
  it('a doubled space: the text handed over is not replaced by a generated CQ', async () => {
    engineTakes(null)
    const { h } = mount(calling())
    act(() => h.result.current.handleTx6('TNX  QSO 73'))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).toHaveBeenCalledWith('TNX  QSO 73')
    expect(api.setCqType).not.toHaveBeenCalled()
  })
  it('a trailing space: the text handed over is not replaced by a generated CQ', async () => {
    engineTakes(null)
    const { h } = mount(calling({ cqType: 'DX' } as Partial<AppSnapshot>))
    act(() => h.result.current.handleTx6('QRT '))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).toHaveBeenCalledWith('QRT ')
    expect(api.setCqType).not.toHaveBeenCalled()
  })
  it('a leading space: the text handed over is not replaced by a generated CQ', async () => {
    engineTakes('DX')
    const { h } = mount(calling({ cqType: 'DX' } as Partial<AppSnapshot>))
    act(() => h.result.current.handleTx6(' TNX QSO 73'))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).toHaveBeenCalledWith(' TNX QSO 73')
    expect(api.setCqType).not.toHaveBeenCalled()
  })
  // The engine's answer is applied as the app applies it (onSnap). Its word is WSJT-X's, read the way the box reads it, so
  // the box's follow of an engine word never mistakes the answer for a word changed elsewhere and writes a generated CQ over
  // the text going out.
  const answered = async (typed: string, before: string | null, engineWord: string | null) => {
    engineTakes(engineWord)
    const { h, rerender } = mount(calling({ cqType: before } as Partial<AppSnapshot>))
    act(() => h.result.current.handleTx6(typed))
    await act(async () => h.result.current.finishTx6Edit())
    act(() => rerender(calling({ cqType: engineWord } as Partial<AppSnapshot>)))
    return h
  }
  it.each([
    ['TNX QSO 73', null, 'QSO'],
    ['TNX  QSO 73', null, null],
    [' TNX QSO 73', 'DX', 'DX'],
    ['QRT ', 'DX', null],
  ])('%j: the box still holds the typed text once the engine answers', async (typed, before, engineWord) => {
    const h = await answered(typed, before, engineWord)
    expect(api.setCqType).not.toHaveBeenCalled()
    expect(h.result.current.tx6).toBe(typed)
  })
  it('in a contact the edit is the word only, as before (the box is not the over)', async () => {
    const { h } = mount(snapOf({ qso: { cqRunning: true, state: 'AwaitReport' } } as unknown as Partial<AppSnapshot>))
    act(() => h.result.current.handleTx6('TNX QSO 73'))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).not.toHaveBeenCalled()
    expect(api.setCqType).toHaveBeenCalledWith('QSO')
  })
  it('a contest WSJT-X has no activity for, calling CQ, keys the row as typed too', async () => {
    engineTakes('QSO', { contestCqTyped: true, fieldDay: { running: true, state: 'CallingCq' } })
    const { h } = mount(snapOf({ contestCqTyped: true, fieldDay: { running: true, state: 'CallingCq' } } as unknown as Partial<AppSnapshot>))
    act(() => h.result.current.handleTx6('TNX QSO 73'))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).toHaveBeenCalledWith('TNX QSO 73')
  })
  it('a contest WSJT-X has an activity for is unchanged: its CQ is the activity’s', async () => {
    const { h } = mount(
      snapOf({ contestCq: 'CQ FD W8NET EN91', fieldDay: { running: true, state: 'CallingCq' } } as unknown as Partial<AppSnapshot>),
    )
    act(() => h.result.current.handleTx6('TNX QSO 73'))
    await act(async () => h.result.current.finishTx6Edit())
    expect(api.rewriteCq).not.toHaveBeenCalled()
  })
})
