// @vitest-environment jsdom
// ⛔ #637: how long a file or a voice goes on sounding once it may not. The real polls, holds and
// clips, with WebAudio replaced by a stand-in that keeps the time: a source sounds from its start
// to its stop time or its end, and like the real one ends by itself, on the sound engine's clock,
// whatever the window's timers do. (Measured in Chrome, visible and hidden: a stop time moved on
// again and again and then left alone ends the sound 401 ms after the last move of 400 ms.)
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetAlertClipsForTest, testOwnSound, useAlertClips } from './alertClips'
import * as alerts from './alerts'
import { subscribeSnapshot } from './api'
import { Announcer } from './components/Announcer'
import { Toasts } from './components/Toasts'
import { dismissToast, setPopupNotifications, subscribeToasts, type Toast } from './toast'
import { isOnAir, type Settings } from './types'

/** The clock of the sound engine: the window's, less the time it stood still (a sleeping computer). */
let slept = 0
let asleepSince: number | null = null
const engineMs = () => (asleepSince ?? performance.now()) - slept

interface Source {
  /** Seconds of a clip; `null` for a note of the standard tone. */
  clip: number | null
  from: number
  until: number
  ended: () => void
}
let sources: Source[] = []
class Clock {
  state = 'running'
  destination = {}
  get currentTime() {
    return engineMs() / 1000
  }
  resume() {
    return Promise.resolve()
  }
  createBuffer(_c: number, n: number, rate: number) {
    const data = new Float32Array(n)
    return { seconds: n / rate, getChannelData: () => data }
  }
  private source(isClip: boolean) {
    const node = {
      buffer: null as null | { seconds: number },
      onended: null as null | (() => void),
      type: '',
      frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
      start() {
        mine.clip = isClip ? node.buffer!.seconds : null
        mine.from = engineMs()
        mine.until = mine.from + (mine.clip ?? Infinity) * 1000
        sources.push(mine)
      },
      stop(at?: number) {
        if (mine.until <= engineMs()) return
        const plays = mine.from + (mine.clip ?? Infinity) * 1000
        mine.until = Math.min(plays, Math.max(engineMs(), at === undefined ? 0 : at * 1000))
      },
    }
    const mine: Source = { clip: null, from: 0, until: 0, ended: () => node.onended?.() }
    return node
  }
  createOscillator() {
    return this.source(false)
  }
  createBufferSource() {
    return this.source(true)
  }
  createGain() {
    return { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }
  }
}
const clips = () => sources.filter((s) => s.clip !== null)
/** How long, in all, anything sounds after `t` of the engine's clock. */
const soundsAfter = (t: number) => Math.round(Math.max(0, ...sources.map((s) => s.until - Math.max(s.from, t))))

/** Let `ms` go by, telling each source's end when it comes. */
async function pass(ms: number) {
  for (let i = 0; i < ms; i += 10) {
    await vi.advanceTimersByTimeAsync(10)
    for (const s of [...sources]) {
      if (s.until <= engineMs()) {
        const { ended } = s
        s.ended = () => {}
        ended()
      }
    }
  }
}

const RX = { transmitting: false, txBusyReason: null as string | null, rigKeyed: false }
let radio = { ...RX }
let output: () => Promise<string | null>
/** How long the snapshot takes to answer; what it says is the radio as it is then. */
let snapshotMs = 0
/** How long an answer already given is on its way: it says how things were when it was asked. */
let onItsWay = 0
let driven: object | null | Error = null
let asked: string[] = []
let speech: (words: string) => Promise<alerts.SoundClip>
let files: (path: string) => Promise<alerts.SoundClip>
const seconds = (n: number): alerts.SoundClip => ({ rate: 8000, samples: new Array(8000 * n).fill(9000) })
const later = <T,>(ms: number, value: () => T) => new Promise<T>((r) => setTimeout(() => r(value()), ms))
const bridge = (cmd: string, args?: { words?: string; file?: string }) => {
  asked.push(cmd)
  if (cmd === 'client_status') return driven instanceof Error ? Promise.reject(driven) : Promise.resolve(driven)
  if (cmd === 'alert_sound_samples') return files(args!.file!)
  if (cmd === 'alert_speech_samples') return speech(args!.words!)
  if (onItsWay && cmd === 'ui_sounds_refused') return output().then((why) => later(onItsWay, () => why))
  if (onItsWay && cmd === 'get_snapshot') return Promise.resolve({ radio }).then((was) => later(onItsWay, () => was))
  if (cmd === 'ui_sounds_refused') return output()
  if (cmd === 'get_snapshot') return snapshotMs ? later(snapshotMs, () => ({ radio })) : Promise.resolve({ radio })
  return Promise.reject(new Error(cmd))
}

