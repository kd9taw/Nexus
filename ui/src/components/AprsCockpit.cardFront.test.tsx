// @vitest-environment jsdom
//
// A STATION CLICKED ON THE APRS SCREEN BRINGS ITS CARD ON SCREEN. On the factory board the station card shares a cell
// with Messages, a tab each (on a narrow window with the station list, and with the map on the narrowest), so with
// another tab in front the click opened the card where nobody saw it. The operator's click turns to the card's tab;
// nothing else moves a tab: not a station heard, not a message come in, not the list read again. A message being typed
// stays as it is, and Stop TX, Tune and the latch are the same controls throughout. The clicks at their real sizes are
// ui/probe/aprsmap-probe.mjs's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { AprsCockpit } from './AprsCockpit'
import { getAprsHeard, getAprsStations, type AprsStation } from '../api'
import defaultSettings from './__fixtures__/defaultSettings.json'

vi.mock('./Waterfall', () => ({ Waterfall: () => null }))
// The map is a stand-in with one station to click, and the overlay the cockpit hands it.
vi.mock('./MapView', () => ({
  MapView: (p: { onSelectAprs?: (call: string) => void; aprsOverlay?: ReactNode }) => (
    <div data-testid="map">
      <button type="button" onClick={() => p.onSelectAprs?.('W9CAR-9')}>on the map</button>
      {p.aprsOverlay}
    </div>
  ),
}))
vi.mock('../api', () => ({
  isTauri: () => false,
  aprsArm: vi.fn(async () => []),
  getAprsHeard: vi.fn(async () => []),
  getAprsHealth: vi.fn(async () => ({ arm: 'explicit' as const, audioPeak: 0.3, lastAudioUnix: Math.floor(Date.now() / 1000), framesSeen: 1, framesDecoded: 1, lastDecodeUnix: Math.floor(Date.now() / 1000) })),
  getAprsIsStatus: vi.fn(async () => ({ enabled: false, connected: false, verified: false, packets: 0, lastPacketUnix: null, uplinkEnabled: false, uploaded: 0, gateRejected: 0, lastReject: null })),
  getAprsStations: vi.fn(async () => ({ stations: [], ttlMin: 60, fadeAfterMin: 20 })),
  getAprsTxNotice: vi.fn(async () => null),
  aprsAutoArm: vi.fn(async () => true),
  aprsSendBeacon: vi.fn(async () => {}),
  aprsSendMessage: vi.fn(async () => {}),
  getSettings: vi.fn(async () => defaultSettings),
  setSettings: vi.fn(async () => ({})),
}))
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

const NOW = Math.floor(Date.now() / 1000)
const stn = (call: string, over: Partial<AprsStation> = {}): AprsStation => ({
  call, lat: 42, lon: -88, symbolTable: '/', symbolCode: '>', kind: 'position', text: '', speedKnots: null, courseDeg: null, path: [], raw: '',
  lastHeardUnix: NOW, lastRfUnix: NOW, lastInetUnix: null, sourceKind: 'rf', packets: 1, firstHeardUnix: NOW, wx: null, ...over,
})
const heard = (stations: AprsStation[]) => vi.mocked(getAprsStations).mockResolvedValue({ stations, ttlMin: 60, fadeAfterMin: 20 })
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
/** The next read of the stations and the packets (every 2 s). */
const nextRead = () => act(async () => { await vi.advanceTimersByTimeAsync(2100) })

/** The APRS screen on a window `width` px wide, of size class `tier`. */
async function mount(tier: string, width: number) {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width })
  document.documentElement.setAttribute('data-viewport', tier)
  const radio = { dialMhz: 144.39, band: '2m', sideband: 'FM', txEnabled: true, transmitting: false, txAllowed: true }
  render(
    <AprsCockpit active theme="dark" myGrid="EN52" myCall="" onTune={() => {}} radio={radio}
      frame={{ radio: radio as never, onSetTxEnabled: () => {}, onTune: () => {}, onAtuTune: () => {}, onStopTx: () => {}, alarm: null }} />,
  )
  await settle()
}
const tab = (name: string) => screen.getByRole('tab', { name })
/** The tab in front of the cell the station card stands in. */
const front = () => tab('Station card').parentElement!.querySelector('[aria-selected="true"]')!.textContent
const row = (call: string) => [...document.querySelectorAll('.aprs-table tbody tr')].find((r) => r.textContent?.includes(call))!
/** The call on the station card that is on screen, or null where no card is, or it stands behind a tab. */
const cardOnScreen = () => {
  const card = document.querySelector('.aprs-card')
  return card && !card.closest('[hidden]') ? card.querySelector('.aprs-card-id strong')?.textContent : null
}
const strip = () => [...document.querySelectorAll('.cockpit-txstrip button')].filter((b) => /^(stop tx|tune|tx on|tx off)$/i.test(b.textContent!.trim()))

