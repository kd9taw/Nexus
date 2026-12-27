// WHOSE CALL IS THE CONTACT, for every screen that can hold one, with every other screen's old call still in its strip:
// the screen on the air answers, and one that was left never does.
import { describe, expect, it } from 'vitest'
import type { AppSnapshot } from '../types'
import { contactOnAir, type EntrySource } from './mapContact'

/** Every strip that stays mounted behind the others, holding the call it was left with. */
const LEFT = { rtty: 'R1OLD', psk: 'P1OLD', js8: 'J1OLD', jtty: 'T1OLD' }
interface Radio {
  section: string
  keyboardMode?: string
  tier?: string
  sideband?: string
  qso?: { dxcall: string | null; dxgrid?: string | null } | null
  fieldDay?: { dxcall: string | null } | null
}
const snapOf = ({ section, keyboardMode, tier = 'FT8', sideband = 'USB', qso = null, fieldDay = null }: Radio) =>
  ({ radio: { operatingMode: section, keyboardMode, sideband }, link: { tier }, qso, fieldDay }) as unknown as AppSnapshot
const on = (r: Radio, entry: Partial<Record<EntrySource, string>> = {}, screen: string | null = null) =>
  contactOnAir(snapOf(r), { ...LEFT, ...entry }, screen)?.call ?? null

const FT = { dxcall: 'F1OLD', dxgrid: 'JO31' }

describe('the contact is the one of the screen on the air', () => {
  it('FT and Tempo: the sequence’s station with its grid, in a contest the contest sequence’s', () => {
    expect(contactOnAir(snapOf({ section: 'digital', qso: FT }), LEFT, 'operate')).toEqual({ call: 'F1OLD', grid: 'JO31' })
    for (const tier of ['FT8', 'FT4', 'TempoFast']) {
      expect(on({ section: 'digital', tier })).toBeNull()
      expect(on({ section: 'digital', tier, fieldDay: { dxcall: 'VE3XYZ' } })).toBe('VE3XYZ')
      expect(on({ section: 'digital', tier, fieldDay: { dxcall: null } })).toBeNull()
    }
  })

  for (const [where, fieldDay] of [['', null], [', in a contest', { dxcall: 'F1OLD' }]] as const) {
    it(`JS8, Phone, CW, RTTY, PSK and JTTY: the call in their own strip${where}`, () => {
      expect(on({ section: 'digital', tier: 'JS8', qso: FT, fieldDay }, { js8: 'W1AW' })).toBe('W1AW')
      for (const section of ['phone', 'cw', 'rtty'] as const) expect(on({ section, fieldDay }, { [section]: 'W1AW' })).toBe('W1AW')
      expect(on({ section: 'keyboard', keyboardMode: 'PSK31', fieldDay }, { psk: 'W1AW' })).toBe('W1AW')
      expect(on({ section: 'keyboard', keyboardMode: 'JTTY', fieldDay }, { jtty: 'W1AW' })).toBe('W1AW')
    })

    it(`with that strip empty it is nobody, whatever the others were left with${where}`, () => {
      expect(on({ section: 'digital', tier: 'JS8', qso: FT, fieldDay }, { js8: '' })).toBeNull()
      for (const section of ['phone', 'cw', 'rtty'] as const) expect(on({ section, qso: FT, fieldDay }, { [section]: '' })).toBeNull()
      expect(on({ section: 'keyboard', keyboardMode: 'QPSK31', fieldDay }, { psk: '' })).toBeNull()
      expect(on({ section: 'keyboard', keyboardMode: 'JTTY', fieldDay }, { jtty: '' })).toBeNull()
    })
  }

  it('SSTV sends in the Phone section and has no contact', () => {
    expect(on({ section: 'phone', qso: FT }, {}, 'sstv')).toBeNull()
  })

  it('APRS holding the radio in FM has none either, whatever section it came from', () => {
    const from: Radio[] = [
      { section: 'digital', qso: FT },
      { section: 'digital', tier: 'JS8' },
      { section: 'rtty' },
      { section: 'keyboard', keyboardMode: 'PSK31' },
    ]
    for (const r of from) {
      expect(on({ ...r, sideband: 'FM' }, {}, 'aprs')).toBeNull()
      // Its internet feed alone moves no radio: the contact under it goes on.
      expect(on(r, {}, 'aprs')).not.toBeNull()
    }
  })

  it('a call typed on the Contest screen, in the contest logger window or on Satellites leads while it stands', () => {
    for (const typed of ['contest', 'logger', 'sats'] as const) {
      for (const r of [{ section: 'phone' }, { section: 'rtty' }, { section: 'digital', qso: FT }]) {
        expect(on(r, { [typed]: 'W1AW' })).toBe('W1AW')
        expect(on(r, { [typed]: '' })).toBe(on(r))
      }
    }
  })
})
