// @vitest-environment jsdom
//
// WHAT THE DIGITAL WATERFALL HANDS THE SPECTRUM RENDERER, BY VALUE (2026-10-04).
//
// The waterfall draws through the renderer (ui/src/spectrum): it fetches the AUDIO row, flattens it,
// sets the range it is drawn in, and commits it, and the renderer draws every picture from those
// commits. So the commits ARE the picture's contract, and they are pinned here number for number
// against the chain the waterfall has always run, written out independently below: the visible
// window's median floor, smoothed across rows, parked `WF_PARK_DB` over the noise, G and Z on top
// (`DIGITAL_WATERFALL_RANGE` 'parked'); nothing at all committed through our own FT transmission, with
// that smoothing frozen through it; and an RF scope row never drawn on the audio axis (the RF-row
// defence). The other rule the constant can name, the rig scope's auto range, is pinned the same
// way, so flipping the constant is a ruling and not an experiment.
//
// The renderer is a recording stand-in: jsdom has no canvas context, and what is under test is what
// the waterfall hands it, not how it rasterises (the harness's pixel fixtures do that, on both
// backends). The waterfall's own effect, row fetch and draw loop run as shipped.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { Waterfall } from './Waterfall'
import { getSpectrumRow } from '../api'
import { agcRange, applyGainZero, flattenRow, MIN_SPAN, parkFloor, spanDb, WF_DB_SPAN, WF_FLOOR_PCT } from '../waterfall'
import { autoRange } from '../spectrum/scaleRange'
import { TX_HOLD_SETTLE_MS } from '../txHold'
import type { DisplayRange, SpectrumFrame, SpectrumRenderer, SpectrumScene } from '../spectrum'

// THE BUDGET (2026-10-09). The slowest case here, "one draw per committed row, and none while the source…", takes
// 0.57 s and 0.57 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than
// one core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', () => ({ getSpectrumRow: vi.fn() }))

/** Which rule the waterfall reads, switched per case (the shipped value is checked below). */
let rule: 'parked' | 'auto' = 'parked'
vi.mock('../waterfall', async (importActual) => {
  const actual = await importActual<typeof import('../waterfall')>()
  const mocked = { ...actual }
  Object.defineProperty(mocked, 'DIGITAL_WATERFALL_RANGE', { get: () => rule, enumerable: true })
  return mocked
})

const commits: { frame: SpectrumFrame & { bins: Float32Array }; range: DisplayRange }[] = []
const scenes: SpectrumScene[] = []
vi.mock('../spectrum', async (importActual) => {
  const actual = await importActual<typeof import('../spectrum')>()
  return {
    ...actual,
    createSpectrumRenderer: (): SpectrumRenderer => ({
      backend: 'canvas2d',
      reason: '',
      canvas: null,
      get rows() {
        return commits.length
      },
      resize() {},
      // The renderer copies the bins it is handed (the waterfall reuses its scratch row), and so
      // does this.
      commitRow: (frame, range) => commits.push({ frame: { ...frame, bins: Float32Array.from(frame.bins) }, range: { ...range } }),
      rowAt: () => null,
      clearHistory() {},
      draw: (scene) => scenes.push(scene),
      destroy() {},
    }),
  }
})

const BINS = 512
/** A seeded row on the audio axis: a noise floor near −90 dBFS with a little tilt, and one carrier. */
function audioRow(k: number, carrierBin = 200): number[] {
  let x = (k + 1) * 2654435761
  const rnd = () => ((x = (x * 1103515245 + 12345) >>> 0) / 2 ** 32)
  return Array.from({ length: BINS }, (_, i) => 0.25 + 0.02 * rnd() + (i / BINS) * 0.03 + (i === carrierBin ? 0.3 : 0))
}

let served: { row: number[]; loHz: number; hiHz: number; source?: string }[] = []
let realRaf: typeof requestAnimationFrame
let realCaf: typeof cancelAnimationFrame

