// @vitest-environment jsdom
//
// RESTORE ON THE OTHER SCREENS WITH THE LOG STRIP. A call worked, the band changed, another call typed,
// Restore pressed: the first call is back in the strip, and in the dock where the two are one field (RTTY
// and PSK). JS8 and JTTY only fill the strip, from the station picked: there it is the picked one that gives way.
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RttyCockpit } from './RttyCockpit'
import { PskCockpit } from './PskCockpit'
import { Js8Cockpit } from './Js8Cockpit'
import { JttyCockpit } from './JttyCockpit'
import { EN } from '../i18n'
import type { AppSnapshot } from '../types'

vi.setConfig({ testTimeout: 30_000 })

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  const rx = {
    armed: true, afcHz: 0, afcLocked: false, text: '', charConf: [], baud: 45.45, shiftHz: 170, markHz: 2125, spaceHz: 2295, sending: false,
    latched: false, backend: 'afsk', keyerError: null, auto: false, seqState: 'idle', peer: null, peerExchange: [], heardCq: null,
    signal: false, centerHz: 1000, mode: 'psk31', reverse: false,
  }
  const js8 = {
    speed: 'slow', rxSpeeds: 15, txEnabled: false, sending: false, hbOn: false, hbNextAtMs: null, hbIntervalMin: 0, cqOn: false,
    cqNextAtMs: null, cqIntervalMin: 0, autoreply: true, relay: true, hbAck: false,
    armed: { autoreply: false, relay: false, hbAck: false, hb: false, cq: false },
    notArmed: { autoreply: 'txOff', relay: 'txOff', hbAck: null, hb: null, cq: null },
    idleMinutes: 0, idleLimitMin: 60, idleTripped: false, activity: [], inbox: [], queue: [], pendingReply: null, lastError: null,
    stations: ['K9AA', 'W2BBB'].map((call) => ({ call, grid: null, snrDb: -7, freqHz: 1500, speed: 'slow', lastMs: Date.now(), lastHb: false, lastCq: false, storedMsgs: 0 })),
  }
  const jtty = {
    armed: true, rxHz: 1500, ftolHz: 20, lowHz: 200, highHz: 3000, heard: [], notice: null,
    lines: [
      { id: 1, startUtcMs: Date.now(), freqHz: 1500, dialHz: 7.08e6, snr: -5, text: 'CQ W2BBB EM10', line: '1500 -5 CQ W2BBB EM10', state: 'complete', rx: true, confirmedCalls: ['W2BBB'] },
    ],
  }
  return {
    ...auto,
    getJs8State: vi.fn(async () => js8),
    js8Enter: vi.fn(async () => js8),
    getJttyState: vi.fn(async () => jtty),
    jttyAutoArm: vi.fn(async () => jtty),
    jttyArm: vi.fn(async () => jtty),
    getRttyState: vi.fn(async () => rx),
    getPskState: vi.fn(async () => rx),
    getLicensedBandPlan: vi.fn(async () => []),
    searchParks: vi.fn(async () => []),
    askLog: vi.fn(async (q: never) => (await import('../features/logAnswers.testkit')).answerAs(q, [])),
  }
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (f: () => Promise<unknown>) => f().catch(() => null)) }))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))

const snap = (tick: number) =>
  ({
    mycall: 'KD9TAW', mygrid: 'EN52', hunt: null, b4MatchMode: false, bandChangeTick: tick,
    radio: {
      dialMhz: tick === 1 ? 14.08 : 7.08, band: tick === 1 ? '20m' : '40m', catOk: true, sideband: 'USB', transmitting: false,
      txEnabled: true, txAllowed: true,
    },
  }) as unknown as AppSnapshot
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1200)))
const line = () => document.querySelector<HTMLInputElement>('.log-entry .le-call')!
const dock = () => document.querySelector<HTMLInputElement>('.rtty-hiscall, .psk-hiscall')!

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(async () => {
  cleanup()
  ;(await import('../features/logDraft')).__resetLogDraftsForTests()
  vi.useRealTimers()
})

for (const [name, Cockpit] of [['RTTY', RttyCockpit], ['PSK', PskCockpit]] as const)
  it(`${name}: Restore over another call typed brings the first back in both boxes`, async () => {
    const v = render(<Cockpit snap={snap(1)} />)
    await settle()
    fireEvent.change(line(), { target: { value: 'K9AA' } })
    await settle()
    expect(dock().value).toBe('K9AA')
    v.rerender(<Cockpit snap={snap(2)} />)
    await settle()
    expect(line().value, 'the scene: set aside').toBe('')
    fireEvent.change(line(), { target: { value: 'W2BBB' } })
    await settle()
    expect(dock().value, 'the scene: another call stands there').toBe('W2BBB')
    fireEvent.click(screen.getByRole('button', { name: EN['logEntry.bandCleared.restore'] }))
    await settle()
    expect([line().value, dock().value]).toEqual(['K9AA', 'K9AA'])
  })

for (const [name, Cockpit] of [['JS8', Js8Cockpit], ['JTTY', JttyCockpit]] as const)
  it(`${name}: Restore over the station picked on the new band brings the first back, and it stays`, async () => {
    const v = render(<Cockpit snap={snap(1)} />)
    await settle()
    fireEvent.change(line(), { target: { value: 'K9AA' } })
    await settle()
    v.rerender(<Cockpit snap={snap(2)} />)
    await settle()
    expect(line().value, 'the scene: set aside').toBe('')
    if (name === 'JS8') fireEvent.change(screen.getByLabelText('Addressee'), { target: { value: 'W2BBB' } })
    else fireEvent.click(screen.getAllByText('W2BBB')[0])
    await settle()
    expect(line().value, 'the scene: the picked station stands there').toBe('W2BBB')
    fireEvent.click(screen.getByRole('button', { name: EN['logEntry.bandCleared.restore'] }))
    await settle()
    await settle()
    expect(line().value).toBe('K9AA')
  })