const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  localStorage.clear()
  vi.mocked(getAprsHeard).mockResolvedValue([])
  heard([stn('W9CAR-9'), stn('W9FIX')])
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.documentElement.removeAttribute('data-viewport')
  if (clientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidth)
  else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
})

describe('a station clicked brings its card in front of the tab before it', () => {
  for (const [tier, width, before] of [['md', 1366, 'Messages'], ['sm', 1024, 'Messages'], ['sm', 1024, 'Stations']] as const)
    it(`from the list, ${before} in front, ${width} px wide`, async () => {
      await mount(tier, width)
      fireEvent.click(tab(before))
      expect(front()).toBe(before)
      fireEvent.click(row('W9CAR-9'))
      expect(front()).toBe('Station card')
      expect(cardOnScreen()).toBe('W9CAR-9')
      // Another station's click shows that station's card.
      fireEvent.click(row('W9FIX'))
      expect(cardOnScreen()).toBe('W9FIX')
    })

  it('from the map, and again for the same station once the operator has turned back', async () => {
    await mount('md', 1366)
    for (let i = 0; i < 2; i++) {
      fireEvent.click(tab('Messages'))
      fireEvent.click(screen.getByText('on the map'))
      expect(front()).toBe('Station card')
      expect(cardOnScreen()).toBe('W9CAR-9')
    }
  })

  it('a second click on the row brings the card back from behind Messages, and puts the station away where the card is on screen', async () => {
    await mount('md', 1366)
    fireEvent.click(row('W9CAR-9'))
    fireEvent.click(tab('Messages'))
    fireEvent.click(row('W9CAR-9'))
    expect(cardOnScreen()).toBe('W9CAR-9')
    fireEvent.click(row('W9CAR-9'))
    expect(row('W9CAR-9').className).not.toContain('sel')
    expect(cardOnScreen()).toBeNull()
  })
})

describe('only the operator’s own click moves a tab', () => {
  it('not a station heard, a message come in or the list read again, with a station selected', async () => {
    await mount('md', 1366)
    fireEvent.click(row('W9CAR-9'))
    fireEvent.click(tab('Messages'))
    const reads = vi.mocked(getAprsStations).mock.calls.length
    heard([stn('W9NEW'), stn('W9CAR-9', { text: 'moved', packets: 2 }), stn('W9FIX')])
    vi.mocked(getAprsHeard).mockResolvedValue([{ from: 'W9FIX', kind: 'message', text: 'HELLO', timeUnix: NOW, path: [] }] as never)
    await nextRead()
    expect(vi.mocked(getAprsStations).mock.calls.length, 'the list was not read again: the case is vacuous').toBeGreaterThan(reads)
    expect(row('W9NEW'), 'the new station did not come: the case is vacuous').toBeTruthy()
    expect(document.querySelector('[data-pane="aprsMessages"]')!.textContent, 'the message did not come: the case is vacuous').toContain('HELLO')
    expect(front()).toBe('Messages')
  })
})

describe('what the click leaves alone', () => {
  it('a message being typed keeps its words, and Stop TX, Tune and the latch are the same controls', async () => {
    await mount('md', 1366)
    fireEvent.click(tab('Messages'))
    const text = document.querySelector<HTMLInputElement>('input[maxlength="67"]')!
    fireEvent.change(text, { target: { value: 'ON MY WAY' } })
    const before = strip()
    expect(before.map((b) => b.textContent!.trim())).toHaveLength(3)
    fireEvent.click(row('W9CAR-9'))
    expect(front()).toBe('Station card')
    expect(document.querySelector('input[maxlength="67"]')).toBe(text)
    expect(text.value).toBe('ON MY WAY')
    expect(strip()).toEqual(before)
  })
})
