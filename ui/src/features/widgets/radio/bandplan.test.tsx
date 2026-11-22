// @vitest-environment jsdom
//
// THE BAND-PLAN BAR (features/widgets/radio/bandPlan, BandPlanBar): CW, DATA and PHONE segments under a
// VFO, hatching where the licence class may not transmit the mode, and the dial's position marker.
//   · the segments are the engine's own FCC lines (model.rs `hf_segment`), read from the Rust source
//     so the two cannot drift: inside the band, in order, never overlapping, and never a phone segment
//     below the worldwide phone line the band-plan advice judges by;
//   · the bar draws each segment to scale with its name printed, in its own tint;
//   · hatching is exactly the band outside the class's spans for the mode; none when unrestricted;
//   · the caret sits at the dial, in the readout colour; the transmit caret is the transmit red.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { BAND_PLANS, FCC_LINES, bandPlanFor, hatchedSpans } from './bandPlan'
import { BandPlanBar, planTicks } from './BandPlanBar'
import { phoneOutsideBandPlan } from '../../../bandPlanAdvice'
import { colourOn, tokenColour, valueOn } from './radioCascade.testkit'

afterEach(cleanup)

const pct = (el: Element, prop: 'left' | 'width') => parseFloat((el as HTMLElement).style[prop])

describe('the band-plan table', () => {
  it('covers the HF bands, each segment inside its band, in order, never overlapping', () => {
    expect(BAND_PLANS.map((b) => b.band)).toEqual(['160m', '80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'])
    for (const b of BAND_PLANS) {
      let prev = b.lo
      for (const s of b.segments) {
        expect(s.lo, `${b.band} ${s.kind}`).toBeGreaterThanOrEqual(prev)
        expect(s.hi, `${b.band} ${s.kind}`).toBeGreaterThan(s.lo)
        expect(s.hi, `${b.band} ${s.kind}`).toBeLessThanOrEqual(b.hi)
        prev = s.hi
      }
    }
  })

  it('is the engine’s FCC lines, value for value (read from model.rs)', () => {
    const rs = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../crates/propagation/src/model.rs'), 'utf8')
    const rows = [...rs.matchAll(/\(HfLines::Fcc, f\) if \(([\d.]+)\.\.([\d.]+)\)\.contains\(&f\) => \(([\d.]+), ([\d.]+)\)/g)].map((m) => [Number(m[3]), Number(m[4])])
    expect(rows.length, 'the parser read no FCC row').toBe(9)
    expect(FCC_LINES.map(([, cw, ph]) => [cw, ph])).toEqual(rows)
    const twenty = bandPlanFor('20m')!
    expect(twenty.segments).toEqual([
      { kind: 'cw', lo: 14, hi: 14.07 },
      { kind: 'data', lo: 14.07, hi: 14.15 },
      { kind: 'phone', lo: 14.15, hi: 14.35 },
    ])
    // 30 m: no phone line inside the band, so no phone segment.
    expect(bandPlanFor('30m')!.segments.map((x) => x.kind)).toEqual(['cw', 'data'])
  })

  it('never starts a phone segment where the worldwide phone line says phone is outside every plan', () => {
    for (const b of BAND_PLANS)
      for (const s of b.segments.filter((x) => x.kind === 'phone')) expect(phoneOutsideBandPlan(s.lo, 'USB'), `${b.band} phone at ${s.lo}`).toBeNull()
  })

  it('has no plan for a band it does not cover', () => {
    expect(bandPlanFor('60m')).toBeNull()
    expect(bandPlanFor('2m')).toBeNull()
    expect(bandPlanFor('20m')!.lo).toBe(14)
  })

  it('hatches exactly the band outside the class’s spans, and nothing when unrestricted', () => {
    const b = bandPlanFor('20m')!
    expect(hatchedSpans(b, { class: 'general', mode: 'phone', unrestricted: false, spans: [[14.225, 14.35]] })).toEqual([[14, 14.225]])
    expect(hatchedSpans(b, { class: 'extra', mode: 'phone', unrestricted: false, spans: [[14.15, 14.35]] })).toEqual([[14, 14.15]])
    expect(hatchedSpans(b, { class: 'x', mode: 'cw', unrestricted: false, spans: [[14.025, 14.15], [14.175, 14.35]] })).toEqual([
      [14, 14.025],
      [14.15, 14.175],
    ])
    expect(hatchedSpans(b, { class: 'open', mode: 'phone', unrestricted: true, spans: [] })).toEqual([])
    expect(hatchedSpans(b, null)).toEqual([])
  })
})

