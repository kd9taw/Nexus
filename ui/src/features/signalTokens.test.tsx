// @vitest-environment jsdom
//
// THE SIGNAL TOKENS (features/signalTokens): what the list on screen writes on <html>, per meaning, for the calm
// look (fitted to the theme's feed surfaces at the signals module's floors) and Classic (the source colour, the
// preset's lettering); and the writer: one copy of the list per document, so a change in Settings reaches the
// tokens at once, and a meaning switched off leaves no token behind.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { BAR_MIN, COLOUR_VISION, INK_MIN, INK_MIN_HIGH, contrastOf, rgbOf } from '../tokens/signals'
import { SIGNAL_TOKEN_NAMES, hexOfComputed, signalTokens, useSignalTokens, type SignalEnv } from './signalTokens'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SIGNALS, SIGNAL_PRESETS } from '../tokens/signals'
import { presetOf, rowsOf, useSignalHighlights, type StoredHighlights } from './signalHighlights'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('style')
})

const DARK: SignalEnv = { surfaces: ['#0b0f17', '#111827', '#1a2230'], text: '#e7edf6', base: 'dark', high: false, night: false, colourVision: false }
const tokensOf = (stored: StoredHighlights | null, env = DARK) => signalTokens(rowsOf(stored), presetOf(stored?.preset), env)

