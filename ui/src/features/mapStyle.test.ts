// @vitest-environment jsdom
//
// THE MAP STYLE (Map layers ▸ Map style): Auto, or Atlas, Dusk or Night pinned, for the flat map and the 2-D globe, whatever
// the UI theme (#444). What this file holds:
//   1. the pick is a validated enum, CLAMPED ON LOAD: anything a store from another build could hold
//      that is not a style reads as no pick;
//   2. the precedence: an operator's pick paints its own palette; no pick paints the theme's map
//      (Atlas, or a dark built-in theme's own);
//   3. Dusk IS dark, and everything drawn over it reads: the grid, range rings and coasts, the
//      greyline, the TX/RX arcs, and every marker ink the map paints with, in every UI theme, mode
//      and colour-role set. The markers are read from the dark palette (a display well) on a dark
//      map, so the light theme's dark inks never land on dark land; the negative control proves the
//      light theme's own inks would not have read there.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MODES,
  SKIN_MODES,
  oklab,
  skinBaseModes,
  baseTheme,
  contrast,
  expandWith,
  luminance,
  parseHex,
  parseRules,
  rootTokensFrom,
  toRgb,
  tokensAt,
  type Mode,
  type Rgb,
} from '../cssCascade'
import { MAP_TOKENS, SKINS, STANDARD_MAP, skinOf, type MapToken } from './skins'
import {
  DUSK_MAP,
  MAP_STYLES,
  loadMapStyle,
  mapPaletteFor,
  mapStyleOf,
  mapStyleOptions,
  effectiveMapStyle,
  mapStylePick,
  mapStyleShown,
  saveMapStyle,
  useMapStyle,
} from './mapStyle'
import { BAND_COLOR, GETTING_OUT, GREYLINE_INK, MARKER_HALO, NIGHT_INK, NIGHT_LINES, PATH_RX, nightShadeFor } from '../components/MapView'
import { terminator } from '../mapGeo'
import { DEFAULT_LAYERS } from './mapLayerTable'
import { AURORA_LIGHT } from './flatLight'
import { auroraLightInks } from '../alertColors'
import { HEARD_ON_LIGHT, needColor } from './mapMarks'
import type { NeedTag } from '../types'

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState({}, '', '/')
})

describe('the pick is a validated enum, clamped on load', () => {
  it('names exactly Atlas, Dusk and Night', () => {
    expect([...MAP_STYLES]).toEqual(['atlas', 'dusk', 'night'])
  })

  it('reads back what was saved, per window', () => {
    saveMapStyle('dusk')
    expect(loadMapStyle()).toBe('dusk')
    saveMapStyle('atlas')
    expect(loadMapStyle()).toBe('atlas')
    saveMapStyle(null)
    expect(loadMapStyle()).toBeNull()
  })

  it.each([['photo'], ['DARK'], [''], ['null'], ['{"style":"dark"}'], [' dark']])('a stored %j is no pick', (raw) => {
    localStorage.setItem('nexus.map.style', raw)
    expect(loadMapStyle()).toBeNull()
  })

  it('anything that is not a style is no pick', () => {
    for (const v of [undefined, null, 1, true, {}, ['dusk'], 'photo']) expect(mapStyleOf(v)).toBeNull()
    expect(mapStyleOf('dusk')).toBe('dusk')
    expect(mapStyleOf('atlas')).toBe('atlas')
  })

  it('a pop-out starts on the main window’s pick and keeps its own after', () => {
    saveMapStyle('dusk')
    window.history.replaceState({}, '', '/?panel=connect&instance=w2')
    expect(loadMapStyle()).toBe('dusk')
    saveMapStyle('atlas')
    expect(loadMapStyle()).toBe('atlas')
    window.history.replaceState({}, '', '/')
    expect(loadMapStyle()).toBe('dusk')
  })

  it('a pop-out that follows the main window’s pick follows a change made there, live', () => {
    window.history.replaceState({}, '', '/?panel=connect&instance=w2')
    const popout = renderHook(() => useMapStyle())
    expect(popout.result.current[0]).toBeNull()
    // The main window writes its record; this window hears it through the storage event.
    act(() => {
      localStorage.setItem('nexus.map.style', 'dusk')
      window.dispatchEvent(new StorageEvent('storage', { key: 'nexus.map.style', newValue: 'dusk' }))
    })
    expect(popout.result.current[0]).toBe('dusk')
  })

  it('with storage refusing writes, a pick still applies for the session', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const { result } = renderHook(() => useMapStyle())
    act(() => result.current[1]('dusk'))
    expect(result.current[0]).toBe('dusk')
    expect(loadMapStyle()).toBe('dusk')
    act(() => result.current[1](null))
    expect(result.current[0]).toBeNull()
    expect(set).toHaveBeenCalled()
  })

  it('the hook follows a pick made by another map in the same window', () => {
    const a = renderHook(() => useMapStyle())
    const b = renderHook(() => useMapStyle())
    expect(a.result.current[0]).toBeNull()
    act(() => a.result.current[1]('dusk'))
    expect(b.result.current[0]).toBe('dusk')
    expect(loadMapStyle()).toBe('dusk')
  })
})

