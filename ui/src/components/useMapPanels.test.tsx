// @vitest-environment jsdom
//
// THE PANELS OVER A MAP, AS BOXES IN THE MAP'S OWN PX (useMapPanels): which of the map's children count, and that the UI
// zoom, which scales a client rect and not the space the map is drawn in, is taken out. jsdom lays nothing out, so each
// element is given its rect here.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { useMapPanels } from './useMapPanels'
import type { Box } from '../features/ownStationTag'

let boxes: Box[] = []
const SIZE = { w: 900, h: 600 }
function Host() {
  const wrap = useRef<HTMLDivElement>(null)
  boxes = useMapPanels(wrap, true, SIZE)
  return (
    <div ref={wrap} data-rect="100,50,900,600">
      <canvas data-rect="100,50,900,600" />
      <div className="street-map" data-rect="100,50,900,600" />
      <div className="map-hover" data-rect="300,100,80,40" />
      <div className="map-layers" data-rect="110,60,200,300" />
      <div className="empty" data-rect="0,0,0,0" />
    </div>
  )
}

/** The UI zoom: what it multiplies every client rect by. */
let zoom = 1
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [x, y, w, h] = (this.getAttribute('data-rect') ?? '0,0,0,0').split(',').map((v) => Number(v) * zoom)
    return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y } as DOMRect
  })
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    constructor(private back: () => void) {}
    observe() {
      this.back()
    }
    unobserve() {}
    disconnect() {}
  }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

for (const z of [1, 1.25, 0.8])
  it(`the same boxes at a UI zoom of ${z}: the panel alone, not the canvas, the hover card or a child as large as the map`, async () => {
    zoom = z
    await act(async () => void render(<Host />))
    expect(boxes).toHaveLength(1)
    const [b] = boxes
    for (const [k, v] of Object.entries({ x0: 10, y0: 10, x1: 210, y1: 310 })) expect(b[k as keyof Box]).toBeCloseTo(v)
  })
