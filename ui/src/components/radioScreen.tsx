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
//   · A FACTORY BOARD'S HEAD KEEPS THE HEIGHT THIS WINDOW STORED FOR IT, PER WIDTH CLASS, IN EM, one record per screen
//     (ftScreen `useHeadFill`). It is changed in edit mode only, on a board of the operator's own.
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
//     Left open it opens again by itself, per screen and per window (`useLogFormOpen`), under the same cap.
//   · IN THE SIMPLE LAYOUT CW'S DOCK IS THE SAME CHILDREN IN ANOTHER GRID (`RadioDock`, cockpit-panes.css
//     `.radio-dock-cw-simple`): the macro keys with the keyer and profile pickers across the whole first row, the
//     send line (still the keep row, still the dock's own child) and the log line sharing the second. Chosen in code
//     from the layout and the frame's width class (features/boards/simpleForm), never from a board; the class and
//     `data-dock-form` are absent in Full, whose dock is the same element it always was. Phone's dock has no Simple
//     form, and neither screen's transmit strip has one.
//   · A SCREEN'S SIMPLE BOARD IS DRAWN AS IT IS STORED (`useRadioBoardInUse` `fixed`), as FT's is: this window's
//     panel record and arrangement take nothing off it and put nothing on it, the first ⊞ tick makes a board of the
//     operator's own from it, and its head keeps its own height.
//   · THE ONE-LINE RADIO HEAD (`RadioHeadLine`, the `radioHeadLine` panel a Simple board holds) is the cockpit's own
//     controls on one row (the band menu, the mode, the dial, the S meter, CW's speed) and ⋯ Radio, whose drawer at
//     the top of the canvas holds the head panes the board does not (components/FrameSheet `CanvasDrawer`). Below md
//     it is two rows (the band menu, the mode and the dial; then the meter, CW's speed and ⋯ Radio), chosen from the
//     frame's width class as FT's radio line's are (`radioLineRows`), so its height moves only with the width class,
//     never by state, and ⋯ Radio and the speed's − and + stay whole where one row cut them. Nothing in the line or
//     the drawer keys or stops anything.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { useShellSlot } from '../shell/shellSlots'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { loadKeyerFold, saveKeyerFold } from '../features/keyerFold'
import { useWaitingContacts } from '../features/logDraft'
import { useFrameInfo } from '../features/boards/BoardFrame'
import { radioLineRows } from '../features/widgets/ft/RadioLine'
import { CW_BOARD, PHONE_BOARD, RADIO_ARRANGEMENTS, radioBoardArranged, type RadioArrangement } from '../features/widgets/radio/radioBoards'
import { addWidget, boardHas, removeWidget, type EditContext, type EditResult } from '../features/boards/boardEdit'
import { isFactoryBoardId, mayStandInHead, type Board } from '../features/boards/boardSchema'
import type { PanelState } from '../features/panelState'
import { useBoardInUse } from '../features/widgets/boardHost'
import { placeLock, usePlaceLock } from '../features/widgets/boardLocks'
import { boardEditContext, editOwnBoard, makeOwnBoard, refuseLocked, sameHead } from './boardActions'
import type { BoardLock } from './BoardControl'
import { useLicensedBandPick } from './BandPicker'
import { BandButtons } from '../features/widgets/radio/BandButtons'
import { useBandConditions } from '../bandConditions'
import type { AppSnapshot } from '../types'
import { isSimpleBoardId } from '../features/widgets/factoryBoards'
import { useSimpleForm } from '../features/boards/simpleForm'
import { useFrameSheets } from '../features/boards/frameSheets'
import { CanvasDrawer, SheetButton, useSheetDomId, useSheetOwner } from './FrameSheet'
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

/** Whether the operator left a screen's whole log form open in the dock (per window, per screen), and its setter. The
 *  one line unless the store says `open`: no key, an unreadable store or junk is the line. A contest's pin is not
 *  the operator's choice and is never written here. */
