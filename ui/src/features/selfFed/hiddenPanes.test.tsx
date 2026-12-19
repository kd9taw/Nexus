// @vitest-environment jsdom
//
// THE FEED PANES A BOARD OF THE OPERATOR'S OWN CAN PUT ON A KEPT-ALIVE SCREEN, HIDDEN (#670): the boxes and widgets
// beside the cockpits' own Spots and Needed boards (App.hiddenFeeds.test.tsx). Each draws no row while its screen is
// hidden, stays mounted, and is full again in the render that shows the screen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

const ota = vi.hoisted(() => ({
  spots: [{ program: 'POTA', reference: 'K-0001', name: 'A Park', activator: 'K9PARK', freqKhz: 14074, mode: 'FT8', spotter: null, comment: null, grid: null }],
}))
vi.mock('../../api', async (importOriginal) => ({
  ...(await import('../widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()),
  getOtaSpots: vi.fn(async (program: string) => (program === 'POTA' ? ota.spots : [])),
}))

import { LiveMetersActive } from '../../components/LiveMeters'
import { GetoutList } from '../../components/connect/GetoutList'
import type { HeardMe } from '../../types'
import { WidgetView } from '../widgets/WidgetView'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets/widgets.testkit'
import { alertsByCall } from '../needs'
import { publishFtSlices } from './ft'

vi.setConfig({ testTimeout: 60_000 })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

const PANES: [string, string, () => React.ReactNode][] = [
  ['the Spots box', '.sp-row', () => <WidgetView id="spotsBoard" instance="t.spots" />],
  ['the Needed box', '.np-row:not(.np-header)', () => <WidgetView id="neededBoard" instance="t.needed" />],
  ['the POTA/SOTA box', '.pota-spot', () => <WidgetView id="pota" instance="t.pota" />],
  ['Needed on this band', '.nb-card', () => <WidgetView id="neededBand" instance="t.band" />],
  [
    'the Getting out list',
    '.getout-list > li',
    () => <GetoutList reports={[{ call: 'K1ABC', km: 100, octant: 'E', band: '20m', snr: -5, ageSecs: 10 } as unknown as HeardMe]} units={'km' as never} instance="t.getout" onSelectCall={() => {}} />,
  ],
]

describe('a feed pane on a hidden screen', () => {
  it.each(PANES)('%s: rows on screen, none hidden, the rows again in the render that shows it', async (_, row, pane) => {
    const at = (shown: boolean) => <LiveMetersActive.Provider value={shown}>{pane()}</LiveMetersActive.Provider>
    const r = render(at(true))
    for (let i = 0; i < 6; i++) await act(async () => {})
    const rows = () => r.container.querySelectorAll(row).length
    const full = rows()
    expect(full, 'CONTROL: it lists something').toBeGreaterThan(0)
    const root = r.container.firstElementChild
    r.rerender(at(false))
    expect(rows()).toBe(0)
    r.rerender(at(true))
    expect(rows()).toBe(full)
    expect(r.container.firstElementChild, 'it was never unmounted').toBe(root)
  })

  it.each(PANES)('%s: with no kept-alive screen around it, as in a pop-out window, it lists its rows', async (_, row, pane) => {
    const r = render(<>{pane()}</>)
    for (let i = 0; i < 6; i++) await act(async () => {})
    expect(r.container.querySelectorAll(row).length).toBeGreaterThan(0)
  })

  it('Needed on this band: the card the keyboard was on, wherever the list has it now', async () => {
    const base = FULL_FT.roster.stations[0]
    const stage = (...calls: string[]) =>
      publishFtSlices({
        ...FULL_FT,
        roster: { ...FULL_FT.roster, stations: calls.map((call) => ({ ...base, call })) },
        needs: {
          needByCall: new Map(),
          needAlertsByCall: alertsByCall(calls.map((call, i) => ({ call, entity: 'X', band: FULL_FT.roster.band, zone: 1, tags: ['NewEntity'], priority: 100 - i, headline: '', mode: 'FT8', freqMhz: null }) as never)),
        },
      })
    stage('K1AA', 'K2BB')
    const at = (shown: boolean) => <LiveMetersActive.Provider value={shown}><WidgetView id="neededBand" instance="t.band" /></LiveMetersActive.Provider>
    const r = render(at(true))
    const stop = () => r.container.querySelector('.nb-card[tabindex="0"] .nb-call')?.textContent
    act(() => fireEvent.focus(r.container.querySelectorAll('.nb-card')[1]))
    expect(stop()).toBe('K2BB')
    r.rerender(at(false))
    act(() => stage('K9NEW', 'K1AA', 'K2BB'))
    r.rerender(at(true))
    expect([...r.container.querySelectorAll('.nb-call')].map((c) => c.textContent)).toEqual(['K9NEW', 'K1AA', 'K2BB'])
    expect(stop()).toBe('K2BB')
  })
})
