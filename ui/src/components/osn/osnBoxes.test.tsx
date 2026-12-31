// @vitest-environment jsdom
//
// THE THREE BAND-FIGURE BOXES, drawn through the one renderer every box has (PaneBody): each state is its one line
// and no figures; the figures carry the server's own credit, byte for byte; every null the published shapes allow
// draws as no figure and never as 0 or "closed"; the marks come from the log on this computer and nothing of the
// log goes out; and no control in a box can tune, key, queue a call or work a station.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resolve } from 'node:path'
import type { LoggedQso } from '../../types'
import type { LogQuestion } from '../../features/logAnswers'

const log = vi.hoisted(() => ({ rows: [] as unknown[], asked: [] as unknown[] }))
vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  auto.getDxccEntities = vi.fn(async () => [
    { code: 1, name: 'Canada', deleted: false },
    { code: 122, name: 'Jersey', deleted: false },
    { code: 222, name: 'Faroe Islands', deleted: false },
  ])
  auto.askLog = vi.fn(async (q: LogQuestion) => {
    log.asked.push(q)
    return (await import('../../features/logAnswers.testkit')).answerAs(q, log.rows as LoggedQso[])
  })
  return auto
})

import { PaneBody } from '../connect/PaneFrame'
import type { PaneContext } from '../connect/paneContext'
import type { PaneId } from '../../features/connectConfig'
import { noteOsnSettings, OSN_BANDS_NOW, OSN_DXCC, OSN_REACH, OSN_POPUPS_KEY, osnPopupsOn, setOsnFiguresSource, useOsnFiguresInUse, type OsnAnswer, type OsnFiguresSource } from '../../features/osnFigures'
import { refreshFeed, refreshKeyedFeed } from '../../features/connectFeeds'
import { setRemoteStation } from '../../features/durableStore'
import type { Settings } from '../../types'
import { installCatalog, setLocale } from '../../i18n'
import { EN } from '../../i18n/en'
import { DE } from '../../i18n/de'
import { ES } from '../../i18n/es'
import { FR } from '../../i18n/fr'
import { IT } from '../../i18n/it'
import { JA } from '../../i18n/ja'
import { RU } from '../../i18n/ru'
import { ZH } from '../../i18n/zh'
import { ZH_HANT } from '../../i18n/zh-hant'
import { isTransmitCall } from '../../features/boards/txApi.testkit'
import { reachableFrom } from '../../features/widgets/importGraph.testkit'
import { AS_OF, bandsReply, CREDIT, current, dxccReply, osnStation, reachReply, stateOf, WATCH } from './osnFixtures.testkit'

vi.setConfig({ testTimeout: 15_000 })

const BOXES = ['osnBands', 'osnDxcc', 'osnReach'] as const satisfies readonly PaneId[]
type Box = (typeof BOXES)[number]
const ROUTE: Record<Box, 'bands' | 'dxcc' | 'reach'> = { osnBands: 'bands', osnDxcc: 'dxcc', osnReach: 'reach' }
const FRAME = '.osn-box, table, li, .pane-credit'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AS_OF * 1000 + 60_000)
  localStorage.clear()
  log.rows = []
  log.asked = []
})
afterEach(() => {
  cleanup()
  setLocale('en')
  vi.useRealTimers()
})

const ctx = (over: Partial<PaneContext> = {}): PaneContext =>
  ({ myGrid: 'EN52', units: 'metric', focusBand: null, rigBand: '20m', toggleFocusBand: () => {}, ...over }) as unknown as PaneContext

async function draw(pane: Box, source: OsnFiguresSource, over: Partial<PaneContext> = {}) {
  setOsnFiguresSource(source)
  const r = render(<PaneBody pane={pane} ctx={ctx(over)} />)
  for (let i = 0; i < 4; i++) await act(async () => {})
  return r
}
const answering = (pane: Box, a: OsnAnswer<unknown>) => osnStation({ [ROUTE[pane]]: async () => a } as Partial<OsnFiguresSource>)
const line = (c: HTMLElement) => c.querySelector('.pane-basic')?.textContent ?? null
const row = (c: HTMLElement, name: string | RegExp) => [...c.querySelectorAll<HTMLElement>('li, tbody tr')].find((e) => (typeof name === 'string' ? e.textContent!.includes(name) : name.test(e.textContent!)))!

