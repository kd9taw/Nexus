import { describe, expect, it } from 'vitest'
import type { DecodeRow, Station } from '../../../../types'
import type { NeededCard } from '../neededOnBand'
import { guidedStations, type GuidedInput } from './guidedStations'

const st = (call: string, over: Partial<Station> = {}): Station =>
  ({ call, grid: 'FN42', snr: -10, lastHeardSlot: 100, heardCount: 2, presence: 'active', worked: false, country: 'Germany', calling: null, cqDir: null, ...over }) as Station
const card = (call: string, rank: number): NeededCard => ({ call, grid: null, entity: null, snr: -10, lead: 'NewBand', tags: ['NewBand'], watch: false, rank })
const decode = (from: string, message: string, over: Partial<DecodeRow> = {}): DecodeRow =>
  ({ from, message, snr: -10, dtSec: 0, freqHz: 1200, isCq: false, directedToMe: false, worked: false, ...over }) as DecodeRow

const input = (stations: Station[], over: Partial<GuidedInput> = {}): GuidedInput => ({
  stations,
  slot: 100,
  periodSecs: 15,
  myCall: 'W9TST',
  workingCall: null,
  needed: [],
  putAway: () => false,
  heardYou: new Set(),
  decodes: [],
  homeEntity: 'United States',
  homeContinent: 'NA',
  ...over,
})
const calls = (rows: { call: string }[]) => rows.map((r) => r.call)

