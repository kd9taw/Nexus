// @vitest-environment jsdom
//
// THE KEYS STAND UNDER THE MAP, never over it: the colour key and the MUF scale are in one strip after the map's
// body, and each sample (a dot, a line, a colour bar) is in one group with its own words, so a wrapped strip never
// parts them. The key is what says that a solid ring is a band's first hop and a dashed one its skip zone, in every
// language, since the map itself letters only the band. Whether the strip covers any of the map, how tall it is and
// where it wraps are a browser's to say (ui/probe/mapkeys-probe.mjs). MapView and the 3-D globe share MapLegend.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { MufStation } from '../types'
import { destination } from '../features/conditions/reach'
import { EN } from '../i18n/en'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'

vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))

import { MARKER_HALO, MapView } from './MapView'
import { MapLegend } from './MapLegend'
import { HEARD_ON_LIGHT, needColor } from '../features/mapMarks'

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO

const DAY: MufStation[] = [0, 90, 180, 270].map((b) => ({ ...destination(42.5, -89, b, 800), fof2Mhz: 8, mufMhz: 24, ageSecs: 300, confidence: 90 }))

async function mount(layers: Record<string, { visible: boolean }>, theme: 'light' | 'dark' = 'dark') {
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers } }))
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(<MapView myGrid="EN52" myCall="" theme={theme} stations={[]} prop={null} muf={DAY} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection="aeqd" />)
  })
  return r.container
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('the keys under the map', () => {
  it('the colour key and the MUF scale are in a strip after the map’s body, with nothing of them over the map', async () => {
    const c = await mount({ muf: { visible: true }, reach: { visible: true } })
    const body = c.querySelector('.map-body')!
    const strip = c.querySelector('.map-keys')
    expect(strip, 'no strip under the map').not.toBeNull()
    expect(strip!.previousElementSibling).toBe(body)
    for (const key of ['.map-legend', '.muf-legend']) {
      expect(strip!.querySelector(key), `${key} is not in the strip`).not.toBeNull()
      expect(body.querySelector(key), `${key} is over the map`).toBeNull()
    }
  })

  it('every sample is in a group of its own with its words, zone and mode as a pair', async () => {
    const c = await mount({ muf: { visible: true }, reach: { visible: true } })
    const samples = [...c.querySelectorAll('.map-legend-dot, .map-legend-line, .map-legend-bar')]
    expect(samples).toHaveLength(12)
    for (const s of samples) {
      const group = s.closest('.map-key')
      expect(group, `${s.className} stands alone`).not.toBeNull()
      const both = group!.textContent === EN['map.legend.zoneMode']
      expect(group!.querySelectorAll('.map-legend-dot, .map-legend-line, .map-legend-bar')).toHaveLength(both ? 2 : 1)
      expect(group!.textContent!.trim()).not.toBe('')
    }
  })

  it('the reach lines are in the key while they are drawn, a solid and a dashed one, and a layer that is off has none', async () => {
    const c = await mount({ muf: { visible: true }, reach: { visible: true } })
    const words = (sel: string) => c.querySelector(sel)?.closest('.map-key')?.textContent
    expect(words('.map-legend-line.reach')).toBe(EN['map.legend.reach'])
    expect(words('.map-legend-line.skip')).toBe(EN['map.legend.skip'])
    cleanup()
    const off = await mount({ muf: { visible: false }, reach: { visible: false } })
    expect(off.querySelector('.map-legend')).not.toBeNull()
    expect(off.querySelector('.map-legend-line.reach, .map-legend-line.skip')).toBeNull()
    expect(off.querySelector('.muf-legend')).toBeNull()
  })
})

