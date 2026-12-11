// @vitest-environment jsdom
//
// THE OPEN SPOTTING NETWORK'S SCORE CHIPS (features/osnScores.ts, components/OsnScoreChip.tsx) on the
// three panes that draw them: the Needed board, the station list (OperateRoster) and Band Activity
// (OperateDecodes).
//
//   · A HIDDEN SCORE IS INDISTINGUISHABLE FROM NONE: the station sends only the scores the server said
//     to show (src-tauri osn.rs holds that half), and here a row without a shown score renders exactly
//     the markup a row renders with no scores at all, byte for byte.
//   · BAND-MATCHED: a 20 m score never stands beside a 40 m row.
//   · INFORMATION ONLY: the rows' order is the same with and without chips.
//   · A STALE NUMBER IS NEVER SHOWN: a chip goes at its time, without another answer.
//   · The credit line is the reply's text, and only while a score is shown.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'
import { OperateRoster } from './OperateRoster'
import { OperateDecodes } from './OperateDecodes'
import { osnBaseCall, publishOsnScores, scoreFor, useOsnScores, type OsnBook } from '../features/osnScores'
import type { DecodeRow, NeedAlert, Station } from '../types'

vi.mock('../api', () => ({
  getDeclination: vi.fn(() => Promise.resolve(0)),
  openQrzPage: vi.fn(),
}))

const CREDIT = 'Data from PSK Reporter by Philip Gladstone.'
const K1ABC = { call: 'K1ABC', band: '20m', mode: 'FT8', p: 0.62, leftS: 120 }

const need = (call: string, extra: Partial<NeedAlert> = {}) =>
  ({
    call, entity: 'United States', band: '20m', zone: 5, tags: ['NewBand'], priority: 50,
    headline: 'New band', mode: 'Digital', exactMode: 'FT8', freqMhz: 14.074, ...extra,
  }) as NeedAlert
const station = (call: string): Station => ({
  call, grid: 'FN42', snr: -10, lastHeardSlot: 100, heardCount: 1, presence: 'heard' as Station['presence'], worked: false,
})
const decode = (from: string, freqHz: number, tier: DecodeRow['tier'] = 'FT8'): DecodeRow => ({
  from, snr: -12, dtSec: 0.2, freqHz, message: `CQ ${from} FN42`, isCq: true, directedToMe: false, worked: false, tier, rv: 0,
})

const CALLS = ['K1ABC', 'JA1XYZ', 'DL1AAA']
const panes = {
  needed: (band = '20m', mode: 'FT8' | 'FT4' = 'FT8') => (
    <NeededPanel alerts={CALLS.map((c) => need(c, { band, exactMode: mode }))} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />
  ),
  roster: (band = '20m', mode: 'FT8' | 'FT4' = 'FT8') => (
    <OperateRoster stations={CALLS.map(station)} myGrid="EN52" currentSlot={100} needByCall={new Map()} selectedCall={null}
      onSelect={() => {}} onCall={() => {}} band={band} feedMode={mode} />
  ),
  decodes: (band = '20m', mode: 'FT8' | 'FT4' = 'FT8') => (
    <OperateDecodes decodes={CALLS.map((c, i) => decode(c, 600 + 300 * i, mode))} slot={100} rxOffsetHz={1200} band={band} tier={mode}
      harqRescues={0} onCall={() => {}} />
  ),
}

/** Each row's markup by the call it shows, in the order the pane draws them. */
function rows(pane: keyof typeof panes, band?: string, mode?: 'FT8' | 'FT4') {
  const { container, unmount } = render(panes[pane](band, mode))
  const sel = pane === 'needed' ? '.np-row:not(.np-header)' : pane === 'roster' ? '.or-row' : '[role="option"]'
  const out = [...container.querySelectorAll<HTMLElement>(sel)].map((r) => ({
    call: CALLS.find((c) => r.textContent?.includes(c)) ?? '?',
    html: r.outerHTML,
    chip: r.querySelector('.osn-chip')?.textContent ?? null,
  })).filter((r) => r.call !== '?') // a header row names no station
  const credit = container.querySelector('.osn-credit')?.textContent ?? null
  unmount()
  // Every station has its row: a comparison below never passes on two missing rows.
  expect(out.map((r) => r.call).sort()).toEqual([...CALLS].sort())
  return { out, credit }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  publishOsnScores(null)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the rules (features/osnScores.ts)', () => {
  it('finds a score by base callsign, band AND mode, and the base callsign is the shared rules’ own', () => {
    expect(osnBaseCall('K1ABC/P')).toBe('K1ABC')
    expect(osnBaseCall('<pj4/k1abc>')).toBe('K1ABC')
    expect(osnBaseCall('VP2E/W1XYZ')).toBe('W1XYZ')
    // The network's base (osn-outcome 0.2.1): the longest part shaped as an amateur callsign, the
    // later on a tie, so the chip finds the score the station holds under that base.
    expect(osnBaseCall('VE3/K1A')).toBe('K1A')
    expect(osnBaseCall('VK9X/W1AW')).toBe('W1AW')
    expect(osnBaseCall('K1A/QRPP')).toBe('K1A')
    publishOsnScores({ scores: [K1ABC], attribution: CREDIT })
    const read = (b: OsnBook) => [
      scoreFor(b, 'k1abc/p', '20M', 'ft8'),
      scoreFor(b, 'K1ABC', '40m', 'FT8'),
      scoreFor(b, 'JA1XYZ', '20m', 'FT8'),
      scoreFor(b, 'K1ABC', '20m', 'FT4'),
      scoreFor(b, 'K1ABC', '20m', null),
    ]
    let got: (number | null)[] = []
    // Through the hook, so the test reads what a pane reads.
    function Probe() {
      got = read(useOsnScores())
      return null
    }
    render(<Probe />)
    expect(got).toEqual([0.62, null, null, null, null])
  })
})

