// @vitest-environment jsdom
//
// THE STOP LINE, AT THE WIRE — does pressing the control actually SEND anything?
//
//   THE OPERATOR MUST NEVER BE UNABLE TO STOP A TRANSMISSION.
//
// `features/panelState.test.ts` checks the NAMES in every pane vocabulary.
// `components/stop-line.test.tsx` checks that every stop control is still ON SCREEN and no
// more disabled than it was, with every ⊞ id hidden.
//
// NEITHER CAN SEE A STOP CONTROL THAT IS PRESENT, ENABLED AND INERT, and that is written into
// both of their headers rather than guarded. It was measured three times before this file
// existed:
//   · `onClick={() => {}}` on CockpitHeader's Stop TX  — the stop of six cockpits — 0 failures
//     across 5253 tests.
//   · the same on CockpitHeader's Tune                 — which KEYS A CARRIER — 0 failures.
//   · `handleHaltTx` in App.tsx emptied                — Operate's Stop TX — 92/92 Operate and
//     stop-line tests still green.
// The cause is structural, not an oversight in any one suite: all 393 cockpit tests do
// `vi.mock('../api')`, which auto-stubs every export, so no test in the tree has ever watched a
// command LEAVE the UI. A census of click→api assertions across ui/src found stopCw 0, setTune 0,
// pskStop 0, stopVoice 0.
//
// SO THIS FILE MOCKS AT THE BRIDGE, NOT AT THE MODULE. `./api` is the REAL module; what is
// replaced is `window.__TAURI_INTERNALS__.invoke` (api.ts's `bridge()`), with a recorder. Every
// assertion below is about the command NAME and the ARGUMENT OBJECT that reached the IPC boundary
// — the same bytes the Rust command would have been handed. A handler that no longer calls its
// api wrapper, an api wrapper pointed at a renamed command, or an argument key that drifted, all
// go red here and only here.
//
// WHY THE REAL App AND NOT THE COCKPIT COMPONENTS. Three of the census's controls are not wired
// inside their cockpit at all — Operate's Stop TX, its Tune and its Esc run through props App
// passes (`handleHaltTx`, `handleSetTune`), which is exactly where the third mutation lived. A
// cockpit-level mount would have proven the prop was called and missed it.
//
// WHAT IS ASSERTED, per control: the EXACT sequence of transmit-path commands the click produced,
// in order, with their arguments. Not "halt_tx was called at some point" — the whole sequence,
// so a stop that fires an extra key-down, or fires its verbs in the wrong order, is also caught.
// Polling traffic (get_snapshot at 300 ms, the per-mode state polls at 2 Hz) is filtered out by
// TX_VERBS; nothing else is.
//
// THE LAST TEST closes the other half of the wire: every command name this file observed must
// exist as a `#[tauri::command] fn <name>` in src-tauri/src/lib.rs, with a parameter for every
// argument key. A UI that serialises `set_tune` at a backend that renamed it is a dead stop
// control that no UI test can see.
//
// WHAT THIS FILE DOES NOT COVER, and why — the census in CLAUDE.md names three kinds that the
// other sweeps call "census-only by construction". Two of them ARE reachable from here and are
// covered below; the third is not, and stays uncovered:
//   · KEYBOARD-ONLY STOPS — COVERED. Phone's Space and every screen's Esc are `window` listeners,
//     and a real App mount has a real `window`: Operate's, CW's, RTTY's, PSK's and JS8's are the
//     cockpits' own; Tempo's, Phone's, SSTV's, APRS's and Satellites' are App's. They are
//     census-only for stop-line.test.tsx because that file finds BUTTONS BY ACCESSIBLE NAME;
//     nothing about them resists a bridge-level check, and the Esc census near the end of this
//     file presses Esc on every section in the registry.
//   · CONDITIONALLY RENDERED — COVERED. RTTY's sequencer Abort renders only inside
//     `{auto && seqState !== 'idle'}`; both flags come from the `get_rtty_state` poll, so the
//     bridge fixture puts the cockpit in that state and the button is on screen.
//   · SSTV's keyboard stop is App's Esc; the only Escape in SstvView itself is a React
//     `onKeyDown` on the preview that deselects an overlay item, and it still does.
// Genuinely out of reach: nothing on the census. Two deliberate omissions, both OFF it: APRS
// renders no stop BUTTON (its stops are the TX latch and Esc), and the header's ATU —
// which keys the RIG's own tuning carrier, bounded by the rig — is not a stop control and renders
// only when `radio.atu != null`, which this fixture does not set.
// What this file still does NOT prove is what the BACKEND does with the command — `halt_tx`
// reaching the bridge is not `halt_tx` unkeying a rig. That is the transmit-safety invariants'
// territory and belongs to the Rust suites.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, waitFor, fireEvent, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { EN } from './i18n'
import type { AppSnapshot } from './types'
import App from './App'
import { loadMailDev } from './features/mailDev'
import { mailDev } from './api'
import { installStreamInput } from './remote-native/stream-input'
import { allFeatureIds, featureById, sectionFeatures, type View } from './features/registry'
import defaultSettings from './components/__fixtures__/defaultSettings.json'
import { LOCAL_CLOCK_STORAGE_KEY } from './useLocalClock'
import { pastTheSwitch } from './components/ConnectView.testkit'

// A 30 s budget for every test and hook here, for the machine and not for the checks. Each test mounts the real App, and
// in three full-suite runs on a loaded box (2026-09-29 and 30) vitest's default budgets ran out with nothing wrong: "Test
// timed out in 5000ms" on RTTY's latch, RTTY's Auto toggle and JS8's Tune, and "Hook timed out in 10000ms" on the mount
// before RTTY's Tune and Esc and JS8's Esc. No assertion, fixture or wait below is changed: a stop that stops reaching
// the wire still fails at its own assertion, well inside the budget.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// ── the recorder ────────────────────────────────────────────────────────────────────────────
type BridgeCall = { cmd: string; args?: Record<string, unknown> }
const bridgeCalls: BridgeCall[] = []

/** The transmit-path commands. Everything else on the wire is polling, and is filtered out —
 *  this list is what the assertions below are ABOUT, so a new stop verb belongs here the day it
 *  is added or its test will silently assert an empty sequence. */
const TX_VERBS = new Set([
  'halt_tx',
  'stop_cw',
  'set_ptt',
  'set_tune',
  'set_tx_enabled',
  'rtty_stop',
  'rtty_set_auto',
  'rtty_auto_abort',
  'psk_stop',
  'sstv_stop',
  'stop_voice',
  'atu_tune',
  'arm_stream_mic',
  'release_stream_mic',
  // The digital frames' senders (the frames' sweep below).
  'set_chat_cq',
  'resume_chat_cq',
  'send_message',
  'broadcast',
  'set_beacon',
  'qsy_set_enabled',
  'set_hold_tx_freq',
  'resend_chat',
  'set_tx_level',
  'aprs_send_beacon',
  'aprs_send_message',
  'js8_send',
])

/** Every transmit-path command since `mark`, rendered as `cmd` or `cmd {"key":value}` — the
 *  argument object is part of the assertion, because the key names ARE the wire contract. */
function firedSince(mark: number): string[] {
  return bridgeCalls
    .slice(mark)
    .filter((c) => TX_VERBS.has(c.cmd))
    .map(({ cmd, args = {} }) => {
      // A transmit call's number (`api.numbered`) says which call it was, not what it asked for.
      const said = JSON.stringify({ ...args, page: undefined, nth: undefined })
      return said === '{}' ? cmd : `${cmd} ${said}`
    })
}
const mark = (): number => bridgeCalls.length

/** Click and return the transmit-path commands that click produced. */
async function fire(action: () => void): Promise<string[]> {
  const m = mark()
  fireEvent.click(document.body) // flush any pending focus work; never a TX verb
  action()
  await waitFor(() => expect(bridgeCalls.length).toBeGreaterThan(m))
  return firedSince(m)
}

// ── the snapshot the app boots on ───────────────────────────────────────────────────────────
// txAllowed + txEnabled are both TRUE on purpose: Tune is `disabled={!control || !txAllowed}`,
// and Phone's `key(true)` diverts to set_tx_enabled and never reaches set_ptt when TX is off.
// `transmitting` stays FALSE because that is the slot-TX flag alone — CockpitHeader draws the
// TX-enable latch as a *span* while it is true, and in RTTY/SSTV that latch IS a stop control.
// THE TUNE CARRIER IS STATEFUL IN THE FAKE BACKEND, and that is the point of the second half of
// every Tune test: a dead Tune never keys, but a Tune whose OFF-click is dead leaves the rig
// keyed into a dummy load until the tune watchdog expires. The two clicks are different code
// paths — `onTune(!radio.tuning)` — so only a backend that remembers can exercise both.
let tuning = false
/** The radio's tuner as the snapshot reports it: absent (no tuner, the default every screen above boots on), or there
 *  and bypassed (`false`), for the frames' ATU and APRS's Tune, which App hands the strip only with a tuner. */
let atuAnswer: boolean | undefined = undefined
/** Fields laid over every snapshot the fake backend answers (Tempo's CQ run state, its picked station). */
let snapOver: Record<string, unknown> = {}
/** What `get_settings` answers. Null (no settings file) everywhere but the one screen that needs a
 *  switch in it: Field Day is drawn only with its master switch (`fdActive`) on. */
let settingsAnswer: unknown = null

const snapshot = {
  mycall: 'KD9TAW',
  mygrid: 'EN52',
  mode: 'Normal',
  radio: {
    dialMhz: 14.078,
    band: '20m',
    catOk: true,
    sideband: 'USB',
    transmitting: false,
    txEnabled: true,
    txAllowed: true,
    tuning: false,
    rxOffsetHz: 1500,
    txOffsetHz: 1500,
    txLevel: 0.5,
    slot: 0,
  },
  aiCw: { enabled: false, status: '', text: '' },
  link: {
    tier: 'Ft8',
    periodSecs: 15,
    snrDb: -8,
    dtSec: 0.1,
    freqHz: 1500,
    rv: 0,
    state: 'idle',
    quality: 1,
  },
  stations: [],
  conversations: [],
  activePeer: null,
  qso: null,
  fieldDay: null,
  recentDecodes: [],
  harqRescues: 0,
} as unknown as AppSnapshot

