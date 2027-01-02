// @vitest-environment jsdom
//
// WHAT THE OPERATOR SEES OF THE CAPS AND OVALS ON THE 2-D MAP — the surface, not the pure functions
// (capsNow.test.ts pins those):
// - the polar cap's approximate edge is stroked dashed in violet only beside the model's shading and
//   only at a measured Kp; beside NOAA's current grid there is none, and the chip says NOAA D-RAP;
// - the cap chip gives the S level, its sources with their times, and NOAA's rule-of-thumb duration,
//   which it drops (and dims) when the proton sample is old;
// - the aurora layer turns itself on in a storm (Kp ≥ 5, or a NOAA G watch), the operator's untick
//   sticks, and nothing is fetched without one;
// - a current OVATION draws its light and its own edge; a stale or missing one draws no light and no
//   line at all, and the row and chip say why.
// Each has a control, so a test cannot pass by the map drawing nothing.
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'

// Times print in UTC and local (features/zoneTime). This file pins UTC so both sides read alike
// and the expected strings stay plain; zoneTime.test.ts proves the local side in other zones.
const ZONE_PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (ZONE_PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ZONE_PRIOR_TZ
})

const feeds = vi.hoisted(() => ({
  aurora: null as unknown,
  pca: null as unknown,
  kpForecast: { points: [] } as unknown,
  arrival: { watch: null, model: null, l1: null, rationale: null } as unknown,
}))
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => feeds.aurora),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => feeds.pca),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
  getKpForecast: vi.fn(async () => feeds.kpForecast),
  getArrivalOutlook: vi.fn(async () => feeds.arrival),
}))

import { MapView } from './MapView'
import { getAurora, getPca } from '../api'
import { t } from '../i18n'
import { kpLabel } from '../capsNow'
import { zoneStamp } from '../features/zoneTime'
import { auroraInk, auroraLightInks, inkCss } from '../alertColors'
import type { AuroraOval, DrapGrid, PcaView, PropagationSnapshot } from '../types'
import type { FlareNoaa } from '../flareNow'

vi.setConfig({ testTimeout: 15_000 })

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** Every stroke and fill a canvas took, with its ink and dash pattern at that moment. */
/** `light`: a picture laid on it (the aurora's or the cap's), its ink the color where that is strongest. */
type Mark = { op: 'stroke' | 'fill' | 'light'; ink: unknown; dash: number[] }
const marksOf = new WeakMap<HTMLCanvasElement, Mark[]>()
const pictures = new WeakMap<object, string>()
function recordingContext(canvas: HTMLCanvasElement) {
  const marks: Mark[] = []
  marksOf.set(canvas, marks)
  let dash: number[] = []
  const store: Record<string | symbol, unknown> = {}
  return new Proxy(store, {
    get: (tgt, k) => {
      if (k in tgt) return tgt[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        if (k === 'setLineDash') dash = [...(a[0] as number[])]
        if (k === 'stroke') marks.push({ op: 'stroke', ink: tgt.strokeStyle, dash })
        if (k === 'fill') marks.push({ op: 'fill', ink: tgt.fillStyle, dash })
        if (k === 'createImageData') return { data: new Uint8ClampedArray((a[0] as number) * (a[1] as number) * 4) }
        if (k === 'putImageData') {
          const { data } = a[0] as { data: Uint8ClampedArray }
          let at = 0
          for (let i = 0; i < data.length; i += 4) if (data[i + 3] > data[at + 3]) at = i
          if (data[at + 3] > 0) pictures.set(canvas, `rgb(${data.slice(at, at + 3).join(', ')})`)
          else pictures.delete(canvas)
        }
        if (k === 'drawImage' && pictures.has(a[0] as object)) marks.push({ op: 'light', ink: pictures.get(a[0] as object), dash })
        if (k === 'measureText') return { width: 0 }
        return { addColorStop() {} }
      }
    },
  })
}

const W = 600
const H = 400
const NOW = Date.UTC(2026, 9, 31, 1, 30)
const NOW_S = NOW / 1000
const CAP_INK = 'rgb(200, 110, 240)'
/** The aurora's color on a calm field, and in Kp 6's G2 storm (alertColors.ts). */
const AURORA_INK = inkCss(auroraInk(0))
const G2_INK = inkCss(auroraInk(2))

