// @vitest-environment jsdom
//
// #714 — the mark on a station that REPORTED HEARING ME, in Band Activity and the Call Roster.
//
// The station answers with the reports Getting Out already shows, kept apart by band and mode
// (`marks`). A row is marked only when its own callsign reported hearing me on the row's band, in
// the row's mode, within the last 30 minutes (and after Start fresh). No mark means no report and
// nothing more, so nothing is drawn in its place and the mark itself says so.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import { OperateDecodes } from './OperateDecodes'
import { OperateRoster } from './OperateRoster'
import { setGetoutSince } from '../features/getoutSince'
import { EN } from '../i18n/en'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import type { DecodeRow, Station } from '../types'

const NOW_MS = Date.UTC(2026, 11, 26, 14, 40, 0)
const NOW = NOW_MS / 1000

type Mark = { call: string; band: string; mode: string; time: number; snr: number | null }
let marks: Mark[] = []
let refuse = false
const getGettingOut = vi.fn(async (_since: number | null = null) => {
  if (refuse) throw new Error('no answer')
  return { count: 0, maxKm: 0, reports: [], marks }
})
vi.mock('../api', () => ({
  getDeclination: vi.fn(() => Promise.resolve(0)),
  openQrzPage: vi.fn(),
  getGettingOut: (since?: number | null) => getGettingOut(since),
}))

const heard = (call: string, over: Partial<Mark> = {}): Mark => ({ call, band: '20m', mode: 'FT8', time: NOW - 480, snr: -14, ...over })

const decode = (from: string, over: Partial<DecodeRow> = {}): DecodeRow => ({
  from, snr: -12, dtSec: 0.2, freqHz: 1200, message: `CQ ${from} FN31`, isCq: true, directedToMe: false, worked: false, tier: 'FT8', rv: 0, ...over,
})
const station = (call: string): Station => ({ call, grid: 'EN52', snr: -10, lastHeardSlot: 100, heardCount: 1, presence: 'active', worked: false })

const onCall = vi.fn()
const bandActivity = (decodes: DecodeRow[], band = '20m', tier: 'FT8' | 'FT4' = 'FT8', slot = 100) => (
  <OperateDecodes decodes={decodes} slot={slot} rxOffsetHz={1500} band={band} tier={tier} harqRescues={0} onCall={onCall} />
)
const roster = (calls: string[], band: string | undefined = '20m', feedMode: string | undefined = 'FT8') => (
  <OperateRoster stations={calls.map(station)} myGrid="EN52" currentSlot={100} needByCall={new Map()} band={band} feedMode={feedMode}
    selectedCall={null} onSelect={() => {}} onCall={onCall} />
)
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const rowOf = (call: string) => {
  const r = [...document.querySelectorAll<HTMLElement>('.decode-row, .or-row:not(.or-header)')].find((x) => x.textContent?.includes(call))
  expect(r, `a row for ${call}`).toBeDefined()
  return r!
}
const markOf = (call: string) => rowOf(call).querySelector<HTMLElement>('.heard-me-mark')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW_MS)
  localStorage.clear()
  setGetoutSince(null)
  marks = []
  refuse = false
  getGettingOut.mockClear()
  onCall.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const PANES: [string, (calls: string[], band?: string, mode?: 'FT8' | 'FT4') => React.ReactElement][] = [
  ['Band Activity', (calls, band, mode) => bandActivity(calls.map((c) => decode(c, { tier: mode ?? 'FT8' })), band, mode)],
  ['the Call Roster', (calls, band, mode) => roster(calls, band, mode)],
]