describe('precedence: a pinned style wins; no pick is Auto, and Auto follows the theme', () => {
  const midnight = SKINS.find((s) => s.id === 'midnight')!
  const paper = SKINS.find((s) => s.id === 'paper')!

  it('a pinned style paints its own palette, on any theme', () => {
    expect(mapPaletteFor('dusk')).toEqual(DUSK_MAP)
    expect(mapPaletteFor('atlas')).toEqual(STANDARD_MAP)
    expect(mapPaletteFor('night')).toEqual(skinOf('console')!.map)
    for (const [skin, theme] of [[null, 'light'], [null, 'dark'], ['console', 'dark'], [midnight.id, 'dark'], [paper.id, 'light']] as const)
      for (const style of MAP_STYLES) expect(effectiveMapStyle(style, skin, theme)).toBe(style)
  })

  it('AUTO: Atlas on a light theme, Dusk on the dark theme and under Console, a dark built-in theme’s own map where it brings one', () => {
    expect(mapPaletteFor(null)).toBeNull()
    expect(effectiveMapStyle(null, null, 'light')).toBeNull() // the standard tokens: Atlas
    expect(effectiveMapStyle(null, paper.id, 'light')).toBeNull()
    expect(effectiveMapStyle(null, null, 'dark')).toBe('dusk')
    expect(effectiveMapStyle(null, 'console', 'dark')).toBe('dusk')
    expect(midnight.map).toBeDefined()
    expect(effectiveMapStyle(null, midnight.id, 'dark')).toBeNull() // its own tokens
  })

  it('the control lists Auto and the three styles, the same under every theme, and shows Auto until one is pinned', () => {
    expect(mapStyleOptions()).toEqual(['auto', 'atlas', 'dusk', 'night'])
    expect(mapStyleShown(null)).toBe('auto')
    for (const style of MAP_STYLES) expect(mapStyleShown(style)).toBe(style)
  })

  it('choosing Auto stores no pick; choosing a style pins it, even the one Auto paints now, so it stays when the theme changes', () => {
    expect(mapStylePick('auto')).toBeNull()
    for (const style of MAP_STYLES) expect(mapStylePick(style)).toBe(style)
    // Pinned Atlas on a light theme is still Atlas after a move to the dark theme; Auto would be Dusk.
    expect(effectiveMapStyle(mapStylePick('atlas'), null, 'dark')).toBe('atlas')
    expect(effectiveMapStyle(mapStylePick('auto'), null, 'dark')).toBe('dusk')
  })

  it('a pick an older build stored as "dark" is Dusk', () => {
    expect(mapStyleOf('dark')).toBe('dusk')
    localStorage.setItem('nexus.map.style', 'dark')
    expect(loadMapStyle()).toBe('dusk')
  })
})

