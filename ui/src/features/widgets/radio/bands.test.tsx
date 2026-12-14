// @vitest-environment jsdom
//
// THE BAND BUTTONS (features/widgets/radio/BandButtons): every band, the whole button tinted by the
// forecast the band menu reads (bandConditions) — green open, amber fair, neutral grey closed, untinted
// with a dashed outline for no data, never red — with the forecast's words as each button's title.
//   · the tint follows the condition, computed through the real sheets in both themes, and none is red;
//   · the label stays readable on every tint (4.5:1);
//   · the band you are on carries the selection mark, whatever its tint, and is unmistakable: the WHOLE button is
//     the selection's (an accent-tinted fill inside a full accent ring, bold full ink), never a line along one edge;
//   · without a band handler the buttons are plain cells, never controls that do nothing.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { BandButtons, BAND_BUTTONS } from './BandButtons'
import { BAND_LABELS } from '../../../band'
import { setAddedBandsMirror } from '../../myBands'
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
    it(`the band you are on is unmistakable: the whole button is the selection’s, on every forecast (${mode})`, () => {
      const accent = tokenColour('--accent', mode)!
      for (const current of ['20m', '17m', '15m', '40m']) {
        const { container } = render(<BandButtons current={current} condition={cond} onPick={() => {}} />)
        const on = container.querySelector<HTMLElement>(`[data-band="${current}"]`)!
        const fill = colourOn(on, mode, 'background', 'background-color')!
        const ink = colourOn(on, mode, 'color')!
        // The fill is the selection's own, whatever the forecast: it leans to the accent, away from every tint.
        // (A band with no data has no fill of its own: the pane shows through it, and the pane is checked below.)
        const others = [...container.querySelectorAll<HTMLElement>('.rw-band')].filter((c) => c !== on && c.dataset.cond !== 'unknown')
        for (const c of others) {
          const f = colourOn(c, mode, 'background', 'background-color')
          if (f) expect(deltaEOf(rgbOf(fill), rgbOf(f)), `${current} against ${c.dataset.band}`).toBeGreaterThanOrEqual(0.05)
        }
        expect(deltaEOf(rgbOf(fill), rgbOf(tokenColour('--panel', mode)!)), `${current} against the pane`).toBeGreaterThanOrEqual(0.05)
        expect(deltaEOf(rgbOf(fill), rgbOf(accent)), `${current} leans to the accent`).toBeLessThan(deltaEOf(rgbOf(tokenColour('--bg-elev', mode)!), rgbOf(accent)))
        // A ring on all four sides: the edge is the accent, and the inset shadow has no offset (a line along one
        // edge has one), so it is drawn all the way round.
        expect(colourOn(on, mode, 'border-color'), `${current} edge`).toBe(accent)
        expect(valueOn(on, mode, 'border-style'), `${current} edge is solid`).toBe('solid')
        const shadow = valueOn(on, mode, 'box-shadow')!
        expect(shadow, `${current} ring`).toMatch(/^inset 0 0 0 [1-9]\d*px /)
        // It reads: the label on the fill (text), the ring against the fill, the pane and the tints (a shape).
        expect(contrastOf(rgbOf(ink), rgbOf(fill)), `${current} label`).toBeGreaterThanOrEqual(4.5)
        expect(valueOn(on, mode, 'font-weight'), `${current} label weight`).toBe('800')
        for (const [name, bg] of [['its fill', fill], ['the pane', tokenColour('--panel', mode)!], ...others.map((c) => [c.dataset.band!, colourOn(c, mode, 'background', 'background-color')] as [string, string | null])] as Array<[string, string | null]>) {
          if (bg) expect(contrastOf(rgbOf(accent), rgbOf(bg)), `${current} ring against ${name}`).toBeGreaterThanOrEqual(3)
        }
        cleanup()
      }
    })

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

