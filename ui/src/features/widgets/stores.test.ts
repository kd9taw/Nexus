// THE WIDGETS' STORES: the per-instance settings (features/widgets/settings), the selection bus
// (features/widgets/selectionBus) and the App-lent adapter (features/widgets/appLent), as pure stores.
import { afterEach, describe, expect, it } from 'vitest'
import {
  WIDGET_DEFAULT_SETTINGS,
  clearWidgetSettings,
  coerceWidgetSettings,
  hydrateWidgetSettings,
  serializeWidgetSettings,
  setWidgetSettings,
  widgetSettings,
} from './settings'
import { clearWidgetSelection, selectBand, selectStation, toggleBand, widgetSelection } from './selectionBus'
import { appLentWidgetData, lendAppWidgetData } from './appLent'
import { BOX_SCALE_MAX, BOX_SCALE_MIN } from '../panelState'

afterEach(() => {
  hydrateWidgetSettings(null)
  clearWidgetSelection()
  lendAppWidgetData(null)
})

describe('per-instance settings', () => {
  it('an instance never written reads as its defaults, and two instances keep their own', () => {
    expect(widgetSettings('a')).toEqual(WIDGET_DEFAULT_SETTINGS)
    setWidgetSettings('a', { textScale: 1.2 })
    expect(widgetSettings('a').textScale).toBe(1.2)
    expect(widgetSettings('b').textScale).toBe(1)
  })

  it('clamps the text size into the A− / A+ range, rounded to the hundredth, as a Conditions box does', () => {
    setWidgetSettings('a', { textScale: 9 })
    expect(widgetSettings('a').textScale).toBe(BOX_SCALE_MAX)
    setWidgetSettings('a', { textScale: 0.1 })
    expect(widgetSettings('a').textScale).toBe(BOX_SCALE_MIN)
    setWidgetSettings('a', { textScale: 1.1 + 0.1 + 0.1 })
    expect(widgetSettings('a').textScale).toBe(1.3)
  })

  it('stores nothing at the default, so an untouched placement serialises to nothing', () => {
    setWidgetSettings('a', { textScale: 1.3 })
    setWidgetSettings('b', { textScale: 1 })
    expect(serializeWidgetSettings()).toEqual({ a: { textScale: 1.3 } })
    setWidgetSettings('a', { textScale: 1 })
    expect(serializeWidgetSettings()).toEqual({})
  })

  it('round-trips through a board file, and clamps or drops whatever a file holds', () => {
    setWidgetSettings('a', { textScale: 1.4 })
    const saved = JSON.parse(JSON.stringify(serializeWidgetSettings()))
    hydrateWidgetSettings(null)
    expect(serializeWidgetSettings()).toEqual({})
    hydrateWidgetSettings(saved)
    expect(widgetSettings('a').textScale).toBe(1.4)
    hydrateWidgetSettings({ a: { textScale: 7, ptt: true }, b: 'junk', c: { textScale: -1 }, d: { textScale: '1.2' } })
    expect(serializeWidgetSettings()).toEqual({ a: { textScale: BOX_SCALE_MAX } })
    expect(coerceWidgetSettings(undefined)).toEqual({})
    hydrateWidgetSettings([1, 2])
    expect(serializeWidgetSettings()).toEqual({})
  })

  it('drops a value at ITS WIDGET’S default, in a set and in a load, and keeps one off it', () => {
    const big = { textScale: 1.2 }
    setWidgetSettings('a', { textScale: 1.2 }, big)
    expect(serializeWidgetSettings()).toEqual({})
    expect(widgetSettings('a', big).textScale).toBe(1.2)
    // 1 is off this widget's default, so it is kept (it would be dropped for the shared default).
    setWidgetSettings('a', { textScale: 1 }, big)
    expect(serializeWidgetSettings()).toEqual({ a: { textScale: 1 } })
    hydrateWidgetSettings({ a: { textScale: 1.2 }, b: { textScale: 1.2 }, c: { textScale: 1 } }, (i) => (i === 'b' ? WIDGET_DEFAULT_SETTINGS : big))
    expect(serializeWidgetSettings()).toEqual({ b: { textScale: 1.2 }, c: { textScale: 1 } })
  })

  it('loads plain objects only: an array or a class instance is junk, at the top and per record', () => {
    class Rec {
      textScale = 1.3
    }
    hydrateWidgetSettings(Object.assign([], { a: { textScale: 1.3 } }))
    expect(serializeWidgetSettings()).toEqual({})
    hydrateWidgetSettings(new Map([['a', { textScale: 1.3 }]]))
    expect(serializeWidgetSettings()).toEqual({})
    hydrateWidgetSettings({ a: new Rec(), b: [1.3], c: Object.assign(Object.create(null), { textScale: 1.3 }) })
    expect(serializeWidgetSettings()).toEqual({ c: { textScale: 1.3 } })
  })

  it('forgets an instance that left its board', () => {
    setWidgetSettings('a', { textScale: 1.3 })
    clearWidgetSettings('a')
    expect(widgetSettings('a').textScale).toBe(1)
  })
})

describe('the selection bus', () => {
  it('holds one station and one band, and a band toggles', () => {
    expect(widgetSelection()).toEqual({ station: null, band: null })
    selectStation('K1CW')
    toggleBand('20m')
    expect(widgetSelection()).toEqual({ station: 'K1CW', band: '20m' })
    toggleBand('20m')
    expect(widgetSelection().band).toBeNull()
    selectBand('40m')
    toggleBand('15m')
    expect(widgetSelection().band).toBe('15m')
    selectStation(null)
    expect(widgetSelection()).toEqual({ station: null, band: '15m' })
  })

  it('answers the same object until something changes (what useSyncExternalStore needs)', () => {
    selectStation('K1CW')
    const a = widgetSelection()
    selectStation('K1CW')
    expect(widgetSelection()).toBe(a)
    selectStation('W1AW')
    expect(widgetSelection()).not.toBe(a)
  })
})

describe('the App-lent adapter', () => {
  it('lends nothing until something is lent, and answers what was lent', () => {
    expect(appLentWidgetData()).toBeNull()
    const lent = { myGrid: 'EN52', myCall: '', theme: 'dark' as const, stations: [], prop: null, needByCall: new Map() }
    lendAppWidgetData(lent)
    expect(appLentWidgetData()).toBe(lent)
  })
})
