/** Settings ▸ My station: what each light claims, and what it rests on.
 *
 * ⛔ GREEN IS ONLY EVER A CHECK THAT WAS MADE AND CAME BACK GOOD. A thing Nexus did not check, cannot check, or
 * checked too long ago is `unknown`, and its words say which. Four checks are not built (whether the transmit audio
 * reaches the radio, whether Nexus can key it, the radios not in use, the antenna): they are listed, always `unknown`,
 * beside the light they would otherwise seem to be part of.
 *
 * Read from the SAVED settings and the station's own reports, never from a form being typed in: a light says how the
 * station stands, not how it would stand after Save.
 *
 * The derivation lives here, as `connHealth.ts` does, because which fault speaks first is a judgement with an order that
 * matters. Pure: no React, no api, no clock of its own (`now` comes in).
 */
import { levelZone, rxLevelDb } from '../components/LevelMeter'
import type { AudioErrorKind, CredStatus, FeedHealth, LogCopyView, RadioProfile, RadioStatus, Settings } from '../types'
import { isOnAir } from '../types'
import type { RotorSeen } from '../features/rotorSeen'
import type { RemoteStationStatus } from '../remote-native/types'
import { displayLocalDateTime } from '../features/dateFormat'
import { isRadioRefusal } from '../radioRefusal'
import { catDetailText } from '../features/catDetail'
import { t } from '../i18n'
import { connState, dotClass } from './connHealth'

/** `good` checked and good · `look` works, or is starting, and needs a look · `bad` checked and failing · `unknown` not
 *  checked. */
export type Light = 'good' | 'look' | 'bad' | 'unknown'

/** Where a press goes: a registry section or group, and the line on it that cures the fault, by its help text's name or
 *  its control's `data-setting`. */
export interface Landing {
  where: string
  help?: string
  setting?: string
}

export interface Verdict {
  light: Light
  /** What is claimed, in a few words. */
  claim: string
  /** What it rests on, or why it is not known. */
  why?: string
  to: Landing
}

export type PartId = 'station' | 'sound' | 'radio' | 'power' | 'antenna'

export interface Part extends Verdict {
  /** The part's page: a Settings tab's id. The sound stands on Radio's. */
  id: PartId
  /** What is set, as values. */
  facts: string[]
  /** What the light does not cover, each with its own light. */
  others: Verdict[]
}

export type AlsoId = 'clock' | 'uploads' | 'spots' | 'logCopy' | 'heard' | 'remote'

export interface Also extends Verdict {
  id: AlsoId
}

/** A fault to put right, or a thing left to fill in. */
export interface Need {
  id: string
  light: 'bad' | 'look'
  title: string
  why: string[]
  /** The likely causes, the likeliest first. */
  causes: string[]
  to: Landing
}

export interface SafetyValue {
  id: 'licence' | 'maxPower' | 'swrStop' | 'tuneTimeout' | 'watchdog'
  value: string
}

export interface StationHealth {
  parts: Part[]
  needs: Need[]
  safety: SafetyValue[]
  also: Also[]
}

/** An answer and when it came (ms). */
export interface Read<T> {
  value: T
  at: number
}

export interface StationReads {
  /** The settings as saved; null until read. */
  saved: Settings | null
  radio: RadioStatus | undefined
  /** When the station last reported (ms); null while it has not since this page opened. */
  radioAt: number | null
  /** The one read of the stored logins the panel makes; null until it answers. */
  creds: Read<CredStatus[]> | null
  feeds: Read<FeedHealth> | null
  /** Since when a spot feed that should run has had no connection, as this page has seen it (ms). */
  feedsDownSince: number | null
  logCopy: Read<LogCopyView> | null
  remote: Read<RemoteStationStatus> | null
  rotor: RotorSeen | null
  now: number
  /** The sound device's name as the Sound page shows it. */
  deviceName: (device: string) => string
  /** The licence class as the You page names it. */
  licenceName: (value: string) => string
}