let toasts: Toast[] = []
let off: Array<() => void> = []
beforeEach(() => {
  vi.useFakeTimers()
  slept = 0
  asleepSince = null
  ;(window as unknown as { AudioContext: unknown }).AudioContext = Clock
  ;(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: bridge }
  sources = []
  asked = []
  radio = { ...RX }
  snapshotMs = 0
  onItsWay = 0
  driven = null
  alerts.__resetAlertsForTest()
  output = () => Promise.resolve(null)
  speech = () => Promise.resolve(seconds(10))
  files = () => Promise.resolve(seconds(10))
  __resetAlertClipsForTest()
  off = [subscribeToasts((all) => (toasts = all))]
})
afterEach(() => {
  cleanup()
  alerts.setSoundsOnAir(true)
  alerts.setSoundsOnAir(false)
  for (const x of [...toasts]) dismissToast(x.id)
  for (const stop of off) stop()
  alerts.setAlertSounds(null)
  alerts.setOwnClips({ files: {}, words: {} })
  vi.advanceTimersByTime(200) // what announce.ts has not said yet
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  vi.useRealTimers()
})

async function use(doc: Record<string, unknown>, onSnapshot: Parameters<typeof subscribeSnapshot>[0] = () => {}) {
  const settings = doc as unknown as Settings
  alerts.setAlertSounds(settings)
  renderHook(() => useAlertClips(settings))
  off.push(subscribeSnapshot(onSnapshot))
  await pass(5050) // just after an output check
}
const alert = (kind: alerts.NeededAlert['kind'] = 'myCall') =>
  alerts.showNeededAlert({ kind, call: 'JA1ABC', entity: null, grid: null, tier: null, watch: null, work: null })
const CHOICES = [
  ['a file', { soundTones: { myCall: 'file' }, soundFiles: { myCall: '/s/a.wav' } }],
  ['a voice', { soundTones: { myCall: 'voice' } }],
] as const

/** The windows' timers stand still, as in a hidden or frozen window; the clocks go on. */
function freezeTimers() {
  const at = performance.now()
  let on = 0
  vi.useRealTimers()
  vi.spyOn(performance, 'now').mockImplementation(() => at + on)
  return (ms: number) => (on += ms)
}

