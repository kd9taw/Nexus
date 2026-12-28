// @vitest-environment jsdom
//
// THE CALL SENT IS THE CALL SHOWN, and a contact put back is whole. Each test walks one way a call gets
// into His Call and presses F2 as an operator would; it compares the call His Call showed at the press
// with the call the engine keyed.
//
// The cockpit renders with the REAL log strip. The engine is a stand-in that answers as the real one does
// (`select_peer`, `send_cw`, `cw_decode`, `preview_cw` in src-tauri, `Engine::expand_cw`):
//  - every command waits for the one engine lock, which the radio loop can hold (`busy`), and then runs
//    in the order it came, except where a test lets the send in first (`overtake`);
//  - `!` becomes the station selected at the moment the send runs, nothing earlier;
//  - `select_peer` never fails at the station; from another computer it can be refused (`refuse`).
import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CwCockpit } from './CwCockpit'
import * as api from '../api'
import { EN } from '../i18n'
import type { AppSnapshot, FieldDayStatus } from '../types'
import type { LogQuestion } from '../features/logAnswers'

vi.setConfig({ testTimeout: 30_000 })

const engine = vi.hoisted(() => {
  const e = {
    peer: null as string | null,
    keyed: [] as string[],
    /** A contest is running. */
    contest: false,
    guess: null as string | null,
    chips: [] as string[],
    /** Fake-clock time until which the radio loop holds the engine. */
    busyUntil: 0,
    /** The send gets the lock before a pick that came earlier. */
    overtake: false,
    refuse: null as string | null,
    /** Driving from another computer, the link gone: nothing reaches the station. */
    linkDown: false,
    refused: 0,
    /** The commands that had to wait for the lock. */
    waits: [] as string[],
    /** This screen drives a station from another computer. */
    afar: false,
    /** What the operator was told of a send that failed. */
    told: [] as string[],
    expand: (text: string) =>
      text.split('!').join(e.peer ?? '').split('{MYCALL}').join('KD9TAW').replace(/\s+/g, ' ').trim(),
    lock: async (cmd: string, late = false) => {
      const wait = e.busyUntil - Date.now()
      if (wait <= 0) return
      e.waits.push(cmd)
      await new Promise((r) => setTimeout(r, wait + (late && e.overtake ? 2 : 0)))
    },
  }
  return e
})

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    getSettings: vi.fn(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 }, rigModel: 0 })),
    getCatCwUnprovenRigModels: vi.fn(async () => []),
    cwDecode: vi.fn(async () => {
      await engine.lock('cw_decode')
      return {
        text: '', wpm: 22, sent: [], keyerError: null, state: 'listening', headline: '', prompt: '', recommended: null, rst: null, name: null,
        candidates: [...(engine.guess ? [{ call: engine.guess, best: true }] : []), ...engine.chips.map((call) => ({ call, best: false }))],
        workedCall: engine.peer,
      }
    }),
    selectPeer: vi.fn(async (p: string | null) => {
      if (engine.refuse || engine.linkDown) {
        engine.refused++
        throw engine.refuse ?? 'nexusClient:notLive'
      }
      await engine.lock('select_peer', true)
      engine.peer = p
      return null
    }),
    sendCw: vi.fn(async (text: string) => {
      if (engine.linkDown) throw 'nexusClient:notLive'
      await engine.lock('send_cw')
      engine.keyed.push(engine.expand(text))
      return {}
    }),
    previewCw: vi.fn(async (t: string) => {
      await engine.lock('preview_cw')
      return engine.expand(t)
    }),
    setCwKeyer: vi.fn(async () => null),
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, [])),
    contestPlace: vi.fn(async () => null),
    logQso: vi.fn(async (rec: unknown) => rec),
    lookupPark: vi.fn(async () => null),
    lookupParkLive: vi.fn(async () => null),
    qrzLookup: vi.fn(async () => null),
    resolveEntity: vi.fn(async () => null),
    searchParks: vi.fn(async () => []),
  }
})
vi.mock('../features/durableStore', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  drivesAnotherStation: () => engine.afar,
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>, words: string) =>
    fn().catch((e) => {
      engine.told.push(`${words}: ${e}`)
      return null
    }),
  ),
}))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

