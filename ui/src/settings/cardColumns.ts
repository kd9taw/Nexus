// THE COLUMNS OF A SETTINGS PAGE: which card stands at the head of each.
//
// A card is never split over two columns: Linux's engine tears one through a line of text or a switch, because it
// keeps none of the rules that hold a field whole inside a grid. styles.css asks for that (`break-inside: avoid`), and
// this gives the columns what they need to keep it:
//   - the cards that open a column are chosen here (`data-column-start`, a forced break), in page order, so that the
//     tallest column is as short as it can be;
//   - each row of columns (a section across the whole page ends one and starts the next) is held as tall as its tallest
//     column (`data-column-row`). Left to itself Linux's engine makes it as tall as the tallest card and forgets the
//     heading over it, and the card's foot went to the next column.
// Once the operator has touched the page the heads of its columns stay (`keep`): a help text or a choice makes its own
// column longer and nothing changes column, so what was pressed stays under the pointer.
import { useEffect, useLayoutEffect, useRef } from 'react'

/** Where the columns start: the indexes of the cards that open one, the first left out, for at most `n` columns
 *  of cards of these heights kept in order, the tallest column as short as it can be. */
export function columnStarts(heights: number[], n: number): number[] {
  const starts = (limit: number) => {
    const at: number[] = []
    let sum = 0
    heights.forEach((h, i) => {
      if (sum > 0 && sum + h > limit) {
        at.push(i)
        sum = 0
      }
      sum += h
    })
    return at
  }
  let short = Math.max(0, ...heights)
  let enough = heights.reduce((a, b) => a + b, 0)
  while (enough - short > 0.5) {
    const limit = (short + enough) / 2
    if (starts(limit).length < n) enough = limit
    else short = limit
  }
  return starts(enough)
}

/** A card, or a heading with the card under it: `head` is the element a column can start at. */
interface Piece {
  head: HTMLElement
  height: number
}

const tall = (el: HTMLElement) => el.offsetHeight + (parseFloat(getComputedStyle(el).marginBottom) || 0)

/** The page's cards in order, one list per row of columns. `card` is told of each card found. */
function rowsOf(box: HTMLElement, card: (el: HTMLElement) => void): Piece[][] {
  const rows: Piece[][] = [[]]
  for (const section of box.querySelectorAll<HTMLElement>(':scope > .settings-slot > *')) {
    if (getComputedStyle(section).columnSpan === 'all') {
      rows.push([])
      continue
    }
    const row = rows[rows.length - 1]
    // A section drawn as its groups' cards: its heading goes with the first of them.
    const inside = section.matches('[data-cards]')
      ? section.querySelectorAll<HTMLElement>(':scope > *:not(.settings-subsections), :scope > .settings-subsections > *')
      : [section]
    let heading = 0
    let head: HTMLElement | null = section
    for (const el of inside) {
      if (!el.offsetHeight) continue
      if (el.tagName === 'LEGEND') {
        heading = tall(el)
        continue
      }
      card(el)
      row.push({ head: head ?? el, height: heading + tall(el) })
      heading = 0
      head = null
    }
    // Folded to its heading.
    if (heading) row.push({ head: section, height: heading })
  }
  return rows.filter((row) => row.length > 0)
}

/** How many columns `box` has: its sheet's `columns`, a least width and a most number. From its true width: `clientWidth`
 *  is rounded, and up to half a pixel short of one more column that counted a column the engine does not make, and the
 *  cards sent to it stood off the page. */
function columnsOf(box: HTMLElement): number {
  const s = getComputedStyle(box)
  const most = parseInt(s.columnCount) || 1
  const width = parseFloat(s.columnWidth)
  const gap = parseFloat(s.columnGap) || 0
  return width ? Math.max(1, Math.min(most, Math.floor((parseFloat(s.width) + gap) / (width + gap)))) : most
}

/** Settles the `n` columns of `box` (`.settings-cards`) and answers the cards that open one. `opened`, those that did: they
 *  stay if `keep`, unless one of them can open none any more (it has gone, or left sight). */
function settleColumns(box: HTMLElement, n: number, keep: boolean, opened: HTMLElement[], card: (el: HTMLElement) => void): HTMLElement[] {
  const rows = rowsOf(box, card)
  const heads = new Set(rows.flatMap((row) => row.map((p) => p.head)))
  if (opened.some((el) => !heads.has(el))) keep = false
  const opens: HTMLElement[] = []
  const held = new Set<Element>()
  for (const row of rows) {
    const starts = keep
      ? row.flatMap((p, i) => (i > 0 && opened.includes(p.head) ? [i] : []))
      : columnStarts(row.map((p) => p.height), n)
    for (const i of starts) {
      row[i].head.setAttribute('data-column-start', '')
      opens.push(row[i].head)
    }
    if (n === 1) continue
    // A pixel a card for the rounding of each height.
    const columns = [0, ...starts].map((from, i) => row.slice(from, starts[i]).reduce((sum, p) => sum + p.height + 1, 0))
    const slot = row[0].head.closest<HTMLElement>('.settings-slot')!
    held.add(slot)
    slot.setAttribute('data-column-row', '')
    slot.style.setProperty('--settings-row-h', `${Math.ceil(Math.max(...columns))}px`)
  }
  for (const el of opened) if (!opens.includes(el)) el.removeAttribute('data-column-start')
  for (const slot of box.querySelectorAll<HTMLElement>('.settings-slot[data-column-row]')) {
    if (held.has(slot)) continue
    slot.removeAttribute('data-column-row')
    slot.style.removeProperty('--settings-row-h')
  }
  return opens
}

/** Settles the columns of the open page's cards: afresh when `page` (the page, and what redraws all of it) or the
 *  number of columns changes, and while nobody has touched the page, whose lists and answers still arrive; after that only
 *  their heights. `drawn`: anything that may add a card or take one away. */
export function useSettledColumns(box: HTMLElement | null, page: string, drawn: unknown): void {
  const touched = useRef(false)
  const settle = useRef(() => {})
  useLayoutEffect(() => {
    if (!box || typeof ResizeObserver === 'undefined') return
    let columns = 0
    let opened: HTMLElement[] = []
    const seen = new ResizeObserver(() => settle.current())
    settle.current = () => {
      // Nothing is measured where nothing is laid out.
      if (!box.clientWidth) return
      // Not the width itself: a help text that brings the page its scrollbar makes every column a little narrower.
      const n = columnsOf(box)
      if (n !== columns) touched.current = false
      columns = n
      opened = settleColumns(box, n, touched.current, opened, (el) => seen.observe(el))
    }
    seen.observe(box.parentElement ?? box)
    return () => {
      seen.disconnect()
      settle.current = () => {}
    }
  }, [box])
  useLayoutEffect(() => {
    touched.current = false
  }, [page])
  useLayoutEffect(() => settle.current(), [box, page, drawn])
  useEffect(() => {
    if (!box) return
    const touch = () => {
      touched.current = true
    }
    const ways = ['pointerdown', 'click', 'keydown', 'wheel'] as const
    for (const w of ways) box.addEventListener(w, touch, { capture: true, passive: true })
    return () => {
      for (const w of ways) box.removeEventListener(w, touch, { capture: true })
    }
  }, [box])
}
