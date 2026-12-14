// @vitest-environment jsdom
//
// MY BANDS (features/myBands.ts, #588): the station's hidden-bands list, the one row rule of the
// boards' band filters, and the writer the Settings row and the band's own menu share.
//   · every board's row is 160 m to 6 m and 2 m ALWAYS, in band order, each with its count; a band with
//     none is still there (count 0), and a band outside the always-on row joins it only while it holds something;
//   · a hidden band leaves the row, and the radio's band and a picked band never do;
//   · hide and show round-trip through the station's settings, edited against the list it holds NOW;
//   · the band the radio is on is never hidden;
//   · a bad stored value (an unknown band, a wrong type) reads as a clean list.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  getSettings: vi.fn(),
  setSettings: vi.fn(),
}))
vi.mock('../api', () => ({
  getSettings: api.getSettings,
  setSettings: api.setSettings,
  updateRadioProfile: vi.fn(),
}))

import {
  CHIP_BANDS,
  HIDDEN_BANDS_KEY,
  asHiddenBands,
  ADDED_BANDS_KEY,
  bandChipRow,
  bandOffered,
  bandShows,
  getAddedBands,
  countByBand,
  getHiddenBands,
  hiddenBandRows,
  hideBand,
  setAddedBandsMirror,
  setHiddenBandsMirror,
  setRigBand,
  showAllBands,
  showBand,
} from './myBands'
import { BAND_LABELS } from '../band'

/** A surface that shows every band: only the band itself is in question. */
const ALL = BAND_LABELS
const shows = (hidden: string[], rig = '', added: string[] = []) => ({ shows: (b: string) => bandShows(b, hidden, rig), added })

beforeEach(() => {
  localStorage.clear()
  setHiddenBandsMirror([])
  setAddedBandsMirror([])
  setRigBand('')
  api.current = { hiddenBands: [], licenseClass: 'general', mycall: 'KD9TAW' }
  api.getSettings.mockReset().mockImplementation(async () => ({ ...api.current }))
  api.setSettings.mockReset().mockImplementation(async (s: Record<string, unknown>) => {
    api.current = s
    return {}
  })
})

