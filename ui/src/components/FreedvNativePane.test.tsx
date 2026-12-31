// @vitest-environment jsdom
//
// The FreeDV pane while FreeDV is Phone's mode, by what the operator reads in each state and what a click asks for.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { FreedvNativePane, type FreedvNativePaneProps } from './FreedvNativePane'
import { channelsOf, freedvStates, idleFreedv } from './freedvNative.testkit'
import { analogOffences } from '../analogFaces'
import type { FreedvNative } from '../types'

vi.mock('../api', () => ({ getSettings: vi.fn(async () => ({})), setSettings: vi.fn(async () => ({})) }))

const NOW = 1_798_000_000
const STATES = freedvStates(NOW)

function draw(over: Partial<FreedvNative>, props: Partial<FreedvNativePaneProps> = {}) {
  const asked = {
    onTune: vi.fn(),
    onPickCall: vi.fn(),
    onSquelch: vi.fn(),
    onHearBand: vi.fn(),
    onSpeakerOn: vi.fn(),
    onStartAgain: vi.fn(),
    onChooseMicrophone: vi.fn(),
  }
  const view = render(<FreedvNativePane native={{ ...idleFreedv(NOW), ...over }} mycall="KD9TAW" dialMhz={14.236} canTune radioKeyed={false} nowUnix={NOW} {...asked} {...props} />)
  return { ...asked, ...view }
}
const status = () => document.querySelector('.fdv-status [role="status"]')?.textContent
const text = () => screen.getByTestId('freedv-native').textContent ?? ''
/** The buttons of the status line and the notices: the ones a state itself brings. */
const stateButtons = () => [...document.querySelectorAll('.fdv-status button, .freedv-notice button')].map((b) => b.textContent)

afterEach(cleanup)

