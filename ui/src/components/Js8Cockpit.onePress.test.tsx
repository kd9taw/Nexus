// @vitest-environment jsdom
//
// ONE PRESS QUEUES ONE MESSAGE (#645). Every JS8 sender here awaits the engine before the box
// empties or the queue state comes back, so a second press inside that round trip — a double
// click, Enter then Send, a held Enter's auto-repeat — used to queue a second copy, and the engine
// queues what it is given (a deliberate repeat is legitimate). Each sender now holds a latch from
// the press until the engine answers, either way; a held Enter's repeats are not presses. Nothing
// here can key: every send is an engine call through the mocked api.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import { Js8Cockpit } from './Js8Cockpit'
import * as api from '../api'
import type { AppSnapshot, Js8State, Settings } from '../types'
import { JS8_COMPOSE_DEFAULTS, type Js8ComposeConfig } from '../js8Compose'

vi.setConfig({ testTimeout: 15_000 })

const base = (): Js8State => ({
  speed: 'normal',
  rxSpeeds: 15,
  txEnabled: true,
  sending: false,
  hbOn: false,
  hbNextAtMs: null,
  hbIntervalMin: 0,
  cqOn: false,
  cqNextAtMs: null,
  cqIntervalMin: 0,
  autoreply: true,
  relay: true,
  hbAck: false,
  armed: { autoreply: true, relay: true, hbAck: false, hb: false, cq: false },
  idleMinutes: 12,
  idleLimitMin: 60,
  idleTripped: false,
  activity: [
    { atMs: Date.now() - 30_000, speed: 'normal', freqHz: 1500, snrDb: -3, dtS: -0.12, from: 'W1AW', text: 'W1AW: KD9TAW SNR?', directedToMe: true, mine: false, complete: true, lowConf: false },
  ],
  stations: [{ call: 'W1AW', grid: 'FN31', snrDb: -3, freqHz: 1500, speed: 'normal', lastMs: Date.now(), lastHb: false, lastCq: false, storedMsgs: 0 }],
  inbox: [],
  queue: [],
  pendingReply: null,
  lastError: null,
})
const state: { current: Js8State } = { current: base() }

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) {
    auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  }
  const s = () => state.current
  return {
    ...auto,
    getJs8State: vi.fn(async () => s()),
    js8Enter: vi.fn(async () => s()),
    js8Send: vi.fn(async () => s()),
    js8SendCommand: vi.fn(async () => s()),
    js8CallCq: vi.fn(async () => s()),
    js8CqRepeat: vi.fn(async () => s()),
    js8Arm: vi.fn(async () => s()),
    js8Composer: vi.fn(async () => null),
    js8LocatorRefusal: vi.fn(async () => null),
    js8WordCheck: vi.fn(async (words: string[]) => words.map((w) => w === 'HELLOX')),
    js8WordSuggestions: vi.fn(async () => ({ words: ['HELLO', 'HELLOS'], found: true })),
    getLicensedBandPlan: vi.fn(async () => []),
  }
})
// The settings patch seam, run against a backend holding JS8Call's one saved message.
const patch = vi.hoisted(() => ({
  written: [] as unknown[],
  patchSettings: vi.fn(async (_edit: (cur: Settings) => Partial<Settings>) => ({})),
}))
vi.mock('../settings/patch', () => ({ patchSettings: patch.patchSettings }))
const toast = vi.hoisted(() => ({ pushToast: vi.fn() }))
vi.mock('../toast', () => ({
  pushToast: toast.pushToast,
  // As the real one: a rejection is a toast and a null, never a throw.
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => {
    try {
      return await action()
    } catch {
      return null
    }
  }),
}))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))

const js8Send = api.js8Send as ReturnType<typeof vi.fn>
const js8SendCommand = api.js8SendCommand as ReturnType<typeof vi.fn>
const js8CallCq = api.js8CallCq as ReturnType<typeof vi.fn>
const js8CqRepeat = api.js8CqRepeat as ReturnType<typeof vi.fn>
const js8WordCheck = api.js8WordCheck as ReturnType<typeof vi.fn>
const js8WordSuggestions = api.js8WordSuggestions as ReturnType<typeof vi.fn>

const snap = {
  mycall: 'KD9TAW',
  mygrid: 'EN52hw',
  radio: { dialMhz: 14.078, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, txAllowed: true, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5 },
} as unknown as AppSnapshot

