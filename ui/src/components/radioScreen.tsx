// THE PHONE AND CW SCREENS IN THEIR BOARD FRAMES — the hosts' own parts around the frame (components/PhoneCockpit and
// components/CwCockpit draw the frame itself): the board tools in the shell's second row, the head's stored height,
// and the voice keyer's fold in Phone's dock.
//
// WHAT IT GUARANTEES
//   · THE BOARD TOOLS NEITHER KEY NOR STOP ANYTHING: the arrangement picker (Auto | Console | Strip) and ⊞ Panels
//     (which panes the board shows, Undo, and Reset back to the factory board). They stand in the shell's second
//     row (shell/shellSlots `boardTools`) only while the screen is the one on screen, so a hidden Phone or CW never
//     draws into another screen's row. A pick moves the head's panes and so the strip under them, as a window
//     resize across 1600 px does; it is the operator's own press, never the radio's state.
//   · THE ARRANGEMENT IS STORED PER WINDOW, one word per screen, read back through its own list (an unknown word
//     is `auto`). So are the readouts ⊞ Panels has hidden (the needle, the bars, VFO B, the Contact pane): display
//     only, so hiding one ends nothing and takes no control away.
//   · THE HEAD'S HEIGHT IS STORED PER WINDOW, PER WIDTH CLASS, IN EM, one record per screen (ftScreen `useHeadFill`).
//   · THE DOCK IS ONE HEIGHT (`RadioDock`, cockpit-panes.css `.radio-dock`): Phone's one row (PTT and Lock, the voice
//     keyer, the log line), CW's two half rows (the macro keys over the send line, the log line beside both). Its
//     children are the dock's own direct children, so the keep row is where the strip looks for it.
//   · THE VOICE KEYER'S FOLD NEVER HAPPENS BY ITSELF and never moves PTT: it is the operator's press on its own button,
//     its state is the screen's panel record (today's ⊞ "Voice keyer" tick: hidden is folded), and the keyer stands
//     beside the keys in the dock's one row, whose height is the sheet's number: folded it is its one button and the
//     log line takes the width, so the dock is one height and PTT and Stop TX are where they were. Folding unmounts the keyer,
//     which stops a message that is playing and drops a recording in progress, exactly as hiding its pane did; the
//     button says so before the press.
//   · THE LOG FORM IS ONE ELEMENT IN THE DOCK, IN ONE OF THREE FORMS BY CSS ALONE (`RadioDockLog`): one line (call,
//     reports, name, QTH, Log); the whole form standing on the dock's top edge over the canvas, behind Form ▴; or,
//     where the strip folds the dock (`data-fold`), the whole form in the flow. It is never remounted between them,
//     so a half-typed contact survives every one. The open form is no taller than the room between the transmit strip and the dock,
//     measured live, and with no measurement it has no height: it cannot reach Stop TX. Logging keys nothing.
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { useShellSlot } from '../shell/shellSlots'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { loadKeyerFold, saveKeyerFold } from '../features/keyerFold'
import { useFrameInfo } from '../features/boards/BoardFrame'
import { RADIO_ARRANGEMENTS, type RadioArrangement } from '../features/widgets/radio/radioBoards'
import { useLicensedBandPick } from './BandPicker'
import { BandButtons } from '../features/widgets/radio/BandButtons'
import { useBandConditions } from '../bandConditions'
import type { AppSnapshot } from '../types'
import './radioScreen.css'

/** A screen's stored arrangement (per window), and its setter. */
export function useRadioArrangement(screen: 'phone' | 'cw'): [RadioArrangement, (a: RadioArrangement) => void] {
  const key = `nexus.${screen}.arrangement`
  const [value, setValue] = useState<RadioArrangement>(() => {
    const v = surfaceGet(key) as RadioArrangement | null
    return v != null && RADIO_ARRANGEMENTS.includes(v) ? v : 'auto'
  })
  const set = (next: RadioArrangement) => {
    surfaceSet(key, next)
    setValue(next)
  }
  return [value, set]
}

/** THE READOUTS THE ⊞ PANELS LIST CAN HIDE, by widget id: display only, each with every control it holds also
 *  somewhere else (none holds one). The band grid, the mode buttons, VFO A and the tuning row are not here: they
 *  hold the radio's own controls and have no other home. */
export const RADIO_READOUTS = ['meterNeedle', 'meterBars', 'vfoB', 'contact'] as const
export type RadioReadout = (typeof RADIO_READOUTS)[number]
const READOUT_PREFIX = 'readout:'

/** A screen's hidden readouts (per window, read back through the list above: an unknown id is dropped), the ⊞ items
 *  for them, and the menu's handlers with the readouts' ticks folded in. Hiding one ends nothing. */
