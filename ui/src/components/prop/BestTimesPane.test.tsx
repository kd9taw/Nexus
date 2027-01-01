// @vitest-environment jsdom
//
// The Best times box: asking for a call answers it with its basis; a country-centre answer after an
// explicit ask looks the call up once and asks again; nothing on it transmits, tunes or works; the
// answer stacks above the chart in a narrow box and sits beside it once the box is wide.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import type { BestTimesView } from '../../types'

const fx = vi.hoisted(() => ({ view: null as unknown, lookups: 0, asks: 0 }))
vi.mock('../../api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../api')>()
  return {
    ...real,
    getBestTimes: vi.fn(async (call: string) => {
      fx.asks++
      return { ...(fx.view as BestTimesView), call }
    }),
    qrzLookup: vi.fn(async () => {
      fx.lookups++
      return { grid: null }
    }),
  }
})

import { BestTimesPane } from './BestTimesPane'
import { askBestTimes, noteRadioMode, resetBestTimesAsk } from '../../features/bestTimesAsk'
import { getBestTimes } from '../../api'
import { relLuminance } from '../../colormaps'
import { heatColor, heatInk } from '../../propViz'

const NOW = Math.floor(Date.now() / 3_600_000) * 3600

function answerView(over: Partial<BestTimesView> = {}): BestTimesView {
  return {
    state: 'answer',
    call: 'EA8ABC',
    entity: 'Canary Islands',
    basis: { kind: 'grid', from: 'heard', grid: 'IL18' },
    myGrid: 'EN52',
    km: 5000,
    bearing: 105,
    engine: 'p533',
    power: { watts: 100, source: 'default', amplifier: false },
    answer: {
      engine: 'p533',
      mode: 'FT8',
      perMode: true,
      now: { kind: 'try', band: '20m', word: 'Good', untilUnix: NOW + 3 * 3600, allDay: false },
      windows: [{ band: '15m', fromUnix: NOW + 5 * 3600, toUnix: NOW + 6 * 3600, word: 'Fair', greyline: false, longShot: false }],
      week: { flags: [] },
      chart: [
        { band: '20m', licensed: true, cells: Array.from({ length: 24 }, () => ({ word: 'Good' as const, route: 'short' as const })) },
        { band: '15m', licensed: false, cells: Array.from({ length: 24 }, () => ({ word: 'Fair' as const })) },
      ],
      hours: [],
      nowHour: new Date().getUTCHours(),
      longUsed: false,
    },
    ...over,
  }
}

function ask(c: ReturnType<typeof render>, call: string) {
  const input = c.getByRole('textbox', { name: 'Callsign or grid square' })
  fireEvent.change(input, { target: { value: call } })
  fireEvent.click(c.getByRole('button', { name: 'Best times' }))
}

beforeEach(() => {
  fx.view = answerView()
  fx.lookups = 0
  fx.asks = 0
  localStorage.clear()
  resetBestTimesAsk()
})
afterEach(() => vi.unstubAllGlobals())

