// @vitest-environment jsdom
//
// ONE PRESS IS ONE COMMAND, FOR A MOVE AND FOR A STOP. The station takes the moment of a press when its
// command arrives, and a STOP ends what was asked for before it. Every hand move used to be two commands,
// the tracker's stop and then the point, with a wait for the rotator between them: a STOP pressed in that
// wait (another window, a second computer, Stop TX on Nexus Remote) was followed by the point.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react'
import { RotorPane } from './RotorPane'
import { RotorStrip } from '../RotorStrip'
import { rotorPointAt } from '../rotorPointAt'
import { pushToast } from '../../toast'
import { t } from '../../i18n'
import type { MoonStatus, RotatorState, SatTrackStatus } from '../../types'

vi.setConfig({ testTimeout: 15_000 })

const G5500: RotatorState = { azDeg: 123, reading: 'position', elDeg: 45, elRange: [0, 180] }
const api = vi.hoisted(() => ({
  readRotator: vi.fn(async () => 123),
  readRotatorState: vi.fn(),
  getMoonStatus: vi.fn(),
  startMoonTrack: vi.fn(),
  pointRotator: vi.fn(async (..._a: number[]) => {}),
  pointRotatorElevation: vi.fn(async (..._a: number[]) => {}),
  pointRotatorAtCall: vi.fn(async (..._a: unknown[]) => null),
  rotatorBearingToCall: vi.fn(async () => Promise.reject(new Error('unset'))),
  stopRotator: vi.fn(async () => {}),
  getDeclination: vi.fn(async () => null),
  getSettings: vi.fn(async () => ({ rotatorModel: 603, rotatorHost: '' })),
  getSatTrackStatus: vi.fn(),
  getSatTransponder: vi.fn(async () => null),
  setSatTransponder: vi.fn(async () => {}),
  stopSatTrack: vi.fn(),
}))
vi.mock('../../api', () => api)
vi.mock('../../toast', () => ({ pushToast: vi.fn() }))

const FOLLOWING = {
  azDeg: 100,
  elDeg: 30,
  window: null,
  track: { state: 'following', elevation: true, azDeg: 100, elDeg: 30 },
} as unknown as MoonStatus

/** The moves still waiting for the station, oldest first. */
let waiting: { ok: () => void; fail: (e: Error) => void }[] = []
const wait = () => new Promise<never>((ok, fail) => waiting.push({ ok: ok as () => void, fail }))

beforeEach(() => {
  vi.clearAllMocks()
  waiting = []
  api.readRotator.mockImplementation(async () => 123)
  api.readRotatorState.mockImplementation(async () => G5500)
  api.getMoonStatus.mockImplementation(async () => null)
  api.getSatTrackStatus.mockImplementation(async () => null)
  api.stopSatTrack.mockImplementation(async () => {})
  for (const move of [api.pointRotator, api.pointRotatorElevation, api.pointRotatorAtCall])
    move.mockImplementation(wait)
})
afterEach(cleanup)

const type = (name: RegExp | string, value: string) => {
  const box = screen.getByRole('spinbutton', { name })
  fireEvent.change(box, { target: { value } })
  fireEvent.keyDown(box, { key: 'Enter' })
}
const pane = async () => {
  render(<RotorPane />)
  await waitFor(() => expect(screen.queryByText('123°T')).not.toBeNull())
}
const slew = (deg: string) => type(/azimuth to slew to/i, deg)
const elevate = (deg: string) => type(t('rotor.pane.el.entry.aria', { min: 0, max: 180 }), deg)
const stop = () => fireEvent.click(screen.getByTitle(t('rotor.pane.stop.title')))
/** Everything this window sent the rotator's way, in order. */
const sent = () =>
  Object.entries({
    stopSatTrack: api.stopSatTrack,
    stopRotator: api.stopRotator,
    pointRotator: api.pointRotator,
    pointRotatorElevation: api.pointRotatorElevation,
    pointRotatorAtCall: api.pointRotatorAtCall,
  })
    .flatMap(([name, f]) => f.mock.calls.map((args: unknown[], i: number) => ({ at: f.mock.invocationCallOrder[i], call: [name, ...args] })))
    .sort((a, b) => a.at - b.at)
    .map((s) => s.call)
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)))
const STOPPED = 'the rotator was stopped, so this move was given up'

describe('one press is one command', () => {
  it('a bearing, an elevation and a point at a call go at the press, with nothing before them', async () => {
    await pane()
    slew('200')
    expect(sent()).toEqual([['pointRotator', 200]])
    elevate('60')
    expect(sent()[1]).toEqual(['pointRotatorElevation', 60, 200])
    rotorPointAt()('EC1DD', true)
    expect(sent()[2]).toEqual(['pointRotatorAtCall', 'EC1DD', true])
    await settle()
    expect(sent()).toHaveLength(3)
  })

  it('■ STOP is one command, in the pane and on the strip', async () => {
    await pane()
    stop()
    await settle()
    expect(sent()).toEqual([['stopRotator']])
    cleanup()
    vi.clearAllMocks()
    render(<RotorStrip />)
    fireEvent.click(await screen.findByTitle(t('rotor.strip.stop.title')))
    await settle()
    expect(sent()).toEqual([['stopRotator']])
  })

  it('so is the chip that stops a track, and Stop following', async () => {
    api.getSatTrackStatus.mockImplementation(
      async () => ({ name: 'ISS', state: 'tracking', mode: 'rotor+doppler', dopplerDownlink: true }) as unknown as SatTrackStatus,
    )
    // The chip stands in for the readout while the rotator reports no position.
    api.readRotator.mockImplementation(() => Promise.reject(new Error('no position')))
    render(<RotorStrip />)
    fireEvent.click(await screen.findByLabelText(t('rotor.strip.trackStop.aria')))
    expect(sent()).toEqual([['stopSatTrack']])
    cleanup()
    vi.clearAllMocks()
    api.getSatTrackStatus.mockImplementation(async () => null)
    api.getMoonStatus.mockImplementation(async () => FOLLOWING)
    api.readRotator.mockImplementation(async () => 123)
    await pane()
    fireEvent.click(await screen.findByRole('button', { name: t('rotor.pane.moon.stop') }))
    expect(sent()).toEqual([['stopSatTrack']])
  })
})

describe('what the operator is told of a move the station gave up', () => {
  it('nothing, where they pressed the STOP or a newer move themselves', async () => {
    await pane()
    for (const last of [stop, () => slew('90')]) {
      slew('200')
      last()
      await act(async () => waiting.splice(0)[0].fail(new Error(STOPPED)))
      await settle()
      expect(pushToast).not.toHaveBeenCalled()
    }
  })

  it('that it was stopped, where the STOP came from somewhere else', async () => {
    await pane()
    slew('200')
    await act(async () => waiting.splice(0)[0].fail(new Error(STOPPED)))
    await settle()
    expect(pushToast).toHaveBeenCalledWith(t('rotor.pane.slew.failed', { error: STOPPED }), 'error')
  })
})
