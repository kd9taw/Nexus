// @vitest-environment jsdom
//
// No rotator configured: the Rotor box is the shared compass dial's bearing-only face for the selected
// station (the operator's reference, used everywhere a rotation direction is shown), and a drawing only:
// nothing on it can point or stop anything. With no station it keeps its one line.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'
import { RotorPane } from './RotorPane'
import { t } from '../../i18n'

const api = vi.hoisted(() => ({
  readRotatorState: vi.fn(async () => null),
  getMoonStatus: vi.fn(async () => null),
  pointRotator: vi.fn(async () => {}),
  stopRotator: vi.fn(async () => {}),
  getDeclination: vi.fn(async () => null),
  getSettings: vi.fn(async () => ({ rotatorModel: 0, rotatorHost: '' }) as never),
  getSatTrackStatus: vi.fn(async () => null),
  stopSatTrack: vi.fn(async () => {}),
}))
vi.mock('../../api', () => api)
vi.mock('../../toast', () => ({ pushToast: vi.fn() }))
afterEach(cleanup)

describe('the Rotor box with no rotator', () => {
  it('draws the bearing-only dial for the selected station: short and long path, and nothing to press', async () => {
    const { container } = render(<RotorPane station={{ call: 'VK2ABC', deg: 78, km: 15870, grid: 'QF56' }} />)
    await waitFor(() => expect(api.getSettings).toHaveBeenCalled())
    const dial = container.querySelector('.rw-compass')
    expect(dial?.getAttribute('data-variant')).toBe('bearing')
    expect(container.querySelector('[data-path="sp"]')).not.toBeNull()
    expect(container.querySelector('[data-path="lp"]')).not.toBeNull()
    expect(container.querySelectorAll('button, input, select, [role="button"]')).toHaveLength(0)
    expect(container.textContent).toContain(t('connect.pane.rotor.basic'))
    expect(api.pointRotator).not.toHaveBeenCalled()
  })

  it('without a station keeps its one line', async () => {
    const { container } = render(<RotorPane />)
    await waitFor(() => expect(api.getSettings).toHaveBeenCalled())
    expect(container.querySelector('.rw-compass')).toBeNull()
    expect(container.textContent).toBe(t('connect.pane.rotor.basic'))
  })
})
