// @vitest-environment jsdom
//
// The APRS cockpit's map controls, as the cockpit wires them into the shared MapView: the map
// picker (Connect's, without 3D), the age and kind filters — applied ONCE, so the station list and
// the map always show the same stations — trails and labels, and Follow from the station card.
// Every choice is kept for this window. The map itself is a stand-in that shows what it was handed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { AprsCockpit } from './AprsCockpit'
import { getAprsStations, streetMapDownload, streetMapSize, type AprsStation } from '../api'
import { __resetStreetMapsForTests } from '../features/streetMaps'

const seen = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }))
vi.mock('./MapView', () => ({
  MapView: (p: Record<string, unknown> & { aprsToolbar?: ReactNode; aprsOverlay?: ReactNode }) => {
    seen.props = p
    return (
      <div data-testid="map">
        {p.aprsToolbar}
        {p.aprsOverlay}
      </div>
    )
  },
}))

const street = vi.hoisted(() => ({ shell: false, webgl2: true, packs: [] as unknown[] }))
vi.mock('../gpu', async (real) => ({ ...(await real<typeof import('../gpu')>()), webgl2Available: () => street.webgl2 }))
vi.mock('../api', () => ({
  isTauri: () => street.shell,
  streetMapInfo: vi.fn(async () => ({ folder: '/maps', bench: false })),
  streetMapPacks: vi.fn(async () => street.packs),
  streetMapUnfinished: vi.fn(async () => []),
  streetMapSize: vi.fn(async () => ({ bytes: 1, tiles: 1, buildDate: '', freeBytes: 9, fits: true })),
  streetMapDownload: vi.fn(() => new Promise(() => {})),
  aprsArm: vi.fn(async () => []),
  getAprsHeard: vi.fn(async () => []),
  getAprsHealth: vi.fn(async () => ({
    arm: 'explicit' as const,
    audioPeak: 0.3,
    lastAudioUnix: Math.floor(Date.now() / 1000),
    framesSeen: 1,
    framesDecoded: 1,
    lastDecodeUnix: Math.floor(Date.now() / 1000),
  })),
  getAprsIsStatus: vi.fn(async () => ({
    enabled: false, connected: false, verified: false, packets: 0, lastPacketUnix: null,
    uplinkEnabled: false, uploaded: 0, gateRejected: 0, lastReject: null,
  })),
  getAprsStations: vi.fn(async () => ({ stations: [], ttlMin: 60, fadeAfterMin: 20 })),
  getAprsTxNotice: vi.fn(async () => null),
  aprsAutoArm: vi.fn(async () => true),
  aprsSendBeacon: vi.fn(async () => {}),
  aprsSendMessage: vi.fn(async () => {}),
  getSettings: vi.fn(async () => ({ mygrid: 'EM28' })),
  setSettings: vi.fn(async () => ({})),
}))

const NOW = Math.floor(Date.now() / 1000)
function stn(call: string, over: Partial<AprsStation> = {}): AprsStation {
  return {
    call,
    lat: 39,
    lon: -95.7,
    symbolTable: '/',
    symbolCode: '-',
    kind: 'position',
    text: '',
    speedKnots: null,
    courseDeg: null,
    path: [],
    raw: '',
    lastHeardUnix: NOW - 30,
    lastRfUnix: NOW - 30,
    lastInetUnix: null,
    sourceKind: 'rf',
    packets: 1,
    firstHeardUnix: NOW - 600,
    wx: null,
    ...over,
  }
}
const CAR = stn('W9CAR-9', { symbolCode: '>' })
const HOUSE = stn('W9FIX')
const STALE = stn('W9OLD', { lastHeardUnix: NOW - 45 * 60 })

async function mount() {
  const view = render(<AprsCockpit active theme="dark" myGrid="EM28" myCall="" onTune={() => {}} />)
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
  return view.container
}
const listed = (c: HTMLElement) => [...c.querySelectorAll('.aprs-table tbody .aprs-from')].map((e) => e.textContent)
const mapped = () => ((seen.props?.aprs as AprsStation[]) ?? []).map((s) => s.call)

beforeEach(() => {
  localStorage.clear()
  seen.props = null
  Object.assign(street, { shell: false, webgl2: true, packs: [] })
  __resetStreetMapsForTests()
  vi.mocked(getAprsStations).mockResolvedValue({ stations: [CAR, HOUSE, STALE], ttlMin: 60, fadeAfterMin: 20 })
})
afterEach(cleanup)

