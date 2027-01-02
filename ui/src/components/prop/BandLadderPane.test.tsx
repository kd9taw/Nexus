// @vitest-environment jsdom
//
// THE BAND LADDER, as a board draws it: what is open said first, then a row per band and a column per way a
// VHF band opens. features/conditions/bandLadder decides each cell; this is how each reads.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { PropagationSnapshot } from '../../types'
import type { PaneContext } from '../connect/paneContext'
import { BandLadderPane, ladderAnswer } from './BandLadderPane'
import { paneById } from '../connect/panes'

const NOW = Date.UTC(2026, 10, 25, 15, 11, 0)
const opening = (band: string, mode: string, octant: string, stations: number) => ({ band, mode, octant, bearingDeg: 135, maxKm: 1800, probability: 0.8, stations, confidence: 'Strong', confidenceScore: 0.8, reciprocalPairs: 0, anomalyZ: 3, onsetSecs: 600, isNew: false, note: '' })
const adv = (band: string, modeled: string) => ({ band, tier: 'Quiet', score: 0, nHearMe: 0, nIHear: 0, bestRegion: null, confidence: 'Low', reason: '', modeled })
const prop = (over: Record<string, unknown> = {}): PropagationSnapshot =>
  ({
    source: 'live',
    asOf: NOW / 1000,
    openings: [],
    advisory: { headline: '', banners: [], bands: [adv('10m', 'Open'), adv('6m', 'Closed')] },
    spaceWx: { sfi: 140, kp: 2, aIndex: 5, xrayClass: 'B1', flare: false, fetched: true, sfiAt: NOW / 1000 - 60, kpAt: NOW / 1000 - 60, xrayAt: NOW / 1000 - 60 },
    ...over,
  }) as unknown as PropagationSnapshot
const ctx = (over: Partial<PaneContext> = {}): PaneContext => ({ prop: prop(), myGrid: 'EN52', focusBand: null, toggleFocusBand: vi.fn(), ...over }) as unknown as PaneContext

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const at = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
}
const cells = (c: HTMLElement, band: string) => [...[...c.querySelectorAll('tbody tr')].find((r) => r.querySelector('.ladder-band')!.textContent === band)!.querySelectorAll('td')].map((d) => d.textContent)

describe('the band ladder', () => {
  it('answers with the first measured opening, one whole sentence per way; with none it says so', () => {
    at()
    expect(ladderAnswer(ctx({ prop: prop({ openings: [opening('6m', 'Sporadic-E', 'S', 12)] }) }))).toBe('6m is open by sporadic-E.')
    expect(ladderAnswer(ctx({ prop: prop({ openings: [opening('2m', 'Tropo', 'E', 3)] }) }))).toBe('2m is open by tropo.')
    expect(ladderAnswer(ctx({ prop: prop({ openings: [opening('6m', 'Aurora', 'N', 4)] }) }))).toBe('6m is open by aurora.')
    expect(ladderAnswer(ctx({ prop: prop({ openings: [opening('2m', 'Meteor scatter', 'W', 2)] }) }))).toBe('2m is open by meteor scatter.')
    expect(ladderAnswer(ctx({ prop: prop({ openings: [opening('10m', 'F2', 'SE', 20)] }) }))).toBe('10m is open by F2.')
    expect(ladderAnswer(ctx())).toBe('No opening is being heard on 10m, 6m, 2m or 70cm right now.')
    // The station reports an opening whose mechanism it has not classified yet: the box does not say "no opening".
    expect(ladderAnswer(ctx({ prop: prop({ openings: [opening('6m', 'Unknown', 'S', 5)] }) }))).toBe('6m is open; how it is open is not known yet.')
    // A classified opening is still said first.
    expect(ladderAnswer(ctx({ prop: prop({ openings: [opening('6m', 'Unknown', 'S', 5), opening('2m', 'Tropo', 'E', 3)] }) }))).toBe('2m is open by tropo.')
    // An unclassified opening on a band the ladder does not hold says nothing here.
    expect(ladderAnswer(ctx({ prop: prop({ openings: [opening('20m', 'Unknown', 'S', 5)] }) }))).toBe('No opening is being heard on 10m, 6m, 2m or 70cm right now.')
    expect(ladderAnswer(ctx({ prop: null }))).toBeNull()
    expect(paneById('bandLadder')!.expert(ctx({ prop: null }))).toBeNull()
    expect(paneById('bandLadder')!.basic(ctx())).toBe('What is carrying 10 m, 6 m, 2 m and 70 cm right now: sporadic-E, F2, tropo, aurora or meteor scatter.')
  })

  it('a row per band and a column per way; each cell says what it rests on', () => {
    at()
    const { container } = render(<BandLadderPane ctx={ctx({ prop: prop({ openings: [opening('6m', 'Sporadic-E', 'S', 12)] }) })} />)
    expect([...container.querySelectorAll('thead th')].map((h) => h.textContent)).toEqual(['', 'Es', 'F2 / TEP', 'Tropo', 'Aurora', 'Meteors'])
    expect(cells(container, '10m')).toEqual(['out of season', 'open (model)', '—', '—', '—'])
    expect(cells(container, '6m')).toEqual(['open S · 12', 'no', 'no data', 'unlikely, Kp 2', 'random'])
    expect(cells(container, '2m')).toEqual(['out of season', '—', 'no data', 'unlikely, Kp 2', 'random'])
    expect(cells(container, '70cm')).toEqual(['—', '—', 'no data', '—', '—'])
    // Only what was heard is marked as heard.
    expect([...container.querySelectorAll('td[data-rung="open"]')].map((d) => d.textContent)).toEqual(['open S · 12'])
    expect(container.querySelector(".ladder-note")!.textContent).toContain("no tropo forecast")
  })

  it('a shower near its peak is named on the bands meteors carry, and the answer stays what was heard', () => {
    at()
    const shower = ctx({ prop: prop({ shower: 'Geminids' }) })
    const { container } = render(<BandLadderPane ctx={shower} />)
    expect(['10m', '6m', '2m', '70cm'].map((b) => cells(container, b)[4])).toEqual(['—', 'Geminids peak', 'Geminids peak', '—'])
    expect(ladderAnswer(shower)).toBe('No opening is being heard on 10m, 6m, 2m or 70cm right now.')
  })

  it('a station south of the equator is told its own season', () => {
    at() // 25 November
    const { container } = render(<BandLadderPane ctx={ctx({ myGrid: 'QF56' })} />)
    expect(['10m', '6m', '2m'].map((b) => cells(container, b)[0])).toEqual(['in season', 'in season', 'in season'])
  })

  it('a band’s name focuses that band, as a band tile does; no other control stands in the box', () => {
    at()
    const toggleFocusBand = vi.fn()
    const { container } = render(<BandLadderPane ctx={ctx({ toggleFocusBand })} />)
    expect([...container.querySelectorAll('button')].map((b) => b.className)).toEqual(['ladder-band', 'ladder-band', 'ladder-band', 'ladder-band'])
    fireEvent.click([...container.querySelectorAll('.ladder-band')].find((b) => b.textContent === '6m')!)
    expect(toggleFocusBand).toHaveBeenCalledWith('6m')
  })
})