describe('a box with no figures is its one line', () => {
  const bare = (gate: OsnAnswer<unknown>['gate'], phase: OsnAnswer<unknown>['phase'] = 'none', why: string | null = null) => ({ gate, phase, reply: null, why })
  const STATES: [string, OsnAnswer<unknown>, string][] = [
    ['not taking part', bare('off'), 'Uses the Open Spotting Network, which is off on this station.'],
    ['the new text not accepted', bare('notInUse'), 'Band figures are not in use. See Settings ▸ Spots and alerts ▸ Open Spotting Network.'],
    ['paused in a contest', bare('paused'), 'Paused during a contest. Nothing is asked.'],
    ['the first ask on its way', bare('on', 'asking'), 'Asking the Open Spotting Network…'],
    ['nothing held', bare('on'), 'No current figures.'],
    ['the server says why', bare('on', 'none', 'the hour is still being written'), 'No figures: the hour is still being written'],
  ]
  for (const pane of BOXES) {
    it.each(STATES)(`${pane}: %s`, async (_, answer, words) => {
      const { container } = await draw(pane, answering(pane, answer))
      expect(line(container)).toBe(words)
      expect(container.querySelector(FRAME)).toBeNull()
      expect(container.querySelector('button, input, a'), 'no state asks the operator to turn anything on').toBeNull()
    })

    it(`${pane}: a held reply is not drawn while the station says off, not in use or paused`, async () => {
      for (const gate of ['off', 'notInUse', 'paused'] as const) {
        const { container, unmount } = await draw(pane, answering(pane, { ...current({ osnBands: bandsReply(), osnDxcc: dxccReply(), osnReach: reachReply() }[pane]), gate }))
        expect(container.querySelector(FRAME), gate).toBeNull()
        unmount()
      }
    })

    it(`${pane}: before the station has answered it says what it is for, not that it is asking`, async () => {
      const never = { [ROUTE[pane]]: () => new Promise<never>(() => {}) } as Partial<OsnFiguresSource>
      const { container } = await draw(pane, osnStation(never))
      expect(line(container)).toBe({ osnBands: EN['osn.bands.basic'], osnDxcc: EN['osn.dxcc.basic'], osnReach: EN['osn.reach.basic'] }[pane])
    })

    it(`${pane}: a reply of another version, or with no credit of its own, is no figures`, async () => {
      const good = { osnBands: bandsReply(), osnDxcc: dxccReply(), osnReach: reachReply() }[pane]
      for (const bad of [{ ...good, v: 2 }, { ...good, attribution: '' }, { ...good, regions: undefined, entities: undefined, fields: undefined }]) {
        const { container, unmount } = await draw(pane, answering(pane, current(bad)))
        expect(line(container)).toBe('No current figures.')
        unmount()
      }
    })
  }

  it('out of the box, with no station commands joined, every box says the network is off', async () => {
    setOsnFiguresSource()
    const { container } = render(<>{BOXES.map((p) => <PaneBody key={p} pane={p} ctx={ctx()} />)}</>)
    await act(async () => {})
    expect([...container.querySelectorAll('.pane-basic')].map((e) => e.textContent)).toEqual(Array(3).fill(EN['osn.fig.off']))
  })
})

