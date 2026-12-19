// @vitest-environment jsdom
//
// THE OPEN SPOTTING NETWORK'S SCORE ON THE STATION CARD (CallCard.tsx): the same chip and the same rules as
// Band Activity, the Call Roster and the Needed board (OsnScoreChip.test.tsx). The score is the one for the
// call on the band and in the mode the radio is working now, FT8 and FT4 only; absent with no score (a
// withheld score, Show scores off and a contest pause all reach this window as none); and the credit line
// stands on the card exactly while its chip does.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { CallCardView, type CallCardData } from './CallCard'
import { publishOsnScores } from '../features/osnScores'

const CREDIT = 'Data from PSK Reporter by Philip Gladstone.'
const score = (call: string, band = '20m', mode = 'FT8', p = 0.62) => ({ call, band, mode, p, leftS: 120 })

const data = (over: Partial<CallCardData> = {}): CallCardData => ({
  call: 'EC1DD',
  book: null,
  looking: false,
  hist: null,
  stats: null,
  needs: [],
  spot: null,
  aim: undefined,
  band: '20m',
  mode: 'FT8',
  nowMs: 0,
  ...over,
})

function card(over: Partial<CallCardData> = {}) {
  const { container } = render(<CallCardView data={data(over)} onClose={() => {}} />)
  const out = {
    chip: container.querySelector('.osn-chip')?.textContent ?? null,
    credit: container.querySelector('.osn-credit')?.textContent ?? null,
  }
  cleanup()
  return out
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

describe('the station card shows the score held for the call on the band and mode on the air now', () => {
  it('shows the chip and the credit when a score is held for this band and mode', () => {
    publishOsnScores({ scores: [score('EC1DD')], attribution: CREDIT })
    expect(card()).toEqual({ chip: '62%', credit: CREDIT })
    // A call heard hashed is the same station.
    expect(card({ call: '<EC1DD>' })).toEqual({ chip: '62%', credit: CREDIT })
  })

  it('FT4 is scored as FT4', () => {
    publishOsnScores({ scores: [score('EC1DD', '20m', 'FT4', 0.4)], attribution: CREDIT })
    expect(card({ mode: 'FT4' })).toEqual({ chip: '40%', credit: CREDIT })
    expect(card({ mode: 'FT8' })).toEqual({ chip: null, credit: null })
  })

  it('draws nothing for a score on another band, in another mode, or for another call — no chip, no credit', () => {
    publishOsnScores({ scores: [score('EC1DD', '40m'), score('K1ABC'), score('EC1DD', '20m', 'CW')], attribution: CREDIT })
    expect(card()).toEqual({ chip: null, credit: null }) // 20 m FT8: only 40 m is held for EC1DD
    expect(card({ mode: 'CW' })).toEqual({ chip: null, credit: null }) // FT8 and FT4 only
  })

  it('draws nothing with no scores held (scores off, a contest pause or withheld all read the same)', () => {
    expect(card()).toEqual({ chip: null, credit: null })
  })
})
