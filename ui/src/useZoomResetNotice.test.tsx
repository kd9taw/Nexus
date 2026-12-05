// @vitest-environment jsdom
//
// THE ONE-TIME ZOOM RESET (useZoomResetNotice.tsx). The redesigned layout is made for the window at
// 100 %, so UI scale settings chosen on the previous layout now draw everything the wrong size. Once, on
// the first launch of this layout, an install that was in use before and has any setting of the UI
// scale group (Manual pin, Auto maximum, the scaled-display rule) that is not a new install's gets those
// settings put back to a new install's, with a notice that names what changed and one button that gives
// every setting back.
//
// Held here, with the real `useScale` and the notice as App draws it: the defaults are the code's own; each
// field alone brings the reset on, is named, is reset, and is restored by Keep; the reset and the notice
// happen once; neither button, nor closing the notice, nor a relaunch brings it back; it waits for the
// next launch (without resetting) while on the air or in a running contest; an install at the defaults
// or a fresh one is never touched; Shrink to fit, a 100 % pin and a maximum the display seeded are never
// counted or reset, and a maximum other than the seed goes back to the seed; the station is judged as it
// was when first known, however late the display answers; and the reset waits for AppShell's word on
// the welcome screen: where the welcome opened at this launch the reset is made as it is raised and its
// lines are the welcome's (with Keep), never a second dialog, and it is never made with nothing said.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { dpiSeedCap, useScale } from './useScale'
import { FRESH_SCALE_GROUP, scaleChanges, useZoomResetNotice, zoomResetPlan, type WelcomeAtLaunch } from './useZoomResetNotice'
import { EN } from './i18n'

const MODE_KEY = 'nexus-ui-scale-mode'
const CAP_KEY = 'nexus-ui-scale-cap'
const SHRINK_KEY = 'nexus-ui-scale-shrink'
const FIT_KEY = 'nexus-ui-scale-fit-rule'
const DONE_KEY = 'nexus.shell.zoomResetDone'
const USED_KEY = 'nexus.features.wizardSeen'
const MOVED_SEEN_KEY = 'nexus.shell.movedSeen'

function setWin(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
}

