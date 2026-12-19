// #346 — THE ROW MENU OF THE CALL ROSTER AND BAND ACTIVITY: right-click a station's row (or press
// the Menu key, or Shift+F10, on the focused row) for what can be done about that one call:
//   · put it on the watch list, or take it off (the entry that names exactly this call);
//   · put its country on the watch list, or take it off (the country entry that names it);
//   · hide it on this band, or on every band, for an hour, two hours, the rest of the UTC day or
//     until it is brought back (features/hideCalls: the chip's popover lists each, with a ✕);
//   · hide every station from its country (the country exclusion, whose chip undoes it);
//   · in Band Activity only (#618): hide, or keep only, the stations calling CQ DX from the operator's
//     own country, or from their whole continent (features/cqDxHome; the status row's chip undoes it).
//
// DISPLAY ONLY. Hiding here is the "I don't want to look at it" list, never the block list the
// auto-responder honours (Alt-double-click): nothing in this menu changes who Nexus answers or
// what it transmits. The watch list is the one the Settings manager edits, written the same way.
//
// The menu is Radix's, portalled out of the pane (the pane clips), re-applying --ui-zoom like every
// portalled menu. Its anchor is a span one px wide that takes no press, out of the row's flow, which the row renders
// only while the menu is open, so a closed menu costs a row nothing. It stands as tall as the row it was opened on
// (`useAnchorOverHost`), so the menu opens above or below the whole row, never over the point right-clicked.
// React events from inside a portal bubble through the React tree,
// so the anchor stops them: a click or a key in the menu must never reach the row (select / work)
// or the list's roving keys.
//
// ⚠️ Migrated from birth (i18n/hardcoded-strings.test.ts): every word arrives from the catalog; the
// callsign, the band and the country are data.
import * as RM from '@radix-ui/react-dropdown-menu'
import { MenuContent, MenuRoot } from './ui/MenuParts'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { t } from '../i18n'
import { Entries, type Js8MenuEntry } from './Js8ListMenu'
import { addCallToWatchlist, addEntityToWatchlist, entityEntry, exactCallEntry, loadWatchlist, removeEntityFromWatchlist, removeWatchEntry } from '../watchlist'
import { endOfUtcDay, hideCall } from '../features/hideCalls'
import { useCountryExclude } from '../features/countryExclude'
import { useCqDxHome, type CqDxHomeMode, type CqDxHomeScope } from '../features/cqDxHome'
import { continentName } from './CountryExclude'
import { openBestTimesCard } from './BestTimesCard'

const HOUR_MS = 3600_000

/** True for the keys that open a row's menu from the keyboard: the Menu key and Shift+F10. */
export function isMenuKey(e: { key: string; shiftKey: boolean }): boolean {
  return e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')
}

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()

/**
 * A MENU NEVER STANDS OVER THE POINT RIGHT-CLICKED TO OPEN IT. Radix chooses a menu item on any pointer-up that was
 * not pressed on that item, whatever the button, and where the menu opens on the press (Linux, macOS) the release of
 * that same right-click is the next pointer-up. A row's or a band button's anchor was one px at the top of its host,
 * so a menu standing above it (Radix flips it there near the foot of a list, and the fit moves it there off Stop TX)
 * reached down over the top of the row, and letting go of the right-click there chose its last item ("CQ DX from ▸",
 * "Hide every station from …"). So the anchor stands as tall as its `host`, the element right-clicked: a menu opens
 * above or below its button, and is only moved across it (Radix's and the fit's moves alike), so it can never cover
 * the host, wherever the pointer was on it. Across, it stays where it was (one px, where the row draws it), so the
 * menu lines up as it always has. Measured from the boxes the browser lays out: an unlaid-out host (jsdom, a hidden
 * pane) leaves the anchor at its one px. Kept as tall as the host while it is open.
 */
