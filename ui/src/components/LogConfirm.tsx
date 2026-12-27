// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog; a hardcoded one fails CI. What does NOT: the band and mode names
// in the sub-heading and the `—` placeholders, which are data and a glyph, not prose.

import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { LoggedQso } from '../types'
import { t } from '../i18n'
import { FtStopControl } from './FtStopControl'
import { STOP_CONTROL } from './stopControl'
import { upperTyped } from '../typedInput'
import { IotaPrefillField, iotaInvalid, iotaToLog, useIotaIslandPick, useIotaPrefill, type IotaOfferData } from './Iota'
import { withIotaIsland } from '../features/iotaGroups'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { placeMovedPrompt, readSpot, type Spot } from '../features/logPromptPlace'
import { TX_AVOID } from '../features/txSurfaces'

/** WSJT-X's Log QSO dialog's propagation modes (`widgets/logqso.cpp`, `prop_modes`): the ADIF
 *  `PROP_MODE` enumeration values, in its order. SAT is not here: it is offered only on a contact
 *  the satellite stamp already marked, which carries the satellite's name — TQSL refuses a SAT
 *  without one. */
const PROP_MODES = [
  'AS', 'AUE', 'AUR', 'BS', 'ECH', 'EME', 'ES', 'F2', 'FAI', 'INTERNET', 'ION', 'IRL', 'MS', 'RPT',
  'RS', 'TEP', 'TR',
] as const

/** A propagation mode's name, from the catalog: one literal key per mode, so every one is
 *  checked. */
function propModeName(code: string): string {
  switch (code) {
    case 'AS':
      return t('logPrompt.propMode.aircraftScatter')
    case 'AUE':
      return t('logPrompt.propMode.auroraE')
    case 'AUR':
      return t('logPrompt.propMode.aurora')
    case 'BS':
      return t('logPrompt.propMode.backScatter')
    case 'ECH':
      return t('logPrompt.propMode.echolink')
    case 'EME':
      return t('logPrompt.propMode.earthMoonEarth')
    case 'ES':
      return t('logPrompt.propMode.sporadicE')
    case 'F2':
      return t('logPrompt.propMode.f2Reflection')
    case 'FAI':
      return t('logPrompt.propMode.fieldAligned')
    case 'INTERNET':
      return t('logPrompt.propMode.internet')
    case 'ION':
      return t('logPrompt.propMode.ionoscatter')
    case 'IRL':
      return t('logPrompt.propMode.irlp')
    case 'MS':
      return t('logPrompt.propMode.meteorScatter')
    case 'RPT':
      return t('logPrompt.propMode.repeater')
    case 'RS':
      return t('logPrompt.propMode.rainScatter')
    case 'SAT':
      return t('logPrompt.propMode.satellite')
    case 'TEP':
      return t('logPrompt.propMode.transEquatorial')
    case 'TR':
      return t('logPrompt.propMode.tropoDucting')
    default:
      return code
  }
}

/** The room the card keeps from a stop control, and from the window's edge (CSS px). */
export const CLEAR = 8

/** The card's stock width, and the narrowest the operator may make it (CSS px, #551). */
export const LOG_PROMPT_STOCK_W = 420
/** Where the width the operator dragged it to is kept, per window. */
const WIDTH_KEY = 'nexus.logPrompt.width'

/** A width (the one saved, or one being dragged to) fitted into a window `winW` CSS px wide: no
 *  narrower than the stock width, no wider than the window less its edge room. A window narrower
 *  than the stock card gets the window (the CSS cap narrows it further, as it always did). Not a
 *  number: the stock width. */
export function fitLogPromptWidth(px: number | null, winW: number): number {
  const want = px != null && Number.isFinite(px) ? Math.max(LOG_PROMPT_STOCK_W, Math.round(px)) : LOG_PROMPT_STOCK_W
  return winW > 0 ? Math.max(Math.min(want, winW - 2 * CLEAR), Math.min(LOG_PROMPT_STOCK_W, winW - 2 * CLEAR)) : want
}

/** The width saved, as a number, or null. */
function savedWidth(): number | null {
  const v = surfaceGet(WIDTH_KEY)
  const n = v == null || v.trim() === '' ? NaN : Number(v)
  return Number.isFinite(n) ? n : null
}

