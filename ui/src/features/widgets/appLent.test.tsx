// @vitest-environment jsdom
//
// WHAT APP LENDS THE WIDGETS (features/widgets/appLent): staged during App's render, told to readers at
// commit, and THE SAME OBJECT FOR AS LONG AS NOTHING IN IT CHANGED.
//
// App builds its box source afresh on every render, and it renders on every 300 ms snapshot poll. A widget
// re-renders when the lent object is a new one (identity is the change signal), so a host that lent each
// fresh object would re-render every box on every board three times a second. The lend keeps the object it
// last lent while the new one is equal to it in value (handlers and maps by identity), and hands that one on.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { appLentWidgetData, lendAppWidgetData, stageAppWidgetData, useAppLentWidgetData, type AppLentWidgetData } from './appLent'
import { useCommitSlices } from '../selfFed/sliceStore'

afterEach(() => {
  cleanup()
  lendAppWidgetData(null)
})

const work = () => {}
// App memoises its need map (a Map is compared by identity, as a handler is).
const NEEDS = new Map([['K1CW', 'NewBand' as never]])
const lent = (over: Partial<AppLentWidgetData> = {}): AppLentWidgetData => ({
  myGrid: 'EN52',
  myCall: '',
  theme: 'dark',
  stations: [{ call: 'K1CW', grid: 'FN42', snr: -8 } as never],
  prop: null,
  needByCall: NEEDS,
  rigBand: '20m',
  onWorkSpot: work,
  ...over,
})

describe('the lend keeps its object while nothing in it changed', () => {
  it('a fresh object equal in value is the SAME lend: the object, its lists and its handlers as they were', () => {
    const first = lent()
    stageAppWidgetData(first)
    expect(appLentWidgetData()).toBe(first)
    // App's next render: every part rebuilt, nothing different.
    stageAppWidgetData(lent())
    expect(appLentWidgetData(), 'an unchanged lend was replaced by its copy').toBe(first)
    for (let i = 0; i < 20; i++) stageAppWidgetData(lent())
    expect(appLentWidgetData()).toBe(first)
  })

  it('a change in any value is a new lend', () => {
    const first = lent()
    stageAppWidgetData(first)
    for (const next of [lent({ rigBand: '40m' }), lent({ stations: [] }), lent({ myGrid: 'EN61' }), lent({ theme: 'light' }), lent({ needByCall: new Map() }), lent({ amp: { model: '13K' } as never })]) {
      stageAppWidgetData(first)
      stageAppWidgetData(next)
      expect(appLentWidgetData(), JSON.stringify(Object.keys(next))).toBe(next)
    }
  })

  it('a handler is compared by identity: a new handler is a new lend (a kept one must be the one App would pass now)', () => {
    const first = lent()
    stageAppWidgetData(first)
    const next = lent({ onWorkSpot: () => {} })
    stageAppWidgetData(next)
    expect(appLentWidgetData()).toBe(next)
  })

  it('withdrawing is null, and lending again starts over', () => {
    stageAppWidgetData(lent())
    stageAppWidgetData(null)
    expect(appLentWidgetData()).toBeNull()
    const again = lent()
    stageAppWidgetData(again)
    expect(appLentWidgetData()).toBe(again)
  })
})

describe('readers are told at commit, and only of a change', () => {
  let renders = 0
  let seen: AppLentWidgetData | null = null
  function Reader() {
    seen = useAppLentWidgetData()
    renders++
    return null
  }
  /** App's side: stages during its render, commits after it (features/selfFed/sliceStore). */
  function Host({ data }: { data: AppLentWidgetData | null }) {
    useCommitSlices()
    stageAppWidgetData(data)
    return null
  }

  it('a reader that sat App\'s render out is woken by a changed lend, and not by an equal one', async () => {
    renders = 0
    // The reader stands OUTSIDE the host, so the host's render does not render it: only the commit can.
    const reader = render(<Reader />)
    const host = render(<Host data={lent()} />)
    await act(async () => {})
    expect(seen?.rigBand).toBe('20m')
    const settled = renders
    // Three polls that change nothing: no render of the reader at all.
    for (let i = 0; i < 3; i++) {
      host.rerender(<Host data={lent()} />)
      await act(async () => {})
    }
    expect(renders, 'an unchanged lend re-rendered its reader').toBe(settled)
    host.rerender(<Host data={lent({ rigBand: '40m' })} />)
    await act(async () => {})
    expect(seen?.rigBand).toBe('40m')
    expect(renders).toBeGreaterThan(settled)
    reader.unmount()
  })

  it('lendAppWidgetData (a test host, outside a render) tells readers at once', async () => {
    render(<Reader />)
    const data = lent()
    act(() => lendAppWidgetData(data))
    expect(seen).toBe(data)
    act(() => lendAppWidgetData(null))
    expect(seen).toBeNull()
  })
})
