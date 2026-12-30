// WHAT COUNTS AS CHANGED: against the station's own defaults, never a copy of them; what is the operator's by nature or only
// remembered is left out; and what may not be set from a list says so. Where the places are true to the pages:
// SettingsPanel.changed.test.tsx.
import { describe, expect, it } from 'vitest'
import type { Settings } from '../types'
import { APPLY_GROUPS, SAFETY, SECRET } from './howSaves'
import { SETTINGS_SECTIONS } from './registry'
import { NOT_FROM_THE_LIST, SETTING_PLACES, type Place } from './settingPlaces'
import { changedKeys, DEFAULTS, linesOf, startingValues, wordsFor } from './whatChanged'

const fresh = () => structuredClone(DEFAULTS) as unknown as Settings
const places = Object.entries(SETTING_PLACES).filter((e): e is [string, Place] => typeof e[1] !== 'string')
const lineOf = (key: string) => linesOf(places.map(([k]) => k)).find((l) => (l.keys as string[]).includes(key))!

describe('what is changed', () => {
  it('is nothing on a station that has just started', () => {
    expect(changedKeys(fresh())).toEqual([])
  })

  it('is what differs from the start, however the station writes it', () => {
    expect(changedKeys({ ...fresh(), popupCorner: 'top-left' })).toEqual(['popupCorner'])
    // The parts of a value in another order, a number with fewer digits, an empty box for no value at all.
    const custom = DEFAULTS.jtdxCustom as object
    expect(changedKeys({ ...fresh(), jtdxCustom: Object.fromEntries(Object.entries(custom).reverse()) as never })).toEqual([])
    expect(changedKeys({ ...fresh(), jtdxCustom: { ...custom, cycles: 3 } as never })).toEqual(['jtdxCustom'])
    expect(changedKeys({ ...fresh(), txLevel: 0.9 })).toEqual([])
    expect(changedKeys({ ...fresh(), txLevel: 0.8 })).toEqual(['txLevel'])
    expect(changedKeys({ ...fresh(), cloudlogUrl: '', cwPitchHz: 650 })).toEqual(['cwPitchHz'])
  })

  it('leaves out who the operator is, their logins, the radio\'s own connection and what Nexus only remembers', () => {
    const mine = { mycall: 'KD9TAW', mygrid: 'EN52', qrzUsername: 'KD9TAW', serialPort: '/dev/ttyUSB0', audioIn: 'USB', rigModel: 3073, band: '40m', dialMhz: 7.074 }
    expect(changedKeys({ ...fresh(), ...mine })).toEqual([])
    for (const g of ['radio', 'lotw', 'eqsl', 'qrz', 'clublog', 'cloudlog', 'hamqth', 'address'] as const)
      for (const k of Object.keys(APPLY_GROUPS[g].keys)) expect(SETTING_PLACES[k as keyof Settings], k).toBe('yours')
  })

  it('never holds a password or a key', () => {
    for (const k of SECRET) expect(typeof SETTING_PLACES[k]).toBe('string')
    expect(places.map(([k]) => k).filter((k) => /password|passwd|secret|token|apikey/i.test(k))).toEqual([])
  })
})

describe('where each one stands', () => {
  it('is a section, a fold or a service\'s line there is', () => {
    const known = new Set(SETTINGS_SECTIONS.map((s) => s.id))
    expect(places.filter(([, p]) => !known.has(p.at.split('--')[0])).map(([k]) => k)).toEqual([])
  })

  it('and every setting the station starts with is placed, but the ones no page of Settings draws', () => {
    expect(Object.keys(DEFAULTS).filter((k) => !(k in SETTING_PLACES))).toEqual([
      'aiCwEnabled', 'catDtrState', 'catRtsState', 'cwWpm', 'directedMaxCalls', 'jt65FtolHz', 'jt65Sync', 'jttySerial', 'logPropMode', 'lotwCursorEveryCall',
      'lotwSweepSince', 'lotwSweepYear', 'maxPowerAm', 'msk144FtolHz', 'propEngineMoved', 'q65FtolHz', 'setRigMode', 'source',
    ])
  })
})

describe('"Put back"', () => {
  it('is never offered for a transmit safety value, or for what starts or limits a transmission', () => {
    for (const k of [...Object.keys(SAFETY), ...NOT_FROM_THE_LIST]) {
      if (typeof SETTING_PLACES[k as keyof Settings] === 'string') continue
      expect(lineOf(k).putBack, k).toBe(false)
    }
    for (const k of ['maxPowerPhone', 'swrStopEnabled', 'swrStopThreshold', 'tuneTimeoutSecs', 'txWatchdogMin', 'bandEdgeTones', 'catBrokerPtt', 'tciServerTx', 'clublogUpload', 'js8IdleWatchdogMin'])
      expect(lineOf(k).putBack, k).toBe(false)
    expect(lineOf('popupCorner').putBack).toBe(true)
  })

  it('gives the station\'s own value, nothing where it starts with none', () => {
    expect(startingValues(['popupCorner', 'logbookColumns'])).toEqual({ popupCorner: 'bottom-right', logbookColumns: null })
  })
})

describe('the words', () => {
  it('are the page\'s: a choice by its name, a switch on or off as it is drawn', () => {
    const say = (key: string, v: unknown) => wordsFor(lineOf(key), { ...DEFAULTS, [key]: v })
    expect(say('popupCorner', 'top-left')).toBe('Top left')
    // The setting says off; the switch on the page says on.
    expect(say('satDopplerOff', false)).toBe('On')
    expect(say('rotParkAz', 90)).toMatch(/^90/)
    expect(say('jtdxCustom', { cycles: 3 })).toBeNull()
    // One of three under a name says which it is, and a share of full power is in percent, as its page has it.
    expect(lineOf('maxPowerDigital').called).toMatch(/Digital/)
    expect(lineOf('maxPowerDigital').name).toBe(lineOf('maxPowerCw').name)
    expect(say('maxPowerDigital', 0.3)).toBe('30 %')
  })

  it('of every choice there is a list for has one for its start', () => {
    const none = places.filter(([k, p]) => p.words && typeof DEFAULTS[k] === 'string' && DEFAULTS[k] !== '' && !p.words[DEFAULTS[k] as string])
    expect(none.map(([k]) => k)).toEqual([])
  })
})
