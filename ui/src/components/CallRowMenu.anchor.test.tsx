// @vitest-environment jsdom
//
// A ROW'S MENU ANCHOR STANDS AS TALL AS THE ROW (useAnchorOverHost, CallRowMenu.tsx). Radix chooses a menu item on any
// pointer-up not pressed on it, so a menu that stands over the point right-clicked to open it is handed the release of
// that same right-click. The anchor (one px, at the top of its cell) let a menu standing above it reach down over the
// top of the row. Held here: the anchor is made as tall as the host and moved up to its top, in the app's layout
// px (the app may be zoomed), and a host that is not laid out leaves it alone. jsdom lays nothing out, so the boxes are
// given by hand; that the menu then never covers the point let go in real Chrome is the probe's matter
// (`scripts/browser-probe --desktop menustop`, check 9b).
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { useAnchorOverHost } from './CallRowMenu'

const rect = (top: number, height: number) =>
  ({ left: 10, top, width: 200, height, right: 210, bottom: top + height, x: 10, y: top, toJSON: () => ({}) }) as DOMRect

function Row() {
  const anchor = useRef<HTMLSpanElement>(null)
  useAnchorOverHost(anchor, (a) => a.closest<HTMLElement>('[aria-haspopup="menu"]'))
  return <span ref={anchor} data-testid="anchor" />
}

/** A row whose box is `row` (screen px) and `layoutHeight` tall in layout px, its anchor's own place at `anchorTop`. */
function mount(row: DOMRect, layoutHeight: number, anchorTop: number) {
  const proto = HTMLElement.prototype
  const box = proto.getBoundingClientRect
  const height = Object.getOwnPropertyDescriptor(proto, 'offsetHeight')!
  proto.getBoundingClientRect = function (this: HTMLElement) {
    if (this.getAttribute('aria-haspopup') === 'menu') return row
    if (this.dataset.testid === 'anchor') return rect(anchorTop, 1)
    return box.call(this)
  }
  Object.defineProperty(proto, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute('aria-haspopup') === 'menu' ? layoutHeight : 0
    },
  })
  try {
    const { getByTestId } = render(
      <div aria-haspopup="menu">
        <span>
          <Row />
        </span>
      </div>,
    )
    return getByTestId('anchor')
  } finally {
    proto.getBoundingClientRect = box
    Object.defineProperty(proto, 'offsetHeight', height)
  }
}

afterEach(cleanup)

describe('a row menu anchor covers its row from top to foot', () => {
  it('is moved up to the row top and made as tall as the row', () => {
    const a = mount(rect(100, 18), 18, 103)
    expect(a.style.translate).toBe('0px -3px')
    expect(a.style.height).toBe('18px')
  })

  it('in the app zoomed to 150 %, the lengths are layout px', () => {
    const a = mount(rect(100, 27), 18, 103)
    expect(a.style.translate).toBe('0px -2px')
    expect(a.style.height).toBe('18px')
  })

  it('a row that is not laid out (a hidden pane) leaves the anchor at its own px', () => {
    const a = mount(rect(0, 0), 0, 0)
    expect(a.style.translate).toBe('')
    expect(a.style.height).toBe('')
  })
})
