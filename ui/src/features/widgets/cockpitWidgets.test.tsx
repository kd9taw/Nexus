// @vitest-environment jsdom
//
// THE COCKPIT LIST IN THE REGISTRY (features/widgets/cockpitWidgets, features/widgets/registry):
//   · the registry is the shared list and the cockpit list, in that order, and the board catalogue is
//     built from it with each entry's own frames, transmit class and sizes;
//   · a cockpit widget that starts a transmission stands only in the operating frames it lists;
//   · whatever the board catalogue would refuse is left out of the registry at import, never thrown, and
//     the catalogue refuses it loudly — by type first, where the entry is written in code;
//   · a cockpit widget draws through its own component, handed its instance and nothing else, with
//     nothing lent by App.
// The real cockpit list is swapped for a planted one here, so each rule is read on an entry that exists. The
// planted entries carry ids the placeable manifest has (FT's roster, a sender; the callsign card), because a
// panel the manifest does not list is not a widget at all (placeable.manifest.test.ts holds that rule).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('./cockpitWidgets', () => ({
  COCKPIT_WIDGETS: [
    {
      id: 'callRoster',
      title: () => `Planted feed ${plantedTitleSuffix}`,
      role: 'fill',
      weight: 2,
      minWidthEm: 24,
      minHeightEm: 8,
      usefulWidthEm: 52,
      frames: ['ft'],
      transmits: 'starts',
      remote: false,
      defaults: { textScale: 1 },
      links: { reads: ['station'], publishes: ['station'] },
      component: ({ instance, ...rest }: { instance: string }) => (
        <p data-planted={instance} data-extra={Object.keys(rest).join(',')}>
          planted
        </p>
      ),
    },
    {
      id: 'recall',
      title: () => 'Planted card',
      role: 'content',
      frames: 'any',
      transmits: 'never',
      remote: true,
      defaults: { textScale: 1 },
      links: { reads: ['station'], publishes: [] },
      component: () => <p>card</p>,
    },
  ],
}))

let plantedTitleSuffix = 'A'

import { SHARED_PANES } from '../sharedPanes'
import { boardCatalog, widgetAllowed } from '../boards/boardSchema'
import { WIDGETS, WIDGET_CATALOG, boardSpecOf, buildWidgets, excludedWidgetIds, widgetById, type ListNamesNoStopControl } from './registry'
import type { CockpitWidgetDef } from './cockpitWidgets'
import { WidgetView } from './WidgetView'
import { lendAppWidgetData } from './appLent'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const BASE = {
  title: () => 'x',
  role: 'fill',
  weight: 1,
  remote: false,
  defaults: { textScale: 1 },
  links: { reads: [], publishes: [] },
  component: () => null,
} as const

/** A cockpit entry as the list would hold it; the casts plant what the type refuses. */
const def = (over: Record<string, unknown>) => ({ ...BASE, frames: ['ft'], transmits: 'starts', ...over }) as unknown as CockpitWidgetDef

describe('the registry is the shared list, then the cockpit list', () => {
  it('holds both, in order, and leaves nothing out', () => {
    expect(WIDGETS.map((w) => w.id)).toEqual([...SHARED_PANES.map((p) => p.id), 'callRoster', 'recall'])
    expect(excludedWidgetIds()).toEqual([])
    expect(WIDGETS.slice(0, SHARED_PANES.length).every((w) => w.source === 'box')).toBe(true)
    expect(WIDGETS.slice(SHARED_PANES.length).every((w) => w.source === 'cockpit')).toBe(true)
  })

  it('carries a cockpit entry’s own title (live), role, sizes, frames, transmit class and links', () => {
    const w = widgetById('callRoster')!
    expect(w).toMatchObject({
      source: 'cockpit',
      role: 'fill',
      weight: 2,
      minWidthEm: 24,
      minHeightEm: 8,
      usefulWidthEm: 52,
      frames: ['ft'],
      transmits: 'starts',
      remote: false,
      links: { reads: ['station'], publishes: ['station'] },
    })
    expect(w.title).toBe('Planted feed A')
    plantedTitleSuffix = 'B'
    expect(w.title, 'the title is read at every access (it follows the language)').toBe('Planted feed B')
    // A strip with no sizes of its own names none: the engine's stock applies.
    const card = widgetById('recall')!
    expect([card.minWidthEm, card.minHeightEm, card.usefulWidthEm]).toEqual([undefined, undefined, undefined])
  })
})

describe('the board catalogue is the registry’s', () => {
  it('has every widget, each as the board engine reads it', () => {
    expect(WIDGET_CATALOG.ids).toEqual(WIDGETS.map((w) => w.id))
    expect(WIDGET_CATALOG.get('callRoster')).toEqual({ id: 'callRoster', role: 'fill', frames: ['ft'], transmits: 'starts', minWidthEm: 24, minHeightEm: 8, usefulWidthEm: 52, options: [] })
    // A shared box declares the text size and what a Conditions board stores for it (features/widgets/palette); a
    // cockpit's own pane declares no option.
    expect(WIDGET_CATALOG.get('clock')).toEqual({ id: 'clock', role: 'content', frames: 'any', transmits: 'never', options: [{ key: 'textScale', kind: 'scale', default: 1, min: 0.8, max: 1.6, step: 0.1, portable: true }, { key: 'tabs', kind: 'ids', default: null, max: 16, portable: true }, { key: 'shown', kind: 'id', default: null, portable: true }] })
  })

  it('stands a sender only in the operating frames it lists; a never-widget anywhere, a free board included', () => {
    const feed = WIDGET_CATALOG.get('callRoster')!
    expect(widgetAllowed(feed, 'ft')).toBe(true)
    expect(widgetAllowed(feed, 'phone')).toBe(false)
    expect(widgetAllowed(feed, 'free')).toBe(false)
    const card = WIDGET_CATALOG.get('recall')!
    expect(['ft', 'phone', 'free'].map((f) => widgetAllowed(card, f as 'ft'))).toEqual([true, true, true])
  })

  it('FIRES: a planted sender with frames "any" makes the catalogue throw', () => {
    const anyFrame = { ...boardSpecOf(widgetById('callRoster')!), frames: 'any' as const }
    expect(() => boardCatalog([...WIDGETS.map(boardSpecOf).filter((s) => s.id !== 'callRoster'), anyFrame])).toThrow(/operating frames/)
  })
})