/** The station reports three times a second; this long without one is no report. */
export const REPORT_STALE_MS = 10_000
/** The page's own reads come every 30 s: three missed is not known any more. */
export const READ_STALE_MS = 95_000
/** The stored logins are read once for a visit (asking the keyring again and again crashed one), so a good answer is
 *  only good for a while. */
export const CREDS_STALE_MS = 300_000
/** A rotator's position is asked for every 2 s by whoever watches it. */
export const ROTOR_STALE_MS = 10_000
/** A feed still down after this has failed, not blinked (features/connectionNotices.ts, `SERVICE_SETTLE_MS`). */
const FEED_SETTLE_MS = 180_000
/** Above this a PC clock's error shows in the log's times (shell/ShellBars.tsx). */
const CLOCK_LOOK_MS = 1000

/** Flex models, whose SWR reading comes only with the radio's native stream (SettingsRotatorAmpTab.tsx). */
const FLEX = [2036, 23005]

const RANK: Record<Light, number> = { good: 0, unknown: 1, look: 2, bad: 3 }

/** "14:05", this computer's time. */
const clock = (ms: number): string => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const when = (unix: number): string => displayLocalDateTime(new Date(unix * 1000))
const text = (s: string | null | undefined): string => (s ?? '').trim()

/** The profile in use, which the flat fields mirror unless the form is on another radio. */
function activeRadio(s: Settings): Settings | RadioProfile {
  return s.radios?.find((r) => r.id === s.activeRadio) ?? s
}

/** The audio-error line's kinds that are the radio's, not the sound's. */
const RADIO_KINDS: readonly AudioErrorKind[] = ['ptt', 'pttUnconfirmed', 'unkeyUnconfirmed', 'flexAddress']
/** …and those receive works through. */
const WORKS_THROUGH: readonly AudioErrorKind[] = ['flexAudio', 'monitor', 'voiceMic', 'recording', 'decodeCrash']

/** Whether the station has reported lately enough for its word to stand. */
const reporting = (r: StationReads): r is StationReads & { radio: RadioStatus; radioAt: number } =>
  r.radio != null && r.radioAt != null && r.now - r.radioAt <= REPORT_STALE_MS

/** Why nothing is known from the station: no report yet, or none since. */
const silentClaim = (r: StationReads): string =>
  r.radioAt == null ? t('settings.home.waiting') : t('settings.home.notSince', { time: clock(r.radioAt) })

/** The verdict that speaks for a part: a fault, then a thing to look at, else the part's own. */
export function speaks(own: Verdict, others: Verdict[]): Verdict {
  const worst = others.reduce((a, b) => (RANK[b.light] > RANK[a.light] ? b : a), own)
  return RANK[worst.light] > RANK.unknown ? worst : own
}

const GRID = /^[a-r]{2}\d{2}([a-x]{2})?/i

function you(r: StationReads): Part {
  const to: Landing = { where: 'operator-radio' }
  const s = r.saved
  if (!s) return { id: 'station', facts: [], others: [], light: 'unknown', claim: t('settings.home.waiting'), to }
  const call = text(s.mycall)
  const grid = text(s.mygrid)
  const own: Verdict = !call
    ? { light: 'look', claim: t('settings.home.you.noCall'), to }
    : !grid
      ? { light: 'look', claim: t('settings.home.you.noGrid'), to }
      : !GRID.test(grid)
        ? { light: 'look', claim: t('settings.home.you.badGrid'), to }
        : { light: 'good', claim: t('settings.home.you.filled'), to }
  const facts = [[call, grid].filter(Boolean).join(' · '), r.licenceName(s.licenseClass || 'open')]
  return { id: 'station', facts: facts.filter(Boolean), others: [], ...own }
}

