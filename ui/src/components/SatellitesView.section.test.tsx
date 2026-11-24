// @vitest-environment jsdom
//
// THE SATELLITES VIEW AS ITS SECTION BOARD'S LEAD — what moved, and what must not have.
//
// On the section's board the view draws its parts into the board's places (features/sections/satSlots): the Pass box
// (the arm bar over the pass graphics), Frequencies · transponder, Log this QSO, Birds and, from 2,400 px, the globe.
// Which places stand depends on the board's width, so each case is run over every arrangement the board has:
//   none    a narrow frame: the schedule alone, every part (the bird list too) in the lead's own body
//   laptop  Pass and Log beside it; Frequencies under the schedule; the bird list behind the Birds tab
//   wide    Pass, Frequencies, Log and Birds each in its place; no Birds tab
//   widest  the same, and the globe's column
//
// What is pinned, in plain words:
//   · THE TRACKING ■ STOP stands in the lead's toolbar whenever a track runs, at every arrangement and whichever tab
//     is shown: one badge, never inside a tab panel, enabled, and its click runs the same stop (stop_sat_track).
//   · LOCK ON and the RIG BINDING stand at the head of the Pass box and run the same commands with the same
//     arguments as before (set_sat_transponder with the held name and index; set_peg_lock).
//   · NOTHING MOVES HARDWARE ON ITS OWN: drawing the board, in any arrangement, starts no track, picks no
//     transponder and pegs nothing.
//   · A half-typed contact survives ✕, as it does off the board.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, waitFor, within } from '@testing-library/react'
import { SatellitesView } from './SatellitesView'
import {
  SatBirdsWidget,
  SatGlobeWidget,
  SatLogWidget,
  SatPassWidget,
  SatRadioWidget,
} from '../features/widgets/sections/SatWidgets'
import { t } from '../i18n'
import type { AppSnapshot, SatDetail, SatTrackStatus, SatTransponderHeld } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => ({
  getSatellites: vi.fn(() => Promise.resolve(null)),
  getSatPassNeeds: vi.fn(() => Promise.resolve([])),
  getSatDetail: vi.fn(),
  getSettings: vi.fn(),
  setSettings: vi.fn(() => Promise.resolve({} as never)),
  setPegLock: vi.fn(() => Promise.resolve({} as never)),
  confirmSatUplink: vi.fn(() => Promise.resolve()),
  setSatTransponder: vi.fn(() => Promise.resolve()),
  getSatTransponder: vi.fn((): Promise<SatTransponderHeld | null> => Promise.resolve(null)),
  startSatTrack: vi.fn(() => Promise.resolve(null)),
  stopSatTrack: vi.fn(() => Promise.resolve()),
  getSatTrackStatus: vi.fn((): Promise<SatTrackStatus | null> => Promise.resolve(null)),
  fetchTlesNow: vi.fn(() => Promise.resolve(null)),
  getSatSked: vi.fn(() => Promise.resolve(null)),
  fdLogManual: vi.fn(async () => ({})),
  contestLogManual: vi.fn(async () => ({})),
  logQso: vi.fn(async () => ({})),
  lookupPark: vi.fn(async () => null),
  lookupParkLive: vi.fn(async () => null),
  qrzLookup: vi.fn(async () => null),
  resolveEntity: vi.fn(async () => null),
  searchParks: vi.fn(async () => []),
  setCwPeerInfo: vi.fn(async () => {}),
  setLogFormGrid: vi.fn(async () => {}),
}))
vi.mock('../api', () => api)
vi.mock('./MapView', () => ({ MapView: () => <div data-testid="globe-map" /> }))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: async <T,>(action: () => Promise<T>) => action(),
}))

const NOW = Math.floor(Date.now() / 1000)
const AOS = NOW - 300
const LOS = NOW + 300

/** Two transmitters, so the held INDEX has to be carried rather than assumed. */
const detail = (): SatDetail =>
  ({
    name: 'RS-44',
    norad: 44909,
    status: 'alive',
    transmitters: [
      { description: 'CW beacon', alive: true, kind: 'Transmitter', invert: false },
      { description: 'SSB/CW linear transponder', alive: true, kind: 'Transponder', invert: true },
    ],
    dataFetchedAt: 1_760_000_000,
    pass: { name: 'RS-44', aosUnix: AOS, losUnix: LOS, maxElDeg: 62, aosAzDeg: 100, losAzDeg: 260, status: 'alive' },
    passTrack: [
      [AOS, 100, 0],
      [NOW, 180, 62],
      [LOS, 260, 0],
    ],
  }) as unknown as SatDetail

