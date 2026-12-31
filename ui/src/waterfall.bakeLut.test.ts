import { afterEach, describe, expect, it, vi } from 'vitest'

// What bakeLut hands to its Uint8ClampedArray, before the array itself rounds it. On a processor
// without SSE4.1, WebKitGTK's script compiler crashes the page over a pixel store it cannot prove
// to be a whole number (#783), so bakeLut must round at the store, whatever sampleLut gives it.
let extra = 0
vi.mock('./colormaps', async (importActual) => {
  const real = await importActual<typeof import('./colormaps')>()
  return {
    ...real,
    sampleLut: (...a: Parameters<typeof real.sampleLut>) => real.sampleLut(...a).map((v) => v + extra),
  }
})

import { sampleLut } from './colormaps'
import { bakeLut, curveForPalette, traceContrast, WATERFALL_PALETTES, resolveColormap } from './waterfall'

const PALETTES = [...new Set(WATERFALL_PALETTES.map((p) => resolveColormap(p.value, 'dark')))]

/** bakeLut's table with every stored number kept as it was given. */
function stored(...args: Parameters<typeof bakeLut>): number[] {
  vi.stubGlobal('Uint8ClampedArray', Float64Array)
  try {
    return Array.from(bakeLut(...args))
  } finally {
    vi.unstubAllGlobals()
  }
}

describe('bakeLut stores whole numbers', () => {
  afterEach(() => {
    extra = 0
  })

  it('rounds each color itself, for every palette, with and without a curve', () => {
    extra = 0.3
    expect(Number.isInteger(sampleLut('inferno', 0.5)[0])).toBe(false) // the stand-in gives fractions
    for (const name of PALETTES) {
      for (const curve of [undefined, curveForPalette(name, traceContrast)]) {
        expect(stored(name, 256, curve).filter((v) => !Number.isInteger(v)), name).toEqual([])
      }
    }
  })

  it('leaves every color as sampleLut has it', () => {
    expect(PALETTES.length).toBeGreaterThan(5)
    for (const name of PALETTES) {
      for (const curve of [undefined, curveForPalette(name, traceContrast)]) {
        const want = Array.from({ length: 256 }, (_, i) => [...sampleLut(name, curve ? curve(i / 255) : i / 255), 255]).flat()
        expect(stored(name, 256, curve), name).toEqual(want)
      }
    }
  })
})
