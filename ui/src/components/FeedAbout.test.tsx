// @vitest-environment jsdom
// What Spots lists and what Needed lists, said on the two boards themselves. New operators took
// the two for the same list (with an empty log nearly every spot is also needed, so they look
// alike): each board now carries one sentence saying what it lists, as the tooltip of its count
// in every placement, under its empty-state line, and in the hint beside the view's heading.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { SpotsPanel } from './SpotsPanel'
import { NeededPanel } from './NeededPanel'
import type { SpotRow } from '../types'
import { t } from '../i18n'

const spot: SpotRow = {
  call: 'W1AW', entity: 'United States', zone: 5, band: '20m', freqMhz: 14.025, mode: 'CW',
  spotter: 'K3LR', corroborators: [], ageSecs: 30, comment: '', licensed: true,
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
})
afterEach(cleanup)

const spots = (rows: SpotRow[], pane = false) =>
  render(
    <SpotsPanel spots={rows} bandPlan={[]} selectedCall={null} onSelect={() => {}} onWork={() => {}}
      pane={pane ? { scope: 'about-test' } : undefined} />,
  ).container
const needed = (pane = false) =>
  render(
    <NeededPanel alerts={[]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={() => {}}
      pane={pane ? { filterKey: 'about-test' } : undefined} />,
  ).container

describe('the two sentences', () => {
  it('say different things, and each names its own board', () => {
    expect(t('spots.about')).not.toBe(t('needed.about'))
    expect(t('spots.about')).toContain(t('spots.title'))
    expect(t('needed.about')).toContain('Needed')
  })
  it("Needed's names the rows it holds that the log does not need: the watch list's, and live activators", () => {
    // An activator already worked in this activation stays on the board as a label, and a watched
    // station leads it whatever the awards say, so "only what your log needs" was untrue.
    expect(t('needed.about').toLowerCase()).toContain(t('needed.filter.wanted').toLowerCase())
    expect(t('needed.about')).toContain('activators')
    expect(t('needed.about')).not.toMatch(/\bonly\b/)
    expect(t('needed.hint')).not.toMatch(/\bonly\b/)
  })
})

describe('Spots says what it lists', () => {
  for (const pane of [false, true]) {
    it(`as the tooltip of its count, ${pane ? 'as a pane' : 'as the view'}`, () => {
      const c = spots([spot], pane)
      expect(c.querySelector('.np-head .np-count')!.getAttribute('title')).toBe(t('spots.about'))
    })
    it(`under the empty-state line, which still says only why the board is empty, ${pane ? 'as a pane' : 'as the view'}`, () => {
      const c = spots([], pane)
      expect(c.querySelector('.np-empty')!.textContent).not.toContain(t('spots.about'))
      expect(c.querySelector('.np-empty + .np-about')!.textContent).toBe(t('spots.about'))
    })
  }
  it('with rows on it draws no sentence in the list', () => {
    expect(spots([spot]).querySelector('.np-about')).toBeNull()
  })
})

describe('Needed says what it lists', () => {
  for (const pane of [false, true]) {
    it(`as the tooltip of its count, ${pane ? 'as a pane' : 'as the view'}`, () => {
      const c = needed(pane)
      expect(c.querySelector('.np-head .np-count')!.getAttribute('title')).toBe(t('needed.about'))
    })
    it(`under the empty-state line, ${pane ? 'as a pane' : 'as the view'}`, () => {
      const c = needed(pane)
      expect(c.querySelector('.np-empty + .np-about')!.textContent).toBe(t('needed.about'))
    })
  }
})
