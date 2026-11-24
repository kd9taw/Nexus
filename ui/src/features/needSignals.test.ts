// THE CLASSIFICATION TABLE (features/needSignals): which meaning each need tag, need category and decode flag
// is, and which one of a row's meanings colours it under the highlight list's order and switches.
import { describe, expect, it } from 'vitest'
import { CAT_SIGNAL, NEED_SIGNAL, colourOrder, decodeSignals, leadSignal, needListed, stationSignals } from './needSignals'
import { rowsOf } from './signalHighlights'
import { SIGNALS, TAG_ONLY } from '../tokens/signals'

describe('the table', () => {
  it('every coloured need is a meaning of the signals module; the rest are tag-only', () => {
    const ids = new Set(SIGNALS.map((s) => s.id))
    for (const s of [...Object.values(NEED_SIGNAL), ...Object.values(CAT_SIGNAL)]) if (s) expect(ids.has(s), s).toBe(true)
    // The coloured needs, and nothing else.
    expect(Object.entries(NEED_SIGNAL).filter(([, s]) => s).map(([t]) => t).sort()).toEqual(['NewBand', 'NewEntity', 'NewGrid', 'NewState', 'NewZone', 'Wanted'])
    // The tag-only needs are the module's tag-only meanings (or labels with no meaning at all).
    for (const t of ['NewMode', 'NewIota', 'NewPark', 'Pota', 'Sota', 'Wwff', 'Dxped'] as const) expect(NEED_SIGNAL[t]).toBeNull()
    expect(TAG_ONLY).toEqual(expect.arrayContaining(['MODE', 'IOTA', 'POTA', 'SOTA', 'WWFF', 'DXPED']))
  })

  it('a category is the tag it groups', () => {
    expect(CAT_SIGNAL.entity).toBe(NEED_SIGNAL.NewEntity)
    expect(CAT_SIGNAL.band).toBe(NEED_SIGNAL.NewBand)
    expect(CAT_SIGNAL.zone).toBe(NEED_SIGNAL.NewZone)
    expect(CAT_SIGNAL.grid).toBe(NEED_SIGNAL.NewGrid)
    expect(CAT_SIGNAL.state).toBe(NEED_SIGNAL.NewState)
    expect(CAT_SIGNAL.wanted).toBe(NEED_SIGNAL.Wanted)
  })

  it('a decode’s own flags: mine, to me, CQ, LoTW; its needs between them, once each', () => {
    expect(decodeSignals({ mine: true, directedToMe: true, isCq: true, lotwUser: true }, ['entity', 'iota', 'entity'])).toEqual(['my-tx', 'my-call', 'new-dxcc', 'cq', 'lotw'])
    expect(decodeSignals({ isCq: false }, [])).toEqual([])
    expect(stationSignals(['NewZone', 'NewMode', 'NewZone'], true, true)).toEqual(['watch', 'new-zone', 'lotw'])
  })

  it('needListed: a tag-only need always, a coloured one while its meaning is on', () => {
    expect(needListed('NewIota', () => false)).toBe(true)
    expect(needListed('NewGrid', () => false)).toBe(false)
    expect(needListed('NewGrid', (s) => s === 'new-grid')).toBe(true)
  })
})

describe('the meaning that colours a row', () => {
  it('the standard: a message to me over a new DXCC over a CQ; LoTW is a tag only', () => {
    const order = colourOrder(rowsOf(null))
    expect(order).not.toContain('lotw')
    expect(leadSignal(['cq', 'new-dxcc', 'my-call'], order)).toBe('my-call')
    expect(leadSignal(['cq', 'new-dxcc'], order)).toBe('new-dxcc')
    expect(leadSignal(['cq', 'lotw'], order)).toBe('cq')
    expect(leadSignal(['lotw'], order)).toBeNull()
  })

  it('follows the list: a meaning switched off gives way, and the order decides', () => {
    expect(leadSignal(['cq', 'new-dxcc'], colourOrder(rowsOf({ preset: 'nexus', enabled: ['cq'] })))).toBe('cq')
    const swapped = rowsOf({ preset: 'nexus', order: ['cq', 'new-dxcc'] })
    expect(leadSignal(['cq', 'new-dxcc'], colourOrder(swapped))).toBe('cq')
  })

  it('WSJT-X’s table: a new continent outranks a new DXCC, and its LoTW letters in its own colour', () => {
    const order = colourOrder(rowsOf({ preset: 'wsjtx', enabled: ['lotw', 'new-continent', 'new-dxcc', 'cq'] }))
    expect(leadSignal(['new-dxcc', 'new-continent'], order)).toBe('new-continent')
    expect(order).toContain('lotw')
  })

  it('the watch list’s meaning always has a colour (the operator’s own)', () => {
    expect(colourOrder(rowsOf(null))).toContain('watch')
    expect(colourOrder(rowsOf({ preset: 'nexus', enabled: [] }))).toEqual([])
  })
})
