// @vitest-environment jsdom
//
// THE TRANSMIT STRIP IN A BOARD FRAME (Phone, CW): what it adds there and nowhere else.
//   · `--cockpit-txstrip-foot-h` on the frame: what can stand parked at the frame's foot (the strip itself, and the dock
//     or its keep row), which the frame's scroll padding reads so a focus lands clear of it. Written on a board frame,
//     never on a cockpit shell, whose documents stay as they were; and taken away again when the strip goes.
//   · `extras`, the screen's own transmit-path settings (Phone's VOX and Split): drawn after the TX state and before the
//     meters, never between TX On/Off, Tune, ATU and Stop TX, and absent where the screen passes none.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { CockpitTxStrip } from './CockpitTxStrip'
import type { AppSnapshot } from '../types'

vi.mock('../api', () => ({ setFrequency: vi.fn(() => Promise.resolve(null)), haltTx: vi.fn() }))
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn() }))

afterEach(cleanup)

const radio = {
  dialMhz: 14.2, catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true, atu: false, holdTxFreq: false,
} as unknown as AppSnapshot['radio']

function host(cls: string, extras?: React.ReactNode) {
  return render(
    <main className={cls} data-testid="host">
      <CockpitTxStrip radio={radio} onTune={() => {}} onStopTx={() => {}} extras={extras} meters={<span data-testid="meters" />} />
      <div className="cockpit-txdock">
        <div className="cockpit-txdock-keep">PTT</div>
      </div>
    </main>,
  )
}

describe('the strip’s foot, for a board frame’s scroll padding', () => {
  it('is written on a board frame', () => {
    const { getByTestId } = host('board-frame')
    expect(getByTestId('host').style.getPropertyValue('--cockpit-txstrip-foot-h')).toMatch(/^\d+px$/)
  })

  it('is never written on a cockpit shell (CONTROL: the same strip, the shell’s class)', () => {
    const { getByTestId } = host('layout single phone-cockpit')
    expect(getByTestId('host').style.getPropertyValue('--cockpit-txstrip-foot-h')).toBe('')
    expect(getByTestId('host').style.getPropertyValue('--cockpit-txstrip-h'), 'the shell still gets its own top padding').not.toBe('')
  })

  // The strip stands at one edge at a time, and the top padding counts it already. On a short frame (Phone at 514×342:
  // 188 px) counting it at the foot too left the browser's reveal 5 px, and a keyer slot brought into view stood under
  // the strip parked at the top, its ● under the strip's Split toggle.
  it('counts the strip at the foot only where the frame still has a strip’s height of room left (CONTROL: a tall frame)', () => {
    const style = document.createElement('style')
    style.textContent = '.cockpit-txstrip { position: sticky } main { padding: 6px 8px }'
    document.head.appendChild(style)
    let frameH = 768
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const h = this.tagName === 'MAIN' ? frameH : this.classList.contains('cockpit-txstrip') ? 65 : 0
      return { x: 0, y: 0, left: 0, top: 0, right: 500, bottom: h, width: 500, height: h, toJSON: () => ({}) } as DOMRect
    })
    try {
      const foot = (main: HTMLElement) => parseFloat(main.style.getPropertyValue('--cockpit-txstrip-foot-h'))
      const tall = host('board-frame')
      const tallFoot = foot(tall.getByTestId('host'))
      tall.unmount()
      frameH = 188
      const short = host('board-frame')
      const main = short.getByTestId('host')
      const top = parseFloat(main.style.getPropertyValue('--cockpit-txstrip-h'))
      expect(tallFoot - foot(main), 'the control: a tall frame counts the strip at the foot, a short one does not').toBe(65)
      expect(frameH - top - foot(main), 'the room the two paddings leave on the short frame').toBeGreaterThanOrEqual(65)
    } finally {
      rect.mockRestore()
      style.remove()
    }
  })

  it('goes with the strip', () => {
    const { getByTestId, unmount } = host('board-frame')
    const main = getByTestId('host')
    unmount()
    expect(main.style.getPropertyValue('--cockpit-txstrip-foot-h')).toBe('')
  })
})

describe('the screen’s own transmit-path settings (`extras`)', () => {
  it('stand after the TX state and before the meters, never inside the TX cluster', () => {
    const { container, getByTestId } = host('board-frame', <button type="button" data-testid="vox">VOX</button>)
    const strip = container.querySelector('.cockpit-txstrip')!
    const extras = strip.querySelector(':scope > .cockpit-txstrip-extras')!
    expect(extras.contains(getByTestId('vox'))).toBe(true)
    expect(strip.querySelector('.op-controls')!.contains(getByTestId('vox')), 'inside the TX cluster').toBe(false)
    const kids = [...strip.children]
    expect(kids.indexOf(extras)).toBeGreaterThan(kids.indexOf(strip.querySelector('.cq-statecap')!))
    expect(kids.indexOf(extras)).toBeLessThan(kids.indexOf(strip.querySelector('.cockpit-txstrip-meters')!))
  })

  it('are not drawn where the screen passes none', () => {
    const { container } = host('board-frame')
    expect(container.querySelector('.cockpit-txstrip-extras')).toBeNull()
  })
})
