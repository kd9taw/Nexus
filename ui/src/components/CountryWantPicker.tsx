// THE COUNTRIES YOU WANT, from the Needed board's filter bar: one chip ("Countries · 2") that opens a
// small popover with the countries on the watch list, each a removable chip, and a box that finds one
// to add by name, prefix or DXCC number (features/countryPick). It edits THE watch list — the one the
// Settings manager edits, the station ranks by and every list marks from — never a list of its own:
// one list, two ways in. A station from a country on it goes to the top of the board as Watch list.
//
// It PORTALS (Radix DropdownMenu, HideCallsPicker's pattern): the board's chip bar clips what
// overflows it, so a popover anchored there would be cut off. The portal leaves `.app`'s zoom behind,
// so the content re-applies it. One chip in the bar, never a row of its own: the countries are
// listed inside.
//
// ⚠️ Migrated from birth (i18n/hardcoded-strings.test.ts): every word comes from the catalog; the
// entity names and numbers are data.
import * as RM from '@radix-ui/react-dropdown-menu'
import { MenuContent, MenuRoot } from './ui/MenuParts'
import { useState } from 'react'
import { addEntityToWatchlist, removeWatchEntry, useWatchlist } from '../watchlist'
import { namesAPlace, useCountrySearch, useCountryTable } from '../features/countryPick'
import { t } from '../i18n'

/** `chipClass`: the class of the chips in the bar it stands in, so it reads like them. */
export function CountryWantPicker({ chipClass = 'np-chip' }: { chipClass?: string } = {}) {
  const list = useWatchlist()
  const wanted = list.filter((f) => f.kind === 'dxcc')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // The table is read the first time the popover opens, not with the board.
  const [asked, setAsked] = useState(false)
  const loaded = useCountryTable(asked)
  const table = loaded && loaded !== 'unavailable' ? loaded.entities : null
  const hits = useCountrySearch(table, query)
  // A country already wanted is not offered again: its chip above is its way off.
  const found = hits.filter(
    (e) => !wanted.some((f) => f.value.trim().toUpperCase() === e.name.toUpperCase()),
  )
  const n = wanted.length
  return (
    <MenuRoot
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setAsked(true)
        else setQuery('')
      }}
    >
      <RM.Trigger asChild>
        <button
          type="button"
          className={`${chipClass}${n > 0 ? ' active' : ''}`}
          title={t('needed.countries.title')}
          data-testid="needed-countries"
        >
          {t('needed.countries.label')}
          {n > 0 ? ` · ${n}` : ''}
        </button>
      </RM.Trigger>
      <RM.Portal>
        <MenuContent className="ui-menu country-menu" sideOffset={4} align="end" collisionPadding={8}>
          <div style={{ zoom: 'var(--ui-zoom, 1)' }}>
            <div className="country-menu-head">{t('needed.countries.head')}</div>
            {n > 0 && (
              <ul className="country-want-chips" aria-label={t('needed.countries.head')}>
                {wanted.map((f) => {
                  // One saved under a name no country has never matches: said on its chip, as in Settings.
                  const dead = loaded && loaded !== 'unavailable' && !namesAPlace(loaded, f.value)
                  return (
                    <li
                      key={f.id}
                      className={`country-want-chip${dead ? ' dead' : ''}`}
                      title={dead ? t('watchlist.item.noEntity.title', { value: f.value }) : undefined}
                    >
                      <span>{f.value}</span>
                      <button
                        type="button"
                        className="country-want-remove"
                        onClick={() => removeWatchEntry(f.id)}
                        aria-label={t('needed.countries.remove', { country: f.value })}
                        title={t('needed.countries.remove', { country: f.value })}
                      >
                        ×
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <div style={{ padding: '0.3rem 0.6rem' }}>
              <input
                className="settings-input"
                type="text"
                value={query}
                placeholder={t('watchlist.add.country.placeholder')}
                aria-label={t('watchlist.add.country.aria')}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  // Keys stay in the box: Radix would read typing as a typeahead over the menu's items, and
                  // the app's shortcuts listen on window. Stopped here, in the bubble phase, so this
                  // handler still runs; a capture-phase stop swallowed Enter too. Esc is unaffected: the
                  // menu's dismiss and the shared stop both listen in the capture phase, before this.
                  e.stopPropagation()
                  if (e.key === 'Enter' && found[0]) {
                    addEntityToWatchlist(found[0].name)
                    setQuery('')
                  }
                }}
                style={{ width: '16rem', maxWidth: '70vw' }}
              />
            </div>
            {loaded === 'unavailable' && (
              <div className="country-menu-note">{t('watchlist.add.country.unavailable')}</div>
            )}
            {table && query.trim() !== '' && hits.length === 0 && (
              <div className="country-menu-note">{t('watchlist.add.country.none', { query: query.trim() })}</div>
            )}
            {hits.length > 0 && found.length === 0 && (
              <div className="country-menu-note">{t('needed.countries.already', { country: hits[0].name })}</div>
            )}
            {found.map((e) => (
              <RM.Item
                key={e.code}
                className="ui-menu-item"
                // Adding must not dismiss the popover: the operator may be choosing several.
                onSelect={(ev) => {
                  ev.preventDefault()
                  addEntityToWatchlist(e.name)
                  setQuery('')
                }}
              >
                {t('needed.countries.add', { country: `${e.name} (${e.code})` })}
              </RM.Item>
            ))}
            <div className="country-menu-note">{t('needed.countries.note')}</div>
          </div>
        </MenuContent>
      </RM.Portal>
    </MenuRoot>
  )
}
