// THE KEYBOARD DOCK — the dock of the keyboard and image cockpits in their board frames (RTTY, PSK, JTTY, JS8, Tempo,
// SSTV, APRS): the keys over the send line at the left, the log box at the right, as FT's and CW's docks are. A direct
// child of the frame (`.cockpit-txdock`), drawn by the cockpit's own code, never by a board.
//
// WHAT IT GUARANTEES
//   · NOTHING SENT, NOR WHEN, CHANGES. The dock draws the cockpit's own elements in their places: the keys (each with
//     its edit affordance), the mode's fixed controls, the send line with its latch and Esc Stop at the right end, the
//     log form, the macro editor. Every handler is the cockpit's; the dock adds only `Set ▾` (which shows the fixed
//     controls, and sends nothing) and the log form's `Form ▴` (which opens the form, and sends nothing).
//   · ITS HEIGHT NEVER DEPENDS ON STATE (`data-dock-form`, the frame's width class only): one row from xl (keys · send
//     line · log box), two rows at lg and md (the keys over the send line, the log box beside both), stacked below md.
//     The keys' rows are the macro-count setting's (8, 12 or 16 keys) and the width class's; the log box is one line in
//     every state (`DockLog`), its whole form opening upward over the canvas behind `Form ▴`.
//   · THE KEYS STAND ON A TWELVE-COLUMN GRID FROM LG, EIGHT AT MD (keyboardDock.css). At eight keys, columns 9 to 12
//     hold the mode's fixed controls (the set switch and Reset set; JTTY's call, serial, style and Edit keys); at more
//     keys, or at md, the fixed controls fold behind `Set ▾` on the send line. One home at a time. A screen whose
//     fixed controls are fields typed into while composing (`fixedOnLine`: JTTY's call, serial, message style and
//     Edit keys) stands them in the send line itself, before the compose box, wherever the dock is not stacked: the
//     keys then have the whole grid, eight columns, so a key's text has half as much width again.
//   · THE SEND LINE IS THE KEEP ROW (`.cockpit-txdock-keep`), a direct child, so where the transmit strip folds the dock
//     into the flow (CockpitTxStrip decideFold) it is the row that stays parked, with Esc Stop and the latch in it.
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import { t } from '../i18n'
import { useFrameInfo } from '../features/boards/BoardFrame'
import { PaneCloseButton } from './panes/PaneCloseButton'
import type { BoardTier } from '../features/boards/boardGrid'
import './keyboardDock.css'

export type KeyboardDockForm = 'one' | 'two' | 'stack'

/** The dock's form for the frame's width class. Pure. Before any class: the two-row form. */
export function keyboardDockForm(tier: BoardTier | null): KeyboardDockForm {
  if (tier === 'xs' || tier === 'sm') return 'stack'
  if (tier === 'xl' || tier === 'xxl' || tier === 'xxxl') return 'one'
  return 'two'
}

/** Where the mode's fixed controls stand: in the keys' last four columns from lg with eight keys, else behind `Set ▾`
 *  on the send line. Pure. */
export function fixedHome(tier: BoardTier | null, keyCount: number): 'keys' | 'send' {
  const wide = tier === 'lg' || tier === 'xl' || tier === 'xxl' || tier === 'xxxl'
  return wide && keyCount <= 8 ? 'keys' : 'send'
}

interface Props {
  /** Which screen: the dock's own class names it (`data-dock`), for the screen's own cell widths. */
  screen: string
  /** The keys (the cockpit's MacroBank, or its own key row). */
  keys: ReactNode
  /** How many keys the bank shows (the macro-count setting), for the fixed controls' home. */
  keyCount: number
  /** The mode's fixed controls (the set switch, Reset set, ESM's plate; JTTY's call, serial, style and Edit keys). */
  fixed?: ReactNode
  /** The fixed controls stand in the send line, in the open, wherever the dock is not stacked (see the header). */
  fixedOnLine?: boolean
  /** The send line's content, left to right: Their call · compose · Send · the latch · Esc Stop. */
  send: ReactNode
  /** The send line's own class (the cockpit's send row classes, which the screen's styles read). */
  sendClass?: string
  /** The log box (`DockLog`). Absent where the cockpit logs nowhere today. */
  log?: ReactNode
  /** The macro editor, standing on the dock's top edge while open. */
  editor?: ReactNode
  /** The cockpit's ref to the dock (its editor finds a key's offset in it). */
  dockRef?: Ref<HTMLElement>
  /** A macro editor is open: the dock is lifted one step for it. */
  editing?: boolean
  /** Below md (the stacked form): the meters and the rotor, which the strip draws from md (DigitalStrip `narrowExtras`),
   *  as the dock's first row. Neither keys nor stops anything. */
  narrow?: ReactNode
}