/** Where the operator dragged it to is kept, per window: its top left corner, "x,y" in CSS px (#661). */
const PLACE_KEY = 'nexus.logPrompt.place'
/** A press on the heading that moves less than this (window px) is a click, not a drag. */
const DRAG_FROM = 4

/** A box in the window's own (visual) pixels. */
interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/** Where the card stands: the backdrop's padding is the window around the room it keeps, and the card's own box. */
interface Placement {
  backdrop: CSSProperties
  card: CSSProperties
  /** Set while the card stands where the operator dragged it: that corner, after it was fitted. */
  moved?: Spot
}

/** The boxes on screen of what `selector` names, the card's own left out. */
function boxesOf(selector: string, card: HTMLElement, win: Rect): Rect[] {
  return [...document.querySelectorAll<HTMLElement>(selector)]
    .filter((e) => !card.contains(e) && !e.closest('[hidden]'))
    .map((e) => e.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0 && r.right > win.left && r.left < win.right && r.bottom > win.top && r.top < win.bottom)
}

/**
 * THE CARD WHERE THE OPERATOR DRAGGED IT (#661): the free place nearest `at` (features/logPromptPlace.ts). It keeps off
 * every transmit surface, PTT and the whole TX strip and dock as well as the stops: a card put there by hand stays there
 * contact after contact. Null in a window with no free place for it; then the automatic place stands.
 */
function movedPlace(b: HTMLElement, c: HTMLElement, cardW: number, at: Spot): Placement | null {
  const win = b.getBoundingClientRect()
  const z = b.offsetWidth > 0 ? win.width / b.offsetWidth : 1
  const css = (r: Rect): Rect => ({ left: (r.left - win.left) / z, top: (r.top - win.top) / z, right: (r.right - win.left) / z, bottom: (r.bottom - win.top) / z })
  // Its height with nothing cut: what it holds, and its border.
  const h = c.scrollHeight + c.offsetHeight - c.clientHeight
  const p = placeMovedPrompt(at, { w: cardW, h }, { w: win.width / z, h: win.height / z }, boxesOf(TX_AVOID, c, win).map(css), CLEAR)
  if (!p) return null
  const x = Math.round(p.x)
  const y = Math.round(p.y)
  return {
    backdrop: { alignItems: 'flex-start', justifyContent: 'flex-start', paddingLeft: x, paddingTop: y },
    card: { width: Math.floor(p.width), maxHeight: Math.floor(p.maxHeight) },
    moved: { x, y },
  }
}

/**
 * THE CARD STANDS CLEAR OF EVERY STOP CONTROL (2026-11-13). Centred and capped to the window's height, at 1366×768
 * with Windows or Nexus at 175 % the card stood over each cockpit's Stop TX (and RTTY's, PSK's, JTTY's and SSTV's own
 * stops). While Stop TX was drawn through every overlay, it stood over the card's own boxes, and a click meant for one
 * of them was a Stop TX (measured in Chrome on every cockpit). Nothing is drawn through the prompt now (its backdrop
 * covers the window, Stop TX included, until it closes), and the card still stands clear, so no stop is under it.
 *
 * So while the card is open it measures every stop control on screen (`STOP_CONTROL`, never the card's own) and keeps to the largest room of the window that holds none of them: above the highest stop, below the
 * lowest, left of the leftmost, right of the rightmost, or between two of them side by side. The room chosen gives the
 * card the most area: its width up to its own (420 px stock, or what the operator widened it to), the room's whole height. Not its content's height: a card that
 * grows (the IOTA box's island picker) never hops to another room. The room is the backdrop's padding, so the backdrop's
 * own centring stands the card in it whatever its content does; the card is no wider than the room and no taller (it
 * scrolls inside, as it did under its window-height cap). With no stop on screen (the Logbook, Settings, a test with
 * no layout) nothing is set and the card is centred as before.
 *
 * MEASURED AGAIN WHILE IT IS OPEN (2026-11-13), not only as it opens: when the window changes size, when a stop control
 * changes size, and when anything in the document changes outside the prompt (a cockpit going keyed or alarmed moves
 * its strip, and Stop TX with it; a stop appears; the font or the zoom changes). Once a frame at most for those, and never for
 * the prompt's own move, so a measure cannot set off another. The card is the same element throughout, so the box the
 * operator is typing in keeps the focus and the card its scroll.
 *
 * DRAGGED BY THE OPERATOR (`at`), it stands where they put it instead, clear of more than the stops (`movedPlace`), and
 * is measured again on all the same occasions.
 */
