// @vitest-environment jsdom
//
// THE TRIAL'S BAND-CHANGE RECORD FROM THE MAP. A double-click on the torn-off map works the station
// through the window's own work path and fires `osnBandClick` once, naming the map and the layer the
// station is on: a park or summit's activation, or a spot. The map itself is stubbed to the one prop
// under test, `onWorkSpot`, called as MapView calls it (the DetachedPanel.operatemap.test.tsx pattern).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import { DetachedPanel } from './DetachedPanel'
import { osnBandClick, subscribeSnapshot, workSpot } from './api'
import type { AppSnapshot } from './types'

type Target = {
  call: string
  band: string
  mode: string | null
  freqMhz: number | null
  program?: string
  reference?: string
}

vi.mock('./components/MapView', () => ({
  MapView: (props: { onWorkSpot?: (t: Target) => void }) => (
    <div>
      <button
        type="button"
        onClick={() => props.onWorkSpot?.({ call: 'JA1XYZ', band: '20m', mode: 'FT8', freqMhz: 14.074 })}
      >
        spot
      </button>
      <button
        type="button"
        onClick={() =>
          props.onWorkSpot?.({
            call: 'W1ABC',
            band: '20m',
            mode: 'SSB',
            freqMhz: 14.25,
            program: 'POTA',
            reference: 'US-0001',
          })
        }
      >
        park
      </button>
    </div>
  ),
}))

const SNAP = {
  mygrid: 'EM12',
  stations: [],
  link: { tier: 'FT8' },
  radio: {},
} as unknown as AppSnapshot

vi.mock('./api', () => ({
  subscribeSnapshot: vi.fn(() => () => {}),
  selectPeer: vi.fn(() => Promise.resolve(null)),
  getBandPlan: vi.fn(() => Promise.resolve([])),
  getPropagation: vi.fn(() => Promise.resolve(null)),
  getNeedAlerts: vi.fn(() => Promise.resolve([])),
  getSettings: vi.fn(() => Promise.resolve(null)),
  setHuntTarget: vi.fn(() => Promise.resolve(null)),
  workSpot: vi.fn(() => Promise.resolve(null)),
  osnBandClick: vi.fn(),
}))

const mockedSubscribe = vi.mocked(subscribeSnapshot)

afterEach(() => {
  cleanup()
  mockedSubscribe.mockImplementation(() => () => {})
  vi.mocked(osnBandClick).mockClear()
  vi.mocked(workSpot).mockClear()
})

async function map(): Promise<void> {
  mockedSubscribe.mockImplementation((cb: (s: AppSnapshot) => void) => {
    cb(SNAP)
    return () => {}
  })
  render(<DetachedPanel panel="operatemap" />)
  await act(async () => {
    await Promise.resolve()
  })
}

describe('a Work from the map is the trial’s band-change record', () => {
  it('a spot names the map and the spot layer, in the mode it was heard in', async () => {
    await map()
    await act(async () => {
      fireEvent.click(screen.getByText('spot'))
    })
    expect(osnBandClick).toHaveBeenCalledTimes(1)
    expect(osnBandClick).toHaveBeenCalledWith('JA1XYZ', '20m', 'FT8', 'map', 'mapSpot')
    expect(workSpot).toHaveBeenCalled()
  })

  it('a park names the map and the activation', async () => {
    await map()
    await act(async () => {
      fireEvent.click(screen.getByText('park'))
    })
    expect(osnBandClick).toHaveBeenCalledTimes(1)
    expect(osnBandClick).toHaveBeenCalledWith('W1ABC', '20m', 'SSB', 'map', 'activation')
  })

  // CONTROL — mounting the map reports nothing: only a Work does.
  it('a map on screen with nothing worked reports nothing', async () => {
    await map()
    expect(osnBandClick).not.toHaveBeenCalled()
  })
})
