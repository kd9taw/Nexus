// @vitest-environment jsdom
//
// FT2 ON DECODE DEPTH DEEP, ON A COMPUTER IT RUNS LATE ON (#740). The engine counts it and Nexus only says it: a quiet
// note in the strip's note cell, with what the operator can do in it and the whole of it on hover. It moves nothing, takes no control away, never
// stands ahead of a caution or the contest chip, and leaves the message going out its cell where the two share one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { OperateQsoStrip } from './OperateQsoStrip'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import { __resetLayoutForTests } from '../features/layout'
import { ALARM, QSO, RADIO, stripSpies } from './ftFull.fixture.testkit'
import { availableLocales, installCatalog, setLocale, t } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'

vi.mock('../api', () => {
  const ok = vi.fn(async () => ({}))
  return { dismissTxAlarm: ok, requestWindowAttention: ok }
})

beforeEach(() => {
  localStorage.clear()
  __resetLayoutForTests()
})
afterEach(() => {
  cleanup()
  setLocale('en')
})

type Props = Partial<Parameters<typeof OperateQsoStrip>[0]>
const IDLE = { ...QSO, dxcall: null, txNow: null, txCount: 0 } as typeof QSO
const el = (over: Props, tier: BoardTier = 'xl') => (
  <FrameInfoProvider value={{ tier, width: 1264, widgets: new Set<string>(), fold: false }}>
    <OperateQsoStrip qso={IDLE} radio={RADIO} {...stripSpies()} {...over} />
  </FrameInfoProvider>
)
const top = () => document.querySelector('[data-note]')?.getAttribute('data-note')
const said = () => document.querySelector<HTMLElement>('[data-note="deeplate"] > .ftstrip-note-words')
const form = () => document.querySelector('.cockpit-ftstrip')!.getAttribute('data-strip-form')
const layout = (l: string) => {
  localStorage.setItem('nexus-layout', l)
  __resetLayoutForTests()
}

describe('FT2 on Deep running late is said in the note cell', () => {
  it('quietly, with the way out on hover, and only while it does', () => {
    const { rerender } = render(el({ deepLate: true }))
    expect(said()?.textContent).toBe('Deep runs late. Norm is less work, but hears fewer very weak stations.')
    expect(said()?.title).toContain('Settings ▸ FT8 and FT4')
    // Norm is named with what it costs, and as less work, never as being in time.
    expect(said()?.title).toContain('Decode depth Norm is less work for the computer: it hears stations down to about -12 dB about as well as Deep, weaker ones less often.')
    expect(said()?.title).toContain('It is the depth of your other modes too.')
    expect(document.querySelector('[data-note="deeplate"]')?.getAttribute('data-level')).toBe('info')
    for (const deepLate of [false, undefined]) {
      rerender(el({ deepLate }))
      expect(said()).toBeNull()
      expect(top()).toBeUndefined()
    }
  })

  it('no control of the strip comes, goes or changes with it', () => {
    const controls = () => [...document.querySelectorAll<HTMLButtonElement>('.cockpit-ftstrip button, .cockpit-ftstrip input')].map((b) => [b.className, b.textContent, b.disabled])
    const { rerender } = render(el({}))
    const before = controls()
    expect(before.length).toBeGreaterThan(5)
    rerender(el({ deepLate: true }))
    expect(controls()).toEqual(before)
  })

  it('behind an alarm, a caution and the contest chip', () => {
    for (const [over, key] of [
      [{ alarms: [ALARM] }, `alarm-${ALARM.id}`],
      [{ radio: { ...RADIO, filterWidthHz: 500 } }, 'filter'],
      [{ contestChip: <button type="button">CONTEST</button> }, 'contest'],
    ] as [Props, string][]) {
      render(el({ deepLate: true, ...over }))
      expect(top()).toBe(key)
      cleanup()
    }
  })

  it('a note that waits behind it is in its hover', () => {
    render(el({ deepLate: true, radio: { ...RADIO, ifShiftHz: 300 } }))
    expect(top()).toBe('deeplate')
    expect(said()?.title).toContain(t('operate.strip.ifShift.title', { hz: '+300' }))
  })

  it('in the cell it shares with the message, the message going out stays', () => {
    for (const [l, tier, forms] of [['full', 'lg', ['shared']], ['simple', 'lg', ['simple', 'simpleTwo']]] as [string, BoardTier, string[]][]) {
      layout(l)
      const { rerender } = render(el({ deepLate: true }, tier))
      expect(forms, l).toContain(form())
      expect(top(), l).toBe('deeplate')
      rerender(el({ deepLate: true, qso: QSO }, tier))
      expect(top(), l).toBeUndefined()
      expect(document.querySelector('[data-cell="msgnote"]')?.textContent, l).toContain('JA1XYZ KD9TAW R-12')
      // One on the air with none queued behind it, too.
      rerender(el({ deepLate: true, txOnAir: 'JA1XYZ KD9TAW 73' }, tier))
      expect(top(), l).toBeUndefined()
      expect(document.querySelector('[data-cell="msgnote"]')?.textContent, l).toContain('JA1XYZ KD9TAW 73')
      cleanup()
    }
    // In a cell of its own it stands beside the message.
    layout('full')
    render(el({ deepLate: true, qso: QSO }))
    expect(form()).toBe('wide')
    expect(top()).toBe('deeplate')
  })

  it('names the depth keys as each language draws them', () => {
    for (const [code, catalog] of Object.entries({ de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT })) installCatalog(code, catalog)
    expect(availableLocales()).toHaveLength(9)
    for (const code of availableLocales()) {
      setLocale(code)
      const title = t('operate.strip.deepLate.title')
      expect(t('operate.strip.deepLate.words'), code).toContain(t('operate.header.decodeDepth.norm'))
      for (const k of ['fast', 'norm', 'deep'] as const) expect(title, code).toContain(t(`operate.header.decodeDepth.${k}`))
      expect(title, code).toContain(t('settings.tabs.ft'))
    }
  })
})