function sound(r: StationReads): Part {
  const input: Landing = { where: 'audio', help: 'settings.audio.input.hint' }
  const gain: Landing = { where: 'audio', help: 'settings.audio.rxGain.hint' }
  const a = r.saved ? activeRadio(r.saved) : null
  const facts: string[] = []
  if (a) {
    facts.push(
      a.rigConn === 'tci' && a.tciAudio !== false
        ? t('settings.home.sound.tci')
        : a.audioIn
          ? r.deviceName(a.audioIn)
          : t('settings.audio.device.systemDefault'),
    )
  }
  const others: Verdict[] = [
    { light: 'unknown', claim: t('settings.home.sound.txUnchecked'), to: { where: 'audio', help: 'settings.audio.output.hint' } },
  ]
  const part = (v: Verdict): Part => ({ id: 'sound', facts, others, ...v })
  if (!reporting(r)) return part({ light: 'unknown', claim: silentClaim(r), to: input })
  const kind = r.radio.audioErrorKind
  const said = text(r.radio.audioError)
  if (said && kind === 'engineStopped') return part({ light: 'bad', claim: t('settings.home.stopped'), why: said, to: input })
  if (said && (kind === 'soundCard' || kind === 'noReceiveAudio')) {
    return part({ light: 'bad', claim: t('settings.home.sound.device'), why: said, to: input })
  }
  // While the station transmits, the level is not the receiver's.
  if (isOnAir(r.radio) || r.radio.tuning) return part({ light: 'unknown', claim: t('settings.home.sound.onAir'), to: input })
  const db = rxLevelDb(r.radio.rxLevel)
  facts.push(t('settings.home.sound.level', { db: `${Math.round(db)} dB` }))
  if (db <= 0) return part({ light: 'bad', claim: t('settings.home.sound.none'), to: input })
  if (said && !(kind && RADIO_KINDS.includes(kind))) {
    // A kind this page does not know says nothing about receive still working: a fault.
    const through = kind != null && WORKS_THROUGH.includes(kind)
    return part({ light: through ? 'look' : 'bad', claim: t('settings.home.sound.problem'), why: said, to: input })
  }
  const zone = levelZone(db)
  if (zone === 'low') return part({ light: 'look', claim: t('settings.home.sound.quiet'), to: gain })
  if (zone === 'hot') return part({ light: 'look', claim: t('settings.home.sound.loud'), to: gain })
  return part({ light: 'good', claim: t('settings.home.sound.arriving'), to: input })
}

/** Where the radio's CAT is reached, as values: "COM5 · 115200". */
function connection(a: Settings | RadioProfile): string {
  switch (a.rigConn) {
    case 'omnirig':
      return 'OmniRig'
    case 'network':
      return text(a.rigAddr)
    case 'icomlan':
      return text(a.icomLanHost)
    case 'tci':
      return `TCI · ${a.tciHost || '127.0.0.1'}`
    default:
      return text(a.serialPort) ? `${a.serialPort} · ${a.baud}` : ''
  }
}

const hasCat = (a: Settings | RadioProfile): boolean =>
  a.rigModel !== 0 || a.rigConn === 'omnirig' || a.rigConn === 'icomlan' || a.rigConn === 'tci'

