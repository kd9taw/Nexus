// WHAT THE OPERATOR CHANGED, on the screen: a violet dot at each setting that is not as Nexus starts out, "n changed" on a
// fold or a service's line, and the page "What I changed", which puts them back one at a time.
//
// ⛔ The page claims only the difference, never who made it: some are Nexus's own choices for this computer. A value that
// guards or starts a transmission has no "Put back" there, only the way to its page (settingPlaces.ts). No password or
// key is among the settings, and the one that is has no place in the list (`yours`).
//
// The dot is put on the page as drawn, by a setting's place and name: a setting is drawn in one of dozens of ways, and
// none of them has to know.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react'
import { t } from '../i18n'
import type { Settings } from '../types'
import { changedKeys, DEFAULTS, linesOf, sameValue, startingValues, wordsFor, type Line } from '../settings/whatChanged'
import { waits } from '../settings/howSaves'
import { pageName, type PageRow } from './SettingsPageList'

const Changed = createContext<readonly Line[]>([])

/** Every changed setting, for the marks below it; the dots themselves go on what `page` holds. */
export function SettingsChangedMarks({ saved, page, children }: { saved: Settings | null; page: RefObject<HTMLElement | null>; children: ReactNode }) {
  const lines = useMemo(() => (saved ? linesOf(changedKeys(saved)) : []), [saved])
  useEffect(() => {
    const root = page.current
    if (!root) return
    const mark = () => markLines(root, lines)
    mark()
    const seen = new MutationObserver(mark)
    seen.observe(root, { childList: true, subtree: true, characterData: true })
    return () => seen.disconnect()
  }, [lines, page])
  return <Changed.Provider value={lines}>{children}</Changed.Provider>
}

const LABELS = '.settings-label, .settings-toggle > span, .settings-check > span, .settings-featgroup-title, legend'

/** The words of a label without the live figure some carry. */
function plain(el: Element): string {
  const copy = el.cloneNode(true) as Element
  copy.querySelectorAll('.settings-value, .settings-help-btn, .settings-changed-n').forEach((x) => x.remove())
  return copy.textContent?.replace(/\s+/g, ' ').trim() ?? ''
}

export function markLines(root: Element, lines: readonly Line[]): Line[] {
  const now = new Map<Element, Element | null>()
  const found: Line[] = []
  for (const line of lines) {
    const at = root.querySelector(`[id="settings-${line.at}"]`) ?? root.querySelector(`[id="settings-${line.at.split('--')[0]}"]`)
    const label = at && [...at.querySelectorAll(LABELS)].find((l) => plain(l) === line.name)
    if (!label) continue
    found.push(line)
    now.set(label, label.closest('.settings-field, label')?.querySelector('input, select, textarea, [role="switch"]') ?? null)
  }
  const says = t('settings.changed.mark')
  root.querySelectorAll('[data-changed]').forEach((el) => {
    if (now.has(el)) return
    el.removeAttribute('data-changed')
    el.closest('.settings-field, label')?.querySelector(`[aria-description]`)?.removeAttribute('aria-description')
  })
  now.forEach((control, label) => {
    if (!label.hasAttribute('data-changed')) label.setAttribute('data-changed', '')
    if (control && control.getAttribute('aria-description') !== says) control.setAttribute('aria-description', says)
  })
  return found
}

/** "2 changed", on what holds them: a fold (its registry id) or a service's line. Nothing while there are none. */
export function ChangedCount({ at }: { at?: string }) {
  const lines = useContext(Changed)
  const n = at ? lines.filter((l) => l.at === at).length : 0
  return n > 0 ? <span className="settings-changed-n">{t('settings.changed.count', { count: n })}</span> : null
}