export function useAnchorOverHost(anchor: RefObject<HTMLElement | null>, host: (anchor: HTMLElement) => HTMLElement | null): void {
  const hostOf = useRef(host)
  hostOf.current = host
  useLayoutEffect(() => {
    const a = anchor.current
    const h = a ? hostOf.current(a) : null
    if (!a || !h) return
    const fit = () => {
      a.style.translate = ''
      const box = h.getBoundingClientRect()
      if (box.height <= 0 || h.offsetHeight <= 0) {
        a.style.height = ''
        return
      }
      // Its height first: where it stands can depend on it (in a flex box that centres it). Then moved up by a
      // translate, which moves nothing else. Screen px to layout px: the app may be zoomed, the anchor's lengths are
      // layout px.
      a.style.height = `${h.offsetHeight}px`
      const k = h.offsetHeight / box.height
      a.style.translate = `0px ${(box.top - a.getBoundingClientRect().top) * k}px`
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(fit)
    ro.observe(h)
    return () => ro.disconnect()
  }, [anchor])
}

/**
 * Where the keyboard goes when a row's menu closes: back to the row, or — when the choice took the
 * row away (a hide) — to the row that now stands in its place, else the last row, else the list
 * itself. Without this, focus fell to <body> after "Hide…" and a keyboard user lost their place.
 *
 * `remember(row)` when the menu OPENS (the row, its list and its place in it — by the time the menu
 * closes a hide may already have taken the row out of the list); `returnFocus()` when it closes. The
 * move happens after the render that follows, when it is known whether the row is still there.
 * `rowSelector` picks the list's rows inside the row's parent; the parent must be focusable
 * (tabIndex -1) for the empty-list case.
 */
export function useMenuFocusReturn(rowSelector: string): { remember: (row: HTMLElement) => void; returnFocus: () => void } {
  const opened = useRef<{ row: HTMLElement; list: HTMLElement | null; index: number } | null>(null)
  const pending = useRef(false)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    const p = opened.current
    if (!pending.current || !p) return
    pending.current = false
    opened.current = null
    let target: HTMLElement | null = p.row.isConnected ? p.row : null
    if (!target && p.list?.isConnected) {
      const rows = [...p.list.querySelectorAll<HTMLElement>(rowSelector)]
      target = rows[Math.min(p.index, rows.length - 1)] ?? p.list
    }
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'nearest' })
  }, [asked, rowSelector])
  const remember = useCallback(
    (row: HTMLElement) => {
      const list = row.parentElement
      const index = list ? [...list.querySelectorAll(rowSelector)].indexOf(row) : 0
      opened.current = { row, list, index: Math.max(0, index) }
    },
    [rowSelector],
  )
  const returnFocus = useCallback(() => {
    pending.current = true
    setAsked((n) => n + 1)
  }, [])
  return { remember, returnFocus }
}