beforeEach(() => {
  rule = 'parked'
  commits.length = 0
  scenes.length = 0
  served = []
  localStorage.clear()
  // Each ask takes the next queued row; with none queued the source answers the empty row a
  // quiet source does (the waterfall commits nothing for it).
  vi.mocked(getSpectrumRow).mockImplementation(() =>
    Promise.resolve(served.shift() ?? { row: [], loHz: 0, hiHz: 4000, source: 'audio' }),
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null)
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
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  globalThis.requestAnimationFrame = realRaf
  globalThis.cancelAnimationFrame = realCaf
  vi.restoreAllMocks()
})

const settle = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)))
async function until(test: () => boolean, what: string) {
  for (let i = 0; i < 200 && !test(); i++) await settle(20)
  expect(test(), what).toBe(true)
}

/** The waterfall's chain, written out: what each served audio row must be committed as. */
function expected(rows: number[][], gain = 0, zero = 0) {
  const view = { lo: 200, hi: 3000 } // the default Std view
  let agc = { floor: 0, ceil: 1, init: false }
  let auto = { floor: 0, ceil: 1 }
  return rows.map((row) => {
    const bins = new Float32Array(row.length)
    flattenRow(row, bins)
    const binHz = 4000 / row.length
    const vLo = Math.max(0, Math.floor((view.lo - 0) / binHz))
    const vHi = Math.min(row.length, Math.ceil((view.hi - 0) / binHz))
    const { floor, ceil } = agcRange(bins.slice(vLo, vHi), WF_FLOOR_PCT)
    agc = agc.init ? { floor: agc.floor + (floor - agc.floor) * 0.1, ceil: agc.ceil + (ceil - agc.ceil) * 0.1, init: true } : { floor, ceil, init: true }
    auto = autoRange(bins, WF_DB_SPAN, vLo, vHi)
    const base = rule === 'auto' ? auto : parkFloor(agc.floor, agc.ceil)
    return { bins, range: applyGainZero(base.floor, base.ceil, gain, zero) }
  })
}

describe('the rows the waterfall commits', () => {
  it('ships the parked floor until the operator rules (2026-10-04)', async () => {
    const actual = await vi.importActual<typeof import('../waterfall')>('../waterfall')
    expect(actual.DIGITAL_WATERFALL_RANGE).toBe('parked')
  })

  it.each(['parked', 'auto'] as const)('%s: each audio row, flattened, in the range the chain gives it, numbered once', async (which) => {
    rule = which
    const rows = Array.from({ length: 6 }, (_, k) => audioRow(k))
    served = rows.map((row) => ({ row, loHz: 0, hiHz: 4000, source: 'audio' }))
    const t0 = Date.now()
    render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} />)
    await until(() => commits.length === rows.length, 'every row committed')
    const want = expected(rows)
    commits.forEach((c, i) => {
      expect([...c.frame.bins], `row ${i}: the flattened values`).toEqual([...want[i].bins])
      expect(c.range, `row ${i}: its range`).toEqual(want[i].range)
      expect([c.frame.seq, c.frame.loHz, c.frame.hiHz, c.frame.dbPerUnit], `row ${i}`).toEqual([i + 1, 0, 4000, WF_DB_SPAN])
      expect(c.frame.tMs).toBeGreaterThanOrEqual(t0)
      expect(c.frame.tMs).toBeLessThanOrEqual(Date.now())
    })
    // CONTROL: the two rules really differ on these rows, so each case can only pass on its own.
    rule = which === 'parked' ? 'auto' : 'parked'
    const other = expected(rows)
    rule = which
    expect(want[5].range).not.toEqual(other[5].range)
  })

  it('a surface whose overs are long (no txHolds) draws what it is served while keyed', async () => {
    const rows = [audioRow(1), audioRow(2)]
    served = rows.map((row) => ({ row, loHz: 0, hiHz: 4000, source: 'audio' }))
    render(<Waterfall transmitting rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} />)
    await until(() => commits.length === 2, 'both rows committed')
    const want = expected(rows)
    expect([...commits[1].frame.bins]).toEqual([...want[1].bins])
  })

  it('an RF scope row is never drawn on the audio axis: it is skipped, and the numbering does not see it', async () => {
    served = [
      { row: audioRow(1), loHz: 0, hiHz: 4000, source: 'audio' },
      { row: audioRow(2), loHz: 144_975_000, hiHz: 145_025_000, source: 'civ' },
      { row: audioRow(3), loHz: 14_000_000, hiHz: 14_200_000, source: 'flex' },
      { row: audioRow(4), loHz: 7_000_000, hiHz: 7_100_000, source: 'yaesu' },
      { row: audioRow(5), loHz: 14_055_988.28125, hiHz: 14_103_988.28125, source: 'tci' },
      { row: audioRow(6), loHz: 0, hiHz: 4000, source: 'audio' },
    ]
    render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} />)
    await until(() => served.length === 0 && commits.length === 2, 'the audio rows committed')
    await settle(100)
    expect(commits.map((c) => [c.frame.seq, c.frame.loHz, c.frame.hiHz])).toEqual([
      [1, 0, 4000],
      [2, 0, 4000],
    ])
    // CONTROL: the same rows labelled audio are committed, so the skip is the label's doing.
    cleanup()
    commits.length = 0
    served = [2, 3, 4, 5].map((k) => ({ row: audioRow(k), loHz: 0, hiHz: 4000, source: 'audio' }))
    render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} />)
    await until(() => commits.length === 4, 'the relabelled rows committed')
    // It asks for the AUDIO row and nothing else (the mocked api has no other spectrum command).
    expect(vi.mocked(getSpectrumRow)).toHaveBeenCalled()
  })
})

