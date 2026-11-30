// @vitest-environment jsdom
//
// THE COMPASS DIAL (features/widgets/radio/CompassDial): the one face for every place a rotation
// direction shows. Two forms, as the operator's reference draws them:
//   · LIVE ROTATOR: the rose, the needle and the beam wedge on the rotator's heading, the target marker
//     where the selected station lies, the heading in the centre, and AZ / TARGET / Δ / BEAM below;
//   · NO ROTATOR: the short-path and long-path lines to the station, the bearing in the centre, and
//     SP / LP / DISTANCE below.
//   · the target's call and bearing printed on the face, beside the marker or on the path lines;
//   · ONE FACE AT EVERY SIZE: a compact form, hook-free, for a strip's inline dial.
// It is a display: it draws no control.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { CompassDial, HUB_LINES, compassPoint, signedDelta } from './CompassDial'
import { colourOn, tokenColour, valueOn } from './radioCascade.testkit'
import { setUnitsMirror } from '../../../units'

afterEach(cleanup)

const angleOf = (x: number, y: number) => ((Math.atan2(x - 150, 150 - y) * 180) / Math.PI + 360) % 360
const lineAngle = (el: Element) => angleOf(Number(el.getAttribute('x2')), Number(el.getAttribute('y2')))
/** A face label's lines, as printed. */
const lines = (el: Element | null) => (el ? [...el.querySelectorAll('tspan')].map((x) => x.textContent) : null)
const reads = (c: HTMLElement) => [...c.querySelectorAll('.rw-compass-read')].map((r) => [r.querySelector('dt')!.textContent, r.querySelector('dd')!.textContent])

describe('the compass geometry', () => {
  it('puts north up and east right, clockwise', () => {
    const [nx, ny] = compassPoint(0, 100)
    expect([Math.round(nx), Math.round(ny)]).toEqual([150, 50])
    const [ex, ey] = compassPoint(90, 100)
    expect([Math.round(ex), Math.round(ey)]).toEqual([250, 150])
  })
  it('turns the short way: Δ is signed and never more than 180°', () => {
    expect(signedDelta(118.4, 135)).toBeCloseTo(16.6, 5)
    expect(signedDelta(350, 10)).toBeCloseTo(20, 5)
    expect(signedDelta(10, 350)).toBeCloseTo(-20, 5)
  })
})

describe('the live rotator face', () => {
  it('points the needle and centres the beam wedge on the heading, marks the target, and reads them out', () => {
    const { container } = render(<CompassDial azDeg={118.4} targetDeg={135} targetCall="JA1XYZ" beamDeg={60} />)
    expect(container.querySelector('.rw-compass')!.getAttribute('data-variant')).toBe('live')
    expect(lineAngle(container.querySelector('.rw-compass-needle')!)).toBeCloseTo(118.4, 0)
    const wedge = container.querySelector('.rw-compass-beam')!
    expect(Number(wedge.getAttribute('data-from'))).toBeCloseTo(88.4, 5)
    expect(Number(wedge.getAttribute('data-to'))).toBeCloseTo(148.4, 5)
    expect(Number(container.querySelector('.rw-compass-target')!.getAttribute('data-deg'))).toBe(135)
    expect(container.querySelector('.rw-compass-az')!.textContent).toBe('118.4°')
    expect(reads(container)).toEqual([
      ['AZ', '118.4°'],
      ['Target', '135.0°'],
      ['Δ', '16.6°'],
      ['Beam', '60°'],
    ])
    expect(container.querySelector('svg')!.getAttribute('aria-label')).toBe('Rotator at 118°, turning to 135°')
    expect(container.querySelector('.rw-compass-path')).toBeNull()
  })

  it('prints the target’s call and bearing on the face, on the target’s side of the rose', () => {
    const { container } = render(<CompassDial azDeg={118.4} targetDeg={135} targetCall="JA1XYZ" />)
    const label = container.querySelector('.rw-compass-label[data-for="target"]')!
    expect(lines(label)).toEqual(['JA1XYZ', '135°'])
    expect(angleOf(Number(label.getAttribute('x')), Number(label.getAttribute('y')))).toBeCloseTo(135, -1)
    cleanup()
    const anon = render(<CompassDial azDeg={118.4} targetDeg={135} />).container
    expect(anon.querySelector('.rw-compass-label[data-for="target"]')!.textContent).toBe('135°')
  })

  it('without a target: no marker, no Δ', () => {
    const { container } = render(<CompassDial azDeg={42} />)
    expect(container.querySelector('.rw-compass-target')).toBeNull()
    expect(reads(container).map(([k]) => k)).toEqual(['AZ', 'Beam'])
    expect(container.querySelector('svg')!.getAttribute('aria-label')).toBe('Rotator at 42°')
  })
})

