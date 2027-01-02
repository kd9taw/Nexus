// The toast-corner probe's stand-in backend (toastcorner-probe.mjs): the real app, a fake station.
// Settings overrides come from localStorage 'probe.settings'; every other api function the probe does not
// name answers {} (or [] on the Phone and CW screens), as the other desktop probes' stubs do.
import settingsFixture from '../src/components/__fixtures__/defaultSettings.json'

;(globalThis as any).__DEFAULT_ARR = location.hash.match(/phone|cw|psk/) != null
let over: any = {}
try { over = JSON.parse(localStorage.getItem('probe.settings') ?? '{}') } catch {}
const settings: any = { ...settingsFixture, ...over }
if (over.rigModel != null) settings.radios = settings.radios.map((r: any, i: number) => (i === 0 ? { ...r, rigModel: over.rigModel, rigModelName: over.rigModelName ?? r.rigModelName, rigConn: over.rigConn ?? r.rigConn } : r))
const keyed = localStorage.getItem('probe.keyed') === '1'
// `probe.catDown`: the radio configured and not answering CAT (`catOk: false`), for the CAT notice's page.
const catDown = localStorage.getItem('probe.catDown') === '1'
const phone = location.hash.includes('phone')
let snapshot: any = {
  mycall: 'KD9TAW', mygrid: 'EN52', mode: 'Normal', audio: {},
  radio: { dialMhz: phone ? 14.25 : 14.074, band: '20m', catOk: !catDown, sideband: 'USB', transmitting: keyed, rigKeyed: keyed, txEnabled: keyed, txAllowed: true,
    rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, slot: 0, operatingMode: phone ? 'USB' : 'DIGU',
    txSwr: 1.3, txAlc: 0.4, txPoW: 87, ratedWatts: 100, swrScaleVerified: true },
  aiCw: { enabled: false, status: '', text: '' },
  link: { tier: 'FT8', periodSecs: 15, snrDb: -8, dtSec: 0.1, freqHz: 1500, rv: 0, state: 'idle', quality: 1 },
  stations: [], conversations: [], activePeer: null, qso: null, fieldDay: null, recentDecodes: [], harqRescues: 0,
}
const calls: string[] = []
;(window as any).__probeCalls = calls
let listener: ((s: any) => void) | null = null

// `probe.usb` (JSON): the devices just plugged in, for the plug-in message's pages. It is the desktop app's alone.
const usb: any[] = JSON.parse(localStorage.getItem('probe.usb') ?? '[]')
// `probe.level`: the receive level line's pages, the desktop app's alone too. The level is good until the probe says
// otherwise (`__probeLevel`).
const levelPage = localStorage.getItem('probe.level') === '1'
let level = 'good'
;(window as any).__probeLevel = (state: string) => { level = state }
export async function getRxLevelAdvice(): Promise<any> { return { state: level, byGain: false } }
export function isTauri(): boolean { return usb.length > 0 || levelPage }
export async function newUsbDevices(): Promise<any> { return usb }
export function subscribeSnapshot(fn: (s: any) => void): () => void { listener = fn; return () => { listener = null } }
export async function getSnapshot(): Promise<any> { return snapshot }
// An over begins once the page is up: the plug-in message stays through it.
;(window as any).__probeKey = () => {
  snapshot = { ...snapshot, radio: { ...snapshot.radio, transmitting: true, rigKeyed: true, txEnabled: true } }
  listener?.(snapshot)
}
export async function setOperatingMode(): Promise<any> { return snapshot }
export async function setArea(): Promise<any> { return snapshot }
export async function getSettings(): Promise<any> { return settings }
export async function saveSettings(s: any): Promise<any> { calls.push('saveSettings'); Object.assign(settings, s); return settings }
export async function haltTx(): Promise<any> { calls.push('haltTx'); return snapshot }
export async function setTune(on: boolean): Promise<any> { calls.push('setTune:' + on); return snapshot }
export async function setPtt(on: boolean): Promise<any> { calls.push('setPtt:' + on); return snapshot }
export async function setTxEnabled(on: boolean): Promise<any> { calls.push('setTxEnabled:' + on); return snapshot }
export async function clientStatus(): Promise<any> { return null }
export async function askLog(): Promise<any> { throw new Error('no log') }
export async function getAwards(): Promise<any> { return { achievements: [] } }
export async function getJourney(): Promise<any> { return { firsts: [], feats: [], ladders: [] } }
export async function getBandPlan(): Promise<any> { return [] }
export async function getLicensedBandPlan(): Promise<any> { return [] }
export async function getFdRuleset(): Promise<any> { return null }
export async function logOperators(): Promise<any> { return [] }
export async function logActivations(): Promise<any> { return [] }
export async function radioLaunchInfo(): Promise<any> { return { showPicker: false } }
export async function uiStateLoad(): Promise<any> { return {} }
export async function getAllSpots(): Promise<any> { return [] }
export async function getNeedAlerts(): Promise<any> { return [] }
export async function getPropagation(): Promise<any> { return null }
export async function getFeedHealth(): Promise<any> { return null }
export async function getXrayNow(): Promise<any> { return null }
export async function getDxpedWindows(): Promise<any> { return [] }
export async function getSatSchedule(): Promise<any> { return [] }
export async function getSatTrackStatus(): Promise<any> { return null }
export async function getIssPass(): Promise<any> { return null }
export async function getTleStatus(): Promise<any> { return null }
export async function appVersion(): Promise<any> { return '0.0.0-probe' }
export async function getSpectrumRow(): Promise<any> { return { row: new Array(512).fill(0.1), loHz: 0, hiHz: 4000, source: 'audio' } }
export async function getScopeFrame(lo: number, hi: number): Promise<any> {
  return { seq: 1, tMs: Date.now(), source: 'audio', loHz: lo, hiHz: hi, scale: { kind: 'relative' }, bins: new Array(512).fill(0.2) }
}
export async function getRfFrame(): Promise<any> { return null }
// RTTY's and JTTY's state as the cockpits read it on mount (the folded-dock pages; waterfalls-api.ts's shapes): the
// generated `{}` default has no `charConf`, and RTTY crashed on it.
// `probe.rtty` (JSON) lays a page's own fields over the idle state: an auto QSO under way, so its Abort is drawn.
let rttyOver: any = {}
try { rttyOver = JSON.parse(localStorage.getItem('probe.rtty') ?? '{}') } catch {}
const rtty: any = { armed: true, afcHz: 0, afcLocked: false, text: '', charConf: [], baud: 45.45, shiftHz: 170, backend: 'afsk',
  sending: false, latched: false, keyerError: null, markHz: 2125, spaceHz: 2295, auto: false, seqState: 'idle', peer: null, peerExchange: [], heardCq: null,
  ...rttyOver }
