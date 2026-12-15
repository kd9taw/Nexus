// THE MESSAGE BEING READ, in the Mail screen's Message pane: its headers, its text, the names of its
// attachments, Reply (Inbox) and Take back (Outbox).
//
// It holds no state: MailView owns the message and both handlers.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The header names and values
// of a message and its text are the message's own words.
import { t } from '../../i18n'
import type { WinlinkMessage } from '../../types'
import type { Folder } from './mailText'

export function MailReader({
  folder,
  message,
  readerError,
  queuedNote,
  sessionBusy,
  onReply,
  onTakeBack,
}: {
  folder: Folder
  message: WinlinkMessage | null
  readerError: string | null
  queuedNote: boolean
  /** A session is running or being claimed: the Outbox is the session's. */
  sessionBusy: boolean
  onReply: () => void
  onTakeBack: () => void
}) {
  return (
    <>
      {message && (
        <>
          <div className="mail-tabs">
            {folder === 'inbox' && (
              <button type="button" className="settings-test-btn" onClick={() => onReply()}>
                {t('mail.reader.reply')}
              </button>
            )}
            {folder === 'outbox' && (
              <button
                type="button"
                className="settings-test-btn"
                disabled={sessionBusy}
                onClick={() => onTakeBack()}
              >
                {t('mail.reader.cancel')}
              </button>
            )}
          </div>
          {/* A running session read the outbox when it started and sends what it read, so taking a
              message back now would not stop it going. The backend refuses it too. */}
          {folder === 'outbox' && sessionBusy && (
            <p className="mail-note mail-session-state">{t('mail.reader.cancelWhileSession')}</p>
          )}
          <dl className="mail-headers">
            {message.headers.map(([name, value], i) => (
              <div key={`${name}-${i}`} className="mail-header-row">
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <pre className="mail-body">{message.body}</pre>
          {message.attachments.map((a, i) => (
            <p className="mail-note mail-session-state" key={`${i}-${a.name}`}>
              {t('mail.reader.attachment', { name: a.name, bytes: a.len })}
            </p>
          ))}
        </>
      )}
      {readerError && (
        <p className="mail-error mail-session-state" role="alert">
          {t('mail.reader.loadFailed', { why: readerError })}
        </p>
      )}
      {!message && !readerError && (
        <p className="mail-note mail-session-state">
          {queuedNote ? t('mail.compose.queued') : t('mail.reader.empty')}
        </p>
      )}
    </>
  )
}
