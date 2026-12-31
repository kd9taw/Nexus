// Decode alerts: a WebAudio beep + a visual toast for each station worth chasing.
//
// We do NOT alert on every decode — that's noise. Experienced operators want
// loud, aggressive alerts ONLY for the things worth chasing:
// - alertMyCall → a decode directed at my callsign (someone calling me)
// - alertNew    → a NEW DXCC entity (a "new one" — aggressive) or a new grid
// - alertCq     → a plain CQ (off by default; opt-in, since CQs are constant)
// - the watch list, above them all.
//
// ⭐ THE STATION DECIDES, THE SCREEN SHOWS. Which decode is worth an alert is decided once, at the
// station, beside the decodes (crates/tempo-app/src/needed_alert.rs): a computer driving the
// station must hear exactly what the station's own screen hears. It raises each one as the `alert`
// event (kind `needed`, `useStationAlerts`), and `showNeededAlert` below only renders it — the
// sound, the toast and its Work button. The shared table both ends are held to is
// crates/tempo-app/tests/fixtures/needed-alerts.json (`alerts.agreement.test.ts` here).
//
// What stays here is the eyes-free channel (`processDecodes`): the decode tick and the spoken
// batch summary are cues for the window that hears them, not alerts about a station.

//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every word an alert
// says comes from the catalog. What does NOT: the callsign, the DXCC entity name, the grid
// square and the watch filter's own label — they are interpolated as they arrive. The two
// optional clauses (` — <entity>` and the grid after "grid") are assembled here as WHOLE
// clauses and handed in, so a toast with neither never carries a dangling separator.

import type { DecodeRow, Settings, Tier } from './types'
import { pushToast, readToast } from './toast'
import { announce } from './announce'
import { t } from './i18n'

/** Test seam: forget the decode memory, and what was said once, so a case starts from nothing. */
export function __resetAlertsForTest(): void {
  seenDecodes.clear()
  shortTold = false
  soundedAt = -Infinity
}
// Every decode key ever seen (not just alert-worthy) — drives the batch
// freshness check for the decode tick + screen-reader batch summaries.
const seenDecodes = new Set<string>()

let audioCtx: AudioContext | null = null

/** Lazily create / resume the shared AudioContext (needs a user gesture first). */
function ensureCtx(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      audioCtx = new Ctor()
    }
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    return audioCtx
  } catch {
    return null
  }
}

/** The sounds an operator can give a tone of their own (Settings ▸ Spots & Alerts ▸ Alert sounds, #637):
 * the four cues and the four alerts. A watch-list hit shares the new-DXCC sound, so `newOne` is
 * its tone as well. The names are the keys of the stored `soundTones` map. */
export const SOUND_IDS = ['txState', 'decodeTick', 'cwTurn', 'logPrompt', 'myCall', 'newOne', 'cq', 'pota'] as const
export type SoundId = (typeof SOUND_IDS)[number]

/** The built-in tones, as stored. A tone never changes a sound's pattern (how many notes, rising
 * or falling), so the sounds stay tellable apart whatever is chosen: `low` and `high` move every
 * note a fifth down or up, `bright` and `buzzer` change the waveform. A square wave is far louder
 * to the ear than a sine at the same gain, so the buzzer is trimmed. */
export const SOUND_TONES = ['standard', 'low', 'high', 'bright', 'buzzer'] as const
export type SoundTone = (typeof SOUND_TONES)[number]
const TONES: Record<SoundTone, { pitch: number; wave: OscillatorType; level: number }> = {
  standard: { pitch: 1, wave: 'sine', level: 1 },
  low: { pitch: 2 / 3, wave: 'sine', level: 1 },
  high: { pitch: 1.5, wave: 'sine', level: 1 },
  bright: { pitch: 1, wave: 'triangle', level: 1 },
  buzzer: { pitch: 1, wave: 'square', level: 0.4 },
}

/** A stored tone as this build plays it: one it knows, else the standard tone. */
export function soundToneOf(stored: unknown): SoundTone {
  return (SOUND_TONES as readonly unknown[]).includes(stored) ? (stored as SoundTone) : 'standard'
}

/** What a sound's menu offers: the built-in tones, the operator's own WAV file, or the event said
 * aloud. Stored in the same `soundTones` map; an older Nexus reads the last two as Standard. */
export const SOUND_CHOICES = [...SOUND_TONES, 'file', 'voice'] as const
export type SoundChoice = (typeof SOUND_CHOICES)[number]

/** The decode tick comes with every decode cycle: a word that often is chatter, so it has none. */
export function canSpeak(sound: SoundId): boolean {
  return sound !== 'decodeTick'
}

/** A stored choice as this build plays it: one it knows, else the standard tone. */
export function soundChoiceOf(sound: SoundId, stored: unknown): SoundChoice {
  if (stored === 'file' || (stored === 'voice' && canSpeak(sound))) return stored
  return soundToneOf(stored)
}

/** What a spoken alert says, by event. */
export type SpokenWords =
  | 'callingYou'
  | 'newOne'
  | 'rareGrid'
  | 'watched'
  | 'cq'
  | 'newPark'
  | 'yourTurn'
  | 'logThis'
  | 'logged'
  | 'receiving'

