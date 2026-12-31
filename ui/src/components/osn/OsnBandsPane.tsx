// NEXT HOUR BY AREA — for each far area, which bands are open now and the chance each is open over the next
// hour, measured from FT8 reports between the operator's area and that one.
//
// What it guarantees:
//   · With a band focused (the Conditions boxes' one band focus): a row per far area for that band, both
//     directions. With none: areas down, bands across, each cell the OUTBOUND chance, shaded by it, and
//     underlined where the band is open now.
//   · NOTHING IS INVENTED. A band the reply does not list draws nothing; `open: null` says "no measure"; a
//     missing chance draws no chance, never 0.
//   · A band no area lists is "no figures": never an empty table, which would read as closed.
//   · Watched areas first, then the server's order. A display order only: nothing reads it back.
//   · Its controls choose what is SHOWN (a band, an area) and which areas give notices. None tunes, keys or
//     works anything.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Fields, bands and figures are data.
import { useState, type CSSProperties } from 'react'
import { t } from '../../i18n'
import { withErrorToast } from '../../toast'
import { refreshFeed, useFeed } from '../../features/connectFeeds'
import { useNowUnix } from '../../features/conditions/useSatPlan'
import {
  areaLabel,
  areaPath,
  areaWords,
  chanceWords,
  figuresOf,
  isOsnBand,
  noticeWords,
  OSN_BANDS,
  OSN_BANDS_NOW,
  OSN_MAX_AGE,
  OSN_NOTICES,
  OSN_STATE,
  osnPopupsOn,
  useOsnFeed,
  useOsnHeldGate,
  osnTime,
  saveOsnWatch,
  setOsnPopups,
  type OsnBandEntry,
  type OsnRegion,
} from '../../features/osnFigures'
import type { PaneContext } from '../connect/paneContext'
import { OsnFigures, OsnLine } from './OsnBox'

const MODE = 'FT8'
const STAR_ON = '★'
const STAR_OFF = '☆'
const OPEN = '●'
const SHUT = '○'
const PERCENT = '%'
const DASH = '–'
/** A chance that rounds to 100. */
const TOP = '99+'
/** A band name's unit, dropped from a narrow matrix's heads (osn.css). */
const METRES = 'm'

/** Everything a figure says, for its hover and for a screen reader. */
function entryWords(e: OsnBandEntry): string {
  const now = e.open == null ? t('osn.fig.noMeasure') : e.open ? t('osn.bands.openNow') : t('osn.bands.notHeard')
  const pct = e.next == null ? null : Math.round(e.next * 100)
  const next = pct == null ? null : pct > 0 && pct < 100 ? t('osn.bands.next', { pct }) : chanceWords(e.next!)
  return [now, next, e.days > 0 ? t('osn.fig.usual', { usual: e.usual, days: e.days }) : null].filter(Boolean).join('\n')
}

/** A matrix cell: the chance as bare digits under a "%" column head, shaded by it. */
function Cell({ e }: { e: OsnBandEntry | undefined }) {
  if (!e) return <td />
  const pct = e.next == null ? null : Math.round(e.next * 100)
  const words = entryWords(e)
  return (
    <td>
      <span className="osn-cell" data-open={e.open === true ? '' : undefined} style={pct == null ? undefined : ({ '--osn-p': e.next } as CSSProperties)} title={words} aria-label={words} role="img">
        {pct == null ? (e.open == null ? DASH : '') : pct <= 0 ? '<1' : pct >= 100 ? <span className="osn-three">{TOP}</span> : pct}
      </span>
    </td>
  )
}

/** One direction of a focused row. */
function Way({ e }: { e: OsnBandEntry | undefined }) {
  if (!e) return <td />
  return (
    <td title={entryWords(e)}>
      <span className="osn-way">
        {e.open == null ? (
          t('osn.fig.noMeasure')
        ) : (
          <>
            <span className="osn-mark" data-open={e.open ? '' : undefined} role="img" aria-label={e.open ? t('osn.bands.openNow') : t('osn.bands.notHeard')}>
              {e.open ? OPEN : SHUT}
            </span>
            {e.next != null && <b>{chanceWords(e.next)}</b>}
          </>
        )}
      </span>
      {e.days > 0 && <span className="osn-usual">{t('osn.fig.usual', { usual: e.usual, days: e.days })}</span>}
    </td>
  )
}

