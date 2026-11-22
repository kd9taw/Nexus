// THE METER ZONES (features/widgets/radio/meterZones): where each Phone/CW meter turns green, amber and
// red, read at the operator's limits — S green to S9, amber to S9+40, red above; PO green to the set
// power, amber above; SWR green under 1.5, amber to the high-SWR cutoff, red from it; ALC red when
// over-driven; COMP green to 10 dB, amber to 20, red above. A zone is drawn only on a known scale.
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SWR_CUTOFF,
  ZONE_TOKEN,
  alcZone,
  compZone,
  poZone,
  sFraction,
  sLabel,
  sZone,
  swrZone,
} from './meterZones'
import { S9_FRAC as SMETER_S9, sFrac, sLabel as smeterLabel } from '../../../components/SMeter'

describe('the S meter', () => {
  it('reads S units below S9 and dB over S9 above it', () => {
    expect(sLabel(-48)).toBe('S1')
    expect(sLabel(-12)).toBe('S7')
    expect(sLabel(0)).toBe('S9')
    expect(sLabel(5)).toBe('S9+5')
    expect(sLabel(40)).toBe('S9+40')
    expect(sLabel(-80)).toBe('S0')
    expect(sLabel(-12)).toBe(smeterLabel(-12))
  })

  it('is green to S9, amber to S9+40 and the classic red only above S9+40', () => {
    expect(sZone(-48)).toBe('ok')
    expect(sZone(0)).toBe('ok')
    expect(sZone(0.5)).toBe('warn')
    expect(sZone(40)).toBe('warn')
    expect(sZone(40.5)).toBe('hot')
  })

  it('is the S-meter’s own mapping: S9 where the S-meter puts it, S9+60 at the end, never outside the bar', () => {
    expect(sFraction(0)).toBeCloseTo(SMETER_S9, 5)
    expect(sFraction(-48)).toBeCloseTo(sFrac(-48), 5)
    expect(sFraction(60)).toBeCloseTo(1, 5)
    expect(sFraction(-200)).toBe(0)
    expect(sFraction(200)).toBe(1)
    expect(sLabel(0.4)).toBe('S9')
  })
})

describe('the power meter', () => {
  it('is green up to the power you set plus 10 %, and amber only above that', () => {
    expect(poZone(78, 80)).toBe('ok')
    expect(poZone(80, 80)).toBe('ok')
    // A rig's ordinary overshoot and its meter's own error are not an overshoot to act on.
    expect(poZone(82, 80)).toBe('ok')
    expect(poZone(88, 80)).toBe('ok')
    expect(poZone(88.5, 80)).toBe('warn')
    expect(poZone(110.5, 100)).toBe('warn')
  })
  it('has no zone where the set power is not known', () => {
    expect(poZone(50, null)).toBe('none')
  })
})

describe('the SWR meter', () => {
  it('is green under 1.5, amber up to the cutoff, and red from the cutoff', () => {
    expect(swrZone(1.3, 2.5, true)).toBe('ok')
    expect(swrZone(1.5, 2.5, true)).toBe('warn')
    expect(swrZone(2.49, 2.5, true)).toBe('warn')
    expect(swrZone(2.5, 2.5, true)).toBe('hot')
  })
  it('takes red from the operator’s own cutoff, 2.5 when the cutoff is off', () => {
    expect(DEFAULT_SWR_CUTOFF).toBe(2.5)
    expect(swrZone(2.1, 2.0, true)).toBe('hot')
    expect(swrZone(2.6, null, true)).toBe('hot')
    expect(swrZone(2.4, null, true)).toBe('warn')
    // A cutoff below 1.5: red still starts at the cutoff.
    expect(swrZone(1.4, 1.3, true)).toBe('hot')
  })
  it('draws no zone on a scale Nexus cannot vouch for', () => {
    expect(swrZone(3.0, 2.5, false)).toBe('none')
  })
})

describe('the ALC meter', () => {
  it('is green in the radio’s range and red over-driven, with no amber', () => {
    expect(alcZone(0.4, 1)).toBe('ok')
    expect(alcZone(0.94, 1)).toBe('ok')
    expect(alcZone(0.95, 1)).toBe('hot')
    // A radio whose ALC zone ends at half scale is over-driven from there.
    expect(alcZone(0.48, 0.5)).toBe('hot')
    expect(alcZone(0.4, 0.5)).toBe('ok')
  })
})

describe('the COMP meter', () => {
  it('is green to 10 dB, amber to 20 dB and red above', () => {
    expect(compZone(10)).toBe('ok')
    expect(compZone(13)).toBe('warn')
    expect(compZone(20)).toBe('warn')
    expect(compZone(21)).toBe('hot')
  })
})

describe('zone colours are the meter family’s three state tokens', () => {
  it('green, amber, red — three distinct tokens, none of them the accent', () => {
    expect(ZONE_TOKEN).toEqual({ ok: 'var(--state-good)', warn: 'var(--alert-warning)', hot: 'var(--state-weak)' })
  })
})