describe('the saved settings lower the gate at once', () => {
  const IN_USE = { takePart: true, showScores: false, consented: true, figures: true }
  const saved = (osn: object = IN_USE, more: Partial<Settings> = {}) => ({ osn, fdActive: false, unassistedMode: false, ...more }) as unknown as Settings
  const CHANGES: [string, Settings, boolean, string][] = [
    ['stopped', saved({ ...IN_USE, figures: false }), false, EN['osn.fig.notInUse']],
    ['both switches off', saved({ ...IN_USE, takePart: false }), false, EN['osn.fig.off']],
    ['both off with the consent gone', saved({ ...IN_USE, consented: false }), false, EN['osn.fig.off']],
    ['a contest turned on', saved(IN_USE, { fdActive: true }), false, EN['osn.fig.paused']],
    ['an Unassisted entry', saved(IN_USE, { unassistedMode: true }), false, EN['osn.fig.paused']],
    ['a contest session begun', saved(), true, EN['osn.fig.paused']],
  ]
  function InUse() {
    return <i data-testid="inuse">{String(useOsnFiguresInUse())}</i>
  }
  for (const pane of BOXES)
    it.each(CHANGES)(`${pane}: %s, and the figures go before the station answers, and are read no more`, async (_, settings, session, words) => {
      const station = osnStation()
      await act(async () => noteOsnSettings(saved(), false))
      const { container } = await draw(pane, station)
      expect(container.querySelector('.pane-credit'), 'CONTROL: in use, the figures').not.toBeNull()
      // The station still answers with figures: from the change on, the box asks it nothing.
      const reads = () => station.asked.filter(([k]) => k === ROUTE[pane]).length
      const before = reads()
      await act(async () => noteOsnSettings(settings, session))
      expect(line(container)).toBe(words)
      expect(container.querySelector(FRAME)).toBeNull()
      await act(async () => void (await Promise.all([refreshFeed(OSN_BANDS_NOW), refreshFeed(OSN_DXCC), refreshKeyedFeed(OSN_REACH, '20m')])))
      expect(reads(), 'no read while held back').toBe(before)
    })

  it('the board tabs go at once with the figures, but not for a contest, and the settings never raise what the station says', async () => {
    setOsnFiguresSource(osnStation())
    await act(async () => noteOsnSettings(saved(), false))
    render(<InUse />)
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(screen.getByTestId('inuse').textContent, 'CONTROL').toBe('true')
    await act(async () => noteOsnSettings(saved(IN_USE, { fdActive: true }), false))
    expect(screen.getByTestId('inuse').textContent, 'a contest takes no tab away').toBe('true')
    await act(async () => noteOsnSettings(saved({ ...IN_USE, figures: false }), false))
    expect(screen.getByTestId('inuse').textContent).toBe('false')
    cleanup()
    // A computer driving a station: the settings it shows are the station's, in use; its own answer is off.
    setOsnFiguresSource(osnStation({ state: async () => stateOf({ gate: 'off' }), bands: async () => ({ gate: 'off', phase: 'none', reply: null, why: null }) }))
    await act(async () => noteOsnSettings(saved(), false))
    render(<InUse />)
    const { container } = await draw('osnBands', osnStation({ state: async () => stateOf({ gate: 'off' }), bands: async () => ({ gate: 'off', phase: 'none', reply: null, why: null }) }))
    expect(screen.getByTestId('inuse').textContent).toBe('false')
    expect(line(container)).toBe(EN['osn.fig.off'])
    await act(async () => noteOsnSettings(saved(IN_USE, { fdActive: true }), false))
    expect(screen.getByTestId('inuse').textContent, 'nor in a contest there').toBe('false')
    expect(line(container), 'and its box says what the station says').toBe(EN['osn.fig.off'])
  })

  // A computer driving a station runs the five reads itself, where nothing is ever asked: its own answer is always
  // "off". So there the line comes from the station's saved settings, which this computer shows, and never says the
  // network is off where the station takes part.
  it.each(BOXES)("%s on a computer driving a station says what the station's settings say", async (pane) => {
    const off = osnStation({
      state: async () => stateOf({ gate: 'off' }),
      bands: async () => ({ gate: 'off', phase: 'none', reply: null, why: null }),
      dxcc: async () => ({ gate: 'off', phase: 'none', reply: null, why: null }),
      reach: async () => ({ gate: 'off', phase: 'none', reply: null, why: null }),
    })
    try {
      setRemoteStation(true)
      await act(async () => noteOsnSettings(saved(), false))
      const { container } = await draw(pane, off)
      expect(line(container), 'the station uses them').toBe(EN['osn.fig.driving'])
      expect(container.querySelector(FRAME), 'and no figures here').toBeNull()
      await act(async () => noteOsnSettings(saved({ ...IN_USE, figures: false }), false))
      expect(line(container), 'the station does not use them').toBe(EN['osn.fig.notInUse'])
      await act(async () => noteOsnSettings(saved(IN_USE, { fdActive: true }), false))
      expect(line(container), 'the station is in a contest').toBe(EN['osn.fig.paused'])
      await act(async () => noteOsnSettings(saved({ ...IN_USE, takePart: false }), false))
      expect(line(container), 'CONTROL: the station takes no part').toBe(EN['osn.fig.off'])
      cleanup()
      setRemoteStation(false)
      await act(async () => noteOsnSettings(saved(), false))
      const at = await draw(pane, off)
      expect(line(at.container), 'CONTROL: at the station, its own "off" is the truth').toBe(EN['osn.fig.off'])
    } finally {
      setRemoteStation(false)
    }
  })

  it('turned on again, the station is asked again at once, not at the next poll', async () => {
    const station = osnStation()
    await act(async () => noteOsnSettings(saved({ ...IN_USE, figures: false }), false))
    const { container } = await draw('osnBands', station)
    expect(line(container)).toBe(EN['osn.fig.notInUse'])
    const states = () => station.asked.filter(([k]) => k === 'state').length
    const before = states()
    await act(async () => noteOsnSettings(saved(), false))
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(container.querySelector('.pane-credit')!.textContent).toBe(CREDIT)
    expect(states()).toBeGreaterThan(before)
  })
})