const PARTY = {
  running: true, state: 'Idle', event: 'ilqp', qsoCount: 0, sections: 0, points: 0, multCount: 0, log: [], role: 'in_state',
  receives: [{ key: 'RST', kind: 'rst', required: true }, { key: 'QTH', kind: 'oneOf', required: true, domains: ['il_counties'] }],
  composing: [{ key: 'RST', raw: '599' }, { key: 'QTH', raw: 'COOK', domain: 'il_counties' }], sentExchange: 'COOK',
} as unknown as FieldDayStatus
const snap = (tick: number) =>
  ({
    mycall: 'KD9TAW', mygrid: 'EN52', hunt: null, bandChangeTick: tick,
    radio: {
      dialMhz: tick === 2 ? 7.03 : 14.05, band: tick === 2 ? '40m' : '20m', catOk: true, sideband: 'USB', rigMode: 'CW', transmitting: false,
      txEnabled: true, txAllowed: true, cwWpm: 22, cwKeyer: 'cat', filterWidthHz: 500, splitTxMhz: null, smeterDb: null,
    },
  }) as unknown as AppSnapshot

type Work = { call: string; ts: number } | null
/** App's part: the band, and a clicked spot handed over once and taken back when the strip has it. */
let app: { band: (tick: number) => void; spot: (call: string) => void }
function Host() {
  const [tick, setTick] = useState(1)
  const [work, setWork] = useState<Work>(null)
  app = { band: setTick, spot: (call) => setWork({ call, ts: Date.now() }) }
  return (
    <CwCockpit
      snap={snap(tick)} theme="dark" onWorkSpot={() => {}} spots={[]} fieldDay={engine.contest ? PARTY : null}
      pendingWork={work} onConsumeWork={() => setWork(null)}
    />
  )
}

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const settle = () => pass(1200)
const line = () => screen.getByPlaceholderText(EN['logEntry.call.placeholder']) as HTMLInputElement
const hisCall = () => screen.getByRole('textbox', { name: EN['cw.hisCall.label'] }) as HTMLInputElement
const f2Key = () => document.querySelector<HTMLButtonElement>('[data-cw-macro="F2"] .cw-macro')!
const chip = (call: string) => screen.getByRole('button', { name: call })
const set = (box: HTMLInputElement, call: string) => fireEvent.change(box, { target: { value: call } })
const guess = async (call: string | null) => {
  engine.guess = call
  await settle()
}
const clear = () => fireEvent.click(document.querySelector(`.le-qrz[title="${EN['logEntry.clear.title']}"]`)!)
const busyFor = (ms: number) => (engine.busyUntil = Date.now() + ms)

/** F2 pressed (or its key clicked): what His Call showed at the press, and the message keyed since. Exactly
 *  one must have gone out. */