// OUR OWN FT OVER HOLDS THE PICTURE STILL, AS WSJT-X DOES (#727). Until now it scrolled black rows, so an operator could
// not see which spots were taken, or check their own TX spot, for as long as they transmitted. The station serves the last
// real row again and again while the key is down (`SpectrumFeed::tx_hold`); its `transmitting` word falls only at the end of
// the PERIOD, about 2 s after an FT8 over has played out, so the key up is read off the rows themselves (../txHold).
describe('the picture through our own FT over', () => {
  const view = (transmitting: boolean) => (
    <Waterfall transmitting={transmitting} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} txHolds />
  )
  const audio = (row: number[]) => ({ row: [...row], loHz: 0, hiHz: 4000, source: 'audio' })
  /** What the station answers from now on, every ask (a new array each time, as an IPC answer is). */
  const serve = (row: () => number[]) =>
    vi.mocked(getSpectrumRow).mockImplementation(() => Promise.resolve(audio(row())))
  let k = 100
  const fresh = () => audioRow(k++)
  /** Quieter than the band by 40 dB or so: the radio's muted receiver. */
  const muted = () => audioRow(k++).map((v) => v * 0.2)
  /** Six live rows, then the key goes down and the station repeats the last of them. */
  async function keyDown() {
    const r = render(view(false))
    const rows = Array.from({ length: 6 }, (_, i) => audioRow(i))
    served = rows.map(audio)
    await until(() => commits.length === 6, 'the live rows committed')
    await settle(40)
    serve(() => rows[5])
    r.rerender(view(true))
    return r
  }

  it.each(['parked', 'auto'] as const)('%s: nothing is drawn while the key is down: no black row, no copy of a row, no redraw', async (which) => {
    rule = which
    await keyDown()
    const drawn = scenes.length
    const asked = vi.mocked(getSpectrumRow).mock.calls.length
    await settle(900)
    expect(vi.mocked(getSpectrumRow).mock.calls.length, 'the rows were asked for all the while').toBeGreaterThan(asked + 5)
    expect(commits.length, 'rows drawn under our own over').toBe(6)
    expect(scenes.length, 'the still picture was drawn again').toBe(drawn)
  })

  it('goes on at the KEY UP, though the station still says transmitting to the end of the period: in the range it had, at the true time', async () => {
    await keyDown()
    await settle(300)
    const up = Date.now()
    serve(fresh)
    await until(() => commits.length >= 10, 'rows drawn after the key up, the word still up')
    const first = commits[6]
    expect(first.frame.tMs - up, 'a row that still holds the mute was drawn').toBeGreaterThanOrEqual(TX_HOLD_SETTLE_MS - 20)
    expect(first.frame.tMs - commits[5].frame.tMs, 'the time the over took is gone from the rows\' times').toBeGreaterThanOrEqual(300 + TX_HOLD_SETTLE_MS - 20)
    expect(commits.map((c) => c.frame.seq)).toEqual(commits.map((_, i) => i + 1))
    for (const c of commits.slice(6)) {
      expect(c.frame.bins.some((v) => v > 0), 'a black row').toBe(true)
      expect(c.range, 'the range moved while the station says transmitting').toEqual(commits[5].range)
    }
  })

  it('the contrast learns nothing from a muted receiver, neither during the over nor at either end of it', async () => {
    const r = await keyDown()
    await settle(200)
    // The receiver still muted in the first rows after the key up, then the band.
    const up = Date.now()
    serve(() => (Date.now() - up < TX_HOLD_SETTLE_MS - 150 ? muted() : fresh()))
    await settle(60)
    r.rerender(view(false))
    await until(() => commits.length >= 7 && Date.now() - up > TX_HOLD_SETTLE_MS + 200, 'rows drawn after the over')
    const want = commits[5].range
    for (const c of commits.slice(6)) expect(Math.abs(c.range.floor - want.floor), 'the black point followed the mute').toBeLessThan(0.005)
    // CONTROL: one muted row, learned from, moves it by more than that.
    const learned = agcRange(muted(), WF_FLOOR_PCT)
    const before = agcRange(Float32Array.from(audioRow(5)), WF_FLOOR_PCT)
    expect(Math.abs(learned.floor - before.floor) * 0.1).toBeGreaterThan(0.005)
  })

  it('Stop TX: the word falls with the key, and the picture goes on soon after', async () => {
    const r = await keyDown()
    await settle(200)
    serve(fresh)
    const up = Date.now()
    r.rerender(view(false))
    await until(() => commits.length >= 8, 'rows drawn after the stop')
    expect(commits[6].frame.tMs - up).toBeLessThan(TX_HOLD_SETTLE_MS + 1000)
  })

  it('rows that go on changing under the word (a key the station does not hold for) are not taken for a key up', async () => {
    const r = render(view(false))
    served = [audio(audioRow(1)), audio(audioRow(2))]
    await until(() => commits.length === 2, 'the live rows committed')
    serve(muted)
    r.rerender(view(true))
    await settle(TX_HOLD_SETTLE_MS + 400)
    expect(commits.length).toBe(2)
    serve(fresh)
    r.rerender(view(false))
    await until(() => commits.length >= 4, 'rows drawn once the word falls')
  })
})