describe('the Best times box', () => {
  it('says what it is for until a call is asked, then answers with the basis', async () => {
    const c = render(<BestTimesPane units="metric" />)
    expect(c.container.textContent).toMatch(/Type a call to see when/)
    ask(c, 'ea8abc')
    await waitFor(() => expect(c.container.textContent).toMatch(/Now: try 20m/))
    expect(c.container.textContent).toMatch(/From your grid EN52 to their grid IL18, sent on the air\./)
    expect(c.container.textContent).toMatch(/A path forecast, not a promise they are on the air\./)
    expect(c.container.textContent).not.toMatch(/%/)
    // The chart's hovers say words, never figures; the unlicensed band is marked.
    const titles = [...c.container.querySelectorAll('.pd-cell')].map((e) => e.getAttribute('title') ?? '')
    expect(titles.length).toBe(48)
    expect(titles.every((x) => !/\d+\s*%/.test(x))).toBe(true)
    expect(titles.some((x) => /not on your license/.test(x))).toBe(true)
  })

  it('has no control that transmits, tunes or works the station', async () => {
    const c = render(<BestTimesPane units="metric" />)
    ask(c, 'EA8ABC')
    await waitFor(() => expect(c.container.textContent).toMatch(/Now: try/))
    const words = [...c.container.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim())
    for (const w of words) expect(w).toMatch(/^(Best times|FT8|FT4|CW|SSB|Meteors|Look up|See full day|Use|Best|Short path|Long path)$/)
    expect(c.container.querySelector('[data-tx], .tx-dock, .stop-tx')).toBeNull()
  })

  it('looks a country-centre answer up once after an explicit ask, never on its own', async () => {
    fx.view = answerView({ basis: { kind: 'entity' } })
    const c = render(<BestTimesPane units="metric" />)
    // A call remembered from before is answered without a lookup: nobody asked this time.
    c.unmount()
    localStorage.setItem('nexus.bestTimes.call', 'EA8ABC')
    const d = render(<BestTimesPane units="metric" />)
    await waitFor(() => expect(d.container.textContent).toMatch(/Rough\./))
    expect(fx.lookups).toBe(0)
    // The operator presses Best times: one lookup, then the answer is asked again.
    const before = fx.asks
    ask(d, 'EA8ABC')
    await waitFor(() => expect(fx.lookups).toBe(1))
    await waitFor(() => expect(fx.asks).toBeGreaterThan(before))
    await waitFor(() => expect(d.container.textContent).toMatch(/The callbook did not place them/))
    // Pressing again asks the callbook nothing more.
    ask(d, 'EA8ABC')
    await act(async () => {})
    expect(fx.lookups).toBe(1)
  })

  it('takes a call handed over by a call menu', async () => {
    const c = render(<BestTimesPane units="metric" />)
    act(() => askBestTimes('k1abc'))
    await waitFor(() => expect(c.container.querySelector('.bt-call')?.textContent).toBe('K1ABC'))
  })

  it('stacks the answer above the chart when narrow, and sets them side by side when wide', async () => {
    let width = 400
    let fire: () => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          fire = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => {
      f()
      return 0
    })
    const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
    const c = render(<BestTimesPane units="metric" />)
    const root = c.container.querySelector('.best-times')!
    expect(root.classList.contains('wide')).toBe(false)
    width = 700
    act(() => fire())
    expect(root.classList.contains('wide')).toBe(true)
    // Hidden (0 wide): keeps what it had, never flips to narrow.
    width = 0
    act(() => fire())
    expect(root.classList.contains('wide')).toBe(true)
    spy.mockRestore()
  })
})

// Meteor scatter: the fifth chip and its two bands, the answer's lines, and the strip where the chart is.
describe('the Meteors chip', () => {
  const START = Math.floor(NOW / 86_400) * 86_400 + 14 * 3600
  /** A meteor answer asked at 14 UTC: the north side by day, the south from 23 to 04 UTC. */
  const meteorView = (): BestTimesView =>
    answerView({
      answer: undefined,
      km: 1107,
      bearing: 110,
      meteor: {
        band: '6m',
        lift: 8,
        hours: Array.from({ length: 24 }, (_, i) => {
          const h = (14 + i) % 24
          return { unix: START + i * 3600, score: 4 * h, word: h < 4 ? 'poor' : h < 12 ? 'good' : 'best', side: h === 23 || h < 4 ? 'S' : 'N' } as const
        }),
      },
    })
  const chip = (c: ReturnType<typeof render>, name: string) => c.getByRole('button', { name })
  const modeAsked = () => vi.mocked(getBestTimes).mock.lastCall?.[2]

  it('asks for the band of the radio, then for the band picked, and keeps the choice for this window', async () => {
    noteRadioMode('FT8', '2m')
    const c = render(<BestTimesPane units="metric" radioMode="FT8" />)
    ask(c, 'K1ABC')
    await waitFor(() => expect(modeAsked()).toBe('FT8'))
    await waitFor(() => chip(c, 'Meteors'))
    expect(c.queryByRole('button', { name: '6m' })).toBeNull()
    fx.view = meteorView()
    fireEvent.click(chip(c, 'Meteors'))
    await waitFor(() => expect(modeAsked()).toBe('Meteors 2m'))
    await waitFor(() => expect(chip(c, '2m').getAttribute('aria-pressed')).toBe('true'))
    fireEvent.click(chip(c, '6m'))
    await waitFor(() => expect(modeAsked()).toBe('Meteors 6m'))
    c.unmount()
    const d = render(<BestTimesPane units="metric" radioMode="FT8" />)
    await waitFor(() => expect(chip(d, '6m').getAttribute('aria-pressed')).toBe('true'))
    expect(chip(d, 'FT8').getAttribute('aria-pressed')).toBe('false')
    noteRadioMode(null)
  })

  it('draws the lines and the strip, nothing of the HF answer, and no button that turns or works anything', async () => {
    fx.view = meteorView()
    const c = render(<BestTimesPane units="metric" radioMode="Meteors 6m" />)
    ask(c, 'K1ABC')
    await waitFor(() => expect(c.container.textContent).toMatch(/Best hours: 12:00–00:00 UTC/))
    expect(c.container.textContent).toMatch(/Nothing here was heard on the air\./)
    expect(c.container.textContent).toMatch(/not a promise they are on the air/)
    expect(c.container.textContent).not.toMatch(/Next best|This week|VHF and up|P\.533|%/)
    const buttons = [...c.container.querySelectorAll('button')].map((b) => b.textContent)
    expect(buttons).toEqual(['Best times', 'FT8', 'FT4', 'CW', 'SSB', 'Meteors', '6m', '2m'])
  })

  it('the strip runs from 00 to 23 UTC, marks this hour, and its hovers say words', async () => {
    fx.view = meteorView()
    const c = render(<BestTimesPane units="metric" radioMode="Meteors 6m" />)
    ask(c, 'K1ABC')
    await waitFor(() => expect(c.getByRole('group', { name: 'Meteor scatter by UTC hour' })).toBeTruthy())
    const bars = [...c.container.querySelectorAll<HTMLElement>('.bt-bar')]
    expect(bars.map((b) => (b.firstElementChild as HTMLElement).style.height)).toEqual(Array.from({ length: 24 }, (_, h) => `${4 * h}%`))
    expect(bars.flatMap((b, h) => (b.classList.contains('now') ? [h] : []))).toEqual([14])
    expect(bars[2].title).toMatch(/^02:00 UTC · .* local.*: a poor hour, more trails to the S$/)
    const sides = [...c.container.querySelectorAll<HTMLElement>('.bt-side')]
    expect(sides.map((s) => [s.style.gridColumn, s.textContent])).toEqual([
      ['span 4', 'S'],
      ['span 19', 'N'],
      ['span 1', ''],
    ])
  })

  it('looks the call up once when only its country is known, and offers a grid', async () => {
    fx.view = answerView({ state: 'meteorCentre', answer: undefined, basis: undefined })
    const c = render(<BestTimesPane units="metric" radioMode="Meteors 6m" />)
    ask(c, 'EA8ABC')
    await waitFor(() => expect(fx.lookups).toBe(1))
    expect(c.container.textContent).toMatch(/too rough to point by/)
    expect(c.getByRole('textbox', { name: 'Their grid' })).toBeTruthy()
  })
})

