// THE MAIL SCREEN'S WORDS AND SMALL HELPERS, shared by MailView and its panes: the folder names, the
// sentence for each refusal and each way a session ends, the draft's shape, and the list's sort.
// Nothing here holds state or calls the backend.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible string
// comes from the catalog under `mail.*`.
import { t } from '../../i18n'
import type { WinlinkFolder, WinlinkRow, WinlinkSession } from '../../types'
import type { ShrinkOffer } from './attachFiles'

/** A folder's key: a built-in folder's name, or `u-` and an id for one of the operator's own. */
export type Folder = string

/** The built-in folders, in the order the tabs show them. The operator's own follow, by name. */
export const FOLDERS = ['inbox', 'outbox', 'unconfirmed', 'sent', 'declined', 'trash'] as const

/** The folders of mail this station wrote: nothing in them is unread, and a row names its recipient. */
export const OUTBOUND: ReadonlySet<Folder> = new Set(['outbox', 'unconfirmed', 'sent', 'declined'])

/** One of the operator's own folders. */
export const isUserFolder = (folder: Folder) => folder.startsWith('u-')

/** A folder's name: the screen's word for a built-in one, the operator's for their own. */
export function folderLabel(folder: Folder, folders: readonly WinlinkFolder[] = []): string {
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
    case 'trash':
      return t('mail.folder.trash')
    default:
      return folders.find((f) => f.key === folder)?.name || folder
  }
}

/** The sentence for a refusal from a folder action: `folders.rs`' FOLDER_ERROR_TOKENS and
 *  `sessionRunning`. MailFolders.test.tsx holds the cases to that list. Anything else is the disk's
 *  own words. */
export function folderErrorText(why: string): string {
  switch (why) {
    case 'folderNameEmpty':
      return t('mail.error.folderNameEmpty')
    case 'folderNameLong':
      return t('mail.error.folderNameLong')
    case 'folderNameTaken':
      return t('mail.error.folderNameTaken')
    case 'noSuchFolder':
      return t('mail.error.noSuchFolder')
    case 'outboxTakeBack':
      return t('mail.error.outboxTakeBack')
    case 'notMovable':
      return t('mail.error.notMovable')
    case 'notATarget':
      return t('mail.error.notATarget')
    case 'trashIsPermanent':
      return t('mail.error.trashIsPermanent')
    case 'notMarkable':
      return t('mail.error.notMarkable')
    case 'sessionRunning':
      return t('mail.error.sessionRunning')
    default:
      return t('mail.action.failed', { why })
  }
}

/** The four columns a list sorts by. `party` is the sender, or for outbound mail the recipients. */
export type SortKey = 'date' | 'party' | 'subject' | 'size'

export const SORT_KEYS: SortKey[] = ['date', 'party', 'subject', 'size']

// One collator for every comparison: `localeCompare` with options builds a new one per call, which
// made re-sorting 2,000 rows take seconds.
const COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' })
const byText = (a: string, b: string) => COLLATOR.compare(a, b)

/** The rows in the chosen order. Stable: rows that compare equal keep the order they came in, in
 *  both directions. By date means by arrival here, and an arrival that cannot be accounted for is
 *  last either way, because it is unknown rather than oldest. */