function Notices() {
  const notices = useFeed(OSN_NOTICES).value ?? []
  const [popups, setPopups] = useState(osnPopupsOn)
  return (
    <section className="osn-notices">
      <header>
        <h4>{t('osn.notice.list')}</h4>
        <label>
          <input
            type="checkbox"
            checked={popups}
            onChange={(e) => {
              setPopups(e.target.checked)
              setOsnPopups(e.target.checked)
            }}
          />
          {t('osn.notice.popups')}
        </label>
      </header>
      {notices.length === 0 ? (
        <p className="osn-note">{t('osn.notice.empty')}</p>
      ) : (
        <ul>
          {[...notices].reverse().map((n) => (
            <li key={n.id}>
              <span className="osn-when">{osnTime(n.at)}</span> {noticeWords(n)}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function OsnBandsPane({ ctx }: { ctx: PaneContext }) {
  const now = useNowUnix(30_000)
  const state = useFeed(OSN_STATE).value
  const saved = useOsnHeldGate()
  const view = figuresOf(useOsnFeed(OSN_BANDS_NOW), now, OSN_MAX_AGE.bands, (r) => Array.isArray(r.regions), saved)
  const [picked, setPicked] = useState<string | null>(null)
  if (!view.reply) return <OsnLine>{view.line ?? t('osn.bands.basic')}</OsnLine>
  const { reply } = view

  const watch = state?.watch ?? []
  const focus = isOsnBand(ctx.focusBand) ? ctx.focusBand : null
  const on = (list: OsnBandEntry[], band: string) => list.find((e) => e.band === band)
  const listed = reply.regions.filter((r) => (focus ? on(r.out, focus) || on(r.in, focus) : r.out.length > 0))
  const rows = [...listed.filter((r) => watch.includes(r.field)), ...listed.filter((r) => !watch.includes(r.field))]
  const bands = OSN_BANDS.filter((b) => reply.regions.some((r) => on(r.out, b)))
  const area = reply.regions.find((r) => r.field === picked) ?? rows[0]
  const days = Math.max(0, ...reply.regions.flatMap((r) => [...r.out, ...r.in].map((e) => e.days)))

  const toggleWatch = (field: string) => void save(watch.includes(field) ? watch.filter((f) => f !== field) : [...watch, field])
  const save = (fields: string[] | null) => withErrorToast(() => saveOsnWatch(fields), t('settings.save.failed')).then(() => refreshFeed(OSN_STATE))

  const areaHead = (r: OsnRegion) => {
    const watched = watch.includes(r.field)
    const path = areaPath(ctx.myGrid, r.field, ctx.units)
    return (
      <th scope="row">
        <span className="osn-area">
          {state && (
            <button type="button" className="osn-star" aria-pressed={watched} aria-label={t('osn.bands.watch', { area: areaLabel(r.field) })} title={t('osn.bands.watch', { area: areaLabel(r.field) })} onClick={() => toggleWatch(r.field)}>
              {watched ? STAR_ON : STAR_OFF}
            </button>
          )}
          <button type="button" className="osn-field" aria-pressed={area?.field === r.field} aria-label={areaLabel(r.field)} title={[areaLabel(r.field), path].filter(Boolean).join('\n')} onClick={() => setPicked(r.field)}>
            {r.field}
          </button>
          <span className="osn-region" title={areaWords(r.field)}>
            {areaWords(r.field)}
          </span>
          {focus && <span className="osn-path">{path}</span>}
        </span>
      </th>
    )
  }
  const bandHead = (b: string) => (
    <button type="button" className="osn-band" aria-pressed={focus === b} aria-label={b} title={t('bandTiles.title.focus')} onClick={() => ctx.toggleFocusBand(b)}>
      {b.slice(0, -1)}
      <span className="osn-unit">{METRES}</span>
    </button>
  )

  return (
    <OsnFigures reply={reply} modes={MODE} now={now} days={days} notes={[t('osn.fig.limits')]}>
      {rows.length > 0 && area && (area.best || area.highest) && (
        <p className="osn-best">
          {area.best && <span>{t('osn.bands.best', { area: areaLabel(area.field), band: area.best })}</span>}
          {area.highest && <span>{t('osn.bands.highest', { band: area.highest })}</span>}
        </p>
      )}
      {rows.length === 0 ? (
        <>
          {focus && <p className="osn-tools">{bandHead(focus)}</p>}
          <p className="osn-note">{t('osn.fig.none')}</p>
        </>
      ) : focus ? (
        <table className="osn-table osn-ways">
          <thead>
            <tr>
              <th scope="col">{bandHead(focus)}</th>
              <th scope="col">{t('osn.bands.out')}</th>
              <th scope="col">{t('osn.bands.in')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.field}>
                {areaHead(r)}
                <Way e={on(r.out, focus)} />
                <Way e={on(r.in, focus)} />
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <table className="osn-table osn-matrix" aria-label={t('osn.bands.out')}>
            <thead>
              <tr>
                <th scope="col">{PERCENT}</th>
                {bands.map((b) => (
                  <th scope="col" key={b}>
                    {bandHead(b)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.field}>
                  {areaHead(r)}
                  {bands.map((b) => (
                    <Cell key={b} e={on(r.out, b)} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="osn-note">{t('osn.bands.basic')}</p>
        </>
      )}
      {rows.length > 0 && <ul className="osn-legend">
        {!focus && <li>{t('osn.bands.out')}</li>}
        <li>
          {focus ? (
            <span className="osn-mark" data-open="" aria-hidden="true">
              {OPEN}{' '}
            </span>
          ) : (
            <span className="osn-cell osn-key" data-open="" aria-hidden="true" />
          )}
          {t('osn.bands.openNow')}
        </li>
        {focus && (
          <li>
            <span className="osn-mark" aria-hidden="true">
              {SHUT}{' '}
            </span>
            {t('osn.bands.notHeard')}
          </li>
        )}
        {state && !state.watchIsDefault && (
          <li>
            <button type="button" className="osn-reset" onClick={() => void save(null)}>
              {t('settings.colours.reset')}
            </button>
          </li>
        )}
      </ul>}
      {state?.notices && <Notices />}
    </OsnFigures>
  )
}
