// THE MESSAGE BEING READ, in the Mail screen's Message pane: its headers, its text, its attachments
// with Save and Save all, Reply (Inbox), Forward and Take back (Outbox).
//
// Saving writes into a folder the operator picks in the system's dialog and nothing more: Nexus never
// opens or runs an attachment, and a file that can run a program gets a line saying so. Each name here
// is the one the save writes, and the backend judged it: nothing about a name is decided on this side.
//
// It holds no state: MailView owns the message, the save notes and every handler.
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
  onForward,
  onTakeBack,
  onSave,
  saveNotes,
}: {
  folder: Folder
  message: WinlinkMessage | null
  readerError: string | null
  queuedNote: boolean
  /** A session is running or being claimed: the Outbox is the session's. */
  sessionBusy: boolean
  onReply: () => void
  onForward: () => void
  onTakeBack: () => void
  /** Saves one attachment, by its place in the message, or all of them (`null`). */
  onSave: (index: number | null) => void
  /** What the last save did, a sentence each. */
  saveNotes: string[]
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
            <button type="button" className="settings-test-btn" onClick={() => onForward()}>
              {t('mail.reader.forward')}
            </button>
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
            <div key={`${i}-${a.name}`}>
              <p className="mail-note mail-session-state">
                {t('mail.reader.attachment', { name: a.name, bytes: a.len })}
              </p>
              <button
                type="button"
                className="settings-linkbtn"
                aria-label={t('mail.reader.saveOne', { name: a.name })}
                onClick={() => onSave(i)}
              >
                {t('mail.reader.save')}
              </button>
              {a.program && (
                <p className="mail-note mail-note-warn">{t('mail.reader.programWarning', { name: a.name })}</p>
              )}
            </div>
          ))}
          {message.attachmentsTotal > message.attachments.length && (
            <p className="mail-note mail-note-warn mail-session-state">
              {t('mail.reader.tooMany', { total: message.attachmentsTotal, shown: message.attachments.length })}
            </p>
          )}
          {message.attachments.length > 0 && (
            <div className="mail-actions">
              <button type="button" className="settings-test-btn" onClick={() => onSave(null)}>
                {t('mail.reader.saveAll')}
              </button>
            </div>
          )}
          {saveNotes.map((note, i) => (
            <p className="mail-note mail-session-state" role="status" key={i}>
              {note}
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
