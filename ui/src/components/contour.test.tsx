// @vitest-environment jsdom
//
// THE CONTOUR ON THE PHONE SCREEN (#696), on the real cockpit.
//
// `Station` plays the station: `setContour`, `setContourFreq` and `setContourLevel` answer as the engine's requests do —
// each number held to the range the radio declared, shown at once — and a test then reports what the radio read back.
// A radio that declared no contour (`contour` absent) gets no control at all, and a number the radio declared no range
// for is not offered.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { PhoneCockpit } from './PhoneCockpit'
import { setContour, setContourFreq, setContourLevel } from '../api'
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

const onOff = vi.mocked(setContour)
const freq = vi.mocked(setContourFreq)
const level = vi.mocked(setContourLevel)
/** The FTDX10's contour, as Hamlib declares it (`rigctl -m 1042 -u`): 10..3200 Hz and −40..+20 dB, in steps of 1. */
const FTDX10 = {
  on: false, freqHz: 1000, levelDb: -15,
  freqRange: { min: 10, max: 3200, step: 1 }, levelRange: { min: -40, max: 20, step: 1 },
}

function snapOf(radio: Record<string, unknown>): AppSnapshot {
  return {
    mycall: 'KD9TAW', hunt: null, activeRadioId: 'a',
    radio: {
      dialMhz: 14.25, band: '20m', catOk: true, sideband: 'USB', sidebandOverride: null,
      rigMode: 'USB', transmitting: false, txEnabled: true, txAllowed: true, qsoRecording: false,
      rfPower: null, micGain: null, nrLevel: 0.3, agc: 'fast', nb: true, nr: true, notch: true, manualNotch: true,
      notchFreqHz: 1500, comp: null, vox: null, filterWidthHz: 2400, splitTxMhz: null,
      smeterDb: null, rxLevel: 0, phoneSegLo: null, phoneSegHi: null, operatingMode: 'phone',
      contour: FTDX10,
      ...radio,
    },
    aiCw: { enabled: true, status: 'ready' },
  } as unknown as AppSnapshot
}

let report: (contour: Record<string, unknown>) => void = () => {}
let now: AppSnapshot

function Station({ radio }: { radio: Record<string, unknown> }) {
  const [snap, setSnap] = useState(() => snapOf(radio))
  now = snap
  report = (c) => {
    now = { ...now, radio: { ...now.radio, contour: { ...now.radio.contour!, ...c } } } as AppSnapshot
    setSnap(now)
  }
  return (
    <PhoneCockpit snap={snap} theme="dark" onSnap={setSnap} onConsumeWork={() => {}} pendingWork={null}
      fieldDay={undefined} wheelSensitivity={1} spots={[]} onWorkSpot={() => {}} />
  )
}

async function station(radio: Record<string, unknown> = {}) {
  const answer = (part: Record<string, unknown>) => {
    now = { ...now, radio: { ...now.radio, contour: { ...now.radio.contour!, ...part } } } as AppSnapshot
    return now
  }
  const hold = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, v))
  onOff.mockImplementation(async (on: boolean) => answer({ on }))
  freq.mockImplementation(async (hz: number) => answer({ freqHz: hold(hz, now.radio.contour!.freqRange!) }))
  level.mockImplementation(async (db: number) => answer({ levelDb: hold(db, now.radio.contour!.levelRange!) }))
  render(<Station radio={radio} />)
  await act(async () => {})
}

