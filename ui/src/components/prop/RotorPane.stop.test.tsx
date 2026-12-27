// @vitest-environment jsdom
//
// A MOVE ASKED FOR BEFORE A STOP NEVER GOES AFTER IT. Every hand move first stops the tracker that may be
// steering the mast, and that answer can take seconds on a busy rotator. A STOP pressed in that wait used
// to be followed by the move.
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

/** The tracker stops still waiting for the rotator, oldest first. */
let waiting: { ok: () => void; fail: (e: Error) => void }[] = []

beforeEach(() => {
  vi.clearAllMocks()
  waiting = []
  api.readRotator.mockImplementation(async () => 123)
  api.readRotatorState.mockImplementation(async () => G5500)
  api.getMoonStatus.mockImplementation(async () => null)
  api.getSatTrackStatus.mockImplementation(async () => null)
  api.stopSatTrack.mockImplementation(
    () => new Promise<void>((ok, fail) => waiting.push({ ok: () => ok(), fail })),
  )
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
const answerAll = () =>
  act(async () => {
    waiting.splice(0).forEach((w) => w.ok())
    await new Promise((r) => setTimeout(r, 20))
  })
const moves = () =>
  [api.pointRotator, api.pointRotatorElevation, api.pointRotatorAtCall].flatMap((f) => f.mock.calls)

describe('a STOP pressed while a hand move waits for the tracker to stop', () => {
  it('CONTROL: with no STOP the moves go', async () => {
    await pane()
    slew('200')
    await answerAll()
    expect(api.pointRotator).toHaveBeenCalledWith(200)
    elevate('60')
    await answerAll()
    expect(api.pointRotatorElevation.mock.calls[0][0]).toBe(60)
  })

  it('ends a bearing and an elevation', async () => {
    await pane()
    for (const move of [() => slew('200'), () => elevate('60')]) {
      move()
      stop()
      await answerAll()
      expect(moves()).toEqual([])
    }
    expect(api.stopRotator).toHaveBeenCalledTimes(2)
    expect(pushToast).not.toHaveBeenCalled()
  })

  it('ends a point at a call, from the strip as well', async () => {
    api.getSatTrackStatus.mockImplementation(
      async () => ({ name: 'ISS', state: 'tracking', mode: 'rotor+doppler', dopplerDownlink: true }) as unknown as SatTrackStatus,
    )
    // ■ on the strip, and the chip that stops the track: both stop the mast.
    const controls = [
      () => screen.findByTitle(t('rotor.strip.stop.title')),
      () => {
        // The chip stands in for the readout while the rotator reports no position.
        api.readRotator.mockImplementation(() => Promise.reject(new Error('no position')))
        return screen.findByLabelText(t('rotor.strip.trackStop.aria'))
      },
    ]
    for (const control of controls) {
      const found = control()
      render(<RotorStrip />)
      const button = await found
      rotorPointAt()('EC1DD')
      await waitFor(() => expect(waiting).toHaveLength(1))
      fireEvent.click(button)
      await answerAll()
      expect(moves()).toEqual([])
      cleanup()
    }
  })

  it('so does the end of the Moon follow', async () => {
    api.getMoonStatus.mockImplementation(async () => FOLLOWING)
    await pane()
    const end = await screen.findByRole('button', { name: t('rotor.pane.moon.stop') })
    slew('200')
    fireEvent.click(end)
    await answerAll()
    expect(moves()).toEqual([])
  })
})

describe('a newer hand move takes the older one’s place', () => {
  it('only the newer is sent, and the older is no failure', async () => {
    await pane()
    slew('200')
    slew('90')
    await act(async () => {
      waiting[0].fail(new Error('the rotator was stopped after this move was asked for'))
      waiting[1].ok()
      await new Promise((r) => setTimeout(r, 20))
    })
    expect(api.pointRotator.mock.calls).toEqual([[90]])
    expect(pushToast).not.toHaveBeenCalled()
  })
})