describe('⛔ a file or a voice ends within 400 ms of the last good answer', () => {
  const HAPPENS: Array<[string, () => void]> = [
    ['the default output becomes a radio\'s', () => (output = () => Promise.resolve('txDevice'))],
    ['the output check hangs, whatever the output then is', () => (output = () => new Promise(() => {}))],
    ['the output check fails', () => (output = () => Promise.reject(new Error('gone')))],
    ['key-down', () => (radio = { ...RX, transmitting: true })],
    ['key-down by a voice, CW or tune over', () => (radio = { ...RX, txBusyReason: 'voice' })],
    ['the radio\'s own key, from when the snapshot says so', () => (radio = { ...RX, rigKeyed: true })],
    ['key-down with the snapshot held 2.5 s behind a slow CAT', () => ((snapshotMs = 2500), (radio = { ...RX, transmitting: true }))],
    ['key-down with a snapshot that never answers', () => ((snapshotMs = 1e9), (radio = { ...RX, transmitting: true }))],
  ]
  for (const [choice, doc] of CHOICES) {
    for (const [what, happens] of HAPPENS) {
      it(`${choice}: ${what}`, async () => {
        await use(doc)
        // At every point of the 200 ms between two looks, so that the worst one is among them.
        for (let at = 1000; at < 1200; at += 20) {
          sources = []
          alert()
          await pass(at)
          expect(soundsAfter(engineMs() - 10), 'control: it sounds').toBeGreaterThan(0)
          const then = engineMs()
          happens()
          await pass(12_000)
          expect(clips().length).toBe(1)
          expect(soundsAfter(then)).toBeLessThanOrEqual(alerts.CLEAR_FOR_MS)
          radio = { ...RX }
          snapshotMs = 0
          output = () => Promise.resolve(null)
          cleanup()
          for (const stop of off.splice(1)) stop()
          await use(doc)
        }
      })
    }

    for (const [what, happens] of [
      ['the output', () => (output = () => new Promise(() => {}))],
      ['the snapshot', () => (snapshotMs = 1e9)],
    ] as const) {
      it(`${choice}: ${what}'s last good answer was 150 ms on its way, and counts from when it was asked for`, async () => {
        await use(doc)
        onItsWay = 150
        alert()
        await pass(1000)
        expect(soundsAfter(engineMs() - 10), 'control: it sounds').toBeGreaterThan(0)
        // Just after a question was asked, and answered good, it changes; nothing more is answered.
        const cmd = what === 'the output' ? 'ui_sounds_refused' : 'get_snapshot'
        asked = []
        while (!asked.includes(cmd)) await pass(10)
        const then = engineMs()
        happens()
        await pass(150)
        onItsWay = 0
        await pass(12_000)
        expect(soundsAfter(then)).toBeLessThanOrEqual(alerts.CLEAR_FOR_MS)
      })
    }

    it(`${choice}: the window's timers stop, hidden or frozen`, async () => {
      await use(doc)
      alert()
      await pass(1000)
      const then = engineMs()
      radio = { ...RX, transmitting: true }
      const goOn = freezeTimers()
      goOn(12_000)
      expect(soundsAfter(then), 'it carries its own end').toBeLessThanOrEqual(alerts.CLEAR_FOR_MS)
      expect(soundsAfter(then), 'control: it was sounding').toBeGreaterThan(0)
      vi.restoreAllMocks()
      vi.useFakeTimers()
    })

    it(`${choice}: the computer sleeps in the middle, and the radio is on the air when it wakes`, async () => {
      await use(doc)
      alert()
      await pass(1000)
      const then = engineMs()
      radio = { ...RX, transmitting: true }
      // Nothing answers while it sleeps, nor for a while after it wakes.
      snapshotMs = 1e9
      output = () => new Promise(() => {})
      asleepSince = performance.now()
      await vi.advanceTimersByTimeAsync(5000)
      slept = performance.now() - asleepSince
      asleepSince = null
      await pass(12_000)
      expect(soundsAfter(then)).toBeLessThanOrEqual(alerts.CLEAR_FOR_MS)
      expect(soundsAfter(then), 'control: the rest of it came after it woke').toBeGreaterThan(0)
    })

    it(`${choice}: with every answer good it plays to its end, both questions asked at most ten times a second`, async () => {
      await use(doc)
      alert()
      asked = []
      await pass(10_050)
      expect(clips().map((s) => Math.round(s.until - s.from))).toEqual([10_000])
      const times = (cmd: string) => asked.filter((x) => x === cmd).length
      expect(times('ui_sounds_refused')).toBeGreaterThan(40)
      expect(times('ui_sounds_refused')).toBeLessThanOrEqual(60)
      expect(times('get_snapshot')).toBeLessThanOrEqual(100)
      asked = []
      await pass(10_000)
      expect(times('ui_sounds_refused'), 'and no more than before once it is over').toBeLessThanOrEqual(2)
      expect(times('get_snapshot')).toBeLessThanOrEqual(34)
    })

    // The radio is asked for its own key once a second (the radio loop's RIG_PTT_POLL_MS), so the
    // snapshot says it up to a second late: what the guide gives as about 1.4 seconds.
    it(`${choice}: keyed at the radio itself it goes on for at most a second more, and to its end where the radio does not tell`, async () => {
      let worst = 0
      for (let since = 0; since < 1000; since += 90) {
        await use(doc)
        sources = []
        alert()
        await pass(1000)
        const then = engineMs()
        setTimeout(() => (radio = { ...RX, rigKeyed: true }), 1000 - since)
        await pass(3000)
        worst = Math.max(worst, soundsAfter(then))
        radio = { ...RX }
        cleanup()
        for (const stop of off.splice(1)) stop()
      }
      expect(worst).toBeLessThanOrEqual(1000 + alerts.CLEAR_FOR_MS)
      expect(worst, 'and not within the 400 ms of a key Nexus makes').toBeGreaterThan(alerts.CLEAR_FOR_MS)
      await use(doc)
      sources = []
      alert()
      await pass(12_000) // the radio is keyed all along, and nothing says so
      expect(clips().map((s) => Math.round(s.until - s.from))).toEqual([10_000])
    })

    it(`${choice}: with no answer about the output to start on, the standard tone plays in its place, and the clip never`, async () => {
      await use(doc)
      output = () => new Promise(() => {})
      alert()
      await pass(12_000)
      expect(clips()).toEqual([])
      expect(sources.map((s) => Math.round(s.until - s.from))).toEqual([240])
    })

    it(`${choice}: with no answer whether the radio is on the air, nothing plays in its place either`, async () => {
      await use(doc)
      snapshotMs = 1e9
      alert()
      await pass(12_000)
      expect(sources).toEqual([])
    })

    it(`${choice}: nothing starts after a key-down that a slow answer hides, as no plain beep does`, async () => {
      const begun: Record<string, number> = {}
      for (const [what, sound] of [['chosen', doc], ['plain beep', {}]] as const) {
        begun[what] = 0
        for (let after = 10; after <= 600; after += 10) {
          await use(sound)
          sources = []
          snapshotMs = 2500
          alert()
          await pass(after)
          radio = { ...RX, transmitting: true }
          const key = engineMs()
          await pass(4000)
          if (sources.some((s) => s.from >= key)) begun[what]++
          radio = { ...RX }
          snapshotMs = 0
          await pass(3000)
          cleanup()
          for (const stop of off.splice(1)) stop()
        }
      }
      expect(begun).toEqual({ chosen: 0, 'plain beep': 0 })
    })

    it(`${choice}: after an output check that failed, neither it nor a tone starts`, async () => {
      await use(doc)
      output = () => Promise.reject(new Error('gone'))
      await pass(5000) // the check made every five seconds
      alert()
      await pass(2000)
      expect(sources).toEqual([])
      output = () => Promise.resolve(null)
      await pass(5000)
      alert()
      await pass(1000)
      expect(clips().length, 'control: allowed again').toBe(1)
    })

    for (const [what, answer] of [
      ['drives a station, and cannot ask it', {}],
      ['does not say whether it drives a station', new Error('no answer')],
    ] as const) {
      it(`${choice}: a computer that ${what}, plays the standard tone`, async () => {
        driven = answer
        await use(doc)
        alert()
        await pass(1000)
        expect(clips()).toEqual([])
        expect(sources.length).toBe(1)
        expect(asked.filter((x) => x.startsWith('alert_'))).toEqual([])
      })
    }

    describe(`${choice} that the station's answers cut short or kept from playing`, () => {
      let said: string[]
      const listen = () => {
        const ids = new Set<number>()
        said = []
        off.push(
          subscribeToasts((all) => {
            for (const x of all) if (x.message.includes('says this once') && !ids.has(x.id)) (ids.add(x.id), said.push(x.message))
          }),
        )
      }
      const cutShort = async () => {
        alert()
        await pass(1000)
        snapshotMs = 1e9
        await pass(1000)
      }
      const answerAgain = async () => {
        snapshotMs = 0
        output = () => Promise.resolve(null)
        cleanup()
        for (const stop of off.splice(1)) stop()
        await use(doc)
        listen()
      }

      it('is said once in all, cut short or replaced', async () => {
        await use(doc)
        listen()
        await cutShort()
        expect(said.length).toBe(1)
        await answerAgain()
        await cutShort()
        await answerAgain()
        output = () => new Promise(() => {})
        alert()
        await pass(1000)
        expect(said, 'a second time').toEqual([])
      })

      it('is said when the standard tone came in its place', async () => {
        await use(doc)
        listen()
        output = () => new Promise(() => {})
        alert()
        await pass(1000)
        expect(sources.length, 'control: the tone').toBe(1)
        expect(said.length).toBe(1)
      })

      it('is not said of one that played to its end, nor of one a key-down cut', async () => {
        await use(doc)
        listen()
        alert()
        await pass(11_000)
        alert()
        await pass(1000)
        radio = { ...RX, transmitting: true }
        await pass(1000)
        expect(clips().length, 'control').toBe(2)
        expect(soundsAfter(engineMs())).toBe(0)
        expect(said).toEqual([])
      })
    })
  }

  it('Test in Settings follows the same rule, and says when not all of it was played', async () => {
    await use({})
    await testOwnSound('myCall', '/s/a.wav', 1)
    await pass(1000)
    expect(clips().length, 'control: it plays').toBe(1)
    const then = engineMs()
    snapshotMs = 1e9
    await pass(1000)
    expect(soundsAfter(then)).toBeLessThanOrEqual(alerts.CLEAR_FOR_MS)
    expect(toasts.map((x) => x.message).join()).toContain('Not all of it was played')
    expect(toasts.map((x) => x.message).join(), 'the line about a real alert').not.toContain('says this once')
    driven = {}
    await testOwnSound('myCall', null, 1)
    expect(toasts.map((x) => x.message).join()).toContain('This computer drives a station')
  })

  it('a clip cut before says nothing about the one that plays now', async () => {
    await use({ soundTones: { myCall: 'file', cq: 'file' }, soundFiles: { myCall: '/s/a.wav', cq: '/s/b.wav' } })
    alert()
    await pass(500)
    const [first] = clips()
    alerts.setSoundsOnAir(true)
    alerts.setSoundsOnAir(false)
    alert('cq')
    await vi.advanceTimersByTimeAsync(0)
    alert('myCall')
    expect(clips().length).toBe(2)
    first.ended() // told late
    first.ended = () => {}
    await pass(1000)
    expect(clips().length, 'the one waiting started on top of it').toBe(2)
    expect(clips()[1].until, 'control: it still sounds').toBeGreaterThan(engineMs())
  })
})

