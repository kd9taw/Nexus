// @vitest-environment jsdom
//
// THE DASHBOARD RAIL IN THE REAL APP — the operator's picks, by what is on the screen:
//   · OFF in every operating cockpit until the operator turns it on ("nobody's cockpit narrows on
//     update");
//   · one click from ⊞ Panels or the NOW bar, remembered PER SECTION, across a relaunch;
//   · at every size down to the supported floor (the operator's "one click at EVERY size", 2026-11-20): from
//     `md` it stands on the shell's side stage, the narrow column below xxl and the full stage from xxl, where
//     the Conditions boards can be picked in its place;
//   · never on a smaller window (`sm`, a pinned UI scale on a small screen): no rail and no NOW bar switch that
//     would change nothing, while the ⊞ row keeps the choice and says why nothing appears;
//   · never beside a view that is not an operating cockpit (Connect already is these boxes; Tempo's
//     conversation fits its own two rails against the whole window);
//   · a click in the rail never selects a station app-wide — the selected station is the one a CW
//     macro's `!` sends — and a Spots row in it works the spot through the board's own Work.
// The one-poll claim is DashRail.feeds.test.tsx; each cockpit's stop controls beside the rail are
// DashRail.stopLine.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { pressNav } from './shell/nav.testkit'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers } = await import('./appCockpits.testkit')
  return { ...auto, ...appApiAnswers() }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))
vi.mock('./components/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

import * as api from './api'
import App from './App'
import { APP_SNAPSHOT, COCKPIT_MAIN } from './appCockpits.testkit'
import { DASH_RAIL_SECTIONS } from './features/dashRail'

// Each case mounts the real App (this file mounts it more than once per case); under the full suite's
// load that outruns vitest's default 5 s per test, which is a budget, not a claim about the app.
vi.setConfig({ testTimeout: 30_000 })

const SECTIONS_ON = { phone: true, cw: true, rtty: true, psk: true, sstv: true, aprs: true, js8: true, connect: true }

/** A window of this size (auto zoom never upscales: 1920×1080 is 100 %, `lg`). */
function windowOf(w: number, h: number): void {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true })
}
/** The UI scale pinned at 100 %: auto zoom never takes a window under `md`, a pin on a small screen does
 *  (1024×768 at 100 % is 1024 effective px, `sm`; 1366×768 at 100 % is `md`). */
function pinScale100(): void {
  localStorage.setItem('nexus-ui-scale-mode', '100')
}

async function mountOn(view: string, area: 'dx' | 'msg' = 'dx'): Promise<void> {
  localStorage.setItem('nexus.workspace', area)
  window.location.hash = `#${view}`
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  // The class the rail keys on is published a frame after mount (useViewport).
  await waitFor(() => expect(document.documentElement.getAttribute('data-viewport')).not.toBeNull())
  await act(async () => {})
}

const railEl = () => document.querySelector<HTMLElement>('.dash-rail')
const shellMarked = () => document.querySelector('.shell')?.hasAttribute('data-dash-rail') ?? false
// The Dashboard switch is the global bar's own, beside the NOW chips (it never folds away with them).
const nowSwitch = () => within(document.querySelector<HTMLElement>('header.shell-bar')!).queryByRole('button', { name: 'Dashboard' })
/** The visible cockpit's ⊞ Panels menu, opened. Hidden keep-alive cockpits are out of the a11y tree. */
function openPanels(): HTMLElement {
  const buttons = screen.getAllByRole('button', { name: /^⊞ Panels/ }).filter((b) => !railEl()?.contains(b))
  expect(buttons, 'the cockpit on screen has one ⊞ Panels menu').toHaveLength(1)
  fireEvent.click(buttons[0])
  return buttons[0].closest<HTMLElement>('.panels-menu')!
}
/** ModeNav's button for a section, by its visible label. */
function navTo(label: string): void {
    pressNav(label)
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: SECTIONS_ON }))
  document.documentElement.removeAttribute('data-viewport')
  windowOf(1920, 1080)
  vi.mocked(api.selectPeer).mockClear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }) as unknown as MediaQueryList) as typeof window.matchMedia
})

describe('off until the operator turns it on', () => {
  it.each(DASH_RAIL_SECTIONS.map((s) => [s]))('%s: no rail on arrival, and the NOW bar offers it', async (section) => {
    await mountOn(section)
    expect(document.documentElement.getAttribute('data-viewport'), 'this window is lg').toBe('lg')
    // The cockpit really mounted: a crash panel beside no rail would pass everything below.
    expect(document.querySelector(COCKPIT_MAIN[section]), 'the cockpit did not render').not.toBeNull()
    expect(document.querySelector('.view-crash')).toBeNull()
    expect(railEl(), 'a rail appeared that nobody turned on').toBeNull()
    expect(shellMarked()).toBe(false)
    expect(nowSwitch()?.getAttribute('aria-pressed')).toBe('false')
  })
})