function useClearOfStops(backdrop: RefObject<HTMLDivElement | null>, card: RefObject<HTMLDivElement | null>, cardW: number, at: Spot | null): Placement | undefined {
  const [place, setPlace] = useState<Placement | undefined>(undefined)
  useLayoutEffect(() => {
    const b = backdrop.current
    const c = card.current
    if (!b || !c) return
    const measure = () => {
      const moved = at && movedPlace(b, c, cardW, at)
      if (moved) {
        setPlace((p) => (p && JSON.stringify(p) === JSON.stringify(moved) ? p : moved))
        return
      }
      const win = b.getBoundingClientRect()
      // The app's zoom: the card is laid out in CSS px inside `.app`, the rects are the window's own.
      const z = b.offsetWidth > 0 ? win.width / b.offsetWidth : 1
      const stops = boxesOf(STOP_CONTROL, c, win)
      if (stops.length === 0) {
        setPlace((p) => (p === undefined ? p : undefined))
        return
      }
      const g = CLEAR * z
      const L = win.left + g
      const T = win.top + g
      const R = win.right - g
      const B = win.bottom - g
      const rooms: Rect[] = [
        { left: L, top: T, right: R, bottom: Math.min(...stops.map((r) => r.top)) - g },
        { left: L, top: Math.max(...stops.map((r) => r.bottom)) + g, right: R, bottom: B },
        { left: L, top: T, right: Math.min(...stops.map((r) => r.left)) - g, bottom: B },
        { left: Math.max(...stops.map((r) => r.right)) + g, top: T, right: R, bottom: B },
      ]
      // Between two stops side by side, the whole height: the strip's Stop TX on the left, a dock's stop on the right.
      const byX = [...stops].sort((a, d) => a.left - d.left)
      let reach = byX[0].right
      for (const r of byX.slice(1)) {
        if (r.left - g > reach + g) rooms.push({ left: reach + g, top: T, right: r.left - g, bottom: B })
        reach = Math.max(reach, r.right)
      }
      const wantW = cardW * z
      const area = (r: Rect) => Math.max(0, Math.min(r.right - r.left, wantW)) * Math.max(0, r.bottom - r.top)
      const best = rooms.reduce((a, d) => (area(d) > area(a) ? d : a))
      const px = (v: number) => Math.max(0, Math.floor(v / z))
      const next: Placement = {
        backdrop: {
          paddingLeft: px(best.left - win.left),
          paddingTop: px(best.top - win.top),
          paddingRight: px(win.right - best.right),
          paddingBottom: px(win.bottom - best.bottom),
        },
        card: { width: px(Math.min(best.right - best.left, wantW)), maxHeight: px(best.bottom - best.top) },
      }
      setPlace((p) => (p && JSON.stringify(p) === JSON.stringify(next) ? p : next))
    }
    // At most one measure a frame, however many changes ask for it, and drawn in that same frame (`flushSync`): left to
    // React's own time it came a frame or more late, and those were painted with the card over Stop TX.
    let frame = 0
    const later = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0
        flushSync(measureAndWatch)
      })
    }
    // A stop control that grows or shrinks, and the backdrop (the window, in the app's zoom). Each measure adds the stops
    // on screen then (one that appears is a change to the document, below), each once: a box is reported as soon as
    // it is first watched, so watching it again every measure would measure every frame. The backdrop by its border
    // box: its padding is the card's own move. Measured at once: the browser reports sizes after the frame's last
    // layout and before its paint, so waiting for the next animation frame would paint this one.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => flushSync(measure))
    const watched = new Set<Element>()
    const watch = () => {
      if (!ro) return
      const now = new Set<Element>([b, ...[...document.querySelectorAll(at ? TX_AVOID : STOP_CONTROL)].filter((e) => !c.contains(e))])
      // Moved, it stands close to a surface, so also what can push one along: the boxes beside it, and round it, all the way
      // up. A top bar that settled on one line lifted JTTY's strip under the card with the strip's own size unchanged and
      // nothing in the document changed (measured in Chrome).
      if (at) for (const s of [...now]) for (let e = s.parentElement; e && e !== document.body; e = e.parentElement) for (const beside of e.children) now.add(beside)
      for (const e of watched) if (!now.has(e)) {
        ro.unobserve(e)
        watched.delete(e)
      }
      for (const e of now) if (!watched.has(e)) {
        ro.observe(e, { box: 'border-box' })
        watched.add(e)
      }
    }
    // A stop that moves or appears without changing size: the cockpit going keyed or alarmed, a strip growing, the
    // font or the zoom changed. Every one of them is a change to the document. Not the prompt's own (the backdrop's
    // padding when the card moves, what is typed into it): a measure that moves the card never asks for another, so
    // it cannot loop.
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target instanceof Element ? r.target : r.target.parentElement
        if (el && !b.contains(el)) {
          later()
          return
        }
      }
    })
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    function measureAndWatch() {
      measure()
      watch()
    }
    measureAndWatch()
    window.addEventListener('resize', later)
    // Tab can leave the prompt and scroll the cockpit behind it, which moves a surface and changes nothing else.
    const scrolled = (e: Event) => {
      if (!(e.target instanceof Node && b.contains(e.target))) later()
    }
    document.addEventListener('scroll', scrolled, { capture: true, passive: true })
    return () => {
      cancelAnimationFrame(frame)
      ro?.disconnect()
      mo.disconnect()
      window.removeEventListener('resize', later)
      document.removeEventListener('scroll', scrolled, { capture: true })
    }
  }, [backdrop, card, cardW, at])
  return place
}

