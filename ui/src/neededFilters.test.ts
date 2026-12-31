import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  filterAlerts,
  ageLabel,
  DEFAULT_FILTERS,
  ALL_MODES_ON,
  type NeededFilters,
  type ModeClass,
  type ModeSet,
} from './neededFilters'
import type { NeedAlert } from './types'

function a(call: string, tags: NeedAlert['tags'], band: string, mode: string): NeedAlert {
  return {
    call, entity: 'Test', band, zone: 14, tags, priority: 100,
    headline: `${call} on ${band}`, mode, freqMhz: null,
  }
}

const ALERTS: NeedAlert[] = [
  a('3Y0J',  ['NewEntity'],          '20m', 'Digital'),
  a('JA1X',  ['NewBand'],            '40m', 'Digital'),
  a('VK2AB', ['NewMode'],            '15m', 'CW'),
  a('W1AW',  ['Confirm'],            '20m', 'Phone'),
  a('K7RX',  ['NewEntity', 'Dxped'], '10m', 'CW'),
  a('K1ABC', ['Pota'],               '20m', 'Phone'), // backend emits Phone (not raw "SSB")
  a('W7B',   ['Sota'],               '40m', 'CW'),
]

describe('filterAlerts — needType', () => {
  it('all: returns every alert', () => {
    expect(filterAlerts(ALERTS, { ...DEFAULT_FILTERS })).toHaveLength(7)
  })

  it('atno: returns only NewEntity rows', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: ['atno'] })
    expect(r.map((a) => a.call)).toEqual(['3Y0J', 'K7RX'])
  })

  it('newBand: returns only NewBand rows', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: ['newBand'] })
    expect(r.map((a) => a.call)).toEqual(['JA1X'])
  })

  it('newMode: returns only NewMode rows', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: ['newMode'] })
    expect(r.map((a) => a.call)).toEqual(['VK2AB'])
  })

  it('newGrid: returns nothing (no NewGrid tag yet)', () => {
    expect(filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: ['newGrid'] })).toHaveLength(0)
  })

  // A live WWFF activator is its own chip on the Needed board, never filed under POTA: the WWFF
  // chip finds it, and the POTA and SOTA chips do not.
  it('wwff: returns only Wwff-tagged rows, and pota/sota never do', () => {
    const rows = [...ALERTS, a('DL0XYZ', ['Wwff'], '20m', 'Phone')]
    expect(filterAlerts(rows, { ...DEFAULT_FILTERS, needTypes: ['wwff'] }).map((x) => x.call)).toEqual(['DL0XYZ'])
    expect(filterAlerts(rows, { ...DEFAULT_FILTERS, needTypes: ['pota', 'sota'] }).map((x) => x.call)).toEqual(['K1ABC', 'W7B'])
  })

  it('pota: returns only Pota-tagged rows', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: ['pota'] })
    expect(r.map((a) => a.call)).toEqual(['K1ABC'])
  })

  it('sota: returns only Sota-tagged rows', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: ['sota'] })
    expect(r.map((a) => a.call)).toEqual(['W7B'])
  })

  it('multi-select ORs the picked buckets (atno + pota)', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: ['atno', 'pota'] })
    // NewEntity rows (3Y0J, K7RX) plus the Pota row (K1ABC).
    expect(r.map((a) => a.call)).toEqual(['3Y0J', 'K7RX', 'K1ABC'])
  })

  it('empty needTypes = All (same as no need-type filter)', () => {
    expect(filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: [] })).toHaveLength(7)
  })
})

describe('filterAlerts — band', () => {
  it('empty bands = all pass through', () => {
    expect(filterAlerts(ALERTS, { ...DEFAULT_FILTERS, bands: [] })).toHaveLength(7)
  })

  it('single band filter', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, bands: ['20m'] })
    expect(r.map((a) => a.call)).toEqual(['3Y0J', 'W1AW', 'K1ABC'])
  })

  it('multi-band OR within the band set', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, bands: ['20m', '40m'] })
    expect(r.map((a) => a.call)).toEqual(['3Y0J', 'JA1X', 'W1AW', 'K1ABC', 'W7B'])
  })
})

const only = (m: ModeClass): ModeSet => ({
  Digital: m === 'Digital',
  CW: m === 'CW',
  Phone: m === 'Phone',
  RADEV2: false,
})

