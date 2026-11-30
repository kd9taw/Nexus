// THE PALETTE — the drawer a panel is added from, in edit mode: a search box and every widget the board may hold,
// in groups, each with its name, whether it is a strip or a feed, and one line that says what it is.
//
// WHAT IT GUARANTEES
//   · IT IS INSIDE THE CANVAS BOX. It is a child of the canvas, absolutely placed against its right edge
//     (cockpit-panes.css `.board-palette`), and the canvas is a stacking context under the transmit strip and the
//     dock: open or shut, the drawer cannot reach either, and it adds no box to the frame.
//   · IT LISTS WHAT IT IS GIVEN AND ASKS FOR WHAT IT IS CLICKED. What a board may hold is the owner's to say
//     (features/boards/boardEditMode `palette.entries`); a row asks the owner to add its widget, or to find it where
//     it already stands. Nothing here changes a board.
//   · EVERY ROW IS A BUTTON: ＋ is a click, and Enter on a row adds, as on any button. A widget already on the board
//     says so and its row finds it. The list is one stop in the tab order after the search box: the arrows walk its
//     rows (down from the search box enters it, up from its first row goes back), Home and End jump.
//   · IT BINDS NO KEY OF THE RADIO AND STOPS NO EVENT. Esc closes the drawer AND still halts: the key is read, not
//     prevented or stopped. Space in the search box is a space.
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../../i18n'
import { GUIDE_UNITS } from './boardEdit'
import type { BoardEditApi, PaletteEntry } from './boardEditMode'
import { watchBoardDrag } from './BoardDrag'

/** `unitEm`: one guide unit of the canvas (a 24th of its width) in em, where it is measured: a row then says the least
 *  width its panel is useful at, in the guide's units. */
export function BoardPalette({ palette, unitEm }: { palette: BoardEditApi['palette']; unitEm?: number | null }) {
  const [query, setQuery] = useState('')
  // Whether the press now in hand became a drag: its click then adds nothing (the drop did, or was refused).
  const dragged = useRef<() => boolean>(() => false)
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const shown = palette.entries.filter((e) => q === '' || e.name.toLowerCase().includes(q) || e.describe.toLowerCase().includes(q))
    const out: Array<{ group: string; label: string; entries: PaletteEntry[] }> = []
    for (const e of shown) {
      const last = out[out.length - 1]
      if (last && last.group === e.group) last.entries.push(e)
      else out.push({ group: e.group, label: e.groupLabel, entries: [e] })
    }
    return out
  }, [palette.entries, query])
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Read only: the key goes on to everything else that listens for it.
    if (e.key === 'Escape') return palette.close()
    // The list's own keys: down and up walk the rows (from the search box, down enters the list), Home and End jump.
    // In the search box Home and End are the caret's.
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    const inList = at >= 0
    const to = e.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1) : e.key === 'ArrowUp' && inList ? at - 1 : e.key === 'Home' && inList ? 0 : e.key === 'End' && inList ? rows.length - 1 : null
    if (to == null || rows.length === 0) return
    e.preventDefault()
    // Up from the first row goes back to the search box.
    const next = to < 0 ? e.currentTarget.querySelector<HTMLElement>('input[type="search"]') : rows[to]
    next?.focus({ preventScroll: true })
    next?.scrollIntoView?.({ block: 'nearest' })
  }
  const firstId = groups[0]?.entries[0]?.id
  const minOf = (e: PaletteEntry) => (unitEm && unitEm > 0 ? t('palette.min', { units: Math.min(GUIDE_UNITS, Math.max(1, Math.ceil(e.minWidthEm / unitEm))), of: GUIDE_UNITS }) : null)
  return (
    <aside className="board-palette be-palette" aria-label={t('palette.title')} onKeyDown={onKeyDown}>
      <div className="be-palette-head">
        <span className="be-palette-title">{t('palette.title')}</span>
        <button type="button" className="be-x" aria-label={t('palette.close')} title={t('palette.close')} onClick={palette.close}>
          ✕
        </button>
      </div>
      <input type="search" className="be-palette-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('palette.search')} aria-label={t('palette.search')} />
      <div className="be-palette-list" role="listbox" aria-label={t('palette.title')}>
        {groups.length === 0 && <p className="be-palette-none">{t('palette.none')}</p>}
        {groups.map((g) => (
          <div key={g.group} role="group" aria-label={g.label} data-group={g.group}>
            <div className="be-palette-group" aria-hidden="true">
              {g.label}
            </div>
            {g.entries.map((e) => {
              const role = e.role === 'content' ? t('boardEdit.role.strip') : t('boardEdit.role.feed')
              const min = minOf(e)
              const label = e.on ? t('palette.row.on', { name: e.name, role, describe: e.describe }) : t('palette.row.add', { name: e.name, role, describe: e.describe })
              return (
                <button
                  key={e.id}
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="be-palette-row"
                  data-widget={e.id}
                  data-on={e.on ? '' : undefined}
                  aria-label={min ? `${label} ${min}` : label}
                  tabIndex={e.id === firstId ? 0 : -1}
                  title={e.on ? t('palette.find') : t('palette.add')}
                  // A press that moves carries the widget to a place of the operator's choosing (BoardDrag); one that
                  // does not is the click below.
                  onPointerDown={(ev) => {
                    if (!e.on) dragged.current = watchBoardDrag(ev, { kind: 'new', widget: e.id }, ev.currentTarget.closest<HTMLElement>('.board-frame'))
                  }}
                  onClick={() => {
                    const wasDrag = dragged.current()
                    dragged.current = () => false
                    if (wasDrag) return
                    if (e.on) palette.find(e.id)
                    else palette.add(e.id)
                  }}
                >
                  <span className="be-palette-name">
                    {e.name} <span className="be-role">{role}</span>
                  </span>
                  <span className="be-palette-mark" aria-hidden="true">
                    {e.on ? `✓ ${t('palette.on')}` : '＋'}
                  </span>
                  <span className="be-palette-line">
                    {e.describe}
                    {min ? <span className="be-palette-min"> · {min}</span> : null}
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </aside>
  )
}
