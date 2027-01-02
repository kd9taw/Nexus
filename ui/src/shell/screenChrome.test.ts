// WHAT THE CHROME DRAWS ON EACH SCREEN, the whole table (screenChrome.ts `chromeFor`), computed for
// every section the registry knows.
//
// It replaces the lists App used to pass the top bar one prop at a time. Three things are held:
//   · THE TRANSMIT BUTTONS are in the second row on exactly the screens that have no cockpit strip of
//     their own, with two ruled exceptions (Conditions: no radio control at all; Satellites: the
//     bird's surfaces are the authority, so of the four its row has Stop TX alone). A screen added to
//     the registry lands in one list or the other here, on purpose, before it can ship without a stop line.
//   · THE SATELLITES SCREEN IS NOT HANDED THE DIGITAL FREQUENCY CONTROL. Operator field report: "my
//     dropdowns for frequencies are still showing FT8 frequencies under satellite": the bar's control
//     is fed the FT8 watering holes, so it offered 14.074 beside a bird on 435 MHz. Phone, CW, RTTY,
//     SSTV and APRS each own their frequency surface the same way; so does Satellites.
//   · THE MODE TIER, THE Tx CYCLE AND THE SLOT TIMING (slot clock, Sync, DT) are in the row wherever
//     the top bar drew them: whole on Tempo, and compact on the screens with the four transmit buttons.
//     FT (Operate) draws its tier in its radio line and its period in its strip, so its row keeps the
//     countdown (#603: 1.25.1 drew it large in the top bar), the clock check, Repair clock and DT.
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

  it('the four transmit buttons: the thirteen screens without a cockpit, Conditions and Satellites aside', () => {
    expect(where((v) => chromeFor(v).txCluster)).toEqual([
      'awards', 'calendar', 'card', 'dxped', 'fieldDay', 'logbook', 'mail', 'memories', 'needed', 'pota', 'program', 'settings', 'spots', 'stats',
    ])
  })

  it('Stop TX alone at the right end of the row: Satellites, and no other screen', () => {
    expect(where((v) => chromeFor(v).stopTx)).toEqual(['sats'])
  })

  it('every screen is one of: a cockpit (its own strip), a row with the four buttons, a row with Stop TX alone, or the ruled exception', () => {
    for (const v of SCREENS) {
      const kinds = [COCKPITS.has(v), chromeFor(v).txCluster, chromeFor(v).stopTx, v === 'connect'].filter(Boolean)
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
    // The board tools' place: the FT screens, the screens drawn in a board frame beside them, and Satellites' own board.
    expect(where((v) => chromeFor(v).boardTools)).toEqual(['aprs', 'chat', 'cw', 'js8', 'jtty', 'operate', 'phone', 'psk', 'rtty', 'sats', 'sstv'])
  })

  it('the mode tier and the Tx cycle are in the row wherever the top bar drew them, except on FT, whose radio line and strip carry them', () => {
    expect(where((v) => chromeFor(v).tierTools)).toEqual(where((v) => (chromeFor(v).ft || chromeFor(v).txCluster) && v !== 'operate'))
    for (const v of ['operate', 'phone', 'cw', 'sstv', 'sats', 'connect'] as View[]) expect(chromeFor(v).tierTools, v).toBe(false)
    expect(chromeFor('chat').tierTools).toBe(true)
    expect(chromeFor('logbook').tierTools).toBe(true)
  })

  it('the slot timing (the countdown, the clock check, Repair clock, DT) stays wherever the top bar drew it, FT included (#603)', () => {
    expect(where((v) => chromeFor(v).slotTiming)).toEqual(where((v) => chromeFor(v).ft || chromeFor(v).txCluster))
    expect(where((v) => chromeFor(v).slotTiming && !chromeFor(v).slotCountdown)).toEqual([])
    expect(chromeFor('operate').slotCountdown).toBe(true)
    expect(chromeFor('chat').slotCountdown).toBe(true)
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
