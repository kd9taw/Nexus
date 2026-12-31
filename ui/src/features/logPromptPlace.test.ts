// The rule for where the prompt to log stands once it has been dragged (#661), without a browser.
import { describe, expect, it } from 'vitest'
import { LEAST, placeMovedPrompt, readSpot, ROOMY, type Box } from './logPromptPlace'

const VIEW = { w: 1366, h: 768 }
const CARD = { w: 420, h: 511 }
const GAP = 8
const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
/** Phone at 1366×768 as Chrome lays it out: the TX strip, and the dock with PTT in it. */
const PHONE = [box(8, 433, 1358, 473), box(196, 438, 292, 468), box(8, 678, 1358, 762), box(17, 685, 142, 755)]
/** FT at the same size: its strip, and its dock. */
const FT = [box(8, 300, 1358, 381), box(8, 685, 1358, 762)]

describe('the place of a dragged log prompt', () => {
  it('is where it was put, when nothing is in the way', () => {
    expect(placeMovedPrompt({ x: 100, y: 60 }, CARD, VIEW, [], GAP)).toEqual({ x: 100, y: 60, width: 420, maxHeight: 700 })
  })

  it('stays wholly inside the window, wherever it was put', () => {
    expect(placeMovedPrompt({ x: 5000, y: 5000 }, CARD, VIEW, [], GAP)).toMatchObject({ x: 938, y: 249 })
    expect(placeMovedPrompt({ x: -900, y: -900 }, CARD, VIEW, [], GAP)).toMatchObject({ x: 8, y: 8 })
  })

  it('goes to the side of the TX strip it was dragged to', () => {
    expect(placeMovedPrompt({ x: 50, y: 40 }, CARD, VIEW, FT, GAP)).toEqual({ x: 50, y: 8, width: 420, maxHeight: 284 })
    expect(placeMovedPrompt({ x: 50, y: 350 }, CARD, VIEW, FT, GAP)).toEqual({ x: 50, y: 389, width: 420, maxHeight: 288 })
  })

  it('stands beside a surface that does not cross the window', () => {
    const stop = box(600, 0, 700, 768)
    expect(placeMovedPrompt({ x: 560, y: 100 }, CARD, VIEW, [stop], GAP)).toMatchObject({ x: 708, y: 100 })
  })

  it('takes the tallest place where none is roomy, and none where there is none', () => {
    // Phone in a 780×438 window: 162 px over the strip, nothing under it.
    const small = [box(8, 178, 762, 218), box(8, 218, 762, 432)]
    expect(placeMovedPrompt({ x: 300, y: 300 }, CARD, { w: 780, h: 438 }, small, GAP)).toEqual({ x: 300, y: 8, width: 420, maxHeight: 162 })
    expect(placeMovedPrompt({ x: 0, y: 0 }, CARD, { w: 780, h: 438 }, [box(0, LEAST, 780, 438)], GAP)).toBeNull()
  })

  it('touches no transmit surface and no window edge from anywhere, at any size, though it grows', () => {
    let seen = 0
    for (const avoid of [PHONE, FT]) for (const view of [VIEW, { w: 1093, h: 720 }, { w: 780, h: 700 }]) for (const w of [420, 900]) {
      for (let x = -200; x < 1500; x += 53) for (let y = -200; y < 900; y += 37) {
        const p = placeMovedPrompt({ x, y }, { w, h: 511 }, view, avoid, GAP)
        if (!p) continue
        seen++
        const r = box(p.x, p.y, p.x + p.width, p.y + p.maxHeight)
        const at = `${x},${y} in ${view.w}×${view.h}`
        expect(avoid.filter((b) => r.left < b.right + GAP && r.right > b.left - GAP && r.top < b.bottom + GAP && r.bottom > b.top - GAP), at).toEqual([])
        expect(r.left >= GAP && r.top >= GAP && r.right <= view.w - GAP && r.bottom <= view.h - GAP, at).toBe(true)
      }
    }
    expect(seen).toBeGreaterThan(5000)
    expect(ROOMY).toBeGreaterThan(LEAST)
  })
})

describe('the saved place', () => {
  it('reads what was saved, and nothing else', () => {
    expect(readSpot('120,-4')).toEqual({ x: 120, y: -4 })
    for (const bad of [null, '', '120', 'NaN,3', '1,2,3', '1e9,2', '{"x":1}']) expect(readSpot(bad), String(bad)).toBeNull()
  })
})