for (const [name, pane] of PANES) {
  describe(`${name} marks who reported hearing me`, () => {
    it('a portable call is not the home call, either way round', async () => {
      marks = [heard('DL1AA'), heard('W1AW/P')]
      render(pane(['DL1AA/P', 'W1AW', 'W1AW/P']))
      await settle()
      expect(markOf('DL1AA/P'), 'the home call reported').toBeNull()
      expect(markOf('W1AW/P'), 'its own report').not.toBeNull()
      expect(document.querySelectorAll('.heard-me-mark')).toHaveLength(1)
    })

    it('marks that station and no other', async () => {
      marks = [heard('DL1AA')]
      render(pane(['DL1AA', 'W1AW']))
      await settle()
      expect(markOf('DL1AA')).not.toBeNull()
      expect(markOf('W1AW')).toBeNull()
    })

    it('only on the band and in the mode of the report', async () => {
      marks = [heard('DL1AA', { band: '40m' }), heard('W1AW', { mode: 'FT4' })]
      const view = render(pane(['DL1AA', 'W1AW']))
      await settle()
      expect(markOf('DL1AA'), 'heard me on 40 m, the row is on 20 m').toBeNull()
      expect(markOf('W1AW'), 'heard me in FT4, the row is FT8').toBeNull()
      view.unmount()
      render(pane(['DL1AA', 'W1AW'], '40m', 'FT8'))
      await settle()
      expect(markOf('DL1AA')).not.toBeNull()
      expect(markOf('W1AW')).toBeNull()
    })

    it('goes when the report is 30 minutes old, though no new answer comes', async () => {
      marks = [heard('DL1AA', { time: NOW - 1800 + 60 })]
      render(pane(['DL1AA']))
      await settle()
      expect(markOf('DL1AA')).not.toBeNull()
      refuse = true
      await act(async () => { await vi.advanceTimersByTimeAsync(59_000) })
      expect(markOf('DL1AA'), 'still inside the 30 minutes').not.toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
      expect(markOf('DL1AA')).toBeNull()
    })

    it('says where, when and how strong, and what no mark means', async () => {
      marks = [heard('DL1AA'), heard('W1AW', { snr: null })]
      render(pane(['DL1AA', 'W1AW']))
      await settle()
      const title = markOf('DL1AA')!.title
      expect(title).toContain('20m')
      expect(title).toContain('FT8')
      // The time is the report's arrival, not when the station heard me.
      expect(title).toContain('Report received at 14:32 UTC')
      expect(title).toContain('-14 dB')
      expect(title).toMatch(/no mark/i)
      expect(title).toMatch(/not that/i)
      expect(title, 'the credit the feed asks for').toContain('Data from PSK Reporter')
      expect(markOf('W1AW')!.title).not.toContain('dB')
      // The row's label stands in for its content to a screen reader, so it says it too.
      expect(rowOf('DL1AA').getAttribute('aria-label')).toContain('reported hearing you, report received at 14:32 UTC')
    })

    it('an unmarked row says nothing about it, anywhere', async () => {
      marks = [heard('DL1AA')]
      render(pane(['DL1AA', 'W1AW']))
      await settle()
      expect(rowOf('W1AW').outerHTML).not.toMatch(/hear(d|ing) you/i)
    })

    it('follows Start fresh, as the Getting Out box does', async () => {
      marks = [heard('DL1AA')]
      render(pane(['DL1AA']))
      await settle()
      marks = []
      act(() => setGetoutSince(NOW - 10))
      await settle()
      expect(getGettingOut).toHaveBeenLastCalledWith(NOW - 10)
      expect(markOf('DL1AA')).toBeNull()
    })

    it('a double-click on the mark works the station', async () => {
      marks = [heard('DL1AA')]
      render(pane(['DL1AA']))
      await settle()
      const m = markOf('DL1AA')!
      fireEvent.click(m, { detail: 1 })
      fireEvent.click(m, { detail: 2 })
      fireEvent.doubleClick(m)
      expect(onCall).toHaveBeenCalledTimes(1)
      expect(onCall.mock.calls[0][0]).toBe('DL1AA')
    })
  })
}