/** The words each sound can say, the first being the one Test plays. */
export const SOUND_WORDS: Record<SoundId, readonly SpokenWords[]> = {
  txState: ['receiving'],
  decodeTick: [],
  cwTurn: ['yourTurn'],
  logPrompt: ['logged', 'logThis'],
  myCall: ['callingYou'],
  newOne: ['newOne', 'rareGrid', 'watched'],
  cq: ['cq'],
  pota: ['newPark'],
}

/** A file or a voice, ready to play: mono 16-bit samples at `rate` (`AlertClip`,
 * src-tauri/src/js8_sounds.rs). */
export interface SoundClip {
  rate: number
  samples: number[]
  /** How far it is turned down before the volume, 1 or absent for not at all (`levelBesideBeep`). */
  level?: number
}

/** The level (RMS, full scale 1) of the loudest 50 ms of a standard beep, `note`'s 0.18 peak and fall. */
const BEEP_LEVEL = 0.0677

/**
 * How far to turn a recording down so that its loudest 50 ms are as strong as a beep's: a tone
 * recorded at full scale is 20 dB above it, Windows' own voice about 10. A quieter one stays as it
 * is, never raised. By the RMS and not the peak, which says little about how loud a sound is: a click
 * and a tone can share one. Read once, when the file or the words are made ready, so a sound starts
 * no later for it.
 */
export function levelBesideBeep({ rate, samples }: SoundClip): number {
  const step = Math.max(1, Math.round(rate / 100))
  const tenMs: number[] = []
  for (let i = 0; i < samples.length; i++) {
    const at = Math.floor(i / step)
    tenMs[at] = (tenMs[at] ?? 0) + (samples[i] / 32768) ** 2
  }
  let loudest = 0
  for (let at = 0; at < tenMs.length; at++) {
    let energy = 0
    for (let k = at; k < Math.min(at + 5, tenMs.length); k++) energy += tenMs[k]
    loudest = Math.max(loudest, energy)
  }
  const rms = Math.sqrt(loudest / (5 * step))
  return rms > BEEP_LEVEL ? BEEP_LEVEL / rms : 1
}

/** The volume slider's top, in percent. 100 is the level the sounds always had. */
export const SOUND_VOLUME_MAX_PCT = 200

/** A stored volume as a percentage this build plays: absent or not a number is 100, the level the
 * sounds always had; anything else is held to 0–200. */
export function soundVolumePctOf(stored: unknown): number {
  if (typeof stored !== 'number' || !Number.isFinite(stored)) return 100
  return Math.min(SOUND_VOLUME_MAX_PCT, Math.max(0, Math.round(stored)))
}

/** The sound settings as the sounds read them. As it stands before `setAlertSounds` is called, and
 * for a settings file from before any of them: full volume, every tone standard, every beep on. */
const SOUNDS_AS_SHIPPED = {
  volume: 1,
  tones: {} as Partial<Record<SoundId, SoundChoice>>,
  myCallBeep: true,
  newBeep: true,
  cqBeep: true,
  potaBeep: true,
}
let sounds = SOUNDS_AS_SHIPPED

/** Follow the operator's sound settings (#637): the volume of every sound this module plays, the
 * tone of each of the eight in `SOUND_IDS`, and whether the four alerts beep with their pop-up.
 * Each absent field is as the sounds always were, and so is `null`. */
export function setAlertSounds(
  settings: Pick<
    Settings,
    'soundVolumePct' | 'soundTones' | 'alertMyCallSound' | 'alertNewSound' | 'alertCqSound' | 'potaNewActivationSound'
  > | null | undefined,
): void {
  if (!settings) {
    sounds = SOUNDS_AS_SHIPPED
    return
  }
  const stored: Record<string, unknown> =
    settings.soundTones && typeof settings.soundTones === 'object' ? settings.soundTones : {}
  const tones: Partial<Record<SoundId, SoundChoice>> = {}
  for (const id of SOUND_IDS) tones[id] = soundChoiceOf(id, stored[id])
  sounds = {
    volume: soundVolumePctOf(settings.soundVolumePct) / 100,
    tones,
    myCallBeep: settings.alertMyCallSound !== false,
    newBeep: settings.alertNewSound !== false,
    cqBeep: settings.alertCqSound !== false,
    potaBeep: settings.potaNewActivationSound !== false,
  }
}

/** ⛔ NO BEEP ON THE AIR. Every sound here plays on this computer's default output (a WebAudio
 * context's `destination`; nothing here picks a device). If that output is the radio's sound card,
 * a beep goes out over the air while the radio is keyed, and can key it on VOX while it is not. So
 * two holds, each fed where the window learns the station (`subscribeSnapshot` in api.ts):
 * - on the air (`setSoundsOnAir`): `isOnAir`, the ON AIR sign's own answer, which covers every way
 *   the transmitter is keyed. Nothing starts while it holds, and a note sounding at key-down is cut.
 *   So the TX earcon's key-down half is never heard; its unkey half plays once the radio is back
 *   on receive.
 * - the output (`setSoundsOutputRefused`): the station's check of this computer's default output
 *   against every TX audio device, JS8's sounds' own guard (`ui_sounds_refused`). A reason holds
 *   every sound until it clears; `unknown` is a check not answered yet or not made, and holds too.
 * Neither changes anything about transmitting: they only keep sounds out of it. */
