// The Phone screen's FreeDV pane while FreeDV is the mode — FreeDV inside Nexus, from the snapshot's `freedvNative`
// (features/freedvNative says what each state is). Top to bottom: one status line, the notices, Signal, Tuning with
// the band's channels, Squelch with Voice or Band, and the calls heard this session.
//
// WHAT IT GUARANTEES
//   · NO TRANSMIT AND NO STOP CONTROL, in any state (THE STOP LINE, features/panelState). It moves the dial, fills
//     the log line's call and changes receive settings. PTT, Tune and Stop TX are the dock's and the TX strip's.
//     Hiding the pane therefore ends nothing.
//   · NOTHING IS LOGGED HERE. A click on a call puts it in the log line; the operator presses Log.
//   · THE MICROPHONE'S ROW OPENS NO MICROPHONE. Nexus has it open for an over only, so between two the bar is empty and
//     the word is the last over's.
//   · PLAIN READOUTS: a number and a flat bar. No needle, no dial, no segment digits.
//   · EVERY FAULT IS A SENTENCE, with at most one button.
//   · A CALL HEARD ONCE SAYS SO, dimmed: noise can look like a call.
//
// FreeDV, callsigns, frequencies, Hz and dB are invariant tokens; numbers go through `invariantNumber`.
import { useEffect, useState } from 'react'
import { invariantNumber, t } from '../i18n'
import { CALL_SECS, MIC_MAX, MIC_MIN, SNR_MAX, SNR_MIN, SQUELCH_MAX, SQUELCH_MIN, freedvNotices, freedvStatus, heardOnce, type FreedvNoticeKind, type FreedvStatusKind } from '../features/freedvNative'
import { channelMhz, channelTitle, onChannel } from '../features/radev2Channels'
import { bandLabelForMhz } from '../band'
import type { FreedvNative, FreedvState } from '../types'
import { FreedvPane } from './FreedvPane'

export interface FreedvNativePaneProps {
  native: FreedvNative
  /** The operator's own call: what the over carries. */
  mycall: string
  dialMhz: number
  /** The dial may be moved now (the radio answers, nothing is on the air). */
  canTune: boolean
  /** The radio is keyed, and not by Nexus. */
  radioKeyed: boolean
  /** The transmit lock's own words, where the lock is not the license's (features/txOtherDial). */
  lockWords?: string
  /** Move the dial. */
  onTune: (mhz: number) => void
  /** Put a call in the log line's call field. */
  onPickCall: (call: string) => void
  onSquelch: (db: number | null) => void
  onHearBand: (band: boolean) => void
  onSpeakerOn: () => void
  onStartAgain: () => void
  /** Open the settings where the microphone is chosen. Absent: no button. */
  onChooseMicrophone?: () => void
  /** FreeDV's own program beside Nexus, if its listeners run. */
  listener?: FreedvState | null
  /** Seconds since the epoch (a test passes a fixed one). */
  nowUnix?: number
}

/** A signed whole number, with a real minus sign. */
const signed = (n: number) => (n > 0 ? `+${invariantNumber(n)}` : n < 0 ? `−${invariantNumber(-n)}` : '0')
const db = (n: number) => `${signed(Math.round(n))} dB`
const pct = (snr: number) => Math.max(0, Math.min(100, ((snr - SNR_MIN) / (SNR_MAX - SNR_MIN)) * 100))
/** The slider's end that means Off. */
const SQUELCH_OFF = SQUELCH_MIN - 1

/** The clock the seconds in the pane run on. */
function useNow(fixed?: number): number {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (fixed != null) return
    const id = setInterval(() => setNow(Date.now() / 1000), 500)
    return () => clearInterval(id)
  }, [fixed])
  return fixed ?? now
}

function ago(secs: number): string {
  const min = Math.floor(secs / 60)
  if (min < 1) return t('phone.freedvNative.ago.now')
  return min < 60 ? t('phone.freedvNative.ago.min', { n: min }) : t('phone.freedvNative.ago.hours', { n: Math.floor(min / 60) })
}

