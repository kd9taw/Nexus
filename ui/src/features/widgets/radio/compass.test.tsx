// @vitest-environment jsdom
//
// THE COMPASS DIAL (features/widgets/radio/CompassDial): the one face for every place a rotation
// direction shows. Two forms, as the operator's reference draws them:
//   · LIVE ROTATOR: the rose, the needle and the beam wedge on the rotator's heading, the target marker
//     where the selected station lies, the heading in the centre, and AZ / TARGET / Δ / BEAM below;
//   · NO ROTATOR: the short-path and long-path lines to the station, the bearing in the centre, and
//     SP / LP / DISTANCE below.
// It is a display: it draws no control.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { CompassDial, compassPoint, signedDelta } from './CompassDial'
import { colourOn, tokenColour } from './radioCascade.testkit'
import { setUnitsMirror } from '../../../units'

afterEach(cleanup)

const angleOf = (x: number, y: number) => ((Math.atan2(x - 150, 150 - y) * 180) / Math.PI + 360) % 360
const lineAngle = (el: Element) => angleOf(Number(el.getAttribute('x2')), Number(el.getAttribute('y2')))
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
    expect(container.querySelector('svg')!.getAttribute('aria-label')).toBe('Bearing 78° short path, 258° long path')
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
