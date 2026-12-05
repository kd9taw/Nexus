// @vitest-environment jsdom
// #611: the band display under a dial works its markers out again only when the spots or what colours them
// changed. The cockpit renders it on every snapshot poll (a new `radio` each time), and the feed keeps twenty
// minutes of spots: each poll used to spell every station's flag out again. Counted by the flags asked for.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { RadioStatus, SpotRow } from '../types'

const asked = vi.hoisted(() => ({ flags: 0 }))
vi.mock('./BandStrip', async (importOriginal) => {
  const real = await importOriginal<typeof import('./BandStrip')>()
  return {
    ...real,
    spotFlag: (...a: Parameters<typeof real.spotFlag>) => {
      asked.flags++
      return real.spotFlag(...a)
    },
  }
})
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  getPrivilegeSpans: vi.fn().mockResolvedValue(null),
  resolveEntity: vi.fn().mockResolvedValue(null),
}))
import { VfoBandActivity } from './VfoBandActivity'

const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 700 })
afterAll(() => {
  if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width)
})

const spot = (i: number): SpotRow =>
  ({ call: `K${i}ABC`, entity: '', zone: 0, band: '20m', mode: 'Phone', freqMhz: 14.15 + i / 1000, spotter: 'W9XYZ', corroborators: [], ageSecs: 30, comment: '', licensed: true }) as SpotRow
const SPOTS = Array.from({ length: 20 }, (_, i) => spot(i))
/** A poll's radio: a new object each time, the dial where it was. */
const radio = (dialMhz = 14.25) => ({ band: '20m', dialMhz, sideband: 'USB', txAllowed: true, operatingMode: 'phone', splitTxMhz: null }) as RadioStatus
const onWorkSpot = () => {}

beforeEach(() => {
  cleanup()
  asked.flags = 0
})

describe('the band display on a cockpit that renders on every poll (#611)', () => {
  it('a poll that changed nothing but the radio object asks for no flag again', () => {
    const { rerender, container } = render(<VfoBandActivity markers radio={radio()} spots={SPOTS} onWorkSpot={onWorkSpot} />)
    const first = asked.flags
    expect(first).toBeGreaterThanOrEqual(SPOTS.length)
    expect(container.querySelectorAll('.vfo-act-mark').length).toBeGreaterThan(0)
    for (let poll = 0; poll < 5; poll++) rerender(<VfoBandActivity markers radio={radio(14.25 + poll / 1000)} spots={SPOTS} onWorkSpot={onWorkSpot} />)
    expect(asked.flags - first).toBe(0)
  })

  it('new spots, or the band changing, work the markers out again', () => {
    const { rerender } = render(<VfoBandActivity markers radio={radio()} spots={SPOTS} onWorkSpot={onWorkSpot} />)
    let before = asked.flags
    rerender(<VfoBandActivity markers radio={radio()} spots={[...SPOTS, spot(40)]} onWorkSpot={onWorkSpot} />)
    expect(asked.flags - before).toBe(SPOTS.length + 1)
    before = asked.flags
    const forty = { ...radio(7.2), band: '40m' } as RadioStatus
    rerender(<VfoBandActivity markers radio={forty} spots={[...SPOTS, { ...spot(41), band: '40m', freqMhz: 7.2 }]} onWorkSpot={onWorkSpot} />)
    expect(asked.flags - before).toBe(1)
  })
})
