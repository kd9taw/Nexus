// @vitest-environment jsdom
//
// AVAILABLE NOW, as a board draws it: the richest band in a sentence, then the stations and multipliers on
// the spots band by band, then the stations that would add a multiplier. features/conditions/availableNow
// holds the counting; the dupe and multiplier verdicts are the contest's own.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { FieldDayStatus, SpotRow } from '../../types'
import type { PaneContext } from '../connect/paneContext'
import { AvailablePane, MAX_LISTED, availableAnswer } from './AvailablePane'
import { paneById } from '../connect/panes'
import * as api from '../../api'

// Every call to the station, counted: the box reads nothing of its own (the window's one spot feed does).
vi.mock('../../api', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('../../api')
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) out[k] = typeof actual[k] === 'function' ? vi.fn().mockResolvedValue(null) : actual[k]
  return out
})

const spot = (call: string, band: string, over: Partial<SpotRow> = {}): SpotRow =>
  ({ call, entity: '', zone: 0, band, freqMhz: 21.02, mode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs: 60, comment: '', licensed: true, ...over }) as SpotRow
const ROWS = [
  spot('ZD7BG', '15m', { ageSecs: 30, contestMults: [{ id: 'zone', value: '36' }, { id: 'country', value: 'ZD7' }] }),
  spot('5Z4VJ', '15m', { ageSecs: 45, contestMults: [{ id: 'country', value: '5Z' }] }),
  spot('TF3CW', '20m', { contestMults: [{ id: 'zone', value: '40' }], freqMhz: 14.031 }),
  spot('W9HIS', '20m', { contestPredicted: [{ id: 'county', value: 'COOK' }] }),
  spot('K2NEW', '20m'),
  spot('K3ANY', '40m'),
]
const fd = (over: Partial<FieldDayStatus> = {}): FieldDayStatus => ({ running: true, state: 'idle', qsoCount: 0, sections: 0, points: 0, log: [], event: 'cqww', multCount: 0, ...over }) as FieldDayStatus
const ctx = (over: Partial<PaneContext> = {}): PaneContext =>
  ({ fieldDay: fd(), spotsFeed: { rows: ROWS, board: {} }, focusBand: null, toggleFocusBand: vi.fn(), ...over }) as unknown as PaneContext

afterEach(cleanup)

