// THE FOLDERS PANE of the Mail screen: the folder tabs, New, and the selected folder's messages.
//
// It holds no state: MailView owns every value and handler, because a tier flip moves this pane to
// another column and React remounts it there (MailView's header). It sends nothing and hosts no
// transmit or stop control.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). A message's subject, sender,
// recipients and date are data.
import { t } from '../../i18n'
import type { WinlinkRow } from '../../types'
import { CockpitPaneFrame } from '../panes/CockpitPaneFrame'
import { FOLDERS, folderLabel, type Folder } from './mailText'

export function MailFoldersPane({
  folder,
  rows,
  listError,
  selected,
  onFolder,
  onNew,
  onOpen,
}: {
  folder: Folder
  rows: WinlinkRow[]
  listError: string | null
  selected: string | null
  onFolder: (next: Folder) => void
  onNew: () => void
  onOpen: (mid: string) => void
}) {
  return (
    <CockpitPaneFrame title={t('mail.pane.folders')} paneId="folders">
      <div className="mail-tabs" role="tablist" aria-label={t('mail.folder.aria')}>
        {FOLDERS.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={folder === f}
            className="settings-test-btn mail-tab"
            onClick={() => onFolder(f)}
          >
            {folderLabel(f)}
          </button>
        ))}
        <button type="button" className="settings-test-btn" onClick={() => onNew()}>
          {t('mail.compose.new')}
        </button>
      </div>
      <div className="mail-rows">
        {folder === 'unconfirmed' && <p className="mail-note">{t('mail.folder.unconfirmedHint')}</p>}
        {folder === 'declined' && <p className="mail-note">{t('mail.folder.declinedHint')}</p>}
        {listError && (
          <p className="mail-error" role="alert">
            {t('mail.folder.loadFailed', { why: listError })}
          </p>
        )}
        {!listError && rows.length === 0 && <p className="mail-note">{t('mail.folder.empty')}</p>}
        {rows.map((r) => (
          <button
            key={r.mid}
            type="button"
            className="mail-row"
            aria-current={selected === r.mid}
            data-unread={folder === 'inbox' && r.unread}
            onClick={() => onOpen(r.mid)}
          >
            <span className="mail-row-subject">
              {r.parsed ? r.subject || t('mail.row.noSubject') : t('mail.row.unreadable')}
            </span>
            <span className="mail-row-meta">
              {folder === 'inbox' ? r.from : r.to.join(', ')} · {r.date}
              {folder === 'inbox' && r.unread ? ` · ${t('mail.row.unread')}` : ''}
            </span>
          </button>
        ))}
      </div>
    </CockpitPaneFrame>
  )
}
