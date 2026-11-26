// THE SECTION LIST'S MARK (SettingsSectionList `firstInView`): the row marked is the first place, in
// reading order (down the first column, then the next), that is in view in the cards' scroller. At the
// top of a tab that is its first section, not the card at the top of the last column.
import { describe, it, expect } from 'vitest'
import { firstInView } from './SettingsSectionList'

const e = (id: string) => ({ id })

describe('the section list marks the first place in view, in reading order', () => {
  it('at the top of the tab: the first section, though the last column\'s card is also at the top', () => {
    // Three columns: a and b in the first, c in the second, d at the top of the third.
    const entries = [e('a'), e('b'), e('c'), e('d')]
    const rects = [{ top: 100, bottom: 400 }, { top: 406, bottom: 900 }, { top: 100, bottom: 700 }, { top: 100, bottom: 300 }]
    expect(firstInView(entries, rects, 100, 800)).toBe('a')
  })

  it('scrolled down: the first one still in view', () => {
    const entries = [e('a'), e('b'), e('c')]
    const rects = [{ top: -300, bottom: 50 }, { top: 56, bottom: 600 }, { top: -200, bottom: 700 }]
    expect(firstInView(entries, rects, 100, 800)).toBe('b')
  })

  it('never marks a place outside the cards\' scroller (Connections in the status column, always in view)', () => {
    // The list passes no rect for an anchor outside the scroller.
    const entries = [e('integrations-feeds'), e('dxkeeper'), e('connections')]
    const rects = [{ top: -900, bottom: -100 }, { top: 120, bottom: 500 }, null]
    expect(firstInView(entries, rects, 100, 800)).toBe('dxkeeper')
  })

  it('prefers the deepest place in view: a group, not the section whose box spans the whole tab', () => {
    // JS8: one section, eleven groups; the section's box is in view at every scroll position.
    const entries = [{ id: 'js8', depth: 0 }, { id: 'js8--frequencies', depth: 1 }, { id: 'js8--sending', depth: 1 }]
    const rects = [{ top: -2000, bottom: 3000 }, { top: -500, bottom: 50 }, { top: 60, bottom: 700 }]
    expect(firstInView(entries, rects, 100, 800)).toBe('js8--sending')
  })

  it('nothing laid out: the first entry', () => {
    expect(firstInView([e('a'), e('b')], [null, null], 0, 0)).toBe('a')
  })
})