describe('old figures are never shown as current', () => {
  const LIMIT = { osnBands: 45, osnDxcc: 75, osnReach: 45 } as const
  for (const pane of BOXES)
    it(`${pane}: past the next build they carry their age, and at ${LIMIT[pane]} minutes they are gone, whatever the station says`, async () => {
      const reply = { osnBands: bandsReply(), osnDxcc: dxccReply(), osnReach: reachReply() }[pane]
      const at = async (min: number) => {
        vi.setSystemTime((reply.asOf + min * 60) * 1000)
        const { container, unmount } = await draw(pane, answering(pane, current(reply)))
        const out = { meta: container.querySelector('.osn-meta')?.textContent ?? '', line: line(container), html: container.innerHTML }
        unmount()
        return out
      }
      const fresh = await at(5)
      expect(fresh.meta).toMatch(/as of 20:[03]0Z/)
      expect(fresh.meta).not.toContain('min old')
      const last = LIMIT[pane] - 1
      // Past nextAsOf for the hourly route is past 60 minutes; for the others past 15.
      expect((await at(last)).meta).toContain(`, ${last} min old`)
      expect((await at(LIMIT[pane])).line).toBe('No current figures.')
    })
})

describe('the credit line is the server’s own', () => {
  const CATALOGS = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT] as unknown as Record<string, unknown>[]
  for (const pane of BOXES)
    it(`${pane}: it is the reply's attribution, whole, once, and no catalogue's string`, async () => {
      const { container } = await draw(pane, osnStation())
      const credits = [...container.querySelectorAll('.pane-credit')]
      expect(credits.map((c) => c.textContent)).toEqual([CREDIT])
      for (const c of CATALOGS) expect(Object.values(c)).not.toContain(CREDIT)
      // Another line sent is another line drawn.
      cleanup()
      const other = { osnBands: bandsReply({ attribution: 'Line B' }), osnDxcc: dxccReply({ attribution: 'Line B' }), osnReach: reachReply({ attribution: 'Line B' }) }[pane]
      const again = await draw(pane, answering(pane, current(other)))
      expect(again.container.querySelector('.pane-credit')!.textContent).toBe('Line B')
    })
})

