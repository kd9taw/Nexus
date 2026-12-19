// @vitest-environment jsdom
//
// #611: A NEW S-METER READING DRAWS THE SCOPE'S STRIP, NOT THE WHOLE SCREEN. The Phone and CW cockpits held the
// live S-meter subscription themselves (LiveMeters `useSmeterDb`), to hand the scope one number for its toolbar strip.
// A real radio's S-meter moves about three times a second, so the whole cockpit (its board, Levels, the analog needle,
// every pane) was drawn again three more times a second on top of the snapshot's own polls; on a wide window that
// crowded out the scope's picture. The scope now reads the meter itself (`liveSmeter`).
//
// The cockpit's renders are counted by the scope stub, which every cockpit render draws again. The meter poll is
// driven by fake timers; a window where the reading moves is compared with one where it stands still, so anything
// else that polls (CW's decode) counts the same in both.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { AppSnapshot } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const meter = vi.hoisted(() => ({ smeterDb: -40 as number | null, poW: null as number | null }))
const scopes = vi.hoisted(() => ({ renders: 0, props: [] as Record<string, unknown>[] }))

vi.mock('../api', () => ({
  getMeters: vi.fn(async () => ({
    rxLevel: 0,
    smeterDb: meter.smeterDb,
    cwToneHz: null,
    tx: { swr: null, alc: null, alcZone: null, poW: meter.poW, poDerived: false, compDb: null },
  })),
  getSettings: vi.fn(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 }, rigModel: 0 })),
  getCatCwUnprovenRigModels: vi.fn(async () => []),
  setSettings: vi.fn(async () => ({})),
  sendCw: vi.fn(async () => {}),
  setCwKeyer: vi.fn(async () => null),
  setCwWpm: vi.fn(async () => {}),
  stopCw: vi.fn(async () => {}),
  cwDecode: vi.fn(async () => ({ text: '', wpm: null, sent: [], keyerError: null, candidates: [], state: 'listening', headline: '', prompt: '',
    recommended: null, workedCall: null, rst: null, name: null })),
  cwClear: vi.fn(async () => {}),
  setAiCw: vi.fn(async () => {}),
  selectPeer: vi.fn(async () => null),
  previewCw: vi.fn(async (t: string) => t),
  pointRotatorAtCall: vi.fn(async () => 0),
  setPtt: vi.fn(async () => ({})),
  setTxEnabled: vi.fn(async () => ({})),
  setRfPower: vi.fn(async () => {}),
  setMicGain: vi.fn(async () => {}),
  setNrLevel: vi.fn(async () => {}),
  setCompLevel: vi.fn(async () => {}),
  setNotchFreq: vi.fn(async () => {}),
  setAgc: vi.fn(async () => ({})),
  setScopeSpan: vi.fn(async () => ({})),
  setScopeRef: vi.fn(async () => {}),
  setFlexPanSpan: vi.fn(async () => ({})),
  setFlexPanRef: vi.fn(async () => ({})),
  startQsoRecording: vi.fn(async () => ({})),
  stopQsoRecording: vi.fn(async () => ({})),
  setTune: vi.fn(async () => ({})),
  haltTx: vi.fn(async () => ({})),
  setFrequency: vi.fn(async () => ({})),
  setSplit: vi.fn(async () => ({})),
  setRigFunc: vi.fn(async () => ({})),
  setSidebandOverride: vi.fn(async () => ({})),
  setFilterWidth: vi.fn(async () => ({})),
  openPanelWindow: vi.fn(async () => {}),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({
  PhoneScope: (p: Record<string, unknown>) => {
    scopes.renders++
    scopes.props.push(p)
    return <div data-testid="scope-stub" />
  },
}))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div data-testid="vk-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

import { PhoneCockpit } from './PhoneCockpit'
import { CwCockpit } from './CwCockpit'

function snap(rigMode: string): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    radio: {
      dialMhz: rigMode === 'CW' ? 14.05 : 14.2,
      band: '20m',
      catOk: true,
      sideband: 'USB',
      rigMode,
      transmitting: false,
      txEnabled: false,
      txAllowed: true,
      slot: 0,
      nextSlotMs: 0,
      smeterDb: null,
      rxLevel: 0,
    },
    link: {},
    qso: {},
    stations: [],
    conversations: [],
  } as unknown as AppSnapshot
}

beforeEach(() => {
  localStorage.clear()
  // Only the intervals: the meter's poll is one. Faking every timer spins CW's own timer chains under jsdom.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  scopes.renders = 0
  scopes.props.length = 0
  meter.smeterDb = -40
  meter.poW = null
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** The scope renders over ten meter polls (one second), the reading moving on every poll or standing still. */
async function rendersOver(moving: boolean): Promise<number> {
  const before = scopes.renders
  for (let i = 0; i < 10; i++) {
    if (moving) meter.smeterDb = -40 + ((i + 1) % 2) * 12 + i
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
  }
  return scopes.renders - before
}

const COCKPITS = [
  ['Phone', () => render(<PhoneCockpit snap={snap('USB')} theme="dark" />)],
  ['CW', () => render(<CwCockpit snap={snap('CW')} theme="dark" />)],
] as const

describe.each(COCKPITS)('the %s cockpit and the live S-meter (#611)', (_name, mount) => {
  it('is drawn no more often while the S-meter moves than while it stands still', async () => {
    mount()
    // Settle: the mount's reads land and the meter's first reading is adopted.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    const still = await rendersOver(false)
    const moving = await rendersOver(true)
    expect(scopes.renders).toBeGreaterThan(0)
    expect(moving).toBe(still)
  })

  it('is drawn no more often while the transmit meters move on the bus than while they stand still', async () => {
    // The TX meters ride the same bus (2026-12-17) and are read inside the meter panels, never by the cockpit.
    mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    const before = scopes.renders
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })
    }
    const still = scopes.renders - before
    const from = scopes.renders
    for (let i = 0; i < 10; i++) {
      meter.poW = 20 + i * 3
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })
    }
    expect(scopes.renders - from).toBe(still)
  })

  it('hands every scope that shows the S-meter the live reading to read itself', async () => {
    mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(scopes.props.length).toBeGreaterThan(0)
    expect(scopes.props.some((p) => p.liveSmeter === true)).toBe(true)
    expect(scopes.props.filter((p) => p.smeterDb !== undefined)).toEqual([])
  })
})
