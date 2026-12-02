// THE EDIT LAYER — what edit mode draws over a board: a cap over each widget's own box (its grip, its name and
// role, its ✕, the selection) and the 24-unit guide over the canvas. Drawn by the canvas and the head and by
// nothing else.
//
// WHAT IT GUARANTEES
//   · IT IS INSIDE THE WIDGET'S BOX AND THE REGION'S. A cap is a child of its widget frame, which is the containing
//     block and the stacking context of what stands in it (cockpit-panes.css `.board-widget`); the guide is a child
//     of the canvas. Both regions are stacking contexts under the transmit strip and the dock, so nothing here can
//     be painted over either, and the layer adds no box to the frame: entering edit mode moves nothing.
//   · THE STRIP AND THE DOCK ARE NOT ITS SUBJECT. A cap exists only for a widget of the board; the frame's strip and
//     dock are not widgets, have no key, and get no cap, no outline and no veil.
//   · A WIDGET UNDER ITS CAP IS INERT: its content takes no pointer and no key (a row cannot be clicked, a
//     double-click cannot call a station), and is one stop in the tab order, the cap.
//   · IT BINDS NO KEY THAT OPERATES THE RADIO. On a cap: the arrows move the selection, Shift with an arrow resizes,
//     Delete or Backspace removes, Ctrl+Z and Ctrl+Shift+Z undo and redo, and Enter picks the panel up (then the
//     arrows choose a place, Enter drops it, Esc puts it back and still halts). Never Space, an F-key, PgUp, PgDn
//     or a letter alone; Esc is only ever read; a key it does not use is not touched, and no event is stopped: every other handler
//     of the window still has it (Esc still halts).
//   · A CAP'S LINE IS THE PANEL'S HANDLE: pressed and moved, it carries the panel to another place (features/boards/
//     BoardDrag, which draws the one box of a drag and holds it inside the head or the canvas).
//   · EVERY POINTER GESTURE HAS A MENU TWIN. A cap's ⋯ lists Move… (the keyboard's pick-up), Swap with ▸ (the other
//     panels of its region by name), Size… (a dialog with numbers: features/boards/BoardSizeDialog) and Remove. Each
//     is the same request the pointer makes, so each is refused on the air where it is made.
//   · A PLACEMENT'S ⚙ IS GENERATED from the options its widget declares (the owner hands them over with their values)
//     and is not drawn for a widget that declares none. It is a menu of the app's own (components/ui/Menu), which
//     stands in the stop layer's order like every menu: Stop TX is on top of it.
//   · WHAT IS PART OF THE SCREEN HAS NO ✕ (the radio line: `permanent`), and Delete does nothing on it.
//   · IT ASKS, THE OWNER DECIDES (features/boards/boardEditMode). On the air the caps are quiet and every request is
//     refused where it is made.
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { BoardSizeDialog } from './BoardSizeDialog'
import { t } from '../../i18n'
import { columnUnits, GUIDE_UNITS, type MoveTarget } from './boardEdit'
import type { BoardEditApi, BoardEditAt, OptionView } from './boardEditMode'
import { Menu, type MenuEntry } from '../../components/ui/Menu'
import { placeWords, showPlace, watchBoardDrag } from './BoardDrag'
export { placeWords } from './BoardDrag'
import type { ResolvedCell, ResolvedItem, ResolvedLayout } from './boardGrid'
import './boardEdit.css'

/** What a region hands its caps: edit mode, where the region is, and the arrangement it draws. */
export interface RegionEdit {
  api: BoardEditApi
  at: BoardEditAt
  resolved: ResolvedLayout
  /** Whether a widget is part of the screen (never removed). */
  permanent: (widget: string) => boolean
  /** Whether a widget is the screen's own table (boardSchema `fixed`): it gets no cap and stays live. */
  fixed: (widget: string) => boolean
}

type Dir = 'left' | 'right' | 'up' | 'down'

/** The widget next to one in a direction, by where the cells stand: its stack-mate above or below, else the
 *  nearest cell that way that shares a row (sideways) or a column (up and down) with its cell. */
export function neighbourOf(cells: readonly ResolvedCell[], key: string, dir: Dir): string | null {
  const cell = cells.find((c) => c.items.some((i) => i.key === key))
  if (!cell) return null
  const at = cell.items.findIndex((i) => i.key === key)
  if (!cell.tabs) {
    if (dir === 'up' && at > 0) return cell.items[at - 1].key
    if (dir === 'down' && at < cell.items.length - 1) return cell.items[at + 1].key
  }
  const overlap = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1
  const side = dir === 'left' || dir === 'right'
  const next = cells
    .filter((c) => c !== cell && (side ? overlap(c.y, c.y + c.h, cell.y, cell.y + cell.h) : overlap(c.x, c.x + c.w, cell.x, cell.x + cell.w)))
    .filter((c) => (dir === 'left' ? c.x + c.w <= cell.x : dir === 'right' ? c.x >= cell.x + cell.w : dir === 'up' ? c.y + c.h <= cell.y : c.y >= cell.y + cell.h))
    .sort((a, b) => (dir === 'left' ? b.x - a.x : dir === 'right' ? a.x - b.x : dir === 'up' ? b.y - a.y : a.y - b.y) || (side ? a.y - b.y : a.x - b.x))[0]
  if (!next) return null
  // Coming up into a stack lands on its last widget; any other way, on its first.
  return (dir === 'up' && !next.tabs ? next.items[next.items.length - 1] : next.items[0]).key
}

