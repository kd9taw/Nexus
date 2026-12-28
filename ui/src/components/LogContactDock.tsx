// THE LOGBOOK'S DOCKED CONTACT CARD: the contact the keyboard or a click is on, read whole beside the
// table wherever the window holds the table at its useful width and the card at its least (the Logbook
// decides, by width: about 1906 px at Normal text), so a contact is read without opening anything.
//
// What it guarantees:
//   · it only reads: every fact it shows is the row the table drew (`q`), and it writes, uploads and
//     deletes nothing. Two buttons hand the contact to what the row already offers: the full contact
//     card (as a double-click or Enter opens it) and the edit form (as the row's ✎ opens it); the ✕ in
//     its head closes the panel (the Logbook keeps what closed means);
//   · the QSL section is the same five glyphs as the table's QSL column (features/qslGlyphs), in words;
//   · with no contact picked it says how to pick one, and draws no control;
//   · it is headed in words (the heading is its accessible name too), and its two reading blocks, the
//     contact's facts and its confirmations, are separate boxes, so the sheet can stand them side by
//     side where the card is wide and stack them where it is not.
// It is a plain component fed by props: the Logbook decides which contact it shows.
import { t } from '../i18n'
import type { LoggedQso } from '../types'
import { addedColumnText } from '../features/logColumns'
import { qslGlyphs } from '../features/qslGlyphs'
import { utcDate, utcTime } from '../features/utcLog'

interface Props {
  /** The contact to show, or null when none is picked. */
  q: LoggedQso | null
  /** Open the full contact card (the double-click's card). */
  onOpen: () => void
  /** Open the edit form for this contact (the row's ✎). */
  onEdit: () => void
  /** Close the panel: the table takes its width back, and the row the keyboard. */
  onClose: () => void
}

/** The head of the panel, on the short card and on the full one (ContactCard, docked): its heading and
 *  the ✕ that closes it, on show however far the card is scrolled. */
export function LogDockHead({ onClose }: { onClose: () => void }) {
  return (
    <div className="log-dock-top">
      <h3 className="log-dock-title">{t('logbook.dock.heading')}</h3>
      <button type="button" className="pane-close" onClick={onClose} aria-label={t('logbook.dock.close')} title={t('logbook.dock.close')}>
        ✕
      </button>
    </div>
  )
}

export function LogContactDock({ q, onOpen, onEdit, onClose }: Props) {
  if (!q)
    return (
      <aside className="log-dock" aria-label={t('logbook.dock.heading')}>
        <h3 className="log-dock-title">{t('logbook.dock.heading')}</h3>
        <p className="log-dock-empty">{t('logbook.dock.empty')}</p>
      </aside>
    )
  const facts: [string, string | null][] = [
    [t('logbook.column.date'), utcDate(q.whenUnix)],
    [t('logbook.column.time'), q.timeKnown === false ? null : utcTime(q.whenUnix)],
    [t('logbook.column.band'), `${q.band} · ${q.freqMhz.toFixed(4)}`],
    [t('logbook.column.mode'), q.mode],
    [`${t('logbook.column.sent')} / ${t('logbook.column.rcvd')}`, `${q.rstSent ?? '—'} / ${q.rstRcvd ?? '—'}`],
    [t('logbook.column.name'), q.name?.trim() || null],
    [t('logbook.column.qth'), q.qth?.trim() || null],
    [t('logbook.column.park'), q.ota?.theirRef ?? (q.ota?.myRef ? `@${q.ota.myRef}` : null)],
    [t('logbook.column.notes'), q.comment?.trim() || null],
  ]
  const where = [q.entity ?? q.country, q.grid?.trim(), addedColumnText(q, 'distance')].filter(Boolean).join(' · ')
  return (
    <aside className="log-dock" aria-label={t('logbook.dock.heading')}>
      <LogDockHead onClose={onClose} />
      <div className="log-dock-head">
        <span className="log-dock-call mono">{q.call}</span>
        <span className="log-dock-actions">
          <button type="button" className="export-btn" onClick={onOpen} title={t('logbook.row.view.title', { call: q.call })}>
            {t('logbook.dock.open')}
          </button>
          <button type="button" className="export-btn" onClick={onEdit} aria-label={t('logbook.row.edit', { call: q.call })}>
            ✎
          </button>
        </span>
      </div>
      {where && <p className="log-dock-where">{where}</p>}
      <div className="log-dock-body">
      <dl className="log-dock-facts">
        {facts
          .filter(([, v]) => v)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className="mono">{value}</dd>
            </div>
          ))}
      </dl>
      <section className="log-dock-block">
      <h3 className="log-dock-sub">{t('logbook.dock.qsl')}</h3>
      <ul className="log-dock-qsl">
        {qslGlyphs(q).map((g) => (
          <li key={g.service} className={`is-${g.state}`}>
            <span className="log-qslg-letter mono" aria-hidden="true">
              {g.letter}
            </span>
            {g.words}
          </li>
        ))}
      </ul>
      </section>
      </div>
    </aside>
  )
}
