// @vitest-environment jsdom
//
// THE SLOT TIMING ON THE SCREENS WITH NO COCKPIT (the countdown, the clock chip with Repair clock, DT),
// and what it does when the second row's line is full.
//
// The top bar drew the slot timing on every screen it stood over, so the eleven screens whose row
// carries the four transmit buttons keep it, in the row's tools. There the row is fitted (useBarFit):
// when its line cannot hold the timing beside the transmit buttons, the timing folds behind one
// button whose face is the clock chip, and nothing is taken from the operator: the button opens the
// whole of it. jsdom lays nothing out, so the fit level is handed to the row here; that the level
// follows the window, and that the transmit buttons never move for it, is real Chrome's to hold
// (scripts/browser-probe --desktop shell).
import { resetBoards } from '../components/ownBoard.testkit'
import { NO_ACTIVITY, __resetActivityOfferForTests, tellActivities } from '../features/boards/activityOffer'
import { copyOf, setBoardTags } from '../features/boards/boardLibrary'
import { changeBoardLibrary } from '../features/widgets/boardHost'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, render, cleanup, fireEvent, within } from '@testing-library/react'
import { ChromeBars } from './chrome.testkit'
import type { RadioStatus } from '../types'
import type { View } from '../features/registry'
import { EN } from '../i18n'
import { repairClock } from '../api'
import { __resetBoardEditForTests, clearBoardEditHost, enterBoardEdit, setBoardEditHost } from '../components/boardEditSession'
import { factoryBoards } from '../features/widgets/factoryBoards'

vi.mock('../api', () => ({
  appVersion: vi.fn(() => Promise.resolve('0.0.0')),
  repairClock: vi.fn(() => Promise.resolve(true)),
}))
// The row's fit level, as this file sets it; never past the last level the row asks for, as the
// real hook never is.
const fit = vi.hoisted(() => ({ level: 0, asked: [] as number[] }))
vi.mock('./useBarFit', async (actual) => {
  const real = await actual<typeof import('./useBarFit')>()
  return {
    ...real,
    useBarFit: (_bar: unknown, _words: string, max: number = real.FIT_MAX) => {
      // The global bar asks for its six levels; every other caller is the row.
      if (max === real.FIT_MAX) return 0
      fit.asked.push(max)
      return Math.min(fit.level, max)
    },
  }
})

beforeEach(() => {
  fit.level = 0
  fit.asked = []
  document.documentElement.dataset.viewport = 'md'
  vi.mocked(repairClock).mockClear()
})
afterEach(() => {
  cleanup()
  __resetBoardEditForTests()
  __resetActivityOfferForTests()
  resetBoards()
  delete document.documentElement.dataset.viewport
})

const radio = {
  dialMhz: 14.074,
  band: '20m',
  sideband: 'USB',
  rigMode: 'USB',
  rigConfirmed: true,
  nextSlotMs: 7300,
  txEven: true,
  txCycleAuto: true,
  txEnabled: false,
  txAllowed: true,
  transmitting: false,
  tuning: false,
  qsoRecording: false,
  catOk: true,
  timeSyncOk: true,
  clockOffsetMs: 420,
  clockAgeSecs: 60,
  clockServers: 3,
  clockRepairAvailable: true,
} as unknown as RadioStatus

function bars(view: View, over: Record<string, unknown> = {}) {
  const noop = () => {}
  const halt = vi.fn()
  const r = render(
    <ChromeBars
      mycall="KD9TAW"
      mygrid="EN52xa"
      radio={radio}
      link={{ tier: 'FT8', dtSec: 0.7 } as never}
      bandPlan={[]}
      onSetFrequency={noop}
      onSetTxEnabled={noop}
      onSetTune={noop}
      onHaltTx={halt}
      onSetTxEven={noop}
      onSetTxCycleAuto={noop}
      onSetHoldTxFreq={noop}
      tier="FT8"
      onTierChange={noop}
      onOpenGuide={noop}
      field={false}
      onFieldChange={noop}
      view={view}
      {...over}
    />,
  )
  return { ...r, halt, row: r.container.querySelector('.shell-row') as HTMLElement }
}