const status = (): SatTrackStatus =>
  ({
    name: 'RS-44',
    state: 'tracking',
    mode: 'rotor+doppler',
    dopplerDownlink: true,
    dopplerUplink: true,
    uplinkOffer: 'none',
    uplinkOfferMap: null,
    uplinkRadio: 'IC-9700',
    uplinkRadioId: 1,
    azDeg: 141,
    elDeg: 46,
    aosAzDeg: 100,
    maxElDeg: 45,
    satAzDeg: 143,
    satElDeg: 47,
    downlinkHz: 435_643_320,
    uplinkHz: 145_962_680,
    transponder: 'SSB/CW linear transponder',
    transponderIndex: 1,
    inverting: true,
    offsetHz: 3200,
    halfWidthHz: 12_500,
    elementAgeDays: 1.2,
    elementEpochUnix: 1_785_442_400,
    aosUnix: AOS,
    losUnix: LOS,
  }) as SatTrackStatus

/** The engine's hold on transponder #1, the rig confirmed on the IC-9700. */
const held = (): SatTransponderHeld => ({
  name: 'RS-44',
  index: 1,
  description: 'SSB/CW linear transponder',
  binding: {
    radioId: 1,
    radioName: 'IC-9700',
    band: '70cm',
    fm: false,
    simplex: false,
    downlinkMhz: 435.64,
    uplinkMhz: 145.965,
    pendingDownlinkMhz: null,
    pendingUplinkMhz: null,
    note: null,
  },
})

const snap = (): AppSnapshot =>
  ({
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    hunt: null,
    fieldDay: null,
    link: { tier: 'TempoFast' },
    radio: { dialMhz: 435.64332, band: '70cm', rigMode: 'USB', sideband: 'USB', catOk: true, transmitting: false, txEnabled: true, txAllowed: true },
  }) as unknown as AppSnapshot

const settings = () => ({ mygrid: 'EN52', rotatorModel: 2, rotatorHost: '', satDopplerOff: false, satVfoMap: 'main-down-sub-up' })

const PLACES = {
  satPass: SatPassWidget,
  satRadio: SatRadioWidget,
  satLog: SatLogWidget,
  satBirds: SatBirdsWidget,
  satGlobe: SatGlobeWidget,
} as const
type Place = keyof typeof PLACES
const ARRANGEMENTS: Record<string, Place[]> = {
  none: [],
  laptop: ['satPass', 'satLog'],
  wide: ['satPass', 'satRadio', 'satLog', 'satBirds'],
  widest: ['satPass', 'satRadio', 'satLog', 'satBirds', 'satGlobe'],
}

/** The lead and the places of one arrangement, as the board stands them side by side. */
function Board({ places, focus = 'RS-44' }: { places: Place[]; focus?: string | null }) {
  return (
    <>
      <SatellitesView section focusSat={focus} snap={snap()} />
      {places.map((p) => {
        const W = PLACES[p]
        return <W key={p} instance={`sats.${p}`} />
      })}
    </>
  )
}

const place = (p: Place) => document.querySelector<HTMLElement>(`[data-sat-place="${p}"]`)
const toolbar = () => document.querySelector<HTMLElement>('.sats-lead .sats-toolbar')!
const insideHidden = (el: Element) => el.closest('[hidden]') != null

/** The tracking badge's ■ stop: the badge's second button (the first opens the tracked bird). */
async function trackingStop() {
  const badge = await waitFor(() => {
    const b = document.querySelectorAll('.sats-tracking-badge')
    expect(b).toHaveLength(1)
    return b[0] as HTMLElement
  })
  return within(badge).getByRole('button', { name: t('sat.track.stop') })
}