function useLogFormOpen(screen: 'phone' | 'cw'): [open: boolean, setOpen: (open: boolean) => void] {
  const key = `nexus.${screen}.dock.logForm`
  const [open, setState] = useState(() => surfaceGet(key) === 'open')
  const setOpen = (next: boolean) => {
    surfaceSet(key, next ? 'open' : 'line')
    setState(next)
  }
  return [open, setOpen]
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

/** The prefix of a readout's ⊞ entry: its widget id, or null for another entry's id. */
export const readoutOf = (id: string): RadioReadout | null => {
  const w = id.startsWith(READOUT_PREFIX) ? (id.slice(READOUT_PREFIX.length) as RadioReadout) : null
  return w && RADIO_READOUTS.includes(w) ? w : null
}

/** What changes on a Phone or CW board with one ⊞ entry: a pane's tick, or a readout. */
export type RadioFlip<P extends string> = { tick: P } | { readout: RadioReadout }

/**
 * THE BOARD A PHONE OR CW SCREEN SHOWS, AND WHAT ITS ⊞ PANELS LIST DOES TO IT (features/widgets/boardHost,
 * components/boardActions). The screen's place shows one of the operator's own boards once one is picked; until
 * then the factory board, drawn from this window's record and arrangement as before.
 *   · ON AN OWN BOARD what is on screen is the board's alone: an entry that is one pane of the board (`paneOfTick`)
 *     and each readout read and write the board (on at its default place, a head widget in the head; off at every size).
 *   · ON THE FACTORY BOARD the first such change makes the copy (`factoryWith`: the board on screen with that one
 *     change in it), shown at once and said in one line with Undo. Where the change would change nothing on the
 *     board (a pane this radio cannot build), the tick is the window's record's, as before.
 *   · NOTHING ABOVE THE TRANSMIT STRIP CHANGES ON THE AIR: a change that would alter the head ON SCREEN (the scope,
 *     the meters, VFO B) is refused with the reason while a transmission is on the air, because the strip stands right under
 *     the head. So is Band activity's entry (`headOfTick`), the window's record's: it draws or takes away the markers
 *     on the VFOs' band displays, which no board shows, and the strip moves with them where a VFO stands in the head;
 *     ⊞ Undo of that entry likewise. The other entries of the record (the Receiver's and Transmitter's groups, CW's
 *     DSP toggles and levels) change on the air as they always did: the operator's ruling, 2026-11-29. A pane of the canvas comes and goes as before: the canvas is the one part between the strip and
 *     the dock that grows, and moves neither. A SWITCH of boards is the board control's, with its own lock.
 * Every other entry (the meters in the dock, a group inside a pane, the boxes) is the window's record, as ever.
 * PTT, Lock, the voice keyer, the CW keys and send line, VOX, Split, Tune and Stop TX are the frame's own strip and
 * dock: on no board, in no list.
 */
export function useRadioBoardInUse<P extends string>(opts: {
  screen: 'phone' | 'cw'
  framed: boolean
  onAir: boolean
  contestRunning: boolean
  /** The ⊞ entries that are one pane of the board each, and that pane's widget id. */
  paneOfTick: Readonly<Partial<Record<P, string>>>
  /** The ⊞ entries that are the window's record and change what head widgets draw, and those widgets: refused on
   *  the air while one of them stands in the head on screen. */
  headOfTick?: Readonly<Partial<Record<P, readonly string[]>>>
  /** The factory board's name in the copy's line. */
  from: string
}) {
  const { screen, framed, paneOfTick } = opts
  const inUse = useBoardInUse(screen)
  const own = framed && inUse && !isFactoryBoardId(inUse.id) ? inUse : null
  const ownLive = useRef(own)
  ownLive.current = own
  // THE SCREEN'S SIMPLE BOARD (features/widgets/factoryBoards) IS A FACTORY BOARD DRAWN AS IT IS: its ⊞ ticks read
  // the board, as an own board's do, and it is never changed: the first tick makes the operator's own board from it.
  const fixed = framed && inUse && isSimpleBoardId(screen, inUse.id) ? inUse : null
  const fixedLive = useRef(fixed)
  fixedLive.current = fixed
  /** The board whose own widgets are what is on screen: the operator's own, or the Simple board. */
  const asStored = own ?? fixed
  const [unlocked, setUnlocked] = useState(false)
  useEffect(() => {
    if (!opts.contestRunning) setUnlocked(false)
  }, [opts.contestRunning])
  const lock: BoardLock = opts.onAir ? 'air' : opts.contestRunning && !unlocked ? 'contest' : null
  /** The cockpit's, set on every render once it can work the factory board out: the factory board on screen with one
   *  entry flipped, or null where the flip changes nothing on it. */
  const factoryWith = useRef<(flip: RadioFlip<P>, on: boolean) => Board | null>(() => null)
  const editOwn = (edit: (board: Board, ctx: EditContext) => EditResult) => {
    const id = ownLive.current?.id
    if (id) editOwnBoard(screen, id, edit)
  }
  // The place's lock, for whatever is pressed later than it was offered (features/widgets/boardLocks).
  usePlaceLock(screen, framed ? lock : null)
  /** The cockpit's, set on every render: the board the frame draws now (what the head on screen is read from). */
  const drawn = useRef<Board | null>(null)
  /** The edit one entry makes to a board of the operator's own: on where the factory board has it (a head widget in
   *  the head), off at every size. */
  const editOf = (widget: string, on: boolean) => (b: Board, ctx: EditContext): EditResult => {
    if (!on) return removeWidget(b, widget, ctx)
    const spec = ctx.catalog.get(widget)
    return addWidget(b, widget, ctx, spec && mayStandInHead(spec) && inFactoryHead(screen, widget) ? 'head' : 'canvas')
  }
  /** Whether a record's entry draws into a widget of the head on screen (`headOfTick`). */
  const drawsInHead = (tick: P): boolean => {
    const widgets = opts.headOfTick?.[tick]
    return widgets != null && drawn.current != null && widgets.some((w) => boardHeadHas(drawn.current!, w))
  }
  /** Whether one entry flipped would change THE HEAD ON SCREEN: read from the board in use, own or factory, and so
   *  true for a record's entry too where its pane stands in the head (the Receiver's and Transmitter's in Console),
   *  or where it draws into a head widget (`headOfTick`: Band activity's markers on the VFOs). */
  const headWouldChange = (flip: RadioFlip<P>, on: boolean): boolean => {
    if ('tick' in flip && drawsInHead(flip.tick)) return true
    const mine = ownLive.current
    if (mine) {
      const widget = 'tick' in flip ? paneOfTick[flip.tick] : flip.readout
      if (widget == null) return false
      const next = editOf(widget, on)(mine, boardEditContext(screen))
      return next.ok && !sameHead(next.board, mine)
    }
    const simple = fixedLive.current
    if (simple) {
      const widget = 'tick' in flip ? paneOfTick[flip.tick] : flip.readout
      if (widget == null) return false
      const next = editOf(widget, on)(simple, boardEditContext(screen))
      return next.ok && !sameHead(next.board, simple)
    }
    const next = factoryWith.current(flip, on)
    return next != null && drawn.current != null && !sameHead(next, drawn.current)
  }
  /** One entry of the board changed. True where the board took it (or refused it, on the air); false where it is the
   *  window's record's to take. THE FIRST CHANGE OF A CANVAS PANE ON THE AIR, OR UNDER A CONTEST, STILL MAKES THE COPY
   *  AND SHOWS IT (the operator's ruling): the head is the same across that switch, which is all the lock protects. */
  const change = (flip: RadioFlip<P>, on: boolean): boolean => {
    if (!framed) return false
    if (opts.onAir && headWouldChange(flip, on)) {
      refuseLocked('air')
      return true
    }
    const widget = 'tick' in flip ? paneOfTick[flip.tick] : flip.readout
    if (widget == null) return false
    if (ownLive.current) {
      editOwn(editOf(widget, on))
      return true
    }
    // The Simple board with one pane ticked: the edit engine's own add or remove on the board as stored, saved as a
    // board of the operator's own named after it. A tick it refuses (nothing to add or take off) makes no copy.
    const simple = fixedLive.current
    if (simple) {
      const next = editOf(widget, on)(simple, boardEditContext(screen))
      if (next.ok && next.board !== simple) makeOwnBoard({ place: screen, home: screen, changed: next.board, from: t('layout.simple'), lock: () => placeLock(screen) })
      return true
    }
    const changed = factoryWith.current(flip, on)
    if (!changed) return false
    makeOwnBoard({ place: screen, home: screen, changed, from: opts.from, name: t('boards.name.blank'), lock: () => placeLock(screen) })
    return true
  }
  return {
    own,
    /** The screen's Simple board, while it is the one on screen (drawn as stored): else null. */
    fixed,
    lock,
    unlock: () => setUnlocked(true),
    factoryWith,
    drawn,
    change,
    /** ⊞ Undo: refused on the air where an entry it flips draws into the head on screen (Band activity), else the
     *  record's Undo as ever. */
    undo: (flips: readonly P[] | undefined, undo: () => void) => {
      if (opts.onAir && (flips ?? []).some(drawsInHead)) return refuseLocked('air')
      undo()
    },
    /** A panel record's api with the board's own entries read from the board in use and written to it. */
    api: <A extends { stateOf: (id: P) => PanelState; setPanelState: (id: P, s: PanelState) => void }>(api: A): A =>
      framed
        ? {
            ...api,
            stateOf: (id: P) => {
              const widget = paneOfTick[id]
              return asStored && widget != null ? (boardHas(asStored, widget) ? 'docked' : 'removed') : api.stateOf(id)
            },
            setPanelState: (id: P, s: PanelState) => {
              if (!change({ tick: id }, s !== 'removed')) api.setPanelState(id, s)
            },
          }
        : api,
    /** The readouts' ⊞ entries: on an own board each says whether the board holds it. */
    readoutItems: <I extends { id: string; state: PanelState }>(items: readonly I[]): I[] =>
      items.map((it) => {
        const w = readoutOf(it.id)
        return asStored && w ? { ...it, state: boardHas(asStored, w) ? ('docked' as const) : ('removed' as const) } : it
      }),
  }
}

/** Whether a widget stands in a board's head, at any size. */
const boardHeadHas = (board: Board, widget: string): boolean => Object.values(board.head ?? {}).some((l) => l.cells.some((c) => c.items.some((i) => i.widget === widget)))

/** Whether a widget stands in the head of a screen's factory board, at any size and in any arrangement. */
function inFactoryHead(screen: 'phone' | 'cw', widget: string): boolean {
  const base = screen === 'phone' ? PHONE_BOARD : CW_BOARD
  return RADIO_ARRANGEMENTS.some((a) => boardHeadHas(radioBoardArranged(base, a), widget))
}

/** The board tools in the shell's second row (see the header). */
export function RadioBoardTools({
  active,
  panels,
  arrangement,
  onArrangement,
  arranged = true,
  control,
}: {
  active: boolean
  panels?: ReactNode
  arrangement?: RadioArrangement
  onArrangement?: (a: RadioArrangement) => void
  /** False while a board of the operator's own is on screen: no arrangement of the factory board is the one shown. */
  arranged?: boolean
  /** The board control (components/BoardControl), after the factory board's arrangements. */
  control?: ReactNode
}) {
  const slot = useShellSlot('boardTools', active)
  if (!slot.el) return null
  const pick = (a: RadioArrangement, label: string, title: string) => (
    <button type="button" className={`clt-opt${arranged && arrangement === a ? ' active' : ''}`} aria-pressed={arranged && arrangement === a} onClick={() => onArrangement?.(a)} title={title}>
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
      {control}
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
 *  sibling's box; re-read on every resize of the frame or a part of it, and on every scroll. */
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
    // Every part of the frame: a head that grows moves the strip, and on a small window, where the frame scrolls,
    // neither the frame nor the canvas changes its size with it.
    for (const part of frame.children) ro?.observe(part)
    return () => {
      frame.removeEventListener('scroll', apply)
      ro?.disconnect()
      el.style.removeProperty('--radio-form-room')
    }
  }, [ref, open])
}

