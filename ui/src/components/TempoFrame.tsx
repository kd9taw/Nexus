// TEMPO IN ITS BOARD FRAME — the main window's Tempo screen (the `chat` view): the radio line and the waterfall in the
// head, the stations, the conversation and band activity on the board, the digital strip and the keyboard dock round
// them. App builds every element and handler it hands in, exactly as it builds them for the three-pane screen.
//
// WHAT IT GUARANTEES
//   · NOTHING SENT, NOR WHEN, CHANGES. Every control is App's handler: the CQ run's toggle and its Resume, 📣 Call CQ
//     (the launchpad's: it STARTS the CQ run — sends a CQ now, arms TX, unpauses and resets the count, App
//     `handleCallCq` → set_chat_cq(true) — and stands, as it did, only while no station is picked), the heartbeat and
//     Roam (the strip's MODE cell; Resume greyed unless the run is paused); the quick replies and the band keys (the
//     dock's keys: a reply is the conversation's send, shown with a station picked; a band key the open broadcast, shown
//     as before only with no station picked or on the band feed); the message box and Send (the dock's send line, the
//     conversation's send or the broadcast as the conversation's own composer chose). TX On, Tune, ATU, Stop TX and Hold
//     Tx are the strip's cluster.
//   · THE DOCK'S ROWS NEVER COME AND GO: with no station picked the send line is drawn and says to pick one (the
//     launchpad had no composer, so nothing could be typed there before either).
//   · A widget that may start a transmission stands in Tempo's frame only (registry `frames: ['tempo']`, `transmits:
//     'starts'`): the stations and band activity (a double-click works a station, App's own lists handed in) and the
//     conversation (a tap on an unacknowledged message of ours sends it again).
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import type { AppSnapshot, BandChannel, ChatMessage, Conversation as Conv, OpMode, Settings, Tier } from '../types'
import { isOnAir } from '../types'
import { bandLabelForMhz } from '../band'
import { CockpitDial, CockpitPower } from './CockpitHeader'
import { FrequencyControl } from './FrequencyControl'
import { TuningStrip } from './TuningStrip'
import { TxAlarmBanner } from './TxAlarmBanner'
import { TxMeters } from './TxMeters'
import { Conversation } from './Conversation'
import { quickRepliesFor } from './Composer'
import { FreetextMeter } from './FreetextMeter'
import { ExchangeFill } from './ExchangeFill'
import { clampToFrames } from '../freetext'
import { caretOf, composingText, insertExchange, typeOnAt } from '../features/contestExchange'
import { BoardFrame } from '../features/boards/BoardFrame'
import { headFillCap } from '../features/boards/BoardCanvas'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { DigitalFrameProvider, type DigitalFramePanes } from '../features/widgets/digital/digitalFrame'
import { TEMPO_BOARD, digitalBoardShown, digitalTabLabel, renderDigitalWidget } from '../features/widgets/digital/digitalBoards'
import { DigitalStrip } from './DigitalStrip'
import { KeyboardDock } from './KeyboardDock'
import { DigitalBoardTools, DigitalLine, useDigitalBoardInUse } from './digitalScreen'
import { useHeadFill, withHeadFill } from './ftScreen'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { headFillValue } from '../features/boards/boardSchema'
import { BOARD_TIERS } from '../features/boards/boardGrid'

/** Tempo's two tiers, as the header named them (tokens). */
const TEMPO_TIERS: { tier: Tier; label: string; slot: string }[] = [
  { tier: 'TempoFast', label: 'TempoFast', slot: 'Fast' },
  { tier: 'TempoDeep', label: 'TempoDeep', slot: 'Deep' },
]
const HEAD_FILL_KEY = 'nexus.tempo.headFill'
/** The three-pane screen's waterfall height: a percentage of its workspace (PaneSeam, `--tempo-wf-h`). */
const OLD_WATERFALL_KEY = 'nexus.split.tempo.waterfall'

/** Set once this window has been offered its old three-pane height: never offered again, so a head height reset to the
 *  factory value stays reset. */
const MIGRATED_KEY = 'nexus.tempo.headFillFromThreePane'

