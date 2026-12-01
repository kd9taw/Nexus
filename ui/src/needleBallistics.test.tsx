// @vitest-environment jsdom
//
// THE NEEDLE'S BALLISTICS (needleBallistics.ts): every analog needle is drawn with a fast attack and a
// slow, smooth fall, once a display frame; the reading it shows, its number and its peak are untouched.
//
// Held here: a jittery stream of readings is drawn without a jump and without leaving the readings'
// own range; a step up is 90 % covered inside the attack time and a step down inside the decay time;
// with reduced motion (the system's, or the app's own setting) nothing is animated; a needle unmounted
// mid-glide asks for no more frames; the S / PO face never glides across its change of scale; and both
// needle faces (the S / PO face and the TX needles) are drawn through it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { NEEDLE_ATTACK_MS, NEEDLE_DECAY_MS, needleStep, useNeedleBallistics } from './needleBallistics'
import { NeedleMeter } from './features/widgets/radio/NeedleMeter'
import { TxNeedles, needleAngle, type NeedleRow } from './components/TxNeedles'

const FRAME_MS = 1000 / 60

/** A reading stream that jumps about, as a busy phone band's S-meter does: a new value every 100 ms. */
function jitter(n: number): number[] {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  return Array.from({ length: n }, () => 0.2 + 0.6 * rnd())
}

describe('needleStep: a fast attack and a slow fall', () => {
  it('covers 90 % of a step up within the attack time, and has not arrived in a single frame', () => {
    expect(NEEDLE_ATTACK_MS).toBeGreaterThanOrEqual(30)
    expect(NEEDLE_ATTACK_MS).toBeLessThanOrEqual(50)
    expect(needleStep(0, 1, NEEDLE_ATTACK_MS)).toBeCloseTo(0.9, 6)
    const oneFrame = needleStep(0, 1, FRAME_MS)
    expect(oneFrame).toBeGreaterThan(0.3)
    expect(oneFrame).toBeLessThan(0.9)
  })

  it('covers 90 % of a step down within the decay time, ten times slower than the attack', () => {
    expect(NEEDLE_DECAY_MS).toBeGreaterThanOrEqual(300)
    expect(NEEDLE_DECAY_MS).toBeLessThanOrEqual(500)
    expect(needleStep(1, 0, NEEDLE_DECAY_MS)).toBeCloseTo(0.1, 6)
    // After the whole attack time a falling needle has barely left.
    expect(needleStep(1, 0, NEEDLE_ATTACK_MS)).toBeGreaterThan(0.75)
  })

  it('never passes the reading, however long the frame took', () => {
    for (const dt of [0, 1, FRAME_MS, 250, 5000, 1e9]) {
      const up = needleStep(0.2, 0.7, dt)
      expect(up).toBeGreaterThanOrEqual(0.2)
      expect(up).toBeLessThanOrEqual(0.7)
      const down = needleStep(0.7, 0.2, dt)
      expect(down).toBeGreaterThanOrEqual(0.2)
      expect(down).toBeLessThanOrEqual(0.7)
    }
    expect(needleStep(0.2, 0.7, 1e9)).toBe(0.7)
  })

  it('draws a jittery stream smoothly: each frame moves toward the reading, inside the range of the readings', () => {
    const readings = jitter(60)
    const lo = Math.min(...readings)
    const hi = Math.max(...readings)
    let pos = readings[0]
    let biggestFall = 0
    for (const target of readings) {
      for (let f = 0; f < 6; f++) {
        const next = needleStep(pos, target, FRAME_MS)
        // Monotone toward the reading: between where it stood and where the reading is.
        expect(next).toBeGreaterThanOrEqual(Math.min(pos, target))
        expect(next).toBeLessThanOrEqual(Math.max(pos, target))
        expect(next).toBeGreaterThanOrEqual(lo)
        expect(next).toBeLessThanOrEqual(hi)
        biggestFall = Math.max(biggestFall, pos - next)
        pos = next
      }
    }
    // The raw readings fall by up to half the scale in one go; the needle never falls more than a
    // tenth of the readings' range in a frame.
    expect(biggestFall).toBeLessThan((hi - lo) * 0.1)
  })
})

