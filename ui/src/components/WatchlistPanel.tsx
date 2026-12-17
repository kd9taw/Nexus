// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog. What does NOT: `DXCC`, a programme's name.
import { useEffect, useState } from 'react'
import {
  loadWatchlist,
  saveWatchlist,
  newWatchFilter,
  watchColorStyle,
  WATCH_COLORS,
  WATCHLIST_CHANGED,
  type WatchColor,
  type WatchFilter,
  type WatchKind,
} from '../watchlist'
import { entityNamed, namesAPlace, useCountrySearch, useCountryTable } from '../features/countryPick'
import type { DxccEntityOption } from '../types'
import { t } from '../i18n'
import { T } from '../i18n/T'

/** The award programme's name — three letters in every language. */
const DXCC_PROGRAM = 'DXCC'

/**
 * #390 — one entry's note, edited in place on its row. Kept as a draft while the operator types
 * and saved when the field is left, or on Enter — not on every keystroke, because every save is
 * announced and App answers each announcement by sending the station the list and reading the
 * Needed board again. A field left unchanged saves nothing; an emptied one removes the note.
 */
function EntryNotes({ entry, onSave }: { entry: WatchFilter; onSave: (notes: string) => void }) {
  const stored = entry.notes ?? ''
  const [draft, setDraft] = useState(stored)
  // The stored note changed under the field (a save of this one, trimmed, or another writer):
  // show what is stored now.
  useEffect(() => setDraft(stored), [stored])
  const save = () => {
    const next = draft.trim()
    if (next !== stored) onSave(next)
  }
  return (
    <input
      className="watchlist-notes"
      value={draft}
      placeholder={t('watchlist.item.notes.placeholder')}
      title={t('watchlist.notes.title')}
      aria-label={t('watchlist.item.notes.aria', { value: entry.value })}
      autoComplete="off"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') save()
      }}
    />
  )
}

/** Each palette colour's name, looked up when drawn (so a language switch moves it), each key
 *  written out whole in a t() call. */
const COLOR_LABEL: Record<WatchColor, () => string> = {
  pink: () => t('watchlist.color.pink'),
  red: () => t('watchlist.color.red'),
  orange: () => t('watchlist.color.orange'),
  yellow: () => t('watchlist.color.yellow'),
  cyan: () => t('watchlist.color.cyan'),
  violet: () => t('watchlist.color.violet'),
}

/** #299 — one entry's colour, picked from the fixed palette (or the default lime), with a swatch
 *  that paints with the very token the entry's marks use, so what it shows is what the lists show. */
function EntryColor({ entry, onSave }: { entry: WatchFilter; onSave: (color: WatchColor | null) => void }) {
  return (
    <span className="watchlist-color">
      <span className="watchlist-swatch" style={watchColorStyle(entry.color)} aria-hidden="true" />
      <select
        className="settings-input watchlist-color-select"
        value={entry.color ?? ''}
        onChange={(e) => onSave((e.target.value || null) as WatchColor | null)}
        aria-label={t('watchlist.item.color.aria', { value: entry.value })}
        title={t('watchlist.item.color.title')}
      >
        <option value="">{t('watchlist.color.default')}</option>
        {WATCH_COLORS.map((c) => (
          <option key={c} value={c}>
            {COLOR_LABEL[c]()}
          </option>
        ))}
      </select>
    </span>
  )
}

/** An entity as a picker lists it: its name and its DXCC number. Data, in every language. */
function entityLabel(e: DxccEntityOption): string {
  return `${e.name} (${e.code})`
}

/**
 * A country entry whose name is no DXCC entity's, so it never matches a station — saved before the
 * add row became a picker ("Kosovo", "Z6"). Said on its row, never rewritten behind the operator's
 * back; where one entity is the obvious meaning, a button puts that one in its place.
 */