/** THE OPERATOR'S OLD WATERFALL HEIGHT, KEPT: the three-pane screen stored its waterfall's height as a percentage of
 *  its workspace; the frame stores its head's fill height per width class, in em. Once per window (its own marker,
 *  `MIGRATED_KEY`), and only where it has no head height of its own, the old height is carried over for every width
 *  class: the percentage of this window's effective height, in the head's own em (the font size the head's divider
 *  converts with), clamped to the head's range and to the share of the window Tempo's head may take (BoardCanvas
 *  `headFillCap`, 65 %; the canvas's floor holds it on the window as drawn), so a height stored on a tall monitor
 *  cannot fill a small one. The old record
 *  is left as it was. Returns the em to store, or null; pure but for the storage it reads and the marker it writes. */
export function tempoWaterfallMigration(winH: number, fontPx: number): number | null {
  if (surfaceGet(MIGRATED_KEY) != null) return null
  surfaceSet(MIGRATED_KEY, '1')
  const own = surfaceGet(HEAD_FILL_KEY)
  if (own != null && own !== '{}') return null
  const pct = Number(surfaceGet(OLD_WATERFALL_KEY))
  if (!Number.isFinite(pct) || pct <= 0 || !(winH > 0) || !(fontPx > 0)) return null
  return headFillValue(Math.min((pct / 100) * winH, headFillCap(null, 'tempo') * winH) / fontPx)
}

/** The window's effective height in CSS px, and the head's own font size (as its divider reads it, BoardCanvas). */
function headMeasure(head: Element | null): [number, number] {
  const vh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vh-eff'))
  const font = head ? parseFloat(getComputedStyle(head).fontSize) : NaN
  return [Number.isFinite(vh) && vh > 0 ? vh : window.innerHeight, Number.isFinite(font) && font > 0 ? font : 16]
}

export interface TempoFrameProps {
  snap: AppSnapshot
  onSnap?: (s: AppSnapshot) => void
  active: boolean
  tier: Tier
  onTierChange: (t: Tier) => void
  bandPlan: BandChannel[]
  onSetFrequency: (dialMhz: number, band: string, mode: string) => void
  onSetTxLevel: (level: number) => void
  wheelSensitivity?: number
  onToggleCqRun: () => void
  onResumeCqRun: () => void
  onSetTxEnabled: (on: boolean) => void
  onSetTune: (on: boolean) => void
  onAtuTune: () => void
  onAtuBypass?: () => void
  onHaltTx: () => void
  onSetHoldTxFreq: (on: boolean) => void
  // ── the conversation's ──
  conversation: Conv | null
  peer: string | null
  macros: Settings['macros']
  onSend: (text: string) => void
  onResend?: (m: ChatMessage) => void
  onBroadcast: (text: string) => void
  onCallCq: () => void
  beaconOn: boolean
  onToggleBeacon: () => void
  roamEnabled?: boolean
  roamStatus?: string
  onToggleRoam?: () => void
  onRoamSettings?: () => void
  // ── App's own elements ──
  /** The waterfall strip (App's Waterfall, its handlers). */
  waterfall: ReactNode
  /** The stations list (App's StationList). */
  stations: ReactNode
  /** Band activity (App's decodes rail). */
  bandActivity: ReactNode
  /** Widgets left off the board (Tempo has no ⊞ Panels list yet; the stop-line sweep hides each). */
  hide?: readonly string[]
}

/** A strip label as its icon and its words. At md the words step aside so the strip's note keeps room for the
 *  transmitter's alarm (digitalStrip.css); the button's name (its aria-label) is the whole label at every width. */
function IconWords({ label }: { label: string }) {
  const i = label.indexOf(' ')
  if (i <= 0) return <>{label}</>
  return (
    <>
      <span aria-hidden="true">{label.slice(0, i)}</span>
      <span className="tempo-word" aria-hidden="true">{label.slice(i)}</span>
    </>
  )
}