describe('one click from ⊞ Panels or the NOW bar, remembered per section', () => {
  it('the ⊞ Panels row turns it on for this section only, and it comes back after a relaunch', async () => {
    await mountOn('cw')
    const menu = openPanels()
    const row = within(menu).getByRole('checkbox', { name: 'Dashboard rail' })
    expect((row as HTMLInputElement).checked).toBe(false)
    fireEvent.click(row)
    await waitFor(() => expect(railEl()).not.toBeNull())
    expect(shellMarked(), 'the shell does not say the rail is taking width').toBe(true)
    expect(JSON.parse(localStorage.getItem('nexus.dashrail.sections')!)).toEqual({ cw: true })
    navTo('Phone')
    await waitFor(() => expect(railEl(), 'the rail followed to a section it was never turned on for').toBeNull())
    navTo('CW')
    await waitFor(() => expect(railEl()).not.toBeNull())
    cleanup()
    await mountOn('cw')
    expect(railEl(), 'the choice did not survive a relaunch').not.toBeNull()
  })

  it('the NOW bar’s switch shows and hides it, and says which', async () => {
    await mountOn('phone')
    fireEvent.click(nowSwitch()!)
    await waitFor(() => expect(railEl()).not.toBeNull())
    expect(nowSwitch()?.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(nowSwitch()!)
    await waitFor(() => expect(railEl()).toBeNull())
    expect(nowSwitch()?.getAttribute('aria-pressed')).toBe('false')
  })

  it('its own ✕ turns it off for this section', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ rtty: true }))
    await mountOn('rtty')
    expect(railEl()).not.toBeNull()
    fireEvent.click(within(railEl()!).getByRole('button', { name: 'Hide the dashboard rail' }))
    await waitFor(() => expect(railEl()).toBeNull())
    expect(JSON.parse(localStorage.getItem('nexus.dashrail.sections')!)).toEqual({ rtty: false })
  })
})

describe('each cockpit keeps its own rail, and each starts from today’s', () => {
  // The operator's "Per cockpit" (2026-10-07): FT's rail can differ from Phone's, and each starts from the
  // rail every cockpit shared before. The records are App's (components/DashRail `useDashRail`).
  const railBoxes = () => [...railEl()!.querySelectorAll<HTMLElement>('.dash-rail-col > .pane-frame')].map((f) => f.dataset.pane)
  it('a pick and a close in Phone’s rail stay in Phone’s; CW’s still shows today’s rail, and both survive a relaunch', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ phone: true, cw: true }))
    localStorage.setItem('nexus.dashrail.config', JSON.stringify({ slots: { rail1: 'clock', rail2: 'spacewx', rail3: 'needed', rail4: 'getout' } }))
    await mountOn('phone')
    await waitFor(() => expect(railEl()).not.toBeNull())
    expect(railBoxes(), 'Phone’s first open is not today’s rail').toEqual(['clock', 'spacewx', 'needed', 'getout'])
    fireEvent.change(railEl()!.querySelectorAll('select.pane-pick')[1], { target: { value: 'selection' } })
    fireEvent.click(within(railEl()!.querySelector<HTMLElement>('[data-pane="getout"]')!).getByRole('button', { name: /^Hide/ }))
    await act(async () => {})
    expect(railBoxes()).toEqual(['clock', 'selection', 'needed'])
    navTo('CW')
    await waitFor(() => expect(document.querySelector('main.board-frame[data-frame="cw"]')).not.toBeNull())
    await waitFor(() => expect(railBoxes()).toEqual(['clock', 'spacewx', 'needed', 'getout']))
    cleanup()
    await mountOn('phone')
    await waitFor(() => expect(railEl()).not.toBeNull())
    expect(railBoxes(), 'Phone’s own rail did not survive a relaunch').toEqual(['clock', 'selection', 'needed'])
  })
})