/** The hook on a bare element: what it was last asked to draw. */
function Probe({ target, drawn }: { target: number | null; drawn: number[] }) {
  useNeedleBallistics(target, (pos) => drawn.push(pos))
  return null
}

function reduceMotion(on: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: on && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }))
}
const last = (xs: number[]) => xs[xs.length - 1]
const frames = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout', 'clearTimeout', 'Date'] })
  reduceMotion(false)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('data-motion')
})

describe('useNeedleBallistics: drawn once a frame', () => {
  it('stands on the first reading at once, then glides to each new one', () => {
    const drawn: number[] = []
    const r = render(<Probe target={0.2} drawn={drawn} />)
    expect(drawn).toEqual([])
    r.rerender(<Probe target={0.8} drawn={drawn} />)
    frames(NEEDLE_ATTACK_MS + FRAME_MS)
    expect(drawn.length).toBeGreaterThanOrEqual(2)
    expect(drawn[0]).toBeGreaterThan(0.2)
    expect(drawn[0]).toBeLessThan(0.8)
    expect(last(drawn)).toBeGreaterThanOrEqual(0.2 + 0.6 * 0.9)
    for (let i = 1; i < drawn.length; i++) expect(drawn[i]).toBeGreaterThanOrEqual(drawn[i - 1])
  })

  it('falls slowly: part way after the attack time, 90 % of the way after the decay time, then rests', () => {
    const drawn: number[] = []
    const r = render(<Probe target={0.8} drawn={drawn} />)
    r.rerender(<Probe target={0.2} drawn={drawn} />)
    frames(NEEDLE_ATTACK_MS)
    expect(last(drawn)).toBeGreaterThan(0.2 + 0.6 * 0.7)
    frames(NEEDLE_DECAY_MS)
    expect(last(drawn)).toBeLessThanOrEqual(0.2 + 0.6 * 0.1)
    for (let i = 1; i < drawn.length; i++) expect(drawn[i]).toBeLessThanOrEqual(drawn[i - 1])
    // It arrives, and stops asking for frames once it has.
    frames(3000)
    expect(last(drawn)).toBe(0.2)
    const settled = drawn.length
    frames(1000)
    expect(drawn).toHaveLength(settled)
  })

  it('follows a jittery stream without a jump, inside the readings', () => {
    const drawn: number[] = []
    const readings = jitter(30)
    const r = render(<Probe target={readings[0]} drawn={drawn} />)
    for (const target of readings.slice(1)) {
      r.rerender(<Probe target={target} drawn={drawn} />)
      frames(100)
    }
    const lo = Math.min(...readings)
    const hi = Math.max(...readings)
    expect(drawn.length).toBeGreaterThan(100)
    for (const p of drawn) {
      expect(p).toBeGreaterThanOrEqual(lo)
      expect(p).toBeLessThanOrEqual(hi)
    }
    // A fall is never a jump: under a tenth of the range a frame.
    for (let i = 1; i < drawn.length; i++) expect(drawn[i - 1] - drawn[i]).toBeLessThan((hi - lo) * 0.1)
  })

  it('does not animate with reduced motion: the needle is on the reading in the same commit', () => {
    for (const how of ['system', 'app'] as const) {
      if (how === 'system') reduceMotion(true)
      else {
        reduceMotion(false)
        document.documentElement.setAttribute('data-motion', 'reduce')
      }
      const drawn: number[] = []
      const raf = vi.spyOn(window, 'requestAnimationFrame')
      const r = render(<Probe target={0.2} drawn={drawn} />)
      r.rerender(<Probe target={0.8} drawn={drawn} />)
      expect(drawn, how).toEqual([0.8])
      r.rerender(<Probe target={0.1} drawn={drawn} />)
      expect(drawn, how).toEqual([0.8, 0.1])
      expect(raf, how).not.toHaveBeenCalled()
      frames(1000)
      expect(drawn, how).toEqual([0.8, 0.1])
      raf.mockRestore()
      r.unmount()
    }
  })

  it('unmounted in the middle of a glide, it cancels its frame and draws no more', () => {
    const drawn: number[] = []
    const cancel = vi.spyOn(window, 'cancelAnimationFrame')
    const r = render(<Probe target={0.8} drawn={drawn} />)
    r.rerender(<Probe target={0.2} drawn={drawn} />)
    frames(50)
    expect(drawn.length).toBeGreaterThan(0)
    expect(last(drawn)).toBeGreaterThan(0.2)
    const before = drawn.length
    r.unmount()
    expect(cancel).toHaveBeenCalled()
    frames(2000)
    expect(drawn).toHaveLength(before)
    cancel.mockRestore()
  })

  it('a change of scale is not a glide: the needle stands on the new scale’s reading at once', () => {
    const drawn: number[] = []
    function Scaled({ target, scale }: { target: number; scale: string }) {
      useNeedleBallistics(target, (pos) => drawn.push(pos), scale)
      return null
    }
    const r = render(<Scaled target={0.9} scale="S" />)
    r.rerender(<Scaled target={0.1} scale="PO" />)
    // Drawn once, on the reading, in the same commit; no frame follows.
    expect(drawn).toEqual([0.1])
    frames(1000)
    expect(drawn).toEqual([0.1])
    // On the new scale it glides as ever.
    r.rerender(<Scaled target={0.5} scale="PO" />)
    frames(1000)
    expect(drawn.length).toBeGreaterThan(1)
    expect(last(drawn)).toBe(0.5)
  })

  it('a needle with no reading rests, and stands on the next reading at once', () => {
    const drawn: number[] = []
    const r = render(<Probe target={0.8} drawn={drawn} />)
    r.rerender(<Probe target={null} drawn={drawn} />)
    frames(500)
    r.rerender(<Probe target={0.3} drawn={drawn} />)
    frames(500)
    expect(drawn).toEqual([])
  })
})

