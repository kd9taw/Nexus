// @vitest-environment jsdom
//
// THE ACTIVITY OFFER'S LINE (components/BoardOffer): "Contest started · Use “Run”? [Switch] [Not now]", once, in the
// screen's second row. It never takes the keyboard, never shows on the air, and its Switch is a board switch under the
// board's own locks, with one exception the operator ruled: at a contest's start it is the one switch allowed while
// the contest's lock holds.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardOffer } from './BoardOffer'
import { resetBoards } from './ownBoard.testkit'
import { NO_ACTIVITY, __resetActivityOfferForTests, tellActivities, type ActivitiesNow } from '../features/boards/activityOffer'
import { copyOf, setBoardTags } from '../features/boards/boardLibrary'
import { loadBoardPlaces } from '../features/boards/boardStore'
import { changeBoardLibrary } from '../features/widgets/boardHost'
import { __resetPlaceLocksForTests, __setPlaceLockForTests, setRadioOnAir, usePlaceLock, type BoardLock } from '../features/widgets/boardLocks'
import { factoryBoards } from '../features/widgets/factoryBoards'

const tell = (over: Partial<ActivitiesNow>) => act(() => tellActivities({ ...NO_ACTIVITY, ...over }))
/** A board of the operator's own for FT, tagged. */
function tagged(name: string, tags: string[]): string {
  let id = ''
  act(
    () =>
      void changeBoardLibrary((l) => {
        const made = copyOf(l, 'ft', factoryBoards('ft')[0], name, factoryBoards('ft'))
        if (!made.ok) throw new Error(made.reason)
        id = made.board.id
        const out = setBoardTags(made.library, 'ft', id, tags)
        if (!out.ok) throw new Error(out.reason)
        return out.library
      }),
  )
  return id
}
/** The FT screen's row, with the screen's own lock as its cockpit writes it. */
function Row({ lock = null }: { lock?: BoardLock }) {
  usePlaceLock('ft', lock)
  return (
    <div>
      <button type="button">elsewhere</button>
      <BoardOffer view="operate" />
    </div>
  )
}
const shownAtFt = () => loadBoardPlaces().places.ft

beforeEach(() => {
  resetBoards()
  __resetActivityOfferForTests()
  __resetPlaceLocksForTests()
})
afterEach(cleanup)

