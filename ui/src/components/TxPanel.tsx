import type { Ref } from 'react'
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The six rows are
// WSJT-X's Tx1–Tx6 slots: the row NAME (`Tx 3`), the generated message text, the DX call and
// grid, and the 73/RR73 macro suggestions are tokens and stay in the code. What moved is the
// prose around them.
import { t } from '../i18n'
import { PaneCloseButton } from './panes/PaneCloseButton'
import type { StdMessages } from '../txMessages'
import { upperTyped } from '../typedInput'

/** WSJT-X's own name for a message slot — `Tx 1`…`Tx 6`, the token the Alt+N hints and the
 *  panel's own accessible name point at. */
const TX_ROW = 'Tx'

interface Props {
  dxCall: string
  dxGrid: string
  onDxCall: (v: string) => void
  onDxGrid: (v: string) => void
  /** The generated standard messages (tx5/tx6 here are only the baselines —
   * the editable values arrive via `tx5` and `tx6`). */
  messages: StdMessages
  /** Editable Tx5 free text. Lifted to the cockpit so F4 / Alt+5 reach it. */
  tx5: string
  onTx5: (v: string) => void
  /** Editable Tx6 (Call CQ) text. Auto-tracks the generated CQ until edited
   * for a directed CQ (CQ DX / CQ NA / CQ POTA / CQ TEST / …). */
  tx6: string
  onTx6: (v: string) => void
  /** A Tx6 edit finished (Enter, or the box left): WSJT-X's `on_tx6_editingFinished`, which tells the engine the CQ
   * word typed (useFtTxMachine `finishTx6Edit`). */
  onTx6Done?: () => void
  /** While a contest runs, the CQ its Running calls (`snap.contestCq`): the row shows it, read-only,
   * in place of `tx6`, and Tx 6 calls the contest's Running. Absent or null: the row is `tx6`. */
  tx6Contest?: string | null
  /** 0-based row queued as the next TX (qso.txNow match, else the local pick);
   * null = nothing queued. */
  nextIndex: number | null
  /** Fire row n (1-based): Tx6 = Call CQ; Tx1–Tx5 = override the next TX. */
  onTx: (n: number) => void
  /** The tier answers no station (a beacon, or a receive-only mode): Tx1–Tx5 are disabled, as
   *  the station refuses them there. Disabling moves nothing — the rows keep their place. */
  worksNobody?: boolean
  /** Regenerate the std messages (resets an edited Tx5/Tx6 to its baseline). */
  onGenerate: () => void
  /** Clear DX Call + DX Grid (the F4 action). */
  onClear: () => void
  /** Tx5 free-text suggestions (settings QSO macros + the stock 73/RR73). */
  qsoMacros: string[]
  /** Narrow single-column layout for the side rail (Classic two-pane): DX
   * fields wrap on one row, the six Tx rows stack below — no wide dead space. */
  compact?: boolean
  /** THE PANE'S OWN ✕ (panelHost.closeProps) — the SAME setPanelState the ⊞ Panels
   * `txmsgs` tick makes. It rides the DX Call / DX Grid row because that row is this
   * panel's head; there is no other. Hiding this pane mid-CQ ends NOTHING — the over in
   * flight completes and Stop TX stays in the QSO strip, where no ⊞ id reaches it (THE
   * STOP LINE) — so it carries no consequence note, and must not. */
  onRemove?: () => void
  hideNote?: string
  /** This pane's ⊞ label, for the ✕'s accessible name. */
  paneTitle?: string
  /** The pane's id, where its cockpit arranges by drag: the Tx1–Tx6 machine has no title bar, so a ⠿ grip
   *  at the head of its DX row is what it is dragged by (panes/PaneDrag). Absent: no grip. */
  grip?: string
  /** The panel's own box, for the Classic divider above it that sizes it (layout L5). */
  stripRef?: Ref<HTMLElement>
}

/**
 * The WSJT-X Tx1–Tx6 standard-message panel (Classic layout). Semantics are
 * stock: DX Call/Grid drive Generate-Std-Msgs; each row has a "next" dot and a
 * Tx button; Tx6 is the editable Call-CQ path (supports directed CQ tokens
 * like "CQ DX", "CQ POTA", "CQ TEST"); Tx5 is editable free text. Only the
 * visual theme is modern — the message machine itself replicates WSJT-X.
 */