// THE LEGIBILITY RULES, computed for every style a map can paint: the three palettes and each dark built-in
// theme's own map. The operator's report: a beam map "way too dark", a contest map dark in daylight.
describe('in every style the daylight side is the lighter one, and land stands off sea on both sides', () => {
  const lum = (hex: string) => luminance(parseHex(hex)!)
  /** A ground under three of the night shading's four stacked caps (MapView draws each at the shade's alpha). */
  const night = (hex: string, land: string): Rgb => {
    const shade = nightShadeFor(land)
    const ink = shade.ink.match(/\d+/g)!.map(Number)
    let c: number[] = [...parseHex(hex)!]
    for (let k = 0; k < 3; k++) c = c.map((v, n) => v * (1 - shade.alpha) + ink[n] * shade.alpha)
    return [c[0], c[1], c[2]] as const
  }
  const PALETTES: [string, Readonly<Record<MapToken, string>>][] = [
    ['Atlas', STANDARD_MAP],
    ['Dusk', DUSK_MAP],
    ['Night', skinOf('console')!.map!],
    ...SKINS.filter((k) => k.map && k.id !== 'console').map((k) => [k.id, k.map!] as [string, Readonly<Record<MapToken, string>>]),
  ]
  for (const [name, map] of PALETTES) {
    it(`${name}: night land and night sea are each a visible step darker than by day`, () => {
      const land = map['--map-land']
      for (const token of ['--map-land', '--map-ocean'] as const) {
        const day = oklab(parseHex(map[token])!)[0]
        const dark = oklab(night(map[token], land))[0]
        // 0.03 OKLab lightness is a step an eye sees between two flat fills side by side.
        expect(day - dark, `${name} ${token}: day ${day.toFixed(3)}, night ${dark.toFixed(3)}`).toBeGreaterThanOrEqual(0.03)
      }
    })
    it(`${name}: land and sea differ in lightness by day and by night`, () => {
      const land = map['--map-land']
      const byDay = Math.abs(oklab(parseHex(land)!)[0] - oklab(parseHex(map['--map-ocean'])!)[0])
      const byNight = Math.abs(oklab(night(land, land))[0] - oklab(night(map['--map-ocean'], land))[0])
      expect(byDay, `${name} by day`).toBeGreaterThanOrEqual(0.06)
      expect(byNight, `${name} by night`).toBeGreaterThanOrEqual(0.03)
    })
  }
  it('the three styles are three different looks, lightest to darkest: Atlas, Dusk, Night', () => {
    const [atlas, dusk, nightMap] = [STANDARD_MAP, DUSK_MAP, skinOf('console')!.map!].map((m) => lum(m['--map-land']))
    expect(atlas).toBeGreaterThan(dusk * 3)
    expect(dusk).toBeGreaterThan(nightMap * 1.8)
  })
})

