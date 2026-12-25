// THE GUIDED BOARD'S FOUR WIDGETS — FT shown as stations, not messages: the contact in progress as five named steps
// (Contact), the stations calling the operator (Calling you), the stations the operator can call now (Workable) and
// those it cannot call yet, with the reason in words (Watching). A display over the existing FT engine.
//
// WHAT IT GUARANTEES
//   · SELF-FED, AND ONLY THE FRAME CAN MAKE ONE SEND. Data from the FT slices (features/selfFed/ft), the lists and
//     their order from the pure rule (guidedStations), the card from the pure mapping (contactSteps). Every press is
//     a handler the FT frame hands in (ftFrame), unchanged, and outside an FT frame every one is inert:
//       Call (Workable)       `onCall(call, grid, undefined, undefined, freqHz)`: a roster double-click's own call
//       double-click a row    the same, in Workable and Watching (Watching has no button: it explains, never refuses)
//       Answer (Calling you)  a double-click on the caller's decode when one is in this period's feed
//                             (`onCall(from, undefined, message, snr, freqHz)`), else the roster's call
//       Send again (card)     the strip's Resend (↻), `onResend`
//       End contact (card)    the dock's Clear (F4), `onClearContact`. It ends the contact; it is NOT a stop control
//                             and is on no stop-line list. Stop TX, Tune and Esc are the frame's strip and keys.
//     No new transmission, no retry limit, no automatic stop, no auto-call.
//   · THE CALLING-YOU SLOT NEVER CHANGES HEIGHT, AND THE CARD HAS TWO (cockpit-panes.css, the Guided sizes): one line
//     while not in a contact (idle, or calling CQ), and the full card during a contact, one height through every step
//     and notice (the operator's pick, 2026-12-16). So Workable, under the card, moves down ONCE when a contact starts
//     and up once when it ends, and never within one; a list that moved mid-contact would put another station under
//     the pointer between two clicks, and a click here transmits. Long sentences clamp, the full text in the tooltip.
//   · ROWS HOLD STILL: a list takes a new order only when a period's decodes arrive and never while the pointer is
//     over it or a row has focus, and a station that leaves meanwhile keeps its slot, dimmed with its Call off,
//     until the pointer leaves (or focus goes) or `LEAVING_MS` pass, so the rows under it do not slide up; a
//     double-click works the row its first click landed on (useFirstClick).
//   · A PRESS ON A ROW THAT HAS JUST MOVED IS NOT TAKEN (pressGuard): Call and Answer ignore a press on a row whose
//     place on the screen changed within the last ~400 ms (a station left above it, the card changed height), and the
//     row says "moved, press again". The handler and its arguments are the same as ever; only that press is dropped.
//   · ANSWER IS OFFERED ONLY WHILE NOBODY HAS ANSWERED THE OPERATOR YET (contactSteps `answerOffered`); after that
//     it is greyed with the reason until the contact ends.
//   · NEVER A BLANK BOX: each list says so in words when it is empty.
import { useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { t } from '../../../../i18n'
import { NEED_CHIP } from '../../../needVisuals'
import { sameCall } from '../../../../callsign'
import { isBeacon, isRxOnly, type NeedTag } from '../../../../types'
import { firstClickRow, useFirstClick } from '../../../../useFirstClick'
import { useRovingList } from '../../../../useRovingList'
import { PaneCloseButton } from '../../../../components/panes/PaneCloseButton'
import { useContinentTable, useHomeEntity } from '../../../cqDxHome'
import { isCallHidden, isCallHiddenScoped, useHideCalls } from '../../../hideCalls'
import { formatReport, isIgnored } from '../../../../txMessages'
import { useFtDecodes, useFtHeardYou, useFtLog, useFtQso, useFtRadio, useFtRoster } from '../../../selfFed/ft'
import { selectStation, useWidgetSelection } from '../../selectionBus'
import type { CockpitWidgetProps } from '../../cockpitWidgets'
import { useFtFrame, type FtFrameActions } from '../ftFrame'
import { useNeededCards } from '../NeededBand'
import { guidedStations, type GuidedLists, type GuidedRow, type NowState, type WatchReason } from './guidedStations'
import { answerOffered, contactCard, stepNames, type CardState, type ContactOrder, type StepName, type StepSentence } from './contactSteps'
import { useFrameInfo } from '../../../boards/BoardFrame'
import { useShiftGuard } from './pressGuard'
import './guided.css'
import { txOtherDialWords } from '../../../txOtherDial'

const NO_LISTS: GuidedLists = { workable: [], watching: [], callers: [] }
const NO_CALLS: readonly string[] = []
const NO_IGNORES: ReadonlySet<string> = new Set()

/** The frame's width class as the widgets' own classes read it: a phone-sized frame (xs) stacks and enlarges, a frame
 *  narrower than the comfort floor (sm) drops the country column. Never a size query. */
function useNarrow(): { narrow: boolean; sm: boolean } {
  const { tier } = useFrameInfo()
  return { narrow: tier === 'xs', sm: tier === 'sm' }
}

/** The three lists, from the stores (see the header). */
export function useGuidedLists(): GuidedLists & { ready: boolean; band: string; heard: number; heardYou: number } {
  const r = useFtRoster()
  const d = useFtDecodes()
  const needed = useNeededCards()
  const heardYou = useFtHeardYou() ?? NO_CALLS
  const frame = useFtFrame()
  const myCall = d?.myCall ?? ''
  const homeEntity = useHomeEntity(myCall)
  const continents = useContinentTable(homeEntity != null)
  const homeContinent = homeEntity ? (continents?.get(homeEntity) ?? null) : null
  const ignored = frame.ignoredCalls ?? NO_IGNORES
  const hides = useHideCalls()
  const lists = useMemo(() => {
    if (!r || !needed) return NO_LISTS
    const now = Date.now()
    return guidedStations({
      stations: r.stations,
      slot: r.slot,
      periodSecs: Number(d?.periodSecs) || 15,
      myCall,
      workingCall: r.workingCall,
      needed: needed.cards,
      // Needed on this band's own put-away (NeededBand): blocked, hidden, hidden here for a while.
      putAway: (call) => isIgnored(ignored, call) || isCallHidden(call, hides.entries) || isCallHiddenScoped(call, r.band, hides.scoped, now),
      heardYou: new Set(heardYou),
      decodes: d?.decodes ?? [],
      homeEntity,
      homeContinent,
    })
  }, [r, d, needed, heardYou, myCall, ignored, hides.entries, hides.scoped, homeEntity, homeContinent])
  const recentSlot = r?.slot ?? 0
  return {
    ...lists,
    ready: r != null,
    band: r?.band ?? '',
    heard: r ? r.stations.filter((s) => recentSlot - s.lastHeardSlot <= 4).length : 0,
    heardYou: heardYou.length,
  }
}

/** The card's state, from the stores: the order a contact was last read in (Done names none), and whether the log
 *  moved during it (the contact is logged). */
export function useContactCard(): { card: CardState; partner: GuidedRow | null; band: string; mode: string } {
  const qso = useFtQso()
  const radio = useFtRadio()
  const r = useFtRoster()
  const d = useFtDecodes()
  const log = useFtLog()
  const order = useRef<{ call: string | null; order: ContactOrder | undefined; tick: number | undefined }>({ call: null, order: undefined, tick: undefined })
  const call = qso?.dxcall ?? null
  if (order.current.call !== call) order.current = { call, order: undefined, tick: log?.logTick }
  const partnerStation = call && r ? (r.stations.find((s) => sameCall(s.call, call)) ?? null) : null
  const card = contactCard({
    qso,
    txEnabled: radio?.txEnabled ?? false,
    logged: order.current.tick !== undefined && log?.logTick !== undefined && log.logTick !== order.current.tick,
    lastOrder: order.current.order,
    partnerCalling: partnerStation?.calling ?? null,
    myCall: d?.myCall ?? '',
  })
  if (card.kind === 'contact' && qso?.state !== 'Done') order.current.order = card.order
  const partner: GuidedRow | null = partnerStation
    ? { call: partnerStation.call, grid: qso?.dxgrid ?? partnerStation.grid, country: partnerStation.country ?? null, snr: partnerStation.snr, lead: null, tags: [], needed: false, dim: false, worked: partnerStation.worked, heardYou: false, lastHeardSlot: partnerStation.lastHeardSlot }
    : null
  return { card, partner, band: r?.band ?? '', mode: String(d?.tier ?? '') }
}

/** Why Call is refused, in words, or null when it is offered. */
function useCallRefusal(): string | null {
  const radio = useFtRadio()
  const r = useFtRoster()
  if (r && (isBeacon(r.tier) || isRxOnly(r.tier))) return t('guided.call.worksNobody')
  if (radio && !radio.txAllowed) return radio.txRefusal || (txOtherDialWords(radio) ?? t('guided.call.notAllowed'))
  return null
}

/** How long a station that left a held list keeps its slot under a still pointer (ms). */
export const LEAVING_MS = 2000

/** A list's rows in an order that holds still (see the header): a new order only when `slot` moves, and never while
 *  the pointer is over the list or a row has focus. Rows that came meanwhile join at the foot; a row gone meanwhile
 *  keeps its slot (`leaving`) until the hold ends or `LEAVING_MS` pass, then leaves. */
function useHeldOrder(
  rows: GuidedRow[],
  slot: number,
): { rows: GuidedRow[]; leaving: ReadonlySet<string>; holdProps: { onPointerEnter: () => void; onPointerLeave: () => void; onFocus: () => void; onBlur: (e: FocusEvent<HTMLElement>) => void } } {
  const [held, setHeld] = useState(false)
  const [, wake] = useState(0)
  const kept = useRef<{ slot: number; order: string[] }>({ slot: Number.NaN, order: [] })
  const last = useRef(new Map<string, GuidedRow>())
  const gone = useRef(new Map<string, { row: GuidedRow; since: number }>())
  if (!held && kept.current.slot !== slot) kept.current = { slot, order: rows.map((r) => r.call) }
  if (!held) gone.current.clear()
  const now = Date.now()
  const byCall = new Map(rows.map((r) => [r.call, r]))
  const out: GuidedRow[] = []
  const leaving = new Set<string>()
  for (const c of kept.current.order) {
    const row = byCall.get(c)
    if (row) {
      out.push(row)
      byCall.delete(c)
      gone.current.delete(c)
      continue
    }
    if (!held) continue
    let g = gone.current.get(c)
    const prev = last.current.get(c)
    if (!g && prev) gone.current.set(c, (g = { row: prev, since: now }))
    if (!g || now - g.since >= LEAVING_MS) continue
    out.push(g.row)
    leaving.add(c)
  }
  for (const row of byCall.values()) out.push(row)
  last.current = new Map(rows.map((r) => [r.call, r]))
  // A leaving slot goes when its time is up, under a still pointer too.
  const soonest = Math.min(...[...leaving].map((c) => gone.current.get(c)!.since + LEAVING_MS))
  useEffect(() => {
    if (!Number.isFinite(soonest)) return
    const t = setTimeout(() => wake((n) => n + 1), Math.max(0, soonest - Date.now()) + 1)
    return () => clearTimeout(t)
  }, [soonest])
  const release = () => {
    setHeld(false)
    kept.current = { ...kept.current, slot: Number.NaN }
  }
  return {
    rows: out,
    leaving,
    holdProps: {
      onPointerEnter: () => setHeld(true),
      onPointerLeave: release,
      onFocus: () => setHeld(true),
      // Focus moving inside the list (a press on another row's Call) is no end of the hold: it would re-order the rows
      // between that press and its release, so the click would land on another row or on none.
      onBlur: (e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) release()
      },
    },
  }
}

