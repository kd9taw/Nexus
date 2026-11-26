// @vitest-environment jsdom
//
// AWARDS (Journey and Official Awards): THE STATE COLOUR IS A TINT, NEVER A BLOCK, AND EVERY LABEL READS.
// A collection's confirmed cells (Worked All States, CQ Zones, Band × Mode) were solid blocks of the good-state
// colour, a hundred and more of them on one screen, and a labelled cell's lettering was the dim text colour on that
// block (1.4:1): the cell's own lettering rule lost the cascade to the labelled cells'. Computed through the real
// sheet, in both themes:
//   · a labelled cell's lettering reads on its fill in every state (4.5:1): not worked, worked, confirmed;
//   · a confirmed cell is a tint of the good-state colour on the card (no more than 3:1 off it: a tint, not a
//     block) inside an edge of that colour (3:1 on the fill: a shape, so confirmed is never hue alone); a cell
//     worked and not confirmed has no such edge;
//   · the confirmed bars (Journey's ladders, the Official Awards' progress and band bars) are calmer than the raw
//     colour and still stand 3:1 off their track.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { colourOn, tokenColour } from './features/widgets/radio/radioCascade.testkit'
import { contrastOf, rgbOf } from './tokens/signals'

afterEach(cleanup)

const c = (a: string, b: string) => contrastOf(rgbOf(a), rgbOf(b))

function page() {
  return render(
    <div>
      <div className="journey-view">
        <div className="jy-collection">
          <div className="jy-cells labelled">
            <span className="jy-cell" data-k="none">80m CW</span>
            <span className="jy-cell worked" data-k="worked">40m CW</span>
            <span className="jy-cell worked confirmed" data-k="confirmed">20m CW</span>
          </div>
          <div className="jy-cells">
            <span className="jy-cell worked" data-k="sq-worked" />
            <span className="jy-cell worked confirmed" data-k="sq-confirmed" />
          </div>
        </div>
        <div className="jy-ladder">
          <div className="jy-bar jy-ladder-bar">
            <div className="jy-bar-fill worked" />
            <div className="jy-bar-fill confirmed" data-k="ladder" />
          </div>
        </div>
      </div>
      <div className="awards">
        <div className="aw-bar">
          <div className="aw-fill good" data-k="progress" />
        </div>
        <div className="aw-bandbar">
          <div className="aw-worked">
            <div className="aw-confirmed" data-k="band" />
          </div>
        </div>
      </div>
    </div>,
  ).container
}

for (const mode of ['dark', 'light'] as const) {
  describe(`awards, ${mode}`, () => {
    const card = () => tokenColour('--bg-elev', mode)!
    const good = () => tokenColour('--state-good', mode)!
    const el = (root: HTMLElement, k: string) => root.querySelector<HTMLElement>(`[data-k="${k}"]`)!
    const fillOf = (e: HTMLElement) => colourOn(e, mode, 'background', 'background-color')!

    it('a labelled cell’s lettering reads on its fill, whatever its state', () => {
      const root = page()
      for (const k of ['worked', 'confirmed']) {
        const e = el(root, k)
        expect(c(colourOn(e, mode, 'color')!, fillOf(e)), k).toBeGreaterThanOrEqual(4.5)
      }
      // Not worked: its fill is a wash of the card, so the lettering is judged on the card.
      expect(c(colourOn(el(root, 'none'), mode, 'color')!, card()), 'not worked').toBeGreaterThanOrEqual(4.5)
    })

    it('a confirmed cell is a tint inside an edge of the good-state colour, not a block of it', () => {
      const root = page()
      for (const k of ['confirmed', 'sq-confirmed']) {
        const e = el(root, k)
        const fill = fillOf(e)
        expect(c(fill, card()), `${k}: a tint on the card`).toBeLessThanOrEqual(3)
        expect(c(fill, card()), `${k}: seen on the card`).toBeGreaterThanOrEqual(1.3)
        expect(colourOn(e, mode, 'border-color'), `${k}: its edge`).toBe(good())
        expect(c(good(), fill), `${k}: the edge on the fill`).toBeGreaterThanOrEqual(3)
      }
      // Worked and not confirmed: no edge of the good-state colour, so the two differ by shape.
      for (const k of ['worked', 'sq-worked']) expect(colourOn(el(root, k), mode, 'border-color'), k).not.toBe(good())
    })

    it('the confirmed bars are calmer than the raw colour and still stand off their track', () => {
      const root = page()
      const track = tokenColour('--bg-elev-2', mode)!
      for (const k of ['ladder', 'progress', 'band']) {
        const fill = fillOf(el(root, k))
        expect(c(fill, card()), `${k}: calmer than the raw colour`).toBeLessThan(c(good(), card()))
        expect(c(fill, track), `${k}: off its track`).toBeGreaterThanOrEqual(3)
      }
    })
  })
}
