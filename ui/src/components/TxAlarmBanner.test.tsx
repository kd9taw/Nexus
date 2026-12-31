// @vitest-environment jsdom
//
// THE TRANSMITTER ALARM CELL (operator rulings 2026-10-04 "Sticky until dismissed", 2026-11-07 "One line
// inside the strip" and "Never wraps, alarms also shown by Stop"), as the TX strip draws it for every
// operating screen: one line in the strip's row beside the TX state, always drawn at one minimum width
// (as the header's last row, every alarm moved Stop TX 26 to 38 px; real Chrome). It holds the
// station's transmitter alarms and every critical status-lane item, which the top bar may cut. The station sends the alarms the
// operator has not dismissed, oldest first; the banner shows the oldest with its radio, its UTC
// time and the station's own words, says how many wait, and its Dismiss names exactly the alarm on
// screen. It locks nothing: the strip's controls render exactly as without it.
//
// The cascade half is computed over the real sheets, never grepped: one constant width to the strip's
// line breaker, and in flow. Whether anything moves is geometry, which jsdom never lays out (a real-browser
// sweep's job).
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, renderHook, cleanup, screen, fireEvent, act } from '@testing-library/react'
import { CockpitHeader } from './CockpitHeader'
import { CockpitTxStrip } from './CockpitTxStrip'
import { TxAlarmBanner, unkeyAlarmLane, useTxAlarmUp } from './TxAlarmBanner'
import { css, loadSheets } from '../cssCascade.testkit'
import { dismissTxAlarm } from '../api'
import { setStatus } from '../status'
import { audioErrorLane } from '../features/audioError'
import { pcMicLane } from '../features/pcMic'
import { pttRefusedLane } from '../features/pttRefused'
import { slotKeyRefusedLane } from '../features/slotKeyRefused'
import { slotAudioLostLane } from '../features/slotAudioLost'
import { slotUnkeyFailedLane } from '../features/slotUnkeyFailed'
import { t } from '../i18n'
import type { AppSnapshot, TxAlarm } from '../types'

vi.mock('../api', () => ({
  setFrequency: vi.fn(() => Promise.resolve(null)),
  dismissTxAlarm: vi.fn(),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: async <T,>(action: () => Promise<T>) => {
    try {
      return await action()
    } catch {
      return null
    }
  },
}))
vi.mock('../useWheelTune', () => ({ useWheelTune: () => undefined }))

const UNCONFIRMED = 'the radio did not confirm the unkey — it may still be transmitting. Check the radio now.'
const HELD =
  'an earlier Nexus session (0x7A3C0001) still holds the transmitter; Nexus will not key until it is released'
/** 2026-09-30 14:22:33 UTC. */
const AT = Date.UTC(2026, 8, 30, 14, 22, 33)

const alarm = (id: number, text: string, atMs: number, radioName = 'FLEX-6600'): TxAlarm => ({
  id,
  text,
  radioId: 1,
  radioName,
  atMs,
})

const snapWith = (txAlarms?: TxAlarm[]) =>
  ({
    radio: {
      dialMhz: 14.074, catOk: true, sideband: 'USB', transmitting: false, txEnabled: true,
      tuning: false, txAllowed: true,
    },
    txAlarms,
  }) as unknown as AppSnapshot

const mount = (snap: AppSnapshot, onSnap = vi.fn()) =>
  render(
    <CockpitTxStrip
      radio={snap.radio}
      onStopTx={() => {}}
      onTune={() => {}}
      alarm={<TxAlarmBanner alarms={snap.txAlarms} onSnap={onSnap} />}
    />,
  )
const banner = () => document.querySelector<HTMLElement>('.ch-txalarm')
const words = () => document.querySelector<HTMLElement>('.ch-txalarm-text')

beforeAll(() => loadSheets(['styles.css', 'cockpit-panes.css']))
beforeEach(() => vi.mocked(dismissTxAlarm).mockReset())
afterEach(() => {
  cleanup()
  for (const id of LANE_IDS) setStatus(id, null)
})

/** Every lane id this file sets, cleared after each test (the lane store outlives a render). */
const LANE_IDS = ['probe-critical', 'probe-warning', 'audio', 'pcMic', 'pttRefused', 'slotKeyRefused', 'slotAudioLost', 'slotUnkeyFailed', 'txWatchdog']

