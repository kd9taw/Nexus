// @vitest-environment jsdom
//
// COMING UP, as a board draws it: the next change in a sentence, then each band's next change with its UTC
// hour. features/conditions/coming holds the forecast's reading; the box says it is the model's.
import { afterEach, describe, expect, it, vi, beforeAll, afterAll } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { BandOutlook, PathPrediction } from '../../types'
import type { PaneContext } from '../connect/paneContext'
import { ComingPane, comingAnswer } from './ComingPane'
import { paneById } from '../connect/panes'

// Times print in UTC and local (features/zoneTime). This file pins UTC so both sides read alike
// and the expected strings stay plain; zoneTime.test.ts proves the local side in other zones.
const ZONE_PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (ZONE_PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ZONE_PRIOR_TZ
})

const NOW = Date.UTC(2026, 10, 25, 15, 11, 0)
const band = (name: string, open: number[]): BandOutlook => ({ band: name, workability: '', score: 0, window: '', grayline: false, reliability: 0, hourly: Array.from({ length: 24 }, (_, h) => (open.includes(h) ? 0.8 : 0.05)) }) as BandOutlook
const OUTLOOK = { engine: 'p533', mufNow: 20, mufHourly: [], bands: [band('15m', [12, 13, 14, 15, 16, 17]), band('40m', [21, 22, 23, 0, 1]), band('60m', [16, 17]), band('10m', [])] } as unknown as PathPrediction
const ctx = (over: Partial<PaneContext> = {}): PaneContext => ({ bandOutlook: OUTLOOK, intent: 'casual', focusBand: null, toggleFocusBand: vi.fn(), ...over }) as unknown as PaneContext

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const at = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
}

describe('Coming up', () => {
  it('answers with the next change, and with nothing changing it says so', () => {
    at()
    expect(comingAnswer(ctx())).toBe('Next change: 60m is forecast to open about 16:00 UTC · 16:00 local.')
    expect(comingAnswer(ctx({ bandOutlook: { ...OUTLOOK, bands: [band('15m', [12, 13, 14, 15, 16, 17])] } as never }))).toBe('Next change: 15m is forecast to close about 18:00 UTC · 18:00 local.')
    expect(comingAnswer(ctx({ bandOutlook: { ...OUTLOOK, bands: [band('10m', [])] } as never }))).toBe('No band is forecast to open or close in the next 12 hours.')
    // No forecast yet: nothing is answered, and the box is its one line.
    expect(comingAnswer(ctx({ bandOutlook: null }))).toBeNull()
    expect(paneById('coming')!.expert(ctx({ bandOutlook: null }))).toBeNull()
    expect(paneById('coming')!.basic(ctx())).toBe('What the band model expects to open and close over the next 12 hours.')
    expect(paneById('coming')!.basis).toBe('modelled')
  })

  it('lists each band’s next change, soonest first, with its hour in UTC and local and how far off it is', () => {
    at()
    const { container } = render(<ComingPane ctx={ctx()} />)
    expect([...container.querySelectorAll('.coming-row')].map((r) => r.textContent)).toEqual(['16:00 UTC · 16:00 local60mopensin 1 h', '18:00 UTC · 18:00 local15mclosesin 3 h', '21:00 UTC · 21:00 local40mopensin 6 h'])
    expect(container.querySelector('.coming-note')!.textContent).toContain('forecast')
  })

  it('keeps to the bands the board is about: a chase is not on 60 m, a contest not on the WARC bands', () => {
    at()
    expect(comingAnswer(ctx({ intent: 'dx' }))).toBe('Next change: 15m is forecast to close about 18:00 UTC · 18:00 local.')
    const { container } = render(<ComingPane ctx={ctx({ intent: 'dx' })} />)
    expect([...container.querySelectorAll('.coming-band')].map((b) => b.textContent)).toEqual(['15m', '40m'])
  })

  it('a band’s name focuses that band, as a band tile does; no other control stands in the box', () => {
    at()
    const toggleFocusBand = vi.fn()
    const { container } = render(<ComingPane ctx={ctx({ toggleFocusBand })} />)
    expect([...container.querySelectorAll('button')].every((b) => b.className === 'coming-band')).toBe(true)
    fireEvent.click([...container.querySelectorAll('.coming-band')].find((b) => b.textContent === '40m')!)
    expect(toggleFocusBand).toHaveBeenCalledWith('40m')
  })
})
