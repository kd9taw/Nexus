// @vitest-environment jsdom
//
// HEARD NEAR YOU, as a board draws it: how many stations nearby receivers are copying, then each with who
// has it and how far that receiver is from the grid. The list is the station's (propagation `heardnear`);
// this narrows it to the board's distance and bands.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { HeardNear, PropagationSnapshot } from '../../types'
import type { PaneContext } from '../connect/paneContext'
import { HeardNearPane, NEAR_KM_HF, NEAR_KM_VHF, heardNearAnswer, heardNearFor } from './HeardNearPane'
import { paneById } from '../connect/panes'

const row = (call: string, band: string, rxKm: number, over: Partial<HeardNear> = {}): HeardNear => ({ call, band, mode: 'CW', freqMhz: 14.025, grid: null, rxCall: 'K9NEAR', rxKm, receivers: 1, snr: null, ageSecs: 120, ...over })
// As the station sends it: each band group already inside its own distance (500 km HF, 400 km on 6 m and up).
const ROWS = [
  row('DL1ABC', '20m', 150, { ageSecs: 60, snr: 14, receivers: 3 }),
  row('JA1XYZ', '15m', 480, { freqMhz: 21.074, mode: 'FT8', rxCall: 'W8MID', snr: -11 }),
  row('W4ES', '6m', 380, { freqMhz: 50.313, mode: 'FT8', grid: 'EM73', rxCall: 'N9TWO' }),
]
/** The station's list: its rows, and how many stations each band group really has (the rows are capped). */
const prop = (rows: HeardNear[] = ROWS, source = 'live', totals?: { hfTotal: number; vhfTotal: number }) =>
  ({ source, heardNear: { rows, hfTotal: totals?.hfTotal ?? rows.filter((r) => r.band !== '6m').length, vhfTotal: totals?.vhfTotal ?? rows.filter((r) => r.band === '6m').length } }) as unknown as PropagationSnapshot
const ctx = (over: Partial<PaneContext> = {}): PaneContext => ({ prop: prop(), intent: 'dx', units: 'metric', myGrid: 'EN52', selectedCall: null, onSelectCall: vi.fn(), ...over }) as unknown as PaneContext

afterEach(cleanup)

describe('heard near you', () => {
  it('near is a distance from the grid, applied at the station: 500 km on HF, 400 km on 6 m and up', () => {
    expect([NEAR_KM_HF, NEAR_KM_VHF]).toEqual([500, 400])
    expect(heardNearFor(ROWS, 'dx').map((r) => r.call)).toEqual(['DL1ABC', 'JA1XYZ', 'W4ES'])
    // The 6m/VHF board sees 6 m and up alone.
    expect(heardNearFor(ROWS, 'vhf').map((r) => r.call)).toEqual(['W4ES'])
  })

  it('the count is how many stations there are, not how many rows the list carries', () => {
    // A busy day: the station keeps 40 rows of each group and says there are 212 on HF and 3 on 6 m and up.
    const busy = prop(ROWS, 'live', { hfTotal: 212, vhfTotal: 3 })
    expect(heardNearAnswer(ctx({ prop: busy }))).toBe('Stations being copied by receivers within 500 km of you: 215. The freshest is DL1ABC on 20m.')
    expect(heardNearAnswer(ctx({ prop: busy, intent: 'vhf' }))).toBe('Stations being copied by receivers within 400 km of you: 3. The freshest is W4ES on 6m.')
  })

  it('answers with how many and the freshest, in the operator’s units; with none it says so', () => {
    expect(heardNearAnswer(ctx())).toBe('Stations being copied by receivers within 500 km of you: 3. The freshest is DL1ABC on 20m.')
    expect(heardNearAnswer(ctx({ units: 'imperial' } as never))).toBe('Stations being copied by receivers within 311 mi of you: 3. The freshest is DL1ABC on 20m.')
    expect(heardNearAnswer(ctx({ intent: 'vhf' }))).toBe('Stations being copied by receivers within 400 km of you: 1. The freshest is W4ES on 6m.')
    expect(heardNearAnswer(ctx({ prop: prop([]) }))).toBe('No receiver within 500 km of you is reporting a station right now.')
    expect(heardNearAnswer(ctx({ prop: prop([row('ZS6AAA', '20m', 320)]), intent: 'vhf' }))).toBe('No receiver within 400 km of you is reporting a station on 6 m or above right now.')
  })

  it('answers nothing, and is its one line, with no snapshot, an older station or no grid', () => {
    const def = paneById('heardNear')!
    for (const c of [ctx({ prop: null }), ctx({ prop: { source: 'live' } as unknown as PropagationSnapshot }), ctx({ prop: prop(ROWS, 'offline') }), ctx({ myGrid: '' })]) {
      expect(heardNearAnswer(c)).toBeNull()
      expect(def.expert(c)).toBeNull()
    }
    expect(def.basic(ctx())).toBe('The stations that receivers near your grid are copying right now.')
    expect(def.basis).toBe('measured')
  })

  it('each row says who has the station, how far that receiver is, and how many have it', () => {
    const { container } = render(<HeardNearPane ctx={ctx()} />)
    const rows = [...container.querySelectorAll('.near-row')].map((r) => [...r.children].map((c) => c.textContent))
    expect(rows).toEqual([
      ['DL1ABC', '20m', 'CW 14.025', 'by K9NEAR, 150 km + 2 more', '+14 dB', '1 min'],
      ['JA1XYZ', '15m', 'FT8 21.074', 'by W8MID, 480 km', '-11 dB', '2 min'],
      ['W4ES', '6m', 'FT8 50.313', 'by N9TWO, 380 km', '', '2 min'],
    ])
    expect(container.querySelector('.near-note')!.textContent).toBe('Measured: each station is in the receiver of a skimmer or monitor within 500 km of your grid (400 km on 6 m and up). Your own decodes are not listed.')
  })

  it('a call selects that station on the board, as a map dot does; it tunes and works nothing', () => {
    const onSelectCall = vi.fn()
    const { container } = render(<HeardNearPane ctx={ctx({ onSelectCall, selectedCall: 'JA1XYZ' })} />)
    const calls = [...container.querySelectorAll('button')]
    expect(calls.map((b) => b.className)).toEqual(['near-call', 'near-call', 'near-call'])
    expect(calls.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false'])
    fireEvent.click(calls[0])
    expect(onSelectCall).toHaveBeenCalledWith('DL1ABC')
    // The selected one again: the selection is cleared.
    fireEvent.click(calls[1])
    expect(onSelectCall).toHaveBeenLastCalledWith(null)
  })
})
