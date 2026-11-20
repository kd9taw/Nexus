// WHAT THE CHROME DRAWS ON EACH SCREEN, the whole table (screenChrome.ts `chromeFor`), computed for
// every section the registry knows.
//
// It replaces the lists App used to pass the top bar one prop at a time. Three things are held:
//   · THE TRANSMIT BUTTONS are in the second row on exactly the screens that have no cockpit strip of
//     their own, with the two ruled exceptions (Conditions: no radio control at all; Satellites: the
//     bird's surfaces are the authority). A screen added to the registry lands in one list or the
//     other here, on purpose, before it can ship without a stop line.
//   · THE SATELLITES SCREEN IS NOT HANDED THE DIGITAL FREQUENCY CONTROL. Operator field report: "my
//     dropdowns for frequencies are still showing FT8 frequencies under satellite": the bar's control
//     is fed the FT8 watering holes, so it offered 14.074 beside a bird on 435 MHz. Phone, CW, RTTY,
//     SSTV and APRS each own their frequency surface the same way; so does Satellites.
//   · THE MODE TIER, THE Tx CYCLE AND THE SLOT TIMING (slot clock, Sync, DT) are in the row wherever
//     the top bar drew them: whole on Operate and Tempo, and compact on the screens with the four
//     transmit buttons.
import { describe, it, expect } from 'vitest'
import { sectionFeatures, type View } from '../features/registry'
import { ALARM_CELL_VIEWS } from '../features/alarmCellViews'
import { COCKPITS, chromeFor } from './screenChrome'

const SCREENS = sectionFeatures()
  .filter((f) => f.view !== undefined)
  .map((f) => f.id as View)
const where = (pick: (v: View) => boolean) => SCREENS.filter(pick).sort()

describe('the chrome, screen by screen', () => {
  it('control: the table is asked about every screen of the app', () => {
    expect(SCREENS.length).toBeGreaterThan(20)
    expect(SCREENS).toEqual(expect.arrayContaining(['operate', 'connect', 'logbook', 'sats', 'settings', 'fieldDay']))
  })

  it('the four transmit buttons: the eleven screens without a cockpit, Conditions and Satellites aside', () => {
    expect(where((v) => chromeFor(v).txCluster)).toEqual([
      'awards', 'dxped', 'fieldDay', 'logbook', 'memories', 'needed', 'pota', 'program', 'settings', 'spots', 'stats',
    ])
  })

  it('every screen is one of: a cockpit (its own strip), a row with the four buttons, or a ruled exception', () => {
    for (const v of SCREENS) {
      const kinds = [COCKPITS.has(v), chromeFor(v).txCluster, v === 'connect' || v === 'sats'].filter(Boolean)
      expect(kinds, `${v} has no stop line the table knows of, or two`).toHaveLength(1)
    }
    // The Contest screen is the setup, score and log screen, not a cockpit: its stop is the row's.
    expect(COCKPITS.has('fieldDay')).toBe(false)
    expect(chromeFor('fieldDay').txCluster).toBe(true)
  })

  it('the cockpits are the screens whose strip draws the alarm cell, so the bar’s lane may be cut there and only there', () => {
    expect([...COCKPITS].sort()).toEqual([...ALARM_CELL_VIEWS].sort())
    expect(where((v) => chromeFor(v).alarmCell)).toEqual([...COCKPITS].sort())
  })

  it('the second row is on every screen but Conditions', () => {
    expect(where((v) => !chromeFor(v).row)).toEqual(['connect'])
    // No row, so nowhere for the four buttons: Conditions is stopped by Esc or by leaving it.
    expect(chromeFor('connect').txCluster).toBe(false)
  })

  it('the FT screens, whose row carries the mode tier, the Tx cycle and the slot timing whole, are Operate and Tempo alone', () => {
    expect(where((v) => chromeFor(v).ft)).toEqual(['chat', 'operate'])
  })

  it('the mode tier, the Tx cycle and the slot timing are in the row wherever the top bar drew them: the FT screens and the screens with the four buttons', () => {
    expect(where((v) => chromeFor(v).tierTools)).toEqual(where((v) => chromeFor(v).ft || chromeFor(v).txCluster))
    for (const v of ['phone', 'cw', 'sstv', 'sats', 'connect'] as View[]) expect(chromeFor(v).tierTools, v).toBe(false)
    expect(chromeFor('logbook').tierTools).toBe(true)
  })

  it('the bar’s dial is the frequency CONTROL only where no screen surface owns the frequency', () => {
    const owns = where((v) => !chromeFor(v).dialControl)
    // Every cockpit has its own; Satellites has the bird's; Conditions has no radio control.
    expect(owns).toEqual([...COCKPITS, 'connect', 'sats'].sort())
    expect(chromeFor('sats').dialControl, 'Satellites is handed the FT8 band menu').toBe(false)
    expect(chromeFor('sats').ft, 'Satellites draws slot-sync furniture').toBe(false)
    expect(chromeFor('logbook').dialControl).toBe(true)
  })
})