describe('Next hour by area', () => {
  const cells = (tr: HTMLElement) => [...tr.querySelectorAll('td')].map((td) => td.textContent)

  it('with no band focused: areas down, bands across, the outbound chance in each cell, watched areas first', async () => {
    const { container } = await draw('osnBands', osnStation())
    expect([...container.querySelectorAll('thead .osn-band')].map((b) => b.getAttribute('aria-label'))).toEqual(['80m', '40m', '20m', '15m'])
    expect([...container.querySelectorAll('.osn-field')].map((f) => f.textContent)).toEqual(['JO', 'CM', 'DM'])
    expect(cells(row(container, 'JO'))).toEqual(['31', '74', '8', ''])
    expect([...container.querySelectorAll('.osn-region')].map((w) => [w.textContent, w.getAttribute('title')])).toEqual(
      ['Germany, Netherlands, Poland', 'US: CA', 'US: CA AZ CO'].map((w) => [w, w]),
    )
    // Rounded ends: 1 is never "100", 0 is never "0".
    expect(cells(row(container, 'CM'))).toEqual(['', '12', '99+', '83'])
    // No measure is a dash, an open band with no chance has none, a zero chance is under 1.
    expect(cells(row(container, 'DM'))).toEqual(['', '–', '', '<1'])
    expect(within(row(container, 'DM')).getByRole('img', { name: /no measure/ })).toBeTruthy()
    expect(within(row(container, 'JO')).getByRole('img', { name: /Open now \(FT8, last hour\)\nChance open next hour: 74%\n3 of the last 4 days/ }).hasAttribute('data-open')).toBe(true)
    expect(within(row(container, 'DM')).getByRole('img', { name: /under 1%/ }).getAttribute('aria-label'), 'no day of history, no "usual"').not.toContain('days')
  })

  it('with a band focused: a row per area both ways, with bearing and distance, and only the areas that list it', async () => {
    const { container } = await draw('osnBands', osnStation(), { focusBand: '40m' })
    const jo = row(container, 'JO')
    expect(cells(jo)).toEqual(['●74%3 of the last 4 days', '●81%3 of the last 4 days'])
    expect(jo.querySelector('.osn-path')!.textContent).toMatch(/^\d+° [\d,. ]+ ?km$/)
    expect(cells(row(container, 'DM'))).toEqual(['no measure3 of the last 4 days', ''])
    expect(cells(row(container, 'CM'))).toEqual(['○12%1 of the last 4 days', ''])
    cleanup()
    const on80 = await draw('osnBands', osnStation(), { focusBand: '80m' })
    expect([...on80.container.querySelectorAll('.osn-field')].map((f) => f.textContent)).toEqual(['JO'])
  })

  it('with a band focused that no area lists: no figures, never an empty table, and the focus can be dropped', async () => {
    const toggleFocusBand = vi.fn()
    const { container } = await draw('osnBands', osnStation(), { focusBand: '6m', toggleFocusBand })
    expect(container.textContent).toContain('No current figures.')
    expect(container.querySelector('tbody')).toBeNull()
    expect(container.textContent).not.toMatch(/Not heard|Open now/)
    expect(container.querySelector('.pane-credit')!.textContent, 'control: the reply is drawn').toBe(CREDIT)
    fireEvent.click(screen.getByRole('button', { name: '6m' }))
    expect(toggleFocusBand.mock.calls).toEqual([['6m']])
  })

  it('says the best and the highest band for the area picked, and nothing where the server has none', async () => {
    const { container } = await draw('osnBands', osnStation())
    expect(container.querySelector('.osn-best')!.textContent).toBe('Best band to Germany, Netherlands, Poland (JO) next hour: 40mHighest band heard: 40m')
    fireEvent.click(screen.getByRole('button', { name: 'US: CA (CM)' }))
    expect(container.querySelector('.osn-best')!.textContent).toBe('Best band to US: CA (CM) next hour: 20mHighest band heard: 15m')
    fireEvent.click(screen.getByRole('button', { name: 'US: CA AZ CO (DM)' }))
    expect(container.querySelector('.osn-best')).toBeNull()
  })

  it('keeps the limits and the short history on screen', async () => {
    const { container } = await draw('osnBands', osnStation())
    expect(container.textContent).toContain(EN['osn.fig.limits'])
    expect(container.textContent).toContain('Only 4 days of history so far')
    expect(container.textContent).toContain('Open Spotting Network · FT8 reports')
  })

  it('a star adds and takes away a watched area, and the stock list comes back with Reset', async () => {
    const station = osnStation()
    await draw('osnBands', station)
    fireEvent.click(screen.getByRole('button', { name: 'Watch US: CA (CM) for notices' }))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Watch Germany, Netherlands, Poland (JO) for notices' }))
    await act(async () => {})
    expect(station.asked.filter(([k]) => k === 'setWatch')).toEqual([['setWatch', [...WATCH, 'CM']], ['setWatch', WATCH.slice(1)]])
    expect(screen.queryByRole('button', { name: 'Reset' }), 'nothing to reset').toBeNull()
    cleanup()
    const changed = osnStation({ state: async () => stateOf({ watch: ['CM'], watchIsDefault: false }) })
    await draw('osnBands', changed)
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(changed.asked.filter(([k]) => k === 'setWatch')).toEqual([['setWatch', null]])
  })

  it('lists the notices newest first, says so when there are none, and turns only the pop-ups off', async () => {
    const { container } = await draw('osnBands', osnStation())
    expect([...container.querySelectorAll('.osn-notices li')].map((l) => l.textContent)).toEqual([
      '20:30Z 15m: likely to close within the hour to Germany, Netherlands, Poland (JO); Tanzania, Kenya, Congo - Kinshasa (KI). FT8 reports.',
      '19:30Z 40m to Germany, Netherlands, Poland (JO): likely to open within the hour (chance 74%; closed now). FT8 reports.',
    ])
    expect(osnPopupsOn()).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pop-up notices' }))
    expect(osnPopupsOn()).toBe(false)
    expect(localStorage.getItem(OSN_POPUPS_KEY)).toBe('off')
    expect(container.querySelectorAll('.osn-notices li')).toHaveLength(2)
    cleanup()
    const none = await draw('osnBands', osnStation({ notices: async () => [] }))
    expect(none.container.textContent).toContain(EN['osn.notice.empty'])
    cleanup()
    const off = await draw('osnBands', osnStation({ state: async () => stateOf({ notices: false }) }))
    expect(off.container.querySelector('.osn-notices'), 'notices turned off in Settings').toBeNull()
  })
})