// RTTY: `sending` enables the dock's Esc/Stop macro (`disabled={!(sending || latched)}`), and
// auto + a non-idle seqState are what put the SEQUENCER ABORT on screen at all.
const rttyState = {
  armed: true,
  afcHz: 0,
  afcLocked: false,
  text: '',
  charConf: [],
  baud: 45.45,
  shiftHz: 170,
  markHz: 2125,
  spaceHz: 2295,
  sending: true,
  latched: false,
  backend: 'afsk',
  auto: true,
  seqState: 'cq',
  netHz: 2125,
}
const pskState = { text: '', sending: true, latched: false, netHz: 1000, mode: 'BPSK31', afcHz: 0, armed: true }
// CwCockpit reads `decoded.text.slice(...)` on every render, so the CW decode poll must answer
// the WHOLE DTO — a partial one takes the cockpit down through its ErrorBoundary and the stop
// controls are never mounted at all.
const cwDecodeResult = {
  text: '',
  wpm: 20,
  sent: [] as string[],
  keyerError: null as string | null,
  candidates: [] as { call: string; best: boolean }[],
  rst: null as string | null,
  name: null as string | null,
  state: 'listening',
  headline: '',
  prompt: '',
  recommended: null as string | null,
  workedCall: null as string | null,
}
const sstvState = { sending: true, rxLine: 0, txLine: 0 }
// JTTY's receive state, whole: the cockpit reads its lines and Rx/F Tol on every render.
const jttyState = { armed: true, rxHz: 1500, ftolHz: 20, lowHz: 200, highHz: 3000, lines: [], heard: [], notice: null }
const js8State = {
  speed: 'normal',
  rxSpeeds: 15,
  txEnabled: false,
  sending: false,
  hbOn: false,
  hbNextAtMs: null,
  hbIntervalMin: 0,
  autoreply: true,
  relay: true,
  hbAck: false,
  armed: { autoreply: false, relay: false, hbAck: false, hb: false },
  idleMinutes: 0,
  idleLimitMin: 60,
  idleTripped: false,
  activity: [],
  stations: [],
  inbox: [],
  queue: [],
  pendingReply: null,
  lastError: null,
}

/** The fake backend. Only the commands the shell needs a SHAPE from are listed; everything else
 *  answers `{}`, which every remaining caller tolerates. The transmit-path commands answer a
 *  snapshot or their mode state exactly as the real ones do, so a stop's `.then(setX)` lands. */
function respond(cmd: string, args?: Record<string, unknown>): unknown {
  if (cmd === 'set_tune') tuning = args?.on === true
  if (/^(get_snapshot|set_tune|halt_tx|stop_cw|set_ptt|set_tx_enabled|set_operating_mode|set_area|atu_tune|stop_voice|set_hold_tx_freq|set_chat_cq|resume_chat_cq|send_message|broadcast|set_beacon|qsy_set_enabled|aprs_tune|select_peer|resend_chat|set_tx_level)$/.test(cmd)) {
    const radioOver = (snapOver.radio ?? {}) as Record<string, unknown>
    return { ...snapshot, ...snapOver, radio: { ...snapshot.radio, ...radioOver, tuning, ...(atuAnswer === undefined ? {} : { atu: atuAnswer }) } }
  }
  if (/^(get_rtty_state|rtty_)/.test(cmd)) return rttyState
  if (/^(get_psk_state|psk_)/.test(cmd)) return pskState
  if (/^(get_jtty_state|jtty_)/.test(cmd)) return jttyState
  if (/^(get_sstv_state|sstv_)/.test(cmd)) return sstvState
  if (/^(get_js8_state|js8_)/.test(cmd)) return js8State
  if (/^(cw_decode|get_cw_state)$/.test(cmd)) return cwDecodeResult
  // A press through the stream arms the streamed operator's microphone over: the station armed it.
  if (cmd === 'arm_stream_mic') return true
  if (cmd === 'release_stream_mic') return null
  // APRS reads its roster, what it has heard, its decoder's health and the internet feed's status on
  // mount, in these shapes: a `{}` roster takes the view down through its ErrorBoundary.
  if (cmd === 'get_aprs_stations') return { stations: [], ttlMin: 60, fadeAfterMin: 30 }
  if (cmd === 'get_aprs_heard') return []
  if (cmd === 'get_aprs_health') {
    return { arm: 'auto', audioPeak: 0, lastAudioUnix: null, drains: 0, framesSeen: 0, framesDecoded: 0, lastDecodeUnix: null,
      lastFrameSeenUnix: null, framePeak: 0, maxFramePeak: 0, frameClippedSamples: 0, radioName: '', bandRadioCount: 1 }
  }
  if (cmd === 'get_aprs_is_status') {
    return { enabled: false, connected: false, verified: false, packets: 0, lastPacketUnix: null, uplinkEnabled: false, uploaded: 0,
      gateRejected: 0, lastReject: null }
  }
  if (cmd === 'aprs_auto_arm') return true
  if (cmd === 'get_aprs_tx_notice') return null
  // The POTA/SOTA board reads a list of spots; without one it crashes and draws nothing.
  if (cmd === 'get_ota_spots') return []
  if (cmd === 'get_awards') return { achievements: [] }
  if (cmd === 'get_journey') return { firsts: [], feats: [], ladders: [] }
  if (cmd === 'app_version') return '0.0.0-test'
  if (cmd === 'radio_launch_info') return { showPicker: false }
  if (/^(get_band_plan|get_licensed_band_plan|log_operators|log_activations|get_all_spots|get_need_alerts|get_dxped_windows|get_sat_schedule|get_voice_messages|get_log)$/.test(cmd)) return []
  if (cmd === 'get_settings') return settingsAnswer
  if (/^(get_propagation|get_fd_ruleset|get_feed_health|get_xray_now|sat_track_status|get_iss_pass|get_tle_status|get_kp_forecast|check_for_update)$/.test(cmd)) return null
  // Connect's own feeds, in the shapes its panes read (ConnectView.panes.test.tsx answers the same
  // ones): a `{}` takes the view down through its ErrorBoundary, and Connect is never drawn at all.
  if (cmd === 'get_band_outlook') return { bands: [], asOf: 0 }
  if (cmd === 'get_space_wx_scales') return [null, []]
  if (/^(get_kc2g_muf|get_ota_map_spots|get_contests)$/.test(cmd)) return []
  if (/^(get_getting_out|get_path_outlook|get_aurora|get_declination|get_pca|get_satellites|get_log_stats)$/.test(cmd)) return null
  // The log's questions go unanswered, as the whole-log read (answered `{}`) did: no view here
  // needs the log, and `{}` is no answer to any of them.
  if (cmd === 'ask_log') throw new Error('no log in this test')
  // A computer running its own station: the backend answers None, and the banner asks once. The
  // catch-all's `{}` would read as driving a remote station, asked every half second.
  if (cmd === 'client_status') return null
  if (cmd === 'get_credentials_status' || cmd === 'winlink_mailbox_list') return []
  // Mail is hidden from every station unless Nexus was started with NEXUS_MAIL_DEV=1: these launches
  // are, so the Mail screen's stop is still swept.
  if (cmd === 'mail_dev') return true
  return {}
}

beforeEach(() => {
  localStorage.clear()
  pastTheSwitch()
  localStorage.setItem('nexus.shell.betasAnswered', '1') // past the question about beta versions
  bridgeCalls.length = 0
  tuning = false
  atuAnswer = undefined
  snapOver = {}
  settingsAnswer = null
  // THE WHOLE POINT OF THIS FILE: the real `./api` module, a fake bridge under it.
  window.__TAURI_INTERNALS__ = {
    invoke: async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      bridgeCalls.push({ cmd, args })
      return respond(cmd, args) as T
    },
  }
  // Every cockpit section on, and a stored feature state so `firstRun` is false (the setup
  // wizard would otherwise cover the screen on a fresh localStorage).
  localStorage.setItem(
    'nexus.features.v1',
    JSON.stringify({
      profile: 'custom',
      enabled: { operate: true, phone: true, cw: true, rtty: true, psk: true, sstv: true, js8: true },
    }),
  )
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  delete window.__TAURI_INTERNALS__
})

/** Mount the real App on `view` and wait for the boot snapshot — before it lands App renders
 *  only "Connecting to Nexus…", and every query below would find nothing. */
async function mountOn(view: string, area: 'dx' | 'msg' = 'dx'): Promise<void> {
  localStorage.setItem('nexus.workspace', area)
  window.location.hash = `#${view}`
  // main.tsx's boot step: these launches carry NEXUS_MAIL_DEV=1 (the bridge answers `mail_dev`).
  if (view === 'mail') await loadMailDev(mailDev)
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull(), { timeout: 10_000 })
}

/** A button by accessible name, restricted to what is actually ON SCREEN — every cockpit stays
 *  mounted in a `hidden` keep-alive host, so a bare query can return a control the operator
 *  cannot see (and whose handlers are bound to a different view). */
function onScreenButton(name: RegExp): HTMLButtonElement {
  const hits = screen
    .getAllByRole('button', { name, hidden: true })
    .filter((el) => el.closest('[hidden]') == null) as HTMLButtonElement[]
  expect(hits, `no on-screen button matching ${name}`).toHaveLength(1)
  return hits[0]
}

/** Tune keys the carrier AND drops it again. Both halves matter, and the second one more: a dead
 *  ON-click is a button that does nothing, a dead OFF-click leaves the rig KEYED until the tune
 *  watchdog expires. They are different code paths (`onTune(!radio.tuning)`), so both are driven. */
async function expectTuneKeysAndUnkeys(find: () => HTMLButtonElement): Promise<void> {
  expect(find().disabled, 'Tune is disabled with txAllowed set').toBe(false)
  expect(await fire(() => fireEvent.click(find()))).toEqual(['set_tune {"on":true}'])
  await waitFor(() => expect(find().getAttribute('aria-pressed')).toBe('true'))
  expect(await fire(() => fireEvent.click(find()))).toEqual(['set_tune {"on":false}'])
}

const STOP_TX = /^stop tx$/i
const TUNE = /^tune$|^tuning…$/i
// The TX strip's latch, in FT's words since 2026-10-01 (the header's read "▼ TX On" / "■ TX Off").
const TX_LATCH = /^tx on$|^tx off$/i

// ── Space and the ⊞ menu (Phone) ────────────────────────────────────────────────────────────
const SPACE = { code: 'Space', key: ' ' }

/** Phone's ⊞ Panels, opened; returns the popover on screen. */
async function openPanels(): Promise<HTMLElement> {
  fireEvent.click(onScreenButton(/^⊞ panels/i))
  return waitFor(() => {
    const pop = [...document.querySelectorAll<HTMLElement>('.panels-menu-pop')].find((p) => p.closest('[hidden]') == null)
    expect(pop, 'the ⊞ popover did not open').toBeDefined()
    return pop!
  })
}

/** The first button in the ⊞ popover that can act. Phone stands in its board frame, whose ⊞ Panels has no
 *  Arrange grid (the board places the panes): its live buttons are Reset, and Undo once there is something to
 *  undo. A disabled button takes no focus and no key, so pressing one would prove nothing. */
function liveMenuButton(pop: HTMLElement): HTMLButtonElement {
  const b = [...pop.querySelectorAll<HTMLButtonElement>('button')].find((x) => !x.disabled)
  expect(b, 'no live ⊞ button: these tests would be pressing nothing').toBeDefined()
  return b!
}

/** What an action put on the transmit path, when the right answer may be NOTHING. `fire` waits
 *  for a command and would time out on a silent action. The key handlers call the api
 *  synchronously, so a short settle is enough; the mutation controls in the L3 report show this
 *  sees a send when there is one. */
async function sentBy(action: () => unknown): Promise<string[]> {
  const m = mark()
  await action()
  await new Promise((r) => setTimeout(r, 30))
  return firedSince(m)
}