// ── Dusk reads, and so does everything drawn over it ─────────────────────────────────────────
const sheet = (name: string) =>
  readFileSync(resolve(process.cwd(), 'src', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const RULES = parseRules(sheet('styles.css') + '\n' + sheet('cockpit-panes.css'))
const ALL_MODES: Mode[] = [...new Set<Mode>([...MODES, ...SKIN_MODES])]
/** The theme tokens MapView fills or rings a marker, arc or label with (its `cssVar` reads that are
 *  not a font or a surface). */
const MARKER_TOKENS = [
  '--snr-strong',
  '--snr-marginal',
  '--snr-weak',
  '--text-faint',
  '--text',
  '--accent',
  '--band-open',
  '--band-marginal',
  '--band-closed',
  '--state-good',
  '--text-dim',
  '--need-pota',
  '--need-sota',
  '--need-dxped',
  // The APRS map's station categories, and the path's stretches (a flare or a proton event on it).
  '--aprs-cat-mobile',
  '--aprs-cat-fixed',
  '--aprs-cat-infra',
  '--aprs-cat-wx',
  '--aprs-cat-marine',
  '--aprs-cat-air',
  '--aprs-cat-object',
  '--aprs-cat-other',
  '--route-polar',
  '--route-grey',
  '--route-flare-weak',
  '--route-flare-out',
  '--route-pca',
] as const
/** A display well, the dark palette's scope (styles.css DISPLAY WELLS): what a dark map reads its
 *  marker inks from. */
const WELL = [{ tag: 'span', classes: ['well'], attrs: {} }]
const hex = (c: string): Rgb => parseHex(c)!
const over = (bg: Rgb, ink: Rgb, a: number): Rgb => bg.map((v, i) => Math.round(v * (1 - a) + ink[i] * a)) as unknown as Rgb
const rgbOf = (c: string): Rgb => {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(c)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : hex(c)
}
/** What a marker can land on: the flat map's land, the globe's land, the sea and the globe's lit sea. */
const GROUNDS = (p: Readonly<Record<MapToken, string>>) =>
  (['--map-land', '--map-land-globe', '--map-ocean', '--map-ocean-lit'] as const).map((t) => [t, hex(p[t])] as const)
/** The night side as the map shades it over `c` on the map `p` (MapView `nightShadeFor`): its ink at
 *  `caps` stacked twilight caps (one at the civil-twilight edge, three in astronomical twilight, all four, `CAPS`, in full night). */
function night(c: Rgb, p: Readonly<Record<MapToken, string>> = DUSK_MAP, caps = 3): Rgb {
  const shade = nightShadeFor(p['--map-land'])
  return over(c, rgbOf(shade.ink), 1 - (1 - shade.alpha) ** caps)
}
/** How many of them lie on each other in full night, as the map draws them. */
const CAPS = terminator(0).caps.length
/** OKLab lightness: the perceptual step. WCAG's ratio adds a 0.05 flare to both sides, so it calls two
 *  near-blacks the same however far apart they look; the night side is judged by its lightness step. */
const okL = (c: Rgb) => oklab(c)[0]
/** Every dark map: Dusk, and each dark built-in theme's own. */
const DUSK_MAPS: Array<[string, Readonly<Record<MapToken, string>>]> = [
  ['Dusk', DUSK_MAP],
  ...SKINS.flatMap((s) => (s.map ? [[s.id, s.map] as [string, Readonly<Record<MapToken, string>>]] : [])),
]

function inkOf(tokens: Map<string, string>, t: string): Rgb | null {
  const raw = tokens.get(t)
  return raw === undefined ? null : toRgb(expandWith(tokens, raw), [0, 0, 0])
}
/** Every marker ink under 3:1 (WCAG's floor for a graphic) on any ground, as a message. */
function markerFaults(palette: Readonly<Record<MapToken, string>>, mode: Mode, tokens: Map<string, string>, shaded = false): string[] {
  const out: string[] = []
  const grounds = GROUNDS(palette).map(([g, bg]) => [shaded ? `night ${g}` : g, shaded ? night(bg, palette) : bg] as const)
  for (const t of MARKER_TOKENS) {
    const ink = inkOf(tokens, t)
    if (!ink) {
      out.push(`${mode}: ${t} is not declared`)
      continue
    }
    for (const [g, bg] of grounds) {
      const r = contrast(ink, bg)
      if (r < 3) out.push(`${mode}: ${t} on ${g} = ${r.toFixed(2)}:1`)
    }
  }
  return out
}

describe('Dusk is a dark map', () => {
  it('declares every basemap token, as plain hexes', () => {
    expect(Object.keys(DUSK_MAP).sort()).toEqual([...MAP_TOKENS].sort())
    for (const t of MAP_TOKENS) expect(DUSK_MAP[t], t).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('its land and sea are dark, apart, and the globe’s shading runs lit → sea → limb', () => {
    for (const t of ['--map-land', '--map-land-globe', '--map-ocean', '--map-ocean-lit', '--map-ocean-deep'] as const) {
      expect(luminance(hex(DUSK_MAP[t])), t).toBeLessThan(0.05)
    }
    expect(contrast(hex(DUSK_MAP['--map-land']), hex(DUSK_MAP['--map-ocean']))).toBeGreaterThanOrEqual(1.3)
    expect(contrast(hex(DUSK_MAP['--map-land-globe']), hex(DUSK_MAP['--map-ocean']))).toBeGreaterThanOrEqual(1.2)
    const L = (t: MapToken) => luminance(hex(DUSK_MAP[t]))
    expect(L('--map-ocean-lit')).toBeGreaterThan(L('--map-ocean'))
    expect(L('--map-ocean')).toBeGreaterThan(L('--map-ocean-deep'))
  })

  it('is not any theme’s map, nor the atlas', () => {
    for (const p of [STANDARD_MAP, ...SKINS.flatMap((s) => (s.map ? [s.map] : []))]) {
      expect(DUSK_MAP['--map-ocean']).not.toBe(p['--map-ocean'])
    }
  })
})

describe('everything drawn over Dusk reads', () => {
  it('coasts and borders, the grid and the range rings (the coast ink) stand off land and sea', () => {
    for (const [g, bg] of GROUNDS(DUSK_MAP)) {
      expect(contrast(hex(DUSK_MAP['--map-coast']), bg), `coast on ${g}`).toBeGreaterThanOrEqual(4.5)
      // The grid is stroked at 0.6 of its opacity: it reads at least as well as on Atlas.
      const grid = contrast(over(bg, hex(DUSK_MAP['--map-coast']), 0.6), bg)
      const atlas = Math.min(...GROUNDS(STANDARD_MAP).map(([, a]) => contrast(over(a, hex(STANDARD_MAP['--map-coast']), 0.6), a)))
      expect(grid, `grid on ${g}`).toBeGreaterThanOrEqual(atlas)
    }
    expect(contrast(hex(DUSK_MAP['--map-state']), hex(DUSK_MAP['--map-land'])), 'state lines on land').toBeGreaterThanOrEqual(2)
    expect(contrast(hex(DUSK_MAP['--map-rim']), hex(DUSK_MAP['--map-land'])), 'rivers on land').toBeGreaterThanOrEqual(1.3)
  })

  it('the greyline’s line reads on the day side and the night side', () => {
    for (const [g, bg] of GROUNDS(DUSK_MAP)) {
      expect(contrast(rgbOf(GREYLINE_INK), bg), `day ${g}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(rgbOf(GREYLINE_INK), night(bg)), `night ${g}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('the night shading still darkens the land a visible step, as on the dark themes’ maps', () => {
    // A dark day side leaves the shading less to darken than on Atlas (5:1); the gold line above is what
    // marks the greyline. The step is held at least to the dark built-in themes' (the darkest, Midnight,
    // gives 1.14:1), and to 1.25:1 whatever they do.
    const step = (p: Readonly<Record<MapToken, string>>) => contrast(hex(p['--map-land']), night(hex(p['--map-land'])))
    const themes = SKINS.flatMap((s) => (s.map ? [step(s.map)] : []))
    expect(themes.length).toBeGreaterThan(0)
    expect(step(DUSK_MAP)).toBeGreaterThanOrEqual(Math.max(1.25, Math.min(...themes)))
  })

  it('the TX and RX arcs, the band colours and the need colours read on every ground', () => {
    const needs: NeedTag[] = ['NewEntity', 'NewIota', 'NewZone', 'NewBand', 'NewMode', 'Confirm']
    const fixed: Record<string, string> = { GETTING_OUT, PATH_RX, ...BAND_COLOR }
    for (const n of needs) fixed[n] = needColor(n)!
    const faults: string[] = []
    for (const [name, c] of Object.entries(fixed)) {
      for (const [g, bg] of GROUNDS(DUSK_MAP)) {
        const r = contrast(hex(c), bg)
        if (r < 3) faults.push(`${name} ${c} on ${g} = ${r.toFixed(2)}:1`)
      }
    }
    expect(faults).toEqual([])
  })

  it('every marker ink, read from the dark palette (a well), reads in every UI theme and mode', () => {
    expect(ALL_MODES.some((m) => baseTheme(m) === 'light')).toBe(true)
    expect(ALL_MODES.flatMap((m) => markerFaults(DUSK_MAP, m, tokensAt(RULES, m, WELL)))).toEqual([])
  })

  it('NEGATIVE CONTROL — the light theme’s own inks would not read on Dusk (why the map reads the well)', () => {
    expect(markerFaults(DUSK_MAP, 'light', rootTokensFrom(RULES, 'light')).length).toBeGreaterThan(0)
  })
})

describe('the night side shows on a dark map, and everything over it still reads', () => {
  const today = (c: Rgb, caps = 3) => over(c, rgbOf(NIGHT_INK), 1 - (1 - 0.2) ** caps)
  const LANDS = ['--map-land', '--map-land-globe'] as const

  it('Atlas and the light themes keep the shading they had', () => {
    expect(nightShadeFor(STANDARD_MAP['--map-land'])).toEqual({ ink: NIGHT_INK, alpha: 0.2 })
    expect(nightShadeFor(STANDARD_MAP['--map-land-globe'])).toEqual({ ink: NIGHT_INK, alpha: 0.2 })
    // A token that is not a plain hex keeps it too.
    expect(nightShadeFor('')).toEqual({ ink: NIGHT_INK, alpha: 0.2 })
  })

  it.each(DUSK_MAPS)('%s: the night land is a visible step darker than the day land, at the core and at the twilight edge', (_n, p) => {
    for (const t of LANDS) {
      const day = hex(p[t])
      const core = okL(day) - okL(night(day, p))
      const edge = okL(day) - okL(night(day, p, 1))
      // Half again the step it had at least, everywhere. The flat map's land (its darkest, Midnight's, had
      // 0.046) is held to 0.075 too; the globe's is a deliberate step darker, so it has less to give.
      const floor = t === '--map-land' ? 0.075 : 0
      expect(core, `${t} core`).toBeGreaterThanOrEqual(Math.max(floor, 1.5 * (okL(day) - okL(today(day)))))
      expect(edge, `${t} edge`).toBeGreaterThanOrEqual(Math.max(t === '--map-land' ? 0.03 : 0, 1.5 * (okL(day) - okL(today(day, 1)))))
    }
  })

  it.each(DUSK_MAPS)('%s: the coasts, borders, grid and rings (drawn under the shading) still stand off the night land', (_n, p) => {
    for (const t of LANDS) {
      const step = okL(night(hex(p['--map-coast']), p)) - okL(night(hex(p[t]), p))
      expect(step, t).toBeGreaterThanOrEqual(0.1)
    }
  })

  it.each(DUSK_MAPS)('%s: laid once more over the shading, a coast stands off the night land and sea by 2 : 1, and is never lighter than by day', (_n, p) => {
    const line = (bg: Rgb, a: number) => over(bg, hex(p['--map-coast']), DEFAULT_LAYERS.coast.opacity * a)
    for (const [g, bg] of GROUNDS(p))
      for (let caps = 1; caps <= CAPS; caps++) {
        const dark = night(bg, p, caps)
        const was = night(line(bg, 1), p, caps)
        const now = over(was, hex(p['--map-coast']), DEFAULT_LAYERS.coast.opacity * NIGHT_LINES)
        expect(contrast(now, dark), `${g}, ${caps} caps`).toBeGreaterThanOrEqual(2)
        expect(luminance(now), `${g}, ${caps} caps`).toBeLessThanOrEqual(luminance(line(bg, 1)) + 1e-3)
        if (caps === CAPS) expect(contrast(was, dark), `CONTROL: ${g} without it`).toBeLessThan(1.5)
      }
  })

  it.each([['atlas', STANDARD_MAP] as const, ...DUSK_MAPS])('%s: the aurora’s light is there to see where its chance is full, in any storm, by day and by night', (name, p) => {
    const pale = name === 'atlas'
    for (const [g, bg] of GROUNDS(p))
      for (const storm of [0, 2, 3, 4])
        for (const caps of [0, CAPS]) {
          const ground = caps ? night(bg, p, caps) : bg
          const { low } = auroraLightInks(storm, pale)
          const lit = over(ground, low, AURORA_LIGHT[pale ? 'pale' : 'dark'] * DEFAULT_LAYERS.aurora.opacity)
          const apart = Math.hypot(...oklab(lit).map((v, i) => v - oklab(ground)[i]))
          expect(apart, `G${storm} on ${g}, ${caps} caps`).toBeGreaterThan(0.12) // 0.02 is just seen side by side
          if (pale && !caps && storm === 0) expect(contrast(lit, ground), g).toBeGreaterThan(1.45)
        }
    // CONTROL: the curtains' own green on a light sea.
    if (pale) expect(contrast(over(hex(p['--map-ocean']), auroraLightInks(0, false).low, AURORA_LIGHT.pale * 0.85), hex(p['--map-ocean']))).toBeLessThan(1.15)
  })

  it.each(DUSK_MAPS)('%s: the greyline line, the arcs, the band and need colours read on the night side', (_n, p) => {
    const needs: NeedTag[] = ['NewEntity', 'NewIota', 'NewZone', 'NewBand', 'NewMode', 'Confirm']
    const fixed: Record<string, string> = { GETTING_OUT, PATH_RX, ...BAND_COLOR }
    for (const n of needs) fixed[n] = needColor(n)!
    const faults: string[] = []
    for (const [g, bg] of GROUNDS(p)) {
      const dark = night(bg, p)
      if (contrast(rgbOf(GREYLINE_INK), dark) < 4.5) faults.push(`greyline on night ${g}`)
      for (const [name, c] of Object.entries(fixed)) {
        const r = contrast(hex(c), dark)
        if (r < 3) faults.push(`${name} ${c} on night ${g} = ${r.toFixed(2)}:1`)
      }
    }
    expect(faults).toEqual([])
  })

  it('the pale "heard" ink reads on Dusk and Night, by day and by night in every mode', () => {
    const faults: string[] = []
    for (const m of ALL_MODES) {
      const ink = inkOf(tokensAt(RULES, m, WELL), '--text-dim')!
      for (const s of ['dusk', 'night'] as const)
        for (const [g, bg] of GROUNDS(mapPaletteFor(s)!))
          for (const shaded of [false, true]) {
            const r = contrast(ink, shaded ? night(bg, mapPaletteFor(s)!) : bg)
            if (r < 3) faults.push(`${m}: heard on ${s} ${shaded ? 'night ' : ''}${g} = ${r.toFixed(2)}:1`)
          }
    }
    expect(faults).toEqual([])
  })

  it('on Atlas "heard" is a pale dot in the dark edge every mark has: by day the edge stands off land and sea, by night the dot does', () => {
    const pale = hex(HEARD_ON_LIGHT)
    for (const [g, bg] of GROUNDS(STANDARD_MAP)) {
      const edge = over(bg, rgbOf(MARKER_HALO), 0.9)
      expect(contrast(edge, bg), `its edge on ${g} by day`).toBeGreaterThanOrEqual(7)
      expect(contrast(pale, edge), `the dot in its edge on ${g}`).toBeGreaterThanOrEqual(7)
      // Through the twilight, a cap at a time, one of the two always stands off the ground; in full night the dot does.
      for (let caps = 1; caps <= CAPS; caps++) {
        const dark = night(bg, STANDARD_MAP, caps)
        expect(Math.max(contrast(pale, dark), contrast(over(dark, rgbOf(MARKER_HALO), 0.9), dark)), `${g} under ${caps} caps`).toBeGreaterThanOrEqual(3)
      }
      expect(contrast(pale, night(bg, STANDARD_MAP, CAPS)), `the dot on ${g} by night`).toBeGreaterThanOrEqual(4.5)
    }
    // CONTROL: the light theme's own ink, which it was, is lost on the night side.
    const was = inkOf(rootTokensFrom(RULES, 'light'), '--text-dim')!
    expect(contrast(was, night(hex(STANDARD_MAP['--map-ocean']), STANDARD_MAP, CAPS))).toBeLessThan(1.6)
  })

  it('every marker and label ink reads on the night side: the dark palette on Dusk in every mode, each dark theme’s own in its modes', () => {
    const faults = ALL_MODES.flatMap((m) => markerFaults(DUSK_MAP, m, tokensAt(RULES, m, WELL), true))
    for (const s of SKINS.filter((x) => x.map)) {
      for (const b of skinBaseModes(s.id)) {
        const m = `${b} skin=${s.id}` as Mode
        faults.push(...markerFaults(s.map!, m, rootTokensFrom(RULES, m), true))
      }
    }
    expect(faults).toEqual([])
  })
})