describe('the picture is drawn only when something moved', () => {
  it('one draw per committed row, and none while the source is quiet', async () => {
    const rows = Array.from({ length: 4 }, (_, k) => audioRow(k))
    served = rows.map((row) => ({ row, loHz: 0, hiHz: 4000, source: 'audio' }))
    render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} />)
    await until(() => commits.length === rows.length, 'every row committed')
    await settle(120)
    const after = scenes.length
    // Mount draws once (the empty band); each row at most once more.
    expect(after).toBeGreaterThanOrEqual(1)
    expect(after).toBeLessThanOrEqual(1 + rows.length)
    await settle(300)
    expect(scenes.length, 'frames with no new row drew the picture again').toBe(after)
  })

  it('a paused waterfall keeps committing, draws nothing, and its picture holds still', async () => {
    const { container } = render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} />)
    served = [1, 2, 3, 4, 5, 6].map((k) => ({ row: audioRow(k), loHz: 0, hiHz: 4000, source: 'audio' }))
    await until(() => commits.length === 6, 'live rows committed')
    await settle(60)
    const last = () => scenes[scenes.length - 1]
    const pause = container.querySelector('button.wf-pause') as HTMLButtonElement
    await act(async () => pause.click())
    const drawn = scenes.length
    expect(last().offsetRows).toBe(0)
    served = [7, 8, 9].map((k) => ({ row: audioRow(k), loHz: 0, hiHz: 4000, source: 'audio' }))
    await until(() => commits.length === 9, 'paused rows committed')
    await settle(100)
    expect(scenes.length, 'rows arriving while paused redrew the picture').toBe(drawn)
    // One wheel step back from the PAUSED picture: the three rows that arrived since are not
    // scrolled through first (the newest row on screen had already aged by three).
    const canvas = container.querySelector('canvas.waterfall-canvas') as HTMLCanvasElement
    await act(async () => {
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }))
    })
    expect(last().offsetRows).toBe(3 + 3)
    // Resume: back to the live tail, drawn at once.
    await act(async () => pause.click())
    expect(last().offsetRows).toBe(0)
    expect(scenes.length).toBe(drawn + 2)
  })
})