/** Bring the keyboard to a widget's cap in the same region: no scroll jump, then just enough to show it. */
function focusCap(root: Element | null, key: string): void {
  const caps = root ? [...root.querySelectorAll<HTMLElement>('.board-edit-cap')] : []
  // A tab not shown is in the tree and out of the layout: its cell answers with the tab that is shown.
  const cap = caps.find((c) => c.dataset.editItem === key && !c.closest('[hidden]')) ?? caps.find((c) => c.closest('.board-cell') === caps.find((k) => k.dataset.editItem === key)?.closest('.board-cell') && !c.closest('[hidden]'))
  cap?.focus({ preventScroll: true })
  cap?.scrollIntoView?.({ block: 'nearest' })
}

/** A placement's options as the entries of its ⚙ menu, generated from what its widget declares: a size steps up and
 *  down and goes back to its default, a switch is ticked, a choice lists its values. */
export function optionItems(options: readonly OptionView[], set: (option: string, value: number | boolean | string | null) => void): MenuEntry[] {
  return options.flatMap((o, n): MenuEntry[] => {
    const first = { separatorBefore: n > 0 }
    if (o.kind === 'scale' || o.kind === 'int') {
      const step = o.kind === 'scale' ? o.step : 1
      const value = Number(o.value)
      const shown = o.kind === 'scale' ? `${Math.round(value * 100)} %` : String(value)
      return [
        { label: t('boardEdit.option.larger', { label: o.label }), hint: shown, onSelect: () => set(o.key, Math.round((value + step) * 100) / 100), disabled: value >= o.max, focusableWhenDisabled: true, ...first },
        { label: t('boardEdit.option.smaller', { label: o.label }), onSelect: () => set(o.key, Math.round((value - step) * 100) / 100), disabled: value <= o.min, focusableWhenDisabled: true },
        { label: t('boardEdit.option.default', { label: o.label }), onSelect: () => set(o.key, null), disabled: value === o.default, focusableWhenDisabled: true },
      ]
    }
    if (o.kind === 'bool') return [{ label: o.label, icon: o.value === true ? '✓' : undefined, onSelect: () => set(o.key, o.value !== true), ...first }]
    return o.choices.map((c, i): MenuEntry => ({ label: `${o.label}: ${c}`, icon: o.value === c ? '✓' : undefined, onSelect: () => set(o.key, c), separatorBefore: i === 0 && n > 0 }))
  })
}

/** The places a picked-up panel may be asked to go, in reading order: around every other panel of its region (above
 *  and below it in its stack, its own place in a swap, a tab with it, left and right of it) and, in the canvas, the
 *  four edges. */
export function placesFor(cells: readonly ResolvedCell[], key: string, region: 'head' | 'canvas'): MoveTarget[] {
  const out: MoveTarget[] = []
  for (const c of [...cells].sort((a, b) => a.x - b.x || a.y - b.y)) {
    for (const i of c.items) {
      if (i.key === key) continue
      out.push({ to: 'stack', anchor: i.key, where: 'before' }, { to: 'stack', anchor: i.key, where: 'after' }, { to: 'swap', anchor: i.key }, { to: 'tab', anchor: i.key }, { to: 'split', anchor: i.key, side: 'left' }, { to: 'split', anchor: i.key, side: 'right' })
    }
  }
  if (region === 'canvas') for (const side of ['left', 'right', 'top', 'bottom'] as const) out.push({ to: 'edge', side })
  return out
}