function EntryNoEntity({
  entry,
  entities,
  onUse,
}: {
  entry: WatchFilter
  entities: readonly DxccEntityOption[]
  onUse: (entity: string) => void
}) {
  const found = useCountrySearch(entities, entry.value)
  const likely = found.length === 1 ? found[0] : null
  return (
    <span className="watchlist-noentity">
      <span className="watchlist-warn" title={t('watchlist.item.noEntity.title', { value: entry.value })}>
        {t('watchlist.item.noEntity')}
      </span>
      {likely && (
        <button
          type="button"
          className="watchlist-use-entity"
          onClick={() => onUse(likely.name)}
          title={t('watchlist.item.useEntity.title', { value: entry.value, entity: likely.name })}
        >
          {t('watchlist.item.useEntity', { entity: likely.name })}
        </button>
      )}
    </span>
  )
}

/**
 * Manage the user watch list — "alert me loudly when THIS shows up." Self-contained: it
 * persists to localStorage and dispatches `nexus:watchlist-changed` so the live decode
 * alerter (App) re-syncs immediately. Generalizes the DXpedition chase-star to any
 * operator-defined target (a call/prefix, a whole DXCC entity, or a grid square). Each entry
 * can carry the operator's own note (#390): why it is there, and when it can come off.
 */