const NO_COCKPIT: View[] = ['logbook', 'awards', 'stats', 'needed', 'spots', 'dxped', 'fieldDay', 'pota', 'memories', 'program', 'card', 'calendar', 'settings']
const four = (row: HTMLElement) => [...row.querySelectorAll('.op-controls > button')].map((b) => b.textContent)

describe('the slot timing on the screens with no cockpit', () => {
  it.each(NO_COCKPIT)('%s: the countdown, the clock chip with Repair clock, and DT are in the row’s tools, and the four transmit buttons are still the row’s last item', (view) => {
    const { row } = bars(view)
    const tools = row.querySelector('.shell-tools')!
    expect(tools.querySelector(':scope > .slot-clock .slot-count')!.textContent).toBe('7.3s')
    expect(tools.querySelector(':scope > .clock-stack > .timesync')!.textContent).toBe(EN['topbar.clock.corrected.label'].replace('{{offset}}', '+0.42s'))
    expect(within(tools as HTMLElement).getByRole('button', { name: EN['topbar.clock.repair.label'] })).toBeTruthy()
    expect(tools.querySelector(':scope > .dt-readout')!.textContent).toBe('DT +0.7s')
    expect(tools.querySelector(':scope > .dt-readout')!.classList.contains('bad')).toBe(true)
    expect(row.lastElementChild!.classList.contains('op-controls')).toBe(true)
    expect(four(row)).toEqual(['TX Off', 'Tune', 'Stop TX', 'Hold Tx'])
  })

  it('Repair clock there is the same press: one call', () => {
    const { row } = bars('logbook')
    fireEvent.click(within(row).getByRole('button', { name: EN['topbar.clock.repair.label'] }))
    expect(repairClock).toHaveBeenCalledTimes(1)
  })

  it('the row’s timing folds only where it carries the transmit buttons and the timing is drawn: from md up, never on a cockpit or an FT screen (whose one fold is the board control’s)', () => {
    bars('logbook')
    expect(fit.asked[fit.asked.length - 1]).toBe(3)
    cleanup()
    for (const vp of ['xs', 'sm']) {
      document.documentElement.dataset.viewport = vp
      bars('logbook')
      expect(fit.asked[fit.asked.length - 1], vp).toBe(0)
      cleanup()
    }
    document.documentElement.dataset.viewport = 'md'
    // A cockpit's and an FT screen's row has no timing to fold. Where it carries a board control it has one fold of its
    // own, the last: the control's factory segments into its menu, so the row over the transmit strip never wraps.
    // (Satellites carries a board control too, since its board can be edited: the same one fold.)
    for (const [view, levels] of [['operate', 1], ['chat', 1], ['cw', 1], ['sats', 1]] as Array<[View, number]>) {
      bars(view)
      expect(fit.asked[fit.asked.length - 1], view).toBe(levels)
      cleanup()
    }
    // …and that fold is from md only: below it the row takes the lines it needs, as it always has.
    document.documentElement.dataset.viewport = 'sm'
    bars('cw')
    expect(fit.asked[fit.asked.length - 1]).toBe(0)
    cleanup()
  })
})

