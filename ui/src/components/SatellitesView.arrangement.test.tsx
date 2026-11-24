// @vitest-environment jsdom
//
// THE LOG BOX STAYS PUT WHILE THE BOARD REARRANGES AROUND IT.
//
// On its section's board the Satellites view draws Log this QSO into the board's Log place, and into its own body when
// the board is too narrow for that place (features/sections/satSlots). The window crossing one of the board's frame
// lines (1,100 and 1,800 px) changes which places stand. The strip must come through that unchanged: the SAME form
// (never remounted), the typed contact still in it, and the caret still in the box the operator was typing in. A
// contest strip keeps no draft (LogEntry's draft rule), so during Field Day a remount would lose the contact outright.
// And a rearrangement moves no hardware.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { SatellitesView } from './SatellitesView'
import {
  SatBirdsWidget,
  SatGlobeWidget,
  SatLogWidget,
  SatPassWidget,
  SatRadioWidget,
} from '../features/widgets/sections/SatWidgets'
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
  contestWorking: vi.fn(async () => ({})),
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

const FIELD_DAY = { myClass: '1A', mySection: 'WI', receives: [] }

/** The lead and the places of one arrangement, as the board stands them side by side. */
function Board({ places, fieldDay = null }: { places: Place[]; fieldDay?: unknown }) {
  return (
    <>
      <SatellitesView section focusSat="RS-44" snap={{ ...snap(), fieldDay } as unknown as AppSnapshot} />
      {places.map((p) => {
        const W = PLACES[p]
        return <W key={p} instance={`sats.${p}`} />
      })}
    </>
  )
}

const place = (p: Place) => document.querySelector<HTMLElement>(`[data-sat-place="${p}"]`)
/** The strip's call box: its first text box. */
const callBox = () => document.querySelector<HTMLInputElement>('.sats-log input[type="text"], .sats-log input:not([type])')!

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

const noHw = () => {
  expect(api.startSatTrack).not.toHaveBeenCalled()
  expect(api.stopSatTrack).not.toHaveBeenCalled()
  expect(api.setSatTransponder).not.toHaveBeenCalled()
  expect(api.setPegLock).not.toHaveBeenCalled()
  expect(api.confirmSatUplink).not.toHaveBeenCalled()
  expect(api.setSettings).not.toHaveBeenCalled()
  expect(api.fdLogManual).not.toHaveBeenCalled()
  expect(api.contestLogManual).not.toHaveBeenCalled()
  expect(api.logQso).not.toHaveBeenCalled()
}

// laptop (Log place) -> none (the lead's body) -> widest (Log place again), then back through the others.
const ORDER = ['none', 'widest', 'wide', 'laptop', 'none', 'laptop'] as const

for (const [label, fieldDay] of [
  ['during Field Day', FIELD_DAY],
  ['outside Field Day', null],
] as const) {
  describe(`the Log box across arrangement changes, ${label}`, () => {
    it('keeps the same form, the typed call and the caret; moves no hardware', async () => {
      const r = render(<Board places={[...ARRANGEMENTS.laptop]} fieldDay={fieldDay} />)
      await screen.findByRole('button', { name: /lock on/i })
      const call = callBox()
      expect(place('satLog')!.contains(call)).toBe(true)
      await act(async () => {
        fireEvent.change(call, { target: { value: 'W1AW' } })
        call.focus()
      })
      expect(document.activeElement).toBe(call)
      for (const a of ORDER) {
        r.rerender(<Board places={[...ARRANGEMENTS[a]]} fieldDay={fieldDay} />)
        await act(async () => {
          await new Promise((res) => setTimeout(res, 30))
        })
        expect(document.querySelectorAll('.sats-log'), a).toHaveLength(1)
        expect(callBox().value, `${a}: the typed call`).toBe('W1AW')
        expect(document.activeElement, `${a}: the caret`).toBe(callBox())
        expect(callBox(), `${a}: the same form, not a remount`).toBe(call)
        // Where it stands: the Log place when the board has one, else the lead's own body.
        const logPlace = place('satLog')
        if (logPlace) expect(logPlace.contains(call), a).toBe(true)
        else expect(document.querySelector('.sats-lead-body')!.contains(call), a).toBe(true)
        noHw()
      }
    })
  })
}

// AN ENGINE THAT BLURS A MOVED BOX. Chromium fires focusout on the focused box when the node holding it is re-inserted
// (jsdom does not, and has no `moveBefore`), and the call box's blur is a commit: during Field Day it binds a contest
// serial to the call (contest_working). Modelled here by blurring the focused box whenever a connected node holding it
// is inserted again: the half-typed call must cross every frame line without being committed.
describe('the Log box across arrangement changes in an engine that blurs a moved box', () => {
  const realAppend = Node.prototype.appendChild
  const realInsert = Node.prototype.insertBefore
  beforeEach(() => {
    const blurFirst = (node: Node) => {
      const a = document.activeElement
      if (node.isConnected && a instanceof HTMLElement && a !== document.body && node.contains(a)) a.blur()
    }
    Node.prototype.appendChild = function <T extends Node>(this: Node, node: T): T {
      blurFirst(node)
      return realAppend.call(this, node) as T
    }
    Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, child: Node | null): T {
      blurFirst(node)
      return realInsert.call(this, node, child) as T
    }
  })
  afterEach(() => {
    Node.prototype.appendChild = realAppend
    Node.prototype.insertBefore = realInsert
  })

  it('during Field Day: no contest serial is bound to the half-typed call, and the caret stays', async () => {
    const r = render(<Board places={[...ARRANGEMENTS.laptop]} fieldDay={FIELD_DAY} />)
    await screen.findByRole('button', { name: /lock on/i })
    const call = callBox()
    await act(async () => {
      fireEvent.change(call, { target: { value: 'W1A' } })
      call.focus()
    })
    for (const a of ORDER) {
      r.rerender(<Board places={[...ARRANGEMENTS[a]]} fieldDay={FIELD_DAY} />)
      await act(async () => {
        await new Promise((res) => setTimeout(res, 30))
      })
      expect(api.contestWorking, `${a}: the call box's blur was heard`).not.toHaveBeenCalled()
      expect(call.value, a).toBe('W1A')
      expect(document.activeElement, `${a}: the caret`).toBe(call)
    }
    // Control: a real blur still commits the call, as it always has.
    await act(async () => {
      call.blur()
    })
    expect(api.contestWorking).toHaveBeenCalledWith('W1A')
  })
})
