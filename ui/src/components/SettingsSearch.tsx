import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { t } from '../i18n'
import { IS_MAC, modChord } from '../platform'
import { resolveTarget, sectionById, searchSettings, type SettingsHit } from '../settings/registry'
import { searchHelp, type HelpHit } from '../settings/helpSearch'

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
  return null
}

/**
 * Find a setting by name — the answer to "I know Nexus can do this, I cannot find where".
 *
 * This is item B6 of the approved 0.17 settings plan, three batches late. The audit that
 * produced that plan called 230 controls without search "disqualifying"; it is 280-odd now, and
 * what shipped instead was two reorganisations, each of which decayed. Rearranging asks the
 * operator to guess the same shape the author did. Search lets them say what they want.
 *
 * It queries the registry's `keywords`, not just headings, and THAT is the point: the words
 * operators type live in hint text, never in the heading they would have to guess. Nothing in
 * "Rig & CAT" or "Audio" contains "COM port" or "sound card". Issue #62 was an operator who
 * could not find a toggle that had already shipped, folded inside a collapsed group — and it
 * was closed with a hint rewrite, leaving the finding problem exactly where it was.
 */
export function SettingsSearch({
  onPick,
  place,
}: {
  /** `help` names the help text the pick is about, where it is one: it is opened and brought into view. */
  onPick: (target: string, help?: string) => void
  /** The host's say over where a hit lands, for a control that moves between cards with the form's state. */
  place?: (hit: SettingsHit) => SettingsHit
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

  const hits = useMemo(() => (place ? searchSettings(q).map(place) : searchSettings(q)), [q, place])
  // Words inside the help behind the "?", after the settings themselves.
  const helpHits = useMemo(() => searchHelp(q), [q])
  const total = hits.length + helpHits.length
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
  const chooseHelp = (h: HelpHit) => {
    onPick(h.entry.at, h.entry.name)
    setOpen(false)
    setQ('')
  }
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
      setActive((i) => (i + 1) % total)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      setActive((i) => (i - 1 + total) % total)
    } else if (e.key === 'Enter') {
      e.preventDefault() // never submit the settings form from the search box
      const help = helpHits[active - hits.length]
      if (help) chooseHelp(help)
      else choose(hits[active] ?? hits[0])
    }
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
          {total === 0 ? (
            hint ? null : (
            // Never a bare empty box: say what was searched, so "no results" reads as an answer
            // rather than as the control being broken.
            <li className="settings-search-empty" role="presentation">
              {t('settings.search.empty', { query: q.trim() })}
            </li>
            )
          ) : (
            hits.map((h, i) => (
              <li key={h.group?.id ?? h.section.id} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  className={`settings-search-hit${i === active ? ' active' : ''}`}
                  // pointerdown fires before the outside-click handler closes the list.
                  onPointerDown={(e) => {
                    e.preventDefault()
                    choose(h)
                  }}
                  onMouseEnter={() => setActive(i)}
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
            ))
          )}
          {helpHits.map((h, i) => (
            <li key={`help ${h.entry.name}`} role="option" aria-selected={hits.length + i === active}>
              <button
                type="button"
                className={`settings-search-hit${hits.length + i === active ? ' active' : ''}`}
                data-help-hit={h.entry.name}
                onPointerDown={(e) => {
                  e.preventDefault()
                  chooseHelp(h)
                }}
                onMouseEnter={() => setActive(hits.length + i)}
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
