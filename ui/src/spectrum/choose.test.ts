// @vitest-environment jsdom
//
// The choice's pure half: what a renderer string and the probe's times decide, and the hidden
// setting. The probe itself draws, so it is proved in a real browser (ui/spectrum-harness,
// `capability`); how the renderer acts on all of this is in index.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askedFor, byName, byTimes, choiceLine, decisive, rendererName } from './choose'

describe('byName', () => {
  it.each([
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'llvmpipe (LLVM 15.0.7, 256 bits)',
    'softpipe',
    'ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Apple Software Renderer',
  ])('sends a software rasteriser to canvas-2D: %s', (name) => {
    expect(byName(name)).toEqual({ pick: 'canvas2d', why: `WebGL2 is software-rendered here (${name}); canvas-2D is faster` })
  })

  it.each([
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Mesa Intel(R) UHD Graphics 620 (KBL GT2)',
    // A GPU's string can name LLVM (Mesa's shader compiler) without being llvmpipe.
    'AMD Radeon RX 6600 (radeonsi, navi23, LLVM 15.0.7, DRM 3.49, 6.1.0)',
    'Apple M1',
    'V3D 4.2',
  ])('keeps WebGL2 for a GPU: %s', (name) => {
    expect(byName(name)).toEqual({ pick: 'webgl2', why: '' })
  })

  it('leaves a masked string to the probe', () => {
    expect(byName(null)).toBeNull()
  })
})