describe('at every size down to the supported floor, on the side stage', () => {
  const stage = () => document.querySelector<HTMLElement>('.shell > .shell-stage')
  it('md (a 1366-class window): the narrow column, in the shell’s side stage after the cockpit', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ rtty: true }))
    windowOf(1280, 800) // 85 % → 1506 effective px: md
    await mountOn('rtty')
    expect(document.documentElement.getAttribute('data-viewport')).toBe('md')
    await waitFor(() => expect(railEl(), 'no dashboard on a 1366-class window').not.toBeNull())
    expect(railEl()!.parentElement, 'the rail is not on the side stage').toBe(stage())
    expect(stage()!.dataset.stage).toBe('narrow')
    expect(stage()!.hidden).toBe(false)
    expect(document.querySelector('.shell')!.lastElementChild, 'the stage is not the shell’s last child').toBe(stage())
    expect(shellMarked()).toBe(true)
    expect(nowSwitch()?.getAttribute('aria-pressed')).toBe('true')
    // The narrow column's head is the rail's: its title, its ⊞ and its ✕; no board choice below xxl.
    expect(within(railEl()!).queryByRole('group', { name: 'Board on the side stage' })).toBeNull()
    expect(within(railEl()!).getByRole('button', { name: /^⊞ Panels/ })).toBeTruthy()
  })

  it('shut, the stage is there and hidden: no room taken', async () => {
    await mountOn('rtty')
    expect(stage()?.hidden).toBe(true)
    expect(railEl()).toBeNull()
  })
})

describe('the full stage from xxl', () => {
  const stage = () => document.querySelector<HTMLElement>('.shell > .shell-stage')
  const boards = () => within(railEl()!).getByRole('group', { name: 'Board on the side stage' })
  const pressed = () => within(boards()).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)
  const resize = async (w: number, h: number) => {
    windowOf(w, h)
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
    })
  }

  it('the Dashboard first, then the Conditions boards in its place, remembered; below xxl the column shows the Dashboard', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
    windowOf(3440, 1440)
    await mountOn('cw')
    expect(document.documentElement.getAttribute('data-viewport')).toBe('xxl')
    await waitFor(() => expect(railEl()).not.toBeNull())
    expect(stage()!.dataset.stage).toBe('full')
    expect(pressed()).toEqual(['Dashboard'])
    expect(railEl()!.querySelectorAll('.dash-rail-col > .pane-frame')).toHaveLength(4)
    fireEvent.click(within(boards()).getByRole('button', { name: 'Conditions' }))
    await waitFor(() => expect(railEl()!.querySelector('.conditions-screen')).not.toBeNull())
    expect(pressed()).toEqual(['Conditions'])
    expect(railEl()!.querySelector('.dash-rail-col'), 'the Dashboard column stayed beside the Conditions board').toBeNull()
    // A free board, and not the page's main: the cockpit's frame is the one <main> on screen.
    const frame = railEl()!.querySelector<HTMLElement>('.conditions-screen .board-frame')!
    expect(frame.dataset.frame).toBe('free')
    expect(frame.tagName).toBe('DIV')
    expect(railEl()!.querySelector('main'), 'a <main> on the stage').toBeNull()
    expect(localStorage.getItem('nexus.stage.board')).toBe('conditions')
    // The Conditions screen's own record is untouched by the stage.
    expect(localStorage.getItem('nexus.conditions.boards'), 'the stage wrote the Conditions screen’s record').toBeNull()
    // Below xxl the narrow column shows the Dashboard; the pick waits for a wide window.
    await resize(1920, 1080)
    await waitFor(() => expect(stage()!.dataset.stage).toBe('narrow'))
    await waitFor(() => expect(railEl()!.querySelectorAll('.dash-rail-col > .pane-frame')).toHaveLength(4))
    expect(railEl()!.querySelector('.conditions-screen')).toBeNull()
    expect(localStorage.getItem('nexus.stage.board')).toBe('conditions')
    await resize(3440, 1440)
    await waitFor(() => expect(railEl()!.querySelector('.conditions-screen')).not.toBeNull())
    cleanup()
    await mountOn('cw')
    await waitFor(() => expect(railEl()!.querySelector('.conditions-screen'), 'the pick did not survive a relaunch').not.toBeNull())
  })

  it('a width of its own, apart from the narrow column’s, fitted into the window on load', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ phone: true }))
    localStorage.setItem('nexus.dashrail.width', '340')
    windowOf(3440, 1440)
    await mountOn('phone')
    await waitFor(() => expect(railEl()).not.toBeNull())
    // Unsized, the full stage is 32 % of the window.
    await waitFor(() => expect(railEl()!.style.getPropertyValue('--dash-rail-w')).toBe(`${Math.round(3440 * 0.32)}px`))
    await resize(1920, 1080)
    await waitFor(() => expect(railEl()!.style.getPropertyValue('--dash-rail-w')).toBe('340px'))
    cleanup()
    // A stored width past half the window is fitted to half, and the stored value is kept.
    localStorage.setItem('nexus.stage.width', '3000')
    windowOf(3440, 1440)
    await mountOn('phone')
    await waitFor(() => expect(railEl()!.style.getPropertyValue('--dash-rail-w')).toBe('1720px'))
    expect(localStorage.getItem('nexus.stage.width'), 'the fit rewrote the stored preference').toBe('3000')
  })

  it('a click on the stage’s Conditions board never selects a station app-wide', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
    localStorage.setItem('nexus.stage.board', 'conditions')
    windowOf(3440, 1440)
    await mountOn('cw')
    await waitFor(() => expect(railEl()!.querySelector('.conditions-screen')).not.toBeNull())
    const getout = await waitFor(() => {
      const r = [...railEl()!.querySelectorAll<HTMLElement>('.conditions-screen *')].find((x) => x.childElementCount === 0 && x.textContent === 'K1ABC')
      if (!r) throw new Error('no K1ABC row on the stage’s board')
      return r
    })
    vi.mocked(api.selectPeer).mockClear()
    fireEvent.click(getout)
    await act(async () => {})
    expect(api.selectPeer, 'a click on the stage selected a station app-wide').not.toHaveBeenCalled()
  })
})

