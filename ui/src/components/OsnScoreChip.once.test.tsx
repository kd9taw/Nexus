// @vitest-environment jsdom
//
// ONE COPY OF THE OPEN SPOTTING NETWORK'S CREDIT WHERE PANES STAND SIDE BY SIDE (OsnCredit, OsnScoreChip.tsx):
// on FT's screen the roster draws it, else Band Activity, else Rx Frequency; a Spots board gives way to any of
// those or a Needed board or section. A pane counts while it has a box. jsdom lays nothing out and has no
// ResizeObserver, so both are stood in: a pane "has a box" unless it, or an element above it, is `hidden`, and
// the observer is told when that changes, as a browser's is. The real screen is held to the same rule in a real
// browser by the roster probe (`scripts/browser-probe --desktop rosterdbl`, its credit checks).
//
// It used to be a `main:has(… :not([hidden] *))` rule in styles.css, for which WebKit checked the whole document
// again whenever any element in the window was added, moved, removed, hidden or shown (#670); the rule is gone
// (has-cost.css.test.ts refuses another), and these are the cases it answered.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { OsnCredit } from './OsnScoreChip'
import type { OsnBook } from '../features/osnScores'

const BOOK: OsnBook = { scores: new Map([['K1ABC|20m|FT8', { p: 0.5, until: Date.now() + 60_000 }]]), attribution: 'Data from PSK Reporter.' }

const observers = new Set<FakeObserver>()
class FakeObserver {
  readonly els = new Set<Element>()
  constructor(readonly cb: () => void) {
    observers.add(this)
  }
  observe(el: Element) {
    this.els.add(el)
    this.cb()
  }
  unobserve(el: Element) {
    this.els.delete(el)
  }
  disconnect() {
    this.els.clear()
  }
}
/** A pane's box changed (it was hidden or shown): every observer watching it hears it. */
const boxChanged = () => act(() => observers.forEach((o) => o.els.size && o.cb()))

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeObserver)
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    const boxes = this.closest('[hidden]') ? [] : [new DOMRect(0, 0, 10, 10)]
    return boxes as unknown as DOMRectList
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Which panes' credits are drawn (not marked to give way). */
const drawn = (root: HTMLElement) =>
  [...root.querySelectorAll('.osn-credit')].filter((c) => !c.hasAttribute('data-osn-yield')).map((c) => c.parentElement!.dataset.name)

const NONE: OsnBook = { scores: new Map(), attribution: 'Data from PSK Reporter.' }

function Pane({ name, cls, book = BOOK }: { name: string; cls: string; book?: OsnBook }) {
  return (
    <div>
      <div className={cls} data-name={name}>
        <OsnCredit book={book} />
      </div>
    </div>
  )
}

function Ft({ roster = true, band = true, book = BOOK }) {
  return (
    <main>
      {roster && <Pane name="roster" cls="operate-roster" book={book} />}
      {band && <Pane name="band" cls="operate-decodes" book={book} />}
      <Pane name="rx" cls="operate-decodes compact" book={book} />
    </main>
  )
}

describe("the credit's one copy", () => {
  it("FT's screen: the roster, else Band Activity, else Rx Frequency", () => {
    const { container, rerender } = render(<Ft />)
    expect(drawn(container)).toEqual(['roster'])
    rerender(<Ft roster={false} />)
    expect(drawn(container)).toEqual(['band'])
    rerender(<Ft roster={false} band={false} />)
    expect(drawn(container)).toEqual(['rx'])
    rerender(<Ft />)
    expect(drawn(container)).toEqual(['roster'])
  })

  it('the scores arriving after the panes are drawn: still one copy', () => {
    const { container, rerender } = render(<Ft book={NONE} />)
    expect(drawn(container)).toEqual([])
    rerender(<Ft book={BOOK} />)
    expect(drawn(container)).toEqual(['roster'])
  })

  it('a pane on a tab not shown draws nothing and gives nothing way, and comes back when shown', () => {
    const { container } = render(<Ft />)
    const tab = container.querySelector('.operate-roster')!.parentElement!
    // Hidden by hand, as the board hides a tab (and as the roster probe does): no render of the credit.
    tab.hidden = true
    boxChanged()
    expect(drawn(container).filter((n) => n !== 'roster')).toEqual(['band'])
    tab.hidden = false
    boxChanged()
    expect(drawn(container)).toEqual(['roster'])
  })

  it.each([
    ['a Needed board', 'np-board'],
    ['a Needed section', 'needed-section'],
    ['the roster', 'operate-roster'],
    ['Band Activity', 'operate-decodes'],
  ])('a Spots board gives way to %s on its screen, and keeps its copy alone', (_, cls) => {
    // Keyed, so the Spots board that is left is the same one and has to take its copy back.
    const { container, rerender } = render(
      <main>
        <Pane key="other" name="other" cls={cls} />
        <Pane key="spots" name="spots" cls="np-board sp-board" />
      </main>,
    )
    expect(drawn(container)).toEqual(['other'])
    rerender(
      <main>
        <Pane key="spots" name="spots" cls="np-board sp-board" />
      </main>,
    )
    expect(drawn(container)).toEqual(['spots'])
  })

  it('screens are separate: a roster on one screen takes nothing from another', () => {
    const { container } = render(
      <>
        <main>
          <Pane name="roster" cls="operate-roster" />
        </main>
        <main>
          <Pane name="band" cls="operate-decodes" />
        </main>
      </>,
    )
    expect(drawn(container)).toEqual(['roster', 'band'])
  })
})