function statusWords(n: FreedvNative, status: FreedvStatusKind, now: number): string {
  switch (status) {
    case 'absent': return t('phone.freedvNative.absent')
    case 'gaveUp': return t('phone.freedvNative.gaveUp')
    case 'restarting': return t('phone.freedvNative.restarting', { secs: Math.max(0, Math.ceil(n.retryInSecs ?? 0)), attempt: n.attempt ?? 1 })
    case 'starting': return t('phone.freedvNative.starting')
    case 'transmitting': {
      const s = Math.max(0, Math.floor(now - (n.overStartUnix ?? now)))
      return t('phone.freedvNative.transmitting', { clock: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` })
    }
    case 'radioKeyed': return t('phone.freedvNative.radioKeyed')
    case 'receiving': return t('phone.freedvNative.receiving')
    case 'squelched': return t('phone.freedvNative.squelched')
    case 'overEnded': return n.overEndedCall ? t('phone.freedvNative.overEnded', { call: n.overEndedCall }) : t('phone.freedvNative.overEnded.noCall')
    case 'notAnswering': return t('phone.freedvNative.notAnswering')
    case 'listening': return t('phone.freedvNative.listening')
  }
}

/** Why FreeDV cannot transmit, in words: the pane's notice, and the Phone screen's message on a press of PTT. */
export function refusalWords(why: NonNullable<FreedvNative['refusal']>): string {
  switch (why) {
    case 'notYet': return t('phone.freedvNative.refusal.notYet')
    case 'licence': return t('phone.freedvNative.refusal.licence')
    case 'txOff': return t('phone.freedvNative.refusal.txOff')
    case 'noCall': return t('phone.freedvNative.refusal.noCall')
    case 'notRunning': return t('phone.freedvNative.refusal.notRunning')
    case 'noMic': return t('phone.freedvNative.refusal.noMic')
    // A station newer than this window.
    default: return t('client.refused.unknown')
  }
}

function tuningWords(offset: number | null, mistuned: number): string {
  if (offset === 0) return t('phone.freedvNative.onFrequency')
  if (offset != null) return offset > 0 ? t('phone.freedvNative.high', { hz: offset }) : t('phone.freedvNative.low', { hz: -offset })
  if (mistuned !== 0) return mistuned > 0 ? t('phone.freedvNative.above') : t('phone.freedvNative.below')
  return '—'
}

const micWords = (word: NonNullable<FreedvNative['micWord']>): string =>
  word === 'quiet' ? t('phone.freedvNative.mic.quiet') : word === 'loud' ? t('phone.freedvNative.mic.loud') : t('phone.freedvNative.mic.good')

const DBFS = 'dBFS'

/** The microphone: how loud it is now, and one word for it. During an over it has the signal's place (`fdv-signal`). */
function MicRow({ native: n }: { native: FreedvNative }) {
  const db = n.micDb != null ? Math.max(MIC_MIN, Math.min(MIC_MAX, Math.round(n.micDb))) : null
  const word = n.micWord && micWords(n.micWord)
  return (
    <div className={`fdv-row fdv-mic${db != null ? ' fdv-signal' : ''}`} data-word={n.micWord ?? undefined}>
      <span className="fdv-lbl">{t('phone.freedvNative.mic')}</span>
      <span className="fdv-bar" role="meter" aria-label={t('phone.freedvNative.mic')} aria-valuemin={MIC_MIN} aria-valuemax={MIC_MAX} aria-valuenow={db ?? MIC_MIN} aria-valuetext={db != null ? `${signed(db)} ${DBFS}` : '—'}>
        {db != null && <i style={{ width: `${((db - MIC_MIN) / (MIC_MAX - MIC_MIN)) * 100}%` }} />}
      </span>
      <span className="fdv-micword" title={t('phone.freedvNative.mic.title')}>{db != null ? (word ?? '—') : word ? t('phone.freedvNative.mic.last', { word }) : t('phone.freedvNative.mic.idle')}</span>
    </div>
  )
}

const LevelOff = () => <p className="dim fdv-small">{t('phone.freedvNative.mic.levelOff')}</p>

export function FreedvNativePane({ native: n, mycall, dialMhz, canTune, radioKeyed, lockWords, onTune, onPickCall, onSquelch, onHearBand, onSpeakerOn, onStartAgain, onChooseMicrophone, listener, nowUnix }: FreedvNativePaneProps) {
  const now = useNow(nowUnix)
  const status = freedvStatus(n, now, radioKeyed)
  const live = status === 'receiving' || status === 'squelched'
  const down = status === 'absent' || status === 'gaveUp' || status === 'restarting' || status === 'starting'
  const tx = status === 'transmitting'
  // In place of "Receiving" and not in a line of its own, so that nothing in the pane moves.
  const noCall = status === 'receiving' && n.callOverdue
  const snr = live ? n.snrDb : null
  const offset = live && n.offsetHz != null ? Math.round(n.offsetHz) : null
  // The slider follows the hand; the station's answer takes it back.
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => setPicked(null), [n.squelchDb])
  const squelch = picked ?? n.squelchDb ?? SQUELCH_OFF
  const squelchWords = squelch <= SQUELCH_OFF ? t('phone.freedvNative.squelch.off') : db(squelch)
  const channels = n.channels.filter((c) => c.band === bandLabelForMhz(dialMhz))
  const left = Math.max(1, Math.ceil(CALL_SECS - (now - (n.overStartUnix ?? now))))

  const notice = (kind: FreedvNoticeKind) => {
    switch (kind) {
      case 'refusal': return n.refusal && ((n.refusal === 'licence' && lockWords) || refusalWords(n.refusal))
      case 'shortOver': return t('phone.freedvNative.shortOver')
      case 'mic': return (
        <>
          {t('phone.freedvNative.noMic')}{' '}
          {onChooseMicrophone && <button type="button" className="np-chip" onClick={onChooseMicrophone}>{t('phone.freedvNative.noMic.choose')}</button>}
        </>
      )
      case 'speaker': return (
        <>
          {t('phone.freedvNative.speakerOff')}{' '}
          <button type="button" className="np-chip" onClick={onSpeakerOn}>{t('phone.freedvNative.speakerOff.turnOn')}</button>
        </>
      )
      case 'slow': return t('phone.freedvNative.slow', { count: n.gapsLastMinute })
    }
  }

  return (
    <div className="freedv-native" data-testid="freedv-native" data-status={status}>
      <div className="fdv">
        <div className="fdv-main">
          <p className="fdv-status">
            <span className="fdv-dot" aria-hidden="true" />
            <strong role="status" data-quiet={noCall ? '' : undefined} title={noCall ? t('phone.freedvNative.callOverdue.title') : undefined}>{noCall ? t('phone.freedvNative.callOverdue') : statusWords(n, status, now)}</strong>
            {live && n.liveCall && (
              <>
                <span className="fdv-call mono" data-once={n.liveCallSure ? undefined : ''}>{n.liveCall}</span>
                {!n.liveCallSure && <span className="dim fdv-once" title={t('phone.freedvNative.heard.once.title')}>{t('phone.freedvNative.heard.once')}</span>}
                <button type="button" className="np-chip" onClick={() => n.liveCall && onPickCall(n.liveCall)}>{t('phone.freedvNative.putInLog')}</button>
              </>
            )}
            {status === 'gaveUp' && <button type="button" className="np-chip" onClick={onStartAgain}>{t('phone.freedvNative.startAgain')}</button>}
          </p>
          {freedvNotices(n, status, now).map((kind) => (
            <p key={kind} className="freedv-notice fdv-small" role="alert" data-notice={kind}>{notice(kind)}</p>
          ))}
          {status === 'restarting' && <p className="dim fdv-small">{t('phone.freedvNative.restarting.more')}</p>}
          {status === 'gaveUp' && (
            <p className="dim fdv-small">
              {n.lastWords && <>{t('phone.freedvNative.lastWords', { words: n.lastWords })} </>}
              {n.speakerOn && <>{t('phone.freedvNative.plainSound')} </>}
              {t('phone.freedvNative.ssbWorks')}
            </p>
          )}
          {status === 'absent' && <p className="dim fdv-small">{t('phone.freedvNative.absent.more')}</p>}
          {tx && (
            <>
              <MicRow native={n} />
              <p className="fdv-row">
                <span className="fdv-lbl">{t('phone.freedvNative.yourCall')}</span>
                <span className="fdv-val mono">{mycall}</span>
                {n.callSent ? <span className="fdv-ok">{t('phone.freedvNative.callSent')}</span> : <span className="dim">{t('phone.freedvNative.callLeft', { secs: left })}</span>}
              </p>
              {!n.micLeveled && <LevelOff />}
              <p className="dim fdv-small">{t('phone.freedvNative.txHint')}</p>
            </>
          )}
          {!down && !tx && (
            <>
              <div className="fdv-row fdv-signal">
                <span className="fdv-lbl">{t('phone.freedvNative.signal')}</span>
                <span className="fdv-bar" role="meter" aria-label={t('phone.freedvNative.signal')} aria-valuemin={SNR_MIN} aria-valuemax={SNR_MAX} aria-valuenow={snr != null ? Math.max(SNR_MIN, Math.min(SNR_MAX, Math.round(snr))) : SNR_MIN} aria-valuetext={snr != null ? db(snr) : '—'}>
                  {snr != null && <i style={{ width: `${Math.max(3, pct(snr))}%` }} />}
                  {squelch > SQUELCH_OFF && <b style={{ left: `${pct(squelch)}%` }} />}
                </span>
                <span className="fdv-val mono">{snr != null ? db(snr) : '—'}</span>
              </div>
              <div className="fdv-row">
                <span className="fdv-lbl">{t('phone.freedvNative.tuning')}</span>
                <span>{tuningWords(offset, status === 'listening' ? n.mistuned : 0)}</span>
                <button type="button" className="np-chip" disabled={!canTune || !offset} title={t('phone.freedvNative.centre.title')} onClick={() => offset && onTune(Math.round(dialMhz * 1e6 + offset) / 1e6)}>
                  {t('phone.freedvNative.centre')}
                </button>
                {channels.length > 0 && (
                  <span className="fdv-chans" role="group" aria-label={t('phone.freedvNative.channels')}>
                    {channels.map((c) => {
                      const on = onChannel(c, dialMhz)
                      return (
                        <button
                          key={c.mhz}
                          type="button"
                          className={`np-chip mono${on ? ' fdv-on' : ''}`}
                          aria-pressed={on}
                          disabled={c.locked != null || !canTune}
                          title={channelTitle(c)}
                          onClick={() => onTune(c.mhz)}
                        >
                          {channelMhz(c)}
                        </button>
                      )
                    })}
                  </span>
                )}
              </div>
            </>
          )}
          {!down && (
            <div className="fdv-row">
              <label className="fdv-squelch">
                <span className="fdv-lbl">{t('phone.freedvNative.squelch')}</span>
                <input
                  type="range"
                  min={SQUELCH_OFF}
                  max={SQUELCH_MAX}
                  step={1}
                  value={squelch}
                  aria-valuetext={squelchWords}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    setPicked(v)
                    onSquelch(v <= SQUELCH_OFF ? null : v)
                  }}
                />
                <span className="fdv-val mono">{squelchWords}</span>
              </label>
              <span className="fdv-hear" role="group" aria-label={t('phone.freedvNative.hear')}>
                <span className="fdv-lbl" aria-hidden="true">{t('phone.freedvNative.hear')}</span>
                <button type="button" className={`ph-mode-btn${n.hearBand ? '' : ' active'}`} aria-pressed={!n.hearBand} title={t('phone.freedvNative.voice.title')} onClick={() => onHearBand(false)}>{t('phone.freedvNative.voice')}</button>
                <button type="button" className={`ph-mode-btn${n.hearBand ? ' active' : ''}`} aria-pressed={n.hearBand} title={t('phone.freedvNative.band.title')} onClick={() => onHearBand(true)}>{t('phone.freedvNative.band')}</button>
              </span>
            </div>
          )}
          {!down && !tx && n.micOk && <MicRow native={n} />}
          {!down && !tx && n.micOk && !n.micLeveled && <LevelOff />}
        </div>
        {/* No FreeDV of its own in this build: the pane is what it is in the other modes, FreeDV's own program beside Nexus. */}
        {status === 'absent' ? (
          <FreedvPane freedv={listener} control onPickCall={onPickCall} nowUnix={nowUnix} />
        ) : (
          <div className="fdv-heardbox">
            <p className="fdv-lbl">{t('phone.freedvNative.heard')}</p>
            {n.heard.length === 0 ? (
              n.callsigns && <p className="dim fdv-small">{t('phone.freedvNative.heard.empty')}</p>
            ) : (
              <ul className="freedv-calls" aria-label={t('phone.freedvNative.heard')}>
                {n.heard.map((h) => (
                  <li key={h.call} data-once={heardOnce(h) ? '' : undefined}>
                    <button type="button" className="fdv-heard-call mono" title={t('phone.freedv.heard.pick', { call: h.call })} onClick={() => onPickCall(h.call)}>{h.call}</button>
                    <span className="mono dim">{db(h.snrDb)}</span>
                    <span className="dim">{ago(now - h.lastUnix)}</span>
                    {heardOnce(h) && <span className="dim fdv-once" title={t('phone.freedvNative.heard.once.title')}>{t('phone.freedvNative.heard.once')}</span>}
                  </li>
                ))}
              </ul>
            )}
            {listener?.aliveUnix != null && <p className="dim fdv-small">{t('phone.freedv.connected')}</p>}
            {listener?.lastContact && <p className="dim fdv-small">{t('phone.freedv.lastContact', { contact: listener.lastContact })}</p>}
          </div>
        )}
      </div>
    </div>
  )
}
