// @vitest-environment jsdom
//
// THE BAR STACK AND THE NEEDLE FACE (features/widgets/radio/MeterBars, NeedleMeter), rendered:
//   · each bar's fill IS its zone colour, and its value text matches; an empty bar is a neutral track
//     with a dash, computed through the real sheets, in both themes;
//   · SWR red from the operator's cutoff (2.5 when off), neutral on an unverified scale; PO against the
//     set power; COMP greyed in place in CW;
//   · the needle's two arcs are continuous gradients through the three zone colours, the PO arc neutral
//     where no set power is known; receive reads S, transmit reads PO.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { MeterBars, type MeterLimits } from './MeterBars'
import { NeedleMeter, S_STOPS, poStops } from './NeedleMeter'
import { S9_AT, ZONE_TOKEN } from './meterZones'
import { colourOn, tokenColour } from './radioCascade.testkit'

afterEach(cleanup)

const LIMITS: MeterLimits = { ratedW: 100, setW: 80, swrCutoff: null, swrVerified: true }

const row = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`.rw-bar-row[data-meter="${key}"]`)!
const fillOf = (c: HTMLElement, key: string) => row(c, key).querySelector<HTMLElement>('.rw-bar-fill')
const valueOf = (c: HTMLElement, key: string) => row(c, key).querySelector<HTMLElement>('.rw-bar-value')!

