// @vitest-environment jsdom
//
// THE CALLSIGN CARD ON A PHONE OR CW BOARD FOLLOWS THE LOG FORM (#598). The card came to every board in the 1.26 betas,
// but its station came only from the widgets' selection or FT's QSO, so on Phone and CW it never had one and never
// filled. In their frames the card now follows the call in the log form once it has stood there (LogEntry
// `onEntryCall`, the call the cockpit's Stats pane follows), and shows that station as FT's card does; cleared, it is
// empty again. The log form is a stub that reports its call as LogEntry does: what is under test is the frame's
// wiring, from the form's report to the card on the board.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { panelsWith, settle, snap } from './stop-line.testkit'
import { __resetBoardHostForTests, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { addWidget } from '../features/boards/boardEdit'
import { copyOf, replaceBoard } from '../features/boards/boardLibrary'
import { __resetDurableForTest } from '../features/durableStore'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { PhoneCockpit } from './PhoneCockpit'
import { CwCockpit } from './CwCockpit'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) => ({
  ...(await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
  // The card asks the callbook for its station; a station with no callbook answers nothing.
  qrzLookup: vi.fn(async () => null),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))
// The log form: one call box that reports its call as LogEntry does once a call has stood (`onEntryCall`).
vi.mock('./LogEntry', () => ({
  LogEntry: ({ onEntryCall }: { onEntryCall?: (c: string) => void }) => (
    <input data-testid="log-call" aria-label="Call" onChange={(e) => onEntryCall?.(e.target.value.trim().toUpperCase())} />
  ),
}))

beforeEach(() => {
  localStorage.clear()
  __resetDurableForTest()
  __resetBoardHostForTests()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

/** "Mine": the screen's factory board with the callsign card added, shown on the screen. */
function boardWithCard(view: 'phone' | 'cw') {
  changeBoardLibrary((l) => {
    const made = copyOf(l, view, factoryBoards(view)[0], 'Mine', factoryBoards(view))
    if (!made.ok) throw new Error(made.reason)
    const added = addWidget(made.board, 'recall', { catalog: WIDGET_CATALOG, home: view })
    if (!added.ok) throw new Error(added.reason)
    const saved = replaceBoard(made.library, view, added.board)
    if (!saved.ok) throw new Error(saved.reason)
    return saved.library
  })
  showBoard(view, 'mine')
}

const card = () => document.querySelector<HTMLElement>('.board-widget[data-widget="recall"]')

describe('the callsign card on a Phone or CW board follows the call in the log form', () => {
  for (const view of ['phone', 'cw'] as const) {
    it(`${view}: with no call it says how to fill it; a call typed fills it with that station; cleared, it says so again`, async () => {
      boardWithCard(view)
      const props = { snap, theme: 'dark' as const, onWorkSpot: () => {}, spots: [], panels: panelsWith<string>([]) as never, framed: true }
      render(view === 'phone' ? <PhoneCockpit {...props} /> : <CwCockpit {...props} />)
      await settle()
      expect(card(), `${view}: the card is not on the board`).not.toBeNull()
      expect(card()!.textContent, 'the card does not say how to fill it').toContain('Nobody here yet. Type a call in the log entry')
      const call = document.querySelector<HTMLInputElement>('[data-testid="log-call"]')!
      await act(async () => void fireEvent.change(call, { target: { value: 'k1abc' } }))
      await settle()
      expect(card()!.textContent, `${view}: the card did not take the log form's call`).toContain('K1ABC')
      await act(async () => void fireEvent.change(call, { target: { value: '' } }))
      await settle()
      expect(card()!.textContent, `${view}: the card kept a call the log form no longer has`).not.toContain('K1ABC')
      expect(card()!.querySelector('.recall-idle')).not.toBeNull()
    })
  }
})