describe('the band-plan bar', () => {
  const GENERAL = { class: 'general', mode: 'phone', unrestricted: false, spans: [[14.225, 14.35]] as [number, number][] }

  it('draws each segment to scale with its name, the hatching, and the caret at the dial', () => {
    const { container } = render(<BandPlanBar band="20m" dialMhz={14.25} privileges={GENERAL} />)
    const segs = [...container.querySelectorAll('.rw-plan-seg')]
    expect(segs.map((s) => [s.getAttribute('data-kind'), s.textContent])).toEqual([
      ['cw', 'CW'],
      ['data', 'DATA'],
      ['phone', 'PHONE'],
    ])
    // CW 14.000–14.070 on a 350 kHz band: 20 % wide, at the left edge.
    expect(pct(segs[0], 'left')).toBeCloseTo(0, 3)
    expect(pct(segs[0], 'width')).toBeCloseTo(20, 3)
    const hatch = container.querySelectorAll('.rw-plan-hatch')
    expect(hatch.length).toBe(1)
    expect(pct(hatch[0], 'width')).toBeCloseTo((0.225 / 0.35) * 100, 3)
    const caret = container.querySelector('.rw-plan-caret')!
    expect(pct(caret, 'left')).toBeCloseTo((0.25 / 0.35) * 100, 3)
    expect(caret.hasAttribute('data-tx')).toBe(false)
  })

  it('draws a transmit caret when given one, and none for a dial off the band', () => {
    const { container } = render(<BandPlanBar band="20m" dialMhz={13.9} txMhz={14.3} privileges={null} />)
    const carets = [...container.querySelectorAll('.rw-plan-caret')]
    expect(carets.length).toBe(1)
    expect(carets[0].hasAttribute('data-tx')).toBe(true)
  })

  it('prints the band edges and round steps between them, never two crowded at the top', () => {
    expect(planTicks(14, 14.35)).toEqual([14, 14.1, 14.2, 14.35])
    expect(planTicks(28, 29.7)).toEqual([28, 28.5, 29, 29.7])
    expect(planTicks(10.1, 10.15)).toEqual([10.1, 10.125, 10.15])
  })

  it('keeps a segment’s name above the hatching, and the hatching see-through', () => {
    const { container } = render(<BandPlanBar band="20m" dialMhz={14.25} privileges={GENERAL} />)
    const label = container.querySelector('.rw-plan-seg[data-kind="cw"] .rw-plan-name')!
    expect(valueOn(label, 'dark', 'position')).toBe('relative')
    expect(Number(valueOn(label, 'dark', 'z-index'))).toBeGreaterThan(0)
    expect(valueOn(container.querySelector('.rw-plan-hatch')!, 'dark', 'z-index')).toBeNull()
    expect(valueOn(container.querySelector('.rw-plan-hatch')!, 'dark', 'background')).toMatch(/transparent/)
  })

  it('says so for a band with no plan', () => {
    const { container } = render(<BandPlanBar band="60m" dialMhz={5.35} privileges={null} />)
    expect(container.querySelector('.rw-plan-seg')).toBeNull()
    expect(container.textContent).toBe('No band plan for this band')
  })

  for (const mode of ['dark', 'light'] as const) {
    it(`paints each segment its own tint with the ink on it, the caret the readout and the TX caret red (${mode})`, () => {
      const { container } = render(<BandPlanBar band="20m" dialMhz={14.25} txMhz={14.3} privileges={null} />)
      for (const kind of ['cw', 'data', 'phone']) {
        const seg = container.querySelector(`.rw-plan-seg[data-kind="${kind}"]`)!
        expect(colourOn(seg, mode, 'background', 'background-color'), kind).toBe(tokenColour(`--plan-${kind}`, mode))
        expect(colourOn(seg, mode, 'color'), kind).toBe(tokenColour('--plan-ink', mode))
      }
      expect(colourOn(container.querySelector('.rw-plan-caret[data-tx]')!, mode, 'background', 'background-color')).toBe(tokenColour('--tx', mode))
      expect(colourOn(container.querySelector('.rw-plan-caret:not([data-tx])')!, mode, 'background', 'background-color')).not.toBe(tokenColour('--tx', mode))
    })
  }
})