/** Space pressed and released on a focused control, the way a browser delivers it: keydown, a
 *  moment held, keyup. jsdom performs no default actions, so the click a browser gives a focused
 *  button for an UNCANCELLED Space is dispatched here. Returns whether the control was pressed
 *  (Chrome's own activation is measured in the L3 report). */
async function spaceOn(el: HTMLElement): Promise<boolean> {
  el.focus()
  const down = fireEvent.keyDown(el, SPACE)
  await new Promise((r) => setTimeout(r, 10))
  const up = fireEvent.keyUp(el, SPACE)
  if (down && up) fireEvent.click(el)
  return down && up
}

/** Whether Phone's stored record has a pane hidden: what a ⊞ tick, Undo and Reset each change. */
const phoneHides = (id: string): boolean => JSON.parse(localStorage.getItem('nexus.panels.phone.main') ?? 'null')?.state?.[id] === 'removed'

// ────────────────────────────────────────────────────────────────────────────────────────────
describe('Phone', () => {
  beforeEach(() => mountOn('phone'))

  it('Stop TX sends halt_tx', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(STOP_TX)))).toEqual(['halt_tx'])
  })

  it('Tune keys the carrier and drops it again', async () => {
    await expectTuneKeysAndUnkeys(() => onScreenButton(TUNE))
  })

  it('PTT keys on press and UNKEYS on release', async () => {
    const ptt = document.querySelector('.ph-ptt') as HTMLButtonElement
    expect(ptt, 'the PTT button is not on screen').not.toBeNull()
    expect(ptt.disabled, 'PTT is disabled with txAllowed set').toBe(false)
    expect(await fire(() => fireEvent.pointerDown(ptt))).toEqual(['set_ptt {"on":true}'])
    expect(await fire(() => fireEvent.pointerUp(ptt))).toEqual(['set_ptt {"on":false}'])
  })

  it('the Space bar keys and unkeys (the keyboard-only stop)', async () => {
    // `e.code`, not `e.key` — PhoneCockpit matches on the physical key.
    expect(await fire(() => fireEvent.keyDown(window, { code: 'Space', key: ' ' }))).toEqual([
      'set_ptt {"on":true}',
    ])
    expect(await fire(() => fireEvent.keyUp(window, { code: 'Space', key: ' ' }))).toEqual([
      'set_ptt {"on":false}',
    ])
  })

  // SPACE INSIDE THE ⊞ MENU (layout L3, ruling R7). Space is this cockpit's talk key on every
  // target but a field. Inside the ⊞ Panels popover it presses the focused control instead, as
  // Space does everywhere else in a browser: the ⊞ ticks, Undo and Reset (in the board frame the board
  // places the panes, so there is no Arrange grid). ONLY THE PRESS is exempt. The release still asks one question, "are we keyed?", so
  // an over keyed from outside the menu unkeys wherever focus has gone by the release
  // (an unkey a guard can swallow is a stuck transmitter).
  describe('Space inside the ⊞ menu presses the menu, never the transmitter', () => {
    it('a ⊞ tick, Undo and Reset each act, and nothing reaches the transmit path', async () => {
      const pop = await openPanels()
      let pressed = false
      const tick = () => within(pop).getByRole('checkbox', { name: 'Receiver' })
      expect(await sentBy(async () => (pressed = await spaceOn(tick()))), 'Space on a ⊞ tick').toEqual([])
      expect(pressed, 'Space on a ⊞ tick was cancelled').toBe(true)
      expect(phoneHides('receiver'), 'the tick did not hide the pane').toBe(true)
      const undo = within(pop).getByRole('button', { name: 'Undo last change' })
      expect(await sentBy(async () => (pressed = await spaceOn(undo))), 'Space on Undo').toEqual([])
      expect(pressed, 'Space on Undo was cancelled').toBe(true)
      expect(phoneHides('receiver'), 'Undo did not take the tick back').toBe(false)
      await spaceOn(tick())
      expect(phoneHides('receiver')).toBe(true)
      const reset = within(pop).getByRole('button', { name: 'Reset layout' })
      expect(await sentBy(async () => (pressed = await spaceOn(reset))), 'Space on Reset').toEqual([])
      expect(pressed, 'Space on Reset was cancelled').toBe(true)
      expect(phoneHides('receiver'), 'Reset did not restore the stock board').toBe(false)
    })

    it('CONTROL: on a button outside the popover (the ⊞ trigger, Tune) Space keys exactly as before', async () => {
      await openPanels()
      for (const outside of [onScreenButton(/^⊞ panels/i), onScreenButton(TUNE)]) {
        let pressed = true
        const sent = await sentBy(async () => (pressed = await spaceOn(outside)))
        expect(sent, `Space on ${outside.textContent}`).toEqual(['set_ptt {"on":true}', 'set_ptt {"on":false}'])
        expect(pressed, `Space pressed ${outside.textContent} as a button`).toBe(false)
      }
    })

    it('held from outside and released inside the popover, it UNKEYS: onto a button or a ⊞ checkbox', async () => {
      const pop = await openPanels()
      const checkbox = pop.querySelector<HTMLInputElement>('input[type="checkbox"]')
      expect(checkbox, 'no ⊞ entry checkbox in the popover').not.toBeNull()
      for (const inside of [liveMenuButton(pop), checkbox!]) {
        ;(document.activeElement as HTMLElement | null)?.blur()
        expect(await fire(() => fireEvent.keyDown(document.body, SPACE))).toEqual(['set_ptt {"on":true}'])
        inside.focus()
        expect(await fire(() => fireEvent.keyUp(inside, SPACE)), `released on ${inside.tagName}`).toEqual(['set_ptt {"on":false}'])
      }
    })

    it('auto-repeat inside the popover during an over neither re-keys nor unkeys it', async () => {
      const pop = await openPanels()
      const inside = liveMenuButton(pop)
      expect(await fire(() => fireEvent.keyDown(document.body, SPACE))).toEqual(['set_ptt {"on":true}'])
      inside.focus()
      const repeats = () => {
        for (let i = 0; i < 5; i++) fireEvent.keyDown(inside, { ...SPACE, repeat: true })
      }
      expect(await sentBy(repeats), 'the held key repeating inside the popover').toEqual([])
      expect(await fire(() => fireEvent.keyUp(inside, SPACE))).toEqual(['set_ptt {"on":false}'])
    })
  })

  it("the voice keyer's ■ Stop sends stop_voice (a pane-resident convenience, not the line)", async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(/^■ stop$/i)))).toEqual(['stop_voice'])
  })
})

// With TX switched off, Phone's talk key turns TX back on instead of keying (`key(true)`'s second
// refusal). Inside the ⊞ menu it must not do that either.
describe('Phone, TX switched off', () => {
  beforeEach(async () => {
    snapshot.radio.txEnabled = false
    await mountOn('phone')
  })
  afterEach(() => {
    snapshot.radio.txEnabled = true
  })

  it('Space inside the ⊞ menu does not turn TX back on; on the ⊞ trigger it does, as before', async () => {
    const pop = await openPanels()
    expect(await sentBy(() => spaceOn(liveMenuButton(pop))), 'Space on a ⊞ button').toEqual([])
    expect(await sentBy(() => spaceOn(onScreenButton(/^⊞ panels/i))), 'Space on the ⊞ trigger').toEqual([
      'set_tx_enabled {"enabled":true}',
    ])
  })
})

describe('CW', () => {
  beforeEach(() => mountOn('cw'))

  it('Stop TX sends stop_cw THEN halt_tx', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(STOP_TX)))).toEqual(['stop_cw', 'halt_tx'])
  })

  it('Tune keys the carrier and drops it again', async () => {
    await expectTuneKeysAndUnkeys(() => onScreenButton(TUNE))
  })

  it('Esc sends the same stop_cw + halt_tx (the keyboard-only stop)', async () => {
    expect(await fire(() => fireEvent.keyDown(window, { key: 'Escape' }))).toEqual([
      'stop_cw',
      'halt_tx',
    ])
  })
})

describe('Operate', () => {
  beforeEach(() => mountOn('operate'))

  it('Stop TX sends halt_tx — through App, which is where the third mutation lived', async () => {
    const stop = document.querySelector('.cockpit-qso .op-btn.stop') as HTMLButtonElement
    expect(stop, 'Operate Stop TX is not on screen').not.toBeNull()
    expect(stop.disabled).toBe(false)
    expect(await fire(() => fireEvent.click(stop))).toEqual(['halt_tx'])
  })

  it('Tune keys the carrier and drops it again', async () => {
    const tune = document.querySelector('.cockpit-qso .op-btn.tune') as HTMLButtonElement
    expect(tune, 'Operate Tune is not on screen').not.toBeNull()
    await expectTuneKeysAndUnkeys(() => document.querySelector('.cockpit-qso .op-btn.tune') as HTMLButtonElement)
  })

  it('Esc sends halt_tx (the keyboard-only stop)', async () => {
    expect(await fire(() => fireEvent.keyDown(window, { key: 'Escape' }))).toEqual(['halt_tx'])
  })
})

describe('RTTY', () => {
  beforeEach(() => mountOn('rtty'))

  it('Stop TX sends rtty_stop THEN halt_tx', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(STOP_TX)))).toEqual([
      'rtty_stop',
      'halt_tx',
    ])
  })

  it("the dock's Esc/Stop macro sends the same pair", async () => {
    const macro = onScreenButton(/^esc\s*stop$/i)
    expect(macro.disabled, 'the Esc/Stop macro is disabled while sending').toBe(false)
    expect(await fire(() => fireEvent.click(macro))).toEqual(['rtty_stop', 'halt_tx'])
  })

  it('Tune keys the carrier and drops it again', async () => {
    await expectTuneKeysAndUnkeys(() => onScreenButton(TUNE))
  })

  it('Esc sends rtty_stop + halt_tx (the keyboard-only stop)', async () => {
    expect(await fire(() => fireEvent.keyDown(window, { key: 'Escape' }))).toEqual([
      'rtty_stop',
      'halt_tx',
    ])
  })

  it('the TX-enable latch DISARMS with set_tx_enabled {enabled:false} — here the latch IS a stop', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(TX_LATCH)))).toEqual([
      'set_tx_enabled {"enabled":false}',
    ])
  })

  it("the sequencer's Abort sends rtty_auto_abort (the conditionally-rendered stop)", async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(/^esc\s*abort$/i)))).toEqual([
      'rtty_auto_abort',
    ])
  })

  it('the stream pane\'s "Auto on" toggle sends rtty_set_auto {on:false} (pane-resident)', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(/^auto on$/i)))).toEqual([
      'rtty_set_auto {"on":false}',
    ])
  })
})

