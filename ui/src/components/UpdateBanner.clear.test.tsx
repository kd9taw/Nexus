// @vitest-environment jsdom
//
// THE UPDATE BANNER KEEPS OFF EVERY TRANSMIT CONTROL (UpdateBanner.tsx `useClearOfTransmit`). Pinned to the window's
// corner it lay over the RTTY, PSK, JTTY and SSTV docks' Stop. jsdom lays nothing out, so the boxes here are given and
// what is held is the placing; the real app is read by `scripts/browser-probe --desktop updatebanner`.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { UpdateBanner } from './UpdateBanner'
import type { SelfUpdate } from '../useSelfUpdate'
import type { Box } from '../features/toastRoom'
import { atToken, css, loadSheets, resolveVal } from '../cssCascade.testkit'

beforeAll(() => loadSheets())

const upd = (over: Partial<SelfUpdate> = {}): SelfUpdate => ({
  phase: 'ready', version: '1.27.0', blockReason: null, progress: null, error: null, held: null,
  install: vi.fn(), installAnyway: vi.fn(), dismiss: vi.fn(), downloadInstead: vi.fn(), ...over,
})

const VIEW = { w: 1366, h: 768 }
/** The banner's own box in its corner: 500 × 46, 12 px from the window's edges. Only its size and right edge are read. */
const BANNER: Box = { left: 854, top: 710, right: 1354, bottom: 756 }
const DOCK: Box = { left: 0, top: 700, right: 1366, bottom: 768 }

let rects: Map<string, Box>
let observed: Set<Element>
let spy: { mockRestore(): void; mock: { calls: unknown[] } }
const was = [window.innerWidth, window.innerHeight, globalThis.ResizeObserver] as const
beforeEach(() => {
  rects = new Map([['update-banner', BANNER]])
  observed = new Set()
  spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const k = [...rects.keys()].find((c) => this.classList.contains(c))
    const r = k ? rects.get(k)! : { left: 0, top: 0, right: 0, bottom: 0 }
    return { ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r } as DOMRect
  }) as unknown as typeof spy
  Object.defineProperty(window, 'innerWidth', { value: VIEW.w, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: VIEW.h, configurable: true })
  globalThis.ResizeObserver = class {
    observe(el: Element) { observed.add(el) }
    unobserve() {}
    disconnect() { observed.clear() }
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  spy.mockRestore()
  Object.defineProperty(window, 'innerWidth', { value: was[0], configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: was[1], configurable: true })
  globalThis.ResizeObserver = was[2]
})

function mount(surfaces: ReactNode = null, over: Partial<SelfUpdate> = {}) {
  const at = (o: Partial<SelfUpdate>) => (
    <div className="app">
      {surfaces}
      <UpdateBanner update={upd(o)} />
    </div>
  )
  const { container, rerender } = render(at(over))
  return { app: container.querySelector('.app')!, banner: () => container.querySelector<HTMLElement>('.update-banner')!, show: (o: Partial<SelfUpdate>) => rerender(at(o)) }
}
const inset = (el: HTMLElement) => el.style.getPropertyValue('--update-inset')

