// @vitest-environment jsdom
//
// − / + BESIDE THE POWER SLIDER ON THE RTTY, PSK AND JS8 SCREENS (#626, after FT's Drive). Each press moves the
// percentage ON SCREEN by exactly one, clamped to 0–100 %, through the slider's own handler: RTTY's and PSK's reach the
// radio's RF output (`set_rf_power`), JS8's the audio drive (`set_tx_level`), as their sliders do. The buttons wait,
// disabled, until the station has reported the level they would move. Phone and SSTV keep the slider alone.
//
// Each screen is RENDERED as App draws it (in its board frame), and the buttons are found by their accessible names.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react'
import * as api from '../api'
import { RttyCockpit } from './RttyCockpit'
import { PskCockpit } from './PskCockpit'
import { Js8Cockpit } from './Js8Cockpit'
import { SstvView } from './SstvView'
import { PhoneCockpit } from './PhoneCockpit'
import { ShellSlotHost } from '../shell/shellSlots'
import type { PanelLayoutApi } from '../features/panelState'
import type { AppSnapshot, Js8State, PskState, RadioStatus, RttyState, SstvState } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const rttyState = {
  armed: true, afcHz: 0, afcLocked: false, text: '', charConf: [], baud: 45.45, shiftHz: 170, markHz: 2125,
  spaceHz: 2295, sending: false, latched: false, backend: 'afsk', keyerError: null, auto: false, seqState: 'idle',
  peer: null, peerExchange: [], heardCq: null,
} as unknown as RttyState
const pskState = { armed: true, afcHz: 0, signal: false, centerHz: 1000, text: '', charConf: [], sending: false, latched: false, keyerError: null } as unknown as PskState
const js8State = {
  speed: 'normal', rxSpeeds: 15, txEnabled: true, sending: false, hbOn: false, hbNextAtMs: null, hbIntervalMin: 0,
  cqOn: false, cqNextAtMs: null, cqIntervalMin: 0, autoreply: true, relay: true, hbAck: false,
  armed: { autoreply: false, relay: false, hbAck: false, hb: false, cq: false }, idleMinutes: 0, idleLimitMin: 60,
  idleTripped: false, activity: [], stations: [], inbox: [], queue: [], pendingReply: null, lastError: null,
} as unknown as Js8State
const sstvState = {
  armed: false, mode: null, linesDone: 0, linesTotal: 0, previewRgbBase64: null, previewWidth: 0, previewHeight: 0,
  hedrShiftHz: 0, gallery: [],
  health: { armed: false, audioPeak: 0, lastAudioUnix: null, drains: 0, visSeen: 0, lastVisUnix: null, unknownVis: 0, lastUnknownVisCode: null, lastUnknownVisUnix: null, images: 0, lastImageUnix: null },
  sending: false, txMode: null, txProgress: 0, txElapsedSecs: 0, txTotalSecs: 0,
} as unknown as SstvState

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    appVersion: vi.fn(async () => '0.0.0'),
    getVoiceMessages: vi.fn(async () => []),
    getSettings: vi.fn(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 } })),
    selectPeer: vi.fn(async () => null),
    readRotator: vi.fn(async () => null),
    getDeclination: vi.fn(async () => 0),
    getSatTrackStatus: vi.fn(async () => null),
    getSatTransponder: vi.fn(async () => null),
    getLicensedBandPlan: vi.fn(async () => []),
    getSpectrumRow: vi.fn(async () => null),
    getRttyState: vi.fn(async () => rttyState),
    rttyArm: vi.fn(async () => rttyState),
    rttyAutoArm: vi.fn(async () => rttyState),
    getPskState: vi.fn(async () => pskState),
    pskArm: vi.fn(async () => pskState),
    pskAutoArm: vi.fn(async () => pskState),
    getJs8State: vi.fn(async () => js8State),
    js8Enter: vi.fn(async () => js8State),
    js8Arm: vi.fn(async () => js8State),
    getSstvState: vi.fn(async () => sstvState),
    sstvArm: vi.fn(async () => sstvState),
    sstvAutoArm: vi.fn(async () => sstvState),
  }
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./RotorStrip', () => ({ RotorStrip: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div /> }))

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

const noop = () => {}
function panels<P extends string>(): PanelLayoutApi<P> {
  return {
    layout: { v: 1, state: {}, share: {} }, stateOf: () => 'docked', setPanelState: noop, shareOf: () => 1, setShare: noop,
    setShares: noop, undo: noop, canUndo: false, undoRemoves: [], reset: noop,
  }
}
const radio = (over: Partial<RadioStatus>) =>
  ({
    dialMhz: 14.08, band: '20m', catOk: true, sideband: 'USB', transmitting: false, tuning: false, txEnabled: true, txAllowed: true,
    rigKeyed: false, txBusyReason: null, atu: true, rfPower: 0.5, txLevel: 0.5, ...over,
  }) as unknown as RadioStatus