/** A row's need marks. */
function NeedChips({ tags }: { tags: readonly NeedTag[] }) {
  return (
    <span className="gd-needs">
      {tags.slice(0, 2).map((tag) => {
        const chip = NEED_CHIP[tag]
        return (
          <span key={tag} className={`need-chip need-${chip.cls}`} title={chip.label}>
            {chip.short}
          </span>
        )
      })}
    </span>
  )
}

const snrText = (snr: number) => `${snr > 0 ? '+' : ''}${snr}`
const snrClass = (snr: number) => (snr >= -10 ? 'strong' : snr >= -17 ? 'marginal' : 'weak')

function nowWords(now: NowState | undefined, myCall: string): string {
  if (!now) return ''
  if (now.kind === 'finished') return myCall && sameCall(now.with, myCall) ? t('guided.now.finishedYou') : t('guided.now.finished', { call: now.with })
  if (now.kind === 'other') return t('guided.now.other')
  return now.dir ? t('guided.now.cqDir', { dir: now.dir }) : t('guided.now.cq')
}

/** Why not yet, in words: the kind of the last frame where the engine sends it, "busy" where it does not. */
export function whyWords(why: WatchReason | undefined): string {
  switch (why?.kind) {
    case 'cqDxHome':
      return t('guided.why.cqDxHome')
    case 'cqContinent':
      return t('guided.why.cqContinent', { theirs: why.theirs, yours: why.yours })
    case 'inContact':
      return t('guided.why.inContact', { call: why.with })
    case 'calling':
      return t('guided.why.calling', { call: why.to })
    case 'busy':
      return t('guided.why.busy', { call: why.with })
    case 'notHeard':
      return t('guided.why.notHeard', { count: Math.max(1, Math.round(why.secs / 60)) })
    default:
      return ''
  }
}