export function useRadioReadouts(screen: 'phone' | 'cw') {
  const key = `nexus.${screen}.readouts`
  const [hidden, setHidden] = useState<readonly RadioReadout[]>(() => {
    try {
      const raw = JSON.parse(surfaceGet(key) ?? '[]') as unknown
      return Array.isArray(raw) ? RADIO_READOUTS.filter((id) => raw.includes(id)) : []
    } catch {
      return []
    }
  })
  const write = (next: readonly RadioReadout[]) => {
    surfaceSet(key, JSON.stringify(next))
    setHidden(next)
  }
  const label: Record<RadioReadout, string> = {
    meterNeedle: t('radioWidgets.needle.title'),
    meterBars: t('radioWidgets.meters.title'),
    vfoB: t('radio.pane.vfoB.title'),
    contact: t('radio.pane.contact.title'),
  }
  return {
    /** The readouts the operator hid: the board shows every widget but these. */
    hidden: hidden as readonly string[],
    /** The ⊞ entries, after the screen's own panes. */
    items: RADIO_READOUTS.map((id) => ({ id: `${READOUT_PREFIX}${id}`, label: label[id], state: hidden.includes(id) ? ('removed' as const) : ('docked' as const) })),
    /** A tick: the readout's, where the id is one; false where it is a pane's (the caller's own record). */
    toggle: (id: string, show: boolean): boolean => {
      if (!id.startsWith(READOUT_PREFIX)) return false
      const readout = id.slice(READOUT_PREFIX.length) as RadioReadout
      if (RADIO_READOUTS.includes(readout)) write(show ? hidden.filter((h) => h !== readout) : [...hidden.filter((h) => h !== readout), readout])
      return true
    },
    /** ⊞ Reset: every readout back. */
    reset: () => write([]),
  }
}

/** The board tools in the shell's second row (see the header). */
export function RadioBoardTools({
  active,
  panels,
  arrangement,
  onArrangement,
}: {
  active: boolean
  panels?: ReactNode
  arrangement?: RadioArrangement
  onArrangement?: (a: RadioArrangement) => void
}) {
  const slot = useShellSlot('boardTools', active)
  if (!slot.el) return null
  const pick = (a: RadioArrangement, label: string, title: string) => (
    <button type="button" className={`clt-opt${arrangement === a ? ' active' : ''}`} aria-pressed={arrangement === a} onClick={() => onArrangement?.(a)} title={title}>
      {label}
    </button>
  )
  return createPortal(
    <>
      {arrangement && onArrangement && (
        <div className="cockpit-layout-toggle" role="group" aria-label={t('radio.arrangement.aria')}>
          {pick('auto', t('radio.arrangement.auto.label'), t('radio.arrangement.auto.title'))}
          {pick('console', t('radio.arrangement.console.label'), t('radio.arrangement.console.title'))}
          {pick('strip', t('radio.arrangement.strip.label'), t('radio.arrangement.strip.title'))}
        </div>
      )}
      {panels}
    </>,
    slot.el,
  )
}

/** WHAT A FRAME FROM 1100 PX DRAWS IN ONE PLACE AND A NARROWER ONE IN ANOTHER (Phone's transmit contract and both
 *  screens' rotator: in the transmit strip where the strip has a line's room, else at the head of the dock and in
 *  the tuning row). On a narrow frame they wrapped the strip to three lines, and a strip that tall parked at both
 *  edges leaves a focused control no room between it and the dock's keep row (measured, radioframe probe). One of
 *  the two draws its children, by the frame's width class and nothing else. */
export function FrameWide({ children }: { children: ReactNode }) {
  const { tier } = useFrameInfo()
  return tier === 'xs' || tier === 'sm' ? null : <>{children}</>
}
export function FrameNarrow({ children }: { children: ReactNode }) {
  const { tier } = useFrameInfo()
  return tier === 'xs' || tier === 'sm' ? <>{children}</> : null
}

/** WHICH ARRANGEMENT A HEAD PANE STANDS IN, for its own form (the band grid is four cells across in the Console's
 *  column and six in the Strip's row): the operator's pick, or by the frame's width class. A box with no layout of
 *  its own (`display: contents`); it reads the frame it is drawn in, so it is right in a pop-out or beside a side
 *  column too. */
export function RadioArranged({ arrangement, children }: { arrangement: RadioArrangement; children: ReactNode }) {
  // The frame's class is the window's (BoardFrame `windowTier`), and so is its head's: one answer for both.
  const { tier } = useFrameInfo()
  const narrow = tier === 'xs' || tier === 'sm'
  const form = narrow ? 'narrow' : arrangement === 'auto' ? (tier === 'md' ? 'strip' : 'console') : arrangement
  return (
    <div className="radio-arranged" data-arranged={form}>
      {children}
    </div>
  )
}

/** THE BAND GRID, as a Phone or CW frame draws it: the band menu's own licensed pick (BandPicker
 *  `useLicensedBandPick`, so a band outside the licence's plan for the mode is a plain cell and the engine is named a
 *  band exactly as the menu names it) and the band menu's own forecast. */
