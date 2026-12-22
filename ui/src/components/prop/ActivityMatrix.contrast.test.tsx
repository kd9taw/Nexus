// @vitest-environment jsdom
//
// THE COUNT READS ON EVERY HEAT LEVEL, IN EVERY THEME (#703). A cell's fill runs from near-black to pale
// yellow whatever the theme, and the count took the theme's own ink: near-white on pale yellow in the dark
// themes, near-black on near-black in the light ones. Every level is measured here against the 4.5:1 floor.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { ActivityMatrix } from './ActivityMatrix'
import { MODES, contrast, expandWith, parseRules, rootTokensFrom, toRgb, type Rgb } from '../../cssCascade'
import type { RegionBandCell } from '../../types'

afterEach(cleanup)

const FLOOR = 4.5
const LEVELS = 200
const BLACK: Rgb = [0, 0, 0]
const RULES = parseRules(readFileSync(resolve(__dirname, '../../styles.css'), 'utf8'))

/** Every heat level of a busy matrix: counts 1 to LEVELS, one cell each. */
function cells(): HTMLElement[] {
  const data = Array.from({ length: LEVELS }, (_, i) => ({ region: `R${i}`, band: '20m', stations: i + 1, hearMe: 0, iHear: 0 })) as unknown as RegionBandCell[]
  const { container } = render(<ActivityMatrix cells={data} />)
  const drawn = [...container.querySelectorAll<HTMLElement>('.amx-cell')]
  expect(drawn.length, 'every level is drawn').toBe(LEVELS)
  return drawn
}
/** The count's ink: the cell's own where it sets one, else the theme's text, which it inherits. */
const inkOf = (td: HTMLElement, themeInk: Rgb): Rgb => (td.style.color ? toRgb(td.style.color, BLACK)! : themeInk)

describe('the Activity Matrix count', () => {
  it.each(MODES.map((m) => [m]))('reads on every heat level: %s', (mode) => {
    const tokens = rootTokensFrom(RULES, mode)
    const themeInk = toRgb(expandWith(tokens, 'var(--text)'), BLACK)
    expect(themeInk, 'the theme has a text ink').not.toBeNull()
    const worst = cells()
      .map((td) => ({ count: td.textContent, ratio: contrast(inkOf(td, themeInk!), toRgb(td.style.background, BLACK)!) }))
      .sort((a, b) => a.ratio - b.ratio)[0]
    expect(worst.ratio, `the count ${worst.count} of ${LEVELS}`).toBeGreaterThanOrEqual(FLOOR)
  })

  it('an empty cell is left alone', () => {
    const { container } = render(<ActivityMatrix cells={[{ region: 'EU', band: '20m', stations: 0, hearMe: 0, iHear: 0 }] as unknown as RegionBandCell[]} />)
    const td = container.querySelector<HTMLElement>('.amx-cell')!
    expect([td.style.background, td.style.color, td.textContent]).toEqual(['', '', ''])
  })
})