describe('a voice or a file that never answers', () => {
  it('holds up no other sound, and is said once', async () => {
    speech = () => new Promise(() => {})
    files = (path) => (path === '/s/dead.wav' ? new Promise(() => {}) : Promise.resolve(seconds(1)))
    const heard: string[] = []
    off.push(subscribeToasts((all) => all.forEach((x) => !heard.includes(`${x.id} ${x.message}`) && heard.push(`${x.id} ${x.message}`))))
    await use({ soundTones: { cwTurn: 'voice', newOne: 'voice', txState: 'file', myCall: 'file' }, soundFiles: { txState: '/s/dead.wav', myCall: '/s/a.wav' } })
    alert()
    await pass(500)
    expect(clips().length, 'the good file plays').toBe(1)
    await pass(120_000)
    expect(heard.filter((m) => m.includes('voice did not answer')).length).toBe(1)
    expect(heard.filter((m) => m.includes('dead.wav')).length).toBe(1)
  })
})

describe('a screen reader and the voice', () => {
  /** What the hidden live regions were told, in order. */
  function listen() {
    render(
      <>
        <Announcer />
        <Toasts />
      </>,
    )
    const told: string[] = []
    const look = () => {
      for (const el of document.querySelectorAll('[role="status"], [role="alert"]')) {
        const text = (el.textContent ?? '').replace(/\u200b/g, '').trim()
        if (text && told[told.length - 1] !== text) told.push(text)
      }
    }
    const watch = new MutationObserver(look)
    watch.observe(document.body, { subtree: true, childList: true, characterData: true })
    off.push(() => watch.disconnect())
    return told
  }

  it('reads who is calling once the voice has said "Calling you", never over it', async () => {
    speech = () => Promise.resolve(seconds(1))
    const told = listen()
    await use(CHOICES[1][1])
    act(() => alert())
    await act(() => pass(900))
    expect(told, 'while the voice speaks').toEqual([])
    await act(() => pass(500))
    expect(told.length).toBe(1)
    expect(told[0]).toContain('JA1ABC is calling you')
  })

  it('reads one that waited behind another sound and was dropped at key-down', async () => {
    const told = listen()
    await use({ soundTones: { myCall: 'voice', cq: 'file' }, soundFiles: { cq: '/s/b.wav' } })
    act(() => alert('cq'))
    await act(() => pass(500))
    told.length = 0
    act(() => alert())
    await act(() => pass(500))
    radio = { ...RX, transmitting: true }
    await act(() => pass(1000))
    expect(clips().length, 'control: the words were never spoken').toBe(1)
    expect(told.join()).toContain('JA1ABC is calling you')
  })

  it('reads one whose pop-up was gone before its words had their turn', async () => {
    const told = listen()
    await use({ soundTones: { cq: 'voice', myCall: 'file' }, soundFiles: { myCall: '/s/b.wav' } })
    act(() => alert())
    await act(() => pass(500))
    act(() => alert('cq'))
    await act(() => pass(9000))
    expect(toasts.map((x) => x.message).join(), 'control: gone').not.toContain('CQ from')
    expect(told.join()).not.toContain('CQ from')
    await act(() => pass(12_000))
    expect(told.join()).toContain('CQ from JA1ABC')
  })

  it('reads nothing for a pop-up that was switched off', async () => {
    speech = () => Promise.resolve(seconds(1))
    const told = listen()
    await use(CHOICES[1][1])
    setPopupNotifications(false)
    act(() => alert())
    await act(() => pass(2000))
    setPopupNotifications(true)
    expect(clips().length, 'control: spoken').toBe(1)
    expect(told).toEqual([])
  })

  it('reads both of two calls that the voice said once', async () => {
    speech = () => Promise.resolve(seconds(1))
    const told = listen()
    await use(CHOICES[1][1])
    act(() => {
      alert()
      alerts.showNeededAlert({ kind: 'myCall', call: 'W9XYZ', entity: null, grid: null, tier: null, watch: null, work: null })
    })
    await act(() => pass(2000))
    expect(clips().length).toBe(1)
    expect(told.join()).toContain('JA1ABC is calling you')
    expect(told.join()).toContain('W9XYZ is calling you')
  })

  it('is told the words of a cue the voice did not finish, and not those it did', async () => {
    speech = () => Promise.resolve(seconds(1))
    await use({ soundTones: { txState: 'voice' } })
    const unsaid = vi.fn()
    expect(alerts.txEarcon(false, unsaid)).toBe(true)
    await pass(1500)
    expect(unsaid).not.toHaveBeenCalled()
    expect(alerts.txEarcon(false, unsaid)).toBe(true)
    await pass(300)
    snapshotMs = 1e9
    await pass(1500)
    expect(unsaid).toHaveBeenCalledTimes(1)
  })
})

