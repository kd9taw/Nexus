// THE MAIL SCREEN'S WORDS AND SMALL HELPERS, shared by MailView and its panes: the folder names, the
// sentence for each refusal and each way a session ends, and the draft's shape. Nothing here holds
// state or calls the backend.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible string
// comes from the catalog under `mail.*`.
import { t } from '../../i18n'
import type { WinlinkSession } from '../../types'

export type Folder = 'inbox' | 'outbox' | 'unconfirmed' | 'sent' | 'declined'

export const FOLDERS: Folder[] = ['inbox', 'outbox', 'unconfirmed', 'sent', 'declined']

export function folderLabel(folder: Folder): string {
  switch (folder) {
    case 'inbox':
      return t('mail.folder.inbox')
    case 'outbox':
      return t('mail.folder.outbox')
    case 'unconfirmed':
      return t('mail.folder.unconfirmed')
    case 'sent':
      return t('mail.folder.sent')
    case 'declined':
      return t('mail.folder.declined')
  }
}

/** The sentence for a rejection from `winlink_compose`. MailView.test.tsx holds the cases to
 *  `COMPOSE_ERROR_TOKENS` in compose.rs. Anything else is a failure with its own words. */
export function composeErrorText(why: string): string {
  switch (why) {
    case 'badFrom':
      return t('mail.compose.error.badFrom')
    case 'noRecipient':
      return t('mail.compose.error.noRecipient')
    case 'badAddress':
      return t('mail.compose.error.badAddress')
    case 'noSubject':
      return t('mail.compose.error.noSubject')
    case 'longSubject':
      return t('mail.compose.error.longSubject')
    case 'subjectNotAscii':
      return t('mail.compose.error.subjectNotAscii')
    case 'noBody':
      return t('mail.compose.error.noBody')
    case 'bodyNotAscii':
      return t('mail.compose.error.bodyNotAscii')
    case 'outboxWrite':
      return t('mail.compose.error.outboxWrite')
    default:
      return t('mail.compose.error.other', { why })
  }
}

export function outcomeText(outcome: NonNullable<WinlinkSession['outcome']>): string {
  switch (outcome) {
    case 'complete':
      return t('mail.session.outcome.complete')
    case 'stopped':
      return t('mail.session.outcome.stopped')
    case 'peerClosed':
      return t('mail.session.outcome.peerClosed')
    case 'io':
      return t('mail.session.outcome.io')
  }
}

export const EMPTY_DRAFT = { to: '', cc: '', subject: '', body: '' }

export type Draft = typeof EMPTY_DRAFT

/** A comma-separated box as the list the command takes. */
export function addresses(text: string): string[] {
  return text
    .split(',')
    .map((a) => a.trim())
    .filter((a) => a !== '')
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

// STUBS: the folders step's tests come first.
export function folderErrorText(why: string): string {
  return t('mail.action.failed' as never, { why })
}
export function sortRows<R>(rows: R[], _key: string, _desc: boolean, _outbound: (r: R) => boolean): R[] {
  return rows
}