describe('the slot timing when the row’s line is full', () => {
  it('FT keeps its timing whole when the row’s last fold (the board control’s) is taken: that fold is not the timing’s', () => {
    document.documentElement.dataset.viewport = 'md'
    fit.level = 2
    const { row } = bars('operate', { onOpenSettings: () => {} })
    expect(row.hasAttribute('data-boards-folded')).toBe(true)
    expect(row.dataset.fit).toBe('1')
    expect(row.querySelector('.shell-timing'), 'the timing folded with the board control').toBeNull()
    expect(row.querySelector('.slot-clock, .clock-stack, .timesync, .dt-readout'), 'no timing in the line').not.toBeNull()
  })

  it('level 1 takes only the area’s word from the row: the timing is still in the line', () => {
    fit.level = 1
    const { row } = bars('logbook')
    expect(row.dataset.fit).toBe('1')
    expect(row.querySelector('.shell-tools > .slot-clock')).not.toBeNull()
    expect(row.querySelector('.shell-timing')).toBeNull()
  })

  it.each([2, 3])('level %i: it is behind one button whose face is the clock chip; nothing else in the row changes, and the level is published for the sheet', (level) => {
    const inline = bars('logbook')
    const before = [...inline.row.querySelector('.shell-tools')!.children].map((c) => c.className.split(' ')[0])
    cleanup()
    fit.level = level
    const { row } = bars('logbook')
    expect(row.dataset.fit).toBe(String(level))
    const after = [...row.querySelector('.shell-tools')!.children].map((c) => c.className.split(' ')[0])
    // The three timing cells give their place to the one button; every other tool keeps its place.
    expect(after).toEqual(before.flatMap((c) => (c === 'slot-clock' ? ['shell-timing'] : c === 'clock-stack' || c === 'dt-readout' ? [] : [c])))
    const button = row.querySelector('.shell-timing > button.shell-timing-btn')!
    expect(button.querySelector('.timesync')!.textContent).toBe(EN['topbar.clock.corrected.label'].replace('{{offset}}', '+0.42s'))
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(row.querySelector('[role="dialog"]')).toBeNull()
    expect(row.lastElementChild!.classList.contains('op-controls')).toBe(true)
    expect(four(row)).toEqual(['TX Off', 'Tune', 'Stop TX', 'Hold Tx'])
  })

  it('the button opens the whole of the timing, Repair clock included; Esc closes it and the keyboard is back on the button', () => {
    fit.level = 2
    const { row } = bars('logbook')
    const button = row.querySelector<HTMLButtonElement>('.shell-timing-btn')!
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const panel = within(row).getByRole('dialog', { name: EN['frame.timing.title'] })
    expect(button.getAttribute('aria-controls')).toBe(panel.id)
    expect(panel.querySelector('.slot-clock .slot-count')!.textContent).toBe('7.3s')
    expect(panel.querySelector('.clock-stack > .timesync')).not.toBeNull()
    expect(panel.querySelector('.dt-readout')!.textContent).toBe('DT +0.7s')
    fireEvent.click(within(panel).getByRole('button', { name: EN['topbar.clock.repair.label'] }))
    expect(repairClock).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(row.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('a press outside closes the panel; a press inside it does not', () => {
    fit.level = 3
    const { row } = bars('logbook')
    fireEvent.click(row.querySelector('.shell-timing-btn')!)
    fireEvent.pointerDown(row.querySelector('[role="dialog"] .dt-readout')!)
    expect(row.querySelector('[role="dialog"]')).not.toBeNull()
    fireEvent.pointerDown(row.querySelector('.op-controls')!)
    expect(row.querySelector('[role="dialog"]')).toBeNull()
  })

  it('Stop TX in the row is the same button and the same call with the timing folded and its panel open', () => {
    fit.level = 3
    const { row, halt } = bars('fieldDay')
    fireEvent.click(row.querySelector('.shell-timing-btn')!)
    const stop = row.querySelector<HTMLButtonElement>('.op-controls [data-stop-control="stop-tx"]')!
    expect(stop.disabled).toBe(false)
    fireEvent.click(stop)
    expect(halt).toHaveBeenCalledTimes(1)
  })
})

describe('the activity offer stands over the section tabs’ own box, like the edit bar', () => {
  // FT's row: its transmit buttons are the cockpit's strip's, under the row, so the row's own parts are its children,
  // its tabs and its tools.
  const shape = (row: HTMLElement) => ({
    kids: [...row.children].map((el) => el.className),
    tabs: [...row.querySelectorAll('.shell-sections > .shell-section')].map((b) => `${b.className}|${b.textContent}`),
    tools: row.querySelector('.shell-tools')?.outerHTML ?? null,
    tx: row.querySelector('.op-controls')?.outerHTML ?? null,
  })
  /** A board of FT's own, tagged for a contest, and a contest that then starts. */
  const offered = () => {
    act(
      () =>
        void changeBoardLibrary((l) => {
          const made = copyOf(l, 'ft', factoryBoards('ft')[0], 'Run', factoryBoards('ft'))
          if (!made.ok) throw new Error(made.reason)
          const out = setBoardTags(made.library, 'ft', made.board.id, ['contest'])
          if (!out.ok) throw new Error(out.reason)
          return out.library
        }),
    )
    act(() => tellActivities({ ...NO_ACTIVITY }))
    act(() => tellActivities({ ...NO_ACTIVITY, contest: true }))
  }

  it('the line adds no child to the row and moves nothing: its tools and whatever transmit buttons it holds are untouched, and Not now gives the tabs back', () => {
    const { row } = bars('operate')
    const before = shape(row)
    offered()
    const line = row.querySelector<HTMLElement>('.shell-sections > .shell-offer')!
    expect(line, 'the line is not inside the sections’ box').not.toBeNull()
    expect(shape(row)).toEqual(before)
    expect(document.activeElement === document.body || !line.contains(document.activeElement), 'the line took the keyboard').toBe(true)
    fireEvent.click(within(line).getByRole('button', { name: 'Not now' }))
    expect(row.querySelector('.shell-offer')).toBeNull()
    expect(shape(row)).toEqual(before)
    for (const tab of row.querySelectorAll<HTMLButtonElement>('.shell-sections > .shell-section')) expect(tab.disabled, tab.textContent ?? '').toBe(false)
  })

  it('on another screen’s row, whose boards do not carry the tag, there is no line; and while a board is edited the edit bar stands there, not the offer', () => {
    const other = bars('logbook')
    offered()
    expect(other.row.querySelector('.shell-offer')).toBeNull()
    cleanup()
    const { row } = bars('operate')
    expect(row.querySelector('.shell-offer'), 'control: the offer is up on FT').not.toBeNull()
    setBoardEditHost({ place: 'ft', home: 'ft', current: factoryBoards('ft')[0], from: 'Roster' })
    act(() => void enterBoardEdit('ft'))
    expect(row.querySelector('.shell-offer')).toBeNull()
    expect(row.querySelector('.shell-sections > .shell-edit')).not.toBeNull()
  })
})

describe('the edit bar stands over the section tabs’ own box', () => {
  /** The row's direct children and, for the sections, every tab with its words: what decides the row's lines. */
  const shape = (row: HTMLElement) => ({
    kids: [...row.children].map((el) => el.className),
    tabs: [...row.querySelectorAll('.shell-sections > .shell-section')].map((b) => `${b.className}|${b.textContent}`),
    tools: row.querySelector('.shell-tools')!.outerHTML,
    tx: row.querySelector('.op-controls')!.outerHTML,
  })
  const edit = () => {
    setBoardEditHost({ place: 'ft', home: 'ft', current: factoryBoards('ft')[0], from: 'Roster' })
    act(() => void enterBoardEdit('ft'))
  }

  it('edit mode adds no child to the row and takes none away: every tab keeps its box and its words, unseen and unreachable; the tools and the four transmit buttons are untouched', () => {
    const { row, halt } = bars('logbook')
    const before = shape(row)
    expect(before.tabs.length, 'the case is vacuous: the area has no sections').toBeGreaterThan(1)
    expect(row.querySelector('.shell-edit')).toBeNull()
    edit()
    const bar = row.querySelector<HTMLElement>('.shell-sections > .shell-edit')!
    expect(bar, 'the bar is not inside the sections’ box').not.toBeNull()
    expect(shape(row)).toEqual(before)
    for (const tab of row.querySelectorAll<HTMLButtonElement>('.shell-sections > .shell-section')) {
      expect([tab.style.visibility, tab.tabIndex, tab.getAttribute('aria-hidden'), tab.disabled], tab.textContent ?? '').toEqual(['hidden', -1, 'true', true])
    }
    // Stop TX is the same button and still stops.
    fireEvent.click(within(row.querySelector('.op-controls') as HTMLElement).getByRole('button', { name: 'Stop TX' }))
    expect(halt).toHaveBeenCalledTimes(1)
    // Done: the tabs are back, the row is what it was.
    fireEvent.click(within(bar).getByRole('button', { name: 'Done' }))
    expect(row.querySelector('.shell-edit')).toBeNull()
    expect(shape(row)).toEqual(before)
    expect(row.querySelector<HTMLButtonElement>('.shell-sections > .shell-section')!.style.visibility).toBe('')
  })

  it('the bar has no transmit control and takes no key: Esc pressed in it is not prevented and still reaches the window', () => {
    const { row } = bars('logbook')
    edit()
    const bar = row.querySelector<HTMLElement>('.shell-edit')!
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Use at every size', '＋ Add panel', 'Undo', 'Redo', 'Revert', 'Done'])
    const seen: string[] = []
    const onKey = (e: KeyboardEvent) => seen.push(e.key)
    window.addEventListener('keydown', onKey)
    try {
      for (const key of ['Escape', ' ', 'F1']) expect(fireEvent.keyDown(within(bar).getByRole('button', { name: 'Done' }), { key }), key).toBe(true)
      expect(seen).toEqual(['Escape', ' ', 'F1'])
    } finally {
      window.removeEventListener('keydown', onKey)
    }
  })

  it('a screen with no tools row cannot begin edit mode: there would be nowhere for Done to stand', () => {
    const { container } = bars('connect')
    expect(container.querySelector('.shell-row'), 'the case is vacuous: Conditions drew a row').toBeNull()
    setBoardEditHost({ place: 'ft', home: 'ft', current: factoryBoards('ft')[0], from: 'Roster' })
    let began = true
    act(() => void (began = enterBoardEdit('ft')))
    expect(began).toBe(false)
  })

  it('a FREE board being edited (the side stage’s, Conditions’) is not this row’s business: the section tabs stay, seen and reachable, and no bar stands over them', () => {
    const { row } = bars('logbook')
    const before = shape(row)
    setBoardEditHost({ place: 'stage', home: 'free', current: { v: 1, id: 'my-stage', name: 'Mine', frame: 'free', layouts: {} }, from: 'Mine' })
    let began = false
    act(() => void (began = enterBoardEdit('stage')))
    expect(began, 'the case is vacuous: edit mode did not begin on the stage').toBe(true)
    expect(row.querySelector('.shell-edit'), 'the edit bar stands over the section tabs for a free board').toBeNull()
    expect(row.querySelector('.shell-sections')!.hasAttribute('data-editing')).toBe(false)
    for (const tab of row.querySelectorAll<HTMLButtonElement>('.shell-sections > .shell-section')) expect([tab.style.visibility, tab.disabled, tab.getAttribute('aria-hidden')], tab.textContent ?? '').toEqual(['', false, null])
    expect(shape(row)).toEqual(before)
  })

  it('a section’s board (Satellites) is edited from this row: its bar stands over the section tabs on that section’s screen, and on no other', () => {
    const host = { place: 'section-sats', home: 'section-sats' as const, current: { v: 1 as const, id: 'factory:section-sats', name: 'Satellites', frame: 'free' as const, layouts: {} }, from: 'Satellites', factoryEditable: true }
    const there = bars('sats')
    setBoardEditHost(host)
    let began = false
    act(() => void (began = enterBoardEdit('section-sats')))
    expect(began, 'the case is vacuous: edit mode did not begin for the section').toBe(true)
    expect(there.row.querySelector('.shell-sections > .shell-edit'), 'the section’s edit bar is not in its row').not.toBeNull()
    cleanup()
    const elsewhere = bars('logbook')
    setBoardEditHost(host)
    act(() => void enterBoardEdit('section-sats'))
    expect(elsewhere.row.querySelector('.shell-edit')).toBeNull()
  })

  it('edit mode ends when its screen’s board control goes', async () => {
    const { row } = bars('logbook')
    edit()
    expect(row.querySelector('.shell-edit')).not.toBeNull()
    clearBoardEditHost('ft')
    await act(async () => {})
    expect(row.querySelector('.shell-edit')).toBeNull()
  })
})