describe('the faces are drawn through it', () => {
  // The S / PO face's hand, degrees from straight up (the sweep runs −33° to +33°).
  const handAngle = (c: HTMLElement) => {
    const h = c.querySelector('.rw-needle-hand')!
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((a) => Number(h.getAttribute(a)))
    return (Math.atan2(x2 - x1, y1 - y2) * 180) / Math.PI
  }

  it('the S / PO face: the hand glides down from a strong signal while the reading reads the new value at once', () => {
    const r = render(<NeedleMeter sDb={60} poW={null} onAir={false} ratedW={100} setW={80} />)
    const strong = handAngle(r.container)
    expect(strong).toBeCloseTo(33, 1)
    r.rerender(<NeedleMeter sDb={-54} poW={null} onAir={false} ratedW={100} setW={80} />)
    // The number is the reading, now.
    expect(r.container.querySelector('.rw-needle-reading')!.textContent).toBe('S0')
    // The hand has not jumped there.
    expect(handAngle(r.container)).toBeCloseTo(strong, 1)
    frames(NEEDLE_ATTACK_MS)
    expect(handAngle(r.container)).toBeLessThan(strong)
    expect(handAngle(r.container)).toBeGreaterThan(0)
    frames(5000)
    expect(handAngle(r.container)).toBeCloseTo(-33, 3)
  })

  it('the S / PO face: going on or off the air, the hand stands on the new scale at once, never glides across it', () => {
    // A strong signal on S, then on the air with no power reading yet: the hand rests at zero.
    const r = render(<NeedleMeter sDb={60} poW={null} onAir={false} ratedW={100} setW={80} />)
    expect(handAngle(r.container)).toBeCloseTo(33, 1)
    r.rerender(<NeedleMeter sDb={60} poW={null} onAir ratedW={100} setW={80} />)
    expect(handAngle(r.container)).toBeCloseTo(-33, 3)
    frames(FRAME_MS * 3)
    expect(handAngle(r.container)).toBeCloseTo(-33, 3)
    // Full power on PO, then back to receive on a weak signal: the hand is on S0 at once.
    r.rerender(<NeedleMeter sDb={60} poW={100} onAir ratedW={100} setW={80} />)
    frames(1000)
    expect(handAngle(r.container)).toBeCloseTo(33, 1)
    r.rerender(<NeedleMeter sDb={-54} poW={100} onAir={false} ratedW={100} setW={80} />)
    expect(handAngle(r.container)).toBeCloseTo(-33, 3)
    frames(FRAME_MS * 3)
    expect(handAngle(r.container)).toBeCloseTo(-33, 3)
  })

  it('the S / PO face hides the peak mark while the drawn hand stands above it', () => {
    const r = render(<NeedleMeter sDb={60} poW={null} onAir={false} ratedW={100} setW={80} />)
    r.rerender(<NeedleMeter sDb={0} poW={null} onAir={false} ratedW={100} setW={80} />)
    // The peak's clock (Date) runs on past its hold and the mark falls, while the hand has drawn no
    // frame yet and still stands at the top: the mark is under the hand, so it is not drawn.
    vi.setSystemTime(Date.now() + 1500)
    r.rerender(<NeedleMeter sDb={0} poW={null} onAir={false} ratedW={100} setW={81} />)
    expect(handAngle(r.container)).toBeCloseTo(33, 1)
    expect(r.container.querySelector('.rw-needle-peak')).toBeNull()
    // Once the hand has fallen below it, the mark shows.
    frames(2000)
    vi.setSystemTime(Date.now() - 1900)
    r.rerender(<NeedleMeter sDb={0} poW={null} onAir={false} ratedW={100} setW={82} />)
    expect(r.container.querySelector('.rw-needle-peak')).not.toBeNull()
  })

  it('the S / PO face keeps the glide through a re-render in the middle of it', () => {
    const r = render(<NeedleMeter sDb={60} poW={null} onAir={false} ratedW={100} setW={80} />)
    r.rerender(<NeedleMeter sDb={-54} poW={null} onAir={false} ratedW={100} setW={80} />)
    frames(100)
    const mid = handAngle(r.container)
    // The poll re-renders the face with the same reading: the hand stays where it was drawn.
    r.rerender(<NeedleMeter sDb={-54} poW={null} onAir={false} ratedW={100} setW={90} />)
    expect(handAngle(r.container)).toBeCloseTo(mid, 3)
  })

  const rows = (frac: number): NeedleRow[] => [{ key: 'po', label: 'PO', title: 'Power', bar: { frac, value: `${Math.round(frac * 100)} W`, zone: 'ok' } }]
  const turn = (c: HTMLElement) => Number(/rotate\(([-\d.]+)/.exec(c.querySelector('.ph-txneedle-needle')!.getAttribute('transform')!)![1])
  const tx = (frac: number, large = false) => (
    <TxNeedles rows={rows(frac)} live swrVerified alcZoneTop={1} unreported={[]} large={large ? { ratedWatts: 100 } : undefined} />
  )

  for (const large of [false, true]) {
    it(`the TX needles${large ? ' (large face)' : ''}: the needle rises fast and falls slowly, and data-frac is the reading`, () => {
      const r = render(tx(0.2, large))
      expect(turn(r.container)).toBeCloseTo(needleAngle(0.2), 1)
      r.rerender(tx(0.9, large))
      expect(r.container.querySelector('.ph-txneedle-needle')!.getAttribute('data-frac')).toBe('0.900')
      expect(turn(r.container)).toBeCloseTo(needleAngle(0.2), 1)
      frames(NEEDLE_ATTACK_MS + FRAME_MS)
      expect(turn(r.container)).toBeGreaterThan(needleAngle(0.2 + 0.7 * 0.9) - 0.1)
      frames(1000)
      expect(turn(r.container)).toBeCloseTo(needleAngle(0.9), 1)
      r.rerender(tx(0.2, large))
      frames(NEEDLE_ATTACK_MS)
      expect(turn(r.container)).toBeGreaterThan(needleAngle(0.2 + 0.7 * 0.7))
      frames(5000)
      expect(turn(r.container)).toBeCloseTo(needleAngle(0.2), 1)
    })
  }
})
