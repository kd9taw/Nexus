// A PASS'S FREQUENCIES WITH DOPPLER: the bird's published frequencies shifted by the range rate at the
// rise, the closest approach and the set. The convention is the engine's (tempo-core doppler `tuning`):
// receding, you hear it low and transmit high.
import { describe, expect, it } from 'vitest'
import type { SatTransmitter } from '../../types'
import { dopplerRows, downlinkAt, uplinkAt } from './satDoppler'

const tx = (over: Partial<SatTransmitter>): SatTransmitter =>
  ({ description: 'x', alive: true, mode: 'FM', uplinkLowHz: null, downlinkLowHz: null, invert: false, uplinkHighHz: null, downlinkHighHz: null, uplinkMode: null, downlinkMode: null, kind: 'Transceiver', ...over }) as SatTransmitter
/** Approaching at 6 km/s at the rise, zero at the closest approach, receding at 6 km/s at the set. */
const RATES: [number, number][] = [[1000, -6], [1500, 0], [2000, 6]]

describe('the shift', () => {
  it('approaching: heard high, sent low; receding: heard low, sent high; nothing at the closest approach', () => {
    const f = 435_000_000
    // 6 km/s is 2.0e-5 of c: 8.7 kHz at 435 MHz.
    expect(downlinkAt(f, -6) - f).toBe(8706)
    expect(downlinkAt(f, 6) - f).toBe(-8706)
    expect(uplinkAt(f, -6) - f).toBe(-8706)
    expect(uplinkAt(f, 6) - f).toBe(8706)
    expect(downlinkAt(f, 0)).toBe(f)
    expect(uplinkAt(f, 0)).toBe(f)
  })
})

describe('the table', () => {
  it('an FM repeater: each leg at the three instants', () => {
    const rows = dopplerRows([tx({ description: 'FM repeater', downlinkLowHz: 436_795_000, uplinkLowHz: 145_850_000 })], RATES)
    expect(rows).toHaveLength(1)
    expect(rows[0].down).toEqual([436_795_000 + 8742, 436_795_000, 436_795_000 - 8742])
    expect(rows[0].up).toEqual([145_850_000 - 2919, 145_850_000, 145_850_000 + 2919])
    expect(rows[0].simplex).toBe(false)
  })

  it('a linear transponder is planned at the centre of its passband, and says when it inverts', () => {
    const rows = dopplerRows([tx({ description: 'Linear', kind: 'Transponder', invert: true, downlinkLowHz: 435_610_000, downlinkHighHz: 435_670_000, uplinkLowHz: 145_935_000, uplinkHighHz: 145_995_000 })], RATES)
    expect(rows[0].down[1]).toBe(435_640_000)
    expect(rows[0].up![1]).toBe(145_965_000)
    expect(rows[0].invert).toBe(true)
  })

  it('a beacon has no transmit leg; a simplex channel is parked on its published frequency, as the tracker parks it', () => {
    const rows = dopplerRows([tx({ description: 'Beacon', kind: 'Transmitter', downlinkLowHz: 435_605_000 }), tx({ description: 'APRS', downlinkLowHz: 145_825_000, uplinkLowHz: 145_825_000 })], RATES)
    // Something to work comes before a beacon.
    expect(rows.map((r) => r.description)).toEqual(['APRS', 'Beacon'])
    expect(rows[1].up).toBeNull()
    expect(rows[0].simplex).toBe(true)
    expect(rows[0].down).toEqual([145_825_000, 145_825_000, 145_825_000])
    expect(rows[0].up).toEqual([145_825_000, 145_825_000, 145_825_000])
  })

  it('leaves out a dead transmitter and one with no downlink, keeps four at most, and needs all three rates', () => {
    const many = Array.from({ length: 6 }, (_, i) => tx({ description: `T${i}`, downlinkLowHz: 435_000_000 + i, uplinkLowHz: 145_000_000 }))
    expect(dopplerRows([tx({ description: 'dead', alive: false, downlinkLowHz: 1 }), tx({ description: 'nothing to hear', uplinkLowHz: 145_000_000 }), ...many], RATES).map((r) => r.description)).toEqual(['T0', 'T1', 'T2', 'T3'])
    expect(dopplerRows(many, [[1000, -6], [2000, 6]])).toEqual([])
    expect(dopplerRows(many, undefined)).toEqual([])
  })
})
