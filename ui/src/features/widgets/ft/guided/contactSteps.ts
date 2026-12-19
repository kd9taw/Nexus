// THE GUIDED BOARD'S CONTACT CARD, AS DATA — which of the five steps a contact is at, and which sentence says so,
// read from the sequencer's own status (`QsoStatus`, the engine's `State` in crates/tempo-core/src/qso.rs). Pure.
// The card reads state; it never drives it.
//
// THE STEPS, FROM THE ENGINE'S STATES (qso.rs: each state is named for what was last SENT):
//   When the operator called them (state AwaitReport, then AwaitRr73):
//     1 Calling          AwaitReport                      our grid goes out, waiting for their report
//     2 Report received  AwaitRr73, txCount 0             their report is in, our R+report not yet sent
//     3 Report sent      AwaitRr73, txCount ≥ 1           waiting for their RR73
//     4 RR73             Done with a message queued       their RR73 is in, our 73 goes out
//     5 Logged           Done with nothing queued
//   When they called the operator, or answered a CQ (state AwaitRoger, then Confirming): the reports cross the other
//   way, so the same five boxes read Answering · Report sent · Report received · RR73 · Logged:
//     1 Answering        AwaitRoger, txCount 0            our report is queued
//     2 Report sent      AwaitRoger, txCount ≥ 1          waiting for their R+report
//     3 Report received  Confirming, txCount 0            their R+report is in, our RR73 queued
//     4 RR73             Confirming, txCount ≥ 1          our RR73 is out, waiting for their 73
//     5 Logged           Done
//   `txCount` is per step: the engine resets it on every advance and counts each over keyed (qso.rs `after_tx`), so
//   it is 0 exactly between a step's arrival and its first over.
//   Done names neither order, so the card passes the order it last read (`lastOrder`).
//
// WHAT ELSE IT SAYS, ALL READ, NONE INVENTED (highest first): the transmit watchdog stopped the call
// (`watchdogStopped`); the sequencer stalled at the call cap (`stalled`); transmit is off with a message staged; the
// station turned to someone else while the operator is still calling (the partner's `Station.calling`: words
// only, nothing stops).
import type { QsoStatus } from '../../../../types'
import { sameCall } from '../../../../callsign'

export type ContactOrder = 'called' | 'answered'
export type StepNo = 1 | 2 | 3 | 4 | 5

/** The sentence under the steps, by its catalogue key's last word. */
export type StepSentence = 'calling' | 'reportIn' | 'reportSent' | 'rr73' | 'logged' | 'complete' | 'answering' | 'answerSent' | 'answerIn' | 'answerRr73'
export type ContactNotice = 'watchdog' | 'stalled' | 'txOff' | 'turnedAway'

export type CardState =
  | { kind: 'idle' }
  | { kind: 'cq'; count: number }
  | { kind: 'contact'; call: string; order: ContactOrder; step: StepNo; sentence: StepSentence; count: number; notice: ContactNotice | null }

export interface CardInput {
  qso: QsoStatus | null | undefined
  /** TX On (`RadioStatus.txEnabled`). */
  txEnabled: boolean
  /** The contact is in the log (the card watched the log tick move during it). */
  logged: boolean
  /** The order the card last read for this contact (Done names none). */
  lastOrder?: ContactOrder
  /** The partner's last addressee, from the roster (`Station.calling`), or null. */
  partnerCalling?: string | null
  myCall: string
}

/** The card for the sequencer's status (see the header). */
export function contactCard(i: CardInput): CardState {
  const q = i.qso
  if (!q) return { kind: 'idle' }
  const count = q.txCount ?? 0
  if (q.state === 'CallingCq') return { kind: 'cq', count }
  const call = q.dxcall
  if (!call || q.state === 'Listening') return { kind: 'idle' }
  const at = (order: ContactOrder, step: StepNo, sentence: StepSentence) => ({ order, step, sentence })
  let got: { order: ContactOrder; step: StepNo; sentence: StepSentence }
  switch (q.state) {
    case 'AwaitReport':
      got = at('called', 1, 'calling')
      break
    case 'AwaitRr73':
      got = count === 0 ? at('called', 2, 'reportIn') : at('called', 3, 'reportSent')
      break
    case 'AwaitRoger':
      got = count === 0 ? at('answered', 1, 'answering') : at('answered', 2, 'answerSent')
      break
    case 'Confirming':
      got = count === 0 ? at('answered', 3, 'answerIn') : at('answered', 4, 'answerRr73')
      break
    case 'Done': {
      const order = i.lastOrder ?? 'called'
      got = q.txNow ? at(order, 4, order === 'called' ? 'rr73' : 'answerRr73') : at(order, 5, i.logged ? 'logged' : 'complete')
      break
    }
    default:
      return { kind: 'idle' }
  }
  const { order, step, sentence } = got
  const notice: ContactNotice | null = q.watchdogStopped
    ? 'watchdog'
    : q.stalled
      ? 'stalled'
      : !i.txEnabled && q.txNow
        ? 'txOff'
        : order === 'called' && step === 1 && i.partnerCalling && !(i.myCall && sameCall(i.partnerCalling, i.myCall)) && !sameCall(i.partnerCalling, call)
          ? 'turnedAway'
          : null
  return { kind: 'contact', call, order, step, sentence, count, notice }
}

/** A box's name, by its catalogue key's last word. */
export type StepName = 'calling' | 'answering' | 'reportIn' | 'reportSent' | 'rr73' | 'logged'

/** The five boxes' names, in order. */
export function stepNames(order: ContactOrder): readonly StepName[] {
  return order === 'called' ? ['calling', 'reportIn', 'reportSent', 'rr73', 'logged'] : ['answering', 'reportSent', 'reportIn', 'rr73', 'logged']
}

/** Whether Answer in Calling you is offered: only while nobody has answered the operator yet (no contact, a CQ, or
 *  step 1 of a call the operator made). After that it is greyed with the reason until the contact ends. */
export function answerOffered(card: CardState): boolean {
  return card.kind !== 'contact' || (card.order === 'called' && card.step === 1) || card.step === 5
}