interface Props {
  /** The completed contact awaiting confirm-before-log. */
  record: LoggedQso
  /** Log the (possibly edited) record, with what the station filled its IOTA box with, while the
   *  box still holds it. */
  onConfirm: (record: LoggedQso, iotaOffer?: IotaOfferData | null) => void
  /** Discard the contact without logging. */
  onDiscard: () => void
  /** How many MORE completed contacts are held behind this one (operator ruling 2026-09-19:
   *  queue them). 0 = this is the only one, and nothing is said about a queue. */
  waiting?: number
  /** How many contacts the queue logged WITHOUT review since this popup was last answered.
   *  0 = nothing to report, and the warning is absent. */
  autoLogged?: number
  onStop?: () => void
}

/** WSJT-X "Prompt me to log QSO" — a small confirm popup shown when a QSO
 * completes and the operator has asked to review before logging. Pre-fills the
 * exchanged details; the call/grid/reports and the comment stay editable, and so do the
 * station boxes WSJT-X's dialog has (power, operator, the grid it was made from), filled
 * with what Nexus stamped, and the propagation mode, which the station keeps for the next
 * contact as WSJT-X's "Retain" does. */
export function LogConfirm({ record, onConfirm, onDiscard, waiting = 0, autoLogged = 0, onStop }: Props) {
  const [call, setCall] = useState(record.call)
  const [grid, setGrid] = useState(record.grid ?? '')
  const [rstSent, setRstSent] = useState(record.rstSent?.toString() ?? '')
  const [rstRcvd, setRstRcvd] = useState(record.rstRcvd?.toString() ?? '')
  // #371: the contact's COMMENT, as held (our dB-reports one when that option is on), so an
  // untouched field logs exactly what it would have; the engine logs what is sent here.
  const [comment, setComment] = useState(record.comment ?? '')
  // The station boxes, as Nexus stamped them. A cleared one sends nothing, and the log fills it
  // in as it would have.
  const [power, setPower] = useState(record.txPower != null ? String(record.txPower) : '')
  const [operator, setOperator] = useState(record.operator ?? '')
  const [myGrid, setMyGrid] = useState(record.myGrid ?? '')
  const [propMode, setPropMode] = useState(record.propMode ?? '')
  // The IOTA reference: what the hold filled the contact with, else what the station names for this
  // call now (a lookup that answered after the hold). Logged as the box holds it, so the operator can
  // change or clear it first (operator ruling, 2026-11-10).
  const [iota, setIota] = useState(record.ota?.iota ?? '')
  // A reference the hold filled carries Nexus's fill mark: it is the busted call's if the operator
  // corrects the call, so the box lets go of it then and takes the corrected call's own.
  const heldFill = record.extra?.some(([k, v]) => k === 'APP_NEXUS_OFFER_HELD' && v.split(',').some((t) => t.trim() === 'IOTA'))
    ? (record.ota?.iota ?? null)
    : null
  const iotaPrefill = useIotaPrefill(call, iota, setIota, undefined, false, heldFill)
  // The island within that group: only the operator's pick from its list, never filled.
  const [island, setIsland] = useIotaIslandPick(iota)

  // The park or summit the station's live spot named: Nexus added it, so it is shown, and the operator can
  // take it out before anything is logged or sent. It is that call's park: a corrected call has none.
  const [parkOut, setParkOut] = useState(false)
  const park = !parkOut && call.trim().toUpperCase() === record.call.trim().toUpperCase() ? record.ota?.theirRef : null

  // RST is a free string now (CW "599" / phone "59" / digital "-12"); just trim.
  const parseRst = (v: string): string | null => {
    const t = v.trim()
    return t === '' ? null : t
  }

  // A box no spelling makes a reference of holds Log, with the box saying why: never logged as none.
  const iotaBad = iotaInvalid(iota)
  const confirm = () => {
    if (!call.trim() || iotaBad) return
    onConfirm({
      ...record,
      call: call.trim().toUpperCase(),
      grid: grid.trim() ? grid.trim().toUpperCase() : null,
      rstSent: parseRst(rstSent),
      rstRcvd: parseRst(rstRcvd),
      comment: comment.trim() || null,
      txPower: parsePower(power),
      operator: operator.trim().toUpperCase() || null,
      myGrid: myGrid.trim().toUpperCase() || null,
      propMode: propMode || null,
      ota: {
        ...record.ota,
        ...(park ? {} : { theirProgram: null, theirRef: null }),
        iota: iotaToLog(iota),
      },
      extra: withIotaIsland(record.extra, iotaToLog(iota) ? island : null),
    }, iotaPrefill.taken)
  }

  const backdropRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  // THE WIDTH THE OPERATOR GAVE IT (#551): the stock 420 px until they drag the edge handle. The width
  // saved is fitted into this window when the prompt opens (the layout contract: a size kept from a
  // bigger screen is clamped on load, not only while dragging), before the first paint.
  const [cardW, setCardW] = useState(LOG_PROMPT_STOCK_W)
  useLayoutEffect(() => {
    setCardW(fitLogPromptWidth(savedWidth(), backdropRef.current?.offsetWidth ?? 0))
  }, [])
  // Where the operator dragged it (#661), or null: the automatic place. The place saved stays as it was put, whatever
  // this window makes of it: it is fitted each time it is drawn.
  const [at, setAt] = useState<Spot | null>(() => readSpot(surfaceGet(PLACE_KEY)))
  const place = useClearOfStops(backdropRef, cardRef, cardW, at)
  // THE HEADING IS THE HANDLE. As with the edge handle below: the pointer is captured, the press takes no focus, and
  // it is no Tab stop. What is saved on release is where the card stands, not where the pointer went.
  const move = useRef<{ x: number; y: number; from: Spot; z: number; on: boolean } | null>(null)
  const moveStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    const b = backdropRef.current
    const c = cardRef.current?.getBoundingClientRect()
    if (e.button !== 0 || !b || !c) return
    e.preventDefault()
    const win = b.getBoundingClientRect()
    const z = win.width > 0 && b.offsetWidth > 0 ? win.width / b.offsetWidth : 1
    move.current = { x: e.clientX, y: e.clientY, from: { x: (c.left - win.left) / z, y: (c.top - win.top) / z }, z, on: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const moveTo = (e: ReactPointerEvent<HTMLDivElement>): Spot | null => {
    const m = move.current
    if (!m) return null
    const dx = e.clientX - m.x
    const dy = e.clientY - m.y
    if (!m.on && Math.hypot(dx, dy) < DRAG_FROM) return null
    m.on = true
    const to = { x: m.from.x + dx / m.z, y: m.from.y + dy / m.z }
    setAt(to)
    return to
  }
  const moveEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const to = moveTo(e)
    move.current = null
    const b = backdropRef.current
    const c = cardRef.current
    const stands = to && b && c ? movedPlace(b, c, cardW, to)?.moved : null
    if (!stands) return
    setAt(stands)
    surfaceSet(PLACE_KEY, `${stands.x},${stands.y}`)
  }
  const moveReset = () => {
    setAt(null)
    surfaceSet(PLACE_KEY, '')
  }
  // The edge handle. The card stands centred, so its edge moves half of what its width does: a drag
  // of d widens it by 2d, and the edge stays under the pointer. Dragged to a place of its own, its left
  // edge holds still, so a drag of d widens it by d. In the app's zoom (`z`, the window's
  // pixels per CSS px). The pointer is captured, and the press never takes the focus (preventDefault),
  // so the box being typed in keeps it; the handle is no Tab stop.
  const drag = useRef<{ x: number; w: number; z: number; win: number; by: number } | null>(null)
  const widenStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const b = backdropRef.current
    const win = b?.offsetWidth ?? 0
    const r = b?.getBoundingClientRect()
    const z = r && r.width > 0 && win > 0 ? r.width / win : 1
    drag.current = { x: e.clientX, w: cardW, z, win, by: place?.moved ? 1 : 2 }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const widenMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    setCardW(fitLogPromptWidth(d.w + (d.by * (e.clientX - d.x)) / d.z, d.win))
  }
  const widenEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    const w = fitLogPromptWidth(d.w + (d.by * (e.clientX - d.x)) / d.z, d.win)
    setCardW(w)
    surfaceSet(WIDTH_KEY, String(w))
  }

  // Watts, as the log writes TX_PWR; anything that is not a positive number sends nothing.
  const parsePower = (v: string): number | null => {
    const w = Number(v.trim())
    return v.trim() !== '' && Number.isFinite(w) && w > 0 ? w : null
  }

  // Log and Discard hold to the bottom of the card while it scrolls (styles.css, `.log-prompt
  // .logconfirm-actions`), so whatever is scrolled to its end — `scrollIntoView`, a focus moving into the
  // IOTA box — would land under them. The card keeps that much clear (`scroll-padding-bottom`): the
  // row's whole height, since scrolled to its end the row sits in its place, bottom padding and all.
  const actionsRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = actionsRef.current
    const card = row?.parentElement
    if (!row || !card) return
    const apply = () => card.style.setProperty('--log-prompt-actions-h', `${row.offsetHeight}px`)
    apply()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(apply)
    ro.observe(row)
    return () => ro.disconnect()
  }, [])

  return (
    <div ref={backdropRef} className="logconfirm-backdrop log-prompt-backdrop" role="dialog" aria-modal="true" aria-label={t('logPrompt.aria')} style={place?.backdrop}>
      {/* The frame holds the card and its edge handle: the card scrolls, the frame does not, so the
          handle stays on the card's edge however far the card is scrolled. */}
      <div className="logconfirm-frame">
        <div
          ref={cardRef}
          className="logconfirm log-prompt"
          style={{ '--log-prompt-w': `${cardW}px`, ...place?.card } as CSSProperties}
        >
          <div
            className="logconfirm-head"
            title={t('logPrompt.move.title')}
            onPointerDown={moveStart}
            onMouseDown={(e) => e.preventDefault()}
            onPointerMove={moveTo}
            onPointerUp={moveEnd}
            onPointerCancel={() => { move.current = null }}
            onDoubleClick={moveReset}
          >
            <h2>{t('logPrompt.title')}</h2>
            <span className="logconfirm-sub">
              {record.band} · {record.mode}
            </span>
          </div>

          {/* The queue behind this contact. An operator who logs one and sees another appear
              should have been told it was coming. */}
          {waiting > 0 && (
            <p className="logconfirm-waiting" role="status">
              {t('logPrompt.waiting', { count: waiting })}
            </p>
          )}

          {/* A contact the queue logged at its cap, unreviewed. It is in the log, the connectors
              will upload it and LoTW will carry it under the operator's certificate, so this is a
              WARNING, not a note — and it belongs here rather than only in the Connections log,
              because this popup is where the operator comes back to. */}
          {autoLogged > 0 && (
            <p className="logconfirm-autologged" role="alert">
              {t('logPrompt.autoLogged', { count: autoLogged })}
            </p>
          )}

          <div className="logconfirm-grid">
            <label>
              <span>{t('logPrompt.call.label')}</span>
              <input
                className="mono"
                value={call}
                autoFocus
                onChange={(e) => setCall(upperTyped(e.target))}
              />
            </label>
            <label>
              <span>{t('logPrompt.grid.label')}</span>
              <input
                className="mono"
                value={grid}
                maxLength={6}
                placeholder="—"
                onChange={(e) => setGrid(upperTyped(e.target))}
              />
            </label>
            <label>
              <span>{t('logPrompt.rstSent.label')}</span>
              <input
                className="mono"
                value={rstSent}
                placeholder="—"
                onChange={(e) => setRstSent(e.target.value)}
              />
            </label>
            <label>
              <span>{t('logPrompt.rstRcvd.label')}</span>
              <input
                className="mono"
                value={rstRcvd}
                placeholder="—"
                onChange={(e) => setRstRcvd(e.target.value)}
              />
            </label>
            <label>
              <span>{t('logPrompt.power.label')}</span>
              <input
                className="mono"
                value={power}
                inputMode="decimal"
                placeholder="—"
                onChange={(e) => setPower(e.target.value)}
              />
            </label>
            <label>
              <span>{t('logPrompt.operator.label')}</span>
              <input
                className="mono"
                value={operator}
                placeholder="—"
                onChange={(e) => setOperator(upperTyped(e.target))}
              />
            </label>
            <label>
              <span>{t('logPrompt.myGrid.label')}</span>
              <input
                className="mono"
                value={myGrid}
                maxLength={10}
                placeholder="—"
                onChange={(e) => setMyGrid(upperTyped(e.target))}
              />
            </label>
            <label className="logconfirm-propmode" title={t('logPrompt.propMode.hint')}>
              <span>{t('logPrompt.propMode.label')}</span>
              <select value={propMode} onChange={(e) => setPropMode(e.target.value)}>
                <option value="">—</option>
                {record.propMode === 'SAT' && (
                  <option value="SAT">{propModeName('SAT')}</option>
                )}
                {PROP_MODES.map((code) => (
                  <option key={code} value={code}>
                    {propModeName(code)}
                  </option>
                ))}
              </select>
            </label>
            <label className="logconfirm-comment">
              <span>{t('logPrompt.comment.label')}</span>
              <input
                value={comment}
                placeholder="—"
                onChange={(e) => setComment(e.target.value)}
              />
            </label>
          </div>

          <IotaPrefillField state={iotaPrefill} value={iota} island={{ value: island, onChange: setIsland }} />

          {park && (
            <div className="iota-offer" role="group" aria-label={t('logPrompt.park.aria')}>
              <span className={`need-chip ${record.ota?.theirProgram === 'SOTA' ? 'need-sota' : 'need-pota'}`}>
                {record.ota?.theirProgram}
              </span>
              <span className="mono">{park}</span>
              <span className="iota-offer-from">{t('iota.offer.fromSpot')}</span>
              <button
                type="button"
                className="settings-test-btn"
                aria-label={t('logPrompt.park.remove')}
                title={t('logPrompt.park.remove')}
                onClick={() => setParkOut(true)}
              >
                ×
              </button>
            </div>
          )}

          <div className="logconfirm-actions" ref={actionsRef}>
            {onStop && <FtStopControl onHaltTx={onStop} />}
            <button type="button" className="logconfirm-discard" onClick={onDiscard}>
              {t('logPrompt.discard')}
            </button>
            <button type="button" className="logconfirm-log" onClick={confirm} disabled={!call.trim() || iotaBad}>
              {t('logPrompt.log')}
            </button>
          </div>
        </div>
        <div
          className="logconfirm-widen"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('logPrompt.widen.aria')}
          title={t('logPrompt.widen.title')}
          tabIndex={-1}
          onPointerDown={widenStart}
          onMouseDown={(e) => e.preventDefault()}
          onPointerMove={widenMove}
          onPointerUp={widenEnd}
          onPointerCancel={widenEnd}
        />
      </div>
    </div>
  )
}
