import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { t } from '../i18n'
import { IS_MAC, modChord } from '../platform'
import { resolveTarget, sectionById, searchSettings, tabById, type SettingsHit } from '../settings/registry'
import { searchHelp, type HelpHit } from '../settings/helpSearch'
import { sameName, searchNames, type NameHit } from '../settings/settingNames'
import { searchOldNames, type Heir, type OldName } from '../settings/oldPlaces'
import type { PageRow } from './SettingsPageList'

/**
 * Ctrl+K — ⌘K on a Mac — puts the caret in the search box (the look-and-feel redesign, 2026-09-26;
 * the chord the Zeus reference and most search boxes use).
 *
 * FREE EVERYWHERE, checked before it was taken: a census of every key handler in the UI found no
 * Ctrl/⌘+K anywhere — the cockpits' keys are Escape, Space, F1–F8, PgUp/PgDn and Alt+1–6, the app's
 * own are Ctrl/⌘+Shift+1–9 (FT's WSJT-X keys, Ctrl+1–6 and Alt or Ctrl with a letter, take no K), and nothing is
 * registered with the OS. It is live only while Settings is open,
 * and it never touches another key, so Escape keeps reaching CW's and Operate's stop listeners.
 *
 * ⚠️ ONE MODIFIER PER PLATFORM, a deliberate exception to platform.ts's "Ctrl and ⌘ both, everywhere":
 * that rule holds where accepting both is harmless, and here it is not. On a Mac, Ctrl+K is every
 * text field's own "delete to the end of the line", so taking it would break editing in the very
 * fields Settings is made of; off a Mac the ⌘ position is the Windows or Super key, which belongs to
 * the system. The LETTER decides (Dvorak's K is where QWERTY has V); the key's position is read only
 * when the layout types no Latin letter there (a Cyrillic layout's л).
 */
export function isSearchChord(
  e: { key: string; code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean },
  mac: boolean,
): boolean {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (!mod || e.altKey || e.shiftKey) return false
  return /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === 'k' : e.code === 'KeyK'
}

/**
 * Things operators look for in Settings that are not settings (#343: "where are the meters?"). The
 * TX meters are a ⊞ Panels pane on the FT8, Phone and CW screens, so a search for them found
 * nothing and read as "Nexus has no meters". The box says where they are instead. Matched on whole
 * words of the query; SWR and ALC are the same word in every language, and the pane's own name is
 * matched in the operator's language.
 */
function panelHint(query: string): string | null {
  const q = query.trim().toLowerCase()
  if (!q) return null
  const words = new Set(q.split(/\s+/))
  const tx = ['meter', 'meters', 'swr', 'alc', 'compression']
  if (tx.some((w) => words.has(w)) || q === t('phone.panel.txmeters').toLowerCase()) {
    return t('settings.search.panelHint.txMeters')
  }
  // RADEV2 is a mode of the Phone screen and has no setting. Many operators know it as FreeDV.
  if (['radev2', 'rade', 'freedv'].some((w) => words.has(w))) return t('settings.search.panelHint.radev2')
  return null
}

/** "Services was a page of the old Settings. It is now in:" */
const oldWords = ({ kind, name }: OldName): string => {
  if (kind === 'page') return t('settings.search.oldPage', { name })
  if (kind === 'section') return t('settings.search.oldSection', { name })
  return t('settings.search.nowIn', { name })
}

/**
 * Find a setting by name — the answer to "I know Nexus can do this, I cannot find where".
 *
 * This is item B6 of the approved 0.17 settings plan, three batches late. The audit that
 * produced that plan called 230 controls without search "disqualifying"; it is 280-odd now, and
 * what shipped instead was two reorganisations, each of which decayed. Rearranging asks the
 * operator to guess the same shape the author did. Search lets them say what they want.
 *
 * It finds every setting by its own name on its page, in the operator's language (`settingNames.ts`), and it
 * queries the registry's `keywords`, not just headings, and THAT is the point: the words
 * operators type live in hint text, never in the heading they would have to guess. Nothing in
 * "Rig & CAT" or "Audio" contains "COM port" or "sound card". Issue #62 was an operator who
 * could not find a toggle that had already shipped, folded inside a collapsed group — and it
 * was closed with a hint rewrite, leaving the finding problem exactly where it was.
 */
