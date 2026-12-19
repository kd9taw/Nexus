// What the three band-figure boxes share: the state line a box draws when it has no figures, the source and
// age above them, and the server's own credit under them.
//
// THE CREDIT IS THE REPLY'S `attribution`, whole and unchanged. It is drawn wherever the figures are and is
// written nowhere in the app.
import type { ReactNode } from 'react'
import { t } from '../../i18n'
import { asOfWords, type OsnReplyBase } from '../../features/osnFigures'
import { zonePair } from '../../features/zoneTime'
import './osn.css'

/** Under this many days of history, "usual" says little, and the box says so. */
const SHORT_HISTORY_DAYS = 7

export function OsnLine({ children }: { children: string }) {
  return <p className="pane-basic">{children}</p>
}

/** The figures' frame: source and age over them, notes and the credit under them. */
export function OsnFigures({
  reply,
  modes,
  now,
  hour,
  days,
  notes,
  children,
}: {
  reply: OsnReplyBase
  modes: string
  now: number
  /** The hour the chances are about, where the box names it. */
  hour?: string
  /** The most days of history any figure here rests on. */
  days: number
  notes: readonly string[]
  children: ReactNode
}) {
  return (
    <div className="osn-box">
      <p className="osn-meta">
        <span>{t('osn.fig.source', { modes })}</span>
        <span title={zonePair(reply.asOf)}>{asOfWords(reply, now)}</span>
        {hour && <span>{hour}</span>}
      </p>
      {children}
      {days > 0 && days < SHORT_HISTORY_DAYS && <p className="osn-note">{t('osn.fig.shortHistory', { days })}</p>}
      {notes.map((n) => (
        <p className="osn-note" key={n}>
          {n}
        </p>
      ))}
      <p className="pane-credit">{reply.attribution}</p>
    </div>
  )
}
