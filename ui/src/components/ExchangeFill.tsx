// "+ 1H WI": puts your contest exchange in the text you are typing (JS8's and Tempo's message box, the text on SSTV's
// picture). IT FILLS IN AND NEVER SENDS: no transmission, no TX, no dial, mode or queue; Send stays yours. The words are
// the engine's (`AppSnapshot.contestExchange`, what RTTY's F2 sends); with none, nothing is drawn.
import { t } from '../i18n'

interface Props {
  exchange: string | null | undefined
  /** Where the words go: the message being typed, or the picture. */
  into: 'message' | 'picture'
  disabled?: boolean
  onFill: (exchange: string) => void
}

export function ExchangeFill({ exchange, into, disabled, onFill }: Props) {
  if (!exchange) return null
  const title = into === 'picture' ? t('contest.exchange.fillPicture', { exchange }) : t('contest.exchange.fillMessage', { exchange })
  return (
    <button type="button" className="exch-fill" title={title} aria-label={title} disabled={disabled} onClick={() => onFill(exchange)}>
      + {exchange}
    </button>
  )
}
