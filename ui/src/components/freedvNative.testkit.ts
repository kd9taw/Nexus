// Made-up FreeDV data for the FreeDV pane's tests, the stop-line sweeps and ui/probe/freedvscreen-probe.mjs: one entry
// per state the pane has a sentence for. Placeholder calls only.
import type { FreedvNative, FreedvNativeHeard } from '../types'

export const HEARD = (now: number): FreedvNativeHeard[] => [
  { call: 'K1ABC', snrDb: 8, lastUnix: now - 5, times: 6, uncertain: false, frequencyHz: 14_236_000 },
  { call: 'VE3XYZ', snrDb: 3, lastUnix: now - 370, times: 2, uncertain: false, frequencyHz: 14_236_000 },
  { call: 'G0ABC', snrDb: -1, lastUnix: now - 850, times: 1, uncertain: false, frequencyHz: 14_236_000 },
  { call: 'W7XYZ', snrDb: 12, lastUnix: now - 1900, times: 9, uncertain: false, frequencyHz: 14_236_000 },
]

type Channel = FreedvNative['channels'][number]
/** The channels as the station names them, FreeDV's list whole, for one of two operators: a General in the US, and one
 *  in Germany whose license Nexus does not know. */
export const channelsOf = (who: 'General' | 'German'): Channel[] => {
  const us = who === 'General'
  const all: [string, number[]][] = [
    ['160m', [1.867]], ['80m', [3.622, 3.64, 3.69, 3.694, 3.8]], ['60m', us ? [5.4035] : [5.4035, 5.3685]], ['40m', [7.174, 7.194]],
    ['20m', [14.236, 14.24]], ['17m', [18.118]], ['15m', [21.313]], ['12m', [24.933]], ['10m', [28.33, 28.72]],
  ]
  const lock = (band: string, mhz: number) => (us ? (band === '80m' || mhz === 7.174 ? 'license' : null) : mhz === 3.8 ? 'country' : null)
  return all.flatMap(([band, dials]) => dials.map((mhz) => ({ band, mhz, locked: lock(band, mhz), check: !us && (band === '160m' || band === '60m') })))
}

/** FreeDV is the mode, its program runs and no signal is there. */
export const idleFreedv = (now: number): FreedvNative => ({
  selected: true,
  helper: 'ready',
  retryInSecs: null,
  attempt: null,
  lastWords: null,
  callsigns: true,
  inSync: false,
  snrDb: null,
  offsetHz: null,
  mistuned: 0,
  callOverdue: false,
  overEndedUnix: null,
  overEndedCall: null,
  squelchOpen: false,
  squelchDb: 2,
  hearBand: false,
  liveCall: null,
  liveCallSure: false,
  heard: HEARD(now).slice(1),
  gapsLastMinute: 0,
  speakerOn: true,
  micOk: true,
  txState: 'idle',
  overStartUnix: null,
  callSent: false,
  shortOverUnix: null,
  micDb: null,
  micWord: 'good',
  micLeveled: true,
  refusal: null,
  channels: channelsOf('General'),
})

const sync = { inSync: true, squelchOpen: true, snrDb: 8, offsetHz: -35 } as const

/** Every state, by name, on top of `idleFreedv`. */
export const freedvStates = (now: number): Record<string, Partial<FreedvNative>> => ({
  starting: { helper: 'starting', heard: [] },
  listening: {},
  mistuned: { mistuned: 1 },
  'in sync': { ...sync },
  // Tuned about 125 Hz off: sync, a good signal, and an offset that says it is right.
  'call overdue': { ...sync, offsetHz: 0, callOverdue: true },
  'call heard': { ...sync, liveCall: 'K1ABC', liveCallSure: true, heard: HEARD(now) },
  'call uncertain': { ...sync, liveCall: 'K1ABC', heard: HEARD(now).map((h) => (h.call === 'K1ABC' ? { ...h, times: 3, uncertain: true } : h)) },
  'over ended': { overEndedUnix: now - 1, overEndedCall: 'K1ABC', heard: HEARD(now) },
  squelched: { ...sync, squelchOpen: false, snrDb: -1, offsetHz: 10, squelchDb: 4 },
  'hearing the band': { ...sync, offsetHz: 0, hearBand: true, squelchDb: null },
  'speaker off': { ...sync, speakerOn: false },
  'no microphone': { micOk: false, refusal: 'noMic' },
  'helper stopped': { helper: 'restarting', retryInSecs: 5, attempt: 2 },
  // The last status said a signal in sync with a call: none of it may be shown.
  'not answering': { ...sync, helper: 'notAnswering', liveCall: 'K1ABC', heard: HEARD(now) },
  'given up': { helper: 'gaveUp', lastWords: 'bad frame: type 0x40' },
  'given up, speaker off': { helper: 'gaveUp', speakerOn: false },
  'not in this build': { helper: 'absent', heard: [] },
  'too slow': { gapsLastMinute: 14 },
  'first seconds of an over': { txState: 'onAir', overStartUnix: now - 2, micDb: -22, micWord: null, heard: HEARD(now) },
  transmitting: { txState: 'onAir', overStartUnix: now - 7, callSent: true, micDb: -18, heard: HEARD(now) },
  'microphone too quiet': { txState: 'onAir', overStartUnix: now - 7, callSent: true, micDb: -52, micWord: 'quiet', micLeveled: false, heard: HEARD(now) },
  'microphone too loud': { txState: 'onAir', overStartUnix: now - 7, callSent: true, micDb: 0, micWord: 'loud', heard: HEARD(now) },
  'last over too loud': { micWord: 'loud' },
  'over too short': { shortOverUnix: now - 1 },
  'refused: not yet': { refusal: 'notYet' },
  'refused: licence': { refusal: 'licence' },
  'refused: TX off': { refusal: 'txOff' },
  'refused: no call': { refusal: 'noCall' },
  'refused: not running': { refusal: 'notRunning' },
})
