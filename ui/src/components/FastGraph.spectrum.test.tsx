// @vitest-environment jsdom
//
// THE FAST GRAPH'S FREQUENCY PICTURE. WSJT-X's Fast Graph draws, above the power trace of each
// period, a picture of 0–3 kHz against time: 64 rows, frequency upward (WSJT-X 3.0.2
// `widgets/fastplot.cpp:177-186`, `drawPoint(j, 64-i)` from `hspec.f90`'s `s(0:63,jh)`), then the
// green curve under it (`:188-197`). A station off MSK144's 1500 Hz centre shows there as energy
// off the centre line, which the power trace alone cannot tell from one on it.
//
// Held here: each period's picture is 64 rows with the higher frequency in the higher row and
// stands above that period's trace; the receive centre and the two edges of the F Tol window are
// drawn across both pictures where their frequencies are; they move with Rx and F Tol.
//
// A recording context stands in for the paint target (jsdom has no 2D canvas).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { FastGraph } from './FastGraph'

type Sample = { seq: number; unixMs: number; rms: number; spec?: string }
let batches: Sample[][] = []
vi.mock('../api', () => ({
  getFastPower: () => Promise.resolve(batches.shift() ?? []),
}))

/** A column with one bright bin: two hex digits a bin, bin 0 (0 Hz) first. */
const column = (hot: number) => Array.from({ length: 64 }, (_, i) => (i === hot ? 'f0' : '30')).join('')

type Call = { op: string; args: unknown[]; strokeStyle: string; dash: number[] }
let calls: Call[] = []
/** Every picture handed to the canvas: its size and a copy of its pixels. */
let pictures: Array<{ width: number; height: number; data: Uint8ClampedArray }> = []
let resized: (() => void) | null = null
const W = 900
const H = 400
/** A period boundary (15 s), so a sample's place in its period is what the test says it is. */
const T0 = 1_800_000_000_000

beforeEach(() => {
  calls = []
  pictures = []
  const state: Record<string, unknown> = { fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, font: '', imageSmoothingEnabled: true }
  let dash: number[] = []
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (typeof prop !== 'string') return undefined
      if (prop in target) return target[prop]
      if (prop === 'createImageData') return (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) })
      if (prop === 'putImageData')
        return (img: { width: number; height: number; data: Uint8ClampedArray }) => pictures.push({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) })
      if (prop === 'setLineDash') return (d: number[]) => (dash = d)
      return (...args: unknown[]) => calls.push({ op: prop, args, strokeStyle: String(target.strokeStyle), dash })
    },
    set(target, prop, value) {
      if (typeof prop === 'string') target[prop] = value
      return true
    },
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: W, height: H, left: 0, top: 0, right: W, bottom: H, x: 0, y: 0, toJSON: () => ({}) })
  globalThis.ResizeObserver = class {
    constructor(cb: ResizeObserverCallback) {
      resized = () => cb([] as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver)
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  // The period before: a signal in bin 20 at 3 s. This period: one in bin 34 (1617 Hz) at 7 s.
  batches = [
    [
      { seq: 1, unixMs: T0 - 15_000 + 3_000, rms: 0.2, spec: column(20) },
      { seq: 2, unixMs: T0 + 7_000, rms: 0.2, spec: column(34) },
    ],
  ]
})

afterEach(() => {
  cleanup()
  resized = null
  vi.restoreAllMocks()
})

const settle = (ms = 60) => act(() => new Promise((r) => setTimeout(r, ms)))
async function drawn(props: { rxHz?: number; ftolHz?: number } = {}) {
  const view = render(<FastGraph periodS={15} theme="dark" rxHz={props.rxHz ?? 1500} ftolHz={props.ftolHz ?? 100} />)
  await act(async () => resized?.())
  await settle()
  return view
}
/** The last frame's pictures on the canvas, top first: [x, y, w, h] of each. */
function placed(): number[][] {
  const all = calls.filter((c) => c.op === 'drawImage').map((c) => (c.args as number[]).slice(-4))
  return all.slice(-2)
}
/** The brightest row of a picture at the column a time falls in. */
function brightestRow(p: { width: number; height: number; data: Uint8ClampedArray }, sec: number): number {
  const x = Math.min(p.width - 1, Math.floor((sec / 15) * p.width))
  let best = 0
  let top = -1
  for (let row = 0; row < p.height; row++) {
    const o = (row * p.width + x) * 4
    const sum = p.data[o] + p.data[o + 1] + p.data[o + 2]
    if (sum > top) {
      top = sum
      best = row
    }
  }
  return best
}
/** The horizontal lines stroked across the whole width in the last frame, as { y, dashed }. */
function marks(): Array<{ y: number; dashed: boolean }> {
  const out: Array<{ y: number; dashed: boolean }> = []
  const frame = lastFrame()
  for (let i = 0; i + 1 < frame.length; i++) {
    const [a, b] = [frame[i], frame[i + 1]]
    if (a.op === 'moveTo' && b.op === 'lineTo' && a.args[0] === 0 && b.args[0] === W && a.args[1] === b.args[1]) out.push({ y: a.args[1] as number, dashed: b.dash.length > 0 })
  }
  return out
}
function lastFrame(): Call[] {
  const starts = calls.map((c, i) => (c.op === 'fillRect' && c.args[0] === 0 && c.args[1] === 0 && c.args[2] === W && c.args[3] === H ? i : -1)).filter((i) => i >= 0)
  return calls.slice(starts[starts.length - 1])
}

