// The probes' one screen list (probe/sizes.mjs) and the rule that keeps it the only one.
//
// The 2026-11-11 ruling put the floor at 1366×768 and the top at 4K. Before it, every probe spelled its own window
// sizes, and the old 1024×768 floor sat in 27 of them; a ruling that has to be carried into 27 files by hand is a
// ruling some file misses. So: the matrix is pinned here, and a probe that sizes a window imports it — the only
// windows a probe may spell are off the matrix on purpose (`offMatrix`, or a bare [w, h] below any supported screen).
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BELOW_FLOOR, COMFORT, CORE, FLOOR, LAPTOP, MATRIX, SAFETY_CORE, SCREENS, SPEC, UHD_150_MAX, UHD_200, UW1600, UW5K, UWQHD, metrics } from './sizes.mjs'

const DIR = dirname(fileURLToPath(import.meta.url))
/** [file, source] of every desktop probe, read once while the file is collected (not inside a test's timeout). */
const PROBES = readdirSync(DIR).filter((f) => f.endsWith('-probe.mjs')).map((f) => [f, readFileSync(join(DIR, f), 'utf8')])
/** Probes that size no screen: the Rotor box's window is searched for by height, the Spots pop-out by its own floor. */
const NO_SCREEN = new Set(['desktop-probe.mjs', 'spots-probe.mjs'])

describe('probe/sizes.mjs', () => {
  it('is the ruling: eight screens from 1366×768 to 4K, 100–175 % on each and 200 % on 4K', () => {
    expect(SCREENS).toEqual([[1366, 768], [1440, 900], [1536, 864], [1920, 1080], [1920, 1200], [2560, 1440], [2560, 1600], [3840, 2160]])
    expect(MATRIX).toHaveLength(8 * 4 + 1)
    expect(MATRIX.filter((s) => s.scale === 2).map((s) => s.name)).toEqual(['3840×2160 @200 %'])
  })

  it('emulates OS scaling as the webview sees it: the screen divided by the scale, at that pixel ratio', () => {
    expect(BELOW_FLOOR).toMatchObject({ w: 780, h: 438, scale: 1.75 })
    expect(metrics(UHD_200)).toEqual({ width: 1920, height: 1080, deviceScaleFactor: 2, mobile: false })
    // The safety rows' floor is the smallest effective window the matrix has.
    expect(Math.min(...MATRIX.map((s) => s.w))).toBe(BELOW_FLOOR.w)
    expect(Math.min(...MATRIX.map((s) => s.h))).toBe(BELOW_FLOOR.h)
  })

  it('puts the comfort floor at 1366×768 unscaled, and COMFORT is the matrix from there up', () => {
    expect(FLOOR).toMatchObject({ w: 1366, h: 768, scale: 1 })
    expect(LAPTOP).toBe(FLOOR)
    expect(COMFORT.every((s) => s.w >= FLOOR.w && s.h >= FLOOR.h)).toBe(true)
    expect(MATRIX.filter((s) => !COMFORT.includes(s)).every((s) => s.w < FLOOR.w || s.h < FLOOR.h)).toBe(true)
    expect(COMFORT.map((s) => s.name)).toContain('1366×768')
  })

  it('keeps the representative set to the floor, a mid laptop, 1080p, 1440p and 4K at 200 %, and the safety set below it', () => {
    expect(CORE.map((s) => s.name)).toEqual(['1366×768', '1440×900', '1920×1080', '2560×1440', '3840×2160 @200 %'])
    expect(SAFETY_CORE.map((s) => s.name)).toEqual(['1366×768 @175 %', ...CORE.map((s) => s.name)])
  })

  it("holds the redesign spec's screens apart from the ruling's matrix, each with its space-budget column", () => {
    expect(SPEC.map((e) => [e.size.name, e.size.w, e.size.h, e.size.scale, e.budget])).toEqual([
      ['1366×768', 1366, 768, 1, 'laptop'],
      ['1920×1080', 1920, 1080, 1, 'fhd'],
      ['3840×2160 @150 % maximised', 2560, 1392, 1.5, 'wide'],
      ['3440×1440', 3440, 1440, 1, 'wide'],
      ['3840×1600', 3840, 1600, 1, 'wide'],
      ['3840×2160', 3840, 2160, 1, 'wide'],
      ['5120×2160', 5120, 2160, 1, 'wide'],
    ])
    // The ultra-wides are the spec's additions, not the ruling's supported screens: MATRIX does not grow.
    for (const s of [UWQHD, UW1600, UW5K, UHD_150_MAX]) expect(MATRIX.some((m) => m.w === s.w && m.h === s.h && m.scale === s.scale)).toBe(false)
  })

  it('is what every probe that sizes a screen imports', () => {
    const strays = PROBES.filter(([f, src]) => !NO_SCREEN.has(f) && !/from '\.\/sizes\.mjs'/.test(src)).map(([f]) => f)
    expect(strays, 'these probes size windows without probe/sizes.mjs').toEqual([])
  })

  it('leaves no probe on the old 1024×768 floor', () => {
    const old = /\b1024\s*[,x×]\s*768\b|\bw:\s*1024\b|\bwidth:\s*1024\b|\bw\s*=\s*1024\b/
    // A window spelled through `offMatrix` is off the matrix on purpose and says so (its name reads "off-matrix"):
    // a window dragged below its screen, never the old floor as a supported screen.
    const onPurpose = /\boffMatrix\(\s*\d+\s*,\s*\d+\s*\)/g
    // Control: only the offMatrix call is let through; the old floor spelled bare is still caught.
    expect(old.test('offMatrix(1024, 768), [1024, 768]'.replace(onPurpose, ''))).toBe(true)
    const left = PROBES.filter(([, src]) => old.test(src.replace(onPurpose, ''))).map(([f]) => f)
    expect(left, 'these probes still open a 1024×768 window').toEqual([])
  })
})
