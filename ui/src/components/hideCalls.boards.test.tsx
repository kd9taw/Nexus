// @vitest-environment jsdom
//
// #599 — A CALL HIDDEN FROM A ROW'S MENU IS HIDDEN ON THE POTA/SOTA, SPOTS AND NEEDED BOARDS TOO. Those boards
// offer the same call menu as the FT lists (Hide on a band or on every band; for an hour, two hours, the rest
// of the UTC day, or until brought back), and read the same hide lists (features/hideCalls), keyed the same
// way: the call, and the band where the hide names one. A hide made on one list therefore hides the station
// on every list that shows it. The way back is the FT lists' own: the Hide calls chip, whose popover lists each
// menu hide with a ✕; a timed hide also lifts by itself when it ends.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AppSnapshot, NeedAlert, OtaSpot, SpotRow } from '../types'
import { endOfUtcDay, hideCall, loadScopedHides } from '../features/hideCalls'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => ({
  getOtaSpots: vi.fn(async (_program: string, _cached?: boolean): Promise<OtaSpot[]> => []),
  getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
  parksCount: vi.fn(async () => 0),
  huntedParksCount: vi.fn(async () => 0),
}))
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return { ...auto, ...api }
})

import { PotaSotaView } from './PotaSotaView'
import { SpotsPanel } from './SpotsPanel'
import { NeededPanel } from './NeededPanel'

const HOUR = 3600_000

const ota = (activator: string, reference: string): OtaSpot => ({
  program: 'POTA', reference, name: 'Test park', activator, freqKhz: 14_285, mode: 'SSB', spotter: null, comment: null,
  grid: null, newPark: false, bandOpen: false, huntedToday: false,
})
const spot = (call: string, band = '20m'): SpotRow =>
  ({
    call, entity: 'United States', zone: 5, state: null, band, freqMhz: band === '20m' ? 14.025 : 7.025, mode: 'CW',
    submode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs: 60, comment: '', licensed: true, spotterLocal: true,
  }) as SpotRow
const alert = (call: string, band = '20m'): NeedAlert =>
  ({ call, entity: 'United States', band, zone: 5, tags: ['NewBand'], priority: 50, headline: 'x', mode: 'FT8', freqMhz: null }) as NeedAlert

const snap = { hunt: null, radio: { dialMhz: 14.285 }, logTick: 1 } as unknown as AppSnapshot

/** One board, mounted on its feed, and how to give it new data and find a station's row on it. */
interface BoardKit {
  name: string
  /** Mount with these calls (on 20m unless a band is given) and wait until the first row is drawn. */
  mount: (calls: Array<[string, string?]>) => Promise<{ feed: (calls: Array<[string, string?]>) => Promise<void> }>
  row: (call: string) => HTMLElement | null
  /** The band hide this board's menu offers, or null where it offers only every band. */
  bandHide: RegExp | null
}

const rowOf = (sel: string) => (call: string) =>
  ([...document.querySelectorAll<HTMLElement>(sel)].find((r) => within(r).queryByText(call) != null) ?? null)

const BOARDS: BoardKit[] = [
  {
    name: 'POTA/SOTA',
    bandHide: null,
    row: rowOf('.pota-spot'),
    mount: async (calls) => {
      api.getOtaSpots.mockResolvedValue(calls.map(([c], i) => ota(c, `US-000${i}`)))
      const r = render(<PotaSotaView snap={snap} />)
      await screen.findByText(calls[0][0])
      return {
        // New data from the feed: a fresh read, with fresh objects for the same spots.
        feed: async (next) => {
          api.getOtaSpots.mockResolvedValue(next.map(([c], i) => ota(c, `US-000${i}`)))
          r.unmount()
          render(<PotaSotaView snap={snap} />)
          await screen.findByText(next.find(([c]) => c !== 'W1AW')![0])
        },
      }
    },
  },
  {
    name: 'Spots',
    bandHide: /Hide on 20m/,
    row: rowOf('[role="row"].sp-row'),
    mount: async (calls) => {
      const el = (cs: Array<[string, string?]>) => (
        <SpotsPanel spots={cs.map(([c, b]) => spot(c, b))} bandPlan={[]} selectedCall={null} onSelect={() => {}} onWork={() => {}} />
      )
      const r = render(el(calls))
      return { feed: async (next) => r.rerender(el(next)) }
    },
  },
  {
    name: 'Needed',
    bandHide: /Hide on 20m/,
    row: rowOf('.np-grid [role="row"]:not(.np-header)'),
    mount: async (calls) => {
      const el = (cs: Array<[string, string?]>) => (
        <NeededPanel alerts={cs.map(([c, b]) => alert(c, b))} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />
      )
      const r = render(el(calls))
      return { feed: async (next) => r.rerender(el(next)) }
    },
  },
]