describe('the bar stack', () => {
  it('draws five bars, S PO SWR ALC COMP, each with a printed scale', () => {
    const { container } = render(<MeterBars readings={{ sDb: -12 }} limits={LIMITS} />)
    expect([...container.querySelectorAll('.rw-bar-row')].map((r) => r.getAttribute('data-meter'))).toEqual(['s', 'po', 'swr', 'alc', 'comp'])
    for (const r of container.querySelectorAll('.rw-bar-row')) expect(r.querySelectorAll('.rw-bar-mark').length).toBeGreaterThanOrEqual(3)
  })

  it('in receive: S filled in its zone, the four transmit bars empty neutral tracks with a dash', () => {
    const { container } = render(<MeterBars readings={{ sDb: 5 }} limits={LIMITS} />)
    expect(row(container, 's').dataset.zone).toBe('warn')
    expect(fillOf(container, 's')!.style.backgroundColor).toBe(ZONE_TOKEN.warn)
    expect(valueOf(container, 's').style.color).toBe(ZONE_TOKEN.warn)
    expect(valueOf(container, 's').textContent).toBe('S9+5')
    for (const k of ['po', 'swr', 'alc', 'comp']) {
      expect(row(container, k).dataset.zone, k).toBe('empty')
      expect(fillOf(container, k), `${k} has no fill`).toBeNull()
      expect(valueOf(container, k).textContent).toBe('—')
      expect(valueOf(container, k).style.color).toBe('')
    }
  })

  for (const mode of ['dark', 'light'] as const) {
    it(`an empty track computes to a neutral surface, never a zone colour (${mode})`, () => {
      const { container } = render(<MeterBars readings={{}} limits={LIMITS} />)
      const rail = row(container, 'swr').querySelector('.rw-bar-rail')!
      const bg = colourOn(rail, mode, 'background', 'background-color')
      expect(bg).toBe(tokenColour('--bg-elev-2', mode))
      const zones = ['--state-good', '--alert-warning', '--state-weak'].map((t) => tokenColour(t, mode))
      expect(zones).not.toContain(bg)
    })

    it(`a filled bar computes to its zone colour (${mode})`, () => {
      const { container } = render(<MeterBars readings={{ swr: 2.6, alc: 0.3, poW: 50, compDb: 13 }} limits={LIMITS} />)
      expect(colourOn(fillOf(container, 'swr')!, mode, 'background-color')).toBe(tokenColour('--state-weak', mode))
      expect(colourOn(fillOf(container, 'alc')!, mode, 'background-color')).toBe(tokenColour('--state-good', mode))
      expect(colourOn(fillOf(container, 'comp')!, mode, 'background-color')).toBe(tokenColour('--alert-warning', mode))
    })
  }

  it('SWR turns red at the operator’s cutoff, at 2.5 when the cutoff is off', () => {
    const at = (swr: number, swrCutoff: number | null) =>
      row(render(<MeterBars readings={{ swr }} limits={{ ...LIMITS, swrCutoff }} />).container, 'swr').dataset.zone
    expect(at(1.3, null)).toBe('ok')
    expect(at(1.6, null)).toBe('warn')
    expect(at(2.5, null)).toBe('hot')
    expect(at(2.1, 2.0)).toBe('hot')
  })

  it('on an unverified SWR scale: no zone, a neutral fill, and the SWR? mark', () => {
    const { container } = render(<MeterBars readings={{ swr: 4 }} limits={{ ...LIMITS, swrVerified: false }} />)
    expect(row(container, 'swr').dataset.zone).toBe('none')
    expect(fillOf(container, 'swr')!.style.backgroundColor).toBe('')
    expect(row(container, 'swr').querySelector('.rw-bar-name')!.textContent).toBe('SWR?')
    expect(colourOn(fillOf(container, 'swr')!, 'dark', 'background-color')).toBe(tokenColour('--text-dim', 'dark'))
  })

  it('PO is green to the set power plus 10 % and amber above it; neutral with no set power', () => {
    const z = (poW: number, setW: number | null) => row(render(<MeterBars readings={{ poW }} limits={{ ...LIMITS, setW }} />).container, 'po').dataset.zone
    expect(z(78, 80)).toBe('ok')
    expect(z(85, 80)).toBe('ok')
    expect(z(90, 80)).toBe('warn')
    expect(z(90, null)).toBe('none')
  })

  it('prints SWR as a ratio, with its :1', () => {
    const { container } = render(<MeterBars readings={{ swr: 1.3 }} limits={LIMITS} />)
    expect(valueOf(container, 'swr').textContent).toBe('1.3:1')
  })

  it('ALC red when over-driven; COMP by dB', () => {
    const r = render(<MeterBars readings={{ alc: 0.97, compDb: 25 }} limits={LIMITS} />).container
    expect(row(r, 'alc').dataset.zone).toBe('hot')
    expect(row(r, 'comp').dataset.zone).toBe('hot')
  })

  it('keeps the old meters’ words: the S-meter’s tooltip, S paused on the air, PO≈ for derived watts, the cutoff the engine acts on', () => {
    const rx = render(<MeterBars readings={{ sDb: -12 }} limits={LIMITS} />).container
    expect(row(rx, 's').getAttribute('title')).toBe('S-meter S7 (-12 dB rel S9, via CAT)')
    cleanup()
    const tx = render(<MeterBars readings={{ poW: 50, poDerived: true, swr: 1.2, onAir: true }} limits={{ ...LIMITS, swrCutoff: 2.0 }} />).container
    expect(row(tx, 's').getAttribute('title')).toBe('S-meter paused during transmit')
    expect(row(tx, 'po').querySelector('.rw-bar-name')!.textContent).toBe('PO≈')
    expect(row(tx, 'swr').getAttribute('title')).toContain('2.0')
  })

  it('in CW, COMP is greyed in place with its reason, never moved', () => {
    const { container } = render(<MeterBars readings={{ compDb: 13 }} limits={{ ...LIMITS, cw: true }} />)
    const comp = row(container, 'comp')
    expect(comp.hasAttribute('data-off')).toBe(true)
    expect(comp.dataset.zone).toBe('empty')
    expect(comp.getAttribute('title')).toBe('phone only')
    expect([...container.querySelectorAll('.rw-bar-row')].length).toBe(5)
  })
})

