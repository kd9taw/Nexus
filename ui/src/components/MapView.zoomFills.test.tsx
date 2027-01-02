// @vitest-environment jsdom
//
// ZOOMING OUT NEVER LEAVES A SMALL MAP IN A CORNER (#836). On Flat and Beam the whole Earth, in the middle, is the widest
// view, and on the way out the map always covers the place it opened in, wherever it was dragged or the wheel was
// turned. The pan used to stay as it was, or to go with the pointer, while the map shrank to half its size. The buttons
// and the wheel reach the same views. Harness: MapView.regional.test.tsx's, with the projection builder watched; the map's
// outline is read off the projection it really draws with. The drawn pixels: probe/mapkeys-probe.mjs, ZOOM.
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
  readRotatorState: vi.fn(async () => null),
}))
const seen = vi.hoisted(() => ({ view: null as null | { zoom: number; panX: number; panY: number } }))
vi.mock('../mapGeo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mapGeo')>()
  return {
    ...actual,
    makeProjection: (...a: Parameters<typeof actual.makeProjection>) => {
      if (a[4]) seen.view = a[4]
      return actual.makeProjection(...a)
    },
  }
})

import { MapView } from './MapView'

vi.setConfig({ testTimeout: 15_000 })
/** The map's box: a usual one, and one narrower than high. */
const WIDE: [number, number] = [600, 400]
const TALL: [number, number] = [500, 900]
let [W, H] = WIDE
const observers = new Set<(e: unknown[]) => void>()
class RO {
  constructor(private cb: (e: unknown[]) => void) {}
  observe() { observers.add(this.cb) }
  unobserve() {}
  disconnect() { observers.delete(this.cb) }
}
/** The map's box changes size. */
const resize = async (box: [number, number]) => {
  ;[W, H] = box
  await act(async () => observers.forEach((cb) => cb([])))
}
beforeEach(() => {
  localStorage.clear()
  seen.view = null
  ;[W, H] = WIDE
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (_t, k) => {
      if (k === 'measureText') return () => ({ width: 0 })
      return () => ({ addColorStop() {} })
    },
    set: () => true,
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as RenderingContext)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => W)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => H)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ left: 0, top: 0, width: W, height: H, right: W, bottom: H, x: 0, y: 0, toJSON() {} }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type At = [number, number]
async function mount(projection: 'world' | 'aeqd' | 'globe', over: object = {}) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(<MapView myGrid="EN52" myCall="" theme={'dark' as never} stations={[]} prop={null} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection={projection} {...over} />)
  })
  await act(async () => void (await new Promise((res) => setTimeout(res, 20))))
  const canvas = r.container.querySelector<HTMLCanvasElement>('.map-canvas-wrap > canvas:not([aria-hidden])')!
  return {
    press: async (name: 'Zoom in' | 'Zoom out', n = 1) => {
      for (let i = 0; i < n; i++) await act(async () => void fireEvent.click(r.container.querySelector(`[aria-label="${name}"]`)!))
    },
    wheel: async (n: number, deltaY: number, [clientX, clientY]: At = [W / 2, H / 2]) => {
      for (let i = 0; i < n; i++) await act(async () => void fireEvent.wheel(canvas, { deltaY, clientX, clientY }))
    },
    drag: async (dx: number, dy: number) => {
      await act(async () => void fireEvent.pointerDown(canvas, { clientX: 300, clientY: 200, pointerId: 1 }))
      await act(async () => void fireEvent.pointerMove(canvas, { clientX: 300 + dx, clientY: 200 + dy, pointerId: 1 }))
      await act(async () => void fireEvent.pointerUp(canvas, { clientX: 300 + dx, clientY: 200 + dy, pointerId: 1 }))
    },
  }
}
type Flat = 'world' | 'aeqd'
/** The map's outline in its box, left, right, top and bottom, in px: Flat's 2:1 world, or the square round Beam's disc. */
function outline(kind: Flat) {
  const v = seen.view!
  const w = (kind === 'world' ? Math.min(W, 2 * H) : Math.min(W, H) * 0.94) * v.zoom
  const h = kind === 'world' ? w / 2 : w
  return [W / 2 + v.panX - w / 2, W / 2 + v.panX + w / 2, H / 2 + v.panY - h / 2, H / 2 + v.panY + h / 2].map(Math.round)
}
/** Is `now` over all of `opened`? */
const covers = (now: number[], opened: number[]) => now[0] <= opened[0] + 1 && now[1] >= opened[1] - 1 && now[2] <= opened[2] + 1 && now[3] >= opened[3] - 1
/** The place under a point of the box, in px of the map as it opens, from its middle. */
const under = ([x, y]: At): At => [(x - W / 2 - seen.view!.panX) / seen.view!.zoom, (y - H / 2 - seen.view!.panY) / seen.view!.zoom]
const expectUnder = (at: At, want: At, what: string) => {
  const is = under(at)
  expect(Math.hypot(is[0] - want[0], is[1] - want[1]), what).toBeLessThan(0.01)
}

