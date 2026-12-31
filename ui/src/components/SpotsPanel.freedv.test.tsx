// @vitest-environment jsdom
//
// STATIONS FROM THE FREEDV LIST ON THE SPOTS BOARD. A row with no spotter and no comment of its own reads
// in the list's words, every FreeDV mode has its chip and answers the search under its own name, and a
// click does what a click on a Phone cluster spot does, nothing more.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { SpotsPanel } from './SpotsPanel'
import { wordFreedvSpots } from '../features/freedvList'
import { spotMode, spotNeed, workTarget, worksSkimmed } from '../features/needs'
import type { SpotRow } from '../types'

const row = (over: Partial<SpotRow>): SpotRow => ({
  call: 'K1AAA',
  entity: 'United States',
  zone: 5,
  band: '20m',
  freqMhz: 14.236,
  mode: 'Phone',
  spotter: '',
  corroborators: [],
  ageSecs: 0,
  comment: '',
  licensed: true,
  spotterLocal: true,
  ...over,
})

const ROWS = wordFreedvSpots([
  row({ submode: 'RADEV2', freedv: { sending: true } }),
  row({ call: 'K1BBB', submode: 'RADEV1', ageSecs: 245, freedv: { sending: false, sentAgoSecs: 245 } }),
  row({ call: 'K1CCC', submode: 'RADEV2', spotter: 'K9HHH', freedv: { sending: false, snr: 12 } }),
  row({ call: 'K1DDD', submode: '700D', spotter: 'K9HHH', freedv: { sending: true, snr: -3 } }),
  row({ call: 'K1EEE', spotter: 'W1ZZZ', comment: 'nice audio' }),
])

function board() {
  const onWork = vi.fn()
  render(<SpotsPanel spots={ROWS} bandPlan={[]} selectedCall={null} onSelect={() => {}} onWork={onWork} />)
  const line = (call: string) => screen.getByRole('button', { name: call }).closest('[role=row]') as HTMLElement
  return { onWork, line }
}
const calls = () => [...document.querySelectorAll('.sp-row .qrz-link-call')].map((e) => e.textContent)

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  localStorage.clear()
})

describe('a FreeDV station on the Spots board', () => {
  it('says who told us and what it is doing', () => {
    const { line } = board()
    const cells = (call: string) => [
      line(call).querySelector('.np-mode-col')?.textContent,
      line(call).querySelector('.sp-spotter')?.textContent,
      line(call).querySelector('.np-why')?.textContent,
    ]
    expect(cells('K1AAA')).toEqual(['RADEV2', 'FreeDV list', 'sending now'])
    expect(cells('K1BBB')).toEqual(['RADEV1', 'FreeDV list', 'sent 4 min ago'])
    expect(cells('K1CCC')).toEqual(['RADEV2', 'K9HHH', '+12 dB'])
    expect(cells('K1DDD')).toEqual(['700D', 'K9HHH', 'sending now · -3 dB'])
    expect(cells('K1EEE')).toEqual(['Phone', 'W1ZZZ', 'nice audio'])
  })

  it('names an older mode for what it is on the pointer', () => {
    const { line } = board()
    const title = (call: string) => line(call).querySelector('.np-mode-col')?.getAttribute('title')
    expect(title('K1BBB')).toBe('RADEV1: Nexus cannot decode it')
    expect(title('K1DDD')).toBe('700D: Nexus cannot decode it')
    expect(title('K1AAA')).toBe('RADEV2 spot (Phone)')
  })

  it('has a chip for each mode, and the search finds them', () => {
    board()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search spots' }), { target: { value: 'radev2' } })
    expect(calls().sort()).toEqual(['K1AAA', 'K1CCC'])
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search spots' }), { target: { value: '' } })
    for (const m of ['RADEV2', 'RADEV1', '700D', 'Phone']) screen.getByRole('button', { name: m })
    fireEvent.click(screen.getByRole('button', { name: 'RADEV1' }))
    expect(calls()).not.toContain('K1BBB')
    expect(calls()).toContain('K1AAA')
  })

  it('works as a Phone cluster spot does, to the last field', () => {
    const { onWork, line } = board()
    fireEvent.click(line('K1AAA'))
    expect(onWork).toHaveBeenCalledTimes(1)
    const fdv = onWork.mock.calls[0][0] as SpotRow
    const cluster = row({ spotter: 'W1ZZZ', comment: 'nice audio' })
    expect(spotNeed(fdv)).toEqual(spotNeed(cluster))
    const target = workTarget(spotNeed(fdv), [])
    expect(target).toEqual({ call: 'K1AAA', view: 'phone', freqMhz: 14.236, band: '20m' })
    expect(worksSkimmed(spotNeed(fdv), 'phone')).toBe(false)
    // The band map in its own window and the big map ask by the word: it names no screen there either.
    expect(spotMode('RADEV2', '')).toEqual({ mode: '' })
    expect(spotMode('RADEV2', 'Phone')).toEqual(spotMode(null, 'Phone'))
    // So for every word the station's list can hand on: FreeDV's own eight, and FREEDV for any other.
    for (const submode of ['RADEV1', '700D', '700E', '1600', '700C', '800XA', '2020', 'FREEDV']) {
      const [other] = wordFreedvSpots([row({ submode, freedv: { sending: true } })])
      expect(spotNeed(other), submode).toEqual(spotNeed(cluster))
    }
  })
})