for (const pane of ['needed', 'roster', 'decodes'] as const) {
  describe(`${pane}: chips`, () => {
    it('draws the shown score as a whole percentage, and the credit line under the pane', () => {
      publishOsnScores({ scores: [K1ABC], attribution: CREDIT })
      const { out, credit } = rows(pane)
      expect(out.find((r) => r.call === 'K1ABC')?.chip).toBe('62%')
      expect(out.filter((r) => r.chip != null).map((r) => r.call)).toEqual(['K1ABC'])
      expect(credit).toBe(CREDIT)
    })

    it('a station whose score is hidden renders exactly as one with no score, and as with no scores at all', () => {
      // The clock is pinned: the decode pane stamps each row with when it reached the list, so a
      // second ticking over between the two renders would change the markup, not the chip.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-10T12:00:00.500Z'))
      // The station's answer for JA1XYZ (hidden) and DL1AAA (none) is the same: absent.
      const none = rows(pane)
      publishOsnScores({ scores: [K1ABC], attribution: CREDIT })
      const some = rows(pane)
      for (const call of ['JA1XYZ', 'DL1AAA']) {
        expect(some.out.find((r) => r.call === call)?.html).toBe(none.out.find((r) => r.call === call)?.html)
      }
      // CONTROL: the row WITH a chip is not the same markup.
      expect(some.out.find((r) => r.call === 'K1ABC')?.html).not.toBe(none.out.find((r) => r.call === 'K1ABC')?.html)
      expect(none.credit).toBeNull()
    })

    it('never reorders: the rows come in the same order with chips as without', () => {
      const none = rows(pane)
      publishOsnScores({ scores: [{ ...K1ABC, call: 'DL1AAA', p: 0.99 }, { ...K1ABC, p: 0.01 }], attribution: CREDIT })
      expect(rows(pane).out.map((r) => r.call)).toEqual(none.out.map((r) => r.call))
    })

    it('a 20 m score never stands beside a 40 m row', () => {
      publishOsnScores({ scores: [K1ABC], attribution: CREDIT })
      expect(rows(pane, '40m').out.every((r) => r.chip == null)).toBe(true)
    })

    it('an FT8 score never stands beside an FT4 row on the same band', () => {
      publishOsnScores({ scores: [K1ABC], attribution: CREDIT })
      expect(rows(pane, '20m', 'FT4').out.every((r) => r.chip == null)).toBe(true)
      // CONTROL: the FT8 row has it.
      expect(rows(pane, '20m', 'FT8').out.find((r) => r.call === 'K1ABC')?.chip).toBe('62%')
    })

    it('a chip goes when its time is up, with no new answer', () => {
      vi.useFakeTimers()
      publishOsnScores({ scores: [{ ...K1ABC, leftS: 2 }], attribution: CREDIT }, Date.now())
      const { container } = render(panes[pane]())
      expect(container.querySelector('.osn-chip')?.textContent).toBe('62%')
      act(() => {
        vi.advanceTimersByTime(2001)
      })
      expect(container.querySelector('.osn-chip')).toBeNull()
      expect(container.querySelector('.osn-credit')).toBeNull()
    })
  })
}

it('the Needed board scores a need only in the mode the score was asked for', () => {
  publishOsnScores({ scores: [K1ABC], attribution: CREDIT })
  for (const exactMode of ['RTTY', 'PSK31', 'JS8', null]) {
    const { container, unmount } = render(
      <NeededPanel alerts={[need('K1ABC', { exactMode })]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />,
    )
    expect(container.querySelector('.osn-chip'), String(exactMode)).toBeNull()
    unmount()
  }
})

it('the Needed board scores digital needs only: a CW need on the same band has no chip', () => {
  publishOsnScores({ scores: [K1ABC], attribution: CREDIT })
  const { container } = render(
    <NeededPanel alerts={[need('K1ABC', { mode: 'CW' })]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />,
  )
  expect(container.querySelector('.osn-chip')).toBeNull()
})
