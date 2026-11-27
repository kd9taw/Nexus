// THE LINE UNDER THE BOARD PICKER — the board's question and its answer (features/conditions/boardAnswer has
// what each board asks and how its answer is made).
//
// What it guarantees:
//   · ONE LINE, ITS OWN HEIGHT. The question keeps its width and the answer clips with an ellipsis (the whole
//     sentence is its tooltip), so the line never wraps and never takes the board's room.
//   · IT HOLDS NO CONTROL: words only, nothing to click, nothing that tunes or transmits.
//   · IT ASKS THE STATION FOR NOTHING the boxes do not already have, except on the Satellites board, whose
//     answer is the next pass: there it reads the passes once a minute, as the Satellite Passes box does.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every word is the catalogue's.
import { useEffect, useState } from 'react'
import type { SatView } from '../../types'
import type { PaneContext } from './paneContext'
import { getSatellites } from '../../api'
import { boardAnswer, boardQuestion } from '../../features/conditions/boardAnswer'
import type { StockBoardId } from '../../features/conditions/conditionsBoards'

/** The passes, read once a minute while `on`; null until they answer, and whenever `on` is false. */
function usePasses(on: boolean): SatView | null {
  const [sats, setSats] = useState<SatView | null>(null)
  useEffect(() => {
    if (!on) {
      setSats(null)
      return
    }
    let live = true
    const load = () =>
      getSatellites()
        .then((s) => {
          if (live) setSats(s)
        })
        .catch(() => {})
    load()
    const id = window.setInterval(load, 60_000)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [on])
  return sats
}

export function BoardAnswerLine({ board, ctx }: { board: StockBoardId; ctx: PaneContext }) {
  const sats = usePasses(board === 'sats')
  const answer = boardAnswer(board, ctx, sats)
  return (
    <p className="conditions-answerline">
      <span className="conditions-question">{boardQuestion(board)}</span>
      {answer && (
        <span className="conditions-answer" title={answer}>
          {answer}
        </span>
      )}
    </p>
  )
}
