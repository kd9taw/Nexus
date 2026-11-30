// @vitest-environment jsdom
//
// THE ACTIVATING STRIP ON THE POTA/SOTA BOARD (features/sections/activateSlot): on the section's board the view draws
// its strip into the head of the Activation column, the same controls with the same handlers; where no such place
// is named (the view, its pop-out, a board too narrow) it draws the strip at the head of the hunt, as always. The
// strip never disappears. Nothing here reaches the backend: the api is a mock.
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AppSnapshot } from '../types'
import { t } from '../i18n'
import { setActivateSlot } from '../features/sections/activateSlot'
import { OtaActivateWidget } from '../features/widgets/sections/OtaActivateWidget'

const api = vi.hoisted(() => ({
  getOtaSpots: vi.fn(async () => []),
  getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
  setActivation: vi.fn(async () => ({ program: 'POTA', reference: 'US-0001', qsoCount: 0 })),
  parksCount: vi.fn(async () => 0),
  huntedParksCount: vi.fn(async () => 0),
}))
vi.mock('../api', () => ({
  ...api,
  selfSpot: vi.fn(), clearHuntTarget: vi.fn(), openPanelWindow: vi.fn(), setHuntTarget: vi.fn(),
  clearActivation: vi.fn(), downloadParks: vi.fn(), importParksCsv: vi.fn(), importHuntedParksCsv: vi.fn(),
}))
vi.mock('../toast', async (original) => ({ ...(await original<typeof import('../toast')>()), pushToast: vi.fn() }))

import { PotaSotaView } from './PotaSotaView'

const snap = { hunt: null, radio: { dialMhz: 14.285 } } as unknown as AppSnapshot
afterEach(() => {
  cleanup()
  act(() => setActivateSlot(null))
  localStorage.clear()
})

const startButton = () => screen.getByRole('button', { name: t('ota.activation.start') })

it('draws the strip in the Activation column’s head on the board, and Start there is the view’s own', async () => {
  const { container } = render(
    <>
      <div data-testid="column">
        <OtaActivateWidget instance="pota.otaActivate" />
      </div>
      <PotaSotaView snap={snap} section />
    </>,
  )
  await waitFor(() => expect(startButton()).toBeTruthy())
  const column = within(screen.getByTestId('column'))
  expect(column.getByRole('button', { name: t('ota.activation.start') })).toBe(startButton())
  // Not drawn twice: the hunt's head no longer holds it.
  expect(container.querySelector('.pota-section .pota-activation')).toBeNull()
  const box = screen.getByTestId('column').querySelector<HTMLInputElement>('.pota-activation input')!
  fireEvent.change(box, { target: { value: 'us-0001' } })
  fireEvent.click(startButton())
  await waitFor(() => expect(api.setActivation).toHaveBeenCalledWith('POTA', 'US-0001'))
})

it('draws the strip at the head of the hunt where no place is named, on the board or off it', async () => {
  for (const section of [true, false]) {
    const { container, unmount } = render(<PotaSotaView snap={snap} section={section} />)
    await waitFor(() => expect(startButton()).toBeTruthy())
    expect(container.querySelector('.pota-view > .pota-activation')).not.toBeNull()
    unmount()
  }
})
