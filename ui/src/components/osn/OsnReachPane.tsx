// WHO MAY HEAR ME — for the band on screen, the chance that a receiver in each far area reports this station
// over the next hour, IF it transmits and anyone reports it. The measured half is the Getting Out box.
//
// What it guarantees:
//   · THE BAND ON SCREEN is the focused band, else the radio's. A band the network has no figures for, and no
//     band at all, asks nothing.
//   · An area the reply does not list draws nothing, and a reply with NO area says "No current figures": a
//     short list can be a gap in the server's record, and is never read as closed.
//   · No station and no receiver is named; the reply has none. Nothing here tunes, keys or works anything.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Fields, bands and figures are data.
import type { CSSProperties } from 'react'
import { t } from '../../i18n'
import { useKeyedFeed } from '../../features/connectFeeds'
import { useNowUnix } from '../../features/conditions/useSatPlan'
import { areaLabel, areaPath, chanceWords, figuresOf, isOsnBand, OSN_MAX_AGE, OSN_REACH, useOsnSettingsGate, type OsnReachField } from '../../features/osnFigures'
import type { PaneContext } from '../connect/paneContext'
import { OsnFigures, OsnLine } from './OsnBox'

/** "54% (373 receivers reporting)", "7% few receivers", "under 1%", "no measure". */
function Chance({ f }: { f: OsnReachField }) {
  if (f.chance == null) return <span className="osn-dim">{t('osn.fig.noMeasure')}</span>
  const pct = Math.round(f.chance * 100)
  if (f.receivers != null && pct > 0 && pct < 100) return <span>{t('osn.reach.row', { pct, count: f.receivers })}</span>
  return (
    <span>
      {chanceWords(f.chance)} {f.receivers == null && <span className="osn-dim">{t('osn.reach.few')}</span>}
    </span>
  )
}

export function OsnReachPane({ ctx }: { ctx: PaneContext }) {
  const now = useNowUnix(30_000)
  const band = ctx.focusBand ?? ctx.rigBand ?? null
  const asked = isOsnBand(band) ? band : null
  const saved = useOsnSettingsGate()
  const answer = useKeyedFeed(OSN_REACH, asked, saved == null).value
  if (band && !asked && saved == null) return <OsnLine>{t('osn.fig.none')}</OsnLine>
  // The reply's own band: an answer for another band is not this one's.
  const view = figuresOf(answer, now, OSN_MAX_AGE.reach, (r) => Array.isArray(r.fields) && r.fields.length > 0 && r.band === asked, saved)
  if (!view.reply) return <OsnLine>{view.line ?? t('osn.reach.basic')}</OsnLine>
  const { reply } = view
  const rows = [...reply.fields].sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1))
  return (
    <OsnFigures reply={reply} modes={reply.mode} now={now} days={0} notes={[t('osn.reach.footnote'), t('osn.fig.limits')]}>
      <p className="osn-head">{t('osn.reach.heading', { band: reply.band })}</p>
      <p className="osn-note">{t('osn.reach.typical')}</p>
      <ul className="osn-reach">
        {rows.map((f) => (
          <li key={f.field} style={{ '--osn-p': f.chance ?? 0 } as CSSProperties}>
            <span className="osn-name">{areaLabel(f.field)}</span>
            <span className="osn-path">{areaPath(ctx.myGrid, f.field, ctx.units)}</span>
            <Chance f={f} />
            <span className="osn-bar" aria-hidden="true" />
          </li>
        ))}
      </ul>
    </OsnFigures>
  )
}
