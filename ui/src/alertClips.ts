// The operator's own WAV files and the spoken words of the alert sounds (#637), made ready before
// an alert needs them: the station reads and checks a file, this computer's own voice speaks the
// words, and both come back as samples that alerts.ts plays under the holds its beeps have. An
// alert never waits for that: what is not ready, or cannot be played, sounds as the standard tone.
//
// What cannot be played is said once, in words, when Nexus finds out: as it starts, or as Settings
// are saved. A file is held as it was read then, so one moved while Nexus runs plays on, and is
// named the next time it is read.
//
// ⛔ NONE ON A COMPUTER DRIVING A STATION. A clip goes on only while the station keeps saying it is
// not on the air (alerts.ts), and that computer cannot ask: it is handed the last snapshot that
// came over the link, the same one again while the link stalls. So it plays the standard tones.
import { useEffect } from 'react'
import { alertSoundSamples, alertSpeechSamples, clientStatus, isTauri } from './api'
import {
  levelBesideBeep,
  playClip,
  setOwnClips,
  soundChoiceOf,
  SOUND_IDS,
  SOUND_WORDS,
  soundsHeldBy,
  type SoundClip,
  type SoundId,
  type SpokenWords,
} from './alerts'
import { js8SoundFileName, whyNot } from './features/js8Sounds'
import { getLocale, t } from './i18n'
import { useLocale } from './i18n/useLocale'
import { pushToast } from './toast'
import type { Settings } from './types'

function wordsText(words: SpokenWords): string {
  switch (words) {
    case 'callingYou':
      return t('alerts.say.callingYou')
    case 'newOne':
      return t('alerts.say.newOne')
    case 'rareGrid':
      return t('alerts.say.rareGrid')
    case 'watched':
      return t('alerts.say.watched')
    case 'cq':
      return t('alerts.say.cq')
    case 'newPark':
      return t('alerts.say.newPark')
    case 'yourTurn':
      return t('cw.turn.say.yourTurn.bare')
    case 'logThis':
      return t('alerts.say.logThis')
    case 'logged':
      return t('alerts.say.logged')
    case 'receiving':
      return t('alerts.say.receiving')
  }
}

/** The words already spoken into samples, by language and text: they never change. */
const spoken = new Map<string, SoundClip>()
/** What was already said not to play. */
const told = new Set<string>()

/** For tests: nothing spoken and nothing said. */
export function __resetAlertClipsForTest(): void {
  spoken.clear()
  told.clear()
}

function tell(key: string, text: string, always: boolean): void {
  if (!always && told.has(key)) return
  told.add(key)
  pushToast(text, 'error', 12_000)
}

/** How long a file or a word may take to be made ready. The station ends a voice program that hangs
 * sooner (src-tauri/src/speech.rs); this also covers a file on a drive that does not answer. */
const READY_LIMIT_MS = 15_000

function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: number | undefined
  const late = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject('failed'), READY_LIMIT_MS)
  })
  return Promise.race([answer, late]).finally(() => window.clearTimeout(timer))
}

/** Whether this computer drives a station; so it is taken to when it does not say. */
const driving = () => inTime(clientStatus()).then((status) => status !== null, () => true)

/** A recording as it is played, at about the level of the beep. One with nothing to hear in it, no
 * samples or only silence, cannot be played, however well it reads. */
function readied(clip: SoundClip, reason: string): SoundClip {
  if (clip.samples.every((s) => s === 0)) throw reason
  return { ...clip, level: levelBesideBeep(clip) }
}

async function fileClip(path: string, always: boolean): Promise<SoundClip | undefined> {
  try {
    return readied(await inTime(alertSoundSamples(path)), 'silent')
  } catch (reason) {
    const why = reason === 'silent' ? t('alerts.sound.silent') : whyNot(reason)
    tell(`${path}\n${why}`, t('alerts.sound.fileFailed', { file: js8SoundFileName(path), reason: why }), always)
    return undefined
  }
}

async function wordsClip(words: SpokenWords, always: boolean): Promise<SoundClip | undefined> {
  const lang = getLocale()
  const text = wordsText(words)
  const key = `${lang}\n${text}`
  const had = spoken.get(key)
  if (had) return had
  try {
    const clip = readied(await inTime(alertSpeechSamples(text, lang)), 'failed')
    spoken.set(key, clip)
    return clip
  } catch (reason) {
    const failed = reason === 'noVoice' ? t('alerts.sound.noVoice') : t('alerts.sound.voiceFailed')
    tell(`${lang}\n${failed}`, failed, always)
    return undefined
  }
}

/** Keep the clips `settings` asks for ready. Only in the desktop shell: a browser has neither the
 * station's files nor its voice, and plays the standard tones. */
export function useAlertClips(settings: Settings | null | undefined): void {
  const locale = useLocale()
  useEffect(() => {
    if (!settings || !isTauri()) return
    const choices = SOUND_IDS.map((id) => [id, soundChoiceOf(id, settings.soundTones?.[id])] as const)
    let current = true
    const files: Partial<Record<SoundId, SoundClip>> = {}
    const words: Partial<Record<SpokenWords, SoundClip>> = {}
    // At once: a file just replaced or a tone just chosen must not leave the old one playing.
    setOwnClips({ files, words })
    void (async () => {
      if (!choices.some(([, choice]) => choice === 'file' || choice === 'voice') || (await driving())) return
      // Each file by itself, so that one that does not answer holds up no other sound; the words one
      // after another, so that a save starts one voice program and not ten.
      for (const [id, choice] of choices) {
        const path = settings.soundFiles?.[id]?.trim()
        if (current && choice === 'file' && path) void fileClip(path, false).then((clip) => (files[id] = clip))
      }
      for (const [id, choice] of choices) {
        if (choice === 'voice') for (const w of SOUND_WORDS[id]) if (current) words[w] = await wordsClip(w, false)
      }
    })()
    return () => {
      current = false
    }
  }, [settings, locale])
}

/**
 * Settings' Test: play a sound's file, or its first words, as the form holds it, at the form's
 * volume. It is held as every sound is, and then says why nothing, or not all of it, was heard. What
 * cannot be played is named every time.
 */
export async function testOwnSound(id: SoundId, file: string | null, volume: number): Promise<void> {
  if (await driving()) {
    pushToast(t('alerts.sound.driving'), 'info')
    return
  }
  const clip = file !== null ? await fileClip(file, true) : await wordsClip(SOUND_WORDS[id][0], true)
  if (!clip) return
  const silent = () => {
    const held = soundsHeldBy()
    if (held === 'onAir') pushToast(t('alerts.sound.heldOnAir'), 'info')
    else if (held !== null) pushToast(t('alerts.sound.heldOutput'), 'info')
    else pushToast(t('alerts.sound.noAnswer'), 'info')
  }
  if (soundsHeldBy() !== null) silent()
  else playClip(clip, { volume, over: (whole) => whole || silent() })
}
