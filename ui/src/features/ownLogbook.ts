// THE PROFILE WHOSE OWN LOGBOOK THIS WINDOW WORKS ON (#738), for every place that says so: the top bar's
// LOG tag, the Logbook's summary line, the window's title, and the settings that belong to the station's
// log. Which logbook is open is decided once, as Nexus starts, so it is asked once and kept.
import { useEffect, useState } from 'react'
import { getOwnLogbook } from '../api'
import { confirmDialog, type ConfirmOptions } from '../confirm'
import { t } from '../i18n'
import type { OwnLogbook } from '../types'

let open: string | null | undefined
let asking: Promise<string | null> | undefined

/** The station's answer; null when it gives none. */
async function answer(): Promise<OwnLogbook | null> {
  return (await getOwnLogbook()) ?? null
}

function ask(): Promise<string | null> {
  asking ??= answer().then(
    (own) => (open = own?.open ? own.profile : null),
    () => {
      asking = undefined // no answer is not "the station's": the next one who asks asks again
      return null
    },
  )
  return asking
}

/** The profile's name, or null: the station's logbook is open (also until the answer is here). */
export function useOwnLogbook(): string | null {
  const [name, setName] = useState(open ?? null)
  useEffect(() => {
    if (open !== undefined) {
      setName(open)
      return
    }
    let gone = false
    void ask().then((answer) => {
      if (!gone) setName(answer)
    })
    return () => {
      gone = true
    }
  }, [])
  return name
}

/** The operator's yes to an upload, or to a copy of a QRZ logbook, as the call that sends takes it after its own arguments: nothing in a window on the
 *  station's logbook; on a profile's own, that profile's name, without which the station refuses it. */
export type UploadYes = [] | [logbook: string]

/** Before an upload the operator pressed. On a profile's own logbook it asks, naming the logbook, how many contacts
 *  and the service; anywhere else it asks nothing. `asks` is the question the button has in every window: on an own
 *  logbook that one names the logbook, so that nobody is asked twice. null: nothing may be sent. */
export async function askUpload(service: string, count: number, asks?: ConfirmOptions): Promise<UploadYes | null> {
  const name = await ask()
  if (name === null) return !asks || (await confirmDialog(asks)) ? [] : null
  const whose = t('ownLogbook.upload.body', { service })
  const yes = await confirmDialog({
    confirmLabel: t('ownLogbook.upload.send'),
    cancelLabel: t('logbook.lotw.noCall.cancel'),
    ...asks,
    title: t('ownLogbook.upload.title', { count, name, service }),
    body: asks?.body ? `${asks.body} ${whose}` : whose,
  })
  return yes ? [name] : null
}

/** Before a QRZ logbook is copied into the log at a press: on a profile's own logbook it asks, naming both; anywhere
 *  else it asks nothing. null: nothing may be fetched. */
export async function askQrzSync(): Promise<UploadYes | null> {
  const name = await ask()
  if (name === null) return []
  const yes = await confirmDialog({
    title: t('ownLogbook.qrzSync.title', { name }),
    body: t('ownLogbook.qrzSync.body'),
    confirmLabel: t('ownLogbook.qrzSync.copy'),
    cancelLabel: t('logbook.lotw.noCall.cancel'),
  })
  return yes ? [name] : null
}

export const waitingWords = (own: OwnLogbook, file: string): string =>
  own.open ? t('settings.ownLogbook.waiting.station', { file }) : t('settings.ownLogbook.waiting.own', { file })

/** Say, once as this window starts, that a contact of this profile waits on the logbook that is not open. */
export async function sayWhatWaitsElsewhere(say: (words: string) => void): Promise<void> {
  const own = await answer().catch(() => null)
  if (own?.waiting) say(waitingWords(own, own.waiting))
}

/** Forget the answer: for tests, where each one is a start of its own. */
export function forgetOwnLogbook(): void {
  open = undefined
  asking = undefined
}
