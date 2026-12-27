// @vitest-environment jsdom
//
// THE STATION THE 2-D MAP FOLLOWS: the line and the mark for a contact, a selection that is only a spot, or the
// Logbook's row; the layer that leaves out every other station; and each layer's tip and its reason for drawing
// nothing. MapView is the REAL component; each canvas records the words it writes (a call by a marker).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'

vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
  rotatorBearingToCall: vi.fn(async () => {
    throw 'unknownStation'
  }),
}))

import { MapView, invalidateCssVarCache } from './MapView'
import * as api from '../api'
import * as ribbon from '../features/pathRibbon'
import { DEFAULT_LAYERS, intentMapLayers, withoutOthers, type LayerKey } from '../features/mapLayerTable'
import { publishStation, seatOf } from '../features/mapStation'
import { MAP_LAYERS } from '../features/conditions/mapLayers'
import { t } from '../i18n'
import type { MapSpot, PropagationSnapshot, Station } from '../types'

vi.setConfig({ testTimeout: 15_000 })

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** What each canvas was asked to write since it was last cleared: a redraw starts the list again. */
const wordsOf = new WeakMap<HTMLCanvasElement, string[]>()
function recordingContext(canvas: HTMLCanvasElement) {
  wordsOf.set(canvas, [])
  const store: Record<string | symbol, unknown> = {}
  return new Proxy(store, {
    get: (tgt, k) => {
      if (k in tgt) return tgt[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        if (k === 'clearRect') wordsOf.set(canvas, [])
        if (k === 'fillText') wordsOf.get(canvas)!.push(String(a[0]))
        if (k === 'measureText') return { width: 0 }
        return { addColorStop() {} }
      }
    },
  })
}

const NOW = Date.UTC(2026, 9, 30, 18, 0)
beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  localStorage.clear()
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  invalidateCssVarCache()
  const ctxs = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!ctxs.has(this)) ctxs.set(this, recordingContext(this))
    return ctxs.get(this) as RenderingContext
  })
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  invalidateCssVarCache()
})

const JA = { call: 'JA1XYZ', grid: 'PM95', snr: -10, lastHeardSlot: 1, heardCount: 2, presence: 'active', worked: false } as unknown as Station
const DL = { call: 'DL1ABC', lat: 51, lon: 7, band: '20m', heardMe: true, ageSecs: 60, approx: false, freqMhz: 14.074, mode: 'FT8', entity: 'Germany' } as unknown as MapSpot
const PROP = { source: 'live', asOf: 1, spots: [DL], openings: [], dxpeditions: { workableNow: [] } } as unknown as PropagationSnapshot

async function map(over: Partial<Parameters<typeof MapView>[0]> = {}) {
  let r!: ReturnType<typeof render>
  const el = (o: Partial<Parameters<typeof MapView>[0]>) => (
    <MapView
      myGrid="EN52"
      myCall=""
      theme={'dark' as never}
      stations={[JA]}
      prop={PROP}
      selectedCall={null}
      onSelectCall={() => {}}
      needByCall={new Map()}
      intent="dx"
      projection="world"
      {...over}
      {...o}
    />
  )
  await act(async () => {
    r = render(el({}))
  })
  await act(async () => {})
  return {
    r,
    again: (o: Partial<Parameters<typeof MapView>[0]>) => act(async () => r.rerender(el(o))),
    words: () => wordsOf.get(r.container.querySelector('.map-canvas-wrap > canvas') as HTMLCanvasElement) ?? [],
    card: () => r.container.querySelector('.map-path')?.textContent ?? '',
    row: (k: LayerKey) =>
      [...r.container.querySelectorAll<HTMLElement>('.map-layer')].find((d) => d.querySelector('label')?.textContent === MAP_LAYERS.find((l) => l.flat === k)!.label()) ?? null,
  }
}
const tell = (...a: Parameters<typeof publishStation>) => act(async () => publishStation(...a))
const aim = (to: 'grid' | 'country') => ({ pointed: { bearing: 45, to, grid: null, country: 'Germany' }, km: 7000 }) as never