beforeEach(() => {
  localStorage.clear()
  for (const f of Object.values(api)) f.mockClear()
  api.getSatDetail.mockReset()
  api.getSatDetail.mockImplementation(() => Promise.resolve(detail()))
  api.getSettings.mockReset()
  api.getSettings.mockImplementation(() => Promise.resolve(settings()))
  api.getSatTrackStatus.mockReset()
  api.getSatTrackStatus.mockImplementation(() => Promise.resolve(status()))
  api.getSatTransponder.mockReset()
  api.getSatTransponder.mockImplementation(() => Promise.resolve(held()))
})
afterEach(cleanup)

describe('the tracking ■ stop stands in the toolbar, whatever the board shows', () => {
  for (const [name, places] of Object.entries(ARRANGEMENTS)) {
    it(`${name}: in the toolbar, enabled and outside every tab, with each tab shown; it runs the same stop`, async () => {
      render(<Board places={places} />)
      await screen.findByRole('button', { name: /lock on/i })
      const tabs = within(document.querySelector<HTMLElement>('.sats-tabs')!).getAllByRole('tab')
      // The Birds tab stands only on the laptop-wide board (the Pass box beside the schedule, no Birds box).
      expect(tabs.length).toBe(name === 'laptop' ? 3 : 2)
      for (const tab of tabs) {
        await act(async () => {
          fireEvent.click(tab)
        })
        expect(tab.getAttribute('aria-selected')).toBe('true')
        const stop = await trackingStop()
        expect(toolbar().contains(stop), 'the ■ stop left the toolbar').toBe(true)
        expect(insideHidden(stop), 'the ■ stop is inside a hidden tab panel').toBe(false)
        expect(stop.closest('[role="tabpanel"]')).toBeNull()
        expect((stop as HTMLButtonElement).disabled).toBe(false)
      }
      expect(api.stopSatTrack).not.toHaveBeenCalled()
      await act(async () => {
        fireEvent.click(await trackingStop())
      })
      expect(api.stopSatTrack).toHaveBeenCalledTimes(1)
      expect(api.stopSatTrack).toHaveBeenCalledWith()
    })
  }

  it('stands in the toolbar with no bird open (✕ closes the detail; the track keeps running)', async () => {
    render(<Board places={ARRANGEMENTS.laptop} focus={null} />)
    const stop = await trackingStop()
    expect(toolbar().contains(stop)).toBe(true)
  })

  it('is absent while nothing is tracked, as it is off the board', async () => {
    api.getSatTrackStatus.mockImplementation(() => Promise.resolve(null))
    render(<Board places={ARRANGEMENTS.wide} />)
    await screen.findByRole('button', { name: /lock on/i })
    expect(document.querySelector('.sats-tracking-badge')).toBeNull()
  })
})

describe('Lock on and the rig binding head the Pass box, with the same commands', () => {
  for (const [name, places] of Object.entries(ARRANGEMENTS)) {
    it(`${name}: Lock on re-runs the held pick; the binding's peg runs set_peg_lock`, async () => {
      render(<Board places={places} />)
      const lock = await screen.findByRole('button', { name: /lock on/i })
      expect(screen.getAllByRole('button', { name: /lock on/i })).toHaveLength(1)
      const armbar = lock.closest('.sats-armbar')!
      expect(armbar).toBeTruthy()
      expect(armbar.closest('.sats-pass-box')).toBeTruthy()
      if (places.includes('satPass')) expect(place('satPass')!.contains(lock)).toBe(true)
      const bind = await screen.findByTestId('sat-radio-binding')
      expect(armbar.contains(bind)).toBe(true)

      await act(async () => {
        fireEvent.click(lock)
      })
      expect(api.setSatTransponder).toHaveBeenCalledTimes(1)
      expect(api.setSatTransponder).toHaveBeenCalledWith('RS-44', 1, false)

      await act(async () => {
        fireEvent.click(within(bind).getByRole('button'))
      })
      expect(api.setPegLock).toHaveBeenCalledTimes(1)
      expect(api.setPegLock).toHaveBeenCalledWith(true)
    })
  }
})