let soundsOnAir = false
let soundsOutputRefused: string | null = null
/** The notes and clips sounding now, to cut when a hold comes on. */
const sounding = new Set<AudioScheduledSourceNode>()

function cutSounding(): void {
  const dropped = turn ? [turn, ...turnsNext] : []
  turn = null
  turnsNext = []
  for (const t of dropped) finish(t, false)
  for (const osc of sounding) {
    try {
      osc.stop()
    } catch {
      /* already stopped */
    }
  }
  sounding.clear()
}

/** ⛔ A SOUND THAT KEYS THE RADIO MUST NOT START THE NEXT ONE. A radio on VOX whose microphone hears
 * the speakers is keyed by any sound here. The TX/RX earcon plays at every return to receive, so an
 * over that a sound made would play it again and make the next over, up to thirty a minute with
 * nobody there. Nexus cannot see VOX, only that the radio is keyed and not by Nexus:
 * - after an over that was the radio's alone, the earcon is the built-in tone, never a clip;
 * - and nothing, where the radio was first seen keyed while a clip sounded or within
 *   `SOUND_KEYED_MS` of any sound, the earcon itself too: that over may be the sound's own.
 * So one sound makes at most one over (alertClips.clock.test.tsx), but for a clip with pauses longer
 * than the VOX delay, which can key the radio again after each until it ends. The price, taken
 * knowingly: an over keyed by hand that soon after a sound ends without the earcon, VOX or not. One
 * that Nexus keyed never does, and no other sound is left out. */
let overByNexus = false
let overBySound = false
/** When a note last started or a clip last ended. */
let soundedAt = -Infinity
/** VOX keys the radio as the sound starts; the rest is for the radio's answer, asked for once a
 * second, and the snapshot that brings it. One about 2 s late can miss it, and the earcon plays. */
const SOUND_KEYED_MS = 3000

/** Hold every sound while the transmitter is on the air (`isOnAir`), as the station answered a
 * question asked at `askedAt` (`performance.now()`). `byNexus` is whether Nexus holds the key, not
 * the radio alone (`rigKeyed`). */
export function setSoundsOnAir(keyed: boolean, askedAt = performance.now(), byNexus = true): void {
  if (keyed && !soundsOnAir) {
    overByNexus = false
    overBySound = !!turn?.source || performance.now() - soundedAt < SOUND_KEYED_MS
  }
  if (keyed && byNexus) overByNexus = true
  soundsOnAir = keyed
  airAskedAt = askedAt
  if (keyed) cutSounding()
  else clipMayGoOn()
}

/** Hold every sound while this computer's default output may be a TX audio device: the reason the
 * station gave (`txDevice`, `txDefault`, `txUnsure`, `noDevice`…, or `unknown` with no answer), or
 * `null` once it is cleared, to a question asked at `askedAt`. */
export function setSoundsOutputRefused(why: string | null, askedAt = performance.now()): void {
  const changed = why !== soundsOutputRefused
  soundsOutputRefused = why
  outputAskedAt = askedAt
  if (why !== null) cutSounding()
  else clipMayGoOn()
  if (changed) for (const fn of outputRefusalListeners) fn()
}

const outputRefusalListeners = new Set<() => void>()

/** The output hold's reason now (`setSoundsOutputRefused`), `null` while the sounds are allowed:
 * Settings ▸ Alert sounds says why they are off. */
export function soundsOutputRefusal(): string | null {
  return soundsOutputRefused
}

/** Be told when the output hold's reason changes; returns the unsubscribe. */
export function subscribeSoundsOutputRefusal(fn: () => void): () => void {
  outputRefusalListeners.add(fn)
  return () => {
    outputRefusalListeners.delete(fn)
  }
}

/** Why no sound may play now: `onAir`, the output hold's reason, or `null`. */
export function soundsHeldBy(): string | null {
  return soundsOnAir ? 'onAir' : soundsOutputRefused
}

/** A sound's built-in tone: the standard one for a file or a voice that is not there to play. */
const toneFor = (id: SoundId): SoundTone => soundToneOf(sounds.tones[id])

/** The operator's files by sound, and the spoken words, as they are ready to play
 * (`useAlertClips`). One that is not here plays as the standard tone. */
let ownClips: { files: Partial<Record<SoundId, SoundClip>>; words: Partial<Record<SpokenWords, SoundClip>> } = {
  files: {},
  words: {},
}

export function setOwnClips(clips: typeof ownClips): void {
  ownClips = clips
}

