// @vitest-environment jsdom
//
// NEEDED ON THIS BAND: a double-click works the card its FIRST click landed on, and no other.
//
// The first click selects the station, the callsign card opens above the list and the list moves down, so the
// second click lands one card up, and from the first card on the list's title bar. The station above was CALLED on the air. jsdom has no boxes, so each test says
// where the second click landed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { publishFtSlices, type FtSlices } from '../../selfFed/ft'
import { WidgetView } from '../WidgetView'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets.testkit'
import { clearWidgetSelection, widgetSelection } from '../selectionBus'
import { FtFrameProvider } from './ftFrame'

vi.setConfig({ testTimeout: 60_000 })

const ALERT = FULL_FT.needs.needAlertsByCall!.get('K1CW')![0]
/** The slices with these stations heard and needed, the first the most wanted. */
const heard = (calls: string[]): FtSlices => ({
  ...FULL_FT,
  roster: { ...FULL_FT.roster, stations: calls.map((call, i) => ({ ...FULL_FT.roster.stations[0], call, freqHz: 500 + i })) },
  needs: { ...FULL_FT.needs, needAlertsByCall: new Map(calls.map((call, i) => [call, [{ ...ALERT, call, priority: 90 - i }]])) },
})

beforeEach(() => {
  localStorage.clear()
  clearWidgetSelection()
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

async function draw() {
  const onCall = vi.fn(), outsideDouble = vi.fn()
  resetWidgetStores(FULL_LENT, FULL_FEEDS, heard(['K1AA', 'K2BB', 'K3CC']))
  const r = render(
    <div onDoubleClick={outsideDouble}>
      <button type="button">elsewhere</button>
      <FtFrameProvider actions={{ onCall }}>
        <WidgetView id="neededBand" instance="frame.neededBand" />
      </FtFrameProvider>
    </div>,
  )
  for (let i = 0; i < 4; i++) await act(async () => {})
  const card = (call: string) => {
    const el = [...r.container.querySelectorAll<HTMLElement>('.nb-card')].find((x) => x.textContent?.includes(call))
    expect(el, `no card for ${call}`).toBeDefined()
    return el!
  }
  const feed = (calls: string[]) => act(async () => publishFtSlices(heard(calls)))
  return {
    onCall, outsideDouble, card, feed,
    list: () => r.container.querySelector<HTMLElement>('.nb-list')!,
    header: () => r.container.querySelector<HTMLElement>('.needed-band h2')!,
    elsewhere: () => r.getByText('elsewhere'),
    called: () => onCall.mock.calls.map((c) => c[0]),
  }
}
/** One press and release, as the browser counts them (`n` = 2 is the second click of a double-click). */
const press = async (el: Element, n: 1 | 2) =>
  act(async () => {
    fireEvent.mouseDown(el, { detail: n })
    fireEvent.mouseUp(el, { detail: n })
    fireEvent.click(el, { detail: n })
    if (n === 2) fireEvent.doubleClick(el, { detail: n })
  })

describe('a double-click on a needed card works the card its first click landed on', () => {
  it('the list moved between the clicks: the first card is called, once, and stays selected', async () => {
    const d = await draw()
    await press(d.card('K2BB'), 1)
    await press(d.card('K1AA'), 2)
    expect(d.called()).toEqual(['K2BB'])
    expect(d.onCall.mock.calls[0][4]).toBe(501)
    expect(widgetSelection().station).toBe('K2BB')
  })

  it('a still double-click calls its own card', async () => {
    const d = await draw()
    await press(d.card('K2BB'), 1)
    await press(d.card('K2BB'), 2)
    expect(d.called()).toEqual(['K2BB'])
  })

  it.each(['header', 'list'] as const)('the second click landed on the %s: the first card is called, and nothing else acts', async (where) => {
    const d = await draw()
    await press(d.card('K1AA'), 1)
    await press(d[where](), 2)
    expect(d.called()).toEqual(['K1AA'])
    expect(d.outsideDouble).not.toHaveBeenCalled()
  })

  it('the feed re-sorted the cards between the clicks: the first card is called', async () => {
    const d = await draw()
    await press(d.card('K2BB'), 1)
    await d.feed(['K9NEW', 'K3CC', 'K2BB', 'K1AA'])
    await press(d.card('K9NEW'), 2)
    expect(d.called()).toEqual(['K2BB'])
  })

  it.each(['K1AA', null])('the first card left the list between the clicks: nobody is called (second click on %s)', async (under) => {
    const d = await draw()
    await press(d.card('K2BB'), 1)
    await d.feed(['K1AA', 'K3CC'])
    await press(under ? d.card(under) : d.header(), 2)
    expect(d.called()).toEqual([])
  })
})

describe('what is not a double-click on a card calls nobody', () => {
  it('two separate clicks on two cards select, and no more', async () => {
    const d = await draw()
    await press(d.card('K2BB'), 1)
    await press(d.card('K1AA'), 1)
    expect(d.called()).toEqual([])
    expect(widgetSelection().station).toBe('K1AA')
  })

  it('a double-click begun off the list whose second click lands on a card', async () => {
    const d = await draw()
    await press(d.card('K2BB'), 1)
    await press(d.elsewhere(), 1)
    await press(d.card('K1AA'), 2)
    expect(d.called()).toEqual([])
  })

  it('a double-click on the title bar itself is left to the frame', async () => {
    const d = await draw()
    await press(d.card('K2BB'), 1)
    await press(d.header(), 1)
    await press(d.header(), 2)
    expect(d.called()).toEqual([])
    expect(d.outsideDouble).toHaveBeenCalledTimes(1)
  })
})
