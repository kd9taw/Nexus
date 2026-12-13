// ---------------------------------------------------------------------------
// ⭐ THE CONTEST PICK LIST — a search box over the contests to choose from, in the groups and order
// features/contestPick gives: running now or this week, later, the operator's own. The contest setup's
// pick step is this list; any other surface that offers the same choice draws this component too, so
// the two cannot list different contests or order them differently.
//
// It picks and nothing else: a press or Enter calls `onPick` with the contest's id. What a pick MEANS
// (a draft answer, a form's unsaved field) is the host's, and so is everything about the operator's
// own contests beyond choosing one — the host hangs its Edit / Export / Delete on each row
// (`rowActions`) and its Build / Import tools under the group (`yoursExtra`).
//
// THE MARKUP IS A CONTRACT. Each group is a `role="radiogroup"` named by its heading, each row a
// `<button role="radio" aria-checked>` carrying `.contest-setup-pick`, its name and its dates. The
// setup's tests and the browser probe read exactly that.
//
// THE KEYBOARD. ArrowDown from the search box goes to the first row; arrows, Home and End move among
// the rows and ArrowUp from the first goes back to the box. A letter typed on a row goes to the box.
// Enter in the box takes the first match — only once something is typed, so a stray Enter never
// changes the pick. Rows are ordinary Tab stops unless the host asks for `roving` (a floating list,
// where Tab should leave it).
//
// Contest names are the sponsors' own, or the operator's: never translated.
// ---------------------------------------------------------------------------
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '../i18n'
import type { ContestWindow, CustomContest } from '../api'
import { useContestEntries } from '../features/contestTable'
import { groupContests, type ContestPickRow } from '../features/contestPick'
import { useCustomContests } from '../features/customContests'
import { contestStamp } from './ContestSoon'

/** A contest's dates as its row says them: "Running now, until …" or its start and end. */
export function contestWhen(w: ContestWindow, now: number): string {
  return w.startUnix <= now
    ? t('contestSetup.pick.running', { end: contestStamp(w.endUnix) })
    : t('contestSetup.pick.window', { start: contestStamp(w.startUnix), end: contestStamp(w.endUnix) })
}

export function ContestPickList({
  value,
  onPick,
  windows,
  exclude,
  roving = false,
  rowActions,
  yoursExtra,
  empty,
}: {
  /** The picked contest's id. */
  value: string
  onPick: (id: string) => void
  /** Each contest's running-or-next window; null or empty while not known (no dates are drawn). */
  windows: readonly ContestWindow[] | null
  /** Contests left out, by id. */
  exclude?: readonly string[]
  /** Rows leave the Tab order (arrows still reach them). */
  roving?: boolean
  /** Drawn beside each of the operator's own contests, outside its row. */
  rowActions?: (own: CustomContest) => ReactNode
  /** Drawn under the operator's own contests. Given, it keeps that group drawn with no contest in it. */
  yoursExtra?: ReactNode
  /** Added to the line a search with no match shows. */
  empty?: ReactNode
}) {
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const mine = useCustomContests()
  const offered = useContestEntries()
  const now = Date.now() / 1000
  const groups = groupContests(offered, mine, windows, now, query, exclude)
  const listed = groups.flatMap((g) => g.rows)
  // A row this build is too old for is never the one Enter takes.
  const first = listed.find((r) => !r.needsBuild)
  const typed = query.trim()
  // Roving: the rows are ONE Tab stop, the row last focused, else the picked one, else the first.
  const [focused, setFocused] = useState<string | null>(null)
  const stop = [focused, value].find((id) => id && listed.some((r) => r.id === id)) ?? first?.id

  const rowEls = () => [...(root.current?.querySelectorAll<HTMLButtonElement>('button[role="radio"]') ?? [])]
  const go = (el: HTMLElement | null | undefined) => {
    if (!el) return
    el.focus({ preventScroll: true })
    el.scrollIntoView?.({ block: 'nearest' })
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (target === search.current) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        go(rowEls()[0])
      } else if (e.key === 'Enter' && typed && first) {
        e.preventDefault()
        onPick(first.id)
      }
      return
    }
    if (target.getAttribute('role') !== 'radio') return
    const rows = rowEls()
    const at = rows.indexOf(target as HTMLButtonElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      go(rows[at + 1])
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      go(at > 0 ? rows[at - 1] : search.current)
    } else if (e.key === 'Home') {
      e.preventDefault()
      go(rows[0])
    } else if (e.key === 'End') {
      e.preventDefault()
      go(rows[rows.length - 1])
    } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // A letter on a row is for the search: put it there, with the caret.
      e.preventDefault()
      setQuery((q) => q + e.key)
      go(search.current)
    }
  }

  const row = (r: ContestPickRow) => {
    const on = r.id === value
    // ⭐ A contest the rules file says needs a newer Nexus is shown, greyed, with the version — and
    // cannot be picked: the station would refuse to start it. Still a row the arrows reach, so a
    // screen reader hears why.
    const tooNew = !!r.needsBuild
    return (
      <button
        key={r.id}
        type="button"
        role="radio"
        aria-checked={on}
        aria-disabled={tooNew || undefined}
        tabIndex={roving ? (r.id === stop ? 0 : -1) : undefined}
        onFocus={roving ? () => setFocused(r.id) : undefined}
        className={`contest-setup-pick${on ? ' sel' : ''}${tooNew ? ' needs-build' : ''}`}
        onClick={() => {
          if (!tooNew) onPick(r.id)
        }}
      >
        <span className="contest-setup-pick-name">{r.name}</span>
        {tooNew ? (
          <span className="contest-setup-pick-when">{t('contestPick.needsBuild', { version: r.needsBuild ?? '' })}</span>
        ) : (
          r.window && <span className="contest-setup-pick-when">{contestWhen(r.window, now)}</span>
        )}
      </button>
    )
  }

  return (
    <div ref={root} className="contest-pick-list" onKeyDown={onKeyDown}>
      <input
        ref={search}
        type="text"
        className="contest-pick-search"
        aria-label={t('contestPick.search.label')}
        placeholder={t('contestPick.search.placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      {/* The rows' own box: a host that floats the list scrolls this and keeps the search box in place.
          Never a Tab stop of its own (Chrome makes a scroller one when no child of it is). */}
      <div className="contest-pick-rows" tabIndex={-1}>
      {typed && !first && (
        <div className="contest-pick-none" role="status">
          <p>{t('contestPick.noMatch', { query: typed })}</p>
          <p className="wizard-field-hint">{t('contestPick.noMatch.hint')}</p>
          {empty}
        </div>
      )}
      {groups.map((g) =>
        g.key === 'yours' ? (
          (g.rows.length > 0 || yoursExtra != null) && (
            <div key={g.key} className="contest-setup-group" role="radiogroup" aria-label={g.label} data-custom-contests>
              <h3 className="wizard-modes-title">{g.label}</h3>
              {g.rows.map((r) =>
                rowActions && r.own ? (
                  <div key={r.id} className="cc-pick-row">
                    {row(r)}
                    {rowActions(r.own)}
                  </div>
                ) : (
                  row(r)
                ),
              )}
              {yoursExtra}
            </div>
          )
        ) : (
          g.rows.length > 0 && (
            <div key={g.key} className="contest-setup-group" role="radiogroup" aria-label={g.label}>
              <h3 className="wizard-modes-title">{g.label}</h3>
              {g.rows.map(row)}
            </div>
          )
        ),
      )}
      </div>
    </div>
  )
}