interface Station {
  ready?: boolean
  onAir?: boolean
  contestRunning?: boolean
  welcome?: WelcomeAtLaunch
}
/** The app's own wiring: the scale, and the notice among the overlays. */
function Harness({ ready = true, onAir = false, contestRunning = false, welcome = 'none' }: Station) {
  const s = useScale()
  const { notice, told } = useZoomResetNotice({
    ready,
    onAir,
    contestRunning,
    welcome,
    mode: s.mode,
    cap: s.cap,
    fitRule: s.fitRule,
    setMode: s.setMode,
    setCap: s.setCap,
    setFitRule: s.setFitRule,
  })
  return (
    <>
      <output data-testid="scale">{s.scale}</output>
      <output data-testid="mode">{String(s.mode)}</output>
      <output data-testid="cap">{s.cap}</output>
      <output data-testid="shrink">{String(s.shrink)}</output>
      <output data-testid="fit">{String(s.fitRule)}</output>
      {/* What the welcome screen draws: the lines, and Keep. */}
      {told && (
        <div data-testid="told">
          {told.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
          <button type="button" onClick={told.keep}>
            welcome-keep
          </button>
        </div>
      )}
      {notice}
    </>
  )
}
/** One launch: a fresh mount reading what the last one stored. Lets the scale's first frame run. */
async function launch(station: Station = {}) {
  const r = render(<Harness {...station} />)
  await act(async () => {
    await new Promise((res) => requestAnimationFrame(() => res(null)))
  })
  return r
}
const scale = () => Number(screen.getByTestId('scale').textContent)
const mode = () => screen.getByTestId('mode').textContent
const cap = () => Number(screen.getByTestId('cap').textContent)
const shrink = () => screen.getByTestId('shrink').textContent
const fit = () => screen.getByTestId('fit').textContent
/** What the welcome was given to tell: null, or the lines. */
const told = () => {
  const el = screen.queryByTestId('told')
  return el ? [...el.querySelectorAll('p')].map((p) => p.textContent ?? '') : null
}

const INTRO = EN['settings.workspace.scale.reset.intro']
const PIN = (from: number) => `Manual ${from}% is now Auto`
const CAP = (from: number, to = 100) => `Max scale ${from}% is now ${to}%`
const FIT = 'On a scaled display is now Auto'
const KEEP = { name: 'Keep my old settings' }
const OK = { name: 'OK' }
/** The notice on screen: null, or the lines of what changed. */
function noticed(): string[] | null {
  const d = screen.queryByRole('dialog', { name: EN['settings.workspace.scale.reset.title'] })
  if (!d) return null
  expect(d.textContent).toContain(INTRO)
  return [...d.querySelectorAll('li')].map((li) => li.textContent ?? '')
}
const quit = () => cleanup()
/** The desktop app, where the scaled-display rule exists (useScale.ts `scaledRuleApplies`); its display
 *  answers with `physicalDpi` (null: Windows, macOS, or no answer), never answers (`'silent'`), or
 *  answers when the test calls `answer` (`'late'`). */
let answer: (physicalDpi: number | null) => Promise<void> = async () => {}
function desktop(on: boolean, physicalDpi: number | null | 'silent' | 'late' = null) {
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown }
  const metrics =
    physicalDpi === 'silent'
      ? new Promise(() => {})
      : physicalDpi === 'late'
        ? new Promise((res) => {
            answer = (dpi) =>
              act(async () => {
                res({ physicalDpi: dpi, scaleFactor: 1 })
                await new Promise((r) => requestAnimationFrame(() => r(null)))
              })
          })
        : Promise.resolve({ physicalDpi, scaleFactor: 1 })
  if (on) w.__TAURI_INTERNALS__ = { invoke: (cmd: string) => (cmd === 'display_metrics' ? metrics : Promise.resolve(null)) }
  else delete w.__TAURI_INTERNALS__
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  // A 1080p window: its comfort ceiling is 125 %, so a 110 % pin is applied as stored.
  setWin(1920, 1080)
})
afterEach(() => {
  quit()
  desktop(false)
  setWin(1024, 768)
})

/** An install that was set up under the previous layout, with this stored scale, whose operator has
 *  read the welcome at an earlier launch (unless `movedSeen` is false: it opens at this launch). */
function usedBefore(stored: { mode?: string; cap?: string; shrink?: string; fit?: string; movedSeen?: boolean } = {}) {
  localStorage.setItem(USED_KEY, '1')
  if (stored.movedSeen !== false) localStorage.setItem(MOVED_SEEN_KEY, '1')
  if (stored.mode != null) localStorage.setItem(MODE_KEY, stored.mode)
  if (stored.cap != null) localStorage.setItem(CAP_KEY, stored.cap)
  if (stored.shrink != null) localStorage.setItem(SHRINK_KEY, stored.shrink)
  if (stored.fit != null) localStorage.setItem(FIT_KEY, stored.fit)
}