describe('the band buttons with every band added (more than the stock twelve: the grid is capped and scrolls)', () => {
  afterEach(() => {
    setAddedBandsMirror([])
    vi.unstubAllGlobals()
  })

  // The grid scrolls the radio's band into its view when the band changes, and ALSO when the grid's own size does:
  // the Strip (six across) and the Console (four across) arrange it differently, so a window crossing between them,
  // or a text size, left the radio's band out of view at the scroll the other arrangement had (1.25 cm at 1366 in the
  // Strip, scrollTop 96, then 1920 in the Console: the cell out of view until the band changed).
  it('keeps the radio’s band in view when the grid is resized, not only when the band changes', () => {
    const observed: Array<() => void> = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(private cb: () => void) {}
      observe() { observed.push(this.cb) }
      unobserve() {}
      disconnect() { observed.splice(observed.indexOf(this.cb), 1) }
    })
    setAddedBandsMirror(BAND_LABELS)
    // A layout in place of jsdom's none: the grid's box is 60 px tall at the top of the page, and the radio's cell
    // sits at `cellAt` inside its content, so on screen at cellAt − scrollTop.
    let scroll = 0
    let cellAt = 96
    const { container } = render(<BandButtons current="1.25cm" condition={cond} />)
    const g = container.querySelector<HTMLElement>('.rw-bands')!
    expect(g.hasAttribute('data-capped')).toBe(true)
    Object.defineProperty(g, 'scrollTop', { get: () => scroll, set: (v: number) => { scroll = v }, configurable: true })
    Object.defineProperty(g, 'clientHeight', { get: () => 60, configurable: true })
    Object.defineProperty(g, 'offsetHeight', { get: () => 60, configurable: true })
    g.getBoundingClientRect = () => ({ top: 0, bottom: 60, height: 60, left: 0, right: 240, width: 240, x: 0, y: 0, toJSON() {} }) as DOMRect
    const cell = g.querySelector<HTMLElement>('[data-band="1.25cm"]')!
    cell.getBoundingClientRect = () => ({ top: cellAt - scroll, bottom: cellAt - scroll + 28, height: 28, left: 0, right: 40, width: 40, x: 0, y: cellAt - scroll, toJSON() {} }) as DOMRect
    expect(observed.length, 'the capped grid watches its own size').toBe(1)
    // As the Strip left it: the cell in view at scrollTop 96 (its top at 0).
    scroll = 96
    // The Console: the cell is now in the seventh row, at 224 px, out of view at the Strip's scroll.
    cellAt = 224
    observed.forEach((f) => f())
    expect(cellAt - scroll, 'the cell’s top, in view').toBeGreaterThanOrEqual(0)
    expect(cellAt - scroll + 28, 'the cell’s foot, in view').toBeLessThanOrEqual(60)
    // And back up: a cell above the view scrolls to whole pixels, rounded outward (a fraction cut a pixel of its ring).
    cellAt = 0.4
    observed.forEach((f) => f())
    expect(scroll).toBe(0)
  })

  it('every face of four characters or more is sized to its own cell; three or fewer are untouched', () => {
    setAddedBandsMirror(BAND_LABELS)
    const { container } = render(<BandButtons current="20m" condition={cond} />)
    const cells = [...container.querySelectorAll<HTMLElement>('.rw-band')]
    expect(cells).toHaveLength(BAND_LABELS.length)
    let long = 0
    for (const c of cells) {
      const num = c.querySelector('.rw-band-num')!
      const face = num.textContent!
      const size = valueOn(num, 'dark', 'font-size')
      if (face.length > 3) {
        long++
        // The cell is the face's container, and the face's size is bounded by the cell's width.
        expect(valueOn(c, 'dark', 'container-type'), `${face}'s cell`).toBe('inline-size')
        expect(size, `${face} is sized to its cell`).toMatch(/^min\([\d.]+em, [\d.]+cqi\)$/)
        const [, em, cqi] = /^min\(([\d.]+)em, ([\d.]+)cqi\)$/.exec(size!)!.map(Number)
        expect(Number(em), `${face} is never larger than a face`).toBeLessThanOrEqual(1)
        // A monospace character is at most about 0.6em wide: the face fits its cell's width.
        expect(face.length * 0.6 * Number(cqi), `${face} at its cap fits the cell`).toBeLessThanOrEqual(100)
      } else {
        expect(valueOn(c, 'dark', 'container-type'), `${face}'s cell`).toBeNull()
        expect(size ?? '', `${face} keeps its size`).not.toMatch(/cqi/)
      }
    }
    expect(long, 'the faces this reads').toBeGreaterThanOrEqual(5)
  })
})
