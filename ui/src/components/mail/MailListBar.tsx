// THE LIST'S TOOLS in the Mail screen's Folders pane: search (this folder, or every folder), the sort,
// select all, and what can be done to the selection.
//
// It holds no state: MailView owns every value and handler (MailView's header says why). Nothing here
// sends anything on the air or hosts a transmit or stop control.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts).
import { t } from '../../i18n'
import { SORT_KEYS, type SortKey } from './mailText'

/** What the selection allows, worked out by MailView from the folders its rows are in. */
export interface SelectionActions {
  move: boolean
  delete: boolean
  takeBack: boolean
  purge: boolean
  mark: boolean
}

export function MailListBar({
  query,
  onQuery,
  everywhere,
  onEverywhere,
  sortKey,
  onSortKey,
  desc,
  onDesc,
  outbound,
  shown,
  picked,
  onPickAll,
  actions,
  targets,
  moveTo,
  onMoveTo,
  busy,
  sessionBusy,
  onMove,
  onDelete,
  onTakeBack,
  onPurge,
  onMark,
}: {
  query: string
  onQuery: (next: string) => void
  everywhere: boolean
  onEverywhere: (next: boolean) => void
  sortKey: SortKey
  onSortKey: (next: SortKey) => void
  desc: boolean
  onDesc: (next: boolean) => void
  /** The open folder holds mail this station wrote: the party column is the recipient. */
  outbound: boolean
  shown: number
  picked: number
  onPickAll: (all: boolean) => void
  actions: SelectionActions
  /** Where a selection may be moved: the inbox and the operator's folders, by key and name. */
  targets: { key: string; label: string }[]
  moveTo: string
  onMoveTo: (key: string) => void
  /** An action is under way: every action waits for it. */
  busy: boolean
  /** A session is running: it holds the Outbox. */
  sessionBusy: boolean
  onMove: () => void
  onDelete: () => void
  onTakeBack: () => void
  onPurge: () => void
  onMark: (read: boolean) => void
}) {
  const sortLabel = (k: SortKey) => {
    switch (k) {
      case 'date':
        return t('mail.sort.date')
      case 'party':
        return outbound ? t('mail.sort.recipient') : t('mail.sort.sender')
      case 'subject':
        return t('mail.sort.subject')
      case 'size':
        return t('mail.sort.size')
    }
  }
  return (
    <div className="mail-listbar">
      <div className="mail-listbar-row">
        <label className="mail-search">
          <span>{t('mail.search.label')}</span>
          <input
            type="search"
            value={query}
            placeholder={t('mail.search.placeholder')}
            onChange={(e) => onQuery(e.target.value)}
          />
        </label>
        <label className="mail-check">
          <input type="checkbox" checked={everywhere} onChange={(e) => onEverywhere(e.target.checked)} />
          <span>{t('mail.search.allFolders')}</span>
        </label>
      </div>
      <div className="mail-listbar-row">
        <label className="mail-check">
          <input
            type="checkbox"
            aria-label={t('mail.select.all')}
            checked={shown > 0 && picked === shown}
            disabled={shown === 0}
            onChange={(e) => onPickAll(e.target.checked)}
          />
        </label>
        <span className="mail-sort">
          <span aria-hidden="true">{t('mail.sort.label')}</span>
          <select
            aria-label={t('mail.sort.label')}
            value={sortKey}
            onChange={(e) => onSortKey(e.target.value as SortKey)}
          >
            {SORT_KEYS.map((k) => (
              <option key={k} value={k}>
                {sortLabel(k)}
              </option>
            ))}
          </select>
        </span>
        <button type="button" className="settings-test-btn" onClick={() => onDesc(!desc)}>
          {desc ? t('mail.sort.descending') : t('mail.sort.ascending')}
        </button>
      </div>
      {picked > 0 && (
        <div className="mail-listbar-row mail-selection" role="toolbar" aria-label={t('mail.select.aria')}>
          <span className="mail-note">{t('mail.select.count', { count: picked })}</span>
          {actions.move && targets.length > 0 && (
            <>
              <span className="mail-sort">
                <span aria-hidden="true">{t('mail.action.moveTo')}</span>
                <select aria-label={t('mail.action.moveTo')} value={moveTo} onChange={(e) => onMoveTo(e.target.value)}>
                  {targets.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </span>
              <button type="button" className="settings-test-btn" disabled={busy} onClick={() => onMove()}>
                {t('mail.action.move')}
              </button>
            </>
          )}
          {actions.delete && (
            <button type="button" className="settings-test-btn" disabled={busy} onClick={() => onDelete()}>
              {t('mail.action.delete')}
            </button>
          )}
          {actions.purge && (
            <button type="button" className="settings-test-btn danger" disabled={busy} onClick={() => onPurge()}>
              {t('mail.action.deleteForever')}
            </button>
          )}
          {actions.takeBack && (
            <button
              type="button"
              className="settings-test-btn"
              disabled={busy || sessionBusy}
              onClick={() => onTakeBack()}
            >
              {t('mail.reader.cancel')}
            </button>
          )}
          {actions.mark && (
            <>
              <button type="button" className="settings-test-btn" disabled={busy} onClick={() => onMark(true)}>
                {t('mail.action.markRead')}
              </button>
              <button type="button" className="settings-test-btn" disabled={busy} onClick={() => onMark(false)}>
                {t('mail.action.markUnread')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