describe('the words', () => {
  it('in every language the time is the report’s, in a sentence of its own', () => {
    for (const [name, cat] of Object.entries({ EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT })) {
      for (const key of ['operate.heardMe.title', 'operate.heardMe.title.noSnr'] as const) {
        const sentences = String(cat[key]).split(/(?<=[.。])\s*/).filter(Boolean)
        expect(sentences, `${name} ${key}`).toHaveLength(3)
        expect(sentences[0], `${name} ${key}: the sentence that says they heard me names no time`).not.toContain('{{time}}')
        expect(sentences[1], `${name} ${key}`).toContain('{{time}} UTC')
      }
      expect(cat['operate.heardMe.aria'], name).toContain('{{time}} UTC')
    }
  })

  it('a strong report keeps its plus', async () => {
    marks = [heard('DL1AA', { snr: 7 })]
    render(bandActivity([decode('DL1AA')]))
    await settle()
    expect(markOf('DL1AA')!.title).toContain('at +7 dB')
  })
})

describe('rows that need care', () => {
  it('a hashed call is the station it names', async () => {
    marks = [heard('DL1AA/P')]
    render(bandActivity([decode('<DL1AA/P>')]))
    await settle()
    expect(markOf('DL1AA/P')).not.toBeNull()
  })

  it('a station signing with a slash is marked by its own report', async () => {
    marks = [heard('DL1AA/P')]
    render(bandActivity([decode('DL1AA/P'), decode('DL1AA')]))
    await settle()
    expect(markOf('DL1AA/P')).not.toBeNull()
    expect(rowOf('CQ DL1AA FN31').querySelector('.heard-me-mark')).toBeNull()
  })

  // A browser fires a timer of more than 2^31 - 1 ms at once, so an uncapped one would redraw without end. The
  // clock of these tests does not do that, so the waits asked for are read instead.
  it('a report dated far ahead asks for no wait longer than a browser can hold', async () => {
    const asked = vi.spyOn(globalThis, 'setTimeout')
    marks = [heard('DL1AA', { time: NOW + 90 * 86_400 })]
    render(bandActivity([decode('DL1AA')]))
    await settle()
    expect(markOf('DL1AA'), 'the report came').not.toBeNull()
    const waits = asked.mock.calls.map(([, ms]) => ms ?? 0)
    asked.mockRestore()
    expect(waits).toContain(1_800_000)
    expect(Math.max(...waits)).toBeLessThan(2 ** 31)
  })

  it('a row kept from before a band change goes by the band it was heard on', async () => {
    marks = [heard('DL1AA', { band: '40m' }), heard('W1AW')]
    const view = render(bandActivity([decode('DL1AA'), decode('W1AW')]))
    await settle()
    view.rerender(bandActivity([decode('JA1XYZ')], '40m', 'FT8', 102))
    await settle()
    expect(markOf('W1AW'), 'heard me on 20 m, where the row was heard').not.toBeNull()
    expect(markOf('DL1AA'), 'heard me on 40 m, the row is from 20 m').toBeNull()
  })

  it('my own transmitted line is never marked', async () => {
    marks = [heard('KD9TAW')]
    render(bandActivity([decode('KD9TAW', { mine: true }), decode('W1AW')]))
    await settle()
    expect(markOf('KD9TAW')).toBeNull()
  })

  it('a roster that is not told its band and mode marks nothing', async () => {
    marks = [heard('DL1AA')]
    render(
      <OperateRoster stations={[station('DL1AA')]} myGrid="EN52" currentSlot={100} needByCall={new Map()} selectedCall={null}
        onSelect={() => {}} onCall={onCall} />,
    )
    await settle()
    expect(markOf('DL1AA')).toBeNull()
  })

  it('a station from before this answer had marks draws none and breaks nothing', async () => {
    marks = undefined as unknown as Mark[]
    render(bandActivity([decode('DL1AA')]))
    await settle()
    expect(markOf('DL1AA')).toBeNull()
  })

  it('both panes on one screen share one request', async () => {
    marks = [heard('DL1AA')]
    render(<>{bandActivity([decode('DL1AA')])}{roster(['DL1AA'])}</>)
    await settle()
    expect(getGettingOut).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll('.heard-me-mark')).toHaveLength(2)
  })
})