function radio(r: StationReads): Part {
  const a = r.saved ? activeRadio(r.saved) : null
  // A serial radio's port is the line to look at; another connection's lines are its section's first.
  const link: Landing =
    a && hasCat(a) && !['omnirig', 'network', 'icomlan', 'tci'].includes(a.rigConn)
      ? { where: 'rig-control', help: 'settings.rigControl.serialPort.hint.other' }
      : { where: 'rig-control' }
  const ptt: Landing = { where: 'rig-control', setting: 'pttMethod' }
  const facts = a && hasCat(a) ? [a.rigModel !== 0 ? text(a.rigModelName) : '', connection(a)].filter(Boolean) : []
  const others: Verdict[] = [
    { light: 'unknown', claim: t('settings.home.radio.keyUnchecked'), why: t('settings.home.radio.keyUnchecked.why'), to: ptt },
  ]
  const more = (r.saved?.radios ?? []).filter((x) => x.enabled && x.id !== r.saved?.activeRadio)
  if (more.length > 0) {
    others.push({ light: 'unknown', claim: t('settings.home.radio.othersUnchecked', { names: more.map((x) => x.name).join(', ') }), to: { where: 'radios' } })
  }
  const part = (v: Verdict): Part => ({ id: 'radio', facts, others, ...v })
  if (!reporting(r)) return part({ light: 'unknown', claim: silentClaim(r), to: link })
  const { catOk, audioErrorKind: kind } = r.radio
  const said = text(r.radio.audioError)
  const detail = text(r.radio.catDetail)
  // With its loop ended nothing asks the radio any more, so the last answer is no answer.
  if (said && kind === 'engineStopped') return part({ light: 'bad', claim: t('settings.home.stopped'), why: said, to: link })
  if (said && kind === 'unkeyUnconfirmed') return part({ light: 'bad', claim: t('settings.home.radio.unkey'), why: said, to: ptt })
  if (catOk === false) {
    return isRadioRefusal(detail)
      ? part({ light: 'unknown', claim: t('settings.home.radio.elsewhere'), to: { where: 'radios' } })
      : part({ light: 'bad', claim: t('settings.home.radio.silent'), why: detail && catDetailText(detail), to: link })
  }
  if (said && kind === 'ptt') return part({ light: 'bad', claim: t('settings.home.radio.ptt'), why: said, to: ptt })
  if (said && kind === 'pttUnconfirmed') return part({ light: 'look', claim: t('settings.home.radio.pttLate'), why: said, to: ptt })
  if (said && kind === 'flexAddress') return part({ light: 'look', claim: t('settings.home.radio.problem'), why: said, to: { where: 'rig-advanced' } })
  const warned = text(r.radio.radioConfigWarning)
  if (warned) return part({ light: 'look', claim: t('settings.home.radio.problem'), why: warned, to: link })
  if (catOk === true) return part({ light: 'good', claim: t('settings.home.radio.answers'), to: link })
  return part({ light: 'unknown', claim: a && hasCat(a) ? t('settings.home.waiting') : t('settings.home.radio.none'), to: link })
}

/** Whether the SWR stop is on and can act, as the engine decides it: the radio's scale is one Nexus can trust, and a
 *  Flex's meter is arriving. */
function swrStop(r: StationReads): Verdict {
  const to: Landing = { where: 'transmit-limits', setting: 'swrStopEnabled' }
  if (!r.saved || !reporting(r)) return { light: 'unknown', claim: silentClaim(r), to }
  const on = r.saved.swrStopEnabled === true
  const trusted = r.radio.swrScaleVerified === true
  if (!on) {
    return trusted
      ? { light: 'look', claim: t('settings.home.power.swrOff'), to }
      : { light: 'unknown', claim: t('settings.home.power.swrNone'), to }
  }
  const noStream = FLEX.includes(activeRadio(r.saved).rigModel) && r.radio.flexMeterStream !== true
  if (!trusted || noStream) {
    return {
      light: 'look',
      claim: t('settings.home.power.swrDead'),
      why: trusted ? t('settings.transmit.swrStop.noMeterStream') : t('settings.transmit.swrStop.unverified'),
      to: { ...to, ...(trusted ? { where: 'rig-advanced', setting: undefined } : {}) },
    }
  }
  if (r.radio.catOk !== true || r.radio.audioErrorKind === 'engineStopped') {
    return { light: 'unknown', claim: t('settings.home.power.swrWaits'), to }
  }
  // The radio answers, but gave no SWR while it transmitted.
  if (r.radio.swrStopUnread) return { light: 'look', claim: t('settings.home.power.swrDead'), why: t('settings.home.power.swrWaits'), to }
  return { light: 'good', claim: t('settings.home.power.swrOn'), why: t('settings.home.power.swrOn.why'), to }
}

