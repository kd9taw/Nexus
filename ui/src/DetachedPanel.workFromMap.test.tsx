// @vitest-environment jsdom
//
// A WORK FROM THE MAP. A double-click on the torn-off map works the station through the window's own
// work path, a park's activator with the park it is at, and tells the Open Spotting Network nothing.
// The map itself is stubbed to the one prop under test, `onWorkSpot`, called as MapView calls it
// (the DetachedPanel.operatemap.test.tsx pattern).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import { DetachedPanel } from './DetachedPanel'
import * as api from './api'
import { setHuntTarget, subscribeSnapshot, workSpot } from './api'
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

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) {
    auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  }
  return {
    ...auto,
    subscribeSnapshot: vi.fn(() => () => {}),
    getBandPlan: vi.fn(async () => []),
    getNeedAlerts: vi.fn(async () => []),
  }
})

const mockedSubscribe = vi.mocked(subscribeSnapshot)

afterEach(() => {
  cleanup()
  mockedSubscribe.mockImplementation(() => () => {})
  for (const f of Object.values(api)) if (vi.isMockFunction(f)) f.mockClear()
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

/** Every call made to the Open Spotting Network's commands, reads of its scores and status aside.
 * `./api` is mocked whole, so a command added under any such name is seen here. */
const toldTheNetwork = () =>
  Object.entries(api)
    .filter(([name, f]) => /osn/i.test(name) && !/^getOsn/.test(name) && vi.isMockFunction(f))
    .flatMap(([name, f]) => vi.mocked(f as () => unknown).mock.calls.map((args) => [name, args]))

async function work(what: 'spot' | 'park'): Promise<void> {
  await map()
  await act(async () => {
    fireEvent.click(screen.getByText(what))
  })
}

describe('a Work from the map', () => {
  it('a spot is tuned to, once', async () => {
    await work('spot')
    expect(vi.mocked(workSpot).mock.calls).toEqual([['digital', 14.074, '20m', 'JA1XYZ']])
    expect(setHuntTarget).not.toHaveBeenCalled()
  })

  it('a park is tuned to, once, with its reference for the log', async () => {
    await work('park')
    expect(vi.mocked(workSpot).mock.calls).toEqual([['phone', 14.25, '20m', 'W1ABC']])
    expect(vi.mocked(setHuntTarget).mock.calls).toEqual([['W1ABC', 'POTA', 'US-0001']])
  })

  it.each(['spot', 'park'] as const)('a %s tells the Open Spotting Network nothing', async (what) => {
    await work(what)
    expect(workSpot).toHaveBeenCalled()
    expect(toldTheNetwork()).toEqual([])
  })
})