describe('never on a window under the supported floor', () => {
  it('below md: no rail, no NOW bar switch, and the ⊞ row keeps the choice and says why (a cockpit with no box columns)', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ rtty: true }))
    pinScale100()
    windowOf(1024, 768) // pinned 100 % → 1024 effective px: sm
    await mountOn('rtty')
    expect(document.documentElement.getAttribute('data-viewport')).toBe('sm')
    expect(railEl(), 'the rail rendered below md').toBeNull()
    expect(shellMarked()).toBe(false)
    expect(nowSwitch(), 'the NOW bar offers a switch that would change nothing').toBeNull()
    const menu = openPanels()
    const row = within(menu).getByRole('checkbox', { name: 'Dashboard rail' }) as HTMLInputElement
    expect(row.checked, 'the choice was lost on a small window').toBe(true)
    expect(row.getAttribute('aria-describedby')).toBeTruthy()
    expect(menu.textContent).toContain('Needs a larger window')
  })
})

describe('on a window too small for the rail, its boxes stand in the cockpit’s columns', () => {
  // The operator's "They move into the columns" (2026-10-07): beside Phone, CW and JS8 (not FT, a board frame), below `md` the rail's
  // boxes stand at the foot of the column the cockpit's own boxes stand in until placed, until the window is wide
  // enough again; the record is never rewritten by a width. Their picker is the rail's; they carry no ✕ (a slot
  // closed there could come back only from the rail's own ⊞, which a window this size does not show).
  const SLOTS = { rail1: 'clock', rail2: 'spacewx', rail3: 'needed', rail4: 'getout' }
  const foldedIn = (main: string) =>
    [...document.querySelectorAll<HTMLElement>(`${main} .pane-frame[data-pane^="rail"]`)].map(
      (f) => `${f.dataset.pane}:${f.querySelector('[data-box]')?.getAttribute('data-box')}`,
    )
  const resize = async (w: number, h: number) => {
    windowOf(w, h)
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
    })
  }

  it('CW: at the foot of its board’s boxes, with no ✕; the NOW bar and the ⊞ row say so; the rail comes back on a larger window and folds again', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
    localStorage.setItem('nexus.dashrail.config', JSON.stringify({ slots: SLOTS }))
    pinScale100()
    windowOf(1024, 768)
    await mountOn('cw')
    expect(document.documentElement.getAttribute('data-viewport')).toBe('sm')
    expect(railEl(), 'the rail rendered below md').toBeNull()
    await waitFor(() => expect(foldedIn('main.board-frame[data-frame="cw"]')).toEqual(['rail1:clock', 'rail2:spacewx', 'rail3:neededBoard', 'rail4:getout']))
    const frames = [...document.querySelectorAll<HTMLElement>('main.board-frame[data-frame="cw"] .pane-frame[data-pane^="rail"]')]
    // CW stands in its board frame: the rail's boxes are at the foot of the board's boxes (the cockpitBoxes widget).
    const lead = frames[0].closest('.radio-frame-boxes')!
    expect(lead?.closest('[data-widget="cockpitBoxes"]'), 'not in the board’s boxes').not.toBeNull()
    expect(frames.every((f) => f.parentElement === lead), 'the boxes are spread over the board').toBe(true)
    expect([...lead.children].slice(-4), 'not at the foot of the boxes').toEqual(frames)
    for (const f of frames) expect(within(f).queryByRole('button', { name: /^Hide/ }), 'a folded box offers a ✕').toBeNull()
    expect(nowSwitch()?.getAttribute('aria-pressed'), 'the NOW bar does not offer the switch that moves them').toBe('true')
    const menu = openPanels()
    expect((within(menu).getByRole('checkbox', { name: 'Dashboard rail' }) as HTMLInputElement).checked).toBe(true)
    expect(menu.textContent).toContain('stand at the foot of this screen')
    fireEvent.click(document.body)
    // A larger window: the rail stands beside the cockpit again, and the columns let them go.
    await resize(1366, 768)
    await waitFor(() => expect(railEl()).not.toBeNull())
    expect(foldedIn('main.board-frame[data-frame="cw"]')).toEqual([])
    expect([...railEl()!.querySelectorAll<HTMLElement>('.dash-rail-col > .pane-frame')].map((f) => f.dataset.pane)).toEqual(['clock', 'spacewx', 'needed', 'getout'])
    await resize(1024, 768)
    await waitFor(() => expect(railEl()).toBeNull())
    expect(foldedIn('main.board-frame[data-frame="cw"]')).toHaveLength(4)
    expect(JSON.parse(localStorage.getItem('nexus.dashrail.config')!), 'a width rewrote the rail’s record').toEqual({ slots: SLOTS })
  })

  it('FT: its board takes no boxes, so below md the rail stays hidden beside it and none of its boxes stands in FT’s board', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ operate: true }))
    localStorage.setItem('nexus.dashrail.config', JSON.stringify({ slots: SLOTS }))
    pinScale100()
    windowOf(1024, 768)
    await mountOn('operate')
    const FT = '.operate-host:not([hidden]) main.board-frame[data-frame="ft"]'
    await waitFor(() => expect(document.querySelector(FT), 'the FT screen did not render').not.toBeNull())
    expect(document.documentElement.getAttribute('data-viewport')).toBe('sm')
    expect(railEl(), 'the rail rendered below md').toBeNull()
    expect(foldedIn(FT), 'a rail box stands in FT’s board').toEqual([])
    // A larger window: the rail stands beside FT again, its record as it was.
    await resize(1366, 768)
    await waitFor(() => expect(railEl()).not.toBeNull())
    expect(JSON.parse(localStorage.getItem('nexus.dashrail.config')!), 'a width rewrote the rail’s record').toEqual({ slots: SLOTS })
  })

  // The stage coming and going beside FT changes the FT frame's width (FT's board takes none of its boxes). What the
  // operator set in FT's panes must be what they set, by value, on both sides — none of it the pane's default, or a
  // reset would look the same.
  describe('FT keeps what the operator set in its panes, with the stage beside it and without', () => {
    const station = (call: string, snr: number, heardCount: number) => ({
      call, grid: 'EN52', snr, lastHeardSlot: 0, heardCount, presence: 'heard', worked: false,
    })
    const decode = (from: string, snr: number, freqHz: number) => ({
      from, snr, dtSec: 0.2, freqHz, message: `CQ ${from} FN31`, isCq: true, directedToMe: false, worked: false, tier: 'FT8', rv: 0,
    })
    const SNAP = {
      ...APP_SNAPSHOT,
      stations: [station('K1AAA', -20, 4), station('W2BBB', -5, 5), station('N3CCC', -12, 1)],
      // Heard in this order, so Time (the default) reads K1AAA, W2BBB, N3CCC.
      recentDecodes: [decode('K1AAA', -20, 900), decode('W2BBB', -5, 1700), decode('N3CCC', -12, 1300)],
    }
    const FT = '.operate-host:not([hidden]) main.board-frame[data-frame="ft"]'
    const ft = () => document.querySelector<HTMLElement>(FT)!
    const firstWord = (el: Element) => el.getAttribute('aria-label')?.split(/[ ,]/)[0]
    // Band Activity is the full decode window; Rx Frequency is the compact one, with no sort.
    const bandSort = () => ft().querySelector<HTMLSelectElement>('.operate-decodes:not(.compact) .od-sort select')!
    const bandRows = () => [...ft().querySelectorAll('.operate-decodes:not(.compact) .decode-row')].map(firstWord)
    const rosterSort = () => ft().querySelector('.operate-roster .or-th.active')?.textContent
    const rosterRows = () => [...ft().querySelectorAll('.operate-roster .or-row:not(.or-header)')].map(firstWord)
    const stations = () => ft().querySelector<HTMLElement>('.station-list')!
    const stationsChip = () => within(stations()).getAllByRole('tab').find((c) => c.getAttribute('aria-selected') === 'true')?.textContent
    const stationsSearch = () => within(stations()).getByRole('searchbox', { name: 'Search stations' }) as HTMLInputElement
    const stationsRows = () =>
      within(stations()).queryAllByTitle(/^Double-click to work /).map((el) => el.getAttribute('title')!.replace('Double-click to work ', ''))
    /** The stage shut and opened again from the global bar, checking `seen()` against what the operator set at each stop. */
    const across = async (seen: () => unknown, set: unknown) => {
      fireEvent.click(nowSwitch()!)
      await waitFor(() => expect(railEl()).toBeNull())
      expect(foldedIn(FT), 'with the stage shut').toEqual([])
      expect(seen(), 'with the stage shut').toEqual(set)
      fireEvent.click(nowSwitch()!)
      await waitFor(() => expect(railEl()).not.toBeNull())
      expect(seen(), 'back beside the stage').toEqual(set)
    }

    // App takes its snapshot from each of these, and the area sync and the mode assert run on load.
    const answer = (snap: unknown) => {
      for (const f of [api.getSnapshot, api.setArea, api.setOperatingMode]) vi.mocked(f).mockImplementation(async () => snap as never)
    }

    beforeEach(() => {
      answer(SNAP)
      localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ operate: true }))
      localStorage.setItem('nexus.dashrail.config', JSON.stringify({ slots: SLOTS }))
      windowOf(1366, 768)
    })
    afterEach(() => answer(APP_SNAPSHOT))

    it('Roster: the Call Roster’s sort and Band Activity’s', async () => {
      localStorage.setItem('nexus.operateLayout', 'roster')
      await mountOn('operate')
      await waitFor(() => expect(railEl()).not.toBeNull())
      await waitFor(() => expect(rosterRows()).toHaveLength(3))
      expect(rosterSort(), 'the Call Roster’s default').toBe('Need ▼')
      expect(bandSort().value, 'Band Activity’s default').toBe('time')
      // Call, then Call again: descending.
      fireEvent.click(within(ft().querySelector<HTMLElement>('.operate-roster')!).getByRole('button', { name: /^Call( [▲▼])?$/ }))
      fireEvent.click(within(ft().querySelector<HTMLElement>('.operate-roster')!).getByRole('button', { name: /^Call( [▲▼])?$/ }))
      fireEvent.change(bandSort(), { target: { value: 'snr' } })
      const seen = () => ({ roster: rosterSort(), rosterRows: rosterRows(), band: bandSort().value, bandRows: bandRows() })
      const set = { roster: 'Call ▼', rosterRows: ['W2BBB', 'N3CCC', 'K1AAA'], band: 'snr', bandRows: ['W2BBB', 'N3CCC', 'K1AAA'] }
      expect(seen(), 'the operator’s picks did not take').toEqual(set)
      await across(seen, set)
    })

    it('Classic: Band Activity’s sort, and the Stations list’s chip and search', async () => {
      localStorage.setItem('nexus.operateLayout', 'classic')
      await mountOn('operate')
      await waitFor(() => expect(railEl()).not.toBeNull())
      await waitFor(() => expect(stationsRows()).toHaveLength(3))
      expect(stationsChip(), 'the Stations list’s default').toBe('All')
      fireEvent.change(bandSort(), { target: { value: 'freq' } })
      fireEvent.click(within(stations()).getByRole('tab', { name: 'Beaconing' }))
      fireEvent.change(stationsSearch(), { target: { value: 'W2' } })
      const seen = () => ({ band: bandSort().value, bandRows: bandRows(), chip: stationsChip(), search: stationsSearch().value, rows: stationsRows() })
      const set = { band: 'freq', bandRows: ['K1AAA', 'N3CCC', 'W2BBB'], chip: 'Beaconing', search: 'W2', rows: ['W2BBB'] }
      expect(seen(), 'the operator’s picks did not take').toEqual(set)
      await across(seen, set)
    })
  })
})

