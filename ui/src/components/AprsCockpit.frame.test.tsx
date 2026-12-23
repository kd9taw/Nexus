// @vitest-environment jsdom
//
// APRS IN ITS BOARD FRAME: what would put a packet on the air wrong is in sight. On the ISS channel with a path the ISS
// ignores, the ARISS hint and its button stand in the strip's NOTE cell (its paragraph is behind the dock's Edit ▴),
// and the button fills the path; where the beacon's fields are folded, the line still says what goes on the air: the
// position, the symbol, the comment and the path.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act, cleanup, within } from '@testing-library/react'
import { AprsCockpit } from './AprsCockpit'
import { getSettings } from '../api'
import defaultSettings from './__fixtures__/defaultSettings.json'

vi.mock('./MapView', () => ({ MapView: () => <div data-testid="map" /> }))

vi.mock('../api', () => ({
  // The map's Street choice reads the street map's state (features/streetMaps): not in a shell here.
  isTauri: () => false,
  aprsArm: vi.fn(async () => []),
  getAprsHeard: vi.fn(async () => []),
  getAprsHealth: vi.fn(async () => ({
    arm: 'explicit' as const,
    audioPeak: 0.3,
    lastAudioUnix: Math.floor(Date.now() / 1000),
    framesSeen: 1,
    framesDecoded: 1,
    lastDecodeUnix: Math.floor(Date.now() / 1000),
  })),
  getAprsIsStatus: vi.fn(async () => ({
    enabled: false,
    connected: false,
    verified: false,
    packets: 0,
    lastPacketUnix: null,
    uplinkEnabled: false,
    uploaded: 0,
    gateRejected: 0,
    lastReject: null,
  })),
  getAprsStations: vi.fn(async () => ({ stations: [], ttlMin: 60, fadeAfterMin: 20 })),
  getAprsTxNotice: vi.fn(async () => null),
  aprsAutoArm: vi.fn(async () => true),
  aprsSendBeacon: vi.fn(async () => {}),
  aprsSendMessage: vi.fn(async () => {}),
  getSettings: vi.fn(async () => defaultSettings),
  setSettings: vi.fn(async () => ({})),
}))

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
}

/** Mount with a given stored settings shape, and report every frequency it tuned to. */
async function mount(over: Record<string, unknown> = {}, myGrid = 'EM28') {
  const tuned: number[] = []
  vi.mocked(getSettings).mockResolvedValue({ ...defaultSettings, ...over } as never)
  const radio = { dialMhz: 145.825, band: '2m', sideband: 'FM', txEnabled: true, transmitting: false, txAllowed: true }
  const view = render(
    <AprsCockpit
      active
      theme="dark"
      myGrid={myGrid}
      myCall=""
      onTune={(f) => tuned.push(f)}
      radio={radio}
      frame={{ radio: radio as never, onSetTxEnabled: () => {}, onAtuTune: () => {}, onStopTx: () => {}, alarm: null }}
    />,
  )
  await settle()
  return { tuned, view }
}

// By its class, not its title: the title changes when the ISS is selected.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

const note = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="aprs"] > .cockpit-txstrip .dstrip-note')!

describe('APRS in its board frame', () => {
  it('on the ISS channel with a WIDE path, the strip says so and offers ARISS; with ARISS, it says nothing', async () => {
    await mount({ aprsChannelMhz: 145.825, aprsPath: ['WIDE1-1'] })
    const use = within(note()).getByRole('button', { name: /ARISS/ })
    expect(note().textContent).toMatch(/answers to the path/i)
    await act(async () => use.click())
    expect(within(note()).queryByRole('button', { name: /ARISS/ }), 'the hint goes once ARISS is the path').toBeNull()
  })

  it('off the ISS channel the note carries no ISS hint', async () => {
    await mount({ aprsChannelMhz: 144.39, aprsPath: ['WIDE1-1'] })
    expect(note().textContent ?? '').not.toMatch(/answers to the path/i)
  })

  it('folded, the beacon line says the position, the symbol, the comment and the path', async () => {
    await mount({ aprsChannelMhz: 144.39, aprsPath: ['WIDE1-1', 'WIDE2-1'], aprsComment: 'Nexus on the air', aprsSymbolTable: '/', aprsSymbolCode: '>' })
    const summary = document.querySelector('.aprs-dock-summary')
    expect(summary, 'the beacon fields are folded at this width').not.toBeNull()
    expect(summary!.textContent).toContain('Nexus on the air')
    expect(summary!.textContent).toContain('Car')
    expect(summary!.textContent).toContain('WIDE1-1, WIDE2-1')
  })
})