function layersOn(on: string[], off: string[] = []): void {
  const table: Record<string, { visible: boolean }> = {}
  for (const k of ['daynight', 'sunMoon', 'flare', 'heat', 'openings', 'rings', 'paths', 'txPaths', ...off]) table[k] = { visible: false }
  for (const k of on) table[k] = { visible: true }
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers: table } }))
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  localStorage.clear()
  feeds.aurora = null
  feeds.pca = null
  feeds.kpForecast = { points: [] }
  feeds.arrival = { watch: null, model: null, l1: null, rationale: null }
  vi.mocked(getAurora).mockClear()
  vi.mocked(getPca).mockImplementation(async () => feeds.pca as never)
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  const ctxs = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!ctxs.has(this)) ctxs.set(this, recordingContext(this))
    return ctxs.get(this) as RenderingContext
  })
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(W)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(H)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** A live snapshot whose Kp is `kp`, NOAA's 1-minute estimate two minutes old. */
const snap = (kp: number) =>
  ({
    source: 'live',
    asOf: NOW_S,
    spots: [],
    openings: [],
    dxpeditions: { workableNow: [] },
    spaceWx: { sfi: 150, kp, aIndex: 5, xrayClass: 'B2.0', flare: false, xrayLong: 2e-7, fetched: true, sfiAt: NOW_S - 3600, kpAt: NOW_S - 120, xrayAt: NOW_S - 60, aDay: NOW_S - 86400 },
    insights: [],
  }) as unknown as PropagationSnapshot

async function mount(over: Record<string, unknown> = {}) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(
      <MapView
        myGrid="EN52"
        myCall=""
        theme={'dark' as never}
        stations={[]}
        prop={null}
        selectedCall={null}
        onSelectCall={() => {}}
        needByCall={new Map()}
        intent="dx"
        projection="world"
        {...over}
      />,
    )
  })
  // The self-fetched layers and the feeds land a tick later.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10)
  })
  return r
}

const mapCanvas = (c: HTMLElement) => c.querySelector('.map-canvas-wrap > canvas') as HTMLCanvasElement
const marks = (c: HTMLElement) => marksOf.get(mapCanvas(c)) ?? []
const strokes = (c: HTMLElement, ink: string) => marks(c).filter((m) => m.op === 'stroke' && m.ink === ink)
/** The cap's shading: a violet light, `rgb(150–210, 80, 190–220)`. */
const capLights = (c: HTMLElement) => marks(c).filter((m) => m.op === 'light' && /^rgb\((1[5-9]\d|20\d|210), (79|8[01]), (19\d|2[01]\d|220)\)$/.test(String(m.ink)))
function pcaRow(c: HTMLElement): HTMLElement {
  return [...c.querySelectorAll('.map-layer')].find((r) => r.textContent?.includes(t('map.layer.pca.label'))) as HTMLElement
}
const capChip = (c: HTMLElement) => c.querySelector('.wx-chip-stack .pca-chip') as HTMLElement | null
const auroraChip = (c: HTMLElement) => c.querySelector('.wx-chip-stack .aurora-chip') as HTMLElement | null
function auroraRow(c: HTMLElement): HTMLElement {
  const row = [...c.querySelectorAll('.map-layer')].find((r) => r.textContent?.includes(t('map.layer.aurora.label')))
  return row as HTMLElement
}
const auroraBox = (c: HTMLElement) => auroraRow(c).querySelector('input[type="checkbox"]') as HTMLInputElement

const ring = (lat: number): [number, number][] => [[-170, lat], [-90, lat], [0, lat], [90, lat], [170, lat]]
const PCA: PcaView = {
  j10: 150,
  a30Day: 1.5,
  a30Night: 0.8,
  cutoffDeg: 60,
  points: [
    { lat: 72, lon: -100, db30: 1.4 },
    { lat: 74, lon: -60, db30: 1.2 },
  ],
  protonsAt: NOW_S - 300,
  sScale: 2,
  sepRecoveryH: 24.235,
  protonEvent: true,
  protonEventUntil: NOW_S - 300 + 30 * 60,
  protonWhy: 'held',
  edge: [ring(62), ring(-62)],
}

/** A whole-globe D-RAP grid with NOAA's polar caps at 25 MHz (0.76 dB at 30 MHz). */
function capGrid(ageS = 60): DrapGrid {
  const lats = Array.from({ length: 90 }, (_, i) => 89 - 2 * i)
  const lons = Array.from({ length: 90 }, (_, i) => -178 + 4 * i)
  const haf: number[] = []
  for (const la of lats) for (let i = 0; i < lons.length; i++) haf.push(Math.abs(la) >= 70 ? 25 : 0)
  return { validAt: NOW_S - ageS, recoveryAt: null, lats, lons, haf }
}
const lane = (drap: DrapGrid | null): FlareNoaa => ({ xrayAt: NOW_S - 60, series: [], recent: [], event: null, drap })

