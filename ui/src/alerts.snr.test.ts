// @vitest-environment jsdom
// #589: the CQ and needed-station pop-ups say how strong the station is, " · −12 dB" after the
// station and its entity, from the SNR the station already sends with the alert (`work.snr`).
// No SNR (a station not parsed, so no decode to work), no clause, and no dangling separator.
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { showNeededAlert, type NeededAlert } from './alerts'
import { pushToast } from './toast'

vi.mock('./toast', () => ({ pushToast: vi.fn() }))
const toasts = vi.mocked(pushToast)

function alert(kind: NeededAlert['kind'], snr: number | null, over: Partial<NeededAlert> = {}): NeededAlert {
  return {
    kind,
    call: 'JA1ABC',
    entity: 'Japan',
    grid: kind === 'rareGrid' ? 'PM95' : null,
    tier: kind === 'rareGrid' ? 'rare' : null,
    watch: kind === 'watch' ? 'JA' : null,
    work: snr === null ? null : { message: 'CQ JA1ABC PM95', snr, freqHz: 1500, tier: 'FT8' },
    ...over,
  }
}
const shown = () => toasts.mock.calls.map((c) => c[0])

beforeEach(() => toasts.mockClear())

describe('the needed-station pop-ups carry the SNR (#589)', () => {
  it('a CQ, a new DXCC, a watch hit, a rare grid and a new grid each say the SNR after the entity', () => {
    for (const kind of ['cq', 'newDxcc', 'watch', 'rareGrid', 'newGrid'] as const) showNeededAlert(alert(kind, -12))
    expect(shown()).toEqual([
      'CQ from JA1ABC — Japan · −12 dB',
      '🎯 NEW DXCC: JA1ABC — Japan · −12 dB',
      '⭐ Watch JA: JA1ABC — Japan · −12 dB',
      '💎 RARE grid PM95: JA1ABC — Japan · −12 dB',
      'New grid: JA1ABC — Japan · −12 dB',
    ])
  })

  it('a positive SNR carries its sign, and 0 dB none', () => {
    showNeededAlert(alert('cq', 7))
    showNeededAlert(alert('cq', 0))
    expect(shown()).toEqual(['CQ from JA1ABC — Japan · +7 dB', 'CQ from JA1ABC — Japan · 0 dB'])
  })

  it('no SNR, no clause; no entity still leaves the SNR', () => {
    showNeededAlert(alert('cq', null, { call: null }))
    showNeededAlert(alert('newDxcc', -3, { entity: null }))
    expect(shown()).toEqual(['CQ from station — Japan', '🎯 NEW DXCC: JA1ABC · −3 dB'])
  })

  it('someone calling you is unchanged', () => {
    showNeededAlert(alert('myCall', -12))
    expect(shown()).toEqual(['📢 JA1ABC is calling you'])
  })
})
