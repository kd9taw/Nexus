import { useSyncExternalStore } from 'react'
import { soundsOutputRefusal, subscribeSoundsOutputRefusal } from '../alerts'
import { t } from '../i18n'

/** The line under Settings ▸ Alert sounds for each reason the output hold gives (alerts.ts
 * `setSoundsOutputRefused`, the station's `ui_sounds_refused`): the default output is a TX audio
 * device, a TX audio device is "System default", or Nexus cannot tell them apart (`unknown` is
 * no answer yet, and holds the same). Any other reason is no output to play on at all, which
 * this line is not about; `null` is the sounds allowed. */
export function soundsOffText(why: string | null): string | null {
  switch (why) {
    case 'txDevice':
      return t('settings.sounds.off.txDevice')
    case 'txDefault':
      return t('settings.sounds.off.txDefault')
    case 'txUnsure':
    case 'unknown':
      return t('settings.sounds.off.txUnsure')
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