describe('PSK', () => {
  beforeEach(() => mountOn('psk'))

  it('Stop TX sends psk_stop THEN halt_tx', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(STOP_TX)))).toEqual([
      'psk_stop',
      'halt_tx',
    ])
  })

  it("the dock's Esc/Stop macro sends the same pair", async () => {
    const macro = onScreenButton(/^esc\s*stop$/i)
    expect(macro.disabled).toBe(false)
    expect(await fire(() => fireEvent.click(macro))).toEqual(['psk_stop', 'halt_tx'])
  })

  it('Tune keys the carrier and drops it again', async () => {
    await expectTuneKeysAndUnkeys(() => onScreenButton(TUNE))
  })

  it('Esc sends psk_stop + halt_tx (the keyboard-only stop)', async () => {
    expect(await fire(() => fireEvent.keyDown(window, { key: 'Escape' }))).toEqual([
      'psk_stop',
      'halt_tx',
    ])
  })

  it('the TX-enable latch sends set_tx_enabled {enabled:false}', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(TX_LATCH)))).toEqual([
      'set_tx_enabled {"enabled":false}',
    ])
  })
})

describe('SSTV', () => {
  beforeEach(() => mountOn('sstv'))

  it('the TX bar\'s Stop sends sstv_stop', async () => {
    const stop = document.querySelector('.sstv-tx-bar .sstv-tx-stop') as HTMLButtonElement
    expect(stop, 'the SSTV Stop button is not on screen').not.toBeNull()
    expect(stop.disabled, 'SSTV Stop is disabled while sending').toBe(false)
    expect(await fire(() => fireEvent.click(stop))).toEqual(['sstv_stop'])
  })

  it('the TX-enable latch DISARMS with set_tx_enabled {enabled:false} — here the latch IS a stop', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(TX_LATCH)))).toEqual([
      'set_tx_enabled {"enabled":false}',
    ])
  })

  it('the header Stop TX sends halt_tx and Tune sends set_tune', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(STOP_TX)))).toEqual(['halt_tx'])
    await expectTuneKeysAndUnkeys(() => onScreenButton(TUNE))
  })
})

describe('JS8', () => {
  beforeEach(() => mountOn('js8'))

  it('Stop TX sends halt_tx', async () => {
    expect(await fire(() => fireEvent.click(onScreenButton(STOP_TX)))).toEqual(['halt_tx'])
  })

  it('Tune keys the carrier and drops it again', async () => {
    await expectTuneKeysAndUnkeys(() => onScreenButton(TUNE))
  })

  it('Esc sends halt_tx (the keyboard-only stop)', async () => {
    expect(await fire(() => fireEvent.keyDown(window, { key: 'Escape' }))).toEqual(['halt_tx'])
  })
})

// ── the same controls, driven over the stream ─────────────────────────────────────────────────
//
// Remote as a stream: a streamed operator's input reaches this window as DOM events that the input
// bridge dispatches (remote-native/stream-input.ts), fed here through the Tauri event the station
// emits. Held against the REAL cockpit and the real api module, the rules for it: a key or a
// click travels as itself and the cockpit decides what it means (a Space outside a field is PTT, in
// a field it types); and whatever the stream holds down is a re-asserted state that comes up
// within 200 ms of the page going quiet (the dead-man), with the station's `reset` as the backstop.
// A PTT press made this way ARMS the streamed operator's microphone over, never `set_ptt`, which
// would key the rig on the shack's own microphone (the operator's ruling "Arms your mic"); its
// release lets go of both.
const WEBVIEW = JSON.parse(readFileSync(resolve(__dirname, '../../remote/test/fixtures/stream/webview.json'), 'utf8')) as {
  stationToWebview: { name: string; message: Record<string, unknown> }[]
}
const streamed = (name: string) => structuredClone(WEBVIEW.stationToWebview.find((c) => c.name === name)!.message)
const SPACE_DOWN = "key down, Space (an ordinary key: the window's own handlers decide what it does)"
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('Phone, over the stream', () => {
  let send: (payload: unknown) => void = () => {}
  let remove: () => void = () => {}
  let seq = 0
  const deliver = (name: string) => send(streamed(name))
  const at = (el: Element) => Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => el })
  const click = () => { deliver('pointer down'); deliver('pointer up') }
  /** The page re-asserting what it holds as the page does: at once, then every 100 ms, for `ms`.
   *  Returns when the last re-assertion went. Each wait is started after a re-assertion, so however
   *  late the event loop runs, the next one is due before the window's 200 ms deadline and is
   *  handled first. */
  const reassert = async (keys: string[], buttons: number, ms: number): Promise<number> => {
    let last = performance.now()
    for (let t = 0; t < ms; t += 100) { send({ type: 'held', keys, buttons, seq: seq++ }); last = performance.now(); await pause(100) }
    return last
  }
  /** A streamed press, and its release: the microphone over armed, then both let go. */
  const ARMED = ['arm_stream_mic'], RELEASED = ['arm_stream_mic', 'set_ptt {"on":false}', 'release_stream_mic']
  /** Wait for the release after the page went quiet, and say how long after its last re-assertion. */
  const unkeyedAfter = async (m: number, quiet: number): Promise<number> => {
    await waitFor(() => expect(firedSince(m)).toEqual(RELEASED))
    return performance.now() - quiet
  }
  beforeEach(async () => {
    seq = 0
    await mountOn('phone')
    const tauri = window as unknown as { __TAURI__?: unknown }
    tauri.__TAURI__ = { event: { listen: (_name: string, handler: (event: { payload: unknown }) => void) => {
      send = (payload) => handler({ payload })
      return Promise.resolve(() => {})
    } } }
    remove = installStreamInput(window)
    await Promise.resolve()
  })
  afterEach(() => {
    remove()
    delete (window as unknown as { __TAURI__?: unknown }).__TAURI__
    delete (document as { elementFromPoint?: unknown }).elementFromPoint
  })

  it('a streamed Space arms the microphone over through the cockpit\'s own handler, never set_ptt, stays armed while re-asserted, and is released within 200 ms of the page going quiet', async () => {
    const m = mark()
    deliver(SPACE_DOWN)
    const quiet = await reassert(['Space'], 0, 600)
    expect(firedSince(m), 'armed, and held for 600 ms: still armed, and never the shack\'s key').toEqual(ARMED)
    expect(await unkeyedAfter(m, quiet), 'not before the 200 ms are up').toBeGreaterThanOrEqual(195)
  })

  it('a streamed space typed into a field is typed there, and keys nothing', async () => {
    const comment = [...document.querySelectorAll<HTMLTextAreaElement>('textarea.le-comment')].find((el) => el.closest('[hidden]') == null)
    expect(comment, 'the log strip\'s comment field is not on screen').toBeTruthy()
    at(comment!)
    const m = mark()
    click()
    const digit = (key: string, action: 'down' | 'up') => send({ type: 'key', action, key, code: `Digit${key}`, modifiers: 0, repeat: false })
    digit('5', 'down'); digit('5', 'up')
    deliver(SPACE_DOWN); deliver('key up, Space')
    digit('9', 'down'); digit('9', 'up')
    await waitFor(() => expect(comment!.value).toBe('5 9'))
    expect(document.activeElement).toBe(comment)
    expect(firedSince(m), 'typing a space keyed nothing').toEqual([])
  })

  it('a streamed click is a click: Stop TX sends halt_tx, Tune keys the carrier and drops it', async () => {
    at(onScreenButton(STOP_TX))
    expect(await fire(click)).toEqual(['halt_tx'])
    at(onScreenButton(TUNE))
    expect(await fire(click)).toEqual(['set_tune {"on":true}'])
    await waitFor(() => expect(onScreenButton(TUNE).getAttribute('aria-pressed')).toBe('true'))
    at(onScreenButton(TUNE))
    expect(await fire(click)).toEqual(['set_tune {"on":false}'])
  })

  // An Esc typed in the browser over the picture comes here like any other key: the dispatcher
  // fires it on whatever has focus in this window, so App's capture-phase Esc (useEscStop) hears it
  // as it hears the shack's own keyboard. It is therefore this screen's Esc, sent exactly as the
  // local Esc below sends it ('Esc on Tempo, Phone, …'): the halt Stop TX sends, then the voice
  // keyer's stop. The station's halt_tx also ends a microphone over the stream armed
  // (engine/remote_mic.rs, `halt_tx_and_tx_off_end_a_live_mic_over`).
  it("a streamed Esc is the shack's Esc: the halt Stop TX sends, then the voice keyer's stop", async () => {
    const esc = (action: 'down' | 'up') => send({ type: 'key', action, key: 'Escape', code: 'Escape', modifiers: 0, repeat: false })
    expect(await fire(() => { esc('down'); esc('up') })).toEqual(['halt_tx', 'stop_voice'])
  })

  it('the PTT button held over the stream arms the microphone over, never set_ptt, stays armed while re-asserted, and is released within 200 ms of the page going quiet; reset releases it too', async () => {
    at(document.querySelector('.ph-ptt')!)
    const m = mark()
    deliver('pointer down')
    const quiet = await reassert([], 1, 600)
    expect(firedSince(m), 'armed, and held for 600 ms: still armed, and never the shack\'s key').toEqual(ARMED)
    expect(await unkeyedAfter(m, quiet), 'not before the 200 ms are up').toBeGreaterThanOrEqual(195)
    // The backstop: a stream's end or a lapse of presence releases it at once. The shack's key is
    // let go in the same dispatch; the over's arm and then its release follow on the cockpit's
    // chain, in that order, so the release can never overtake the arm it ends.
    const again = mark()
    deliver('pointer down')
    send({ type: 'reset' })
    expect(firedSince(again)).toEqual(['set_ptt {"on":false}'])
    await waitFor(() => expect(firedSince(again)).toEqual(['set_ptt {"on":false}', 'arm_stream_mic', 'release_stream_mic']))
  })
})

// ── Esc stops transmit on every operating screen and on Satellites ─────────────────────────
//
// Measured with real keys in a real browser (2026-09-28): Esc stopped transmit on FT, CW,
// RTTY, PSK and JS8, each of which binds its own Esc while it is on show. It did NOTHING on Tempo,
// SSTV and APRS; on Phone it stopped only the voice keyer; and on Satellites, where App hides the
// top bar's transmit controls, there was no stop of any kind, by key or by button. On those five
// the stop is halt_tx: Tempo's Stop TX is the top bar's (App's handleHaltTx), Phone's and SSTV's
// header Stop TX call haltTx alone, and APRS and Satellites drew none then. So App binds Esc to that halt
// while one of the five is on show, and these tests hold it at the wire:
//   · Esc sends exactly what the screen's Stop TX sends (Phone: then the voice keyer's own stop);
//   · from inside a text field as well: Esc is an abort key, not an editing key, as it is on FT;
//   · a control that stops the key on its way cannot swallow the stop (App listens in the capture
//     phase);
//   · a menu or panel that Esc closes still closes on the same press and the halt is sent too,
//     which is what FT and CW do, measured here alongside;
//   · and every other screen's Esc is exactly what it was: the census is every section in the
//     registry, so the halt cannot leak onto a screen with its own Esc (that would send a second
//     halt) or onto one that has none.

/** Every section on, so every screen can be the one on show. */
function everySectionOn(): void {
  localStorage.setItem(
    'nexus.features.v1',
    JSON.stringify({ profile: 'custom', enabled: Object.fromEntries(allFeatureIds().map((id) => [id, true])) }),
  )
}

