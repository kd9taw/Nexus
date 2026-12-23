// @vitest-environment jsdom
//
// START ON A DECODER'S CALL IS THE OPERATOR TYPING IT (#737). On CW the decoder's best guess fills the
// log line and His Call, and changes both as it reads on. Pressing Start makes that contact the
// operator's: from there the line, His Call and the call the F-keys send are the one started, whatever
// the decoder guesses next, until the contact is logged or cleared, another call is typed, or the band
// changes, each of which frees them exactly as after a typed call.
//
// The cockpit renders with the REAL log strip. The engine is a stand-in as in CwCockpit.stripcall.test:
// it holds the peer `selectPeer` sets, and `sendCw` records the text with `!` expanded to that peer.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CwCockpit } from './CwCockpit'
import * as api from '../api'
import { readLogDraft } from '../features/logDraft'
import { EN } from '../i18n'
import type { AppSnapshot } from '../types'
import type { LogQuestion } from '../features/logAnswers'

vi.setConfig({ testTimeout: 15_000 })

const engine = vi.hoisted(() => ({ peer: null as string | null, keyed: [] as string[], guess: null as string | null, chips: [] as string[] }))

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    getSettings: vi.fn(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 }, rigModel: 0 })),
    getCatCwUnprovenRigModels: vi.fn(async () => []),
    cwDecode: vi.fn(async () => ({
      text: '', wpm: 22, sent: [], keyerError: null, state: 'listening', headline: '', prompt: '', recommended: null, rst: null, name: null,
      candidates: [...(engine.guess ? [{ call: engine.guess, best: true }] : []), ...engine.chips.map((call) => ({ call, best: false }))],
      workedCall: engine.peer,
    })),
    selectPeer: vi.fn(async (p: string | null) => {
      engine.peer = p
      return null
    }),
    sendCw: vi.fn(async (text: string) => {
      engine.keyed.push(text.split('!').join(engine.peer ?? '').split('{MYCALL}').join('KD9TAW').trim())
      return {}
    }),
    previewCw: vi.fn(async (t: string) => t),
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
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()) }))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

const snap = (tick = 1) =>
  ({
    mycall: 'KD9TAW', mygrid: 'EN52', hunt: null, bandChangeTick: tick,
    radio: {
      dialMhz: tick === 1 ? 14.05 : 7.03, band: tick === 1 ? '20m' : '40m', catOk: true, sideband: 'USB', rigMode: 'CW', transmitting: false,
      txEnabled: true, txAllowed: true, cwWpm: 22, cwKeyer: 'cat', filterWidthHz: 500, splitTxMhz: null, smeterDb: null,
    },
  }) as unknown as AppSnapshot
const cockpit = (tick = 1, pendingWork: { call: string; ts: number } | null = null) => (
  <CwCockpit snap={snap(tick)} theme="dark" onWorkSpot={() => {}} spots={[]} fieldDay={null} pendingWork={pendingWork} />
)
/** `ms` pass: the decode poll (200 ms), and with the default the settle of a call typed in His Call (500 ms). */
const pass = (ms = 900) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const line = () => screen.getByPlaceholderText(EN['logEntry.call.placeholder']) as HTMLInputElement
const hisCall = () => screen.getByRole('textbox', { name: EN['cw.hisCall.label'] }) as HTMLInputElement
const start = () => document.querySelector<HTMLButtonElement>('.le-start')!
const type = async (box: HTMLInputElement, call: string) => {
  fireEvent.change(box, { target: { value: call } })
  await pass(50)
}
const pressStart = async () => {
  fireEvent.click(start())
  await pass(50)
}
const guess = async (call: string | null) => {
  engine.guess = call
  await pass()
}
/** What F2 keys now. */
const f2 = async () => {
  const n = engine.keyed.length
  fireEvent.keyDown(window, { key: 'F2' })
  await pass(50)
  return engine.keyed.slice(n).join(' + ')
}
const F2 = (call: string) => `${call} DE KD9TAW KD9TAW K`
const both = () => [line().value, hisCall().value]

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(engine, { peer: null, keyed: [], guess: null, chips: [] })
  vi.mocked(api.selectPeer).mockClear()
  vi.mocked(api.sendCw).mockClear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** The decoder reads K9AA and the operator presses Start on it. */
async function startedOnGuess() {
  const view = render(cockpit())
  await guess('K9AA')
  expect(both()).toEqual(['K9AA', 'K9AA'])
  await pressStart()
  return view
}

