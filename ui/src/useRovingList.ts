// Roving-tabindex keyboard navigation for a list/grid of rows (WAI-ARIA APG
// pattern) — the keyboard path for the decode/roster/needed lists a blind
// operator must reach. ARIA alone adds no behavior; this hook wires it.
//
// The list is ONE Tab stop; ArrowUp/Down (and Home/End) move focus between
// rows without leaving the list; Enter/Space activate the focused row. A row is
// the tab stop when its index === active (all others tabIndex=-1). Focus is
// moved imperatively to the row's DOM node when the user arrows, so the
// screen reader announces each row as it lands.
//
// THE ROW IS THE ELEMENT, NEVER THE INDEX. These lists change under the
// operator (a decode lands, a need clears, a sort moves) while DOM focus stays
// on the row ELEMENT, so a remembered index soon names a different station —
// and in the FT lists Shift+Enter TRANSMITS to it. So every key asks which row
// the keyboard is really on (`rowOf`), and after every render the tab stop
// follows its element to wherever the list has moved it. Hosts must key their
// rows by what the row IS, so a row keeps its element as it moves.
//
// WHEN THE FOCUSED ROW LEAVES, no row has the keyboard: Enter/Space do nothing
// rather than act on a neighbour. Focus goes to the list itself (it would
// otherwise fall to <body>, where no arrow reaches the list), and the place is
// kept: ArrowDown takes the row now standing there, ArrowUp the one before it.
//
// A HELD KEY ACTS ONCE: the repeats a keyboard sends while Enter or Space is down work nothing. And ON
// PHONE, SPACE IS PTT (`useSpaceIsPtt`): there only Enter works a row, with PTT's Lock ticked too.
//
// A LIST THAT DRAWS ONLY SOME OF ITS ROWS (components/useRowWindow) passes `windowed`. The row holding the
// tab stop and the place the tab stop falls back to are then always drawn (`pinned`), so scrolling never takes
// the row the keyboard is on out of the page; and a move to a row not drawn draws it first, then focuses it.
//
// Mouse and keyboard stay in sync: clicking a row can set `active` from outside
// via `setActive`.

import { useCallback, useLayoutEffect, useReducer, useRef, useState } from 'react'

let spaceIsPtt = 0

/** While the calling screen is mounted, Space is its talk key and works no list row in this window. */
export function useSpaceIsPtt(): void {
  useLayoutEffect(() => {
    spaceIsPtt++
    return () => {
      spaceIsPtt--
    }
  }, [])
}

/**
 * For a list that draws no rows while its screen is hidden (features/selfFed/feeds). `shown`: it draws them now.
 * `keyOf` names row `i` by what it IS, as its React key does. Hidden, the list is left alone: back on screen the
 * tab stop is on the same row, wherever the list has it now, or at the place it had if that row has left.
 */
export interface KeptRows {
  shown: boolean
  keyOf: (i: number) => string
  windowed?: WindowedRows
}

/** What a list that, on screen, draws only some of its rows (components/useRowWindow) tells the keyboard besides. */
export interface WindowedRows {
  /** Where the row of that key is now; undefined when it is listed no more. */
  indexOf: (key: string) => number | undefined
  /** Bring row `i` into view. */
  reveal: (i: number) => void
}

export interface RovingList {
  /** Index that currently holds the tab stop (-1 = none focused yet). */
  active: number
  /** Props for the container element (role + keydown). */
  containerProps: {
    onKeyDown: (e: React.KeyboardEvent) => void
  }
  /** Props for row `i` — tabIndex, ref registration, and pointer sync. */
  rowProps: (i: number) => {
    tabIndex: number
    ref: (el: HTMLElement | null) => void
    onFocus: () => void
    onClick: () => void
  }
  setActive: (i: number) => void
  /** The rows a `windowed` list must draw wherever it is scrolled to. */
  pinned: number[]
}

/**
 * @param count   number of rows currently rendered
 * @param onActivate called on Enter/Space (Enter alone on Phone) with the row index + whether Shift/Alt were held
 * @param kept    only for a list that draws no rows while its screen is hidden, or on screen only some of them
 */