function amplifier(r: StationReads): Verdict | null {
  const a = r.saved ? activeRadio(r.saved) : null
  if (!a || !text(a.ampModel)) return null
  const to: Landing = { where: 'amplifier' }
  if (!reporting(r) || !r.radio.amp) return { light: 'unknown', claim: t('settings.home.power.ampUnchecked'), to }
  if (!r.radio.amp.linked) return { light: 'bad', claim: t('settings.home.power.ampSilent'), to }
  if (r.radio.amp.alarmRaised) return { light: 'bad', claim: t('settings.home.power.ampAlarm'), to }
  if (r.radio.amp.warningRaised) return { light: 'look', claim: t('settings.home.power.ampWarning'), to }
  return { light: 'good', claim: t('settings.home.power.ampAnswers'), to }
}

function power(r: StationReads): Part {
  const s = r.saved
  const own = swrStop(r)
  const others: Verdict[] = []
  if (s && !(s.txWatchdogMin > 0)) {
    others.push({ light: 'look', claim: t('settings.home.power.watchdogOff'), to: { where: 'transmit-limits', setting: 'txWatchdogMin' } })
  }
  const amp = amplifier(r)
  if (amp) others.push(amp)
  const values = safety(r)
  const facts = values.filter((v) => v.id === 'maxPower' || v.id === 'watchdog').map((v) => `${safetyName(v.id)}: ${v.value}`)
  return { id: 'power', facts, ...withOthers(own, others) }
}

/** `own`, or the one of `others` that speaks for it, with the rest beside it. */
function withOthers(own: Verdict, others: Verdict[]): Verdict & { others: Verdict[] } {
  const first = speaks(own, others)
  return { ...first, others: [own, ...others].filter((v) => v !== first) }
}

function antenna(r: StationReads): Part {
  const to: Landing = { where: 'rotator' }
  const a = r.saved ? activeRadio(r.saved) : null
  const others: Verdict[] = [{ light: 'unknown', claim: t('settings.home.antenna.unseen'), to: { where: 'antenna-gain' } }]
  const set = a != null && ((a.rotatorModel ?? 0) > 0 || text(a.rotatorHost) !== '')
  const facts = a && set ? [text(a.rotatorHost) || text(a.rotatorPort)].filter(Boolean) : []
  const part = (v: Verdict): Part => ({ id: 'antenna', facts, others, ...v })
  if (!a) return part({ light: 'unknown', claim: t('settings.home.waiting'), to })
  if (!set) return part({ light: 'unknown', claim: t('settings.home.antenna.noRotator'), to })
  const seen = r.rotor
  // Asking the rotator puts a question on its line, and opening Settings asks nothing: what another screen heard, or
  // not known.
  if (!seen) return part({ light: 'unknown', claim: t('settings.home.antenna.unchecked'), why: t('settings.home.antenna.unchecked.why'), to })
  if (r.now - seen.at > ROTOR_STALE_MS) {
    return part({ light: 'unknown', claim: t('settings.home.antenna.notSince', { time: clock(seen.at) }), why: t('settings.home.antenna.unchecked.why'), to })
  }
  if (seen.state.reading === 'notAnswering') return part({ light: 'bad', claim: t('settings.home.antenna.silent'), to })
  if (seen.state.reading !== 'position' && seen.state.reading !== 'noPosition') {
    return part({ light: 'unknown', claim: t('settings.home.antenna.unchecked'), why: t('settings.home.antenna.unchecked.why'), to })
  }
  if (seen.state.azDeg != null) facts.push(`${String(Math.round(seen.state.azDeg)).padStart(3, '0')}°`)
  return part({ light: 'good', claim: t('settings.home.antenna.answers'), to })
}

/** A cap as the box under Max power shows it: a percentage, or full. */
const cap = (v: number | null | undefined): string => (v == null ? t('settings.home.safety.full') : `${Math.round(v * 100)}%`)

function safety(r: StationReads): SafetyValue[] {
  const s = r.saved
  if (!s) return []
  return [
    { id: 'licence', value: r.licenceName(s.licenseClass || 'open') },
    { id: 'maxPower', value: `Phone ${cap(s.maxPowerPhone)} · CW ${cap(s.maxPowerCw)} · Digital ${cap(s.maxPowerDigital)}` },
    {
      id: 'swrStop',
      value: s.swrStopEnabled === true ? t('settings.home.safety.swrAbove', { swr: `${s.swrStopThreshold ?? 2.5}:1` }) : t('settings.home.safety.off'),
    },
    { id: 'tuneTimeout', value: `${s.tuneTimeoutSecs || 12} s` },
    { id: 'watchdog', value: s.txWatchdogMin > 0 ? `${s.txWatchdogMin} min` : t('settings.home.safety.off') },
  ]
}

