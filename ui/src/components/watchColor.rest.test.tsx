// @vitest-environment jsdom
//
// A WATCH ENTRY'S COLOUR ON THE STATION CARD, THE TWO CHASE BOXES AND CONNECT'S SELECTION. #299 gave a
// watch entry a colour and #634 carried it to the Needed board, the band map and the scopes; these four
// still drew a watched station's WATCH chip in the default lime because none of them looked the entry
// up. Each now asks the one matcher (`useWatchMatch`) and paints the chip through the one token
// (`watchColorStyle` re-points `--need-watch` on it), so a pink entry is pink here too.
//
// An uncoloured entry is the control on every surface (it keeps the lime). That the palette exists in
// both themes is held by watchColor.test.tsx.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { saveWatchlist, type WatchFilter } from '../watchlist'
import { CallCardView, type CallCardData } from './CallCard'
import { ChasePane } from './prop/ChasePane'
import { ChaseFeedPane } from './prop/ChaseFeedPane'
import { paneById } from './connect/panes'
import type { PaneContext } from './connect/paneContext'
import type { NeedAlert, NeedTag } from '../types'

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  rotatorBearingToCall: () => Promise.reject(new Error('unset')),
}))

const PINK: WatchFilter = { id: 'w-pink', kind: 'call', value: 'W6E', color: 'pink' }
const PLAIN: WatchFilter = { id: 'w-plain', kind: 'call', value: 'K1ABC' }

beforeEach(() => {
  localStorage.clear()
  saveWatchlist([PINK, PLAIN])
})
afterEach(cleanup)

const needWatchOf = (el: Element | null | undefined) => (el as HTMLElement | null)?.style.getPropertyValue('--need-watch') ?? null

describe('the station card’s WATCH chip wears the entry’s colour', () => {
  const card = (call: string, needs: NeedTag[] = ['Wanted']): CallCardData => ({
    call,
    book: null,
    looking: false,
    hist: null,
    stats: null,
    needs,
    spot: null,
    aim: undefined,
    band: '20m',
    mode: 'SSB',
    nowMs: 0,
  })
  const chip = (c: HTMLElement) => c.querySelector('.callcard-needs .need-chip.need-watch')

  it('pink for a pink entry; an uncoloured entry keeps the lime', () => {
    const pink = render(<CallCardView data={card('W6E')} onClose={() => {}} />)
    expect(chip(pink.container)).not.toBeNull()
    expect(needWatchOf(chip(pink.container))).toBe('var(--watch-pink)')
    pink.unmount()
    const plain = render(<CallCardView data={card('K1ABC')} onClose={() => {}} />)
    expect(chip(plain.container)).not.toBeNull()
    expect(needWatchOf(chip(plain.container))).toBe('')
  })

  it('only the WATCH chip takes it: another need’s chip on the same card keeps its own colour', () => {
    const { container } = render(<CallCardView data={card('W6E', ['NewEntity', 'Wanted'])} onClose={() => {}} />)
    expect(needWatchOf(container.querySelector('.callcard-needs .need-chip.need-entity'))).toBe('')
    expect(needWatchOf(container.querySelector('.callcard-needs .need-chip.need-watch'))).toBe('var(--watch-pink)')
  })
})

const wanted = (call: string, tags: NeedTag[] = ['Wanted']): NeedAlert =>
  ({
    call,
    entity: 'United States',
    band: '20m',
    zone: 4,
    tags,
    priority: 120,
    headline: 'needed',
    mode: 'Digital',
    exactMode: 'FT8',
    freqMhz: 14.074,
  }) as NeedAlert

function chaseCtx(...alerts: NeedAlert[]): PaneContext {
  return {
    myGrid: 'JO21EV',
    entityCentroids: new Map(),
    needAlerts: alerts,
    bandOutlook: null,
    prop: null,
    dxpedWindows: new Map(),
    onSelectCall: () => {},
  } as unknown as PaneContext
}

const chaseChip = (c: HTMLElement, call: string) =>
  [...c.querySelectorAll<HTMLElement>('.chase-row')].find((r) => r.querySelector('.chase-call')?.textContent === call)?.querySelector('.need-chip.need-watch')

describe.each([
  ['the Chase box', ChasePane],
  ['the Chase feed', ChaseFeedPane],
])('%s’s WATCH chip wears the entry’s colour', (_name, Pane) => {
  it('pink for a pink entry; an uncoloured entry keeps the lime', () => {
    const { container } = render(<Pane ctx={chaseCtx(wanted('W6E'), wanted('K1ABC'))} />)
    expect(chaseChip(container, 'W6E') ?? null).not.toBeNull()
    expect(needWatchOf(chaseChip(container, 'W6E'))).toBe('var(--watch-pink)')
    expect(chaseChip(container, 'K1ABC') ?? null).not.toBeNull()
    expect(needWatchOf(chaseChip(container, 'K1ABC'))).toBe('')
  })
})

describe('Connect’s selection WATCH chip wears the entry’s colour', () => {
  const selection = (call: string) =>
    ({
      selectedCall: call,
      needByCall: new Map<string, NeedTag>([[call, 'Wanted']]),
      selSpot: null,
      selDxped: null,
      selStation: null,
      selDxpedWindow: null,
      selGrid: null,
      myGrid: 'JO21EV',
      entityCentroids: new Map(),
      onSelectCall: () => {},
    }) as unknown as PaneContext
  const draw = (call: string) => render(<>{paneById('selection')!.expert!(selection(call))}</>)
  const chip = (c: HTMLElement) => c.querySelector('.cs-head .need-chip.need-watch')

  it('pink for a pink entry; an uncoloured entry keeps the lime', () => {
    const pink = draw('W6E')
    expect(chip(pink.container)).not.toBeNull()
    expect(needWatchOf(chip(pink.container))).toBe('var(--watch-pink)')
    pink.unmount()
    const plain = draw('K1ABC')
    expect(chip(plain.container)).not.toBeNull()
    expect(needWatchOf(chip(plain.container))).toBe('')
  })
})