describe('the transmitter alarm cell on the TX strip', () => {
  it('no alarm: the cell is still drawn, empty, with no Dismiss', () => {
    mount(snapWith(undefined))
    expect(banner(), 'always drawn, so an alarm arriving adds no box').not.toBeNull()
    expect(banner()!.textContent).toBe('')
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  it('shows the oldest alarm on one line with its radio, its UTC time and its own words, the whole on hover, and how many wait', () => {
    mount(snapWith([alarm(7, UNCONFIRMED, AT), alarm(8, HELD, AT + 60_000)]))
    const lead = `Transmitter alarm, FLEX-6600, 14:22:33 UTC: ${UNCONFIRMED}`
    expect(words()!.textContent).toContain(lead)
    expect(words()!.title, 'the whole alarm on hover').toBe(lead)
    expect(words()!.textContent, 'a newer alarm waits behind it, never in its place').not.toContain(HELD)
    const queue = document.querySelector<HTMLElement>('.ch-txalarm-queue')!
    expect(queue.querySelector('[aria-hidden="true"]')!.textContent, 'one width in every language').toBe('+1')
    expect(queue.querySelector('.sr-only')!.textContent, 'what a screen reader reads').toBe('1 of 2')
    expect(queue.getAttribute('aria-label'), 'no name on a role-less span (ARIA 1.2)').toBeNull()
    expect(queue.title, 'the waiting alarm is reachable on hover').toContain(HELD)
  })

  it('a radio the station does not name: its time and its words', () => {
    mount(snapWith([alarm(7, UNCONFIRMED, AT, '')]))
    expect(words()!.textContent).toContain(`Transmitter alarm, 14:22:33 UTC: ${UNCONFIRMED}`)
    expect(document.querySelector('.ch-txalarm-queue'), 'one alarm: no count').toBeNull()
  })

  // A radio switched away from before it confirmed its unkey (operator decision 2026-12-20): the station
  // names the alarm, and the screen words it in the operator's language, after the same lead with that radio.
  it('an alarm the station names is worded by the screen, about the radio it names, with its Dismiss', () => {
    const left: TxAlarm = { ...alarm(9, 'the station’s English words', AT, 'IC-7300'), words: 'unkeyLeftUnconfirmed' }
    mount(snapWith([left]))
    const line = `Transmitter alarm, IC-7300, 14:22:33 UTC: ${t('cockpit.txAlarm.unkeyLeftUnconfirmed')}`
    expect(words()!.textContent).toContain(line)
    expect(words()!.textContent).not.toContain('the station’s English words')
    expect(words()!.title).toBe(line)
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
  })

  // A strip cuts the line at its end. In Japanese "not" comes last, so "…has not confirmed it stopped" was cut to "…confirmed
  // it stopped": what may still be on the air is said first.
  it('in Japanese the alarm says the radio may still be transmitting before it names the stop', async () => {
    const { JA } = await import('../i18n/ja')
    const words = JA['cockpit.txAlarm.unkeyLeftUnconfirmed'] as string
    expect(words.indexOf('まだ送信中の可能性があります')).toBeGreaterThan(-1)
    expect(words.indexOf('停止')).toBeGreaterThan(words.indexOf('可能性があります'))
  })

  // The station takes the PTT OFF NOT CONFIRMED line down when it raises this alarm, so on a screen with no alarm
  // cell (Settings, where the change that raises it is saved) the lane must carry it, or the warning vanishes there.
  it('an alarm about a radio that has not confirmed its unkey is a critical lane item where no alarm cell shows it', () => {
    const left: TxAlarm = { ...alarm(9, 'the station’s English words', AT, 'IC-7300'), words: 'unkeyLeftUnconfirmed' }
    const lane = unkeyAlarmLane([alarm(8, HELD, AT), left], false)
    expect(lane?.tier).toBe('critical')
    expect(lane?.message).toBe(t('shell.lane.audio.unkeyUnconfirmed'))
    expect(lane?.detail).toBe(`Transmitter alarm, IC-7300, 14:22:33 UTC: ${t('cockpit.txAlarm.unkeyLeftUnconfirmed')}`)
    // Where the TX strip's cell shows the alarm itself, not a second time; and nothing without one.
    expect(unkeyAlarmLane([left], true)).toBeNull()
    expect(unkeyAlarmLane([alarm(8, HELD, AT)], false)).toBeNull()
    expect(unkeyAlarmLane(undefined, false)).toBeNull()
  })

  it('Dismiss clears exactly the alarm on screen, and takes the snapshot it answers with', async () => {
    const after = snapWith([alarm(8, HELD, AT + 60_000)])
    vi.mocked(dismissTxAlarm).mockResolvedValue(after)
    const onSnap = vi.fn()
    mount(snapWith([alarm(7, UNCONFIRMED, AT), alarm(8, HELD, AT + 60_000)]), onSnap)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    })
    expect(dismissTxAlarm).toHaveBeenCalledTimes(1)
    expect(dismissTxAlarm).toHaveBeenCalledWith(7)
    expect(onSnap).toHaveBeenCalledWith(after)
  })

  it('locks nothing: every control of the strip renders exactly as without it', () => {
    // React's generated ids differ from one mount to the next; nothing else may.
    const controls = () =>
      [...document.querySelectorAll('.cockpit-txstrip > :not(.ch-txalarm)')].map((e) => e.outerHTML.replace(/[:«]r[0-9a-z]+[:»]/g, 'id'))
    mount(snapWith(undefined))
    const before = controls()
    cleanup()
    mount(snapWith([alarm(7, UNCONFIRMED, AT)]))
    expect(words(), 'premise: the alarm is shown').not.toBeNull()
    expect(controls()).toEqual(before)
  })

  it('is in the strip’s row beside the TX state, after Stop TX, in flow', () => {
    mount(snapWith([alarm(7, UNCONFIRMED, AT)]))
    const strip = document.querySelector('.cockpit-txstrip')!
    expect(banner()!.parentElement).toBe(strip)
    expect(banner()!.previousElementSibling?.classList.contains('cq-statecap'), 'right after the TX state').toBe(true)
    const stop = screen.getByRole('button', { name: /^stop tx$/i })
    expect(stop.compareDocumentPosition(banner()!) & Node.DOCUMENT_POSITION_FOLLOWING, 'never before Stop TX').toBeTruthy()
    expect(css(banner()!, 'position'), 'positioned, it could sit over a control').toBeNull()
  })

  // THE CASCADE (one constant width to the strip's line breaker) is computed in cockpit-panes.test.ts,
  // "THE TRANSMITTER ALARM CELL", over the raw declarations of both sheets.
})

