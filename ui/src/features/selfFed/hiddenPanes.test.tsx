// @vitest-environment jsdom
//
// THE FEED PANES A BOARD OF THE OPERATOR'S OWN CAN PUT ON A KEPT-ALIVE SCREEN, HIDDEN (#670): the boxes and widgets
// beside the cockpits' own Spots and Needed boards (App.hiddenFeeds.test.tsx). Each draws no row while its screen is
// hidden, stays mounted, and is full again in the render that shows the screen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'

const ota = vi.hoisted(() => ({
  spots: [{ program: 'POTA', reference: 'K-0001', name: 'A Park', activator: 'K9PARK', freqKhz: 14074, mode: 'FT8', spotter: null, comment: null, grid: null }],
}))
vi.mock('../../api', async (importOriginal) => ({
  ...(await import('../widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()),
  getOtaSpots: vi.fn(async (program: string) => (program === 'POTA' ? ota.spots : [])),
}))

import { LiveMetersActive } from '../../components/LiveMeters'
import { PotaSotaView } from '../../components/PotaSotaView'
import { GetoutList } from '../../components/connect/GetoutList'
import type { HeardMe } from '../../types'
import { WidgetView } from '../widgets/WidgetView'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets/widgets.testkit'
import { alertsByCall } from '../needs'
import { publishFeedBoards, useSpotsFeed } from './feeds'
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

  it('Needed on this band: the card the keyboard was on has left meanwhile: the tab stop keeps its place', async () => {
    stageBand('K1AA', 'K2BB', 'K3CC')
    const r = render(inHost(true, <WidgetView id="neededBand" instance="t.band" />))
    act(() => fireEvent.focus(r.container.querySelectorAll('.nb-card')[1]))
    r.rerender(inHost(false, <WidgetView id="neededBand" instance="t.band" />))
    act(() => stageBand('K1AA', 'K3CC', 'K4DD'))
    r.rerender(inHost(true, <WidgetView id="neededBand" instance="t.band" />))
    expect(r.container.querySelector('.nb-card[tabindex="0"] .nb-call')?.textContent).toBe('K3CC')
  })

  it('Needed on this band: a card that left on screen and came back while away does not take the tab stop again', () => {
    const pane = () => <WidgetView id="neededBand" instance="t.band" />
    stageBand('K1AA', 'K2BB', 'K3CC')
    const r = render(inHost(true, pane()))
    act(() => fireEvent.focus(r.container.querySelectorAll('.nb-card')[1]))
    act(() => stageBand('K1AA', 'K3CC'))
    r.rerender(inHost(false, pane()))
    act(() => stageBand('K2BB', 'K1AA', 'K3CC'))
    r.rerender(inHost(true, pane()))
    // The place it left, as on screen.
    expect(r.container.querySelector('.nb-card[tabindex="0"] .nb-call')?.textContent).toBe('K1AA')
  })

  it('Needed on this band: the list is the scroller, so it is the same list when the screen is back', () => {
    stageBand('K1AA', 'K2BB')
    const r = render(inHost(true, <WidgetView id="neededBand" instance="t.band" />))
    const list = r.container.querySelector('.nb-list')
    expect(list).not.toBeNull()
    r.rerender(inHost(false, <WidgetView id="neededBand" instance="t.band" />))
    r.rerender(inHost(true, <WidgetView id="neededBand" instance="t.band" />))
    expect(r.container.querySelector('.nb-list')).toBe(list)
  })
})

/** A pane in its kept-alive host, as App mounts one. */
const inHost = (shown: boolean, pane: React.ReactNode) => (
  <div data-host hidden={!shown}>
    <LiveMetersActive.Provider value={shown}>{pane}</LiveMetersActive.Provider>
  </div>
)
function stageBand(...calls: string[]) {
  publishFtSlices({
    ...FULL_FT,
    roster: { ...FULL_FT.roster, stations: calls.map((call) => ({ ...FULL_FT.roster.stations[0], call })) },
    needs: {
      needByCall: new Map(),
      needAlertsByCall: alertsByCall(calls.map((call, i) => ({ call, entity: 'X', band: FULL_FT.roster.band, zone: 1, tags: ['NewEntity'], priority: 100 - i, headline: '', mode: 'FT8', freqMhz: null }) as never)),
    },
  })
}

