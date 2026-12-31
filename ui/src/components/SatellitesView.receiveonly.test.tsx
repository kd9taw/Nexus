// @vitest-environment jsdom
//
// WEATHER SATELLITES THAT SEND PICTURES ON 137 MHz (#773). They stand in the Birds list marked
// "receive only", say in the open that there is nothing to transmit to and that Nexus does not decode
// the pictures, and are never suggested as a bird to work or starred by the app.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, screen, waitFor } from '@testing-library/react'
import { SatellitesView } from './SatellitesView'
import { rankSatSeedCandidates } from '../features/satSeed'
import { installCatalog, setLocale } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import type { SatDetail, SatPass, SatTrackStatus, SatView } from '../types'

const api = vi.hoisted(() => ({
  getSatellites: vi.fn((): Promise<SatView | null> => Promise.resolve(null)),
  getSatSchedule: vi.fn((): Promise<SatPass[]> => Promise.resolve([])),
  getSatPassNeeds: vi.fn((_names: string[], _hours: number): Promise<SatPass[]> =>
    Promise.resolve([]),
  ),
  getSatDetail: vi.fn((_n: string): Promise<SatDetail | null> => Promise.resolve(null)),
  getSettings: vi.fn(),
  setSettings: vi.fn(() => Promise.resolve({} as never)),
  setSatTransponder: vi.fn(() => Promise.resolve()),
  getSatTransponder: vi.fn(
    (): Promise<import('../types').SatTransponderHeld | null> => Promise.resolve(null),
  ),
  startSatTrack: vi.fn((): Promise<SatTrackStatus | null> => Promise.resolve(null)),
  stopSatTrack: vi.fn(() => Promise.resolve()),
  getSatTrackStatus: vi.fn((): Promise<SatTrackStatus | null> => Promise.resolve(null)),
  fetchTlesNow: vi.fn(),
}))
vi.mock('../api', () => api)
vi.mock('./MapView', () => ({ MapView: () => null }))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

const NOW = Math.floor(Date.now() / 1000)

type Bird = SatView['birds'][number]
const bird = (name: string, norad: number, over: Partial<Bird> = {}): Bird => ({
  name,
  norad,
  lat: 0,
  lon: 0,
  altKm: 500,
  footprintKm: 2000,
  track: [],
  status: 'alive',
  amateur: true,
  ...over,
})

const pass = (
  name: string,
  norad: number,
  maxElDeg: number,
  aosOffsetMin: number,
  over: Partial<SatPass> = {},
): SatPass => ({
  name,
  norad,
  aosUnix: NOW + aosOffsetMin * 60,
  losUnix: NOW + aosOffsetMin * 60 + 600,
  maxElDeg,
  aosAzDeg: 10,
  losAzDeg: 190,
  ...over,
})

const mkView = (birds: Bird[], passes: SatPass[]): SatView => ({
  tleAgeDays: 1,
  usableCount: 300,
  agingCount: 0,
  heldBackCount: 0,
  tleFetchedAt: NOW,
  tleSource: 'mirror',
  birds,
  passes,
  excluded: [],
})

const settings = () => ({
  mygrid: 'EN52',
  rotatorModel: 0,
  rotatorHost: '',
  satDoppler: false,
  satVfoMap: 'off',
})

const detail = (name: string): SatDetail => ({
  name,
  norad: null,
  status: 'alive',
  transmitters: [],
  dataFetchedAt: null,
  pass: null,
  passTrack: [],
})

/** The strip's labelled groups, in render order. */
const groups = (c: HTMLElement) => Array.from(c.querySelectorAll('.sats-best-group'))
const stripText = (c: HTMLElement) => c.querySelector('.sats-best')?.textContent ?? ''

beforeEach(() => {
  localStorage.clear()
  api.getSatellites.mockReset()
  api.getSatPassNeeds.mockReset()
  api.getSatDetail.mockReset()
  api.getSatDetail.mockImplementation((n: string) => Promise.resolve(detail(n)))
  api.getSettings.mockReset()
  api.getSettings.mockImplementation(() => Promise.resolve(settings()))
  api.getSatTrackStatus.mockReset()
  api.getSatTrackStatus.mockImplementation(() => Promise.resolve(null))
})
afterEach(cleanup)


