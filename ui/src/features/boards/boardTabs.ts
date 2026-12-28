// WHICH TAB A TABBED CELL SHOWS — the window's, never the board's. A tabbed cell (features/boards/
// boardGrid `BoardCell.tabs`) shows one widget of its stack at a time; which one is UI state, like
// the Awards view's tab: it is kept per window (features/windowScope, one key holding every board's
// cells), so a pop-out keeps its own from its first change, and the board record is never written.
//
// WHAT IT GUARANTEES
//   · A read always answers with a key of the cell's own stack: the stored one while the cell still
//     holds it, else the stack's first. A stale or junk record is no record.
//   · A cell is named by its board's id and its first widget's key (`cellKey`, the same name the
//     canvas keys its box by), so a cell that keeps its first widget keeps its tab across a tier switch.
import { useCallback, useState } from 'react'
import { surfaceGet, surfaceSet } from '../windowScope'

const TABS_KEY = 'nexus.boards.tabs'

function readAll(): Record<string, string> {
  try {
    const raw = JSON.parse(surfaceGet(TABS_KEY) ?? '{}') as unknown
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') out[k] = v
    return out
  } catch {
    return {}
  }
}

/** The tab to press to bring `el` to the front: its own, where it stands in a tab that is not the one shown; null where
 *  it is on show already, or in no tab. For a click of the operator's that opens something in `el`, and only for that:
 *  a tab never turns by itself. */
export function tabInBack(el: Element | null): HTMLElement | null {
  const tab = el?.closest('[role="tabpanel"][hidden]')?.getAttribute('aria-labelledby')
  return tab ? document.getElementById(tab) : null
}

const slot = (board: string, cell: string) => `${board}|${cell}`

/** The key a cell shows: the stored one while the stack still holds it, else the first. */
export function shownTab(board: string, cell: string, keys: readonly string[]): string {
  const stored = readAll()[slot(board, cell)]
  return stored !== undefined && keys.includes(stored) ? stored : keys[0]
}

/** Remember the tab a cell shows, in this window. */
export function rememberTab(board: string, cell: string, key: string): void {
  const all = readAll()
  all[slot(board, cell)] = key
  surfaceSet(TABS_KEY, JSON.stringify(all))
}

/** The tab a cell shows, and the setter that shows another and remembers it. */
export function useShownTab(board: string, cell: string, keys: readonly string[]): [string, (key: string) => void] {
  const [picked, setPicked] = useState(() => shownTab(board, cell, keys))
  const show = useCallback(
    (key: string) => {
      setPicked(key)
      rememberTab(board, cell, key)
    },
    [board, cell],
  )
  return [keys.includes(picked) ? picked : keys[0], show]
}