describe('the tokens', () => {
  it('every meaning on in the standard gets a calm bar, ink and wash that clear the floors on every feed surface', () => {
    const tk = tokensOf(null)
    for (const row of rowsOf(null).filter((r) => r.enabled && r.colour && r.id !== 'watch')) {
      const bar = tk[`--sig-${row.id}-bar`]
      const ink = tk[`--sig-${row.id}-ink`]
      expect(bar, row.id).toMatch(/^#[0-9a-f]{6}$/)
      expect(tk[`--sig-${row.id}-wash`], row.id).toMatch(/^#[0-9a-f]{6}$/)
      for (const s of DARK.surfaces) {
        expect(contrastOf(rgbOf(bar), rgbOf(s)), `${row.id} bar on ${s}`).toBeGreaterThanOrEqual(BAR_MIN)
        expect(contrastOf(rgbOf(ink), rgbOf(s)), `${row.id} ink on ${s}`).toBeGreaterThanOrEqual(INK_MIN)
      }
    }
  })

  it('High contrast raises the ink to its own floor', () => {
    const tk = tokensOf(null, { ...DARK, high: true })
    for (const s of DARK.surfaces) expect(contrastOf(rgbOf(tk['--sig-cq-ink']), rgbOf(s))).toBeGreaterThanOrEqual(INK_MIN_HIGH)
  })

  it('Classic paints the source exactly, lettered black unless the preset letters in its own colour', () => {
    const std = tokensOf(null)
    expect(std['--sig-new-dxcc-fill']).toBe('#ff00ff')
    expect(std['--sig-new-dxcc-fill-ink']).toBe('#000000')
    expect(std['--sig-classic-ink']).toBe('#000000')
    const two = tokensOf({ preset: 'wsjtx-2' })
    expect(two['--sig-new-dxcc-fill']).toBe('#ffff00')
    expect(two['--sig-new-dxcc-fill-ink']).toBe('#aa0000')
    // WSJT-X's LoTW letters in dark red with no fill.
    const wsjtx = tokensOf({ preset: 'wsjtx', enabled: ['lotw'] })
    expect(wsjtx['--sig-lotw-fill']).toBe('transparent')
    expect(wsjtx['--sig-lotw-fill-ink']).toBe('#990000')
  })

  it('a meaning switched off, and the watch list’s, write nothing; a colour by hand is the operator’s', () => {
    const tk = tokensOf({ preset: 'nexus', enabled: ['cq', 'watch'], colours: { cq: '#123456' } })
    expect(Object.keys(tk).filter((k) => k !== '--sig-classic-ink').every((k) => k.startsWith('--sig-cq-'))).toBe(true)
    expect(tk['--sig-cq-fill']).toBe('#123456')
  })

  it('the colour-vision mode remaps the preset’s own sources, never a colour picked by hand', () => {
    const cv = tokensOf(null, { ...DARK, colourVision: true })
    expect(cv['--sig-cq-fill']).toBe(COLOUR_VISION.cq!.bg)
    expect(cv['--sig-cq-fill-ink']).toBe(COLOUR_VISION.cq!.fg)
    const own = tokensOf({ preset: 'nexus', colours: { cq: '#123456' } }, { ...DARK, colourVision: true })
    expect(own['--sig-cq-fill']).toBe('#123456')
  })

  it('writes only the tokens it lists, for every meaning of every preset, and the sheet reads only listed ones', () => {
    const written = new Set<string>()
    for (const p of SIGNAL_PRESETS)
      for (const cv of [false, true]) for (const k of Object.keys(tokensOf({ preset: p.id, enabled: SIGNALS.map((x) => x.id) }, { ...DARK, colourVision: cv }))) written.add(k)
    expect([...written].filter((k) => !SIGNAL_TOKEN_NAMES.includes(k))).toEqual([])
    const sheet = readFileSync(resolve(process.cwd(), 'src', 'features/widgets/ft/ftSignals.css'), 'utf8')
    // The row's own five (`--sig-bar` …) are the sheet's, declared per meaning; the rest are the document's.
    const own = ['--sig-bar', '--sig-ink', '--sig-wash', '--sig-fill', '--sig-fill-ink']
    const read = [...sheet.matchAll(/var\(\s*(--sig-[a-z-]+-(?:bar|ink|wash|fill|fill-ink))\b/g)].map((m) => m[1]).filter((k) => !own.includes(k))
    expect(read.length, 'the sheet reads no meaning token: the check reads nothing').toBeGreaterThan(20)
    expect(read.filter((k) => !SIGNAL_TOKEN_NAMES.includes(k))).toEqual([])
  })

  it('reads a computed colour in each form the browser gives', () => {
    expect(hexOfComputed('rgb(11, 15, 23)')).toBe('#0b0f17')
    expect(hexOfComputed('rgba(11, 15, 23, 1)')).toBe('#0b0f17')
    expect(hexOfComputed('color(srgb 1 0 0)')).toBe('#ff0000')
    expect(hexOfComputed('#ABCDEF')).toBe('#abcdef')
    expect(hexOfComputed('')).toBeNull()
  })
})

describe('the writer', () => {
  /** The page as a browser would paint it: each token's probe reads the dark theme's own colour. */
  function paintDark() {
    const real = window.getComputedStyle
    const by: Record<string, string> = { 'var(--bg)': 'rgb(11, 15, 23)', 'var(--panel)': 'rgb(17, 24, 39)', 'var(--bg-elev)': 'rgb(26, 34, 48)', 'var(--text)': 'rgb(231, 237, 246)' }
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      const bg = (el as HTMLElement).style?.backgroundColor
      if (bg && by[bg]) return { backgroundColor: by[bg] } as CSSStyleDeclaration
      return real(el)
    })
  }

  let list!: ReturnType<typeof useSignalHighlights>
  function Host() {
    useSignalTokens()
    list = useSignalHighlights()
    return null
  }
  const html = () => document.documentElement.style

  it('writes each meaning’s tokens on <html>; a switch made elsewhere in the window removes them at once', async () => {
    paintDark()
    render(<Host />)
    await act(async () => {})
    expect(html().getPropertyValue('--sig-cq-bar')).toMatch(/^#[0-9a-f]{6}$/)
    expect(html().getPropertyValue('--sig-cq-fill')).toBe('#66ff66')
    await act(async () => list.setEnabled('cq', false))
    expect(html().getPropertyValue('--sig-cq-bar')).toBe('')
    expect(html().getPropertyValue('--sig-cq-fill')).toBe('')
    expect(html().getPropertyValue('--sig-new-dxcc-fill')).toBe('#ff00ff')
  })

  it('fits again when the theme or a colour mode changes, not when the window is resized', async () => {
    paintDark()
    render(<Host />)
    await act(async () => {})
    const reads = () => vi.mocked(window.getComputedStyle).mock.calls.length
    const before = reads()
    await act(async () => void document.documentElement.setAttribute('data-viewport', 'md'))
    await act(async () => {})
    expect(reads(), 'a resize restamp re-fitted the signals').toBe(before)
    await act(async () => void document.documentElement.setAttribute('data-night', '1'))
    await act(async () => {})
    expect(reads()).toBeGreaterThan(before)
    document.documentElement.removeAttribute('data-viewport')
    document.documentElement.removeAttribute('data-night')
  })

  it('a page that cannot say its colours (no sheet) writes nothing', async () => {
    render(<Host />)
    await act(async () => {})
    expect(html().getPropertyValue('--sig-cq-bar')).toBe('')
  })
})