const row = () => document.querySelector('[data-chain="CONTOUR"]')
const toggle = () => screen.getByRole('button', { name: 'CONTOUR' }) as HTMLButtonElement
const freqDown = () => screen.getByRole('button', { name: 'Move the contour down' }) as HTMLButtonElement
const freqUp = () => screen.getByRole('button', { name: 'Move the contour up' }) as HTMLButtonElement
const freqNumber = () => screen.getByRole('button', { name: /^Contour frequency / }) as HTMLButtonElement
const freqBox = () => screen.getByRole('textbox', { name: 'Contour frequency in hertz' }) as HTMLInputElement
const levelDown = () => screen.getByRole('button', { name: 'Lower the contour level' }) as HTMLButtonElement
const levelUp = () => screen.getByRole('button', { name: 'Raise the contour level' }) as HTMLButtonElement
const levelNumber = () => screen.getByRole('button', { name: /^Contour level / }) as HTMLButtonElement
const levelBox = () => screen.getByRole('textbox', { name: 'Contour level in decibels' }) as HTMLInputElement
const type = (el: HTMLInputElement, v: string) => fireEvent.change(el, { target: { value: v } })
const key = (el: HTMLElement, k: string) => fireEvent.keyDown(el, { key: k, code: k })
const sent = () => ({
  on: onOff.mock.calls.map(([v]) => v),
  freq: freq.mock.calls.map(([v]) => v),
  level: level.mock.calls.map(([v]) => v),
})

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver
  onOff.mockClear()
  freq.mockClear()
  level.mockClear()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('a radio that declared a contour', () => {
  it('draws the radio’s own contour in Filter/DSP, after the notch', async () => {
    await station()
    expect(row(), 'no CONTOUR row').not.toBeNull()
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    expect(freqNumber().textContent).toBe('1000 Hz')
    expect(levelNumber().textContent).toBe('−15 dB')
    const rx = [...document.querySelectorAll('[data-pane="receiver"] [data-chain]')].map((r) => r.getAttribute('data-chain'))
    expect(rx.indexOf('CONTOUR'), rx.join(' ')).toBe(rx.indexOf('NOTCHF') + 1)
  })

  it('the switch sends the opposite of what the radio reports', async () => {
    await station()
    await act(async () => fireEvent.click(toggle()))
    expect(sent().on).toEqual([true])
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    await act(async () => fireEvent.click(toggle()))
    expect(sent().on).toEqual([true, false])
  })

  it('− and + step from what the radio reports: 10 Hz for the frequency, the radio’s own step for the level', async () => {
    await station()
    await act(async () => fireEvent.click(freqDown()))
    await act(async () => fireEvent.click(freqUp()))
    await act(async () => fireEvent.click(freqUp()))
    expect(sent().freq).toEqual([990, 1000, 1010])
    await act(async () => fireEvent.click(levelDown()))
    await act(async () => fireEvent.click(levelUp()))
    await act(async () => fireEvent.click(levelUp()))
    expect(sent().level).toEqual([-16, -15, -14])
    expect(levelNumber().textContent).toBe('−14 dB')
  })

  it('typed, sent once on Enter and never while typing, held to the radio’s range', async () => {
    await station()
    fireEvent.click(freqNumber())
    type(freqBox(), '8')
    type(freqBox(), '80')
    type(freqBox(), '800')
    expect(sent().freq, 'sent while typing').toEqual([])
    key(freqBox(), 'Enter')
    await act(async () => {})
    expect(sent().freq).toEqual([800])
    fireEvent.click(freqNumber())
    type(freqBox(), '9000')
    key(freqBox(), 'Enter')
    await act(async () => {})
    expect(sent().freq).toEqual([800, 3200])
    // The level is signed: a minus sign for a dip, as the screen draws it or as typed.
    fireEvent.click(levelNumber())
    type(levelBox(), '−20')
    key(levelBox(), 'Enter')
    fireEvent.click(levelNumber())
    type(levelBox(), '-99')
    key(levelBox(), 'Enter')
    await act(async () => {})
    expect(sent().level).toEqual([-20, -40])
  })

  it('the radio’s own answer replaces the number asked for', async () => {
    await station()
    await act(async () => fireEvent.click(freqUp()))
    act(() => report({ freqHz: 1020, on: true }))
    expect(freqNumber().textContent).toBe('1020 Hz')
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
  })

  it('− and + wait for a reading: nothing is stepped from a number the radio has not given', async () => {
    await station({ contour: { ...FTDX10, on: null, freqHz: null, levelDb: null } })
    expect(freqDown().disabled && freqUp().disabled && levelDown().disabled && levelUp().disabled).toBe(true)
    expect(freqNumber().textContent).toBe('—')
    expect(toggle().getAttribute('aria-pressed'), 'unknown announced as off').toBeNull()
  })

  it('dead, and sends nothing, with CAT down', async () => {
    await station({ catOk: false })
    await act(async () => fireEvent.click(toggle()))
    expect(freqDown().disabled && freqUp().disabled && freqNumber().disabled && levelNumber().disabled).toBe(true)
    expect(sent()).toEqual({ on: [], freq: [], level: [] })
  })

  it('dead, and sends nothing, while the radio is in a DATA mode, and says why, as the IF shift does', async () => {
    const all = () => [toggle(), freqDown(), freqUp(), freqNumber(), levelDown(), levelUp(), levelNumber()]
    await station({ rigMode: 'PKTUSB' })
    await act(async () => fireEvent.click(toggle()))
    expect(toggle().getAttribute('aria-disabled')).toBe('true')
    expect(all().slice(1).every((el) => el.disabled), 'a step or a number still live in DATA').toBe(true)
    for (const el of all()) expect(el.title, el.outerHTML).toMatch(/^No contour here: the radio is in DATA/)
    expect(sent()).toEqual({ on: [], freq: [], level: [] })
    cleanup()
    // CONTROL: out of DATA, none of them says so.
    await station()
    for (const el of all()) expect(el.title, el.outerHTML).not.toMatch(/DATA/)
  })

  it('a number the radio declared no range for is not offered', async () => {
    await station({ contour: { ...FTDX10, freqRange: null, levelRange: null, freqHz: null, levelDb: null } })
    expect(row()).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Move the contour down' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lower the contour level' })).toBeNull()
    await act(async () => fireEvent.click(toggle()))
    expect(sent()).toEqual({ on: [true], freq: [], level: [] })
  })
})

describe('a radio that declared no contour', () => {
  it('shows no control, names CONTOUR among what the radio does not have, and sends nothing', async () => {
    await station({ contour: null })
    expect(row()).toBeNull()
    expect(screen.queryByRole('button', { name: 'CONTOUR' })).toBeNull()
    expect(document.querySelector('.ph-chain-absent')?.textContent).toContain('CONTOUR')
    expect(sent()).toEqual({ on: [], freq: [], level: [] })
  })
})
