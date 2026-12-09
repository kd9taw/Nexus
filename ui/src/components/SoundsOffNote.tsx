import { useSyncExternalStore } from 'react'
import { soundsOutputRefusal, subscribeSoundsOutputRefusal } from '../alerts'
import { t } from '../i18n'
import { IS_LINUX } from '../platform'

/** The line under Settings ▸ Alert sounds for each reason the output hold gives (alerts.ts
 * `setSoundsOutputRefused`, the station's `ui_sounds_refused`): the default output is a TX audio
 * device, a TX audio device is "System default", or Nexus cannot tell them apart; `unknown` is no
 * answer yet (or none at all), which holds the same and says only that, nothing about any one
 * platform. Any other reason is no output to play on at all, which this line is not about; `null`
 * is the sounds allowed.
 *
 * On Linux every TX reason gets the one Linux line: the default output there is the sound server's
 * `default`, which no TX audio device can be proven different from (tempo_audio notify_sound), so
 * another default output, or the radio's card named instead of "System default", leaves the sounds
 * off. Only a station with no radio on this computer's sound cards hears them, and the line says so
 * rather than offering a fix that does not work there. */
export function soundsOffText(why: string | null): string | null {
  switch (why) {
    case 'unknown':
      return t('settings.sounds.off.unknown')
    case 'txDevice':
      return IS_LINUX ? t('settings.sounds.off.linux') : t('settings.sounds.off.txDevice')
    case 'txDefault':
      return IS_LINUX ? t('settings.sounds.off.linux') : t('settings.sounds.off.txDefault')
    case 'txUnsure':
      return IS_LINUX ? t('settings.sounds.off.linux') : t('settings.sounds.off.txUnsure')
    default:
      return null
  }
}

/** #637: why every alert sound and cue is silent while this computer's default output is, or may
 * be, the radio's transmit audio, and how to get them back; nothing while they are allowed.
 * Without it the volume and tone menus above seem to do nothing. */
export function SoundsOffNote() {
  const text = soundsOffText(useSyncExternalStore(subscribeSoundsOutputRefusal, soundsOutputRefusal))
  if (!text) return null
  return (
    <p className="settings-note settings-warn" role="status" data-sounds-off="">
      {text}
    </p>
  )
}
