// ENTITIES HEARD HERE — the DXCC entities receivers in the operator's area are hearing, and the chance each is
// heard there over the next hour. It names entities and never a station.
//
// What it guarantees:
//   · THE LOG STAYS ON THIS COMPUTER. The marks are worked out here: the reply's entity number gives Nexus's
//     own entity name, and the station's log is asked about that name (features/logAnswers `entity`), the
//     question the log entry asks. Nothing about an answer is in any request for figures.
//   · A MARK IS ONLY A FACT. An entity Nexus cannot name by its number gets none, and one with a contact on a
//     band that cannot be known is never marked a new band.
//   · "Needed only" hides rows. The order is the server's, and nothing reads it back: no alert, no spot list
//     and no call queue is built on this list, and nothing here tunes, keys or works anything.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Entity names and bands are data.
import { useMemo, useState } from 'react'
import { t } from '../../i18n'
import { useFeed } from '../../features/connectFeeds'
import { useNowUnix } from '../../features/conditions/useSatPlan'
import { useLogAnswers } from '../../features/logSource'
import type { EntityAnswer, LogQuestion } from '../../features/logAnswers'
import { zoneRange } from '../../features/zoneTime'
import { chanceWords, DXCC_ENTITIES, figuresOf, isOsnBand, OSN_DXCC, OSN_MAX_AGE, osnTime, useOsnFeed, useOsnSettingsGate, type OsnDxccReply, type OsnEntityBand } from '../../features/osnFigures'
import { NEED_CHIP } from '../connect/paneFormat'
import type { PaneContext } from '../connect/paneContext'
import { OsnFigures, OsnLine } from './OsnBox'

const HEARD = '●'
const CLEAR = '✕'

export type OsnMark = 'new' | 'newBand' | null

/** What the log says of an entity on a band; no band is the entity alone. */
export function markOf(answer: EntityAnswer | undefined, band: string | null): OsnMark {
  if (!answer) return null
  if (answer.newEntity) return 'new'
  if (band == null || answer.slots.bandUnknown || !answer.slots.workedEver) return null
  return answer.slots.bandsWorked.includes(band.toUpperCase()) ? null : 'newBand'
}

function Mark({ mark }: { mark: OsnMark }) {
  if (!mark) return null
  const chip = mark === 'new' ? NEED_CHIP.NewEntity : NEED_CHIP.NewBand
  return (
    <span className={`need-chip need-${chip.cls}`} title={chip.title}>
      {mark === 'new' ? chip.label : t('needed.filter.newBand')}
    </span>
  )
}

/** The next-hour sentence, or null where there is no chance to say. */
function nextWords(b: OsnEntityBand, withheld: boolean): string | null {
  if (withheld || b.next == null) return null
  const pct = Math.round(b.next * 100)
  return pct >= 100 ? t('osn.dxcc.veryLikely') : pct <= 0 ? t('osn.reach.under1') : t('osn.dxcc.next', { pct })
}

function figureWords(b: OsnEntityBand, reply: OsnDxccReply): string[] {
  if (!reply.measured || b.heard == null) return [t('osn.fig.noMeasure')]
  return [b.heard ? t('osn.dxcc.heard') : null, nextWords(b, reply.nextWhy != null), b.days > 0 ? t('osn.fig.usual', { usual: b.usual, days: b.days }) : null].filter((w): w is string => w != null)
}