// A HEADLINE THAT CUT SHORT SAYS THE OPPOSITE: "PTT OFF NOT CONFIRMED" read "PTT OFF…" on RTTY and JS8 at 1366×768, while the
// radio may still be on the air. Nothing lays out here, so the boxes are given; the real ones are probe/alarmcell-probe.mjs's.
describe('an unkey alarm whose headline does not fit says the transmitter may be on', () => {
  const ALARMS = [
    ['not confirmed', () => audioErrorLane('the radio did not confirm', 'unkeyUnconfirmed')],
    ['failed', () => slotUnkeyFailedLane({ at: 1_790_000_000, why: 'no answer' })],
  ] as const
  const LINE = { left: 0, top: 0, right: 60, bottom: 28, width: 60, height: 28 }
  /** The headline drawn as these boxes `[right, top]`, 13 px high, in a line 60 px wide and two lines high. */
  const laidOut = (headline: Array<[number, number]>) => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(LINE as DOMRect)
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue(
      headline.map(([right, top]) => ({ left: 0, top, right, bottom: top + 13, width: right, height: 13 })) as unknown as DOMRectList,
    )
  }
  afterEach(() => vi.restoreAllMocks())
  /** What is drawn of the line, and what only a screen reader has. */
  const drawn = () => {
    const line = words()!.cloneNode(true) as HTMLElement
    line.querySelectorAll('.sr-only').forEach((e) => e.remove())
    return line.textContent
  }
  const read = () => {
    const line = words()!.cloneNode(true) as HTMLElement
    line.querySelectorAll('[aria-hidden="true"]').forEach((e) => e.remove())
    return line.textContent
  }

  describe.each(ALARMS)('%s', (_name, lane) => {
    const show = (headline: Array<[number, number]>) => {
      laidOut(headline)
      mount(snapWith(undefined))
      act(() => setStatus('audio', lane()))
      return lane()!
    }
    it.each<[string, Array<[number, number]>]>([
      ['past the end of the line', [[61, 14]]],
      ['under the ellipsis of the last line', [[55, 14]]],
      ['on a line the cell does not draw', [[50, 0], [50, 14], [20, 28]]],
    ])('%s: the short words, whole, and the full ones for a screen reader and on hover', (_why, headline) => {
      const item = show(headline)
      expect(drawn()).toBe('⚠ TX MAY BE ON')
      expect(read()).toBe(`${item.message} — ${item.detail}`)
      expect(words()!.title).toBe(`${item.message} — ${item.detail}`)
    })
    it('whole on the line: the headline as ever', () => {
      const item = show([[58, 0], [40, 14]])
      expect(drawn()).toBe(`⚠ ${item.message} — ${item.detail}`)
      expect(document.querySelector('.alarm-short')).toBeNull()
    })
  })

  it('fits again: the headline is back', () => {
    laidOut([[61, 14]])
    mount(snapWith(undefined))
    act(() => setStatus('audio', ALARMS[0][1]()))
    expect(drawn()).toBe('⚠ TX MAY BE ON')
    vi.restoreAllMocks()
    laidOut([[40, 14]])
    act(() => setStatus('probe-critical', { tier: 'critical', message: 'SOUND CARD FAILED' }))
    expect(drawn()).toContain('PTT OFF NOT CONFIRMED')
  })

  it('the alarms that wait behind the short words are in their hover', () => {
    laidOut([[61, 14]])
    mount(snapWith(undefined))
    act(() => setStatus('audio', ALARMS[0][1]()))
    act(() => setStatus('probe-critical', { tier: 'critical', message: 'SOUND CARD FAILED' }))
    expect(words()!.title.split('\n')).toContain('SOUND CARD FAILED')
  })
})

