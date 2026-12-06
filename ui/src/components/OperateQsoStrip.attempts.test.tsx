// @vitest-environment jsdom
//
// FT'S TRANSMIT STRIP: THE ×N REPEAT COUNTER IN EVERY FORM. The count of times the current message has gone out shows
// once it passes one, in the long form, in the short forms (sm/md/xs and Full's last resorts) and in the Simple
// layout's forms. The state cell's words are a fixed width ending in an ellipsis, so the counter stands in that cell as
// its own item beside them, never inside them: the call may ellipsize, the count may not. Display
// only — the counter is the engine's `txCount`, read and drawn, and nothing here decides what or when to transmit.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { useRef, type ReactNode } from 'react'
import { OperateQsoStrip } from './OperateQsoStrip'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import { FrameSheetsProvider, useFrameSheetsState } from '../features/boards/frameSheets'
import type { BoardTier } from '../features/boards/boardGrid'
import { __resetLayoutForTests } from '../features/layout'
import { QSO, RADIO, stripSpies } from './ftFull.fixture.testkit'
import type { QsoStatus } from '../types'

vi.mock('../api', () => {
  const ok = vi.fn(async () => ({}))
  return { dismissTxAlarm: ok, requestWindowAttention: ok }
})

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  __resetLayoutForTests()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

function Frame({ tier, children }: { tier: BoardTier; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const sheets = useFrameSheetsState(ref)
  return (
    <FrameInfoProvider value={{ tier, width: 1264, widgets: new Set<string>() }}>
      <FrameSheetsProvider value={sheets}>
        <main ref={ref}>{children}</main>
      </FrameSheetsProvider>
    </FrameInfoProvider>
  )
}

function draw(layout: 'simple' | 'full', tier: BoardTier, txCount: number) {
  if (layout === 'simple') localStorage.setItem('nexus-layout', 'simple')
  __resetLayoutForTests()
  const view = render(
    <Frame tier={tier}>
      <OperateQsoStrip qso={{ ...QSO, txCount } as QsoStatus} radio={RADIO} {...stripSpies()} skipTx1={false} nextSlotSec={7} />
    </Frame>,
  )
  const strip = view.container.querySelector<HTMLElement>('.cockpit-ftstrip')!
  return { strip, state: strip.querySelector<HTMLElement>('[data-cell="state"]')! }
}

const CASES: [string, 'simple' | 'full', BoardTier, string][] = [
  ['Full, wide (xl)', 'full', 'xl', 'wide'],
  ['Full, shared (lg)', 'full', 'lg', 'shared'],
  ['Full, two lines (md)', 'full', 'md', 'two'],
  ['Full, three lines (xs)', 'full', 'xs', 'three'],
  ['Simple', 'simple', 'xl', 'simple'],
]

describe('the ×N repeat counter', () => {
  for (const [name, layout, tier, form] of CASES) {
    it(`${name}: ×3 is drawn in the state cell once the message has gone out three times`, () => {
      const { strip, state } = draw(layout, tier, 3)
      expect(strip.getAttribute('data-strip-form')).toBe(form)
      const count = state.querySelector('.cq-attempts')
      expect(count, 'the counter is drawn').not.toBeNull()
      expect(count!.textContent).toBe('×3')
    })
    it(`${name}: no counter on the first send`, () => {
      const { state } = draw(layout, tier, 1)
      expect(state.querySelector('.cq-attempts')).toBeNull()
    })
  }

  it('in every form the counter is its own item, outside the words that ellipsize', () => {
    for (const [, layout, tier] of CASES) {
      cleanup()
      const { state } = draw(layout, tier, 12)
      const count = state.querySelector('.cq-attempts')!
      expect(count.closest('.ftstrip-state-words'), `${layout} ${tier}: the counter is not inside the ellipsized words`).toBeNull()
      expect(count.parentElement).toBe(state)
    }
  })
})