describe('the polar cap on the 2-D map', () => {
  it('draws the model’s approximate edge, dashed violet, at a measured Kp, and the chip says so', async () => {
    layersOn(['pca'])
    feeds.pca = PCA
    const r = await mount()
    const edge = strokes(r.container, CAP_INK)
    expect(edge.length, 'one stroke per hemisphere').toBe(2)
    expect(edge.every((s) => s.dash.join() === '4,4')).toBe(true)
    const chip = capChip(r.container)!
    expect(chip.getAttribute('data-source')).toBe('model')
    expect(chip.textContent).toContain(t('map.pca.head', { scale: 2, db: '1.4' }))
    expect(chip.textContent).toContain(t('map.pca.src.model', { protons: t('map.pca.protons', { time: '01:25 UTC · 01:25 local' }), deg: 60 }))
    expect(chip.textContent).toContain(t('map.pca.recovery', { h: 24 }))
  })

  it('without a measured Kp there is no edge, and the chip says the edge is unknown', async () => {
    layersOn(['pca'])
    feeds.pca = { ...PCA, cutoffDeg: null, edge: null }
    const r = await mount()
    expect(strokes(r.container, CAP_INK)).toEqual([])
    expect(capChip(r.container)!.textContent).toContain(t('map.pca.src.modelNoKp', { protons: t('map.pca.protons', { time: '01:25 UTC · 01:25 local' }) }))
  })

  it('beside NOAA’s current grid the cap is NOAA’s, with no approximate edge; a stale grid hands it back', async () => {
    layersOn(['pca'])
    feeds.pca = PCA
    const r = await mount({ xrayLong: 2e-7, flareNoaa: lane(capGrid()) })
    expect(strokes(r.container, CAP_INK), 'no approximate line beside NOAA’s cap').toEqual([])
    const chip = capChip(r.container)!
    expect(chip.getAttribute('data-source')).toBe('noaa')
    expect(chip.textContent).toContain(t('map.pca.src.noaa', { time: '01:29 UTC · 01:29 local', protons: t('map.pca.protons', { time: '01:25 UTC · 01:25 local' }) }))
    cleanup()
    const s = await mount({ xrayLong: 2e-7, flareNoaa: lane(capGrid(600)) })
    expect(capChip(s.container)!.getAttribute('data-source')).toBe('model')
    expect(strokes(s.container, CAP_INK).length).toBe(2)
  })

  it('a proton sample over 15 min old (still under 30) says how old, dims, and drops NOAA’s duration', async () => {
    layersOn(['pca'])
    feeds.pca = { ...PCA, protonsAt: NOW_S - 20 * 60, protonEventUntil: NOW_S + 10 * 60 }
    const r = await mount()
    const chip = capChip(r.container)!
    expect(chip.hasAttribute('data-stale')).toBe(true)
    expect(chip.textContent).toContain(t('map.pca.protonsOld', { time: '01:10 UTC · 01:10 local', ago: t('prop.opening.ago.mins', { mins: 20 }) }))
    expect(chip.textContent).not.toContain(t('map.pca.recovery', { h: 24 }))
  })

  it('a proton reading 30 min old or more draws no cap, no edge and no chip, from either source; the row says how old', async () => {
    for (const lane0 of [null, lane(capGrid())]) {
      layersOn(['pca'])
      feeds.pca = { ...PCA, protonsAt: NOW_S - 7200, protonEvent: false, protonEventUntil: null, protonWhy: 'stale' }
      const r = await mount({ xrayLong: 2e-7, flareNoaa: lane0 })
      expect(capLights(r.container), 'no cap shading').toEqual([])
      expect(strokes(r.container, CAP_INK), 'no cap edge').toEqual([])
      expect(capChip(r.container), 'no "S2 proton event" chip').toBeNull()
      expect(pcaRow(r.container).textContent).toContain(t('map.layer.pca.stale', { time: zoneStamp(NOW_S - 7200) }))
      cleanup()
    }
  })

  it('an undated proton reading draws nothing, and the row says it has no time', async () => {
    layersOn(['pca'])
    feeds.pca = { ...PCA, protonsAt: null, protonEvent: false, protonEventUntil: null, protonWhy: 'undated' }
    const r = await mount({ xrayLong: 2e-7, flareNoaa: lane(capGrid()) })
    expect(capLights(r.container)).toEqual([])
    expect(capChip(r.container)).toBeNull()
    expect(pcaRow(r.container).textContent).toContain(t('map.layer.pca.undated'))
  })

  it('CONTROL — a fresh reading draws the cap shading and its chip', async () => {
    layersOn(['pca'])
    feeds.pca = PCA
    const r = await mount()
    expect(capLights(r.container).length).toBeGreaterThan(0)
    expect(capChip(r.container)).not.toBeNull()
  })

  it('a quiet sky (fresh, below S1) has no cap chip and no cap, even beside NOAA’s grid with a polar excess; the row says so', async () => {
    for (const lane0 of [null, lane(capGrid())]) {
      layersOn(['pca'])
      // the model's sub-S1 points and a grid excess are both there, and neither may be drawn as protons
      feeds.pca = { ...PCA, j10: 0.3, sScale: 0, sepRecoveryH: null, protonEvent: false, protonEventUntil: null, protonWhy: 'quiet' }
      const r = await mount({ xrayLong: 2e-7, flareNoaa: lane0 })
      expect(capChip(r.container)).toBeNull()
      expect(capLights(r.container)).toEqual([])
      expect(strokes(r.container, CAP_INK)).toEqual([])
      expect(pcaRow(r.container).textContent).toContain(t('map.layer.pca.quiet'))
      cleanup()
    }
  })
})

