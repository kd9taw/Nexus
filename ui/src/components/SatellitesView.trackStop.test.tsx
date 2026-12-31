// @vitest-environment jsdom
//
// THE SATELLITES' OWN ■ STOP SAYS WHEN THE ROTATOR DID NOT TAKE IT. The station ends the track either
// way, but the antenna may still be turning, and this Stop used to swallow the station's answer.
import { it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { SatellitesView } from './SatellitesView'
import { pushToast } from '../toast'
import { t } from '../i18n'
import type { SatTrackStatus } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const NOW = Math.floor(Date.now() / 1000)
const TRACK = {
  name: 'RS-44',
  state: 'tracking',
  mode: 'rotor-only',
  dopplerDownlink: false,
  dopplerUplink: false,
  uplinkOffer: 'none',
  azDeg: 141,
  elDeg: 46,
  aosUnix: NOW - 300,
  losUnix: NOW + 300,
} as unknown as SatTrackStatus

const api = vi.hoisted(() => ({
  getSatellites: vi.fn(() => Promise.resolve(null)),
  getSatSchedule: vi.fn(() => Promise.resolve([])),
  getSatPassNeeds: vi.fn(() => Promise.resolve([])),
  getSatDetail: vi.fn(() => Promise.resolve(null)),
  getSettings: vi.fn(() => Promise.resolve({ mygrid: 'EN52', rotatorModel: 603, rotatorHost: '' })),
  setSettings: vi.fn(() => Promise.resolve({})),
  getSatTransponder: vi.fn(() => Promise.resolve(null)),
  getSatTrackStatus: vi.fn((): Promise<unknown> => Promise.resolve(null)),
  stopSatTrack: vi.fn((): Promise<void> => Promise.resolve()),
}))
vi.mock('../api', () => api)
vi.mock('./MapView', () => ({ MapView: () => null }))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))
afterEach(cleanup)

it('a stop the rotator did not take is said; one it took is not', async () => {
  api.getSatTrackStatus.mockImplementation(() => Promise.resolve(TRACK))
  render(<SatellitesView />)
  const stop = () => screen.findByRole('button', { name: t('sat.track.stop') })
  fireEvent.click(await stop())
  await waitFor(() => expect(api.stopSatTrack).toHaveBeenCalledTimes(1))
  await Promise.resolve()
  expect(pushToast).not.toHaveBeenCalled()
  api.stopSatTrack.mockImplementationOnce(() => Promise.reject('the rotator did not answer'))
  // The track shows again at the next read of the station.
  fireEvent.click(await screen.findByRole('button', { name: t('sat.track.stop') }, { timeout: 8_000 }))
  await waitFor(() =>
    expect(pushToast).toHaveBeenCalledWith(t('rotor.stop.failed', { error: 'the rotator did not answer' }), 'error'),
  )
})
