// @vitest-environment jsdom
//
// YOUR OWN STATION ON THE 2-D MAPS: the callsign tag on Conditions, Satellites and APRS, the map head that names you,
// and what each says without a call or a grid. The canvas records its calls (jsdom has none); MapView is the REAL one.
// Where the tag goes is features/ownStationTag.test.ts; what it looks like is the owntag browser probe.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { DE } from '../i18n/de'
import { EN } from '../i18n/en'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'

const api = vi.hoisted(() => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => [] as unknown[]),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] as unknown[] })),
}))
vi.mock('../api', () => api)
// The placing is the real one; what the map tells it to keep off is noted on the way in.
type Placing = Parameters<typeof import('../features/ownStationTag').placeOwnTag>[0]
const placing = vi.hoisted(() => ({ last: null as unknown }))
vi.mock('../features/ownStationTag', async (importOriginal) => {
  const real = await importOriginal<typeof import('../features/ownStationTag')>()
  return { ...real, placeOwnTag: (o: Placing) => ((placing.last = o), real.placeOwnTag(o)) }
})

import { MapView } from './MapView'
import { SUN_REACH } from '../features/skyGlyphs'

type Op = { k: string; a: unknown[]; fill: unknown }
let ops: Op[] = []
function recordingContext(canvas: HTMLCanvasElement) {
  const store: Record<string | symbol, unknown> = {}
  return new Proxy(store, {
    get: (t, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        // Only the map's own canvas starts a new picture: the flare's, laid over it, clears itself on its own beat.
        if (k === 'clearRect' && canvas.getAttribute('aria-hidden') !== 'true') ops = []
        ops.push({ k: String(k), a, fill: store.fillStyle })
        if (k === 'measureText') return { width: String(a[0]).length * 7 }
        return { addColorStop() {} }
      }
    },
  })
}
beforeEach(() => {
  localStorage.clear()
  ops = []
  placing.last = null
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  ;(globalThis as unknown as { Path2D: unknown }).Path2D = class {
    moveTo() {}
    lineTo() {}
    closePath() {}
    rect() {}
    addPath() {}
  }
  const ctxs = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!ctxs.has(this)) ctxs.set(this, recordingContext(this))
    return ctxs.get(this) as RenderingContext
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function mount(props: Partial<ComponentProps<typeof MapView>>) {
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(
      <MapView myGrid="EN52" myCall="W1ABC" theme="dark" stations={[]} prop={null} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} {...props} />,
    )
  })
  await act(async () => {})
  return view.container
}
/** The words written inside a filled pill (a `roundRect`): the tag's, and the APRS map's ring distances, left out here. */
const DISTANCE = /^[\d.]+ (mi|km)$/
const tags = () => {
  const at = ops.flatMap((o, i) => (o.k === 'roundRect' ? [i] : []))
  return at.map((i) => String(ops.slice(i).find((o) => o.k === 'fillText')?.a[0])).filter((x) => !DISTANCE.test(x))
}
const lettered = () => ops.filter((o) => o.k === 'fillText').map((o) => String(o.a[0]))
const head = (c: HTMLElement) => c.querySelector('.map-center')?.textContent?.trim()

