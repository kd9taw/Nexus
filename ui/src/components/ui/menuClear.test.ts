// MENUS KEEP CLEAR OF STOP TX: where a menu stands, decided by `clearOfStops` (menuClear.ts).
//
// jsdom lays nothing out, so what is held here is the decision itself, on boxes: given a menu, its button, the window
// and the stop controls, the place it comes out at never meets a stop control's box, and the moves come in the order
// the header gives (across, flipped, capped). That a real menu in the real app lands there is the real-Chrome probe's
// matter (`scripts/browser-probe --desktop menustop`, its check 6).
import { describe, expect, it } from 'vitest'
import { EDGE, GAP, clearOfStops, type Placing, type Rect } from './menuClear'

const box = (left: number, top: number, width: number, height: number): Rect => ({ left, top, right: left + width, bottom: top + height })
const WIN = { width: 1366, height: 768 }
/** Whether the placed menu meets `stop` (touching is not meeting). */
const meets = (at: { left: number; top: number; height: number }, width: number, stop: Rect) =>
  at.height > 0 && at.left < stop.right && at.left + width > stop.left && at.top < stop.bottom && at.top + at.height > stop.top

/** FT at 1366×768 as the probe measured it on the unfixed app: the band menu under its pill, 16 rows and three group
 *  heads tall, and Stop TX in the TX strip below it, in the menu's column. */
const BAND: Placing = {
  side: 'bottom', trigger: box(122, 93, 152, 32), left: 122, width: 328, height: 420, offset: 4, top: 0,
  stops: [box(290, 307, 96, 32)], win: WIN, floor: 78, least: 56,
}