/** ⛔ NO LONG SOUND WITHOUT A FRESH ANSWER. A beep is over in half a second at most, so the holds may
 * be a little late for it. A file or a voice lasts for seconds, and goes on only while the station
 * keeps saying it may: every clip carries its own stop time, `CLEAR_FOR_MS` after the moment the
 * newest good answers to BOTH holds were asked for, and only newer good answers move it on. The
 * stop time is kept by the sound engine (`AudioScheduledSourceNode.stop(when)`), so nothing here has
 * to run for the sound to end: a check that hangs, a slowed or stopped timer in a hidden window
 * and a sleeping computer all end it. While a clip is wanted both questions are asked every
 * `LOOK_EVERY_MS`, never two of one kind at once (`setHoldsAsk`). A clip with no answers of its own
 * after `CLEAR_FOR_MS` does not start: the standard tone plays in its place, if the newest "not on
 * the air" was asked for within `BEEP_CLEAR_FOR_MS`, and else nothing.
 *
 * ⚠️ A fresh answer is no better than what the station knows. It knows a key Nexus makes at once, but
 * the radio's own (microphone, foot switch, VOX, another program) only from asking the radio, once a
 * second: a clip can go on for about 1.4 s after one, and to its end where the radio does not say. */
export const CLEAR_FOR_MS = 400
const LOOK_EVERY_MS = 200
/** How old the "not on the air" a plain beep starts on is at most, while the station answers: the
 * snapshot is asked for this often (`subscribeSnapshot`). */
const BEEP_CLEAR_FOR_MS = 300

/** When the newest answer to each hold was asked for. */
let airAskedAt = -Infinity
let outputAskedAt = -Infinity
let askHolds: () => void = () => {}

/** How the holds are asked at once (`subscribeSnapshot`); returns the way to take it back. */
export function setHoldsAsk(ask: () => void): () => void {
  askHolds = ask
  return () => {
    if (askHolds === ask) askHolds = () => {}
  }
}

/** One clip's turn at the output, from the questions asked for it to its end. */
interface ClipTurn {
  clip: SoundClip
  level: number
  /** The sound in its place when no answer comes in time. */
  instead: () => void
  /** Told once the clip is over, and whether all of it was heard. */
  over: Array<(whole: boolean) => void>
  /** Told when the answers came too late for all of it; not when a hold cut it. */
  short: () => void
  askedAt: number
  source: AudioBufferSourceNode | null
  /** When it plays out, and the stop time it carries now. */
  endsAt: number
  stopsAt: number
  look?: number
  limit?: number
}
/** The clip whose turn it is, and those waiting for it to end: words over words are no words. */
let turn: ClipTurn | null = null
let turnsNext: ClipTurn[] = []

export interface ClipOptions {
  volume?: number
  instead?: () => void
  over?: (whole: boolean) => void
  short?: () => void
}

/**
 * Play a file or a voice, under the very holds of `note` and the fresh answers above. One at a
 * time: a second one waits for the first, and one already sounding or waiting is not said twice.
 * The volume scales it, never past full scale. Returns whether `over` will be called: not when
 * nothing plays, nor when the output is not running yet and nobody can say when it will.
 */
export function playClip(clip: SoundClip, { volume = sounds.volume, instead = () => {}, over, short = () => {} }: ClipOptions = {}): boolean {
  if (soundsHeldBy() !== null) return false
  let peak = 1
  for (const s of clip.samples) peak = Math.max(peak, Math.abs(s))
  const level = Math.min(volume * (clip.level ?? 1), 32768 / peak)
  if (!(level > 0.0001) || clip.samples.length === 0) return false
  const ctx = ensureCtx()
  if (!ctx) return false
  const told = over !== undefined && ctx.state === 'running' ? [over] : []
  const same = [turn, ...turnsNext].find((t) => t?.clip === clip)
  if (same) {
    same.over.push(...told)
  } else {
    const mine: ClipTurn = { clip, level, instead, over: told, short, askedAt: 0, source: null, endsAt: 0, stopsAt: 0 }
    if (turn) turnsNext.push(mine)
    else begin(mine)
  }
  return told.length > 0
}

function begin(t: ClipTurn): void {
  turn = t
  t.askedAt = performance.now()
  t.limit = window.setTimeout(() => {
    endTurn(t)
    playInstead(t)
  }, CLEAR_FOR_MS)
  const look = () => {
    t.look = window.setTimeout(look, LOOK_EVERY_MS)
    askHolds()
  }
  look()
}

/** The sound in a clip's place, once its turn is over. */
function playInstead(t: ClipTurn): void {
  if (performance.now() - airAskedAt > BEEP_CLEAR_FOR_MS) return
  t.instead()
}

/** Both holds answered, the newest answer a good one: start the clip once both were asked for it,
 * and move its stop time on. This runs inside the station's answer, before the snapshot goes on to
 * the screens: a sound engine that refuses the clip must not stop it. The standard tone then plays,
 * in a turn of its own, as the engine may refuse that too. */
function clipMayGoOn(): void {
  const t = turn
  if (!t || !audioCtx || soundsHeldBy() !== null) return
  const clearSince = Math.min(airAskedAt, outputAskedAt)
  const now = performance.now()
  if (!t.source && clearSince < t.askedAt) return
  try {
    if (!t.source) {
      const lasts = (t.clip.samples.length / t.clip.rate) * 1000
      t.endsAt = now + lasts
      window.clearTimeout(t.limit)
      // An output that never runs never ends its sounds.
      t.limit = window.setTimeout(() => endTurn(t), lasts + 1000)
      t.source = clipSource(audioCtx, t)
    }
    t.stopsAt = clearSince + CLEAR_FOR_MS
    t.source.stop(audioCtx.currentTime + Math.max(0, t.stopsAt - now) / 1000)
  } catch {
    t.short = () => {} // the answers were in time
    endTurn(t)
    window.setTimeout(() => playInstead(t))
  }
}