/** The row at the foot of the list of pages. */
export function ChangedRow({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const n = useContext(Changed).length
  return (
    <button type="button" className={`settings-tab settings-changed-row${open ? ' active' : ''}`} aria-current={open ? 'page' : undefined} onClick={onOpen}>
      <span className="settings-changed-dot" aria-hidden="true" />
      <span className="settings-tab-name">{t('settings.changed.row', { count: n })}</span>
    </button>
  )
}

export function ChangedPage({ form, saved, replaced, pages, locked, whose, onPutBack, onGo }: {
  form: Settings
  /** What the station has: the page speaks of that, and of the form only where a change waits for its Apply. */
  saved: Settings
  /** What the last save replaced at the station, which another window may have set since this page read it. */
  replaced: Partial<Settings> | null
  pages: readonly PageRow[]
  /** Set at the station only, while this is another computer. */
  locked: (key: keyof Settings) => boolean
  /** With two radios, the name of the one a setting of its own belongs to. */
  whose: (key: keyof Settings) => ReactNode
  onPutBack: (values: Partial<Settings>) => void
  onGo: (at: string) => void
}) {
  const lines = useContext(Changed)
  // What was put back here stays, saying what it was, until the page is left.
  const [back, setBack] = useState<ReadonlyMap<string, { line: Line; from: Record<string, unknown> }>>(new Map())
  const now = saved as unknown as Record<string, unknown>
  const typed = form as unknown as Record<string, unknown>
  useEffect(() => {
    if (!replaced) return
    setBack((b) => new Map([...b].map(([id, x]) => [id, x.line.keys.some((k) => k in replaced) ? { ...x, from: { ...x.from, ...replaced } } : x])))
  }, [replaced])
  const all = [...lines, ...[...back.values()].map((b) => b.line).filter((b) => !lines.some((l) => l.id === b.id))]
  return (
    <section className="settings-changed" aria-labelledby="settings-changed-title">
      <h3 id="settings-changed-title">{t('settings.changed.title')}</h3>
      <p className="settings-hint">{t('settings.changed.lead')}</p>
      {all.length === 0 && <p>{t('settings.changed.nothing')}</p>}
      {pages.map((p) => {
        const here = all.filter((l) => l.tab === p.id)
        if (here.length === 0) return null
        return (
          <section key={p.id} aria-label={pageName(p)}>
            <h4>{pageName(p)}</h4>
            <ul>
              {here.map((line) => {
                const was = back.get(line.id)
                const waiting = line.keys.some((k) => waits(k) && !sameValue(typed[k], now[k]))
                const putBack = was !== undefined && !waiting && wordsFor(line, now) === wordsFor(line, DEFAULTS)
                const old = was && wordsFor(line, was.from)
                const first = wordsFor(line, DEFAULTS)
                const yours = wordsFor(line, now)
                return (
                  <li key={line.id} className="settings-field settings-changed-line">
                    <span className="settings-label">{line.called}</span>
                    <span className="settings-changed-values">
                      {was && putBack
                        ? !old ? t('settings.changed.back') : t('settings.changed.backWas', { was: old })
                        : first === null || yours === null
                          ? t('settings.changed.own')
                          : t('settings.changed.values', { first, yours })}
                      {waiting && ` · ${t('settings.saving.notApplied')} ${wordsFor(line, typed) ?? ''}`}
                      {whose(line.keys[0])}
                    </span>
                    {line.putBack && !line.keys.some(locked) ? (
                      // Put back, it stays, hidden: the bar names what was saved by the control that changed it.
                      <button
                        type="button"
                        hidden={putBack || waiting}
                        className="settings-linkbtn"
                        data-saves="plain"
                        aria-label={t('settings.changed.putBack.aria', { name: line.called })}
                        onClick={() => {
                          setBack((b) => new Map(b).set(line.id, { line, from: now }))
                          onPutBack(startingValues(line.keys))
                        }}
                      >
                        {t('settings.changed.putBack')}
                      </button>
                    ) : (
                      <button type="button" className="settings-linkbtn" aria-label={t('settings.changed.go.aria', { name: line.called })} onClick={() => onGo(line.at)}>
                        {t('settings.changed.go')}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </section>
  )
}