// ⛔ A radio on VOX whose microphone hears the speakers is keyed by the sound itself. The radio here
// keys at once when anything sounds, lets go `delay` after the last of it, and is asked for its key
// once a second, as the radio loop asks it; the TX/RX cue plays as App plays it, at every return to
// receive. One sound may never make more than one over: not a tone, a file or a voice.
describe('⛔ beside a radio on VOX that hears the speakers', () => {
  interface Vox {
    delay: number
    reports: boolean
    /** What the over was that came first: one Nexus keyed, one of the radio's own, or none. */
    first: 'nexus' | 'radio' | null
    /** Sounds an alert, `n` being how many went before; `every` ms, `times` over. */
    sound?: () => void
    every?: number
    times?: number
    phase: number
    lasts?: number
    /** How long the radio takes to answer. */
    catMs?: number
    /** The output check does not answer: the standard tone comes in a clip's place, later than by itself. */
    noOutput?: boolean
  }
  /** The overs the sounds made, and how long the radio was on the air. */
  async function vox(doc: Record<string, unknown>, o: Vox): Promise<{ overs: number; onAirMs: number }> {
    let was = false
    await use(doc, (snap) => {
      const now = isOnAir(snap.radio)
      if (was && !now && doc.soundTxState) alerts.txEarcon(false)
      was = now
    })
    if (o.noOutput) output = () => new Promise(() => {})
    sources = []
    if (o.first) {
      radio = o.first === 'nexus' ? { ...RX, txBusyReason: 'voice' } : { ...RX, rigKeyed: true }
      await pass(800)
      radio = { ...RX }
    }
    let keyed = false
    let heard = -Infinity
    let polled = o.phase
    const n = { overs: 0, onAirMs: 0 }
    for (let ms = 0; ms < (o.lasts ?? 30_000); ms += 10) {
      if (o.sound && ms % (o.every ?? Infinity) === 0 && ms / (o.every ?? 1) < (o.times ?? 1)) o.sound()
      const now = engineMs()
      if (sources.some((s) => s.from <= now && s.until > now + 1)) heard = now
      const on = now - heard < o.delay
      if (on && !keyed) n.overs++
      if (on) n.onAirMs += 10
      keyed = on
      if ((polled += 10) >= 1000) {
        polled = 0
        const says = { ...RX, rigKeyed: o.reports && keyed }
        if (o.catMs) setTimeout(() => (radio = says), o.catMs)
        else radio = says
      }
      await pass(10)
    }
    await pass(o.catMs ?? 0) // the radio's last answer
    radio = { ...RX }
    snapshotMs = 0
    output = () => Promise.resolve(null)
    await pass(3000)
    cleanup()
    for (const stop of off.splice(1)) stop()
    return n
  }

  const ALL = alerts.SOUND_IDS
  const OWN = {
    soundTones: Object.fromEntries(ALL.map((id) => [id, 'file'])),
    soundFiles: Object.fromEntries(ALL.map((id) => [id, `/s/${id}.wav`])),
  }
  const VOICE = { soundTones: Object.fromEntries(ALL.map((id) => [id, 'voice'])) }
  let decodes = 0
  const tick = () => alerts.processDecodes([{ from: 'JA1ABC', message: `CQ ${decodes++}`, freqHz: 900 }] as never, { soundDecodeTick: true } as never)
  /** `atOnce`: how many sounds come at one moment, 1 if absent. */
  const SOUNDS: Array<[string, Record<string, unknown>, Pick<Vox, 'first' | 'sound' | 'every' | 'times'> & { atOnce?: number }]> = [
    ['the TX/RX earcon after an over Nexus keyed', OWN, { first: 'nexus' }],
    ['the TX/RX earcon after an over at the radio', VOICE, { first: 'radio' }],
    ['an alert that comes in every 4 s', VOICE, { first: null, sound: () => alert(), every: 4000, times: 3 }],
    ['three alerts at once', OWN, { first: null, sound: () => (alert(), alert('cq'), alert('newDxcc')), atOnce: 3 }],
    ['a spoken alert, the TX/RX earcon standard', { soundTones: { myCall: 'voice' } }, { first: null, sound: () => alert() }],
    ['the decode tick', OWN, { first: null, sound: tick, every: 7500, times: 2 }],
    ['the CW turn sound', VOICE, { first: null, sound: () => alerts.turnEarcon() }],
    ['the log prompt', OWN, { first: null, sound: () => alerts.logPromptEarcon(true) }],
    ['new parks', VOICE, { first: null, sound: () => alerts.showFreshParks(['US-0001']) }],
  ]
  for (const [what, doc, { atOnce = 1, ...how }] of SOUNDS) {
    it(`${what}: never more than one over from one sound`, { timeout: 60_000 }, async () => {
      const more: string[] = []
      let made = 0
      const most = atOnce * (how.times ?? 1)
      for (const reports of [true, false])
        for (const [catMs, slow, noOutput] of [[0, 0, false], [700, 150, false], [0, 0, true]] as const)
          for (const delay of [200, 500, 1000, 2000])
            for (const phase of [130, 690]) {
              const o = { ...how, delay, reports, catMs, noOutput, phase, lasts: 12_000 }
              snapshotMs = slow
              const tones = await vox({ soundTxState: true }, o)
              if (tones.overs > most) more.push(`tones, VOX ${delay} ms, ${reports ? 'key reported' : 'not'}, ${slow} ms: ${tones.overs} for ${most}`)
              for (const secs of [0.2, 1, 10]) {
                files = speech = () => Promise.resolve({ rate: 8000, samples: new Array(8000 * secs).fill(9000) })
                __resetAlertClipsForTest()
                snapshotMs = slow
                const mine = await vox({ ...doc, soundTxState: true }, o)
                made += mine.overs
                if (mine.overs > most) more.push(`${secs} s, VOX ${delay} ms, ${reports ? 'key reported' : 'not'}, ${noOutput ? 'no output check' : `${slow} ms`}: ${mine.overs} for ${most}`)
              }
            }
      expect(more).toEqual([])
      expect(made, 'control: the sounds do key it').toBeGreaterThan(0)
    })
  }

  it('the TX/RX earcon is the file after an over Nexus keyed, the standard tones after one at the radio', async () => {
    files = () => Promise.resolve(seconds(1))
    let was = false
    await use({ soundTxState: true, ...OWN }, (snap) => {
      const now = isOnAir(snap.radio)
      if (was && !now) alerts.txEarcon(false)
      was = now
    })
    const over = async (keyed: Partial<typeof RX>, ms = 2000) => {
      radio = { ...RX, ...keyed }
      await pass(ms)
      sources = []
      radio = { ...RX }
      await pass(1000)
      return clips().length ? 'file' : sources.length ? 'tones' : 'nothing'
    }
    expect(await over({ transmitting: true })).toBe('file')
    await pass(4000)
    expect(await over({ rigKeyed: true })).toBe('tones')
    // The radio's own key is still read as down for a moment after Nexus lets go.
    radio = { ...RX, txBusyReason: 'voice' }
    await pass(1000)
    expect(await over({ rigKeyed: true })).toBe('file')
    // Keyed at the radio while the file sounded, or just after: it may be the file that keyed it.
    expect(await over({ rigKeyed: true })).toBe('nothing')
    await pass(4000)
    expect(await over({ rigKeyed: true }), 'and only that once').toBe('tones')
    // Keyed at the radio, and then by Nexus in the same over: it is Nexus's.
    await pass(4000)
    radio = { ...RX, rigKeyed: true }
    await pass(1000)
    expect(await over({ rigKeyed: true, txBusyReason: 'voice' }), 'taken over by Nexus').toBe('file')
  })

  it('with the standard tones, only the cue after an over at the radio just after a sound is left out', async () => {
    let was = false
    await use({ soundTxState: true }, (snap) => {
      const now = isOnAir(snap.radio)
      if (was && !now) alerts.txEarcon(false)
      was = now
    })
    /** How many notes the end of an over makes. */
    const over = async (keyed: Partial<typeof RX>) => {
      radio = { ...RX, ...keyed }
      await pass(2000)
      sources = []
      radio = { ...RX }
      await pass(1000)
      return sources.length
    }
    expect(await over({ rigKeyed: true }), 'no sound before it').toBe(2)
    expect(await over({ rigKeyed: true }), 'the cue itself just before it').toBe(0)
    expect(await over({ rigKeyed: true }), 'a cue left out does not count').toBe(2)
    for (const keyed of [{ transmitting: true }, { txBusyReason: 'voice' }, { rigKeyed: true, txBusyReason: 'voice' }])
      expect(await over(keyed), 'keyed by Nexus, a sound just before it').toBe(2)
    // Every other sound plays, however soon after the last one or after a cue left out.
    expect(await over({ rigKeyed: true })).toBe(0)
    for (const [sound, notes] of [[() => alert(), 1], [() => alert('newDxcc'), 2], [() => alerts.turnEarcon(), 1], [() => alerts.logPromptEarcon(), 2], [tick, 1]] as const) {
      sources = []
      sound()
      await pass(500)
      expect(sources.length).toBe(notes)
    }
    expect(await over({ rigKeyed: true }), 'an alert just before it').toBe(0)
    await pass(3000)
    expect(await over({ rigKeyed: true }), 'three seconds on').toBe(2)
    // The 3 seconds from below: a radio that tells of its key late is still inside them.
    alert()
    await pass(2600)
    expect(await over({ rigKeyed: true }), 'just under three seconds on').toBe(0)
  })
})

describe('a recording with nothing to hear in it', () => {
  for (const [what, samples] of [
    ['no samples', []],
    ['only silence', new Array(8000).fill(0)],
  ] as const) it(`${what}: is named, the standard tone plays, and Test says it too`, async () => {
    files = speech = () => Promise.resolve({ rate: 8000, samples: [...samples] })
    await use({ soundTones: { myCall: 'file', cq: 'voice' }, soundFiles: { myCall: '/s/empty.wav' } })
    expect(toasts.filter((x) => x.message.includes('empty.wav')).length).toBe(1)
    alert()
    alert('cq')
    await pass(1000)
    expect(sources.map((s) => s.clip)).toEqual([null, null])
    for (const x of [...toasts]) dismissToast(x.id)
    await testOwnSound('myCall', '/s/empty.wav', 1)
    await testOwnSound('cq', null, 1)
    expect(toasts.map((x) => x.message).join()).toContain('empty.wav cannot be played (nothing can be heard in its first 10 seconds)')
    expect(toasts.length).toBe(2)
  })
})
