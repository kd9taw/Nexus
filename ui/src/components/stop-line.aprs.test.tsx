// @vitest-environment jsdom
//
// THE STOP LINE ON APRS. APRS's transmit strip is App's (it hands the cockpit `txStrip`), so the sweeps of
// stop-line.test.tsx never rendered it: this is its case, before its board frame moves anything. Its stops — Stop TX
// (the halt its Esc sends) and the TX-enable latch — must be on screen, enabled, and outside the map, the stations
// table, the rail (beacon, message, messages) and the station card, so no part of the screen can take one away; and
// its two senders (Send beacon, Send message) are on screen too.
//   · IN ITS BOARD FRAME (`frame`): the same stops in the frame's strip, the senders on the dock's two lines (Send beacon
//     on the keep row), with every widget of the board hidden singly and all at once.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen, act } from '@testing-library/react'
import { AprsCockpit } from './AprsCockpit'
import { CockpitTxStrip } from './CockpitTxStrip'
import { TxAlarmBanner } from './TxAlarmBanner'
import { snap } from './stop-line.testkit'
import { requiredOn, resetBoards, showEmptyOwnBoard } from './ownBoard.testkit'
import { APRS_BOARD } from '../features/widgets/digital/digitalBoards'

vi.mock('./MapView', () => ({ MapView: () => <div data-testid="map" /> }))
vi.mock('../api', () => ({
  isTauri: () => false,
  aprsArm: vi.fn(async () => []),
  getAprsHeard: vi.fn(async () => []),
  getAprsHealth: vi.fn(async () => ({ arm: 'off', audioPeak: 0, lastAudioUnix: null, drains: 0, framesSeen: 0, framesDecoded: 0, lastDecodeUnix: null, lastFrameSeenUnix: null, framePeak: 0, maxFramePeak: 0, frameClippedSamples: 0, radioName: 'IC-9700', bandRadioCount: 1 })),
  getAprsIsStatus: vi.fn(async () => ({ enabled: false, connected: false, verified: false, packets: 0, lastPacketUnix: null, uplinkEnabled: false, uploaded: 0, gateRejected: 0, lastReject: null })),
  getAprsStations: vi.fn(async () => ({ stations: [], ttlMin: 60, fadeAfterMin: 20 })),
  getAprsTxNotice: vi.fn(async () => null),
  aprsAutoArm: vi.fn(async () => true),
  aprsSendBeacon: vi.fn(async () => {}),
  aprsSendMessage: vi.fn(async () => {}),
  getSettings: vi.fn(async () => ({ mygrid: 'EM28' })),
  dismissTxAlarm: vi.fn(),
}))
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

afterEach(cleanup)

const radio = { ...snap.radio, dialMhz: 144.39, band: '2m', sideband: 'FM' }

/** APRS as App draws it: the cockpit with App's transmit strip. */
async function aprs() {
  render(
    <AprsCockpit
      theme="dark"
      myGrid="EN52"
      myCall=""
      active
      onTune={() => {}}
      radio={radio as never}
      txStrip={<CockpitTxStrip radio={radio as never} onSetTxEnabled={() => {}} onStopTx={() => {}} alarm={<TxAlarmBanner alarms={[]} />} />}
    />,
  )
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

const PANES = '.aprs-body, .aprs-rail, .aprs-map, [data-testid="map"], .aprs-table, .pane-frame, .board-canvas'

describe('THE STOP LINE ON APRS', () => {
  it('Stop TX and the TX latch are on screen, enabled, and in no part of the screen that could go', async () => {
    await aprs()
    for (const [label, name] of [
      ['Stop TX', /^stop tx$/i],
      ['TX-enable latch', /^tx on$|^tx off$/i],
    ] as const) {
      const found = screen.queryAllByRole('button', { name })
      expect(found.length, `"${label}" is not on screen`).toBeGreaterThan(0)
      expect(found.some((b) => !(b as HTMLButtonElement).disabled), `"${label}" is disabled`).toBe(true)
      for (const b of found) expect(b.closest(PANES), `"${label}" stands inside a pane`).toBeNull()
    }
    expect(document.querySelector('.cockpit-txstrip .op-btn.stop')!.getAttribute('data-stop-control')).toBe('stop-tx')
  })

  it('its two senders, Send beacon and Send message, are on screen', async () => {
    await aprs()
    expect(document.querySelectorAll('.aprs-beacon-send').length).toBe(2)
  })

  const WIDGETS = [...new Set([...Object.values(APRS_BOARD.layouts), ...Object.values(APRS_BOARD.head ?? {})].flatMap((l) => l?.cells.flatMap((c) => c.items.map((i) => i.widget)) ?? []))]
  async function framed(hide: string[]) {
    render(
      <AprsCockpit
        theme="dark"
        myGrid="EN52"
        myCall=""
        active
        onTune={() => {}}
        radio={radio as never}
        frame={{ radio: radio as never, onSetTxEnabled: () => {}, onAtuTune: () => {}, onStopTx: () => {}, alarm: <TxAlarmBanner alarms={[]} />, hide }}
      />,
    )
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
  }
  it('the sweep reads a real board: it holds every widget of APRS’s board', () => {
    expect(WIDGETS.sort()).toEqual(['aprsMap', 'aprsMessages', 'aprsStationCard', 'aprsStations', 'radioLine'])
  })
  it('on a board of the operator’s own with EVERY widget taken off it: the stops in the frame’s strip, the senders on the dock’s lines', async () => {
    resetBoards()
    showEmptyOwnBoard('aprs')
    await framed([])
    expect([...document.querySelectorAll<HTMLElement>('main.board-frame[data-frame="aprs"] .board-widget')].map((w) => w.dataset.widget), 'the board on screen is not the emptiest one').toEqual(requiredOn('aprs'))
    holds(`APRS's frame on an empty board of the operator's own`)
    resetBoards()
  })
  it.each([[[]] as [string[]], ...WIDGETS.map((w) => [[w]] as [string[]]), [WIDGETS]])('in its board frame, with %j hidden: the stops in the frame’s strip, the senders on the dock’s lines', async (hide) => {
    await framed(hide)
    holds(`APRS's frame, ${hide.join('+') || 'nothing'} hidden`)
  })
  /** The frame's transmit controls, where they stand: what both cases above hold. */
  function holds(where: string) {
    for (const [label, name] of [
      ['Stop TX', /^stop tx$/i],
      ['TX-enable latch', /^tx on$|^tx off$/i],
    ] as const) {
      const found = screen.queryAllByRole('button', { name })
      expect(found.length, `${where}: "${label}" is not on screen`).toBeGreaterThan(0)
      expect(found.some((b) => !(b as HTMLButtonElement).disabled), `${where}: "${label}" is disabled`).toBe(true)
      for (const b of found) expect(b.closest(PANES), `${where}: "${label}" stands inside a pane`).toBeNull()
    }
    expect(document.querySelector('main.board-frame[data-frame="aprs"] > .cockpit-txstrip .op-btn.stop'), `${where}: Stop TX in the frame's strip`).not.toBeNull()
    const keep = document.querySelector('main.board-frame[data-frame="aprs"] > .cockpit-txdock > .cockpit-txdock-keep')
    expect(keep?.querySelector('.aprs-beacon-send'), `${where}: Send beacon on the keep row`).not.toBeNull()
    expect(document.querySelector('.aprs-dock-message .aprs-beacon-send'), `${where}: Send message on the message line`).not.toBeNull()
    for (const b of document.querySelectorAll('.aprs-beacon-send')) expect(b.closest(PANES), `${where}: a sender stands inside a pane`).toBeNull()
  }
})
