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
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../../widgets.testkit'
import { FtFrameProvider, type FtFrameActions } from '../ftFrame'
import { publishFtHeardYou, type FtSlices } from '../../../selfFed/ft'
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
function slices(stations: Station[], o: { decodes?: DecodeRow[]; qso?: QsoStatus | null; txAllowed?: boolean } = {}): FtSlices {
  return {
    ...FULL_FT,
    roster: { ...FULL_FT.roster, stations, slot: 0, workingCall: o.qso?.dxcall ?? null },
    decodes: { ...FULL_FT.decodes, decodes: o.decodes ?? [], myCall: 'KD9TAW' },
    needs: { needByCall: new Map([['NEED1', 'NewEntity']]), needAlertsByCall: new Map() },
    qso: o.qso ?? null,
    radio: { ...FULL_FT.radio, txEnabled: true, txAllowed: o.txAllowed ?? true },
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