describe('Who may hear me', () => {
  it('names the band and the hour, likeliest first, and draws every null as no figure', async () => {
    const { container } = await draw('osnReach', osnStation())
    expect(container.querySelector('.osn-head')!.textContent).toBe('Who may hear me on 20m (FT8, next hour)')
    const rows = [...container.querySelectorAll('.osn-reach li')].map((l) => `${l.querySelector('.osn-name')!.textContent} | ${l.children[2].textContent!.trim()}`)
    expect(rows).toEqual([
      'US: TX GA TN (EM) | 99%+',
      'Germany, Netherlands, Poland (JO) | 54% (373 receivers reporting)',
      'Hawaii (BK) | 7% few receivers',
      'Japan: JA1 JA3 JA2, South Korea, China: BY4 BY5 (PM) | under 1%',
      'US: CA (CM) | no measure',
    ])
    for (const k of ['osn.reach.typical', 'osn.reach.footnote', 'osn.fig.limits'] as const) expect(container.textContent).toContain(EN[k])
  })

  it('a reply with no area is "no figures", never closed', async () => {
    const { container } = await draw('osnReach', osnStation({ reach: async () => current(reachReply({ fields: [] })) }))
    expect(line(container)).toBe('No current figures.')
  })

  it('asks for the focused band, else the radio’s, and asks nothing for a band the network does not have', async () => {
    const asked = async (over: Partial<PaneContext>) => {
      const s = osnStation()
      const { container, unmount } = await draw('osnReach', s, over)
      // Each box also reads whether the figures are in use there, which asks the network nothing.
      const out = { asked: s.asked.filter(([k]) => k !== 'state'), line: line(container) }
      unmount()
      return out
    }
    expect((await asked({})).asked).toEqual([['reach', '20m']])
    expect((await asked({ focusBand: '15m' })).asked).toEqual([['reach', '15m']])
    expect(await asked({ focusBand: '2m' })).toEqual({ asked: [], line: 'No current figures.' })
    expect(await asked({ rigBand: null })).toEqual({ asked: [], line: EN['osn.reach.basic'] })
  })
})