const LATS = Array.from({ length: 24 }, () => 60)
const OVAL: AuroraOval = {
  points: [{ lat: 66, lon: -100, prob: 50 }],
  observedAt: NOW_S - 20 * 60,
  forecastAt: NOW_S + 40 * 60,
  edge: { north: LATS, south: LATS.map((l) => -l) },
}
const auroraLights = (c: HTMLElement) => marks(c).filter((m) => m.op === 'light')
const bodyInk = (g: number) => inkCss(auroraLightInks(g, false).low)

describe('the aurora layer turns itself on in a storm', () => {
  it('Kp ≥ 5 turns it on (unsaved), fetches OVATION, and the chip says why', async () => {
    layersOn([])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(6) })
    expect(auroraBox(r.container).checked).toBe(true)
    expect(getAurora).toHaveBeenCalled()
    expect(auroraRow(r.container).textContent).toContain(t('map.layer.aurora.auto'))
    expect(auroraChip(r.container)!.textContent).toContain(
      t('map.aurora.chip.storm', { why: kpLabel({ kp: 6, source: 'estimated', at: NOW_S - 120 }) }),
    )
    // the operator's own choice is untouched
    expect(JSON.parse(localStorage.getItem('nexus.connect.intents')!).dx.layers.aurora?.visible ?? false).toBe(false)
  })

  it('the operator’s untick during the storm sticks', async () => {
    layersOn([])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(6) })
    await act(async () => {
      fireEvent.click(auroraBox(r.container))
    })
    expect(auroraBox(r.container).checked).toBe(false)
    expect(auroraChip(r.container)).toBeNull()
    const asked = vi.mocked(getAurora).mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11 * 60_000)
    })
    expect(vi.mocked(getAurora).mock.calls.length, 'no more OVATION asks').toBe(asked)
    expect(auroraBox(r.container).checked).toBe(false)
  })

  it('a NOAA G watch in force turns it on too', async () => {
    layersOn([])
    feeds.aurora = OVAL
    feeds.arrival = { watch: { serial: 7, code: 'WATA20', issued: NOW_S - 3600, days: [], comment: null, window: null, maxG: 2 }, model: null, l1: null, rationale: null }
    const r = await mount({ prop: snap(3) })
    expect(auroraBox(r.container).checked).toBe(true)
    expect(auroraChip(r.container)!.textContent).toContain(t('map.aurora.chip.storm', { why: t('map.aurora.why.watch', { g: 2 }) }))
  })

  it('CONTROL — Kp 4.67 and no watch: off, and OVATION is never asked', async () => {
    layersOn([])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(4.67) })
    expect(auroraBox(r.container).checked).toBe(false)
    expect(getAurora).not.toHaveBeenCalled()
  })
})

// #496 — the Satellites detail's small globe is an EMBEDDED map: a clean planet and the bird. In a
// storm watch the aurora layer turned itself on there and the space-weather chips sat over the
// track. The embedded map takes neither; the Connect map is unchanged (the control half).
describe('the embedded satellite globe carries no space-weather overlays (#496)', () => {
  const watch = () => {
    feeds.aurora = OVAL
    // A window in force, so NOAA's storm-watch chip has something to say.
    feeds.arrival = { watch: { serial: 7, code: 'WATA20', issued: NOW_S - 3600, days: [], comment: null, window: [NOW_S - 3600, NOW_S + 2 * 86_400], maxG: 2 }, model: null, l1: null, rationale: null }
  }

  it('in a G watch at Kp 6: no aurora, no OVATION fetch, and no chip stack over the globe', async () => {
    layersOn([])
    watch()
    const r = await mount({ prop: snap(6), embedded: { focusSat: 'ISS' } })
    expect(getAurora, 'the storm turned the aurora on in the sat globe').not.toHaveBeenCalled()
    expect(r.container.querySelector('.wx-chip-stack'), 'space-weather chips over the sat globe').toBeNull()
    expect(r.container.querySelector('.aurora-chip')).toBeNull()
  })

  it('CONTROL — the same storm on the Connect map: the aurora comes on and the chips show', async () => {
    layersOn([])
    watch()
    const r = await mount({ prop: snap(6) })
    expect(getAurora).toHaveBeenCalled()
    const stack = r.container.querySelector('.wx-chip-stack')
    expect(stack).not.toBeNull()
    expect(stack!.querySelector('.aurora-chip')).not.toBeNull()
    expect(stack!.querySelector('.arrival-chip'), 'the storm-watch chip').not.toBeNull()
  })
})

