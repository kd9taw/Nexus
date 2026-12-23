// @vitest-environment jsdom
//
// FT'S CALLSIGN CARD KEEPS ITS PLACE WITH NOBODY PICKED, whole and as one line. It comes and goes with no click (a CQ
// takes a caller, a contact ends), and while it drew nothing until a station was picked, the list under it jumped by
// its height each time: a double-click begun just after worked the station that had slid under the pointer, and on the
// list's top row the double-click's own first click moved the row away. So with nobody picked the same box is drawn,
// saying what fills it, with the ✕ that hides it, and it never tells its board it is empty (which would close its
// column up). jsdom lays nothing out: that no row moves is the desktop probe's (ui/probe/cardplace-probe.mjs).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CallsignCardWidget, CARD_LINE_KEY } from './FtWidgets'
import { FtFrameProvider } from './ftFrame'
import { BoardItemEmptyContext } from '../../boards/boardItemEmpty'
import { selectStation } from '../selectionBus'
import { ftSlicesFrom, publishFtSlices } from '../../selfFed/ft'
import { APP_SNAPSHOT } from '../../../appCockpits.testkit'
import type { AppSnapshot } from '../../../types'

const SNAP = { ...APP_SNAPSHOT, qso: null } as unknown as AppSnapshot
const WF = { markerWidthHz: 50, theme: 'dark' }
const HINT = 'Nobody picked. Click a station or a decode to see who it is.'

afterEach(() => {
  cleanup()
  act(() => {
    selectStation(null)
    publishFtSlices(undefined)
  })
})

/** The card on a board, its ✕ and what it tells the board. */
function mount(instance: string) {
  const report = vi.fn()
  const onRemove = vi.fn()
  act(() => publishFtSlices(ftSlicesFrom(SNAP, 'FT8', { needByCall: new Map() }, WF, false)))
  const { container } = render(
    <FtFrameProvider actions={{ onCall: () => {}, paneClose: () => ({ onRemove }) }}>
      <BoardItemEmptyContext.Provider value={report}>
        <CallsignCardWidget instance={instance} />
      </BoardItemEmptyContext.Provider>
    </FtFrameProvider>,
  )
  return { card: () => container.querySelector('.recall-card'), report, onRemove }
}

describe.each([
  ['the one-line card', `ft.${CARD_LINE_KEY}`, 'recall-line'],
  ['the whole card', 'ft.recall', 'cockpit-recall-hold'],
])('%s with nobody picked', (_name, instance, held) => {
  it('is drawn in its own box, says what fills it, and has its ✕', () => {
    const { card, onRemove } = mount(instance)
    expect(card(), 'the card is not drawn with nobody picked').not.toBeNull()
    expect(card()!.classList.contains(held)).toBe(true)
    expect(card()!.getAttribute('aria-hidden')).toBeNull()
    expect(card()!.textContent).toContain('Callsign card')
    expect(card()!.textContent).toContain(HINT)
    fireEvent.click(screen.getByRole('button', { name: 'Hide Callsign card' }))
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('stays the same box with a station and after it, and never tells its board it is empty', async () => {
    const { card, report } = mount(instance)
    await act(async () => selectStation('K1ABC'))
    expect(card()!.textContent).toContain('K1ABC')
    expect(card()!.textContent).not.toContain(HINT)
    expect(card()!.classList.contains(held), 'with a station the card is another box').toBe(true)
    await act(async () => selectStation(null))
    expect(card()!.textContent).toContain(HINT)
    expect(report).not.toHaveBeenCalledWith(true)
  })

  it.each(['<...>', 'K1'])('a call it has no card for (%s) leaves it in its place', async (call) => {
    const { card } = mount(instance)
    await act(async () => selectStation(call))
    expect(card()?.textContent).toContain(HINT)
  })
})