describe('Entities heard here', () => {
  const qso = (entity: string, band: string, freqMhz = 0) => ({ call: 'Q0AAA', entity, band, freqMhz, mode: 'FT8' })

  it('names each entity as Nexus does, else as sent, else by number, with what is known of it', async () => {
    const { container } = await draw('osnDxcc', osnStation(), { focusBand: '20m' })
    expect(container.querySelector('.osn-head')!.textContent).toBe('Heard from EN, and likely next hour (FT8 + FT4)')
    expect(container.querySelector('.osn-meta')!.textContent).toContain('for the hour 20:00Z to 21:00Z')
    expect(container.querySelector('.osn-meta')!.textContent).toContain('Open Spotting Network · FT8 + FT4 reports')
    const figures = [...container.querySelectorAll('.osn-entities li')].map((l) => [l.querySelector('.osn-name')!.firstChild!.textContent, ...[...l.querySelectorAll('.osn-figures > span:not(.need-chip)')].map((s) => s.textContent)])
    expect(figures).toEqual([
      ['Canada', 'heard this hour', '98% likely heard next hour', '4 of the last 4 days'],
      ['Jersey', 'heard this hour', '77% likely heard next hour', '3 of the last 4 days'],
      ['Faroe Islands', '5% likely heard next hour'],
      ['999', 'heard this hour', '1 of the last 4 days'],
    ])
    for (const k of ['osn.dxcc.caveat', 'osn.dxcc.local'] as const) expect(container.textContent).toContain(EN[k])
  })

  it('with a band focused that no entity lists: no figures, never a blank list, and the focus can be dropped', async () => {
    const toggleFocusBand = vi.fn()
    const { container } = await draw('osnDxcc', osnStation(), { focusBand: '6m', toggleFocusBand })
    expect(container.textContent).toContain('No current figures.')
    expect(container.querySelectorAll('.osn-entities li')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /^6m/ }))
    expect(toggleFocusBand.mock.calls).toEqual([['6m']])
    cleanup()
    const listed = await draw('osnDxcc', osnStation(), { focusBand: '20m' })
    expect(listed.container.textContent, 'control: a band with entities says nothing of the kind').not.toContain('No current figures.')
  })

  it('no measure is said, and a withheld forecast shows the server’s reason and no chance', async () => {
    const unmeasured = dxccReply({ measured: false, entities: [{ id: 1, name: 'CANADA', bands: [{ band: '20m', heard: null, next: null, usual: 2, days: 4 }] }] })
    const a = await draw('osnDxcc', osnStation({ dxcc: async () => current(unmeasured) }), { focusBand: '20m' })
    expect(row(a.container, 'Canada').textContent).toContain('no measure')
    expect(a.container.textContent).not.toMatch(/likely heard next hour|heard this hour/)
    cleanup()
    for (const focusBand of ['20m', null]) {
      const b = await draw('osnDxcc', osnStation({ dxcc: async () => current(dxccReply({ nextWhy: 'Withheld: no better than the simple rule.' })) }), { focusBand })
      expect(b.container.textContent).toContain('Withheld: no better than the simple rule.')
      expect(b.container.textContent).not.toMatch(/\d%/)
      cleanup()
    }
  })

  it('marks come from the log on this computer: new, new on the band, and nothing where the log cannot say', async () => {
    // Jersey worked on 40 m only; the Faroes with a band nobody can read; Canada never.
    log.rows = [qso('Jersey', '40m', 7.074), qso('Faroe Islands', 'weird')]
    const { container } = await draw('osnDxcc', osnStation(), { focusBand: '20m' })
    const marks = (name: string) => [...row(container, name).querySelectorAll('.need-chip')].map((m) => m.textContent)
    expect(marks('Canada')).toEqual([EN['need.chip.newEntity.label']])
    expect(marks('Jersey')).toEqual(['New band'])
    expect(marks('Faroe')).toEqual([])
    expect(marks('999'), 'an entity Nexus cannot name is not called new').toEqual([])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Needed only' }))
    expect([...container.querySelectorAll('.osn-entities .osn-name')].map((n) => n.firstChild!.textContent)).toEqual(['Canada', 'Jersey'])
    cleanup()
    log.rows = [...log.rows, qso('Jersey', '20m', 14.074), qso('Canada', '20m', 14.074)]
    const worked = await draw('osnDxcc', osnStation(), { focusBand: '20m', activation: { logTick: 2 } as never })
    expect(worked.container.querySelector('.need-chip')).toBeNull()
  })

  it('nothing about the log is in anything the station is asked for the network', async () => {
    log.rows = [qso('Jersey', '40m', 7.074)]
    const station = osnStation()
    await draw('osnDxcc', station)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Needed only' }))
    await act(async () => {})
    expect(log.asked.length, 'control: the log was asked').toBeGreaterThan(0)
    expect(station.asked.filter(([k]) => k !== 'state'), 'the entities are asked for with nothing at all').toEqual([['dxcc']])
  })
})

