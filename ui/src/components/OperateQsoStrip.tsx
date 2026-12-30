import { FtStopControl } from './FtStopControl'
// ⚠️ THIS FILE IS **PARTIAL** ON THE i18n LIST (i18n/hardcoded-strings.test.ts), and the part
// that is deferred is deliberate: STOP TX, TUNE, ATU and the TX On/Off tooltip stay written
// here. The first three cut or key a carrier — Stop TX and Tune are on this cockpit's
// stop-line census (features/panelState.ts), ATU keys the rig's own tuning carrier exactly as
// SetupHealth's Prove TX does — and the fourth is the control whose wording states the abort
// semantics ("an FT over already in flight finishes"). Transmit-path controls and their
// accessible names move in their own batch, with the stop-line sweeps re-run. Everything else
// in this strip is migrated.
//
// The readings are all data: the sequencer state, the DX call, the report, the message on the
// air, the rig's mode and filter width, and every count.
//
// FT'S TRANSMIT STRIP AS FIXED CELLS. What this module guarantees:
//   · EVERY CELL HAS A WIDTH THAT DOES NOT DEPEND ON STATE. ARM (TX On/Off · Tune · ATU · Stop TX ·
//     Hold Tx), ROLE (Call CQ | S&P), STATE (the TX state, the sequencer, the call, the report, the
//     attempts, ↻ Resend at its right edge), MESSAGE (what goes out), FREE TEXT (the box flexes
//     between two bounds, Send fixed), PERIOD (period · Skip Tx1 · the countdown), NOTE (one line,
//     the highest of the alarms and notes) and METERS. A label that changes with state (TX On/Off,
//     ATU/ATU ON, the period, the countdown) is drawn with every face it can show stacked in one
//     grid cell, so the control is the widest face's width always (`Faces`). Overflow is an
//     ellipsis inside a cell, never growth.
//   · THE LINES ARE DECIDED LIVE FROM THE CELLS' FIXED WIDTHS (`fitForm`): the first form, one line
//     before two before three, whose every line fits the strip. Those widths change with the language,
//     the text size and the window, never with state, so no contact, alarm or key-down can add or
//     remove a line. The lines are explicit rows that never wrap, and every cell is drawn in every
//     state, so no state can change a line's height.
//   · LINE 1 ALWAYS OPENS WITH THE ARM CELL, so nothing that changes with the contact stands before
//     Stop TX, and ATU is always drawn (disabled, with its reason, where the radio reports no tuner),
//     so Stop TX's left edge does not depend on the rig. Line 1 is the line that parks.
//   · NOTHING HERE CHANGES WHAT IS SENT OR WHEN: every control keeps the handler it had.
//   · THE SIMPLE LAYOUT HAS ITS OWN TWO FORMS (`simple`, `simpleTwo`), CHOSEN IN CODE FROM THE LAYOUT AND THE FRAME'S
//     WIDTH CLASS (features/boards/simpleForm), never from a board. ONE LINE: the ARM cell exactly as Full draws it
//     (the same element, order, faces and handlers, so Stop TX's left edge is where Full's is), the role, the
//     rotator's cell where a rotator is set up (always drawn: its own Stop rotation must not need a press), the
//     short state, the message-and-note cell (an alarm always has a place on the line), and ⋯. Behind ⋯, in a sheet
//     under the strip and over the canvas: the free text and Send, the period, Skip Tx1, the countdown, Drive and
//     the amplifier's controls: Full's own cells, the same elements with the same handlers. The TX meters are the
//     dock's in these forms. They are decided the way Full's are, from fixed widths (`fitSimpleForm`), and where
//     neither fits the strip is Full's `four` or `five`, with Drive and the amplifier's controls on a last line of
//     their own (the dock keeps the meters there, and there is no ⋯ to hold them). FULL'S FORMS, `stripLines` AND `fitForm` ARE NOT TOUCHED BY
//     ANY OF THIS: in the Full layout the strip takes the branches it always took and draws the same tree.
//   · THE GUIDED BOARD DRAWS FEWER CELLS (`guided`, the operator's picks, 2026-12-16), in the same forms fitted to what
//     is left (`GUIDED_DROPS`): no state cell (the contact card says it in words), no free text, Hold Tx or S&P (behind
//     the dock's Tx messages key, `FtTuckedControls`) and no ATU (in ⋯ Radio, `FtAtuButton`), so Stop TX's left edge
//     still does not depend on the rig. TX On/Off, Tune, Stop TX and Call CQ open line 1 as on every board. The set
//     of cells is the board's, never the state's. Every other board draws exactly what it drew.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { t } from '../i18n'
import { catSaysTxOff } from '../features/catDetail'
import { dismissTxAlarm, requestWindowAttention } from '../api'
import type { AppSnapshot, ModeRequest, QsoStatus, RadioStatus, TxAlarm } from '../types'
import { isOnAir } from '../types'
import { modeMismatch } from '../shell/ShellBars'
import { RadioTuneNote, tuneNoteWords } from './RadioTuneNote'
import { Faces, FtAtuButton } from './FtAtuButton'
import { upperTyped } from '../typedInput'
import { AlarmWords, alarmWords, useCriticalLane } from './TxAlarmBanner'
import { withErrorToast } from '../toast'
import type { StatusItem } from '../status'
import { useFrameInfo } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import { classifyViewport, useViewportClass, useViewportSize } from '../useViewport'
import { useSimpleForm } from '../features/boards/simpleForm'
import { useFrameSheets } from '../features/boards/frameSheets'
import { AnchoredSheet, SheetButton, useSheetDomId, useSheetOwner } from './FrameSheet'
import { txOtherDialWords } from '../features/txOtherDial'
import { noPowerWords } from '../features/noPower'
import './ftStrip.css'

/** `TX` on the now-sending label and `AUTO-CQ` on the run pill are annunciator tokens, not
 *  words — `CQ` is a Q-code, and the word joiners keep the pill from breaking mid-token in a
 *  narrow strip. Named so the catalog guard can see they were a decision. `RX` and `TX` are the
 *  short state cell's annunciators, as on a rig's own display. */
const TX_LABEL = 'TX'
const AUTO_CQ_BADGE = 'AUTO⁠-⁠CQ'
const RX_SHORT = 'RX'
const TX_SHORT = 'TX'
/** The short state cell's three words, stacked (`Faces`): the call beside them starts at one place in every state. */
const shortCapFaces = () => [TX_SHORT, RX_SHORT, t('operate.strip.stateShort.off')]
/** The note cell's count of what else is waiting, a token like the alarm cell's "+N". */
const moreToken = (n: number) => `+${n}`
/** The face of the Simple strip's sheet button: an ellipsis, named by its label. */
const MORE_FACE = '⋯'

/** Below this the rig's RX filter is too narrow for an FT8/FT4 window and decodes are being
 * thrown away wholesale — a CW or RTTY filter left in, or a SmartSDR slice narrowed at the
 * radio. Deliberately NOT set at the SSB 2.4 kHz mark: a 2.4 kHz filter is the ordinary,
 * perfectly good case and flagging it would nag every station on every band. 1 kHz is where the
 * loss stops being a matter of taste. */
const NARROW_FILTER_HZ = 1000

/** The strip's arrangement: `wide` one line (the message and the note in cells of their own), `shared` one line with
 *  the message and the note in one cell, `one` one line without the message (the short state), `two` two lines with
 *  the meters ending the second, `twoOwn` two lines and the meters on a line of their own, `three` three lines,
 *  `four` four lines (the ARM cell alone on the first: a small window at a large zoom, in a long language or at Larger
 *  text), `five` five lines (the free-text cell alone too: where even the short state and the free text do not share
 *  a line, 780×438 at the app's 175 %). */
export type StripForm = 'wide' | 'shared' | 'one' | 'two' | 'twoOwn' | 'three' | 'four' | 'five'

/** The forms, the one the strip prefers first: fewer lines, then more words. */
const FORMS: readonly StripForm[] = ['wide', 'shared', 'one', 'two', 'twoOwn', 'three', 'four', 'five']

/** The form before the strip is measured (its first paint, or a host nothing lays out): by the frame's width class.
 *  Pure: the class is all it reads. Before any class the strip is drawn in its widest form. */
export function stripForm(tier: BoardTier | null): StripForm {
  switch (tier) {
    case 'xs':
      return 'three'
    case 'sm':
    case 'md':
      return 'two'
    case 'lg':
      return 'shared'
    default:
      return 'wide'
  }
}

type CellId = 'arm' | 'role' | 'state' | 'msg' | 'free' | 'period' | 'note' | 'msgnote' | 'meters' | 'rotor'

/** The cells of each line, in order, per form. `meters`: the strip draws the meters (the frame option on, and no dock
 *  drawing them): they end a one-line form and the second line of `two`, and take a last line of their own under the
 *  others from `twoOwn` on: a line set by the host and the measured widths, never by state. The ROTOR cell (where the
 *  host draws its rotator strip here) stands right of the role (Call CQ | S&P) on the first line up to `twoOwn`, and on
 *  a last line of its own below the others from `three` on, which is not drawn while the rotator strip draws nothing
 *  (ftStrip.css). It is measured as drawn and never clipped (clipped, its own Stop rotation button could not be
 *  reached). Its width is the rotator's, not the contact's: a rotator coming on line (or its point-at button) can
 *  change the form, once. */
