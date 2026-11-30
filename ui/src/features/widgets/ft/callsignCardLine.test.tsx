// @vitest-environment jsdom
//
// FT'S ONE-LINE CALLSIGN CARD HOLDS ITS PLACE WITH NOBODY PICKED. At the 1366-class width the board puts the card,
// one line, over the Call Roster (ftBoards `withExtras`, `CARD_LINE_KEY`). Drawn only once a station was picked, it
// came in as a row's first click selected it and pushed the roster down 34 px under the pointer, so the second click
// of a double-click landed on another row (the desktop probe rosterdbl measures the grid's place in the window). The
// line is drawn, empty, before anyone is picked; the whole card (every other width) still draws nothing until then.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { CallsignCardWidget, CARD_LINE_KEY } from './FtWidgets'
import { ftSlicesFrom, publishFtSlices } from '../../selfFed/ft'
import { APP_SNAPSHOT } from '../../../appCockpits.testkit'
import type { AppSnapshot } from '../../../types'

const SNAP = { ...APP_SNAPSHOT, qso: null } as unknown as AppSnapshot
const WF = { markerWidthHz: 50, theme: 'dark' }

afterEach(() => {
  cleanup()
  act(() => publishFtSlices(undefined))
})

describe('the one-line callsign card with no station picked', () => {
  it('draws the line, empty and hidden from a screen reader, so a pick does not move what stands under it', () => {
    act(() => publishFtSlices(ftSlicesFrom(SNAP, 'FT8', { needByCall: new Map() }, WF, false)))
    const { container } = render(<CallsignCardWidget instance={`ft.${CARD_LINE_KEY}`} />)
    const line = container.querySelector('.recall-card.recall-line')
    expect(line, 'the one-line card is not drawn with nobody picked').not.toBeNull()
    expect(line!.getAttribute('aria-hidden')).toBe('true')
    expect(line!.querySelector('.recall-head')).not.toBeNull()
    expect(line!.textContent).toBe('')
  })

  it('the whole card still draws nothing until a station is picked', () => {
    act(() => publishFtSlices(ftSlicesFrom(SNAP, 'FT8', { needByCall: new Map() }, WF, false)))
    const { container } = render(<CallsignCardWidget instance="ft.recall" />)
    expect(container.innerHTML).toBe('')
  })
})