const snapOf = (over: Partial<RadioStatus>) => ({ mycall: 'KD9TAW', mygrid: 'EN61', radio: radio(over), stations: [], recentDecodes: [], conversations: [] }) as unknown as AppSnapshot

/** The three screens that take the steps: what the slider is called, the level it reports in, and the command it reaches. */
const SCREENS = [
  { name: 'RTTY', label: 'RF power', field: 'rfPower' as const, command: () => vi.mocked(api.setRfPower), draw: (s: AppSnapshot) => <RttyCockpit snap={s} active framed panels={panels()} onSetTxEnabled={noop} /> },
  { name: 'PSK', label: 'RF power', field: 'rfPower' as const, command: () => vi.mocked(api.setRfPower), draw: (s: AppSnapshot) => <PskCockpit snap={s} active framed panels={panels()} onSetTxEnabled={noop} /> },
  { name: 'JS8', label: 'Drive', field: 'txLevel' as const, command: () => vi.mocked(api.setTxLevel), draw: (s: AppSnapshot) => <Js8Cockpit snap={s} active framed panels={panels()} onSetTxEnabled={noop} /> },
]

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function mount(el: React.ReactElement) {
  const r = render(
    <>
      <ShellSlotHost name="boardTools" className="board-tools-host" />
      {el}
    </>,
  )
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  })
  vi.clearAllMocks()
  return r
}
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve() })
// The screen draws the slider once (the strip's from md, the dock's narrow row below it); jsdom's tier picks one.
const one = (name: string) => {
  const all = screen.getAllByRole('button', { name })
  expect(all).toHaveLength(1)
  return all[0]
}

describe.each(SCREENS)('$name: − / + beside the power slider', ({ label, field, command, draw }) => {
  const down = () => one(`${label} down 1%`)
  const up = () => one(`${label} up 1%`)

  it('+ moves the percentage on screen up by exactly one, through the slider\'s own command', async () => {
    await mount(draw(snapOf({ [field]: 0.42 })))
    fireEvent.click(up())
    await settle()
    expect(command()).toHaveBeenCalledTimes(1)
    expect(command().mock.calls[0][0]).toBeCloseTo(0.43, 10)
  })

  it('− moves it down by exactly one', async () => {
    await mount(draw(snapOf({ [field]: 0.42 })))
    fireEvent.click(down())
    await settle()
    expect(command()).toHaveBeenCalledTimes(1)
    expect(command().mock.calls[0][0]).toBeCloseTo(0.41, 10)
  })

  it('stops at 100 % and at 0 %', async () => {
    await mount(draw(snapOf({ [field]: 1 })))
    fireEvent.click(up())
    await settle()
    expect(command()).not.toHaveBeenCalled()
    cleanup()
    await mount(draw(snapOf({ [field]: 0 })))
    fireEvent.click(down())
    await settle()
    expect(command()).not.toHaveBeenCalled()
  })

  it('are buttons in the tab order with a tooltip, outside the slider\'s label', async () => {
    await mount(draw(snapOf({ [field]: 0.5 })))
    for (const b of [down(), up()]) {
      expect(b.getAttribute('type')).toBe('button')
      expect(b.tabIndex).toBe(0)
      expect(b.hasAttribute('disabled')).toBe(false)
      expect(b.getAttribute('title')).toBe(b.getAttribute('aria-label'))
      expect(b.closest('label')).toBeNull()
    }
    expect(screen.getAllByRole('slider', { name: label })).toHaveLength(1)
  })

  it('wait, disabled, until the station reports the level', async () => {
    await mount(draw(snapOf({ [field]: null })))
    expect(down().hasAttribute('disabled')).toBe(true)
    expect(up().hasAttribute('disabled')).toBe(true)
    fireEvent.click(up())
    await settle()
    expect(command()).not.toHaveBeenCalled()
  })
})

describe('Phone and SSTV keep the slider alone', () => {
  it.each([
    ['Phone', () => <PhoneCockpit snap={snapOf({})} theme="dark" onWorkSpot={noop} spots={[]} panels={panels()} />],
    ['SSTV', () => <SstvView snap={snapOf({})} panels={panels()} onSetTxEnabled={noop} />],
  ] as const)('%s', async (_n, draw) => {
    await mount(draw())
    // CONTROL: the slider is drawn, so the absence below is the screen's answer.
    expect(document.querySelector('.cockpit-pwr input[type="range"]')).not.toBeNull()
    expect(document.querySelector('.cockpit-pwr-steps')).toBeNull()
  })
})