/** The log form's place in a Phone or CW dock (see the header). `screen`: whose open form is remembered. `pinned`: the form stays open (a contest's entry
 *  strip is the whole form). `aside`: what the log line's Enter does, first in the cell (Phone's Enter Sends Message
 *  plate: Enter in the contest strip plays a message, which keys the rig). Shown in the one-row dock only: stacked or
 *  folded, radioScreen.css hides it here and the plate stands in the keys row, which the strip parks in view.
 *
 *  A CONTACT STARTED IN THE FOLDED LINE IS MARKED ON THE FORM KEY (#737): the line has no Start button, so the key reads
 *  the start time in the room its own word had. `screen` is the draft the cockpit's form keeps (`LogEntry` `draft`). */
export function RadioDockLog({ screen, pinned = false, aside, children }: { screen: 'phone' | 'cw'; pinned?: boolean; aside?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useLogFormOpen(screen)
  const ref = useRef<HTMLDivElement>(null)
  const form = open || pinned ? 'open' : 'line'
  useFormRoom(ref, form === 'open')
  const waiting = useWaitingContacts().get(screen)
  const started = form === 'line' && waiting?.startedUnix != null ? { call: waiting.call, time: new Date(waiting.startedUnix * 1000).toISOString().slice(11, 16) } : null
  const startedTitle = started ? t('radio.dock.form.startedTitle', { call: started.call, time: started.time }) : undefined
  return (
    <div className="radio-dock-log" data-form={form} ref={ref}>
      {aside}
      <div className="radio-dock-form">{children}</div>
      {form === 'open' && <span className="radio-dock-formnote">{t('radio.dock.form.openNote')}</span>}
      <button
        type="button"
        className="radio-dock-formbtn"
        data-started={started ? '' : undefined}
        aria-label={startedTitle}
        aria-expanded={form === 'open'}
        disabled={pinned}
        onClick={() => setOpen(!open)}
        title={startedTitle ?? (pinned ? t('radio.dock.form.pinned') : form === 'open' ? t('radio.dock.form.close') : t('operate.dock.form.title'))}
      >
        <span className="radio-dock-formfaces">
          <span {...(started ? { 'data-off': '', 'aria-hidden': true } : {})}>{t('operate.dock.form.label')}</span>
          <span {...(started ? {} : { 'data-off': '', 'aria-hidden': true })}>{`${started?.time ?? '00:00'} ▴`}</span>
        </span>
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
  // CW's dock in the Simple layout (see the header): the same children, the keys across the whole first row.
  const simple = useSimpleForm() && form === 'cw' && !stack
  return (
    <div
      className={`cockpit-txdock radio-dock${form === 'cw' ? ' radio-dock-cw' : ''}${simple ? ' radio-dock-cw-simple' : ''}${stack ? ' radio-dock-stack' : ''}${className ? ` ${className}` : ''}`}
      data-dock-form={simple ? 'simple' : undefined}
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
          <span className="ph-keyer-fold-label">{t('phone.pane.voiceKeyer.title')}</span>
        </button>
      )}
      {open && children}
    </div>
  )
}

