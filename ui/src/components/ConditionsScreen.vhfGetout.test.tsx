// @vitest-environment jsdom
//
// THE 6M/VHF BOARD ITSELF COUNTS 6 M AND UP. Its Getting Out box is the one place the cut applies (boxes
// elsewhere only inherit the window's last goal, and count every report); here an HF receiver is left out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { GettingOut, HeardMe } from '../types'

const heard = (call: string, band: string, km: number) => ({ call, band, km, grid: null, snr: 0, bearingDeg: 0, octant: 'N', ageSecs: 0 }) as HeardMe
const GO: GettingOut = { count: 2, maxKm: 9000, reports: [heard('DL1HF', '20m', 9000), heard('W9SIX', '6m', 1400)] }

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  auto.getGettingOut = vi.fn(async () => GO)
  auto.getOpeningsLog = vi.fn(async () => [])
  return auto
})
vi.mock('./connect/ConditionsMap', () => ({ ConditionsMap: () => <div data-testid="map" /> }))

import { ConditionsScreen } from './ConditionsScreen'

const props = { myGrid: 'EN52', myCall: '', theme: 'dark' as const, stations: [], prop: null, selectedCall: null, onSelectCall: () => {}, needByCall: new Map() }

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const calls = (c: HTMLElement) => [...c.querySelectorAll('.getout-list .go-call')].map((e) => e.textContent).sort()

describe('Getting Out on the Conditions boards', () => {
  it('the 6m/VHF board lists only who hears the operator on 6 m and up; the Rove board lists everyone', async () => {
    const { container } = render(<ConditionsScreen {...props} />)
    // Both boards are in the gallery (More boards ▾).
    const pick = async (name: string) => {
      fireEvent.keyDown(container.querySelector('.conditions-more')!, { key: 'Enter' })
      await act(async () => {})
      fireEvent.click(screen.getByRole('menuitem', { name }))
      await act(async () => {})
      await act(async () => {})
    }
    await pick('6m/VHF')
    expect(calls(container)).toEqual(['W9SIX'])
    await pick('Rove/portable')
    expect(calls(container)).toEqual(['DL1HF', 'W9SIX'])
  })
})