/** The on-screen element matching `sel` — every keep-alive host stays mounted while hidden. */
function shown(sel: string): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>(sel)].find((el) => el.closest('[hidden]') == null) ?? null
}

/** Esc as a keyboard delivers it: to the focused element, or the body when nothing has focus. */
function pressEsc(on: Element = document.activeElement ?? document.body): void {
  fireEvent.keyDown(on, { key: 'Escape', code: 'Escape' })
  fireEvent.keyUp(on, { key: 'Escape', code: 'Escape' })
}

type EscScreen = {
  view: View
  area: 'dx' | 'msg'
  /** The screen's own content, so a test is never pressing Esc on an error panel. */
  drawn: () => HTMLElement | null
  /** What Esc must send, in order. */
  esc: string[]
}
const ESC_SCREENS: EscScreen[] = [
  // Tempo lives in the Tempo area; in the FT area App sends #chat to Operate.
  { view: 'chat', area: 'msg', drawn: () => shown('.cockpit-modes'), esc: ['halt_tx'] },
  // The halt first, then the voice keyer's own stop (its listener, unchanged, ignores Esc in a field).
  { view: 'phone', area: 'dx', drawn: () => shown('.ph-ptt'), esc: ['halt_tx', 'stop_voice'] },
  { view: 'sstv', area: 'dx', drawn: () => shown('.sstv-tx-bar'), esc: ['halt_tx'] },
  // JTTY transmits nothing of its own yet: its TX strip's Stop TX is the halt, and App binds Esc to it.
  { view: 'jtty', area: 'dx', drawn: () => shown('main.board-frame[data-frame="jtty"]'), esc: ['halt_tx'] },
  // APRS stands in its board frame (AprsCockpit `frame`).
  { view: 'aprs', area: 'dx', drawn: () => shown('main.board-frame[data-frame="aprs"]'), esc: ['halt_tx'] },
  // Satellites stands on its section board: the view is the board's lead (`.sats-lead`), on its free frame.
  { view: 'sats', area: 'dx', drawn: () => shown('.sats-lead'), esc: ['halt_tx'] },
  // Connect draws no top bar, so no Stop TX of its own: App's halt is its stop. It is on boards: its free frame.
  { view: 'connect', area: 'dx', drawn: () => shown('.conditions-screen main.board-frame'), esc: ['halt_tx'] },
  // The POTA/SOTA board can stay on show while the radio is worked from it. Its Stop TX is the second row's.
  { view: 'pota', area: 'dx', drawn: () => shown('.pota-view'), esc: ['halt_tx'] },
]

/** The window's title on `view`: its label, but Conditions' title still says "(formerly Connect)". */
const titleOn = (view: View) => `${view === 'connect' ? EN['features.connect.windowTitle'] : featureById(view)!.label} — Nexus`

async function mountScreen(s: EscScreen): Promise<void> {
  everySectionOn()
  await mountOn(s.view, s.area)
  expect(document.title, `control: ${s.view} is the screen on show`).toBe(titleOn(s.view))
  await waitFor(() => expect(s.drawn(), `control: ${s.view} drew its own content`).not.toBeNull())
  ;(document.activeElement as HTMLElement | null)?.blur()
}

describe('Esc on Tempo, Phone, SSTV, APRS and Satellites sends the same halt as Stop TX', () => {
  it.each(ESC_SCREENS.map((s) => [s.view, s] as const))('%s: Esc sends the halt', async (_view, s) => {
    await mountScreen(s)
    expect(await fire(() => pressEsc())).toEqual(s.esc)
  })

  it.each(ESC_SCREENS.filter((s) => s.view !== 'aprs' && s.view !== 'connect').map((s) => [s.view, s] as const))(
    "%s: Esc sends what the screen's own Stop TX sends",
    async (_view, s) => {
      await mountScreen(s)
      const stopTx = await fire(() => fireEvent.click(onScreenButton(STOP_TX)))
      expect(stopTx, 'control: Stop TX is the halt').toEqual(['halt_tx'])
      const esc = await fire(() => pressEsc())
      expect(esc.slice(0, stopTx.length), 'Esc does not begin with what Stop TX sends').toEqual(stopTx)
    },
  )

  // A text field where the screen has one in this fixture; SSTV's only text field is a picture's
  // caption editor, drawn once a picture is loaded, so there it is the transmit-mode picker.
  // Connect draws no text field to type in; its Esc through a control that stops the key is held below.
  it.each(ESC_SCREENS.filter((s) => s.view !== 'connect').map((s) => [s.view, s] as const))('%s: Esc from inside a field halts', async (_view, s) => {
    await mountScreen(s)
    const live = (el: HTMLElement): boolean =>
      el.closest('[hidden]') == null && !(el as HTMLInputElement).readOnly && !(el as HTMLInputElement).disabled
    const first = (sel: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(sel)].find(live)
    const field =
      first('main input:not([type]), main input[type="text"], main input[type="search"], main textarea') ??
      (s.view === 'sstv' ? first('main select') : undefined)
    expect(field, `${s.view}: no field on screen, so this test would press Esc in nothing`).toBeDefined()
    field!.focus()
    expect(document.activeElement).toBe(field)
    const sent = await fire(() => pressEsc(field!))
    expect(sent[0], `${s.view}: Esc pressed in a field did not halt`).toBe('halt_tx')
  })

  it.each(ESC_SCREENS.map((s) => [s.view, s] as const))(
    '%s: a control that stops the key on its way cannot swallow the stop',
    async (_view, s) => {
      await mountScreen(s)
      const button = (s.drawn()!.closest('main') ?? shown('main'))?.querySelector<HTMLButtonElement>('button:not([disabled])') ?? null
      expect(button, `${s.view}: no enabled button inside the screen`).not.toBeNull()
      const swallow = (e: Event): void => e.stopPropagation()
      button!.addEventListener('keydown', swallow)
      try {
        expect((await fire(() => pressEsc(button!)))[0]).toBe('halt_tx')
      } finally {
        button!.removeEventListener('keydown', swallow)
      }
    },
  )
})

describe('a menu or panel that Esc closes still closes, and the halt is sent on the same press', () => {
  const popover = (): HTMLElement | null => shown('.panels-menu-pop')
  // CW is the reference: its own Esc, measured with the ⊞ menu open. Phone and SSTV must do the same. FT's screen
  // stands in its board frame, which has no ⊞ Panels menu: its own menu, the radio line's More modes, is the case below.
  it.each([
    ['cw (the reference)', 'cw', ['stop_cw', 'halt_tx']],
    ['rtty', 'rtty', ['rtty_stop', 'halt_tx']],
    ['psk', 'psk', ['psk_stop', 'halt_tx']],
    ['jtty', 'jtty', ['halt_tx']],
    ['js8', 'js8', ['halt_tx']],
    ['phone', 'phone', ['halt_tx', 'stop_voice']],
    ['sstv', 'sstv', ['halt_tx']],
  ] as const)('%s: the ⊞ Panels menu closes and the stop is sent', async (_name, view, esc) => {
    everySectionOn()
    await mountOn(view)
    fireEvent.click(onScreenButton(/^⊞ panels/i))
    await waitFor(() => expect(popover(), 'control: the ⊞ menu opened').not.toBeNull())
    const inside = popover()!.querySelector<HTMLButtonElement>('button:not([disabled])')
    expect(inside, 'control: a button to focus inside the menu').not.toBeNull()
    inside!.focus()
    const sent = await fire(() => pressEsc(inside!))
    await waitFor(() => expect(popover(), 'Esc did not close the ⊞ menu').toBeNull())
    expect(sent).toEqual([...esc])
  })

  it('operate: the radio line’s More modes menu closes and the halt is sent', async () => {
    everySectionOn()
    await mountOn('operate')
    const trigger = onScreenButton(new RegExp(`^${EN['radioLine.moreModes.label']}`, 'i'))
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    const item = (await screen.findAllByRole('menuitem'))[0]
    expect(await fire(() => pressEsc(item))).toEqual(['halt_tx'])
    await waitFor(() => expect(screen.queryByRole('menuitem'), 'Esc did not close the More modes menu').toBeNull())
  })

  // A Radix menu and a Radix dialog dismiss only an Esc that nothing has cancelled, so these are what
  // would catch a stop listener that cancelled the key: the top bar's Help menu, and the Getting
  // started dialog it opens. On Tempo, and on Operate as the reference.
  it.each([
    ['operate (the reference)', 'operate', 'dx'],
    ['chat', 'chat', 'msg'],
  ] as const)('%s: the Help menu, then the dialog it opens, each close on Esc and each Esc sends the halt', async (_name, view, area) => {
    everySectionOn()
    await mountOn(view, area)
    const help = (): HTMLElement => {
      const hits = screen.getAllByRole('button', { name: EN['topbar.help.label'], hidden: true }).filter((el) => el.closest('[hidden]') == null)
      expect(hits, 'control: one Help button on screen').toHaveLength(1)
      return hits[0]
    }
    const openHelp = async (): Promise<HTMLElement> => {
      fireEvent.pointerDown(help(), { button: 0, ctrlKey: false, pointerType: 'mouse' })
      return screen.findByRole('menuitem', { name: EN['gettingStarted.title'] })
    }
    const item = await openHelp()
    expect(await fire(() => pressEsc(item))).toEqual(['halt_tx'])
    await waitFor(() => expect(screen.queryByRole('menuitem'), 'Esc did not close the Help menu').toBeNull())
    fireEvent.click(await openHelp())
    const dialog = await screen.findByRole('dialog')
    expect(await fire(() => pressEsc(dialog))).toEqual(['halt_tx'])
    await waitFor(() => expect(screen.queryByRole('dialog'), 'Esc did not close the dialog').toBeNull())
  })

  it("aprs: the internet panel closes and the halt is sent", async () => {
    await mountScreen(ESC_SCREENS.find((s) => s.view === 'aprs')!)
    fireEvent.click(shown('button.aprs-inet')!)
    await waitFor(() => expect(shown('.aprs-inet-panel'), 'control: the internet panel opened').not.toBeNull())
    expect(await fire(() => pressEsc(shown('.aprs-inet-panel')!))).toEqual(['halt_tx'])
    await waitFor(() => expect(shown('.aprs-inet-panel'), 'Esc did not close the internet panel').toBeNull())
  })
})