describe('leaving a screen and coming back moves nothing', () => {
  const settle = async () => {
    for (let i = 0; i < 6; i++) await act(async () => {})
  }
  // The board's hunt names the one park on the list.
  const pota = (call = 'K9PARK') => {
    const b = FULL_FEEDS.otaBoard!
    return <PotaSotaView snap={{ ...b.snap, hunt: { call, reference: 'K-0001', program: 'POTA' } } as never} onHunt={() => {}} onSnap={() => {}} pane />
  }
  const moves = () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    return { scroll, focus, clear: () => (scroll.mockClear(), focus.mockClear()) }
  }
  afterEach(() => vi.restoreAllMocks())

  // Emptied while still on screen, a list is sent to its top as the row with the keyboard goes (hiddenfeeds probe).
  it.each(PANES)('%s: its rows go only once the screen is hidden, and are there before it is shown', async (_, row, pane) => {
    const r = render(inHost(true, pane()))
    await settle()
    const host = r.container.querySelector<HTMLElement>('[data-host]')!
    const seen: string[] = []
    const watch = new MutationObserver(() => {})
    watch.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] })
    // A row taken out has no parent left for a selector to name.
    const alone = row.split('> ').pop()!
    const has = (nodes: NodeList) => [...nodes].some((n) => n instanceof Element && (n.matches(alone) || n.querySelector(alone) != null))
    const read = () => {
      for (const m of watch.takeRecords()) {
        if (m.target === host && m.type === 'attributes') seen.push('host')
        else if (has(m.removedNodes) || has(m.addedNodes)) seen.push('rows')
      }
      return [...new Set(seen.splice(0))]
    }
    r.rerender(inHost(false, pane()))
    expect(host.querySelector(row)).toBeNull()
    expect(read()).toEqual(['host', 'rows'])
    r.rerender(inHost(true, pane()))
    expect(read()).toEqual(['rows', 'host'])
    watch.disconnect()
  })

  it.each([...PANES.filter(([name]) => !name.includes('POTA')), ['the POTA/SOTA box, hunting', '.pota-spot', pota] as const])(
    '%s: nothing is scrolled to or focused, however often',
    async (_, row, pane) => {
      const m = moves()
      const r = render(inHost(true, pane()))
      await settle()
      act(() => r.container.querySelector<HTMLElement>(row)!.focus())
      m.clear()
      for (let i = 0; i < 3; i++) {
        r.rerender(inHost(false, pane()))
        await settle()
        r.rerender(inHost(true, pane()))
        await settle()
      }
      expect(m.scroll).not.toHaveBeenCalled()
      expect(m.focus).not.toHaveBeenCalled()
      expect(r.container.querySelector('[role="grid"][tabindex], .nb-list[tabindex]')).toBeNull()
    },
  )

  it('POTA/SOTA: a hunted park is scrolled to when the hunt begins, and again only for a new hunt', async () => {
    const m = moves()
    const r = render(inHost(true, pota('K0NONE')))
    await settle()
    expect(m.scroll).not.toHaveBeenCalled()
    r.rerender(inHost(true, pota()))
    expect(m.scroll).toHaveBeenCalledTimes(1)
    r.rerender(inHost(false, pota()))
    r.rerender(inHost(true, pota()))
    expect(m.scroll).toHaveBeenCalledTimes(1)
    r.rerender(inHost(true, pota('K0NONE')))
    r.rerender(inHost(true, pota()))
    expect(m.scroll, 'a new hunt, on screen').toHaveBeenCalledTimes(2)
  })

  it.each([PANES[0], PANES[1], PANES[2]])('%s: a call menu left open does not open again with its row', async (_, row, pane) => {
    const r = render(inHost(true, pane()))
    await settle()
    const menu = () => document.querySelector('.call-row-menu')
    fireEvent.contextMenu(r.container.querySelector(row)!)
    expect(menu(), 'CONTROL: it opened').not.toBeNull()
    r.rerender(inHost(false, pane()))
    await settle()
    r.rerender(inHost(true, pane()))
    await settle()
    expect(r.container.querySelector(row)).not.toBeNull()
    expect(menu()).toBeNull()
  })

  it('Spots: as many rows are drawn as the operator had scrolled to', async () => {
    let reach = () => {}
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
        reach = () => cb([{ isIntersecting: true }])
      }
      observe() {}
      disconnect() {}
    })
    const feed = FULL_FEEDS.spotsFeed!
    const rows = Array.from({ length: 900 }, (_, i) => ({ ...feed.rows[0], call: `K1A${i}`, freqMhz: 14 + i / 10000 }))
    resetWidgetStores(FULL_LENT, { ...FULL_FEEDS, spotsFeed: { ...feed, rows } }, FULL_FT)
    const pane = () => <WidgetView id="spotsBoard" instance="t.spots" />
    const r = render(inHost(true, pane()))
    await settle()
    const drawn = () => r.container.querySelectorAll('.sp-row').length
    const first = drawn()
    act(() => reach())
    const more = drawn()
    expect(more).toBeGreaterThan(first)
    expect(more, 'CONTROL: not all of them').toBeLessThan(900)
    r.rerender(inHost(false, pane()))
    expect(drawn()).toBe(0)
    r.rerender(inHost(true, pane()))
    expect(drawn()).toBe(more)
    vi.unstubAllGlobals()
  })

  it('Needed on this band: back on screen the tab stop is the keyboard’s to move, and the next return finds the new row', () => {
    stageBand('K1AA', 'K2BB', 'K3CC')
    const pane = () => <WidgetView id="neededBand" instance="t.band" />
    const r = render(inHost(true, pane()))
    const stop = () => r.container.querySelector('.nb-card[tabindex="0"] .nb-call')?.textContent
    act(() => fireEvent.focus(r.container.querySelectorAll('.nb-card')[1]))
    const trip = () => (r.rerender(inHost(false, pane())), r.rerender(inHost(true, pane())))
    trip()
    expect(stop()).toBe('K2BB')
    act(() => fireEvent.focus(r.container.querySelectorAll('.nb-card')[2]))
    expect(stop()).toBe('K3CC')
    trip()
    expect(stop()).toBe('K3CC')
  })

  it('the Spots and Needed boards follow their store on screen, again after a return, and not while hidden', () => {
    const at = (shown: boolean) => inHost(shown, <><WidgetView id="spotsBoard" instance="t.spots" /><WidgetView id="neededBoard" instance="t.needed" /></>)
    const spots = FULL_FEEDS.spotsFeed!
    const needed = FULL_FEEDS.neededBoard!
    // One board at a time: either change alone must wake its own list.
    const staged = { spots: spots.rows[0].call, need: needed.alerts[0].call }
    const stage = (change: Partial<typeof staged>) => {
      Object.assign(staged, change)
      act(() => publishFeedBoards({ ...FULL_FEEDS, spotsFeed: { ...spots, rows: [{ ...spots.rows[0], call: staged.spots }] }, neededBoard: { ...needed, alerts: [{ ...needed.alerts[0], call: staged.need }] } }))
    }
    const r = render(at(true))
    const listed = () => [...r.container.querySelectorAll('.np-row:not(.np-header) .qrz-link-call')].map((c) => c.textContent)
    stage({ spots: 'K1ONE' })
    expect(listed()[0]).toBe('K1ONE')
    stage({ need: 'K1TOO' })
    expect(listed()).toEqual(['K1ONE', 'K1TOO'])
    r.rerender(at(false))
    stage({ spots: 'K2ONE', need: 'K2TOO' })
    expect(listed()).toEqual([])
    r.rerender(at(true))
    expect(listed()).toEqual(['K2ONE', 'K2TOO'])
    stage({ spots: 'K3ONE' })
    expect(listed()).toEqual(['K3ONE', 'K2TOO'])
    stage({ need: 'K3TOO' })
    expect(listed()).toEqual(['K3ONE', 'K3TOO'])
  })

  it('a hidden Spots board is handed no needs either', () => {
    const { result, rerender } = renderHook(() => useSpotsFeed(), {
      wrapper: ({ children }) => <LiveMetersActive.Provider value={on}>{children}</LiveMetersActive.Provider>,
    })
    expect(result.current?.board.needAlerts).toBe(FULL_FEEDS.spotsFeed!.board.needAlerts)
    on = false
    rerender()
    expect(result.current?.rows).toEqual([])
    expect(result.current?.board.needAlerts).toEqual([])
    on = true
  })
})
let on = true