describe('the boxes show figures and nothing else', () => {
  // What a box may read of its context. Work, Point, the selection, the boards' wiring and the call queue are not in it.
  const MAY_READ = ['myGrid', 'units', 'focusBand', 'rigBand', 'toggleFocusBand', 'activation']

  it('pressing every control in every box reaches only the band focus, the watch list and the box’s own choices', async () => {
    const api = (await import('../../api')) as unknown as Record<string, unknown>
    for (const pane of BOXES)
      for (const focusBand of [null, '20m']) {
        const read = new Set<string>()
        const focused: string[] = []
        const station = osnStation({ state: async () => stateOf({ watchIsDefault: false }) })
        setOsnFiguresSource(station)
        const c = new Proxy(ctx({ focusBand, toggleFocusBand: (b) => focused.push(b) }), { get: (o, k) => (read.add(String(k)), Reflect.get(o, k)) })
        const { container } = render(<PaneBody pane={pane} ctx={c} />)
        for (let i = 0; i < 4; i++) await act(async () => {})
        const controls = [...container.querySelectorAll<HTMLElement>('button, input, a, select, [role="button"], [tabindex]')]
        for (const el of controls) {
          fireEvent.click(el)
          fireEvent.doubleClick(el)
          await act(async () => {})
        }
        for (const el of container.querySelectorAll('li, tr, td')) fireEvent.doubleClick(el)
        if (pane === 'osnReach') expect(controls, 'the reach box has no control').toEqual([])
        else expect(controls.length, `${pane}: control: there was something to press`).toBeGreaterThan(1)
        expect([...read].filter((k) => !MAY_READ.includes(k)), `${pane} reads`).toEqual([])
        expect(new Set(station.asked.map(([k]) => k)).size).toBeGreaterThan(0)
        cleanup()
      }
    const called = Object.keys(api).filter((k) => vi.isMockFunction(api[k]) && (api[k] as ReturnType<typeof vi.fn>).mock.calls.length > 0)
    expect(called.sort(), 'the station is asked only for the entity names and the log’s answers').toEqual(['askLog', 'getDxccEntities'])
  })

  it('their code imports no call that tunes, keys, queues or works a station', () => {
    const SRC = resolve(process.cwd(), 'src')
    const api = resolve(SRC, 'api.ts')
    const graph = reachableFrom(['OsnBandsPane.tsx', 'OsnDxccPane.tsx', 'OsnReachPane.tsx'].map((f) => resolve(SRC, 'components/osn', f)), new Set([api]))
    const taken = (file: string) => graph.get(file)!.info.imports.filter((i) => i.file === api)
    const names = new Set<string>()
    for (const file of graph.keys()) {
      if (file === api) continue
      for (const i of taken(file)) {
        expect(i.whole, `${file} takes the api whole`).toBe(false)
        for (const n of i.names) names.add(n)
      }
      expect(file.slice(SRC.length + 1), 'the settings seam is out of reach').not.toBe('settings/patch.ts')
    }
    expect(names.has('getDxccEntities'), 'control: the walk reads the api imports').toBe(true)
    // Reads, the log's questions, one text constant, and this computer's own display preferences. A tune, a mode, a spot worked or a
    // call queued is none of these.
    const harmless = (n: string) => n.startsWith('get') || ['askLog', 'uiStateLoad', 'uiStateSave', 'OTA_SPOTS_RETIRED'].includes(n)
    expect([...names].filter((n) => isTransmitCall(n) || !harmless(n))).toEqual([])
    // CONTROL: the same reading, pointed at a box that works stations, finds it.
    const chase = reachableFrom([resolve(SRC, 'components/SpotsPanel.tsx')], new Set([api]))
    const other = [...chase.values()].flatMap(({ info }) => info.imports.filter((i) => i.file === api).flatMap((i) => i.names))
    expect(other.some((n) => !harmless(n))).toBe(true)
  })
})

describe('in another language', () => {
  it('the boxes’ words follow it, and the credit does not', async () => {
    installCatalog('de', DE)
    setLocale('de')
    const { container } = await draw('osnReach', osnStation())
    expect(container.textContent).toContain(DE['osn.reach.footnote'] as string)
    expect(container.querySelector('.pane-credit')!.textContent).toBe(CREDIT)
  })
})