describe('the update banner keeps off every transmit control', () => {
  it('stands in its corner where nothing is in the way', () => {
    const { banner } = mount()
    expect(inset(banner())).toBe('12px')
    expect(banner().hasAttribute('data-no-room')).toBe(false)
  })

  it('stands above the TX dock, its own margin clear of it', () => {
    rects.set('cockpit-txdock', DOCK)
    const { banner } = mount(<div className="cockpit-txdock" />)
    expect(inset(banner())).toBe(`${768 - (700 - 12)}px`)
  })

  it('keeps off a stop control by its marker alone, whatever row it stands in', () => {
    rects.set('some-new-stop', { left: 1200, top: 720, right: 1300, bottom: 744 })
    const { banner } = mount(<button className="some-new-stop" data-stop-control="esc-stop" />)
    expect(inset(banner())).toBe(`${768 - (720 - 12)}px`)
  })

  it('takes the lowest stretch that holds it whole, not a shorter one below', () => {
    rects.set('cockpit-txdock', DOCK)
    rects.set('cockpit-txstrip', { left: 0, top: 600, right: 1366, bottom: 640 })
    // 640 to 700 less the margins is 36 px, and the banner is 46: it goes above the strip.
    const { banner } = mount([<div key="d" className="cockpit-txdock" />, <div key="s" className="cockpit-txstrip" />])
    expect(inset(banner())).toBe(`${768 - (600 - 12)}px`)
  })

  it('with no room anywhere it is not drawn, and it is drawn again when there is', async () => {
    rects.set('cockpit-txdock', { left: 0, top: 40, right: 1366, bottom: 768 })
    const { app, banner } = mount(<div className="cockpit-txdock" />)
    expect(banner().hasAttribute('data-no-room')).toBe(true)
    expect(css(banner(), 'visibility')).toBe('hidden')
    rects.set('cockpit-txdock', DOCK)
    act(() => void app.prepend(document.createElement('p')))
    await waitFor(() => expect(banner().hasAttribute('data-no-room')).toBe(false))
    expect(css(banner(), 'visibility')).not.toBe('hidden')
    expect(inset(banner())).toBe('80px')
  })

  it('a dock mounted after it (a screen’s first visit) is kept clear of, and watched for size', async () => {
    const { app, banner } = mount()
    expect(inset(banner())).toBe('12px')
    rects.set('cockpit-txdock', DOCK)
    const dock = document.createElement('div')
    dock.className = 'cockpit-txdock'
    act(() => void app.append(dock))
    await waitFor(() => expect(inset(banner())).toBe('80px'))
    expect(observed.has(dock) && observed.has(banner())).toBe(true)
  })

  it('is placed when it first shows, not only when it mounts, and on a window resize', () => {
    rects.set('cockpit-txdock', DOCK)
    const { banner, show } = mount(<div className="cockpit-txdock" />, { phase: 'downloading' })
    expect(banner()).toBeNull()
    show({ phase: 'ready' })
    expect(inset(banner())).toBe('80px')
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true })
    act(() => void window.dispatchEvent(new Event('resize')))
    // The dock now ends 132 px above the window's foot, so the corner under it is free.
    expect(inset(banner())).toBe('12px')
  })

  it('counts a control everywhere its scroller can bring it, so no scroll puts one under the banner', () => {
    rects.set('scroller', { left: 0, top: 100, right: 1366, bottom: 768 })
    rects.set('cockpit-txstrip', { left: 0, top: 200, right: 1366, bottom: 240 })
    const size = (el: Element, h: number, max: number, top: number) => {
      for (const [k, v] of Object.entries({ clientHeight: h, scrollHeight: h + max, offsetHeight: h, scrollTop: top })) Object.defineProperty(el, k, { value: v, configurable: true })
    }
    const { app, banner } = mount(
      <div className="scroller" style={{ overflowY: 'auto' }}>
        <div className="cockpit-txstrip" />
      </div>,
    )
    size(app.querySelector('.scroller')!, 668, 600, 600)
    act(() => void window.dispatchEvent(new Event('resize')))
    // Scrolled back up, the strip comes down as far as the scroller's foot, so the free corner under it is not taken.
    expect(inset(banner())).toBe(`${768 - (200 - 12)}px`)
  })

  it('at a zoom the inset is in the banner’s own px', () => {
    rects.set('cockpit-txdock', DOCK)
    const { banner } = mount(<div className="cockpit-txdock" />)
    Object.defineProperty(banner(), 'offsetWidth', { value: 250, configurable: true }) // drawn 500 px wide: 200 %
    act(() => void window.dispatchEvent(new Event('resize')))
    expect(inset(banner())).toBe('40px')
  })

  it('its own writes do not set it measuring again', async () => {
    rects.set('cockpit-txdock', DOCK)
    mount(<div className="cockpit-txdock" />)
    await new Promise((r) => setTimeout(r, 60))
    const before = spy.mock.calls.length
    await new Promise((r) => setTimeout(r, 120))
    expect(spy.mock.calls.length).toBe(before)
  })

  it('the stylesheet reads the measured inset, and the corner where none is measured', () => {
    const { banner } = mount()
    expect(atToken('--update-inset', '123px', () => css(banner(), 'bottom'))).toBe('123px')
    banner().style.removeProperty('--update-inset')
    expect(css(banner(), 'bottom')).toBe(resolveVal('var(--space-3)'))
  })
})
