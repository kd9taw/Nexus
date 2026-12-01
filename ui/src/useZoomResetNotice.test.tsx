// @vitest-environment jsdom
//
// THE ONE-TIME ZOOM RESET (useZoomResetNotice.ts). The redesigned layout is made for the window at
// 100 %, so a UI scale chosen on the previous layout now draws everything too big. Once, on the first
// launch of this layout, an install that was in use before and has a stored scale other than 100 % is
// put back to the default, with a notice that says so and one button that gives the old scale back.
//
// Held here, with the real `useScale` and the real toast column: the reset and the notice happen once;
// Keep restores the old scale at once; neither button, nor closing the notice, nor a relaunch brings it
// back; it waits for the next launch (without resetting) while on the air or in a running contest; and
// an install at 100 % or a fresh one is never touched.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useScale } from './useScale'
import { useZoomResetNotice, zoomResetPlan } from './useZoomResetNotice'
import { Toasts } from './components/Toasts'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { EN } from './i18n'

const MODE_KEY = 'nexus-ui-scale-mode'
const CAP_KEY = 'nexus-ui-scale-cap'
const DONE_KEY = 'nexus.shell.zoomResetDone'
const USED_KEY = 'nexus.features.wizardSeen'

function setWin(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
}

interface Station {
  ready?: boolean
  onAir?: boolean
  contestRunning?: boolean
}
/** The app's own wiring: the scale, the notice, and the toast column. */
function Harness({ ready = true, onAir = false, contestRunning = false }: Station) {
  const s = useScale()
  useZoomResetNotice({ ready, onAir, contestRunning, mode: s.mode, cap: s.cap, setMode: s.setMode, setCap: s.setCap })
  return (
    <>
      <output data-testid="scale">{s.scale}</output>
      <output data-testid="mode">{String(s.mode)}</output>
      <output data-testid="cap">{s.cap}</output>
      <Toasts />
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

let toasts: Toast[] = []
let unsub = () => {}
const NOTICE = (from: number) => EN['settings.workspace.scale.reset.notice'].replace('{{from}}', String(from))
const notices = () => toasts.filter((t) => /zoom was reset/.test(t.message))
function quit() {
  for (const t of toasts) dismissToast(t.id)
  cleanup()
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  // A 1080p window: its comfort ceiling is 125 %, so a 110 % pin is applied as stored.
  setWin(1920, 1080)
  unsub = subscribeToasts((ts) => (toasts = ts))
})
afterEach(() => {
  quit()
  unsub()
  setWin(1024, 768)
})

/** An install that was set up under the previous layout, with this stored scale. */
function usedBefore(stored: { mode?: string; cap?: string } = {}) {
  localStorage.setItem(USED_KEY, '1')
  if (stored.mode != null) localStorage.setItem(MODE_KEY, stored.mode)
  if (stored.cap != null) localStorage.setItem(CAP_KEY, stored.cap)
}

describe('the rule', () => {
  const base = { done: false, usedBefore: true, mode: 110 as const, cap: 100 as const, contestRunning: false, onAir: false }
  it('resets a stored scale other than 100 %, pinned or as the Auto maximum, and names it', () => {
    expect(zoomResetPlan(base)).toEqual({ from: 110 })
    expect(zoomResetPlan({ ...base, mode: 85 })).toEqual({ from: 85 })
    expect(zoomResetPlan({ ...base, mode: 'auto', cap: 125 })).toEqual({ from: 125 })
  })
  it('leaves 100 % alone, pinned or Auto, and a fresh install, and marks each as done', () => {
    expect(zoomResetPlan({ ...base, mode: 100 })).toBe('mark')
    expect(zoomResetPlan({ ...base, mode: 'auto', cap: 100 })).toBe('mark')
    // A pin is what applies: the Auto maximum behind a 100 % pin is not in use.
    expect(zoomResetPlan({ ...base, mode: 100, cap: 150 })).toBe('mark')
    expect(zoomResetPlan({ ...base, usedBefore: false })).toBe('mark')
  })
  it('waits while on the air or in a running contest, and does nothing once done', () => {
    expect(zoomResetPlan({ ...base, onAir: true })).toBe('wait')
    expect(zoomResetPlan({ ...base, contestRunning: true })).toBe('wait')
    expect(zoomResetPlan({ ...base, done: true })).toBe('skip')
    // At 100 % there is nothing to wait for.
    expect(zoomResetPlan({ ...base, mode: 100, onAir: true })).toBe('mark')
  })
})

describe('the first launch of the new layout', () => {
  it('resets a 110 % pin to 100 % and says so, once, with Keep and OK', async () => {
    usedBefore({ mode: '110' })
    await launch()
    expect(scale()).toBe(100)
    expect(mode()).toBe('auto')
    expect(localStorage.getItem(MODE_KEY)).toBe('auto')
    expect(notices().map((t) => t.message)).toEqual([NOTICE(110)])
    expect(NOTICE(110)).toBe('The new layout fits your screen at 100% — your zoom was reset from 110%.')
    expect(screen.getByRole('button', { name: /Keep 110%/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^OK/ })).toBeTruthy()
    // The notice stays until it is answered.
    await act(async () => {
      await new Promise((res) => setTimeout(res, 50))
    })
    expect(notices()).toHaveLength(1)
  })

  it('resets a raised Auto maximum the same way, and leaves no pin behind', async () => {
    usedBefore({ mode: 'auto', cap: '125' })
    await launch()
    expect(scale()).toBe(100)
    expect(cap()).toBe(100)
    expect(localStorage.getItem(CAP_KEY)).toBe('100')
    expect(notices().map((t) => t.message)).toEqual([NOTICE(125)])
  })

  it('Keep restores the old scale at once, and it is not asked again', async () => {
    usedBefore({ mode: '110' })
    await launch()
    fireEvent.click(screen.getByRole('button', { name: /Keep 110%/ }))
    expect(scale()).toBe(110)
    expect(mode()).toBe('110')
    expect(localStorage.getItem(MODE_KEY)).toBe('110')
    expect(notices()).toHaveLength(0)
    quit()
    await launch()
    expect(scale()).toBe(110)
    expect(notices()).toHaveLength(0)
  })

  it('Keep restores a raised Auto maximum too', async () => {
    // A 1440p window, which Auto fills to 125 % under that maximum.
    setWin(2560, 1440)
    usedBefore({ mode: 'auto', cap: '125' })
    await launch()
    fireEvent.click(screen.getByRole('button', { name: /Keep 125%/ }))
    // Auto fits on the next frame.
    await act(async () => {
      await new Promise((res) => requestAnimationFrame(() => res(null)))
    })
    expect(mode()).toBe('auto')
    expect(cap()).toBe(125)
    expect(scale()).toBe(125)
  })

  for (const how of ['OK', 'closing the notice', 'quitting with it still up'] as const) {
    it(`never runs twice: after ${how}, a later scale of the operator's own is left alone`, async () => {
      usedBefore({ mode: '110' })
      await launch()
      if (how === 'OK') fireEvent.click(screen.getByRole('button', { name: /^OK/ }))
      if (how === 'closing the notice') fireEvent.click(screen.getByRole('button', { name: EN['toast.dismiss'] }))
      expect(localStorage.getItem(DONE_KEY)).toBe('1')
      expect(scale()).toBe(100)
      quit()
      // The operator picks 125 % on the new layout, in Settings.
      localStorage.setItem(MODE_KEY, '125')
      await launch()
      expect(scale()).toBe(125)
      expect(notices()).toHaveLength(0)
    })
  }

  for (const [why, station] of [['on the air', { onAir: true }], ['in a running contest', { contestRunning: true }]] as const) {
    it(`waits for the next launch while ${why}: no reset and no notice now, both then`, async () => {
      usedBefore({ mode: '110' })
      const r = await launch(station)
      expect(scale()).toBe(110)
      expect(notices()).toHaveLength(0)
      expect(localStorage.getItem(DONE_KEY)).toBeNull()
      // The over ends: still nothing in this launch.
      r.rerender(<Harness />)
      expect(scale()).toBe(110)
      expect(notices()).toHaveLength(0)
      quit()
      await launch()
      expect(scale()).toBe(100)
      expect(notices().map((t) => t.message)).toEqual([NOTICE(110)])
    })
  }

  it('decides when the station is first known, not before', async () => {
    usedBefore({ mode: '110' })
    const r = await launch({ ready: false })
    expect(scale()).toBe(110)
    expect(notices()).toHaveLength(0)
    r.rerender(<Harness ready onAir />)
    expect(scale()).toBe(110)
    expect(localStorage.getItem(DONE_KEY)).toBeNull()
  })

  it('leaves an install already at 100 % untouched, without a word, for good', async () => {
    usedBefore({ mode: '100' })
    await launch()
    expect(mode()).toBe('100')
    expect(notices()).toHaveLength(0)
    expect(localStorage.getItem(DONE_KEY)).toBe('1')
    quit()
    localStorage.clear()
    usedBefore()
    await launch()
    expect(mode()).toBe('auto')
    expect(localStorage.getItem(CAP_KEY)).toBeNull()
    expect(notices()).toHaveLength(0)
    expect(localStorage.getItem(DONE_KEY)).toBe('1')
  })

  it('leaves a fresh install untouched, and a scale it picks later too', async () => {
    await launch()
    expect(notices()).toHaveLength(0)
    expect(localStorage.getItem(DONE_KEY)).toBe('1')
    expect(localStorage.getItem(MODE_KEY)).toBeNull()
    expect(localStorage.getItem(CAP_KEY)).toBeNull()
    quit()
    // The wizard is finished and the operator picks 110 %.
    usedBefore({ mode: '110' })
    await launch()
    expect(scale()).toBe(110)
    expect(notices()).toHaveLength(0)
  })

  it('is the main window\'s: a pop-out neither resets nor marks', async () => {
    usedBefore({ mode: '110' })
    window.history.replaceState(null, '', '/?panel=waterfall')
    await launch()
    expect(localStorage.getItem(MODE_KEY)).toBe('110')
    expect(localStorage.getItem(DONE_KEY)).toBeNull()
    expect(notices()).toHaveLength(0)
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
      expect(notices()).toHaveLength(0)
    } finally {
      proto.setItem = real
    }
  })
})