describe('rendererName', () => {
  const UNMASKED_RENDERER = 0x9246
  const context = (ext: object | null, value: unknown) =>
    ({
      getExtension: (name: string) => (name === 'WEBGL_debug_renderer_info' ? ext : null),
      getParameter: (p: number) => (p === UNMASKED_RENDERER ? value : null),
    }) as unknown as WebGL2RenderingContext
  const ext = { UNMASKED_RENDERER_WEBGL: UNMASKED_RENDERER }

  it('reads the unmasked renderer string', () => {
    expect(rendererName(context(ext, 'llvmpipe (LLVM 15.0.7, 256 bits)'))).toBe('llvmpipe (LLVM 15.0.7, 256 bits)')
  })

  it('is null where the extension is masked, or the string is empty', () => {
    expect(rendererName(context(null, 'llvmpipe'))).toBeNull()
    expect(rendererName(context(ext, ''))).toBeNull()
    expect(rendererName(context(ext, null))).toBeNull()
  })

  // WebKit answers a placeholder rather than nothing. On Linux it is a mask: WebKitGTK 2.52.6 answers it on a machine
  // whose WebGL2 is software-rendered, where the probe picks canvas-2D by twenty times (#670). Read as a GPU's name it
  // put every Linux operator on WebGL2 and the probe never ran. On a Mac every GPU answers it and is a real GPU, so it
  // keeps WebGL2 by name there, as it always did.
  const as = (ua: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
  afterEach(() => vi.restoreAllMocks())

  it("is null for WebKitGTK's placeholder on Linux, so the probe decides", () => {
    as('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')
    expect(rendererName(context(ext, 'Apple GPU'))).toBeNull()
    expect(byName(rendererName(context(ext, 'Apple GPU')))).toBeNull()
    expect(rendererName(context(ext, 'Apple M1'))).toBe('Apple M1')
  })

  it.each([
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  ])("keeps WebGL2 for 'Apple GPU' on a Mac, with no probe: %s", (ua) => {
    as(ua)
    expect(rendererName(context(ext, 'Apple GPU'))).toBe('Apple GPU')
    expect(byName(rendererName(context(ext, 'Apple GPU')))).toEqual({ pick: 'webgl2', why: '' })
  })
})

describe('byTimes', () => {
  it('hands over to canvas-2D only when WebGL2 is more than twice as slow', () => {
    // SwiftShader in headless Chrome, as the probe timed it (2026-10-04).
    expect(byTimes(2.06, 0.03).pick).toBe('canvas2d')
    expect(byTimes(2.01, 1).pick).toBe('canvas2d')
    expect(byTimes(2, 1).pick).toBe('webgl2')
    expect(byTimes(0.05, 0.3).pick).toBe('webgl2')
  })

  it('keeps WebGL2 under 1 ns a pixel, however cheap canvas-2D is', () => {
    // The probe's band is 1024×256 px: the floor is 0.262 ms a frame. A GPU's time there is mostly
    // the read-back's round trip, and canvas-2D can be cheaper still on a fast CPU.
    expect(byTimes(0.26, 0.03).pick).toBe('webgl2')
    expect(byTimes(0.27, 0.03).pick).toBe('canvas2d')
    // Both too quick for the clock: nothing to hand over for.
    expect(byTimes(0, 0).pick).toBe('webgl2')
  })

  it('says what it timed, and gives WebGL2 no reason', () => {
    expect(byTimes(2.06, 0.03)).toEqual({ pick: 'canvas2d', why: 'the probe timed WebGL2 at 2.06 ms a frame and canvas-2D at 0.03 ms' })
    expect(byTimes(0.05, 0.3)).toEqual({ pick: 'webgl2', why: '' })
  })
})

describe("decisive (WebGL2's timed frame answering alone)", () => {
  it('answers where WebGL2 is software, at the frames CI measured', () => {
    // SwiftShader on CI's runners, the probe's times a frame (2026-10-04).
    expect(decisive(17.81, 0.1)).toBe(true)
    expect(decisive(7.8, 0.06)).toBe(true)
  })

  it('leaves a near tie, a frame a GPU could take, and quick software to the windows', () => {
    // Canvas-2D made slow, the harness's control: 12 against 10 ms.
    expect(decisive(12, 10)).toBe(false)
    // Over the windows' margin of 2, under 32 times canvas-2D.
    expect(decisive(10, 0.5)).toBe(false)
    // Under 16 ns a pixel (4.19 ms for the probe's band) however cheap canvas-2D is, and SwiftShader
    // on all 32 cores of the dev box.
    expect(decisive(4.19, 0.01)).toBe(false)
    expect(decisive(2.3, 0.07)).toBe(false)
  })

  it('never answers anything the windows would not', () => {
    for (let gl = 0.01; gl < 200; gl *= 1.37)
      for (let cpu = 0.001; cpu < 50; cpu *= 1.41) if (decisive(gl, cpu)) expect(byTimes(gl, cpu).pick).toBe('canvas2d')
  })
})

describe('askedFor (the hidden setting)', () => {
  afterEach(() => localStorage.clear())

  it('takes webgl2 or canvas2d, and nothing else', () => {
    expect(askedFor()).toBeNull()
    localStorage.setItem('nexus.spectrum.backend', 'webgl2')
    expect(askedFor()).toBe('webgl2')
    localStorage.setItem('nexus.spectrum.backend', 'canvas2d')
    expect(askedFor()).toBe('canvas2d')
    localStorage.setItem('nexus.spectrum.backend', 'WebGL2')
    expect(askedFor()).toBeNull()
  })
})

// The diagnostic log's line: which backend, why, the renderer string as reported, and the probe's times.
describe('choiceLine', () => {
  it('says a choice by the renderer string, with the string', () => {
    expect(choiceLine('canvas2d', 'name', '', 'llvmpipe (LLVM 15.0.7, 256 bits)')).toBe(
      'the waterfall draws with canvas-2D, by the renderer string; renderer string "llvmpipe (LLVM 15.0.7, 256 bits)"',
    )
  })

  it("says the probe's times when the probe decided, and the placeholder the browser reported", () => {
    const probe = { glMs: 2.064, cpuMs: 0.031, tookMs: 9.4, glFrames: 2 }
    expect(choiceLine('canvas2d', 'probe', '', 'Apple GPU', probe)).toBe(
      'the waterfall draws with canvas-2D, by the probe; renderer string "Apple GPU"; ' +
        'probe: WebGL2 2.06 ms a frame, canvas-2D 0.03 ms, 9 ms over 2 WebGL2 frames',
    )
    expect(choiceLine('webgl2', 'probe', '', null, { glMs: 0.1, cpuMs: 0.3, tookMs: 21, glFrames: 14 })).toBe(
      'the waterfall draws with WebGL2, by the probe; renderer string none reported; ' +
        'probe: WebGL2 0.10 ms a frame, canvas-2D 0.30 ms, 21 ms over 14 WebGL2 frames',
    )
  })

  it('says why WebGL2 failed, a choice asked for, and a probe that never drew', () => {
    expect(choiceLine('canvas2d', 'failed', 'the self-test failed', 'Mesa Intel(R) UHD Graphics 620')).toBe(
      'the waterfall draws with canvas-2D, WebGL2 could not be used (the self-test failed); ' +
        'renderer string "Mesa Intel(R) UHD Graphics 620"',
    )
    expect(choiceLine('canvas2d', 'asked', '', undefined)).toBe(
      'the waterfall draws with canvas-2D, it was asked for; renderer string not read',
    )
    expect(choiceLine('webgl2', 'untimed', '', null)).toBe(
      'the waterfall draws with WebGL2, the probe had nothing to draw on, so WebGL2 stays untimed; renderer string none reported',
    )
  })
})
