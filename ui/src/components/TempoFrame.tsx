// TEMPO IN ITS BOARD FRAME — the main window's Tempo screen (the `chat` view): the radio line and the waterfall in the
// head, the stations, the conversation and band activity on the board, the digital strip and the keyboard dock round
// them. App builds every element and handler it hands in, exactly as it builds them for the three-pane screen.
//
// WHAT IT GUARANTEES
//   · NOTHING SENT, NOR WHEN, CHANGES. Every control is App's handler: Call CQ (one structured CQ frame), the CQ run and
//     its Resume, the heartbeat and Roam (the strip's MODE cell, always drawn, Resume greyed unless the run is paused);
//     the quick replies and the band keys (the dock's keys: a reply is the conversation's send, a band key the open
//     broadcast); the message box and Send (the dock's send line, the conversation's send or the broadcast as the
//     conversation's own composer chose). TX On, Tune, ATU, Stop TX and Hold Tx are the strip's cluster.
//   · THE DOCK'S ROWS NEVER COME AND GO: with no station picked the send line is drawn and says to pick one (the
//     launchpad had no composer, so nothing could be typed there before either).
//   · A widget that may start a transmission (the stations' and band activity's double-click works a station) is App's
//     own list, handed in, and stands in Tempo's frame only (registry `frames: ['tempo']`).
import { useMemo, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import type { AppSnapshot, BandChannel, ChatMessage, Conversation as Conv, OpMode, Settings, Tier } from '../types'
import { bandLabelForMhz } from '../band'
import { CockpitDial, CockpitPower } from './CockpitHeader'
import { FrequencyControl } from './FrequencyControl'
import { TuningStrip } from './TuningStrip'
import { TxAlarmBanner } from './TxAlarmBanner'
import { TxMeters } from './TxMeters'
import { Conversation } from './Conversation'
import { quickRepliesFor } from './Composer'
import { FreetextMeter } from './FreetextMeter'
import { clampToFrames } from '../freetext'
import { composingText } from '../features/contestExchange'
import { BoardFrame } from '../features/boards/BoardFrame'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { DigitalFrameProvider, type DigitalFramePanes } from '../features/widgets/digital/digitalFrame'
import { TEMPO_BOARD, digitalBoardShown, digitalTabLabel, renderDigitalWidget } from '../features/widgets/digital/digitalBoards'
import { DigitalStrip } from './DigitalStrip'
import { KeyboardDock } from './KeyboardDock'
import { DigitalLine } from './digitalScreen'
import { useHeadFill, withHeadFill } from './ftScreen'

/** Tempo's two tiers, as the header named them (tokens). */
const TEMPO_TIERS: { tier: Tier; label: string; slot: string }[] = [
  { tier: 'TempoFast', label: 'TempoFast', slot: 'Fast' },
  { tier: 'TempoDeep', label: 'TempoDeep', slot: 'Deep' },
]
const HEAD_FILL_KEY = 'nexus.tempo.headFill'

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

export function TempoFrame(p: TempoFrameProps) {
  const { snap } = p
  const [tuneStep, setTuneStep] = useState(100)
  const [text, setText] = useState('')
  const [headFill, setHeadFill] = useHeadFill(HEAD_FILL_KEY)
  const hideKey = (p.hide ?? []).join(',')
  const board = useMemo(() => {
    const hidden = new Set(hideKey.split(','))
    return withHeadFill(digitalBoardShown(TEMPO_BOARD, (w) => !hidden.has(w)), headFill)
  }, [hideKey, headFill])
  const cq = snap.chatCq ?? 'off'
  const mode: OpMode = snap.mode
  const isBand = p.peer === '*'
  const directed = p.peer != null && !isBand
  // The composer's own choice: a reply is the conversation's send, the band feed's the broadcast.
  const send = isBand ? p.onBroadcast : p.onSend
  const replies = directed ? quickRepliesFor(mode, snap.fieldDay, p.macros, false) : []
  const fdExchange = directed && mode === 'fieldDay' && snap.fieldDay?.event === 'wfd' ? composingText(snap.fieldDay.composing) || null : null
  const prefix = isBand && snap.mycall ? `DE ${snap.mycall} ` : ''
  const submit = (value: string) => {
    const v = value.trim()
    if (!v || p.peer == null) return
    send(v)
    setText('')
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
      <button type="button" className="op-btn cq-run-btn resume" onClick={p.onResumeCqRun} disabled={cq !== 'paused'} title={t('tempo.header.cqRun.resume.title')}>
        {t('tempo.header.cqRun.resume')}
      </button>
      <button type="button" className="op-btn tempo-call-cq" onClick={p.onCallCq} title={t('tempo.cq.button')}>
        {t('tempo.cq.button')}
      </button>
      <button type="button" className={`op-btn heartbeat-chip${p.beaconOn ? ' on' : ''}`} onClick={p.onToggleBeacon} aria-pressed={p.beaconOn} title={t('tempo.heartbeat.chip.title')}>
        {p.beaconOn ? t('tempo.heartbeat.chip.on') : t('tempo.heartbeat.chip.off')}
      </button>
      {p.onToggleRoam && (
        <button type="button" className={`op-btn heartbeat-chip roam-toggle${p.roamEnabled ? ' on' : ''}`} onClick={p.onToggleRoam} aria-pressed={p.roamEnabled ?? false} title={t('roam.chip.title')}>
          ⇄ {p.roamEnabled ? (p.roamStatus ? t('roam.chip.label.status', { status: p.roamStatus }) : t('roam.chip.label.on')) : t('roam.chip.label')}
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
      {p.macros.band.map((q, i) => (
        <button key={`b-${q}-${i}`} type="button" className="cw-macro quick-chip tempo-band-key" title={t('tempo.band.quickbar.aria')} onClick={() => p.onBroadcast(q)}>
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
        factory
        catalog={WIDGET_CATALOG}
        renderWidget={(ctx) => renderDigitalWidget(ctx, 'tempo')}
        tabLabel={digitalTabLabel}
        onHeadFill={setHeadFill}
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
        dock={<KeyboardDock screen="tempo" keys={keys} keyCount={replies.length + p.macros.band.length} send={sendLine} />}
      />
    </DigitalFrameProvider>
  )
}