export function safetyName(id: SafetyValue['id']): string {
  switch (id) {
    case 'licence':
      return t('settings.home.safety.licence')
    case 'maxPower':
      return t('settings.home.safety.maxPower')
    case 'swrStop':
      return t('settings.home.safety.swrStop')
    case 'tuneTimeout':
      return t('settings.home.safety.tuneTimeout')
    case 'watchdog':
      return t('settings.home.safety.watchdog')
  }
}

function clockCheck(r: StationReads): Also {
  const to: Landing = { where: 'digital-ft8-ft4', help: 'settings.digital.clockCheck.hint' }
  const say = (light: Light, claim: string): Also => ({ id: 'clock', light, claim, to })
  if (!reporting(r)) return say('unknown', silentClaim(r))
  const { clockGrossMs, clockOffsetMs, clockAgeSecs } = r.radio
  const secs = (ms: number) => `${ms > 0 ? '+' : ''}${(ms / 1000).toFixed(2)} s`
  if (clockGrossMs != null) return say('bad', t('settings.home.clock.gross', { offset: secs(clockGrossMs) }))
  if (clockOffsetMs != null) {
    return Math.abs(clockOffsetMs) > CLOCK_LOOK_MS
      ? say('look', t('settings.home.clock.off', { offset: secs(clockOffsetMs) }))
      : say('good', t('settings.home.clock.good', { offset: secs(clockOffsetMs) }))
  }
  if (clockAgeSecs != null) return say('unknown', t('settings.home.notSince', { time: clock(r.now - clockAgeSecs * 1000) }))
  return say('unknown', t('settings.home.notChecked'))
}

/** Where each upload service's line is. */
const SERVICE_AT: Record<string, string> = {
  lotw: 'confirmations--lotw',
  eqsl: 'confirmations--eqsl',
  'qrz-logbook': 'confirmations--qrz',
  clublog: 'confirmations--clublog',
  hrdlog: 'confirmations--hrdlog',
  wrl: 'confirmations--world-radio-league',
  cloudlog: 'confirmations--cloudlog-wavelog',
}

function uploads(r: StationReads): Also {
  const say = (light: Light, claim: string, at?: CredStatus, why?: string): Also => ({
    id: 'uploads', light, claim, why, to: { where: (at && SERVICE_AT[at.id]) ?? 'confirmations' },
  })
  if (!r.creds) return say('unknown', t('settings.home.waiting'))
  const rows = r.creds.value.filter((c) => c.uploads).map((c) => ({ c, dot: dotClass(connState(c)), state: connState(c) }))
  const names = (xs: typeof rows) => xs.map((x) => x.c.connector).join(', ')
  // A failure stands until the station says otherwise; only a good answer goes out of date.
  const bad = rows.filter((x) => x.dot === 'bad')
  if (bad.length > 0) return say('bad', t('settings.home.uploads.failing', { names: names(bad) }), bad[0].c, text(bad[0].c.lastFailureDetail) || undefined)
  const idle = rows.filter((x) => x.dot === 'warn')
  if (idle.length > 0) return say('look', t('settings.home.uploads.untried', { names: names(idle) }), idle[0].c)
  const good = rows.filter((x) => x.dot === 'on')
  if (good.length > 0) {
    if (r.now - r.creds.at > CREDS_STALE_MS) return say('unknown', t('settings.home.notSince', { time: clock(r.creds.at) }))
    return say('good', t('settings.home.uploads.through', { names: names(good) }))
  }
  return say('unknown', rows.some((x) => x.state === 'off') ? t('settings.home.off') : t('settings.home.notSetUp'))
}

