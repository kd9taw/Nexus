// @vitest-environment jsdom
//
// Transmit locked says why (#829). An Extra in LSB on 7.1136 MHz read "outside your license privileges" although the
// mode was what was wrong there. The engine decides which it is (`txLockReason`, lock_reason.rs); here are the words,
// one source for every screen (`txOtherDialWords`), and the screens that say them.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { AppSnapshot, TxLockReason } from '../types'
import { BandMap } from '../components/BandMap'
import { BandPicker } from '../components/BandPicker'
import { Toasts } from '../components/Toasts'
import { CockpitTxStrip } from '../components/CockpitTxStrip'
import { esmRefusalText } from './esmWords'
import { esmTxRefusal } from './esm'
import { pushLockToast, refusalWords, toastRefusal, txOtherDialWords } from './txOtherDial'
import { dismissToast, pushToast, subscribeToasts, type Toast } from '../toast'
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
  why: 'wrongMode', mode: 'phone', here: ['cw', 'digital'], hereForClass: false, class: 'extra', needs: null, way: 'startsAt', wayMhz: 7.125, wayForClass: false, also: null,
}
const radio = (r: Partial<TxLockReason>, more: Partial<AppSnapshot['radio']> = {}) =>
  ({ dialMhz: 7.1136, txEmissionMhz: 7.1136, band: '40m', txAllowed: false, txLockReason: { ...REPORTED, ...r }, ...more }) as AppSnapshot['radio']
const said = (r: Partial<TxLockReason>, more: Partial<AppSnapshot['radio']> = {}) => txOtherDialWords(radio(r, more))

const WORDS = 'TX locked. CW and digital only on this frequency. Phone starts at 7.125.'