describe('the station the 2-D map follows', () => {
  it('draws the line to the contact, marks it, and drops both when it ends', async () => {
    const m = await map()
    expect(m.card()).toBe('')
    await tell('contact', seatOf('VK2ABC', 'QF56'))
    expect(m.card()).toContain('VK2ABC')
    expect(m.card()).toContain('°')
    expect(m.words()).toContain('VK2ABC')
    await tell('contact', null)
    expect(m.card()).toBe('')
    expect(m.words()).not.toContain('VK2ABC')
  })

  it('draws it to a selected station that is only a spot, never decoded here', async () => {
    const m = await map({ selectedCall: 'DL1ABC' })
    expect(m.card()).toContain('DL1ABC')
    expect(m.card()).toContain('°')
  })

  it('draws it to the Logbook’s row by the grid in the log', async () => {
    const m = await map()
    await tell('log', seatOf('ZL1AA', 'RF73'))
    expect(m.card()).toContain('ZL1AA')
    expect(m.card()).toContain('°')
  })

  it('writes the call once where the station is also decoded', async () => {
    const m = await map()
    await tell('contact', seatOf('JA1XYZ', 'PM95'))
    expect(m.words().filter((w) => w === 'JA1XYZ')).toHaveLength(1)
  })

  it('asks the station where a call without a grid is, and says when only its country is known', async () => {
    vi.mocked(api.rotatorBearingToCall).mockResolvedValue(aim('country'))
    const m = await map()
    await tell('contact', seatOf('DL9ZZ'))
    await act(async () => {})
    expect(api.rotatorBearingToCall).toHaveBeenCalledWith('DL9ZZ')
    expect(m.card()).toContain('45°')
    expect(m.card()).toContain(t('map.path.approx'))
    vi.mocked(api.rotatorBearingToCall).mockRejectedValue('unknownStation')
    await tell('contact', seatOf('Q0QQQ'))
    await act(async () => {})
    expect(m.card()).toContain(t('map.path.noPosition'))
    expect(m.card()).not.toContain('°')
  })

  it('says nothing of a position while the station is still being asked for it', async () => {
    vi.mocked(api.rotatorBearingToCall).mockReturnValue(new Promise(() => {}))
    const m = await map()
    await tell('contact', seatOf('DL8YY'))
    expect(api.rotatorBearingToCall).toHaveBeenCalledWith('DL8YY')
    expect(m.card()).toBe('')
    expect(m.row('paths')!.querySelector('.map-layer-note')).toBeNull()
  })

  it('a pick on this map alone gives way to a later contact, and comes back when that ends', async () => {
    const m = await map({ selectedCall: 'DL1ABC' })
    expect(m.card()).toContain('DL1ABC')
    await tell('contact', seatOf('VK2ABC', 'QF56'))
    expect(m.card()).toContain('VK2ABC')
    // The map drawn afresh (Flat to 3D and back) is no new pick.
    m.r.unmount()
    const again = await map({ selectedCall: 'DL1ABC' })
    expect(again.card()).toContain('VK2ABC')
    await tell('contact', null)
    expect(again.card()).toContain('DL1ABC')
    // …and a pick made after the contact leads.
    await tell('contact', seatOf('VK2ABC', 'QF56'))
    vi.advanceTimersByTime(5)
    await again.again({ selectedCall: 'JA1XYZ' })
    expect(again.card()).toContain('JA1XYZ')
  })

  it('draws the selection’s line in its outlook’s inks, and nobody else’s', async () => {
    const outlook = {} as never
    const real = ribbon.ribbonFor
    const seen = vi.spyOn(ribbon, 'ribbonFor').mockImplementation((a, b) => real(a, b, null))
    const m = await map({ selectedCall: 'DL1ABC', outlook })
    expect(seen.mock.lastCall![2]).toBe(outlook)
    await tell('contact', seatOf('VK2ABC', 'QF56'))
    expect(m.card()).toContain('VK2ABC')
    expect(seen.mock.lastCall![2]).toBeNull()
  })

  it('a map inside another screen follows nobody and asks nothing', async () => {
    vi.mocked(api.rotatorBearingToCall).mockClear()
    const m = await map({ embedded: { focusSat: 'X' } })
    await tell('contact', seatOf('DL7XX'))
    expect(m.card()).toBe('')
    expect(api.rotatorBearingToCall).not.toHaveBeenCalled()
  })
})

