// @vitest-environment jsdom
//
// THE STATION REPORT CARD ON SCREEN. A press, and only a press, asks; the callsign typed is kept nowhere in the page;
// every reply the published schema allows is drawn with its reasons and none as an error or a 0; no figure is judged;
// and nothing on the screen can tune, key, call or lead to a station. The replies are the published examples
// (crates/tempo-app/tests/fixtures/osn/card.json names their source), under a callsign no licence has.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const station = vi.hoisted(() => ({ state: null as unknown, answer: null as unknown, asked: [] as unknown[][], reads: 0, other: [] as string[] }))
vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => { station.other.push(k); return null }) : actual[k]
  auto.getOsnCardState = vi.fn(async () => { station.reads++; return station.state })
  // As the station does: what it answered is what it holds from then on.
  auto.askOsnCard = vi.fn(async (...a: unknown[]) => { station.asked.push(a); return (station.state = await station.answer) })
  return auto
})
const stream = vi.hoisted(() => ({ on: false }))
vi.mock('../../remote-native/stream-input', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), isStreamInput: () => stream.on }))

import type { OsnCardHeld, OsnCardReply, OsnCardState } from '../../features/osnCard'
import { setRemoteStation } from '../../features/durableStore'
import { isTransmitCall } from '../../features/boards/txApi.testkit'
import { installCatalog, setLocale, t } from '../../i18n'
import { DE } from '../../i18n/de'
import { ReportCardView } from './ReportCardView'

vi.setConfig({ testTimeout: 30_000 })

const FILE = JSON.parse(readFileSync(resolve(__dirname, '../../../../crates/tempo-app/tests/fixtures/osn/card.json'), 'utf8')) as Record<'card' | 'band', OsnCardReply>
const ME = 'Q0TEST'
/** An example as the station hands it over: every part of a row there, null where the reply had none. */
const PARTS = ['receivers', 'sending', 'hearing', 'balance', 'direction', 'pattern', 'dayNight', 'worstHours', 'reach', 'middleHalf', 'weekly']
function reply(kind: 'card' | 'band', over: Partial<OsnCardReply> = {}): OsnCardReply {
  const r = structuredClone(FILE[kind])
  return {
    ...r,
    band: r.band ?? null,
    bands: r.bands.map((b) => ({
      ...Object.fromEntries(PARTS.map((p) => [p, null])),
      ...b,
      sending: b.sending && { ...b.sending, receivers: null },
      hearing: b.hearing && { ...b.hearing, receivers: null },
    })) as OsnCardReply['bands'],
    call: ME,
    ...over,
  }
}
const AS_OF = FILE.card.asOf
const READ = AS_OF + 14 * 3600 + 120
const held = (r: OsnCardReply, over: Partial<OsnCardHeld> = {}): OsnCardHeld => ({ asked: r.call, readAt: READ, reply: r, bands: [], ...over })
const st = (over: Partial<OsnCardState> = {}): OsnCardState => ({ asking: false, outcome: 'idle', until: null, why: null, card: null, ...over })
const card = (r = reply('card'), over: Partial<OsnCardHeld> = {}) => st({ outcome: 'card', card: held(r, over) })

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => {}) }
async function show(state: OsnCardState = st()) {
  station.state = state
  const r = render(<ReportCardView mycall={ME} />)
  await settle()
  return r
}
const box = () => screen.getByRole('textbox') as HTMLInputElement
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
async function click(el: HTMLElement, detail = 1) {
  fireEvent.click(el, { detail })
  await settle()
}
const page = () => document.body.textContent ?? ''

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(READ * 1000)
  localStorage.clear()
  sessionStorage.clear()
  Object.assign(station, { state: st(), answer: card(), asked: [], reads: 0, other: [] })
  stream.on = false
})
afterEach(() => {
  cleanup()
  setRemoteStation(false)
  setLocale('en')
  vi.useRealTimers()
})

