// @vitest-environment jsdom
//
// THE GUIDED BOARD'S WIDGETS (GuidedWidgets): the lists in the station rule's order with the words for each state,
// worked-on-this-band dimmed at the foot; Call is a roster double-click's own call (the handler and its arguments,
// asserted, never the DOM); Answer is offered only while nobody has answered the operator yet, and greyed with the
// reason after; End contact and Send again are the dock's Clear and the strip's Resend; and the card reads each
// sequencer state. Outside an FT frame every press is inert.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'

vi.mock('../../../../api', async (importOriginal) => (await import('../../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import type { DecodeRow, QsoStatus, Station } from '../../../../types'
import { WidgetView } from '../../WidgetView'
import { MARK_MS, SHIFT_MS } from './pressGuard'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../../widgets.testkit'
import { FtFrameProvider, type FtFrameActions } from '../ftFrame'
import { publishFtHeardYou, publishFtSlices, type FtSlices } from '../../../selfFed/ft'
import { t } from '../../../../i18n'

vi.setConfig({ testTimeout: 60_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  publishFtHeardYou(undefined)
})

const st = (call: string, o: Partial<Station> = {}): Station =>
  ({ call, grid: 'JO62', snr: -10, lastHeardSlot: 0, heardCount: 2, presence: 'active', worked: false, country: 'Germany', calling: null, cqDir: null, freqHz: 1200, ...o }) as Station

/** FT's slices with these stations, decodes and contact, the operator KD9TAW on 20 m. */
function slices(stations: Station[], o: { decodes?: DecodeRow[]; qso?: QsoStatus | null; txAllowed?: boolean; txOtherDial?: NonNullable<FtSlices['radio']>['txOtherDial'] } = {}): FtSlices {
  return {
    ...FULL_FT,
    roster: { ...FULL_FT.roster, stations, slot: 0, workingCall: o.qso?.dxcall ?? null },
    decodes: { ...FULL_FT.decodes, decodes: o.decodes ?? [], myCall: 'KD9TAW' },
    needs: { needByCall: new Map([['NEED1', 'NewEntity']]), needAlertsByCall: new Map() },
    qso: o.qso ?? null,
    radio: { ...FULL_FT.radio, txEnabled: true, txAllowed: o.txAllowed ?? true, txOtherDial: o.txOtherDial },
  }
}

async function draw(id: string, actions: FtFrameActions | null, ft: FtSlices) {
  resetWidgetStores(FULL_LENT, FULL_FEEDS, ft)
  const view = <WidgetView id={id} instance={`ft.${id}`} />
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(actions ? <FtFrameProvider actions={actions}>{view}</FtFrameProvider> : view)
  })
  for (let i = 0; i < 4; i++) await act(async () => {})
  return r
}
const rowCalls = (r: ReturnType<typeof render>) => [...r.container.querySelectorAll('.gd-row .gd-call')].map((e) => e.textContent)
const rowOf = (r: ReturnType<typeof render>, call: string) => [...r.container.querySelectorAll<HTMLElement>('.gd-row')].find((e) => e.querySelector('.gd-call')?.textContent === call)!

describe('Workable', () => {
  it('lists the free stations needed first, then the strongest never worked here, then worked on this band dimmed, with what each is doing', async () => {
    const r = await draw(
      'guidedWorkable',
      { onCall: vi.fn() },
      slices([st('OLD1', { snr: 5, workedBand: true }), st('PLAIN', { snr: -3 }), st('NEED1', { snr: -20 }), st('POTA1', { snr: -15, cqDir: 'POTA' }), st('BUSY', { calling: 'K1ABC' })]),
    )
    expect(rowCalls(r)).toEqual(['NEED1', 'PLAIN', 'POTA1', 'OLD1'])
    expect(rowOf(r, 'OLD1').classList.contains('gd-dim')).toBe(true)
    expect(rowOf(r, 'PLAIN').classList.contains('gd-dim')).toBe(false)
    expect(rowOf(r, 'POTA1').querySelector('.gd-now')!.textContent).toBe(t('guided.now.cqDir', { dir: 'POTA' }))
    expect(rowOf(r, 'PLAIN').querySelector('.gd-now')!.textContent).toBe(t('guided.now.cq'))
  })

  it('a station that just signed off with the operator reads "Just finished with you", not the operator\'s own call', async () => {
    const r = await draw('guidedWorkable', { onCall: vi.fn() }, slices([st('SAIDRR', { calling: 'KD9TAW', lastKind: 'signoff' }), st('OTHER', { calling: 'W1XX', lastKind: 'signoff' })]))
    expect(rowOf(r, 'SAIDRR').querySelector('.gd-now')!.textContent).toBe(t('guided.now.finishedYou'))
    expect(rowOf(r, 'OTHER').querySelector('.gd-now')!.textContent).toBe(t('guided.now.finished', { call: 'W1XX' }))
  })

  it('says so when there is nobody to call, never a blank box', async () => {
    const r = await draw('guidedWorkable', { onCall: vi.fn() }, slices([]))
    expect(r.container.textContent).toContain(t('guided.workable.empty'))
  })

  it('Call calls the frame’s onCall with exactly the arguments a roster double-click passes', async () => {
    const onCall = vi.fn()
    const s = st('PLAIN', { grid: 'FN31', freqHz: 1734 })
    const r = await draw('guidedWorkable', { onCall }, slices([s]))
    await act(async () => void fireEvent.click(within(rowOf(r, 'PLAIN')).getByRole('button', { name: t('guided.call.aria', { call: 'PLAIN' }) })))
    expect(onCall.mock.calls).toEqual([[s.call, s.grid, undefined, undefined, s.freqHz]])
    // The roster's own double-click on the same station, for the same arguments.
    const roster = vi.fn()
    r.unmount()
    const rr = await draw('callRoster', { onCall: roster }, slices([s]))
    const row = [...rr.container.querySelectorAll<HTMLElement>('[role="row"]')].find((x) => x.textContent?.includes('PLAIN'))!
    await act(async () => void fireEvent.doubleClick(row))
    expect(roster.mock.calls).toEqual(onCall.mock.calls)
  })

  it('a double-click on a row calls it the same way; outside an FT frame nothing calls', async () => {
    const onCall = vi.fn()
    const s = st('PLAIN')
    const r = await draw('guidedWorkable', { onCall }, slices([s]))
    await act(async () => void fireEvent.click(rowOf(r, 'PLAIN'), { detail: 1 }))
    await act(async () => void fireEvent.doubleClick(rowOf(r, 'PLAIN')))
    expect(onCall.mock.calls).toEqual([[s.call, s.grid, undefined, undefined, s.freqHz]])
    r.unmount()
    const bare = await draw('guidedWorkable', null, slices([s]))
    await act(async () => void fireEvent.click(within(rowOf(bare, 'PLAIN')).getByRole('button', { name: t('guided.call.aria', { call: 'PLAIN' }) })))
    expect(onCall).toHaveBeenCalledTimes(1)
  })

  it('Call is greyed with the reason where transmit is not allowed, and the rows stay', async () => {
    const onCall = vi.fn()
    const r = await draw('guidedWorkable', { onCall }, slices([st('PLAIN')], { txAllowed: false }))
    const btn = within(rowOf(r, 'PLAIN')).getByRole('button', { name: t('guided.call.aria', { call: 'PLAIN' }) }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(btn.title).toBe(t('guided.call.notAllowed'))
    r.unmount()
    // …and where the reason is the other receiver's dial, the title names it.
    const other = await draw('guidedWorkable', { onCall }, slices([st('PLAIN')], { txAllowed: false, txOtherDial: { receiver: 'main', mhz: 14.01 } }))
    const its = within(rowOf(other, 'PLAIN')).getByRole('button', { name: t('guided.call.aria', { call: 'PLAIN' }) })
    expect(its.title).toContain('may transmit on MAIN, 14.0100 MHz')
  })

  it('a station that heard the operator wears the mark', async () => {
    publishFtHeardYou(['PLAIN'])
    const r = await draw('guidedWorkable', { onCall: vi.fn() }, slices([st('PLAIN'), st('OTHER')]))
    expect(rowOf(r, 'PLAIN').querySelector('.gd-mark')!.classList.contains('on')).toBe(true)
    expect(rowOf(r, 'OTHER').querySelector('.gd-mark')!.classList.contains('on')).toBe(false)
  })
})

describe('Watching', () => {
  it('lists the stations not free yet with the reason in words: the kind of the last frame where the engine sends it, "Busy with" without', async () => {
    const r = await draw(
      'guidedWatching',
      { onCall: vi.fn() },
      slices([
        st('RPT', { calling: 'K1ABC', lastKind: 'report' }),
        st('CALLS', { calling: 'W7TST', lastKind: 'call' }),
        st('OLDDTO', { calling: 'N4TST' }),
        st('FREE'),
      ]),
    )
    const why = (call: string) => rowOf(r, call).querySelector('.gd-now')!.textContent
    expect(why('RPT')).toBe(t('guided.why.inContact', { call: 'K1ABC' }))
    expect(why('CALLS')).toBe(t('guided.why.calling', { call: 'W7TST' }))
    expect(why('OLDDTO')).toBe(t('guided.why.busy', { call: 'N4TST' }))
    expect(rowCalls(r)).not.toContain('FREE')
    // No Call button on a Watching row.
    expect(r.container.querySelector('.gd-call-btn')).toBeNull()
  })

  it('a double-click still calls, as everywhere in Nexus', async () => {
    const onCall = vi.fn()
    const s = st('RPT', { calling: 'K1ABC', lastKind: 'report' })
    const r = await draw('guidedWatching', { onCall }, slices([s]))
    await act(async () => void fireEvent.click(rowOf(r, 'RPT'), { detail: 1 }))
    await act(async () => void fireEvent.doubleClick(rowOf(r, 'RPT')))
    expect(onCall.mock.calls).toEqual([[s.call, s.grid, undefined, undefined, s.freqHz]])
  })
})

const qso = (state: string, o: Partial<QsoStatus> = {}): QsoStatus => ({ state, dxcall: 'DL1XYZ', rxReport: -12, running: false, cqRunning: false, txCount: 0, ...o })

describe('Calling you', () => {
  const caller = st('K1ABC', { calling: 'KD9TAW', snr: -11, freqHz: 900 })
  const line = { from: 'K1ABC', message: 'KD9TAW K1ABC R-09', snr: -11, dtSec: 0, freqHz: 905, isCq: false, directedToMe: true, worked: false } as DecodeRow

  it('a station whose last frame to the operator was RR73 or 73 is not listed, so there is no Answer to start the contact again', async () => {
    const r = await draw('guidedCallers', { onCall: vi.fn() }, slices([st('K2DEF', { calling: 'KD9TAW', lastKind: 'signoff' })]))
    expect([...r.container.querySelectorAll('.gd-caller .gd-call')].map((e) => e.textContent)).toEqual([])
    expect(r.container.querySelector('.gd-answer')).toBeNull()
    expect(r.container.textContent).toContain(t('guided.callers.none'))
  })

  it('nobody calling: says so', async () => {
    const r = await draw('guidedCallers', { onCall: vi.fn() }, slices([st('OTHER')]))
    expect(r.container.textContent).toContain(t('guided.callers.none'))
    expect(r.container.querySelector('.gd-callers')!.hasAttribute('data-calling')).toBe(false)
  })

  it('Answer answers their line in this period’s feed as a double-click on that decode does, else the roster’s call', async () => {
    const onCall = vi.fn()
    let r = await draw('guidedCallers', { onCall }, slices([caller], { decodes: [line] }))
    expect(r.container.querySelector('.gd-callers')!.hasAttribute('data-calling')).toBe(true)
    await act(async () => void fireEvent.click(r.getByRole('button', { name: t('guided.callers.answer.aria', { call: 'K1ABC' }) })))
    expect(onCall.mock.calls).toEqual([['K1ABC', undefined, line.message, line.snr, line.freqHz]])
    r.unmount()
    onCall.mockClear()
    r = await draw('guidedCallers', { onCall }, slices([caller]))
    await act(async () => void fireEvent.click(r.getByRole('button', { name: t('guided.callers.answer.aria', { call: 'K1ABC' }) })))
    expect(onCall.mock.calls).toEqual([['K1ABC', caller.grid, undefined, undefined, caller.freqHz]])
  })

  it.each([
    ['no contact', null, true],
    ['calling CQ', qso('CallingCq', { dxcall: null, cqRunning: true }), true],
    ['step 1, nobody has answered yet', qso('AwaitReport'), true],
    ['their report is in', qso('AwaitRr73'), false],
    ['answering someone', qso('AwaitRoger'), false],
    ['RR73 out', qso('Confirming', { txCount: 1 }), false],
  ] as const)('Answer during %s: offered %s', async (_n, q, offered) => {
    const onCall = vi.fn()
    const r = await draw('guidedCallers', { onCall }, slices([caller], { qso: q }))
    const btn = r.getByRole('button', { name: t('guided.callers.answer.aria', { call: 'K1ABC' }) }) as HTMLButtonElement
    expect(btn.disabled).toBe(!offered)
    if (!offered) expect(btn.title).toBe(t('guided.callers.answer.busy', { call: 'DL1XYZ' }))
  })

  it('Dismiss hides a caller until it calls again, and sends nothing', async () => {
    const onCall = vi.fn()
    const r = await draw('guidedCallers', { onCall }, slices([caller]))
    await act(async () => void fireEvent.click(r.getByRole('button', { name: t('guided.callers.dismiss') })))
    expect(r.container.textContent).toContain(t('guided.callers.none'))
    expect(onCall).not.toHaveBeenCalled()
  })
})

describe('the contact card', () => {
  it('End contact calls the dock’s Clear, Send again the strip’s Resend; neither calls anything else', async () => {
    const onCall = vi.fn()
    const onClearContact = vi.fn()
    const onResend = vi.fn()
    const r = await draw('guidedContact', { onCall, onClearContact, onResend }, slices([st('DL1XYZ')], { qso: qso('AwaitRr73', { txCount: 1 }) }))
    await act(async () => void fireEvent.click(r.getByRole('button', { name: t('guided.endContact.label') })))
    expect(onClearContact).toHaveBeenCalledTimes(1)
    await act(async () => void fireEvent.click(r.getByRole('button', { name: t('guided.sendAgain.label') })))
    expect(onResend).toHaveBeenCalledTimes(1)
    expect(onCall).not.toHaveBeenCalled()
  })

  it.each([
    ['AwaitReport', 0, 1, 'guided.sentence.calling'],
    ['AwaitRr73', 0, 2, 'guided.sentence.reportIn'],
    ['AwaitRr73', 1, 3, 'guided.sentence.reportSent'],
    ['AwaitRoger', 0, 1, 'guided.sentence.answering'],
    ['Confirming', 1, 4, 'guided.sentence.answerRr73'],
  ] as const)('%s, sent %i times: step %i lit, its sentence', async (state, txCount, step, key) => {
    const r = await draw('guidedContact', { onCall: vi.fn() }, slices([st('DL1XYZ')], { qso: qso(state, { txCount }) }))
    const card = r.container.querySelector('.gd-contact')!
    expect(card.getAttribute('data-step')).toBe(String(step))
    expect(card.querySelector('[aria-current="step"]')).toBe(card.querySelectorAll('.gd-step')[step - 1])
    expect(card.querySelector('.gd-sentence')!.textContent).toBe(t(key, { call: 'DL1XYZ', report: '-12', band: '20m', mode: 'FT8' }))
  })

  it('idle: the sentence and the three figures; calling CQ: its line', async () => {
    let r = await draw('guidedContact', { onCall: vi.fn() }, slices([st('A1'), st('NEED1')]))
    expect(r.container.querySelector('.gd-contact')!.getAttribute('data-state')).toBe('idle')
    expect(r.container.textContent).toContain(t('guided.contact.idle'))
    expect(r.container.querySelectorAll('.gd-figure')).toHaveLength(3)
    r.unmount()
    r = await draw('guidedContact', { onCall: vi.fn() }, slices([st('A1')], { qso: qso('CallingCq', { dxcall: null, cqRunning: true }) }))
    expect(r.container.textContent).toContain(t('guided.contact.cq'))
  })

  it('every step of a contact draws in the same box (the class whose fixed height cockpit-panes.css holds)', async () => {
    const states = [qso('AwaitReport'), qso('AwaitRr73', { txCount: 1 }), qso('Done'), qso('AwaitReport', { watchdogStopped: true })]
    for (const q of states) {
      const r = await draw('guidedContact', { onCall: vi.fn() }, slices([st('DL1XYZ')], { qso: q }))
      expect(r.container.querySelector('.board-pane > .gd-contact, .gd-contact')!.className).toBe('gd-contact')
      r.unmount()
    }
  })

  it('not in a contact (idle, or calling CQ) the card is ONE LINE: its own fixed-height class, the kicker, the sentence, the figures and ✕ on one row, no body', async () => {
    for (const q of [null, qso('CallingCq', { dxcall: null, cqRunning: true })]) {
      const r = await draw('guidedContact', { onCall: vi.fn(), paneClose: () => ({ onRemove: () => {} }) }, slices([st('DL1XYZ')], { qso: q }))
      const card = r.container.querySelector<HTMLElement>('.gd-contact')!
      expect(card.className, String(q?.state)).toBe('gd-contact gd-contact-idle')
      // One row: the card's only child is the line, and the line holds every part of it.
      expect([...card.children].map((c) => c.className)).toEqual(['gd-contact-line'])
      const line = card.firstElementChild!
      expect(line.querySelector('.gd-kicker')).not.toBeNull()
      expect(line.querySelector('.gd-sentence')).not.toBeNull()
      expect(line.querySelector('.gd-figures')).not.toBeNull()
      expect(line.querySelector('button'), 'the card’s ✕').not.toBeNull()
      expect(card.querySelector('.gd-contact-body, .gd-contact-head')).toBeNull()
      r.unmount()
    }
  })
})

// ROWS THAT MOVE UNDER THE POINTER. jsdom lays nothing out, so the boxes the press guard reads are a model of the real
// layout: a row stands at its index in its list times ROW_H, everything 84 px lower while the card above the lists is
// the full contact card (its height at the comfort floor) or the test's own tall sibling is drawn. Time is Date.now,
// stepped by hand. The real-browser half (real boxes, real clicks) is the guided probe's.
describe('a press on a row that has just moved', () => {
  const ROW_H = 30
  let clock = 1_000_000
  let rects = 0
  const realRect = HTMLElement.prototype.getBoundingClientRect
  beforeEach(() => {
    clock = 1_000_000
    rects = 0
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (!this.hasAttribute('data-gd-key')) return realRect.call(this)
      rects++
      const shift = document.querySelector('.gd-contact[data-state="contact"], .test-tall') ? 84 : 0
      // A scrolled list, or a scrolled frame holding it: its rows' boxes move up by the scrollTop (jsdom keeps the number,
      // never lays out).
      const held = this.closest<HTMLElement>('.board-frame')?.scrollTop ?? 0
      const top = [...this.parentElement!.children].indexOf(this) * ROW_H + shift - this.parentElement!.scrollTop - held
      return { left: 0, top, right: 600, bottom: top + ROW_H, width: 600, height: ROW_H, x: 0, y: top, toJSON() {} } as DOMRect
    }
  })
  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = realRect
    vi.restoreAllMocks()
  })
  const later = async (ms: number) => {
    clock += ms
    // An animation frame or two, for the samples the observers ask for.
    await act(async () => void (await new Promise((r) => setTimeout(r, 40))))
  }
  const callBtn = (r: ReturnType<typeof render>, i: number) => r.container.querySelectorAll<HTMLButtonElement>('.gd-workable .gd-row .gd-call-btn')[i]
  const press = async (btn: HTMLElement) => {
    await act(async () => void fireEvent.pointerDown(btn))
    await act(async () => void fireEvent.click(btn, { detail: 1 }))
  }
  const period = (stations: Station[], slot: number): FtSlices => {
    const s = slices(stations)
    return { ...s, roster: { ...s.roster, slot } }
  }
  const three = (slot: number, aaaBusy = false) => [
    st('AAA', { snr: 0, lastHeardSlot: slot, ...(aaaBusy ? { calling: 'W1XX', lastKind: 'call' as const } : {}) }),
    st('BBB', { snr: -5, lastHeardSlot: slot }),
    st('CCC', { snr: -9, lastHeardSlot: slot }),
  ]

  it('while the pointer is over Workable a station that leaves keeps its slot, dimmed, its Call off; the rows under it hold still', async () => {
    const onCall = vi.fn()
    const r = await draw('guidedWorkable', { onCall }, period(three(0), 0))
    const list = r.container.querySelector('.gd-rows')!
    await act(async () => void fireEvent.pointerEnter(list))
    await later(1000)
    // The next period: AAA answers someone else (Watching).
    await act(async () => void publishFtSlices(period(three(1, true), 1)))
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(rowCalls(r)).toEqual(['AAA', 'BBB', 'CCC'])
    expect(rowOf(r, 'AAA').classList.contains('gd-leaving')).toBe(true)
    expect(callBtn(r, 0).disabled).toBe(true)
    expect(r.container.querySelector('.count-badge')!.textContent).toBe('2')
    // The press aimed at BBB calls BBB.
    await press(callBtn(r, 1))
    expect(onCall.mock.calls.map((c) => c[0])).toEqual(['BBB'])
    // The pointer leaves: the slot goes.
    await act(async () => void fireEvent.pointerLeave(list))
    expect(rowCalls(r)).toEqual(['BBB', 'CCC'])
  })

  it('focus moving from one row’s Call to another’s inside the list does not end the hold: the rows do not re-order at the press', async () => {
    const r = await draw('guidedWorkable', { onCall: vi.fn() }, period(three(0), 0))
    const list = r.container.querySelector<HTMLElement>('.gd-rows')!
    await act(async () => void fireEvent.pointerEnter(list))
    await act(async () => void fireEvent.focus(callBtn(r, 0)))
    // The next period ranks CCC first; held, the rows keep their order.
    const next = [st('CCC', { snr: 5, lastHeardSlot: 1 }), st('AAA', { snr: 0, lastHeardSlot: 1 }), st('BBB', { snr: -5, lastHeardSlot: 1 })]
    await act(async () => void publishFtSlices(period(next, 1)))
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(rowCalls(r)).toEqual(['AAA', 'BBB', 'CCC'])
    // A press on BBB's Call moves the focus there, inside the list: each focus event is its own render.
    const a = callBtn(r, 0), b = callBtn(r, 1)
    await act(async () => void fireEvent.blur(a, { relatedTarget: b }))
    await act(async () => void fireEvent.focus(b))
    expect(rowCalls(r)).toEqual(['AAA', 'BBB', 'CCC'])
    // Focus leaving the list (and the pointer) ends the hold: the new order.
    await act(async () => void fireEvent.blur(b, { relatedTarget: document.body }))
    await act(async () => void fireEvent.pointerLeave(list))
    expect(rowCalls(r)).toEqual(['CCC', 'AAA', 'BBB'])
  })

  it('the leaving slot lasts about two seconds under a still pointer', async () => {
    const r = await draw('guidedWorkable', { onCall: vi.fn() }, period(three(0), 0))
    await act(async () => void fireEvent.pointerEnter(r.container.querySelector('.gd-rows')!))
    await act(async () => void publishFtSlices(period(three(1, true), 1)))
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(rowCalls(r)).toEqual(['AAA', 'BBB', 'CCC'])
    // The ghost's expiry is a real timer; Date.now is the guard's and the ghost's clock.
    clock += 2100
    await act(async () => void (await new Promise((res) => setTimeout(res, 2200))))
    expect(rowCalls(r)).toEqual(['BBB', 'CCC'])
  })

  it('a row that slid under the pointer (a station left, no pointer over the list) does not take the press within the window; it says so; a press after it does', async () => {
    const onCall = vi.fn()
    const r = await draw('guidedWorkable', { onCall }, period(three(0), 0))
    await later(1000)
    await act(async () => void publishFtSlices(period(three(1, true), 1)))
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(rowCalls(r)).toEqual(['BBB', 'CCC'])
    // Aimed at BBB's old place, index 1: now CCC's Call.
    await later(100)
    await press(callBtn(r, 1))
    expect(onCall).not.toHaveBeenCalled()
    expect(rowOf(r, 'CCC').getAttribute('data-moved')).toBe(t('guided.moved'))
    // Seen where it is now, pressed again: it calls.
    await later(SHIFT_MS)
    await press(callBtn(r, 1))
    expect(onCall.mock.calls.map((c) => c[0])).toEqual(['CCC'])
    // The mark's timer is a real one.
    await act(async () => void (await new Promise((res) => setTimeout(res, MARK_MS + 50))))
    expect(rowOf(r, 'CCC').hasAttribute('data-moved')).toBe(false)
  })

  it('a contact starting moves the list down: a press within the window is ignored; a row that has not moved takes the press', async () => {
    const onCall = vi.fn()
    const stations = [st('DL1XYZ', { snr: -1 }), ...three(0)]
    resetWidgetStores(FULL_LENT, FULL_FEEDS, period(stations, 0))
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(
        <FtFrameProvider actions={{ onCall }}>
          <div className="board-frame">
            <WidgetView id="guidedContact" instance="ft.guidedContact" />
            <WidgetView id="guidedWorkable" instance="ft.guidedWorkable" />
          </div>
        </FtFrameProvider>,
      )
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    await later(1000)
    await press(callBtn(r, 0))
    expect(onCall).toHaveBeenCalledTimes(1)
    onCall.mockClear()
    await later(1000)
    // The contact starts: the card grows, the list moves 84 px down.
    const inContact = slices(stations, { qso: qso('AwaitReport', { dxcall: 'DL1XYZ' }) })
    await act(async () => void publishFtSlices(inContact))
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(r.container.querySelector('.gd-contact')!.getAttribute('data-state')).toBe('contact')
    await later(50)
    await press(callBtn(r, 0))
    expect(onCall).not.toHaveBeenCalled()
    await later(SHIFT_MS)
    await press(callBtn(r, 0))
    expect(onCall).toHaveBeenCalledTimes(1)
  })

  it('a move another widget caused is seen when it happens, not at the press: a press long after it acts', async () => {
    const onCall = vi.fn()
    resetWidgetStores(FULL_LENT, FULL_FEEDS, period(three(0), 0))
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(
        <FtFrameProvider actions={{ onCall }}>
          <div className="board-frame">
            <div className="sibling" />
            <WidgetView id="guidedWorkable" instance="ft.guidedWorkable" />
          </div>
        </FtFrameProvider>,
      )
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    await later(1000)
    // A sibling grows (the list does not re-render): the list moves.
    await act(async () => void r.container.querySelector('.sibling')!.classList.add('test-tall'))
    await later(10)
    await press(callBtn(r, 0))
    expect(onCall, 'just after the move').not.toHaveBeenCalled()
    // It shrinks back: the move is sampled when it happens (an animation frame later), and the press comes 5 s on.
    await act(async () => void r.container.querySelector('.sibling')!.classList.remove('test-tall'))
    await later(0)
    await later(5000)
    await press(callBtn(r, 0))
    expect(onCall, 'long after the move').toHaveBeenCalledTimes(1)
  })

  it('the keyboard is never refused: Enter on a focused Call is a click with no press', async () => {
    const onCall = vi.fn()
    const r = await draw('guidedWorkable', { onCall }, period(three(0), 0))
    await act(async () => void publishFtSlices(period(three(1, true), 1)))
    for (let i = 0; i < 4; i++) await act(async () => {})
    await act(async () => void fireEvent.click(callBtn(r, 0)))
    expect(onCall.mock.calls.map((c) => c[0])).toEqual(['BBB'])
  })

  it('Answer: a caller row that slid under the pointer does not take the press within the window', async () => {
    const onCall = vi.fn()
    const callers = (n: number) => ['K1ABC', 'K2ABC', 'K3ABC'].slice(3 - n).map((c, i) => st(c, { calling: 'KD9TAW', lastHeardSlot: i }))
    const r = await draw('guidedCallers', { onCall }, period(callers(3), 2))
    await later(1000)
    await act(async () => void publishFtSlices(period(callers(2), 2)))
    for (let i = 0; i < 4; i++) await act(async () => {})
    const answer = () => r.container.querySelectorAll<HTMLButtonElement>('.gd-answer')[0]
    await press(answer())
    expect(onCall).not.toHaveBeenCalled()
    expect(r.container.querySelector('.gd-caller')!.getAttribute('data-moved')).toBe(t('guided.moved'))
    await later(SHIFT_MS)
    await press(answer())
    expect(onCall).toHaveBeenCalledTimes(1)
  })

  /** The operator scrolls a list by its own scroller: its rows move on the screen, and the operator saw them move. */
  const scrollBy = async (scroller: HTMLElement, px: number) => {
    await act(async () => {
      scroller.scrollTop += px
      scroller.dispatchEvent(new Event('scroll'))
    })
  }

  it('scrolling Workable is not a move: a press a second after a scroll calls the station under it', async () => {
    const onCall = vi.fn()
    const r = await draw('guidedWorkable', { onCall }, period(three(0), 0))
    await later(1000)
    await scrollBy(r.container.querySelector<HTMLElement>('.gd-rows')!, ROW_H)
    await later(1000)
    await press(callBtn(r, 1))
    expect(onCall.mock.calls.map((c) => c[0])).toEqual(['BBB'])
    expect(rowOf(r, 'BBB').hasAttribute('data-moved')).toBe(false)
  })

  it('scrolling Calling you is not a move: Answer a second after a scroll answers', async () => {
    const onCall = vi.fn()
    const callers = ['K1ABC', 'K2ABC', 'K3ABC'].map((c, i) => st(c, { calling: 'KD9TAW', lastHeardSlot: i }))
    const r = await draw('guidedCallers', { onCall }, period(callers, 2))
    await later(1000)
    await scrollBy(r.container.querySelector<HTMLElement>('.gd-caller-rows')!, ROW_H)
    await later(1000)
    await press(r.container.querySelectorAll<HTMLButtonElement>('.gd-answer')[1])
    expect(onCall).toHaveBeenCalledTimes(1)
  })

  /** A scroller's viewport and content heights, which jsdom keeps at 0: the test's own, changed by hand. */
  const sized = (el: HTMLElement, view: () => number, content: () => number) => {
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: view })
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: content })
  }

  it('a scroll the browser made (the list grew while scrolled to its end, so its scroll was clamped) is a move: a press at once calls nobody; one after the window calls the station under it', async () => {
    const onCall = vi.fn()
    const r = await draw('guidedWorkable', { onCall }, period(three(0), 0))
    const s = r.container.querySelector<HTMLElement>('.gd-rows')!
    let view = 2 * ROW_H
    sized(s, () => view, () => 3 * ROW_H)
    await later(1000)
    // The operator scrolls to the end: BBB's Call stands where AAA's was.
    await scrollBy(s, ROW_H)
    await later(1000)
    // The list grows a row (a pane above it hidden, the window taller): the browser clamps its scroll to 0 and fires the
    // scroll in the frame's scroll steps, before any animation frame. AAA's Call now stands where BBB's was.
    await act(async () => {
      view = 3 * ROW_H
      s.scrollTop = 0
      s.dispatchEvent(new Event('scroll'))
    })
    await press(callBtn(r, 0))
    expect(onCall, 'a press aimed at BBB, at once').not.toHaveBeenCalled()
    expect(rowOf(r, 'AAA').getAttribute('data-moved')).toBe(t('guided.moved'))
    await later(SHIFT_MS)
    await press(callBtn(r, 0))
    expect(onCall.mock.calls.map((c) => c[0])).toEqual(['AAA'])
  })

  it('a scroll the browser made of what holds the list (a phone-sized frame clamped as the card above shrank) is a move too', async () => {
    const onCall = vi.fn()
    resetWidgetStores(FULL_LENT, FULL_FEEDS, period(three(0), 0))
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(
        <FtFrameProvider actions={{ onCall }}>
          <div className="board-frame">
            <WidgetView id="guidedWorkable" instance="ft.guidedWorkable" />
          </div>
        </FtFrameProvider>,
      )
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    const frame = r.container.querySelector<HTMLElement>('.board-frame')!
    let content = 6 * ROW_H
    sized(frame, () => 3 * ROW_H, () => content)
    await later(1000)
    await scrollBy(frame, ROW_H)
    await later(1000)
    // The frame's content shrinks a row: its scroll clamps to 0, and the rows move down by a row.
    await act(async () => {
      content = 3 * ROW_H
      frame.scrollTop = 0
      frame.dispatchEvent(new Event('scroll'))
    })
    await press(callBtn(r, 1))
    expect(onCall).not.toHaveBeenCalled()
    await later(SHIFT_MS)
    await press(callBtn(r, 1))
    expect(onCall.mock.calls.map((c) => c[0])).toEqual(['BBB'])
  })

  it('a double-click whose first press landed on a row that had just moved calls nobody and marks the row; one after the window calls', async () => {
    const onCall = vi.fn()
    const r = await draw('guidedWorkable', { onCall }, period(three(0), 0))
    await later(1000)
    // AAA leaves (no pointer over the list): CCC slides into BBB's old place.
    await act(async () => void publishFtSlices(period(three(1, true), 1)))
    for (let i = 0; i < 4; i++) await act(async () => {})
    await later(100)
    const dbl = async (row: HTMLElement) => {
      await act(async () => void fireEvent.mouseDown(row, { detail: 1 }))
      await act(async () => void fireEvent.click(row, { detail: 1 }))
      await act(async () => void fireEvent.mouseDown(row, { detail: 2 }))
      await act(async () => void fireEvent.click(row, { detail: 2 }))
      await act(async () => void fireEvent.doubleClick(row, { detail: 2 }))
    }
    await dbl(rowOf(r, 'CCC').querySelector<HTMLElement>('.gd-call')!)
    expect(onCall).not.toHaveBeenCalled()
    expect(rowOf(r, 'CCC').getAttribute('data-moved')).toBe(t('guided.moved'))
    await later(SHIFT_MS)
    await dbl(rowOf(r, 'CCC').querySelector<HTMLElement>('.gd-call')!)
    expect(onCall.mock.calls.map((c) => c[0])).toEqual(['CCC'])
  })

  it('a style change in the board (the TX meters on the air) does not re-measure the rows; a class change does', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, period(three(0), 0))
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(
        <FtFrameProvider actions={{ onCall: vi.fn() }}>
          <div className="board-frame">
            <div className="meter" />
            <WidgetView id="guidedWorkable" instance="ft.guidedWorkable" />
          </div>
        </FtFrameProvider>,
      )
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    await later(100)
    rects = 0
    const meter = r.container.querySelector<HTMLElement>('.meter')!
    for (let i = 0; i < 5; i++) {
      await act(async () => void (meter.style.width = `${i * 10}px`))
      await later(20)
    }
    expect(rects, 'rows measured on style changes').toBe(0)
    await act(async () => void meter.classList.add('test-other'))
    await later(20)
    expect(rects, 'rows measured on a class change').toBeGreaterThan(0)
  })
})
