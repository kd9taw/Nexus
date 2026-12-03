// @vitest-environment jsdom
//
// THE 6M/VHF BOARD'S GETTING OUT COUNTS 6 M AND UP. Its boxes read who hears the operator from the box
// context, and on that board an HF receiver answered a question the board does not ask. Every other board is
// handed every receiver.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { GettingOut, HeardMe } from '../../types'

const heard = (call: string, band: string, km: number) => ({ call, band, km, grid: null, snr: 0, bearingDeg: 0, octant: 'N', ageSecs: 0 }) as HeardMe
const GO: GettingOut = { count: 2, maxKm: 9000, reports: [heard('DL1HF', '20m', 9000), heard('W9SIX', '6m', 1400)] }

vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(() => new Promise(() => {})) : actual[k]
  auto.getGettingOut = vi.fn(async () => GO)
  return auto
})

import { usePaneContext, type PaneContextInput } from './usePaneContext'
import type { MapIntent } from '../MapView'

afterEach(cleanup)

function Probe({ intent }: { intent: MapIntent }) {
  const g = usePaneContext({
    myGrid: 'EN52',
    theme: 'dark',
    intent,
    sixUpOnly: intent === 'vhf',
    prop: null,
    needByCall: new Map(),
    rigBand: null,
    selectedCall: null,
    selection: { selStation: null, selSpot: null, selDxped: null, selGrid: null },
    onSelectCall: () => {},
    focusBand: null,
    toggleFocusBand: () => {},
  } as PaneContextInput).ctx.getout
  return <p data-testid="go">{g ? `${g.count} ${g.reports.map((r) => r.call).join(',')}` : 'none'}</p>
}

describe('Getting out as the box context carries it', () => {
  it('on the 6m/VHF board: only the receivers hearing the operator on 6 m and up', async () => {
    render(<Probe intent="vhf" />)
    expect((await screen.findByText(/^\d/)).textContent).toBe('1 W9SIX')
  })
  it('on any other board: every receiver', async () => {
    render(<Probe intent="dx" />)
    expect((await screen.findByText(/^\d/)).textContent).toBe('2 DL1HF,W9SIX')
  })
})
