// WHICH SETTING WAITS. The lists in `howSaves.ts` are held against the station's own: a transmit safety value it keeps
// from another computer, and a radio's own field, must each be placed here on purpose. One added later and forgotten
// fails this instead of quietly saving at the first key.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { radioPatch } from '../components/SettingsPanel'
import defaults from '../components/__fixtures__/defaultSettings.json'
import type { Settings } from '../types'
import { APPLY_GROUPS, LIVE, SAFETY, groupOf, isSafety, onlyThese, waits, type SettingKey } from './howSaves'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

describe('the transmit safety values', () => {
  const rust = readFileSync(resolve(root, 'src-tauri/src/lib.rs'), 'utf8')
  const list = /const STATION_TX_SAFETY: \[&str; (\d+)\] = \[([^\]]*)\]/.exec(rust)
  const keys = [...(list?.[2] ?? '').matchAll(/"(\w+)"/g)].map((m) => m[1])

  it('are read from the station: every one of its list but the exact licence class, which rides with the class', () => {
    expect(keys).toHaveLength(Number(list?.[1]) - 1)
  })

  it('each wait for their own Save, but a switch, which has no half-typed value', () => {
    // No control of its own on the page: the digital limit's box is the nearest.
    const NOT_ON_THE_PAGE = ['maxPowerAm']
    const stored = defaults as unknown as Record<string, unknown>
    const free = keys.filter((k) => !isSafety(k) && typeof stored[k] !== 'boolean')
    expect(free.filter((k) => !NOT_ON_THE_PAGE.includes(k) && k in stored)).toEqual([])
    expect(Object.keys(SAFETY).filter((k) => !keys.includes(k)), 'nothing is called safety that the station does not hold').toEqual([])
  })
})

describe("a radio's own fields", () => {
  // Saved like any other setting: nothing opens, closes or keys on them alone.
  const BY_ITSELF = [
    'ampFollowBand', 'ampTxDelayMs', 'flexNativePan', 'flexSpots', 'keepSetPower', 'logStationPowerWithAmp', 'nativeScope',
    'pcMic', 'pcMicDevice', 'pcMicGainDb', 'ratedWatts', 'ratedWattsTyped', 'tciPan', 'tciSpots', 'yaesuRfScope',
    // Not on the page.
    'rotctldPort',
  ]

  it('are each placed: with their group, live, or named here as saving by themselves', () => {
    const fields = Object.keys(radioPatch({}))
    expect(fields.length).toBeGreaterThan(30)
    expect(fields.filter((k) => !waits(k) && !LIVE.includes(k as SettingKey)).sort()).toEqual([...BY_ITSELF].sort())
  })
})

describe('the groups', () => {
  it('hold each setting once', () => {
    const all = [...Object.values(APPLY_GROUPS).flatMap((g) => Object.keys(g.keys)), ...Object.keys(SAFETY), ...LIVE]
    expect(all.filter((k, i) => all.indexOf(k) !== i)).toEqual([])
    expect(groupOf('serialPort')).toBe('radio')
    expect(groupOf('audioOut')).toBe('radio')
    expect(groupOf('opName')).toBeNull()
  })
})

describe('onlyThese', () => {
  it('sends what was asked for, and every other change as the station has it', () => {
    const saved = { serialPort: 'COM3', baud: 9600, opName: 'A' } as Settings
    const form = { serialPort: 'COM7', baud: 19200, opName: 'B', mygrid: 'EN52' } as Settings
    expect(onlyThese(form, saved, ['serialPort', 'baud', 'opName', 'mygrid'], ['opName'])).toEqual({ serialPort: 'COM3', baud: 9600, opName: 'B' })
  })
})

describe('a switch that sends what the station does to somebody else', () => {
  // Turned off, it stops at once: held for an Apply that never comes, it would go on sending. The Open Spotting Network's
  // are one table that waits to be turned on; off is their own road (SettingsPanel.waysout.test.tsx).
  const SENDS: SettingKey[] = [
    'aprsIsEnabled', 'aprsIsUplink', 'clublogUpload', 'cloudlogUpload', 'clusterEnabled', 'connectWeb', 'dxkeeperUploads',
    'eqslUpload', 'fdHostEnable', 'fdScoreboard', 'flexSpots', 'hrdLogging', 'hrdlogUpload', 'js8AprsRelay', 'js8SpotAprs',
    'lotwAutoUpload', 'n1mmUpload', 'n3fjpReportBand', 'n3fjpUpload', 'pskreporter', 'qrzAutoSync', 'qrzLogbookUpload',
    'remoteStream', 'tciServer', 'tciSpots', 'wrlUpload', 'wsjtxUdp',
  ]
  it('never waits for Apply', () => {
    expect(SENDS.filter(waits)).toEqual([])
  })
})