describe('Only the station you work', () => {
  it('leaves the other stations out, keeps the ticks, and gives them back', async () => {
    // A needed station wears its call on the map, so the words say whether it is drawn.
    const m = await map({ selectedCall: 'DL1ABC', needByCall: new Map([['JA1XYZ', 'NewEntity']]) as never })
    expect(m.words()).toContain('JA1XYZ')
    const tick = m.row('onlyStation')!.querySelector<HTMLInputElement>('input[type=checkbox]')!
    await act(async () => void fireEvent.click(tick))
    expect(m.words()).not.toContain('JA1XYZ')
    expect(m.words()).toContain('DL1ABC')
    expect(m.row('stations')!.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(true)
    expect(m.row('stations')!.textContent).toContain(t('map.layer.why.hidden'))
    await act(async () => void fireEvent.click(tick))
    expect(m.words()).toContain('JA1XYZ')
  })

  it('leaves out every layer made of other stations, and stores the operator’s own ticks', async () => {
    const m = await map({ selectedCall: 'DL1ABC' })
    const others = ['liveSpots', 'stations', 'txPaths', 'rxPaths', 'dxped', 'ota', 'aprs', 'heat'] as const
    for (const k of [...others, 'onlyStation'] as const) {
      const box = m.row(k)!.querySelector<HTMLInputElement>('input[type=checkbox]')!
      if (!box.checked) await act(async () => void fireEvent.click(box))
    }
    for (const k of others) expect(m.row(k)!.querySelector('.map-layer-note')?.textContent, k).toBe(t('map.layer.why.hidden'))
    const stored = intentMapLayers('dx')
    const drawn = withoutOthers(stored)
    for (const k of others) expect([k, stored[k].visible, drawn[k].visible]).toEqual([k, true, false])
  })

  it('with nobody to show, the map says so', async () => {
    const m = await map()
    await act(async () => void fireEvent.click(m.row('onlyStation')!.querySelector('input[type=checkbox]')!))
    expect(m.r.container.querySelector('.map-empty-hint')?.textContent).toBe(t('map.onlyStation.nobody'))
  })
})

describe('the 2-D Layers panel', () => {
  it('gives every layer a tip', async () => {
    const m = await map()
    const tips = [...m.r.container.querySelectorAll<HTMLElement>('.map-layer[title]')].map((d) => d.title)
    for (const k of Object.keys(DEFAULT_LAYERS)) expect(tips).toContain(MAP_LAYERS.find((l) => l.flat === k)!.tip())
  })

  it('says beside a layer that is on why it draws nothing, tells the host, and falls silent when it draws', async () => {
    const heard = vi.fn()
    const m = await map({ prop: { ...PROP, spots: [] }, stations: [], onLayerNotes: heard })
    expect(m.row('liveSpots')!.textContent).toContain(t('map.layer.why.noSpots'))
    expect(m.row('paths')!.textContent).toContain(t('map.layer.why.noStation'))
    expect(heard.mock.lastCall![0].liveSpots).toBe(t('map.layer.why.noSpots'))
    await m.again({ prop: PROP, stations: [JA], selectedCall: 'DL1ABC' })
    expect(m.row('liveSpots')!.querySelector('.map-layer-note')).toBeNull()
    expect(m.row('paths')!.querySelector('.map-layer-note')).toBeNull()
    expect(heard.mock.lastCall![0].liveSpots).toBeUndefined()
  })

  it('says so when the station answers that it has no proton reading, and no satellites', async () => {
    const heard = vi.fn()
    const m = await map({ onLayerNotes: heard })
    for (const k of ['pca', 'sats'] as const) {
      const box = m.row(k)!.querySelector<HTMLInputElement>('input[type=checkbox]')!
      if (!box.checked) await act(async () => void fireEvent.click(box))
    }
    expect(m.row('pca')!.textContent).toContain(t('map.layer.pca.none'))
    expect(m.row('sats')!.textContent).toContain(t('map.layer.why.noSats'))
    // Not answered yet is not "none".
    vi.mocked(api.getPca).mockReturnValue(new Promise(() => {}))
    const box = m.row('pca')!.querySelector<HTMLInputElement>('input[type=checkbox]')!
    await act(async () => void fireEvent.click(box))
    await act(async () => void fireEvent.click(box))
    expect(box.checked).toBe(true)
    expect(m.row('pca')!.querySelector('.map-layer-note')?.textContent).toBe(t('map.layer.why.noData'))
    vi.mocked(api.getPca).mockResolvedValue(null)
  })

  // Before the first answer, offline, and with no feed answering at all: nothing is known, and no row says otherwise.
  for (const [name, prop] of [
    ['before the first answer', null],
    ['offline', { ...PROP, source: 'offline', spots: [] }],
    ['with a feed missing', { ...PROP, source: 'partial', spots: [] }],
    ['on an old answer', { ...PROP, source: 'cached', spots: [] }],
  ] as const) {
    it(`${name}, a layer has no data yet, and never states a fact`, async () => {
      const never = () => new Promise<never>(() => {})
      for (const f of [api.getAurora, api.getPca, api.getSatellites, api.getOtaMapSpots, api.getPotaActivator]) vi.mocked(f as () => Promise<never>).mockImplementation(never)
      const m = await map({ prop: prop as never, stations: [], muf: [], xrayLong: null })
      const feeds = ['liveSpots', 'heat', 'txPaths', 'dxped', 'openings', 'flare', 'muf', 'mufBands', 'reach', 'ota', 'sats', 'pca', 'aurora'] as const
      for (const k of feeds) {
        const box = m.row(k)!.querySelector<HTMLInputElement>('input[type=checkbox]')!
        if (!box.checked) await act(async () => void fireEvent.click(box))
        expect([k, m.row(k)!.querySelector('.map-layer-note')?.textContent]).toEqual([k, t('map.layer.why.noData')])
      }
    })
  }

  it('an empty calendar of DXpeditions did not answer; one with none workable did', async () => {
    const m = await map({ prop: PROP })
    const box = m.row('dxped')!.querySelector<HTMLInputElement>('input[type=checkbox]')!
    if (!box.checked) await act(async () => void fireEvent.click(box))
    const said = () => m.row('dxped')!.querySelector('.map-layer-note')?.textContent
    expect(said()).toBe(t('map.layer.why.noData'))
    await m.again({ prop: { ...PROP, dxpeditions: { workableNow: [], active: [], upcoming: [{ call: 'VP8XYZ' }] } } as never })
    expect(said()).toBe(t('map.layer.why.noDxped'))
  })

  it('a layer ticked again waits for its answer again', async () => {
    vi.mocked(api.getOtaMapSpots).mockResolvedValue([])
    const m = await map({ intent: 'pota' })
    const said = () => m.row('ota')!.querySelector('.map-layer-note')?.textContent
    expect(said()).toBe(t('map.layer.why.noParks'))
    vi.mocked(api.getOtaMapSpots).mockReturnValue(new Promise(() => {}))
    const box = m.row('ota')!.querySelector<HTMLInputElement>('input[type=checkbox]')!
    await act(async () => void fireEvent.click(box))
    await act(async () => void fireEvent.click(box))
    expect(said()).toBe(t('map.layer.why.noData'))
  })

  it('with every feed answering, an empty one is a fact', async () => {
    const m = await map({ prop: { ...PROP, spots: [] }, xrayLong: 1e-7 })
    const said = { liveSpots: 'noSpots', txPaths: 'notHeard', openings: 'noOpening', flare: 'noFlare' } as const
    for (const [k, why] of Object.entries(said)) {
      const box = m.row(k as LayerKey)!.querySelector<HTMLInputElement>('input[type=checkbox]')!
      if (!box.checked) await act(async () => void fireEvent.click(box))
      expect(m.row(k as LayerKey)!.querySelector('.map-layer-note')?.textContent).toBe(t(`map.layer.why.${why}` as never))
    }
  })
})