describe('closing a card on the map', () => {
  const xs = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('.wx-card-x')]
  const xOf = (chip: HTMLElement) => chip.parentElement!.querySelector('.wx-card-x')!
  const again = async (r: { unmount: () => void }, over: Record<string, unknown>) => {
    r.unmount()
    return mount(over)
  }

  it('closing the aurora card leaves the aurora on: the box ticked, the oval drawn', async () => {
    layersOn([])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(6) })
    await act(async () => void fireEvent.click(xOf(auroraChip(r.container)!)))
    expect(auroraChip(r.container)).toBeNull()
    expect(auroraBox(r.container).checked).toBe(true)
    expect(strokes(r.container, G2_INK).length).toBeGreaterThan(0)
  })

  it('the aurora card comes back for a stronger Kp, not for the same G level, nor for a watch while a storm Kp is named', async () => {
    layersOn([])
    feeds.aurora = OVAL
    let r = await mount({ prop: snap(6) })
    await act(async () => void fireEvent.click(xOf(auroraChip(r.container)!)))
    r = await again(r, { prop: snap(6.67) })
    expect(auroraChip(r.container), 'still G2').toBeNull()
    feeds.arrival = { watch: { serial: 8, code: 'WATA50', issued: NOW_S, days: [], comment: null, window: null, maxG: 3 }, model: null, l1: null, rationale: null }
    r = await again(r, { prop: snap(6.67) })
    expect(auroraChip(r.container), 'the Kp is what the card names').toBeNull()
    r = await again(r, { prop: snap(7) })
    expect(auroraChip(r.container), 'G3').not.toBeNull()
  })

  it('the proton card comes back for a higher S level', async () => {
    layersOn(['pca'])
    feeds.pca = PCA
    let r = await mount()
    expect(xs(r.container).length).toBe(1)
    await act(async () => void fireEvent.click(xs(r.container)[0]))
    r = await again(r, {})
    expect(capChip(r.container)).toBeNull()
    feeds.pca = { ...PCA, sScale: 3 }
    r = await again(r, {})
    expect(capChip(r.container)).not.toBeNull()
  })
})

describe('the aurora oval: OVATION while current, nothing when it is stale or missing', () => {
  it('a current OVATION draws its light and its own edge, solid', async () => {
    layersOn(['aurora'])
    feeds.aurora = OVAL
    const r = await mount()
    const edge = strokes(r.container, AURORA_INK)
    expect(edge.length).toBe(2)
    expect(edge.every((s) => s.dash.length === 0)).toBe(true)
    expect(new Set(auroraLights(r.container).map((m) => m.ink)), 'green, as its edge').toEqual(new Set([bodyInk(0)]))
    expect(auroraChip(r.container), 'no chip on a quiet night with a current forecast').toBeNull()
  })

  it('takes the storm’s color, as the 3-D globe does: a watch over a quiet field is calm, Kp 6 is not', async () => {
    layersOn(['aurora'])
    feeds.aurora = OVAL
    feeds.arrival = { watch: { serial: 8, code: 'WATA50', issued: NOW_S, days: [], comment: null, window: null, maxG: 4 }, model: null, l1: null, rationale: null }
    let r = await mount()
    expect(strokes(r.container, AURORA_INK).length).toBe(2)
    expect(auroraChip(r.container)!.style.borderLeftColor).toBe(AURORA_INK)
    r.unmount()
    r = await mount({ prop: snap(6) })
    expect(strokes(r.container, G2_INK).length).toBe(2)
    expect(strokes(r.container, AURORA_INK)).toEqual([])
    expect(new Set(auroraLights(r.container).map((m) => m.ink))).toEqual(new Set([bodyInk(2)]))
    expect(bodyInk(2), 'CONTROL').not.toBe(bodyInk(0))
  })

  it('a stale OVATION draws no oval line and no light, in a storm too; the row and chip say it is out of date', async () => {
    layersOn(['aurora'])
    const f = NOW_S - 3600
    feeds.aurora = { ...OVAL, forecastAt: f }
    const r = await mount({ prop: snap(6) })
    expect(strokes(r.container, G2_INK)).toEqual([])
    expect(auroraLights(r.container)).toEqual([])
    expect(auroraRow(r.container).textContent).toContain(t('map.layer.aurora.stale', { time: zoneStamp(f) }))
    expect(auroraChip(r.container)!.textContent).toContain(t('map.aurora.chip.stale', { time: '00:30 UTC · 00:30 local' }))
  })

  it('no OVATION forecast at all draws nothing, and says so', async () => {
    layersOn(['aurora'])
    feeds.aurora = { points: [], observedAt: null, forecastAt: null, edge: { north: [], south: [] } }
    const r = await mount()
    expect(strokes(r.container, AURORA_INK)).toEqual([])
    expect(auroraLights(r.container)).toEqual([])
    expect(auroraRow(r.container).textContent).toContain(t('map.layer.aurora.none'))
    expect(auroraChip(r.container)!.textContent).toContain(t('map.aurora.chip.none'))
  })
})