// THE TOP BAR MAY CUT ITS LANE NOW (operator pick "Never wraps, alarms also shown by Stop"), so every
// CRITICAL lane item must also be in this cell. Each critical producer the app has, fed what makes it
// critical, and the TX watchdog's halt (App's own item), must reach it; a warning must not.
describe('every critical status-lane item is shown by Stop TX too', () => {
  const at = 1_790_000_000
  const CRITICAL: Array<[string, ReturnType<typeof audioErrorLane>]> = [
    ['audio: engine stopped', audioErrorLane('loop ended', 'engineStopped')],
    ['audio: sound card', audioErrorLane('unplugged', 'soundCard')],
    ['audio: no receive audio', audioErrorLane('silent', 'noReceiveAudio')],
    ['audio: PTT refused', audioErrorLane('rig refused', 'ptt')],
    ['audio: a kind this page does not know', audioErrorLane('new', null)],
    ['computer microphone', pcMicLane({ at, cause: 'noDevice' })],
    ['PTT kept off the air', pttRefusedLane({ at, mode: 'USB' })],
    ['slot key refused', slotKeyRefusedLane({ at, why: 'busy' } as never)],
    ['slot mode refused', slotKeyRefusedLane({ at, why: 'busy', modeFailed: true } as never)],
    ['slot audio lost', slotAudioLostLane({ at } as never)],
    ['slot unkey failed', slotUnkeyFailedLane({ at, why: 'no answer' } as never)],
    ['TX watchdog (App)', { tier: 'critical', message: t('remote.stream.mic.ended.watchdog') }],
  ]
  it.each(CRITICAL)('%s', (_name, item) => {
    expect(item?.tier, 'premise: the producer calls this critical').toBe('critical')
    mount(snapWith(undefined))
    act(() => setStatus('probe-critical', item))
    expect(words()?.textContent).toContain(item!.message)
    expect(words()!.title, 'the whole item on hover').toContain(item!.message)
  })

  it('a warning stays in the lane only', () => {
    mount(snapWith(undefined))
    act(() => setStatus('probe-warning', { tier: 'warning', message: 'NO RF SCOPE' }))
    expect(banner()!.textContent).toBe('')
  })

  it('a transmitter alarm comes first, with its Dismiss; the critical item waits in the +N count, whole on hover', () => {
    mount(snapWith([alarm(7, UNCONFIRMED, AT)]))
    act(() => setStatus('probe-critical', { tier: 'critical', message: 'PTT OFF FAILED — TX STOPPED' }))
    expect(words()!.textContent).toContain(UNCONFIRMED)
    const queue = document.querySelector<HTMLElement>('.ch-txalarm-queue')!
    expect(queue.querySelector('[aria-hidden="true"]')!.textContent).toBe('+1')
    expect(queue.querySelector('.sr-only')!.textContent).toBe('1 of 2')
    expect(queue.title).toContain('PTT OFF FAILED — TX STOPPED')
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
  })

  it('with no transmitter alarm, a critical item is the line, and there is nothing to dismiss', () => {
    mount(snapWith(undefined))
    act(() => setStatus('probe-critical', { tier: 'critical', message: 'PTT OFF FAILED — TX STOPPED' }))
    expect(words()!.textContent).toContain('PTT OFF FAILED — TX STOPPED')
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })
})

