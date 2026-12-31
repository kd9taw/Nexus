// @vitest-environment jsdom
//
// THE BAND-PLAN BAR (features/widgets/radio/bandPlan, BandPlanBar): CW, DATA and PHONE segments under a
// VFO, hatching where the licence class may not transmit the mode, and the dial's position marker.
//   · the segments are the engine's own lines (model.rs `hf_segment`), FCC for a station in the US and
//     IARU Region 1 for every other, chosen per station the way the engine chooses them, read from the
//     Rust source so the two cannot drift: inside the band, in order, never overlapping, and never a
//     phone segment below the worldwide phone line the band-plan advice judges by; 160 m in the US is
//     the ARRL band plan, not the classifier's FT8-tuned lines;
//   · the tooltip names the plan drawn;
//   · the bar draws each segment to scale with its name printed, in its own tint;
//   · hatching is exactly the band outside the class's spans for the mode; none when unrestricted;
//   · the caret sits at the dial, in the readout colour; the transmit caret is the transmit red.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { BAND_PLANS, FCC_LINES, IARU_LINES, US_ENTITIES, bandPlanFor, hatchedSpans, planLinesFor } from './bandPlan'
import { BandPlanBar, planTicks } from './BandPlanBar'
import { BAND_LABELS, bandRangeForLabel } from '../../../band'
import { phoneOutsideBandPlan } from '../../../bandPlanAdvice'
import { colourOn, tokenColour, valueOn } from './radioCascade.testkit'
import { contrastOf, rgbOf } from '../../../tokens/signals'

afterEach(cleanup)

const pct = (el: Element, prop: 'left' | 'width') => parseFloat((el as HTMLElement).style[prop])

const here = dirname(fileURLToPath(import.meta.url))
const rust = (file: string) => readFileSync(resolve(here, '../../../../../crates/propagation/src', file), 'utf8')
/** The engine's (cw_top, phone_bottom) rows for one set of lines, in band order. */
const engineRows = (lines: 'Fcc' | 'Iaru') =>
  [...rust('model.rs').matchAll(new RegExp(`\\(HfLines::${lines}, f\\) if \\(([\\d.]+)\\.\\.([\\d.]+)\\)\\.contains\\(&f\\) => \\(([\\d.]+), ([\\d.]+)\\)`, 'g'))].map((m) => [Number(m[3]), Number(m[4])])