export function stripLines(form: StripForm, meters: boolean, rotor = false): CellId[][] {
  const m: CellId[] = meters ? ['meters'] : []
  const r: CellId[] = rotor ? ['rotor'] : []
  const own: CellId[][] = [...(meters ? [['meters'] as CellId[]] : []), ...(rotor ? [['rotor'] as CellId[]] : [])]
  switch (form) {
    case 'wide':
      return [['arm', 'role', ...r, 'state', 'msg', 'free', 'period', 'note', ...m]]
    case 'shared':
      return [['arm', 'role', ...r, 'state', 'msgnote', 'free', 'period', ...m]]
    case 'one':
      return [['arm', 'role', ...r, 'state', 'free', 'period', 'note', ...m]]
    case 'two':
      return [['arm', 'role', ...r, 'note'], ['state', 'free', 'period', ...m]]
    case 'twoOwn':
      return [['arm', 'role', ...r, 'note'], ['state', 'free', 'period'], ...(meters ? [['meters'] as CellId[]] : [])]
    case 'three':
      return [['arm', 'role'], ['note', 'state'], ['free', 'period'], ...own]
    case 'four':
      return [['arm'], ['role', 'note'], ['state', 'free'], ['period'], ...own]
    case 'five':
      return [['arm'], ['role', 'note'], ['state'], ['free'], ['period'], ...own]
  }
}

/** What the strip's form is decided from, all in rendered px: the lines' room, the gap between cells, and every
 *  cell's width that no state can change. ARM, ROLE, FREE TEXT, PERIOD and METERS are their drawn widths (every label
 *  the widest of its faces; the free-text cell as with its box at its full width, however it is drawn; `freeGive` is
 *  what the box can give way, down to its floor); STATE, MESSAGE and the note's floors are the fixed widths ftStrip.css gives them (the short
 *  state cell's is its pieces' rooms), read off the strip's ruler in the strip's own fonts. */
export interface StripWidths {
  room: number
  gap: number
  arm: number
  role: number
  free: number
  freeGive: number
  period: number
  meters: number
  rotor: number
  state: number
  stateShort: number
  msg: number
  note: number
  noteTight: number
}

/** THE STRIP'S FORM, DECIDED LIVE: the first of `FORMS` whose every line fits the room. Every width it reads is set
 *  by the language, the text size and the window, never by state, so a contact, an alarm or a key-down cannot change
 *  the form. In the forms with the short state cell THE FREE-TEXT BOX GIVES WAY BEFORE A LINE IS ADDED: the room the
 *  whole callsign takes there comes out of the box, not out of the panes below the strip. Nothing fits (a window narrower than every form): the five-line form, whose lines are the shortest. */
export function fitForm(w: StripWidths, meters: boolean, rotor = false, drop: readonly CellId[] = []): StripForm {
  const width = (form: StripForm, id: CellId): number => {
    switch (id) {
      case 'state':
        return form === 'wide' || form === 'shared' ? w.state : w.stateShort
      case 'msg':
      case 'msgnote':
        return w.msg
      case 'note':
        return form === 'wide' || form === 'one' ? w.note : w.noteTight
      case 'free':
        return form === 'wide' || form === 'shared' ? w.free : w.free - w.freeGive
      default:
        return w[id]
    }
  }
  const fits = (form: StripForm) =>
    dropCells(stripLines(form, meters, rotor), drop).every((line) => line.reduce((sum, id) => sum + width(form, id), 0) + w.gap * (line.length - 1) <= w.room + 0.5)
  return FORMS.find(fits) ?? 'five'
}

/** The lines without the cells a host does not draw (the Guided board's, `GUIDED_DROPS`), and without a line left empty. */
export function dropCells<C extends string>(lines: C[][], drop: readonly string[]): C[][] {
  if (drop.length === 0) return lines
  return lines.map((line) => line.filter((c) => !drop.includes(c))).filter((line) => line.length > 0)
}
/** The cells the Guided board's strip does not draw: the state (the RX line) and the free text (behind the dock's key). */
export const GUIDED_DROPS: readonly CellId[] = ['state', 'free']
const NO_DROPS: readonly CellId[] = []

/** THE SIMPLE LAYOUT'S FORMS (see the header): `simple` one line; `simpleTwo` two (a long language, Larger text, or
 *  a wide rotator cell), the contact's cells on the second. */
export type SimpleStripForm = 'simple' | 'simpleTwo'
export const SIMPLE_FORMS: readonly SimpleStripForm[] = ['simple', 'simpleTwo']
/** Whatever the strip is drawn in: one of Full's forms, or one of Simple's. */
export type AnyStripForm = StripForm | SimpleStripForm
const isSimpleForm = (form: AnyStripForm): form is SimpleStripForm => form === 'simple' || form === 'simpleTwo'

type SimpleCellId = CellId | 'more'

/** The cells of each line of a Simple form, in order. LINE 1 OPENS WITH THE ARM CELL in both, and the rotator's cell
 *  (where the host draws one) and ⋯ are on line 1 in both, so neither is ever a press or a line away. */
export function simpleStripLines(form: SimpleStripForm, rotor = false): SimpleCellId[][] {
  const r: SimpleCellId[] = rotor ? ['rotor'] : []
  return form === 'simple' ? [['arm', 'role', ...r, 'state', 'msgnote', 'more']] : [['arm', 'role', ...r, 'more'], ['state', 'msgnote']]
}

/** What a Simple form is decided from, in rendered px: as `StripWidths`, for the cells the Simple line holds. `msg`
 *  is the message-and-note cell's floor (it takes what the line leaves over it), `more` the ⋯ cell's fixed width. */
export interface SimpleStripWidths {
  room: number
  gap: number
  arm: number
  role: number
  rotor: number
  stateShort: number
  msg: number
  more: number
}

/** THE SIMPLE FORM, DECIDED LIVE, as `fitForm` decides Full's: the first of `SIMPLE_FORMS` whose every line fits.
 *  Every width it reads is set by the language, the text size, the window and the rotator's setup, never by a
 *  contact, an alarm or a key-down. Neither fits: null, and the strip is drawn in Full's last resorts. */
export function fitSimpleForm(w: SimpleStripWidths, rotor = false, drop: readonly CellId[] = []): SimpleStripForm | null {
  const width = (id: SimpleCellId): number => (id === 'state' ? w.stateShort : id === 'msgnote' ? w.msg : id === 'arm' ? w.arm : id === 'role' ? w.role : id === 'rotor' ? w.rotor : id === 'more' ? w.more : 0)
  const fits = (form: SimpleStripForm) => dropCells(simpleStripLines(form, rotor), drop).every((line) => line.reduce((sum, id) => sum + width(id), 0) + w.gap * (line.length - 1) <= w.room + 0.5)
  return SIMPLE_FORMS.find(fits) ?? null
}

/** The Simple cells' widths as drawn now, or null where nothing is laid out. The ARM, role and rotator cells are on
 *  a line in every form the Simple layout can draw (its own two, and Full's `four` and `five`); the rest are read
 *  off the ruler, so the fit can be re-decided from any of them. */