describe('filterAlerts — mode (multi-select)', () => {
  it('Digital only', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, modes: only('Digital') })
    expect(r.map((a) => a.call)).toEqual(['3Y0J', 'JA1X'])
  })

  it('CW only', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, modes: only('CW') })
    expect(r.map((a) => a.call)).toEqual(['VK2AB', 'K7RX', 'W7B'])
  })

  it('Phone only', () => {
    const r = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, modes: only('Phone') })
    expect(r.map((a) => a.call)).toEqual(['W1AW', 'K1ABC'])
  })

  it('default (all modes on) shows every mode', () => {
    expect(filterAlerts(ALERTS, DEFAULT_FILTERS)).toHaveLength(ALERTS.length)
  })

  it('Phone+Digital (CW hidden) drops only CW needs', () => {
    const r = filterAlerts(ALERTS, {
      ...DEFAULT_FILTERS,
      modes: { Digital: true, CW: false, Phone: true, RADEV2: true },
    })
    expect(r.some((x) => x.mode === 'CW')).toBe(false)
    expect(r.some((x) => x.mode === 'Phone')).toBe(true)
    expect(r.some((x) => x.mode === 'Digital')).toBe(true)
  })

  it('RTTY is governed by the Digital chip (no separate RTTY chip)', () => {
    const rtty = a('DL1RT', ['NewEntity'], '20m', 'RTTY')
    // Digital off → the RTTY row is hidden along with the FT8/FT4 rows.
    const off = filterAlerts([rtty], { ...DEFAULT_FILTERS, modes: only('CW') })
    expect(off).toHaveLength(0)
    // Digital on → the RTTY row shows.
    const on = filterAlerts([rtty], { ...DEFAULT_FILTERS, modes: only('Digital') })
    expect(on.map((x) => x.call)).toEqual(['DL1RT'])
  })

  it('JTTY is governed by the Digital chip too (its row carries its own label)', () => {
    // A label the fold does not know is a class the board cannot classify, and such a row
    // always shows: without the fold, Digital off would leave the JTTY row on the board.
    const jtty = a('K4JTY', ['NewMode'], '20m', 'JTTY')
    const off = filterAlerts([jtty], { ...DEFAULT_FILTERS, modes: only('CW') })
    expect(off).toHaveLength(0)
    const on = filterAlerts([jtty], { ...DEFAULT_FILTERS, modes: only('Digital') })
    expect(on.map((x) => x.call)).toEqual(['K4JTY'])
  })
})

describe('filterAlerts — AND composition', () => {
  it('atno + 20m', () => {
    const f: NeededFilters = { ...DEFAULT_FILTERS, needTypes: ['atno'], bands: ['20m'], modes: ALL_MODES_ON }
    const r = filterAlerts(ALERTS, f)
    expect(r.map((a) => a.call)).toEqual(['3Y0J'])
  })

  it('atno + CW', () => {
    const f: NeededFilters = { ...DEFAULT_FILTERS, needTypes: ['atno'], bands: [], modes: only('CW') }
    const r = filterAlerts(ALERTS, f)
    expect(r.map((a) => a.call)).toEqual(['K7RX'])
  })

  it('newMode + CW + 40m = empty (VK2AB is on 15m)', () => {
    const f: NeededFilters = { ...DEFAULT_FILTERS, needTypes: ['newMode'], bands: ['40m'], modes: only('CW') }
    expect(filterAlerts(ALERTS, f)).toHaveLength(0)
  })

  it('pota + 20m = K1ABC', () => {
    const f: NeededFilters = { ...DEFAULT_FILTERS, needTypes: ['pota'], bands: ['20m'], modes: ALL_MODES_ON }
    const r = filterAlerts(ALERTS, f)
    expect(r.map((a) => a.call)).toEqual(['K1ABC'])
  })

  it('sota + 20m = empty (W7B is on 40m)', () => {
    const f: NeededFilters = { ...DEFAULT_FILTERS, needTypes: ['sota'], bands: ['20m'], modes: ALL_MODES_ON }
    expect(filterAlerts(ALERTS, f)).toHaveLength(0)
  })
})

