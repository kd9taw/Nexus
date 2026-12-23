// @vitest-environment jsdom
//
// WHAT PHONE'S STRIP LINE SHOWS, on widths this test hands each thing on it (jsdom lays nothing out): the lowest level that fits,
// taken again whenever what the line holds changes and never for a reading. What a real line does is Chrome's to say
// (scripts/browser-probe --desktop stripalarm).
import { useLayoutEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { CockpitTxStrip, STRIP_GIVES } from './CockpitTxStrip'
import type { RadioStatus } from '../types'

const RADIO = { dialMhz: 14.285, catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true } as unknown as RadioStatus

/** Each thing's width, and the name of the level that takes it off the line. */
const WIDTH: Record<string, number> = { vox: 30, freq: 110, mode: 60, split: 100, xit: 100, power: 200, swr: 80, po: 90, temp: 80 }
let room = 0
const taken = (e: Element) => {
  const gone = [...(e.closest('.cockpit-txstrip-share')?.classList ?? [])].filter((c) => c.startsWith('txfit-no-')).map((c) => c.slice(9))
  return gone.includes(e.getAttribute('data-w')!)
}
const width = (e: Element): number => {
  if (e.classList.contains('cockpit-txstrip-share')) return room
  if (e.hasAttribute('data-w')) return taken(e) ? 0 : WIDTH[e.getAttribute('data-w')!]
  return [...e.children].reduce((n, c) => n + width(c), 0)
}
const left = (e: Element): number => {
  const p = e.parentElement
  if (!p || e.classList.contains('cockpit-txstrip-share')) return 0
  let x = left(p)
  for (const c of p.children) { if (c === e) break; x += width(c) }
  return x
}
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const w = width(this), l = left(this)
    return { width: w, height: 20, left: l, right: l + w, top: 0, bottom: 20, x: l, y: 0, toJSON: () => ({}) }
  })
  for (const p of ['offsetWidth', 'clientWidth']) Object.defineProperty(HTMLElement.prototype, p, { configurable: true, get(this: HTMLElement) { return width(this) } })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  for (const p of ['offsetWidth', 'clientWidth']) Reflect.deleteProperty(HTMLElement.prototype, p)
})

const line = (on: { vox?: boolean; watts?: string; busy?: string } = {}) => {
  const cell = (n: string, words = n) => <span key={n} className="ph-txc-cell" data-w={n}><span className="ph-txc-val">{words}</span></span>
  return (
    <CockpitTxStrip
      radio={RADIO}
      readout={<div>{on.vox && <span className="ph-txc-cell ph-txc-warn" data-w="vox">VOX ON</span>}{['freq', 'mode', 'split', 'xit', 'power'].map((n) => cell(n))}{on.busy && <span className="ph-txc-cell ph-txc-busy">{on.busy}</span>}</div>}
      meters={<div>{['swr', 'po', 'temp'].map((n) => <div key={n} className="ph-txmeter" data-w={n}><span className="ph-txmeter-label">{n}</span><span className="ph-txmeter-value">{on.watts ?? '—'}</span></div>)}</div>}
      alarmUp={false}
    />
  )
}
const level = () => Number(document.querySelector('.cockpit-txstrip-share')!.getAttribute('data-fit'))
const at = (name: (typeof STRIP_GIVES)[number]) => STRIP_GIVES.indexOf(name) + 1

describe('the line gives way by its order', () => {
  it('everything where there is room, and with less the last names on the list stay longest', () => {
    room = 1000
    render(line()); expect(level()).toBe(0); cleanup()
    room = 430
    render(line()); expect(level()).toBe(at('split')); cleanup()
    room = 200
    render(line()); expect(level()).toBe(at('po')); cleanup()
    room = 80
    render(line({ vox: true })); expect(level(), 'SWR alone').toBe(STRIP_GIVES.length)
  })

  it('what left comes back when something else leaves the line, though nothing on it was cut', () => {
    room = 430
    const { rerender } = render(line({ vox: true }))
    expect(level(), 'VOX ON has taken the mode’s room').toBe(at('mode'))
    rerender(line())
    expect(level()).toBe(at('split'))
  })

  it('a reading and the words of a key change nothing', () => {
    room = 380
    const { rerender } = render(line())
    const was = level()
    const seen: string[] = []
    const share = document.querySelector('.cockpit-txstrip-share')!
    const mo = new MutationObserver((l) => seen.push(...l.map(() => share.className)))
    mo.observe(share, { attributes: true, attributeFilter: ['class', 'data-fit'] })
    rerender(line({ watts: '1480 W', busy: 'Mic PTT is held — release it first' }))
    expect(mo.takeRecords(), 'the fit was taken again').toHaveLength(0)
    expect(level()).toBe(was)
  })

  it('a line that was narrower while its first levels were drawn (a scrollbar, as a window is resized) is measured once more', async () => {
    // 330 px at first and 430 from then on: XIT, the split and the power reading leave, and the mode with them only in the first.
    room = 330
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) {
      if (this.getAttribute('data-fit') === String(at('mode'))) room = 430
      return width(this)
    } })
    render(line())
    expect(level(), 'as the narrow line had it').toBe(at('mode'))
    await waitFor(() => expect(level()).toBe(at('split')))
  })

  it('a line that was narrower until the rest of the screen was fitted too is measured once more, before the browser paints', async () => {
    // The bar above takes more steps to its own level than this line, and until it is there a scrollbar takes 100 px of the line.
    const Bar = () => {
      const [step, setStep] = useState(0)
      useLayoutEffect(() => { if (step < 20) setStep(step + 1); else room = 430 }, [step])
      return null
    }
    room = 330
    const frame = vi.spyOn(window, 'requestAnimationFrame')
    render(<>{line()}<Bar /></>)
    await Promise.resolve()
    expect(level()).toBe(at('split'))
    expect(frame, 'a frame was painted at the wrong level').not.toHaveBeenCalled()
  })

  it('where nothing can be measured everything is on the line', () => {
    room = 0
    render(line({ vox: true }))
    expect(level()).toBe(0)
  })
})