describe('round 3: the storm rule and the untick, on the 2-D map', () => {
  // A 3-hour period NOAA measured, which ended 90 minutes ago.
  const START = NOW_S - 90 * 60 - 3 * 3600
  const measured = (kp: number) => ({ points: [{ timeUnix: START, kp, kind: 'observed', noaaScale: null }] })

  it('an operator who had the aurora on and unticks it during a storm gets it off in one click, and it stays off', async () => {
    layersOn(['aurora'])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(6) })
    expect(auroraBox(r.container).checked).toBe(true)
    await act(async () => {
      fireEvent.click(auroraBox(r.container))
    })
    expect(auroraBox(r.container).checked).toBe(false)
    // across the next OVATION poll and the 60 s clock: what is drawn from here on has no oval
    marks(r.container).length = 0
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11 * 60_000)
    })
    expect(auroraBox(r.container).checked).toBe(false)
    expect(marks(r.container).length, 'CONTROL: the map redrew').toBeGreaterThan(0)
    expect(strokes(r.container, AURORA_INK)).toEqual([])
    expect(auroraLights(r.container)).toEqual([])
  })

  it('measured Kp 4 (a period that ended 90 min ago) and an estimate of 6.3: the storm turns the layer on, said as the estimate', async () => {
    layersOn([])
    feeds.aurora = OVAL
    feeds.kpForecast = measured(4)
    const r = await mount({ prop: snap(6.3) })
    expect(auroraBox(r.container).checked).toBe(true)
    expect(auroraChip(r.container)!.textContent).toContain(
      t('map.aurora.chip.storm', { why: kpLabel({ kp: 6.3, source: 'estimated', at: NOW_S - 120 }) }),
    )
  })

  it('CONTROL — measured Kp 6 and an estimate of 3: on, said as NOAA’s measurement', async () => {
    layersOn([])
    feeds.aurora = OVAL
    feeds.kpForecast = measured(6)
    const r = await mount({ prop: snap(3) })
    expect(auroraBox(r.container).checked).toBe(true)
    expect(auroraChip(r.container)!.textContent).toContain(
      t('map.aurora.chip.storm', { why: kpLabel({ kp: 6, source: 'measured', at: START, until: START + 3 * 3600 }) }),
    )
  })

  it('an older station’s dated oval an hour past its forecast time draws no light, and says it is out of date', async () => {
    layersOn(['aurora'])
    feeds.aurora = { points: [{ lat: 66, lon: -100, prob: 50 }], observedAt: NOW_S - 4000, forecastAt: NOW_S - 3600 }
    const r = await mount()
    expect(auroraLights(r.container)).toEqual([])
    expect(auroraRow(r.container).textContent).toContain(t('map.layer.aurora.stale', { time: zoneStamp(NOW_S - 3600) }))
    expect(auroraChip(r.container)!.textContent).toContain(t('map.aurora.chip.stale', { time: '00:30 UTC · 00:30 local' }))
  })

  it('an older station’s UNDATED oval draws no light, and says its time is unknown', async () => {
    layersOn(['aurora'])
    feeds.aurora = { points: [{ lat: 66, lon: -100, prob: 50 }], observedAt: null, forecastAt: null }
    const r = await mount()
    expect(auroraLights(r.container)).toEqual([])
    expect(strokes(r.container, AURORA_INK)).toEqual([])
    expect(auroraRow(r.container).textContent).toContain(t('map.layer.aurora.undated'))
    expect(auroraChip(r.container)!.textContent).toContain(t('map.aurora.chip.undated'))
  })

  it('on the 2-D globe too: an undated oval draws no light and no line, and says its time is unknown', async () => {
    layersOn(['aurora'])
    feeds.aurora = { points: [{ lat: 66, lon: -100, prob: 50 }], observedAt: null, forecastAt: null, edge: { north: LATS, south: LATS } }
    const r = await mount({ projection: 'globe' })
    expect(auroraLights(r.container)).toEqual([])
    expect(strokes(r.container, AURORA_INK)).toEqual([])
    expect(auroraChip(r.container)!.textContent).toContain(t('map.aurora.chip.undated'))
    cleanup()
    // CONTROL: the same oval dated and current draws its light and its edge on the 2-D globe
    feeds.aurora = { points: [{ lat: 66, lon: -100, prob: 50 }], observedAt: NOW_S - 1200, forecastAt: NOW_S + 1800, edge: { north: LATS, south: LATS } }
    const c = await mount({ projection: 'globe' })
    expect(auroraLights(c.container).length).toBeGreaterThan(0)
    expect(strokes(c.container, AURORA_INK).length).toBeGreaterThan(0)
  })

  it('CONTROL — the same older-station oval with a current forecast time draws its light', async () => {
    layersOn(['aurora'])
    feeds.aurora = { points: [{ lat: 66, lon: -100, prob: 50 }], observedAt: NOW_S - 1200, forecastAt: NOW_S + 1800 }
    const r = await mount()
    expect(auroraLights(r.container).length).toBeGreaterThan(0)
  })
})