describe('the callsign tag', () => {
  for (const projection of ['world', 'globe', 'aeqd'] as const)
    it(`stands on the Conditions map, ${projection}`, async () => {
      await mount({ intent: 'dx', projection })
      expect(tags()).toEqual(['W1ABC'])
    })
  it('stands on the satellites globe and on the APRS map', async () => {
    await mount({ embedded: { focusSat: 'ISS' } })
    expect(tags()).toEqual(['W1ABC'])
    cleanup()
    await mount({ embedded: { aprs: true }, aprs: [], projection: 'world' })
    expect(tags()).toEqual(['W1ABC'])
  })
  it('carries the grid where no call is set', async () => {
    const c = await mount({ intent: 'dx', projection: 'world', myCall: '' })
    expect(tags()).toEqual(['EN52'])
    expect(head(c)).toBe('From EN52')
  })
  it('an APRS map centred on what it hears, with no grid, invents no station', async () => {
    const heard = { call: 'K9XYZ-9', lat: 43, lon: -89, symbolTable: '/', symbolCode: '>', lastHeardUnix: Date.now() / 1000, sourceKind: 'rf', path: [], text: '' }
    await mount({ embedded: { aprs: true }, myGrid: '', aprs: [heard] as never, projection: 'world' })
    expect(lettered().length + ops.filter((o) => o.k === 'arc').length, 'the map drew').toBeGreaterThan(0)
    expect(tags()).toEqual([])
  })
  it('stands clear of a decoded station that would lie under it', async () => {
    // EN53 is one square north of EN52, where the tag stands on a clear map.
    const north = { call: 'K9XYZ', grid: 'EN53', snr: -5, lastHeardSlot: 1, heardCount: 1, presence: 'active', worked: false }
    await mount({ intent: 'dx', projection: 'aeqd' })
    const pill = () => ops.find((o) => o.k === 'roundRect')!.a as number[]
    const clear = pill()
    await act(async () => cleanup())
    await mount({ intent: 'dx', projection: 'aeqd', stations: [north] as never })
    // The scale of a whole-Earth map leaves one square a few px away: the ring opens or is cut, and the tag is clear of it.
    const [x, y, w, h] = pill()
    const dots = ops.slice(0, ops.findIndex((o) => o.k === 'roundRect')).filter((o) => o.k === 'arc').map((o) => o.a as number[])
    expect(clear).toHaveLength(5)
    expect(dots.length).toBeGreaterThan(0)
    for (const [cx, cy, r] of dots.filter((d) => d[2] < 12))
      expect(Math.hypot(Math.max(x - cx, 0, cx - x - w), Math.max(y - cy, 0, cy - y - h))).toBeGreaterThan(r)
  })
})

describe('the map head', () => {
  it('names the station and its grid', async () => {
    expect(head(await mount({ intent: 'dx', projection: 'world' }))).toBe('From W1ABC · EN52')
  })
  it('says there is no grid where none is set', async () => {
    const c = await mount({ intent: 'dx', projection: 'world', myGrid: '' })
    expect(head(c)).toBe('No grid set')
    expect(tags()).toEqual([])
  })
  it('says so as well for a locator that names no place on Earth', async () => {
    const c = await mount({ intent: 'dx', projection: 'world', myGrid: 'ZZ99' })
    expect(head(c)).toBe('No grid set')
    expect(tags()).toEqual([])
  })
  it('says both in all nine languages, the station once and whole', () => {
    for (const [lang, cat] of Object.entries({ EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT })) {
      expect(String(cat['map.from']).split('{{station}}'), lang).toHaveLength(2)
      expect(cat['map.from.none'], lang).toBeTruthy()
      if (lang !== 'EN') expect(cat['map.from.none'], lang).not.toBe(EN['map.from.none'])
    }
  })
})

/** What the map told the placing to keep off on its last draw. */
const told = () => placing.last as Placing
type Box = Placing['panels'][number]
const clear = (b: Box, m: { x: number; y: number; r: number }) =>
  Math.hypot(Math.max(b.x0 - m.x, 0, m.x - b.x1), Math.max(b.y0 - m.y, 0, m.y - b.y1)) - m.r
const pill = (): Box => {
  // The tag is drawn last of all.
  const [x, y, w, h] = ops.filter((o) => o.k === 'roundRect').pop()!.a as number[]
  return { x0: x, y0: y, x1: x + w, y1: y + h }
}
const meets = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