function clipSource(ctx: AudioContext, t: ClipTurn): AudioBufferSourceNode {
  const buffer = ctx.createBuffer(1, t.clip.samples.length, t.clip.rate)
  buffer.getChannelData(0).set(t.clip.samples.map((s) => s / 32768))
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const gain = ctx.createGain()
  gain.gain.value = t.level
  source.connect(gain)
  gain.connect(ctx.destination)
  source.onended = () => endTurn(t)
  source.start()
  return source
}

/** A clip played out, or its stop time came: the next one's turn. One cut before says nothing here. */
function endTurn(t: ClipTurn): void {
  if (turn !== t) return
  turn = null
  const whole = t.source !== null && t.stopsAt >= t.endsAt
  finish(t, whole)
  if (!whole) t.short()
  const next = turnsNext.shift()
  if (next) begin(next)
}

function finish(t: ClipTurn, whole: boolean): void {
  window.clearTimeout(t.look)
  window.clearTimeout(t.limit)
  if (t.source) soundedAt = performance.now()
  try {
    t.source?.stop()
  } catch {
    /* already stopped */
  }
  for (const over of t.over) over(whole)
}

/** Whether the operator was told that an alert's clip was cut short or did not play. */
let shortTold = false
/** Say so once in a run, where Settings' Test says it: an alert's own pop-up is enough after that. */
function tellShort(): void {
  if (shortTold) return
  shortTold = true
  pushToast(t('alerts.sound.cutShort'), 'info', 12_000)
}

/** Play the operator's own choice for a sound, a file or the event's words, else its built-in
 * tone. Returns whether words are on their way, and then tells `over` once they are over and
 * whether they were said to the end: what a screen reader still has to say waits for it, so that
 * the two do not talk at once. */
function play(id: SoundId, words: SpokenWords | null, tone: () => void, over?: (whole: boolean) => void): boolean {
  const choice = sounds.tones[id]
  const clip = choice === 'file' ? ownClips.files[id] : choice === 'voice' && words ? ownClips.words[words] : undefined
  if (!clip) {
    tone()
    return false
  }
  return playClip(clip, { instead: tone, over: choice === 'voice' ? over : undefined, short: tellShort })
}

/** `unsaid` for words that were not said to the end, unless a key-down cut them: the radio is not
 * receiving any more, and it is not the operator's turn. */
const ifUnsaid = (unsaid?: () => void) => (whole: boolean) => {
  if (!whole && !soundsOnAir) unsaid?.()
}

/**
 * One oscillator note, the only place a sound is made: `peak` is the gain at full volume in the
 * standard tone, reached `attack` seconds in and gone by `end`; `toHz` makes it a glide. The
 * volume and the tone's own level scale the gain, the tone sets the waveform and moves the pitch.
 * At no volume nothing is played: an exponential ramp cannot reach zero, and there is nothing to
 * hear. Nor while a hold is on (`setSoundsOnAir`, `setSoundsOutputRefused`).
 */
function note(tone: SoundTone, peak: number, attack: number, end: number, stop: number, hz: number, toHz?: number): void {
  if (soundsOnAir || soundsOutputRefused !== null) return
  const voice = TONES[tone]
  const level = peak * sounds.volume * voice.level
  if (!(level > 0.0001)) return
  const ctx = ensureCtx()
  if (!ctx) return
  const now = ctx.currentTime
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = voice.wave
  if (toHz === undefined) {
    osc.frequency.value = hz * voice.pitch
  } else {
    osc.frequency.setValueAtTime(hz * voice.pitch, now)
    osc.frequency.exponentialRampToValueAtTime(toHz * voice.pitch, now + end)
  }
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(level, now + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + end)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  soundedAt = performance.now()
  osc.stop(now + stop)
  sounding.add(osc)
  osc.onended = () => sounding.delete(osc)
}

/** Short beep. Frequencies differ by alert kind so they're distinguishable. The sounds of other
 * features call it bare and get the standard tone; all of them follow the volume. */
export function beep(freq: number, tone: SoundTone = 'standard'): void {
  note(tone, 0.18, 0.01, 0.22, 0.24, freq)
}

function decodeKey(d: DecodeRow): string {
  return `${d.from ?? '?'}|${d.message}|${Math.round(d.freqHz)}`
}

const BEEP_HZ = { mycall: 880, newdxcc: 520, newgrid: 740, cq: 620 }

/** Two quick tones — the attention-grabbing alert for a new DXCC ("new one")
 * and the M5+/X-class solar-flare heads-up (flareAlert.ts). */
export function doubleBeep(freq: number, tone: SoundTone = 'standard'): void {
  beep(freq, tone)
  window.setTimeout(() => beep(freq * 1.5, tone), 130)
}