/** The sentence under the steps. */
function sentenceWords(key: StepSentence, v: { call: string; report: string; band: string; mode: string }): string {
  switch (key) {
    case 'calling':
      return t('guided.sentence.calling', { call: v.call })
    case 'reportIn':
      return t('guided.sentence.reportIn', { call: v.call, report: v.report })
    case 'reportSent':
      return t('guided.sentence.reportSent', { call: v.call })
    case 'rr73':
      return t('guided.sentence.rr73', { call: v.call })
    case 'logged':
      return t('guided.sentence.logged', { call: v.call, band: v.band, mode: v.mode })
    case 'complete':
      return t('guided.sentence.complete', { call: v.call })
    case 'answering':
      return t('guided.sentence.answering', { call: v.call })
    case 'answerSent':
      return t('guided.sentence.answerSent', { call: v.call })
    case 'answerIn':
      return t('guided.sentence.answerIn', { call: v.call, report: v.report })
    case 'answerRr73':
      return t('guided.sentence.answerRr73', { call: v.call })
  }
}

/** A step's name. */
function stepWords(name: StepName): string {
  switch (name) {
    case 'calling':
      return t('guided.step.calling')
    case 'answering':
      return t('guided.step.answering')
    case 'reportIn':
      return t('guided.step.reportIn')
    case 'reportSent':
      return t('guided.step.reportSent')
    case 'rr73':
      return t('guided.step.rr73')
    case 'logged':
      return t('guided.step.logged')
  }
}