describe('the Guided station rule', () => {
  it('a plain CQ heard recently is Workable, "Calling CQ"; a directed CQ to a zone or POTA stays Workable', () => {
    const r = guidedStations(input([st('DL1A'), st('K7TST', { cqDir: 'POTA' }), st('JA1A', { cqDir: '7' })]))
    expect(calls(r.workable).sort()).toEqual(['DL1A', 'JA1A', 'K7TST'])
    expect(r.workable.find((w) => w.call === 'K7TST')!.now).toEqual({ kind: 'cq', dir: 'POTA' })
    expect(r.watching).toEqual([])
  })

  it('a CQ DX from the operator\'s own country and a CQ to another continent are Watching, with the reason', () => {
    const r = guidedStations(input([st('KH6A', { cqDir: 'DX', country: 'United States' }), st('HB9A', { cqDir: 'EU', country: 'Switzerland' }), st('VK2A', { cqDir: 'DX', country: 'Australia' }), st('W7A', { cqDir: 'NA', country: 'United States' })]))
    expect(r.watching.find((w) => w.call === 'KH6A')!.why).toEqual({ kind: 'cqDxHome' })
    expect(r.watching.find((w) => w.call === 'HB9A')!.why).toEqual({ kind: 'cqContinent', theirs: 'EU', yours: 'NA' })
    expect(calls(r.workable).sort()).toEqual(['VK2A', 'W7A'])
  })

  it('nothing is judged on a home that is not known yet', () => {
    const r = guidedStations(input([st('KH6A', { cqDir: 'DX', country: 'United States' }), st('HB9A', { cqDir: 'EU' })], { homeEntity: null, homeContinent: null }))
    expect(calls(r.workable).sort()).toEqual(['HB9A', 'KH6A'])
  })

  it('a station working someone else is Watching: the kind of its last frame names the words, "busy" without it', () => {
    const r = guidedStations(
      input([
        st('A1A', { calling: 'K1ABC', lastKind: 'report' }),
        st('A2A', { calling: 'K1ABC', lastKind: 'roger' }),
        st('A3A', { calling: 'W7TST', lastKind: 'call' }),
        st('A4A', { calling: 'K1ABC' }),
        st('A5A', { calling: 'K1ABC', lastKind: null }),
      ]),
    )
    const why = Object.fromEntries(r.watching.map((w) => [w.call, w.why]))
    expect(why).toEqual({
      A1A: { kind: 'inContact', with: 'K1ABC' },
      A2A: { kind: 'inContact', with: 'K1ABC' },
      A3A: { kind: 'calling', to: 'W7TST' },
      A4A: { kind: 'busy', with: 'K1ABC' },
      A5A: { kind: 'busy', with: 'K1ABC' },
    })
    expect(r.workable).toEqual([])
  })

  it('a station that just signed off is Workable, "Just finished with": from this period\'s decode, or its last frame\'s kind', () => {
    const r = guidedStations(input([st('G4A', { calling: 'G4ABC' }), st('G5A', { calling: 'K2X', lastKind: 'signoff' })], { decodes: [decode('G4A', 'G4ABC G4A RR73', { signoff: true })] }))
    expect(r.workable.map((w) => [w.call, w.now])).toEqual([
      ['G4A', { kind: 'finished', with: 'G4ABC' }],
      ['G5A', { kind: 'finished', with: 'K2X' }],
    ])
  })

  it('a station not heard for more than four periods is Watching "not heard", and after ten minutes is gone', () => {
    const r = guidedStations(input([st('OE1A', { lastHeardSlot: 92 }), st('OE2A', { lastHeardSlot: 96 }), st('OE3A', { lastHeardSlot: 50 })]))
    expect(calls(r.workable)).toEqual(['OE2A'])
    expect(r.watching.map((w) => [w.call, w.why])).toEqual([['OE1A', { kind: 'notHeard', secs: 120 }]])
  })

  it('stations calling the operator are in Calling you alone, oldest first, by the roster or this period\'s decode', () => {
    const r = guidedStations(
      input([st('K1A', { calling: 'W9TST', lastHeardSlot: 100 }), st('K2A', { calling: 'W9TST/P', lastHeardSlot: 99 }), st('K3A', { lastHeardSlot: 100 })], {
        decodes: [decode('K3A', 'W9TST K3A FN42', { directedToMe: true })],
      }),
    )
    expect(calls(r.callers)).toEqual(['K2A', 'K1A', 'K3A'])
    expect(r.workable).toEqual([])
    expect(r.watching).toEqual([])
  })

  it('leaves out the operator, the station in the contact, and every call put away', () => {
    const r = guidedStations(input([st('W9TST'), st('DL1XYZ'), st('ZZ1A'), st('OK1A')], { workingCall: 'DL1XYZ', putAway: (c) => c === 'ZZ1A' }))
    expect(calls(r.workable)).toEqual(['OK1A'])
  })

  it('orders needed first in Needed on this band\'s order, heard-you first inside one level, then never worked strongest first, then worked on this band dimmed', () => {
    const stations = [
      st('W1', { snr: 5, workedBand: true }),
      st('N1', { snr: -20 }),
      st('N2', { snr: -1 }),
      st('N3', { snr: -15 }),
      st('P1', { snr: -3 }),
      st('P2', { snr: 2 }),
      st('W2', { snr: -2, workedBand: true }),
    ]
    const needed = [card('N2', 50), card('N1', 40), card('N3', 40)]
    const r = guidedStations(input(stations, { needed, heardYou: new Set(['N3']) }))
    expect(calls(r.workable)).toEqual(['N2', 'N3', 'N1', 'P2', 'P1', 'W1', 'W2'])
    expect(r.workable.filter((w) => w.dim).map((w) => w.call)).toEqual(['W1', 'W2'])
    expect(r.workable.find((w) => w.call === 'N3')!.heardYou).toBe(true)
  })

  it('a needed station worked on this band is not dimmed: needed first wins', () => {
    const r = guidedStations(input([st('N1', { workedBand: true })], { needed: [card('N1', 10)] }))
    expect(r.workable[0]).toMatchObject({ call: 'N1', needed: true, dim: false })
  })

  it('a station whose last frame to the operator was a sign-off (RR73 or 73) is not calling the operator; an RRR still is', () => {
    const r = guidedStations(
      input(
        [st('RR73A', { calling: 'W9TST', lastKind: 'signoff' }), st('RRRA', { calling: 'W9TST', lastKind: 'roger' }), st('LIVE', { calling: 'W9TST', lastKind: 'report' }), st('SAID73')],
        { decodes: [decode('SAID73', 'W9TST SAID73 73', { directedToMe: true, signoff: true })] },
      ),
    )
    expect(calls(r.callers)).toEqual(['LIVE', 'RRRA'])
    // Finished: free again, as any station that has just signed off.
    expect(r.workable.find((w) => w.call === 'RR73A')!.now).toEqual({ kind: 'finished', with: 'W9TST' })
    expect(r.workable.find((w) => w.call === 'SAID73')!.now).toEqual({ kind: 'finished', with: 'W9TST' })
  })
})
