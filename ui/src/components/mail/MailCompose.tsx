// THE MESSAGE BEING WRITTEN, in the Mail screen's Message pane. Queue puts it in the Outbox; nothing
// here sends anything on its own.
//
// The draft lives in MailView, not here, so half-typed mail survives a tier flip that remounts the
// pane in another column (MailView's header).
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts).
import { t } from '../../i18n'
import type { Draft } from './mailText'

export function MailCompose({
  draft,
  onDraft,
  composeError,
  onQueue,
  onDiscard,
}: {
  draft: Draft
  onDraft: (next: Draft) => void
  composeError: string | null
  onQueue: () => void
  onDiscard: () => void
}) {
  return (
    <form
      className="mail-form mail-compose"
      onSubmit={(e) => {
        e.preventDefault()
        onQueue()
      }}
    >
      <label>
        {t('mail.compose.to')}
        <input
          className="settings-input"
          value={draft.to}
          onChange={(e) => onDraft({ ...draft, to: e.target.value })}
        />
      </label>
      <label>
        {t('mail.compose.cc')}
        <input
          className="settings-input"
          value={draft.cc}
          onChange={(e) => onDraft({ ...draft, cc: e.target.value })}
        />
      </label>
      <p className="mail-note">{t('mail.compose.addressHint')}</p>
      <label>
        {t('mail.compose.subject')}
        <input
          className="settings-input"
          value={draft.subject}
          onChange={(e) => onDraft({ ...draft, subject: e.target.value })}
        />
      </label>
      <label className="mail-compose-body">
        {t('mail.compose.body')}
        <textarea
          className="settings-input"
          value={draft.body}
          onChange={(e) => onDraft({ ...draft, body: e.target.value })}
        />
      </label>
      {composeError && (
        <p className="mail-error" role="alert">
          {composeError}
        </p>
      )}
      <div className="mail-actions">
        <button type="submit" className="settings-test-btn">
          {t('mail.compose.queue')}
        </button>
        <button type="button" className="settings-linkbtn" onClick={() => onDiscard()}>
          {t('mail.compose.discard')}
        </button>
        <span className="mail-note">
          {t('mail.compose.size', { bytes: new TextEncoder().encode(draft.body).length })}
        </span>
      </div>
    </form>
  )
}