// ── FT, CW, RTTY, PSK and JS8: their own stop, on the same capture listener ────────────────────
//
// These five bound their own Esc in the BUBBLE phase, so a control that stopped the key on its way
// up would have kept the stop from hearing it (measured in real Chrome with a planted one). The
// operator's ruling (2026-10-01): all five move onto the shared capture listener App's five use
// (useEscStop). Only the listener moves: each screen's Esc still sends its own stop, the same call
// as before (on FT, WSJT-X's halt), and the key's default is still cancelled.
//
// NOT A SWALLOWER, though it looks like one: the Band Activity chip bar's Hide calls and Countries
// fields stop every keydown in their capture handler. In a browser a real Esc closes their Radix
// menu first (Radix listens on the document), React commits that between listeners, and the field
// is gone before its handler runs, so the stop is heard either way. fireEvent dispatches the whole
// event inside one script call, so here the field WOULD stop the key: a test of it would show a
// swallow no browser shows (measured both ways, 2026-10-02).
const OWN_ESC_SCREENS: EscScreen[] = [
  { view: 'operate', area: 'dx', drawn: () => shown('main.board-frame[data-frame="ft"]'), esc: ['halt_tx'] },
  { view: 'cw', area: 'dx', drawn: () => shown('main.board-frame[data-frame="cw"]'), esc: ['stop_cw', 'halt_tx'] },
  // RTTY and PSK are on the air in this fixture, so their own stop goes first.
  { view: 'rtty', area: 'dx', drawn: () => shown('main.board-frame[data-frame="rtty"]'), esc: ['rtty_stop', 'halt_tx'] },
  { view: 'psk', area: 'dx', drawn: () => shown('main.board-frame[data-frame="psk"]'), esc: ['psk_stop', 'halt_tx'] },
  // JS8 stands in its board frame (Js8Cockpit `framed`).
  { view: 'js8', area: 'dx', drawn: () => shown('main.board-frame[data-frame="js8"]'), esc: ['halt_tx'] },
]

describe("FT's, CW's, RTTY's, PSK's and JS8's own Esc cannot be swallowed either", () => {
  it.each(OWN_ESC_SCREENS.map((s) => [s.view, s] as const))(
    '%s: a control that stops the key on its way cannot swallow the stop',
    async (_view, s) => {
      await mountScreen(s)
      const button = s.drawn()!.querySelector<HTMLButtonElement>('button:not([disabled])')
      expect(button, `${s.view}: no enabled button inside the screen`).not.toBeNull()
      const swallow = (e: Event): void => e.stopPropagation()
      button!.addEventListener('keydown', swallow)
      try {
        expect(await fire(() => pressEsc(button!))).toEqual(s.esc)
      } finally {
        button!.removeEventListener('keydown', swallow)
      }
    },
  )

  it.each(OWN_ESC_SCREENS.map((s) => [s.view, s] as const))('%s: Esc from inside a field sends the same stop', async (_view, s) => {
    await mountScreen(s)
    const field = [...s.drawn()!.querySelectorAll<HTMLInputElement>('input:not([type]), input[type="text"], input[type="search"], textarea')].find(
      (el) => el.closest('[hidden]') == null && !el.readOnly && !el.disabled,
    )
    expect(field, `${s.view}: no field on screen, so this test would press Esc in nothing`).toBeDefined()
    field!.focus()
    expect(document.activeElement).toBe(field)
    expect(await fire(() => pressEsc(field!))).toEqual(s.esc)
  })

  it.each(OWN_ESC_SCREENS.map((s) => [s.view, s] as const))("%s: Esc's default is still cancelled, as it always was", async (_view, s) => {
    await mountScreen(s)
    const m = mark()
    expect(fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' }), `${s.view}: Esc's default went through`).toBe(false)
    await waitFor(() => expect(firedSince(m)).toEqual(s.esc))
  })

  it("operate: Esc sends exactly what Stop TX sends — WSJT-X's halt, the same call as before", async () => {
    await mountScreen(OWN_ESC_SCREENS[0])
    const stop = shown('.cockpit-qso .op-btn.stop') as HTMLButtonElement | null
    expect(stop, 'control: Operate Stop TX is on screen').not.toBeNull()
    const stopTx = await fire(() => fireEvent.click(stop!))
    expect(stopTx, 'control: Stop TX is the halt').toEqual(['halt_tx'])
    expect(await fire(() => pressEsc())).toEqual(stopTx)
  })
})

describe('Esc on every screen in the registry: the ten above send their stop, and nothing else changed', () => {
  // App's five send the halt, and each cockpit with its own Esc sends its own stop. Any other section
  // sends nothing: it has no Esc stop.
  const STOP_SCREENS = [...ESC_SCREENS, ...OWN_ESC_SCREENS]
  const SECTIONS = sectionFeatures().map((f) => f.id as View)

  it('control: the census covers the app’s screens, and the eleven', () => {
    expect(SECTIONS.length).toBeGreaterThan(15)
    for (const s of STOP_SCREENS) expect(SECTIONS).toContain(s.view)
  })

  it.each(SECTIONS)('%s', async (view) => {
    everySectionOn()
    // Field Day is drawn only with its master switch on.
    if (view === 'fieldDay') settingsAnswer = { ...defaultSettings, fdActive: true }
    await mountOn(view, view === 'chat' ? 'msg' : 'dx')
    expect(document.title, `control: ${view} is the screen on show`).toBe(titleOn(view))
    ;(document.activeElement as HTMLElement | null)?.blur()
    const expected = STOP_SCREENS.find((s) => s.view === view)?.esc ?? []
    expect(await sentBy(() => pressEsc()), `${view}: what Esc sent`).toEqual(expected)
  })
})

// ── Connect: the stop line's one ruled exception ────────────────────────────────────────────
//
// The operator, 2026-10-01, of the bar across the top of the window: "at very top, its the
// frequency, the band dropdown, tx off, tune, stop tx.  That bar doenst need to live in
// connect/conditions"; and, asked what Connect should keep so that transmit could always be stopped
// there: "remove all radio control from connect, reclaim that space". So Connect draws no top bar,
// and its Stop TX goes with it — the one screen the stop line excepts, by that ruling. Transmit on
// Connect is stopped by Esc, which App binds while Connect is on show, or by leaving the screen.
// Both halves are held here, at the wire, and so is the fence around them: every OTHER screen in the
// app still draws the bar, so the exception cannot quietly grow to a second screen.

describe('Connect — no radio controls, and Esc stops (the operator’s ruled exception)', () => {
  beforeEach(async () => {
    everySectionOn()
    await mountOn('connect')
  })
  // Conditions on boards: the board bar over its free frame (components/ConditionsScreen).
  const connectShell = (): HTMLElement | null => document.querySelector('.conditions-screen')

  it('draws no second row and no radio control: no frequency control, band menu, TX Off, Tune or Stop TX anywhere on the screen', () => {
    expect(connectShell(), 'control: Connect is the screen on show').not.toBeNull()
    // The global bar is on every screen, Conditions included; what Conditions does not have is the
    // second row (where the other screens' transmit buttons are) or any control that moves the radio.
    expect(document.querySelector('header.shell-bar'), 'control: the global bar is drawn').not.toBeNull()
    expect(document.querySelector('.shell-row'), 'the second row is drawn on Connect').toBeNull()
    expect(document.querySelector('header.shell-bar .freq-control'), 'the bar’s dial is a control on Connect').toBeNull()
    expect(document.querySelector('header.shell-bar [data-stop-control], header.shell-bar .op-controls'), 'transmit buttons in the bar').toBeNull()
    for (const name of [STOP_TX, TUNE, /^tx (on|off)$/i]) {
      const shown = screen.queryAllByRole('button', { name, hidden: true }).filter((el) => el.closest('[hidden]') == null)
      expect(shown, `${name} is on Connect`).toEqual([])
    }
  })

  it('Esc sends halt_tx — pressed inside Connect, on a control whose own menu answers Esc too', async () => {
    const shell = connectShell()
    expect(shell, 'control: Connect is the screen on show').not.toBeNull()
    const panels = within(shell!).getByRole('button', { name: /⊞ Panels/ })
    expect(await fire(() => fireEvent.keyDown(panels, { key: 'Escape' }))).toEqual(['halt_tx'])
  })

  it('…and a control inside Connect that stops the key cannot swallow the stop (App listens in the capture phase)', async () => {
    const panels = within(connectShell()!).getByRole('button', { name: /⊞ Panels/ })
    const swallow = (e: Event): void => e.stopPropagation()
    panels.addEventListener('keydown', swallow)
    try {
      expect(await fire(() => fireEvent.keyDown(panels, { key: 'Escape' }))).toEqual(['halt_tx'])
    } finally {
      panels.removeEventListener('keydown', swallow)
    }
  })
})

// …BUT CONNECT KEEPS THE TIME (the operator, 2026-10-01: "things like time are very good" on a
// second monitor or the TV). The shell's global bar is drawn on every screen, Conditions included, so its
// UTC clock is Conditions' clock, with the local clock beside it when Settings ▸ Workspace asks for one; the
// board bar draws no second one. (The dashboard window and the TV page keep their own bar and clock.)
describe('Connect keeps the station clock', () => {
  it('the global bar’s UTC clock is on Conditions, the local clock beside it when Settings asks', async () => {
    everySectionOn()
    localStorage.setItem(LOCAL_CLOCK_STORAGE_KEY, '1')
    await mountOn('connect')
    expect(document.querySelector('.conditions-screen'), 'control: Connect is the screen on show').not.toBeNull()
    expect(document.querySelector('.shell-row'), 'control: the second row is not drawn').toBeNull()
    const clocks = [...document.querySelectorAll('header.shell-bar .utc-clock')]
    expect(clocks.map((c) => c.querySelector('.utc-label')?.textContent)).toEqual(['UTC', 'Local'])
    expect(clocks[0].querySelector('.utc-time')?.textContent).toMatch(/^\d\d:\d\d:\d\d$/)
    expect(document.querySelector('.conditions-screen .utc-clock'), 'one clock: the bar’s').toBeNull()
  })
})

describe('…and every OTHER screen has the second row under the global bar: the exception is Connect alone', () => {
  // Read off the registry, not kept here: a section added later is swept by existing.
  const OTHERS = sectionFeatures()
    .map((f) => f.id as View)
    .filter((id) => id !== 'connect')

  it('control: the sweep covers the app’s screens', () => {
    expect(OTHERS.length).toBeGreaterThan(15)
  })

  it.each(OTHERS)('%s draws the global bar and its second row', async (view) => {
    everySectionOn()
    // Field Day is drawn only with its master switch on, and Chat only in the Tempo area.
    if (view === 'fieldDay') settingsAnswer = { ...defaultSettings, fdActive: true }
    await mountOn(view, view === 'chat' ? 'msg' : 'dx')
    expect(document.title, `control: ${view} is the screen on show`).toBe(`${featureById(view)!.label} — Nexus`)
    expect(document.querySelector('header.shell-bar'), `${view}: the global bar`).not.toBeNull()
    expect(document.querySelector('.shell-row'), `${view}: the second row`).not.toBeNull()
  })
})

// ── the other half of the wire ──────────────────────────────────────────────────────────────
//
// Everything above proves the UI serialises a command. It cannot prove the BACKEND still answers
// to that name: `set_tune` renamed in lib.rs leaves every assertion above green and every Tune
// button in the app dead. So the command names and argument keys this file observed are checked
// against the Rust command surface, which is where they are consumed.
//
// Source-level on purpose — the point is to catch a rename at the commit that makes it, without
// a running backend.
describe('every command this file sends exists in the Rust command surface', () => {
  const lib = readFileSync(resolve(__dirname, '../../src-tauri/src/lib.rs'), 'utf8')

  // The full set, spelled out rather than harvested from bridgeCalls: a harvested list shrinks
  // silently when a test above stops firing, and an empty list passes.
  const WIRE: Record<string, string[]> = {
    halt_tx: [],
    stop_cw: [],
    set_ptt: ['on'],
    set_tune: ['on'],
    set_tx_enabled: ['enabled'],
    rtty_stop: [],
    rtty_set_auto: ['on'],
    rtty_auto_abort: [],
    psk_stop: [],
    sstv_stop: [],
    stop_voice: [],
    arm_stream_mic: [],
    release_stream_mic: [],
  }

  for (const [cmd, args] of Object.entries(WIRE)) {
    it(`${cmd}(${args.join(', ')})`, () => {
      const m = new RegExp(`\\n(?:pub )?(?:async )?fn ${cmd}\\(([^)]*)\\)`, 's').exec(lib)
      expect(m, `no \`fn ${cmd}(\` in src-tauri/src/lib.rs`).not.toBeNull()
      const params = m![1]
      for (const a of args) {
        expect(new RegExp(`\\b${a}\\s*:`).test(params), `${cmd} has no \`${a}:\` parameter`).toBe(true)
      }
    })
  }
})

