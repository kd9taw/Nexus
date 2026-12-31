// @vitest-environment jsdom
//
// CONDITIONS' OWN WORK BUTTONS HAND UP THE SKIMMER'S WORD (#823): the selected spot's card, the Chase box and the
// Chase feed. What a click does with it is App.skimmedSpots.test.tsx's.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { NeedAlert } from '../../types'
import type { PaneContext } from './paneContext'
import { paneById } from './panes'
import { ChasePane } from '../prop/ChasePane'
import { ChaseFeedPane } from '../prop/ChaseFeedPane'

vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(
    Object.entries(actual).map(([k, v]) => [k, typeof v === 'function' ? vi.fn(async () => null) : v]),
  )
})

const onWorkSpot = vi.fn()
function ctx(over: Partial<PaneContext>): PaneContext {
  return {
    myGrid: 'EN52', entityCentroids: new Map(), needAlerts: [], bandOutlook: null, prop: null, needByCall: new Map(),
    dxpedWindows: new Map(), onSelectCall: () => {}, onWorkSpot, selStation: null, selSpot: null, selDxped: null,
    ...over,
  } as unknown as PaneContext
}
const need = (over: Partial<NeedAlert>) =>
  ({
    call: 'HI3K', entity: '', band: '40m', zone: 8, tags: ['NewBand'], priority: 90, headline: '', mode: 'RTTY',
    exactMode: 'RTTY', freqMhz: 7.0898, rule: 'cluster', ...over,
  }) as NeedAlert
const dot = {
  call: 'HI3K', lat: 0, lon: 0, band: '40m', heardMe: false, ageSecs: 30, time: 0, approx: true, freqMhz: 7.0898,
  mode: 'Phone',
}

afterEach(() => {
  cleanup()
  onWorkSpot.mockClear()
})

describe('a Work button of Conditions', () => {
  it("the selected spot's card shows the skimmer's word and hands it up beside the guess", () => {
    const card = (selSpot: object) => render(<>{paneById('selection')!.expert(ctx({ selectedCall: 'HI3K', selSpot } as never))}</>)
    card({ ...dot, skimmed: 'RTTY' })
    expect(document.querySelector('.cs-spot')!.textContent).toContain('40m RTTY')
    fireEvent.click(document.querySelector('.cs-work')!)
    cleanup()
    card(dot)
    expect(document.querySelector('.cs-spot')!.textContent).toContain('40m Phone')
    fireEvent.click(document.querySelector('.cs-work')!)
    expect(onWorkSpot.mock.calls.map(([w]) => [w.mode, w.skimmed])).toEqual([['Phone', 'RTTY'], ['Phone', undefined]])
  })

  it.each([['the Chase box', ChasePane], ['the Chase feed', ChaseFeedPane]] as const)(
    "%s hands up the word of a spot from the feed, and of no other source's row",
    (_name, Pane) => {
      for (const over of [{}, { mode: 'CW', exactMode: 'CW' }, { rule: 'nearRx' }, { mode: 'Digital', exactMode: null }]) {
        render(<Pane ctx={ctx({ needAlerts: [need(over)] })} />)
        fireEvent.click(document.querySelector('.chase-work')!)
        cleanup()
      }
      // A CW row's mode IS the word, not what the frequency says: it goes without a guess, and the station decides.
      expect(onWorkSpot.mock.calls.map(([w]) => [w.mode, w.skimmed ?? null])).toEqual([
        ['RTTY', 'RTTY'], [null, 'CW'], ['RTTY', null], ['Digital', null],
      ])
    },
  )
})