export function SettingsSearch({
  onPick,
  place,
  pages = [],
  absent = [],
}: {
  /** `help` names the help text the pick is about, where it is one: it is opened and brought into view. */
  onPick: (target: string, help?: string) => void
  /** The host's say over where a hit lands, for a control that moves between cards with the form's state. */
  place?: (hit: SettingsHit) => SettingsHit
  /** The pages by the names they are listed under. */
  pages?: readonly PageRow[]
  /** Sections that are not on their page now: nothing in them is offered. */
  absent?: readonly string[]
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  // Ctrl+K / ⌘K from anywhere in Settings — see `isSearchChord`. Bound for exactly as long as the
  // box is on screen, and it cancels only the chord it takes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchChord(e, IS_MAC)) return
      e.preventDefault()
      const input = inputRef.current
      if (!input) return
      input.focus({ preventScroll: true })
      input.scrollIntoView?.({ block: 'nearest' })
      input.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const gone = absent.join()
  const here = (at: string) => !gone.split(',').includes(at.split('--')[0])
  const hits = useMemo(() => (place ? searchSettings(q).map(place) : searchSettings(q)).filter((h) => here(h.section.id)), [q, place, gone])
  // The settings by their own names. A page or section of the name typed comes first ("CW" is a page, and a switch in
  // Features), then a setting of that name, then the other sections, then the settings that have it in their name.
  const names = useMemo(
    () =>
      searchNames(q).filter((n) => here(n.at)).map((n) => {
        const section = sectionById(n.at.split('--')[0])!
        const now = place ? place({ section, matched: n.name, score: 0 }).section : section
        return now === section ? n : { ...n, at: now.id }
      }),
    [q, place, gone],
  )
  const whole = names.filter((n) => n.exact)
  const partly = names.filter((n) => !n.exact)
  // Words inside the help behind the "?", after the settings themselves.
  const helpHits = useMemo(() => searchHelp(q).filter((h) => here(h.entry.at)), [q, gone])
  // What was a page or a section of the old Settings answers first, with a link to each page that holds it now.
  const oldNames = useMemo(() => searchOldNames(q).map((o) => ({ ...o, now: o.now.filter((h) => here(h.section)) })), [q, gone])
  const links = oldNames.flatMap((o) => o.now)
  const called = (h: SettingsHit) => sameName(h.group?.label ?? h.section.label, q)
  const named = hits.filter(called)
  const others = hits.filter((h) => !called(h))
  const wholeFrom = links.length + named.length
  const othersFrom = wholeFrom + whole.length
  const partlyFrom = othersFrom + others.length
  const helpFrom = partlyFrom + partly.length
  const total = helpFrom + helpHits.length
  const hint = useMemo(() => panelHint(q), [q])

  // Clamp the highlight whenever the result set shrinks, so Enter can never fire a stale index.
  useEffect(() => setActive(0), [q])

  // A click anywhere else closes the list. Pointerdown, not click, so choosing a result still
  // lands (the list would otherwise unmount before the click completed).
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const choose = (h: SettingsHit) => {
    // A group's hit lands on its card; a section's on the section.
    onPick(h.group?.id ?? h.section.id)
    setOpen(false)
    setQ('')
  }
  const chooseHeir = (h: Heir) => {
    onPick(h.section)
    setOpen(false)
    setQ('')
  }
  const pageName = (id: Heir['tab']): string => {
    const p = pages.find((x) => x.id === id)
    return p?.labelKey ? t(p.labelKey) : (p?.label ?? tabById(id)?.label ?? id)
  }
  const chooseHelp = (h: HelpHit) => {
    onPick(h.entry.at, h.entry.name)
    setOpen(false)
    setQ('')
  }
  const chooseName = (n: NameHit) => {
    onPick(n.at)
    setOpen(false)
    setQ('')
  }
  const nameRow = (n: NameHit, at: number) => (
    <li key={`name ${n.at} ${n.name}`} role="option" aria-selected={at === active}>
      <button
        type="button"
        className={`settings-search-hit${at === active ? ' active' : ''}`}
        data-name-hit={n.at}
        onPointerDown={(e) => {
          e.preventDefault()
          chooseName(n)
        }}
        onMouseEnter={() => setActive(at)}
      >
        <span className="settings-search-hit-label">{n.name}</span>
        <span className="settings-search-hit-why">
          {t('settings.search.inSection', { section: pageName(sectionById(n.at.split('--')[0])!.tab) })}
        </span>
      </button>
    </li>
  )
  const hitRow = (h: SettingsHit, at: number) => (
    <li key={h.group?.id ?? h.section.id} role="option" aria-selected={at === active}>
      <button
        type="button"
        className={`settings-search-hit${at === active ? ' active' : ''}`}
        // pointerdown fires before the outside-click handler closes the list.
        onPointerDown={(e) => {
          e.preventDefault()
          choose(h)
        }}
        onMouseEnter={() => setActive(at)}
      >
        <span className="settings-search-hit-label">{h.group?.label ?? h.section.label}</span>
        {/* A group's hit says which section its card is in. */}
        {h.group && (
          <span className="settings-search-hit-why">{t('settings.search.inSection', { section: h.section.label })}</span>
        )}
        {/* Why this result is here. A search that cannot explain a hit trains the
            operator to distrust it. */}
        {!h.group && h.matched.toLowerCase() !== h.section.label.toLowerCase() && (
          <span className="settings-search-hit-why">
            {t('settings.search.matched', { term: h.matched })}
          </span>
        )}
      </button>
    </li>
  )
  /** The section a help stands in, where it has no label of its own. */
  const sectionOf = (h: HelpHit) => sectionById(resolveTarget(h.entry.at)?.section ?? '')?.label ?? ''

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      // First Escape closes the list, a second clears the box — so a stray keystroke never
      // discards what was typed.
      if (open) setOpen(false)
      else setQ('')
      return
    }
    if (!total) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      stepTo((active + 1) % total)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      stepTo((active - 1 + total) % total)
    } else if (e.key === 'Enter') {
      e.preventDefault() // never submit the settings form from the search box
      const name = whole[active - wholeFrom] ?? partly[active - partlyFrom]
      const help = helpHits[active - helpFrom]
      if (links[active]) chooseHeir(links[active])
      else if (name) chooseName(name)
      else if (help) chooseHelp(help)
      else choose(named[active - links.length] ?? others[active - othersFrom] ?? hits[0])
    }
  }

  /** The answer the arrow keys go to, in sight: the list is often taller than its box. */
  const stepTo = (i: number) => {
    setActive(i)
    boxRef.current?.querySelectorAll('[role="option"]')[i]?.scrollIntoView?.({ block: 'nearest' })
  }

  const listId = 'settings-search-results'
  return (
    <div className="settings-search" ref={boxRef}>
      <Search size={14} className="settings-search-icon" aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        className={`settings-search-input${q === '' ? ' has-kbd' : ''}`}
        placeholder={t('settings.search.placeholder')}
        aria-label={t('settings.search.label')}
        aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
        role="combobox"
        aria-expanded={open && total > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {/* The chord, a key name rather than prose (`modChord`), while the box is empty. */}
      {q === '' && (
        <kbd className="settings-search-kbd" aria-hidden="true">
          {modChord('K')}
        </kbd>
      )}
      {open && q.trim() !== '' && (
        <ul className="settings-search-results" id={listId} role="listbox">
          {hint && (
            <li className="settings-search-empty settings-search-panelhint" role="presentation">
              {hint}
            </li>
          )}
          {oldNames.map((o, n) => {
            const before = oldNames.slice(0, n).reduce((sum, x) => sum + x.now.length, 0)
            return (
              <li key={`${o.kind} ${o.name}`} className="settings-search-old" role="group" aria-label={oldWords(o)}>
                <span>{oldWords(o)}</span>{' '}
                {o.now.map((h, i) => (
                  <button
                    key={h.tab}
                    type="button"
                    role="option"
                    aria-selected={before + i === active}
                    className={`settings-search-old-page${before + i === active ? ' active' : ''}`}
                    onPointerDown={(e) => {
                      e.preventDefault()
                      chooseHeir(h)
                    }}
                    onMouseEnter={() => setActive(before + i)}
                  >
                    {pageName(h.tab)}
                  </button>
                ))}
              </li>
            )
          })}
          {total === 0 ? (
            hint ? null : (
            // Never a bare empty box: say what was searched, so "no results" reads as an answer
            // rather than as the control being broken.
            <li className="settings-search-empty" role="presentation">
              {t('settings.search.empty', { query: q.trim() })}
            </li>
            )
          ) : (
            [
              ...named.map((h, i) => hitRow(h, links.length + i)),
              ...whole.map((n, i) => nameRow(n, wholeFrom + i)),
              ...others.map((h, i) => hitRow(h, othersFrom + i)),
              ...partly.map((n, i) => nameRow(n, partlyFrom + i)),
            ]
          )}
          {helpHits.map((h, i) => (
            <li key={`help ${h.entry.name}`} role="option" aria-selected={helpFrom + i === active}>
              <button
                type="button"
                className={`settings-search-hit${helpFrom + i === active ? ' active' : ''}`}
                data-help-hit={h.entry.name}
                onPointerDown={(e) => {
                  e.preventDefault()
                  chooseHelp(h)
                }}
                onMouseEnter={() => setActive(helpFrom + i)}
              >
                <span className="settings-search-hit-label">{h.label ?? sectionOf(h)}</span>
                <span className="settings-search-hit-why">{t('settings.search.inHelp', { text: h.snippet })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