// THE LEGEND'S READING IS WRITTEN ONLY WHEN IT CHANGES (#670). It was written on every row, eight times a second, with
// the same text almost every time, and in WebKitGTK each write lays out the whole document again: on FT's screen with a
// busy Band Activity that write was a quarter of the web process's load. The reading is still live: a row that moves it
// moves the text.
describe("the legend's reading", () => {
  it('rows that leave the reading where it was do not touch the text; a row that moves it does', async () => {
    const { container } = render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} />)
    const label = container.querySelector('.wf-legend-tick span') as HTMLSpanElement
    // The same row again and again: the smoothed range, and so the reading, stand still after the first.
    served = [1, 1].map(() => ({ row: audioRow(1), loHz: 0, hiHz: 4000, source: 'audio' }))
    await until(() => commits.length === 2, 'the first rows committed')
    const before = label.textContent
    const writes: MutationRecord[] = []
    const watch = new MutationObserver((m) => writes.push(...m))
    watch.observe(label, { childList: true, characterData: true, subtree: true })
    served = Array.from({ length: 6 }, () => ({ row: audioRow(1), loHz: 0, hiHz: 4000, source: 'audio' }))
    await until(() => commits.length === 8, 'six more of the same row committed')
    await settle(40)
    expect(label.textContent).toBe(before)
    expect(writes.length, 'an unchanged reading was written again').toBe(0)
    // Its control: a much louder band widens the range, and the reading follows it.
    served = Array.from({ length: 12 }, (_, k) => ({
      row: audioRow(1).map((v, i) => v + (i % 4 === 0 ? 0.4 + k * 0.01 : 0)),
      loHz: 0,
      hiHz: 4000,
      source: 'audio',
    }))
    await until(() => commits.length === 20, 'the louder rows committed')
    await settle(40)
    watch.disconnect()
    expect(label.textContent).not.toBe(before)
    expect(writes.length).toBeGreaterThan(0)
  })

  // The text is compared with what the span shows, not with a remembered reading, so a reading that goes back to
  // an earlier value after a change is written back too: quiet, loud, then quiet again until the smoothed range
  // has settled where it began, and at every stage the text is the reading of the range the last row was drawn in.
  it('a reading that returns to an earlier value after a change shows it again', async () => {
    const { container } = render(<Waterfall transmitting={false} rxOffsetHz={1500} txOffsetHz={1000} theme="dark" rowMs={20} />)
    const label = container.querySelector('.wf-legend-tick span') as HTMLSpanElement
    const shown = () => {
      const { floor, ceil } = commits[commits.length - 1].range
      return String(ceil - floor > MIN_SPAN ? -Math.round(spanDb(floor, ceil)) : 0).replace('-', '−')
    }
    const quiet = () => ({ row: audioRow(1), loHz: 0, hiHz: 4000, source: 'audio' })
    const loud = () => ({ row: audioRow(1).map((v, i) => v + (i % 4 === 0 ? 0.4 : 0)), loHz: 0, hiHz: 4000, source: 'audio' })
    served = Array.from({ length: 8 }, quiet)
    await until(() => commits.length === 8, 'the quiet rows committed')
    await settle(40)
    const first = label.textContent
    expect(first).toBe(shown())
    served = Array.from({ length: 12 }, loud)
    await until(() => commits.length === 20, 'the loud rows committed')
    await settle(40)
    expect(label.textContent).toBe(shown())
    expect(label.textContent, 'the loud band did not move the reading').not.toBe(first)
    const writes: MutationRecord[] = []
    const watch = new MutationObserver((m) => writes.push(...m))
    watch.observe(label, { childList: true, characterData: true, subtree: true })
    served = Array.from({ length: 120 }, quiet)
    await until(() => commits.length === 140, 'the quiet rows committed again')
    await settle(40)
    watch.disconnect()
    expect(label.textContent).toBe(shown())
    expect(label.textContent, 'the reading did not come back to where it began').toBe(first)
    expect(writes.length).toBeGreaterThan(0)
  })
})