describe('zooming out never leaves a small map in a corner', () => {
  for (const kind of ['world', 'aeqd'] as const)
    for (const box of [WIDE, TALL]) {
      const name = `${kind === 'world' ? 'Flat' : 'Beam'} ${box.join('×')}`
      it(`${name}: minus and the wheel stop at the whole Earth, in the middle`, async () => {
        ;[W, H] = box
        const m = await mount(kind)
        const opened = outline(kind)
        await m.press('Zoom out', 3)
        expect(outline(kind), 'minus').toEqual(opened)
        await m.wheel(12, 4, [W * 0.1, H * 0.9])
        expect(outline(kind), 'the wheel').toEqual(opened)
        await m.press('Zoom in')
        expect(seen.view!.zoom, 'the first plus after that zooms in').toBeCloseTo(1.3, 9)
      })

      it(`${name}: zoomed in, dragged and zoomed out again, the map covers the place it opened in all the way, and ends there`, async () => {
        // At 3.7 times its size: dragged with the middle of the box still on the map, and with the map almost out of the box.
        for (const out of ['minus', 'the wheel'] as const) for (const halves of [3.2, 4.5]) {
          ;[W, H] = box
          const m = await mount(kind)
          const opened = outline(kind)
          await m.press('Zoom in', 5)
          await m.drag((-halves * (opened[1] - opened[0])) / 2, (halves * (opened[3] - opened[2])) / 2)
          expect(covers(outline(kind), opened), 'CONTROL: a drag is free, and uncovers it').toBe(false)
          for (let i = 0; i < 12; i++) {
            if (out === 'minus') await m.press('Zoom out')
            else await m.wheel(1, 4, [W * 0.2, H * 0.3])
            expect(covers(outline(kind), opened), `${out}, dragged by ${halves}, step ${i + 1}: ${outline(kind)}`).toBe(true)
          }
          expect(outline(kind), out).toEqual(opened)
          cleanup()
        }
      })

      it(`${name}: in with the wheel at one corner and out at the other, the same`, async () => {
        ;[W, H] = box
        const m = await mount(kind)
        const opened = outline(kind)
        await m.wheel(8, -4, [W * 0.9, H * 0.1])
        for (let i = 0; i < 12; i++) {
          await m.wheel(1, 4, [W * 0.1, H * 0.9])
          expect(covers(outline(kind), opened), `step ${i + 1}: ${outline(kind)}`).toBe(true)
        }
        expect(outline(kind)).toEqual(opened)
      })

      it(`${name}: in, the place under the pointer stays there, also after a drag of the map as it opens`, async () => {
        ;[W, H] = box
        for (const moved of [0, 90]) {
          const m = await mount(kind)
          if (moved) await m.drag(moved, -moved)
          // A place on the map near its upper edge.
          const at: At = [W / 2 + 60, H / 2 - 90]
          const place = under(at)
          for (let i = 1; i <= 10; i++) {
            await m.wheel(1, -4, at)
            expectUnder(at, place, `dragged by ${moved}, step ${i}`)
          }
          cleanup()
        }
      })
    }
})