describe('the activity offer’s line', () => {
  it('says which activity started and which board, with Switch and Not now; before a start, and with no tagged board, there is no line', () => {
    const { container } = render(<Row />)
    tell({})
    tell({ contest: true })
    expect(container.querySelector('.shell-offer'), 'no board is tagged').toBeNull()
    tell({})
    const id = tagged('Run', ['contest'])
    expect(container.querySelector('.shell-offer'), 'nothing has started').toBeNull()
    tell({ contest: true })
    const line = container.querySelector('.shell-offer')!
    expect(line.textContent).toContain('Contest started')
    expect(line.textContent).toContain('Use “Run”?')
    expect([...line.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Switch', 'Not now'])
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Switch' })))
    expect(shownAtFt()).toBe(id)
    expect(container.querySelector('.shell-offer'), 'answered: the line is gone').toBeNull()
    // The contest goes on: nothing more is offered.
    tell({ contest: true })
    expect(container.querySelector('.shell-offer')).toBeNull()
  })

  it('Not now switches nothing and the line does not come back for that start; the activity ending takes an unanswered line away', () => {
    const { container } = render(<Row />)
    tagged('Birds', ['satpass'])
    tell({})
    tell({ satpass: true })
    expect(container.querySelector('.shell-offer')!.textContent).toContain('Satellite pass armed')
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Not now' })))
    expect([shownAtFt(), container.querySelector('.shell-offer')]).toEqual([undefined, null])
    tell({ satpass: true })
    expect(container.querySelector('.shell-offer')).toBeNull()
    // A new pass, armed after this one ended, is a new start; it ends unanswered and the line goes.
    tell({})
    tell({ satpass: true })
    expect(container.querySelector('.shell-offer')).not.toBeNull()
    tell({})
    expect(container.querySelector('.shell-offer')).toBeNull()
  })

  it('never takes the keyboard: the focus stays where it was when the line appears, and nothing in it asks for focus', () => {
    const { container } = render(<Row />)
    tagged('Run', ['activation'])
    const elsewhere = screen.getByRole('button', { name: 'elsewhere' })
    elsewhere.focus()
    tell({})
    tell({ activation: true })
    expect(container.querySelector('.shell-offer')).not.toBeNull()
    expect(document.activeElement).toBe(elsewhere)
    expect(container.querySelector('.shell-offer [autofocus]')).toBeNull()
  })

  it('never shows on the air: it waits, and stands once the transmission has ended', () => {
    const { container } = render(<Row />)
    const id = tagged('Run', ['contest'])
    tell({})
    act(() => setRadioOnAir(true))
    tell({ contest: true })
    expect(container.querySelector('.shell-offer'), 'on the air').toBeNull()
    act(() => setRadioOnAir(false))
    expect(container.querySelector('.shell-offer'), 'off the air again').not.toBeNull()
    // A transmission that begins with the line up takes it down; a press that lands as it begins switches nothing.
    const sw = screen.getByRole('button', { name: 'Switch' })
    act(() => setRadioOnAir(true))
    expect(container.querySelector('.shell-offer')).toBeNull()
    act(() => void fireEvent.click(sw))
    expect(shownAtFt()).toBeUndefined()
    act(() => setRadioOnAir(false))
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Switch' })))
    expect(shownAtFt()).toBe(id)
  })

  it('under the contest’s lock: the contest’s own offer is the one switch allowed; any other activity’s Switch is off', () => {
    const { container } = render(<Row lock="contest" />)
    const run = tagged('Run', ['contest'])
    tagged('Birds', ['satpass'])
    tell({})
    tell({ satpass: true })
    const other = screen.getByRole('button', { name: 'Switch' })
    expect(other.getAttribute('aria-disabled')).toBe('true')
    act(() => void fireEvent.click(other))
    expect(shownAtFt(), 'a pass’s offer does not switch boards in a contest').toBeUndefined()
    expect(container.querySelector('.shell-offer'), 'and it is still there to answer').not.toBeNull()
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Not now' })))
    tell({ satpass: true, contest: true })
    expect(container.querySelector('.shell-offer')!.textContent).toContain('Contest started')
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Switch' })))
    expect(shownAtFt()).toBe(run)
  })

  // THE LOCK IS READ WHEN SWITCH IS PRESSED, not when the line was drawn. Each case below presses the button the line
  // drew BEFORE the lock arrived, in the same turn the lock arrives, so the line has not been redrawn yet.
  it('a transmission that begins after the line was drawn and before the press lands: Switch switches nothing', () => {
    render(<Row />)
    tagged('Run', ['contest'])
    tell({})
    tell({ contest: true })
    const sw = screen.getByRole('button', { name: 'Switch' })
    act(() => {
      setRadioOnAir(true)
      expect(sw.isConnected, 'the case is vacuous: the line was redrawn before the press').toBe(true)
      fireEvent.click(sw)
    })
    expect(shownAtFt(), 'the board was switched on the air').toBeUndefined()
  })

  it('a contest’s lock that arrives after another activity’s line was drawn and before the press lands: its Switch switches nothing', () => {
    render(<Row />)
    tagged('Birds', ['satpass'])
    tell({})
    tell({ satpass: true })
    const sw = screen.getByRole('button', { name: 'Switch' })
    expect(sw.getAttribute('aria-disabled'), 'control: drawn with no lock, the button is live').toBeNull()
    act(() => {
      __setPlaceLockForTests('ft', 'contest')
      expect(sw.isConnected, 'the case is vacuous: the line was redrawn before the press').toBe(true)
      fireEvent.click(sw)
    })
    expect(shownAtFt(), 'a pass’s offer switched boards under the contest’s lock').toBeUndefined()
  })

  it('does not appear while the keyboard is in the section tabs it stands over; it stands once the keyboard has left them', () => {
    const { container } = render(
      <div>
        <button type="button">elsewhere</button>
        <nav className="shell-sections">
          <button type="button" className="shell-section">
            a tab
          </button>
          <BoardOffer view="operate" />
        </nav>
      </div>,
    )
    tagged('Run', ['contest'])
    const tab = screen.getByRole('button', { name: 'a tab' })
    act(() => tab.focus())
    tell({})
    tell({ contest: true })
    expect(container.querySelector('.shell-offer'), 'the line took the tabs from under the keyboard').toBeNull()
    expect(document.activeElement).toBe(tab)
    act(() => screen.getByRole('button', { name: 'elsewhere' }).focus())
    expect(container.querySelector('.shell-offer'), 'the keyboard has left the tabs').not.toBeNull()
  })

  it('on the board that already carries the tag there is nothing to offer; and only on the screen whose boards carry it', () => {
    const { container, unmount } = render(<Row />)
    const id = tagged('Run', ['contest'])
    act(() => void changeBoardLibrary((l) => l))
    tell({})
    tell({ contest: true })
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Switch' })))
    expect(shownAtFt()).toBe(id)
    tell({})
    tell({ contest: true })
    expect(container.querySelector('.shell-offer'), 'already on Run').toBeNull()
    unmount()
    // Another screen's row (CW has no board tagged): no line there.
    __resetActivityOfferForTests()
    const cw = render(<BoardOffer view="cw" />)
    tell({})
    tell({ contest: true })
    expect(cw.container.querySelector('.shell-offer')).toBeNull()
  })
})
