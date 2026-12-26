// @vitest-environment jsdom
//
// The opening strip states how far the opening reaches in the units the operator chose. Its
// catalog sentence carried a literal "km" and the raw kilometres whatever Settings ▸ Units said.
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { OpeningStrip } from './OpeningStrip'
import { setUnitsMirror } from '../../units'
import type { OpeningView } from '../../types'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

// 965 km is 600 mi.
const OPENING: OpeningView = {
  band: '6m',
  mode: 'Sporadic-E',
  octant: 'SW',
  bearingDeg: 225,
  maxKm: 965,
  probability: 0.9,
  stations: 5,
  confidence: 'Strong',
  confidenceScore: 0.9,
  reciprocalPairs: 0,
  anomalyZ: 12,
  onsetSecs: 0,
  isNew: false,
  note: '',
}

function detail(units: 'metric' | 'imperial'): string {
  setUnitsMirror(units)
  const { container } = render(<OpeningStrip openings={[OPENING]} />)
  return container.querySelector('.opening-detail')?.textContent ?? ''
}

describe('the opening strip follows the units setting', () => {
  it('Imperial: the reach reads in miles', () => {
    expect(detail('imperial')).toBe('point SW · ~600 mi · 5 stations · Strong')
  })

  it('Metric: the reach reads in kilometres', () => {
    expect(detail('metric')).toBe('point SW · ~965 km · 5 stations · Strong')
  })
})

describe('the note on a band that is only listed as open', () => {
  const note = (over: Partial<OpeningView>) =>
    render(<OpeningStrip openings={[{ ...OPENING, ...over }]} />).container.querySelector('.opening-note')?.textContent ?? null
  it('says what is known of its usual; an opening keeps its own note', () => {
    expect(note({ standing: 'unknown' })).toBe('Active; whether it is more than usual is not known')
    expect(note({ standing: 'usual', note: 'x' })).toBe('Active, no more than usual')
    expect(note({ standing: 'quiet', note: 'x' })).toBe('Too little heard in the last ten minutes; it may have closed')
    expect(note({ standing: null, note: 'High-MUF Es' })).toBe('High-MUF Es')
    expect(note({ standing: null })).toBeNull()
  })
})