export function OsnDxccPane({ ctx }: { ctx: PaneContext }) {
  const now = useNowUnix(30_000)
  const saved = useOsnSettingsGate()
  const view = figuresOf(useOsnFeed(OSN_DXCC), now, OSN_MAX_AGE.dxcc, (r) => Array.isArray(r.entities) && Array.isArray(r.modes), saved)
  const { reply } = view
  const table = useFeed(DXCC_ENTITIES, reply != null).value
  const names = useMemo(() => new Map((Array.isArray(table) ? table : []).map((e) => [e.code, e.name])), [table])
  const focus = isOsnBand(ctx.focusBand) ? ctx.focusBand : null
  const [neededOnly, setNeededOnly] = useState(false)

  const rows = (reply?.entities ?? [])
    .map((e) => ({ id: e.id, known: names.get(e.id), name: names.get(e.id) ?? e.name ?? String(e.id), bands: focus ? e.bands.filter((b) => b.band === focus) : e.bands }))
    .filter((e) => e.bands.length > 0)
  const asked = rows.filter((r) => r.known != null)
  const answers = useLogAnswers(
    asked.map((r): LogQuestion => ({ kind: 'entity', entity: r.known! })),
    ctx.activation?.logTick,
  )
  if (!reply) return <OsnLine>{view.line ?? t('osn.dxcc.basic')}</OsnLine>

  const byId = new Map(asked.map((r, i) => [r.id, answers[i] as EntityAnswer | undefined]))
  const marked = rows.map((r) => ({ ...r, bands: r.bands.map((b) => ({ b, mark: markOf(byId.get(r.id), b.band) })) }))
  const shown = neededOnly ? marked.map((r) => ({ ...r, bands: r.bands.filter((x) => x.mark) })).filter((r) => r.bands.length > 0) : marked
  const modes = reply.modes.join(' + ')
  const days = Math.max(0, ...reply.entities.flatMap((e) => e.bands.map((b) => b.days)))
  const hour = t('osn.fig.hour', { from: osnTime(reply.asOf), to: osnTime(reply.nextAsOf) })
  return (
    <OsnFigures reply={reply} modes={modes} now={now} hour={hour} days={days} notes={[t('osn.dxcc.caveat'), t('osn.dxcc.local')]}>
      <p className="osn-head" title={zoneRange(reply.asOf, reply.nextAsOf)}>
        {t('osn.dxcc.heading', { field: reply.field, modes })}
      </p>
      <p className="osn-tools">
        <label>
          <input type="checkbox" checked={neededOnly} onChange={(e) => setNeededOnly(e.target.checked)} />
          {t('osn.dxcc.neededOnly')}
        </label>
        {focus && (
          <button type="button" className="osn-band" aria-pressed="true" title={t('bandTiles.title.focus')} onClick={() => ctx.toggleFocusBand(focus)}>
            {focus} <span aria-hidden="true">{CLEAR}</span>
          </button>
        )}
      </p>
      {rows.length === 0 && <p className="osn-note">{t('osn.fig.none')}</p>}
      {!reply.measured && <p className="osn-note">{t('osn.fig.noMeasure')}</p>}
      {reply.nextWhy != null && <p className="osn-note">{reply.nextWhy}</p>}
      <ul className="osn-entities">
        {shown.map((r) => {
          const isNew = r.bands.some((x) => x.mark === 'new')
          return (
            <li key={r.id}>
              <span className="osn-name">
                {r.name} {isNew && <Mark mark="new" />}
              </span>
              {focus ? (
                r.bands.map(({ b, mark }) => (
                  <span className="osn-figures" key={b.band}>
                    {mark === 'newBand' && <Mark mark={mark} />}
                    {figureWords(b, reply).map((w) => (
                      <span key={w}>{w}</span>
                    ))}
                  </span>
                ))
              ) : (
                <span className="osn-chips">
                  {r.bands.map(({ b, mark }) => (
                    <button
                      type="button"
                      key={b.band}
                      className="osn-bandchip"
                      data-new={mark ?? undefined}
                      title={[...figureWords(b, reply), mark === 'newBand' ? t('needed.filter.newBand') : null].filter(Boolean).join('\n')}
                      onClick={() => ctx.toggleFocusBand(b.band)}
                    >
                      {b.heard && (
                        <span className="osn-mark" data-open="" role="img" aria-label={t('osn.dxcc.heard')}>
                          {HEARD}
                        </span>
                      )}
                      <b>{b.band}</b>
                      {reply.measured && reply.nextWhy == null && b.next != null && <span>{chanceWords(b.next)}</span>}
                    </button>
                  ))}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </OsnFigures>
  )
}
