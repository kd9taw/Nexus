// @vitest-environment jsdom
//
// THE TX LOCK NAMES THE DIAL THAT LOCKS IT. With two receivers the radio may transmit on the one
// the operator is not listening on (`txOtherDial`); "this frequency is outside your license
// privileges" is then said of a frequency that is fine.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { BandPicker } from '../components/BandPicker'
import { BandMap } from '../components/BandMap'
import { BandStrip } from '../components/BandStrip'
import { CockpitTxStrip } from '../components/CockpitTxStrip'
import { esmTxRefusal } from './esm'
import { esmRefusalText } from './esmWords'
import type { AppSnapshot } from '../types'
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

const radio = (more: Partial<AppSnapshot['radio']>) =>
  ({ dialMhz: 14.25, band: '20m', txAllowed: false, ...more }) as AppSnapshot['radio']

const MAIN_OUTSIDE =
  'TX locked — the radio may transmit on MAIN, 14.2000 MHz, and that is outside your license privileges.'

describe('the TX lock on a radio with two receivers', () => {
  it('names the other dial, and says nothing where that is not the reason', () => {
    expect(txOtherDialWords(radio({ txOtherDial: { receiver: 'main', mhz: 14.2 } }))).toBe(MAIN_OUTSIDE)
    expect(txOtherDialWords(radio({ txOtherDial: { receiver: 'sub', mhz: 14.2 } }))).toContain('SUB, 14.2000 MHz')
    expect(txOtherDialWords(radio({}))).toBeUndefined()
  })

  it('never blames the licence for a dial the radio has not told', () => {
    const words = txOtherDialWords(radio({ txOtherDial: { receiver: 'main', mhz: null } }))
    expect(words).toContain('Press MAIN')
    const licence = /licen[csz]|lizenz|免許|лиценз|授权|授權|执照|執照/i
    for (const words of [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as Readonly<Record<string, unknown>>[]) {
      expect(words['txLock.otherDial'], 'control').toMatch(licence)
      expect(words['txLock.mainUnread']).toContain('MAIN')
      expect(words['txLock.mainUnread']).not.toMatch(licence)
    }
  })

  it('says a radio on a memory channel is why, with the key to press, and never blames the licence', () => {
    expect(txOtherDialWords(radio({ txLockedOnMemory: true }))).toBe(EN['txLock.onMemory'])
    const licence = /licen[csz]|lizenz|免許|лиценз|授权|授權|执照|執照/i
    for (const words of [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as Readonly<Record<string, unknown>>[]) {
      expect(words['txLock.onMemory']).toMatch(/Nexus.*V\/M.*VFO/)
      expect(words['txLock.onMemory']).not.toMatch(licence)
    }
    // Judged on VFO B's dial, the chip once named the split and the licence here.
    const snap = { radio: radio({ txLockedOnMemory: true, txEmissionMhz: 7.5688 }) } as AppSnapshot
    render(<BandPicker snap={snap} mode="phone" />)
    expect(document.querySelector('.tx-lock')?.getAttribute('title')).toBe(EN['txLock.onMemory'])
  })

  it('says a B press the radio has not confirmed is why, and that A opens it, ahead of a memory channel', () => {
    expect(txOtherDialWords(radio({ txVfoBUnconfirmed: true, txLockedOnMemory: true }))).toBe(EN['txLock.vfoB'])
    const licence = /licen[csz]|lizenz|免許|лиценз|授权|授權|执照|執照/i
    for (const words of [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as Readonly<Record<string, unknown>>[]) {
      expect(words['txLock.vfoB']).toMatch(/VFO B/)
      expect(words['txLock.vfoB']).toMatch(/Nexus/)
      expect(words['txLock.vfoB']).toMatch(/VFO A/)
      expect(words['txLock.vfoB']).not.toMatch(licence)
    }
  })

  it('says that VFO A, or the split behind it, is waited for, what helps, and never that B was pressed', () => {
    expect(txOtherDialWords(radio({ txVfoAUnconfirmed: true }))).toBe(EN['txLock.vfoA'])
    expect(txOtherDialWords(radio({ txSplitUnconfirmed: true }))).toBe(EN['txLock.splitBehindA'])
    const licence = /licen[csz]|lizenz|免許|лиценз|授权|授權|执照|執照/i
    for (const words of [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as Readonly<Record<string, string>>[]) {
      const [a, split] = [words['txLock.vfoA'], words['txLock.splitBehindA']]
      expect(a).toMatch(/VFO A.*VFO A.*Nexus/)
      expect(split).toMatch(/SPLIT/)
      for (const said of [a, split]) {
        expect(said).not.toMatch(licence)
        // The letter B, as no word of these two says it.
        expect(said).not.toMatch(/(^|[^A-Za-z])B([^A-Za-z]|$)/)
        expect(said).not.toBe(words['txLock.vfoB'])
      }
    }
    expect(new Set([DE, ES, FR, IT, JA, RU, ZH, ZH_HANT, EN].map((w) => (w as Record<string, string>)['txLock.vfoA'])).size).toBe(9)
  })

  it('says that a remembered XIT is why and the two ways out, behind the VFO locks, no longer than they are', () => {
    const own = { txXitRemembered: true, txOtherDial: { receiver: 'main', mhz: 14.351 } } as const
    expect(txOtherDialWords(radio(own))).toBe(EN['txLock.rememberedXit'])
    expect(txOtherDialWords(radio({ ...own, txVfoAUnconfirmed: true }))).toBe(EN['txLock.vfoA'])
    for (const words of [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as Readonly<Record<string, string>>[]) {
      const said = words['txLock.rememberedXit']
      expect(said).toMatch(/XIT.*\+.*−.*XIT/)
      expect(said.length).toBeLessThanOrEqual(Math.max(words['txLock.splitBehindA'].length, words['txLock.vfoB'].length))
    }
    expect(new Set([DE, ES, FR, IT, JA, RU, ZH, ZH_HANT, EN].map((w) => (w as Record<string, string>)['txLock.rememberedXit'])).size).toBe(9)
  })

  it('says that the satellite picked is receive only and how to let it go, first of all, in every language', () => {
    const own = { txSatReceiveOnly: true, txLockedOnMemory: true, txVfoBUnconfirmed: true, txSatUplinkMissing: true } as const
    expect(txOtherDialWords(radio(own))).toBe(EN['txLock.satReceiveOnly'])
    const licence = /licen[csz]|lizenz|免許|лиценз|授权|授權|执照|執照/i
    const all = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as Readonly<Record<string, string>>[]
    for (const words of all) {
      const said = words['txLock.satReceiveOnly']
      // The choice that lets it go, as it reads in the list of that language, and the screen it is on.
      expect(said).toContain(words['sat.transponder.none.label'])
      expect(said).toContain(words['sat.head.title'])
      // As every other lock begins.
      expect(said.slice(0, 5)).toBe(words['txLock.onMemory'].slice(0, 5))
      expect(said).not.toMatch(licence)
      expect(said.length).toBeLessThanOrEqual(words['txLock.satUplink'].length)
    }
    expect(new Set(all.map((w) => w['txLock.satReceiveOnly'])).size).toBe(9)
    render(<BandPicker snap={{ radio: radio({ txSatReceiveOnly: true }) } as AppSnapshot} mode="phone" />)
    expect(document.querySelector('.tx-lock')?.getAttribute('title')).toBe(EN['txLock.satReceiveOnly'])
  })

  it("says that the satellite's uplink is not on the radio, in every language, and never the licence", () => {
    expect(txOtherDialWords(radio({ txSatUplinkMissing: true }))).toBe(EN['txLock.satUplink'])
    const licence = /licen[csz]|lizenz|免許|лиценз|授权|授權|执照|執照/i
    const all = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT].map((w) => (w as Readonly<Record<string, string>>)['txLock.satUplink'])
    for (const said of all) {
      // The two ways out that are controls, by the names on the screen.
      expect(said).toMatch(/SPLIT/)
      expect(said).toMatch(/VFO/)
      expect(said).not.toMatch(licence)
    }
    expect(new Set(all).size).toBe(9)
    const snap = { radio: radio({ txSatUplinkMissing: true, txEmissionMhz: 435.647 }) } as AppSnapshot
    render(<BandPicker snap={snap} mode="phone" />)
    expect(document.querySelector('.tx-lock')?.getAttribute('title')).toBe(EN['txLock.satUplink'])
  })

  it('names the Moon panel’s None while a Doppler method is picked, before every other reason, in every language', () => {
    const moonSteer = { method: 'full', rxHz: -307, dialMhz: 144.119693, state: 'follows' } as const
    expect(txOtherDialWords(radio({ moonSteer, txVfoBUnconfirmed: true }))).toBe(EN['txLock.moon'])
    expect(txOtherDialWords(radio({ moonSteer: { ...moonSteer, method: 'none', state: 'mode' } }))).toBeFalsy()
    const all = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT].map((w) => (w as Readonly<Record<string, string>>)['txLock.moon'])
    for (const said of all) expect(said).toMatch(/Doppler.*None|None.*Doppler/)
    expect(new Set(all).size).toBe(9)
  })

  it('names no button that fails again where the radio refused the uplink, in every language', () => {
    const refused = radio({ txSatUplinkMissing: true, txSatUplinkRefused: true })
    expect(txOtherDialWords(refused)).toBe(EN['txLock.satUplinkRefused'])
    expect(EN['txLock.satUplinkRefused']).not.toContain('Turn SPLIT on')
    const words = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as Readonly<Record<string, string>>[]
    for (const w of words) {
      const said = w['txLock.satUplinkRefused']
      expect(said).toMatch(/VFO/)
      expect(said).toMatch(/CAT/)
      expect(said).not.toMatch(/licen[csz]|lizenz|免許|лиценз|授权|授權|执照|執照/i)
      // The ways out come first; SPLIT, which only tries again, comes behind them.
      expect(said.indexOf('SPLIT')).toBeGreaterThan(said.length / 3)
    }
    expect(new Set(words.map((w) => w['txLock.satUplinkRefused'])).size).toBe(9)
  })

  it('is what the band maps, Tune, ATU and Enter Sends Message say; where it is the licence they still say that', () => {
    const at = 'You: 14.250 MHz'
    const said = (r: AppSnapshot['radio']) => {
      const map = { band: '20m', dialMhz: 14.25, txAllowed: false, lockWords: txOtherDialWords(r), spots: [], onWorkSpot: () => {} }
      const { container } = render(
        <>
          <BandMap {...map} />
          <BandStrip {...map} />
          <CockpitTxStrip radio={r} onTune={() => {}} onAtuTune={() => {}} />
        </>,
      )
      const refusal = esmTxRefusal({ cockpit: 'cw', txEnabled: true, txAllowed: false, lockWords: map.lockWords, clockRepair: false })
      const words = {
        maps: ['.bandmap-dial', '.bandstrip-dial'].map((c) => container.querySelector(c)?.getAttribute('title')),
        tune: screen.getByRole('button', { name: 'Tune' }).title,
        atu: screen.getByRole('button', { name: 'ATU' }).title,
        enter: refusal && esmRefusalText(refusal),
      }
      cleanup()
      return words
    }
    const why = EN['txLock.onMemory']
    const memory = said(radio({ txLockedOnMemory: true, atu: false }))
    expect(memory.maps).toEqual([`${at}\n${why}`, `${at}\n${why}`])
    expect([memory.tune, memory.enter]).toEqual([why, why])
    expect(memory.atu).toContain(why)
    const licence = said(radio({ atu: false }))
    expect(licence.maps).toEqual([`${at} — transmit blocked (outside your privileges)`, `${at} — transmit blocked (outside your privileges)`])
    expect(licence.enter).toBe(EN['contest.esm.refused.txLocked'])
    expect(licence.tune + licence.atu).not.toContain('memory')
  })

  it('is what the band picker chip says, ahead of the sentence about the dial shown', () => {
    const snap = { radio: radio({ txOtherDial: { receiver: 'main', mhz: 14.2 } }) } as AppSnapshot
    render(<BandPicker snap={snap} mode="phone" />)
    expect(document.querySelector('.tx-lock')?.getAttribute('title')).toBe(MAIN_OUTSIDE)
  })
})