describe('the no-rotator face', () => {
  it('draws the short-path and long-path lines to the station and reads SP, LP and distance', () => {
    setUnitsMirror('metric')
    const { container } = render(<CompassDial azDeg={null} targetDeg={78} targetCall="VK2ABC" km={15870} />)
    expect(container.querySelector('.rw-compass')!.getAttribute('data-variant')).toBe('bearing')
    expect(container.querySelector('.rw-compass-needle')).toBeNull()
    expect(container.querySelector('.rw-compass-beam')).toBeNull()
    const sp = container.querySelector('.rw-compass-path[data-path="sp"]')!
    const lp = container.querySelector('.rw-compass-path[data-path="lp"]')!
    expect(lineAngle(sp)).toBeCloseTo(78, 0)
    expect(lineAngle(lp)).toBeCloseTo(258, 0)
    expect(container.querySelector('.rw-compass-az')!.textContent).toBe('78° SP')
    expect(reads(container)).toEqual([
      ['SP', '78°'],
      ['LP', '258°'],
      ['Distance', '15870 km'],
    ])
    expect(lines(container.querySelector('.rw-compass-label[data-for="sp"]'))).toEqual(['SP', '78°'])
    expect(lines(container.querySelector('.rw-compass-label[data-for="lp"]'))).toEqual(['LP', '258°'])
    expect(container.querySelector('svg')!.getAttribute('aria-label')).toBe('Bearing 78° short path, 258° long path')
  })

  it('reads the station’s grid when its bearing was taken to its grid', () => {
    setUnitsMirror('metric')
    const { container } = render(<CompassDial azDeg={null} targetDeg={78} targetCall="VK2ABC" km={15870} targetGrid="QF56" />)
    expect(reads(container)).toEqual([
      ['SP', '78°'],
      ['LP', '258°'],
      ['Distance', '15870 km'],
      ['Grid', 'QF56'],
    ])
  })

  it('with no station either: an empty rose that says there is no bearing', () => {
    const { container } = render(<CompassDial azDeg={null} />)
    expect(container.querySelector('.rw-compass-path')).toBeNull()
    expect(container.querySelector('svg')!.getAttribute('aria-label')).toBe('No bearing')
  })
})

describe('the compass is a display', () => {
  it('draws no control in either form', () => {
    const live = render(<CompassDial azDeg={118} targetDeg={135} />).container
    expect(live.querySelectorAll('button, input, select, [role="button"], a').length).toBe(0)
    cleanup()
    const none = render(<CompassDial azDeg={null} targetDeg={78} km={100} />).container
    expect(none.querySelectorAll('button, input, select, [role="button"], a').length).toBe(0)
  })

  for (const mode of ['dark', 'light'] as const) {
    it(`colours only what means something: the heading in the readout colour, the target amber, the rose neutral (${mode})`, () => {
      const { container } = render(<CompassDial azDeg={118} targetDeg={135} />)
      const accent = tokenColour('--accent', mode)
      expect(colourOn(container.querySelector('.rw-compass-target')!, mode, 'fill')).toBe(tokenColour('--alert-warning', mode))
      expect(colourOn(container.querySelector('.rw-compass-card')!, mode, 'fill')).toBe(tokenColour('--text', mode))
      expect(colourOn(container.querySelector('.rw-compass-tick:not([data-major])')!, mode, 'stroke')).toBe(tokenColour('--text-faint', mode))
      expect(colourOn(container.querySelector('.rw-compass-card')!, mode, 'fill')).not.toBe(accent)
    })
  }
})

describe('the hub', () => {
  const subs = (c: HTMLElement) => [...c.querySelectorAll('.rw-compass-sub')]

  it('says where the rotator is on one line and the turn still to go on the next, each inside the hub', () => {
    const { container } = render(<CompassDial azDeg={118.4} targetDeg={135} />)
    expect(subs(container).map((x) => x.textContent)).toEqual(['CURRENT AZ', 'Δ 16.6°'])
    for (const [i, line] of subs(container).entries()) {
      const y = Number(line.getAttribute('y')) - 150
      // The line's whole height (its baseline and its cap height above it) stays inside the hub circle
      // over the width it may take.
      const half = HUB_LINES[i].maxWidth / 2
      for (const dy of [y, y - 9]) expect(Math.hypot(half, dy), `line ${i}`).toBeLessThanOrEqual(HUB_LINES.r)
    }
  })

  it('fits a line the font draws wider than the hub allows, and leaves one that fits alone', () => {
    const proto = SVGElement.prototype as unknown as { getComputedTextLength?: () => number }
    const before = proto.getComputedTextLength
    try {
      proto.getComputedTextLength = () => 500
      const wide = render(<CompassDial azDeg={null} targetDeg={78} />).container
      const line = subs(wide)[0]
      expect(line.getAttribute('textLength')).toBe(String(HUB_LINES[0].maxWidth))
      expect(line.getAttribute('lengthAdjust')).toBe('spacingAndGlyphs')
      cleanup()
      proto.getComputedTextLength = () => 40
      const narrow = render(<CompassDial azDeg={null} targetDeg={78} />).container
      expect(subs(narrow)[0].hasAttribute('textLength')).toBe(false)
    } finally {
      if (before) proto.getComputedTextLength = before
      else delete proto.getComputedTextLength
    }
  })
})