async function openMenu(row: HTMLElement): Promise<HTMLElement> {
  fireEvent.contextMenu(row)
  return screen.findByRole('menu')
}
async function choose(row: HTMLElement, ...path: RegExp[]) {
  let menu = await openMenu(row)
  for (const [i, name] of path.entries()) {
    const it = within(menu).getByRole('menuitem', { name })
    if (i === path.length - 1) {
      fireEvent.click(it)
      return
    }
    fireEvent.keyDown(it, { key: 'ArrowRight' })
    menu = await waitFor(() => {
      const menus = screen.getAllByRole('menu')
      expect(menus.length).toBeGreaterThan(1)
      return menus[menus.length - 1]
    })
  }
}
/** The board's Hide calls chip (the FT lists' control), with its count. */
const chip = () => screen.queryByRole('button', { name: /^Hide calls/ })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

for (const b of BOARDS) {
  describe(`#599 the ${b.name} board honours the call menu's hides`, () => {
    it('Hide on every band › For 1 hour takes the row away at once, leaves the others, and it stays gone on new data', async () => {
      const kit = await b.mount([['W1AW'], ['K2XYZ']])
      expect(b.row('W1AW'), 'positive control: the row is there before the hide').not.toBeNull()
      expect(chip(), 'nothing hidden: no chip').toBeNull()
      await choose(b.row('W1AW')!, /Hide on every band/, /For 1 hour/)
      await waitFor(() => expect(b.row('W1AW')).toBeNull())
      expect(b.row('K2XYZ'), 'the other row stays').not.toBeNull()
      await kit.feed([['K2XYZ'], ['W1AW'], ['N3ABC']])
      expect(b.row('N3ABC')).not.toBeNull()
      expect(b.row('W1AW'), 'still hidden on the next data').toBeNull()
      expect(chip()?.textContent).toContain('· 1')
    })

    if (b.bandHide) {
      it('a hide on 20m keys on the call AND the band, as the FT lists do: the same call on 40m stays', async () => {
        await b.mount([['W1AW', '20m'], ['K2XYZ', '20m']])
        await choose(b.row('W1AW')!, b.bandHide!, /For 1 hour/)
        await waitFor(() => expect(b.row('W1AW')).toBeNull())
        expect(loadScopedHides().map((h) => [h.call, h.band])).toEqual([['W1AW', '20m']])
        cleanup()
        await b.mount([['W1AW', '40m'], ['K2XYZ', '20m']])
        expect(b.row('W1AW'), 'the 20m hide leaves 40m alone').not.toBeNull()
      })
    }

    it('a hide made elsewhere (an FT list) hides the row here too, and the chip’s ✕ brings it back', async () => {
      hideCall('W1AW', null, null)
      hideCall('K2XYZ', null, Date.now() + 2 * HOUR)
      await b.mount([['N3ABC'], ['W1AW'], ['K2XYZ']])
      expect(b.row('W1AW')).toBeNull()
      expect(b.row('K2XYZ')).toBeNull()
      expect(chip()!.textContent).toContain('· 2')
      fireEvent.pointerDown(chip()!, { button: 0, ctrlKey: false })
      const menu = await screen.findByRole('menu')
      fireEvent.click(within(menu).getByRole('button', { name: 'Show K2XYZ again' }))
      await waitFor(() => expect(b.row('K2XYZ')).not.toBeNull())
      expect(b.row('W1AW'), 'the plain list is the text field’s, still hiding').toBeNull()
    })

    it('a timed hide lifts by itself when it ends', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.setSystemTime(Date.UTC(2026, 11, 2, 12, 0, 0))
      hideCall('W1AW', null, Date.now() + HOUR)
      await b.mount([['K2XYZ'], ['W1AW']])
      expect(b.row('W1AW')).toBeNull()
      await act(async () => {
        vi.advanceTimersByTime(HOUR - 1000)
      })
      expect(b.row('W1AW'), 'a second before the end: still hidden').toBeNull()
      await act(async () => {
        vi.advanceTimersByTime(1000 + 100)
      })
      await waitFor(() => expect(b.row('W1AW')).not.toBeNull())
    })

    it('Rest of today ends at 00:00 UTC, exactly as on the FT lists', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.setSystemTime(Date.UTC(2026, 11, 2, 23, 30, 0))
      await b.mount([['K2XYZ'], ['W1AW']])
      await choose(b.row('W1AW')!, /Hide on every band/, /Rest of today/)
      await waitFor(() => expect(b.row('W1AW')).toBeNull())
      expect(loadScopedHides()[0].until).toBe(Date.UTC(2026, 11, 3, 0, 0, 0))
      expect(loadScopedHides()[0].until).toBe(endOfUtcDay(Date.UTC(2026, 11, 2, 23, 30, 0)))
      await act(async () => {
        vi.setSystemTime(Date.UTC(2026, 11, 2, 23, 59, 59))
        vi.advanceTimersByTime(0)
      })
      expect(b.row('W1AW'), '23:59:59Z: still hidden').toBeNull()
      await act(async () => {
        vi.advanceTimersByTime(30 * 60_000)
      })
      await waitFor(() => expect(b.row('W1AW')).not.toBeNull())
    })
  })
}