// A REFUSED PTT SPENDS ITS ONE LINE ON THE ADVICE (a beta tester's report): "PTT NOT ACCEPTED — The rig
// didn't accept PTT — check your …" said the same thing twice, and the ellipsis cut exactly the half that
// tells the operator what to do. The line leads with the advice and where to find the setting; the
// station's whole sentence stays on hover. Any other sentence on the PTT line keeps its own words.
describe('a refused PTT on the one line', () => {
  const REFUSED = "The rig didn't accept PTT — check your PTT method and CAT/port."
  it('reads the advice, not the headline twice, and keeps the station’s whole sentence on hover', () => {
    mount(snapWith(undefined))
    act(() => setStatus('audio', audioErrorLane(REFUSED, 'ptt')))
    const line = words()!
    expect(line.textContent).toBe('⚠ PTT NOT ACCEPTED: check PTT method & port (Settings ▸ Radio ▸ Rig & CAT)')
    expect(line.textContent).not.toContain("didn't accept PTT")
    expect(line.title).toBe(`PTT NOT ACCEPTED — ${REFUSED}`)
  })

  it('with the radio’s answer appended: the same advice on the line, the answer in the hover', () => {
    const WITH_ANSWER = `${REFUSED} Hamlib answered: Feature not available (RPRT -11).`
    mount(snapWith(undefined))
    act(() => setStatus('audio', audioErrorLane(WITH_ANSWER, 'ptt')))
    const line = words()!
    expect(line.textContent).toBe('⚠ PTT NOT ACCEPTED: check PTT method & port (Settings ▸ Radio ▸ Rig & CAT)')
    expect(line.title).toBe(`PTT NOT ACCEPTED — ${WITH_ANSWER}`)
  })

  it('in the +N hover too, the whole sentence', () => {
    mount(snapWith([alarm(7, UNCONFIRMED, AT)]))
    act(() => setStatus('audio', audioErrorLane(REFUSED, 'ptt')))
    expect(document.querySelector<HTMLElement>('.ch-txalarm-queue')!.title).toContain(`PTT NOT ACCEPTED — ${REFUSED}`)
  })

  it('another sentence on the PTT line (a split not ready, a late key) keeps its own words', () => {
    const SPLIT = "Not keyed: Split Operation could not put the radio's TX VFO back on the dial — check the CAT link, or set Split Operation to None."
    mount(snapWith(undefined))
    act(() => setStatus('audio', audioErrorLane(SPLIT, 'ptt')))
    expect(words()!.textContent).toBe(`⚠ PTT NOT ACCEPTED — ${SPLIT}`)
  })
})

// STOP TX STAYS PUT: the header stands above the strip, so the alarm may not be drawn there.
describe('the cockpit header', () => {
  it('draws no alarm, whatever the station sends', () => {
    render(<CockpitHeader snap={snapWith([alarm(7, UNCONFIRMED, AT)])} modeIndicator={<span>USB</span>} bandControl={<span>20m</span>} />)
    expect(banner()).toBeNull()
  })
})