describe('ageLabel', () => {
  // The clock stands still: taken once as the file loads, `now` was a minute old by the last of these on a slow machine.
  const now = Date.UTC(2026, 11, 9, 12) / 1000
  beforeEach(() => {
    vi.useFakeTimers({ now: now * 1000, toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  it('null admittedAt → null', () => expect(ageLabel(null)).toBeNull())
  it('undefined admittedAt → null', () => expect(ageLabel(undefined)).toBeNull())
  it('just now (< 90 s)', () => expect(ageLabel(now - 30)).toBe('just now'))
  it('exactly 90 s → round to 2 min', () => {
    // 90 s / 60 = 1.5, rounded → 2
    expect(ageLabel(now - 90)).toBe('2 min ago')
  })
  it('5 min ago', () => expect(ageLabel(now - 300)).toBe('5 min ago'))
})

describe('review-pinned edges', () => {
  it('dxped bucket filters to DXpedition-tagged rows (the old toggle, restored)', () => {
    const out = filterAlerts(ALERTS, { ...DEFAULT_FILTERS, needTypes: ['dxped'] })
    expect(out.map((x) => x.call)).toEqual(['K7RX'])
  })
  it('ageLabel treats 0 / negative as no-evidence, not "56 years ago"', () => {
    expect(ageLabel(0)).toBeNull()
    expect(ageLabel(-5)).toBeNull()
  })
})

// #628: the need-type chips only ever ADD rows (a row shows when any one of its tags is picked), so a POTA
// activator who is also a new state got in whatever was done with the POTA chip. The Hide chips take every row
// carrying one of those tags off the board, whatever else it needs.
describe('filterAlerts — hidden types', () => {
  const ROWS: NeedAlert[] = [
    a('K1ABC', ['Pota', 'NewState'], '20m', 'Phone'),
    a('N2P',   ['NewPark', 'Pota'],  '20m', 'CW'),
    a('W7B',   ['Sota'],             '40m', 'CW'),
    a('OH0X',  ['Wwff', 'NewEntity'], '20m', 'CW'),
    a('JA1X',  ['NewState'],          '20m', 'CW'),
  ]
  const calls = (f: Partial<NeededFilters>) => filterAlerts(ROWS, { ...DEFAULT_FILTERS, ...f }).map((r) => r.call)

  it('nothing is hidden by default', () => {
    expect(DEFAULT_FILTERS.hiddenTypes).toEqual([])
    expect(calls({})).toEqual(['K1ABC', 'N2P', 'W7B', 'OH0X', 'JA1X'])
  })
  it('a hidden POTA takes a POTA row off even when a picked chip would let it in', () => {
    expect(calls({ needTypes: ['newState'] })).toEqual(['K1ABC', 'JA1X'])
    expect(calls({ needTypes: ['newState'], hiddenTypes: ['pota'] })).toEqual(['JA1X'])
  })
  it('each of POTA, SOTA, WWFF and new park hides its own rows and no others', () => {
    expect(calls({ hiddenTypes: ['pota'] })).toEqual(['W7B', 'OH0X', 'JA1X'])
    expect(calls({ hiddenTypes: ['sota'] })).toEqual(['K1ABC', 'N2P', 'OH0X', 'JA1X'])
    expect(calls({ hiddenTypes: ['wwff'] })).toEqual(['K1ABC', 'N2P', 'W7B', 'JA1X'])
    expect(calls({ hiddenTypes: ['newPark'] })).toEqual(['K1ABC', 'W7B', 'OH0X', 'JA1X'])
    expect(calls({ hiddenTypes: ['pota', 'sota', 'wwff', 'newPark'] })).toEqual(['JA1X'])
  })
})

// A RADEV2 station from the FreeDV list is Phone to the awards and to a click, and has a chip of its own.
describe('filterAlerts — RADEV2 beside Phone', () => {
  const ssb = { ...a('K1ABC', ['NewBand'], '20m', 'Phone') }
  const pskr = { ...a('K1PSK', ['NewBand'], '20m', 'Phone'), exactMode: 'FREEDV', rule: 'nearRx' }
  const rade = { ...a('DL1XYZ', ['NewBand'], '20m', 'Phone'), exactMode: 'FREEDV', rule: 'freedvList' }
  const calls = (modes: Partial<ModeSet>, query = '') =>
    filterAlerts([ssb, pskr, rade], { ...DEFAULT_FILTERS, modes: { ...ALL_MODES_ON, ...modes } }, query).map((a) => a.call)

  it.each([
    [{}, ['K1ABC', 'K1PSK', 'DL1XYZ']],
    [{ Phone: false }, ['DL1XYZ']],
    [{ RADEV2: false }, ['K1ABC', 'K1PSK']],
    [{ Phone: false, RADEV2: false }, []],
  ])('with %o shows %o', (modes, want) => {
    expect(calls(modes)).toEqual(want)
  })

  it('is found by its name', () => {
    expect(calls({}, 'radev2')).toEqual(['DL1XYZ'])
  })
})