/** Soft, short tick — much quieter than an alert beep. The decode-batch pulse
 * (Settings, off by default): the band's rhythm for eyes-free operating. */
function tickBeep(): void {
  play('decodeTick', null, () => note(toneFor('decodeTick'), 0.05, 0.008, 0.07, 0.08, 340))
}

/** TX key/unkey earcon (Settings `soundTxState`, off by default): a falling two-tone on unkey,
 * the eyes-free TX pill. The rising key-down half is never heard: at key-down the radio is on the
 * air and every sound is held (`setSoundsOnAir`), so App plays only the unkey half, the one a file
 * or a voice stands in for, after an over that Nexus keyed (`overByNexus`), and none after one that
 * a sound may have keyed (`overBySound`). Returns whether it is being spoken; `unsaid` is called if it
 * is not said to the end. */
export function txEarcon(on: boolean, unsaid?: () => void): boolean {
  const tone = toneFor('txState')
  if (on) {
    beep(660, tone)
    window.setTimeout(() => beep(880, tone), 110)
    return false
  }
  const tones = () => {
    beep(880, tone)
    window.setTimeout(() => beep(560, tone), 110)
  }
  if (overByNexus) return play('txState', 'receiving', tones, ifUnsaid(unsaid))
  if (!overBySound) tones()
  return false
}

/** The CW turn cue's sound (Settings `soundCwTurn`, off by default): one short rising chirp,
 * 1.2 → 1.6 kHz in 120 ms, quieter than an alert and nothing like a ~600 Hz CW note. The cockpit
 * plays it once per over, and never while anything is keyed. Returns whether it is being spoken;
 * `unsaid` is called if it is not said to the end. */
export function turnEarcon(unsaid?: () => void): boolean {
  return play('cwTurn', 'yourTurn', () => note(toneFor('cwTurn'), 0.08, 0.01, 0.12, 0.13, 1200, 1600), ifUnsaid(unsaid))
}

/** The log prompt's sound (Settings `soundLogPrompt`, off by default; `useLogPromptSound` plays it):
 * a falling two-tone, E6 to B5, when a contact wants logging. Pitches no other alert uses, and
 * falling where the TX key and the AOS earcons rise, so the ear tells it apart. Spoken, it says
 * which of the two it is: `logged` by itself, or waiting for the operator to log it. */
export function logPromptEarcon(logged = false): void {
  const tone = toneFor('logPrompt')
  play('logPrompt', logged ? 'logged' : 'logThis', () => {
    beep(1319, tone)
    window.setTimeout(() => beep(988, tone), 120)
  })
}

/** Pass-start (AOS) earcon for the ARMED satellite track (satPassAlert.ts): a
 * rising three-tone. Three notes, not two, and frequencies no other alert
 * uses (BEEP_HZ, the 990 Hz ⏰ alarm, the 660/880 TX pair) — the operator's
 * hands are on a rotor and the sound alone must say which event this is. */
export function aosEarcon(): void {
  beep(523)
  window.setTimeout(() => beep(784), 120)
  window.setTimeout(() => beep(1046), 240)
}

/** Pass-end (LOS) earcon — the falling mirror of [`aosEarcon`], so rise and
 * set are tellable apart blind. */
export function losEarcon(): void {
  beep(1046)
  window.setTimeout(() => beep(784), 120)
  window.setTimeout(() => beep(523), 240)
}

/** The band-edge tones (Settings `bandEdgeTones`; `useBandEdgeTones` decides when): a rising
 * "ding" back IN the operator's TX privileges, a falling "dong" past an edge. Here with the other
 * beeps so the volume reaches them too (#637); they have no tone menu, and play as they always did. */
export function bandEdgeTone(inBand: boolean): void {
  const [first, second, gapMs, end1, end2] = inBand ? [660, 988, 110, 0.13, 0.18] : [440, 294, 140, 0.15, 0.28]
  note('standard', 0.16, 0.012, end1, end1, first)
  window.setTimeout(() => note('standard', 0.16, 0.012, end2, end2, second), gapMs)
}

/** What the operator is currently doing in the FT8/FT4 sequencer — lets the
 * alerts stay quiet while they're already engaged (the chatty-popup fix). */
export interface QsoContext {
  /** Sequencer state ("Listening", "CallingCq", "AwaitReport", … "Done"), or
   * null when the FT8 area isn't active at all. */
  state: string | null
  /** The station currently being worked, if any. */
  dxcall: string | null
}

/**
 * Engaged = the sequencer is MID-QSO. Calling CQ is not mid-QSO, and the difference is the
 * whole point of this function.
 *
 * ⚠️ `CallingCq` COUNTED AS ENGAGED UNTIL 2026-08-22, which silenced the one alert an operator
 * calling CQ is actually waiting for: `mycall` is gated on `!engaged`, so a station answering
 * YOU raised no beep at all. Reported by a new operator whose other alerts all worked ("the
 * other alerts like new DXCC work fine") — the tell that audio was fine and this single path
 * was gated off. WSJT-X alerts here, and an operator running CQ with Auto OFF has nothing else
 * to tell them somebody replied.
 *
 * The guard is still right for a QSO in progress — that was the chatty-popup fix, and `mycall`
 * dedups per DECODE, so without it every message of an exchange would beep. Nothing is lost by
 * exempting CallingCq: the moment somebody answers, the sequencer leaves CallingCq for
 * AwaitReport (or the Field Day equivalent) and the rest of the exchange is suppressed exactly
 * as before. So the alert fires on the ANSWER and then goes quiet.
 *
 * The engine draws the same line: `qso.rs` scores `State::Listening | State::CallingCq => 0`
 * exchanges completed, grouping the two precisely as here.
 */