describe('only a press asks', () => {
  it('an hour of opening and leaving the screen, typing, Enter, held keys and a press under way asks nothing', async () => {
    for (let minute = 0; minute < 60; minute++) {
      const { unmount } = await show(minute % 3 ? card() : st({ asking: minute % 2 === 0 }))
      fireEvent.change(box(), { target: { value: 'Q0TEST/P' } })
      fireEvent.keyDown(box(), { key: 'Enter' })
      fireEvent.keyPress(box(), { key: 'Enter' })
      fireEvent.keyUp(box(), { key: 'Enter' })
      fireEvent.focus(box())
      fireEvent.blur(box())
      await act(async () => { vi.advanceTimersByTime(60_000) })
      unmount()
    }
    expect(station.asked).toEqual([])
    expect(station.reads, 'control: the screen did read what the station holds').toBeGreaterThan(60)
    expect(station.other, 'and no other command ran').toEqual([])
  })

  it('one press is one request, with the callsign in the box', async () => {
    await show()
    await click(button('Show my card'))
    expect(station.asked).toEqual([[ME, null]])
    fireEvent.change(box(), { target: { value: ' q0test/p ' } })
    await click(button('Show card'))
    expect(station.asked).toEqual([[ME, null], ['Q0TEST/P', null]])
  })

  it('a double click, a held key and a second press while one is under way ask once', async () => {
    let answer: (s: OsnCardState) => void = () => {}
    station.answer = new Promise((r) => { answer = r })
    await show()
    const b = button('Show my card')
    // Two in one go, before the page is drawn again with the button off.
    act(() => { b.click(); b.click() })
    fireEvent.click(b, { detail: 2 })
    await settle()
    expect(b.disabled).toBe(true)
    fireEvent.click(b, { detail: 1 })
    expect(fireEvent.keyDown(b, { key: 'Enter', repeat: true }), 'a repeat makes no click').toBe(false)
    expect(fireEvent.keyDown(b, { key: 'Enter' }), 'control: the first key press does').toBe(true)
    expect(station.asked).toHaveLength(1)
    await act(async () => answer(card()))
    await settle()
    // The double click's second half can come after a quick answer.
    await click(button('Show my card'), 2)
    expect(station.asked).toHaveLength(1)
  })

  it('a band asks once, is shown again from memory, and "All bands" asks nothing', async () => {
    await show(card())
    station.answer = card(reply('card'), { bands: [{ readAt: READ, reply: reply('band') }] })
    await click(button('Open 20m'))
    expect(station.asked).toEqual([[ME, '20m']])
    expect(page()).toContain('FT8 · 20m')
    await click(button('All bands (asks nothing)'))
    await click(button('Open 20m'))
    expect(page()).toContain('FT8 · 20m')
    expect(station.asked).toHaveLength(1)
  })

  it('a band is asked for the card on screen, not for the callsign typed in the box since', async () => {
    await show(card())
    fireEvent.change(box(), { target: { value: 'Q1DX' } })
    await click(button('Open 20m'))
    expect(station.asked).toEqual([[ME, '20m']])
    await click(button('Show card'))
    expect(station.asked[1], 'control: the box did hold the other one').toEqual(['Q1DX', null])
  })

  it('a wait the server asked for keeps the button and every Open off until it is over, and nothing is asked then', async () => {
    await show(st({ outcome: 'wait', until: READ + 90, card: held(reply('card')) }))
    expect(button('Show my card').disabled).toBe(true)
    await click(button('Open 20m'))
    expect(station.asked, 'Open sends nothing during the wait').toEqual([])
    expect(page()).toContain('The server asks for a wait. You can press again at 14:03 UTC.')
    await act(async () => { vi.advanceTimersByTime(90_000) })
    expect(button('Show my card').disabled).toBe(false)
    expect(station.asked).toEqual([])
    await click(button('Open 20m'))
    expect(station.asked, 'control: after it, Open asks').toEqual([[ME, '20m']])
  })
})

describe('the callsign looked up', () => {
  it('is in no storage, title or address, and the box opens on the operator’s own', async () => {
    const { unmount } = await show()
    fireEvent.change(box(), { target: { value: 'Q0TEST/QRP' } })
    station.answer = card(reply('card'), { asked: 'Q0TEST/QRP' })
    await click(button('Show card'))
    expect(station.asked).toEqual([['Q0TEST/QRP', null]])
    expect(page()).toContain('The server reads Q0TEST/QRP as Q0TEST.')
    const kept = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.title, location.href, history.state])
    expect(kept()).not.toContain('QRP')
    localStorage.setItem('control', 'Q0TEST/QRP')
    expect(kept(), 'control: the look would see it').toContain('QRP')
    unmount()
    await show()
    expect(box().value).toBe(ME)
  })

  it('goes back to the operator’s own without a request', async () => {
    await show()
    expect(screen.queryByRole('button', { name: 'Back to my callsign (sends nothing)' })).toBeNull()
    fireEvent.change(box(), { target: { value: 'Q0TEST/P' } })
    await click(button('Back to my callsign (sends nothing)'))
    expect(box().value).toBe(ME)
    expect(station.asked).toEqual([])
  })
})

