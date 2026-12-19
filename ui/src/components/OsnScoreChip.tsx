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
//   · ONE COPY WHERE PANES STAND SIDE BY SIDE (styles.css, `.osn-credit[data-osn-yield]`). On FT's screen
//     the roster draws it, or Band Activity with no roster on the screen, or Rx Frequency with neither;
//     a Spots board gives its copy way to any of those or a Needed board or section on its screen. A
//     pane counts while it is drawn at all: one that is closed, or on a tab not shown, draws nothing and
//     gives nothing way. Each credit watches its own pane's box, so the answer is worked out again when
//     a credit or its pane comes or goes or the pane changes size, and at no other time.
import { useLayoutEffect, useRef } from 'react'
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
  const ref = useRef<HTMLParagraphElement>(null)
  const drawn = credit !== ''
  useLayoutEffect(() => (drawn && ref.current ? watchCredit(ref.current) : undefined), [drawn])
  if (!credit) return null
  return (
    <p ref={ref} className="osn-credit" title={t('osn.credit.title')}>
      {credit}
    </p>
  )
}

/** FT's panes that draw the credit, first to last: a pane gives its copy way to any earlier one drawn. */
const FT_PANES = ['.operate-roster', '.operate-decodes:not(.compact)', '.operate-decodes.compact']
/** The panes a Spots board gives its copy way to. */
const SPOTS_GIVES_WAY_TO = '.operate-roster, .operate-decodes, .np-board:not(.sp-board), .needed-section'

/** Every credit drawn, by the pane it stands in (its parent). */
const credits = new Map<HTMLElement, Element>()
let panes: ResizeObserver | null = null

/** Watch a credit's pane, and settle the screen now and whenever a pane's box changes (a pane closed, or
 *  on a tab not shown, has none). Returns the cleanup. Without a ResizeObserver every copy stays. */
function watchCredit(el: HTMLElement): () => void {
  const pane = el.parentElement
  if (!pane || typeof ResizeObserver === 'undefined') return () => {}
  panes ??= new ResizeObserver(settleCredits)
  credits.set(el, pane)
  panes.observe(pane)
  settleCredits()
  return () => {
    credits.delete(el)
    if (![...credits.values()].includes(pane)) panes?.unobserve(pane)
    settleCredits()
  }
}

/** Mark each credit that gives way (`data-osn-yield`), screen by screen (`main`). */
function settleCredits(): void {
  const screens = new Map<Element, [HTMLElement, Element][]>()
  for (const [el, pane] of credits) {
    const screen = el.closest('main')
    if (!screen) {
      el.removeAttribute('data-osn-yield')
      continue
    }
    const list = screens.get(screen) ?? []
    list.push([el, pane])
    screens.set(screen, list)
  }
  for (const list of screens.values()) {
    // A pane draws the credit while it has a box; whether its own copy gives way does not change that.
    const drawing = list.filter(([, pane]) => pane.getClientRects().length > 0).map(([, pane]) => pane)
    const first = FT_PANES.findIndex((sel) => drawing.some((pane) => pane.matches(sel)))
    const spotsGive = drawing.some((pane) => pane.matches(SPOTS_GIVES_WAY_TO))
    for (const [el, pane] of list) {
      const at = FT_PANES.findIndex((sel) => pane.matches(sel))
      el.toggleAttribute('data-osn-yield', (at >= 0 && first >= 0 && at > first) || (pane.matches('.sp-board') && spotsGive))
    }
  }
}
