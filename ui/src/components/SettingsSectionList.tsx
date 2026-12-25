// THE SECTION LIST (the redesign's Settings step): the open tab's sections in order, each section's named
// groups and nested sections indented under it, in a pane beside the cards. A click lands where a deep
// link would (the section, opening a disclosure on the way, or a group's card); the row of what is at the
// top of the cards is marked as they scroll.
//
// It is READ FROM THE CARDS AS DRAWN, not from the registry: so it lists exactly what is on screen (a
// section a state hides, such as This computer, is not listed) in the operator's own language (the
// legends and titles as translated). The anchors it lands on are the registry's (`settings-<id>`).
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { t } from '../i18n'

interface Entry {
  /** The anchor's id without `settings-`: a section, a disclosure or a group. */
  id: string
  label: string
  depth: 0 | 1
}

/** What the cards hold, in order, then the status column (a section drawn there from lg, such as
 *  Services' Connections): each top-level section, then what is named inside it. */
function readEntries(roots: HTMLElement[]): Entry[] {
  const out: Entry[] = []
  // Without the radio's name some headings carry beside them (`settings-whose`), or a fold's count of changes.
  const text = (el: Element | null) =>
    [...(el?.childNodes ?? [])].filter((n) => !(n instanceof Element && n.matches('.settings-whose, .settings-changed-n')))
      .map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim()
  const sections = roots.flatMap((r) => [...r.querySelectorAll<HTMLElement>(':scope > .settings-section[id^="settings-"], :scope > .settings-slot > .settings-section[id^="settings-"]')])
  for (const sec of sections) {
    out.push({ id: sec.id.slice('settings-'.length), label: text(sec.querySelector(':scope > legend')), depth: 0 })
    // Named groups (a card each), nested sections (the weak-signal modes) and disclosures (Advanced),
    // in document order.
    const inner = sec.querySelectorAll<HTMLElement>(
      ':scope > .settings-featgroup[id^="settings-"], :scope > .settings-subsections > .settings-section[id^="settings-"], .settings-group[id^="settings-"]',
    )
    for (const el of inner) {
      const label = el.classList.contains('settings-section')
        ? text(el.querySelector(':scope > legend'))
        : text(el.querySelector(':scope > .settings-featgroup-title, :scope > .settings-group-toggle'))
      if (label) out.push({ id: el.id.slice('settings-'.length), label, depth: 1 })
    }
  }
  return out
}

/** The first entry, in the list's (reading) order, whose anchor is in view between `top` and
 *  `bottom`; the first entry when none is (nothing laid out). Exported for its own test. */
export function firstInView(
  entries: { id: string; depth?: number }[],
  rects: ({ top: number; bottom: number } | null)[],
  top: number,
  bottom: number,
): string | null {
  const inView = (i: number) => {
    const r = rects[i]
    return !!r && r.bottom > top + 1 && r.top < bottom - 1
  }
  for (let i = 0; i < entries.length; i++) {
    if (!inView(i)) continue
    // The deepest place in view: a section whose groups follow it (JS8's eleven) spans the whole
    // flow, so the first of ITS entries in view is what is being read.
    if (!entries[i].depth) {
      for (let j = i + 1; j < entries.length && entries[j].depth; j++) if (inView(j)) return entries[j].id
    }
    return entries[i].id
  }
  return entries[0]?.id ?? null
}

export function SettingsSectionList({
  scroller,
  tab,
  onPick,
}: {
  /** The cards' one scroller (`.settings-scroll`). */
  scroller: RefObject<HTMLDivElement | null>
  /** The open tab: a new one is read afresh. */
  tab: string
  /** Land on an anchor (a section, disclosure or group id), as a deep link does. */
  onPick: (id: string) => void
}) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [current, setCurrent] = useState<string | null>(null)

  // Read the cards when the tab changes and whenever what they hold changes (a section a setting
  // shows, a group's anchor stamped). Batched to a frame, so a burst of changes reads once.
  useLayoutEffect(() => {
    const cards = scroller.current?.querySelector<HTMLElement>('.settings-cards')
    if (!cards) {
      setEntries([])
      return
    }
    const frame0 = cards.closest('.settings-frame')
    const roots = () => [cards, ...(frame0 ? [...frame0.querySelectorAll<HTMLElement>(':scope > .settings-status')] : [])]
    const read = () => {
      const next = readEntries(roots())
      setEntries((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    read()
    let frame = 0
    const mo = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(read)
    })
    mo.observe(frame0 ?? cards, { childList: true, subtree: true, attributes: true, attributeFilter: ['id'], characterData: true })
    return () => {
      mo.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [scroller, tab])

  // Mark what the operator is reading: the FIRST entry, in reading order (down the first column, then
  // the next), that is in view in the scroller. At the top of a tab that is its first section.
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    const mark = () => {
      const view = sc.getBoundingClientRect()
      // Only what is in the cards' scroller is marked: a section drawn in the status column (Services'
      // Connections, from lg) is always in view there, and would otherwise hold the mark.
      const rects = entries.map((e) => {
        const el = document.getElementById(`settings-${e.id}`)
        return el && sc.contains(el) ? el.getBoundingClientRect() : null
      })
      setCurrent(firstInView(entries, rects, view.top, view.bottom))
    }
    mark()
    sc.addEventListener('scroll', mark, { passive: true })
    return () => sc.removeEventListener('scroll', mark)
  }, [scroller, entries])

  return (
    <nav className="settings-sections" aria-label={t('settings.sections.aria')}>
      <ul>
        {entries.map((e) => (
          <li key={e.id}>
            {/* A link to a place on this page: the anchor is the place's own (`#settings-<id>`), and a
                click lands as a deep link does rather than leaving it to the browser's jump. */}
            <a
              href={`#settings-${e.id}`}
              className="settings-sections-item"
              data-depth={e.depth}
              aria-current={current === e.id ? 'location' : undefined}
              onClick={(ev) => {
                ev.preventDefault()
                onPick(e.id)
              }}
            >
              {e.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