const jtty: any = { armed: true, rxHz: 1500, ftolHz: 20, lowHz: 200, highHz: 3000, lines: [], heard: [], notice: null }
export async function getRttyState(): Promise<any> { return rtty }
export async function rttyAutoArm(): Promise<any> { return rtty }
export async function rttyArm(): Promise<any> { return rtty }
export async function getJttyState(): Promise<any> { return jtty }
export async function jttyAutoArm(): Promise<any> { return jtty }
export async function jttyArm(): Promise<any> { return jtty }
export async function jttySetBand(lo: number, hi: number): Promise<any> { return { ...jtty, lowHz: lo, highHz: hi } }
// JS8's and APRS's state, as their cockpits read it on mount (the plug-in message's pages).
const js8: any = { speed: 'normal', rxSpeeds: 15, txEnabled: false, sending: false, hbOn: false, hbNextAtMs: null, hbIntervalMin: 0, autoreply: true,
  relay: true, hbAck: false, armed: { autoreply: false, relay: false, hbAck: false, hb: false }, idleMinutes: 0, idleLimitMin: 60, idleTripped: false,
  activity: [], stations: [], inbox: [], queue: [], pendingReply: null, lastError: null }
export async function getJs8State(): Promise<any> { return js8 }
export async function js8Enter(): Promise<any> { return js8 }
export async function getAprsStations(): Promise<any> { return { ttlMin: 60, fadeAfterMin: 20, stations: [] } }
export async function getAprsHeard(): Promise<any> { return [] }
export async function getAprsHealth(): Promise<any> {
  return { arm: 'explicit', audioPeak: 0.2, lastAudioUnix: null, drains: 0, framesSeen: 0, framesDecoded: 0, lastDecodeUnix: null, lastFrameUnix: null }
}
export async function getAprsIsStatus(): Promise<any> {
  return { enabled: false, connected: false, verified: false, packets: 0, lastPacketUnix: null, uplinkEnabled: false, uploaded: 0, gateRejected: 0, lastReject: null }
}
export async function getAprsTxNotice(): Promise<any> { return null }
export async function aprsAutoArm(): Promise<any> { return true }
export async function aprsArm(): Promise<any> { return [] }
export async function aprsTune(): Promise<any> { return snapshot }
export async function cwDecode(): Promise<any> {
  return { text: '', pending: '', wpm: null, sent: [], keyerError: null, paddleTookOver: false, unassisted: false, candidates: [],
    workedCall: null, rst: null, name: null, turn: null }
}
;(window as any).__probePush = () => listener?.(snapshot)