describe('the Fast Graph draws WSJT-X’s frequency picture above the power trace', () => {
  it('each period’s picture is 64 rows over 0–3 kHz with frequency upward', async () => {
    await drawn()
    const last = pictures.slice(-2)
    expect(last.length, 'a picture for this period and one for the last').toBe(2)
    expect(last.map((p) => p.height)).toEqual([64, 64])
    // Row 0 is the top: bin b is row 63 - b.
    expect(brightestRow(last[0], 7), 'this period: bin 34').toBe(63 - 34)
    expect(brightestRow(last[1], 3), 'the period before: bin 20').toBe(63 - 20)
  })

  it('each picture stands above its own period’s trace, this period on top', async () => {
    await drawn()
    const [cur, prev] = placed()
    expect(cur, 'no picture was placed on the canvas').toBeDefined()
    expect(cur[0]).toBe(0)
    expect(cur[2]).toBe(W)
    expect(prev[2]).toBe(W)
    expect(cur[1], 'this period’s picture starts the canvas').toBe(0)
    expect(prev[1], 'the last period’s picture is in the lower half').toBeGreaterThanOrEqual(H / 2)
    // The power trace of each period is drawn under its picture and above the next picture.
    const traceYs = lastFrame()
      .filter((c) => c.op === 'moveTo' && c.args[0] !== 0)
      .map((c) => c.args[1] as number)
    expect(traceYs.length, 'both traces').toBe(2)
    expect(traceYs[0]).toBeGreaterThanOrEqual(cur[1] + cur[3])
    expect(traceYs[0]).toBeLessThan(prev[1])
    expect(traceYs[1]).toBeGreaterThanOrEqual(prev[1] + prev[3])
    // The picture is the larger part of its panel, as in WSJT-X's (64 rows over a 30-row curve).
    expect(cur[3]).toBeGreaterThan(H / 4)
  })

  it('the receive centre and both F Tol edges are drawn across each picture where their frequencies are', async () => {
    await drawn({ rxHz: 1500, ftolHz: 100 })
    const [cur, prev] = placed()
    const yOf = (p: number[], hz: number) => p[1] + p[3] * (1 - hz / 3000)
    const m = marks()
    for (const p of [cur, prev]) {
      const centre = m.find((x) => Math.abs(x.y - yOf(p, 1500)) <= 1)
      expect(centre, 'the centre line at 1500 Hz').toBeDefined()
      expect(centre!.dashed, 'the centre is a solid line').toBe(false)
      for (const hz of [1400, 1600]) {
        const edge = m.find((x) => Math.abs(x.y - yOf(p, hz)) <= 1)
        expect(edge, `the F Tol edge at ${hz} Hz`).toBeDefined()
        expect(edge!.dashed, 'an edge is a dashed line').toBe(true)
      }
    }
  })

  it('at both ends of each picture the window is a bar as tall as F Tol reaches, the centre a tick through it', async () => {
    await drawn({ rxHz: 1500, ftolHz: 300 })
    const fills = lastFrame().filter((c) => c.op === 'fillRect') as Array<Call & { args: number[] }>
    for (const p of placed()) {
      const yOf = (hz: number) => p[1] + p[3] * (1 - hz / 3000)
      const bars = fills.filter((c) => Math.abs(c.args[1] - yOf(1800)) <= 1 && Math.abs(c.args[3] - (yOf(1200) - yOf(1800))) <= 2 && c.args[2] < 20)
      expect(bars.map((c) => (c.args[0] === 0 ? 'left' : c.args[0] + c.args[2] === W ? 'right' : '?')).sort(), 'the window’s bars').toEqual(['left', 'right'])
      const ticks = fills.filter((c) => Math.abs(c.args[1] - yOf(1500)) <= 1 && c.args[3] <= 2 && c.args[2] < 40 && c.args[2] > bars[0].args[2])
      expect(ticks.length, 'the centre’s ticks').toBe(2)
    }
    // A narrower F Tol is a shorter bar.
    cleanup()
    calls = []
    batches = [[{ seq: 2, unixMs: T0 + 7_000, rms: 0.2, spec: column(34) }]]
    await drawn({ rxHz: 1500, ftolHz: 100 })
    const p = placed()[0]
    const narrow = (lastFrame().filter((c) => c.op === 'fillRect') as Array<Call & { args: number[] }>).filter((c) => c.args[0] === 0 && c.args[2] < 20 && Math.abs(c.args[1] - (p[1] + p[3] * (1 - 1600 / 3000))) <= 1 && c.args[3] > 2)
    expect(narrow[0]?.args[3]).toBeLessThan((p[3] * 600) / 3000 - 5)
  })

  it('the marks follow Rx and F Tol', async () => {
    await drawn({ rxHz: 1600, ftolHz: 300 })
    const [cur] = placed()
    const yOf = (hz: number) => cur[1] + cur[3] * (1 - hz / 3000)
    const ys = marks().map((x) => x.y)
    for (const hz of [1600, 1300, 1900]) expect(ys.some((y) => Math.abs(y - yOf(hz)) <= 1), `${hz} Hz`).toBe(true)
    expect(ys.some((y) => Math.abs(y - yOf(1500)) <= 1), 'nothing is left at the old centre').toBe(false)
  })

  it('a station with no spectrum in its samples still draws the trace, and no picture', async () => {
    batches = [[{ seq: 1, unixMs: T0 + 7_000, rms: 0.2 }]]
    await drawn()
    expect(calls.some((c) => c.op === 'drawImage')).toBe(false)
    expect(lastFrame().some((c) => c.op === 'stroke')).toBe(true)
  })
})
