// The one sentence under the receive level meter, in the setup wizard and in Settings: what the level
// asks of the operator, and the control to turn, by its name on that radio where Nexus knows it
// (features/rxControl). Two buttons go where the level is set. It advises and changes nothing: no
// radio is asked, no port opened, no setting touched.
//
// The verdict is the station's (`get_rx_level_advice`, tempo-audio's `rxjudge`, which says where every
// limit comes from and holds a verdict steady). It is worked out only while this line asks for it, so
// with the line off screen it costs nothing. Silent during an over, which is no receive audio, and
// after one it asks again only when the station has forgotten what it heard.
//
// `RxAdvice` is the whole line for a page. The reading (`useRxLevelAdvice`) and the words
// (`rxAdviceWords`) stand by themselves, for another place to use.
import { useContext, useEffect, useRef, useState } from 'react'
import { getRxLevelAdvice, openSoundSettings } from '../api'
import { drivesAnotherStation } from '../features/durableStore'
import { isFm, rxControl } from '../features/rxControl'
import { t } from '../i18n'
import { pushToast } from '../toast'
import { isOnAir, type RadioStatus, type RxLevelAdvice } from '../types'
import { LiveMetersActive } from './LiveMeters'

/** How often the verdict is asked for. It changes once a second at most. */
const POLL_MS = 250
/** Not asked for this long, the station judges anew: its `ADVICE_TTL` of 1.5 s, with room for a relay. */
const FORGOTTEN_MS = 2000

const CHECKING: RxLevelAdvice = { state: 'checking', byGain: false }

/** The station's verdict while `on` and not `keyed` (an over); null where it does not answer (a station
 *  older than this). */
export function useRxLevelAdvice(on: boolean, keyed: boolean): RxLevelAdvice | null {
  const [advice, setAdvice] = useState<RxLevelAdvice | null>(CHECKING)
  const asked = useRef(-Infinity)
  const from = useRef(-Infinity)
  useEffect(() => {
    if (keyed) from.current = asked.current + FORGOTTEN_MS
    if (!on || keyed) return
    let here = true
    setAdvice(CHECKING)
    const read = () => {
      if (document.visibilityState === 'hidden' || Date.now() < from.current) return
      asked.current = Date.now()
      getRxLevelAdvice()
        .then((a) => here && setAdvice(a))
        .catch(() => here && setAdvice(null))
    }
    read()
    const timer = window.setInterval(read, POLL_MS)
    return () => {
      here = false
      window.clearInterval(timer)
    }
  }, [on, keyed])
  return advice
}

/** The sentence. `card` is the sound card Nexus hears, as the computer lists it. */
export function rxAdviceWords(advice: RxLevelAdvice, model: number, card: string, mode: string | null): string {
  const known = rxControl(model, card, mode)
  const control = known?.control ?? ''
  const name = known?.radio ?? ''
  switch (advice.state) {
    case 'checking':
      return t('rxAdvice.checking')
    case 'nothing':
      return isFm(mode) ? t('rxAdvice.squelch') : t('rxAdvice.nothing')
    case 'quiet':
      if (isFm(mode)) return t('rxAdvice.squelch')
      return known ? t('rxAdvice.quiet.named', { control, radio: name }) : t('rxAdvice.quiet')
    case 'good':
      return t('rxAdvice.good')
    case 'loud':
      if (advice.byGain) return t('rxAdvice.loud.gain')
      return known ? t('rxAdvice.loud.named', { control, radio: name }) : t('rxAdvice.loud')
    case 'clipping':
      if (advice.byGain) return t('rxAdvice.clipping.gain')
      return known ? t('rxAdvice.clipping.named', { control, radio: name }) : t('rxAdvice.clipping')
  }
}

export function RxAdvice({
  radio,
  model,
  card,
  instead,
  onRxGain,
}: {
  radio?: Partial<Pick<RadioStatus, 'transmitting' | 'txBusyReason' | 'rigKeyed' | 'rigMode'>>
  /** The Hamlib model of the radio on the page. */
  model: number
  card: string
  /** What to say in place of the verdict: what is heard is not the input picked on the page. */
  instead?: string | null
  /** The way to RX Gain, where the page has one. */
  onRxGain?: () => void
}) {
  const keyed = radio != null && isOnAir({ transmitting: false, ...radio })
  const advice = useRxLevelAdvice(useContext(LiveMetersActive) && !instead, keyed)
  const words = instead ?? (keyed ? t('rxAdvice.onAir') : advice && rxAdviceWords(advice, model, card, radio?.rigMode ?? null))
  if (!words) return null
  return (
    <div className="rx-advice">
      <p className="rx-advice-words" role="status">
        {words}
      </p>
      <div className="rx-advice-ways">
        {onRxGain && (
          <button type="button" className="settings-refresh" onClick={onRxGain}>
            {t('settings.audio.rxGain.label')}
          </button>
        )}
        {/* They would open on the station's own screen, not on this one. */}
        {!drivesAnotherStation() && (
          <button
            type="button"
            className="settings-refresh"
            onClick={() => void openSoundSettings().catch(() => pushToast(t('rxAdvice.soundSettings.failed'), 'error'))}
          >
            {t('rxAdvice.soundSettings')}
          </button>
        )}
      </div>
    </div>
  )
}
