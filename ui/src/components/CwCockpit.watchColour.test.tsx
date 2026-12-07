// @vitest-environment jsdom
//
// THE CW SCOPE'S SPOT TAG OF A WATCHED STATION IS IN ITS WATCH ENTRY'S COLOUR, as the band map's
// mark is (#634). `spotInk` is tested on its own in watchColor.marks.test.tsx; this holds the cockpit's
// half: that CW hands the scope the watch list's colour at all. Without it every watched tag on the
// scope went back to the default lime and every other test stayed green. An uncoloured entry is the
// control (it keeps `--need-watch`, the lime).
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { CwCockpit } from './CwCockpit'
import { saveWatchlist } from '../watchlist'
import type { ScopeSpot } from '../spectrum/overlays'
import type { AppSnapshot, NeedTag, SpotRow } from '../types'

vi.mock('../api', async (importOriginal) => {
  // Every export auto-stubbed, so an API call the cockpit gains later cannot throw on mount here.
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    getCatCwUnprovenRigModels: vi.fn(async () => []),
    getSettings: vi.fn(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 } })),
    cwDecode: vi.fn(async () => ({ text: '', wpm: 22, sent: [], keyerError: null, candidates: [], state: 'listening', headline: '', prompt: '', recommended: null, workedCall: null, rst: null, name: null })),
    previewCw: vi.fn(async (t: string) => t),
    selectPeer: vi.fn(async () => null),
    pointRotatorAtCall: vi.fn(async () => 0),
  }
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./BandPicker', () => ({ BandPicker: () => null }))
vi.mock('./TuningStrip', () => ({ TuningStrip: () => null }))
const { scopeProps } = vi.hoisted(() => ({ scopeProps: [] as Record<string, unknown>[] }))
vi.mock('./PhoneScope', () => ({
  PhoneScope: (p: Record<string, unknown>) => {
    scopeProps.push(p)
    return <div data-testid="scope-stub" />
  },
}))
vi.mock('./BandStrip', () => ({ BandStrip: () => null }))
vi.mock('./LogEntry', () => ({ LogEntry: () => null }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

beforeEach(() => {
  localStorage.clear()
  saveWatchlist([
    { id: 'w-pink', kind: 'call', value: 'W6E', color: 'pink' },
    { id: 'w-plain', kind: 'call', value: 'K1ABC' },
  ])
})
afterEach(() => {
  cleanup()
  scopeProps.length = 0
})

const snap = {
  mycall: 'KD9TAW',
  mygrid: 'EN52',
  radio: { dialMhz: 14.05, band: '20m', sideband: 'USB', rigMode: 'CW', catOk: true, transmitting: false, txEnabled: false, txAllowed: true, cwWpm: 22, cwKeyer: 'cat', filterWidthHz: 500 },
  link: {},
  qso: {},
  stations: [],
  conversations: [],
} as unknown as AppSnapshot

const spot = (call: string, freqMhz: number): SpotRow =>
  ({ call, entity: 'United States', zone: 4, band: '20m', freqMhz, mode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs: 10, comment: '', licensed: true }) as SpotRow

describe('the CW scope tags a watched station in its watch entry’s colour', () => {
  it('a pink entry’s tag is --watch-pink; an uncoloured entry’s keeps the lime', async () => {
    const needByCall = new Map<string, NeedTag>([['W6E', 'Wanted'], ['K1ABC', 'Wanted']])
    render(<CwCockpit snap={snap} theme="dark" spots={[spot('W6E', 14.02), spot('K1ABC', 14.03)]} needByCall={needByCall} onWorkSpot={() => {}} />)
    await act(async () => {
      await Promise.resolve()
    })
    const tags = scopeProps[scopeProps.length - 1].spots as ScopeSpot[]
    const ink = (call: string) => tags.find((t) => t.spot.call === call)?.ink
    expect(ink('W6E')).toBe('--watch-pink')
    expect(ink('K1ABC')).toBe('--need-watch')
  })
})