describe('Available now', () => {
  it('answers with the richest band; with no multiplier in this contest it counts stations alone', () => {
    expect(availableAnswer(ctx())).toBe('15m has the most on the spots: stations not worked 2, multipliers 3.')
    expect(availableAnswer(ctx({ fieldDay: fd({ multCount: undefined }) }))).toBe('20m has the most stations not worked on the spots: 3.')
    expect(availableAnswer(ctx({ spotsFeed: { rows: [], board: {} } } as never))).toBe('Nothing on the spots that is not already in your log.')
    // No contest, or no spots to read: nothing is answered, and the box is its one line.
    expect(availableAnswer(ctx({ fieldDay: null }))).toBeNull()
    expect(availableAnswer(ctx({ spotsFeed: undefined }))).toBeNull()
    expect(paneById('contestMults')!.expert(ctx({ fieldDay: null }))).toBeNull()
    expect(paneById('contestMults')!.expert(ctx({ spotsFeed: undefined }))).toBeNull()
    expect(paneById('contestMults')!.basic(ctx())).toBe('No contest is running. Start one and what the spots would add is counted here.')
  })

  it('one column per band, low band first: multipliers over stations, the richest band marked', () => {
    const { container } = render(<AvailablePane ctx={ctx()} />)
    const heads = [...container.querySelectorAll('.avail-band')].map((b) => b.textContent)
    expect(heads).toEqual(['40m', '20m', '15m'])
    const row = (cls: string) => [...container.querySelectorAll(`.${cls} td`)].map((c) => c.textContent)
    expect(row('avail-mults')).toEqual(['0', '1', '3'])
    expect(row('avail-stations')).toEqual(['1', '3', '2'])
    expect([...container.querySelectorAll('[data-richest]')].map((c) => c.getAttribute('data-band'))).toEqual(['15m', '15m', '15m'])
    // A multiplier only the call history predicts is said apart, never counted in.
    expect(container.querySelector('.avail-predicted')!.textContent).toBe('Predicted from call history, not counted: 20m 1')
  })

  it('lists the stations that would add a multiplier, the predicted one tagged MULT?; nothing on it transmits or tunes', () => {
    const { container } = render(<AvailablePane ctx={ctx()} />)
    const rows = [...container.querySelectorAll('.avail-list li')].map((li) => li.textContent)
    expect(rows).toEqual(['ZD7BG15m21.020zone 36 · country ZD7', '5Z4VJ15m21.020country 5Z', 'TF3CW20m14.031zone 40', 'W9HIS20m21.020county COOKMULT?'])
    // The band heads focus a band, as a band tile does; no other control stands in the box.
    const buttons = [...container.querySelectorAll('button')]
    expect(buttons.map((b) => b.className)).toEqual(['avail-band', 'avail-band', 'avail-band'])
    const toggleFocusBand = vi.fn()
    cleanup()
    const again = render(<AvailablePane ctx={ctx({ toggleFocusBand })} />)
    fireEvent.click([...again.container.querySelectorAll('.avail-band')].find((b) => b.textContent === '20m')!)
    expect(toggleFocusBand).toHaveBeenCalledWith('20m')
  })

  it('names eight stations at most, the freshest, while the counts stay those of every spot', () => {
    const many = Array.from({ length: 12 }, (_, i) => spot(`K${i}MM`, '20m', { ageSecs: 10 + i, contestMults: [{ id: 'zone', value: String(i + 1) }] }))
    const { container } = render(<AvailablePane ctx={ctx({ spotsFeed: { rows: many, board: {} } } as never)} />)
    expect(MAX_LISTED).toBe(8)
    expect([...container.querySelectorAll('.avail-list li')].map((li) => li.querySelector('.avail-call')!.textContent)).toEqual(many.slice(0, 8).map((s) => s.call))
    expect([...container.querySelectorAll('.avail-mults td')].map((c) => c.textContent)).toEqual(['12'])
  })

  it('counts the contest bands only: a spot on a WARC band or 60 m is no contest contact', () => {
    const rows = [...ROWS, spot('DX1WARC', '17m', { contestMults: [{ id: 'zone', value: '1' }, { id: 'zone', value: '2' }, { id: 'zone', value: '3' }, { id: 'zone', value: '4' }] }), spot('DX2WARC', '30m'), spot('DX3', '12m'), spot('DX4', '60m')]
    const c = ctx({ spotsFeed: { rows, board: {} } } as never)
    expect(availableAnswer(c)).toBe('15m has the most on the spots: stations not worked 2, multipliers 3.')
    const { container } = render(<AvailablePane ctx={c} />)
    expect([...container.querySelectorAll('.avail-band')].map((b) => b.textContent)).toEqual(['40m', '20m', '15m'])
    expect(container.textContent).not.toContain('DX1WARC')
  })

  it('a contest with no multipliers shows the stations row alone', () => {
    const { container } = render(<AvailablePane ctx={ctx({ fieldDay: fd({ multCount: undefined }) })} />)
    expect(container.querySelector('.avail-mults')).toBeNull()
    expect(container.querySelector('.avail-list')).toBeNull()
    expect(container.querySelectorAll('.avail-stations td')).toHaveLength(3)
  })

  it('asks the station for nothing, however long it shows: the window\u2019s one spot feed reads the spots for it', async () => {
    vi.useFakeTimers()
    try {
      const { rerender } = render(<AvailablePane ctx={ctx()} />)
      for (let s = 0; s < 60; s++) {
        rerender(<AvailablePane ctx={ctx({ spotsFeed: { rows: [spot(`K${s}NEW`, '20m'), ...ROWS], board: {} } } as never)} />)
        await vi.advanceTimersByTimeAsync(1_000)
      }
      const asked = Object.entries(api).filter(([, f]) => vi.isMockFunction(f) && f.mock.calls.length > 0).map(([k]) => k)
      expect(asked).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('with nothing to work it says so in the box’s own words', () => {
    const { container } = render(<AvailablePane ctx={ctx({ spotsFeed: { rows: [], board: {} } } as never)} />)
    expect(container.textContent).toBe('Nothing on the spots that is not already in your log.')
  })
})
