// @vitest-environment jsdom
//
// #634 — A WATCH ENTRY'S COLOUR ON THE NEEDED BOARD, FT'S NEEDED BAND WIDGET AND THE BAND-MAP / SCOPE
// MARKS. #299 gave a watch entry a colour, and the Call Roster, Band Activity, the Stations list and
// Spots wear it; these four surfaces drew every watched station in the default lime because none of
// them looked the entry up. Each now asks the one matcher (`useWatchMatch`) and paints through the one
// token (`watchColorStyle` re-points `--need-watch`), so a pink entry is pink everywhere.
//
// What this holds, with an uncoloured entry as the control on every surface (it keeps the lime):
//   · the Needed board's watched row (and so its WATCH chip, which reads the row's token);
//   · FT's Needed band widget's watched card;
//   · the band map's watched spot (its tick and its label) and Band activity's;
//   · the Phone and CW scopes' watched spot tag, whose ink is the entry's colour token.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, render, cleanup } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'
import { BandMap } from './BandMap'
import { BandStrip } from './BandStrip'
import { saveWatchlist, type WatchFilter } from '../watchlist'
import { spotInk } from '../spectrum/scopeSpots'
import type { NeedAlert, NeedTag, SpotRow } from '../types'

vi.mock('../api', async (importOriginal) => (await import('../features/widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { WidgetView } from '../features/widgets/WidgetView'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { FtFrameProvider } from '../features/widgets/ft/ftFrame'

const PINK: WatchFilter = { id: 'w-pink', kind: 'call', value: 'W6E', color: 'pink' }
const PLAIN: WatchFilter = { id: 'w-plain', kind: 'call', value: 'K1ABC' }

beforeEach(() => {
  localStorage.clear()
  saveWatchlist([PINK, PLAIN])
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

const needWatchOf = (el: Element | null | undefined) => (el as HTMLElement | null)?.style.getPropertyValue('--need-watch') ?? null

const wanted = (call: string, tags: NeedTag[] = ['Wanted']): NeedAlert => ({
  call,
  entity: 'United States',
  band: '20m',
  zone: 4,
  tags,
  priority: 120,
  headline: '',
  mode: 'Digital',
  freqMhz: null,
})

const spot = (call: string, freqMhz: number): SpotRow => ({
  call,
  entity: 'United States',
  zone: 4,
  band: '20m',
  freqMhz,
  mode: 'Phone',
  spotter: 'W3LPL',
  corroborators: [],
  ageSecs: 10,
  comment: '',
  licensed: true,
})
const WATCHED_NEEDS = new Map<string, NeedTag>([['W6E', 'Wanted'], ['K1ABC', 'Wanted']])

describe('#634 the Needed board marks a watched station in its entry’s colour', () => {
  it('the watched row (and so its WATCH chip) wears the entry’s colour; an uncoloured entry keeps the lime', () => {
    const { container } = render(
      <NeededPanel alerts={[wanted('W6E'), wanted('K1ABC')]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />,
    )
    const row = (call: string) => [...container.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes(call)) as HTMLElement
    expect(row('W6E').classList.contains('need-watch')).toBe(true)
    expect(row('W6E').querySelector('.need-chip.need-watch')).not.toBeNull()
    expect(needWatchOf(row('W6E'))).toBe('var(--watch-pink)')
    expect(row('K1ABC').classList.contains('need-watch')).toBe(true)
    expect(needWatchOf(row('K1ABC'))).toBe('')
  })

  it('a row whose watch chip is not its lead still paints that chip in the entry’s colour', () => {
    const { container } = render(
      <NeededPanel alerts={[wanted('W6E', ['NewEntity', 'Wanted'])]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />,
    )
    const row = [...container.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes('W6E')) as HTMLElement
    expect(row.querySelector('.need-chip.need-watch')).not.toBeNull()
    expect(needWatchOf(row)).toBe('var(--watch-pink)')
  })
})

describe('#634 FT’s Needed band widget marks a watched station in its entry’s colour', () => {
  async function draw() {
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(
        <FtFrameProvider actions={{ onCall: () => {} }}>
          <WidgetView id="neededBand" instance="frame.neededBand" />
        </FtFrameProvider>,
      )
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    return r
  }
  const card = (c: HTMLElement, call: string) => [...c.querySelectorAll<HTMLElement>('.nb-card')].find((x) => x.textContent?.includes(call))

  it('the card wears the entry’s colour; an uncoloured entry keeps the lime', async () => {
    const call = FULL_FT.roster.stations[0].call
    saveWatchlist([{ ...PINK, value: call }])
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const r = await draw()
    expect(needWatchOf(card(r.container, call))).toBe('var(--watch-pink)')
    r.unmount()
    saveWatchlist([{ ...PLAIN, value: call }])
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const r2 = await draw()
    expect(card(r2.container, call)).toBeDefined()
    expect(needWatchOf(card(r2.container, call))).toBe('')
  })
})

describe('#634 the band map, Band activity and the scopes mark a watched spot in its entry’s colour', () => {
  const spots = [spot('W6E', 14.2), spot('K1ABC', 14.25)]

  it('the band map’s tick and label wear the entry’s colour; the control keeps the lime', () => {
    const { container } = render(
      <BandMap band="20m" dialMhz={14.2} txAllowed spots={spots} spotMode="Phone" needByCall={WATCHED_NEEDS} onWorkSpot={() => {}} />,
    )
    const label = (call: string) => [...container.querySelectorAll<HTMLElement>('.bandmap-spot')].find((b) => b.textContent?.includes(call))!
    const tick = (call: string) => label(call).parentElement!.querySelector('.bandmap-tick')
    expect(label('W6E').classList.contains('need-watch')).toBe(true)
    expect(needWatchOf(label('W6E'))).toBe('var(--watch-pink)')
    expect(needWatchOf(tick('W6E'))).toBe('var(--watch-pink)')
    expect(label('K1ABC').classList.contains('need-watch')).toBe(true)
    expect(needWatchOf(label('K1ABC'))).toBe('')
    expect(needWatchOf(tick('K1ABC'))).toBe('')
  })

  it('Band activity’s spot (and its tick inside it) wears the entry’s colour; the control keeps the lime', () => {
    const { container } = render(
      <BandStrip band="20m" dialMhz={14.2} txAllowed spots={spots} spotMode="Phone" needByCall={WATCHED_NEEDS} onWorkSpot={() => {}} />,
    )
    const flag = (call: string) => [...container.querySelectorAll<HTMLElement>('.bandstrip-spot')].find((b) => b.querySelector('.bandstrip-spot-call')?.textContent === call)!
    expect(flag('W6E').querySelector('.bandstrip-tick.need-watch')).not.toBeNull()
    expect(needWatchOf(flag('W6E'))).toBe('var(--watch-pink)')
    expect(needWatchOf(flag('K1ABC'))).toBe('')
  })

  it('a scope’s spot tag takes the entry’s colour token; the control keeps the lime, and another need its own', () => {
    const colourOf = (s: SpotRow) => (s.call === 'W6E' ? 'pink' : null)
    expect(spotInk(spot('W6E', 14.2), WATCHED_NEEDS, undefined, colourOf)).toBe('--watch-pink')
    expect(spotInk(spot('K1ABC', 14.25), WATCHED_NEEDS, undefined, colourOf)).toBe('--need-watch')
    // A watched station whose top need is another one is marked by that need, as the band map marks it.
    expect(spotInk(spot('W6E', 14.2), new Map([['W6E', 'NewEntity']]), undefined, colourOf)).toBe('--need-entity')
  })
})