describe('a board’s band filter row', () => {
  it('shows every band from 160 m to 6 m and 2 m, in order, each with its count, empty ones included', () => {
    // A night-time board: nobody above 20 m.
    const counts = countByBand(['40m', '40m', '20m', '80m', '40m'], (b) => b)
    const row = bandChipRow(counts, [], shows([]))
    expect(row.map((c) => c.band)).toEqual(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m'])
    expect(row.map((c) => c.band)).toEqual([...CHIP_BANDS])
    expect(Object.fromEntries(row.map((c) => [c.band, c.count]))).toEqual({
      '160m': 0, '80m': 1, '60m': 0, '40m': 3, '30m': 0, '20m': 1, '17m': 0, '15m': 0, '12m': 0, '10m': 0, '6m': 0, '2m': 0,
    })
  })

  it('a band outside the always-on row joins it, in band order, only while the board holds something on it', () => {
    const row = bandChipRow(countByBand(['2m', '70cm', '2200m'], (b) => b), [], shows([]))
    expect(row.map((c) => c.band)).toEqual(['2200m', ...CHIP_BANDS, '70cm'])
    expect(row.find((c) => c.band === '2m')).toEqual({ band: '2m', count: 1 })
    expect(bandChipRow(new Map(), [], shows([])).map((c) => c.band)).toEqual([...CHIP_BANDS])
  })

  it('a band the station added (My bands) is in the row always, in band order, empty or not; hidden, it leaves', () => {
    const counts = countByBand(['20m'], (b) => b)
    expect(bandChipRow(counts, [], shows([], '', ['70cm', '1.25m'])).map((c) => c.band)).toEqual([...CHIP_BANDS, '1.25m', '70cm'])
    expect(bandChipRow(counts, [], shows([], '', ['70cm'])).find((c) => c.band === '70cm')).toEqual({ band: '70cm', count: 0 })
    // CONTROL: not added, an empty 70 cm has no chip.
    expect(bandChipRow(counts, [], shows([])).map((c) => c.band)).not.toContain('70cm')
    expect(bandChipRow(counts, [], shows(['70cm'], '', ['70cm'])).map((c) => c.band)).not.toContain('70cm')
  })

  it('a band label it does not know goes last rather than vanishing', () => {
    const row = bandChipRow(countByBand(['QO-100'], (b) => b), [], shows([]))
    expect(row[row.length - 1]).toEqual({ band: 'QO-100', count: 1 })
  })

  it('a hidden band leaves the row even with spots on it; the radio’s band and a picked band never do', () => {
    const counts = countByBand(['12m', '20m'], (b) => b)
    const hidden = ['60m', '12m', '10m', '6m', '2m']
    expect(bandChipRow(counts, [], shows(hidden)).map((c) => c.band)).toEqual(['160m', '80m', '40m', '30m', '20m', '17m', '15m'])
    // The radio is on 10 m: it shows, in its place.
    expect(bandChipRow(counts, [], shows(hidden, '10m')).map((c) => c.band)).toEqual(['160m', '80m', '40m', '30m', '20m', '17m', '15m', '10m'])
    // 2 m hides like any other always-on band.
    expect(bandChipRow(counts, [], shows(['60m'])).map((c) => c.band)).toContain('2m')
    // 6 m is picked on this board: its chip stays, or the filter could not be seen or undone.
    expect(bandChipRow(counts, ['6m'], shows(hidden)).map((c) => c.band)).toEqual(['160m', '80m', '40m', '30m', '20m', '17m', '15m', '6m'])
  })

  it('counts nothing for an item with no band', () => {
    expect([...countByBand([{ b: '20m' }, { b: '' }, { b: null }, { b: '20m' }], (x) => x.b)]).toEqual([['20m', 2]])
  })
})

describe('the hidden list reads clean whatever was stored', () => {
  it('keeps known band names once each, low to high, and ignores the rest', () => {
    expect(asHiddenBands(['6m', '160m', '6m'])).toEqual(['160m', '6m'])
    expect(asHiddenBands(['11m', '20m', 'banana', '', '2m-fm'])).toEqual(['20m'])
    expect(asHiddenBands(['20M', ' 40m '])).toEqual(['40m'])
    expect(asHiddenBands(['20m', 40, null, ['80m'], { band: '15m' }])).toEqual(['20m'])
  })

  it('a value that is not a list is no hidden band', () => {
    for (const bad of [undefined, null, 20, true, '20m', { '20m': true }, 'not json', '{"a":1}']) expect(asHiddenBands(bad), String(bad)).toEqual([])
  })

  it('the mirror is read back clean too: a hand-edited key cannot hide a band that does not exist', () => {
    localStorage.setItem(HIDDEN_BANDS_KEY, '["12m","nope",7]')
    window.dispatchEvent(new StorageEvent('storage', { key: HIDDEN_BANDS_KEY }))
    expect(getHiddenBands()).toEqual(['12m'])
    localStorage.setItem(HIDDEN_BANDS_KEY, '{broken')
    window.dispatchEvent(new StorageEvent('storage', { key: HIDDEN_BANDS_KEY }))
    expect(getHiddenBands()).toEqual([])
  })
})

describe('hiding and showing a band', () => {
  it('round-trips through the station’s settings, and nothing else in them changes', async () => {
    expect(await hideBand('12m', ALL)).toBe(true)
    expect(await hideBand('60m', ALL)).toBe(true)
    expect(api.current).toEqual({ hiddenBands: ['60m', '12m'], addedBands: [], licenseClass: 'general', mycall: 'KD9TAW' })
    expect(getHiddenBands()).toEqual(['60m', '12m'])
    expect(JSON.parse(localStorage.getItem(HIDDEN_BANDS_KEY)!)).toEqual(['60m', '12m'])
    await showBand('60m')
    expect(api.current.hiddenBands).toEqual(['12m'])
    expect(getHiddenBands()).toEqual(['12m'])
    await showAllBands()
    expect(api.current.hiddenBands).toEqual([])
    expect(getHiddenBands()).toEqual([])
  })

  it('edits the list the station holds now, not this window’s copy', async () => {
    // Another window hid 10 m since this one last heard.
    api.current = { ...api.current, hiddenBands: ['10m'] }
    await hideBand('6m', ALL)
    expect(api.current.hiddenBands).toEqual(['10m', '6m'])
  })

  it('never hides the band the radio is on: nothing is written', async () => {
    setRigBand('20m')
    expect(await hideBand('20m', ALL)).toBe(false)
    expect(api.setSettings).not.toHaveBeenCalled()
    expect(getHiddenBands()).toEqual([])
    // A band hidden first and tuned to later still shows while the radio is there.
    setRigBand('')
    await hideBand('20m', ALL)
    expect(bandShows('20m', getHiddenBands(), '')).toBe(false)
    expect(bandShows('20m', getHiddenBands(), '20m')).toBe(true)
  })

  it('never hides the last band a surface still shows: nothing is written', async () => {
    // A grid that shows only 12 m now (the rest hidden, the radio's band unknown).
    expect(await hideBand('12m', ['12m'])).toBe(false)
    expect(api.setSettings).not.toHaveBeenCalled()
    expect(getHiddenBands()).toEqual([])
    // CONTROL: with another band still shown there, it hides.
    expect(await hideBand('12m', ['12m', '10m'])).toBe(true)
  })

  it('refuses a band name it does not know', async () => {
    expect(await hideBand('11m', ALL)).toBe(false)
    expect(api.setSettings).not.toHaveBeenCalled()
  })

  it('a save that fails puts the band back and rejects', async () => {
    api.setSettings.mockRejectedValueOnce(new Error('disk full'))
    await expect(hideBand('12m', ALL)).rejects.toThrow('disk full')
    expect(getHiddenBands()).toEqual([])
  })
})

describe('the station’s bands: 160 m to 6 m and 2 m, plus the added, less the hidden', () => {
  it('a band beyond 2 m is offered once added and not before; hidden, it is not offered even if added', () => {
    expect(bandOffered('70cm', [], [], '')).toBe(false)
    expect(bandOffered('70cm', [], ['70cm'], '')).toBe(true)
    expect(bandOffered('70cm', ['70cm'], ['70cm'], '')).toBe(false)
    expect(bandOffered('20m', [], [], '')).toBe(true)
    expect(bandOffered('20m', ['20m'], [], '')).toBe(false)
    // The radio's band always is.
    expect(bandOffered('23cm', [], [], '23cm')).toBe(true)
    // A band menu lists 70 cm whether or not it is added: only hiding takes it out.
    expect(bandShows('70cm', [], '')).toBe(true)
  })

  it('showing a band beyond 2 m adds it; hiding it un-adds it and hides it from the band menus too', async () => {
    await showBand('70cm')
    expect(api.current).toMatchObject({ hiddenBands: [], addedBands: ['70cm'] })
    expect(getAddedBands()).toEqual(['70cm'])
    expect(JSON.parse(localStorage.getItem(ADDED_BANDS_KEY)!)).toEqual(['70cm'])
    await showBand('23cm')
    await showBand('1.25m')
    expect(api.current.addedBands).toEqual(['1.25m', '70cm', '23cm'])
    expect(await hideBand('70cm', ALL)).toBe(true)
    expect(api.current).toMatchObject({ hiddenBands: ['70cm'], addedBands: ['1.25m', '23cm'] })
    // Show all bands un-hides; what was added stays added.
    await showAllBands()
    expect(api.current).toMatchObject({ hiddenBands: [], addedBands: ['1.25m', '23cm'] })
    // A band of 160 m to 2 m is never written to the added list.
    await hideBand('20m', ALL)
    await showBand('20m')
    expect(api.current).toMatchObject({ hiddenBands: [], addedBands: ['1.25m', '23cm'] })
  })

  it('a save that fails puts both lists back', async () => {
    api.setSettings.mockRejectedValueOnce(new Error('disk full'))
    await expect(showBand('70cm')).rejects.toThrow('disk full')
    expect(getAddedBands()).toEqual([])
  })
})

describe('the rows of a hidden band', () => {
  const rows = ['20m', '10m', '', '6m', '10m']
  const split = (hidden: string[], rig = '', keep: string[] = [], shown = false) => hiddenBandRows(rows, (b) => b, keep, shows(hidden, rig), shown)

  it('leave the list and are counted; an unknown band stays', () => {
    expect(split(['10m'])).toEqual({ rows: ['20m', '', '6m'], onHidden: 2 })
    expect(split([])).toEqual({ rows, onHidden: 0 })
    expect(split([...ALL])).toEqual({ rows: [''], onHidden: 4 })
  })

  it('stay on the radio’s band and on a band the board keeps', () => {
    expect(split(['10m', '6m'], '10m')).toEqual({ rows: ['20m', '10m', '', '10m'], onHidden: 1 })
    expect(split(['10m', '6m'], '', ['6m'])).toEqual({ rows: ['20m', '', '6m'], onHidden: 2 })
  })

  it('shown again, they are all there and still counted', () => {
    expect(split(['10m'], '', [], true)).toEqual({ rows, onHidden: 2 })
  })
})