export function engagedInQso(ctx?: QsoContext): boolean {
  return (
    !!ctx?.state &&
    ctx.state !== 'Listening' &&
    ctx.state !== 'CallingCq' &&
    ctx.state !== 'Done'
  )
}

/** Per-alert band scope: which bands an alert type may fire on. 'vhf' = 6 m and up
 * (≥ 50 MHz — where grid chasing actually lives, VUCC/FFMA), 'hf' = below 6 m. */
export type AlertBandScope = 'off' | 'hf' | 'vhf' | 'all'

/**
 * Does an alert scope admit the current dial? Unknown dial (no CAT) is PERMISSIVE —
 * any non-off scope passes, because silently dropping alerts on a band we can't
 * verify would hide real ones; the operator can still pick Off for hard silence.
 */
export function bandScopeOk(scope: string | undefined, dialMhz: number | undefined, fallback: AlertBandScope): boolean {
  const s = (scope ?? fallback) as AlertBandScope
  if (s === 'off') return false
  if (s === 'all') return true
  if (dialMhz == null || !(dialMhz > 0)) return true // band unknown → permissive
  return s === 'vhf' ? dialMhz >= 50 : dialMhz < 50
}

/**
 * The eyes-free channel of a look at the decode window: rows never seen before (any kind, not
 * just alert-worthy) sound the soft decode tick (`soundDecodeTick`) and, at announce verbosity
 * "all", a spoken batch summary — both rate-limited by construction to one event per decode
 * cycle. The alerts about a station are the station's (`showNeededAlert`). The seen-set is capped
 * so a long session can't grow it unbounded (a reset only risks one duplicate tick).
 */
export function processDecodes(decodes: DecodeRow[], settings: Settings): void {
  if (seenDecodes.size > 5000) seenDecodes.clear()
  const fresh: DecodeRow[] = []
  for (const d of decodes) {
    if (d.mine) continue
    const k = decodeKey(d)
    if (!seenDecodes.has(k)) {
      seenDecodes.add(k)
      fresh.push(d)
    }
  }
  if (fresh.length > 0) {
    if (settings.soundDecodeTick) tickBeep()
    // Verbosity "all": a compact spoken batch summary (count + up to three CQ
    // callers) — the QLog filter doctrine, never the raw firehose. "needed"
    // adds nothing here: the alert toasts are already announced.
    if (settings.announceVerbosity === 'all') {
      const cqs = fresh.filter((d) => d.isCq && d.from).slice(0, 3)
      const cqPart = cqs.length
        ? t('alerts.batch.cq', {
            calls: cqs.map((d) => `${d.from}${d.country ? ` (${d.country})` : ''}`).join(', '),
          })
        : ''
      announce(t('alerts.batch.decodes', { count: fresh.length }) + cqPart)
    }
  }
}

/** A needed-station alert as the station raises it (the `alert` event, kind `needed`): its
 * toast's parts, and the decode its Work button works. `NeededAlert` in
 * crates/tempo-app/src/needed_alert.rs, whose serde spelling this is. */
export interface NeededAlert {
  kind: 'watch' | 'newDxcc' | 'rareGrid' | 'newGrid' | 'myCall' | 'cq'
  /** `null` for a station not parsed: the toast says "a station", and has no button. */
  call: string | null
  entity: string | null
  /** A rare grid's square. */
  grid: string | null
  /** A rare grid's tier. */
  tier: 'rare' | 'ultraRare' | null
  /** A watch-list alert's entry, as the operator labelled it. */
  watch: string | null
  /** The decode the button works, with its worked-before flags (#682): `worked` in the log at all,
   *  `workedBand` on this band, as Band Activity's B4 mark reads them. Optional, so an older station
   *  that does not send them reads as never worked and the pop-up says nothing more. */
  work: { message: string; snr: number; freqHz: number; tier: Tier; worked?: boolean; workedBand?: boolean } | null
}

/** A decode's SNR as the pop-ups print it: rounded, `+7`, `0`, `−12` (U+2212). */
function signedDb(db: number): string {
  const v = Math.round(db)
  return v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0'
}

/** Whether a CQ's station was worked before (#682), a whole optional clause like the SNR, in the
 * words of Band Activity's B4 mark: on this band, or on another band. Never worked, or no decode
 * to tell, says nothing. */
function workedBefore(a: NeededAlert): string {
  if (!a.work?.worked) return ''
  return t('alerts.b4', { b4: a.work.workedBand ? t('operate.b4.sameBand') : t('operate.b4.otherBand') })
}

