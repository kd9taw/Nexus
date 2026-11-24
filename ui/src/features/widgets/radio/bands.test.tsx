// @vitest-environment jsdom
//
// THE BAND BUTTONS (features/widgets/radio/BandButtons): every band, the whole button tinted by the
// forecast the band menu reads (bandConditions) — green open, amber fair, neutral grey closed, untinted
// with a dashed outline for no data, never red — with the forecast's words as each button's title.
//   · the tint follows the condition, computed through the real sheets in both themes, and none is red;
//   · the label stays readable on every tint (4.5:1);
//   · the band you are on carries the selection mark, whatever its tint;
//   · without a band handler the buttons are plain cells, never controls that do nothing.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { BandButtons, BAND_BUTTONS } from './BandButtons'
import type { BandCondition, BandConditionState } from '../../../bandConditions'
import { colourOn, tokenColour, valueOn } from './radioCascade.testkit'
import { contrastOf, deltaEOf, rgbOf } from '../../../tokens/signals'

afterEach(cleanup)

const STATES: Record<string, BandConditionState> = { '20m': 'open', '17m': 'marginal', '15m': 'closed' }
const cond = (band: string): BandCondition => {
  const state = STATES[band] ?? 'unknown'
  return { state, word: state, color: null, title: `${band} ${state}` }
}

describe('the band buttons', () => {
  it('draws every band, each with its forecast state and words', () => {
    const { container } = render(<BandButtons current="20m" condition={cond} />)
    const cells = [...container.querySelectorAll<HTMLElement>('.rw-band')]
    expect(cells.map((c) => c.dataset.band)).toEqual([...BAND_BUTTONS])
    const by = (b: string) => cells.find((c) => c.dataset.band === b)!
    expect(by('20m').dataset.cond).toBe('open')
    expect(by('17m').dataset.cond).toBe('marginal')
    expect(by('15m').dataset.cond).toBe('closed')
    expect(by('40m').dataset.cond).toBe('unknown')
    expect(by('20m').getAttribute('title')).toBe('20m open')
    expect(by('20m').querySelector('.rw-band-num')!.textContent).toBe('20')
  })

  it('says each band’s forecast in words to a screen reader, not only in the tint and the hover title', () => {
    for (const onPick of [undefined, () => {}]) {
      const { container } = render(<BandButtons current="20m" condition={cond} onPick={onPick} />)
      for (const cell of container.querySelectorAll<HTMLElement>('.rw-band')) {
        const band = cell.dataset.band!
        const word = cond(band).word
        expect(cell.querySelector('.rw-band-num')!.getAttribute('aria-hidden'), band).toBe('true')
        const spoken = cell.querySelector('.sr-only')
        expect(spoken?.textContent, band).toBe(`${band}, ${word}`)
      }
      cleanup()
    }
  })

  it('marks the band you are on, and only it', () => {
    const { container } = render(<BandButtons current="17m" condition={cond} />)
    expect([...container.querySelectorAll('[aria-current="true"]')].map((e) => (e as HTMLElement).dataset.band)).toEqual(['17m'])
  })

  it('is plain cells without a handler, and buttons that pick the band with one', () => {
    const plain = render(<BandButtons current="20m" condition={cond} />).container
    expect(plain.querySelectorAll('button').length).toBe(0)
    cleanup()
    const pick = vi.fn()
    const live = render(<BandButtons current="20m" condition={cond} onPick={pick} />).container
    fireEvent.click(live.querySelector('button[data-band="15m"]')!)
    expect(pick).toHaveBeenCalledWith('15m')
  })

  it('a band the host cannot pick is a plain cell that says why, beside buttons for the ones it can', () => {
    const pick = vi.fn()
    const { container } = render(<BandButtons current="20m" condition={cond} onPick={pick} canPick={(b) => b !== '60m'} />)
    const off = container.querySelector('[data-band="60m"]')!
    expect(off.tagName).toBe('SPAN')
    expect(off.hasAttribute('data-off')).toBe(true)
    expect(off.getAttribute('title')).toMatch(/licence/)
    fireEvent.click(off)
    expect(pick).not.toHaveBeenCalled()
    expect(container.querySelector('[data-band="40m"]')!.tagName).toBe('BUTTON')
    expect(container.querySelector('[data-band="40m"]')!.hasAttribute('data-off')).toBe(false)
  })

  for (const mode of ['dark', 'light'] as const) {
    it(`tints green open, amber fair, grey closed, nothing for no data, never red, label readable (${mode})`, () => {
      const { container } = render(<BandButtons current="10m" condition={cond} />)
      const bg = (band: string) => colourOn(container.querySelector(`[data-band="${band}"]`)!, mode, 'background', 'background-color')!
      const ink = (band: string) => colourOn(container.querySelector(`[data-band="${band}"]`)!, mode, 'color')!
      const near = (a: string, token: string) => deltaEOf(rgbOf(a), rgbOf(tokenColour(token, mode)!))
      const plain = tokenColour('--bg-elev', mode)!
      const [open, fair, closed] = [bg('20m'), bg('17m'), bg('15m')]
      expect(near(open, '--band-open'), 'open leans green').toBeLessThan(near(plain, '--band-open'))
      expect(near(fair, '--band-marginal'), 'fair leans amber').toBeLessThan(near(plain, '--band-marginal'))
      expect(closed).toBe(tokenColour('--bg-elev-2', mode))
      expect(valueOn(container.querySelector('[data-band="40m"]')!, mode, 'border-style')).toBe('dashed')
      for (const [b, c] of [
        ['20m', open],
        ['17m', fair],
        ['15m', closed],
      ]) {
        expect(near(c, '--tx'), `${b} is not red`).toBeGreaterThan(0.1)
        expect(contrastOf(rgbOf(ink(b)), rgbOf(c)), `${b} label`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})