describe('each state says its sentence, with at most one button', () => {
  it.each<[string, string, string | null, string[]]>([
    ['starting', 'Starting RADEV2…', null, []],
    ['listening', 'Listening. No RADEV2 signal.', null, []],
    ['mistuned', 'Listening. No RADEV2 signal.', 'signal above: tune up', []],
    ['in sync', 'Receiving', '35 Hz low', []],
    ['call overdue', 'No callsign yet. Garbled? Tune ±100 Hz', 'on frequency', []],
    ['call heard', 'Receiving', '+8 dB', ['Put in log']],
    ['call uncertain', 'Receiving', 'heard once', ['Put in log']],
    ['over ended', 'K1ABC finished.', null, []],
    ['squelched', 'Receiving, below your squelch: silent', '−1 dB', []],
    ['hearing the band', 'Receiving', 'on frequency', []],
    ['speaker off', 'Receiving', 'Receive audio to your speaker is off, so RADEV2 is silent.', ['Turn it on']],
    ['no microphone', 'Listening. No RADEV2 signal.', 'No computer microphone is chosen. You can listen, not talk.', ['Choose microphone']],
    ['helper stopped', 'RADEV2 stopped. Starting again in 5 s (try 2 of 3).', 'No RADEV2 receive or transmit until it is back.', []],
    ['not answering', 'RADEV2 is not answering.', null, []],
    ['given up', 'RADEV2 did not come back after 3 tries and stays off.', 'Its last words: “bad frame: type 0x40”. You hear the radio’s plain sound again. SSB still works: pick USB.', ['Start again']],
    ['given up, speaker off', 'RADEV2 did not come back after 3 tries and stays off.', 'SSB still works: pick USB.', ['Start again']],
    ['not in this build', 'RADEV2 is not part of this build of Nexus.', 'SSB, FM and AM work as always.', []],
    ['too slow', 'Listening. No RADEV2 signal.', 'This computer is not keeping up with RADEV2: 14 gaps in the last minute. Close other programs.', []],
    ['first seconds of an over', 'Transmitting 0:02', 'goes out after 3 more s of talking', []],
    ['transmitting', 'Transmitting 0:07', 'sent ✓', []],
    ['microphone too quiet', 'Transmitting 0:07', 'too quiet', []],
    ['microphone too loud', 'Transmitting 0:07', 'too loud', []],
    ['last over too loud', 'Listening. No RADEV2 signal.', 'last over: too loud', []],
    ['over too short', 'Listening. No RADEV2 signal.', 'That over was too short to carry your call. Say it by voice.', []],
    ['refused: not yet', 'Listening. No RADEV2 signal.', null, []],
    ['refused: licence', 'Listening. No RADEV2 signal.', 'Cannot transmit: outside your license for voice on this frequency.', []],
    ['refused: TX off', 'Listening. No RADEV2 signal.', 'Cannot transmit: TX is off.', []],
    ['refused: no call', 'Listening. No RADEV2 signal.', 'Cannot transmit: set your callsign in Settings first. RADEV2 sends it with your voice.', []],
    ['refused: not running', 'Listening. No RADEV2 signal.', 'Cannot transmit: RADEV2 is not running.', []],
  ])('%s', (name, line, more, buttons) => {
    draw(STATES[name])
    expect(status()).toBe(line)
    if (more) expect(text()).toContain(more)
    expect(stateButtons()).toEqual(buttons)
  })

  it('the table above covers every state of the kit', () => {
    expect(Object.keys(STATES)).toHaveLength(29)
  })

  it('a notice stands directly under the status line, at most two, what stops a transmission first', () => {
    draw({ refusal: 'txOff', speakerOn: false, micOk: false, gapsLastMinute: 3 })
    const main = document.querySelector('.fdv-main')!
    expect([...main.children].slice(0, 3).map((e) => e.getAttribute('data-notice') ?? e.className)).toEqual(['fdv-status', 'refusal', 'mic'])
    expect(document.querySelectorAll('[data-notice]')).toHaveLength(2)
  })

  it('that RADEV2 is sent only at the station is no fault: no alarm stands there for it, and a fault keeps its place', () => {
    draw({ refusal: 'notYet' })
    expect(document.querySelector('[role="alert"], [data-notice]')).toBeNull()
    cleanup()
    draw({ refusal: 'notYet', speakerOn: false, gapsLastMinute: 3 })
    expect([...document.querySelectorAll('[data-notice]')].map((e) => e.getAttribute('data-notice'))).toEqual(['speaker', 'slow'])
  })

  it('a lock that is not the license’s is said in its own words, and the license in its', () => {
    const lockWords = 'TX locked — the satellite you picked is receive only.'
    const said = (over: Partial<FreedvNative>, props: Partial<FreedvNativePaneProps>) => {
      draw(over, props)
      const words = document.querySelector('[data-notice="refusal"]')?.textContent
      cleanup()
      return words
    }
    expect(said({ refusal: 'licence' }, { lockWords })).toBe(lockWords)
    expect(said({ refusal: 'licence' }, {})).toBe('Cannot transmit: outside your license for voice on this frequency.')
    expect(said({ refusal: 'txOff' }, { lockWords })).toBe('Cannot transmit: TX is off.')
  })

  it('the line about the missing call stands in the status line and nowhere else, and only while a voice is heard', () => {
    const words = 'No callsign yet. Garbled? Tune ±100 Hz'
    draw(STATES['call overdue'])
    const main = document.querySelector('.fdv-main')!
    const rows = [...main.children].map((e) => e.className)
    expect(document.querySelector('[role="alert"]')).toBeNull()
    expect(text().split(words)).toHaveLength(2)
    cleanup()
    draw(STATES['in sync'])
    expect([...document.querySelector('.fdv-main')!.children].map((e) => e.className)).toEqual(rows)
    for (const [over, radioKeyed] of [[{ inSync: false }, false], [{ squelchOpen: false }, false], [{ txState: 'onAir' }, false], [{ helper: 'notAnswering' }, false], [{}, true]] as const) {
      cleanup()
      draw({ ...STATES['call overdue'], ...over }, { radioKeyed })
      expect(text(), JSON.stringify(over)).not.toContain(words)
    }
  })

  it('a refusal this window does not know still gets a sentence', () => {
    draw({ refusal: 'somethingNew' as FreedvNative['refusal'] })
    expect(document.querySelector('[data-notice="refusal"]')!.textContent).toBe('The station refused it.')
  })

  it('given up, the plain sound is said to be back only where it is heard', () => {
    draw(STATES['given up'])
    expect(text()).toContain('You hear the radio’s plain sound again.')
    cleanup()
    draw(STATES['given up, speaker off'])
    expect(text()).not.toContain('plain sound')
  })

  it('the end of an over and the short-over note go by themselves', () => {
    draw({ overEndedUnix: NOW - 4, overEndedCall: 'K1ABC', shortOverUnix: NOW - 6 })
    expect(status()).toBe('Listening. No RADEV2 signal.')
    expect(document.querySelector('[data-notice]')).toBeNull()
  })

  it('a program that has gone quiet shows no sync: no call, no signal, nothing to centre, whatever its last status said', () => {
    draw(STATES['not answering'])
    expect(document.querySelector('.fdv-call')).toBeNull()
    expect(screen.getByRole('meter', { name: 'Signal' }).getAttribute('aria-valuetext')).toBe('—')
    expect((screen.getByRole('button', { name: 'Center' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('keyed at the radio, the line says that it is not Nexus and not RADEV2, over whatever was heard; a fault of FreeDV keeps its own line', () => {
    const said = (name: string, radioKeyed: boolean) => {
      draw(STATES[name], { radioKeyed })
      const line = status()
      cleanup()
      return line
    }
    for (const name of ['listening', 'in sync', 'call heard', 'squelched', 'over ended', 'speaker off', 'not answering', 'refused: not yet']) {
      expect(said(name, true), name).toBe('Your radio is keyed, not by Nexus: this is not RADEV2.')
      expect(said(name, false), name).not.toContain('not by Nexus')
    }
    for (const name of ['starting', 'helper stopped', 'given up', 'not in this build', 'transmitting']) expect(said(name, true), name).toBe(said(name, false))
  })

  it('gone quiet during an over, the line still says Transmitting', () => {
    draw({ ...STATES.transmitting, helper: 'notAnswering' })
    expect(status()).toBe('Transmitting 0:07')
  })

  it('signal, tuning and the channels are not drawn during an over', () => {
    draw(STATES.transmitting)
    expect(screen.queryByRole('meter', { name: 'Signal' })).toBeNull()
    expect(screen.queryByRole('button', { name: '14.236' })).toBeNull()
  })
})

describe('the calls heard', () => {
  it('the call being received is dimmed and says heard once until the station is sure of it', () => {
    const live = () => {
      const call = document.querySelector('.fdv-call')!
      return [call.textContent, call.hasAttribute('data-once'), /heard once/.test(document.querySelector('.fdv-status')!.textContent ?? '')]
    }
    draw(STATES['call uncertain'])
    expect(live()).toEqual(['K1ABC', true, true])
    cleanup()
    draw(STATES['call heard'])
    expect(live()).toEqual(['K1ABC', false, false])
  })

  it('a program that hears no callsigns promises none', () => {
    draw({ heard: [] })
    expect(text()).toContain('No calls heard yet.')
    cleanup()
    draw({ heard: [], callsigns: false })
    expect(text()).not.toContain('No calls heard yet.')
  })

  it('a call heard once is shown at once, marked; from the second hearing it is not', () => {
    draw({ ...STATES['call heard'] })
    const rows = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual(['K1ABC+8 dBnow', 'VE3XYZ+3 dB6 min', 'G0ABC−1 dB14 minheard once', 'W7XYZ+12 dB31 min'])
    expect(rows.map((r) => r.hasAttribute('data-once'))).toEqual([false, false, true, false])
  })

  it('a call the program doubts counts as heard once, however often, until it is heard without the mark', () => {
    const row = (over: object) => {
      draw({ heard: [{ call: 'K1ABC', snrDb: 8, lastUnix: NOW, times: 3, uncertain: true, frequencyHz: null, ...over }] })
      const li = within(screen.getByRole('list')).getByRole('listitem')
      const said = [li.hasAttribute('data-once'), /heard once/.test(li.textContent ?? '')]
      cleanup()
      return said
    }
    expect(row({})).toEqual([true, true])
    expect(row({ uncertain: false })).toEqual([false, false])
    expect(row({ times: 1, uncertain: false })).toEqual([true, true])
  })

  it('a click on a call, or Put in log beside the live one, hands the call over and asks nothing else', () => {
    const asked = draw({ ...STATES['call heard'] })
    fireEvent.click(screen.getByRole('button', { name: 'G0ABC' }))
    fireEvent.click(screen.getByRole('button', { name: 'Put in log' }))
    expect(asked.onPickCall.mock.calls).toEqual([['G0ABC'], ['K1ABC']])
    for (const [name, f] of Object.entries(asked)) if (name !== 'onPickCall' && vi.isMockFunction(f)) expect(f, name).not.toHaveBeenCalled()
  })

  it('there is no way here to write the signal as the report', () => {
    draw({ ...STATES['call heard'] })
    expect(screen.queryByRole('button', { name: /report/i })).toBeNull()
  })
})

describe('tuning and receive settings', () => {
  it('Center moves the dial by the offset, the way the signal lies', () => {
    const low = draw({ inSync: true, squelchOpen: true, snrDb: 5, offsetHz: -35 })
    fireEvent.click(screen.getByRole('button', { name: 'Center' }))
    expect(low.onTune).toHaveBeenCalledWith(14.235965)
    cleanup()
    const high = draw({ inSync: true, squelchOpen: true, snrDb: 5, offsetHz: 40 })
    fireEvent.click(screen.getByRole('button', { name: 'Center' }))
    expect(high.onTune).toHaveBeenCalledWith(14.23604)
  })

  it('Center is dead with no signal in sync, and on frequency', () => {
    draw({})
    expect((screen.getByRole('button', { name: 'Center' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    draw(STATES['hearing the band'])
    expect((screen.getByRole('button', { name: 'Center' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('the dial’s channel is marked, another tunes, one outside the licence is dead and says why', () => {
    const asked = draw({ channels: channelsOf('General').map((c) => (c.mhz === 14.24 ? { ...c, check: true } : c)) })
    // Those of the band in use, of the whole list.
    expect(within(screen.getByRole('group', { name: 'RADEV2 channels on this band' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['14.236', '14.240'])
    expect(screen.getByRole('button', { name: '14.240' }).title).toContain('Not every country allows this channel')
    expect(screen.getByRole('button', { name: '14.236' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '14.240' }))
    expect(asked.onTune).toHaveBeenCalledWith(14.24)
    for (const [locked, why] of [['license', 'Your license does not cover this channel'], ['country', 'This channel is outside the band where your station is']] as const) {
      cleanup()
      draw({ channels: [{ band: '20m', mhz: 14.236, locked, check: false }] })
      const shut = screen.getByRole('button', { name: '14.236' }) as HTMLButtonElement
      expect(shut.disabled).toBe(true)
      expect(shut.title).toBe(why)
    }
  })

  it('the squelch slider’s foot is Off, and off it can be set again', () => {
    const asked = draw({ squelchDb: null })
    const slider = screen.getByRole('slider', { name: /Squelch/ })
    expect(slider.getAttribute('aria-valuetext')).toBe('Off')
    fireEvent.change(slider, { target: { value: '3' } })
    fireEvent.change(slider, { target: { value: '-6' } })
    expect(asked.onSquelch.mock.calls).toEqual([[3], [null]])
  })

  it('Voice and Band say which is heard and ask for the other', () => {
    const asked = draw({})
    expect(screen.getByRole('button', { name: 'Voice' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Band' }))
    expect(asked.onHearBand).toHaveBeenCalledWith(true)
  })
})

describe('the microphone', () => {
  const row = () => document.querySelector<HTMLElement>('.fdv-mic')
  const meter = () => screen.getByRole('meter', { name: 'Microphone' })

  it('during an over the bar follows it and one word judges it', () => {
    draw({ ...STATES.transmitting, micDb: -24 })
    expect(meter().getAttribute('aria-valuetext')).toBe('−24 dBFS')
    expect(meter().querySelector('i')!.style.width).toBe('60%')
    expect(row()!.textContent).toBe('Microphonegood')
    cleanup()
    draw({ ...STATES.transmitting, micDb: -200, micWord: null })
    expect(meter().getAttribute('aria-valuenow')).toBe('-60')
    expect(row()!.textContent).toBe('Microphone—')
  })

  it('between two overs, with the microphone shut, the bar is empty and the word is the last over’s', () => {
    draw({ ...STATES['in sync'] })
    expect(meter().querySelector('i')).toBeNull()
    expect(row()!.textContent).toBe('Microphonelast over: good')
    cleanup()
    draw({ ...STATES['in sync'], micWord: null })
    expect(row()!.textContent).toBe('Microphoneshows when you talk')
  })

  it('is not there without a microphone, nor while RADEV2 is down', () => {
    for (const name of ['no microphone', 'starting', 'helper stopped', 'given up', 'not in this build']) {
      draw(STATES[name])
      expect(row(), name).toBeNull()
      cleanup()
    }
  })

  it('says when the automatic level is off, and nothing of it when it is on', () => {
    draw({ ...STATES.transmitting })
    expect(text()).not.toContain('automatic level')
    cleanup()
    draw({ ...STATES.transmitting, micLeveled: false })
    expect(text()).toContain('automatic level off')
    cleanup()
    draw({ ...STATES['in sync'], micLeveled: false })
    expect(text()).toContain('automatic level off')
  })
})

it('no needle, dial or segment digit in any state', () => {
  for (const over of Object.values(STATES)) {
    draw(over)
    expect(analogOffences(document)).toEqual([])
    expect(document.querySelector('svg, canvas, [class*="needle"], [class*="seg7"], [class*="dial"]')).toBeNull()
    cleanup()
  }
})
