// @vitest-environment jsdom
//
// THE NOW-BAR ON THE NARROWEST WINDOW (xs) HAS NO "NOW" LABEL, computed over the real sheets.
//
// Under md the now-bar is a line of its own under the top bar, and it wraps. Every line it takes is
// height the cockpit under it loses, and on a small window at a large zoom the cockpit has none to
// lose: on RTTY at 900×600 at 175 % (514 px wide) the label, the three verdicts and the 12 px type
// came to 7 px more than the window, the Need verdict took a second line, and the 26 px it cost left
// the TX strip and the folded dock's keep row 1 px apart, so the macro keys that scroll between them
// could never be reached or seen with the focus on them (measured in Chrome, the digishell probe).
// The label names the bar to the eye only (the bar's accessible name is its own), so the narrowest
// window goes without it and the three verdicts fit with 50 px to spare. jsdom lays nothing out: this
// is the cascade winner, and the geometry is the probe's.
import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { NowBar } from './NowBar'
import { css, loadSheets } from '../cssCascade.testkit'
import type { AppSnapshot } from '../types'
import { EN } from '../i18n/en'

beforeAll(() => loadSheets())
afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('data-viewport')
})

function labelAt(viewport: string) {
  document.documentElement.setAttribute('data-viewport', viewport)
  const r = render(
    <NowBar snap={{ radio: { band: '20m' } } as unknown as AppSnapshot} prop={null} feedHealth={null} connectEnabled dxpedEnabled onNavigate={() => {}} />,
  )
  const bar = r.container.querySelector<HTMLElement>('.now-bar')!
  return { bar, label: bar.querySelector<HTMLElement>('.nb-label')! }
}

describe('the now-bar’s label', () => {
  it('is not drawn at xs, and the bar keeps its name', () => {
    const { bar, label } = labelAt('xs')
    expect(css(label, 'display'), 'the label takes a line’s worth of width from the verdicts').toBe('none')
    expect(bar.getAttribute('role')).toBe('status')
    expect(bar.getAttribute('aria-label'), 'the bar is named by its label alone').toBe(EN['nowbar.aria'])
  })

  it('CONTROL: is drawn at every other size', () => {
    for (const vp of ['sm', 'md', 'lg', 'xl']) {
      expect(css(labelAt(vp).label, 'display'), vp).not.toBe('none')
      cleanup()
    }
  })
})