export function useRovingList(
  count: number,
  onActivate: (index: number, mods: { shift: boolean; alt: boolean }) => void,
  kept?: KeptRows,
): RovingList {
  const [index, setIndex] = useState(-1)
  const rows = useRef<(HTMLElement | null)[]>([])
  // The row holding the tab stop. Null with `index` >= 0: that row has left, and
  // `index` is the place it left.
  const activeEl = useRef<HTMLElement | null>(null)
  // The list whose focused row is being taken out of it, for the render that does so.
  const orphaned = useRef<HTMLElement | null>(null)

  // What the row holding the tab stop is, for `kept`: its element goes with the rows.
  const keptRef = useRef(kept)
  keptRef.current = kept
  const heldKey = useRef<string | null>(null)
  const away = useRef(false)
  // Windowed lists: the keyboard is to land on the held row once it is drawn.
  const landing = useRef(false)
  const [, redraw] = useReducer((n: number) => n + 1, 0)

  const setActive = useCallback((i: number) => {
    activeEl.current = rows.current[i] ?? null
    const k = keptRef.current
    heldKey.current = activeEl.current || k?.windowed ? (k?.keyOf(i) ?? null) : null
    landing.current = false
    setIndex(i)
  }, [])

  // After every render: the tab stop follows its row (see the header).
  useLayoutEffect(() => {
    const list = orphaned.current
    orphaned.current = null
    const k = keptRef.current
    if (k && !k.shown) {
      away.current = true
      return
    }
    if (away.current || (k?.windowed && !activeEl.current && heldKey.current !== null)) {
      // Back on screen; or the row asked for was not drawn then. It is now, or it has left meanwhile.
      away.current = false
      let at = -1
      if (k?.windowed && heldKey.current !== null) at = k.windowed.indexOf(heldKey.current) ?? -1
      else for (let i = 0; heldKey.current != null && at < 0 && i < count; i++) if (k?.keyOf(i) === heldKey.current) at = i
      activeEl.current = rows.current[at] ?? null
      if (activeEl.current && landing.current) {
        activeEl.current.focus({ preventScroll: true })
        k?.windowed?.reveal(at)
      }
      landing.current = false
    }
    if (count === 0) {
      activeEl.current = null
      if (index !== -1) setIndex(-1)
    } else if (activeEl.current) {
      const at = rows.current.indexOf(activeEl.current)
      if (at >= 0) {
        if (at !== index) setIndex(at)
        return
      }
      activeEl.current = null
    }
    heldKey.current = null
    if (!list?.isConnected) return
    const had = document.activeElement
    if (had && had !== document.body) return
    if (!list.hasAttribute('tabindex')) list.tabIndex = -1
    list.focus({ preventScroll: true })
  })

  const move = useCallback(
    (to: number) => {
      const n = Math.max(0, Math.min(count - 1, to))
      setActive(n)
      const el = rows.current[n]
      if (!el && keptRef.current?.windowed) {
        landing.current = true
        redraw()
        return
      }
      // preventScroll: a bare focus() makes the browser reveal the row by
      // walking the WHOLE ancestor chain — panning overflow:hidden cockpit
      // boxes that have no scrollbar and no wheel path back, so the cockpit
      // stayed offset until a view switch remounted it. Focus silently, then
      // reveal with block:'nearest'. NB scrollIntoView still visits EVERY
      // scrollable ancestor (CSSOM View has no "stop at the first scroller");
      // 'nearest' only minimizes each box's movement, so an ancestor already
      // showing the row moves 0 — in practice only the row's own scroller
      // scrolls. An ancestor that partially clips that scroller can still be
      // panned: the residual edge of the old bug, not covered here. (jsdom has
      // no scrollIntoView, hence the optional call.)
      el?.focus({ preventScroll: true })
      el?.scrollIntoView?.({ block: 'nearest' })
    },
    [count, setActive],
  )

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (count === 0) return
      // The row the keyboard is on; -1 on the list itself or a header control.
      const at = rows.current.findIndex((el) => el?.contains(e.target as Node))
      const left = at < 0 && index >= 0 && !activeEl.current
      const cur = at >= 0 ? at : Math.max(0, index)
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault()
          move(left ? cur : cur + 1)
          break
        case 'ArrowUp':
          e.preventDefault()
          move(cur - 1)
          break
        case 'Home':
          e.preventDefault()
          move(0)
          break
        case 'End':
          e.preventDefault()
          move(count - 1)
          break
        case 'Enter':
        case ' ':
          if (at >= 0) {
            e.preventDefault()
            if (e.repeat || (e.key === ' ' && spaceIsPtt > 0)) break
            onActivate(at, { shift: e.shiftKey, alt: e.altKey })
          }
          break
      }
    },
    [index, count, move, onActivate],
  )

  // A row that left from the end leaves a place past it: the last row stands in.
  const active = Math.min(index, count - 1)

  const rowProps = useCallback(
    (i: number) => ({
      // Exactly one row is tabbable (the active one, or the first when none is
      // yet chosen) so Tab reaches the list in a single stop.
      tabIndex: i === (active < 0 ? 0 : active) ? 0 : -1,
      ref: (el: HTMLElement | null) => {
        // React lets go of a row's ref before it takes the row out of the page, so
        // the keyboard is still on it here (and it gets it back if it only moved).
        const was = rows.current[i]
        if (!el && was && was === activeEl.current && was.contains(document.activeElement))
          orphaned.current = was.closest<HTMLElement>('[role="grid"]') ?? was.parentElement
        rows.current[i] = el
      },
      onFocus: () => setActive(i),
      onClick: () => setActive(i),
    }),
    [active, setActive],
  )

  const heldAt = kept?.windowed && heldKey.current !== null ? kept.windowed.indexOf(heldKey.current) : undefined
  const pinned = heldAt === undefined ? [Math.max(0, active)] : [Math.max(0, active), heldAt]

  return { active, containerProps: { onKeyDown }, rowProps, setActive, pinned }
}