/**
 * Show one needed-station alert: its sound and its toast, with a button that works the station
 * (identical to double-clicking its decode row) when `onWork` is given and the station is known.
 * Decides nothing — the station already did.
 *
 * Loudness by kind: a watch-list hit and a new DXCC are the aggressive double tone with a long,
 * prominent toast; a rare (islet/sliver) or ultra-rare (water-only) grid earns the same at its own
 * pitch; someone calling YOU is the most time-critical — a beep and the longest toast, so it is
 * still there when you look; a plain new grid is a quiet info toast with no beep (the "too chatty"
 * fix); an opted-in CQ is a beep and a short info toast.
 *
 * The beep of someone calling you, of a new DXCC or rare grid and of a CQ each has its own switch
 * (`setAlertSounds`), so the pop-up can stay while the beep goes. A watch-list hit has none, as it
 * has no switch of its own at the station either.
 */
export function showNeededAlert(a: NeededAlert, onWork?: (a: NeededAlert) => void): void {
  const who = a.call ?? t('alerts.station')
  const where = a.entity ? t('alerts.where', { entity: a.entity }) : ''
  // How strong the station is (#589), a whole optional clause like `where`: there only when the
  // alert carries the decode, signed with a real minus as the decode list writes it.
  const snr = a.work ? t('alerts.snr', { snr: signedDb(a.work.snr) }) : ''
  const action = onWork && a.call ? () => onWork(a) : undefined
  const work = t('alerts.action.work')
  // Said aloud by Nexus, the pop-up is read out by a screen reader once the voice is over, said to
  // the end or not: the words do not name the station, and the pop-up does.
  let id = 0
  const read = () => readToast(id)
  let spoken: { spoken?: true } = {}
  const said = (aloud: boolean) => {
    if (aloud) spoken = { spoken: true }
  }
  switch (a.kind) {
    case 'watch':
      said(play('newOne', 'watched', () => doubleBeep(BEEP_HZ.newdxcc, toneFor('newOne')), read))
      id = pushToast(t('alerts.watch', { what: a.watch ?? '', call: who, where, snr }), 'success', 15000, {
        ...spoken,
        alert: true,
        prominent: true,
        action,
        actionLabel: work,
      })
      return
    case 'newDxcc':
      if (sounds.newBeep) said(play('newOne', 'newOne', () => doubleBeep(BEEP_HZ.newdxcc, toneFor('newOne')), read))
      id = pushToast(t('alerts.newDxcc', { call: who, where, snr }), 'success', 15000, {
        ...spoken,
        alert: true,
        prominent: true,
        action,
        actionLabel: work,
      })
      return
    case 'rareGrid': {
      const tier = a.tier === 'ultraRare' ? t('alerts.tier.ultraRare') : t('alerts.tier.rare')
      if (sounds.newBeep) said(play('newOne', 'rareGrid', () => doubleBeep(BEEP_HZ.newgrid, toneFor('newOne')), read))
      id = pushToast(
        t('alerts.rareGrid', { tier, grid: a.grid ? ` ${a.grid}` : '', call: who, where, snr }),
        'success',
        15000,
        { ...spoken, alert: true, prominent: true, action, actionLabel: work },
      )
      return
    }
    case 'newGrid':
      id = pushToast(t('alerts.newGrid', { call: who, where, snr }), 'info', 6000, {
        alert: true,
        action,
        actionLabel: work,
      })
      return
    case 'myCall':
      if (sounds.myCallBeep) said(play('myCall', 'callingYou', () => beep(BEEP_HZ.mycall, toneFor('myCall')), read))
      id = pushToast(t('alerts.myCall', { call: who }), 'success', 20000, {
        ...spoken,
        alert: true,
        prominent: true,
        action,
        actionLabel: t('alerts.action.answer'),
      })
      return
    case 'cq':
      if (sounds.cqBeep) said(play('cq', 'cq', () => beep(BEEP_HZ.cq, toneFor('cq')), read))
      id = pushToast(t('alerts.cq', { call: who, where, snr, b4: workedBefore(a) }), 'info', 6000, {
        ...spoken,
        alert: true,
        action,
        actionLabel: t('alerts.action.answer'),
      })
      return
  }
}

/** How many of a look's parks the pop-up names before it says there are more. */
const PARKS_NAMED = 5

/** A park newly on the air (the station's new-activation alert, kind `parks`): one double beep
 * however many parks the look found, and one quiet pop-up naming them (#631) — the beep alone was
 * hard to tell from the watch-list and new-DXCC ones. An alert, so it follows the Pop-up
 * notifications switch like the others. No button: no other pop-up opens the parks view. */
export function showFreshParks(references: readonly string[]): void {
  let id = 0
  const spoken = sounds.potaBeep && play('pota', 'newPark', () => doubleBeep(880, toneFor('pota')), () => readToast(id))
  if (references.length === 0) return
  const text =
    references.length === 1
      ? t('alerts.parks.one', { park: references[0] })
      : t('alerts.parks.many', {
          count: references.length,
          parks: references.slice(0, PARKS_NAMED).join(', ') + (references.length > PARKS_NAMED ? ' …' : ''),
        })
  id = pushToast(text, 'info', 8000, { alert: true, ...(spoken && { spoken }) })
}
