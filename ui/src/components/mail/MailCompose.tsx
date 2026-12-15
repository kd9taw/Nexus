// THE MESSAGE BEING WRITTEN, in the Mail screen's Message pane. Queue puts it in the Outbox; nothing
// here sends anything on its own.
//
// The draft lives in MailView, not here, so half-typed mail survives a tier flip that remounts the
// pane in another column (MailView's header).
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts).
//
// ATTACHMENTS. Each file shows its size and its time by radio and by internet, and so does the whole
// message. A picture gets an offer of smaller sizes, each with the size it would be; nothing is
// shrunk until one is clicked. Two warnings, neither a refusal: over the server's reported (unmeasured)
// limit, and over the operator's own radio figure. A photo that says where it was taken gets a line saying
// so. The system's own file box is kept off the screen: its words are the browser's, in its language.
import { useRef } from 'react'
import { t } from '../../i18n'
import type { ShrinkOffer } from './attachFiles'
import {
  durationText,
  INTERNET_BYTES_PER_SEC,
  RADIO_BYTES_PER_SEC,
  REPORTED_SERVER_LIMIT,
  sizeText,
  type Draft,
} from './mailText'

/** The time by radio and over the internet, for one file or the whole message. */
const radioTime = (bytes: number) => durationText(bytes, RADIO_BYTES_PER_SEC)
const netTime = (bytes: number) => durationText(bytes, INTERNET_BYTES_PER_SEC)

export function MailCompose({
  draft,
  onDraft,
  composeError,
  onQueue,
  onDiscard,
  onAddFiles,
  onRemoveFile,
  onShrink,
  attachErrors,
  reading,
  queueing,
  radioWarn,
  radioWarnKb,
  onRadioWarn,
}: {
  draft: Draft
  onDraft: (next: Draft) => void
  composeError: string | null
  onQueue: () => void
  onDiscard: () => void
  onAddFiles: (files: File[]) => void
  onRemoveFile: (id: number) => void
  onShrink: (id: number, offer: ShrinkOffer) => void
  attachErrors: string[]
  /** A picked file is still being read: Queue waits for it. */
  reading: boolean
  /** The message is on its way into the Outbox, as it stood when Queue was pressed. */
  queueing: boolean
  /** The radio figure as typed, and the kB it stands for (the default while it is not a number). */
  radioWarn: string
  radioWarnKb: number
  onRadioWarn: (text: string) => void
}) {
  const fileBox = useRef<HTMLInputElement>(null)
  const bodyBytes = new TextEncoder().encode(draft.body).length
  const total = bodyBytes + draft.attachments.reduce((sum, f) => sum + f.size, 0)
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
      <div className="mail-actions">
        <button
          type="button"
          className="settings-test-btn"
          disabled={reading || queueing}
          onClick={() => fileBox.current?.click()}
        >
          {t('mail.attach.add')}
        </button>
        <input
          ref={fileBox}
          type="file"
          multiple
          hidden
          aria-label={t('mail.attach.add')}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            // The same file picked again is a new pick, so the box is emptied after each one.
            e.target.value = ''
            if (files.length > 0) onAddFiles(files)
          }}
        />
      </div>
      {draft.attachments.map((f) => (
        <div key={f.id}>
          <span className="mail-note">
            {t('mail.attach.row', { name: f.name, size: sizeText(f.size), radio: radioTime(f.size), internet: netTime(f.size) })}
          </span>{' '}
          <button
            type="button"
            className="settings-linkbtn"
            aria-label={t('mail.attach.remove', { name: f.name })}
            onClick={() => onRemoveFile(f.id)}
          >
            {t('mail.attach.removeShort')}
          </button>
          {f.offers && f.offers.length > 0 && (
            <div className="mail-note mail-actions">
              <span>{t('mail.attach.shrinkOffer')}</span>
              {f.offers.map((o) => (
                <button key={o.side} type="button" className="settings-linkbtn" onClick={() => onShrink(f.id, o)}>
                  {t('mail.attach.shrinkTo', { side: o.side, size: sizeText(o.size) })}
                </button>
              ))}
            </div>
          )}
          {f.location && (
            <p className="mail-note mail-note-warn">
              {f.offers && f.offers.length > 0 ? t('mail.attach.location') : t('mail.attach.locationOnly')}
            </p>
          )}
        </div>
      ))}
      {reading && (
        <p className="mail-note" role="status">
          {t('mail.attach.reading')}
        </p>
      )}
      {attachErrors.map((why, i) => (
        <p className="mail-error" role="alert" key={i}>
          {why}
        </p>
      ))}
      {draft.attachments.length > 0 && (
        <>
          <p className="mail-note">
            {t('mail.attach.total', { size: sizeText(total), radio: radioTime(total), internet: netTime(total) })}
          </p>
          <p className="mail-note">
            {t('mail.attach.typical', { radio: RADIO_BYTES_PER_SEC, internet: INTERNET_BYTES_PER_SEC })}
          </p>
        </>
      )}
      {total > REPORTED_SERVER_LIMIT && (
        <p className="mail-note mail-note-warn">{t('mail.attach.overReported', { limit: REPORTED_SERVER_LIMIT })}</p>
      )}
      {total > radioWarnKb * 1000 && (
        <p className="mail-note mail-note-warn">
          {t('mail.attach.overRadio', { kb: radioWarnKb, time: radioTime(total) })}
        </p>
      )}
      <label>
        {t('mail.attach.radioWarnLabel')}
        <input
          className="settings-input"
          type="number"
          min={1}
          value={radioWarn}
          onChange={(e) => onRadioWarn(e.target.value)}
        />
      </label>
      {composeError && (
        <p className="mail-error" role="alert">
          {composeError}
        </p>
      )}
      <div className="mail-actions">
        <button type="submit" className="settings-test-btn" disabled={reading || queueing}>
          {t('mail.compose.queue')}
        </button>
        <button type="button" className="settings-linkbtn" onClick={() => onDiscard()}>
          {t('mail.compose.discard')}
        </button>
        <span className="mail-note">
          {t('mail.compose.size', { bytes: bodyBytes })}
        </span>
      </div>
    </form>
  )
}
