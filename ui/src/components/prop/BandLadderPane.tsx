// THE BAND LADDER — 10 m, 6 m, 2 m and 70 cm down the side, the five ways a VHF band opens across the top,
// and in each cell what that way is doing on that band right now.
//
// What it guarantees:
//   · EACH CELL IS features/conditions/bandLadder's, which says what it rests on: a measured opening
//     ("open S · 12": where it points and how many stations show it), the band model's word ("open
//     (model)"), the season, the measured Kp, a shower near its peak, or "no data". Only a measured opening is
//     marked as heard (`data-rung="open"`); the rest are neutral words.
//   · THE ANSWER IS THE FIRST MEASURED OPENING, 6 m first, as one whole sentence per way. An opening the
//     station has not classified yet is said open, with its way not known. With none it says so; it never
//     promotes a season or a model word to an opening.
//   · TROPO HAS NO FORECAST in Nexus, and the note says so.
//   · A band's name focuses that band on the board, as a band tile does. It tunes nothing.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Band names, compass points, counts,
// Kp and the showers' own names are data.
import type { PaneContext } from '../connect/paneContext'
import { LADDER_BANDS, LADDER_WAYS, bandLadder, firstOpen, unclassifiedOpening, type LadderWay, type Rung } from '../../features/conditions/bandLadder'
import { t } from '../../i18n'

/** Not a way this band opens. A symbol, not prose. */
const NOT_APPLICABLE = '—'
/** Between an opening's direction and its station count. A separator, not prose. */
const SEP = ' · '

/** The columns' heads. Literal keys, read at render so they follow the language. */
const HEAD: Record<LadderWay, () => string> = {
  es: () => t('connect.ladder.way.es'),
  f2: () => t('connect.ladder.way.f2'),
  tropo: () => t('connect.ladder.way.tropo'),
  aurora: () => t('connect.ladder.way.aurora'),
  meteors: () => t('connect.ladder.way.meteors'),
}

function words(r: Rung): string {
  switch (r.kind) {
    case 'open':
      return `${t('connect.ladder.open', { octant: r.octant })}${SEP}${r.stations}`
    case 'model':
      return r.state === 'open' ? t('connect.ladder.model.open') : t('connect.ladder.model.marginal')
    case 'season':
      return t('connect.ladder.season')
    case 'offSeason':
      return t('connect.ladder.offSeason')
    case 'kp':
      return r.likely ? t('connect.ladder.kp.possible', { kp: r.kp }) : t('connect.ladder.kp.unlikely', { kp: r.kp })
    case 'shower':
      return t('connect.ladder.shower', { name: r.name })
    case 'random':
      return t('connect.ladder.random')
    case 'no':
      return t('connect.ladder.no')
    case 'noData':
      return t('connect.ladder.noData')
    case 'na':
      return NOT_APPLICABLE
  }
}

/** The box's answer: the first measured opening. Null with no live snapshot. */
export function ladderAnswer(c: Pick<PaneContext, 'prop' | 'myGrid'>): string | null {
  const l = bandLadder(c.prop, Date.now(), c.myGrid)
  if (!l) return null
  const first = firstOpen(l)
  if (!first) {
    // An opening the station has not classified yet is still an opening.
    const band = unclassifiedOpening(c.prop)
    return band ? t('connect.ladder.answer.unknown', { band }) : t('connect.ladder.answer.none')
  }
  switch (first.way) {
    case 'es':
      return t('connect.ladder.answer.es', { band: first.band })
    case 'f2':
      return t('connect.ladder.answer.f2', { band: first.band })
    case 'tropo':
      return t('connect.ladder.answer.tropo', { band: first.band })
    case 'aurora':
      return t('connect.ladder.answer.aurora', { band: first.band })
    case 'meteors':
      return t('connect.ladder.answer.meteors', { band: first.band })
  }
}

export function BandLadderPane({ ctx }: { ctx: PaneContext }) {
  const l = bandLadder(ctx.prop, Date.now(), ctx.myGrid)
  if (!l) return <p className="pane-basic">{t('connect.pane.bandLadder.basic')}</p>
  return (
    <div className="ladder">
      <table className="ladder-table">
        <thead>
          <tr>
            <th scope="col" />
            {LADDER_WAYS.map((w) => (
              <th scope="col" key={w}>
                {HEAD[w]()}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LADDER_BANDS.map((b) => (
            <tr key={b}>
              <th scope="row">
                <button type="button" className="ladder-band" aria-pressed={ctx.focusBand === b} onClick={() => ctx.toggleFocusBand(b)}>
                  {b}
                </button>
              </th>
              {LADDER_WAYS.map((w) => (
                <td key={w} data-rung={l[b][w].kind}>
                  {words(l[b][w])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ladder-note">{t('connect.ladder.note')}</p>
    </div>
  )
}