function spots(r: StationReads): Also {
  const say = (light: Light, claim: string): Also => ({ id: 'spots', light, claim, to: { where: 'spot-sources' } })
  const s = r.saved
  if (!s) return say('unknown', t('settings.home.waiting'))
  if (s.clusterEnabled === false || s.unassistedMode) return say('unknown', t('settings.home.off'))
  if (!r.feeds) return say('unknown', t('settings.home.waiting'))
  if (r.now - r.feeds.at > READ_STALE_MS) return say('unknown', t('settings.home.notSince', { time: clock(r.feeds.at) }))
  const states = [r.feeds.value.cluster, r.feeds.value.phoneCluster].map((f) => f?.state).filter((x) => x !== 'off')
  if (states.length === 0) return say('unknown', t('settings.home.off'))
  if (states.some((x) => x === 'connecting' || x === 'reconnecting')) {
    const failed = r.feedsDownSince != null && r.now - r.feedsDownSince >= FEED_SETTLE_MS
    return failed ? say('bad', t('settings.home.spots.down')) : say('look', t('settings.home.spots.connecting'))
  }
  // Green only for the words that say a session is up. `waiting` is an older station's word for "not told"; a feed missing
  // from the answer, or a word not known here, is no more than that.
  return states.every((x) => x === 'connected' || x === 'live' || x === 'idle')
    ? say('good', t('settings.home.spots.connected'))
    : say('unknown', t('settings.home.notChecked'))
}

function logCopy(r: StationReads): Also {
  const say = (light: Light, claim: string): Also => ({ id: 'logCopy', light, claim, to: { where: 'log-copy' } })
  if (!r.logCopy) return say('unknown', t('settings.home.waiting'))
  if (r.now - r.logCopy.at > READ_STALE_MS) return say('unknown', t('settings.home.notSince', { time: clock(r.logCopy.at) }))
  const v = r.logCopy.value
  if (!v.on) return say('unknown', t('settings.home.logCopy.off'))
  if (v.failed && (!v.last || v.failed.at >= v.last.at)) return say('bad', t('settings.home.logCopy.failed', { time: when(v.failed.at) }))
  if (v.missing || v.held > 0) return say('look', t('settings.home.logCopy.look'))
  return v.last ? say('good', t('settings.home.logCopy.last', { time: when(v.last.at) })) : say('unknown', t('settings.home.logCopy.none'))
}

function heard(r: StationReads): Also {
  const say = (claim: string): Also => ({ id: 'heard', light: 'unknown', claim, to: { where: 'spot-sources' } })
  if (!r.saved) return say(t('settings.home.waiting'))
  return say(r.saved.pskreporter ? t('settings.home.heard.on') : t('settings.home.heard.off'))
}

function remote(r: StationReads): Also {
  const say = (light: Light, claim: string): Also => ({ id: 'remote', light, claim, to: { where: 'remote-access' } })
  if (!r.remote) return say('unknown', t('settings.home.waiting'))
  if (r.now - r.remote.at > READ_STALE_MS) return say('unknown', t('settings.home.notSince', { time: clock(r.remote.at) }))
  const v = r.remote.value
  // A window on its own logbook has no Remote: not offered there, not a fault.
  if (v.error === 'ownLogbook') return say('unknown', t('settings.home.notSetUp'))
  if (v.keyRefused || (v.error && v.phase !== 'connected')) return say('bad', t('settings.home.remote.failed'))
  switch (v.phase) {
    case 'connected':
      return say('good', t('settings.home.remote.connected'))
    case 'connecting':
    case 'reconnecting':
      return say('look', t('settings.home.remote.connecting'))
    case 'pairing':
    case 'approval':
      return say('look', t('settings.home.remote.pairing'))
    default:
      // Off or never paired with the service; it may still serve this network, which the station knows of itself.
      if (v.lan?.on) return v.lan.listening ? say('good', t('settings.home.remote.lan')) : say('look', t('settings.home.remote.lanWaits'))
      return say('unknown', v.phase === 'disabled' ? t('settings.home.off') : t('settings.home.notSetUp'))
  }
}