function measureSimpleStrip(strip: HTMLElement): SimpleStripWidths | null {
  const line = strip.querySelector<HTMLElement>(':scope > .ftstrip-line')
  const ruler = strip.querySelector<HTMLElement>(':scope > .ftstrip-ruler')
  if (!line || !ruler || line.offsetWidth < 2) return null
  const lineBox = line.getBoundingClientRect()
  const cz = (strip as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom
  const z = typeof cz === 'number' && cz > 0 ? cz : lineBox.width / line.offsetWidth
  const px = (v: string) => (parseFloat(v) || 0) * z
  const cell = (id: SimpleCellId) => strip.querySelector<HTMLElement>(`:scope > .ftstrip-line > [data-cell="${id}"]`)
  const outer = (e: HTMLElement | null) => {
    if (!e) return 0
    const cs = getComputedStyle(e)
    return e.getBoundingClientRect().width + px(cs.marginLeft) + px(cs.marginRight)
  }
  const arm = cell('arm')
  const role = cell('role')
  if (!arm || !role) return null
  const rule = (k: string) => ruler.querySelector<HTMLElement>(`[data-w="${k}"]`)?.getBoundingClientRect().width ?? 0
  return { room: lineBox.width, gap: px(getComputedStyle(line).columnGap), arm: outer(arm), role: outer(role), rotor: outer(cell('rotor')), stateShort: rule('stateShort'), msg: rule('msgSimple'), more: rule('more') }
}

/** The Simple layout's fit, live (`on`: the layout is Simple at this width). `'none'`: neither Simple form fits.
 *  Before the strip is first measured: the one-line form. Off, it reads and watches nothing. The rotator's width,
 *  once seen, is held, for `useStripForm`'s reason. */
function useSimpleStripFit(ref: RefObject<HTMLElement | null>, on: boolean, rotor: boolean, drop: readonly CellId[]): SimpleStripForm | 'none' | null {
  const [live, setLive] = useState<SimpleStripForm | 'none' | null>(null)
  const rotorSeen = useRef(0)
  if (!rotor || !on) rotorSeen.current = 0
  const decide = () => {
    const strip = on ? ref.current : null
    const w = strip && measureSimpleStrip(strip)
    if (!w) return
    rotorSeen.current = Math.max(rotorSeen.current, w.rotor)
    const form = fitSimpleForm({ ...w, rotor: rotorSeen.current }, rotor, drop) ?? 'none'
    setLive((cur) => (cur === form ? cur : form))
  }
  const decideRef = useRef(decide)
  decideRef.current = decide
  useLayoutEffect(() => decideRef.current())
  useLayoutEffect(() => {
    const strip = ref.current
    if (!on || !strip || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => decideRef.current())
    ro.observe(strip)
    for (const cell of strip.querySelectorAll(':scope > .ftstrip-line > [data-cell]')) ro.observe(cell)
    return () => ro.disconnect()
  })
  return on ? (live ?? 'simple') : null
}

/** The strip's widths as drawn now, or null where nothing is laid out (a keep-alive host under [hidden], jsdom). */
function measureStrip(strip: HTMLElement): StripWidths | null {
  const line = strip.querySelector<HTMLElement>(':scope > .ftstrip-line')
  const ruler = strip.querySelector<HTMLElement>(':scope > .ftstrip-ruler')
  if (!line || !ruler || line.offsetWidth < 2) return null
  const lineBox = line.getBoundingClientRect()
  // Computed lengths are layout px and boxes rendered px: the strip's own zoom where the engine reports it.
  const cz = (strip as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom
  const z = typeof cz === 'number' && cz > 0 ? cz : lineBox.width / line.offsetWidth
  const px = (v: string) => (parseFloat(v) || 0) * z
  const cell = (id: CellId) => strip.querySelector<HTMLElement>(`:scope > .ftstrip-line > [data-cell="${id}"]`)
  const outer = (e: HTMLElement | null) => {
    if (!e) return 0
    const cs = getComputedStyle(e)
    return e.getBoundingClientRect().width + px(cs.marginLeft) + px(cs.marginRight)
  }
  const arm = cell('arm')
  const role = cell('role')
  const free = cell('free')
  const period = cell('period')
  // The free-text cell is on a line in every form but the Guided board's, which draws none (`GUIDED_DROPS`).
  if (!arm || !role || !period) return null
  const rule = (k: string) => ruler.querySelector<HTMLElement>(`[data-w="${k}"]`)?.getBoundingClientRect().width ?? 0
  return {
    room: lineBox.width,
    gap: px(getComputedStyle(line).columnGap),
    arm: outer(arm),
    role: outer(role),
    // Its box at its full width and its buttons, each with a gap before it. Never the cell as drawn: a cell already
    // giving way measures less than it holds, so a form too long for its line would read as one that fits.
    free: free ? [...free.querySelectorAll(':scope > button')].reduce((sum, b) => sum + b.getBoundingClientRect().width + px(getComputedStyle(free).columnGap), rule('freeBox')) : 0,
    freeGive: free ? rule('freeBox') - rule('freeFloor') : 0,
    period: outer(period),
    meters: outer(cell('meters')),
    rotor: outer(cell('rotor')),
    state: rule('state'),
    stateShort: rule('stateShort'),
    msg: rule('msg'),
    note: rule('note'),
    noteTight: rule('noteTight'),
  }
}

/** The strip's form: `fitForm` on the widths as drawn, re-decided on every render and on every resize of the strip OR
 *  OF ANY CELL IT MEASURES (the rotator strip fills in from its own poll and re-renders only itself, so its cell grows
 *  with no render of the strip); the width class's guess (`stripForm`) until the strip is first measured. A strip that
 *  cannot be measured keeps the form it had. */
function useStripForm(ref: RefObject<HTMLElement | null>, guess: StripForm, meters: boolean, rotor: boolean, drop: readonly CellId[]): StripForm {
  const [live, setLive] = useState<StripForm | null>(null)
  // THE ROTOR'S WIDTH, ONCE SEEN, IS HELD. A form change moves the rotor cell to another line, and React remounts what it
  // holds: the rotator strip starts again empty until its own poll answers, so measured as it stands the cell was 0,
  // the fit took the shorter form back, the cell moved again, and the form flipped with every poll (caught mid-cycle,
  // the one-line form stood with the rotor cut). Held, the rotor can change the form once, as its width is the
  // rotator's and never the contact's. Let go when the host draws no rotor.
  const rotorSeen = useRef(0)
  if (!rotor) rotorSeen.current = 0
  const decide = useCallback(() => {
    const strip = ref.current
    const w = strip && measureStrip(strip)
    if (!w) return
    rotorSeen.current = Math.max(rotorSeen.current, w.rotor)
    const form = fitForm({ ...w, rotor: rotorSeen.current }, meters, rotor, drop)
    setLive((cur) => (cur === form ? cur : form))
  }, [ref, meters, rotor, drop])
  useLayoutEffect(decide)
  // One observer for the strip's life; what it watches is set again after every render, since a form change moves the
  // cells to other lines (new elements).
  const observer = useRef<ResizeObserver | null>(null)
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => decideRef.current())
    observer.current = ro
    return () => {
      ro.disconnect()
      observer.current = null
    }
  }, [])
  const decideRef = useRef(decide)
  decideRef.current = decide
  useLayoutEffect(() => {
    const strip = ref.current
    const ro = observer.current
    if (!strip || !ro) return
    ro.disconnect()
    ro.observe(strip)
    for (const cell of strip.querySelectorAll(':scope > .ftstrip-line > [data-cell]')) ro.observe(cell)
  })
  return live ?? guess
}

/** The frame's width class and width, read for the strip. In a board frame, the frame's own
 *  (`useFrameInfo`). Outside one (today's FT cockpit), the box the strip stands in, its nearest
 *  `<main>`, measured and classified by the same function; the window's until it is measured. */
function useStripWidth(ref: RefObject<HTMLElement | null>): { tier: BoardTier | null; width: number | null } {
  const frame = useFrameInfo()
  const winTier = useViewportClass()
  const winSize = useViewportSize()
  const [own, setOwn] = useState<number | null>(null)
  const inFrame = frame.tier != null
  useLayoutEffect(() => {
    if (inFrame) return
    const main = ref.current?.closest<HTMLElement>('main')
    if (!main || typeof ResizeObserver === 'undefined') return
    const read = () => {
      const w = main.clientWidth
      // A keep-alive host under [hidden] measures 0: keep the width it last had.
      if (w >= 2) setOwn((cur) => (cur === w ? cur : w))
    }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(main)
    return () => ro.disconnect()
  }, [ref, inFrame])
  if (inFrame) return { tier: frame.tier, width: frame.width ?? null }
  if (own != null) return { tier: classifyViewport(own), width: own }
  return { tier: winTier, width: winSize?.width ?? null }
}


/** One entry of the note cell. `level` is what its colour means: an alarm, a caution, or a note. */
export interface StripNote {
  key: string
  level: 'alarm' | 'caution' | 'info'
  /** The words, as read and announced; the full sentence on hover is `title`, else these. */
  text: string
  title?: string
  /** What the cell draws in place of the words (a chip or a button that is the note). */
  node?: ReactNode
  /** The alarm the station can dismiss from the cell. */
  alarmId?: number
}

/** THE NOTE CELL: one line, always drawn at one height, holding the highest-priority entry
 *  (`notes` comes in priority order). With more than one, a "+N" opens the whole list under the
 *  cell. Alarms are announced assertively, the rest politely. `pin` (the HOUND badge) stays drawn
 *  beside the top entry whatever stands above it: a DXpedition role that changes what the sequencer
 *  sends is never folded behind an alarm's "+N"; the words give way first (they ellipsise). */
