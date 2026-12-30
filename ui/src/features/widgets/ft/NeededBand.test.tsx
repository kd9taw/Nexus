// @vitest-environment jsdom
//
// NEEDED ON THIS BAND (features/widgets/ft/NeededBand and its join, neededBand):
//   · the join reads a need the roster's way (band and mode gate, the strongest alert's lead tag, no
//     activity label, no confirmation alone on a station worked on the band), lists only stations heard
//     now and not put away, follows the highlight list's switches, and orders most valuable first;
//   · the widget says "nothing needed" on one line naming the band, counts its cards in its head, and
//     a click selects on the bus and with the frame, a double-click works the card with exactly the
//     arguments the roster's double-click passes for the same station, once; outside an FT frame it is
//     inert; the Board button opens the Needed section.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import type { NeedAlert, NeedTag, Station } from '../../../types'
import { WidgetView } from '../WidgetView'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets.testkit'
import { FtFrameProvider, type FtFrameActions } from './ftFrame'
import { ACTIVE_CYCLES, neededOnBand, type NeededInput } from './neededOnBand'
import { clearWidgetSelection, widgetSelection } from '../selectionBus'
import { t } from '../../../i18n'

vi.setConfig({ testTimeout: 60_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

const st = (call: string, o: Partial<Station> = {}): Station =>
  ({ call, grid: 'FN42', snr: -10, lastHeardSlot: 10, heardCount: 2, presence: 'active', worked: false, country: 'Somewhere', ...o }) as Station
const alert = (call: string, tags: NeedTag[], o: Partial<NeedAlert> = {}): NeedAlert =>
  ({ call, entity: 'Somewhere', band: '20m', zone: 5, tags, priority: 0, headline: '', mode: 'FT8', freqMhz: null, ...o }) as NeedAlert

function input(stations: Station[], alerts: NeedAlert[], o: Partial<NeededInput> = {}): NeededInput {
  const byCall = new Map<string, NeedAlert[]>()
  for (const a of alerts) byCall.set(a.call.toUpperCase(), [...(byCall.get(a.call.toUpperCase()) ?? []), a])
  return {
    stations,
    slot: 10,
    band: '20m',
    tier: 'FT8',
    needByCall: new Map(),
    needAlertsByCall: byCall,
    enabled: () => true,
    watched: () => false,
    putAway: () => false,
    ...o,
  }
}
const calls = (i: NeededInput) => neededOnBand(i).map((c) => c.call)

describe('the join', () => {
  it('orders by the need engine’s own number, then SNR, then call', () => {
    const got = calls(
      input(
        [st('A1', { snr: -20 }), st('B2', { snr: -2 }), st('C3', { snr: -5 }), st('D4', { snr: -5 })],
        [alert('A1', ['NewEntity'], { priority: 100 }), alert('B2', ['NewBand'], { priority: 50 }), alert('C3', ['NewZone'], { priority: 70 }), alert('D4', ['NewZone'], { priority: 70 })],
      ),
    )
    expect(got).toEqual(['A1', 'C3', 'D4', 'B2'])
  })

  it('a need on another band, or in another mode class, is no need here', () => {
    const got = calls(input([st('A1'), st('B2'), st('C3')], [alert('A1', ['NewBand'], { band: '40m', priority: 50 }), alert('B2', ['NewMode'], { mode: 'CW', exactMode: 'CW', priority: 30 }), alert('C3', ['NewEntity'], { band: '40m', priority: 100 })]))
    // A new entity is new on every band; the others are claims about 40 m and about CW.
    expect(got).toEqual(['C3'])
  })

  it('an activity label is never a need, and a confirmation alone on a station worked on this band is none', () => {
    const got = calls(input([st('A1'), st('B2', { workedBand: true }), st('C3')], [alert('A1', ['Dxped', 'Pota']), alert('B2', ['Confirm']), alert('C3', ['Confirm'])]))
    expect(got).toEqual(['C3'])
    // Worked on this band only before the B4 cutoff: the mark is gone, the need rule is not.
    expect(calls(input([st('B2', { workedBandEarlier: true })], [alert('B2', ['Confirm'])]))).toEqual([])
  })

  it('a station heard before the recency window, or put away, is not listed', () => {
    const got = calls(input([st('A1', { lastHeardSlot: 10 - ACTIVE_CYCLES - 1 }), st('B2', { lastHeardSlot: 10 - ACTIVE_CYCLES }), st('C3')], [alert('A1', ['NewEntity']), alert('B2', ['NewEntity']), alert('C3', ['NewEntity'])], { putAway: (c) => c === 'C3' }))
    expect(got).toEqual(['B2'])
  })

  it('the highlight list decides: a coloured need is listed while its meaning is on; a tag-only need always', () => {
    const stations = [st('A1'), st('B2'), st('C3')]
    const alerts = [alert('A1', ['NewGrid'], { priority: 55 }), alert('B2', ['NewZone'], { priority: 70 }), alert('C3', ['NewIota'], { priority: 80 })]
    expect(calls(input(stations, alerts, { enabled: (s) => s !== 'new-grid' }))).toEqual(['C3', 'B2'])
    expect(calls(input(stations, alerts))).toEqual(['C3', 'B2', 'A1'])
  })

  it('a watched station is listed whatever it needs, at least at the watch list’s rank, its tags its real needs', () => {
    const got = neededOnBand(input([st('A1'), st('W1')], [alert('A1', ['NewEntity'], { priority: 100 })], { watched: (s) => s.call === 'W1' }))
    expect(got.map((c) => [c.call, c.lead, c.tags, c.watch])).toEqual([
      ['W1', null, [], true],
      ['A1', 'NewEntity', ['NewEntity'], false],
    ])
  })

  it('the lead is the strongest surviving alert’s, and every need it fills here is a tag', () => {
    const [card] = neededOnBand(input([st('A1', { freqHz: 1234 })], [alert('A1', ['NewGrid'], { priority: 55 }), alert('A1', ['NewZone', 'NewGrid'], { priority: 70 })]))
    expect(card).toMatchObject({ call: 'A1', lead: 'NewZone', tags: ['NewZone', 'NewGrid'], rank: 70, freqHz: 1234 })
  })
})

describe('the widget', () => {
  async function draw(actions?: FtFrameActions) {
    let r!: ReturnType<typeof render>
    const view = <WidgetView id="neededBand" instance="frame.neededBand" />
    await act(async () => {
      r = render(actions ? <FtFrameProvider actions={actions}>{view}</FtFrameProvider> : view)
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    return r
  }
  const card = (c: HTMLElement) => c.querySelector<HTMLElement>('.nb-card')

  it('lists the live station with its need, counts it in its head', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const r = await draw({ onCall: () => {} })
    expect(card(r.container)?.textContent).toContain('K1CW')
    expect(card(r.container)?.textContent).toContain('FN42')
    expect(r.container.querySelector('.count-badge')?.textContent).toBe(t('neededBand.count', { count: 1 }))
  })

  it('with nothing needed says so on one line naming the band, never a blank box', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, { ...FULL_FT, needs: { needByCall: new Map(), needAlertsByCall: new Map() } })
    const r = await draw({ onCall: () => {} })
    expect(card(r.container)).toBeNull()
    expect(r.container.querySelector('.nb-empty')?.textContent).toBe(t('neededBand.empty', { band: FULL_FT.roster.band }))
  })

  it('a click selects on the bus and with the frame; a double-click works it once, with the roster’s own arguments', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    clearWidgetSelection()
    const onCall = vi.fn()
    const onSelectStation = vi.fn()
    const r = await draw({ onCall, onSelectStation })
    await act(async () => void fireEvent.click(card(r.container)!))
    expect(widgetSelection().station).toBe('K1CW')
    expect(onSelectStation).toHaveBeenCalledWith('K1CW')
    expect(onCall).not.toHaveBeenCalled()
    await act(async () => void fireEvent.doubleClick(card(r.container)!))
    expect(onCall).toHaveBeenCalledTimes(1)
    // The roster's double-click: onCall(call, grid, undefined, undefined, freqHz).
    const s = FULL_FT.roster.stations[0]
    expect(onCall.mock.calls[0]).toEqual([s.call, s.grid ?? undefined, undefined, undefined, s.freqHz ?? undefined])
    r.unmount()
    // The roster's same row, double-clicked, passes the same arguments.
    const roster = vi.fn()
    let rr!: ReturnType<typeof render>
    await act(async () => {
      rr = render(
        <FtFrameProvider actions={{ onCall: roster }}>
          <WidgetView id="callRoster" instance="frame.callRoster" />
        </FtFrameProvider>,
      )
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    const row = [...rr.container.querySelectorAll<HTMLElement>('[role="row"]')].find((x) => x.textContent?.includes('K1CW'))!
    await act(async () => void fireEvent.doubleClick(row))
    expect(roster.mock.calls[0]).toEqual(onCall.mock.calls[0])
  })

  it('by keyboard: Enter selects, Shift+Enter works', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    clearWidgetSelection()
    const onCall = vi.fn()
    const r = await draw({ onCall })
    const list = r.container.querySelector<HTMLElement>('.nb-list')!
    await act(async () => void fireEvent.keyDown(list, { key: 'ArrowDown' }))
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Enter' }))
    expect(widgetSelection().station).toBe('K1CW')
    expect(onCall).not.toHaveBeenCalled()
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Enter', shiftKey: true }))
    expect(onCall).toHaveBeenCalledTimes(1)
  })

  it('by keyboard: a card put away above the focused one leaves Shift+Enter working the focused one', async () => {
    const heard = FULL_FT.roster!.stations[0]
    const stations = ['A1AA', 'B2BB', 'C3CC'].map((call) => ({ ...heard, call, freqHz: 1000 }))
    const needByCall = new Map(stations.map((s) => [s.call, 'NewBand' as NeedTag]))
    resetWidgetStores(FULL_LENT, FULL_FEEDS, { ...FULL_FT, roster: { ...FULL_FT.roster!, stations }, needs: { ...FULL_FT.needs!, needByCall, needAlertsByCall: new Map() } })
    const onCall = vi.fn()
    const r = await draw({ onCall })
    const shown = () => [...r.container.querySelectorAll<HTMLElement>('.nb-card')]
    const callOf = (c: HTMLElement) => c.querySelector('.nb-call')!.textContent!
    expect(shown()).toHaveLength(3)
    const [first, second] = shown()
    await act(async () => second.focus())
    const gone = callOf(first)
    await act(async () => r.rerender(<FtFrameProvider actions={{ onCall, ignoredCalls: new Set([gone]) }}><WidgetView id="neededBand" instance="frame.neededBand" /></FtFrameProvider>))
    expect(shown()).toHaveLength(2)
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Enter', shiftKey: true }))
    expect(onCall.mock.calls.map((c) => c[0])).toEqual([callOf(second)])
  })

  it('outside an FT frame a double-click works nothing', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const api = (await import('../../../api')) as unknown as Record<string, ReturnType<typeof vi.fn>>
    api.callStation.mockClear()
    const r = await draw()
    await act(async () => void fireEvent.doubleClick(card(r.container)!))
    expect(api.callStation).not.toHaveBeenCalled()
  })

  it('the Board button opens the Needed section; without the frame’s handler there is none', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const onOpenNeeded = vi.fn()
    const r = await draw({ onCall: () => {}, onOpenNeeded })
    const board = r.container.querySelector<HTMLElement>('.nb-board')!
    expect(board.textContent).toBe(t('neededBand.board.label'))
    await act(async () => void fireEvent.click(board))
    expect(onOpenNeeded).toHaveBeenCalledTimes(1)
    r.unmount()
    const bare = await draw({ onCall: () => {} })
    expect(bare.container.querySelector('.nb-board')).toBeNull()
  })
})
