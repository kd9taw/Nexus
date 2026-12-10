// @vitest-environment jsdom
//
// #611: THE FT BOARD'S STATION LISTS ARE DRAWN AGAIN ONLY WHEN SOMETHING THEY SHOW CHANGED. The FT cockpit ticks four
// times a second for the strip's "next slot" countdown, and App hands it a new snapshot on every 300 ms poll, equal or
// not. Both used to reach every widget on the board, so the Stations list and the Call Roster drew every station row
// about seven times a second; on a 2560-wide Classic board that crowded out the waterfall beside them. The rows are
// counted by the call-card trigger each one asks for as it is drawn (as SpotsPanel.rerender counts its rows).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

const drawn = vi.hoisted(() => ({ rows: 0, decodePanes: 0 }))
vi.mock('./CallCard', async (importOriginal) => {
  const real = await importOriginal<typeof import('./CallCard')>()
  return {
    ...real,
    callCardTrigger: (...a: Parameters<typeof real.callCardTrigger>) => {
      drawn.rows++
      return real.callCardTrigger(...a)
    },
  }
})
// Band Activity and Rx Frequency, each render of the pane counted (its rows are memoised; the pane's own render is
// the cost a tick paid: three hundred rows' props built and compared).
vi.mock('./OperateDecodes', async (importOriginal) => {
  const real = await importOriginal<typeof import('./OperateDecodes')>()
  return {
    ...real,
    OperateDecodes: (p: Parameters<typeof real.OperateDecodes>[0]) => {
      drawn.decodePanes++
      return real.OperateDecodes(p)
    },
  }
})
vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { publishFtSlices, type FtSlices } from '../features/selfFed/ft'
import type { AppSnapshot, Station } from '../types'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'
import { FtFrameProvider, type FtFrameActions } from '../features/widgets/ft/ftFrame'
import { WidgetView } from '../features/widgets/WidgetView'

vi.setConfig({ testTimeout: 30_000 })

const STATIONS = 20
const station = (i: number, snr = -10): Station =>
  ({ call: `K${i}AB`, grid: 'FN42', snr, lastHeardSlot: 0, heardCount: 2, presence: 'active', worked: false, country: 'United States' }) as unknown as Station

/** One poll's FT slices: built afresh, as App builds them from each new snapshot, equal in value unless `snr` moves. */
const ftPoll = (snr = -10): FtSlices => ({
  ...FULL_FT,
  roster: { ...FULL_FT.roster, stations: Array.from({ length: STATIONS }, (_, i) => station(i, i === 0 ? snr : -10)) },
})

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, ftPoll())
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  vi.useRealTimers()
})

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', slot: 0, source: 'native', sourceLabel: 'Native',
  nextSlotMs: 5000, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, txEven: true, txCycleAuto: true, txEnabled: false,
  txAllowed: true, transmitting: false, tuning: false, atu: true, decodeDepth: 2,
}
/** A snapshot as the bridge decodes it: a new object every poll. */
const snapOf = () =>
  ({
    mycall: 'KD9TAW', mygrid: 'EN61', stations: [], recentDecodes: [], conversations: [], highlights: [], harqRescues: 0, clearTick: 0,
    qso: null, link: { tier: 'FT8', periodSecs: 15 }, radio: { ...radio },
  }) as unknown as AppSnapshot

const handlers = {
  onSourceChange: () => {}, onSetTxLevel: () => {}, onSelect: () => {}, onLayoutMode: () => {}, onSetTxEnabled: () => {}, onHaltTx: () => {},
  onSetTune: () => {}, onSetTxEven: () => {}, onSetTxCycleAuto: () => {}, onTune: () => {}, onLog: () => {}, onOverrideTx: () => {},
  onCall: () => {}, onFreetext: () => {}, onResend: () => {}, onSetHoldTxFreq: () => {}, onSetMode: () => {}, onTierChange: () => {},
  onSetFrequency: () => {},
}
const needByCall = new Map()
const panels = panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])

function board(layoutMode: 'classic' | 'roster') {
  const el = (s: AppSnapshot) => (
    <OperateCockpit snap={s} theme="dark" tier="FT8" bandPlan={[]} roster={<div />} needByCall={needByCall} selectedCall={null}
      layoutMode={layoutMode} panels={panels} active framed {...handlers} />
  )
  const r = render(el(snapOf()))
  return { ...r, poll: (ft: FtSlices) => act(() => {
    publishFtSlices(ft)
    r.rerender(el(snapOf()))
  }) }
}

describe.each([
  ['classic', '.station-scroll .station-card'],
  ['roster', '.or-row:not(.or-header)'],
] as const)('the FT board, %s layout (#611)', (layout, rowSel) => {
  it('draws no station row again while only the next-slot countdown ticks', () => {
    vi.useFakeTimers()
    const { container } = board(layout)
    expect(container.querySelectorAll(rowSel).length).toBe(STATIONS)
    const next = () => container.querySelector('.cq-next')?.textContent
    expect(next()).toContain('next 5s')
    const before = drawn.rows
    const panesBefore = drawn.decodePanes
    expect(container.querySelector('.decode-pane, [data-pane="bandActivity"]')).not.toBeNull()
    // Eight ticks of the 250 ms countdown, each its own render.
    for (let i = 0; i < 8; i++)
      act(() => {
        vi.advanceTimersByTime(250)
      })
    expect(drawn.rows - before).toBe(0)
    // Nor the decode windows, nor anything else under the cockpit: only the strip's countdown moved.
    expect(drawn.decodePanes - panesBefore).toBe(0)
    expect(next()).toContain('next 3s')
  })

  it('draws no station row again for a poll that changed nothing the list shows', () => {
    const { container, poll } = board(layout)
    expect(container.querySelectorAll(rowSel).length).toBe(STATIONS)
    const before = drawn.rows
    for (let i = 0; i < 5; i++) poll(ftPoll())
    expect(drawn.rows - before).toBe(0)
  })

  it('still draws the rows when a station changed', () => {
    const { container, poll } = board(layout)
    const before = drawn.rows
    poll(ftPoll(+5))
    expect(drawn.rows).toBeGreaterThan(before)
    expect(container.querySelectorAll(rowSel).length).toBe(STATIONS)
    expect(container.querySelector(rowSel)?.textContent).toContain('+5')
  })
})

describe.each([
  ['callRoster', 'Call Roster'],
  ['stations', 'Stations'],
] as const)('the %s pane sits out its host\'s renders, and its ✕ is still the cockpit\'s latest (#611)', (id, title) => {
  it('a ✕ pressed after the cockpit changed its close (an own board made, a lock taken) runs the close it has now', async () => {
    const drawnClose = vi.fn()
    const closeNow = vi.fn()
    let close = drawnClose
    // As the cockpit's own: each call hands back the close of the cockpit's render at that moment.
    const actions: FtFrameActions = {
      onCall: () => {},
      paneClose: () => {
        const atCall = close
        return { onRemove: () => atCall() }
      },
    }
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(
        <FtFrameProvider actions={actions}>
          <WidgetView id={id} instance={`t.${id}`} />
        </FtFrameProvider>,
      )
    })
    // The cockpit renders again with a new close; the pane, memoised over the same placement, draws nothing new.
    close = closeNow
    const button = [...r.container.querySelectorAll<HTMLButtonElement>('button[aria-label]')].find((b) => b.getAttribute('aria-label')!.includes(title))
    expect(button, 'the pane has its ✕').toBeTruthy()
    fireEvent.click(button!)
    expect(closeNow).toHaveBeenCalledTimes(1)
    expect(drawnClose).not.toHaveBeenCalled()
  })
})