/** One widget's cap (see the header). The last child of its widget frame. */
export function BoardEditCap({ item, cell, edit }: { item: ResolvedItem; cell: ResolvedCell; edit: RegionEdit }) {
  const { api, at, resolved } = edit
  const ref = useRef<HTMLDivElement>(null)
  // The widget's own content, under the cap, takes no pointer and no key while the board is edited.
  useLayoutEffect(() => {
    const box = ref.current?.parentElement
    if (!box) return
    const mark = () => {
      for (const el of box.children) if (el !== ref.current && !el.hasAttribute('inert')) el.setAttribute('inert', '')
    }
    mark()
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(mark)
    mo?.observe(box, { childList: true })
    return () => {
      mo?.disconnect()
      for (const el of box.children) el.removeAttribute('inert')
    }
  }, [])
  // Asked for by the owner (a panel just added, one found from the palette): into view, and the keyboard on its cap.
  const revealed = api.reveal?.key === item.key ? api.reveal.n : 0
  useLayoutEffect(() => {
    const cap = ref.current
    if (revealed === 0 || !cap) return
    const go = () => cap.isConnected && focusCap(cap.closest('.board-canvas, .board-head'), item.key)
    // A tab that is not shown is shown first by its cell (BoardCanvas): the keyboard goes to it once it is drawn.
    if (!cap.closest('[hidden]')) return void go()
    const later = setTimeout(go, 0)
    return () => clearTimeout(later)
  }, [revealed, item.key])
  const name = api.nameOf(item.widget)
  const role = item.role === 'content' ? t('boardEdit.role.strip') : t('boardEdit.role.feed')
  const units = columnUnits(resolved.layout)
    .slice(cell.x, cell.x + cell.w)
    .reduce((a, b) => a + b, 0)
  const permanent = edit.permanent(item.widget)
  const options = api.optionsOf(item.key)
  const selected = api.selected === item.key
  // THE KEYBOARD'S PICK-UP: Enter picks the panel up, the arrows step through the places the engine would take (each
  // said, and shown by the same ghost a pointer's drag draws), Enter drops it there, Esc puts it back (and still halts).
  const [picked, setPicked] = useState<{ places: MoveTarget[]; at: number } | null>(null)
  const regionEl = () => ref.current?.closest<HTMLElement>('.board-canvas, .board-head') ?? null
  const nameOfKey = (key: string) => api.nameOf(resolved.cells.flatMap((c) => c.items).find((i) => i.key === key)?.widget ?? key)
  const putBack = (say: boolean) => {
    showPlace(regionEl(), null)
    setPicked(null)
    if (say) api.announce(t('boardEdit.pick.back', { name }))
  }
  // A pick-up does not outlive its cap, a pause, or the keyboard leaving the panel.
  useLayoutEffect(() => () => showPlace(regionEl(), null), [])
  useLayoutEffect(() => {
    if (api.paused && picked) putBack(false)
  }, [api.paused])
  const pickUp = () => {
    if (api.paused) return
    const places = placesFor(resolved.cells, item.key, at.region).filter((p) => api.move({ kind: 'panel', key: item.key }, p, at, true))
    if (places.length === 0) return api.announce(t('boardEdit.pick.none', { name }))
    setPicked({ places, at: 0 })
    showPlace(regionEl(), places[0], placeWords(places[0], nameOfKey))
    api.announce(t('boardEdit.pick.up', { name, place: placeWords(places[0], nameOfKey), of: places.length }))
  }
  // The ⋯ menu: every pointer gesture's twin (see the header). Swap lists the other panels of this region by name.
  const [sizing, setSizing] = useState(false)
  const others = resolved.cells.flatMap((c) => c.items).filter((i) => i.key !== item.key && !edit.fixed(i.widget))
  const more: MenuEntry[] = [
    {
      label: t('boardEdit.menu.move'),
      hint: t('boardEdit.menu.move.hint'),
      // The menu gives the keyboard back to its button, which is inside the cap: the pick-up is the cap's own, so the
      // cap takes the keyboard first.
      onSelect: () =>
        void setTimeout(() => {
          ref.current?.focus({ preventScroll: true })
          ref.current?.scrollIntoView?.({ block: 'nearest' })
          pickUp()
        }, 0),
    },
    ...(others.length > 0
      ? [
          {
            label: t('boardEdit.menu.swap'),
            // (Every other panel is listed, always the same list: one the engine will not swap with says why when it is
            // picked, in the bar's one line, as every refused edit does.)
            items: others.map((o): MenuEntry => ({ label: api.nameOf(o.widget), onSelect: () => void api.move({ kind: 'panel', key: item.key }, { to: 'swap', anchor: o.key }, at) })),
          } satisfies MenuEntry,
        ]
      : []),
    { label: t('boardEdit.menu.size'), onSelect: () => setSizing(true) },
    ...(permanent ? [] : [{ label: t('boardEdit.menu.remove'), hint: t('boardEdit.menu.remove.hint'), onSelect: () => api.remove(item.key), separatorBefore: true } satisfies MenuEntry]),
  ]
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // The cap's own keys only: a key pressed on its ✕ is the button's.
    if (e.target !== e.currentTarget || e.altKey) return
    const plain = !e.ctrlKey && !e.metaKey && !e.shiftKey
    if (picked) {
      // Esc is read, never prevented or stopped: it puts the panel back AND halts, as everywhere.
      if (e.key === 'Escape') return putBack(true)
      const step = plain ? (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0) : 0
      if (step !== 0) {
        e.preventDefault()
        const next = (picked.at + step + picked.places.length) % picked.places.length
        setPicked({ ...picked, at: next })
        showPlace(regionEl(), picked.places[next], placeWords(picked.places[next], nameOfKey))
        api.announce(t('boardEdit.pick.place', { place: placeWords(picked.places[next], nameOfKey), n: next + 1, of: picked.places.length }))
        return
      }
      if (e.key === 'Enter' && plain) {
        e.preventDefault()
        const target = picked.places[picked.at]
        putBack(false)
        api.move({ kind: 'panel', key: item.key }, target, at)
        return
      }
      // Any other key ends the pick-up and is then the cap's own, as below.
      putBack(false)
    } else if (e.key === 'Enter' && plain) {
      e.preventDefault()
      pickUp()
      return
    }
    const arrow: Dir | null = e.key === 'ArrowLeft' ? 'left' : e.key === 'ArrowRight' ? 'right' : e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : null
    const mod = e.ctrlKey || e.metaKey
    if (arrow && !mod) {
      e.preventDefault()
      if (!e.shiftKey) {
        const to = neighbourOf(resolved.cells, item.key, arrow)
        if (to) focusCap(e.currentTarget.closest('.board-canvas, .board-head'), to)
      } else if (arrow === 'left' || arrow === 'right') api.widen(item.key, arrow === 'right' ? 1 : -1, at)
      else api.heighten(item.key, arrow === 'down' ? 1 : -1, at)
      return
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !mod && !e.shiftKey) {
      e.preventDefault()
      if (permanent) return
      const cap = e.currentTarget
      const root = cap.closest('.board-canvas, .board-head')
      const to = (['down', 'up', 'right', 'left'] as const).map((d) => neighbourOf(resolved.cells, item.key, d)).find((k) => k != null)
      api.remove(item.key)
      // The keyboard stays in the board: on the widget next to where this one stood, once it is gone.
      if (to) setTimeout(() => !cap.isConnected && focusCap(root, to), 0)
      return
    }
    if (mod && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) api.redo()
      else api.undo()
    }
  }
  return (
    <div
      ref={ref}
      className="board-edit-cap be-cap"
      role="group"
      aria-roledescription={t('boardEdit.panel.role')}
      aria-label={t('boardEdit.panel.name', { name, role, col: cell.x + 1, cols: resolved.cols, units, of: GUIDE_UNITS })}
      tabIndex={0}
      data-edit-item={item.key}
      data-selected={selected ? '' : undefined}
      data-paused={api.paused ? '' : undefined}
      data-picked={picked ? '' : undefined}
      onBlur={(e) => e.target === e.currentTarget && picked && putBack(false)}
      onFocus={(e) => e.target === e.currentTarget && api.select(item.key)}
      onPointerDown={() => api.select(item.key)}
      onKeyDown={onKeyDown}
    >
      <div
        className="board-edit-tag be-tag"
        // The cap's line is the panel's handle: a press that moves carries the panel (BoardDrag). Not from its buttons.
        onPointerDown={(e) => {
          if (!api.paused && !(e.target as HTMLElement).closest('button')) watchBoardDrag(e, { kind: 'panel', key: item.key }, e.currentTarget.closest<HTMLElement>('.board-frame'), api.place)
        }}
      >
        <span className="be-grip" aria-hidden="true">
          ⠿
        </span>
        <span className="be-name">{name}</span>
        <span className="be-role">{role}</span>
        {selected && <span className="be-size">{t('boardEdit.panel.units', { units, of: GUIDE_UNITS })}</span>}
        {!api.paused && options.length > 0 && (
          <Menu
            trigger={
              <button type="button" className="be-x be-gear" aria-label={t('boardEdit.options', { name })} title={t('boardEdit.options', { name })}>
                ⚙
              </button>
            }
            items={optionItems(options, (option, value) => api.setOption(item.key, option, value))}
          />
        )}
        {!api.paused && (
          <Menu
            trigger={
              <button type="button" className="be-more" aria-label={t('boardEdit.menu', { name })} title={t('boardEdit.menu', { name })}>
                ⋯
              </button>
            }
            items={more}
          />
        )}
        {!permanent && !api.paused && (
          <button type="button" className="be-x" aria-label={t('boardEdit.remove', { name })} title={t('boardEdit.remove', { name })} onClick={() => api.remove(item.key)}>
            ✕
          </button>
        )}
      </div>
      {sizing ? <BoardSizeDialog api={api} at={at} panel={item.key} name={name} gear={options.some((o) => o.kind === 'scale' || o.kind === 'int')} onClose={() => setSizing(false)} /> : null}
    </div>
  )
}

/** The 24-unit guide over the canvas: lines only, taking no pointer. */
export function BoardEditGuide() {
  return <div className="board-edit-guide be-guide" aria-hidden="true" />
}