/** A roster double-click's own call (OperateRoster): what Call and a row's double-click start. */
const workRow = (frame: FtFrameActions, row: GuidedRow) => frame.onCall(row.call, row.grid ?? undefined, undefined, undefined, row.freqHz)

/** One station list: Workable (with Call) or Watching (without). */
function StationList({ kind }: { kind: 'workable' | 'watching' }) {
  const frame = useFtFrame()
  const lists = useGuidedLists()
  const r = useFtRoster()
  const { station } = useWidgetSelection()
  const refusal = useCallRefusal()
  const { narrow, sm } = useNarrow()
  const held = useHeldOrder(lists[kind], r?.slot ?? 0)
  const rows = held.rows
  const live = (row: GuidedRow | undefined) => (row && !held.leaving.has(row.call) ? row : undefined)
  const guard = useShiftGuard()
  const myCall = useFtDecodes()?.myCall ?? ''
  const select = (call: string) => {
    selectStation(call)
    frame.onSelectStation?.(call)
  }
  const firstClick = useFirstClick((call) => live(rows.find((x) => x.call === call)))
  const roving = useRovingList(rows.length, (i, mods) => {
    const row = live(rows[i])
    if (!row) return
    if (mods.shift) workRow(frame, row)
    else select(row.call)
  })
  if (!lists.ready) return null
  const workable = kind === 'workable'
  const title = workable ? t('guided.panel.workable') : t('guided.panel.watching')
  const id = workable ? 'guidedWorkable' : 'guidedWatching'
  return (
    <div ref={guard.ref} className={`gd-list gd-${kind}${narrow ? ' gd-list-narrow' : ''}${sm ? ' gd-list-sm' : ''}`} data-guided={kind}>
      <div className="panel-header">
        <h2>{title}</h2>
        <span className="count-badge">{rows.length - held.leaving.size}</span>
        <span className="gd-legend">{workable ? t('guided.workable.legend') : t('guided.watching.legend')}</span>
        <PaneCloseButton title={title} {...frame.paneClose?.(id)} />
      </div>
      <div className="gd-colhead" aria-hidden="true">
        {workable && <span className="gd-mark" />}
        <span className="gd-call">{t('guided.col.call')}</span>
        {workable && <span className="gd-country">{t('guided.col.country')}</span>}
        <span className="gd-needcol">{t('guided.col.need')}</span>
        {workable && <span className="gd-db">{t('guided.col.db')}</span>}
        <span className="gd-now">{workable ? t('guided.col.now') : t('guided.col.why')}</span>
        {workable && <span className="gd-btncol" />}
      </div>
      {rows.length === 0 ? (
        <p className="gd-empty">{workable ? t('guided.workable.empty') : t('guided.watching.empty')}</p>
      ) : (
        <div
          className="gd-rows"
          role="listbox"
          aria-label={title}
          {...held.holdProps}
          {...firstClick.containerProps}
          onKeyDown={roving.containerProps.onKeyDown}
          onDoubleClick={(e) => {
            const key = (e.target as Element).closest('.gd-row')?.getAttribute('data-first-click')
            const row = firstClick.double(key ?? '')
            if (!row) return
            e.stopPropagation()
            if (guard.allowDouble(row.call)) workRow(frame, row)
          }}
        >
          {rows.map((row, i) => {
            const rp = roving.rowProps(i)
            const leaving = held.leaving.has(row.call)
            return (
              <div
                key={row.call}
                {...firstClickRow(row.call)}
                {...guard.rowProps(row.call)}
                data-moved={guard.marked === row.call ? t('guided.moved') : undefined}
                role="option"
                aria-selected={row.call === station}
                className={`gd-row${narrow ? ' gd-row-narrow' : ''}${row.dim ? ' gd-dim' : ''}${leaving ? ' gd-leaving' : ''}${row.call === station ? ' selected' : ''}`}
                tabIndex={rp.tabIndex}
                ref={rp.ref as (el: HTMLDivElement | null) => void}
                onFocus={rp.onFocus}
                onMouseDown={(e) => {
                  // A gesture's first press on the row itself (not its Call, which is guarded on its own).
                  if (e.detail <= 1 && !(e.target as Element).closest('button')) guard.onFirstPress(row.call)
                }}
                onClick={(e) => {
                  if (!firstClick.click(row.call, e.detail)) return
                  roving.setActive(i)
                  select(row.call)
                }}
                title={t('guided.row.title', { call: row.call })}
                aria-label={t('guided.row.aria', { call: row.call, meta: (workable ? [row.country, snrText(row.snr), nowWords(row.now, myCall)] : [whyWords(row.why)]).filter(Boolean).join(' · ') })}
              >
                {workable && (
                  <span className={`gd-mark${row.heardYou ? ' on' : ''}`} title={row.heardYou ? t('guided.heardYou.title') : undefined} aria-label={row.heardYou ? t('guided.heardYou.title') : undefined} />
                )}
                <span className="gd-call mono">{row.call}</span>
                {workable && <span className="gd-country">{row.country ?? ''}</span>}
                <span className="gd-needcol">
                  <NeedChips tags={row.tags} />
                  {row.dim && (
                    <span className="gd-worked" title={t('guided.worked.title')}>
                      {t('guided.worked.label')}
                    </span>
                  )}
                </span>
                {workable && <span className={`gd-db mono snr-${snrClass(row.snr)}`}>{snrText(row.snr)}</span>}
                <span className="gd-now" title={workable ? nowWords(row.now, myCall) : whyWords(row.why)}>
                  {workable ? nowWords(row.now, myCall) : whyWords(row.why)}
                </span>
                {workable && (
                  <button
                    type="button"
                    className={`gd-call-btn${narrow ? ' gd-call-btn-narrow' : ''}`}
                    disabled={refusal != null || leaving}
                    title={refusal ?? (leaving ? t('guided.leaving.title', { call: row.call }) : t('guided.call.title', { call: row.call }))}
                    aria-label={t('guided.call.aria', { call: row.call })}
                    onPointerDown={() => guard.onPress(row.call)}
                    onClick={() => guard.allow(row.call) && workRow(frame, row)}
                  >
                    {t('guided.call.label')}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function GuidedWorkableWidget(_: CockpitWidgetProps) {
  return <StationList kind="workable" />
}

export function GuidedWatchingWidget(_: CockpitWidgetProps) {
  return <StationList kind="watching" />
}

/** The contact card (see the header). */
export function GuidedContactWidget(_: CockpitWidgetProps) {
  const frame = useFtFrame()
  const { card, partner, band, mode } = useContactCard()
  const lists = useGuidedLists()
  const qso = useFtQso()
  const turnedTo = useTurnedTo(card.kind === 'contact' ? card.call : null)
  const { narrow } = useNarrow()
  const cls = `gd-contact${narrow ? ' gd-contact-narrow' : ''}`
  if (!lists.ready) return null
  const close = <PaneCloseButton title={t('guided.panel.contact')} {...frame.paneClose?.('guidedContact')} />
  if (card.kind !== 'contact') {
    const line = card.kind === 'cq' ? t('guided.contact.cq') : lists.heard === 0 ? t('guided.contact.idle.empty', { band }) : t('guided.contact.idle')
    const needed = lists.workable.filter((w) => w.needed).length + lists.watching.filter((w) => w.needed).length
    const words = `${line}${card.kind === 'cq' && card.count > 0 ? ` ${t('guided.contact.sent', { count: card.count })}` : ''}`
    // NOT IN A CONTACT (idle, or calling CQ): ONE LINE (the operator's pick, 2026-12-16), its own fixed height
    // (cockpit-panes.css `.gd-contact-idle`); the full card only during a contact, one height through all its steps.
    return (
      <div className={`${cls} gd-contact-idle`} data-state={card.kind}>
        <div className="gd-contact-line">
          <span className="gd-kicker">{t('guided.panel.contact')}</span>
          <p className="gd-sentence" title={words}>
            {words}
          </p>
          <div className="gd-figures">
            <span className="gd-figure"><b>{lists.heard}</b> {t('guided.contact.figure.heard')}</span>
            <span className="gd-figure"><b>{needed}</b> {t('guided.contact.figure.needed')}</span>
            <span className="gd-figure"><b>{lists.heardYou}</b> {t('guided.contact.figure.heardYou')}</span>
          </div>
          {close}
        </div>
      </div>
    )
  }
  const names = stepNames(card.order)
  const report = qso?.rxReport != null ? formatReport(qso.rxReport) : '—'
  const sentence = sentenceWords(card.sentence, { call: card.call, report, band, mode })
  const noticeText =
    card.notice === 'watchdog'
      ? t('guided.notice.watchdog')
      : card.notice === 'stalled'
        ? t('guided.notice.stalled', { call: card.call, count: card.count })
        : card.notice === 'txOff'
          ? t('guided.notice.txOff')
          : card.notice === 'turnedAway'
            ? t('guided.notice.turnedAway', { call: card.call, other: turnedTo ?? '' })
            : null
  const line = noticeText ?? sentence
  const meta = [partner?.country, qso?.dxgrid ?? partner?.grid].filter(Boolean).join(' · ')
  const stepState = (n: number) => (n < card.step ? 'done' : n === card.step ? 'now' : 'todo')
  const actions = (
    <div className="gd-actions">
      {frame.onResend && (
        <button type="button" className={`gd-act${qso?.stalled ? ' gd-lit' : ''}`} onClick={frame.onResend} title={t('guided.sendAgain.title')}>
          {t('guided.sendAgain.label')}
        </button>
      )}
      {frame.onClearContact && (
        <button type="button" className="gd-act" onClick={frame.onClearContact} title={t('guided.endContact.title', { call: card.call })}>
          {t('guided.endContact.label')}
        </button>
      )}
    </div>
  )
  if (narrow) {
    // A PHONE-SIZED FRAME: TWO LINES, so Workable keeps about four rows under a live contact. The call, the five steps
    // as dots (each named in its tooltip and to a screen reader), Send again, End contact and ✕; under them the one
    // sentence. Who they are, their report and the count are the tooltips; one height through every step, as above.
    const sent = t('guided.contact.sent', { count: card.count })
    return (
      <div className={`${cls} gd-contact-compact`} data-state="contact" data-step={card.step}>
        <div className="gd-compact-line">
          <span className="gd-dx mono" title={[meta, t('guided.contact.theyGave', { report })].filter(Boolean).join(' · ')}>
            {card.call}
          </span>
          <ol className="gd-dots" aria-label={t('guided.steps.aria')}>
            {names.map((name, i) => {
              const state = stepState(i + 1)
              return (
                <li key={i} className="gd-dot" data-step-state={state} aria-current={state === 'now' ? 'step' : undefined} title={stepWords(name)}>
                  <span className="sr-only">{stepWords(name)}</span>
                </li>
              )
            })}
          </ol>
          {actions}
          {close}
        </div>
        <p className={`gd-sentence${noticeText ? ' gd-notice' : ''}`} title={`${line} ${sent}`}>
          {line}
        </p>
      </div>
    )
  }
  return (
    <div className={cls} data-state="contact" data-step={card.step}>
      <div className="gd-contact-head">
        <span className="gd-kicker">{t('guided.contact.inProgress')}</span>
        {close}
      </div>
      <div className="gd-contact-body">
        <div className="gd-who">
          <span className="gd-dx mono">{card.call}</span>
          <span className="gd-meta">{meta}</span>
          <span className="gd-meta">{t('guided.contact.theyGave', { report })}</span>
        </div>
        <div className="gd-progress">
          <ol className="gd-steps" aria-label={t('guided.steps.aria')}>
            {names.map((name, i) => {
              const n = i + 1
              const state = stepState(n)
              return (
                <li key={n} className="gd-step" data-step-state={state} aria-current={state === 'now' ? 'step' : undefined}>
                  <span className="gd-step-no" aria-hidden="true">{state === 'done' ? '✓' : n}</span>
                  <span className="gd-step-long">{stepWords(name)}</span>
                </li>
              )
            })}
          </ol>
          <p className={`gd-sentence${noticeText ? ' gd-notice' : ''}`} title={line}>
            {line}
          </p>
          <p className="gd-count">{t('guided.contact.sent', { count: card.count })}</p>
        </div>
        {actions}
      </div>
    </div>
  )
}

/** Whom the partner is answering now, from the roster, when it is not the operator. */
function useTurnedTo(call: string | null): string | null {
  const r = useFtRoster()
  return call ? (r?.stations.find((s) => sameCall(s.call, call))?.calling ?? null) : null
}

/** Dismissed callers, keyed on call and the period they were last heard in: they come back when they call again. */
function useDismissed(): { has: (row: GuidedRow) => boolean; add: (row: GuidedRow) => void } {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set())
  const key = (row: GuidedRow) => `${row.call}@${row.lastHeardSlot}`
  return { has: (row) => keys.has(key(row)), add: (row) => setKeys((k) => new Set([...k, key(row)])) }
}

/** Calling you (see the header). */
export function GuidedCallersWidget(_: CockpitWidgetProps) {
  const frame = useFtFrame()
  const lists = useGuidedLists()
  const d = useFtDecodes()
  const { card } = useContactCard()
  const dismissed = useDismissed()
  const refusal = useCallRefusal()
  const { narrow } = useNarrow()
  const guard = useShiftGuard()
  if (!lists.ready) return null
  const callers = lists.callers.filter((c) => !dismissed.has(c))
  const offered = answerOffered(card)
  const busyWith = card.kind === 'contact' ? card.call : ''
  const answer = (row: GuidedRow) => {
    // Their latest line to the operator in this period's feed: answered as a double-click on that decode answers it.
    const line = [...(d?.decodes ?? [])].reverse().find((x) => x.from && sameCall(x.from, row.call) && x.directedToMe && !x.mine)
    if (line?.from) frame.onCall(line.from, undefined, line.message, line.snr, line.freqHz)
    else workRow(frame, row)
  }
  const title = t('guided.panel.callers')
  const answerTitle = (call: string): string => refusal ?? (offered ? t('guided.callers.answer.title', { call }) : t('guided.callers.answer.busy', { call: busyWith }))
  return (
    <div ref={guard.ref} className={`gd-callers${narrow ? ' gd-callers-narrow' : ''}`} data-calling={callers.length > 0 ? '' : undefined}>
      <div className="panel-header">
        <h2>{title}</h2>
        {callers.length > 0 && <span className="count-badge">{callers.length}</span>}
        <PaneCloseButton title={title} {...frame.paneClose?.('guidedCallers')} />
      </div>
      {callers.length === 0 ? (
        <p className="gd-empty">{t('guided.callers.none')}</p>
      ) : (
        <div className="gd-caller-rows">
          {callers.map((row): ReactNode => (
            <div key={row.call} className="gd-caller" {...guard.rowProps(row.call)} data-moved={guard.marked === row.call ? t('guided.moved') : undefined}>
              <span className="gd-call mono">{row.call}</span>
              <span className="gd-meta">{[row.country, snrText(row.snr)].filter(Boolean).join(' · ')}</span>
              <NeedChips tags={row.tags} />
              <button type="button" className="gd-answer" disabled={!offered || refusal != null} title={answerTitle(row.call)} aria-label={t('guided.callers.answer.aria', { call: row.call })} onPointerDown={() => guard.onPress(row.call)} onClick={() => guard.allow(row.call) && answer(row)}>
                {t('guided.callers.answer')}
              </button>
              <button type="button" className="gd-dismiss" title={t('guided.callers.dismiss.title', { call: row.call })} onClick={() => dismissed.add(row)}>
                {t('guided.callers.dismiss')}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
