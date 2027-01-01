// @vitest-environment jsdom
// Every retune a window sends names the receiver that window showed when the operator acted (#698):
// on a radio with two receivers, a press of the other one at the radio reaches the station before any
// window, and a retune computed from the old receiver's dial must not land on the new one. The
// station drops one that names a receiver no longer selected. The Rust side of each command takes
// `seen_receiver`, and the two lists are held together here, so a tuning command added on one side
// only fails this file.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import { createElement } from 'react'
import * as api from './api'
import { useShownReceiver } from './shownReceiver'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

let sent: [string, Record<string, unknown> | undefined][] = []
beforeEach(() => {
  sent = []
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args?: Record<string, unknown>) => {
      sent.push([cmd, args])
      return undefined
    },
  }
})
afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

/** A window root that shows `receiver`, as App and DetachedPanel do from their snapshot. */
function shows(receiver: 'main' | 'sub' | null) {
  function Root() {
    useShownReceiver(receiver)
    return null
  }
  render(createElement(Root))
}

/** Each command that tunes, by the function every screen sends it through. */
const RETUNE_CALLS: [string, () => Promise<unknown>][] = [
  ['aprs_tune', () => api.aprsTune(144.39)],
  ['click_tci_spot', () => api.clickTciSpot('K1ABC', 14.025)],
  ['freq_marker_qsy', () => api.freqMarkerQsy(1)],
  ['js8_hop_answer', () => api.js8HopAnswer(true)],
  ['js8_qsy_to_centre', () => api.js8QsyToCentre()],
  ['pick_band', () => api.pickBand('40m', 'cw')],
  ['repeater_tune', () => api.repeaterTune(146.94, 'minus', 600_000, 100)],
  ['select_freedv', () => api.selectFreedv(true)],
  ['set_area', () => api.setArea('dx')],
  ['set_frequency', () => api.setFrequency(14.2501, '20m', 'USB')],
  ['set_mode', () => api.setMode('qso-monitor')],
  ['set_operating_mode', () => api.setOperatingMode('phone', true)],
  ['set_sat_transponder', () => api.setSatTransponder('ISS', 0)],
  ['set_sideband_override', () => api.setSidebandOverride('LSB')],
  ['set_split', () => api.setSplit(14.255)],
  ['set_tier', () => api.setTier('FT4')],
  ['sstv_tune', () => api.sstvTune(14.23, '20m', 'USB')],
  ['sstv_tune_on_open', () => api.sstvTuneOnOpen(14.23, '20m', 'USB')],
  ['sstv_tune_recall', () => api.sstvTuneRecall(14.23, '20m', 'USB')],
  ['tune_channel', () => api.tuneChannel(145.8, '2m', 'FM')],
  ['work_spot', () => api.workSpot('cw', 14.025, '20m', 'K1ABC')],
  ['work_spot_recall', () => api.workSpotRecall('cw', 14.025, '20m')],
]

describe('a retune names the receiver its window shows', () => {
  it('covers every command in RETUNES, through its own function', () => {
    expect(RETUNE_CALLS.map(([cmd]) => cmd).sort()).toEqual([...api.RETUNES].sort())
  })

  for (const [cmd, call] of RETUNE_CALLS) {
    it(`${cmd} names the receiver on screen now`, async () => {
      shows('sub')
      await call().catch(() => {})
      shows('main')
      await call().catch(() => {})
      expect(sent.map(([c]) => c)).toEqual([cmd, cmd])
      expect(sent.map(([, a]) => a?.seenReceiver)).toEqual(['sub', 'main'])
    })
  }

  it('says nothing on a radio that names no receiver, and nothing for a command that does not tune', async () => {
    shows(null)
    await api.setFrequency(14.2501, '20m', 'USB')
    shows('sub')
    await api.getSnapshot()
    await api.setRit(100).catch(() => {})
    expect(sent.map(([c, a]) => [c, a?.seenReceiver])).toEqual([
      ['set_frequency', undefined],
      ['get_snapshot', undefined],
      ['set_rit', undefined],
    ])
    expect(sent[0][1]).toEqual({ dialMhz: 14.2501, band: '20m', mode: 'USB' })
  })
})

/** The Tauri commands that take `seen_receiver`, read from the Rust source as text. */
function rustRetunes(): string[] {
  const here = dirname(fileURLToPath(import.meta.url))
  const names: string[] = []
  for (const file of ['lib.rs', 'freq_markers.rs']) {
    const src = readFileSync(resolve(here, '../../src-tauri/src', file), 'utf8')
    for (const m of src.matchAll(/#\[tauri::command[^\]]*\]\s*(?:(?:#\[[^\]]*\]|\/\/[^\n]*)\s*)*(?:pub\s+)?(?:async\s+)?fn\s+([a-z0-9_]+)\(([^)]*)\)/g)) {
      if (/\bseen_receiver:\s*Option<String>/.test(m[2])) names.push(m[1])
    }
  }
  return names.sort()
}

describe('the station side', () => {
  it('takes seen_receiver in exactly the commands RETUNES names', () => {
    const rust = rustRetunes()
    expect(rust.length).toBeGreaterThan(0) // the reader found something: a control on the regex itself
    expect(rust).toEqual([...api.RETUNES].sort())
  })
})