describe('a station driven from elsewhere', () => {
  it('a driving computer reads nothing, asks nothing and says where the card is', async () => {
    setRemoteStation(true)
    await show()
    expect(page()).toContain("The report card is asked for on the station's own screen.")
    expect(button('Show my card').disabled).toBe(true)
    fireEvent.click(button('Show my card'), { detail: 1 })
    expect([station.asked, station.reads]).toEqual([[], 0])
  })

  it('a press that comes through a stream of the screen asks nothing', async () => {
    await show()
    stream.on = true
    await click(button('Show my card'))
    expect(station.asked).toEqual([])
    expect(page()).toContain("The report card is asked for on the station's own screen.")
    stream.on = false
    await click(button('Show my card'))
    expect(station.asked, 'control: the same press at the station').toHaveLength(1)
  })
})

describe('what a press sends stands beside the button', () => {
  it('in every state', async () => {
    for (const s of [st(), st({ asking: true }), card(), st({ outcome: 'contest' }), st({ outcome: 'noAnswer' })]) {
      const { unmount } = await show(s)
      const beside = document.querySelector('.rc-ask')!
      expect(within(beside as HTMLElement).getByRole('button', { name: 'Show my card' })).toBeTruthy()
      for (const key of ['osn.card.only', 'osn.card.only.rest', 'osn.card.sends.where', 'osn.card.sends.kept', 'osn.card.sends.saved'] as const)
        expect(beside.textContent).toContain(t(key))
      unmount()
    }
  })
})

describe('the states', () => {
  it.each<[OsnCardState, string]>([
    [st(), 'No card asked for yet.'],
    [st({ asking: true }), 'Asking the Open Spotting Network…'],
    [st({ outcome: 'contest' }), 'Not asked during a contest, Field Day or an Unassisted entry. Nothing was sent. Press again when it is over.'],
    [st({ outcome: 'notCallsign' }), 'That is not a callsign Nexus can ask about. Nothing was sent.'],
    [st({ outcome: 'noAnswer' }), 'No answer from the Open Spotting Network. Nothing is asked again until you press.'],
    [st({ outcome: 'refused', why: 'call: too long' }), 'The server did not take this request: call: too long'],
    [st({ outcome: 'noCards', why: 'no report cards yet' }), 'The server has no report cards to give right now: no report cards yet. Nothing is asked again until you press.'],
    [st({ outcome: 'unreadable' }), 'The answer was not in a form this version of Nexus reads. Nothing is shown.'],
  ])('%#: %s', async (state, words) => {
    await show(state)
    expect(screen.getByRole('status').textContent).toBe(words)
    expect(document.querySelector('.rc-foot')).toBeNull()
  })

  it('a slow answer says so after five seconds', async () => {
    await show(st({ asking: true }))
    expect(page()).not.toContain('Still waiting.')
    await act(async () => { vi.advanceTimersByTime(5000) })
    expect(page()).toContain('Still waiting. Nexus stops waiting after 20 seconds.')
  })

  it.each([
    ['provisional', 'Provisional. Early figures from the receivers heard so far today. The next daily run replaces them with full figures.'],
    ['thin', 'Q0TEST was heard, but not enough for any figure yet. A figure needs 50 pair-hours on a band.'],
    ['none', 'The last daily run did not see Q0TEST in its 7 days of spots, so there is no card.'],
    ['withheld', "This card is withheld at the station's request. The station still counts in its area's figures."],
  ] as const)('%s, in the network’s own words, with its limits and its credit', async (status, words) => {
    const r = reply('card', { status, stale: true, bands: status === 'provisional' ? reply('card').bands : [] })
    await show(card(r))
    expect(screen.getByRole('status').textContent).toBe(
      `These figures come from a daily run more than 36 hours old. They are kept, but out of date.${words}`)
    const foot = document.querySelector('.rc-foot')!
    expect([...foot.querySelectorAll('li')].map((l) => l.textContent)).toEqual(FILE.card.limits)
    expect(foot.querySelector('.rc-credit')!.textContent).toBe(FILE.card.attribution)
  })

  it('a daily card names its days; one made between runs names its hour, and claims no days', async () => {
    const a = await show(card())
    expect(document.querySelector('.rc-meta')!.textContent).toBe('Q0TEST7 full UTC days to 4 Dec 2026, 24:00 UTCread 14:02 UTC')
    a.unmount()
    const early = 'Provisional, from reports up to 13:45 UTC'
    const at = AS_OF + 13 * 3600 + 45 * 60
    const counted = reply('card').bands.map((b) => ({ ...b, sending: null, hearing: null, receivers: 14 }))
    for (const r of [reply('card', { status: 'provisional', asOf: at }), reply('card', { status: 'thin', asOf: at, bands: counted }), reply('card', { status: 'thin', asOf: at, bands: [] })]) {
      const v = await show(card(r))
      expect(document.querySelector('.rc-meta')!.textContent).toContain(early)
      expect(document.querySelector('.rc-meta')!.textContent).not.toContain('full UTC days')
      v.unmount()
    }
    await show(card(reply('card', { status: 'thin', bands: [] })))
    expect(document.querySelector('.rc-meta')!.textContent).toContain('7 full UTC days to 4 Dec 2026')
  })
})