beforeEach(() => {
  state.current = base()
  for (const f of [js8Send, js8SendCommand, js8CallCq, js8CqRepeat, js8WordCheck, js8WordSuggestions]) f.mockClear()
  patch.written = []
  patch.patchSettings.mockReset()
  patch.patchSettings.mockImplementation(async (edit: (cur: Settings) => Partial<Settings>) => {
    patch.written.push(edit({ js8SavedMessages: ['TNX 73 GL'] } as Settings))
    return {}
  })
  toast.pushToast.mockClear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

async function renderCockpit(compose: Partial<Js8ComposeConfig> = {}, extra: Partial<Parameters<typeof Js8Cockpit>[0]> = {}) {
  const r = render(<Js8Cockpit snap={snap} compose={{ ...JS8_COMPOSE_DEFAULTS, ...compose }} {...extra} />)
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return r
}
const q = <T extends Element>(sel: string) => document.querySelector(sel) as T
const box = () => q<HTMLInputElement>('.js8-compose')
const type = (el: HTMLInputElement, value: string) => fireEvent.change(el, { target: { value } })
const click = async (el: Element) => {
  await act(async () => {
    fireEvent.click(el)
  })
}
const enter = async (repeat = false) => {
  await act(async () => {
    fireEvent.keyDown(box(), { key: 'Enter', repeat })
  })
}
/** An engine answer the test hands back when it chooses. */
function held<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const settle = async (f: () => void) => {
  await act(async () => {
    f()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('Send and Enter: one press, one message', () => {
  it('a double click on Send before the engine answers queues the message once', async () => {
    await renderCockpit()
    const answer = held<Js8State>()
    js8Send.mockImplementationOnce(() => answer.promise)
    type(box(), 'TNX 73')
    const send = q<HTMLButtonElement>('.js8-send')
    await click(send)
    await click(send)
    expect(js8Send).toHaveBeenCalledTimes(1)
    await settle(() => answer.resolve(state.current))
    expect(js8Send).toHaveBeenCalledTimes(1)
  })

  it('Enter and then Send inside the round trip queue it once', async () => {
    await renderCockpit()
    const answer = held<Js8State>()
    js8Send.mockImplementationOnce(() => answer.promise)
    type(box(), 'TNX 73')
    await enter()
    await click(q('.js8-send'))
    await enter()
    expect(js8Send).toHaveBeenCalledTimes(1)
    await settle(() => answer.resolve(state.current))
  })

  it("a held Enter's auto-repeat sends nothing; a fresh press does", async () => {
    await renderCockpit()
    type(box(), 'TNX 73')
    await enter(true)
    await enter(true)
    expect(js8Send, 'a repeat is not a press').not.toHaveBeenCalled()
    await enter()
    expect(js8Send).toHaveBeenCalledTimes(1)
  })

  it('once the engine has answered, the next press sends again', async () => {
    await renderCockpit()
    const answer = held<Js8State>()
    js8Send.mockImplementationOnce(() => answer.promise)
    type(box(), 'TNX 73')
    await click(q('.js8-send'))
    await settle(() => answer.resolve(state.current))
    type(box(), 'TNX 73')
    await click(q('.js8-send'))
    expect(js8Send).toHaveBeenCalledTimes(2)
  })

  it('once the engine has refused, the next press sends again, and the words stay in the box', async () => {
    await renderCockpit()
    const answer = held<Js8State>()
    js8Send.mockImplementationOnce(() => answer.promise)
    type(box(), 'TNX 73')
    await click(q('.js8-send'))
    await click(q('.js8-send'))
    expect(js8Send).toHaveBeenCalledTimes(1)
    await settle(() => answer.reject(new Error('refused')))
    expect(box().value).toBe('TNX 73')
    await click(q('.js8-send'))
    expect(js8Send).toHaveBeenCalledTimes(2)
  })
})

describe('the one-click senders: one press, one message', () => {
  it('a double click on CQ before the engine answers calls CQ once, and again after', async () => {
    await renderCockpit()
    const answer = held<Js8State>()
    js8CallCq.mockImplementationOnce(() => answer.promise)
    const cq = q<HTMLButtonElement>('.js8-cq')
    await click(cq)
    await click(cq)
    expect(js8CallCq).toHaveBeenCalledTimes(1)
    await settle(() => answer.resolve(state.current))
    await click(cq)
    expect(js8CallCq).toHaveBeenCalledTimes(2)
  })

  it("a double click on a station's ask sends it once, and again after", async () => {
    await renderCockpit()
    const answer = held<Js8State>()
    js8SendCommand.mockImplementationOnce(() => answer.promise)
    const ask = q<HTMLButtonElement>('.js8-query:not(.js8-send-grid)')
    expect(ask, 'a heard station shows its asks').not.toBeNull()
    await click(ask)
    await click(ask)
    expect(js8SendCommand).toHaveBeenCalledTimes(1)
    await settle(() => answer.reject(new Error('refused')))
    await click(ask)
    expect(js8SendCommand).toHaveBeenCalledTimes(2)
  })

  it('a double click on REPLY queues the box once', async () => {
    await renderCockpit()
    const answer = held<Js8State>()
    js8Send.mockImplementationOnce(() => answer.promise)
    type(q<HTMLInputElement>('.js8-to'), 'W1AW')
    const reply = q<HTMLButtonElement>('.js8-reply')
    await click(reply)
    await click(reply)
    expect(js8Send).toHaveBeenCalledTimes(1)
    await settle(() => answer.resolve(state.current))
  })
})