describe('nothing moves hardware on its own', () => {
  for (const [name, places] of Object.entries(ARRANGEMENTS)) {
    it(`${name}: drawing the board starts no track, picks no transponder and pegs nothing`, async () => {
      render(<Board places={places} />)
      await screen.findByRole('button', { name: /lock on/i })
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50))
      })
      expect(api.startSatTrack).not.toHaveBeenCalled()
      expect(api.stopSatTrack).not.toHaveBeenCalled()
      expect(api.setSatTransponder).not.toHaveBeenCalled()
      expect(api.setPegLock).not.toHaveBeenCalled()
      expect(api.confirmSatUplink).not.toHaveBeenCalled()
    })
  }
})

describe('where the parts stand', () => {
  it('laptop: the bird list is behind the Birds tab; Frequencies under the schedule; Pass and Log in their places', async () => {
    render(<Board places={ARRANGEMENTS.laptop} />)
    await screen.findByRole('button', { name: /lock on/i })
    const search = screen.getByPlaceholderText(t('sat.birds.search.placeholder'))
    expect(insideHidden(search)).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: t('sat.birds.head', { count: 0 }) }))
    })
    expect(insideHidden(search)).toBe(false)
    expect(document.querySelector('.sats-lead-body .sats-radio')).toBeTruthy()
    expect(place('satPass')!.querySelector('.sats-detail')).toBeTruthy()
    expect(place('satLog')!.querySelector('.sats-log')).toBeTruthy()
  })

  it('wide: no Birds tab, the bird list in its box, Frequencies in its box', async () => {
    render(<Board places={ARRANGEMENTS.wide} />)
    await screen.findByRole('button', { name: /lock on/i })
    expect(screen.queryByRole('tab', { name: t('sat.birds.head', { count: 0 }) })).toBeNull()
    expect(place('satBirds')!.querySelector('.sats-favmgr')).toBeTruthy()
    expect(place('satRadio')!.querySelector('.sats-radio')).toBeTruthy()
    expect(document.querySelector('.sats-lead-body .sats-radio')).toBeNull()
    expect(place('satPass')!.querySelector('[data-testid="sat-globe-box"]')).toBeTruthy()
  })

  it('widest: the globe leaves the Pass box for its own column', async () => {
    render(<Board places={ARRANGEMENTS.widest} />)
    await screen.findByRole('button', { name: /lock on/i })
    await waitFor(() => expect(place('satGlobe')!.querySelector('[data-testid="sat-globe-box"]')).toBeTruthy())
    expect(place('satPass')!.querySelector('[data-testid="sat-globe-box"]')).toBeNull()
  })

  it('none: every part in the lead, nothing lost, and no Birds tab', async () => {
    render(<Board places={[]} />)
    await screen.findByRole('button', { name: /lock on/i })
    expect(screen.queryByRole('tab', { name: t('sat.birds.head', { count: 0 }) })).toBeNull()
    expect(insideHidden(screen.getByPlaceholderText(t('sat.birds.search.placeholder')))).toBe(false)
    const body = document.querySelector('.sats-lead-body')!
    for (const sel of ['.sats-radio', '.sats-detail', '.sats-log', '.sats-favmgr']) expect(body.querySelector(sel), sel).toBeTruthy()
  })

  it('Sked is a tab of the schedule pane, shown open (its one click is the tab)', async () => {
    render(<Board places={ARRANGEMENTS.wide} />)
    await screen.findByRole('button', { name: /lock on/i })
    expect(document.querySelector('.sats-sked-disclose')).toBeNull()
    const peer = screen.getByLabelText(t('sat.sked.peer.label'))
    expect(insideHidden(peer)).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: t('sat.sked.head') }))
    })
    expect(insideHidden(peer)).toBe(false)
  })
})

describe('a half-typed contact survives the board moving around it', () => {
  it('survives ✕ in the Log box', async () => {
    render(<Board places={ARRANGEMENTS.laptop} />)
    await screen.findByRole('button', { name: /lock on/i })
    const call = await screen.findByPlaceholderText('Call')
    expect(place('satLog')!.contains(call)).toBe(true)
    await act(async () => {
      fireEvent.change(call, { target: { value: 'W1AW' } })
    })
    await act(async () => {
      fireEvent.click(document.querySelector<HTMLButtonElement>('.sats-detail-close')!)
    })
    await waitFor(() => expect(document.querySelector('.sats-detail')).toBeNull())
    expect((screen.getByPlaceholderText('Call') as HTMLInputElement).value).toBe('W1AW')
  })
})