describe('Start on the decoder’s guess: the decoder no longer changes the contact', () => {
  for (const [what, next] of [['grows', 'K9AAA'], ['is another station', 'W2BBB'], ['goes', null], ['stays', 'K9AA']] as const)
    it(`the next guess ${what}: the line, His Call and F2 keep the call started`, async () => {
      await startedOnGuess()
      const kept = readLogDraft('cw')?.startedUnix
      expect(kept).toBeTypeOf('number')
      await guess(next)
      expect(both()).toEqual(['K9AA', 'K9AA'])
      expect(start().hasAttribute('data-started')).toBe(true)
      expect(readLogDraft('cw')?.startedUnix, 'the contact kept for the folded key, the dot and the way back').toBe(kept)
      expect(await f2()).toBe(F2('K9AA'))
      await guess('N3CCC')
      expect(both(), 'after it is sent').toEqual(['K9AA', 'K9AA'])
      expect(await f2()).toBe(F2('K9AA'))
    })

  it('before Start the guess is the decoder’s to change, and F2 keys the newest', async () => {
    render(cockpit())
    await guess('K9AA')
    await guess('K9AAA')
    expect(both()).toEqual(['K9AAA', 'K9AAA'])
    expect(await f2()).toBe(F2('K9AAA'))
  })

  it('Start keys nothing and tells the engine nothing: the call goes to it at the next send, as a typed one does', async () => {
    await startedOnGuess()
    await pass()
    expect(api.selectPeer).not.toHaveBeenCalled()
    expect(api.sendCw).not.toHaveBeenCalled()
  })

  it('back from another screen the line, His Call and F2 are the call started', async () => {
    const view = await startedOnGuess()
    view.unmount()
    engine.guess = 'W2BBB'
    render(cockpit())
    await pass()
    expect(both()).toEqual(['K9AA', 'K9AA'])
    expect(await f2()).toBe(F2('K9AA'))
  })

  it('a call being typed in His Call is not undone by a Start on the guess still in the line', async () => {
    render(cockpit())
    await guess('K9AA')
    await type(hisCall(), 'N0CALL')
    expect(line().value, 'the line follows half a second after the typing').toBe('K9AA')
    await pressStart()
    expect(hisCall().value).toBe('N0CALL')
    await pass()
    expect(both()).toEqual(['N0CALL', 'N0CALL'])
    expect(await f2()).toBe(F2('N0CALL'))
  })
})

describe('what frees a call started is what frees a call typed, with the same result', () => {
  /** The contact made the operator's by either road, the decoder then on another station. */
  const roads = {
    typed: async () => {
      const view = render(cockpit())
      await guess('K9A')
      await type(line(), 'K9AA')
      return view
    },
    started: startedOnGuess,
  }
  type View = Awaited<ReturnType<typeof startedOnGuess>>
  const events: Record<string, (v: View) => Promise<unknown> | void> = {
    Log: () => void fireEvent.click(screen.getByRole('button', { name: 'Log' })),
    Clear: () => void fireEvent.click(document.querySelector(`.le-qrz[title="${EN['logEntry.clear.title']}"]`)!),
    'a new call typed in the line': () => type(line(), 'N0CALL'),
    'a new call typed in His Call': () => type(hisCall(), 'N0CALL'),
    'a band change': (v) => v.rerender(cockpit(2)),
    'a decoded call picked': () => void fireEvent.click(screen.getByRole('button', { name: 'W3DDD' })),
    'a spot worked': (v) => v.rerender(cockpit(1, { call: 'K9SPT', ts: 1 })),
  }
  const want: Record<string, string> = {
    Log: '', Clear: '', 'a band change': '',
    'a new call typed in the line': 'N0CALL', 'a new call typed in His Call': 'N0CALL', 'a decoded call picked': 'W3DDD', 'a spot worked': 'K9SPT',
  }
  for (const [name, event] of Object.entries(events))
    for (const sent of [false, true])
      it(`${name}${sent ? ', after F2' : ''}`, async () => {
        const seen: Record<string, unknown[]> = {}
        for (const [road, enter] of Object.entries(roads)) {
          Object.assign(engine, { peer: null, keyed: [], guess: null, chips: ['W3DDD'] })
          const view = await enter()
          await guess('W2BBB')
          expect(both(), road).toEqual(['K9AA', 'K9AA'])
          if (sent) await f2()
          await event(view)
          await pass()
          seen[road] = [both(), await f2()]
          expect(both(), `${road}: the call after it`).toEqual([want[name], want[name]])
          await guess('N3CCC')
          seen[road].push(both(), await f2(), engine.peer)
          cleanup()
          localStorage.clear()
          ;(await import('../features/logDraft')).__resetLogDraftsForTests()
        }
        expect(seen.started).toEqual(seen.typed)
      })
})

describe('Start while a message is on its way out', () => {
  it('that message keeps the call it had; the next F2 sends the call started', async () => {
    render(cockpit())
    await guess('K9AA')
    // The engine is busy: F2's call has not reached it when the operator presses Start.
    let release = () => {}
    vi.mocked(api.selectPeer).mockImplementationOnce((p) => new Promise((done) => (release = () => ((engine.peer = p), done(null as never)))))
    fireEvent.keyDown(window, { key: 'F2' })
    await pass(50)
    await pressStart()
    engine.guess = 'W2BBB'
    await pass()
    expect(engine.keyed, 'nothing has gone out yet').toEqual([])
    release()
    await pass()
    expect(engine.keyed).toEqual([F2('K9AA')])
    expect(both()).toEqual(['K9AA', 'K9AA'])
    expect(await f2()).toBe(F2('K9AA'))
  })

  it('a message already handed over is not sent again, stopped or changed', async () => {
    render(cockpit())
    await guess('K9AA')
    expect(await f2()).toBe(F2('K9AA'))
    const stops = [api.stopCw, api.haltTx].map((f) => vi.mocked(f).mock.calls.length)
    await pressStart()
    await guess('K9AAA')
    expect(engine.keyed).toEqual([F2('K9AA')])
    expect([api.stopCw, api.haltTx].map((f) => vi.mocked(f).mock.calls.length)).toEqual(stops)
    expect(await f2()).toBe(F2('K9AA'))
  })
})
