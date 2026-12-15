// THE SESSION PANE of the Mail screen: Connect or Disconnect, the session's state in one line, its
// counts, and its log.
//
// It holds no state: MailView owns the session, the status timer and the log's pinned scroll (`logRef`
// is MailView's `usePinnedScroll`). The transport is TCP; Disconnect is a clean teardown of that
// socket, not a stop control, and Connect opens a session only on the operator's click.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The session log's lines are
// the protocol's own words.
import type { RefObject } from 'react'
import { t } from '../../i18n'
import type { WinlinkSession } from '../../types'
import { CockpitPaneFrame } from '../panes/CockpitPaneFrame'

export function MailSessionPane({
  session,
  running,
  claiming,
  canConnect,
  statusLine,
  connectError,
  logRef,
  onConnect,
  onDisconnect,
}: {
  session: WinlinkSession | null
  running: boolean
  claiming: boolean
  /** A password is stored and an account callsign is typed. */
  canConnect: boolean
  statusLine: string
  connectError: string | null
  logRef: RefObject<HTMLPreElement>
  onConnect: () => void
  onDisconnect: () => void
}) {
  return (
    <CockpitPaneFrame title={t('mail.pane.session')} paneId="session">
      <div className="mail-session">
        <div className="mail-form">
          <div className="mail-actions">
            {running ? (
              <button type="button" className="settings-test-btn" onClick={() => onDisconnect()}>
                {t('mail.session.disconnect')}
              </button>
            ) : (
              <button
                type="button"
                className="settings-test-btn"
                disabled={claiming || !canConnect}
                onClick={() => onConnect()}
              >
                {t('mail.session.connect')}
              </button>
            )}
          </div>
          <p className="mail-note" role="status">
            {statusLine}
          </p>
          {connectError && (
            <p className="mail-error" role="alert">
              {connectError}
            </p>
          )}
          {(session?.unconfirmed ?? 0) > 0 && session?.running === false && (
            <p className="mail-note mail-note-warn" role="status">
              {t('mail.session.unconfirmedNote')}
            </p>
          )}
          {session?.failed && (
            <p className="mail-error" role="alert">
              {session.failed}
            </p>
          )}
          {session && (session.loggedIn || session.outcome != null) && (
            <p className="mail-note">
              {t('mail.session.counts', {
                received: session.received.length,
                sent: session.sent,
                declined: session.declined,
              })}{' '}
              · {t('mail.session.bytes', { in: session.bytesIn, out: session.bytesOut })}
            </p>
          )}
        </div>
        <pre className="mail-log" ref={logRef} aria-label={t('mail.session.log')} tabIndex={0}>
          {(session?.traces ?? []).join('\n')}
        </pre>
      </div>
    </CockpitPaneFrame>
  )
}