describe('the APRS map controls', () => {
  it('opens on the Globe with trails and labels on, offering Connect’s 2-D maps (no 3D)', async () => {
    await mount()
    expect(seen.props?.projection).toBe('globe')
    expect(seen.props?.aprsTracks).toBe(true)
    expect(seen.props?.aprsLabels).toBe(true)
    const picker = screen.getByRole('group', { name: /map/i })
    expect([...picker.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Globe', 'Flat', 'Beam'])
    fireEvent.click(screen.getByRole('button', { name: 'Flat' }))
    expect(seen.props?.projection).toBe('world')
    expect(JSON.parse(localStorage.getItem('nexus.aprs.map')!).pick).toBe('world')
  })

  it('a kind filter narrows the list and the map alike', async () => {
    const c = await mount()
    expect(listed(c)).toEqual(['W9CAR-9', 'W9FIX', 'W9OLD'])
    fireEvent.change(screen.getByRole('combobox', { name: 'Show one kind of station' }), { target: { value: 'mobile' } })
    expect(listed(c)).toEqual(['W9CAR-9'])
    expect(mapped()).toEqual(['W9CAR-9'])
    expect(JSON.parse(localStorage.getItem('nexus.aprs.map')!).type).toBe('mobile')
  })

  it('an age filter drops stations heard before it, from the list and the map, and holds the trails to it', async () => {
    const c = await mount()
    fireEvent.change(screen.getByRole('combobox', { name: 'Show stations heard within this time' }), {
      target: { value: '30' },
    })
    expect(listed(c)).toEqual(['W9CAR-9', 'W9FIX'])
    expect(mapped()).toEqual(['W9CAR-9', 'W9FIX'])
    expect(seen.props?.aprsTrailMin).toBe(30)
  })

  it('with an age filter on, a tick of the clock that drops nobody hands the map the same stations', async () => {
    await mount()
    fireEvent.change(screen.getByRole('combobox', { name: 'Show stations heard within this time' }), { target: { value: '30' } })
    const was = seen.props?.aprs
    // Past one 2 s tick of the cockpit's clock, which the filter is read against.
    await act(async () => void (await new Promise((r) => setTimeout(r, 2300))))
    expect(seen.props?.aprs).toBe(was)
  })

  it('has the map offer the street map only where it can draw one and holds none, and fetches nothing for it', async () => {
    const offered = async (over: Partial<typeof street>) => {
      Object.assign(street, { shell: true, webgl2: true, packs: [] }, over)
      __resetStreetMapsForTests()
      await mount()
      const f = seen.props?.aprsStreetOffer as null | (() => void)
      const sheets = () => screen.queryAllByRole('dialog').length
      if (f) {
        expect(sheets()).toBe(0)
        expect(streetMapSize, 'nothing is asked of the host before the press').not.toHaveBeenCalled()
        act(() => f())
        expect(sheets()).toBe(1)
      }
      expect(streetMapDownload).not.toHaveBeenCalled()
      cleanup()
      return f != null
    }
    expect(await offered({ shell: false })).toBe(false)
    expect(await offered({ webgl2: false })).toBe(false)
    expect(await offered({ packs: [{ id: 'p', name: 'EM28', bbox: [-97, 37, -93, 40], minZoom: 0, maxZoom: 14, detail: 'streets', bytes: 1, dataDate: '2026-10-04', sha256: 'ab' }] })).toBe(false)
    expect(await offered({})).toBe(true)
  })

  it('Tracks and Labels switch off and stay off for this window', async () => {
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Tracks' }))
    fireEvent.click(screen.getByRole('button', { name: 'Labels' }))
    expect(seen.props?.aprsTracks).toBe(false)
    expect(seen.props?.aprsLabels).toBe(false)
    cleanup()
    await mount()
    expect(seen.props?.aprsTracks).toBe(false)
    expect(seen.props?.aprsLabels).toBe(false)
  })

  it('Follow on the card hands the map the station, and the toolbar chip or Centre stops it', async () => {
    const c = await mount()
    fireEvent.click([...c.querySelectorAll('.aprs-table tbody tr')].find((r) => r.textContent?.includes('W9CAR-9'))!)
    fireEvent.click(screen.getByRole('button', { name: 'Follow' }))
    expect(seen.props?.aprsFollow).toBe('W9CAR-9')
    fireEvent.click(screen.getByRole('button', { name: 'Following W9CAR-9' }))
    expect(seen.props?.aprsFollow).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Follow' }))
    act(() => (seen.props?.onAprsCentre as () => void)())
    expect(seen.props?.aprsFollow).toBeNull()
  })
})
