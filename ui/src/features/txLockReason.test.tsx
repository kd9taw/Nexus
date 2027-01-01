// @vitest-environment jsdom
//
// Transmit locked says why (#829). An Extra in LSB on 7.1136 MHz read "outside your license privileges" although the
// mode was what was wrong there. The engine decides which it is (`txLockReason`, lock_reason.rs); here are the words,
// one source for every screen (`txOtherDialWords`), and the screens that say them.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { AppSnapshot, TxLockReason } from '../types'
import { BandMap } from '../components/BandMap'
import { BandPicker } from '../components/BandPicker'
import { CockpitTxStrip } from '../components/CockpitTxStrip'
import { esmRefusalText } from './esmWords'
import { esmTxRefusal } from './esm'
import { txOtherDialWords } from './txOtherDial'
import { EN } from '../i18n/en'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  getLicensedBandPlan: vi.fn(async () => []),
}))

afterEach(cleanup)

const REPORTED: TxLockReason = {
  why: 'wrongMode', mode: 'phone', here: ['cw', 'digital'], class: 'extra', needs: null, way: 'startsAt', wayMhz: 7.125,
}
const radio = (r: Partial<TxLockReason>, more: Partial<AppSnapshot['radio']> = {}) =>
  ({ dialMhz: 7.1136, txEmissionMhz: 7.1136, band: '40m', txAllowed: false, txLockReason: { ...REPORTED, ...r }, ...more }) as AppSnapshot['radio']
const said = (r: Partial<TxLockReason>, more: Partial<AppSnapshot['radio']> = {}) => txOtherDialWords(radio(r, more))

const WORDS = 'TX locked. CW and digital only on this frequency. Phone starts at 7.125.'

describe('the words of a license lock', () => {
  it('say it is the mode, and never the license, where an Extra is blocked too', () => {
    expect(said({})).toBe(WORDS)
    expect(said({ here: ['cw'], class: 'technician', way: 'otherBand', wayMhz: null })).toBe(
      'TX locked. CW only on this frequency. You have no phone segment on this band. Pick another band.',
    )
    expect(said({ mode: 'digital', here: ['cw', 'phone'], way: 'endsAt', wayMhz: 14.15 })).toBe(
      'TX locked. CW and phone only on this frequency. Digital ends at 14.150.',
    )
    expect(said({ here: [], class: 'general', wayMhz: 7.175 })).toBe(
      'TX locked. Phone is not allowed on this frequency. Phone starts at 7.175.',
    )
  })

  it('say a frequency is in no ham band', () => {
    expect(said({ why: 'outsideBands', here: [], way: 'pickABand', wayMhz: null })).toBe(
      'TX locked. This frequency is outside the US ham bands. Pick a band.',
    )
    expect(said({ why: 'outsideBands', here: [], way: 'sixtyMeters', wayMhz: null })).toBe(
      'TX locked. This frequency is outside the US ham bands. On 60 m, keep your whole signal on a channel or between 5.3515 and 5.3665.',
    )
  })

  it('name the lowest class that may, the class set, and where that one starts', () => {
    const low: Partial<TxLockReason> = { why: 'classTooLow', here: [], class: 'general' }
    expect(said({ ...low, needs: 'advanced', wayMhz: 14.225 })).toBe(
      'TX locked. Phone on this frequency needs Advanced class or higher, and Settings has yours as General. For General, phone starts at 14.225.',
    )
    expect(said({ ...low, needs: 'extra', mode: 'cw', wayMhz: 14.025 })).toBe(
      'TX locked. CW on this frequency needs Amateur Extra class, and Settings has yours as General. For General, CW starts at 14.025.',
    )
    expect(said({ ...low, class: 'technician', needs: 'general', way: 'endsAt', wayMhz: 28.5 })).toBe(
      'TX locked. Phone on this frequency needs General class or higher, and Settings has yours as Technician. For Technician, phone ends at 28.500.',
    )
  })

  it('say which way to tune when the signal reaches past an edge', () => {
    expect(said({ why: 'pastAnEdge', way: 'tuneUp' })).toBe(
      'TX locked. Your signal would reach below 7.125, where phone starts. Tune up a little.',
    )
    expect(said({ why: 'pastAnEdge', way: 'tuneDown', wayMhz: 7.3 })).toBe(
      'TX locked. Your signal would reach above 7.300, where phone ends. Tune down a little.',
    )
  })

  it('name the frequency first where it is not the dial shown', () => {
    expect(said({}, { dialMhz: 7.2 })).toBe(
      'TX locked. You transmit on 7.1136 MHz. CW and digital only on this frequency. Phone starts at 7.125.',
    )
  })

  it('come after every lock that has its own words, and there are none without a reason', () => {
    expect(said({}, { txLockedOnMemory: true })).toBe(EN['txLock.onMemory'])
    expect(said({}, { txOtherDial: { receiver: 'main', mhz: null } })).toBe(EN['txLock.mainUnread'])
    expect(txOtherDialWords({ ...radio({}), txLockReason: null })).toBeUndefined()
  })

  it('stand in all nine languages, and none of the mode sentences blames the license', () => {
    const all = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as unknown as Readonly<Record<string, string>>[]
    const license = /licen[csz]|lizenz|免許|лиценз|授权|授權|执照|執照/i
    expect(EN['txLock.otherDial'], 'control').toMatch(license)
    const keys = Object.keys(EN).filter((k) => /^txLock\.(locked|transmitsOn|mode\.|why\.|way\.)/.test(k))
    expect(keys.length).toBe(21)
    for (const key of keys) for (const words of all) expect(words[key], key).toBeTruthy()
    for (const key of keys.filter((k) => /\.why\.(cw|notHere|outside)|\.way\.(starts|ends|tune|other)/.test(k)))
      for (const words of all) expect(words[key], key).not.toMatch(license)
  })
})

describe('the screens that say it', () => {
  it('the band picker chip, the band map, Tune, ATU and Enter Sends Message', () => {
    const r = radio({}, { atu: false })
    const snap = { radio: r } as AppSnapshot
    const { container } = render(
      <>
        <BandPicker snap={snap} mode="phone" />
        <BandMap band="40m" dialMhz={7.1136} txAllowed={false} lockWords={txOtherDialWords(r)} spots={[]} onWorkSpot={() => {}} />
        <CockpitTxStrip radio={r} onTune={() => {}} onAtuTune={() => {}} />
      </>,
    )
    expect(container.querySelector('.tx-lock')?.getAttribute('title')).toBe(WORDS)
    expect(container.querySelector('.bandmap-dial')?.getAttribute('title')).toBe(`You: 7.114 MHz\n${WORDS}`)
    expect(screen.getByRole('button', { name: 'Tune' }).title).toBe(WORDS)
    expect(screen.getByRole('button', { name: 'ATU' }).title).toContain(WORDS)
    const enter = esmTxRefusal({ cockpit: 'cw', txEnabled: true, txAllowed: false, lockWords: txOtherDialWords(r), clockRepair: false })
    expect(enter && esmRefusalText(enter)).toBe(WORDS)
  })
})