describe('the rule', () => {
  const fresh = { done: false, usedBefore: true, contestRunning: false, onAir: false, ...FRESH_SCALE_GROUP }
  const base = { ...fresh, mode: 110 as const }

  it('a new install is Auto, maximum 100 %, Shrink to fit off, scaled display Auto: what an empty store reads as', async () => {
    expect(FRESH_SCALE_GROUP).toEqual({ mode: 'auto', cap: 100, fitRule: 'scaled' })
    desktop(true)
    await launch()
    expect({ mode: mode(), cap: cap(), shrink: shrink(), fitRule: fit() }).toEqual({ mode: 'auto', cap: 100, shrink: 'false', fitRule: 'scaled' })
    expect(scaleChanges(FRESH_SCALE_GROUP)).toEqual([])
  })

  it('each setting of the group brings the reset on by itself, and is named', () => {
    expect(zoomResetPlan(base)).toEqual({ changes: [{ field: 'pin', from: 110 }] })
    expect(zoomResetPlan({ ...fresh, mode: 85 })).toEqual({ changes: [{ field: 'pin', from: 85 }] })
    expect(zoomResetPlan({ ...fresh, cap: 125 })).toEqual({ changes: [{ field: 'cap', from: 125 }] })
    expect(zoomResetPlan({ ...fresh, fitRule: 'classic' })).toEqual({ changes: [{ field: 'fit' }] })
  })

  it('names every setting that differs, in the order Settings shows them', () => {
    expect(zoomResetPlan({ ...fresh, mode: 110, cap: 150, fitRule: 'classic' })).toEqual({
      changes: [{ field: 'pin', from: 110 }, { field: 'cap', from: 150 }, { field: 'fit' }],
    })
    // A maximum behind a pin is still a setting that is not a new install's.
    expect(zoomResetPlan({ ...fresh, mode: 100, cap: 150 })).toEqual({ changes: [{ field: 'cap', from: 150 }] })
  })

  it('leaves the defaults alone, a lone 100 % pin, a browser with no scaled-display rule, and a fresh install: each marked done', () => {
    expect(zoomResetPlan(fresh)).toBe('mark')
    expect(zoomResetPlan({ ...fresh, mode: 100 })).toBe('mark')
    expect(zoomResetPlan({ ...fresh, fitRule: undefined })).toBe('mark')
    expect(zoomResetPlan({ ...base, cap: 150, usedBefore: false })).toBe('mark')
  })

  it("a maximum the display seeded is a new install's on that display: not a change; any other maximum is", () => {
    expect(zoomResetPlan({ ...fresh, cap: 150, seedCap: 150 })).toBe('mark')
    expect(zoomResetPlan({ ...fresh, cap: 125, seedCap: 150 })).toEqual({ changes: [{ field: 'cap', from: 125 }] })
    expect(zoomResetPlan({ ...fresh, cap: 150, seedCap: null })).toEqual({ changes: [{ field: 'cap', from: 150 }] })
    // The seed is judged alone: a pin beside it is still reset, the seeded maximum is not.
    expect(zoomResetPlan({ ...fresh, mode: 110, cap: 150, seedCap: 150 })).toEqual({ changes: [{ field: 'pin', from: 110 }] })
  })

  it('waits while on the air or in a running contest, and does nothing once done', () => {
    for (const differs of [{ mode: 110 as const }, { cap: 125 as const }, { fitRule: 'classic' as const }]) {
      expect(zoomResetPlan({ ...fresh, ...differs, onAir: true })).toBe('wait')
      expect(zoomResetPlan({ ...fresh, ...differs, contestRunning: true })).toBe('wait')
      expect(zoomResetPlan({ ...fresh, ...differs, done: true })).toBe('skip')
    }
    // At the defaults there is nothing to wait for.
    expect(zoomResetPlan({ ...fresh, onAir: true })).toBe('mark')
  })
})