export function TxPanel({
  dxCall,
  dxGrid,
  onDxCall,
  onDxGrid,
  messages,
  tx5,
  onTx5,
  tx6,
  onTx6,
  onTx6Done,
  tx6Contest = null,
  nextIndex,
  onTx,
  worksNobody = false,
  onGenerate,
  onClear,
  qsoMacros,
  compact = false,
  onRemove,
  hideNote,
  paneTitle,
  grip,
  stripRef,
}: Props) {
  const canTx = dxCall.trim().length > 0 && !worksNobody
  const rows: { n: number; text: string }[] = [
    { n: 1, text: messages.tx1 },
    { n: 2, text: messages.tx2 },
    { n: 3, text: messages.tx3 },
    { n: 4, text: messages.tx4 },
    { n: 5, text: tx5 },
    { n: 6, text: tx6Contest ?? tx6 },
  ]
  // Stock defaults first, then the operator's QSO macros (deduped).
  const tx5Options = Array.from(new Set(['73', 'RR73', ...qsoMacros]))

  return (
    <section
      ref={stripRef}
      className={`tx-panel panel${compact ? ' tx-panel-compact' : ''}`}
      aria-label={t('operate.tx.aria')}
    >
      <div className="txp-dx">
        {grip && (
          <span className="txp-grip" data-pane-grip={grip} aria-hidden="true" title={t('panels.drag.grip.title', { pane: paneTitle ?? t('operate.tx.aria') })}>
            ⠿
          </span>
        )}
        <label className="txp-field">
          <span>{t('operate.tx.dxCall.label')}</span>
          <input
            type="text"
            value={dxCall}
            maxLength={11}
            spellCheck={false}
            autoCapitalize="characters"
            placeholder="—"
            aria-label={t('operate.tx.dxCall.aria')}
            onChange={(e) => onDxCall(upperTyped(e.target))}
          />
        </label>
        <label className="txp-field">
          <span>{t('operate.tx.dxGrid.label')}</span>
          <input
            type="text"
            value={dxGrid}
            maxLength={6}
            spellCheck={false}
            autoCapitalize="characters"
            placeholder="—"
            aria-label={t('operate.tx.dxGrid.aria')}
            onChange={(e) => onDxGrid(upperTyped(e.target))}
          />
        </label>
        {/* THE PANE'S OWN ✕, last on the DX row — `.cockpit-popout` carries
            `margin-left: auto`, so in the compact (row) layout Operate uses it parks at the
            right edge of the row the operator's eye already ends on. */}
        <PaneCloseButton title={paneTitle ?? t('operate.tx.aria')} onRemove={onRemove} hideNote={hideNote} />
        <div className="txp-dx-actions">
          <button
            type="button"
            className="txp-gen"
            onClick={onGenerate}
            title={t('operate.tx.generate.title')}
          >
            {t('operate.tx.generate.label')}
          </button>
          <button type="button" className="txp-clear" onClick={onClear} title={t('operate.tx.clear.title')}>
            {t('operate.tx.clear.label')}
          </button>
        </div>
      </div>

      <div className="txp-rows" role="group" aria-label={t('operate.tx.rows.aria')}>
        {rows.map(({ n, text }) => {
          const isNext = nextIndex === n - 1
          const disabled = n !== 6 && (!canTx || !text.trim())
          return (
            <div key={n} className={`txp-row${isNext ? ' next' : ''}`}>
              <span
                className={`txp-dot${isNext ? ' on' : ''}`}
                title={isNext ? t('operate.tx.next.title') : undefined}
                aria-hidden="true"
              />
              {n === 5 ? (
                <>
                  <input
                    type="text"
                    className="txp-msg txp-free mono"
                    value={tx5}
                    maxLength={13}
                    spellCheck={false}
                    list="txp-tx5-macros"
                    placeholder={t('operate.tx.tx5.placeholder')}
                    aria-label={t('operate.tx.tx5.aria')}
                    onChange={(e) => onTx5(upperTyped(e.target))}
                  />
                  <datalist id="txp-tx5-macros">
                    {tx5Options.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </>
              ) : n === 6 ? (
                <div className="txp-cq-field">
                  <input
                    type="text"
                    className="txp-msg txp-free txp-cq-edit mono"
                    value={tx6Contest ?? tx6}
                    readOnly={tx6Contest != null}
                    maxLength={22}
                    spellCheck={false}
                    placeholder={t('operate.tx.tx6.placeholder')}
                    aria-label={tx6Contest != null ? t('operate.tx.tx6.contest.aria') : t('operate.tx.tx6.aria')}
                    onChange={(e) => onTx6(upperTyped(e.target))}
                    onBlur={onTx6Done}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') onTx6Done?.()
                    }}
                  />
                  <div className="txp-cq-hint">
                    {tx6Contest != null ? t('operate.tx.tx6.contest.hint') : t('operate.tx.tx6.hint')}
                  </div>
                </div>
              ) : (
                <span className="txp-msg mono">{text || '—'}</span>
              )}
              <button
                type="button"
                className={`txp-btn${n === 6 ? ' txp-cq' : ''}`}
                disabled={disabled}
                onClick={() => onTx(n)}
                title={
                  n === 6
                    ? t('operate.tx.callCq.title')
                    : t('operate.tx.send.title', { n })
                }
              >
                {TX_ROW} {n}
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
