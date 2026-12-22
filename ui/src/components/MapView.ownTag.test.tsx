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
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))
vi.mock('../api', () => api)

import { MapView } from './MapView'

type Op = { k: string; a: unknown[]; fill: unknown }
let ops: Op[] = []
function recordingContext(canvas: HTMLCanvasElement) {
  const store: Record<string | symbol, unknown> = {}
  return new Proxy(store, {
    get: (t, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        if (k === 'clearRect') ops = []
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
/** The words written inside a filled pill (a `roundRect`), which nothing else on the map draws. */
const tags = () => {
  const at = ops.flatMap((o, i) => (o.k === 'roundRect' ? [i] : []))
  return at.map((i) => String(ops.slice(i).find((o) => o.k === 'fillText')?.a[0]))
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
  it('says both in all nine languages, the station once and whole', () => {
    for (const [lang, cat] of Object.entries({ EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT })) {
      expect(String(cat['map.from']).split('{{station}}'), lang).toHaveLength(2)
      expect(cat['map.from.none'], lang).toBeTruthy()
      if (lang !== 'EN') expect(cat['map.from.none'], lang).not.toBe(EN['map.from.none'])
    }
  })
})
