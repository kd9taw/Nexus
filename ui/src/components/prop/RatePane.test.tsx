// @vitest-environment jsdom
//
// THE RATE BOX, as a board draws it: the sentence first (is the rate holding, falling or climbing), then
// the contest screen's own readings and a bar per ten minutes. features/contestRate holds the arithmetic.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { FieldDayQso, FieldDayStatus } from '../../types'
import type { PaneContext } from '../connect/paneContext'
import { RatePane, rateAnswer, rateBuckets } from './RatePane'

const NOW = 1_800_000_000
const q = (agoSecs: number): FieldDayQso => ({ call: 'K1ABC', class: '', section: '', band: '20m', whenUnix: NOW - agoSecs }) as FieldDayQso
/** One contact every `everySecs`, from `fromAgo` seconds ago up to `toAgo`. */
const run = (fromAgo: number, toAgo: number, everySecs: number): FieldDayQso[] => {
  const out: FieldDayQso[] = []
  for (let a = fromAgo; a >= toAgo; a -= everySecs) out.push(q(a))
  return out
}
const fd = (log: FieldDayQso[], over: Partial<FieldDayStatus> = {}): FieldDayStatus =>
  ({ running: true, state: 'idle', qsoCount: log.length, sections: 0, points: log.length, log, event: 'cqww', multCount: 7, totalScore: 1234, ...over }) as FieldDayStatus
const ctx = (fieldDay: FieldDayStatus | null | undefined): PaneContext => ({ fieldDay }) as unknown as PaneContext

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the Rate box', () => {
  it('ten-minute buckets over the last two hours, oldest first, and nothing from the future or before them', () => {
    const b = rateBuckets([q(30), q(90), q(700), q(7100), q(7300), q(-50), { call: 'X' } as FieldDayQso], NOW)
    expect(b).toHaveLength(12)
    expect(b[11]).toBe(2)
    expect(b[10]).toBe(1)
    expect(b[0]).toBe(1)
    expect(b.reduce((a, n) => a + n, 0)).toBe(4)
  })

  it('answers with no contest, with an empty log, and with an idle hour', () => {
    expect(rateAnswer(ctx(null), NOW)).toBeNull()
    expect(rateAnswer(ctx(undefined), NOW)).toBeNull()
    expect(rateAnswer(ctx(fd([])), NOW)).toBe('No contacts logged in this contest yet.')
    expect(rateAnswer(ctx(fd(run(9000, 7300, 60))), NOW)).toBe('Nothing logged in the last 60 minutes.')
  })

  it('says falling when the last ten contacts run well under the hour, climbing when well over, steady between', () => {
    // 60 an hour for 50 minutes, then nothing for the last 10: the last ten read far below the hour's count.
    expect(rateAnswer(ctx(fd(run(3590, 600, 60))), NOW)).toMatch(/^Rate is falling: \d+\/h over your last 10 contacts, against 50 in the last 60 minutes\.$/)
    // One every five minutes, then ten in the last five minutes.
    expect(rateAnswer(ctx(fd([...run(3500, 600, 300), ...run(290, 20, 30)])), NOW)).toMatch(/^Rate is climbing: \d+\/h over your last 10 contacts, against 20 in the last 60 minutes\.$/)
    // A steady one a minute.
    expect(rateAnswer(ctx(fd(run(3590, 30, 60))), NOW)).toBe('Rate is steady: 60 contacts in the last 60 minutes.')
  })

  it('draws the contest screen’s own reading, the three rate tiles and twelve bars; no analogue meter', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW * 1000))
    const { container } = render(<RatePane fieldDay={fd(run(3590, 30, 60))} />)
    expect(container.querySelector('.rate-reading')!.textContent).toMatch(/1234 pts · 60 Q · 7 mults · \d+\/hr$/)
    const tiles = [...container.querySelectorAll('.rate-tile')].map((e) => e.textContent)
    expect(tiles).toHaveLength(3)
    expect(tiles[0]).toMatch(/^\d+Last 10$/)
    expect(tiles[1]).toMatch(/^\d+Last 60$/)
    expect(tiles[2]).toBe('60Last 60 min')
    expect(container.querySelectorAll('.rate-bar')).toHaveLength(12)
    // The tallest bucket fills the chart; an empty one keeps a hairline of height zero.
    const heights = [...container.querySelectorAll<HTMLElement>('.rate-bar')].map((e) => e.style.height)
    expect(heights.filter((h) => h === '100%').length).toBeGreaterThan(0)
    expect(container.querySelector('svg, canvas, [class*="needle"], [class*="gauge"]')).toBeNull()
  })

  it('with a log shorter than eleven contacts the second window is not drawn twice', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW * 1000))
    const { container } = render(<RatePane fieldDay={fd(run(500, 100, 100))} />)
    expect([...container.querySelectorAll('.rate-tile')].map((e) => e.textContent)).toEqual([expect.stringMatching(/Last 5$/), '5Last 60 min'])
  })
})

describe('the Rate box in the registry', () => {
  it('is a box of its own: its one line with no contest, its panel with one, measured', async () => {
    const { paneById } = await import('../connect/panes')
    const def = paneById('contestRate')!
    expect(def.title).toBe('Rate')
    expect(def.basis).toBe('measured')
    expect(def.expert(ctx(null))).toBeNull()
    expect(def.expert(ctx(undefined))).toBeNull()
    expect(def.basic(ctx(null))).toBe('No contest is running. Start one and your rate is read here.')
    expect(def.expert(ctx(fd([q(60)])))).not.toBeNull()
  })
})