// The switch above the chart (Best, Short path, Long path) and the mark on a long-path hour.
describe('the chart by path', () => {
  type Cell = NonNullable<BestTimesView['answer']>['chart'][number]['cells'][number]
  const NOON = { word: 'Good', route: 'short', short: 'Good', long: 'Closed' } satisfies Cell
  const DUSK = { word: 'Excellent', route: 'long', short: 'Marginal', long: 'Excellent' } satisfies Cell
  const EITHER = { word: 'Fair', short: 'Fair', long: 'Marginal' } satisfies Cell
  /** 20m by hour: short path 0..11, long path 12..17, either way after that. */
  const cellAt = (h: number): Cell => (h < 12 ? NOON : h < 18 ? DUSK : EITHER)
  function twoPaths(strip?: (c: Cell) => Cell): BestTimesView {
    const v = answerView()
    v.answer!.chart = [{ band: '20m', licensed: true, cells: Array.from({ length: 24 }, (_, h) => (strip ?? ((c) => c))(cellAt(h))) }]
    return v
  }
  const cells = (c: ReturnType<typeof render>) => [...c.container.querySelectorAll<HTMLElement>('.pd-cell')]
  const answered = async (view: BestTimesView) => {
    fx.view = view
    const c = render(<BestTimesPane units="metric" />)
    ask(c, 'EA8ABC')
    await waitFor(() => expect(cells(c)).toHaveLength(24))
    return c
  }
  /** The hours whose cell draws the long-path mark (the L of `.lp`). */
  const marked = (c: ReturnType<typeof render>) => cells(c).flatMap((x, h) => (x.classList.contains('lp') ? [h] : []))
  const pick = (c: ReturnType<typeof render>, name: string) => c.getByRole('button', { name }) as HTMLButtonElement

  it('has a named group of three written-out choices with a pressed state, starting on Best', async () => {
    const c = await answered(twoPaths())
    const group = c.getByRole('group', { name: 'Which path the chart shows' })
    const buttons = [...group.querySelectorAll('button')]
    expect(buttons.map((b) => b.textContent)).toEqual(['Best', 'Short path', 'Long path'])
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false'])
    fireEvent.click(pick(c, 'Long path'))
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true'])
  })

  it('Short path and Long path show each hour’s own word for that path, in colour and in the hover', async () => {
    const c = await answered(twoPaths())
    const best = cells(c).map((x) => x.style.background)
    fireEvent.click(pick(c, 'Short path'))
    expect(cells(c)[2].title).toMatch(/Good · short path$/)
    expect(cells(c)[14].title).toMatch(/Marginal · short path$/)
    expect(cells(c)[14].style.background).not.toBe(best[14])
    fireEvent.click(pick(c, 'Long path'))
    expect(cells(c)[2].title).toMatch(/Closed · long path$/)
    expect(cells(c)[14].title).toMatch(/Excellent · long path$/)
    expect(cells(c)[14].style.background).toBe(best[14])
    fireEvent.click(pick(c, 'Best'))
    expect(cells(c).map((x) => x.style.background)).toEqual(best)
  })

  it('in Best only the long-path hours carry a mark, an L in the ink that reads on their colour', async () => {
    const c = await answered(twoPaths())
    expect(marked(c)).toEqual([12, 13, 14, 15, 16, 17])
    expect(cells(c).map((x) => x.textContent).join('')).toBe('')
    const rgb = (s: string) => s.match(/\d+/g)!.map(Number) as [number, number, number]
    for (const x of cells(c).slice(12, 18)) {
      const [hi, lo] = [relLuminance(rgb(x.style.color)), relLuminance(rgb(x.style.background))].sort((a, b) => b - a)
      expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(4.5)
    }
    // One path chosen: the pressed button says which, and no hour needs a letter.
    fireEvent.click(pick(c, 'Long path'))
    expect(marked(c)).toEqual([])
  })

  it('the legend shows the mark as a cell draws it, and what an hour without one is', async () => {
    const c = await answered(twoPaths())
    const keys = [...c.container.querySelectorAll<HTMLElement>('.pd-legend .pd-key')]
    expect(keys.map((k) => k.classList.contains('lp'))).toEqual([true, false])
    expect(keys[0].style.background).toBe(heatColor(0.68))
    expect(keys[0].style.color).toBe(heatInk(0.68))
    expect(keys[0].parentElement!.textContent).toMatch(/long path/)
    expect(keys[1].parentElement!.textContent).toMatch(/short path/)
  })

  it('with no long path modelled the choice is gray and its tip says why; Best and Short path work', async () => {
    const c = await answered(twoPaths(({ word, short }) => ({ word, short, route: 'short' })))
    expect(pick(c, 'Long path').disabled).toBe(true)
    expect(pick(c, 'Long path').title).toBe('The prediction model in use works out the short path only.')
    expect(pick(c, 'Best').disabled).toBe(false)
    fireEvent.click(pick(c, 'Short path'))
    expect(pick(c, 'Short path').getAttribute('aria-pressed')).toBe('true')
    expect(c.container.querySelector('.pd-legend .pd-key')).toBeNull()
  })

  it('an answer without the two words (an older Nexus at the station) keeps the chart and offers no switch', async () => {
    const c = await answered(twoPaths(({ word, route }) => ({ word, route })))
    expect(c.queryByRole('group', { name: 'Which path the chart shows' })).toBeNull()
    expect(marked(c)).toEqual([12, 13, 14, 15, 16, 17])
  })

  it('the answer and the windows stay the better of the two, and the chart says so', async () => {
    const c = await answered(twoPaths())
    const words = () => c.container.querySelector('.bt-answer')!.textContent
    const before = words()
    expect(c.container.textContent).not.toMatch(/Only the chart shows one path/)
    fireEvent.click(pick(c, 'Long path'))
    expect(words()).toBe(before)
    expect(c.container.querySelector('.pd-legend')!.textContent).toMatch(/Only the chart shows one path/)
  })

  it('a long-path word on the chart is labelled unvalidated, once on the box', async () => {
    const v = twoPaths()
    const c = await answered(v)
    const badges = () => c.container.querySelectorAll('.route-lp-badge').length
    expect(badges()).toBe(1)
    fireEvent.click(pick(c, 'Short path'))
    expect(badges()).toBe(0)
    fireEvent.click(pick(c, 'Long path'))
    expect(badges()).toBe(1)
    c.unmount()
    v.answer!.longUsed = true
    const d = await answered(v)
    expect(d.container.querySelectorAll('.route-lp-badge').length).toBe(1)
  })

  it('keeps the pick for the session and writes it nowhere', async () => {
    const c = await answered(twoPaths())
    const stored = JSON.stringify({ ...localStorage })
    fireEvent.click(pick(c, 'Long path'))
    expect(JSON.stringify({ ...localStorage })).toBe(stored)
    c.unmount()
    const d = await answered(twoPaths())
    expect(pick(d, 'Long path').getAttribute('aria-pressed')).toBe('true')
    // A new session starts on Best.
    d.unmount()
    resetBestTimesAsk()
    const e = await answered(twoPaths())
    expect(pick(e, 'Best').getAttribute('aria-pressed')).toBe('true')
  })
})
