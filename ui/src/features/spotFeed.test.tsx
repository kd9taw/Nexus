// @vitest-environment jsdom
// How often the spots and the needs are read: when the station says the spots changed, no oftener than
// the gap, one read at a time, the old timers behind it, and the old pace while the operator is on a
// list drawn from them, while the window is not on show, and on a computer driving another station. The
// spots follow the station only while a list drawn from them is on show; the needs always do.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useState } from 'react'
import { render, renderHook, cleanup, act } from '@testing-library/react'
import { NEEDS_GAP_MS, NEEDS_STUCK_MS, SPOTS_GAP_MS, useNeedsFeedReads, useSpotsFeedReads } from './spotFeed'
import { setRemoteStation } from './durableStore'
import { DxpedDetail } from '../components/dxped/DxpedDetail'
import { AvailablePane } from '../components/prop/AvailablePane'
import type { PaneContext } from '../components/connect/paneContext'
import type { FieldDayStatus, SpotRow } from '../types'

const read = vi.fn<() => Promise<unknown>>()
/** When each read was asked, in ms from the start. */
let reads: number[] = []
let t0 = 0

beforeEach(() => {
  vi.useFakeTimers()
  reads = []
  t0 = performance.now()
  read.mockReset()
  read.mockImplementation(async () => void reads.push(Math.round(performance.now() - t0)))
})
afterEach(() => {
  cleanup()
  setRemoteStation(false)
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const FEEDS = {
  // The spots with a list of them on show (`shown`); the needs whatever is on show.
  spots: { gap: SPOTS_GAP_MS, every: 15_000, list: 'sp-grid', shown: true, hook: (rev?: number) => useSpotsFeedReads(true, rev, 15_000, read) },
  needs: { gap: NEEDS_GAP_MS, every: 30_000, list: 'np-grid', shown: false, hook: (rev?: number) => void useNeedsFeedReads(rev, 30_000, read) },
}
/** `seconds` of 300 ms polls, the revision moving on each one when `flood`. */
async function polls(rerender: (p: { rev: number }) => void, from: number, seconds: number, flood: boolean): Promise<number> {
  let rev = from
  for (let n = 0; n < (seconds * 1000) / 300; n++) {
    if (flood) rev++
    rerender({ rev })
    await pass(300)
  }
  return rev
}
/** Put the pointer on `el`, or take it off. Said for it: jsdom keeps its first answer to `:hover`
 *  (the real pointer is ui/probe/spotrev-probe.mjs's). */
function hover(el: Element, on = true) {
  vi.spyOn(el, 'matches').mockImplementation((s) => on && s === ':hover')
}
function list(className: string): HTMLElement {
  const el = document.createElement('div')
  el.className = className
  el.innerHTML = '<button type="button">K1ABC</button>'
  document.body.append(el)
  return el
}

describe.each(Object.entries(FEEDS))('the %s', (_name, { gap, every, list: cls, shown, hook }) => {
  beforeEach(() => void (shown && list(cls)))
  const start = async () => {
    const r = renderHook(({ rev }) => hook(rev), { initialProps: { rev: 0 } })
    await pass(0)
    expect(reads, 'read as the window opens').toEqual([0])
    return r
  }

  it('are read at once when a spot comes after a quiet spell, and once for it', async () => {
    const { rerender } = await start()
    await pass(gap + 100)
    rerender({ rev: 1 })
    await pass(0)
    expect(reads).toEqual([0, gap + 100])
    await pass(every - gap - 101)
    expect(reads).toHaveLength(2)
  })

  it('with no new spot, are read by the timer behind it alone', async () => {
    const { rerender } = await start()
    await polls(rerender, 0, 90, false)
    expect(reads).toEqual(Array.from({ length: 90_000 / every }, (_, i) => i * every).concat(90_000 % every ? [] : [90_000]))
  })

  it('in a flood, are read no oftener than the gap and no slower than it and a poll', async () => {
    const { rerender } = await start()
    await polls(rerender, 0, 60, true)
    const gaps = reads.slice(1).map((at, i) => at - reads[i])
    expect(gaps.length).toBeGreaterThan(5)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(gap)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(gap + 300)
  })

  it('are never asked for twice at once, and rest half the gap after a slow read', async () => {
    let out = 0
    let most = 0
    let ended = 0
    const rests: number[] = []
    const slow = 3 * gap
    read.mockImplementation(async () => {
      if (ended) rests.push(performance.now() - ended)
      most = Math.max(most, ++out)
      await new Promise((ok) => setTimeout(ok, slow))
      out--
      ended = performance.now()
    })
    const { rerender } = renderHook(({ rev }) => hook(rev), { initialProps: { rev: 0 } })
    await polls(rerender, 0, (slow * 5) / 1000, true)
    expect(most).toBe(1)
    expect(rests.length).toBeGreaterThan(2)
    expect(Math.min(...rests)).toBeGreaterThanOrEqual(gap / 2)
  })

  it('give up a read that never answers, and go on', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    read.mockImplementationOnce(() => new Promise(() => {}))
    renderHook(({ rev }) => hook(rev), { initialProps: { rev: 0 } })
    await pass(4 * every - 100)
    expect(read).toHaveBeenCalledTimes(1)
    await pass(gap + 200)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('keep the old pace while the pointer is on a list of them, and catch up as it leaves', async () => {
    const { rerender } = await start()
    const el = list(cls)
    hover(el)
    const rev = await polls(rerender, 0, (every * 2) / 1000, true)
    expect(reads.every((at) => at % every <= 300), `read at ${reads}`).toBe(true)
    expect(reads.length).toBeLessThanOrEqual(3)
    rerender({ rev: rev + 1 })
    await pass(gap)
    const before = reads.length
    hover(el, false)
    await pass(300)
    expect(reads.length).toBe(before + 1)
  })

  it('keep the old pace while the keyboard is on a row; a row only clicked holds nothing', async () => {
    const { rerender } = await start()
    const row = list(cls).querySelector('button')!
    row.focus()
    const keyboard = vi.spyOn(row, 'matches').mockImplementation((s) => s === ':focus-visible')
    const rev = await polls(rerender, 0, (every * 0.9) / 1000, true)
    expect(reads).toHaveLength(1)
    keyboard.mockImplementation(() => false)
    await polls(rerender, rev, (gap * 2) / 1000, true)
    expect(reads.length).toBeGreaterThan(1)
  })

  it('keep the old pace while the window is not on show', async () => {
    const { rerender } = await start()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    await polls(rerender, 0, (every * 0.9) / 1000, true)
    expect(reads).toHaveLength(1)
  })

  it('on a computer driving another station, are read by the timer alone whatever its spots do', async () => {
    setRemoteStation(true)
    const { rerender } = await start()
    await polls(rerender, 0, 60, true)
    expect(reads.slice(0, 3)).toEqual([0, every, 2 * every])
  })

  it('stop with the window', async () => {
    const { rerender, unmount } = await start()
    rerender({ rev: 1 })
    unmount()
    await pass(every * 3)
    expect(reads).toEqual([0])
  })
})

describe('the spots with no list of them on show', () => {
  const start = async () => {
    const r = renderHook(({ rev }) => useSpotsFeedReads(true, rev, 15_000, read), { initialProps: { rev: 0 } })
    await pass(0)
    return r
  }

  it('are read by the timer alone however fast the station\u2019s spots move, and at once when a list of them shows', async () => {
    const { rerender } = await start()
    const rev = await polls(rerender, 0, 31.5, true)
    expect(reads).toEqual([0, 15_000, 30_000])
    expect(rev).toBeGreaterThan(100)
    list('sp-grid')
    await pass(300)
    expect(reads).toHaveLength(4)
    expect(reads[3]).toBeLessThanOrEqual(31_800)
  })

  it('a list of them under a hidden screen is not on show; showing the screen reads the spots it missed', async () => {
    const screen = document.createElement('div')
    screen.hidden = true
    document.body.append(screen)
    screen.append(list('bandmap'))
    const { rerender } = await start()
    await polls(rerender, 0, 16.5, true)
    expect(reads).toEqual([0, 15_000])
    screen.hidden = false
    await pass(300)
    expect(reads).toHaveLength(3)
  })
})

describe('the spots on the DXpeditions screen and its pop-out', () => {
  // The selected operation's recent spots are a list drawn from them, so they follow the station while it shows: an
  // operation just spotted reaches its panel in about a second, not on the 15 s timer. Before its first spot as well.
  it.each([
    ['with none yet', []],
    ['with some', [{ call: '3Y0K', freqMhz: 14.024, band: '20m', mode: 'CW', spotter: 'W3LPL', ageSecs: 30 }]],
  ])('follow the station while an operation\u2019s recent spots show, %s', async (_s, spots) => {
    render(<DxpedDetail pick={{ call: '3Y0K', entry: null, row: null, window: undefined }} nowUnix={0} spots={spots as never} />)
    const r = renderHook(({ rev }) => useSpotsFeedReads(true, rev, 15_000, read), { initialProps: { rev: 0 } })
    expect(document.querySelectorAll('.dxv-spots tbody tr')).toHaveLength(spots.length)
    await pass(0)
    await polls(r.rerender, 0, 10.5, true)
    expect(reads.length).toBeGreaterThan(8)
  })
})

describe('the spots in the contest\u2019s Available now box', () => {
  // The box counts and lists what the spots would add to the running contest, so while it shows it follows the station
  // like every other list drawn from the spots: a station just spotted is in it about a second after the station has it,
  // not after up to 15 s. It reads nothing itself: the window's one feed reads the spots, at that feed's pace.
  const contest = { running: true, state: 'idle', qsoCount: 0, sections: 0, points: 0, log: [], event: 'cqww', multCount: 0 } as unknown as FieldDayStatus
  const spot = (call: string, ageSecs = 30): SpotRow =>
    ({ call, entity: '', zone: 0, band: '20m', freqMhz: 14.02, mode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs, comment: '', licensed: true, contestMults: [{ id: 'zone', value: '40' }] }) as SpotRow
  /** What the station's spot list holds now. */
  let station: SpotRow[] = []
  /** The window as App and the dashboard pop-out wire it: the one feed reads the spots into the window's state, and the
   *  box draws that state. `hiddenBox` puts the box under a screen kept mounted behind another; `spotsList` shows a Spots
   *  list beside it. */
  function Window({ rev, fieldDay = contest, hiddenBox = false, spotsList = false }: { rev: number; fieldDay?: FieldDayStatus | null; hiddenBox?: boolean; spotsList?: boolean }) {
    const [rows, setRows] = useState<SpotRow[]>([])
    useSpotsFeedReads(true, rev, 15_000, (owns) => read().then(() => owns() && setRows([...station])))
    const ctx = { fieldDay, spotsFeed: { rows, board: {} }, focusBand: null, toggleFocusBand: () => {} } as unknown as PaneContext
    return (
      <>
        <div hidden={hiddenBox}>
          <AvailablePane ctx={ctx} />
        </div>
        {spotsList && <div className="sp-grid" />}
      </>
    )
  }
  const listed = () => [...document.querySelectorAll('.avail-call')].map((c) => c.textContent)
  const open = async (props: Omit<Parameters<typeof Window>[0], 'rev'> = {}) => {
    const r = render(<Window rev={0} {...props} />)
    await pass(0)
    return { rerender: ({ rev }: { rev: number }) => r.rerender(<Window rev={rev} {...props} />) }
  }

  it.each([
    ['with nothing on it yet', []],
    ['with stations on it', [spot('TF3CW')]],
  ])('a new spot is in the box within one revision, %s', async (_s, first) => {
    station = first
    const { rerender } = await open()
    await pass(16_000)
    expect(listed(), 'premise: the box has drawn what the station had').toEqual(first.map((s) => s.call))
    station = [spot('ZD7BG', 5), ...first]
    rerender({ rev: 1 })
    await pass(SPOTS_GAP_MS)
    expect(listed()).toEqual(['ZD7BG', ...first.map((s) => s.call)])
  })

  it('reads the spots no oftener with the box on show than the feed does for a Spots list, and on a quiet band its timer alone', async () => {
    station = [spot('TF3CW')]
    const counts: number[] = []
    for (const props of [{ spotsList: true }, { spotsList: true, box: true }, { box: true }]) {
      cleanup()
      reads = []
      t0 = performance.now()
      const { rerender } = await open({ spotsList: props.spotsList, hiddenBox: !('box' in props) })
      await polls(rerender, 0, 30, true)
      counts.push(reads.length)
      expect(Math.min(...reads.slice(1).map((at, i) => at - reads[i])), 'never closer than the gap').toBeGreaterThanOrEqual(SPOTS_GAP_MS)
    }
    expect(counts[0], 'premise: a Spots list alone follows the flood').toBeGreaterThan(25)
    expect(counts[1], 'the box beside a Spots list adds no read').toBe(counts[0])
    expect(counts[2], 'the box alone reads no more than a Spots list').toBeLessThanOrEqual(counts[0])
    cleanup()
    reads = []
    t0 = performance.now()
    const { rerender } = await open()
    await polls(rerender, 0, 30.1, false)
    expect(reads, 'a quiet band: the 15 s timer alone').toEqual([0, 15_000, 30_000])
  })

  it.each([
    ['under a screen kept behind another', { hiddenBox: true }],
    ['with no contest running (the box\u2019s one line)', { fieldDay: null }],
  ])('does no work %s: the 15 s timer alone, however busy the cluster', async (_s, props) => {
    station = [spot('TF3CW')]
    const { rerender } = await open(props)
    await polls(rerender, 0, 31.5, true)
    expect(reads).toEqual([0, 15_000, 30_000])
  })
})

describe('the needs after a contact', () => {
  it('are read at once, inside the gap and with the pointer on a list; and again when a read was already out', async () => {
    const { result } = renderHook(() => useNeedsFeedReads(0, 30_000, read))
    await pass(100)
    hover(list('np-grid'))
    act(() => result.current())
    await pass(0)
    expect(reads).toEqual([0, 100])

    // A read asked before the contact was logged may not know of it.
    let answer = () => {}
    read.mockImplementationOnce(() => new Promise<void>((ok) => (answer = ok)))
    act(() => result.current())
    act(() => result.current())
    expect(read).toHaveBeenCalledTimes(3)
    await act(async () => answer())
    expect(read).toHaveBeenCalledTimes(4)
  })

  it('wait for a read that never answers no longer than the needs\u2019 own limit, well inside the timer\u2019s four periods', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { result } = renderHook(() => useNeedsFeedReads(0, 30_000, read))
    await pass(100)
    read.mockImplementationOnce(() => new Promise(() => {}))
    act(() => result.current())
    expect(read).toHaveBeenCalledTimes(2)
    act(() => result.current())
    await pass(NEEDS_STUCK_MS - 100)
    expect(read, 'the contact waits behind the read out').toHaveBeenCalledTimes(2)
    await pass(200)
    expect(read, 'and is read once it is given up').toHaveBeenCalledTimes(3)
    expect(NEEDS_STUCK_MS).toBeLessThanOrEqual(25_000)
  })
})