export function KeyboardDock({ screen, keys, keyCount, fixed, fixedOnLine = false, send, sendClass = '', log, editor, dockRef, editing = false, narrow }: Props) {
  const { tier } = useFrameInfo()
  const form = keyboardDockForm(tier)
  const home = fixedOnLine && form !== 'stack' ? 'line' : fixedHome(tier, keyCount)
  const [setOpen, setSetOpen] = useState(false)
  const setPanelId = useId()
  const setPanel = useRef<HTMLDivElement>(null)
  useFormRoom(setPanel, setOpen && fixed != null && home === 'send')
  return (
    <section
      className={`cockpit-txdock kbd-dock${editing ? ' cockpit-txdock-editing' : ''}`}
      data-dock={screen}
      data-dock-form={form}
      data-keys={keyCount > 8 ? 'many' : 'eight'}
      data-fixed={fixed != null ? home : undefined}
      ref={dockRef}
      aria-label={t('digital.dock.aria')}
    >
      {form === 'stack' && narrow != null && <div className="kbd-narrow">{narrow}</div>}
      <div className="kbd-keys">
        {keys}
        {fixed != null && home === 'keys' && <div className="kbd-fixed">{fixed}</div>}
      </div>
      {fixed != null && home === 'send' && setOpen && (
        // A dialog to the stop layer (components/StopLayer): a stop control this panel covers gets its mirror above
        // it, as under every overlay. Not modal: the page behind stays live. Its height is capped at the room under
        // the transmit strip, as the open log form's is (keyboardDock.css).
        <div id={setPanelId} className="kbd-set-panel" role="dialog" aria-label={t('digital.dock.set.aria')} ref={setPanel}>
          {fixed}
        </div>
      )}
      <div className={`cockpit-txdock-keep kbd-send ${sendClass}`.trim()}>
        {fixed != null && home === 'send' && (
          <button
            type="button"
            className={`kbd-set-btn${setOpen ? ' on' : ''}`}
            aria-expanded={setOpen}
            aria-controls={setOpen ? setPanelId : undefined}
            onClick={() => setSetOpen((o) => !o)}
            title={setOpen ? t('digital.dock.set.close') : t('digital.dock.set.title')}
          >
            {t('digital.dock.set.label')}
          </button>
        )}
        {fixed != null && home === 'line' && <span className="kbd-fixed-line">{fixed}</span>}
        {send}
      </div>
      {log != null && <div className="kbd-log-cell">{log}</div>}
      {editor}
    </section>
  )
}

/** The room between the transmit strip's foot and the dock's top, written on the log's box as `--kbd-form-room`
 *  (layout px) while the form is open: the open form's greatest height. Measured, because CSS cannot read a
 *  sibling's box; re-read on every resize and every scroll of the frame. */
function useFormRoom(ref: RefObject<HTMLDivElement>, open: boolean) {
  useLayoutEffect(() => {
    const el = ref.current
    const frame = el?.closest('main')
    if (!open || !el || !frame) return
    const apply = () => {
      const strip = frame.querySelector<HTMLElement>(':scope > .cockpit-txstrip')
      const dock = el.closest<HTMLElement>('.cockpit-txdock')
      if (!strip || !dock) return
      const box = el.getBoundingClientRect()
      // Screen px to layout px: the app may be zoomed, and the height is used inside it.
      const k = box.width > 0 ? el.offsetWidth / box.width : 1
      const room = (dock.getBoundingClientRect().top - strip.getBoundingClientRect().bottom) * k
      el.style.setProperty('--kbd-form-room', `${Math.max(0, Math.floor(room) - 8)}px`)
    }
    apply()
    frame.addEventListener('scroll', apply, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply)
    ro?.observe(frame)
    const canvas = frame.querySelector(':scope > .board-canvas')
    if (canvas) ro?.observe(canvas)
    return () => {
      frame.removeEventListener('scroll', apply)
      ro?.disconnect()
      el.style.removeProperty('--kbd-form-room')
    }
  }, [ref, open])
}

/** THE LOG BOX: the cockpit's own log form (LogEntry) as ONE LINE in the dock (its call, the reports, the name, Log),
 *  the whole form standing on the dock's top edge over the canvas behind `Form ▴`, or, where the dock is stacked or
 *  folded, the whole form in the flow. CSS alone picks which (keyboardDock.css), so the form is never remounted between
 *  them and a half-typed contact survives every one. The open form is no taller than the room between the transmit
 *  strip and the dock, measured live, and with no measurement it has no height: it cannot reach Stop TX. `pinned`:
 *  the form stays open (a contest's entry strip is the whole form). Logging keys nothing. */
export function DockLog({ pinned = false, close, children }: { pinned?: boolean; close?: { title: string; onRemove?: () => void; hideNote?: string }; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const form = open || pinned ? 'open' : 'line'
  useFormRoom(ref, form === 'open')
  return (
    <div className="kbd-log" data-form={form} ref={ref}>
      <div className="kbd-log-form">{children}</div>
      {form === 'open' && <span className="kbd-log-formnote">{t('digital.dock.form.openNote')}</span>}
      <button
        type="button"
        className="kbd-log-formbtn"
        aria-expanded={form === 'open'}
        disabled={pinned}
        onClick={() => setOpen((o) => !o)}
        title={pinned ? t('digital.dock.form.pinned') : form === 'open' ? t('digital.dock.form.close') : t('operate.dock.form.title')}
      >
        {t('operate.dock.form.label')}
      </button>
      {/* A log box that was a pane the operator could close (JS8's Log): its ✕ stays, beside Form ▴. Hiding the log keys
          nothing; its ⊞ Panels tick brings it back. Nothing where the screen hands no `close`. */}
      {close && <PaneCloseButton title={close.title} onRemove={close.onRemove} hideNote={close.hideNote} />}
    </div>
  )
}