function NoteCell({ notes, onSnap, className, cell, pin }: { notes: StripNote[]; onSnap?: (s: AppSnapshot) => void; className: string; cell: CellId; pin?: { key: string; node: ReactNode } }) {
  const [open, setOpen] = useState(false)
  const cellRef = useRef<HTMLDivElement>(null)
  const top = notes[0]
  const more = notes.length - 1
  useEffect(() => {
    if (more < 1) setOpen(false)
  }, [more])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      if (!cellRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const words = (n: StripNote) => n.node ?? n.text
  // Words that may stand alone where the room is short (`AlarmWords`; ftStrip.css drops the "+N" beside them) carry the
  // notes that wait in their own hover.
  const whole = (n: StripNote) => n.title ?? n.text
  const title = top && ((top.level === 'alarm' && top.node) || top.key === 'nopower' || top.key === 'deeplate' ? notes.map(whole).filter(Boolean).join('\n') : whole(top))
  const dismiss = (id: number) =>
    void withErrorToast(() => dismissTxAlarm(id), t('cockpit.txAlarm.dismiss.failed')).then((s) => {
      if (s) onSnap?.(s)
    })
  return (
    <div ref={cellRef} data-cell={cell} className={className} data-level={top?.level} data-note={top?.key} role="group" aria-label={t('operate.strip.note.aria')}>
      <span className="ftstrip-note-words" role={top?.level === 'alarm' ? 'alert' : 'status'} title={title}>
        {top && top.level === 'alarm' && <span aria-hidden="true">▲ </span>}
        {top && words(top)}
      </span>
      {pin && top && top.key !== pin.key && <span className="ftstrip-note-pin">{pin.node}</span>}
      {more > 0 && (
        <button
          type="button"
          className="ftstrip-note-more"
          aria-expanded={open}
          aria-label={t('operate.strip.note.more', { count: notes.length })}
          title={t('operate.strip.note.more', { count: notes.length })}
          onClick={() => setOpen((o) => !o)}
        >
          {moreToken(more)}
        </button>
      )}
      {top?.alarmId != null && (
        <button
          type="button"
          className="ftstrip-note-dismiss"
          aria-label={t('common.dismiss')}
          title={t('cockpit.txAlarm.dismiss.title')}
          onClick={() => dismiss(top.alarmId!)}
        >
          ✕
        </button>
      )}
      {open && more > 0 && (
        <ul className="ftstrip-note-list">
          {notes.map((n) => (
            <li key={n.key} data-level={n.level} title={n.title ?? n.text}>
              {words(n)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}


/** THE MESSAGE GOING OUT in the Simple forms, whole on hover: on one row, or, where that row would cut it, on two smaller
 *  ones (ftStrip.css `.two-rows`). The callsign's room (#750) came out of this cell, and an ordinary "K1ABC KD9TAW R-10" lost its
 *  report. Decided by what the row measures, before paint, and again when the cell changes width; the cell and its
 *  line stay as they are. */
function GoingOut({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [two, setTwo] = useState(false)
  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const shown = el.className
    el.classList.remove('two-rows')
    const cut = el.scrollWidth > el.clientWidth
    el.className = shown
    setTwo(cut)
  }, [])
  useLayoutEffect(measure)
  useEffect(() => {
    const cell = ref.current?.parentElement
    if (!cell || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(cell)
    return () => observer.disconnect()
  }, [measure])
  return (
    <span ref={ref} className={`cq-now-msg mono${two ? ' two-rows' : ''}`} title={text}>
      {text}
    </span>
  )
}

/** Hold Tx, as the ARM cell draws it, and behind the dock's Tx messages key on the Guided board (`FtTuckedControls`). */
function FtHoldTxButton({ radio, onSetHoldTxFreq }: { radio: RadioStatus; onSetHoldTxFreq?: (on: boolean) => void }) {
  return (
    <button
      type="button"
      className={`op-btn hold${radio.holdTxFreq ? ' on' : ''}`}
      aria-pressed={radio.holdTxFreq}
      // Named by the plain label in both states: the pressed state says the rest.
      aria-label={t('operate.strip.holdTx.label')}
      onClick={() => onSetHoldTxFreq?.(!radio.holdTxFreq)}
      title={t('operate.strip.holdTx.title')}
    >
      <Faces faces={[t('operate.strip.holdTx.label'), t('operate.strip.holdTx.on.label')]} shown={radio.holdTxFreq ? 1 : 0} />
    </button>
  )
}

/** S&P, as the role cell draws it, and behind the dock's Tx messages key on the Guided board (`FtTuckedControls`). */
function FtSandPButton({ running, noQso, noQsoWhy, onSetMode }: { running: boolean; noQso: boolean; noQsoWhy: string; onSetMode: (mode: ModeRequest) => void }) {
  return (
    <button
      type="button"
      className={`cq-role${!running ? ' active' : ''}`}
      aria-pressed={!running}
      onClick={() => onSetMode('qso-monitor')}
      disabled={noQso}
      title={noQso ? noQsoWhy : t('operate.strip.sandp.title')}
    >
      {t('operate.strip.sandp.label')}
    </button>
  )
}

/** The free text box (WSJT-X Tx5) and Send, as the strip's free-text cell draws them, and behind the dock's Tx messages
 *  key on the Guided board (`FtTuckedControls`). Its form and its submit are the host's. */
function FreeTextFields({ value, onChange, noQso, noQsoWhy }: { value: string; onChange: (v: string) => void; noQso: boolean; noQsoWhy: string }) {
  return (
    <>
      <input
        type="text"
        value={value}
        maxLength={13}
        placeholder={t('operate.strip.freetext.placeholder')}
        aria-label={t('operate.strip.freetext.aria')}
        onChange={(e) => onChange(upperTyped(e.target))}
      />
      <button type="submit" disabled={!value.trim() || noQso} title={noQso ? noQsoWhy : t('operate.strip.send.title')}>
        {t('operate.strip.send.label')}
      </button>
    </>
  )
}

/** THE GUIDED BOARD'S TUCKED CONTROLS (the operator's pick, 2026-12-16): Hold Tx, S&P and the free text box with Send,
 *  drawn behind the dock's Tx messages key with Tx1 to Tx6 (components/FtDock `tucked`) instead of in the strip. The
 *  strip's own elements with the strip's handlers and disabled rules: the role's `running` and the mode's `noQso` are
 *  read as the strip reads them. The typed text is the host's (`free`), so closing the key keeps it, as the strip
 *  keeps it. None of them stops a transmission; Stop TX, Tune, TX On/Off and Call CQ stay in the strip. */
export function FtTuckedControls({
  qso,
  contestRunning,
  radio,
  rxOnly,
  beacon,
  onSetMode,
  onSetHoldTxFreq,
  onFreetext,
  free,
  onFree,
}: Pick<Props, 'qso' | 'contestRunning' | 'radio' | 'rxOnly' | 'beacon' | 'onSetMode' | 'onSetHoldTxFreq' | 'onFreetext'> & { free: string; onFree: (v: string) => void }) {
  const running = qso?.cqRunning ?? contestRunning ?? false
  const noQso = (rxOnly ?? false) || (beacon ?? false)
  const noQsoWhy = beacon ? t('operate.strip.beacon.why') : t('operate.strip.rxOnly.why')
  return (
    <div className="ftdock-tucked">
      <div className="op-controls ftdock-tucked-btns">
        {radio && <FtHoldTxButton radio={radio} onSetHoldTxFreq={onSetHoldTxFreq} />}
        <div className="cq-roles">
          <FtSandPButton running={running} noQso={noQso} noQsoWhy={noQsoWhy} onSetMode={onSetMode} />
        </div>
      </div>
      <form
        className="cq-free ftdock-free"
        onSubmit={(e) => {
          e.preventDefault()
          const text = free.trim()
          if (!text) return
          onFreetext(text)
          onFree('')
        }}
      >
        <FreeTextFields value={free} onChange={onFree} noQso={noQso} noQsoWhy={noQsoWhy} />
      </form>
    </div>
  )
}

interface Props {
  qso: QsoStatus | null
  /** A contest's own run (`snap.fieldDay.running`): Call CQ starts it while a contest runs, and
   * the snapshot carries it there, not in `qso`. */
  contestRunning?: boolean
  /** The contest's own sequencer while a contest runs (`snap.fieldDay.state`/`.dxcall`,
   * `snap.contestTxNow`): there is no `qso` then, and the readout shows the contest's state, the
   * station it works and the over it sends — a logger's Reply to a CQ is worked there, with no
   * click on this screen (a field report). */
  contest?: { state: string; dxcall?: string | null; txNow?: string | null } | null
  /** The over on the air now (`snap.txOnAir`): the TX line shows it until it ends, ahead of the one
   * queued next, as WSJT-X's "Tx:" label does. Our 73 leaves nothing queued behind it. */
  txOnAir?: string | null
  /** Switch the sequencer role (Call CQ / Monitor S&P). */
  onSetMode: (mode: ModeRequest) => void
  /** Start a CQ run with the Tx6 row's text, as WSJT-X's CQ is its Tx6 box: a CQ word typed there
   * (CQ DX, CQ POTA …) goes out, and stays until the operator edits it away. */
  onCallCq?: () => void
  /** What Call CQ sends (the Tx6 row's text, or the contest's CQ standing in it), named in its tooltip. */
  callCqText?: string | null
  /** Re-arm the current message (re-transmit a stalled/uncopied step). */
  onResend: () => void
  /** Send in-QSO free text (WSJT-X Tx5). */
  onFreetext: (text: string) => void
  /** Log the active QSO now (inline "Log QSO" button). Absent where the frame's dock carries Log QSO:
   *  the strip then draws none. */
  onLog?: () => void
  /** How many finished contacts wait for Log QSO with Auto-log and the popup both off
   *  (`snap.logQsoWaiting`): counted on the Log button's corner, out of the layout, and Log
   *  stays live while any wait, with or without a station on screen. */
  logWaiting?: number
  /** TX controls consolidated beside CQ/S&P (operator request: one cluster,
   * no mousing to the top bar). Present only in the digital cockpit. */
  radio?: RadioStatus
  onSetTxEnabled?: (on: boolean) => void
  onSetTune?: (on: boolean) => void
  /** Run the RADIO's own built-in ATU (Phone/CW/SSTV have carried this since #19; the FT
   * cockpit missed it — operator report 2026-08-17). ALWAYS DRAWN: where the rig reports no tuner
   * (`radio.atu` null) or the host passes no handler, it is disabled and says so, so Stop TX's left
   * edge does not depend on the radio. */
  onAtuTune?: () => void
  /** Switch the radio's tuner OUT of line — "Switch tuner out" in the ATU button's menu (#344); a
   *  click always runs a tune-up. See `CockpitTxStrip`. */
  onAtuBypass?: () => void
  onHaltTx?: () => void
  onSetHoldTxFreq?: (on: boolean) => void
  /** The active tier decodes but cannot transmit. NO SHIPPED TIER IS RX-ONLY TODAY —
   * `RX_ONLY_TIERS` (types.ts) is empty, so this is always false and the mechanism is
   * dormant. It is kept because it is the lever a mode gets pinned to when its TX path
   * breaks: JT65 sat in that list for 0.19.17 only, to contain a Windows crash on Call
   * CQ. Do not re-list Q65 / MSK144 / FST4 / FST4W / JT65 / WSPR here on the strength
   * of an old comment — they all transmit.
   * The engine already refuses to arm TX or start a CQ run on an rx-only tier;
   * this disables the controls so the strip does not OFFER a run it
   * cannot make happen — the failure that made "Call CQ" on MSK144 look like it
   * was transmitting. Stop TX stays live: disarming is always allowed. */
  rxOnly?: boolean
  /** The active tier is a BEACON (WSPR / FST4W): it transmits on a schedule and
   * has no QSO sequence. Distinct from `rxOnly` — TX controls stay live, because
   * the mode does key the radio, but Call CQ / S&P / free text / Log have nothing
   * to act on. The engine refuses these entry points with a message either way;
   * this stops the strip offering them. */
  beacon?: boolean
  // NOTE: the period/Skip-Tx1 controls keep their pre-move enablement — they did NOT
  // disable on rx-only tiers outside the strip, and relocation must not change behaviour.
  /** Transmit-period control (TX AUTO / 1st / 2nd) — rendered when BOTH handlers
   *  and `radio` are present. */
  onSetTxEven?: (even: boolean) => void
  onSetTxCycleAuto?: (auto: boolean) => void
  /** Skip Tx1 (WSJT-X parity) — rendered when the handler is present. */
  skipTx1?: boolean
  onSkipTx1?: (v: boolean) => void
  /** Live next-slot countdown (seconds). */
  nextSlotSec?: number
  /** The active DXpedition badge (HOUND): one of the note cell's notes. */
  specialOpBadge?: ReactNode
  /** The rotor strip, where the host draws it in the strip: right of Call CQ | S&P, or a last line of its own. */
  rotor?: ReactNode
  /** The TX meters cell's content (the bars). Absent: no meters cell (the frame option off). */
  telemetry?: ReactNode
  /** Drive and the amplifier's own controls, at the head of the meters cell (FT's board frame, which has no header).
   *  Configuration on the transmit path, keying and stopping nothing. Drawn with the meters only. */
  power?: ReactNode
  /** The frame's dock draws the meters now (its forms below lg have a meters cell): the strip then draws none. */
  metersInDock?: boolean
  /** The station's transmitter alarms (`snap.txAlarms`): the note cell's first entries, with the
   *  status lane's critical items after them. */
  alarms?: TxAlarm[]
  /** Takes the snapshot an alarm's dismissal answers with. */
  onSnap?: (s: AppSnapshot) => void
  /** DXpeditions on the air now that announced SuperFox (no decoder here): a note. */
  superFoxCalls?: string[]
  /** FT2 on Decode depth Deep runs late on this computer (`snap.decodeLoad.deepLate`): a note. */
  deepLate?: boolean
  /** The contest does not credit this mode (`noCreditNote`): a caution. */
  noCredit?: { words: string; title: string } | null
  /** The contest chip (opens the contest): the last of the notes. */
  contestChip?: ReactNode
  /** FT's Guided board is on screen (the operator's picks, 2026-12-16): the strip draws no state cell (the contact card
   *  says it in words) and no free-text cell, no Hold Tx and no S&P (behind the dock's Tx messages key,
   *  `FtTuckedControls`), and no ATU (in ⋯ Radio, `FtAtuButton`). TX On/Off, Tune, Stop TX, Call CQ, the period, the
   *  note cell and the meters stay, in the strip's own forms fitted to what is left. Every other board: as it was. */
  guided?: boolean
}

/** STOP TX IS ON SCREEN AS FT OPENS (`.cockpit-ftstrip`, cockpit-panes.css). The strip parks at the foot of the shell's
 *  scrollport where its own place is below it, but only its FIRST LINE: the line that opens with the ARM cell, Stop TX
 *  in it. Parked whole, a strip taller than the scrollport (300–400 px on a small window at 175 %, where the shell has
 *  120–250) put its top, and Stop TX, above the window. So the rest of the strip under that line is written here as a
 *  placement input (`--cockpit-ftstrip-rest`, layout px; CSS cannot read where a child's line ends), and the strip
 *  parks that far past the scrollport's foot.
 *  · THE NOTE CELL'S LINE PARKS TOO, where it is not the first (xs) and the lines down to it fit the scrollport: a
 *    critical alarm stands with Stop TX, and a `scrollIntoView` of it is not spent on the sticky offset. The cell has
 *    one height empty or full, so an alarm coming or going moves nothing. Where they do not fit, only the first line
 *    parks: Stop TX must never be pushed above the window to make room for the words.
 *  · WHAT PARKS IS CLEARED BY A FOCUS: its rendered height goes on the shell (`--cockpit-ftstrip-park-h`, read by the
 *    shells' `scroll-padding-bottom`, styles.css `.layout.single`), so Tab never stops on a control behind the parked line
 *    (36 controls at 900×600 / 175 %, measured). RENDERED, for the TX strip's reason: Chrome applies `scroll-padding`
 *    unzoomed.
 *  Re-read on every render as well as on a resize of the strip or the shell. */
function useParkLine(ref: RefObject<HTMLElement | null>) {
  const apply = () => {
    const strip = ref.current
    if (!strip) return
    const shell = strip.closest<HTMLElement>('main')
    const line = strip.querySelector<HTMLElement>(':scope > .ftstrip-line')
    const q = strip.getBoundingClientRect()
    if (!line || !line.querySelector(':scope > .cq-txctl') || strip.offsetHeight === 0 || q.height === 0) {
      strip.style.removeProperty('--cockpit-ftstrip-rest')
      shell?.style.removeProperty('--cockpit-ftstrip-park-h')
      return
    }
    const cs = getComputedStyle(strip)
    // The strip's own zoom where the engine reports it (Chromium's `currentCSSZoom`); the ratio of its boxes elsewhere.
    // Not the ratio here: `offsetHeight` is a whole number, so the ratio carries its rounding into every length below.
    const cz = (strip as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom
    const z = typeof cz === 'number' && cz > 0 ? cz : q.height / strip.offsetHeight
    // How far down the strip parks, layout px from its top: to the foot of a line, and the strip's own bottom padding
    // and border under it.
    const tail = (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
    const reachOf = (el: HTMLElement) => (el.getBoundingClientRect().bottom - q.top) / z + tail
    let reach = reachOf(line)
    const noteLine = strip.querySelector<HTMLElement>(':scope > .ftstrip-line > .ftstrip-note')?.parentElement ?? null
    if (noteLine && noteLine !== line && shell && noteLine.getBoundingClientRect().height > 0) {
      const ss = getComputedStyle(shell)
      const room = shell.clientHeight - (parseFloat(ss.paddingTop) || 0) - (parseFloat(ss.paddingBottom) || 0)
      const both = reachOf(noteLine)
      if (both > reach && both <= room) reach = both
    }
    // EXACT, not rounded: the strip's own unrounded height (its rendered box over the zoom, not `offsetHeight`) less the
    // reach. Rounded to a whole px, a line under Stop TX's that grew moved the rounding error, and Stop TX with it:
    // 0.8 px at 1366×768 at 175 % on the first transmit (measured in Chrome; 0.1 now).
    const px = `${Math.max(0, Math.round((q.height / z - reach) * 100) / 100)}px`
    if (strip.style.getPropertyValue('--cockpit-ftstrip-rest') !== px) strip.style.setProperty('--cockpit-ftstrip-rest', px)
    // What the parked line covers, from the scrollport's foot: the reach, and the shell's own bottom padding under it — a
    // sticky box parks inside its scroller's padding (Chrome), so the line stands that far above the foot. Without the
    // padding, the last controls above the strip scrolled only to the padding's top and stayed behind the line (4 Tab stops
    // at 1366×768 at the OS's 175 % with the app at 100 %, measured).
    const pad = shell ? parseFloat(getComputedStyle(shell).paddingBottom) || 0 : 0
    const park = `${Math.ceil((reach + pad) * z)}px`
    if (shell && shell.style.getPropertyValue('--cockpit-ftstrip-park-h') !== park) shell.style.setProperty('--cockpit-ftstrip-park-h', park)
  }
  useLayoutEffect(apply)
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip || typeof ResizeObserver === 'undefined') return
    const shell = strip.closest<HTMLElement>('main')
    const observer = new ResizeObserver(apply)
    observer.observe(strip)
    // The guard reads the shell's room: a shorter window may leave room for the first line only.
    if (shell) observer.observe(shell)
    return () => {
      observer.disconnect()
      shell?.style.removeProperty('--cockpit-ftstrip-park-h')
    }
    // `apply` reads only the ref and the DOM; the observer is set up once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref])
}

/** A CONTROL OF THE STRIP'S LOWER LINES, REVEALED IN ONE JUMP, IS SHOWN WHERE IT REALLY IS. Parked (`useParkLine`), the
 *  strip is a sticky box held up at the scrollport's foot, and a scroll of the shell does not move it until the strip's own
 *  place comes up to meet it. The browser reveals a control (`focus()`, and the layout contract's `focus({ preventScroll })`
 *  + `scrollIntoView({ block: 'nearest' })`) by measuring it where the parked strip draws it and scrolling by that much,
 *  which falls short by however far the strip is held up: at the floor (1366×768 at 175 %) the larger-meters button stayed
 *  at y 454–478 of a 438 px window after a reveal from the top (measured in Chrome). A wheel or Tab walking down the strip
 *  is not affected: it brings the strip's place up a step at a time.
 *  So when a control of the strip takes the focus and the browser then scrolls the shell to reveal it, the frame after
 *  (before anything is drawn) checks it is inside the shell; if not, it is revealed again with the strip measured in its own
 *  place — `position: static` for that one call, undone at once (a sticky box's own place is its static one). A focus with
 *  no reveal (the shell did not scroll: `preventScroll` alone, as a dialog gives the focus back) is left where it is, and a
 *  control already in view moves nothing. The shell's scroll padding (the parked line) is kept clear as the browser keeps it.
 *  WHERE THE SHELL STOOD BEFORE THE FOCUS is the last scroll position its scroll events reported: a plain `focus()` scrolls
 *  before the focus event is dispatched, and its scroll event comes only with the next frame.
 *  Revealing a lower line scrolls the shell to the strip's own place, which takes the parked first line (Stop TX's) up
 *  off the foot with it, exactly as a wheel scrolled that far does.
 *  NEVER UNDER A PRESS: while a pointer is down on the strip nothing is re-revealed, so a press made while the shell is
 *  still scrolling (a smooth wheel, momentum) is never moved out from under the pointer between down and up, and its
 *  click, Stop TX's included, lands where it was pressed. And the strip is parked again in a `finally`: a reveal that
 *  throws (a webview without `behavior: 'instant'`) can never leave it unparked with Stop TX's line off the foot. */
function useRevealFocus(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const strip = ref.current
    const shell = strip?.closest<HTMLElement>('main')
    if (!strip || !shell) return
    let frame = 0
    let pressed = false
    let seen = shell.scrollTop
    const onDown = () => {
      pressed = true
    }
    const onUp = () => {
      pressed = false
    }
    const onScroll = () => {
      seen = shell.scrollTop
    }
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement
      const from = seen
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (pressed || document.activeElement !== el || shell.scrollTop === from) return
        const s = shell.getBoundingClientRect()
        const q = el.getBoundingClientRect()
        if (q.top >= s.top && q.bottom <= s.bottom) return
        const was = strip.style.position
        strip.style.position = 'static'
        try {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
        } finally {
          strip.style.position = was
        }
      })
    }
    shell.addEventListener('scroll', onScroll, { passive: true })
    strip.addEventListener('focusin', onFocus)
    strip.addEventListener('pointerdown', onDown)
    // Released anywhere: the pointer can leave the strip before it is let go.
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      cancelAnimationFrame(frame)
      shell.removeEventListener('scroll', onScroll)
      strip.removeEventListener('focusin', onFocus)
      strip.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [ref])
}

function reportLabel(rx: number | null | undefined): string | null {
  if (rx === null || rx === undefined) return null
  return `${rx > 0 ? '+' : ''}${rx} dB`
}

/**
 * The ONE always-visible operating strip of the Operate cockpit: the ARM cell (TX On / Tune / ATU /
 * Stop TX / Hold Tx, in the other screens' order) and Call CQ / S&P anchored FIRST so they never move
 * as a QSO runs, then the state, the message going out, the free text, the transmit period, the
 * note cell and the meters, in fixed cells on lines decided by the frame's width (see the module
 * header). Every control stays permanently visible, and none of them has an id in any panel
 * vocabulary.
 */
export function OperateQsoStrip({
  qso,
  contestRunning,
  contest,
  txOnAir,
  onSetMode,
  onCallCq,
  callCqText,
  onResend,
  onFreetext,
  onLog,
  logWaiting,
  radio,
  onSetTxEnabled,
  onSetTune,
  onAtuTune,
  onAtuBypass,
  onHaltTx,
  onSetHoldTxFreq,
  rxOnly,
  beacon,
  onSetTxEven,
  onSetTxCycleAuto,
  skipTx1,
  onSkipTx1,
  nextSlotSec,
  specialOpBadge,
  rotor,
  telemetry,
  power,
  metersInDock = false,
  alarms,
  onSnap,
  superFoxCalls,
  deepLate,
  noCredit,
  contestChip,
  guided = false,
}: Props) {
  const stripRef = useRef<HTMLElement>(null)
  useParkLine(stripRef)
  const { tier } = useStripWidth(stripRef)
  // The frame folds its dock into the flow: the strip then stands last in the frame (cockpit-panes.css
  // `.cockpit-ftstrip[data-fold='on']`), so its first line parks at the foot at every scroll position.
  const { fold } = useFrameInfo()
  const meters = (telemetry != null || power != null) && !metersInDock
  const drop = guided ? GUIDED_DROPS : NO_DROPS
  const fullForm = useStripForm(stripRef, stripForm(tier), meters, rotor != null, drop)
  // THE SIMPLE LAYOUT'S FORM (see the header): by the layout and the frame's width class alone. Where neither Simple
  // form fits, Full's last resorts, as Full fits them.
  const simple = useSimpleForm()
  const simpleFit = useSimpleStripFit(stripRef, simple, rotor != null, drop)
  const form: AnyStripForm = simpleFit == null ? fullForm : simpleFit === 'none' ? (fullForm === 'five' ? 'five' : 'four') : simpleFit
  const sheets = useFrameSheets()
  const sheetId = useSheetDomId()
  useSheetOwner('strip')
  const sheetOpen = isSimpleForm(form) && sheets.open === 'strip'
  const short = form !== 'wide' && form !== 'shared'
  const critical = useCriticalLane()
  useRevealFocus(stripRef)
  // ⚠️ cqRunning, NOT qso.running. `running` is also true through a directed S&P call (the
  // engine's own comment at call_station_ctx says so) and nothing clears it after the QSO —
  // so this strip lit Call CQ solid through every S&P contact and forever after, and the
  // AUTO-CQ pill claimed a CQ run that was not happening (operator-relayed report,
  // 2026-08-16). cqRunning is the flag resume_cq and the sequencer actually key off.
  // In a contest there is no `qso`: the contest's own run is the one Call CQ started.
  const running = qso?.cqRunning ?? contestRunning ?? false
  // A contest's Running stops after each contact: TX goes off and nothing is called until the
  // operator calls CQ again, so its AUTO-CQ pill shows only while TX is on.
  const contestRun = qso == null && (contestRunning ?? false)
  const autoCq = running && (!contestRun || (radio?.txEnabled ?? false))
  const dxcall = qso?.dxcall ?? contest?.dxcall ?? null
  const waiting = logWaiting ?? 0
  const state = qso?.state ?? contest?.state ?? 'Idle'
  const txNow = qso?.txNow ?? contest?.txNow ?? null
  const stalled = qso?.stalled ?? false
  // The TX watchdog ended this call (WSJT-X: a red "Runaway Tx watchdog" and a window alert).
  const watchdogStopped = qso?.watchdogStopped ?? false
  const txCount = qso?.txCount ?? 0
  // The ×N repeat counter: how many times the current message has gone out, once it passes one.
  const attempts =
    txCount > 1 ? (
      <span className="cq-attempts" title={t('operate.strip.attempts.title', { count: txCount })}>
        ×{txCount}
      </span>
    ) : null
  const rpt = reportLabel(qso?.rxReport)
  const noTx = rxOnly ?? false
  // WHY a mode cannot transmit / cannot run a QSO — prose about the MODE, shown on every
  // control it disables, so it moves with the strip rather than with the TX controls.
  const noTxWhy = t('operate.strip.rxOnly.why')
  const isBeacon = beacon ?? false
  const beaconWhy = t('operate.strip.beacon.why')
  // No QSO to run on a beacon, and nothing to send on a receive-only tier.
  const noQso = noTx || isBeacon
  const noQsoWhy = isBeacon ? beaconWhy : noTxWhy

  // ⚠️ THE RADIO MOVED AND NOTHING SAID SO. The mode read-back is display-only by contract
  // (`observe_rig_mode` never overwrites the commanded sideband) and the steady-state mode push
  // only fires when the APP's own target changes — so a mode or filter changed at the radio, in
  // SmartSDR or on the front panel, simply stands, and in Operate it was invisible: App hides the
  // TopBar readout group here, and the mismatch pill lives inside it. 2026-08-17 Flex audit,
  // wave-1 #54 (and wave-2 #64 for the filter half). Now two of the note cell's cautions.
  //
  // Same verdict function as the TopBar — imported, not re-derived, so the two can never drift.
  const rigDiverged = radio ? modeMismatch(radio.rigMode, radio.sideband, radio.rigConfirmed) : null
  // The strip's ON AIR wash and the TX state read the arbiter the header's sign reads, never the
  // FT slot flag alone: that said "▼ Receiving" through this cockpit's own Tune, a key held at the
  // radio and an over another screen started. Paint only — no control here keys, enables or
  // routes on it.
  const onAir = radio ? isOnAir(radio) : false
  const filterHz = radio?.filterWidthHz ?? null
  const narrowFilter = filterHz != null && filterHz > 0 && filterHz < NARROW_FILTER_HZ
  // A SHIFT LEFT ON FROM THE PHONE SCREEN (#674). The radio keeps it, and the station never sends one in a DATA
  // mode, so it never puts it back either: if the radio applies it in DATA too, FT8 hears through a moved filter.
  // The station reads it on every screen; a note says so while it is not 0. Read only: nothing here sends a shift.
  const ifShiftHz = radio?.ifShiftHz ?? 0
  const ifShiftText = `${ifShiftHz > 0 ? '+' : '−'}${Math.abs(ifShiftHz)}`
  // …AND A CONTOUR LEFT ON (#696), by the shift's rule: the station sends no contour in DATA either, so it never
  // switches one off there. Said while the radio reports it on; read only.
  const contourOn = radio?.contour?.on === true

  // Flash the window ONCE, on the snapshot that brings the trip, so an operator in another
  // program learns the call stopped. Seeded with the value at mount: a trip already standing
  // when this strip appeared is old news, and is on screen anyway.
  const wasWatchdogStopped = useRef(watchdogStopped)
  useEffect(() => {
    if (watchdogStopped && !wasWatchdogStopped.current) {
      void requestWindowAttention().catch(() => {})
    }
    wasWatchdogStopped.current = watchdogStopped
  }, [watchdogStopped])

  const [free, setFree] = useState('')
  const sendFree = () => {
    const t = free.trim()
    if (!t) return
    onFreetext(t)
    setFree('')
  }

  // A CAT outage turned transmit off: said in the note cell (`catSaysTxOff`).
  const catOff = radio && !radio.txEnabled ? catSaysTxOff(radio.catDetail) : null

  // THE NOTE CELL'S ENTRIES, highest first: transmitter alarm · critical lane · no power out · TX refusal · watchdog stop ·
  // tune note · CAT says TX is off · the log is not saved · rig-mode mismatch · narrow filter · SuperFox / Hound · contest advisories ·
  // contest chip · FT2 on Deep runs late · IF shift · contour.
  const notes: StripNote[] = []
  for (const a of alarms ?? []) notes.push({ key: `alarm-${a.id}`, level: 'alarm', text: alarmWords(a), alarmId: a.id })
  const laneNote = (i: StatusItem): StripNote => {
    const whole = i.detail ? `${i.message} — ${i.detail}` : i.message
    return { key: `lane-${i.id}`, level: 'alarm', text: i.brief ?? whole, title: whole, node: i.short ? <AlarmWords item={i} short={i.short} /> : undefined }
  }
  notes.push(...critical.filter((i) => i.id !== 'logSave').map(laneNote))
  const noPower = radio && noPowerWords(radio)
  if (noPower) {
    const { text, short, title } = noPower
    notes.push({ key: 'nopower', level: 'caution', text, title, node: <AlarmWords item={{ id: 'nopower', tier: 'warning', message: text }} short={short} /> })
  }
  if (radio?.txRefusal && !onAir) notes.push({ key: 'refusal', level: 'caution', text: t('operate.strip.state.connectionNoTx'), title: radio.txRefusal })
  if (watchdogStopped) notes.push({ key: 'watchdog', level: 'caution', text: t('operate.strip.state.watchdog'), title: t('operate.strip.state.watchdog.title') })
  const tuneWords = radio ? tuneNoteWords(radio).map(([, words]) => words) : []
  if (radio && tuneWords.length > 0) notes.push({ key: 'tune', level: 'caution', text: '', title: tuneWords.join('\n'), node: <RadioTuneNote radio={radio} /> })
  if (catOff && !onAir && !radio?.txRefusal) {
    notes.push({
      key: 'catoff',
      level: 'caution',
      text: catOff === 'lost' ? t('operate.strip.state.txOffCatLost') : t('operate.strip.state.txOffCatBack'),
      title: catOff === 'lost' ? t('settings.rigControl.catSilentTxOff') : t('settings.rigControl.catBackTxOff'),
    })
  }
  // Critical, and yet behind every note about the transmitter: it can stand for hours (features/logSave).
  notes.push(...critical.filter((i) => i.id === 'logSave').map(laneNote))
  if (rigDiverged) {
    notes.push({
      key: 'rigmode',
      level: 'caution',
      text: t('operate.strip.rigDiverge.label', { mode: rigDiverged }),
      title: t('operate.strip.rigDiverge.title', { rigMode: rigDiverged, mode: radio?.sideband ?? '' }),
    })
  }
  if (narrowFilter) {
    notes.push({
      key: 'filter',
      level: 'caution',
      text: t('operate.strip.narrowFilter.label', { hz: filterHz }),
      title: t('operate.strip.narrowFilter.title', { hz: filterHz }),
    })
  }
  // SuperFox, said BEFORE the call: the DXpedition calendar knows which operations announced it, and this build has
  // no SuperFox decoder, so the Fox never appears in the decode list and Hound cannot help. Only while such an
  // operation is on the air: a standing notice is noise, not a warning.
  if (superFoxCalls && superFoxCalls.length > 0) {
    notes.push({
      key: 'superfox',
      level: 'info',
      text: t('operate.dxped.superfox.note', { calls: superFoxCalls.join(', ') }),
      title: t('operate.dxped.superfox.title'),
    })
  }
  if (specialOpBadge) notes.push({ key: 'hound', level: 'info', text: t('operate.dxped.hound.title'), node: specialOpBadge })
  const houndPin = specialOpBadge ? { key: 'hound', node: specialOpBadge } : undefined
  // The contest's no-credit note keeps the log line's chip (the operator's pick: the same small chip, the whole sentence
  // on hover, wherever it is said).
  if (noCredit) {
    notes.push({
      key: 'nocredit',
      level: 'caution',
      text: noCredit.words,
      title: noCredit.title,
      node: (
        <span className="le-fd-nocredit" role="status" aria-label={noCredit.words} title={noCredit.title}>
          {noCredit.words}
        </span>
      ),
    })
  }
  if (contestChip) notes.push({ key: 'contest', level: 'info', text: '', node: contestChip })
  // FT2 on Deep can run late for as long as the band is quiet: a quiet note, and where the note shares the message's
  // cell it never takes the place of a message going out.
  const inMessageCell = form === 'shared' || isSimpleForm(form)
  if (deepLate && !(inMessageCell && (txOnAir ?? txNow))) {
    const text = t('operate.strip.deepLate.words')
    notes.push({
      key: 'deeplate',
      level: 'info',
      text,
      title: t('operate.strip.deepLate.title'),
      node: <AlarmWords item={{ id: 'deeplate', tier: 'info', message: text }} short={t('operate.strip.deepLate.short')} />,
    })
  }
  // Last of all: a shift left on from Phone can stay for days, so it shows only when nothing else is up and never puts
  // the contest chip or the no-credit caution behind "+N".
  if (ifShiftHz !== 0) {
    notes.push({
      key: 'ifshift',
      level: 'info',
      text: t('operate.strip.ifShift.label', { hz: ifShiftText }),
      title: t('operate.strip.ifShift.title', { hz: ifShiftText }),
    })
  }
  if (contourOn) {
    notes.push({
      key: 'contour',
      level: 'info',
      text: t('operate.strip.contour.label'),
      title: t('operate.strip.contour.title'),
    })
  }

  const goingOut = noTx ? t('operate.strip.now.rxOnly') : isBeacon ? t('operate.strip.now.beacon') : (txOnAir ?? txNow ?? t('operate.strip.now.listening'))

  const periodFaces = [t('operate.strip.period.auto.first'), t('operate.strip.period.auto.second'), t('operate.strip.period.first'), t('operate.strip.period.second')]
  const periodShown = radio?.txCycleAuto ? (radio.txEven ? 0 : 1) : radio?.txEven ? 2 : 3
  const slotDigits = '8'.repeat(Math.max(2, String(Math.ceil(radio?.trPeriodSecs ?? 0)).length))
  const capClass = onAir ? 'tx' : radio?.txRefusal ? 'off' : radio?.txEnabled ? 'rx' : 'off'

  const cells: Record<CellId, () => ReactNode> = {
    arm: () =>
      radio && (
        <div key="arm" data-cell="arm" className="ftstrip-cell ftstrip-arm op-controls cq-txctl" role="group" aria-label={t('operate.strip.txControls.aria')}>
          {/* ⚠️ DEFERRED, all four of the controls below: TX On/Off's tooltip states the abort
              semantics, Tune and ATU key a carrier, and Stop TX is the one control in this
              cockpit that cuts an over in flight. They move in the transmit-path batch with
              the stop-line sweeps re-run — see this file's header. */}
          <button
            type="button"
            className={`op-btn monitor${radio.txEnabled ? ' on' : ''}`}
            aria-pressed={radio.txEnabled}
            // The name is the face shown: both faces are in the content, to hold one width.
            aria-label={radio.txEnabled ? 'TX On' : 'TX Off'}
            onClick={() => onSetTxEnabled?.(!radio.txEnabled)}
            disabled={noTx}
            title={
              noTx
                ? noTxWhy
                : radio.txEnabled
                ? 'Transmit ENABLED — your queued message will go out. Click to disable: an FT over already in flight finishes, then TX stays off (Stop TX is the immediate halt). Receive keeps decoding either way.'
                : 'Transmit DISABLED — receive keeps decoding. Click to enable transmit (WSJT-X "Enable Tx").'
            }
          >
            <Faces faces={['TX On', 'TX Off']} shown={radio.txEnabled ? 0 : 1} />
          </button>
          <button
            type="button"
            className={`op-btn tune${radio.tuning ? ' keyed' : ''}`}
            aria-pressed={radio.tuning}
            onClick={() => onSetTune?.(!radio.tuning)}
            disabled={noTx}
            title={noTx ? noTxWhy : txOtherDialWords(radio) ?? 'Key a tune carrier'}
          >
            Tune
          </button>
          {/* ⭐ ALWAYS DRAWN outside the Guided board, so Stop TX's left edge never depends on the rig (`FtAtuButton`).
              The Guided board draws it in ⋯ Radio instead, the same element with the same handlers. */}
          {!guided && <FtAtuButton radio={radio} noTx={noTx} onAtuTune={onAtuTune} onAtuBypass={onAtuBypass} />}
          <FtStopControl onHaltTx={onHaltTx} />
          {/* Hold Tx: behind the dock's Tx messages key on the Guided board (`FtTuckedControls`). */}
          {!guided && <FtHoldTxButton radio={radio} onSetHoldTxFreq={onSetHoldTxFreq} />}
        </div>
      ),
    role: () => (
      <div key="role" data-cell="role" className="ftstrip-cell ftstrip-role cq-roles" role="group" aria-label={t('operate.strip.roles.aria')}>
        <button
          type="button"
          className={`cq-role cq-call${running ? ' active' : ''}`}
          aria-pressed={running}
          onClick={() => (onCallCq ? onCallCq() : onSetMode('qso-run'))}
          disabled={noQso}
          title={noQso ? noQsoWhy : callCqText?.trim() ? `${t('operate.strip.callCq.title')} · ${t('operate.strip.callCq.calls', { text: callCqText.trim() })}` : t('operate.strip.callCq.title')}
        >
          {t('operate.strip.callCq.label')}
        </button>
        {/* S&P: behind the dock's Tx messages key on the Guided board (`FtTuckedControls`). */}
        {!guided && <FtSandPButton running={running} noQso={noQso} noQsoWhy={noQsoWhy} onSetMode={onSetMode} />}
      </div>
    ),
    state: () => (
      <div key="state" data-cell="state" className={`ftstrip-cell ftstrip-state${short ? ' short' : ''}`}>
        {/* THE CONTACT'S WORDS, one box of a fixed width: everything here changes with the contact, and none of it
            can move a neighbour. In the long form two rows (the TX state; then the sequencer, the call and the report),
            so the TX state's word does not take the call's room. The attempts follow the words. THE CALL IS NEVER WHAT
            GIVES WAY (#750): 11 characters of it are read whole in every form. In the long form the sequencer's word
            shortens; in the short one the call has a box of its own, and the report shows only where it fits beside it. */}
        <span className="ftstrip-state-words">
          <span className="ftstrip-state-row">
            {radio && (
              <span
                // #482: the state rides on the caption itself, as on every other screen's strip (CockpitTxStrip).
                className={`cq-statecap ${capClass}`}
                title={
                  !onAir && radio.txRefusal
                    ? radio.txRefusal
                    : !onAir && catOff === 'lost'
                      ? t('settings.rigControl.catSilentTxOff')
                      : !onAir && catOff === 'back'
                        ? t('settings.rigControl.catBackTxOff')
                        : undefined
                }
              >
                {short
                  ? <Faces faces={shortCapFaces()} shown={onAir ? 0 : capClass === 'rx' ? 1 : 2} />
                  : onAir
                    ? t('operate.strip.state.transmitting')
                    : radio.txRefusal
                      ? t('operate.strip.state.connectionNoTx')
                      : radio.txEnabled
                        ? t('operate.strip.state.receiving')
                        : t('operate.strip.state.txOff')}
              </span>
            )}
            {!short && autoCq && (
              <span className="cq-autocq" title={contestRun ? t('operate.strip.autoCq.contestTitle') : t('operate.strip.autoCq.title')}>
                <span className="cq-autocq-dot" aria-hidden="true" />
                {AUTO_CQ_BADGE}
              </span>
            )}
          </span>
          <span className="ftstrip-state-row">
            {/* role=status: the sequencer state is THE QSO progress signal — a
                screen reader hears "AwaitReport… RR73… Done" as the exchange runs. */}
            {!short && (
              <span
                className={`cq-state${running ? ' running' : ''}${watchdogStopped ? ' watchdog' : ''}`}
                role="status"
                title={watchdogStopped ? t('operate.strip.state.watchdog.title') : state}
              >
                {watchdogStopped ? t('operate.strip.state.watchdog') : state}
              </span>
            )}
            {dxcall && <span className="cq-dx mono" title={dxcall}>{dxcall}</span>}
            {rpt && <span className="cq-rpt" title={t('operate.strip.report.title')}>{rpt}</span>}
          </span>
        </span>
        {/* The ×N counter stands beside the words as its own item, in every form (#630): the words end in an
            ellipsis, so inside them a long call took the count with it (and the short form, one line, dropped it).
            In the short form its room is kept while there is no count, so neither the call nor Resend moves when it comes. */}
        {attempts ?? (short && <span className="ftstrip-attempts-room" aria-hidden="true" />)}
        <button
          type="button"
          className="cq-resend"
          onClick={onResend}
          // Resend re-arms the QSO sequencer's step (`qso_resend`); the contest's has none.
          disabled={!qso?.txNow}
          title={t('operate.strip.resend.title')}
        >
          ↻
        </button>
      </div>
    ),
    msg: () => (
      <div key="msg" data-cell="msg" className={`ftstrip-cell ftstrip-msg cq-now${stalled ? ' stalled' : ''}`} role="status">
        <span className="cq-now-label">{stalled ? t('operate.strip.now.stalled') : TX_LABEL}</span>
        <span className="cq-now-msg mono">{goingOut}</span>
      </div>
    ),
    // AT lg THE MESSAGE AND THE NOTE SHARE ONE CELL (one fixed width): the message, until a note, a refusal or an
    // alarm takes it over for as long as it lasts. The message stays lit in the dock's Tx row meanwhile.
    msgnote: () =>
      notes.length > 0 ? (
        <NoteCell key="msgnote" cell="msgnote" notes={notes} onSnap={onSnap} pin={houndPin} className="ftstrip-cell ftstrip-note ftstrip-msgnote" />
      ) : (
        <div key="msgnote" data-cell="msgnote" className={`ftstrip-cell ftstrip-msg ftstrip-msgnote cq-now${stalled ? ' stalled' : ''}`} role="status">
          <span className="cq-now-label">{stalled ? t('operate.strip.now.stalled') : TX_LABEL}</span>
          {isSimpleForm(form) ? <GoingOut text={goingOut} /> : <span className="cq-now-msg mono">{goingOut}</span>}
        </div>
      ),
    free: () => (
      <form
        key="free"
        data-cell="free"
        className="ftstrip-cell ftstrip-free cq-free"
        onSubmit={(e) => {
          e.preventDefault()
          sendFree()
        }}
      >
        <FreeTextFields value={free} onChange={setFree} noQso={noQso} noQsoWhy={noQsoWhy} />
        {onLog && (
          <>
            <button
              type="button"
              className="cq-log"
              onClick={onLog}
              // Log QSO logs the QSO sequencer's contact; the contest logs its own as it closes.
              disabled={!qso?.dxcall && waiting === 0}
              title={waiting > 0 ? t('operate.strip.log.titleWaiting', { count: waiting }) : t('operate.strip.log.title')}
              aria-label={waiting > 0 ? t('operate.strip.log.ariaWaiting', { count: waiting }) : undefined}
            >
              {t('operate.strip.log.label')}
            </button>
            {/* On the button's corner and out of the flow, so a count never moves or wraps Log or
                anything beside it. It takes no clicks (Log is under its edge), so it carries no
                tooltip of its own: Log's says it. Hidden from a screen reader, which hears it in
                Log's name and from the status below. */}
            {waiting > 0 && (
              <span className="cq-log-waiting" aria-hidden="true">
                {waiting}
              </span>
            )}
            {/* Always mounted, so the count's first appearance is announced (a live region added
                with its text is often not), and politely, as a sentence rather than a bare number. */}
            <span className="sr-only" role="status" aria-live="polite">
              {waiting > 0 ? t('operate.strip.log.waiting', { count: waiting }) : ''}
            </span>
          </>
        )}
      </form>
    ),
    period: () => (
      <div key="period" data-cell="period" className="ftstrip-cell ftstrip-period">
        {radio && onSetTxEven && onSetTxCycleAuto && (
          <button
            type="button"
            className={`cq-period${radio.txCycleAuto ? ' is-auto' : ''}`}
            aria-label={periodFaces[periodShown]}
            onClick={() => {
              // Cycle: Auto → lock 1st → lock 2nd → Auto.
              if (radio.txCycleAuto) onSetTxEven(true)
              else if (radio.txEven) onSetTxEven(false)
              else onSetTxCycleAuto(true)
            }}
            title={t('operate.strip.period.title')}
          >
            <Faces faces={periodFaces} shown={periodShown} />
          </button>
        )}
        {onSkipTx1 && (
          <button
            type="button"
            className={`cq-skiptx1${skipTx1 ? ' on' : ''}`}
            aria-pressed={skipTx1 ?? false}
            onClick={() => onSkipTx1(!skipTx1)}
            title={t('operate.strip.skipTx1.title')}
          >
            {t('operate.strip.skipTx1.label')}
          </button>
        )}
        {nextSlotSec != null && (
          <span className="cq-next" title={t('operate.strip.nextSlot.title')}>
            {/* The digits of the whole period reserved, two at least (FST4's longest counts down from 1800): the
                countdown never moves what follows it, and never changes the strip's form. */}
            <Faces faces={[t('operate.strip.nextSlot.label', { secs: nextSlotSec }), t('operate.strip.nextSlot.label', { secs: slotDigits })]} shown={0} />
          </span>
        )}
      </div>
    ),
    rotor: () =>
      rotor != null && (
        <div key="rotor" data-cell="rotor" className="ftstrip-cell ftstrip-rotor">
          {rotor}
        </div>
      ),
    note: () => <NoteCell key="note" cell="note" notes={notes} onSnap={onSnap} pin={houndPin} className="ftstrip-cell ftstrip-note" />,
    // `has-temps`: the radio or an amplifier reports a temperature, so the meters have a third row. Stable through a
    // contact (the rig's model and the amplifier's setup), so the cell's one height never changes mid-over.
    meters: () => {
      if (telemetry == null && power == null) return null
      // FT is digital: its meters are bars whatever Settings ▸ TX meters says (TxMeters `digital`).
      const bars = `cq-telemetry${radio && (radio.paTempC != null || radio.paTempMeter != null || radio.amp != null) ? ' has-temps' : ''}`
      // With Drive and the amplifier at its head, the cell is the pair, the bars at their own fixed width after them.
      return power != null ? (
        <div key="meters" data-cell="meters" className="ftstrip-cell ftstrip-meters ftstrip-power">
          {power}
          {telemetry != null && <div className={bars}>{telemetry}</div>}
        </div>
      ) : (
        <div key="meters" data-cell="meters" className={`ftstrip-cell ftstrip-meters ${bars}`}>
          {telemetry}
        </div>
      )
    },
  }

  // ⋯: the Simple forms' one new cell, the toggle of the strip's sheet. It fires nothing else.
  const moreCell = (
    <div key="more" data-cell="more" className="ftstrip-cell ftstrip-more">
      <SheetButton sheet="strip" controls={sheetId} aria-label={t('simple.strip.more.aria')} title={t('simple.strip.more.title')}>
        {MORE_FACE}
      </SheetButton>
    </div>
  )
  const lines: SimpleCellId[][] = dropCells<SimpleCellId>(isSimpleForm(form) ? simpleStripLines(form, rotor != null) : stripLines(form, meters, rotor != null), drop)
  return (
    <section ref={stripRef} className={`cockpit-qso cockpit-ftstrip panel${radio ? (onAir ? ' tx' : ' rx') : ''}`} data-strip-form={form} data-fold={fold ? 'on' : undefined}>
      {lines.map((line, i) => (
        <div key={i} className="ftstrip-line">
          {line.map((c) => (c === 'more' ? moreCell : cells[c]()))}
        </div>
      ))}
      {/* WHERE NEITHER SIMPLE FORM FITS, the strip is Full's four or five lines and has no ⋯; the dock still draws the
          meters there (it is still in its Simple form), so Full's meters cell, where Drive and the amplifier's
          controls stand, is not on a line. They are given a last line of their own: the same element the sheet
          draws, so Drive is never drawn nowhere. By the layout and the fit alone, as every line is. */}
      {simpleFit === 'none' && power != null && (
        <div className="ftstrip-line">
          <div data-cell="power" className="ftstrip-cell ftstrip-power">
            {power}
          </div>
        </div>
      )}
      {/* THE SIMPLE FORMS' SHEET, while ⋯ is pressed open: Full's own free-text, period and power cells, the same
          elements with the same handlers, out of the flow under the strip and over the canvas, capped at the room
          the dock leaves (components/FrameSheet). Opening or closing it sends nothing and moves nothing. */}
      {sheetOpen && (
        <AnchoredSheet sheet="strip" id={sheetId} edge="top" label={t('simple.strip.more.aria')} className="ftstrip-sheet">
          {!guided && cells.free()}
          {cells.period()}
          {power != null && (
            <div data-cell="power" className="ftstrip-cell ftstrip-power">
              {power}
            </div>
          )}
        </AnchoredSheet>
      )}
      {/* The ruler `useStripForm` reads the fixed cells' widths off, in the strip's own fonts: never seen or heard. */}
      <div className="ftstrip-ruler" aria-hidden="true">
        <span data-w="state" />
        {/* The short state cell with nothing in it: the same pieces, each at the room it keeps, so the same width. */}
        <span data-w="stateShort" className="ftstrip-state short">
          <span className="ftstrip-state-words">
            <span className="ftstrip-state-row">
              <span className="cq-statecap">
                <Faces faces={shortCapFaces()} shown={-1} />
              </span>
            </span>
            <span className="ftstrip-state-row" />
          </span>
          <span className="ftstrip-attempts-room" />
          <span className="cq-resend" />
        </span>
        <span data-w="msg" />
        <span data-w="note" />
        <span data-w="noteTight" />
        <span data-w="freeBox" />
        <span data-w="freeFloor" />
        {/* The Simple fit's two marks, drawn only in the Simple layout: Full's ruler is as it always was. */}
        {simple && <span data-w="msgSimple" />}
        {simple && <span data-w="more" />}
      </div>
    </section>
  )
}