// THE KEY'S COLORS ARE THE MAP'S: both read `needColor`, so the two cannot part. "Confirm" is gray, as worked is, so
// its sample is the open ring the flat map draws.
describe('the need colors in the key are the map’s own', () => {
  const inkOf = (css: string) => {
    const e = document.createElement('i')
    e.style.color = css
    return e.style.color
  }
  const samples = (c: HTMLElement, words: string) => {
    const key = [...c.querySelectorAll('.map-key')].find((k) => k.textContent === words)
    return [...key!.querySelectorAll<HTMLElement>('.map-legend-dot')].map((s) => s.style.background + s.style.boxShadow)
  }
  const KEY = { 'map.legend.newDxcc': ['NewEntity'], 'map.legend.newBand': ['NewBand'], 'map.legend.zoneMode': ['NewZone', 'NewMode'], 'map.legend.confirm': ['Confirm'] } as const
  for (const glow of [false, true])
    it(glow ? 'on the 3-D globe, as glows' : 'on the flat maps, as dots', () => {
      const { container } = render(<MapLegend glow={glow} />)
      for (const [words, tags] of Object.entries(KEY)) {
        const seen = samples(container, EN[words as keyof typeof KEY])
        expect(seen, words).toHaveLength(tags.length)
        tags.forEach((tag, i) => {
          const ink = needColor(tag)!
          expect(seen[i].split(ink).join(inkOf(ink)), `${words}: ${tag}`).toContain(inkOf(ink))
        })
      }
    })

  it('heard is in the key, in the ink the flat map fills it with', () => {
    const { container } = render(<MapLegend />)
    expect(samples(container, EN['map.legend.heard'])).toEqual(['var(--text-dim)'])
  })

  it('on a light map heard is the map’s pale dot in its dark edge, and in the theme’s ink on a dark one', async () => {
    const heard = async (theme: 'light' | 'dark', style?: string) => {
      if (style) localStorage.setItem('nexus.map.style', style)
      const c = await mount({}, theme)
      const seen = [samples(c, EN['map.legend.heard'])[0], samples(c, EN['map.legend.confirm'])[0].split('inset')[0]]
      cleanup()
      localStorage.clear()
      return seen
    }
    // "Confirm" has its dark middle there too, or both would be a ring round a pale middle.
    const pale = [inkOf(HEARD_ON_LIGHT) + `0 0 0 1px ${MARKER_HALO}`, MARKER_HALO]
    expect(await heard('light')).toEqual(pale)
    expect(await heard('dark', 'atlas')).toEqual(pale)
    expect(await heard('dark')).toEqual(['var(--text-dim)', 'transparent'])
    expect(await heard('light', 'dusk')).toEqual(['var(--text-dim)', 'transparent'])
  })

  it('confirm is an open ring on the flat maps, and no other sample is', () => {
    const { container } = render(<MapLegend />)
    const rings = [...container.querySelectorAll<HTMLElement>('.map-legend-dot')].filter((s) => s.style.boxShadow.includes('inset'))
    expect(rings.map((s) => s.closest('.map-key')!.textContent)).toEqual([EN['map.legend.confirm']])
    expect(rings[0].style.background).toBe('transparent')
  })
})

describe('the key says "heard" in every language, as a word of its own', () => {
  const HEARD = { en: 'heard', de: 'gehört', es: 'oído', fr: 'entendu', it: 'ricevuto', ja: '受信済み', ru: 'слышен', zh: '已听到', 'zh-hant': '已聽到' }
  const cats = { en: EN, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT } as Record<string, Readonly<Record<string, unknown>>>
  for (const [lang, word] of Object.entries(HEARD))
    it(lang, () => {
      expect(cats[lang]['map.legend.heard']).toBe(word)
      for (const other of ['worked', 'confirm', 'txPath', 'rxPath']) expect(cats[lang][`map.legend.${other}`], other).not.toBe(word)
    })
})

/** Each language's words for the two lines, as the rest of its catalogue says them. */
const WORDS: Record<string, { cat: Readonly<Record<string, unknown>>; hop: RegExp; skip: RegExp }> = {
  en: { cat: EN, hop: /first hop/, skip: /skip zone/ },
  de: { cat: DE, hop: /erster Sprung/, skip: /tote Zone/ },
  es: { cat: ES, hop: /primer salto/, skip: /zona de silencio/ },
  fr: { cat: FR, hop: /premier bond/, skip: /zone de silence/ },
  it: { cat: IT, hop: /primo salto/, skip: /zona di silenzio/ },
  ja: { cat: JA, hop: /1 ホップ目/, skip: /スキップゾーン/ },
  ru: { cat: RU, hop: /первый скачок/, skip: /мёртвая зона/ },
  zh: { cat: ZH, hop: /第一跳/, skip: /跳越区/ },
  'zh-hant': { cat: ZH_HANT, hop: /第一跳/, skip: /跳越區/ },
}

describe('the key says what the two reach lines are, in every language', () => {
  for (const [lang, { cat, hop, skip }] of Object.entries(WORDS)) {
    it(lang, () => {
      expect(cat['map.legend.reach'], `${lang}: the solid line`).toMatch(hop)
      expect(cat['map.legend.reach'], `${lang}: the solid line also names the dashed one`).not.toMatch(skip)
      expect(cat['map.legend.skip'], `${lang}: the dashed line`).toMatch(skip)
    })
  }
})
