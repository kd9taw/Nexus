// @vitest-environment jsdom
//
// THE OPEN SPOTTING NETWORK'S SCORE CHIPS in their later places: the Spots board (the view and every
// cockpit's Spots pane draw the one `SpotsPanel`) and DXpeditions' "On the air now" rows. The same chip,
// the same rules as on the first three panes (OsnScoreChip.test.tsx): FT8 and FT4 rows only, matched by
// band AND mode, absent with no score (a hidden score reaches this window as none), and the credit line
// only while a chip is drawn.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { SpotsPanel } from './SpotsPanel'
import { DxpedOnAir } from './dxped/DxpedOnAir'
import { publishOsnScores } from '../features/osnScores'
import type { OnAirRow } from '../features/dxpedBoard'
import type { SpotRow } from '../types'

const CREDIT = 'Data from PSK Reporter by Philip Gladstone.'
const score = (call: string, band = '20m', mode = 'FT8', p = 0.62) => ({ call, band, mode, p, leftS: 120 })

const spot = (over: Partial<SpotRow>): SpotRow => ({
  call: 'K1ABC', entity: 'United States', zone: 5, band: '20m', freqMhz: 14.074, mode: 'Digital', submode: 'FT8',
  spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: '', licensed: true, ...over,
})

function spots(rows: SpotRow[]) {
  const { container } = render(<SpotsPanel spots={rows} bandPlan={[]} selectedCall={null} onSelect={() => {}} onWork={() => {}} />)
  const chips = new Map<string, string | null>()
  for (const r of container.querySelectorAll<HTMLElement>('.sp-row')) {
    const call = r.querySelector('.qrz-link-call')?.textContent ?? '?'
    chips.set(`${call}|${r.querySelector('.sp-freq')?.textContent}`, r.querySelector('.osn-chip')?.textContent ?? null)
  }
  return { chips, credit: container.querySelector('.osn-credit')?.textContent ?? null }
}

const onAir = (call: string, band: string | null): OnAirRow => ({
  call, entry: null, entity: 'Somewhere', need: null, cards: [], window: undefined, outlook: [],
  next: { kind: 'unknown' } as OnAirRow['next'],
  strip: null, work: band ? { call, band, modes: ['FT8'] } : null,
})

function dxped(rows: OnAirRow[]) {
  const { container } = render(<DxpedOnAir rows={rows} nowUnix={0} selected={null} onSelect={() => {}} />)
  const chips = new Map<string, string | null>()
  for (const r of container.querySelectorAll<HTMLElement>('.dxo-row')) {
    chips.set(r.querySelector('.dxo-pick')?.textContent ?? '?', r.querySelector('.osn-chip')?.textContent ?? null)
  }
  return { chips, credit: container.querySelector('.osn-credit')?.textContent ?? null }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  publishOsnScores(null)
})
afterEach(() => {
  cleanup()
  publishOsnScores(null)
})

describe('Spots board', () => {
  const ROWS = [
    spot({ call: 'K1ABC' }), // FT8 on 20 m: scored
    spot({ call: 'K1ABC', band: '40m', freqMhz: 7.074 }), // the same station on another band
    spot({ call: 'JA1XYZ', submode: 'FT4', freqMhz: 14.08 }), // FT4, scored only in FT8
    spot({ call: 'DL1AAA', submode: 'RTTY', freqMhz: 14.085 }), // a mode the network does not score
    spot({ call: 'VK2ABC', submode: null, freqMhz: 14.09 }), // a human spot: its mode is not known
  ]

  it('draws the chip beside an FT8/FT4 spot with a score on its band and mode, and the credit', () => {
    publishOsnScores({
      scores: [score('K1ABC'), score('JA1XYZ', '20m', 'FT8'), score('DL1AAA', '20m', 'RTTY'), score('VK2ABC', '20m', 'FT8')],
      attribution: CREDIT,
    })
    const { chips, credit } = spots(ROWS)
    expect(chips.size).toBe(ROWS.length)
    expect(chips.get('K1ABC|14.074')).toBe('62%')
    expect(chips.get('K1ABC|7.074')).toBeNull() // band-matched
    expect(chips.get('JA1XYZ|14.080')).toBeNull() // mode-matched
    expect(chips.get('DL1AAA|14.085')).toBeNull() // FT8/FT4 only
    expect(chips.get('VK2ABC|14.090')).toBeNull() // no known mode, no chip
    expect(credit).toBe(CREDIT)
  })

  it('draws nothing with no score: no chip, no credit (scores off or withheld read the same)', () => {
    const { chips, credit } = spots(ROWS)
    expect(chips.size).toBe(ROWS.length)
    expect([...chips.values()].every((c) => c === null)).toBe(true)
    expect(credit).toBeNull()
  })
})

describe('DXpeditions, On the air now', () => {
  it('draws the chip on a row whose band has a score, and the credit', () => {
    publishOsnScores({ scores: [score('3Y0K'), score('VP8A', '15m', 'FT4', 0.4), score('ZL7X', '40m')], attribution: CREDIT })
    const { chips, credit } = dxped([onAir('3Y0K', '20m'), onAir('VP8A', '15m'), onAir('ZL7X', '20m'), onAir('T31A', null)])
    expect(chips.size).toBe(4)
    expect(chips.get('3Y0K')).toBe('62%')
    expect(chips.get('VP8A')).toBe('40%') // FT4 counts as well
    expect(chips.get('ZL7X')).toBeNull() // scored on another band than the row's
    expect(chips.get('T31A')).toBeNull() // no band, no chip
    expect(credit).toBe(CREDIT)
  })

  it('draws nothing with no score', () => {
    const { chips, credit } = dxped([onAir('3Y0K', '20m')])
    expect(chips.get('3Y0K')).toBeNull()
    expect(credit).toBeNull()
  })
})
