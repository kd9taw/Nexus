// @vitest-environment jsdom
//
// THE COMMAND TABLE AND THE CENSUS'S MOCK (census.commands.ts, census.api.ts): every function api.ts
// exports is classed, and the table names nothing api.ts does not export; the census's api answers
// every command from the fixture without ever reaching the backend, which is what lets the census
// press controls whose commands drive hardware or reach outward; every transmit command throws and is
// recorded instead of answered; and the transmit rule refuses a keying control before its press.
import { describe, expect, it, vi } from 'vitest'
import * as realApi from '../api'
import { CENSUS_MOCK, censusApi, transmitGuard } from './census.api'
import { COMMAND_CLASS } from './census.commands'
import { selectCensusFixture } from './census.fixtures'
import { SECTIONS } from './census.plan'
import { transmitRefusal } from './census.testkit'

const actual = realApi as unknown as Record<string, unknown>
const isClass = (f: unknown) => /^class\b/.test(Function.prototype.toString.call(f))
/** The api's commands: every exported function that is not a class (an error type is not a command). */
const commands = Object.keys(actual).filter((k) => typeof actual[k] === 'function' && !isClass(actual[k]))

describe('census.commands.ts', () => {
  it('classes every command api.ts exports', () => {
    expect(commands.filter((k) => !Object.prototype.hasOwnProperty.call(COMMAND_CLASS, k)), 'api.ts exports with no class: add each to census.commands.ts').toEqual([])
  })

  it('names no command api.ts no longer exports', () => {
    expect(Object.keys(COMMAND_CLASS).filter((k) => !commands.includes(k)), 'rows for exports api.ts no longer has').toEqual([])
  })

  it('classes as transmit every command that keys, arms keying or sends text on the air', () => {
    // The seven keying commands the first guard missed, and the ones that put text or a signal on the air.
    for (const k of ['setTxEnabled', 'js8HeartbeatNow', 'jttyLiveStart', 'jttySignOff', 'rttyType', 'pskType', 'armStreamMic', 'setPtt', 'setTune', 'atuTune', 'sendCw', 'broadcast', 'qsoFreetext', 'setRigFunc'])
      expect(COMMAND_CLASS[k], k).toBe('transmit')
  })
})

describe('the census api (census.api.ts)', () => {
  it('answers every command but the transmit ones without reaching the backend', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('the backend was reached')
    })
    window.__TAURI_INTERNALS__ = { invoke: invoke as never }
    try {
      selectCensusFixture('capable', SECTIONS)
      const api = censusApi(actual)
      const answered = commands.filter((k) => COMMAND_CLASS[k] !== 'transmit')
      for (const k of answered) {
        const fn = api[k] as ((...a: unknown[]) => unknown) & Record<symbol, unknown>
        expect(fn[CENSUS_MOCK], `${k} is not the census's answer`).toBe(true)
        try {
          await fn()
        } catch {
          // A fixture answer may refuse a call with no arguments; what matters is where it went.
        }
      }
      expect(invoke).not.toHaveBeenCalled()
      expect(transmitGuard().calls).toEqual([])
    } finally {
      delete window.__TAURI_INTERNALS__
    }
  })

  it('throws on every transmit command and records it', () => {
    selectCensusFixture('capable', SECTIONS)
    const api = censusApi(actual)
    const transmit = commands.filter((k) => COMMAND_CLASS[k] === 'transmit')
    expect(transmit.length).toBeGreaterThan(0)
    for (const k of transmit) expect(() => (api[k] as () => unknown)(), k).toThrow(/a transmit command/)
    expect(transmitGuard().calls).toEqual(transmit)
    transmitGuard().calls.length = 0
  })

  it('answers a transmit command only where the call cannot key: VOX on throws, VOX off and other rig functions are answered', async () => {
    selectCensusFixture('capable', SECTIONS)
    const api = censusApi(actual) as Record<string, (...a: unknown[]) => unknown>
    expect(() => api.setRigFunc('vox', true)).toThrow(/setRigFunc was called; it is a transmit command/)
    expect(transmitGuard().calls).toEqual(['setRigFunc'])
    transmitGuard().calls.length = 0
    await api.setRigFunc('vox', false)
    await api.setRigFunc('nb', true)
    await api.setPtt(false)
    expect(() => api.setPtt(true)).toThrow(/a transmit command/)
    expect(transmitGuard().calls).toEqual(['setPtt'])
    transmitGuard().calls.length = 0
  })

  it('passes a class through as itself', () => {
    const api = censusApi(actual)
    expect(api.AtShackOnly).toBe(actual.AtShackOnly)
  })
})

describe('the transmit rule (census.testkit.tsx)', () => {
  const button = (name: string, attrs: Record<string, string> = {}) => {
    const b = document.createElement('button')
    b.textContent = name
    for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v)
    document.body.append(b)
    return b
  }

  it('refuses a control that keys, by its name, title or id, before any press', () => {
    for (const name of ['Enable TX', 'Send heartbeat now', 'PTT', 'Prove TX', 'Tune', 'Call CQ', 'Transmit', 'Sign off', 'Go live', 'Send beacon'])
      expect(transmitRefusal(button(name)), name).not.toBeNull()
    expect(transmitRefusal(button('', { 'aria-label': 'Hold to talk', title: 'PTT' }))).not.toBeNull()
    expect(transmitRefusal(button('●', { id: 'tx-enable' }))).not.toBeNull()
  })

  it('lets a control with no transmit words through, and the listed exceptions', () => {
    for (const name of ['Save', 'Close contest', 'Edit', 'Keyboard', 'Next', 'Stop TX', 'F5(empty)', 'Tune up 100 Hz'])
      expect(transmitRefusal(button(name)), name).toBeNull()
  })

  it('refuses a control by where it is when its words are the operator\'s own', () => {
    const chips = document.createElement('div')
    chips.className = 'quick-replies'
    const chip = button('TNX 73')
    chips.append(chip)
    document.body.append(chips)
    expect(transmitRefusal(chip)).not.toBeNull()
    expect(transmitRefusal(button('Evening net', { class: 'mem-chip' }))).not.toBeNull()
    expect(transmitRefusal(button('F2Call'))).not.toBeNull()
  })

  it('lets the Hunt AREA of the global bar through, and still refuses every other Hunt button', () => {
    const areas = document.createElement('nav')
    areas.className = 'shell-areas'
    const area = button('Hunt', { class: 'shell-area' })
    areas.append(area)
    document.body.append(areas)
    expect(transmitRefusal(area)).toBeNull()
    // The same word anywhere else works an activator: a button on a screen, a section button of the
    // row, a button merely inside an area button's neighbourhood.
    expect(transmitRefusal(button('Hunt'))).not.toBeNull()
    expect(transmitRefusal(button('Hunt', { class: 'shell-section' }))).not.toBeNull()
    const inRow = document.createElement('nav')
    inRow.className = 'shell-sections'
    const tx = button('Hunt K-1234', { class: 'shell-area' })
    inRow.append(tx)
    document.body.append(inRow)
    expect(transmitRefusal(tx)).not.toBeNull()
  })
})
