// @vitest-environment jsdom
//
// STAY ON THIS BOARD, the board's own half (App.potaStay.test.tsx holds the rest): which hosts have the choice, and what
// HUNT hands its host. The pop-out, a box, the Remote page and any host that does not ask for it have neither the choice
// nor its effect, even where the main window's choice is remembered on.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { AppSnapshot, OtaSpot } from '../types'
import type { ObservedOta } from '../otaHunt'

const SPOT: OtaSpot = { program: 'POTA', reference: 'US-0002', name: 'Test park', activator: 'W9XYZ', freqKhz: 14_285, mode: 'SSB', spotter: null, comment: null, grid: null }
vi.mock('../api', () => ({
  getOtaSpots: vi.fn(async () => [SPOT]),
  getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
  parksCount: vi.fn(async () => 0), huntedParksCount: vi.fn(async () => 0),
  setHuntTarget: vi.fn(async () => snap), clearHuntTarget: vi.fn(), openPanelWindow: vi.fn(), setActivation: vi.fn(),
  clearActivation: vi.fn(), downloadParks: vi.fn(), importParksCsv: vi.fn(), importHuntedParksCsv: vi.fn(), selfSpot: vi.fn(),
}))
import { PotaSotaView } from './PotaSotaView'

const snap = { hunt: { program: 'POTA', reference: 'US-0002', call: 'W9XYZ' }, radio: { dialMhz: 14.285 }, logTick: 1 } as unknown as AppSnapshot
const OBSERVED: ObservedOta = {
  feeds: [{ program: 'POTA', status: 'ready', sourceAgeMs: 1000, spots: [SPOT] }],
  activation: { program: null, reference: null, qsoCount: 0 } as ObservedOta['activation'],
  hunt: snap.hunt, parkCount: 0, huntedCount: 0,
}
const chip = () => screen.queryByRole('button', { name: 'Stay on this board' })
const board = async (props: Partial<ComponentProps<typeof PotaSotaView>>) => {
  localStorage.setItem('nexus.ota.stay', '1')
  const onHunt = vi.fn()
  render(<PotaSotaView snap={snap} onHunt={onHunt} onSnap={() => {}} {...props} />)
  await screen.findAllByText('W9XYZ')
  return onHunt
}
const hunt = () => act(async () => void fireEvent.click(document.querySelector('.pota-spot-v2 .pota-hunt-btn')!))

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('Stay on this board, by host', () => {
  it.each<[string, Partial<ComponentProps<typeof PotaSotaView>>]>([
    ['a host that does not offer it', {}],
    ['the pop-out', { detached: true }],
    ['a box', { pane: true }],
    ['the Remote page', { observation: OBSERVED, remote: { hunt: () => {} } }],
  ])('%s has no choice and no Open', async (_host, props) => {
    await board(props)
    expect(document.querySelector('.pota-hunt-banner'), 'control: a hunt is on').not.toBeNull()
    expect(chip()).toBeNull()
    expect(document.querySelector('.pota-hunt-banner .pota-hunt-btn')).toBeNull()
  })

  it('HUNT asks its host to stay only where the choice is offered, and on', async () => {
    const without = await board({})
    await hunt()
    expect(without).toHaveBeenCalledTimes(1)
    expect(without.mock.calls[0][0]).not.toHaveProperty('stay')
    cleanup()
    const stay = { on: null, onOpen: () => {} }
    const offered = await board({ stay })
    await hunt()
    expect(offered.mock.calls[0][0]).toMatchObject({ call: 'W9XYZ', stay: true })
    fireEvent.click(chip()!)
    await hunt()
    expect(offered.mock.calls[1][0]).not.toHaveProperty('stay')
  })

  it('Open stands in the Hunting line only for the station being hunted', async () => {
    const onOpen = vi.fn()
    await board({ stay: { on: { call: 'W9XYZ', screen: 'Phone' }, onOpen } })
    fireEvent.click(screen.getByRole('button', { name: 'Open Phone' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    cleanup()
    await board({ stay: { on: { call: 'K1ABC', screen: 'Phone' }, onOpen } })
    expect(screen.queryByRole('button', { name: 'Open Phone' })).toBeNull()
  })
})
