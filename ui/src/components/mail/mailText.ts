// THE MAIL SCREEN'S WORDS AND SMALL HELPERS, shared by MailView and its panes: the folder names, the
// sentence for each refusal and each way a session ends, the draft's shape, and the list's sort.
// Nothing here holds state or calls the backend.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible string
// comes from the catalog under `mail.*`.
import { t } from '../../i18n'
import type { WinlinkFolder, WinlinkRow, WinlinkSession } from '../../types'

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

