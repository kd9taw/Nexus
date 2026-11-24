// @vitest-environment jsdom
//
// THE SECTION BOARD, RENDERED (features/sections/SectionBoard) with the Needed section's own spec: what stands at which
// frame width, that the table is never remounted when the arrangement changes, and that Needed's rotator box is in
// the table's toolbar where no Rotor box stands. Geometry (rows shown, the toolbar on one line) is the desktop
// probes'; here it is structure.
import { useEffect } from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { SectionBoard } from './SectionBoard'
import { NEEDED_BOARD } from './neededBoard'
import { NeededTable } from '../widgets/sections/NeededTableWidget'
import { useWidgetSelection } from '../widgets/selectionBus'

vi.mock('../../api', () => ({
  readRotator: vi.fn(async () => 135),
  pointRotator: vi.fn(async () => undefined),
  openQrzPage: vi.fn(async () => undefined),
  getSettings: vi.fn(async () => ({})),
}))

/** Every observed element reads this width; `resize` calls the observers back, as a real window would. */
let width = 0
const observers = new Set<() => void>()
function resize(w: number) {
  width = w
  act(() => {
    for (const o of [...observers]) o()
  })
}
vi.stubGlobal(
  'ResizeObserver',
  class {
    cb: () => void
    constructor(cb: () => void) {
      this.cb = () => cb()
    }
    observe() {
      observers.add(this.cb)
    }
    unobserve() {}
    disconnect() {
      observers.delete(this.cb)
    }
  },
)
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width })

afterEach(() => {
  cleanup()
  observers.clear()
  width = 0
})

const cellsHeld = () => [...document.querySelectorAll('.board-cell')].map((c) => c.querySelectorAll('.board-widget').length)

describe('the Needed section board by the frame width', () => {
  it('stands the table alone at 1366, adds the detail column at 1920 and the map from 2400, and never remounts the table', () => {
    let mounts = 0
    function Lead() {
      useEffect(() => {
        mounts++
      }, [])
      return <section className="panel section-lead" data-testid="lead" />
    }
    width = 1366
    const { getByTestId } = render(<SectionBoard spec={NEEDED_BOARD} name="Needed" renderLead={() => <Lead />} />)
    const lead = getByTestId('lead')
    expect(cellsHeld()).toEqual([1])
    resize(1920)
    expect(cellsHeld()).toEqual([1, 3])
    resize(3440)
    expect(cellsHeld()).toEqual([1, 3, 1])
    resize(1366)
    expect(cellsHeld()).toEqual([1])
    // The same element throughout: the table keeps its scroll, its sort and its filters.
    expect(getByTestId('lead')).toBe(lead)
    expect(mounts).toBe(1)
    // A free frame: the board is the screen's <main> and holds no transmit strip or dock.
    expect(document.querySelector('main.board-frame')?.getAttribute('data-frame')).toBe('free')
    expect(document.querySelector('.cockpit-txstrip, .cockpit-txdock')).toBeNull()
  })

  it('keeps the rotator box in the table toolbar at 1366, where no Rotor box stands', () => {
    width = 1366
    const { container } = render(
      <SectionBoard
        spec={NEEDED_BOARD}
        name="Needed"
        renderLead={() => <NeededTable alerts={[]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onPoint={() => {}} />}
      />,
    )
    expect(container.querySelector('[data-pane="rotor"], [data-slot$="rotor"]')).toBeNull()
    const head = container.querySelector('.np-section > .np-head')!
    expect(head.querySelector('.np-rotator input[type=number]')).not.toBeNull()
    expect(head.querySelector('.np-rotator-go')).not.toBeNull()
  })

  it('hands the detail column the station the table selected, and publishes nothing on the window-wide bus', () => {
    width = 1920
    let bus: string | null = null
    function Reader() {
      bus = useWidgetSelection().station
      return null
    }
    const onSelect = vi.fn()
    const alert = { call: 'JA1ABC', entity: 'Japan', band: '20m', zone: 25, tags: ['NewEntity'], priority: 3, headline: 'New one: Japan', mode: 'FT8', freqMhz: 14.074, evidence: '' }
    const { container } = render(
      <>
        <Reader />
        <SectionBoard
          spec={NEEDED_BOARD}
          name="Needed"
          selected={{ call: null, onSelect }}
          renderLead={() => <NeededTable alerts={[alert as never]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={onSelect} />}
        />
      </>,
    )
    const row = container.querySelector<HTMLElement>('.np-row:not(.np-header)')!
    act(() => row.click())
    expect(onSelect).toHaveBeenCalledWith('JA1ABC')
    expect(bus).toBeNull()
  })
})