describe('round 4: one untick for the whole storm, on every map', () => {
  const view = (kp: number) => (
    <MapView myGrid="EN52" myCall="" theme={'dark' as never} stations={[]} prop={snap(kp)} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection="world" />
  )

  it('P7: an untick of the storm’s layer survives a remount during the same storm', async () => {
    layersOn([])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(6) })
    await act(async () => {
      fireEvent.click(auroraBox(r.container))
    })
    expect(auroraBox(r.container).checked).toBe(false)
    cleanup()
    const r2 = await mount({ prop: snap(6) })
    expect(auroraBox(r2.container).checked, 'the storm is still on; the operator unticked it').toBe(false)
  })

  it('P7b: the same when the operator had turned the layer on', async () => {
    layersOn(['aurora'])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(6) })
    await act(async () => {
      fireEvent.click(auroraBox(r.container))
    })
    cleanup()
    const r2 = await mount({ prop: snap(6) })
    expect(auroraBox(r2.container).checked).toBe(false)
  })

  it('P9: the storm ends with the map on screen; the next storm turns the layer on again', async () => {
    layersOn([])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(6) })
    await act(async () => {
      fireEvent.click(auroraBox(r.container))
    })
    await act(async () => {
      r.rerender(view(3))
    })
    expect(auroraBox(r.container).checked).toBe(false)
    await act(async () => {
      r.rerender(view(6))
    })
    expect(auroraBox(r.container).checked, 'a new storm, no untick yet').toBe(true)
  })

  it('a map that mounts before its data has arrived keeps the storm’s untick', async () => {
    layersOn([])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(6) })
    await act(async () => {
      fireEvent.click(auroraBox(r.container))
    })
    cleanup()
    const r2 = await mount({ prop: null })
    await act(async () => {
      r2.rerender(view(6))
    })
    expect(auroraBox(r2.container).checked).toBe(false)
  })

  it('an untick on a quiet day does not stop the next storm turning the layer on', async () => {
    layersOn(['aurora'])
    feeds.aurora = OVAL
    const r = await mount({ prop: snap(3) })
    await act(async () => {
      fireEvent.click(auroraBox(r.container))
    })
    expect(auroraBox(r.container).checked).toBe(false)
    await act(async () => {
      r.rerender(view(6))
    })
    expect(auroraBox(r.container).checked, 'the storm turns it on').toBe(true)
  })
})