describe('the band-plan table', () => {
  for (const lines of ['fcc', 'iaru'] as const) {
    it(`covers the HF bands, each segment inside its band, in order, never overlapping (${lines})`, () => {
      expect(BAND_PLANS[lines].map((b) => b.band)).toEqual(['160m', '80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'])
      for (const b of BAND_PLANS[lines]) {
        let prev = b.lo
        for (const s of b.segments) {
          expect(s.lo, `${b.band} ${s.kind}`).toBeGreaterThanOrEqual(prev)
          expect(s.hi, `${b.band} ${s.kind}`).toBeGreaterThan(s.lo)
          expect(s.hi, `${b.band} ${s.kind}`).toBeLessThanOrEqual(b.hi)
          prev = s.hi
        }
      }
    })

    it(`never starts a phone segment where the worldwide phone line says phone is outside every plan (${lines})`, () => {
      for (const b of BAND_PLANS[lines])
        for (const s of b.segments.filter((x) => x.kind === 'phone')) expect(phoneOutsideBandPlan(s.lo, 'USB'), `${b.band} phone at ${s.lo}`).toBeNull()
    })
  }

  it('is the engine’s FCC and IARU lines, value for value (read from model.rs)', () => {
    const fcc = engineRows('Fcc')
    const iaru = engineRows('Iaru')
    expect(fcc.length, 'the parser read no FCC row').toBe(9)
    expect(iaru.length, 'the parser read no IARU row').toBe(9)
    expect(FCC_LINES.map(([, cw, ph]) => [cw, ph])).toEqual(fcc)
    expect(IARU_LINES.map(([, cw, ph]) => [cw, ph])).toEqual(iaru)
    expect(bandPlanFor('20m', 'fcc')!.segments).toEqual([
      { kind: 'cw', lo: 14, hi: 14.07 },
      { kind: 'data', lo: 14.07, hi: 14.15 },
      { kind: 'phone', lo: 14.15, hi: 14.35 },
    ])
    // Region 1: 40 m phone from 7.053, where no US station may talk.
    expect(bandPlanFor('40m', 'iaru')!.segments).toEqual([
      { kind: 'cw', lo: 7, hi: 7.04 },
      { kind: 'data', lo: 7.04, hi: 7.053 },
      { kind: 'phone', lo: 7.053, hi: 7.3 },
    ])
    // 30 m: no phone line inside the band, so no phone segment, in either plan.
    for (const lines of ['fcc', 'iaru'] as const) expect(bandPlanFor('30m', lines)!.segments.map((x) => x.kind)).toEqual(['cw', 'data'])
  })

  it('draws 160 m in the US as the ARRL band plan, not the classifier’s FT8-tuned lines', () => {
    // The classifier's FCC row for 160 m (CW below 1.810, data 1.810–1.843) is tuned so a spot at the
    // FT8 dial 1.840 reads as data. The ARRL plan the US station follows has digital modes at
    // 1.800–1.810, CW from 1.810 and phone from 1.843.
    expect(bandPlanFor('160m', 'fcc')!.segments).toEqual([
      { kind: 'data', lo: 1.8, hi: 1.81 },
      { kind: 'cw', lo: 1.81, hi: 1.843 },
      { kind: 'phone', lo: 1.843, hi: 2 },
    ])
    const cwAt = (f: number) => bandPlanFor('160m', 'fcc')!.segments.find((s) => f >= s.lo && f < s.hi)!.kind
    expect(cwAt(1.825)).toBe('cw')
    expect(cwAt(1.835)).toBe('cw')
  })

  it('chooses the lines per station the way the engine does: FCC for the US states’ entities, IARU for every other or an unknown one', () => {
    // The same three names the engine's `is_us_state_entity` matches (dxcc.rs).
    const names = [...rust('dxcc.rs').matchAll(/pub fn is_us_state_entity[\s\S]*?matches!\(entity, ([^)]*)\)/g)][0][1]
    expect([...US_ENTITIES].sort()).toEqual([...names.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort())
    expect(planLinesFor('United States')).toBe('fcc')
    expect(planLinesFor('Alaska')).toBe('fcc')
    expect(planLinesFor('Hawaii')).toBe('fcc')
    expect(planLinesFor('Puerto Rico')).toBe('iaru')
    expect(planLinesFor('Germany')).toBe('iaru')
    expect(planLinesFor(null)).toBe('iaru')
  })

  it('has no plan for a band it does not cover', () => {
    expect(bandPlanFor('60m', 'fcc')).toBeNull()
    expect(bandPlanFor('2m', 'iaru')).toBeNull()
    expect(bandPlanFor('20m', 'fcc')!.lo).toBe(14)
  })

  it('hatches exactly the band outside the class’s spans, and nothing when unrestricted', () => {
    const b = bandPlanFor('20m', 'fcc')!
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
    const { container } = render(<BandPlanBar band="20m" lines="fcc" dialMhz={14.25} privileges={GENERAL} />)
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
    const { container } = render(<BandPlanBar band="20m" lines="fcc" dialMhz={13.9} txMhz={14.3} privileges={null} />)
    const carets = [...container.querySelectorAll('.rw-plan-caret')]
    expect(carets.length).toBe(1)
    expect(carets[0].hasAttribute('data-tx')).toBe(true)
  })

  it('prints the band edges and round steps between them, never two crowded at the top', () => {
    expect(planTicks(14, 14.35)).toEqual([14, 14.1, 14.2, 14.35])
    expect(planTicks(28, 29.7)).toEqual([28, 28.5, 29, 29.7])
    expect(planTicks(10.1, 10.15)).toEqual([10.1, 10.125, 10.15])
  })

  it('prints a few frequencies on every band, however wide: 70 cm is 30 MHz (#755)', () => {
    expect(planTicks(144, 148)).toEqual([144, 146, 148])
    expect(planTicks(420, 450)).toEqual([420, 430, 440, 450])
    const crowded = BAND_LABELS.map((band) => {
      const { lo, hi } = bandRangeForLabel(band)!
      return { band, ticks: planTicks(lo, hi).length, most: hi >= 100 ? 4 : 5 }
    }).filter((b) => b.ticks > b.most)
    expect(crowded).toEqual([])
  })

  it('keeps a segment’s name above the hatching, and the hatching see-through', () => {
    const { container } = render(<BandPlanBar band="20m" lines="fcc" dialMhz={14.25} privileges={GENERAL} />)
    const label = container.querySelector('.rw-plan-seg[data-kind="cw"] .rw-plan-name')!
    expect(valueOn(label, 'dark', 'position')).toBe('relative')
    expect(Number(valueOn(label, 'dark', 'z-index'))).toBeGreaterThan(0)
    expect(valueOn(container.querySelector('.rw-plan-hatch')!, 'dark', 'z-index')).toBeNull()
    expect(valueOn(container.querySelector('.rw-plan-hatch')!, 'dark', 'background')).toMatch(/transparent/)
  })

  it('names the plan it draws in its tooltip: the US plan for a US station, IARU Region 1 for every other', () => {
    const us = render(<BandPlanBar band="40m" lines="fcc" dialMhz={7.2} privileges={null} />).container
    expect(us.querySelector('.rw-plan')!.getAttribute('title')).toMatch(/FCC/)
    expect(us.querySelector('.rw-plan')!.getAttribute('title')).not.toMatch(/IARU/)
    expect([...us.querySelectorAll('.rw-plan-seg')].map((x) => x.getAttribute('data-kind'))).toEqual(['cw', 'data', 'phone'])
    expect(pct(us.querySelector('.rw-plan-seg[data-kind="phone"]')!, 'left')).toBeCloseTo((0.125 / 0.3) * 100, 3)
    cleanup()
    const r1 = render(<BandPlanBar band="40m" lines="iaru" dialMhz={7.2} privileges={null} />).container
    // The engine has only the US lines and Region 1's: the tooltip says Region 1 is drawn for every
    // station outside the US, a Canadian or a Region 3 station included.
    expect(r1.querySelector('.rw-plan')!.getAttribute('title')).toMatch(/IARU Region 1 band plan, which Nexus draws for every station outside the US/)
    expect(pct(r1.querySelector('.rw-plan-seg[data-kind="phone"]')!, 'left')).toBeCloseTo((0.053 / 0.3) * 100, 3)
  })

  for (const mode of ['dark', 'light'] as const) {
    it(`draws hatching that shows over every tint and over the bare track (${mode})`, () => {
      const { container } = render(<BandPlanBar band="20m" lines="fcc" dialMhz={14.25} privileges={GENERAL} />)
      const hatch = container.querySelector('.rw-plan-hatch')!
      const stripes = [...valueOn(hatch, mode, 'background')!.matchAll(/var\((--[\w-]+)\)/g)].map((m) => rgbOf(tokenColour(m[1], mode)!))
      expect(stripes.length, 'the hatching names its stripe colours').toBeGreaterThanOrEqual(2)
      const shows = (under: string) => Math.max(...stripes.map((c) => contrastOf(c, rgbOf(under))))
      const track = colourOn(container.querySelector('.rw-plan-segs')!, mode, 'background', 'background-color')!
      expect(shows(track), 'over the bare track').toBeGreaterThanOrEqual(3)
      for (const kind of ['cw', 'data', 'phone']) expect(shows(tokenColour(`--plan-${kind}`, mode)!), `over ${kind}`).toBeGreaterThanOrEqual(3)
    })
  }

  it('says so for a band with no plan', () => {
    const { container } = render(<BandPlanBar band="60m" lines="fcc" dialMhz={5.35} privileges={null} />)
    expect(container.querySelector('.rw-plan-seg')).toBeNull()
    expect(container.textContent).toBe('No band plan for this band')
  })

  for (const mode of ['dark', 'light'] as const) {
    it(`paints each segment its own tint with the ink on it, the caret the readout and the TX caret red (${mode})`, () => {
      const { container } = render(<BandPlanBar band="20m" lines="fcc" dialMhz={14.25} txMhz={14.3} privileges={null} />)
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