export function CallRowMenu({
  call,
  band,
  country,
  cqDxHome,
  host,
  onClose,
}: {
  call: string
  /** The band the row was heard on; unknown = no "on this band" choices. */
  band?: string | null
  /** The station's DXCC entity, for "hide its country"; unknown = no such choice. */
  country?: string | null
  /** #618 — the pane applies "CQ DX from my country": `entity` is the operator's own DXCC entity, or
   *  null when it is not known (the choice is then offered disabled, saying why); `continent` is that
   *  entity's cty.dat continent code, or null while not known (no continent entry then). Absent: a
   *  pane that does not apply the choice, which offers none. */
  cqDxHome?: { entity: string | null; continent: string | null }
  /** The element right-clicked (or keyed) to open the menu, which the anchor stands as tall as. Absent: the row
   *  that draws the anchor (the nearest `aria-haspopup="menu"` element), else the anchor's own parent. */
  host?: HTMLElement | null
  /** The menu closed (chosen, Escape, or a click away). The host clears its open row and puts the
   *  keyboard back on the row. */
  onClose: () => void
}) {
  const countries = useCountryExclude()
  const cqDx = useCqDxHome()
  const anchor = useRef<HTMLSpanElement>(null)
  useAnchorOverHost(anchor, (a) => host ?? a.parentElement?.closest<HTMLElement>('[aria-haspopup="menu"]') ?? a.parentElement)
  const entries = (): Js8MenuEntry[] => {
    // Each end is worked out when the item is CHOSEN, not when the menu opened.
    const durations = (scope: string | null): Js8MenuEntry[] => [
      { kind: 'item', label: t('callMenu.hide.hour'), onSelect: () => hideCall(call, scope, Date.now() + HOUR_MS) },
      { kind: 'item', label: t('callMenu.hide.twoHours'), onSelect: () => hideCall(call, scope, Date.now() + 2 * HOUR_MS) },
      { kind: 'item', label: t('callMenu.hide.today'), onSelect: () => hideCall(call, scope, endOfUtcDay(Date.now())) },
      { kind: 'item', label: t('callMenu.hide.always'), onSelect: () => hideCall(call, scope, null) },
    ]
    const watching = loadWatchlist()
    const exact = exactCallEntry(watching, call)
    // The station's country, watched or not: an entry that names exactly it, under the name the row
    // carries (the country file's, which is what a country entry matches by). Stop watching takes off
    // every such entry, not just this one: one left behind keeps the row watched.
    const countryEntry = country ? entityEntry(watching, country) : null
    // The row the menu was opened on, for the card to stand beside (the anchor sits inside it).
    const row = () => anchor.current?.parentElement ?? document.body
    const out: Js8MenuEntry[] = [
      { kind: 'heading', label: call },
      // Best times first, on every call menu: it opens a card beside the row and selects, tunes and
      // works nothing (the anchor below keeps the choice from reaching the row).
      { kind: 'item', label: t('callMenu.bestTimes'), onSelect: () => openBestTimesCard(call, row()) },
      { kind: 'sep' },
      exact
        ? { kind: 'item', label: t('callMenu.watch.remove'), onSelect: () => removeWatchEntry(exact.id) }
        : { kind: 'item', label: t('callMenu.watch.add'), onSelect: () => addCallToWatchlist(call) },
    ]
    if (country)
      out.push(
        countryEntry
          ? { kind: 'item', label: t('callMenu.unwatch.country', { country }), onSelect: () => removeEntityFromWatchlist(country) }
          : { kind: 'item', label: t('callMenu.watch.country', { country }), onSelect: () => addEntityToWatchlist(country) },
      )
    out.push({ kind: 'sep' })
    if (band) out.push({ kind: 'sub', label: t('callMenu.hide.band', { band }), entries: durations(band) })
    out.push({ kind: 'sub', label: t('callMenu.hide.allBands'), entries: durations(null) })
    // A country already in the exclusion (shown only because the exclusion is paused, or because a
    // need outranks it) gets no item: the country picker's toggle would take it OUT again.
    if (country && !countries.hidden.has(country) && !countries.entities.has(country))
      out.push({ kind: 'item', label: t('callMenu.hide.country', { country }), onSelect: () => countries.toggleEntity(country) })
    if (cqDxHome) {
      const home = cqDxHome.entity
      // One stored choice across both entries: the entry it is about ticks it, the other ticks
      // nothing (it would be untrue to tick "Show them" there), and both tick "Show them" while
      // nothing is filtered. Picking in either replaces whatever the other had.
      const scoped = (scope: CqDxHomeScope, place: string): Js8MenuEntry => ({
        kind: 'sub',
        label: t('callMenu.cqDx.sub', { country: place }),
        entries: [
          {
            kind: 'radio',
            value: cqDx.mode === 'show' || cqDx.scope === scope ? cqDx.mode : '',
            options: [
              { value: 'show', label: t('callMenu.cqDx.show') },
              { value: 'hide', label: t('callMenu.cqDx.hide') },
              { value: 'only', label: t('callMenu.cqDx.only') },
            ],
            onChange: (v) => cqDx.set(v as CqDxHomeMode, scope),
          },
        ],
      })
      if (!home) {
        // No entity for the operator's call: nothing to compare a caller with, and the label says why.
        out.push({ kind: 'item', label: t('callMenu.cqDx.unknown'), onSelect: () => {}, disabled: true })
      } else {
        out.push(scoped('country', home))
        if (cqDxHome.continent) out.push(scoped('continent', continentName(cqDxHome.continent)))
      }
    }
    return out
  }
  return (
    <span ref={anchor} className="call-row-menu-anchor" onClick={stop} onDoubleClick={stop} onKeyDown={stop} onContextMenu={stop}>
      <MenuRoot open onOpenChange={(open) => !open && onClose()}>
        {/* Radix names the menu by this button (aria-labelledby wins over the menu's own aria-label), so the
            button carries the menu's name. Chromium falls back to aria-label when aria-labelledby comes out
            empty, but engines that don't (jsdom among them) would otherwise leave the menu unnamed. */}
        <RM.Trigger asChild>
          <span aria-hidden="true" aria-label={t('callMenu.aria', { call })} />
        </RM.Trigger>
        <RM.Portal>
          <MenuContent
            className="ui-menu box-menu call-row-menu"
            aria-label={t('callMenu.aria', { call })}
            sideOffset={2}
            align="start"
            collisionPadding={8}
            // The anchor is not focusable; the host puts the keyboard back on the row.
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <div style={{ zoom: 'var(--ui-zoom, 1)' }}>
              <Entries entries={entries()} />
            </div>
          </MenuContent>
        </RM.Portal>
      </MenuRoot>
    </span>
  )
}
