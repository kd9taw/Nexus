// @vitest-environment jsdom
//
// THE TX LOCK NAMES THE DIAL THAT LOCKS IT. With two receivers the radio may transmit on the one
// the operator is not listening on (`txOtherDial`); "this frequency is outside your license
// privileges" is then said of a frequency that is fine.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { BandPicker } from '../components/BandPicker'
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

  it('is what the band picker chip says, ahead of the sentence about the dial shown', () => {
    const snap = { radio: radio({ txOtherDial: { receiver: 'main', mhz: 14.2 } }) } as AppSnapshot
    render(<BandPicker snap={snap} mode="phone" />)
    expect(document.querySelector('.tx-lock')?.getAttribute('title')).toBe(MAIN_OUTSIDE)
  })
})
