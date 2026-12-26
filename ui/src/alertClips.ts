// The operator's own WAV files and the spoken words of the alert sounds (#637), made ready before
// an alert needs them: the station reads and checks a file, this computer's own voice speaks the
// words, and both come back as samples that alerts.ts plays under the holds its beeps have. An
// alert never waits: what is not ready, or cannot be played, sounds as the standard tone.
//
// What cannot be played is said once, in words, when Nexus finds out: as it starts, or as Settings
// are saved. A file is held as it was read then, so one moved while Nexus runs plays on, and is
// named the next time it is read.
import { useEffect } from 'react'
import { alertSoundSamples, alertSpeechSamples, isTauri } from './api'
import {
  playClip,
  setOwnClips,
  soundChoiceOf,
  SOUND_IDS,
  SOUND_WORDS,
  soundsHeldBy,
  soundsOutputRefusal,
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

async function fileClip(path: string, always: boolean): Promise<SoundClip | undefined> {
  try {
    return await alertSoundSamples(path)
  } catch (reason) {
    const why = whyNot(reason)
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
    const clip = await alertSpeechSamples(text, lang)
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
    let current = true
    const files: Partial<Record<SoundId, SoundClip>> = {}
    const words: Partial<Record<SpokenWords, SoundClip>> = {}
    // At once: a file just replaced or a tone just chosen must not leave the old one playing.
    setOwnClips({ files, words })
    void (async () => {
      for (const id of SOUND_IDS) {
        const choice = soundChoiceOf(id, settings.soundTones?.[id])
        const path = settings.soundFiles?.[id]?.trim()
        if (choice === 'file' && path) files[id] = await fileClip(path, false)
        if (choice === 'voice') for (const w of SOUND_WORDS[id]) words[w] = await wordsClip(w, false)
        if (!current) return
      }
    })()
    return () => {
      current = false
    }
  }, [settings, locale])
}

/**
 * Settings' Test: play a sound's file, or its first words, as the form holds it, at the form's
 * volume. It is held as every sound is, and then says why nothing is heard. What cannot be played
 * is named every time.
 */
export async function testOwnSound(id: SoundId, file: string | null, volume: number): Promise<void> {
  const clip = file !== null ? await fileClip(file, true) : await wordsClip(SOUND_WORDS[id][0], true)
  if (!clip) return
  const held = soundsHeldBy()
  if (held === 'onAir') pushToast(t('alerts.sound.heldOnAir'), 'info')
  else if (soundsOutputRefusal() !== null) pushToast(t('alerts.sound.heldOutput'), 'info')
  else playClip(clip, volume)
}
