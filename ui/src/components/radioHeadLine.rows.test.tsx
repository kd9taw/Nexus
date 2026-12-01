// @vitest-environment jsdom
//
// THE ONE-LINE RADIO HEAD'S ROWS (components/radioScreen `RadioHeadLine`): one row from md, two below, by the frame's
// width class alone (`radioLineRows`, FT's radio line's own rule), so its height never moves by state. On two rows
// the band menu, the mode and the dial lead; the meter, CW's speed and ⋯ Radio follow, so ⋯ Radio and the speed's
// − and + are never what a narrow head cuts. Every control is drawn once, on either form.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { RadioHeadLine } from './radioScreen'
import { radioLineRows } from '../features/widgets/ft/RadioLine'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import { BOARD_TIERS, type BoardTier } from '../features/boards/boardGrid'
import { FrameSheetsProvider, useFrameSheetsState } from '../features/boards/frameSheets'

afterEach(cleanup)

function Head({ tier }: { tier: BoardTier }) {
  const ref = useRef<HTMLElement>(null)
  const sheets = useFrameSheetsState(ref)
  return (
    <FrameInfoProvider value={{ tier, width: 1000, widgets: new Set(['radioHeadLine']), fold: false }}>
      <FrameSheetsProvider value={sheets}>
        <main ref={ref}>
          <RadioHeadLine
            band={<button type="button">20m</button>}
            mode={<button type="button">CW</button>}
            dial={<span className="readout-val">14.030.00</span>}
            meter={<span>S9</span>}
            extra={
              <span className="radio-head-speed">
                <button type="button">−</button>
                <button type="button">+</button>
              </span>
            }
            drawer={[]}
          />
          <div className="board-canvas" />
        </main>
      </FrameSheetsProvider>
    </FrameInfoProvider>
  )
}

const head = () => document.querySelector<HTMLElement>('.radio-head')!
const names = (el: Element) => [...el.querySelectorAll('button, .readout-val')].map((b) => b.textContent?.replace(/^⋯/, '⋯ ').trim().split(' ')[0])

describe('the head’s rows by the frame’s width class alone', () => {
  it('two below md, one from md, each control once', () => {
    for (const tier of BOARD_TIERS) {
      render(<Head tier={tier} />)
      const rows = radioLineRows(tier)
      expect(head().getAttribute('data-rows'), tier).toBe(String(rows))
      const lines = head().querySelectorAll(':scope > .radio-head-row')
      expect(lines.length, tier).toBe(rows === 1 ? 0 : 2)
      expect(names(head()), tier).toEqual(['20m', 'CW', '14.030.00', '−', '+', '⋯'])
      if (rows === 2) {
        expect(names(lines[0]), tier).toEqual(['20m', 'CW', '14.030.00'])
        expect(names(lines[1]), tier).toEqual(['−', '+', '⋯'])
        expect(lines[1].querySelector('.radio-head-meter')).not.toBeNull()
      }
      cleanup()
    }
  })
})