describe('only beside an operating cockpit', () => {
  it.each([
    ['connect', 'dx'],
    ['chat', 'msg'],
    ['settings', 'dx'],
  ] as const)('%s: no rail, whatever is stored, and no switch', async (view, area) => {
    localStorage.setItem(
      'nexus.dashrail.sections',
      JSON.stringify(Object.fromEntries([...DASH_RAIL_SECTIONS, 'connect', 'chat', 'settings'].map((s) => [s, true]))),
    )
    await mountOn(view, area)
    expect(railEl()).toBeNull()
    expect(nowSwitch()).toBeNull()
  })
})

describe('a click in the rail never changes the station the cockpit is working', () => {
  it('a Getting Out row selects inside the rail only — no app-wide select, which a CW macro would send', async () => {
    localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
    // The Selection box in the top slot, so the rail's own selection is visible.
    localStorage.setItem(
      'nexus.dashrail.config',
      JSON.stringify({ slots: { rail1: 'selection', rail2: 'bandTiles', rail3: 'spacewx', rail4: 'getout' } }),
    )
    await mountOn('cw')
    const rail = railEl()!
    await waitFor(() => expect(within(rail).getByText('K1ABC')).toBeTruthy())
    vi.mocked(api.selectPeer).mockClear()
    fireEvent.click(within(rail).getByText('K1ABC'))
    await act(async () => {})
    expect(api.selectPeer, 'a click in the rail selected a station app-wide').not.toHaveBeenCalled()
    expect(rail.querySelector('[data-pane="selection"] .cs-call')?.textContent).toBe('K1ABC')
  })

  it('a Spots row selects inside the rail too, then works the spot through the board’s own Work, keying nothing', async () => {
    // A row click on the Spots board is a select and a Work. In the rail the select is the rail's own;
    // the Work is the board's (a QSY and its cockpit), after which that cockpit arms the station it
    // was handed, as a Work from every board does.
    const K1CW = {
      call: 'K1CW', entity: 'United States', zone: 5, state: null, band: '20m', freqMhz: 14.025, mode: 'CW',
      submode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: '', licensed: true, spotterLocal: true,
    }
    vi.mocked(api.getAllSpots).mockResolvedValue([K1CW] as unknown as Awaited<ReturnType<typeof api.getAllSpots>>)
    try {
      localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
      localStorage.setItem(
        'nexus.dashrail.config',
        JSON.stringify({ slots: { rail1: 'selection', rail2: 'spots', rail3: 'spacewx', rail4: 'getout' } }),
      )
      await mountOn('cw')
      const rail = railEl()!
      const row = await waitFor(() => {
        const r = [...rail.querySelectorAll<HTMLElement>('[data-pane="spots"] .sp-row')].find(
          (x) => x.querySelector('.np-call')?.textContent === 'K1CW',
        )
        if (!r) throw new Error('the rail’s Spots box does not list the spot')
        return r
      })
      // The transmit verbs a Work could reach; a switch keys only when set ON (a release is a `false`).
      const VERBS = ['sendCw', 'atuTune', 'callStation', 'startCq', 'startRunning'] as const
      const SWITCHES = ['setPtt', 'setTune', 'setTxEnabled'] as const
      for (const fn of [api.selectPeer, api.workSpot, ...VERBS.map((v) => api[v]), ...SWITCHES.map((v) => api[v])]) {
        vi.mocked(fn).mockClear()
      }
      await act(async () => {
        fireEvent.click(row)
      })
      await waitFor(() => expect(api.workSpot).toHaveBeenCalled())
      await act(async () => {})
      expect(document.querySelector('.view-crash'), 'the cockpit the Work opened crashed').toBeNull()
      expect(vi.mocked(api.workSpot).mock.calls, 'the Work is not the board’s own').toEqual([['cw', 14.025, '20m', 'K1CW', undefined]])
      const worked = vi.mocked(api.workSpot).mock.invocationCallOrder[0]
      expect(
        vi.mocked(api.selectPeer).mock.invocationCallOrder.filter((n) => n < worked),
        'the click selected the station app-wide',
      ).toEqual([])
      expect(rail.querySelector('[data-pane="selection"] .cs-call')?.textContent, 'the rail’s own selection').toBe('K1CW')
      expect(row.classList.contains('selected'), 'the rail’s Spots box marks the row it selected').toBe(true)
      for (const v of VERBS) expect(api[v], `the Work keyed through ${v}`).not.toHaveBeenCalled()
      for (const v of SWITCHES) {
        expect(vi.mocked(api[v]).mock.calls.filter(([on]) => on === true), `the Work turned ${v} on`).toEqual([])
      }
    } finally {
      vi.mocked(api.getAllSpots).mockImplementation(async () => [])
    }
  })

  it('a Needed row selects inside the rail too, then works the need through the board’s own Work, keying nothing', async () => {
    // The Needed board's row click is the Spots board's: a select and a Work. In the rail the select is
    // the rail's own; the Work is the board's (handleWorkNeeded: a QSY and its cockpit).
    const K1CW = {
      call: 'K1CW', entity: 'United States', band: '20m', zone: 5, tags: ['NewBand'], priority: 50,
      headline: 'New band — United States 20m', mode: 'CW', freqMhz: 14.025,
    }
    vi.mocked(api.getNeedAlerts).mockResolvedValue([K1CW] as unknown as Awaited<ReturnType<typeof api.getNeedAlerts>>)
    try {
      localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
      localStorage.setItem(
        'nexus.dashrail.config',
        JSON.stringify({ slots: { rail1: 'clock', rail2: 'needed', rail3: 'spacewx', rail4: 'getout' } }),
      )
      await mountOn('cw')
      const rail = railEl()!
      const row = await waitFor(() => {
        const r = [...rail.querySelectorAll<HTMLElement>('[data-pane="needed"] .np-row')].find((x) =>
          x.querySelector('.np-call')?.textContent?.includes('K1CW'),
        )
        if (!r) throw new Error('the rail’s Needed box does not list the need')
        return r
      })
      const VERBS = ['sendCw', 'atuTune', 'callStation', 'startCq', 'startRunning'] as const
      const SWITCHES = ['setPtt', 'setTune', 'setTxEnabled'] as const
      for (const fn of [api.selectPeer, api.workSpot, ...VERBS.map((v) => api[v]), ...SWITCHES.map((v) => api[v])]) {
        vi.mocked(fn).mockClear()
      }
      await act(async () => {
        fireEvent.click(row)
      })
      await waitFor(() => expect(api.workSpot).toHaveBeenCalled())
      await act(async () => {})
      expect(document.querySelector('.view-crash'), 'the cockpit the Work opened crashed').toBeNull()
      expect(vi.mocked(api.workSpot).mock.calls, 'the Work is not the board’s own').toEqual([['cw', 14.025, '20m', 'K1CW', undefined]])
      const worked = vi.mocked(api.workSpot).mock.invocationCallOrder[0]
      expect(
        vi.mocked(api.selectPeer).mock.invocationCallOrder.filter((n) => n < worked),
        'the click selected the station app-wide',
      ).toEqual([])
      expect(row.classList.contains('selected'), 'the rail’s Needed box marks the row it selected').toBe(true)
      for (const v of VERBS) expect(api[v], `the Work keyed through ${v}`).not.toHaveBeenCalled()
      for (const v of SWITCHES) {
        expect(vi.mocked(api[v]).mock.calls.filter(([on]) => on === true), `the Work turned ${v} on`).toEqual([])
      }
    } finally {
      vi.mocked(api.getNeedAlerts).mockImplementation(async () => [])
    }
  })

  it('a POTA / SOTA box’s HUNT tags the hunt and works the activator through the board’s own path, keying nothing', async () => {
    const K9ABC = {
      program: 'POTA', reference: 'US-1000', name: 'Test park', activator: 'K9ABC', freqKhz: 14285, mode: 'SSB',
      spotter: null, comment: null, grid: null, newPark: false, bandOpen: false, huntedToday: false,
    }
    vi.mocked(api.getOtaSpots).mockImplementation((async (program: string) => (program === 'POTA' ? [K9ABC] : [])) as never)
    try {
      localStorage.setItem('nexus.dashrail.sections', JSON.stringify({ cw: true }))
      localStorage.setItem(
        'nexus.dashrail.config',
        JSON.stringify({ slots: { rail1: 'clock', rail2: 'pota', rail3: 'spacewx', rail4: 'getout' } }),
      )
      await mountOn('cw')
      const hunt = await waitFor(() => within(railEl()!).getByRole('button', { name: 'Hunt K9ABC' }))
      for (const fn of [api.selectPeer, api.workSpot, api.setHuntTarget, api.setPtt, api.setTxEnabled]) vi.mocked(fn).mockClear()
      await act(async () => {
        fireEvent.click(hunt)
      })
      await waitFor(() => expect(api.workSpot).toHaveBeenCalled())
      expect(vi.mocked(api.setHuntTarget).mock.calls, 'the hunt was not tagged as the board tags it').toEqual([['K9ABC', 'POTA', 'US-1000']])
      expect(vi.mocked(api.workSpot).mock.calls, 'the QSY is not the board’s own').toEqual([['phone', 14.285, '20m', 'K9ABC', undefined]])
      for (const v of ['setPtt', 'setTxEnabled'] as const) {
        expect(vi.mocked(api[v]).mock.calls.filter(([on]) => on === true), `the hunt turned ${v} on`).toEqual([])
      }
    } finally {
      vi.mocked(api.getOtaSpots).mockImplementation(async () => [])
    }
  })
})
