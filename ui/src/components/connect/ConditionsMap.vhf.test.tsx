// @vitest-environment jsdom
//
// THE 6M/VHF BOARD'S MAP DRAWS 6 M AND UP. It was handed the whole snapshot, so its live spots, the
// "hearing you" paths and the openings were mostly HF. The map stands in for MapView here so the test reads
// what the renderer is handed; every other board's map is handed the snapshot whole.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { MapSpot, PropagationSnapshot } from '../../types'

const seen = vi.hoisted(() => ({ spots: [] as string[][] }))
vi.mock('../MapView', () => ({
  MapView: (p: { prop: PropagationSnapshot | null }) => {
    seen.spots.push((p.prop?.spots ?? []).map((s) => s.call))
    return null
  },
}))
vi.mock('../../gpu', () => ({ gpuCapableForGlobe: () => false, webgl2ForGlobe: () => false }))

import { ConditionsMap } from './ConditionsMap'
import type { MapIntent } from '../MapView'

afterEach(() => {
  cleanup()
  seen.spots = []
  localStorage.clear()
})

const spot = (call: string, band: string) => ({ call, band, lat: 0, lon: 0, heardMe: true, ageSecs: 0, time: 0, approx: false }) as MapSpot
const PROP = { source: 'live', spots: [spot('DL1HF', '20m'), spot('W9SIX', '6m')], openings: [] } as unknown as PropagationSnapshot

function show(intent: MapIntent) {
  render(
    <ConditionsMap intent={intent} myGrid="EN52" myCall="" theme="dark" stations={[]} prop={PROP} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} focusBand={null} onFocusBand={() => {}} outlook={null} muf={[]} xrayLong={null} flareNoaa={null} />,
  )
  return seen.spots[seen.spots.length - 1]
}

describe('the Conditions map on the 6m/VHF board', () => {
  it('is handed only the 6 m and up spots', () => {
    expect(show('vhf')).toEqual(['W9SIX'])
  })
  it('control: any other board is handed every spot', () => {
    expect(show('dx')).toEqual(['DL1HF', 'W9SIX'])
  })
})