describe('the figures', () => {
  const rows = () => [...document.querySelectorAll('.rc-table tbody tr')].map((r) => [...r.children].map((c) => c.textContent))

  it('each with its ± and pair-hours, a null one with its reason, and never a 0 or a dash', async () => {
    await show(card())
    expect(rows()).toEqual([
      ['40m', '+2.1 dB ±2.5 · 120', 'Not shown: not enough data', 'Not shown.', 'Not shown.', 'Open'],
      ['20m', '+2.1 dB ±2.5 · 120', '−0.4 dB ±2.5 · 120', '+2.1 dB ±2.5 · 120', '−0.4 dB ±2.5 · 120', 'Open'],
    ])
  })

  it('a provisional figure prints no ±, and its receivers', async () => {
    const r = reply('card', { status: 'provisional' })
    r.bands[0].sending = { db: 3, pm: null, pairHours: 60, receivers: 14 }
    r.bands[0].why = { hearing: null }
    await show(card(r))
    expect(rows()[0].slice(1, 3)).toEqual(['+3.0 dB · 60 · 14 receivers', 'Not shown.'])
  })

  async function band(change: (r: OsnCardReply['bands'][number]) => void = () => {}) {
    const r = reply('band')
    r.bands = r.bands.slice(0, 1)
    change(r.bands[0])
    const v = await show(card(reply('card'), { bands: [{ readAt: READ, reply: r }] }))
    await click(button('Open 20m'))
    const part = (p: string) => document.querySelector(`dd[data-part="${p}"]`)!.textContent
    return { part, close: v.unmount }
  }

  it('a band, every part', async () => {
    const { part } = await band()
    expect(part('sending')).toBe('+2.1 dB ±2.5 · 120')
    expect(part('balance')).toBe('+2.5 dB ±3.4 ')
    expect(part('direction')).toBe('N +3.0NE −3.2E 0.0SE +0.5S n/sSW n/sW n/sNW n/sdB against its own sending. n/s: not shown, under 20 pair-hours that way.')
    expect(part('pattern')).toBe('Best N, worst NE, 6.2 dB apart')
    expect(part('dayNight')).toBe('−3.1 dB hearing by day less hearing by night')
    expect(part('worstHours')).toBe('14:00 UTC, 7.4 dB under its best hour')
    expect(part('reach')).toBe("41, of them 12 at 3,000 km or more (the area's middle station: 30 and 9)")
    expect(part('middleHalf')).toBe('sending −1.8 to +1.9 dB · hearing −1.2 to +1.4 dB')
    expect(part('weekly')).toBe('27 Nov: +1.9 / −0.24 Dec: +2.1 / −0.4sending / hearing. Sending strength: No change of 3 dB or more. Hearing strength: No change of 3 dB or more.')
  })

  it('a band with every part null: each says so, with the reason sent', async () => {
    const { part } = await band((r) => {
      for (const p of PARTS) (r as unknown as Record<string, unknown>)[p] = null
      r.why = Object.fromEntries(PARTS.slice(1).map((p) => [p, `why ${p}`]))
    })
    for (const p of PARTS.slice(1)) expect(part(p)).toBe(`Not shown: why ${p}`)
  })

  it('balance says which way only where it is not nearer 0 than its ±', async () => {
    const said: string[] = []
    for (const [db, pm] of [[4, 3], [-4, 3], [3, 3], [2.9, 3], [-2.9, 3], [0, 0]]) {
      const b = await band((r) => { r.balance = { db, pm } })
      said.push(b.part('balance')!)
      b.close()
    }
    const heard = 'heard better than it hears, against the middle station of its area'
    const hears = 'hears better than it is heard, against the middle station of its area'
    expect(said).toEqual([`+4.0 dB ±3.0 ${heard}`, `−4.0 dB ±3.0 ${hears}`, `+3.0 dB ±3.0 ${heard}`, '+2.9 dB ±3.0 ', '−2.9 dB ±3.0 ', '0.0 dB ±0.0 '])
  })

  it('a change, or none, is said only of a side whose last two weeks both have a figure', async () => {
    const week = (to: number, sending: number | null, hearing: number | null) => ({ to: AS_OF - to * 604_800, sending, hearing })
    const say = async (weeks: ReturnType<typeof week>[], changed: { sending: boolean; hearing: boolean }) => {
      const b = await band((r) => { r.weekly = { weeks, changed } })
      const text = b.part('weekly')!
      b.close()
      return text.slice(text.indexOf('hearing.') + 8).trim()
    }
    expect(await say([week(1, 1, 1), week(0, 5, 1)], { sending: true, hearing: false })).toBe(
      'Sending strength: Changed by 3 dB or more since the week before. Hearing strength: No change of 3 dB or more.')
    expect(await say([week(1, 1, null), week(0, 1, 2)], { sending: false, hearing: false })).toBe('Sending strength: No change of 3 dB or more.')
    expect(await say([week(2, 1, 1), week(1, null, null), week(0, 1, 1)], { sending: false, hearing: false })).toBe('')
    expect(await say([week(0, 1, 1)], { sending: false, hearing: false })).toBe('')
    expect(await say([], { sending: false, hearing: false })).toBe('')
  })

  it('a good figure and a bad one are drawn alike', async () => {
    const drawn = async (db: number) => {
      const r = reply('card')
      for (const b of r.bands) { if (b.sending) b.sending.db = db; if (b.hearing) b.hearing.db = db }
      const v = await show(card(r))
      const html = document.querySelector('.rc-table')!.innerHTML.replace(/(c?x[12]?)="[^"]*"/g, '$1').replace(/[+−]\d+\.\d/g, 'n')
      v.unmount()
      return html
    }
    expect(await drawn(9)).toBe(await drawn(-9))
  })
})

