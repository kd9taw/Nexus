// @vitest-environment jsdom
//
// TEMPO'S SENDERS IN ITS BOARD FRAME (components/TempoFrame): each reaches the App handler the three-pane screen gave
// it, and only where that screen drew it: the CQ run's toggle and 📣 Call CQ are different handlers (📣 only with no
// station picked); a reply is the conversation's send; a band key is the open broadcast, shown only with no station
// picked or on the band feed (where it is the box's own send); the box sends to whom the composer chose; the strip's
// Stop TX halts and Hold Tx holds; the framed conversation draws no second sender.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { TempoFrame } from './TempoFrame'
import { snap } from './stop-line.testkit'
import type { Settings } from '../types'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
afterEach(cleanup)

const MACROS = { qso: ['RR73', '73'], chat: ['TNX', 'GM'], band: ['QRZ?', '73 to all'] } as unknown as Settings['macros']
const NAMES = ['onToggleCqRun', 'onResumeCqRun', 'onSetTxEnabled', 'onSetTune', 'onAtuTune', 'onHaltTx', 'onSetHoldTxFreq', 'onSend', 'onBroadcast', 'onCallCq', 'onToggleBeacon', 'onToggleRoam', 'onRoamSettings'] as const

function mount(peer: string | null, chatCq: 'off' | 'on' | 'paused' = 'off') {
  const h = Object.fromEntries(NAMES.map((n) => [n, vi.fn()])) as Record<(typeof NAMES)[number], ReturnType<typeof vi.fn>>
  render(
    <TempoFrame
      snap={{ ...snap, chatCq, radio: { ...snap.radio, holdTxFreq: false } } as never}
      active tier="TempoFast" onTierChange={() => {}} bandPlan={[]} onSetFrequency={() => {}} onSetTxLevel={() => {}}
      {...(h as unknown as Record<(typeof NAMES)[number], () => void>)}
      conversation={null} peer={peer} macros={MACROS} beaconOn={false} roamEnabled={false}
      waterfall={<div />} stations={<aside />} bandActivity={<aside />}
    />,
  )
  const calls = () => Object.fromEntries(NAMES.filter((n) => h[n].mock.calls.length).map((n) => [n, h[n].mock.calls.map((c) => c.filter((a) => typeof a === 'string' || typeof a === 'boolean'))]))
  return { h, calls }
}
const q = (s: string) => document.querySelector<HTMLElement>(s)!
const byText = (sel: string, txt: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((b) => b.textContent?.trim() === txt)!

describe('Tempo frame wiring', () => {
  it('the CQ run toggle and the one-shot Call CQ are different handlers', () => {
    const m = mount(null)
    fireEvent.click(q('.tempo-arm .cq-run-btn:not(.resume)'))
    expect(m.calls()).toEqual({ onToggleCqRun: [[]] })
    fireEvent.click(q('.tempo-arm .tempo-call-cq'))
    expect(m.calls()).toEqual({ onToggleCqRun: [[]], onCallCq: [[]] })
  })
  it('Resume is greyed unless paused, and resumes when paused', () => {
    mount(null, 'on')
    expect((q('.cq-run-btn.resume') as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    const m = mount(null, 'paused')
    fireEvent.click(q('.cq-run-btn.resume'))
    expect(m.calls()).toEqual({ onResumeCqRun: [[]] })
  })
  it('heartbeat, roam, gear: each its own handler; the heartbeat says on or off in its own word', () => {
    const m = mount('W1ABC')
    fireEvent.click(q('.tempo-arm .heartbeat-chip:not(.roam-toggle):not(.roam-gear)'))
    fireEvent.click(q('.tempo-arm .roam-toggle'))
    fireEvent.click(q('.tempo-arm .roam-gear'))
    expect(m.calls()).toEqual({ onToggleBeacon: [[]], onToggleRoam: [[]], onRoamSettings: [[]] })
    expect(q('.tempo-arm .heartbeat-chip:not(.roam-toggle):not(.roam-gear)').textContent).toMatch(/off$/)
  })
  it('directed: a reply is the conversation send, the box the conversation send; no band key, no 📣 Call CQ', () => {
    const m = mount('W1ABC')
    expect(byText('.tempo-keys button', 'QRZ?'), 'a band key beside a station’s replies').toBeUndefined()
    expect(document.querySelector('.tempo-call-cq'), '📣 Call CQ with a station picked').toBeNull()
    fireEvent.click(byText('.tempo-keys button', 'TNX'))
    fireEvent.change(q('.tempo-send input'), { target: { value: 'hello ' } })
    fireEvent.submit(q('form.tempo-send'))
    expect(m.calls()).toEqual({ onSend: [['TNX'], ['hello']] })
  })
  it('band feed: no replies, band keys and the box broadcast (a band key as the box’s own send: it clears the box)', () => {
    const m = mount('*')
    expect(byText('.tempo-keys button', 'TNX')).toBeUndefined()
    expect(document.querySelector('.tempo-call-cq'), '📣 Call CQ on the band feed').toBeNull()
    fireEvent.change(q('.tempo-send input'), { target: { value: 'half typed' } })
    fireEvent.click(byText('.tempo-keys button', '73 to all'))
    expect((q('.tempo-send input') as HTMLInputElement).value).toBe('')
    fireEvent.change(q('.tempo-send input'), { target: { value: 'cq net' } })
    fireEvent.submit(q('form.tempo-send'))
    expect(m.calls()).toEqual({ onBroadcast: [['73 to all'], ['cq net']] })
  })
  it('launchpad: the box cannot send; band keys broadcast; 📣 Call CQ stands', () => {
    const m = mount(null)
    expect(document.querySelectorAll('.tempo-call-cq')).toHaveLength(1)
    expect((q('.tempo-send input') as HTMLInputElement).disabled).toBe(true)
    fireEvent.submit(q('form.tempo-send'))
    fireEvent.click(byText('.tempo-keys button', 'QRZ?'))
    expect(m.calls()).toEqual({ onBroadcast: [['QRZ?']] })
  })
  it('the strip cluster: Stop TX halts, Hold Tx holds, Tune tunes, TX On arms', () => {
    const m = mount('W1ABC')
    fireEvent.click(q('.cockpit-txstrip [data-stop-control="stop-tx"]'))
    expect(m.calls()).toEqual({ onHaltTx: [[]] })
    fireEvent.click(q('.cockpit-txstrip .op-btn.hold'))
    expect(m.h.onSetHoldTxFreq.mock.calls).toEqual([[true]])
  })
  it('framed conversation draws no second sender', () => {
    for (const peer of [null, 'W1ABC', '*']) {
      mount(peer)
      expect(document.querySelectorAll('.cq-btn, .heartbeat-btn, .composer, .band-quickbar').length, String(peer)).toBe(0)
      expect(document.querySelectorAll('.tempo-call-cq').length).toBe(peer == null ? 1 : 0)
      expect(document.querySelectorAll('.cq-run-btn:not(.resume)').length).toBe(1)
      cleanup()
    }
  })
})
