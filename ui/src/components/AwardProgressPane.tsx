// AWARD PROGRESS — the Awards page's headline standings as a panel a board can hold: DXCC, the Challenge, 5-Band
// DXCC, WAZ and WAS, each as confirmed over the award's goal, with what is worked beside it.
//
// WHAT IT GUARANTEES
//   · READ-ONLY. Five rows of numbers and bars; nothing in it can be pressed, focused or typed into. The Awards page
//     is where the lists, the uploads and the submissions are.
//   · THE AWARDS PAGE'S OWN NUMBERS. The names, the goals and the order are that page's (components/AwardsView), read
//     from the same summary; a bar is full at the goal and never passes it, the count beside it is the true count.
//   · NO MADE-UP STANDING. Until a summary arrives, and where the station cannot give one, it says its one line. A
//     later read that fails keeps what was shown.
//   · IT FOLLOWS THE LOG: it reads once when drawn and again whenever `tick` changes (the log's own tick where the
//     window has one), and at a slow pace besides, for a window that has none.
//
// Self-fetching like the Contests box, with the loader handed in, so this file does not know the station's API.
import { useEffect, useState } from 'react'
import { t } from '../i18n'
import type { AwardSummary } from '../types'
import { AWARD_NAMES, CHALLENGE_AWARD, DXCC_BASIC, WAS_STATES, WAZ_ZONES } from './AwardsView'

export interface AwardProgressRow {
  id: 'dxcc' | 'challenge' | 'fiveBandDxcc' | 'waz' | 'was'
  /** The programme's own name: an invariant token, never translated. */
  name: string
  confirmed: number
  worked: number
  goal: number
}

/** The five rows, in the Awards page's order. */
export function awardProgressRows(aw: AwardSummary): AwardProgressRow[] {
  return [
    { id: 'dxcc', name: AWARD_NAMES.dxcc, confirmed: aw.dxccConfirmed, worked: aw.dxccWorked, goal: DXCC_BASIC },
    { id: 'challenge', name: AWARD_NAMES.challenge, confirmed: aw.slotsConfirmed, worked: aw.slotsWorked, goal: CHALLENGE_AWARD },
    { id: 'fiveBandDxcc', name: AWARD_NAMES.fiveBandDxcc, confirmed: aw.fiveBandConfirmed, worked: aw.fiveBandWorked, goal: DXCC_BASIC },
    { id: 'waz', name: AWARD_NAMES.waz, confirmed: aw.wazConfirmed, worked: aw.wazWorked, goal: WAZ_ZONES },
    { id: 'was', name: AWARD_NAMES.was, confirmed: aw.was.confirmed, worked: aw.was.worked, goal: WAS_STATES },
  ]
}

/** A whole summary, as the station sends it. Anything less (an older station's, a page with no station behind it)
 *  is no summary: the one line stands, and no row is drawn from a missing number. */
function isSummary(a: AwardSummary | null | undefined): a is AwardSummary {
  return a != null && [a.dxccConfirmed, a.dxccWorked, a.slotsConfirmed, a.slotsWorked, a.fiveBandConfirmed, a.fiveBandWorked, a.wazConfirmed, a.wazWorked, a.was?.confirmed, a.was?.worked].every((n) => typeof n === 'number' && Number.isFinite(n))
}

/** How often a window with no log tick reads again: the standing moves a contact at a time. */
const SLOW_REFRESH_MS = 5 * 60_000

export function AwardProgressPane({ load, tick }: { load: () => Promise<AwardSummary>; tick?: number }) {
  const [awards, setAwards] = useState<AwardSummary | null>(null)
  useEffect(() => {
    let live = true
    const run = () =>
      load()
        .then((a) => live && isSummary(a) && setAwards(a))
        .catch(() => {})
    run()
    const id = window.setInterval(run, SLOW_REFRESH_MS)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [load, tick])

  if (!awards) return <p className="pane-basic">{t('connect.pane.awards.basic')}</p>
  return (
    <ul className="award-progress">
      {awardProgressRows(awards).map((r) => (
        <li key={r.id} className="ap-row" aria-label={t('awardProgress.row', { name: r.name, confirmed: r.confirmed, goal: r.goal, worked: r.worked })}>
          <span className="ap-name">{r.name}</span>
          <span className="ap-count">
            {r.confirmed} / {r.goal}
          </span>
          <div className="aw-bar ap-bar" aria-hidden="true">
            <div className="aw-fill good" style={{ width: `${Math.max(0, Math.min(100, Math.round((r.confirmed / r.goal) * 100)))}%` }} />
          </div>
          <span className="ap-worked">{t('awardProgress.worked', { worked: r.worked })}</span>
        </li>
      ))}
    </ul>
  )
}