describe('what the tag keeps off', () => {
  const now = Math.floor(Date.now() / 1000)
  // North of the station, where the tag stands on a clear map, and a little to each side.
  const NORTH = [[46.5, -89], [47.5, -86], [47.5, -92]] as const
  const live = (o: object) => ({ source: 'live', asOf: now, spots: [], openings: [], dxpeditions: { workableNow: [], upcoming: [] }, ...o }) as never
  const layers = (o: Record<string, boolean>) =>
    localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers: Object.fromEntries(Object.entries(o).map(([k, visible]) => [k, { visible }])) } }))
  // The APRS map opens fitted to what is heard: a far station to the south keeps the three close by.
  const aprs = NORTH.map(([lat, lon], i) => ({ call: `K9XY${i}`, lat: 42.5 + (lat - 42.5) / 32, lon: -89 + (lon + 89) / 32, symbolTable: '/', symbolCode: '-', lastHeardUnix: now, sourceKind: 'rf', path: [], text: '' }))
  aprs.push({ ...aprs[0], call: 'K9FAR', lat: 41.2, lon: -89 })
  const birds = NORTH.map(([lat, lon], i) => ({
    name: `B${i}`, norad: 90000 + i, lat, lon, altKm: 500, footprintKm: 2000, amateur: true, status: 'alive', classes: ['fm'],
    track: [[now - 60, lat, lon], [now + 3600, lat, lon]],
  }))
  const kinds: [string, () => Partial<ComponentProps<typeof MapView>>][] = [
    ['APRS stations', () => ({ embedded: { aprs: true }, aprs: aprs as never, aprsNowSec: now, projection: 'aeqd' })],
    ['satellites', () => {
      api.getSatellites.mockResolvedValue({ tleAgeDays: 1, usableCount: 3, agingCount: 0, heldBackCount: 0, tleFetchedAt: now, tleSource: 'mirror', birds, passes: [], excluded: [] } as never)
      layers({ sats: true })
      return { intent: 'dx', projection: 'aeqd' }
    }],
    ['decoded stations', () => ({ intent: 'dx', projection: 'aeqd', stations: ['EN56', 'EN57', 'EN47'].map((grid, i) => ({ call: `K9XY${i}`, grid, snr: -5, lastHeardSlot: 1, heardCount: 1, presence: 'active', worked: false })) as never })],
    ['live spots', () => ({ intent: 'dx', projection: 'aeqd', prop: live({ spots: NORTH.map(([lat, lon], i) => ({ call: `K9XY${i}`, lat, lon, band: '20m', heardMe: false, ageSecs: 60, approx: false, freqMhz: 14.074, mode: 'FT8', gridRarity: null })) }) })],
    ['DXpeditions', () => {
      layers({ dxped: true })
      return { intent: 'dx', projection: 'aeqd', prop: live({ dxpeditions: { workableNow: [0, 20, 340].map((bearingDeg, i) => ({ call: `K9XY${i}`, bearingDeg, distanceKm: 500, band: '20m', need: 'Atno' })), upcoming: [] } }) }
    }],
    ['parks on the air', () => {
      layers({ ota: true })
      return { intent: 'dx', projection: 'aeqd', ota: NORTH.map(([lat, lon], i) => ({ program: 'POTA', reference: `US-000${i}`, name: '', activator: `K9XY${i}`, freqMhz: 14.2, mode: 'SSB', lat, lon, approx: false, ageSecs: 30, newRef: true })) as never }
    }],
    ['your own parks', () => {
      layers({ ota: true })
      api.getPotaActivator.mockResolvedValue({ calls: [], parks: NORTH.map(([lat, lon], i) => ({ reference: `US-000${i}`, name: '', lat, lon, approx: false, activating: false, activations: 2 })) })
      return { intent: 'dx', projection: 'aeqd' }
    }],
  ]
  afterEach(() => {
    delete document.documentElement.dataset.viewport
    vi.unstubAllGlobals()
    api.getSatellites.mockResolvedValue(null)
    api.getPotaActivator.mockResolvedValue({ calls: [], parks: [] })
  })
  for (const [name, make] of kinds)
    it(`every one of the ${name}`, async () => {
      const props = make()
      // The same map with none of them: the sun, the moon and whatever else it always marks, which goes by the hour. The
      // satellites and the own parks are the map's own fetch, so that fetch is empty here and filled again below.
      api.getSatellites.mockResolvedValue(null)
      api.getPotaActivator.mockResolvedValue({ calls: [], parks: [] })
      await mount({ embedded: props.embedded, intent: props.intent, projection: props.projection, ...(props.aprs ? { aprs: [] } : {}) })
      const at = told().at
      const near = () => told().marks.filter((m) => Math.hypot(m.x - at[0], m.y - at[1]) < 90 && m.y < at[1])
      const none = near().length
      cleanup()
      make()
      await mount(props)
      await act(async () => {})
      expect(near().length - none, 'a mark for each').toBe(3)
      for (const m of near()) expect(clear(pill(), m)).toBeGreaterThan(0)
    })

  it('the whole sun, out to the edge of its glow', async () => {
    await mount({ intent: 'dx', projection: 'world' })
    // The sun's glow is the one gradient that runs from 0.6 of its disc out to `SUN_REACH` discs.
    const glow = ops.filter((o) => o.k === 'createRadialGradient').map((o) => o.a as number[]).filter((a) => Math.abs(a[5] / a[2] - SUN_REACH / 0.6) < 1e-6)
    expect(glow.length, 'the sun is on a whole-world map').toBe(1)
    const [x, y, , , , r] = glow[0]
    const sun = told().marks.filter((m) => Math.hypot(m.x - x, m.y - y) < 0.5)
    expect(Math.max(0, ...sun.map((m) => m.r))).toBeGreaterThanOrEqual(r - 1e-6)
  })

  it('the names lettered on the map', async () => {
    await mount({ embedded: { aprs: true }, aprs: aprs as never, aprsNowSec: now, projection: 'aeqd', aprsLabels: true })
    const names = lettered().filter((n) => n.startsWith('K9') || DISTANCE.test(n))
    expect(names.length).toBeGreaterThan(0)
    expect(told().words.length).toBe(names.length)
    for (const w of told().words) expect(meets(pill(), w)).toBe(false)
  })
  it('a counted circle on the APRS map, and the path of the picked station', async () => {
    const net = [0, 1, 2, 3].map((i) => ({ ...aprs[0], call: `N9ET${i}`, sourceKind: 'inet' }))
    await mount({ embedded: { aprs: true }, aprs: [...net, aprs[3], { ...aprs[1], path: [], posFrom: { atUnix: aprs[1].lastHeardUnix, how: 'heard', by: null, path: [] }, rfLast: null }] as never, selectedAprs: 'K9XY1', aprsNowSec: now, projection: 'aeqd', aprsLabels: true })
    expect(lettered()).toContain('4')
    const [x, y] = ((o) => [o.a[1], o.a[2]] as number[])(ops.find((o) => o.k === 'fillText' && o.a[0] === '4')!)
    expect(told().marks.some((m) => Math.hypot(m.x - x, m.y - y) < 1 && m.r >= 12)).toBe(true)
    for (const m of told().marks) expect(clear(pill(), m)).toBeGreaterThan(0)
    expect(lettered().some((w) => /° · direct$/.test(w))).toBe(true)
    for (const w of told().words) expect(meets(pill(), w)).toBe(false)
  })
  it('the band names of the flare rings', async () => {
    layers({ flare: true, mufBands: false })
    // The rings are named from a middling window up.
    document.documentElement.dataset.viewport = 'lg'
    const base = { intent: 'dx', projection: 'world' } as const
    await mount({ ...base, xrayLong: 1e-7 })
    expect(told().words).toEqual([])
    cleanup()
    await mount({ ...base, xrayLong: 2e-4, flareNoaa: { xrayAt: now - 60, series: [], recent: [], event: null, drap: null } })
    const bands = lettered().filter((n) => /^\d+m$/.test(n))
    expect(bands.length).toBeGreaterThan(0)
    expect(told().words.length).toBe(bands.length)
  })
  it('the grid names and the CQ zone numbers, on the cached base map too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: { cq_zone_number: 4, cq_zone_name_loc: [46, -89] } }] }) })))
    layers({ gridLabels: true, cqzones: true })
    const view = await mount({ intent: 'dx', projection: 'globe' })
    const n = told().letters!.length
    expect(n, 'the names of the fields in view, and the number').toBeGreaterThan(10)
    const zone = told().letters!.filter((b) => Math.abs(b.x1 - b.x0 - 7) < 0.01)
    expect(zone, 'the one-character box is the zone number').toHaveLength(1)
    expect(meets(pill(), zone[0])).toBe(false)
    // A redraw that keeps the base map keeps its letters: the head's colour choice repaints the markers alone.
    placing.last = null
    await act(async () => void [...view.querySelectorAll<HTMLElement>('.map-toolbar button')].find((b) => b.textContent === EN['map.colorBy.snr.label'])!.click())
    expect(told().letters).toHaveLength(n)
  })
  it('the panels standing over the map', async () => {
    // The Layers panel laid out over the place above the station; nothing else has a size.
    const rect = (x0: number, y0: number, x1: number, y1: number) => ({ left: x0, top: y0, right: x1, bottom: y1, width: x1 - x0, height: y1 - y0, x: x0, y: y0 }) as DOMRect
    let at: readonly [number, number] = [0, 0]
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.classList.contains('map-canvas-wrap')) return rect(0, 0, 900, 600)
      return this.classList.contains('map-layers') ? rect(at[0] - 60, at[1] - 60, at[0] + 60, at[1] - 12) : rect(0, 0, 0, 0)
    })
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor(private back: (e: object[]) => void) {}
      observe() {
        this.back([{}])
      }
      unobserve() {}
      disconnect() {}
    }
    await mount({ intent: 'dx', projection: 'aeqd' })
    at = [...told().at]
    cleanup()
    await mount({ intent: 'dx', projection: 'aeqd' })
    expect(told().panels).toEqual([{ x0: at[0] - 60, y0: at[1] - 60, x1: at[0] + 60, y1: at[1] - 12 }])
    expect(meets(pill(), told().panels[0])).toBe(false)
  })
})
