// @vitest-environment jsdom
//
// THE FILTER-SHAPE GRAPHIC (features/widgets/radio/FilterShape): the passband drawn from the numbers the
// radio reports — its width, its shift and the manual notch — so the numbers are obvious at a glance.
//   · the passband's width scales with the filter width, and the shift moves it off the centre line;
//   · the notch is drawn where it is, and only when the manual notch is on;
//   · an unreported width draws no passband and says so;
//   · everything is neutral ink: a shape is not a state.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { FilterShape, passbandHz } from './FilterShape'
import { colourOn, tokenColour } from './radioCascade.testkit'

afterEach(cleanup)

/** The passband polygon's top edge, in the graphic's own units. */
function topEdge(c: HTMLElement): [number, number] {
  const pts = c.querySelector('.rw-filter-pass')!.getAttribute('points')!.trim().split(/\s+/).map((p) => p.split(',').map(Number))
  return [pts[1][0], pts[2][0]]
}
const centreX = (c: HTMLElement) => Number(c.querySelector('.rw-filter-centre')!.getAttribute('x1'))

describe('the filter shape', () => {
  it('puts an SSB passband on the audio band and a CW one on the pitch', () => {
    expect(passbandHz('USB', 2400, 0, 600)).toEqual([300, 2700])
    expect(passbandHz('LSB', 2400, 100, 600)).toEqual([400, 2800])
    expect(passbandHz('CW', 500, 0, 600)).toEqual([350, 850])
  })

  it('draws the width to scale: half the width is half as wide', () => {
    const wide = topEdge(render(<FilterShape mode="USB" widthHz={2400} shiftHz={0} notchHz={null} />).container)
    cleanup()
    const narrow = topEdge(render(<FilterShape mode="USB" widthHz={1200} shiftHz={0} notchHz={null} />).container)
    expect((narrow[1] - narrow[0]) / (wide[1] - wide[0])).toBeCloseTo(0.5, 1)
  })

  it('centres an unshifted passband on the centre line and moves a shifted one off it', () => {
    const c0 = render(<FilterShape mode="USB" widthHz={2400} shiftHz={0} notchHz={null} />).container
    const [a, b] = topEdge(c0)
    expect((a + b) / 2).toBeCloseTo(centreX(c0), 1)
    cleanup()
    const c1 = render(<FilterShape mode="USB" widthHz={2400} shiftHz={300} notchHz={null} />).container
    const [x, y] = topEdge(c1)
    expect((x + y) / 2).toBeGreaterThan(centreX(c1) + 5)
  })

  it('draws the notch where it is, and only when it is on', () => {
    const on = render(<FilterShape mode="USB" widthHz={2400} shiftHz={0} notchHz={1640} />).container
    const notch = on.querySelector('.rw-filter-notch')
    expect(notch).not.toBeNull()
    expect(Number(notch!.getAttribute('data-x'))).toBeGreaterThan(centreX(on))
    expect(on.querySelector('svg')!.getAttribute('aria-label')).toBe('Passband 2.4 kHz, notch at 1640 Hz')
    cleanup()
    const off = render(<FilterShape mode="USB" widthHz={2400} shiftHz={null} notchHz={null} />).container
    expect(off.querySelector('.rw-filter-notch')).toBeNull()
    expect(off.querySelector('svg')!.getAttribute('aria-label')).toBe('Passband 2.4 kHz')
  })

  it('names the shift when the radio reports one', () => {
    const c = render(<FilterShape mode="USB" widthHz={1800} shiftHz={-200} notchHz={null} />).container
    expect(c.querySelector('svg')!.getAttribute('aria-label')).toBe('Passband 1.8 kHz, shift -200 Hz')
  })

  it('draws no passband when the width is not reported, and says so', () => {
    const c = render(<FilterShape mode="USB" widthHz={null} shiftHz={null} notchHz={null} />).container
    expect(c.querySelector('.rw-filter-pass')).toBeNull()
    expect(c.querySelector('svg')!.getAttribute('aria-label')).toBe('Filter width not reported')
  })

  for (const mode of ['dark', 'light'] as const) {
    it(`is neutral ink: the passband and the notch carry no zone colour (${mode})`, () => {
      const c = render(<FilterShape mode="USB" widthHz={2400} shiftHz={0} notchHz={1000} />).container
      const zones = ['--state-good', '--alert-warning', '--state-weak', '--accent', '--tx'].map((t) => tokenColour(t, mode))
      expect(zones).not.toContain(colourOn(c.querySelector('.rw-filter-pass')!, mode, 'stroke'))
      expect(colourOn(c.querySelector('.rw-filter-notch')!, mode, 'stroke')).toBe(tokenColour('--text', mode))
    })
  }
})