describe('what the catalogue would refuse is left out of the registry, never thrown', () => {
  const PLANTS: Array<[string, CockpitWidgetDef]> = [
    ['a sender standing in any frame', def({ id: 'anyFrame', frames: 'any' })],
    ['a sender standing in no frame', def({ id: 'noFrame', frames: [] })],
    ['a sender on a free board', def({ id: 'freeFrame', frames: ['free'] })],
    ['a stop word', def({ id: 'stopTx' })],
    ['another stop word, cased', def({ id: 'PTT', transmits: 'never', frames: 'any' })],
    ['a part of the frame’s transmit chrome', def({ id: 'txDock', transmits: 'never', frames: 'any' })],
    ['an id the shared list has', def({ id: 'clock', transmits: 'never', frames: 'any' })],
    ['not a widget id', def({ id: '9lives', transmits: 'never', frames: 'any' })],
    ['a size that is not a size', def({ id: 'stations', minWidthEm: 0 })],
    ['a sender its frame does not list', def({ id: 'madeUpFeed' })],
    ['a panel the placeable manifest does not list', def({ id: 'unlistedCard', transmits: 'never', frames: 'any' })],
  ]

  it('leaves out each plant, reports each once, throws nothing, and keeps every good entry', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const good = def({ id: 'rxfreq' })
    let built!: ReturnType<typeof buildWidgets>
    expect(() => (built = buildWidgets(SHARED_PANES, [good, ...PLANTS.map(([, d]) => d)]))).not.toThrow()
    expect(built.excluded).toEqual(PLANTS.map(([, d]) => d.id))
    expect(built.widgets.map((w) => w.id)).toEqual([...SHARED_PANES.map((p) => p.id), 'rxfreq'])
    expect(errors).toHaveBeenCalledTimes(PLANTS.length)
    // So a catalogue built from what was kept cannot throw.
    expect(() => boardCatalog(built.widgets.map(boardSpecOf))).not.toThrow()
    // CONTROL: each plant, handed to the catalogue directly, is refused there.
    // (All but the duplicate, which is a fault of the list, and the unlisted panel, which the manifest refuses.)
    for (const [why, d] of PLANTS.filter(([, d]) => d.id !== 'clock' && d.id !== 'unlistedCard')) {
      expect(() => boardCatalog([{ id: d.id, role: 'fill', frames: d.frames, transmits: d.transmits, ...(d.minWidthEm !== undefined ? { minWidthEm: d.minWidthEm } : {}) }]), why).toThrow()
    }
    expect(() => boardCatalog(buildWidgets(SHARED_PANES, []).widgets.map(boardSpecOf).concat({ id: 'clock', role: 'fill', frames: 'any', transmits: 'never' }))).toThrow(/twice/)
  })

  it('by type: a sender with no operating frame, and a stop-word id in a list, do not compile', () => {
    const ok: CockpitWidgetDef = { ...BASE, id: 'fine', frames: ['ft', 'tempo'], transmits: 'starts' }
    const never: CockpitWidgetDef = { ...BASE, id: 'fine2', frames: 'any', transmits: 'never' }
    // @ts-expect-error a sender cannot stand in any frame
    const any: CockpitWidgetDef = { ...BASE, id: 'bad', frames: 'any', transmits: 'starts' }
    // @ts-expect-error a sender lists at least one frame
    const none: CockpitWidgetDef = { ...BASE, id: 'bad', frames: [], transmits: 'starts' }
    // @ts-expect-error a sender's frames are operating frames
    const free: CockpitWidgetDef = { ...BASE, id: 'bad', frames: ['free'], transmits: 'starts' }
    const fine: ListNamesNoStopControl<readonly [{ id: 'callRoster' }, { id: 'rxfreq' }]> = true
    // @ts-expect-error a stop-word id in a source list fails the compile-time guard
    const planted: ListNamesNoStopControl<readonly [{ id: 'callRoster' }, { id: 'Stop_TX' }]> = true
    void [ok, never, any, none, free, fine, planted]
    expect(ok.frames).toEqual(['ft', 'tempo'])
  })
})

describe('a cockpit widget draws through its own component', () => {
  it('handed its instance and nothing else, in the widget frame, with nothing lent by App', () => {
    lendAppWidgetData(null)
    const { container } = render(<WidgetView id="callRoster" instance="board.feed" />)
    const frame = container.querySelector('.pane-frame[data-widget="callRoster"][data-slot="board.feed"] > .pane-body > p')
    expect(frame, 'the cockpit widget drew nothing without lent data').not.toBeNull()
    expect(frame!.getAttribute('data-planted')).toBe('board.feed')
    expect(frame!.getAttribute('data-extra'), 'the component was handed more than its instance').toBe('')
  })

  it('a box still draws nothing while App lends nothing (never a made-up station)', () => {
    lendAppWidgetData(null)
    expect(render(<WidgetView id="clock" instance="a" />).container.innerHTML).toBe('')
  })
})