const METEOR = 'METEOR-M2 4'
const view = () =>
  mkView(
    [
      bird(METEOR, 59051, { status: 'in orbit', amateur: false, classes: [], receiveOnly: true }),
      bird('RS-44', 44909, { classes: ['linear'] }),
      bird('AO-85', 40967, { amateur: false, classes: [] }),
    ],
    [pass(METEOR, 59051, 85, 5), pass('RS-44', 44909, 30, 60)],
  )
const row = (c: HTMLElement, name: string) =>
  Array.from(c.querySelectorAll('.sats-favmgr li')).find((li) => li.textContent?.includes(name))!

describe('a weather satellite that only sends', () => {
  beforeEach(() => {
    api.getSatellites.mockImplementation(() => Promise.resolve(view()))
    api.getSatPassNeeds.mockImplementation(() => Promise.resolve([]))
    api.getSatDetail.mockImplementation((n: string) =>
      Promise.resolve({ ...detail(n), norad: n === METEOR ? 59051 : 44909 }),
    )
  })

  it('is in the list, marked receive only and not silent; a silent bird stays silent', async () => {
    const { container } = render(<SatellitesView />)
    await waitFor(() => expect(row(container, METEOR)).toBeTruthy())
    const chip = row(container, METEOR).querySelector('.sat-chip')!
    expect(chip.textContent).toBe('receive only')
    expect(chip.getAttribute('title')).toMatch(/137 MHz.*nothing on it to transmit to.*does not decode/)
    expect(row(container, 'AO-85').querySelector('.sat-chip')!.textContent).toBe('silent')
    expect(row(container, 'RS-44').querySelector('.sat-chip')).toBeNull()
  })

  it('open, it says so in the text; another bird says nothing of it', async () => {
    const { unmount } = render(<SatellitesView focusSat={METEOR} />)
    const said = await screen.findByTestId('sat-receive-only')
    expect(said.textContent).toMatch(/receive only.*Nexus does not decode these pictures/)
    unmount()
    const { container } = render(<SatellitesView focusSat="RS-44" />)
    await waitFor(() => expect(container.querySelector('.sats-arm-id')?.textContent).toMatch(/RS-44/))
    expect(screen.queryByTestId('sat-receive-only')).toBeNull()
  })

  it('picked, it says that transmit is locked and how to let it go', async () => {
    const snap = (locked: boolean) =>
      ({ link: { tier: 'FT8' }, radio: { dialMhz: 137.9, band: '', txAllowed: !locked, ...(locked && { txSatReceiveOnly: true }) } }) as never
    const { unmount } = render(<SatellitesView focusSat={METEOR} snap={snap(false)} />)
    expect((await screen.findByTestId('sat-receive-only')).textContent).not.toMatch(/TX locked/)
    unmount()
    render(<SatellitesView focusSat={METEOR} snap={snap(true)} />)
    expect((await screen.findByTestId('sat-receive-only')).textContent).toMatch(/TX locked.*None — leave the dial to me/)
  })

  it('is suggested nowhere and never starred by the app, though its pass is the next and the highest', async () => {
    const { container } = render(<SatellitesView />)
    await waitFor(() => expect(groups(container).length).toBeGreaterThan(0))
    expect(stripText(container)).toMatch(/RS-44/)
    expect(stripText(container)).not.toMatch(/METEOR/)
    const table = container.querySelector('.sats-sched')
    expect(table?.textContent ?? '').not.toMatch(/METEOR/)
    expect(rankSatSeedCandidates(view()).map((c) => c.name)).toEqual(['RS-44'])
  })

  it('a ★ puts its passes in the schedule', async () => {
    localStorage.setItem('nexus.sats.chasing', JSON.stringify([METEOR]))
    api.getSatPassNeeds.mockImplementation(() => Promise.resolve([pass(METEOR, 59051, 85, 5)]))
    const { container } = render(<SatellitesView />)
    await waitFor(() => expect(container.querySelector('.sats-sched')?.textContent).toMatch(/METEOR/))
  })

  it('says it in each language', async () => {
    const said = new Set<string>()
    try {
      const all = { en: null, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }
      for (const [l, catalog] of Object.entries(all)) {
        if (catalog) installCatalog(l, catalog)
        setLocale(l)
        const { findByTestId, unmount } = render(<SatellitesView focusSat={METEOR} />)
        const text = (await findByTestId('sat-receive-only')).textContent ?? ''
        expect(text, l).toMatch(/137.*Nexus/)
        said.add(text)
        unmount()
      }
    } finally {
      setLocale('en')
    }
    expect(said.size).toBe(9)
  })
})
