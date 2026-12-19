// @vitest-environment jsdom
// #682: the CQ pop-up says whether the station was worked before, in the words Band Activity's B4
// mark uses for its tooltip: worked before on this band, or worked before on another band. A
// station never worked, or an alert with no decode, says nothing more.
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { showNeededAlert, type NeededAlert } from './alerts'
import { pushToast } from './toast'

vi.mock('./toast', () => ({ pushToast: vi.fn() }))
const toasts = vi.mocked(pushToast)

function cq(worked: boolean, workedBand: boolean, over: Partial<NeededAlert> = {}): NeededAlert {
  return {
    kind: 'cq',
    call: 'JA1ABC',
    entity: 'Japan',
    grid: null,
    tier: null,
    watch: null,
    work: { message: 'CQ JA1ABC PM95', snr: -12, freqHz: 1500, tier: 'FT8', worked, workedBand },
    ...over,
  }
}
const shown = () => toasts.mock.calls.map((c) => c[0])

beforeEach(() => toasts.mockClear())

describe('the CQ pop-up says whether the station was worked before (#682)', () => {
  it('worked on this band', () => {
    showNeededAlert(cq(true, true))
    expect(shown()).toEqual(['CQ from JA1ABC — Japan · −12 dB · Worked before on this band'])
  })

  it('worked on another band', () => {
    showNeededAlert(cq(true, false))
    expect(shown()).toEqual(['CQ from JA1ABC — Japan · −12 dB · Worked before (another band)'])
  })

  it('never worked, or no decode to tell: nothing more', () => {
    showNeededAlert(cq(false, false))
    showNeededAlert(cq(false, false, { call: null, work: null }))
    expect(shown()).toEqual(['CQ from JA1ABC — Japan · −12 dB', 'CQ from station — Japan'])
  })
})
