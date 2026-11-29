// THE BOARD'S QUESTION AND ITS ANSWER — each factory board is for one question, printed under the board
// picker with its answer in a sentence or two, so a newer operator can read that line and stop.
//
// What it guarantees:
//   · THE ANSWER IS THE BOXES' OWN SENTENCES. Every part is a sentence a Conditions box already says first
//     (components/connect/paneFormat, the Reach, Rate and Available now boxes), from the same data and the
//     same catalogue entry, so the line and a box can never disagree and no sentence is glued together
//     from fragments in any language.
//   · WHAT WAS NOT MEASURED IS NOT ANSWERED. A part with nothing behind it is left out, and with no part
//     at all the answer is null: the line then shows the question alone.
//   · A QUESTION PER BOARD THAT SHIPS. The operator's own board asks none.
//
// Pure: the Satellites answer is handed the passes the board plans with (the line reads them through the
// board's one shared read, ★ filter and eight-hour window included; components/connect/BoardAnswerLine).
import type { SatView } from '../../types'
import type { PaneContext } from '../../components/connect/paneContext'
import { bandAnswer, esNowcastLine, measuredMufLine, openingsLine, spaceWxAnswer } from '../../components/connect/paneFormat'
import { reachAnswer } from '../../components/prop/ReachPane'
import { rateAnswer } from '../../components/prop/RatePane'
import { availableAnswer } from '../../components/prop/AvailablePane'
import { satPassesLine } from '../../components/prop/SatPassesPane'
import { t } from '../../i18n'
import type { StockBoardId } from './conditionsBoards'

/** Each board's question. Literal keys, read at every call so they follow the language. */
const QUESTION: Record<StockBoardId, () => string> = {
  dx: () => t('conditions.board.dx.question'),
  pota: () => t('conditions.board.pota.question'),
  contest: () => t('conditions.board.contest.question'),
  sats: () => t('conditions.board.sats.question'),
  bandwatch: () => t('conditions.board.bandwatch.question'),
  prop: () => t('conditions.board.prop.question'),
  vhf: () => t('conditions.board.vhf.question'),
  rove: () => t('conditions.board.rove.question'),
}

/** The question a stock board is for. */
export function boardQuestion(id: StockBoardId): string {
  return QUESTION[id]()
}

/** The parts that have something to say, as one line; null when none has. */
function said(...parts: (string | null)[]): string | null {
  const have = parts.filter((p): p is string => p != null && p !== '')
  return have.length ? have.join(' ') : null
}

/** A stock board's answer from what its boxes read (`c`, with the board's own intent) and, for Satellites,
 *  the passes. Null when nothing it would say was measured or modelled. */
export function boardAnswer(id: StockBoardId, c: PaneContext, sats: SatView | null): string | null {
  switch (id) {
    case 'dx':
      return said(bandAnswer(c), spaceWxAnswer(c))
    case 'pota':
    case 'rove':
      return reachAnswer(c)
    case 'contest':
      // While a contest runs: the rate, and what the spots are worth. Before one: the band and the field.
      return c.fieldDay ? said(rateAnswer(c), availableAnswer(c)) : said(bandAnswer(c), spaceWxAnswer(c))
    case 'sats':
      // The passes it is handed are the board's own (the line hands it features/conditions/satPlan's); with
      // none of them still to come there is nothing to name.
      return sats && sats.passes.some((p) => p.losUnix > Date.now() / 1000) ? satPassesLine(sats) : null
    case 'bandwatch':
      return said(bandAnswer(c), c.prop && c.prop.source !== 'offline' && c.prop.openings.length > 0 ? openingsLine(c) : null)
    case 'prop':
      return said(spaceWxAnswer(c), (c.muf ?? []).some((s) => s.mufMhz != null) ? measuredMufLine(c) : null)
    case 'vhf':
      return c.prop && c.prop.source !== 'offline' ? esNowcastLine(c) : null
  }
}