export function sortRows<R extends WinlinkRow>(
  rows: readonly R[],
  key: SortKey,
  desc: boolean,
  outbound: (row: R) => boolean,
): R[] {
  const sign = desc ? -1 : 1
  const party = (r: R) => (outbound(r) ? r.to.join(', ') : r.from)
  const compare = (a: R, b: R): number => {
    switch (key) {
      case 'date': {
        if (a.arrivedUnix === null || b.arrivedUnix === null) {
          return (a.arrivedUnix === null ? 1 : 0) - (b.arrivedUnix === null ? 1 : 0)
        }
        return sign * (a.arrivedUnix - b.arrivedUnix)
      }
      case 'party':
        return sign * byText(party(a), party(b))
      case 'subject':
        return sign * byText(a.subject, b.subject)
      case 'size':
        return sign * (a.blobLen - b.blobLen)
    }
  }
  return [...rows].sort(compare)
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
    case 'attachmentName':
      return t('mail.compose.error.attachmentName')
    case 'tooLarge':
      return t('mail.compose.error.tooLarge')
    case 'filesTooLarge':
      return t('mail.compose.error.filesTooLarge', { limit: MAX_FILES_MB })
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

/** One file on a message being written: its bytes as base64, their count, and for a picture the
 *  smaller sizes on offer (none applied until the operator clicks one). `id` keeps an offer that
 *  arrives late on the file it was made for. */
export interface DraftFile {
  id: number
  name: string
  data: string
  size: number
  offers?: ShrinkOffer[]
  /** A photo whose bytes say where it was taken. */
  location?: boolean
}

export interface Draft {
  to: string
  cc: string
  subject: string
  body: string
  attachments: DraftFile[]
}

export const EMPTY_DRAFT: Draft = { to: '', cc: '', subject: '', body: '', attachments: [] }

// ── size and time ────────────────────────────────────────────────────────────────────────────────
//
// The times are estimates at typical speeds, and the screen says so. They count the bytes as picked;
// the session compresses text, but a picture is already compressed, so this is the cautious figure.

/** A typical radio link's speed, bytes a second: a few kilobytes a minute on HF. */
export const RADIO_BYTES_PER_SEC = 50
/** A typical internet session's speed, bytes a second. */
export const INTERNET_BYTES_PER_SEC = 10_000
/** The Winlink server's reported limit on one message, in bytes. Unmeasured: above it the screen warns
 *  and still queues (compose.rs REPORTED_SERVER_LIMIT, MEASURED_SERVER_LIMIT). */
export const REPORTED_SERVER_LIMIT = 120_000
/** The most bytes the files on one message may come to, together: compose.rs MAX_FILES_BYTES, which says
 *  why. Checked here before a file is read, and there again before the message is queued. */
export const MAX_FILES_BYTES = 8_000_000
/** The same, as the screen states it. */
export const MAX_FILES_MB = MAX_FILES_BYTES / 1_000_000
/** The radio warning's default figure, kB; the operator can change it. */
export const RADIO_WARN_KB = 30

/** A byte count for a person: whole kilobytes (1,000 bytes), or bytes under one. */
export function sizeText(bytes: number): string {
  return bytes < 1000 ? t('mail.compose.size', { bytes }) : t('mail.attach.kb', { kb: Math.ceil(bytes / 1000) })
}

/** How long `bytes` take at `perSec`: seconds under a minute, whole minutes above. */
export function durationText(bytes: number, perSec: number): string {
  const secs = Math.max(1, Math.ceil(bytes / perSec))
  return secs < 60
    ? t('mail.attach.seconds', { count: secs })
    : t('mail.attach.minutes', { count: Math.ceil(secs / 60) })
}

/** The sentence for a refusal from the address book: `contacts.rs`' CONTACT_ERROR_TOKENS.
 *  MailContacts.test.tsx holds the cases to that list. Anything else is the disk's own words. */
export function contactErrorText(why: string): string {
  switch (why) {
    case 'contactNameEmpty':
      return t('mail.error.contactNameEmpty')
    case 'contactNameComma':
      return t('mail.error.contactNameComma')
    case 'contactNameTaken':
      return t('mail.error.contactNameTaken')
    case 'contactAddress':
      return t('mail.error.contactAddress')
    case 'groupEmpty':
      return t('mail.error.groupEmpty')
    case 'groupInGroup':
      return t('mail.error.groupInGroup')
    case 'noSuchContact':
      return t('mail.error.noSuchContact')
    default:
      return t('mail.action.failed', { why })
  }
}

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