describe('the needle face', () => {
  const stopColours = (svg: Element, which: 's' | 'p') =>
    [...svg.querySelectorAll(`defs > [id$="${which}"] stop`)].map((s) => (s as SVGStopElement).style.stopColor)

  it('draws the S arc as one gradient green → yellow → red, green to S9 and red above S9+40', () => {
    expect(S_STOPS[0][1]).toBe(ZONE_TOKEN.ok)
    expect(S_STOPS.find(([f]) => f === S9_AT)![1]).toBe(ZONE_TOKEN.ok)
    expect(S_STOPS[S_STOPS.length - 1][1]).toBe(ZONE_TOKEN.hot)
    const { container } = render(<NeedleMeter sDb={-12} poW={null} onAir={false} ratedW={100} setW={80} />)
    const svg = container.querySelector('svg')!
    expect(stopColours(svg, 's')).toEqual(S_STOPS.map(([, c]) => c))
    expect(container.querySelector('path[data-scale="s"]')!.getAttribute('stroke')).toMatch(/^url\(#.+s\)$/)
  })

  it('draws the PO arc against the set power, and neutral when the set power is unknown', () => {
    // Green to the set power plus 10 % (0.88 of the scale), as the bar's PO zone.
    const stops = poStops(0.8)!
    expect(stops.map(([, c]) => c)).toEqual([ZONE_TOKEN.ok, ZONE_TOKEN.ok, ZONE_TOKEN.warn, ZONE_TOKEN.hot])
    expect(stops[1][0]).toBeCloseTo(0.88, 9)
    expect(stops[2][0]).toBeCloseTo(0.94, 9)
    expect(stops[3][0]).toBe(1)
    expect(poStops(0.95)).toEqual([
      [0, ZONE_TOKEN.ok],
      [1, ZONE_TOKEN.ok],
    ])
    expect(poStops(null)).toBeNull()
    const known = render(<NeedleMeter sDb={null} poW={50} onAir ratedW={100} setW={80} />).container
    expect(known.querySelector('path[data-scale="po"]')!.hasAttribute('data-zoned')).toBe(true)
    cleanup()
    const unknown = render(<NeedleMeter sDb={null} poW={50} onAir ratedW={100} setW={null} />).container
    const po = unknown.querySelector('path[data-scale="po"]')!
    expect(po.hasAttribute('data-zoned')).toBe(false)
    expect(colourOn(po, 'dark', 'stroke')).toBe(tokenColour('--border', 'dark'))
  })

  // The hand's angle on the face, degrees from straight up (the sweep runs −33° to +33°).
  const handAngle = (c: HTMLElement) => {
    const h = c.querySelector('.rw-needle-hand')!
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((a) => Number(h.getAttribute(a)))
    return (Math.atan2(x2 - x1, y1 - y2) * 180) / Math.PI
  }

  it('on the air with no PO reading yet, rests the needle at zero, never on a stale S', () => {
    const { container } = render(<NeedleMeter sDb={30} poW={null} onAir ratedW={100} setW={80} />)
    expect(handAngle(container)).toBeCloseTo(-33, 3)
    expect(container.querySelector('.rw-needle-reading')!.textContent).toBe('—')
    expect(container.querySelector('svg')!.getAttribute('aria-label')).toBe('No reading')
  })

  it('drops the held peak when the meter changes between S and PO, so an S peak never marks the PO scale', () => {
    const r = render(<NeedleMeter sDb={40} poW={null} onAir={false} ratedW={100} setW={80} />)
    r.rerender(<NeedleMeter sDb={-20} poW={null} onAir={false} ratedW={100} setW={80} />)
    expect(r.container.querySelector('.rw-needle-peak'), 'the S peak is held in receive').not.toBeNull()
    r.rerender(<NeedleMeter sDb={null} poW={10} onAir ratedW={100} setW={80} />)
    expect(r.container.querySelector('.rw-needle-peak'), 'the S peak carried onto the PO scale').toBeNull()
    r.rerender(<NeedleMeter sDb={null} poW={60} onAir ratedW={100} setW={80} />)
    r.rerender(<NeedleMeter sDb={-30} poW={null} onAir={false} ratedW={100} setW={80} />)
    expect(r.container.querySelector('.rw-needle-peak'), 'the PO peak carried onto the S scale').toBeNull()
  })

  it('reads S in receive and PO on the air, as its accessible name', () => {
    const rx = render(<NeedleMeter sDb={5} poW={null} onAir={false} ratedW={100} setW={80} />).container
    expect(rx.querySelector('svg')!.getAttribute('aria-label')).toBe('S meter S9+5')
    cleanup()
    const tx = render(<NeedleMeter sDb={5} poW={78} onAir ratedW={100} setW={80} />).container
    expect(tx.querySelector('svg')!.getAttribute('aria-label')).toBe('Output 78 W')
    expect(tx.querySelector('.rw-needle')!.hasAttribute('data-on-air')).toBe(true)
    cleanup()
    const none = render(<NeedleMeter sDb={null} poW={null} onAir={false} ratedW={100} setW={80} />).container
    expect(none.querySelector('svg')!.getAttribute('aria-label')).toBe('No reading')
    expect(none.querySelector('.rw-needle-hand')).toBeNull()
  })
})