export function RadioBandGrid({ mode, snap, onSnap, arrangement }: { mode: 'phone' | 'cw'; snap: AppSnapshot; onSnap?: (s: AppSnapshot) => void; arrangement: RadioArrangement }) {
  const pick = useLicensedBandPick(mode, snap.activeRadioId, onSnap)
  const condition = useBandConditions()
  return (
    <RadioArranged arrangement={arrangement}>
      <BandButtons current={snap.radio.band} condition={condition} onPick={pick.pick} canPick={pick.licensed} />
    </RadioArranged>
  )
}

/** One dial's panel in the head: its name, its tags (band, mode, state), then the readout and the band-plan bar. */
export function RadioVfo({ name, tags, sub = false, children }: { name: string; tags?: ReactNode; sub?: boolean; children: ReactNode }) {
  return (
    <section className={`radio-vfo panel${sub ? ' radio-vfo-sub' : ''}`} aria-label={name}>
      <div className="radio-vfo-tags">
        <span className="radio-vfo-name">{name}</span>
        {tags}
      </div>
      {children}
    </section>
  )
}

/** The room between the transmit strip's foot and the dock's top, written on the log's box as `--radio-form-room`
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
      el.style.setProperty('--radio-form-room', `${Math.max(0, Math.floor(room) - 8)}px`)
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
      el.style.removeProperty('--radio-form-room')
    }
  }, [ref, open])
}

/** The log form's place in a Phone or CW dock (see the header). `pinned`: the form stays open (a contest's entry
 *  strip is the whole form). */
export function RadioDockLog({ pinned = false, children }: { pinned?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const form = open || pinned ? 'open' : 'line'
  useFormRoom(ref, form === 'open')
  return (
    <div className="radio-dock-log" data-form={form} ref={ref}>
      <div className="radio-dock-form">{children}</div>
      {form === 'open' && <span className="radio-dock-formnote">{t('radio.dock.form.openNote')}</span>}
      <button
        type="button"
        className="radio-dock-formbtn"
        aria-expanded={form === 'open'}
        disabled={pinned}
        onClick={() => setOpen((o) => !o)}
        title={pinned ? t('radio.dock.form.pinned') : form === 'open' ? t('radio.dock.form.close') : t('operate.dock.form.title')}
      >
        {t('operate.dock.form.label')}
      </button>
    </div>
  )
}

/** THE DOCK of a Phone or CW frame: the frame's own dock surface (`.cockpit-txdock`) as one row (`.radio-dock`),
 *  or a stack on a narrow frame. The form is the frame's width class and nothing else. Its children are the dock's
 *  direct children, so the keep row is still the dock's own row (the strip finds it there to park it). */
export function RadioDock({
  form = 'phone',
  className,
  dockRef,
  children,
}: {
  /** Phone's one row (keys, keyer, log), or CW's two half rows (keys over the send line, log beside both). */
  form?: 'phone' | 'cw'
  /** The screen's own state class on the dock (CW's macro editor lift). */
  className?: string
  dockRef?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  const { tier } = useFrameInfo()
  const stack = tier === 'xs' || tier === 'sm'
  return (
    <div
      className={`cockpit-txdock radio-dock${form === 'cw' ? ' radio-dock-cw' : ''}${stack ? ' radio-dock-stack' : ''}${className ? ` ${className}` : ''}`}
      ref={dockRef}
    >
      {children}
    </div>
  )
}

/** THE ⊞ PANELS ENTRY FOR THE VOICE KEYER'S FOLD: the second door to the dock's fold button, kept so the
 *  list still says where the keyer went. Its id is the dock's, not a pane's: no pane vocabulary and no panel
 *  record has it, so ⊞ Undo, ⊞ Reset and ⊞ Arrange do not reach the keyer. */
export const KEYER_FOLD_ITEM = 'dock:keyerFold'

/** The voice keyer's fold in this window (features/keyerFold): whether it is open, and the one writer. Folding
 *  unmounts the keyer, which stops a voice message that is playing and discards a recording in progress (the
 *  keyer's own cleanup); the fold button and the ⊞ entry both say so before the act. */
export function useKeyerFold(): [open: boolean, setOpen: (open: boolean) => void] {
  const [open, setState] = useState(() => loadKeyerFold() === 'open')
  const setOpen = (next: boolean) => {
    saveKeyerFold(next ? 'open' : 'folded')
    setState(next)
  }
  return [open, setOpen]
}

/** The voice keyer's place in Phone's dock: the fold button, and the keyer itself while it is unfolded. */
export function VoiceKeyerFold({ open, onToggle, children }: { open: boolean; onToggle?: () => void; children: ReactNode }) {
  return (
    <div className={`ph-keyer-dock ${open ? 'radio-dock-cell' : 'radio-dock-folded'}`} data-open={open ? 'on' : 'off'}>
      {onToggle && (
        <button
          type="button"
          className={`ph-keyer-fold${open ? ' on' : ''}`}
          aria-expanded={open}
          onClick={onToggle}
          title={open ? t('phone.keyer.fold.title') : t('phone.keyer.unfold.title')}
        >
          {t('phone.pane.voiceKeyer.title')}
        </button>
      )}
      {open && children}
    </div>
  )
}