async function press(how: 'key' | 'click' = 'key') {
  const his = hisCall().value
  const n = engine.keyed.length
  if (how === 'key') fireEvent.keyDown(window, { key: 'F2' })
  else fireEvent.click(f2Key())
  await pass(3500)
  const keyed = engine.keyed.slice(n)
  expect(keyed, 'the scene: one message went out').toHaveLength(1)
  return { his, keyed: keyed[0] }
}
type Pressed = Awaited<ReturnType<typeof press>>
const F2 = (call: string) => `${call} DE KD9TAW KD9TAW K`.trim()
/** Judged as the operator would: the call shown is the call keyed. */
const same = (what: string, p: Pressed, call: string) => {
  expect(p.his, `${what}, the scene: the call shown at the press`).toBe(call)
  expect(p.keyed, what).toBe(F2(call))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  localStorage.clear()
  engine.contest = false
  Object.assign(engine, { peer: null, keyed: [], guess: null, chips: [], busyUntil: 0, overtake: false, refuse: null, linkDown: false, refused: 0, waits: [], told: [] })
  engine.afar = false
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

/** On W1OLD, worked and sent to: the station a wrong call would be. */
async function onOldStation() {
  render(<Host />)
  await settle()
  set(line(), 'W1OLD')
  await settle()
  same('(before) W1OLD', await press(), 'W1OLD')
  expect(engine.peer).toBe('W1OLD')
}

/** Every road a call takes to His Call, up to the instant before F2. */
const roads: Record<string, { go: () => Promise<unknown> | void; how?: 'click' }> = {
  'typed in the log line, F2 at once': { go: () => void set(line(), 'K9AA') },
  'typed in the log line, F2 a second later': { go: async () => { set(line(), 'K9AA'); await settle() } },
  'typed in His Call, F2 at once': { go: () => void set(hisCall(), 'K9AA') },
  'typed in His Call, Enter, F2 100 ms later': {
    go: async () => { set(hisCall(), 'K9AA'); fireEvent.keyDown(hisCall(), { key: 'Enter' }); await pass(100) },
  },
  'typed in His Call, the F2 key clicked with the mouse': {
    go: async () => { hisCall().focus(); set(hisCall(), 'K9AA'); fireEvent.blur(hisCall()); await pass(90) },
    how: 'click',
  },
  'cleared, the decoder’s guess, F2': { go: async () => { clear(); await guess('K9AA') } },
  'a decoded chip clicked, F2 100 ms later': { go: async () => { fireEvent.click(chip('K9AA')); await pass(100) } },
  'a spot clicked, F2 at once': { go: () => act(() => app.spot('K9AA')) },
  'a spot clicked, F2 300 ms later': { go: async () => { act(() => app.spot('K9AA')); await pass(300) } },
}

for (const [engineIs, before] of [
  ['the engine free', () => {}],
  ['the engine held, commands in the order they came', () => void busyFor(600)],
  ['the engine held, the send let in first', () => { busyFor(600); engine.overtake = true }],
] as const)
  describe(`the call shown is the call F2 keys: ${engineIs}`, () => {
    for (const [name, road] of Object.entries(roads))
      it(name, async () => {
        engine.chips = ['K9AA']
        await onOldStation()
        // Roads that let a second pass first are over before the hold: there it begins at the press.
        const late = /guess|a second later/.test(name)
        if (!late) before()
        await road.go()
        if (late) before()
        const p = await press(road.how)
        if (engineIs !== 'the engine free')
          expect(engine.waits, 'the scene: the pick had to wait for the engine').toContain('select_peer')
        same(`${engineIs}: ${name}`, p, 'K9AA')
        // …and the next F2, everything settled.
        await settle()
        same(`${engineIs}: ${name}, F2 again`, await press(), 'K9AA')
      })
  })

describe('orders around a message', () => {
  it('the call changed while a message is still keying: the next F2 has the new call', async () => {
    await onOldStation()
    set(line(), 'K9AA')
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(20)
    set(line(), 'W2BBB')
    same('changed while keying', await press(), 'W2BBB')
    expect(engine.keyed.slice(-2)).toEqual([F2('K9AA'), F2('W2BBB')])
  })
  it('logged, then the next station typed', async () => {
    await onOldStation()
    fireEvent.click(screen.getByRole('button', { name: 'Log' }))
    await settle()
    expect(api.logQso, 'the scene: it was logged').toHaveBeenCalled()
    expect(hisCall().value).toBe('')
    set(line(), 'K9AA')
    same('after Log', await press(), 'K9AA')
  })
  for (const wait of [1000, 300, 150, 60])
    it(`F2, Clear ${wait} ms later, F2 at once: nothing is shown, so no call is keyed`, async () => {
      render(<Host />)
      await settle()
      set(line(), 'K9AA')
      fireEvent.keyDown(window, { key: 'F2' })
      await pass(wait)
      expect(engine.keyed, 'the scene: the first F2 went out').toEqual([F2('K9AA')])
      clear()
      same(`Clear after ${wait} ms`, await press(), '')
    })
  it('Clear and F2 at once, the station long worked', async () => {
    await onOldStation()
    clear()
    same('Clear and F2 at once', await press(), '')
  })
  it('F2 then F3 60 ms later, the engine held 300 ms: both have the call shown, in order', async () => {
    await onOldStation()
    set(line(), 'K9AA')
    busyFor(300)
    const n = engine.keyed.length
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(60)
    fireEvent.keyDown(window, { key: 'F3' })
    await pass(3500)
    const keyed = engine.keyed.slice(n)
    expect(keyed).toHaveLength(2)
    expect(keyed.map((k) => k.split(' ')[0])).toEqual(['K9AA', 'K9AA'])
    expect(keyed[0]).toBe(F2('K9AA'))
  })
})

describe('another window (or the map) picks a station', () => {
  it('a second after F2: both boxes follow, F2 keys it', async () => {
    await onOldStation()
    engine.peer = 'G4ZZZ'
    await settle()
    same('other window', await press(), 'G4ZZZ')
  })
  it('it picks the station worked before, inside the poll after F2', async () => {
    await onOldStation()
    set(line(), 'K9AA')
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(10)
    expect(engine.keyed[engine.keyed.length - 1], 'the scene: F2 went out').toBe(F2('K9AA'))
    engine.peer = 'W1OLD'
    await settle()
    const p = await press()
    expect(p.keyed).toBe(F2(p.his))
  })
})
describe('driving the station from another computer: the pick is refused, the send is taken', () => {
  it('F2 does not key the station before', async () => {
    await onOldStation()
    set(line(), 'K9AA')
    engine.refuse = 'nexusClient:busy'
    const n = engine.keyed.length
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(3500)
    expect(engine.refused, 'the scene: the engine refused the pick').toBeGreaterThan(0)
    const first = engine.keyed.slice(n)
    engine.refuse = null
    await settle()
    const shown = hisCall().value
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(3500)
    expect(first.filter((k) => k.startsWith('W1OLD'))).toEqual([])
    expect(engine.keyed[engine.keyed.length - 1]).toBe(F2(shown))
  })
})

describe('driving the station from another computer: the link is gone at the press and comes back', () => {
  it('nothing goes out; F2 again has the call shown', async () => {
    await onOldStation()
    set(line(), 'K9AA')
    engine.linkDown = true
    const n = engine.keyed.length
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(3500)
    expect([engine.refused, engine.keyed.length], 'the scene: the pick failed and nothing was sent').toEqual([1, n])
    engine.linkDown = false
    await settle()
    same('link back, F2 again', await press(), 'K9AA')
  })
})

describe('a send that waits for the engine to take the call', () => {
  /** F2 on a call just typed, while the engine is held. */
  const waiting = async () => {
    await onOldStation()
    set(line(), 'K9AA')
    busyFor(600)
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(100)
    expect(engine.waits, 'the scene: the pick waits for the engine').toContain('select_peer')
    return engine.keyed.length
  }
  const stops: Record<string, () => void> = {
    Esc: () => void fireEvent.keyDown(window, { key: 'Escape' }),
    'Stop TX': () => void fireEvent.click(screen.getByRole('button', { name: /stop tx/i })),
    'Esc with a key’s editor open': () => {
      fireEvent.keyDown(window, { key: 'F3', ctrlKey: true, shiftKey: true })
      expect(document.querySelector('.rtty-macro-editor'), 'the scene: the editor is open').not.toBeNull()
      fireEvent.keyDown(window, { key: 'Escape' })
    },
    'TX Off, on a computer driving the station': () => void fireEvent.click(screen.getByRole('button', { name: /^tx on/i })),
  }
  for (const [name, stop] of Object.entries(stops))
    it(`${name} goes at once and ends it: the message never keys, and the next F2 does`, async () => {
      engine.afar = name.startsWith('TX Off')
      const n = await waiting()
      stop()
      const asked = vi.mocked(name.startsWith('TX Off') ? api.setTxEnabled : api.stopCw)
      expect(asked, 'the stop waits for nothing').toHaveBeenCalledTimes(1)
      await pass(3500)
      expect(engine.keyed.slice(n)).toEqual([])
      same('after the stop', await press(), 'K9AA')
    })
  it('back to the station before, its spot clicked before the cockpit has heard of the new one: F2 waits for the pick', async () => {
    await onOldStation()
    await settle()
    set(line(), 'K9AA')
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(10)
    expect(engine.keyed[engine.keyed.length - 1], 'the scene: K9AA went out').toBe(F2('K9AA'))
    busyFor(600)
    engine.overtake = true
    act(() => app.spot('W1OLD'))
    await pass(20)
    same('back to W1OLD', await press(), 'W1OLD')
  })
  it('a call the engine did not take: nothing goes out, and the operator is told', async () => {
    await onOldStation()
    engine.chips = ['K9AA']
    await settle()
    engine.refuse = 'nexusClient:busy'
    fireEvent.click(chip('K9AA'))
    await settle()
    const n = engine.keyed.length
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(3500)
    expect(hisCall().value).toBe('K9AA')
    expect(engine.keyed.slice(n)).toEqual([])
    expect(engine.told).toEqual([`${EN['cw.send.failed']}: nexusClient:busy`])
  })
  it('sent to the station already handed over, nothing is asked and nothing waits: 200 sends', async () => {
    await onOldStation()
    await settle()
    vi.mocked(api.selectPeer).mockClear()
    for (let i = 0; i < 200; i++) {
      const n = engine.keyed.length
      fireEvent.keyDown(window, { key: 'F2' })
      await act(async () => void (await Promise.resolve()))
      expect(engine.keyed.slice(n), `send ${i + 1}, with no time passed`).toEqual([F2('W1OLD')])
    }
    expect(api.selectPeer).not.toHaveBeenCalled()
  })
})

describe('Restore after a band change', () => {
  const contestLine = () => document.querySelector<HTMLInputElement>('.le-fd-input-call')!
  const nameBox = () => screen.getByPlaceholderText(EN['logEntry.name.placeholder']) as HTMLInputElement
  /** K9AA half worked on 20 m, then the band changed to 40 m: the line is set aside, Restore offered. */
  let firstTyped = 0
  const setAside = async () => {
    vi.mocked(api.logQso).mockClear()
    render(<Host />)
    await settle()
    firstTyped = Math.floor(Date.now() / 1000)
    set(line(), 'K9AA')
    set(nameBox(), 'ANN')
    await settle()
    same('(before) K9AA', await press(), 'K9AA')
    act(() => app.band(2))
    await settle()
    expect(line().value, 'the scene: the line was set aside').toBe('')
    expect(restore()).not.toBeNull()
  }
  const restore = () => screen.queryByRole('button', { name: EN['logEntry.bandCleared.restore'] })
  const logIt = async () => {
    const n = vi.mocked(api.logQso).mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Log' }))
    await settle()
    return vi.mocked(api.logQso).mock.calls.slice(n).map((c) => c[0] as unknown as Record<string, unknown>)
  }
  it('typed again after a Restore over another call: the contact logs whole', async () => {
    await setAside()
    set(line(), 'W2BBB')
    await settle()
    fireEvent.click(restore()!)
    await settle()
    set(line(), 'K9AA')
    await settle()
    expect(await logIt()).toMatchObject([{ call: 'K9AA', band: '20m', name: 'ANN', whenUnix: firstTyped }])
  })
  it('and the decoder’s next guess, or a second band change and Restore, does not lose it', async () => {
    await setAside()
    await guess('W2BBB')
    fireEvent.click(restore()!)
    await settle()
    await guess('N3CCC')
    expect([line().value, hisCall().value], 'the next guess stays out').toEqual(['K9AA', 'K9AA'])
    act(() => app.band(3))
    await settle()
    expect(line().value, 'the scene: set aside again').toBe('')
    set(line(), 'W2BBB')
    await settle()
    fireEvent.click(restore()!)
    await settle()
    expect([line().value, hisCall().value, nameBox().value]).toEqual(['K9AA', 'K9AA', 'ANN'])
    expect(await logIt()).toMatchObject([{ call: 'K9AA', band: '20m', name: 'ANN', whenUnix: firstTyped }])
  })
  it('a line set aside with a name and no call: back, and the call stays the decoder’s to fill', async () => {
    render(<Host />)
    await settle()
    set(nameBox(), 'ANN')
    await settle()
    act(() => app.band(2))
    await settle()
    fireEvent.click(restore()!)
    await settle()
    expect([line().value, nameBox().value]).toEqual(['', 'ANN'])
    await guess('W2BBB')
    expect([line().value, hisCall().value]).toEqual(['W2BBB', 'W2BBB'])
  })
  it('on a contest strip, back on the band the line was made on', async () => {
    engine.contest = true
    render(<Host />)
    await settle()
    set(contestLine(), 'K9AA')
    await settle()
    act(() => app.band(2))
    await settle()
    act(() => app.band(3))
    await settle()
    expect(contestLine().value, 'the scene: set aside').toBe('')
    set(contestLine(), 'W2BBB')
    await settle()
    fireEvent.click(restore()!)
    await settle()
    expect([contestLine().value, hisCall().value, restore()]).toEqual(['K9AA', 'K9AA', null])
  })
  const over: Record<string, () => Promise<unknown> | void> = {
    'an empty line': () => {},
    'the decoder’s guess': () => guess('W2BBB'),
    'a call typed on the new band': async () => { set(line(), 'W2BBB'); await settle() },
    'a chip picked': async () => { engine.chips = ['W2BBB']; await settle(); fireEvent.click(chip('W2BBB')); await settle() },
    'a spot picked': async () => { act(() => app.spot('W2BBB')); await settle() },
    'a station called with F2': async () => { set(line(), 'W2BBB'); await settle(); await press() },
    'a station worked and logged': async () => {
      set(line(), 'W2BBB'); await settle(); await press()
      fireEvent.click(screen.getByRole('button', { name: 'Log' })); await settle()
      expect(vi.mocked(api.logQso).mock.calls.length).toBe(1)
    },
  }
  for (const [name, on] of Object.entries(over))
    it(`over ${name}: the first contact is back whole, and logs`, async () => {
      await setAside()
      await on()
      const under = line().value
      fireEvent.click(restore()!)
      await settle()
      if (name !== 'an empty line' && !name.includes('logged')) expect(under, 'the scene: another call stood there').toBe('W2BBB')
      expect([line().value, hisCall().value, nameBox().value]).toEqual(['K9AA', 'K9AA', 'ANN'])
      expect((await press()).keyed).toBe(F2('K9AA'))
      expect(await logIt()).toMatchObject([{ call: 'K9AA', band: '20m', name: 'ANN', whenUnix: firstTyped }])
    })
})
