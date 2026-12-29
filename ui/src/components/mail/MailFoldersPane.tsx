// THE FOLDERS PANE of the Mail screen: the folder tabs with their unread counts (the built-in ones,
// Trash, and the operator's own), New, the folder's own controls, the list's tools, and the messages.
//
// It holds no state: MailView owns every value and handler, because a tier flip moves this pane to
// another column and React remounts it there (MailView's header). It sends nothing and hosts no
// transmit or stop control.
//
// A row is a tick and a button side by side, never one inside the other: a control inside a button
// is not reachable on its own. A plain click opens the message and clears the ticks; the tick or ctrl
// (or ⌘) adds or removes a row; shift takes everything from the last one picked or opened.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). A message's subject, sender,
// recipients and date, and the operator's folder names, are data.
import type { MouseEvent, ReactNode } from 'react'
import { t } from '../../i18n'
import type { WinlinkFolder, WinlinkRow } from '../../types'
import { CockpitPaneFrame } from '../panes/CockpitPaneFrame'
import { FOLDERS, OUTBOUND, folderLabel, isUserFolder, type Folder } from './mailText'

/** The folder's own name box: making a folder, or renaming the open one. */
export interface Naming {
  mode: 'create' | 'rename'
  name: string
  error: string | null
}

export function MailFoldersPane({
  folder,
  folders,
  rows,
  listError,
  searching,
  everywhere,
  selected,
  picked,
  bar,
  naming,
  busy,
  onFolder,
  onNew,
  onContinue,
  onBook,
  onRow,
  onTick,
  onStartNaming,
  onNaming,
  onSaveNaming,
  onCancelNaming,
  onRemoveFolder,
  onEmptyTrash,
}: {
  folder: Folder
  folders: WinlinkFolder[]
  /** The rows as shown: the folder or the search hits, in the chosen order. */
  rows: WinlinkRow[]
  listError: string | null
  /** A search is showing, not the folder itself. */
  searching: boolean
  /** The search covers every folder, so each row says where it is. */
  everywhere: boolean
  selected: string | null
  picked: ReadonlySet<string>
  /** The list's tools (MailListBar). */
  bar: ReactNode
  naming: Naming | null
  busy: boolean
  onFolder: (next: Folder) => void
  onNew: () => void
  /** Back to the message being written; `null` when there is none or it is on screen. */
  onContinue: (() => void) | null
  /** The address book, in the Message pane. */
  onBook: () => void
  onRow: (row: WinlinkRow, how: { shift: boolean; toggle: boolean }) => void
  onTick: (row: WinlinkRow, shift: boolean) => void
  onStartNaming: (mode: Naming['mode']) => void
  onNaming: (name: string) => void
  onSaveNaming: () => void
  onCancelNaming: () => void
  onRemoveFolder: () => void
  onEmptyTrash: () => void
}) {
  const tabs: Folder[] = [...FOLDERS, ...folders.filter((f) => isUserFolder(f.key)).map((f) => f.key)]
  const unread = (key: Folder) => folders.find((f) => f.key === key)?.unread ?? 0
  const rowFolder = (r: WinlinkRow) => r.folder ?? folder
  const how = (e: MouseEvent) => ({ shift: e.shiftKey, toggle: e.ctrlKey || e.metaKey })
  return (
    <CockpitPaneFrame title={t('mail.pane.folders')} paneId="folders">
      <div className="mail-tabs" role="tablist" aria-label={t('mail.folder.aria')}>
        {tabs.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            data-folder={f}
            aria-selected={folder === f}
            className="settings-test-btn mail-tab"
            onClick={() => onFolder(f)}
          >
            {folderLabel(f, folders)}
            {unread(f) > 0 && (
              <span className="mail-tab-count" title={t('mail.folder.unreadCount', { count: unread(f) })}>
                {' '}
                {unread(f)}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="mail-tabs">
        <button type="button" className="settings-test-btn" onClick={() => onNew()}>
          {t('mail.compose.new')}
        </button>
        {onContinue && (
          <button type="button" className="settings-test-btn" onClick={() => onContinue()}>
            {t('mail.draft.continue')}
          </button>
        )}
        <button type="button" className="settings-test-btn" onClick={() => onBook()}>
          {t('mail.book.open')}
        </button>
        <button type="button" className="settings-test-btn" disabled={busy} onClick={() => onStartNaming('create')}>
          {t('mail.folders.new')}
        </button>
        {isUserFolder(folder) && (
          <>
            <button type="button" className="settings-test-btn" disabled={busy} onClick={() => onStartNaming('rename')}>
              {t('mail.folders.rename')}
            </button>
            <button type="button" className="settings-test-btn" disabled={busy} onClick={() => onRemoveFolder()}>
              {t('mail.folders.remove')}
            </button>
          </>
        )}
        {folder === 'trash' && (
          <button
            type="button"
            className="settings-test-btn danger"
            disabled={busy || rows.length === 0 || searching}
            onClick={() => onEmptyTrash()}
          >
            {t('mail.action.emptyTrash')}
          </button>
        )}
      </div>
      {naming && (
        <form
          className="mail-tabs mail-naming"
          onSubmit={(e) => {
            e.preventDefault()
            onSaveNaming()
          }}
        >
          <label className="mail-search">
            <span>{t('mail.folders.name')}</span>
            <input value={naming.name} autoFocus onChange={(e) => onNaming(e.target.value)} />
          </label>
          <button type="submit" className="settings-test-btn" disabled={busy}>
            {naming.mode === 'create' ? t('mail.folders.create') : t('mail.folders.saveName')}
          </button>
          <button type="button" className="settings-test-btn" onClick={() => onCancelNaming()}>
            {t('mail.folders.cancel')}
          </button>
          {naming.error && (
            <p className="mail-error" role="alert">
              {naming.error}
            </p>
          )}
        </form>
      )}
      {bar}
      <div className="mail-rows">
        {folder === 'unconfirmed' && <p className="mail-note">{t('mail.folder.unconfirmedHint')}</p>}
        {folder === 'declined' && <p className="mail-note">{t('mail.folder.declinedHint')}</p>}
        {folder === 'trash' && <p className="mail-note">{t('mail.folder.trashHint')}</p>}
        {listError && (
          <p className="mail-error" role="alert">
            {t('mail.folder.loadFailed', { why: listError })}
          </p>
        )}
        {!listError && rows.length === 0 && (
          <p className="mail-note">{searching ? t('mail.search.none') : t('mail.folder.empty')}</p>
        )}
        {rows.map((r) => {
          const subject = r.parsed ? r.subject || t('mail.row.noSubject') : t('mail.row.unreadable')
          const outbound = OUTBOUND.has(rowFolder(r))
          return (
            <div key={`${rowFolder(r)}/${r.mid}`} className="mail-row-line" data-picked={picked.has(r.mid)}>
              <input
                type="checkbox"
                className="mail-row-tick"
                aria-label={t('mail.select.row', { subject })}
                checked={picked.has(r.mid)}
                onChange={() => {}}
                onClick={(e) => onTick(r, e.shiftKey)}
              />
              <button
                type="button"
                className="mail-row"
                aria-current={selected === r.mid}
                data-unread={!outbound && r.unread}
                onClick={(e) => onRow(r, how(e))}
              >
                <span className="mail-row-subject">{subject}</span>
                <span className="mail-row-meta">
                  {outbound ? r.to.join(', ') : r.from} · {r.date}
                  {!outbound && r.unread ? ` · ${t('mail.row.unread')}` : ''}
                  {everywhere && searching ? ` · ${t('mail.row.inFolder', { folder: folderLabel(rowFolder(r), folders) })}` : ''}
                </span>
              </button>
            </div>
          )
        })}
      </div>
    </CockpitPaneFrame>
  )
}
