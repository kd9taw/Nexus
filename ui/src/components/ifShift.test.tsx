// @vitest-environment jsdom
//
// THE IF SHIFT ON THE PHONE SCREEN (#674, #659), on the real cockpit.
//
// `Station` plays the station: `setIfShift` answers as `Engine::request_if_shift` does — the shift held to the range
// the radio declared, shown at once — and a test then reports what the radio read back. A radio that declared no
// shift (`ifShiftRange` absent) gets no control at all.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { PhoneCockpit } from './PhoneCockpit'
import { setIfShift } from '../api'
import type { AppSnapshot } from '../types'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    getSettings: vi.fn(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 } })),
    getBandPlan: vi.fn(async () => []),
    getLicensedBandPlan: vi.fn(async () => []),
    askLog: vi.fn(() => new Promise(() => {})),
    searchParks: vi.fn(async () => []),
    readRotator: vi.fn(async () => null),
    getSatTrackStatus: vi.fn(async () => null),
    getSatTransponder: vi.fn(async () => null),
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
vi.mock('./PhoneScope', () => ({ PhoneScope: () => null }))

const shift = vi.mocked(setIfShift)
const FTDX10 = { minHz: -1200, maxHz: 1200, stepHz: 20 }

function snapOf(radio: Record<string, unknown>): AppSnapshot {
  return {
    mycall: 'KD9TAW', hunt: null, activeRadioId: 'a',
    radio: {
      dialMhz: 14.25, band: '20m', catOk: true, sideband: 'USB', sidebandOverride: null,
      rigMode: 'USB', transmitting: false, txEnabled: true, txAllowed: true, qsoRecording: false,
      rfPower: null, micGain: null, nrLevel: 0.3, agc: 'fast', nb: true, nr: true, notch: true, manualNotch: true,
      notchFreqHz: 1500, comp: null, vox: null, filterWidthHz: 2400, splitTxMhz: null,
      smeterDb: null, rxLevel: 0, phoneSegLo: null, phoneSegHi: null, operatingMode: 'phone',
      ifShiftHz: 0, ifShiftRange: FTDX10,
      ...radio,
    },
    aiCw: { enabled: true, status: 'ready' },
  } as unknown as AppSnapshot
}

let report: (radio: Record<string, unknown>) => void = () => {}
let now: AppSnapshot

function Station({ radio }: { radio: Record<string, unknown> }) {
  const [snap, setSnap] = useState(() => snapOf(radio))
  now = snap
  report = (r) => {
    now = { ...now, radio: { ...now.radio, ...r } } as AppSnapshot
    setSnap(now)
  }
  return (
    <PhoneCockpit snap={snap} theme="dark" onSnap={setSnap} onConsumeWork={() => {}} pendingWork={null}
      fieldDay={undefined} wheelSensitivity={1} spots={[]} onWorkSpot={() => {}} />
  )
}

async function station(radio: Record<string, unknown> = {}) {
  shift.mockImplementation(async (hz: number) => {
    const r = now.radio.ifShiftRange!
    now = { ...now, radio: { ...now.radio, ifShiftHz: Math.min(r.maxHz, Math.max(r.minHz, hz)) } } as AppSnapshot
    return now
  })
  render(<Station radio={radio} />)
  await act(async () => {})
}

const row = () => document.querySelector('[data-chain="SHIFT"]')
const down = () => screen.getByRole('button', { name: 'Shift the passband down' }) as HTMLButtonElement
const up = () => screen.getByRole('button', { name: 'Shift the passband up' }) as HTMLButtonElement
const number = () => screen.getByRole('button', { name: /^IF shift / }) as HTMLButtonElement
const box = () => screen.getByRole('textbox', { name: 'IF shift in hertz' }) as HTMLInputElement
const type = (el: HTMLInputElement, v: string) => fireEvent.change(el, { target: { value: v } })
const key = (el: HTMLElement, k: string) => fireEvent.keyDown(el, { key: k, code: k })
const asks = () => shift.mock.calls.map(([hz]) => hz)

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver
  shift.mockClear()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('a radio that declared a shift', () => {
  it('− and + step by the radio’s own step, from what the radio reports', async () => {
    await station({ ifShiftHz: 100 })
    expect(row(), 'no SHIFT row').not.toBeNull()
    await act(async () => fireEvent.click(down()))
    expect(asks()).toEqual([80])
    await act(async () => fireEvent.click(up()))
    await act(async () => fireEvent.click(up()))
    expect(asks()).toEqual([80, 100, 120])
    expect(number().textContent).toBe('+120 Hz')
  })

  it('typed in hertz, minus for down, sent once on Enter and never while typing', async () => {
    await station()
    fireEvent.click(number())
    type(box(), '-2')
    type(box(), '-25')
    type(box(), '-250')
    expect(asks(), 'sent while typing').toEqual([])
    key(box(), 'Enter')
    await act(async () => {})
    expect(asks()).toEqual([-250])
    expect(number().textContent).toBe('−250 Hz')
    // The minus sign as the screen draws it, and 0 to centre it.
    fireEvent.click(number())
    type(box(), '−300')
    key(box(), 'Enter')
    fireEvent.click(number())
    type(box(), '0')
    key(box(), 'Enter')
    await act(async () => {})
    expect(asks()).toEqual([-250, -300, 0])
  })

  it('Esc sends nothing; Tab sends', async () => {
    await station()
    fireEvent.click(number())
    type(box(), '400')
    key(box(), 'Escape')
    await act(async () => {})
    expect(asks()).toEqual([])
    fireEvent.click(number())
    type(box(), '400')
    act(() => {
      key(box(), 'Tab')
      fireEvent.blur(box())
    })
    await act(async () => {})
    expect(asks()).toEqual([400])
  })

  it('a typed shift past the radio’s range is held to it, and the screen shows what the radio reports', async () => {
    await station()
    fireEvent.click(number())
    type(box(), '5000')
    key(box(), 'Enter')
    await act(async () => {})
    expect(asks()).toEqual([1200])
    await act(async () => fireEvent.click(up()))
    expect(asks(), 'past the top: + still asks no more than the top').toEqual([1200, 1200])
    // The radio's own answer replaces the number asked for.
    act(() => report({ ifShiftHz: 1180 }))
    expect(number().textContent).toBe('+1180 Hz')
  })

  it('dead, and sends nothing, while the radio is in a DATA mode, on FM and with CAT down', async () => {
    for (const radio of [{ rigMode: 'PKTUSB' }, { sideband: 'FM', sidebandOverride: 'FM', rigMode: 'FM' }, { catOk: false }]) {
      await station(radio)
      expect(down().disabled && up().disabled && number().disabled, JSON.stringify(radio)).toBe(true)
      cleanup()
    }
    expect(asks()).toEqual([])
  })

  it('in a DATA mode, its − and + and number say why, as BW’s do', async () => {
    await station({ rigMode: 'PKTUSB' })
    for (const el of [down(), up(), number()]) expect(el.title, el.outerHTML).toMatch(/^No shift here: the radio is in DATA/)
    cleanup()
    await station()
    for (const el of [down(), up(), number()]) expect(el.title, el.outerHTML).not.toMatch(/DATA/)
  })
})

describe('a radio that declared no shift', () => {
  it('shows no control, names SHIFT among what the radio does not have, and sends nothing', async () => {
    await station({ ifShiftRange: null, ifShiftHz: null })
    expect(row()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Shift the passband down' })).toBeNull()
    expect(document.querySelector('.ph-chain-absent')?.textContent).toContain('IF SHIFT')
    expect(asks()).toEqual([])
  })
})
