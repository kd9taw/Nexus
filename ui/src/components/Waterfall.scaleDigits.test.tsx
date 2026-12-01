// @vitest-environment jsdom
//
// #586: SETTINGS ▸ APPEARANCE ▸ SCALE DIGITS SIZE GROWS THE WATERFALL'S FREQUENCY SCALE, AND ONLY IT.
//
// The factor multiplies the strip's text scale: the digits, the room kept between them and the
// strip's height. At 100 % the strip is the one that shipped (the frame fixtures elsewhere hold it
// byte for byte); at 150 % the digits and the strip are half as big again, every mark still stops
// above it, the colour legend is held off the taller strip, and a change reaches a waterfall that is
// already drawing. Read off the overlay's own calls through Waterfall.scale.test.tsx's harness: a
// 1000 × 200 CSS px box at text scale 1.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { Waterfall } from './Waterfall'
import { setScaleDigitsMirror } from '../features/scaleDigits'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', () => ({
  getSpectrumRow: () => new Promise(() => {}),
}))

type Call = { op: string; args: unknown[]; fillStyle: string; alpha: number; font: string }

function recordingCtx() {
  const calls: Call[] = []
  const state: Record<string, unknown> = { fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic' }
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (typeof prop !== 'string') return undefined
      if (prop in target) return target[prop]
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 6 })
      if (prop === 'createLinearGradient') return () => ({ addColorStop() {} })
      return (...args: unknown[]) => {
        calls.push({ op: prop, args, fillStyle: String(target.fillStyle), alpha: Number(target.globalAlpha), font: String(target.font) })
      }
    },
    set(target, prop, value) {
      if (typeof prop === 'string') target[prop] = value
      return true
    },
  })
  return { ctx, calls }
}

const W = 1000
const H = 200
const STRIP = 18
const WF_H = H - STRIP
const TX = '#a1b2c3'
const RX = '#c3b2a1'
const INK = '#fefdfc'

let overlay: ReturnType<typeof recordingCtx>
let realRaf: typeof requestAnimationFrame
let realCaf: typeof cancelAnimationFrame

beforeEach(() => {
  localStorage.clear()
  overlay = recordingCtx()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return (this.classList.contains('waterfall-overlay') ? overlay.ctx : null) as unknown as CanvasRenderingContext2D
  } as unknown as typeof HTMLCanvasElement.prototype.getContext)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON() {} }) as DOMRect,
  )
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList) as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  realRaf = globalThis.requestAnimationFrame
  realCaf = globalThis.cancelAnimationFrame
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 16) as unknown as number) as typeof requestAnimationFrame
  globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id as unknown as NodeJS.Timeout)) as typeof cancelAnimationFrame
  for (const [k, v] of Object.entries({ '--tx': TX, '--rx': RX, '--well-bg': '#010203', '--well-ink': INK, '--mark': '#123456' }))
    document.documentElement.style.setProperty(k, v)
})

afterEach(() => {
  cleanup()
  globalThis.requestAnimationFrame = realRaf
  globalThis.cancelAnimationFrame = realCaf
  document.documentElement.removeAttribute('style')
  localStorage.clear()
  vi.restoreAllMocks()
})

const frames = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)))
function lastFrame(): Call[] {
  const at = overlay.calls.map((c) => c.op).lastIndexOf('clearRect')
  return overlay.calls.slice(at)
}
async function paint(props: Partial<React.ComponentProps<typeof Waterfall>> = {}, zoom?: string) {
  overlay.calls.length = 0
  if (zoom != null) localStorage.setItem('nexus.waterfall.ft.zoom', zoom)
  render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" {...props} />)
  await frames(120)
  return lastFrame()
}
/** The scale's labels: the digits drawn in the well's ink, with their font and height. */
const labels = (f: Call[]) => f.filter((c) => c.op === 'fillText' && c.fillStyle === INK && /^\d+$/.test(String(c.args[0])))
const fonts = (f: Call[]) => new Set(labels(f).map((c) => c.font))
/** The strip's ground: the one full-width fillRect at the well's ground alpha. */
const ground = (f: Call[]) => f.find((c) => c.op === 'fillRect' && (c.args[0] as number) === 0 && (c.args[2] as number) === W && c.alpha === 0.92)?.args as number[] | undefined

afterEach(() => setScaleDigitsMirror(100))

describe('#586 the scale digits size', () => {
  it('100 %: the strip that shipped — 18 px, 10 px digits, read at 500 Hz steps', async () => {
    const f = await paint()
    expect(ground(f)).toEqual([0, WF_H, W, STRIP])
    expect(fonts(f)).toEqual(new Set(['10px system-ui, sans-serif']))
    expect(labels(f).map((c) => Number(c.args[0]))).toEqual([500, 1000, 1500, 2000, 2500, 3000])
    for (const c of labels(f)) expect(c.args[2]).toBe(WF_H + STRIP / 2)
  })
  it('150 %: the digits and the strip grow half as big again, and no marker runs into it', async () => {
    setScaleDigitsMirror(150)
    const f = await paint({ markerWidthHz: 50 })
    const strip = Math.round(STRIP * 1.5)
    expect(ground(f)).toEqual([0, H - strip, W, strip])
    expect(fonts(f)).toEqual(new Set(['15px system-ui, sans-serif']))
    expect(labels(f).map((c) => Number(c.args[0]))).toEqual([500, 1000, 1500, 2000, 2500, 3000])
    for (const c of labels(f)) expect(c.args[2]).toBe(H - strip + strip / 2)
    for (const fill of [TX, RX]) {
      const rs = f.filter((c) => c.op === 'fillRect' && c.fillStyle === fill)
      expect(rs.length, `${fill} drawn`).toBeGreaterThan(0)
      for (const c of rs) expect((c.args[1] as number) + (c.args[3] as number)).toBeLessThanOrEqual(H - strip)
    }
    // The other text on the picture keeps the UI scale alone: the RX/TX labels stay 10 px.
    for (const c of f.filter((c) => c.op === 'fillText' && ['TX', 'RX'].includes(String(c.args[0]))))
      expect(c.font).toBe('600 10px system-ui, sans-serif')
  })
  it('the colour legend is held off the taller strip, and keeps the sheet’s own cap at 100 %', async () => {
    const at100 = render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" />)
    expect((at100.container.querySelector('.wf-legend') as HTMLElement).style.maxHeight).toBe('')
    cleanup()
    setScaleDigitsMirror(150)
    const at150 = render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" />)
    expect((at150.container.querySelector('.wf-legend') as HTMLElement).style.maxHeight).toBe('calc(100% - 39px)')
  })
  it('a change reaches a waterfall already drawing, on its next frame', async () => {
    await paint()
    act(() => setScaleDigitsMirror(160))
    await frames(120)
    const strip = Math.round(STRIP * 1.6)
    expect(ground(lastFrame())).toEqual([0, H - strip, W, strip])
    expect(fonts(lastFrame())).toEqual(new Set(['16px system-ui, sans-serif']))
  })
})