describe('a box that changes size: in and out of full screen, a divider, the window', () => {
  for (const kind of ['world', 'aeqd'] as const)
    it(`${kind}: what stood in the middle of it stays there, and the map still covers the place it opens in`, async () => {
      const full: [number, number] = [1900, 1000]
      ;[W, H] = full
      const m = await mount(kind)
      await m.wheel(12, -4, [W * 0.7, H * 0.2])
      const place = under([W / 2, H / 2])
      expect(Math.hypot(...place), 'CONTROL: zoomed in away from the middle').toBeGreaterThan(200)
      for (const box of [WIDE, TALL, [600, 0], full] as [number, number][]) {
        await resize(box)
        if (!H) continue // pulled flat: no size to go by
        const k = (kind === 'world' ? Math.min(W, 2 * H) : Math.min(W, H)) / (kind === 'world' ? 1900 : 1000)
        expectUnder([W / 2, H / 2], [place[0] * k, place[1] * k], String(box))
      }
      await resize(WIDE)
      const at = outline(kind)
      cleanup()
      await mount(kind)
      expect(covers(at, outline(kind))).toBe(true)
    })

  it('the APRS map keeps its own pan', async () => {
    const m = await mount('world', { embedded: { aprs: true } })
    await m.drag(70, 20)
    await resize([300, 200])
    expect(seen.view!.panX).toBe(70)
  })
})

describe('the buttons and the wheel reach the same views', () => {
  it('plus and minus keep the place in the middle of the window there', async () => {
    for (const kind of ['world', 'aeqd'] as const) {
      const m = await mount(kind)
      await m.press('Zoom in', 5)
      await m.drag(-150, 90)
      const middle: At = [W / 2, H / 2]
      const place = under(middle)
      await m.press('Zoom in', 2)
      expectUnder(middle, place, `${kind}, in`)
      await m.press('Zoom out', 2)
      expectUnder(middle, place, `${kind}, out`)
      cleanup()
    }
  })

  it('a plus after the wheel went far in goes further in, not back out, and both stop at the same closest view', async () => {
    for (const kind of ['world', 'aeqd'] as const) {
      const m = await mount(kind)
      await m.wheel(20, -4)
      const far = seen.view!.zoom
      expect(far, 'CONTROL').toBeGreaterThan(10)
      await m.press('Zoom in')
      expect(seen.view!.zoom).toBeCloseTo(far * 1.3, 6)
      await m.press('Zoom in', 15)
      const closest = seen.view!.zoom
      await m.wheel(5, -4)
      expect(seen.view!.zoom).toBe(closest)
      cleanup()
    }
  })
})

describe('what stays as it was', () => {
  it('a drag is free', async () => {
    const m = await mount('world')
    await m.drag(40, -30)
    expect([seen.view!.panX, seen.view!.panY]).toEqual([40, -30])
  })

  it('zooming in beside a map dragged away brings it back', async () => {
    const m = await mount('world')
    await m.drag(400, 0)
    expect(outline('world')[0], 'CONTROL: the middle of the box is empty').toBeGreaterThan(W / 2)
    await m.press('Zoom in', 3)
    expect(outline('world')[0]).toBeLessThan(W / 2)
  })

  it('the Globe still zooms out to a small ball, and its plus stops where it did', async () => {
    const g = await mount('globe')
    await g.press('Zoom out', 3)
    expect(seen.view!.zoom).toBe(0.5)
    await g.press('Zoom in', 20)
    expect(seen.view!.zoom).toBe(10)
  })

  it('the APRS map still zooms out past the whole Earth, and its pan is its own', async () => {
    const m = await mount('world', { embedded: { aprs: true } })
    await m.drag(70, 20)
    await m.press('Zoom out', 30)
    expect(seen.view!.zoom).toBe(0.5)
    expect(seen.view!.panX).toBe(70)
    await m.wheel(3, -4)
    await m.wheel(6, 4)
    expect(seen.view!.zoom, 'the wheel').toBe(0.5)
  })
})
