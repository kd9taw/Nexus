// @vitest-environment jsdom
//
// ONE COMPASS FACE EVERYWHERE (operator, 2026-11-21: the rotator dial is the same compass face wherever
// Nexus shows a rotation direction). The rotator strip draws the shared compass dial's compact face
// (features/widgets/radio/CompassDial), its needle on the rotator's azimuth, beside the azimuth in words
// and the strip's own ■ stop, which stops the rotator and nothing else.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { RotorStrip } from './RotorStrip'
import { compassPoint } from '../features/widgets/radio/CompassDial'

const api = vi.hoisted(() => ({
  readRotator: vi.fn((): Promise<number | null> => Promise.resolve(90)),
  stopRotator: vi.fn(() => Promise.resolve()),
  getDeclination: vi.fn((): Promise<number | null> => Promise.resolve(null)),
  getSettings: vi.fn(() => Promise.resolve({ rotatorModel: 603, rotatorHost: '127.0.0.1' } as never)),
  getSatTrackStatus: vi.fn((): Promise<null> => Promise.resolve(null)),
  stopSatTrack: vi.fn(() => Promise.resolve()),
  getSatTransponder: vi.fn((): Promise<null> => Promise.resolve(null)),
  setSatTransponder: vi.fn(() => Promise.resolve()),
}))
vi.mock('../api', () => api)
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

afterEach(cleanup)
beforeEach(() => vi.clearAllMocks())

describe('the rotator strip on the shared compass face', () => {
  it('draws the compact compass at its size, the needle on the azimuth, and keeps its stop', async () => {
    const { container } = render(<RotorStrip dialSize={28} />)
    await waitFor(() => expect(screen.getByText(/90°T/)).toBeTruthy())
    const face = container.querySelector<SVGSVGElement>('svg.rw-compass-compact')
    expect(face, 'the strip draws the shared compass face').not.toBeNull()
    expect(face!.getAttribute('width')).toBe('28')
    const needle = face!.querySelector('.rw-compass-needle')!
    const [, y] = compassPoint(90, 1)
    // Due east: the needle's tip is level with the hub, to its right.
    expect(Number(needle.getAttribute('y2'))).toBeCloseTo(y, 0)
    expect(Number(needle.getAttribute('x2'))).toBeGreaterThan(Number(needle.getAttribute('x1')))
    const stop = screen.getAllByRole('button').find((b) => b.textContent?.includes('■'))
    expect(stop, 'the strip keeps its ■ stop').toBeTruthy()
    fireEvent.click(stop!)
    await waitFor(() => expect(api.stopRotator).toHaveBeenCalledTimes(1))
  })
})