describe('a menu keeps clear of the stop controls', () => {
  it('is left exactly where Radix put it when no stop control is near it', () => {
    expect(clearOfStops({ ...BAND, stops: [] })).toEqual({ left: 122, top: 129, height: 420 })
    expect(clearOfStops({ ...BAND, stops: [box(900, 307, 96, 32)] })).toEqual({ left: 122, top: 129, height: 420 })
  })

  it('the band menu on FT at 1366×768 opens whole beside Stop TX, off its own pill, rather than capped on it', () => {
    const at = clearOfStops(BAND)
    // Past the stop on the left is off the window; on the right it is off its own pill but whole: a whole menu beside
    // the button wins over a shortened one on it.
    expect(at).toEqual({ left: 386 + GAP, top: 129, height: 420 })
    expect(meets(at, BAND.width, BAND.stops[0])).toBe(false)
  })

  it('with no whole place anywhere, it is capped on its own column above Stop TX and scrolls', () => {
    // The window ends at the menu's foot on the right of the stop too: nowhere holds it whole.
    const p: Placing = { ...BAND, height: 700 }
    const at = clearOfStops(p)
    expect(at).toEqual({ left: 122, top: 129, height: 307 - GAP - 129 })
    expect(meets(at, p.width, p.stops[0])).toBe(false)
  })

  it('the Boards menu on RTTY at 780×438 opens whole just off its button rather than capped to a few rows', () => {
    // A whole place exists beside the button: there, uncapped, not shortened on the button's own column.
    const p: Placing = {
      side: 'bottom', trigger: box(150, 60, 120, 28), left: 150, width: 230, height: 330, offset: 4, top: 0,
      stops: [box(140, 260, 130, 32)], win: { width: 780, height: 438 }, floor: 78, least: 56,
    }
    const at = clearOfStops(p)
    expect(at.height).toBe(330)
    expect(at.left).toBe(270 + GAP)
    expect(meets(at, p.width, p.stops[0])).toBe(false)
  })

  it('a capped menu is never shorter than its least (two rows), even where no place gives it that clear', () => {
    // A stop under the button in every column the menu can stand in, and the window's top just above it.
    const p: Placing = {
      side: 'bottom', trigger: box(100, 20, 120, 28), left: 100, width: 300, height: 400, offset: 4, top: 0,
      stops: [box(8, 60, 484, 32)], win: { width: 500, height: 140 }, floor: 78, least: 56,
    }
    const at = clearOfStops(p)
    expect(at.height).toBeGreaterThanOrEqual(56)
    expect(at.top).toBeGreaterThanOrEqual(EDGE)
    expect(at.top + at.height).toBeLessThanOrEqual(140 - EDGE)
  })

  it('moves across past the stop, whole, where it still stands on its own button (the nearer side first)', () => {
    // The operator's window: the pill further right, so there is room on the stop's left.
    const p: Placing = { ...BAND, trigger: box(260, 93, 160, 32), left: 260, stops: [box(490, 307, 96, 32)] }
    const at = clearOfStops(p)
    expect(at).toEqual({ left: 490 - GAP - 328, top: 129, height: 420 })
    expect(meets(at, p.width, p.stops[0])).toBe(false)
  })

  it('opens on the other side of its button where it is whole there and not below', () => {
    const p: Placing = { ...BAND, trigger: box(122, 500, 152, 32), height: 300, stops: [box(100, 560, 400, 32)] }
    // Below: the stop spans the whole column and every shift is off the button or the window. Above: whole.
    expect(clearOfStops(p)).toEqual({ left: 122, top: 500 - 4 - 300, height: 300 })
  })

  it('a menu Radix opened upward (JS8 Saved) is capped under a stop above it, its foot still on its button', () => {
    // Too wide to stand whole beside the stop in this window.
    const p: Placing = { ...BAND, side: 'top', trigger: box(122, 700, 152, 32), width: 900, height: 500, stops: [box(100, 300, 400, 32)] }
    const at = clearOfStops(p)
    expect(at).toEqual({ left: 122, top: 332 + GAP, height: 696 - (332 + GAP) })
  })

  it('leaves its own column only when that column has less than the floor to give', () => {
    // 16 px between the pill and the stop, and 8 above the pill: both under the floor, so the whole menu beside the
    // stop wins.
    const p: Placing = { ...BAND, trigger: box(122, 20, 152, 32), stops: [box(290, 80, 96, 32)] }
    const at = clearOfStops(p)
    expect(at).toEqual({ left: 386 + GAP, top: 56, height: 420 })
    expect(meets(at, p.width, p.stops[0])).toBe(false)
  })

  it('a submenu moves up or down past a stop beside its row, or is capped above it', () => {
    const sub: Placing = { side: 'right', trigger: box(200, 280, 180, 28), left: 384, width: 200, height: 120, offset: 0, top: 276, stops: [box(400, 330, 96, 32)], win: WIN, floor: 78, least: 56 }
    // Up, so its foot stands GAP above the stop: nearer than below it.
    expect(clearOfStops(sub)).toEqual({ left: 384, top: 330 - GAP - 120, height: 120 })
    // No room above (the window's top) nor below (its foot): capped where it stands.
    const tight = { ...sub, trigger: box(200, 20, 180, 28), top: 16, height: 700, stops: [box(400, 330, 96, 32)] }
    expect(clearOfStops(tight)).toEqual({ left: 384, top: 366, height: WIN.height - EDGE - 366 })
  })

  it('never meets a stop control, wherever the button, the stops and the window put it', () => {
    // A fixed pseudo-random walk (no seed to lose): 4000 layouts, one to three stops each.
    let n = 12345
    const rnd = (max: number) => {
      n = (n * 1103515245 + 12345) & 0x7fffffff
      return n % max
    }
    for (let k = 0; k < 4000; k++) {
      const win = { width: 500 + rnd(2100), height: 400 + rnd(1100) }
      const trigger = box(EDGE + rnd(win.width - 200), EDGE + rnd(win.height - 60), 40 + rnd(140), 24 + rnd(12))
      const width = 120 + rnd(260)
      const side = (['bottom', 'top', 'right', 'left'] as const)[rnd(4)]
      const left = Math.max(EDGE, Math.min(win.width - EDGE - width, side === 'right' ? trigger.right + 2 : side === 'left' ? trigger.left - 2 - width : trigger.left))
      const stops = Array.from({ length: 1 + rnd(3) }, () => box(rnd(win.width - 100), rnd(win.height - 40), 60 + rnd(60), 24 + rnd(16)))
      const p: Placing = { side, trigger, left, width, height: 40 + rnd(600), offset: 4, top: trigger.top - 4, stops, win, floor: 78, least: 56 }
      const at = clearOfStops(p)
      for (const s of stops) expect(meets(at, width, s), `case ${k}: ${JSON.stringify({ p, at })}`).toBe(false)
      expect(at.height).toBeLessThanOrEqual(p.height)
      expect(at.top).toBeGreaterThanOrEqual(EDGE - 0.001)
      expect(at.top + at.height).toBeLessThanOrEqual(win.height - EDGE + 0.001)
    }
  })
})