describe('the words of a license lock', () => {
  it('say it is the mode, and never the license, where an Extra is blocked too', () => {
    expect(said({})).toBe(WORDS)
    expect(said({ here: ['cw'] })).toBe('TX locked. CW only on this frequency. Phone starts at 7.125.')
    expect(said({ here: ['cw'], hereForClass: true, class: 'technician', way: 'otherBand', wayMhz: null })).toBe(
      'TX locked. For Technician, CW only on this frequency. You have no phone segment on this band. Pick another band.',
    )
    expect(said({ mode: 'digital', here: ['cw', 'phone'], way: 'endsAt', wayMhz: 14.15 })).toBe(
      'TX locked. CW and phone only on this frequency. Digital ends at 14.150.',
    )
    expect(said({ here: [], hereForClass: true, class: 'general', wayMhz: 7.175, wayForClass: true })).toBe(
      'TX locked. Phone is not allowed on this frequency. For General, phone starts at 7.175.',
    )
  })

  it('say a frequency is in no ham band', () => {
    expect(said({ why: 'outsideBands', here: [], way: 'pickABand', wayMhz: null })).toBe(
      'TX locked. This frequency is outside the US ham bands. Pick a band.',
    )
  })

  it('name the frequencies of 60 m, each mode its own', () => {
    const on60: Partial<TxLockReason> = { why: 'pastAnEdge', here: [], wayMhz: null }
    const past = 'TX locked. Your signal would reach past the edge. '
    expect(said({ ...on60, mode: 'digital', way: 'sixtyMeters' })).toBe(
      `${past}On 60 m, keep your whole signal on a channel or between 5.3515 and 5.3665.`,
    )
    expect(said({ ...on60, way: 'sixtyPhone' })).toBe(
      `${past}On 60 m, pick USB and set the dial to 5.3305, 5.3465, 5.3715 or 5.4035, or keep your whole signal between 5.3515 and 5.3665.`,
    )
    expect(said({ ...on60, why: 'wrongMode', mode: 'cw', way: 'sixtyCw' })).toBe(
      'TX locked. CW is not allowed on this frequency. On 60 m, send CW on the center of a channel (5.332, 5.348, 5.373 or 5.405) or between 5.3515 and 5.3665.',
    )
    expect(said({ ...on60, mode: 'cw', way: 'sixtySoundcardCw' })).toBe(
      `${past}On 60 m, the Soundcard keyer can send CW only between 5.3515 and 5.3665.`,
    )
  })

  it('name the lowest class that may, the class set, and where that one starts', () => {
    const low: Partial<TxLockReason> = { why: 'classTooLow', here: [], hereForClass: true, class: 'general', wayForClass: true }
    expect(said({ ...low, needs: 'advanced', wayMhz: 14.225 })).toBe(
      'TX locked. Phone on this frequency needs Advanced class or higher, and Settings has yours as General. For General, phone starts at 14.225.',
    )
    expect(said({ ...low, needs: 'extra', mode: 'cw', wayMhz: 14.025 })).toBe(
      'TX locked. CW on this frequency needs Amateur Extra class, and Settings has yours as General. For General, CW starts at 14.025.',
    )
    expect(said({ ...low, class: 'technician', needs: 'general', way: 'endsAt', wayMhz: 28.5 })).toBe(
      'TX locked. Phone on this frequency needs General class or higher, and Settings has yours as Technician. For Technician, phone ends at 28.500.',
    )
    expect(said({ ...low, class: 'technician', needs: 'general', way: 'tenMeterSsb', wayMhz: null, wayForClass: false })).toBe(
      'TX locked. Phone on this frequency needs General class or higher, and Settings has yours as Technician. For Technician, phone on 10 m is SSB only, from 28.300 to 28.500.',
    )
  })

  it('say which way to tune when the signal reaches past an edge', () => {
    expect(said({ why: 'pastAnEdge', way: 'tuneUp' })).toBe(
      'TX locked. Your signal would reach past the edge. Phone starts at 7.125. Tune up a little.',
    )
    expect(said({ why: 'pastAnEdge', way: 'tuneDown', wayMhz: 7.3 })).toBe(
      'TX locked. Your signal would reach past the edge. Phone ends at 7.300. Tune down a little.',
    )
  })

  it('at an edge of the class say it is the class’s, and never that another class is needed', () => {
    expect(said({ why: 'pastAnEdge', class: 'general', way: 'tuneUp', wayMhz: 7.175, wayForClass: true })).toBe(
      'TX locked. Your signal would reach past the edge. For General, phone starts at 7.175. Tune up a little.',
    )
  })

  it('where the signal is inside, name what Nexus checks beside it', () => {
    const inside = { why: 'pastAnEdge', class: 'general', way: 'tuneUp', wayForClass: true } as const
    expect(said({ ...inside, wayMhz: 3.8, also: 'lsb' })).toBe(
      'TX locked. Your signal is inside, but Nexus also checks LSB here, and that reaches past the edge. For General, phone starts at 3.800. Tune up a little.',
    )
    expect(said({ ...inside, mode: 'cw', wayMhz: 14.025, also: 'dial' })).toBe(
      'TX locked. Your signal is inside, but Nexus also checks the dial, and the dial is past the edge. For General, CW starts at 14.025. Tune up a little.',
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
    expect(keys.length).toBe(29)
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

describe('a send the engine refused', () => {
  const ENGINE = 'TX locked — this frequency is outside your license privileges'
  const JTTY = 'TX locked — the Tx frequency is outside your license privileges'

  it('says the words of the lock for the license sentence, and every other refusal as it came', () => {
    for (const said of [ENGINE, JTTY, new Error(ENGINE)]) expect(refusalWords(said, WORDS)).toBe(WORDS)
    expect(refusalWords(ENGINE, undefined), 'no reason to name').toBe(ENGINE)
    expect(refusalWords('TX is off — turn TX on first', WORDS)).toBe('TX is off — turn TX on first')
  })
})

describe('the pop-up of a refused send', () => {
  it('stays 8 seconds, and a screen reader hears it once', () => {
    vi.useFakeTimers()
    try {
      render(<Toasts />)
      act(() => pushLockToast(WORDS))
      const shown = () => document.querySelector('.ui-toast-msg') !== null
      // Radix reads a toast through a live region of its own beside the pop-up, and takes it away again.
      const read = () => [...document.querySelectorAll('[role="status"]')].some((e) => e.textContent?.includes(WORDS))
      let heard = 0
      for (let ms = 0, before = false; ms < 7900; ms += 100) {
        act(() => void vi.advanceTimersByTime(100))
        if (read() && !before) heard++
        before = read()
        expect(shown(), `${ms} ms`).toBe(true)
      }
      expect(heard).toBe(1)
      act(() => void vi.advanceTimersByTime(300))
      expect(shown()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('one lock pop-up at a time', () => {
  const SECOND = 'TX locked. Your signal would reach past the edge. For General, phone starts at 7.175. Tune up a little.'
  const ENGINE = 'TX locked — this frequency is outside your license privileges'
  let up: Toast[] = []
  const stop = subscribeToasts((all) => (up = all))
  afterAll(stop)
  const standing = () => up.map((x) => x.message)
  const shown = () => [...document.querySelectorAll('.ui-toast-msg')].map((e) => e.textContent)
  beforeEach(() => {
    vi.useFakeTimers()
    for (const x of up) dismissToast(x.id)
  })
  afterEach(() => void vi.useRealTimers())

  it('the second takes the place of the first, and has its own 8 seconds', () => {
    render(<Toasts />)
    act(() => pushLockToast(WORDS))
    act(() => void vi.advanceTimersByTime(2500))
    act(() => pushLockToast(SECOND))
    expect(shown()).toEqual([SECOND])
    act(() => void vi.advanceTimersByTime(7900))
    expect(shown()).toEqual([SECOND])
    act(() => void vi.advanceTimersByTime(200))
    expect(shown()).toEqual([])
  })

  it('leaves every other pop-up where it is', () => {
    pushToast('Could not read the radio', 'error')
    pushLockToast(WORDS)
    pushToast('Logged', 'success')
    pushLockToast(SECOND)
    expect(standing()).toEqual(['Could not read the radio', 'Logged', SECOND])
  })

  it('one that was closed, or ran out, does the next no harm', () => {
    pushLockToast(WORDS)
    dismissToast(up[0].id)
    pushToast('Logged', 'success', 0)
    vi.advanceTimersByTime(3000)
    pushLockToast(SECOND)
    vi.advanceTimersByTime(7900)
    expect(standing(), 'the closed one’s time takes nothing away').toEqual(['Logged', SECOND])
    vi.advanceTimersByTime(200)
    expect(standing()).toEqual(['Logged'])
    pushLockToast(WORDS)
    expect(standing()).toEqual(['Logged', WORDS])
    vi.advanceTimersByTime(7900)
    expect(standing()).toEqual(['Logged', WORDS])
  })

  it('a send the engine refused for a lock takes the same place, and one refused for another reason does not', () => {
    pushLockToast(WORDS)
    toastRefusal(ENGINE, SECOND, { what: 'Could not play F1' })
    expect(standing()).toEqual([`Could not play F1: ${SECOND}`])
    toastRefusal(new Error('TX is off — turn TX on first'), SECOND)
    expect(standing()).toEqual([`Could not play F1: ${SECOND}`, 'TX is off — turn TX on first'])
    // A lock with a sentence of its own, which stays as the engine said it, is a lock too.
    const voice = 'TX locked — a voice message would be outside your phone privileges here'
    toastRefusal(voice, undefined)
    expect(standing()).toEqual(['TX is off — turn TX on first', voice])
  })
})
