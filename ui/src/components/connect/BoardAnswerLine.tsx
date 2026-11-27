// THE LINE UNDER THE BOARD PICKER — the board's question and its answer (features/conditions/boardAnswer has
// what each board asks and how its answer is made).
//
// What it guarantees:
//   · ONE LINE, ITS OWN HEIGHT. The question keeps its width and the answer clips with an ellipsis (the whole
//     sentence is its tooltip), so the line never wraps and never takes the board's room.
//   · IT HOLDS NO CONTROL: words only, nothing to click, nothing that tunes or transmits.
//   · IT ASKS THE STATION FOR NOTHING the boxes do not already have. On the Satellites board, whose answer is
//     the next pass, it reads the passes through the board's one shared read (features/conditions/useSatPlan).
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every word is the catalogue's.
import type { PaneContext } from './paneContext'
import { boardAnswer, boardQuestion } from '../../features/conditions/boardAnswer'
import { useSatView } from '../../features/conditions/useSatPlan'
import type { StockBoardId } from '../../features/conditions/conditionsBoards'

export function BoardAnswerLine({ board, ctx }: { board: StockBoardId; ctx: PaneContext }) {
  const sats = useSatView(board === 'sats')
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