// ── the second row's Stop TX, where it is the only one ─────────────────────────────────────────
//
// Thirteen screens have no cockpit and so no TX strip: Connect, Needed, Spots, DXped, Logbook,
// Awards, Stats, Field Day, POTA/SOTA, Memories, Program, the report card, Mail and Settings. On the thirteen that are not
// Conditions the Stop TX is the shell's: the four transmit buttons at the right end of the bar's
// second row (shell/ShellBars `chromeFor`), the same four the top bar carried, with the same
// handlers. Here, with the real App: each of the thirteen draws the row's Stop TX, enabled, and the
// press sends halt_tx, and its row is not marked an FT screen; Operate and Tempo, the two that are,
// carry the mark and no transmit button in the chrome. The CSS half (no rule in any sheet hides the
// four at any size) is shell/ShellBars.small.test.tsx; the geometry is the real-browser sweep's.
// Satellites has a frame of its own and is not among the thirteen; its row draws Stop TX alone.
describe("the second row's Stop TX on every screen without a cockpit", () => {
  const COCKPITS: View[] = ['operate', 'chat', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8', 'sats']
  const BAR_STOP = sectionFeatures()
    .map((f) => f.id as View)
    // Conditions (code id 'connect') draws no top bar since 2026-10-01 — the operator's ruled exception, held in "Connect — no radio
    // controls, and Esc stops" above: its stop is Esc. So the bar's Stop TX is on the other thirteen.
    .filter((v) => !COCKPITS.includes(v) && v !== 'connect')

  it('control: the census is the fourteen screens without a cockpit but Conditions, Field Day and Mail among them', () => {
    expect([...BAR_STOP].sort()).toEqual([
      'awards', 'calendar', 'card', 'dxped', 'fieldDay', 'logbook', 'mail', 'memories', 'needed', 'pota', 'program', 'settings', 'spots', 'stats',
    ])
  })

  it.each(BAR_STOP)('%s: on screen, enabled, and it sends halt_tx', async (view) => {
    everySectionOn()
    // Field Day is drawn only with its master switch on.
    if (view === 'fieldDay') settingsAnswer = { ...defaultSettings, fdActive: true }
    await mountOn(view)
    expect(document.title, `control: ${view} is the screen on show`).toBe(`${featureById(view)!.label} — Nexus`)
    const row = document.querySelector<HTMLElement>('.shell-row')!
    expect(row.classList.contains('shell-row--ft'), `${view} is not an FT screen`).toBe(false)
    // The four, in their order, the row's last item; Stop TX carries the stop marker.
    const cluster = row.lastElementChild as HTMLElement
    expect([...cluster.querySelectorAll('button')].map((b) => b.textContent!.replace(/^TX (On|Off)$/, 'TX On/Off')), `${view}: the row's transmit buttons`).toEqual(['TX On/Off', 'Tune', 'Stop TX', 'Hold Tx'])
    const stop = within(row).getByRole('button', { name: STOP_TX }) as HTMLButtonElement
    expect(stop.closest('.op-controls'), `${view}: Stop TX is one of the four`).toBe(cluster)
    expect(stop.dataset.stopControl, `${view}: the stop marker`).toBe('stop-tx')
    expect(stop.disabled, `${view}: the row's Stop TX is enabled`).toBe(false)
    expect(await fire(() => fireEvent.click(stop))).toEqual(['halt_tx'])
    // And it is the only Stop TX on the screen: none was left behind in the bar.
    expect(document.querySelectorAll('header.shell-bar [data-stop-control]')).toHaveLength(0)
  })

  it('the other three send what the top bar’s sent: the latch, the tune carrier, the hold', async () => {
    everySectionOn()
    await mountOn('logbook')
    const row = document.querySelector<HTMLElement>('.shell-row')!
    const press = (name: string | RegExp) => fire(() => fireEvent.click(within(row).getByRole('button', { name })))
    const names = async (name: string | RegExp) => (await press(name)).map((c) => c.split(' ')[0])
    expect(await names(/^tx (on|off)$/i)).toEqual(['set_tx_enabled'])
    expect(await names(TUNE)).toEqual(['set_tune'])
    // Hold Tx keys nothing (it is not a transmit verb, so the sweep above does not list it): read off the wire.
    const before = bridgeCalls.length
    await press(/^hold tx$/i)
    expect(bridgeCalls.slice(before).filter((c) => c.cmd === 'set_hold_tx_freq').map((c) => c.args)).toEqual([{ on: true }])
  })

  // Satellites has Stop TX alone there: nothing on it starts a transmission, so there is nothing to arm or to tune.
  it('sats: Stop TX alone at the row\'s right end, enabled, and it sends the halt and never the track\'s stop', async () => {
    everySectionOn()
    await mountOn('sats')
    await waitFor(() => expect(shown('.sats-lead'), 'control: Satellites drew its own content').not.toBeNull())
    const row = document.querySelector<HTMLElement>('.shell-row')!
    const cluster = row.lastElementChild as HTMLElement
    expect([...cluster.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Stop TX'])
    const stop = onScreenButton(STOP_TX)
    expect(stop.closest('.op-controls'), 'Stop TX stands in the frame the other rows\' does').toBe(cluster)
    expect(stop.dataset.stopControl).toBe('stop-tx')
    expect(stop.disabled).toBe(false)
    const before = bridgeCalls.length
    expect(await fire(() => fireEvent.click(stop))).toEqual(['halt_tx'])
    expect(bridgeCalls.slice(before).map((c) => c.cmd), 'Stop TX stopped the satellite track').not.toContain('stop_sat_track')
    // The same button, word for word, as on a screen with the four.
    const words = [stop.className, stop.title, stop.textContent]
    cleanup()
    await mountOn('logbook')
    const other = onScreenButton(STOP_TX)
    expect(words).toEqual([other.className, other.title, other.textContent])
  })

  // Mail is the one screen in this census where an operator sits typing for minutes, with a rig
  // that something else may be keying. Its own content is drawn (a crash inside it would leave the
  // bar standing and pass the sweep above), and the bar's stop works from inside its text box.
  it('mail: the screen itself is drawn, and Stop TX halts from the middle of a message', async () => {
    everySectionOn()
    await mountOn('mail')
    await waitFor(() => expect(shown('main.mail-view'), 'control: Mail drew its own content').not.toBeNull())
    const main = shown('main.mail-view')!
    expect(main.querySelector('.cockpit-txdock'), 'Mail has no TX controls of its own').toBeNull()
    fireEvent.click(within(main).getByRole('button', { name: EN['mail.compose.new'] }))
    const box = main.querySelector('textarea')!
    box.focus()
    fireEvent.change(box, { target: { value: 'half a message' } })
    const row = document.querySelector<HTMLElement>('.shell-row')!
    const stop = within(row).getByRole('button', { name: STOP_TX }) as HTMLButtonElement
    expect(stop.disabled).toBe(false)
    expect(await fire(() => fireEvent.click(stop))).toEqual(['halt_tx'])
    expect(box.value, 'the stop costs the operator nothing they typed').toBe('half a message')
  })

  it.each([
    ['operate', 'dx'],
    ['chat', 'msg'],
  ] as const)('%s is an FT screen: its row is marked, and its stop is its own strip, not the chrome', async (view, area) => {
    everySectionOn()
    await mountOn(view, area)
    const row = document.querySelector<HTMLElement>('.shell-row')!
    expect(row.classList.contains('shell-row--ft')).toBe(true)
    expect(within(row).queryByRole('button', { name: STOP_TX })).toBeNull()
    expect(within(document.querySelector<HTMLElement>('header.shell-bar')!).queryByRole('button', { name: STOP_TX })).toBeNull()
  })
})

// ── the board frames' strips, every one ───────────────────────────────────────────────────────
//
// Every screen in a digital board frame draws App's or its cockpit's handlers into ONE strip (DigitalStrip):
// TX On/Off, Tune, ATU, Stop TX. A frame that wired one control to another's handler (Stop TX to the ATU, the latch to
// nothing) would still render every button, so each is pressed here, in the frame's own strip, and must send exactly
// its own command, once. Tune only where the radio reports a tuner on APRS (App hands it `onTune` only then; without
// one it is drawn disabled and has no handler). The senders the frames moved (APRS's Send beacon and Send message,
// JS8's Send) are pressed too.
const FRAMES: Array<{ view: string; area: 'dx' | 'msg'; frame: string; stop: string[] }> = [
  { view: 'rtty', area: 'dx', frame: 'rtty', stop: ['rtty_stop', 'halt_tx'] },
  { view: 'psk', area: 'dx', frame: 'psk', stop: ['psk_stop', 'halt_tx'] },
  { view: 'jtty', area: 'dx', frame: 'jtty', stop: ['halt_tx'] },
  { view: 'sstv', area: 'dx', frame: 'sstv', stop: ['halt_tx'] },
  { view: 'chat', area: 'msg', frame: 'tempo', stop: ['halt_tx'] },
  { view: 'aprs', area: 'dx', frame: 'aprs', stop: ['halt_tx'] },
  { view: 'js8', area: 'dx', frame: 'js8', stop: ['halt_tx'] },
]
/** A button by name in the frame's own transmit strip (the strip is a direct child of the frame). */
async function stripButton(frame: string, name: RegExp): Promise<HTMLButtonElement> {
  let found: HTMLButtonElement | undefined
  await waitFor(() => {
    const strip = document.querySelector<HTMLElement>(`main.board-frame[data-frame="${frame}"] > .cockpit-txstrip`)
    expect(strip, `${frame}: the frame's strip is not on screen`).not.toBeNull()
    found = within(strip!).getAllByRole('button', { name, hidden: true }).find((b) => b.closest('[hidden]') == null) as HTMLButtonElement
    expect(found, `${frame}: no ${name} in the strip`).toBeDefined()
  })
  return found!
}

describe('the board frames: each strip control sends exactly its own command', () => {
  it.each(FRAMES.map((f) => [f.frame, f] as const))('%s', async (_name, f) => {
    everySectionOn()
    atuAnswer = false
    await mountOn(f.view, f.area)
    const stop = await stripButton(f.frame, STOP_TX)
    expect(await fire(() => fireEvent.click(stop))).toEqual(f.stop)
    const latch = await stripButton(f.frame, TX_LATCH)
    expect(await fire(() => fireEvent.click(latch))).toEqual(['set_tx_enabled {"enabled":false}'])
    const atu = await stripButton(f.frame, /^atu/i)
    expect(atu.disabled, `${f.frame}: ATU is disabled with a tuner reported`).toBe(false)
    expect(await fire(() => fireEvent.click(atu))).toEqual(['atu_tune'])
    const tune = await stripButton(f.frame, TUNE)
    expect(tune.disabled, `${f.frame}: Tune is disabled with a tuner reported`).toBe(false)
    expect(await fire(() => fireEvent.click(tune))).toEqual(['set_tune {"on":true}'])
  })

  it('APRS without a tuner: Tune is drawn, disabled, and sends nothing', async () => {
    everySectionOn()
    await mountOn('aprs')
    const tune = await stripButton('aprs', TUNE)
    expect(tune.disabled).toBe(true)
    const m = mark()
    fireEvent.click(tune)
    await pause(200)
    expect(firedSince(m)).toEqual([])
    // …and the rest of its strip still answers.
    const stop = await stripButton('aprs', STOP_TX)
    expect(await fire(() => fireEvent.click(stop))).toEqual(['halt_tx'])
  })

  it("APRS's Send beacon and Send message each send their own packet", async () => {
    everySectionOn()
    await mountOn('aprs')
    const dock = await waitFor(() => {
      const d = document.querySelector<HTMLElement>('main.board-frame[data-frame="aprs"] > .cockpit-txdock')
      expect(d).not.toBeNull()
      return d!
    })
    const msgLine = dock.querySelector<HTMLElement>('.aprs-dock-message')!
    const [to, text] = within(msgLine).getAllByRole('textbox') as HTMLInputElement[]
    fireEvent.change(to, { target: { value: 'W1AW' } })
    fireEvent.change(text, { target: { value: 'hello' } })
    expect(await fire(() => fireEvent.click(within(msgLine).getByRole('button', { name: /send message/i })))).toEqual([
      'aprs_send_message {"addressee":"W1AW","text":"hello"}',
    ])
    // The beacon's position stands behind Edit ▴ below lg; open it, fill it, send.
    const beacon = dock.querySelector<HTMLElement>('.aprs-dock-beacon')!
    const edit = within(beacon).getByRole('button', { name: /edit/i })
    if (dock.querySelector('.aprs-dock-beacon .aprs-dock-fields') == null) fireEvent.click(edit)
    const fields = await waitFor(() => {
      const el = dock.querySelector<HTMLElement>('.aprs-dock-fields')
      expect(el).not.toBeNull()
      return el!
    })
    const [lat, lon] = within(fields).getAllByRole('textbox') as HTMLInputElement[]
    fireEvent.change(lat, { target: { value: '42.1' } })
    fireEvent.change(lon, { target: { value: '-87.9' } })
    const fired = await fire(() => fireEvent.click(within(beacon).getByRole('button', { name: /send beacon/i })))
    expect(fired).toHaveLength(1)
    expect(fired[0]).toMatch(/^aprs_send_beacon /)
    expect(fired[0]).toContain('"lat":42.1')
  })

  it("JS8's Send sends what the box holds to the call in To", async () => {
    everySectionOn()
    await mountOn('js8')
    const keep = await waitFor(() => {
      const k = document.querySelector<HTMLElement>('main.board-frame[data-frame="js8"] > .cockpit-txdock > .cockpit-txdock-keep')
      expect(k).not.toBeNull()
      return k!
    })
    fireEvent.change(within(keep).getByRole('combobox', { name: /addressee/i }), { target: { value: 'W1AW' } })
    const box = keep.querySelector<HTMLInputElement>('input.js8-compose')
    expect(box, 'the compose box').not.toBeNull()
    fireEvent.change(box!, { target: { value: 'HELLO' } })
    const send = within(keep).getByRole('button', { name: /^send$/i }) as HTMLButtonElement
    await waitFor(() => expect(send.disabled).toBe(false))
    const fired = await fire(() => fireEvent.click(send))
    expect(fired).toHaveLength(1)
    expect(fired[0]).toMatch(/^js8_send /)
  })
})

// ── Tempo's and APRS's senders, wired by App ─────────────────────────────────────────────────────
//
// TempoFrame's own test holds which prop each control calls; this holds which App handler each prop IS, through the
// real api to the recorded bridge: 📣 Call CQ is the CQ start (set_chat_cq on, whatever the run is doing), not the
// run's toggle; the box with a station picked is a message to that station, not a broadcast; each other sender sends
// its own command. And APRS's ARISS chip only fills the path: it sends no beacon.
describe("the frames' senders, as App wires them", () => {
  /** Tempo's own control by selector, once the frame is up. */
  async function tempoControl(sel: string): Promise<HTMLElement> {
    let el: HTMLElement | null = null
    await waitFor(() => {
      el = document.querySelector<HTMLElement>(`main.board-frame[data-frame="tempo"] ${sel}`)
      expect(el, sel).not.toBeNull()
    })
    return el!
  }

  it('Tempo, no station picked, the CQ run on: 📣 starts the run (on), the run toggle stops it (off), each once', async () => {
    everySectionOn()
    snapOver = { chatCq: 'on', activePeer: null }
    await mountOn('chat', 'msg')
    const call = await tempoControl('.tempo-arm .tempo-call-cq')
    expect(await fire(() => fireEvent.click(call))).toEqual(['set_chat_cq {"on":true}'])
    const run = await tempoControl('.tempo-arm .cq-run-btn:not(.resume)')
    expect(await fire(() => fireEvent.click(run))).toEqual(['set_chat_cq {"on":false}'])
  })

  it('Tempo, the run paused: Resume resumes; the heartbeat, Roam and Hold Tx each send their own switch', async () => {
    everySectionOn()
    snapOver = { chatCq: 'paused', activePeer: null }
    await mountOn('chat', 'msg')
    expect(await fire(async () => fireEvent.click(await tempoControl('.tempo-arm .cq-run-btn.resume')))).toEqual(['resume_chat_cq'])
    const hb = await tempoControl('.tempo-arm .heartbeat-chip:not(.roam-toggle):not(.roam-gear)')
    expect(await fire(() => fireEvent.click(hb))).toEqual(['set_beacon {"on":true}'])
    const roam = await tempoControl('.tempo-arm .roam-toggle')
    expect(await fire(() => fireEvent.click(roam))).toEqual(['qsy_set_enabled {"on":true}'])
    const hold = await tempoControl('.cockpit-txstrip .op-btn.hold')
    expect(await fire(() => fireEvent.click(hold))).toEqual(['set_hold_tx_freq {"on":true}'])
  })

  it('Tempo, no station picked: a band key is the open broadcast', async () => {
    everySectionOn()
    snapOver = { activePeer: null }
    await mountOn('chat', 'msg')
    const key = await tempoControl('.tempo-keys .tempo-band-key')
    const fired = await fire(() => fireEvent.click(key))
    expect(fired).toHaveLength(1)
    expect(fired[0]).toMatch(/^broadcast \{"text":/)
  })

  it('Tempo, a station picked: the box and a quick reply are messages to that station, never a broadcast', async () => {
    everySectionOn()
    snapOver = { activePeer: 'W1AW' }
    await mountOn('chat', 'msg')
    const box = (await tempoControl('form.tempo-send input')) as HTMLInputElement
    await waitFor(() => expect(box.disabled).toBe(false))
    fireEvent.change(box, { target: { value: 'hello' } })
    expect(await fire(async () => fireEvent.submit(await tempoControl('form.tempo-send')))).toEqual(['send_message {"peer":"W1AW","text":"hello"}'])
    const reply = await tempoControl('.tempo-keys .quick-chip:not(.tempo-band-key)')
    const fired = await fire(() => fireEvent.click(reply))
    expect(fired).toHaveLength(1)
    expect(fired[0]).toMatch(/^send_message \{"peer":"W1AW",/)
  })

  it('Tempo: a tap on a message of ours that was never acknowledged sends it again, to its station, once', async () => {
    everySectionOn()
    const ours = { from: 'KD9TAW', to: 'W1AW', text: 'hello', outbound: true, noAck: true, ackId: 'a7', slot: 1 }
    snapOver = { activePeer: 'W1AW', conversations: [{ peer: 'W1AW', messages: [ours] }] }
    await mountOn('chat', 'msg')
    const bubble = await tempoControl('.bubble.resendable')
    expect(await fire(() => fireEvent.click(bubble))).toEqual(['resend_chat {"peer":"W1AW","ackId":"a7"}'])
  })

  it("Tempo's Drive sets the TX level, once, with the slider's value (the square law: position 0.5 is level 0.25)", async () => {
    everySectionOn()
    await mountOn('chat', 'msg')
    const drive = (await tempoControl('.cockpit-txstrip .cockpit-pwr input[type="range"]')) as HTMLInputElement
    expect(await fire(() => fireEvent.change(drive, { target: { value: '0.5' } }))).toEqual(['set_tx_level {"level":0.25}'])
  })

  it("APRS on the ISS channel with a WIDE path: the strip's ARISS chip fills the path and sends no beacon", async () => {
    everySectionOn()
    settingsAnswer = { ...defaultSettings, aprsChannelMhz: 145.825, aprsPath: ['WIDE1-1'] }
    // On the channel already, so the strip's note is free for the ISS hint (a wrong frequency would outrank it).
    snapOver = { radio: { dialMhz: 145.825, band: '2m', sideband: 'FM' } }
    await mountOn('aprs')
    const chip = await waitFor(() => {
      const c = document.querySelector<HTMLButtonElement>('main.board-frame[data-frame="aprs"] > .cockpit-txstrip .aprs-iss-note button')
      expect(c, 'the ARISS chip in the strip').not.toBeNull()
      return c!
    })
    // A position the beacon could go out with, so a chip that also sent the beacon would be seen sending it.
    const dock = document.querySelector<HTMLElement>('main.board-frame[data-frame="aprs"] > .cockpit-txdock')!
    if (dock.querySelector('.aprs-dock-beacon .aprs-dock-fields') == null) fireEvent.click(within(dock.querySelector<HTMLElement>('.aprs-dock-beacon')!).getByRole('button', { name: /edit/i }))
    const fields = await waitFor(() => {
      const el = dock.querySelector<HTMLElement>('.aprs-dock-fields')
      expect(el).not.toBeNull()
      return el!
    })
    const [lat, lon] = within(fields).getAllByRole('textbox') as HTMLInputElement[]
    fireEvent.change(lat, { target: { value: '42.1' } })
    fireEvent.change(lon, { target: { value: '-87.9' } })
    const m = mark()
    fireEvent.click(chip)
    await pause(300)
    expect(firedSince(m), 'the chip keys nothing').toEqual([])
    // It filled the path: the hint has gone from the strip.
    await waitFor(() => expect(document.querySelector('main.board-frame[data-frame="aprs"] > .cockpit-txstrip .aprs-iss-note')).toBeNull())
  })
})

