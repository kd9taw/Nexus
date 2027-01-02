// FT'S DOCK: the keys, Tx1–Tx6 and the log box, a direct child of FT's board frame (`.cockpit-txdock`), under the canvas.
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The six rows' names (`Tx 1`…`Tx 6`), the generated
// messages, the DX call and grid and the 73/RR73 suggestions are tokens, as in TxPanel; the prose is in the catalogue.
//
// WHAT THIS MODULE GUARANTEES
//   · NOTHING SENT, NOR WHEN, CHANGES. Every control here calls the Tx1–Tx6 machine the cockpit runs (useFtTxMachine),
//     with the guards TxPanel gives it: a row fires `doTx(n)`; Tx1–Tx5 are disabled with no DX call, on a tier that works
//     nobody, or with no text; Tx6 is never disabled (it is sent as typed; the station refuses what it cannot send); Tx5 and Tx6 are
//     edited in place with TxPanel's limits; Tx6 is read-only while a contest's CQ stands in it. Log QSO is the strip's
//     Log QSO (its handler, its disabled rule, its waiting count). Stop TX is not here: it is the strip's, and no
//     control of the dock has a stop word.
//   · ITS HEIGHT NEVER DEPENDS ON STATE. Every row and cell is drawn in every state, a text that does not fit ends in an
//     ellipsis, and the waiting count is out of the flow, so the strip's parked line above it (useDockPark) never moves
//     for what the dock holds.
//   · ITS FORM IS THE FRAME'S WIDTH CLASS (`data-dock-form`): one row from xl, two rows at lg and md (the meters cell
//     too at md), and below md, or wherever the frame folds it (`FrameInfo.fold`), FOLDED: no box of its own
//     (cockpit-panes.css `.cockpit-txdock[data-fold='on']`), its parts in the frame's flow at the end of the scroll, each
//     its full width, not parked. Never by state.
//   · THE TX 6 ROW CARRIES THE CQ CHIP (CqWordPicker) between its fire button and its box: the word the CQ carries, picked
//     from a list (it sends nothing; it is a Tx6 edit of the word). A TX control, so the dock's only; one width always.
//     A Tx6 edit finished (Enter, or the box left) tells the engine the word typed (`finishTx6Edit`), as the chip does;
//     while the run calls CQ it hands over the row itself, keyed as typed at the next over, as WSJT-X keys its box.
//   · THE ROW ARMED TO GO NEXT is marked (`data-next`, the warning colour's underline): the same `nextIndex` as TxPanel's dot.
//   · THE SIMPLE LAYOUT HAS ITS OWN TWO FORMS, CHOSEN IN CODE FROM THE LAYOUT AND THE FRAME'S WIDTH CLASS
//     (features/boards/simpleForm), never from a board. `simple` (md and lg): ONE ROW of Tx ▴, the message armed to go
//     next as a readout, the TX meters, and the log line with Log QSO; Generate, Clear and the six rows are the SAME
//     ELEMENTS with the same handlers and the same disabled rules, drawn in a sheet that Tx ▴ opens upward over the
//     foot of the canvas (components/FrameSheet: capped at the room the strip leaves, never over the strip). Tx ▴
//     fires nothing but that toggle, and the readout is words, not a button. `simpleRows` (xl and wider, the
//     operator's ruling): the six rows are drawn in the row itself and there is no Tx ▴. Drive and the amplifier's
//     controls are the strip's ⋯ in both. The keys of the FT screen (Ctrl+1 to 6, Alt+1 to 6, Alt+G, Alt+Q) call the
//     Tx machine directly (components/ftKeys), so they fire the same with the sheet open or closed. FULL'S FORMS AND
//     `dockForm` ARE NOT TOUCHED: in the Full layout the dock draws the same elements in the same order.
//   · THE GUIDED BOARD SHOWS THE SIX ROWS BEHIND ONE KEY AT EVERY WIDTH (`rowsBehindKey`, the operator's ruling): the
//     `simple` form's key and sheet in either layout, the meters where that layout's own form has them; and where the
//     frame folds the dock (below md, or a short window), the same key opens the keys and the rows in place, in the
//     folded flow (a folded dock is no box a sheet could stand on). The same elements, the same handlers: nothing is
//     lost, each row is one press away. The one exception to "never a board" in features/boards/simpleForm.
//     Behind the same key, before the keys, the strip's Hold Tx, S&P and free text with Send (`tucked`, the operator's
//     pick, 2026-12-16): the strip's own elements and handlers (OperateQsoStrip `FtTuckedControls`), drawn there on
//     this board only.
import { useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { openQrzPage } from '../api'
import { withErrorToast } from '../toast'
import type { QsoStatus } from '../types'
import { formatReport } from '../txMessages'
import { upperTyped } from '../typedInput'
import { keyChord } from '../platform'
import { useFrameInfo } from '../features/boards/BoardFrame'
import { useFrameSheets } from '../features/boards/frameSheets'
import { useSimpleForm, useSimpleRows } from '../features/boards/simpleForm'
import { AnchoredSheet, SheetButton, useSheetDomId, useSheetOwner } from './FrameSheet'
import type { BoardTier } from '../features/boards/boardGrid'
import type { FtTxMachine } from './useFtTxMachine'
import { CqWordPicker } from './CqWordPicker'
import './ftDock.css'

/** WSJT-X's own name for a message slot, as TxPanel draws it. */
const TX_ROW = 'Tx'
/** The callbook's name on its button: a service's name, a token. */
const QRZ = 'QRZ'

export type DockForm = 'one' | 'two' | 'sm' | 'xs'
/** The Simple layout's two (see the header). */
export type SimpleDockForm = 'simple' | 'simpleRows'

/** The dock's arrangement for the frame's width class. Pure. Before any class: the two-row form. */
export function dockForm(tier: BoardTier | null): DockForm {
  switch (tier) {
    case 'xs':
      return 'xs'
    case 'sm':
      return 'sm'
    case 'xl':
    case 'xxl':
    case 'xxxl':
      return 'one'
    default:
      return 'two'
  }
}

/** Whether the dock draws the TX meters at this width class (below md, where it folds), so the strip draws none
 *  (OperateQsoStrip `metersInDock`). From md the strip's second line has room for them, and the dock's Tx rows the
 *  room they would have taken (measured at 1366×768: the rows' texts were cut beside a meters cell). */
export function dockHasMeters(tier: BoardTier | null): boolean {
  return tier === 'sm' || tier === 'xs'
}

/** …and in the Simple layout's forms (`simple`: features/boards/simpleForm) the dock draws them at every width: its
 *  strip is one line and has no meters cell. */
export function dockDrawsMeters(tier: BoardTier | null, simple: boolean): boolean {
  return simple || dockHasMeters(tier)
}

interface Props {
  /** The cockpit's Tx1–Tx6 machine. */
  tx: FtTxMachine
  /** The contact the sequencer is running (the received report, Log QSO's rule). */
  qso: QsoStatus | null
  /** Tx5's suggestions after the stock 73 and RR73 (Settings QSO macros). */
  qsoMacros: readonly string[]
  /** The meters cell's bars, drawn below md. */
  meters?: ReactNode
  /** Drive and the amplifier's controls, over the bars in the meters cell. */
  power?: ReactNode
  /** The radio or an amplifier reports a temperature (the strip's `has-temps` rule, stable through a contact): the
   *  meters have a third row, and the cell is one fixed height taller. */
  metersTemps?: boolean
  /** Log QSO, the strip's handler. Absent: drawn, disabled. */
  onLog?: () => void
  /** Contacts waiting to be logged. */
  logWaiting?: number
  /** Opens the full log form upward over the canvas. Absent: drawn, disabled, with the reason. */
  onOpenLogForm?: () => void
  /** The callbook and worked-before line for the DX call (one line, ellipsis). */
  lookup?: ReactNode
  /** The Guided board: the six rows behind one key at every width (see the header). */
  rowsBehindKey?: boolean
  /** The Guided board: Hold Tx, S&P and the free text box with Send (components/OperateQsoStrip `FtTuckedControls`),
   *  drawn behind the same key, before the keys and the rows. Drawn only with `rowsBehindKey`. */
  tucked?: ReactNode
}

export function FtDock({ tx, qso, qsoMacros, meters, power, metersTemps = false, onLog, logWaiting = 0, onOpenLogForm, lookup, rowsBehindKey = false, tucked }: Props) {
  const { tier, fold } = useFrameInfo()
  // THE SIMPLE LAYOUT'S FORM (see the header): by the layout and the frame's width class alone.
  const simple = useSimpleForm()
  const simpleRows = useSimpleRows()
  const form: DockForm | SimpleDockForm = rowsBehindKey && !fold ? 'simple' : simple ? (simpleRows ? 'simpleRows' : 'simple') : dockForm(tier)
  // Guided, folded: the key opens the keys and the rows in place (see the header).
  const [rowsOpen, setRowsOpen] = useState(false)
  const sheets = useFrameSheets()
  const sheetId = useSheetDomId()
  useSheetOwner('tx')
  const sheetOpen = form === 'simple' && sheets.open === 'tx'
  const canTx = tx.dxCall.trim().length > 0 && !tx.txWorksNobody
  const rows: { n: number; text: string }[] = [
    { n: 1, text: tx.msgs.tx1 },
    { n: 2, text: tx.msgs.tx2 },
    { n: 3, text: tx.msgs.tx3 },
    { n: 4, text: tx.msgs.tx4 },
    { n: 5, text: tx.tx5 },
    { n: 6, text: tx.contestCq ?? tx.tx6 },
  ]
  const tx5Options = Array.from(new Set(['73', 'RR73', ...qsoMacros]))
  // The report this station sends is Tx2's last word (genStdMessages builds it from the DX's heard SNR).
  const sent = tx.msgs.tx2 ? tx.msgs.tx2.trim().split(/\s+/).pop() ?? '' : ''
  const rcvd = qso?.rxReport != null ? formatReport(qso.rxReport) : ''
  const call = tx.dxCall.trim().toUpperCase()
  // THE DOCK'S PARTS, ONE ELEMENT EACH FOR EVERY FORM: the keys, the six rows and the log box are drawn here once, and
  // each form only says where they stand (Full: in the dock, in this order; `simple`: the keys and rows in the sheet).
  const keysEl = (
    <div className="ftdock-keys">
      {/* The key hints are the FT screen's keys (components/ftKeys), named in the tooltip and to assistive technology. */}
      <button type="button" className="ftdock-key" onClick={tx.handleGenerate} title={`${t('operate.tx.generate.title')} · ${keyChord(['alt'], 'G')}`} aria-keyshortcuts="Alt+G">
        {t('operate.tx.generate.label')}
      </button>
      <button type="button" className="ftdock-key" onClick={tx.clearDxAndContact} title={t('operate.tx.clear.title')}>
        {t('operate.tx.clear.label')}
      </button>
    </div>
  )
  const rowsEl = (
    <div className="ftdock-rows" role="group" aria-label={t('operate.tx.rows.aria')}>
      {rows.map(({ n, text }) => {
        const isNext = tx.nextIndex === n - 1
        const disabled = n !== 6 && (!canTx || !text.trim())
        const fire = (
          <button
            type="button"
            className={`ftdock-fire${n === 6 ? ' ftdock-cq' : ''}`}
            disabled={disabled}
            onClick={() => tx.doTx(n)}
            // The row's tooltip is TxPanel's own (FtDock.test); its keys are named to assistive technology.
            title={n === 6 ? t('operate.tx.callCq.title') : t('operate.tx.send.title', { n })}
            aria-keyshortcuts={`Control+${n} Alt+${n}`}
          >
            {TX_ROW} {n}
          </button>
        )
        return (
          <div key={n} className="ftdock-row" data-next={isNext ? '' : undefined} title={isNext ? t('operate.tx.next.title') : undefined}>
            {fire}
            {n === 5 ? (
              <>
                <input
                  type="text"
                  className="ftdock-text ftdock-edit mono"
                  value={tx.tx5}
                  maxLength={13}
                  spellCheck={false}
                  list="ftdock-tx5-macros"
                  placeholder={t('operate.tx.tx5.placeholder')}
                  aria-label={t('operate.tx.tx5.aria')}
                  onChange={(e) => tx.handleTx5(upperTyped(e.target))}
                />
                <datalist id="ftdock-tx5-macros">
                  {tx5Options.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </>
            ) : n === 6 ? (
              <>
                <CqWordPicker word={tx.cqType} onPick={tx.pickCqType} contestCq={tx.contestCq} mycall={tx.myCall} />
                <input
                  type="text"
                  className="ftdock-text ftdock-edit ftdock-tx6 mono"
                  value={tx.contestCq ?? tx.tx6}
                  readOnly={tx.contestCq != null}
                  maxLength={22}
                  spellCheck={false}
                  placeholder={t('operate.tx.tx6.placeholder')}
                  aria-label={tx.contestCq != null ? t('operate.tx.tx6.contest.aria') : t('operate.tx.tx6.aria')}
                  title={tx.contestCq != null ? t('operate.tx.tx6.contest.hint') : t('operate.tx.tx6.hint')}
                  onChange={(e) => tx.handleTx6(upperTyped(e.target))}
                  onBlur={tx.finishTx6Edit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') tx.finishTx6Edit()
                  }}
                />
              </>
            ) : (
              <span className="ftdock-text mono" title={text || undefined}>
                {text || '—'}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
  const metersEl = (
    <>
      {/* The strip's meters cell's own class (`.cq-telemetry`, styles.css): ONE fixed height whatever the meters hold (the hint
          before the first over, two rows of bars, a "not reported" row), so the first key-down never grows the dock. */}
      {dockDrawsMeters(tier, simple) && (
        <div className="ftdock-meters">
          {/* Drive and the amplifier's controls: the strip's ⋯ in the Simple forms. */}
          {power != null && !simple && <div className="ftdock-power">{power}</div>}
          <div className={`cq-telemetry${metersTemps ? ' has-temps' : ''}`}>{meters}</div>
        </div>
      )}
    </>
  )
  const logEl = (
    <div className="ftdock-log">
      <div className="ftdock-log-line">
        <input
          type="text"
          className="ftdock-call mono"
          value={tx.dxCall}
          maxLength={11}
          spellCheck={false}
          autoCapitalize="characters"
          placeholder="—"
          aria-label={t('operate.tx.dxCall.aria')}
          onChange={(e) => tx.editDxCall(upperTyped(e.target))}
        />
        <input
          type="text"
          className="ftdock-grid mono"
          value={tx.dxGrid}
          maxLength={6}
          spellCheck={false}
          autoCapitalize="characters"
          placeholder="—"
          aria-label={t('operate.tx.dxGrid.aria')}
          onChange={(e) => tx.setDxGrid(upperTyped(e.target))}
        />
        <span className="ftdock-rpt">
          <span className="ftdock-rpt-label">{t('operate.dock.sent')}</span>
          <span className="mono">{sent || '—'}</span>
        </span>
        <span className="ftdock-rpt">
          <span className="ftdock-rpt-label">{t('operate.dock.rcvd')}</span>
          <span className="mono">{rcvd || '—'}</span>
        </span>
        <span className="ftdock-logq">
          <button
            type="button"
            className="ftdock-logbtn"
            onClick={onLog}
            disabled={!onLog || (!qso?.dxcall && logWaiting === 0)}
            title={`${logWaiting > 0 ? t('operate.strip.log.titleWaiting', { count: logWaiting }) : t('operate.strip.log.title')} · ${keyChord(['alt'], 'Q')}`}
            aria-label={logWaiting > 0 ? t('operate.strip.log.ariaWaiting', { count: logWaiting }) : undefined}
          >
            {t('operate.strip.log.label')}
          </button>
          {/* Out of the flow, on the button's corner, as the strip's: a count never moves anything. */}
          {logWaiting > 0 && (
            <span className="ftdock-waiting" aria-hidden="true">
              {logWaiting}
            </span>
          )}
        </span>
      </div>
      <div className="ftdock-log-line">
        <span className="ftdock-log-label">{t('operate.dock.log')}</span>
        <span className="ftdock-lookup">{lookup}</span>
        <button type="button" className="ftdock-qrz" disabled={!call} onClick={() => void withErrorToast(() => openQrzPage(call), t('callbook.qrzPage.failed', { call }))} title={`${t('operate.dock.qrz.title')} · ${keyChord(['ctrl'], 'L')}`} aria-keyshortcuts="Control+L">
          {QRZ}
        </button>
        <button
          type="button"
          className="ftdock-form"
          disabled={!onOpenLogForm}
          onClick={onOpenLogForm}
          title={onOpenLogForm ? t('operate.dock.form.title') : t('operate.dock.form.none')}
        >
          {t('operate.dock.form.label')}
        </button>
      </div>
    </div>
  )
  // The message armed to go next, as the Simple row reads it out: the same `nextIndex` the rows mark.
  const next = rows.find(({ n }) => tx.nextIndex === n - 1)
  return (
    <section className="cockpit-txdock ft-dock" data-dock-form={form} data-fold={fold ? 'on' : undefined} aria-label={t('operate.dock.aria')}>
      {form === 'simple' ? (
        <>
          {/* Tx ▴ opens the six rows' sheet and fires nothing else; the readout beside it is words, never a button. */}
          <SheetButton sheet="tx" controls={sheetId} className="ftdock-txbtn" title={t('simple.dock.tx.title')}>
            {rowsBehindKey ? t('guided.dock.tx.label') : t('simple.dock.tx.label')}
          </SheetButton>
          <span className="ftdock-next" title={t('operate.tx.next.title')}>
            <span className="ftdock-next-label">{t('simple.dock.next')}</span>
            <span className="ftdock-next-text mono">{next ? `${TX_ROW}${next.n} ${next.text || '—'}` : '—'}</span>
          </span>
          {metersEl}
          {logEl}
          {sheetOpen && (
            <AnchoredSheet sheet="tx" id={sheetId} edge="bottom" label={t('simple.dock.tx.aria')} className="ftdock-sheet">
              {rowsBehindKey && tucked}
              {keysEl}
              {rowsEl}
            </AnchoredSheet>
          )}
        </>
      ) : rowsBehindKey ? (
        <>
          <button type="button" className="ftdock-txbtn" aria-expanded={rowsOpen} onClick={() => setRowsOpen((o) => !o)} title={t('simple.dock.tx.title')}>
            {t('guided.dock.tx.label')}
          </button>
          {rowsOpen && tucked}
          {rowsOpen && keysEl}
          {rowsOpen && rowsEl}
          {metersEl}
          {logEl}
        </>
      ) : (
        <>
          {keysEl}
          {rowsEl}
          {metersEl}
          {logEl}
        </>
      )}
    </section>
  )
}
