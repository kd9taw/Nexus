// @vitest-environment jsdom
//
// A RENDERER WHOSE PROBE CAME BACK EMPTY ASKS AGAIN, ON ITS OWN WEBGL2 (#670). The page runs one probe, lent the first
// renderer's WebGL2, and every renderer made before it answers shares its verdict. When that first renderer is gone
// before the probe draws (React's StrictMode builds every renderer twice and destroys the first), the probe has nothing
// to draw on and answers no verdict, and every renderer sharing it kept WebGL2 for good, never timed: on a machine where
// canvas-2D is twenty times faster. The probe itself draws, so it is proved in a real browser; here it is a stand-in.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Verdict } from './choose'

const verdicts: (Verdict | null)[] = []
const lent: unknown[] = []
/** What the renderer told the diagnostic log (`noteChoice`'s arguments). */
const notes = vi.hoisted(() => [] as unknown[][])
vi.mock('./choose', () => ({
  askedFor: () => null,
  settled: () => null,
  noteChoice: (...args: unknown[]) => notes.push(args),
  probeOnce: (gl: unknown) => {
    lent.push(gl)
    return Promise.resolve(verdicts.shift() ?? null)
  },
}))
vi.mock('./webgl2', () => ({
  WebGl2Backend: {
    create: (canvas: HTMLCanvasElement) => ({
      kind: 'webgl2',
      canvas,
      resize() {},
      rowCommitted() {},
      draw() {},
      destroy() {},
      lost() {},
    }),
  },
}))

const CANVAS2D: Verdict = { pick: 'canvas2d', why: 'the probe timed WebGL2 at 1.00 ms a frame and canvas-2D at 0.05 ms' }
const settle = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => {
  verdicts.length = 0
  lent.length = 0
  notes.length = 0
})

describe("the probe's verdict", () => {
  it('an empty answer is asked for again, on this renderer, and its verdict is taken', async () => {
    const { createSpectrumRenderer } = await import('./index')
    verdicts.push(null, CANVAS2D)
    const r = createSpectrumRenderer(document.createElement('div'))
    await settle()
    expect(lent.length).toBe(2)
    expect(lent[1]).toBe(lent[0])
    // jsdom has no 2-D context, so canvas-2D cannot draw here; what the renderer says is the verdict's.
    expect(r.reason).toBe(CANVAS2D.why)
    r.destroy()
  })

  it('asks once more, not for ever', async () => {
    const { createSpectrumRenderer } = await import('./index')
    const r = createSpectrumRenderer(document.createElement('div'))
    await settle()
    await settle()
    expect(lent.length).toBe(2)
    expect(r.reason).toBe('')
    r.destroy()
  })

  it('a renderer already destroyed asks nothing more', async () => {
    const { createSpectrumRenderer } = await import('./index')
    const r = createSpectrumRenderer(document.createElement('div'))
    r.destroy()
    await settle()
    expect(lent.length).toBe(1)
  })

  it("tells the diagnostic log the probe's verdict, after the probe answers", async () => {
    const { createSpectrumRenderer } = await import('./index')
    const timed: Verdict = { ...CANVAS2D, probe: { glMs: 1, cpuMs: 0.05, tookMs: 9, glFrames: 2 } }
    verdicts.push(timed)
    const r = createSpectrumRenderer(document.createElement('div'))
    expect(notes).toEqual([])
    await settle()
    expect(notes).toEqual([['canvas2d', 'probe', '', timed.probe]])
    r.destroy()
  })

  it('tells it WebGL2 stays untimed when the probe never drew, and a destroyed renderer tells it nothing', async () => {
    const { createSpectrumRenderer } = await import('./index')
    const gone = createSpectrumRenderer(document.createElement('div'))
    gone.destroy()
    await settle()
    expect(notes).toEqual([])
    const r = createSpectrumRenderer(document.createElement('div'))
    await settle()
    await settle()
    expect(notes).toEqual([['webgl2', 'untimed', '', undefined]])
    r.destroy()
  })
})
