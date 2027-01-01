// FREEDV INSIDE NEXUS, AS THE PHONE SCREEN READS IT — what a FreeDV snapshot (types.ts `FreedvNative`) means on the
// screen, and what the screen may ask of the station. Pure but for one window record (whether the operator closed
// the pane while FreeDV was the mode).
//
// WHAT IT GUARANTEES
//   · NO DATA, NO SCREEN. The Phone screen draws FreeDV only where the snapshot carries `freedvNative` AND the
//     window was handed `FreedvActions`. Without either it is the screen it always was, with no FreeDV button.
//   · NOTHING HERE TRANSMITS OR STOPS. `FreedvActions` holds no such request: PTT, Tune and Stop TX are the
//     dock's and the TX strip's own, on their own commands.
import { useState } from 'react'
import type { AppSnapshot, FreedvNative, FreedvNativeHeard } from '../types'
import { surfaceGet, surfaceSet } from './windowScope'

/** What the screen asks of the station. Each answers with a fresh snapshot where the command has one, and rejects
 *  where the station refused. Tuning is not here: the pane's channel and Center buttons use the screen's own dial. */
export interface FreedvActions {
  /** FreeDV on as Phone's mode, or off. Another mode's own command ends it as well. */
  select: (on: boolean) => Promise<AppSnapshot | void>
  /** The squelch in dB of signal to noise; null = off. */
  setSquelch: (db: number | null) => Promise<AppSnapshot | void>
  /** The speaker plays the undecoded band instead of the decoded voice. */
  setHearBand: (band: boolean) => Promise<AppSnapshot | void>
  /** Receive audio to the speaker on. */
  turnSpeakerOn: () => Promise<AppSnapshot | void>
  /** Start FreeDV again after it gave up. */
  startAgain: () => Promise<AppSnapshot | void>
}

/** The mode's name on the screen, a token: the FreeDV team's name for the signal. "FreeDV" is their own program, and
 *  the log's name for the mode. */
export const RADEV2 = 'RADEV2'

/** FreeDV's signal in the audio: 1.5 kHz wide about 1500 Hz. */
export const FREEDV_BAND = { loHz: 750, centreHz: 1500, hiHz: 2250 } as const
/** The Signal bar's ends, in dB. */
export const SNR_MIN = -5
export const SNR_MAX = 25
/** The microphone meter's ends, in dB of full scale. */
export const MIC_MIN = -60
export const MIC_MAX = 0
/** The squelch slider's ends, in dB; one step under the least is Off. */
export const SQUELCH_MIN = -5
export const SQUELCH_MAX = 15
/** How long "finished" stands after the other station's over. */
export const OVER_ENDED_SECS = 3
/** How long the note about an over too short for the call stands. */
export const SHORT_OVER_SECS = 5
/** The talking time after which the over has carried the call: 112 modem frames of 40 ms. */
export const CALL_SECS = 4.48

export type FreedvStatusKind = 'absent' | 'gaveUp' | 'restarting' | 'starting' | 'transmitting' | 'radioKeyed' | 'receiving' | 'squelched' | 'overEnded' | 'notAnswering' | 'listening'

/** The one state the status line says. The helper's own state wins: with it down nothing else is true. One that has
 *  gone quiet has no sync and no call, whatever its last status said; an over still says it is on the air.
 *  `radioKeyed`: the radio reports its PTT on and Nexus holds no key (the radio's own microphone key, foot switch or
 *  VOX), so what goes out is not RADEV2. */
export function freedvStatus(n: FreedvNative, nowUnix: number, radioKeyed: boolean): FreedvStatusKind {
  if (n.helper === 'absent' || n.helper === 'gaveUp' || n.helper === 'restarting') return n.helper
  if (n.helper !== 'ready' && n.helper !== 'notAnswering') return 'starting'
  if (n.txState === 'onAir' || n.txState === 'tail') return 'transmitting'
  if (radioKeyed) return 'radioKeyed'
  if (n.helper === 'notAnswering') return 'notAnswering'
  if (n.inSync) return n.squelchOpen ? 'receiving' : 'squelched'
  if (n.overEndedUnix != null && nowUnix - n.overEndedUnix < OVER_ENDED_SECS) return 'overEnded'
  return 'listening'
}

/** A call the operator should not trust yet: heard one time, or only ever with the program's own doubt. */
export const heardOnce = (h: FreedvNativeHeard): boolean => h.times < 2 || h.uncertain

export type FreedvNoticeKind = 'refusal' | 'shortOver' | 'mic' | 'speaker' | 'slow'

/** The notices under the status line: at most two, what stops a transmission first. None while FreeDV is down (the
 *  status line says it) or during an over. */
export function freedvNotices(n: FreedvNative, status: FreedvStatusKind, nowUnix: number): FreedvNoticeKind[] {
  if (status === 'absent' || status === 'gaveUp' || status === 'restarting' || status === 'starting' || status === 'transmitting') return []
  const out: FreedvNoticeKind[] = []
  // A missing microphone is one fault, said once, by the notice that has its button.
  // That RADEV2 is sent only at the station's own PTT is no fault: a press says it, and nothing stands here for it.
  if (n.refusal && n.refusal !== 'notYet' && !(n.refusal === 'noMic' && !n.micOk)) out.push('refusal')
  if (n.shortOverUnix != null && nowUnix - n.shortOverUnix < SHORT_OVER_SECS) out.push('shortOver')
  if (!n.micOk) out.push('mic')
  if (!n.speakerOn) out.push('speaker')
  if (n.gapsLastMinute > 0) out.push('slow')
  return out.slice(0, 2)
}

const CLOSED_KEY = 'nexus.phone.freedvClosed'

/** Whether the operator closed the pane while FreeDV was the mode, in this window. The pane is shown in FreeDV until
 *  then; the ⊞ Panels record, which is what it follows in every other mode, is neither read nor written for it. */
export function useFreedvPaneClosed(): [closed: boolean, setClosed: (closed: boolean) => void] {
  const [closed, setState] = useState(() => surfaceGet(CLOSED_KEY) === '1')
  const setClosed = (next: boolean) => {
    surfaceSet(CLOSED_KEY, next ? '1' : '0')
    setState(next)
  }
  return [closed, setClosed]
}
