import { describe, expect, it } from 'vitest'
import type { QsoStatus } from '../../../../types'
import { answerOffered, contactCard, stepNames } from './contactSteps'

const q = (state: string, over: Partial<QsoStatus> = {}): QsoStatus => ({ state, dxcall: 'DL1XYZ', rxReport: null, running: false, cqRunning: false, txCount: 0, ...over })
const card = (qso: QsoStatus | null, over: Partial<Parameters<typeof contactCard>[0]> = {}) => contactCard({ qso, txEnabled: true, logged: false, myCall: 'W9TST', ...over })

describe('the Guided contact card, from the sequencer\'s state', () => {
  it.each([
    ['no contact', null, { kind: 'idle' }],
    ['Listening', q('Listening'), { kind: 'idle' }],
    ['Done with no call', q('Done', { dxcall: null }), { kind: 'idle' }],
  ] as const)('%s: idle', (_n, qso, want) => expect(card(qso)).toEqual(want))

  it('CallingCq: the CQ line with its count', () => {
    expect(card(q('CallingCq', { dxcall: null, cqRunning: true, txCount: 3 }))).toEqual({ kind: 'cq', count: 3 })
  })

  it.each([
    // When the operator called them.
    ['AwaitReport', 0, undefined, 'called', 1, 'calling'],
    ['AwaitReport', 4, undefined, 'called', 1, 'calling'],
    ['AwaitRr73', 0, undefined, 'called', 2, 'reportIn'],
    ['AwaitRr73', 1, undefined, 'called', 3, 'reportSent'],
    ['Done', 0, 'R 73', 'called', 4, 'rr73'],
    ['Done', 1, null, 'called', 5, 'complete'],
    // When they called the operator, or answered a CQ.
    ['AwaitRoger', 0, undefined, 'answered', 1, 'answering'],
    ['AwaitRoger', 2, undefined, 'answered', 2, 'answerSent'],
    ['Confirming', 0, undefined, 'answered', 3, 'answerIn'],
    ['Confirming', 1, undefined, 'answered', 4, 'answerRr73'],
  ] as const)('%s, sent %i times, queued %s: %s step %i (%s)', (state, txCount, txNow, order, step, sentence) => {
    expect(card(q(state, { txCount, txNow }))).toEqual({ kind: 'contact', call: 'DL1XYZ', order, step, sentence, count: txCount, notice: null })
  })

  it('Done keeps the order the card last read, and says Logged once the log has it', () => {
    expect(card(q('Done', { txNow: null }), { lastOrder: 'answered', logged: true })).toMatchObject({ order: 'answered', step: 5, sentence: 'logged' })
  })

  it('notices, highest first: watchdog, then stalled, then transmit off with a message staged, then the station turned away', () => {
    expect(card(q('AwaitReport', { watchdogStopped: true, stalled: true, txNow: 'X' }), { txEnabled: false })).toMatchObject({ notice: 'watchdog' })
    expect(card(q('AwaitRr73', { stalled: true, txNow: 'X', txCount: 8 }), { txEnabled: false })).toMatchObject({ notice: 'stalled' })
    expect(card(q('AwaitReport', { txNow: 'X' }), { txEnabled: false })).toMatchObject({ notice: 'txOff' })
    expect(card(q('AwaitReport'), { txEnabled: false })).toMatchObject({ notice: null })
    expect(card(q('AwaitReport'), { partnerCalling: 'K1ABC' })).toMatchObject({ notice: 'turnedAway' })
    // Calling the operator, or nobody, is not turning away; nor is it after step 1.
    expect(card(q('AwaitReport'), { partnerCalling: 'W9TST' })).toMatchObject({ notice: null })
    expect(card(q('AwaitRr73', { txCount: 1 }), { partnerCalling: 'K1ABC' })).toMatchObject({ notice: null })
  })

  it('the five boxes cross in the other order when they called', () => {
    expect(stepNames('called')).toEqual(['calling', 'reportIn', 'reportSent', 'rr73', 'logged'])
    expect(stepNames('answered')).toEqual(['answering', 'reportSent', 'reportIn', 'rr73', 'logged'])
  })

  it('Answer is offered only while nobody has answered the operator yet, and again once the contact is over', () => {
    expect(answerOffered(card(null))).toBe(true)
    expect(answerOffered(card(q('CallingCq', { dxcall: null })))).toBe(true)
    expect(answerOffered(card(q('AwaitReport')))).toBe(true)
    expect(answerOffered(card(q('AwaitRr73')))).toBe(false)
    expect(answerOffered(card(q('AwaitRr73', { txCount: 1 })))).toBe(false)
    expect(answerOffered(card(q('AwaitRoger')))).toBe(false)
    expect(answerOffered(card(q('Confirming', { txCount: 1 })))).toBe(false)
    expect(answerOffered(card(q('Done', { txNow: '73' })))).toBe(false)
    expect(answerOffered(card(q('Done')))).toBe(true)
  })
})
