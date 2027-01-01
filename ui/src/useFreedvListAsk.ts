// "SHOW FREEDV STATIONS IN SPOTS?": asked once, when RADEV2 is picked on the Phone screen. Show turns on Settings'
// "Show stations from the FreeDV list", which is off until somebody says so; nothing connects before that.
//
//   · A MESSAGE IN THE POP-UP CORNER, NOT A DIALOG. A dialog (confirm.tsx) lies over PTT and Stop TX and takes the
//     keyboard, and somebody who has just picked RADEV2 is about to talk. The message takes no focus and no key, and
//     the corner keeps off every transmit control (Toasts.tsx). The pick has gone to the station before it is drawn.
//   · ASKED UNTIL ANSWERED, THEN NEVER AGAIN. Show, Not now, ✕ and Escape are answers (Escape closes any message in
//     the corner, wherever the keyboard is, and on this screen it stops as it always does). A list that is
//     on is one too, so an operator who had it on and turned it off is not asked.
//   · NEVER during an over or in a contest: it waits for the end. One that begins with the question up takes it away
//     until RADEV2 is picked again, so that it does not come back after every over.
//   · NEVER while the screen is watched over Remote: the answer belongs to the operator at the station.
import { useCallback, useEffect, useRef, useState } from 'react'
import { durableGet, durableSet } from './features/durableStore'
import { t } from './i18n'
import { useStreamWatched } from './remote-native/stream-watched'
import { dismissToast, pushToast, subscribeToasts } from './toast'

const ASKED_KEY = 'nexus.freedv.listAsked'

export function useFreedvListAsk({
  ready,
  picked,
  on,
  busy,
  onShow,
}: {
  /** The station is known, and this is the main window of its own computer, on the Phone screen. */
  ready: boolean
  /** RADEV2 is Phone's mode. */
  picked: boolean
  /** The list is on. */
  on: boolean
  /** The radio is keyed, or a contest runs. */
  busy: boolean
  /** Turn the list on; rejects where it could not be saved. */
  onShow: () => Promise<void>
}): void {
  const watched = useStreamWatched()
  const [answered, setAnswered] = useState(() => durableGet(ASKED_KEY) !== null)
  const answer = useCallback(() => {
    durableSet(ASKED_KEY, '1')
    setAnswered(true)
  }, [])
  useEffect(() => {
    if (on && !answered) answer()
  }, [on, answered, answer])

  const [putOff, setPutOff] = useState(false)
  const ask = ready && picked && !on && !answered && !busy && !watched && !putOff
  const asking = useRef(false)
  useEffect(() => {
    if (!picked) setPutOff(false)
    else if (busy && asking.current) setPutOff(true)
    asking.current = ask
  }, [picked, busy, ask])

  useEffect(() => {
    if (!ask) return
    const id = pushToast(`${t('phone.freedvList.ask')} ${t('settings.integrations.freedvList.hint')}`, 'info', 0, {
      action: onShow,
      actionLabel: t('phone.freedvList.ask.show'),
      secondaryAction: () => {},
      secondaryLabel: t('phone.freedvList.ask.notNow'),
      buttonRow: true,
    })
    // Gone, and not by this hook: answered, whichever way it was closed.
    const stop = subscribeToasts((now) => {
      if (!now.some((toast) => toast.id === id)) answer()
    })
    return () => {
      stop()
      dismissToast(id)
    }
  }, [ask, answer, onShow])
}