describe('beside Phone’s meters and readout, the cell makes room for an alarm’s words without moving a control', () => {
  const strip = (tier: string, txAlarms?: TxAlarm[]) => {
    document.documentElement.setAttribute('data-viewport', tier)
    const snap = snapWith(txAlarms)
    render(
      <CockpitTxStrip
        radio={snap.radio}
        onStopTx={() => {}}
        extras={<button type="button">VOX</button>}
        readout="14.285"
        meters={<span>PO</span>}
        alarm={<TxAlarmBanner alarms={snap.txAlarms} />}
        alarmUp={(txAlarms?.length ?? 0) > 0}
      />,
    )
    const el = document.querySelector<HTMLElement>('.cockpit-txstrip')!
    const cells = ['ch-txalarm', 'cockpit-txstrip-extras', 'cockpit-txstrip-share', 'cockpit-txstrip-readout', 'cockpit-txstrip-meters']
    return { el, order: [...el.children].map((c) => cells.find((n) => c.classList.contains(n))).filter(Boolean) }
  }
  afterEach(() => document.documentElement.removeAttribute('data-viewport'))

  const share = () => document.querySelector('.cockpit-txstrip-share')!

  it('at every width its words share the line with one box, the readout and the meters, and stand after VOX and Split, which they so cannot move', () => {
    for (const tier of ['sm', 'md', 'lg', 'xl']) {
      const { el, order } = strip(tier, [alarm(1, 'High SWR', AT)])
      expect(order, tier).toEqual(['cockpit-txstrip-extras', 'ch-txalarm', 'cockpit-txstrip-share'])
      expect([...share().children].map((c) => c.textContent), 'the frequency stands beside the meters').toEqual(['14.285', 'PO'])
      expect(el.style.getPropertyValue('--txstrip-alarm-floor'), 'its own floor').toBe('')
      expect(share().classList.contains('cockpit-txstrip-share-alarm')).toBe(true)
      cleanup()
    }
  })

  it('…and keeps its room on a screen that does not say whether an alarm is up', () => {
    document.documentElement.setAttribute('data-viewport', 'md')
    const { radio } = snapWith()
    render(<CockpitTxStrip radio={radio} onStopTx={() => {}} readout="14.285" meters={<span>PO</span>} alarm={<TxAlarmBanner />} />)
    expect(document.querySelector<HTMLElement>('.cockpit-txstrip')!.style.getPropertyValue('--txstrip-alarm-floor')).toBe('')
  })

  it('…and with no alarm it stands in the same place, its room and its floor with that box', () => {
    const { el, order } = strip('md')
    expect(order[1]).toBe('ch-txalarm')
    expect(el.style.getPropertyValue('--txstrip-alarm-grow')).toBe('0')
    expect(el.style.getPropertyValue('--txstrip-alarm-floor')).toBe('0px')
    expect(share().classList.contains('cockpit-txstrip-share-alarm')).toBe(false)
  })

  it('⛔ the sign that the log is not saved never takes the line from a transmitter alarm, however long it stands', () => {
    act(() => setStatus('logSave', { tier: 'critical', message: 'LOG NOT SAVED', brief: 'LOG NOT SAVED: leave Nexus open' }))
    render(<TxAlarmBanner />)
    const line = () => document.querySelector('.ch-txalarm-text')?.textContent
    expect(line(), 'control: alone, it has the line').toBe('⚠ LOG NOT SAVED: leave Nexus open')
    act(() => setStatus('probe-critical', { tier: 'critical', message: 'PTT OFF FAILED — TX STOPPED' }))
    expect(line()).toBe('⚠ PTT OFF FAILED — TX STOPPED')
    expect(document.querySelector('.ch-txalarm-queue')?.textContent).toMatch(/^\+1/)
    act(() => {
      setStatus('probe-critical', null)
      setStatus('logSave', null)
    })
  })

  it('a critical status item counts as an alarm, as the cell shows it', () => {
    const { result } = renderHook(() => useTxAlarmUp([]))
    expect(result.current).toBe(false)
    act(() => setStatus('visscope-test', { tier: 'critical', message: 'PTT refused' }))
    expect(result.current).toBe(true)
    act(() => setStatus('visscope-test', null))
    expect(result.current).toBe(false)
  })
})