/** The reasons there are, each a line of its own. */
const reasons = (...why: (string | undefined)[]): string[] => why.filter((w): w is string => !!w)

/** What needs the operator, the first thing to put right first. A fault that explains another says so and stands for
 *  both. */
function needsOf(r: StationReads, parts: Record<PartId, Part>, also: Also[]): Need[] {
  const out: Need[] = []
  if (r.radioAt != null && !reporting(r)) {
    out.push({ id: 'station-silent', light: 'bad', title: t('settings.home.need.silent', { time: clock(r.radioAt) }), why: [t('settings.home.need.silent.why')], causes: [], to: { where: 'fault-logs' } })
  }
  const { station, sound: snd, radio: rig, power: pwr, antenna: ant } = parts
  if (station.light === 'look') out.push({ id: 'you', light: 'look', title: station.claim, why: [t('settings.home.need.you.why')], causes: [], to: station.to })
  const stopped = r.radio?.audioErrorKind === 'engineStopped'
  const silentToo = rig.light === 'bad' && snd.light === 'bad' && !stopped
  if (rig.light === 'bad') {
    const cat = r.radio?.catOk === false
    const port = r.saved ? connection(activeRadio(r.saved)) : ''
    out.push({
      id: 'radio', light: 'bad', title: rig.claim, to: rig.to,
      why: reasons(rig.why, silentToo ? t('settings.home.need.radio.soundToo') : ''),
      causes: cat && !stopped
        ? [t('settings.home.need.radio.cause.off'), port ? t('settings.home.need.radio.cause.link', { link: port }) : '', t('settings.home.need.radio.cause.held')].filter(Boolean)
        : [],
    })
  }
  if (snd.light === 'bad' && !stopped && !(silentToo && r.radio?.catOk === false)) {
    out.push({
      id: 'sound', light: 'bad', title: snd.claim, to: snd.to,
      why: [snd.why ?? t('settings.home.need.sound.why')],
      causes: [
        t('settings.home.need.sound.cause.device', { device: snd.facts[0] ?? '' }),
        t('settings.home.need.sound.cause.level'),
        t('settings.home.need.sound.cause.cable'),
      ],
    })
  }
  // The SWR stop switched on where it cannot act: the operator counts on something that will not happen.
  for (const v of [pwr, ...pwr.others]) {
    if (v.light === 'bad' || (v.light === 'look' && v.claim === t('settings.home.power.swrDead'))) {
      out.push({ id: v.to.where === 'amplifier' ? 'amplifier' : 'swr', light: v.light, title: v.claim, why: reasons(v.why), causes: [], to: v.to })
    }
  }
  if (ant.light === 'bad') out.push({ id: 'rotator', light: 'bad', title: ant.claim, why: [], causes: [t('settings.home.need.rotator.cause.off'), t('settings.home.need.rotator.cause.port')], to: ant.to })
  for (const a of also) {
    if (a.light === 'bad') out.push({ id: a.id, light: 'bad', title: `${alsoName(a.id)}: ${a.claim}`, why: reasons(a.why), causes: [], to: a.to })
  }
  return out
}

export function alsoName(id: AlsoId): string {
  switch (id) {
    case 'clock':
      return t('settings.home.also.clock')
    case 'uploads':
      return t('settings.home.also.uploads')
    case 'spots':
      return t('settings.home.also.spots')
    case 'logCopy':
      return t('settings.home.also.logCopy')
    case 'heard':
      return t('settings.home.also.heard')
    case 'remote':
      return t('settings.home.also.remote')
  }
}

export function stationHealth(r: StationReads): StationHealth {
  const parts = { station: you(r), sound: sound(r), radio: radio(r), power: power(r), antenna: antenna(r) }
  const also = [clockCheck(r), uploads(r), spots(r), logCopy(r), heard(r), remote(r)]
  return { parts: [parts.station, parts.sound, parts.radio, parts.power, parts.antenna], needs: needsOf(r, parts, also), safety: safety(r), also }
}
