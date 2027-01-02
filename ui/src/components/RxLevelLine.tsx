// While operating: one quiet line about the receive level, in the pop-up corner, with one button (Settings ▸ Radio ▸
// Audio, where the meter, RX Gain and the sound settings are). It draws nothing itself and moves nothing: the corner
// floats, and keeps off every transmit control (components/Toasts).
//
//   · THE JUDGMENT IS THE SAME as under the meter in Settings (components/RxAdvice): the station's verdict, the same
//     words. Nothing is judged here, no port opened, no radio asked, no level changed.
//   · IT COMES ONLY FOR WHAT LASTS: a minute of receiving with the level too loud, or too quiet, all the time. An over
//     is left out of that minute, and one good reading starts it again.
//   · LONG ENOUGH TO READ AND CLOSE: a minute that fills up between two overs is said at the start of the next stretch
//     of receiving, not at the end of this one, where the next over would take it away at once.
//   · NEVER WHILE TRANSMITTING: an over takes it away at once, and it needs another minute of receiving to come back.
//     A level that is right, another screen and the switch in Settings take it away too.
//   · ITS ✕ IS "NOT NOW": it stays away until Nexus is started again.
//   · It says nothing where Settings judges nothing (`heardCard`, an audio error), of a radio that does not answer CAT
//     (it may be off, and has a notice of its own) and of little or no sound on FM (a closed squelch). Nor "too quiet"
//     in CW or through a narrow filter, where the noise falls with the width: a level that is right for FT8 reads so.
import { useEffect, useRef, useState } from 'react'
import { isFm } from '../features/rxControl'
import { heardCard, useRxLevelLine } from '../features/rxLevelLine'
import { t } from '../i18n'
import { dismissToast, pushToast } from '../toast'
import { isOnAir, type RadioProfile, type RadioStatus, type RxLevelAdvice, type Settings } from '../types'
import { rxAdviceWords, useRxLevelAdvice } from './RxAdvice'

/** How long the level must have been wrong, in seconds of receiving: four FT8 periods, so one loud station or one
 *  quiet minute's tuning about is not enough. */
export const GOOD_WHILE_S = 60

/** …and for how long no over must have come, in seconds, to say it in the middle of receiving: longer than calling CQ
 *  leaves between two overs in periods of up to 30 s, and than FT4 does with one of its own periods left out (22.5 s). */
const NO_OVER_S = 30

/** A filter under this, in Hz, passes too little of the noise to call the level too quiet (3 dB less at 1200 Hz than at
 *  2400, 7 dB at 500). */
const NARROW_HZ = 1500

/** Closed with its ✕ in this session. */
let notNow = false
/** Test-only: a new session. */
export function askAgainForTest(): void {
  notNow = false
}

/** Which way a verdict is wrong; `fine` where there is nothing to say; null while there is no verdict yet. */
function wrongWay(state: RxLevelAdvice['state'] | undefined, fm: boolean, narrow: boolean): 'high' | 'low' | 'fine' | null {
  if (state === 'loud' || state === 'clipping') return 'high'
  if (state === 'quiet') return fm || narrow ? 'fine' : 'low'
  if (state === 'nothing') return fm ? 'fine' : 'low'
  return state === 'good' ? 'fine' : null
}

export function RxLevelLine({
  radio,
  setUp,
  onOpen,
}: {
  radio: RadioStatus
  /** The radio in use, as it is set up (`radioInUse`). */
  setUp: Settings | RadioProfile
  /** The way to Settings ▸ Radio ▸ Audio. */
  onOpen: () => void
}) {
  const [on] = useRxLevelLine()
  const [closed, setClosed] = useState(notNow)
  const [due, setDue] = useState(false)
  const card = heardCard(setUp)
  const listens = on && !closed && card != null && !radio.audioError && radio.catOk !== false
  const keyed = isOnAir(radio)
  const advice = useRxLevelAdvice(listens, keyed)
  const mode = radio.rigMode ?? radio.sideband
  // The CW screen too: there the radio may be in USB, the CW made by the sound card.
  const narrow = radio.operatingMode === 'cw' || /^CW/i.test(mode) || (radio.filterWidthHz ?? NARROW_HZ) < NARROW_HZ
  const way = listens && !keyed ? wrongWay(advice?.state, isFm(mode), narrow) : null

  const heard = useRef({ way: 'fine', seconds: 0 })
  useEffect(() => {
    if (way === null) return
    if (way !== heard.current.way) heard.current = { way, seconds: 0 }
    if (way === 'fine') return
    if (heard.current.seconds >= GOOD_WHILE_S) setDue(true)
    let here = 0
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      here++
      if (++heard.current.seconds >= GOOD_WHILE_S && here >= NO_OVER_S) setDue(true)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [way])

  const open = useRef(onOpen)
  open.current = onOpen
  const wrong = way === 'high' || way === 'low'
  useEffect(() => {
    // An over began in the same moment: not now.
    if (due && !wrong) setDue(false)
    if (!due || !wrong || !advice) return
    // Said once, as it stood: a level that goes on from loud to clipping has the same cure.
    const words = advice.state === 'nothing' ? t('rxLine.nothing') : rxAdviceWords(advice, setUp.rigModel, card ?? '', mode)
    const id = pushToast(words, 'info', 0, {
      action: () => open.current(),
      actionLabel: t('shell.notice.openSettings'),
      // Its words over its button: the corner then finds it room for both, whole (CW with Large text needs it).
      buttonRow: true,
      onClose: () => {
        notNow = true
        setClosed(true)
      },
    })
    return () => {
      dismissToast(id)
      heard.current.seconds = 0
      setDue(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, way])
  return null
}
