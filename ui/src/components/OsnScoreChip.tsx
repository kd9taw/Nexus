// THE OPEN SPOTTING NETWORK'S SCORE CHIP AND CREDIT LINE — beside stations on the Needed board, the
// station list, Band Activity, the Spots board, DXpeditions' On the air now and the station card
// (features/osnScores.ts holds the scores and the rules).
//
// What it guarantees:
//   · NO SCORE, NO CHIP. A station with no score and one whose score is hidden draw exactly the same
//     thing: nothing at all, not an empty box, not a dash, not a title.
//   · INFORMATION ONLY: a span with no handler. It never takes a click, a focus or a key from its row.
//   · THE CREDIT IS THE REPLY'S OWN TEXT, never a copy in the code, and it is drawn only while there
//     is a score to show.
import { t } from '../i18n'
import { creditOf, type OsnBook } from '../features/osnScores'

/** The score as a whole percentage, or nothing. */
export function OsnScoreChip({ p }: { p: number | null }) {
  if (p == null) return null
  const pct = Math.round(Math.min(1, Math.max(0, p)) * 100)
  return (
    <span className="osn-chip" title={t('osn.chip.title', { pct })}>
      {t('osn.chip', { pct })}
    </span>
  )
}

/** The credit line of the reply the shown scores came in, under a pane that can draw chips. */
export function OsnCredit({ book }: { book: OsnBook }) {
  const credit = creditOf(book)
  if (!credit) return null
  return (
    <p className="osn-credit" title={t('osn.credit.title')}>
      {credit}
    </p>
  )
}