/** ⋯ Radio's face before its word: an ellipsis. */
const RADIO_MORE = '⋯'

/** THE ONE-LINE RADIO HEAD of a Phone or CW Simple board (see the header): the cockpit's own controls, each handed
 *  in as the element the cockpit built from its own state and handlers, in the screens' order (band first, then
 *  mode), and ⋯ Radio at the right end; below md, two rows from the frame's width class. `drawer`: the head panes the
 *  board does not hold, by id, each the cockpit's own element for that pane; an element is drawn in the drawer only,
 *  never twice. */
export function RadioHeadLine({ band, mode, dial, meter, extra, drawer }: { band: ReactNode; mode: ReactNode; dial: ReactNode; meter?: ReactNode; extra?: ReactNode; drawer: ReadonlyArray<readonly [id: string, pane: ReactNode]> }) {
  const sheets = useFrameSheets()
  const drawerId = useSheetDomId()
  useSheetOwner('radio')
  const { tier } = useFrameInfo()
  const rows = radioLineRows(tier)
  const panes = drawer.filter(([, pane]) => pane != null && pane !== false)
  const lead = (
    <>
      <div className="radio-head-band">{band}</div>
      <div className="radio-head-mode">{mode}</div>
      <div className="radio-head-dial">{dial}</div>
    </>
  )
  const rest = (
    <>
      {meter != null && <div className="radio-head-meter">{meter}</div>}
      {extra}
      <span className="radio-head-spring" />
      <SheetButton sheet="radio" controls={drawerId} className="radio-head-more" title={t('simple.radio.title')}>
        <span aria-hidden="true">{RADIO_MORE}</span>
        {t('simple.radio.label')}
      </SheetButton>
    </>
  )
  return (
    <div className="radio-head" data-rows={rows}>
      {rows === 1 ? (
        <>
          {lead}
          {rest}
        </>
      ) : (
        <>
          <div className="radio-head-row">{lead}</div>
          <div className="radio-head-row">{rest}</div>
        </>
      )}
      {sheets.open === 'radio' && (
        <CanvasDrawer id={drawerId} label={t('simple.radio.aria')} className="radio-drawer">
          {panes.map(([id, pane]) => (
            <div key={id} className="radio-drawer-pane" data-pane={id}>
              <Fragment>{pane}</Fragment>
            </div>
          ))}
        </CanvasDrawer>
      )}
    </div>
  )
}