describe('the first launch of the new layout', () => {
  it('resets a 110 % pin to Auto at 100 % and says so, once, with Keep and OK', async () => {
    usedBefore({ mode: '110' })
    await launch()
    expect(scale()).toBe(100)
    expect(mode()).toBe('auto')
    expect(localStorage.getItem(MODE_KEY)).toBe('auto')
    expect(noticed()).toEqual([PIN(110)])
    expect(INTRO).toBe('The new layout fits your screen at 100%, so your UI scale settings were put back to the defaults:')
    expect(screen.getByRole('button', KEEP)).toBeTruthy()
    // The keyboard starts on OK, so Enter leaves the reset in place.
    expect(document.activeElement).toBe(screen.getByRole('button', OK))
  })

  it('resets a raised Auto maximum the same way, and leaves no pin behind', async () => {
    usedBefore({ mode: 'auto', cap: '125' })
    await launch()
    expect(scale()).toBe(100)
    expect(cap()).toBe(100)
    expect(localStorage.getItem(CAP_KEY)).toBe('100')
    expect(noticed()).toEqual([CAP(125)])
  })

  it('Keep restores the old scale at once, and it is not asked again', async () => {
    usedBefore({ mode: '110' })
    await launch()
    fireEvent.click(screen.getByRole('button', KEEP))
    expect(scale()).toBe(110)
    expect(mode()).toBe('110')
    expect(localStorage.getItem(MODE_KEY)).toBe('110')
    expect(noticed()).toBeNull()
    quit()
    await launch()
    expect(scale()).toBe(110)
    expect(noticed()).toBeNull()
  })

  it('Keep restores a raised Auto maximum too', async () => {
    // A 1440p window, which Auto fills to 125 % under that maximum.
    setWin(2560, 1440)
    usedBefore({ mode: 'auto', cap: '125' })
    await launch()
    fireEvent.click(screen.getByRole('button', KEEP))
    // Auto fits on the next frame.
    await act(async () => {
      await new Promise((res) => requestAnimationFrame(() => res(null)))
    })
    expect(mode()).toBe('auto')
    expect(cap()).toBe(125)
    expect(scale()).toBe(125)
  })

  it("leaves the tester's working setup alone (Auto, maximum 100 %, Shrink to fit on, scaled display Auto): marked done, untouched, no notice", async () => {
    desktop(true)
    usedBefore({ mode: 'auto', cap: '100', shrink: 'on', fit: 'scaled' })
    await launch()
    expect(noticed()).toBeNull()
    expect(localStorage.getItem(DONE_KEY)).toBe('1')
    expect({ mode: mode(), cap: cap(), shrink: shrink(), fit: fit() }).toEqual({ mode: 'auto', cap: 100, shrink: 'true', fit: 'scaled' })
    expect([MODE_KEY, CAP_KEY, SHRINK_KEY, FIT_KEY].map((k) => localStorage.getItem(k))).toEqual(['auto', '100', 'on', 'scaled'])
  })

  it('never turns Shrink to fit off, even when another setting is reset, and never names it', async () => {
    usedBefore({ mode: '110', shrink: 'on' })
    await launch()
    expect(mode()).toBe('auto')
    expect(shrink()).toBe('true')
    expect(localStorage.getItem(SHRINK_KEY)).toBe('on')
    expect(noticed()).toEqual([PIN(110)])
  })

  it('resets the scaled-display rule alone, names it, and Keep turns it back off', async () => {
    desktop(true)
    usedBefore({ fit: 'classic' })
    await launch()
    expect(fit()).toBe('scaled')
    expect(localStorage.getItem(FIT_KEY)).toBe('scaled')
    expect(noticed()).toEqual([FIT])
    fireEvent.click(screen.getByRole('button', KEEP))
    expect(fit()).toBe('classic')
    expect(localStorage.getItem(FIT_KEY)).toBe('classic')
  })

  it('resets the whole group together, names all three, and Keep restores every one exactly', async () => {
    desktop(true)
    setWin(2560, 1440)
    usedBefore({ mode: '110', cap: '150', shrink: 'on', fit: 'classic' })
    await launch()
    // Auto fits on the next frame.
    await act(async () => {
      await new Promise((res) => requestAnimationFrame(() => res(null)))
    })
    expect({ mode: mode(), cap: cap(), shrink: shrink(), fit: fit(), scale: scale() }).toEqual({ mode: 'auto', cap: 100, shrink: 'true', fit: 'scaled', scale: 100 })
    expect(noticed()).toEqual([PIN(110), CAP(150), FIT])
    fireEvent.click(screen.getByRole('button', KEEP))
    expect({ mode: mode(), cap: cap(), shrink: shrink(), fit: fit(), scale: scale() }).toEqual({ mode: '110', cap: 150, shrink: 'true', fit: 'classic', scale: 110 })
    expect([MODE_KEY, CAP_KEY, SHRINK_KEY, FIT_KEY].map((k) => localStorage.getItem(k))).toEqual(['110', '150', 'on', 'classic'])
    quit()
    await launch()
    expect(noticed()).toBeNull()
    expect({ mode: mode(), cap: cap(), shrink: shrink(), fit: fit() }).toEqual({ mode: '110', cap: 150, shrink: 'true', fit: 'classic' })
  })

  it('a 100 % pin is left pinned when another setting is reset: it already draws at 100 %', async () => {
    usedBefore({ mode: '100', cap: '125' })
    await launch()
    expect(mode()).toBe('100')
    expect(localStorage.getItem(MODE_KEY)).toBe('100')
    expect(cap()).toBe(100)
    expect(noticed()).toEqual([CAP(125)])
    fireEvent.click(screen.getByRole('button', KEEP))
    expect(mode()).toBe('100')
    expect(cap()).toBe(125)
  })

  describe("a dense Linux display, where a new install's maximum is the DPI seed", () => {
    // A 12-inch 1080p panel class: 150 dpi with devicePixelRatio 1 seeds 150 %.
    const DPI = 150
    const SEED = dpiSeedCap(DPI, 1)!
    it('the seed for this display is above 100', () => {
      expect(SEED).toBe(150)
      expect(window.devicePixelRatio || 1).toBe(1)
    })

    it('a seeded maximum with nothing else changed is marked done and left as it is', async () => {
      desktop(true, DPI)
      usedBefore({ mode: 'auto', cap: String(SEED) })
      await launch()
      expect(noticed()).toBeNull()
      expect(localStorage.getItem(DONE_KEY)).toBe('1')
      expect(cap()).toBe(SEED)
      expect(localStorage.getItem(CAP_KEY)).toBe(String(SEED))
    })

    it('a pin beside the seeded maximum is reset, the maximum is not', async () => {
      desktop(true, DPI)
      usedBefore({ mode: '110', cap: String(SEED) })
      await launch()
      expect(noticed()).toEqual([PIN(110)])
      expect(mode()).toBe('auto')
      expect(cap()).toBe(SEED)
    })

    it("a maximum other than this display's seed is reset to the seed, not to 100, and Keep gives it back", async () => {
      desktop(true, DPI)
      usedBefore({ cap: '175' })
      await launch()
      expect(noticed()).toEqual([CAP(175, SEED)])
      expect(cap()).toBe(SEED)
      expect(localStorage.getItem(CAP_KEY)).toBe(String(SEED))
      fireEvent.click(screen.getByRole('button', KEEP))
      expect(cap()).toBe(175)
      expect(localStorage.getItem(CAP_KEY)).toBe('175')
    })

    it('on a display that seeds nothing (Windows, macOS, no answer) the same maximum is reset', async () => {
      desktop(true, null)
      usedBefore({ cap: String(SEED) })
      await launch()
      expect(noticed()).toEqual([CAP(SEED)])
      expect(cap()).toBe(100)
    })

    it('decides nothing until the display has answered', async () => {
      desktop(true, 'silent')
      usedBefore({ cap: String(SEED) })
      await launch()
      expect(noticed()).toBeNull()
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      expect(cap()).toBe(SEED)
    })
  })

  describe('one dialog: told in the welcome screen where it opened, and never a reset with nothing said', () => {
    it('where the welcome opens at this launch, the reset is made as it is raised and the lines are the welcome\'s: no notice', async () => {
      usedBefore({ mode: '110', movedSeen: false })
      await launch({ welcome: 'open' })
      expect(mode()).toBe('auto')
      expect(localStorage.getItem(DONE_KEY)).toBe('1')
      expect(noticed()).toBeNull()
      expect(told()).toEqual([PIN(110)])
    })

    it('Keep, in the welcome, gives every setting back at once, and its lines go', async () => {
      usedBefore({ mode: '110', cap: '150', fit: 'classic', movedSeen: false })
      desktop(true)
      await launch({ welcome: 'open' })
      expect(told()).toEqual([PIN(110), CAP(150), FIT])
      fireEvent.click(screen.getByRole('button', { name: 'welcome-keep' }))
      expect([mode(), cap(), fit()]).toEqual(['110', 150, 'classic'])
      expect(told()).toBeNull()
      expect(noticed()).toBeNull()
    })

    it('the welcome closing leaves the defaults, takes its lines with it, and no notice follows', async () => {
      usedBefore({ mode: '110', movedSeen: false })
      const r = await launch({ welcome: 'open' })
      r.rerender(<Harness welcome="closed" />)
      expect(told()).toBeNull()
      expect(noticed()).toBeNull()
      expect(mode()).toBe('auto')
      quit()
      await launch()
      expect(noticed()).toBeNull()
      expect(mode()).toBe('auto')
    })

    it('until AppShell has said whether the welcome opened, nothing is reset', async () => {
      usedBefore({ mode: '110' })
      const r = await launch({ welcome: 'deciding' })
      expect(scale()).toBe(110)
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      r.rerender(<Harness welcome="none" />)
      expect(mode()).toBe('auto')
      expect(noticed()).toEqual([PIN(110)])
      expect(told()).toBeNull()
    })

    it('quitting before AppShell has said resets nothing; the next launch resets and says so', async () => {
      usedBefore({ mode: '110' })
      await launch({ welcome: 'deciding' })
      quit()
      expect(localStorage.getItem(MODE_KEY)).toBe('110')
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      await launch()
      expect(scale()).toBe(100)
      expect(noticed()).toEqual([PIN(110)])
    })

    it('an over begun while it waited for AppShell resets nothing in this launch; the next launch asks', async () => {
      usedBefore({ mode: '110', movedSeen: false })
      const r = await launch({ welcome: 'deciding' })
      r.rerender(<Harness welcome="deciding" onAir />)
      r.rerender(<Harness welcome="none" onAir />)
      expect(scale()).toBe(110)
      expect(noticed()).toBeNull()
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      r.rerender(<Harness welcome="none" />)
      expect(scale()).toBe(110)
      expect(noticed()).toBeNull()
      quit()
      await launch()
      expect(scale()).toBe(100)
      expect(noticed()).toEqual([PIN(110)])
    })

    it('the welcome closed before the display has answered: the reset has its own notice, never silence', async () => {
      desktop(true, 'late')
      usedBefore({ cap: '150', movedSeen: false })
      const r = await launch({ welcome: 'open' })
      expect(told()).toBeNull()
      r.rerender(<Harness welcome="closed" />)
      await answer(null)
      expect(cap()).toBe(100)
      expect(told()).toBeNull()
      expect(noticed()).toEqual([CAP(150)])
    })

    it('where the welcome was read at an earlier launch, the notice opens at once', async () => {
      usedBefore({ mode: '110' })
      await launch()
      expect(noticed()).toEqual([PIN(110)])
    })
  })

  for (const how of ['OK', 'closing the notice', 'quitting with it still up'] as const) {
    it(`never runs twice: after ${how}, a later scale of the operator's own is left alone`, async () => {
      usedBefore({ mode: '110' })
      await launch()
      if (how === 'OK') fireEvent.click(screen.getByRole('button', OK))
      if (how === 'closing the notice') fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
      if (how !== 'quitting with it still up') expect(noticed()).toBeNull()
      expect(localStorage.getItem(DONE_KEY)).toBe('1')
      expect(scale()).toBe(100)
      quit()
      if (how === 'quitting with it still up') {
        // Never answered, so told again, and not made again: the scale stays where the reset put it.
        await launch()
        expect(noticed()).toEqual([PIN(110)])
        expect(scale()).toBe(100)
        fireEvent.click(screen.getByRole('button', OK))
        quit()
      }
      // The operator picks 125 % on the new layout, in Settings.
      localStorage.setItem(MODE_KEY, '125')
      await launch()
      expect(scale()).toBe(125)
      expect(noticed()).toBeNull()
    })
  }

  for (const [why, station] of [['on the air', { onAir: true }], ['in a running contest', { contestRunning: true }]] as const) {
    it(`waits for the next launch while ${why}: no reset and no notice now, both then`, async () => {
      usedBefore({ mode: '110' })
      const r = await launch(station)
      expect(scale()).toBe(110)
      expect(noticed()).toBeNull()
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      // The over ends: still nothing in this launch.
      r.rerender(<Harness />)
      expect(scale()).toBe(110)
      expect(noticed()).toBeNull()
      quit()
      await launch()
      expect(scale()).toBe(100)
      expect(noticed()).toEqual([PIN(110)])
    })
  }

  describe('the station as first known holds, however late the display answers', () => {
    it('on the air at the first snapshot, an answer that comes after the over ends resets nothing in this launch', async () => {
      desktop(true, 'late')
      usedBefore({ cap: '150' })
      const r = await launch({ onAir: true })
      r.rerender(<Harness />)
      await answer(null)
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      expect(cap()).toBe(150)
      expect(noticed()).toBeNull()
    })

    it('the welcome not opened because the station was on the air: no silent reset after the over ends', async () => {
      desktop(true, 'late')
      usedBefore({ cap: '150', movedSeen: false })
      // AppShell decided on its first snapshot (on the air) and did not open the welcome.
      const r = await launch({ onAir: true, welcome: 'none' })
      r.rerender(<Harness welcome="none" />)
      await answer(null)
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      expect(cap()).toBe(150)
      expect(noticed()).toBeNull()
    })

    it('off the air at the first snapshot, a late answer brings the reset and its notice in this launch', async () => {
      desktop(true, 'late')
      usedBefore({ cap: '150' })
      await launch()
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      expect(cap()).toBe(150)
      await answer(null)
      expect(localStorage.getItem(DONE_KEY)).toBe('1')
      expect(cap()).toBe(100)
      expect(noticed()).toEqual([CAP(150)])
    })
  })

  it('decides when the station is first known, not before', async () => {
    usedBefore({ mode: '110' })
    const r = await launch({ ready: false })
    expect(scale()).toBe(110)
    expect(noticed()).toBeNull()
    r.rerender(<Harness ready onAir />)
    expect(scale()).toBe(110)
    expect(localStorage.getItem(DONE_KEY)).toBeNull()
  })

  it('leaves an install already at 100 % untouched, without a word, for good', async () => {
    usedBefore({ mode: '100' })
    await launch()
    expect(mode()).toBe('100')
    expect(noticed()).toBeNull()
    expect(localStorage.getItem(DONE_KEY)).toBe('1')
    quit()
    localStorage.clear()
    usedBefore()
    await launch()
    expect(mode()).toBe('auto')
    expect(localStorage.getItem(CAP_KEY)).toBeNull()
    expect(noticed()).toBeNull()
    expect(localStorage.getItem(DONE_KEY)).toBe('1')
  })

  it('leaves a fresh install untouched, and a scale it picks later too', async () => {
    await launch()
    expect(noticed()).toBeNull()
    expect(localStorage.getItem(DONE_KEY)).toBe('1')
    expect(localStorage.getItem(MODE_KEY)).toBeNull()
    expect(localStorage.getItem(CAP_KEY)).toBeNull()
    quit()
    // The wizard is finished and the operator picks 110 %.
    usedBefore({ mode: '110' })
    await launch()
    expect(scale()).toBe(110)
    expect(noticed()).toBeNull()
  })

  it('is the main window\'s: a pop-out neither resets nor marks', async () => {
    usedBefore({ mode: '110' })
    window.history.replaceState(null, '', '/?panel=waterfall')
    await launch()
    expect(localStorage.getItem(MODE_KEY)).toBe('110')
    expect(localStorage.getItem(DONE_KEY)).toBeNull()
    expect(noticed()).toBeNull()
  })

  it('does nothing where the done mark cannot be stored, rather than reset on every launch', async () => {
    usedBefore({ mode: '110' })
    const proto = Object.getPrototypeOf(localStorage) as Storage
    const real = proto.setItem
    proto.setItem = function (k: string, v: string) {
      if (k === DONE_KEY) throw new Error('blocked')
      real.call(this, k, v)
    }
    try {
      await launch()
      expect(scale()).toBe(110)
      expect(noticed()).toBeNull()
    } finally {
      proto.setItem = real
    }
  })
})