describe('a reply is text', () => {
  it('markup, a link and a long run in the server’s words stay text', async () => {
    const bad = '<img src=x onerror=alert(1)><a href="https://example.com">x</a>' + 'x'.repeat(500)
    const r = reply('card', { limits: [bad], attribution: bad })
    r.bands[0].why = { hearing: bad }
    await show(card(r))
    expect(document.querySelector('.report-card')!.querySelectorAll('img:not(svg *), a, script')).toHaveLength(0)
    expect(page().split(bad)).toHaveLength(4)
  })
})

describe('no way from here to a station', () => {
  it('the only controls are the box, the press, the way back and the bands, on the card and on an opened band; the figures answer to nothing', async () => {
    await show(card(reply('card'), { bands: [{ readAt: READ, reply: reply('band') }] }))
    fireEvent.change(box(), { target: { value: 'Q0TEST/P' } })
    const names = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
    const sweep = async () => {
      expect(document.querySelectorAll('.report-card :is(a, select, [draggable], [role="link"], [data-call])')).toHaveLength(0)
      const all = [...document.querySelectorAll('.report-card *')].filter((el) => !el.closest('button, input'))
      expect(all.length, 'control: there is something to press').toBeGreaterThan(30)
      for (const el of all) {
        fireEvent.click(el, { detail: 1 })
        fireEvent.doubleClick(el)
        fireEvent.contextMenu(el)
      }
      await settle()
      expect([station.asked, station.other]).toEqual([[], []])
    }
    expect(names()).toEqual(['Show card', 'Back to my callsign (sends nothing)', 'Open 40m', 'Open 20m'])
    await sweep()
    await click(button('Open 20m'))
    expect(names()).toEqual(['Show card', 'Back to my callsign (sends nothing)', 'All bands (asks nothing)'])
    await sweep()
    expect(isTransmitCall('askOsnCard'), 'the press is no transmit command').toBe(false)
    expect(isTransmitCall('callStation'), 'control').toBe(true)
  })
})

describe('in another language', () => {
  it('German draws whole, with its own date', async () => {
    installCatalog('de', DE)
    setLocale('de')
    await show(card())
    expect(page()).toContain('7 volle UTC-Tage bis 4. Dez. 2026, 24:00 UTC')
    expect(page()).not.toContain('osn.card.')
  })
})
