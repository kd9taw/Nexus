// @vitest-environment jsdom
// #611: a host's render that changed nothing the board was given draws no row again. Every host hands the
// board a fresh `pane` and `spotMe` on each render, and an operating screen renders on every snapshot poll, so
// a board of two thousand spots redrew every row three times a second and starved the waterfall beside it.
// The rows are counted by the call-card trigger each row asks for as it is drawn.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { SpotRow } from '../types'

const drawn = vi.hoisted(() => ({ rows: 0 }))
vi.mock('./CallCard', async (importOriginal) => {
  const real = await importOriginal<typeof import('./CallCard')>()
  return {
    ...real,
    callCardTrigger: (...a: Parameters<typeof real.callCardTrigger>) => {
      drawn.rows++
      return real.callCardTrigger(...a)
    },
  }
})

import { SpotsPanel } from './SpotsPanel'

const spot = (i: number): SpotRow => ({
  call: `DL${i}XY`,
  entity: 'Germany',
  zone: 14,
  band: '20m',
  freqMhz: 14.0 + i / 1000,
  mode: 'CW',
  spotter: 'K3LR',
  corroborators: [],
  ageSecs: i,
  comment: '',
  licensed: true,
})
const SPOTS = Array.from({ length: 50 }, (_, i) => spot(i))
const onSelect = () => {}
const onWork = () => {}

/** A host as App's wiring is: the same feed and handlers, and a fresh pane and Spot me every render. */
function Host({ spots, selectedCall = null }: { spots: SpotRow[]; selectedCall?: string | null }) {
  return (
    <SpotsPanel
      spots={spots}
      bandPlan={[]}
      selectedCall={selectedCall}
      onSelect={onSelect}
      onWork={onWork}
      pane={{ scope: 'rerender' }}
      spotMe={{ section: 'DIGU', sideband: 'USB', tier: 'FT8' }}
    />
  )
}

describe('SpotsPanel on a host that renders on every poll (#611)', () => {
  afterEach(() => {
    cleanup()
    sessionStorage.clear()
  })

  it('draws no row again for a host render that changed nothing it was given', () => {
    const { rerender, container } = render(<Host spots={SPOTS} />)
    const first = drawn.rows
    expect(container.querySelectorAll('.sp-row').length).toBe(50)
    expect(first).toBeGreaterThanOrEqual(50)
    for (let poll = 0; poll < 5; poll++) rerender(<Host spots={SPOTS} />)
    expect(drawn.rows - first).toBe(0)
  })

  it('still draws when what it was given changed: a new feed, or a new selection', () => {
    const { rerender, container } = render(<Host spots={SPOTS} />)
    let before = drawn.rows
    rerender(<Host spots={[spot(99), ...SPOTS]} />)
    expect(drawn.rows).toBeGreaterThan(before)
    expect(container.querySelectorAll('.sp-row').length).toBe(51)
    before = drawn.rows
    rerender(<Host spots={[spot(99), ...SPOTS]} selectedCall="DL3XY" />)
    expect(drawn.rows).toBeGreaterThan(before)
    expect(container.querySelector('.sp-row.selected')?.textContent).toContain('DL3XY')
  })
})