describe('round 6: the held event ends on this clock, and the row says the shack’s reason', () => {
  it('K1: a held S2 whose later polls all fail goes at its until (30 min after the reading), not hours later', async () => {
    layersOn(['pca'])
    // read 25 min ago; held until 5 min from now
    feeds.pca = { ...PCA, protonsAt: NOW_S - 25 * 60, protonEventUntil: NOW_S + 5 * 60 }
    const r = await mount()
    expect(capChip(r.container), 'CONTROL: held at 25 min').not.toBeNull()
    vi.mocked(getPca).mockImplementation(async () => {
      throw new Error('link down')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60_000)
    })
    expect(capChip(r.container), 'CONTROL: still held at 29 min').not.toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000)
    })
    expect(capChip(r.container), 'gone at 31 min, with no new answer').toBeNull()
    marks(r.container).length = 0
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 3600_000)
    })
    expect(capChip(r.container), 'and still gone 2 h on').toBeNull()
    expect(marks(r.container).length, 'CONTROL: the map redrew').toBeGreaterThan(0)
    expect(capLights(r.container)).toEqual([])
    expect(pcaRow(r.container).textContent).toContain(t('map.layer.pca.stale', { time: zoneStamp(NOW_S - 25 * 60) }))
  })

  it('K3: an older station (no flag, no reason) with a fresh S2: nothing drawn, and not called out of date', async () => {
    layersOn(['pca'])
    feeds.pca = { ...PCA, protonEvent: undefined, protonEventUntil: undefined, protonWhy: undefined }
    const r = await mount({ xrayLong: 2e-7, flareNoaa: lane(capGrid()) })
    expect(capChip(r.container)).toBeNull()
    expect(capLights(r.container)).toEqual([])
    expect(pcaRow(r.container).textContent).toContain(t('map.layer.pca.unknown'))
    expect(pcaRow(r.container).textContent).not.toContain(t('map.layer.pca.stale', { time: zoneStamp(NOW_S - 300) }))
  })

  it('a reading dated 3 min ahead of the clock: nothing drawn, and the row says it is dated ahead', async () => {
    layersOn(['pca'])
    feeds.pca = { ...PCA, protonsAt: NOW_S + 180, protonEvent: false, protonEventUntil: null, protonWhy: 'ahead' }
    const r = await mount()
    expect(capChip(r.container)).toBeNull()
    expect(capLights(r.container)).toEqual([])
    expect(pcaRow(r.container).textContent).toContain(t('map.layer.pca.ahead', { time: zoneStamp(NOW_S + 180) }))
  })
})

describe('round 7: the held event goes AT its until, not at the next 60 s tick', () => {
  it('until 30 s after a tick, polls failing: held 1 s before, gone 1 s after', async () => {
    layersOn(['pca'])
    // the 60 s clock ticks at +60 s, +120 s …; until falls at +90 s, between two ticks
    feeds.pca = { ...PCA, protonsAt: NOW_S + 90 - 30 * 60, protonEventUntil: NOW_S + 90 }
    const r = await mount()
    vi.mocked(getPca).mockImplementation(async () => {
      throw new Error('link down')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(89_000 - 10)
    })
    expect(capChip(r.container), 'held at until − 1 s').not.toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(capChip(r.container), 'gone at until + 1 s, before the next tick').toBeNull()
    expect(pcaRow(r.container).textContent).toContain(t('map.layer.pca.stale', { time: zoneStamp(NOW_S + 90 - 30 * 60) }))
  })
})

describe('a big-event day on a narrow map: two chips and "+N more"', () => {
  const WATCH_IN_FORCE = {
    watch: { serial: 7, code: 'WATA20', issued: NOW_S - 3600, days: [], comment: null, window: [NOW_S - 3600, NOW_S + 86_400], maxG: 2 },
    model: null,
    l1: null,
    rationale: null,
  }
  const stackOf = (c: HTMLElement) => c.querySelector('.wx-chip-stack') as HTMLElement
  const more = (c: HTMLElement) => stackOf(c).querySelector('.wx-chip-more') as HTMLButtonElement | null

  it('a proton event, a storm and a watch at once: the cap and aurora chips show, the watch is behind "+1 more"', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    layersOn(['pca'])
    feeds.pca = PCA
    feeds.aurora = OVAL
    feeds.arrival = WATCH_IN_FORCE
    const r = await mount({ prop: snap(6) })
    expect(capChip(r.container)).not.toBeNull()
    expect(auroraChip(r.container)).not.toBeNull()
    expect(stackOf(r.container).querySelector('.arrival-chip')).toBeNull()
    expect(more(r.container)!.textContent).toBe(t('map.wx.more', { n: 1 }))
    fireEvent.click(more(r.container)!)
    await act(async () => {})
    const dialog = document.querySelector('.ui-dialog.wx-more-dialog')!
    expect(dialog.querySelector('.arrival-chip')!.textContent).toContain('G2 watch')
  })

  it('CONTROL — the same sky on a wide map shows all three chips and no "+N more"', async () => {
    layersOn(['pca'])
    feeds.pca = PCA
    feeds.aurora = OVAL
    feeds.arrival = WATCH_IN_FORCE
    const r = await mount({ prop: snap(6) })
    expect(capChip(r.container)).not.toBeNull()
    expect(auroraChip(r.container)).not.toBeNull()
    expect(stackOf(r.container).querySelector('.arrival-chip')).not.toBeNull()
    expect(more(r.container)).toBeNull()
  })
})
