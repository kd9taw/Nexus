// @vitest-environment jsdom
//
// CW's Spot box keeps the dial it opened on (#705): tuning on while it is open must not move the station
// that is about to be spotted. The dialog is the real one; only the posting is mocked.
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { CwCockpit } from './CwCockpit'
import type { AppSnapshot } from '../types'
import { postSpot } from '../api'

const decodeState = {
  text: '',
  wpm: 22,
  sent: [] as string[],
  keyerError: null as string | null,
  candidates: [] as { call: string; best: boolean }[],
  state: 'listening',
  headline: '',
  prompt: '',
  recommended: null as string | null,
  workedCall: null as string | null,
  rst: null as string | null,
  name: null as string | null,
}

vi.mock('../api', () => ({
  getSettings: vi.fn(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 }, rigModel: 0 })),
  getCatCwUnprovenRigModels: vi.fn(async () => []),
  setSettings: vi.fn(async () => ({})),
  sendCw: vi.fn(async () => ({})),
  setCwKeyer: vi.fn(async () => null),
  setCwWpm: vi.fn(async () => {}),
  stopCw: vi.fn(async () => {}),
  cwDecode: vi.fn(async () => decodeState),
  cwClear: vi.fn(async () => {}),
  setAiCw: vi.fn(async () => {}),
  selectPeer: vi.fn(async () => null),
  previewCw: vi.fn(async (t: string) => t),
  pointRotatorAtCall: vi.fn(async () => 0),
  setRigFunc: vi.fn(async () => ({})),
  setFilterWidth: vi.fn(async () => ({})),
  setNrLevel: vi.fn(async () => {}),
  setAgc: vi.fn(async () => ({})),
  setScopeSpan: vi.fn(async () => ({})),
  setScopeRef: vi.fn(async () => {}),
  setFlexPanSpan: vi.fn(async () => ({})),
  setFlexPanRef: vi.fn(async () => ({})),
  openPanelWindow: vi.fn(async () => {}),
  setTune: vi.fn(async () => ({})),
  setFrequency: vi.fn(async () => ({})),
  haltTx: vi.fn(async () => ({})),
  postSpot: vi.fn(async () => {}),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
// The log form's own Spot button, with a call typed.
vi.mock('./LogEntry', () => ({
  LogEntry: (p: { onSpot?: (c: string) => void }) => (
    <button type="button" onClick={() => p.onSpot?.('JA2DEF')}>log-spot</button>
  ),
}))

function snap(dialMhz: number): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    radio: {
      dialMhz, band: '20m', catOk: true, sideband: 'USB', rigMode: 'CW', transmitting: false,
      txEnabled: true, txAllowed: true, cwWpm: 22, cwKeyer: 'cat', filterWidthHz: 500,
      splitTxMhz: null, smeterDb: null,
    },
  } as unknown as AppSnapshot
}

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

const cockpit = (dialMhz: number) => <CwCockpit snap={snap(dialMhz)} theme="dark" onWorkSpot={() => {}} spots={[]} />

it('a dial that moves while the Spot box is open does not move the spot', async () => {
  const { rerender } = render(cockpit(14.0253))
  fireEvent.click(await screen.findByText('log-spot'))
  rerender(cockpit(14.0412))
  expect(screen.getByLabelText<HTMLInputElement>('Frequency (MHz)').value).toBe('14.0253')
  fireEvent.click(screen.getByRole('button', { name: 'Spot' }))
  await waitFor(() => expect(postSpot).toHaveBeenCalledExactlyOnceWith(14.0253, 'JA2DEF', 'CW'))
})