export function WatchlistPanel() {
  const [list, setList] = useState<WatchFilter[]>(() => loadWatchlist())
  // The list as it is NOW, not as it was when this opened: it has another writer (the one-time
  // fold of the retired wanted list at startup), and an edit here saves this copy whole — a stale
  // one would delete whatever that writer added.
  useEffect(() => {
    const resync = () => setList(loadWatchlist())
    window.addEventListener(WATCHLIST_CHANGED, resync)
    return () => window.removeEventListener(WATCHLIST_CHANGED, resync)
  }, [])
  const [kind, setKind] = useState<WatchKind>('call')
  const [value, setValue] = useState('')
  const [cqOnly, setCqOnly] = useState(false)
  const [notes, setNotes] = useState('')
  // The station's entities, read once a country is being added or listed: a country entry is saved
  // only under a name the table holds, and one already saved under another name is flagged.
  const wantsEntities = kind === 'dxcc' || list.some((f) => f.kind === 'dxcc')
  const loaded = useCountryTable(wantsEntities)
  const countries = loaded && loaded !== 'unavailable' ? loaded : null
  const table = countries?.entities ?? null
  const picked = kind === 'dxcc' && table ? entityNamed(table, value) : null
  const found = useCountrySearch(kind === 'dxcc' ? table : null, picked ? '' : value)
  /** A country entry under a name the station never places a call in: it never matches. */
  const noPlace = (f: WatchFilter) => f.kind === 'dxcc' && countries !== null && !namesAPlace(countries, f.value)

  const commit = (next: WatchFilter[]) => {
    setList(next)
    saveWatchlist(next)
    window.dispatchEvent(new Event(WATCHLIST_CHANGED))
  }
  const add = () => {
    // A country is saved under the table's own name, and only a name the table holds.
    const v = kind === 'dxcc' ? (picked?.name ?? '') : value.trim()
    if (!v) return
    const note = notes.trim()
    commit([...list, newWatchFilter(kind, v, { ...(cqOnly ? { cqOnly: true } : {}), ...(note ? { notes: note } : {}) })])
    setValue('')
    setCqOnly(false)
    setNotes('')
  }
  const remove = (id: string) => commit(list.filter((f) => f.id !== id))
  // One entry's note set, or emptied and so removed. Every other field of every entry is kept.
  const setEntryNotes = (id: string, note: string) =>
    commit(
      list.map((f) => {
        if (f.id !== id) return f
        const next = { ...f }
        if (note) next.notes = note
        else delete next.notes
        return next
      }),
    )

  // A country entry put under the entity the operator chose for it. Every other field is kept.
  const setEntryEntity = (id: string, entity: string) =>
    commit(list.map((f) => (f.id === id ? { ...f, value: entity } : f)))

  // One entry's colour set, or set back to the default lime. Every other field of every entry is kept.
  const setEntryColor = (id: string, color: WatchColor | null) =>
    commit(
      list.map((f) => {
        if (f.id !== id) return f
        const next = { ...f }
        if (color) next.color = color
        else delete next.color
        return next
      }),
    )

  return (
    <div className="watchlist">
      <div className="watchlist-hint">
        <T k="watchlist.hint" tags={{ code: <code /> }} />
      </div>
      {list.length > 0 && (
        <ul className="watchlist-items">
          {list.map((f) => (
            <li key={f.id} className={`watchlist-item${noPlace(f) ? ' dead' : ''}`}>
              <span className={`watchlist-kind watchlist-kind-${f.kind}`}>
                {f.kind === 'call'
                  ? t('watchlist.item.kind.call')
                  : f.kind === 'grid'
                    ? t('watchlist.item.kind.grid')
                    : DXCC_PROGRAM}
              </span>
              <span className="watchlist-value">
                {f.kind === 'dxcc' ? f.value : f.value.toUpperCase()}
              </span>
              {noPlace(f) && table && (
                <EntryNoEntity entry={f} entities={table} onUse={(e) => setEntryEntity(f.id, e)} />
              )}
              {f.cqOnly && <span className="watchlist-flag">{t('watchlist.item.cqOnly')}</span>}
              <EntryColor entry={f} onSave={(color) => setEntryColor(f.id, color)} />
              <EntryNotes entry={f} onSave={(note) => setEntryNotes(f.id, note)} />
              <button
                type="button"
                className="watchlist-remove"
                onClick={() => remove(f.id)}
                title={t('watchlist.item.remove.title')}
                aria-label={t('watchlist.item.remove.aria', { value: f.value })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="watchlist-add">
        <select
          className="settings-input watchlist-kind-select"
          value={kind}
          onChange={(e) => setKind(e.target.value as WatchKind)}
          aria-label={t('watchlist.add.kind.aria')}
        >
          <option value="call">{t('watchlist.add.kind.call')}</option>
          <option value="dxcc">{t('watchlist.add.kind.dxcc')}</option>
          <option value="grid">{t('watchlist.add.kind.grid')}</option>
        </select>
        {kind === 'dxcc' ? (
          <input
            className="settings-input"
            value={value}
            placeholder={t('watchlist.add.country.placeholder')}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              // Enter saves a picked country, else picks the best one found.
              if (picked) add()
              else if (found[0]) setValue(found[0].name)
            }}
            autoComplete="off"
            spellCheck={false}
            aria-label={t('watchlist.add.country.aria')}
          />
        ) : (
          <input
            className="settings-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add()
            }}
            autoComplete="off"
            aria-label={t('watchlist.add.value.aria')}
          />
        )}
        <label className="watchlist-cqonly" title={t('watchlist.add.cqOnly.title')}>
          <input type="checkbox" checked={cqOnly} onChange={(e) => setCqOnly(e.target.checked)} />{' '}
          {t('watchlist.add.cqOnly.label')}
        </label>
        <input
          className="settings-input watchlist-notes-new"
          value={notes}
          placeholder={t('watchlist.add.notes.placeholder')}
          title={t('watchlist.notes.title')}
          onChange={(e) => setNotes(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add()
          }}
          autoComplete="off"
          aria-label={t('watchlist.add.notes.aria')}
        />
        <button
          type="button"
          className="watchlist-add-btn"
          onClick={add}
          disabled={kind === 'dxcc' ? !picked : !value.trim()}
        >
          {t('watchlist.add.submit')}
        </button>
      </div>
      {kind === 'dxcc' && loaded === 'unavailable' && (
        <div className="watchlist-pick-note">{t('watchlist.add.country.unavailable')}</div>
      )}
      {kind === 'dxcc' && table && !picked && value.trim() !== '' && (
        found.length > 0 ? (
          <ul className="watchlist-pick" aria-label={t('watchlist.add.country.found')}>
            {found.map((e) => (
              <li key={e.code}>
                <button type="button" className="watchlist-pick-item" onClick={() => setValue(e.name)}>
                  {entityLabel(e)}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="watchlist-pick-note">{t('watchlist.add.country.none', { query: value.trim() })}</div>
        )
      )}
    </div>
  )
}