describe('the compact face', () => {
  it('is the same rose at a strip’s size: the needle and the beam wedge on the heading, north up', () => {
    const { container } = render(<CompassDial size="compact" azDeg={118} beamDeg={60} px={22} />)
    const svg = container.querySelector('svg')!
    expect(svg.getAttribute('width')).toBe('22')
    expect(svg.getAttribute('height')).toBe('22')
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(lineAngle(container.querySelector('.rw-compass-needle')!)).toBeCloseTo(118, 0)
    const wedge = container.querySelector('.rw-compass-beam')!
    expect(Number(wedge.getAttribute('data-from'))).toBeCloseTo(88, 5)
    expect(Number(wedge.getAttribute('data-to'))).toBeCloseTo(148, 5)
    // The rose: twelve ticks, north among them.
    expect(container.querySelectorAll('.rw-compass-tick').length).toBe(12)
    expect(container.querySelectorAll('text').length).toBe(0)
    expect(container.querySelectorAll('button, input, select, [role="button"], a').length).toBe(0)
  })

  it('is hook-free: a host can draw it as a plain function, with no React render behind it', () => {
    expect(() => CompassDial({ size: 'compact', azDeg: 42 })).not.toThrow()
  })

  it('draws in its host’s text colour, as the strip glyph it replaces did', () => {
    const { container } = render(<CompassDial size="compact" azDeg={42} />)
    expect(valueOn(container.querySelector('.rw-compass-needle')!, 'dark', 'stroke')).toBe('currentColor')
    expect(container.querySelector('svg')!.getAttribute('width')).toBe('22')
  })
})

describe('the live face for a rotator pane: configured, stale, commanded and the station line', () => {
  it('a configured rotator that reads no heading keeps the live form, with no needle and a dash in the centre', () => {
    const { container } = render(<CompassDial azDeg={null} configured />)
    expect(container.querySelector('.rw-compass')?.getAttribute('data-variant')).toBe('live')
    expect(container.querySelector('.rw-compass-needle')).toBeNull()
    expect(container.querySelector('.rw-compass-az')?.textContent).toBe('—')
    expect(container.querySelector('[data-path]')).toBeNull()
  })

  it('a stale heading is marked stale; a live one is not', () => {
    const stale = render(<CompassDial azDeg={120} configured stale />)
    expect(stale.container.querySelector('.rw-compass')?.hasAttribute('data-stale')).toBe(true)
    const live = render(<CompassDial azDeg={120} configured />)
    expect(live.container.querySelector('.rw-compass')?.hasAttribute('data-stale')).toBe(false)
  })

  it('draws the commanded bearing as its own needle, at its own angle, apart from the heading', () => {
    const { container } = render(<CompassDial azDeg={10} configured commandedDeg={200} />)
    const cmd = container.querySelector('.rw-compass-commanded')!
    expect(cmd.getAttribute('data-deg')).toBe('200')
    const [x2, y2] = compassPoint(200, 140 - 4)
    expect(Number(cmd.getAttribute('x2'))).toBeCloseTo(x2, 3)
    expect(Number(cmd.getAttribute('y2'))).toBeCloseTo(y2, 3)
    expect(container.querySelector('.rw-compass-needle')?.getAttribute('data-deg')).toBe('10')
    expect(render(<CompassDial azDeg={10} configured />).container.querySelector('.rw-compass-commanded')).toBeNull()
  })

  it('draws the station line from the hub along the station’s bearing, under the needle', () => {
    const { container } = render(<CompassDial azDeg={30} configured targetDeg={227.4} targetCall="VK2ABC" stationLine />)
    const line = container.querySelector('.rw-compass-station')!
    expect(line.getAttribute('data-deg')).toBe('227.4')
    expect([line.getAttribute('x1'), line.getAttribute('y1')]).toEqual(['150', '150'])
    const [x2, y2] = compassPoint(227.4, 140 - 2)
    expect(Number(line.getAttribute('x2'))).toBeCloseTo(x2, 3)
    expect(Number(line.getAttribute('y2'))).toBeCloseTo(y2, 3)
    const svg = container.querySelector('svg')!
    const order = [...svg.children]
    expect(order.indexOf(line)).toBeLessThan(order.indexOf(container.querySelector('.rw-compass-needle')!))
    expect(render(<CompassDial azDeg={30} configured targetDeg={227.4} />).container.querySelector('.rw-compass-station')).toBeNull()
  })
})