export function TempoFrame(p: TempoFrameProps) {
  const { snap } = p
  const [tuneStep, setTuneStep] = useState(100)
  const [text, setText] = useState('')
  const [headFill, setHeadFill] = useHeadFill(HEAD_FILL_KEY)
  // Once the head is drawn: the operator's old waterfall height, carried over once, in the head's own em (see above).
  useLayoutEffect(() => {
    const em = tempoWaterfallMigration(...headMeasure(document.querySelector('main.board-frame[data-frame="tempo"] .board-head')))
    if (em != null) for (const tier of BOARD_TIERS) setHeadFill(tier, em)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // THE BOARD IN USE (features/widgets/boardHost): Tempo's place shows a board of the operator's own once one is picked
  // in the board control; until then the factory board. Tempo has no ⊞ Panels list, so nothing here ticks a pane.
  const digitalBoard = useDigitalBoardInUse<string>({ screen: 'tempo', framed: true, onAir: isOnAir(snap.radio), contestRunning: snap.fieldDay?.running === true, widgetOf: {} })
  const ownBoard = digitalBoard.own
  const hideKey = (p.hide ?? []).join(',')
  const board = useMemo(() => {
    if (ownBoard) return withHeadFill(ownBoard, headFill)
    const hidden = new Set(hideKey.split(','))
    return withHeadFill(digitalBoardShown(TEMPO_BOARD, (w) => !hidden.has(w)), headFill)
  }, [hideKey, headFill, ownBoard])
  const cq = snap.chatCq ?? 'off'
  const mode: OpMode = snap.mode
  const isBand = p.peer === '*'
  const directed = p.peer != null && !isBand
  // The composer's own choice: a reply is the conversation's send, the band feed's the broadcast.
  const send = isBand ? p.onBroadcast : p.onSend
  const replies = directed ? quickRepliesFor(mode, snap.fieldDay, p.macros, false) : []
  // The band keys ("DE <call> …"), as before: only with no station picked or on the band feed, never beside a station's replies.
  const bandKeys = directed ? [] : p.macros.band
  const fdExchange = directed && mode === 'fieldDay' && snap.fieldDay?.event === 'wfd' ? composingText(snap.fieldDay.composing) || null : null
  const prefix = isBand && snap.mycall ? `DE ${snap.mycall} ` : ''
  const submit = (value: string) => {
    const v = value.trim()
    if (!v || p.peer == null) return
    send(v)
    setText('')
  }
  // Your contest exchange into the box at the caret, for Send to send. The engine still knows it although Tempo runs
  // outside the contest. Where the message has no room left for it, nothing goes in: the box's limit would cut words
  // already typed.
  const boxRef = useRef<HTMLInputElement>(null)
  const withExchange = (exchange: string, caret: number) => {
    const at = insertExchange(text, caret, exchange)
    return clampToFrames(at.text, prefix) === at.text ? at : null
  }
  const fillExchange = (exchange: string) => {
    const at = withExchange(exchange, caretOf(boxRef.current, text))
    if (!at) return
    setText(at.text)
    typeOnAt(boxRef.current, at.caret)
  }
  const commitDial = (mhz: number) => p.onSetFrequency(mhz, bandLabelForMhz(mhz), snap.radio.sideband || 'USB')

  const panes: DigitalFramePanes = {
    radioLine: (
      <DigitalLine
        screen="tempo"
        band={<FrequencyControl channels={p.bandPlan} dialMhz={snap.radio.dialMhz} band={snap.radio.band} mode={snap.radio.sideband} variant="compact" showReadout={false} showModeToggle={false} onSet={p.onSetFrequency} />}
        mode={
          <div className="cockpit-modes" role="group" aria-label={t('tempo.header.tier.aria')}>
            {TEMPO_TIERS.map((m) => (
              <button key={m.tier} type="button" className={`cockpit-mode${p.tier === m.tier ? ' active' : ''}`} aria-pressed={p.tier === m.tier} onClick={() => p.onTierChange(m.tier)} title={m.tier === 'TempoFast' ? t('tempo.header.tier.fast.title') : t('tempo.header.tier.deep.title')}>
                <span className="cm-name">{m.label}</span>
                <span className="cm-slot">{m.slot}</span>
              </button>
            ))}
          </div>
        }
        dial={<CockpitDial radio={snap.radio} onSnap={p.onSnap} onCommitDial={commitDial} digitTune wheelSensitivity={p.wheelSensitivity} />}
        fields={<TuningStrip snap={snap} onSnap={p.onSnap} step={tuneStep} onStep={setTuneStep} showReadout={false} />}
      />
    ),
    waterfall: p.waterfall,
    // App's own panels, each with its own header, and the conversation's: each in a pane that hands it the whole cell
    // (`.tempo-pane`, cockpit-panes.css), as the three-pane grid's cells did.
    tempoStations: <div className="tempo-pane">{p.stations}</div>,
    tempoConversation: (
      <div className="tempo-pane">
      <Conversation
        key={p.peer ?? 'launchpad'}
        framed
        conversation={p.conversation}
        peer={p.peer}
        radio={snap.radio}
        mode={mode}
        fieldDay={snap.fieldDay}
        macros={p.macros}
        onSend={p.onSend}
        onResend={p.onResend}
        onBroadcast={p.onBroadcast}
        onCallCq={p.onCallCq}
        beaconOn={p.beaconOn}
        onToggleBeacon={p.onToggleBeacon}
        mycall={snap.mycall}
        mygrid={snap.mygrid}
      />
      </div>
    ),
    tempoBandActivity: <div className="tempo-pane">{p.bandActivity}</div>,
  }

  const mode_ = (
    <div className="tempo-arm" role="group" aria-label={t('tempo.header.cqRun.aria')}>
      <button
        type="button"
        className={`op-btn cq-run-btn${cq !== 'off' ? ' on' : ''}${cq === 'paused' ? ' paused' : ''}`}
        aria-pressed={cq !== 'off'}
        onClick={p.onToggleCqRun}
        title={cq === 'off' ? t('tempo.header.cqRun.off.title') : cq === 'paused' ? t('tempo.header.cqRun.paused.title') : t('tempo.header.cqRun.on.title')}
      >
        {cq === 'off' ? t('tempo.header.cqRun.off') : cq === 'paused' ? t('tempo.header.cqRun.paused') : t('tempo.header.cqRun.on')}
      </button>
      <button type="button" className="op-btn cq-run-btn resume" onClick={p.onResumeCqRun} disabled={cq !== 'paused'} title={t('tempo.header.cqRun.resume.title')} aria-label={t('tempo.header.cqRun.resume')}>
        <IconWords label={t('tempo.header.cqRun.resume')} />
      </button>
      {/* 📣 Call CQ starts the CQ run (see the header), and stands only while no station is picked, as on the launchpad. */}
      {p.peer == null && (
        <button type="button" className="op-btn tempo-call-cq" onClick={p.onCallCq} title={t('tempo.cq.button')} aria-label={t('tempo.cq.button')}>
          <IconWords label={t('tempo.cq.button')} />
        </button>
      )}
      <button
        type="button"
        className={`op-btn heartbeat-chip${p.beaconOn ? ' on' : ''}`}
        onClick={p.onToggleBeacon}
        aria-pressed={p.beaconOn}
        title={t('tempo.heartbeat.chip.title')}
        aria-label={p.beaconOn ? t('tempo.heartbeat.launch.on') : t('tempo.heartbeat.launch.off')}
      >
        {/* Its word on its face: it keys on its own schedule while on. */}
        <IconWords label={p.beaconOn ? t('tempo.heartbeat.launch.on') : t('tempo.heartbeat.launch.off')} />
      </button>
      {p.onToggleRoam && (
        <button
          type="button"
          className={`op-btn heartbeat-chip roam-toggle${p.roamEnabled ? ' on' : ''}`}
          onClick={p.onToggleRoam}
          aria-pressed={p.roamEnabled ?? false}
          title={t('roam.chip.title')}
          aria-label={`⇄ ${p.roamEnabled ? (p.roamStatus ? t('roam.chip.label.status', { status: p.roamStatus }) : t('roam.chip.label.on')) : t('roam.chip.label')}`}
        >
          <IconWords label={`⇄ ${p.roamEnabled ? (p.roamStatus ? t('roam.chip.label.status', { status: p.roamStatus }) : t('roam.chip.label.on')) : t('roam.chip.label')}`} />
        </button>
      )}
      {p.onRoamSettings && (
        <button type="button" className="op-btn heartbeat-chip roam-gear" onClick={p.onRoamSettings} title={t('roam.chip.settings.title')} aria-label={t('roam.chip.settings.aria')}>
          ⚙
        </button>
      )}
    </div>
  )

  const keys = (
    <div className="cw-macros tempo-keys dock-fkeys" role="group" aria-label={t('tempo.composer.quickReplies.aria')}>
      {replies.map((q, i) => (
        <button
          key={`r-${q}-${i}`}
          type="button"
          className={`cw-macro quick-chip${q === fdExchange ? ' fd-exchange' : ''}`}
          title={q === fdExchange ? t('tempo.composer.fdExchange.title') : undefined}
          onClick={() => submit(q)}
        >
          <span className="cw-macro-label">{q}</span>
        </button>
      ))}
      {bandKeys.map((q, i) => (
        // On the band feed a band key is the box's own send (trimmed, the box cleared), as it was; with no station
        // picked, the open broadcast.
        <button key={`b-${q}-${i}`} type="button" className="cw-macro quick-chip tempo-band-key" title={t('tempo.band.quickbar.aria')} onClick={() => (isBand ? submit(q) : p.onBroadcast(q))}>
          <span className="cw-macro-label">{q}</span>
        </button>
      ))}
    </div>
  )

  const sendLine = (
    <form
      className="composer-input-row tempo-send"
      onSubmit={(e) => {
        e.preventDefault()
        submit(text)
      }}
    >
      <span className="tempo-send-to mono">{p.peer == null ? '—' : isBand ? t('tempo.header.band') : p.peer}</span>
      <input
        ref={boxRef}
        className="composer-input"
        type="text"
        value={text}
        disabled={p.peer == null}
        onChange={(e) => setText(clampToFrames(e.target.value, prefix))}
        placeholder={
          p.peer == null
            ? t('tempo.empty.heading')
            : isBand
              ? t('tempo.composer.placeholder.broadcast', { call: snap.mycall ?? '' })
              : t('tempo.composer.placeholder.direct', { peer: p.peer })
        }
        aria-label={isBand ? t('tempo.composer.aria.broadcast') : t('tempo.composer.aria.direct', { peer: p.peer ?? '' })}
        autoComplete="off"
      />
      <ExchangeFill
        exchange={snap.contestExchange}
        into="message"
        disabled={p.peer == null || !withExchange(snap.contestExchange ?? '', text.length)}
        onFill={fillExchange}
      />
      <FreetextMeter text={text} prefix={prefix} />
      <button type="submit" className="send-btn" disabled={p.peer == null || !text.trim()}>
        {t('tempo.composer.send')}
      </button>
    </form>
  )

  return (
    <DigitalFrameProvider panes={panes}>
      <BoardFrame
        frame="tempo"
        board={board}
        factory={ownBoard == null}
        catalog={WIDGET_CATALOG}
        renderWidget={(ctx) => renderDigitalWidget(ctx, 'tempo')}
        tabLabel={digitalTabLabel}
        headDivider
        // The waterfall's drag (#549), live outside edit mode on the factory board, as before boards could be edited
        // (BoardCanvas, the head's one exception). Off the air only: Stop TX stands right under the head. A board of
        // the operator's own keeps its height in the board, set in edit mode.
        onHeadFill={ownBoard == null && !isOnAir(snap.radio) ? setHeadFill : undefined}
        strip={
          <DigitalStrip
            screen="tempo"
            active={p.active}
            radio={snap.radio}
            onSetTxEnabled={p.onSetTxEnabled}
            onTune={p.onSetTune}
            onAtuTune={p.onAtuTune}
            onAtuBypass={p.onAtuBypass}
            onStopTx={p.onHaltTx}
            hold={{ on: snap.radio.holdTxFreq, onChange: p.onSetHoldTxFreq }}
            alarm={<TxAlarmBanner alarms={snap.txAlarms} onSnap={p.onSnap} />}
            mode={mode_}
            power={<CockpitPower power={{ value: snap.radio.txLevel, unit: 'drive', onChange: p.onSetTxLevel, label: t('tempo.header.power.label'), title: t('tempo.header.power.title') }} />}
            meters={<TxMeters radio={snap.radio} strip digital />}
          />
        }
        dock={<KeyboardDock screen="tempo" keys={keys} keyCount={replies.length + bandKeys.length} send={sendLine} />}
      />
      {/* The board control, in the shell's tools row while Tempo is the screen on screen. It switches boards; it holds
          no transmit control. */}
      <DigitalBoardTools active={p.active} control={digitalBoard.control(board)} />
    </DigitalFrameProvider>
  )
}
