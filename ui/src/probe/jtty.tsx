// THE JTTY SCREEN IN A REAL BROWSER, for `scripts/browser-probe --desktop jtty` (ui/probe/jtty-probe.mjs
// drives it). jsdom never lays out, so nothing else can see whether the dock's Messages box and Edit keys
// button (and, while editing, the eight key boxes and Defaults) are on screen beside the transmit
// controls, whether Live stands beside Esc Stop, or whether the Log QSO prompt over the dock's log box is reachable.
// This is the real JttyCockpit IN ITS BOARD FRAME, as the window draws it (`framed`: radio line, waterfall, panes,
// transmit strip and keyboard dock), in the keep-alive host App gives it, on the app's stylesheets, with the engine's
// answers given at the IPC bridge (a command not answered here is refused). The engine's state carries a Log QSO prompt
// for W1AW. Where the dock is stacked, the fixed controls (Call, serial, Messages, Edit keys) stand behind Set ▾: the
// page opens it, as the operator would, before anything is judged.
//
// `?edit=1` presses Edit keys once the dock is drawn. `&control=1` is the CONTROL: a box laid over the
// Messages box and the prompt's Log QSO, which the probe must see as covered. `&zoom=<n>` sets the UI scale
// (`--ui-zoom`): the app's own fit on the floor screen is 0.65. `&contest=1` gives the keys Winter Field Day's
// captions, as the engine sends them: F2's and F8's must be whole, not cut at the key's edge. `&reach=1` judges the parts as the operator reaches
// them on a frame taller than its window: on screen and topmost at SOME position of the frame's own scroll (a folded
// dock's rows are the frame's flow items); the send line's Live and Esc Stop are still judged where they stand. `&hide=1` is the REACH CONTROL: the prompt's words
// left unpainted, which no scroll can bring on screen.
import '../styles.css'
import '../cockpit-panes.css'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useViewport } from '../useViewport'
import { JttyCockpit } from '../components/JttyCockpit'
import { t } from '../i18n'
import settings from '../components/__fixtures__/defaultSettings.json'
import type { AppSnapshot, JttyState } from '../types'

const params = new URLSearchParams(location.search)
const control = params.get('control') === '1'
const edit = params.get('edit') === '1'
const reach = params.get('reach') === '1'
const contest = params.get('contest') === '1'
if (params.get('zoom')) document.documentElement.style.setProperty('--ui-zoom', params.get('zoom')!)
if (params.get('hide') === '1') document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '.jtty-log-prompt [role="status"] { visibility: hidden }' }))

document.documentElement.setAttribute('data-theme', 'dark')
localStorage.clear()

const NOW = Date.now()
const STATE: JttyState = {
  armed: true,
  rxHz: 1500,
  ftolHz: 20,
  lowHz: 200,
  highHz: 3000,
  heard: [],
  notice: null,
  lines: Array.from({ length: 30 }, (_, i) => ({
    id: i + 1,
    startUtcMs: NOW - (30 - i) * 4_000,
    freqHz: 1500,
    dialHz: 14_090_000,
    snr: -12,
    text: i % 3 ? `CQ W${i}AW FN31` : 'KD9TAW W1AW 599 007',
    line: i % 3 ? `1500 -12  CQ W${i}AW FN31` : '1500 -12  KD9TAW W1AW 599 007',
    state: 'complete',
    rx: i % 2 === 0,
    confirmedCalls: i % 3 ? [`W${i}AW`] : ['W1AW'],
  })),
  tx: {
    refusal: null,
    txHz: 1500,
    serial: 8,
    sending: false,
    live: false,
    left: 0,
    pending: '',
    notice: null,
    framesSent: 0,
    framesTotal: 0,
    logPrompt: { id: 1, call: 'W1AW', serial: 7, atUtcMs: NOW, replaced: 'K1ABC' },
    style: 'contest',
    fkeys: ['CQ %M CQ', '%H %E', '%H TU CQ %M CQ', '%M', '%H', 'TU NOW %Q %E', '%H AGN?', '%E'],
    ...(contest ? { fkeyCaptions: ['CQ %M CQ', '%H 2O WI', '%H TU CQ %M CQ', '%M', '%H', 'TU NOW %Q 2O WI', '%H AGN?', '2O WI'] } : {}),
  },
}

const SNAP = {
  mycall: 'KD9TAW',
  mygrid: 'EN52',
  hunt: null,
  b4MatchMode: false,
  radio: { dialMhz: 14.09, band: '20m', catOk: true, sideband: 'USB', transmitting: false, tuning: false, txEnabled: true, txAllowed: true },
} as unknown as AppSnapshot

const answers: Record<string, () => unknown> = {
  get_jtty_state: () => STATE,
  jtty_auto_arm: () => STATE,
  jtty_set_band: () => STATE,
  get_licensed_band_plan: () => [],
  get_settings: () => settings,
  jtty_log_prompt_answer: () => 'taken',
}
const refused = new Set<string>()
window.__TAURI_INTERNALS__ = {
  invoke: <T,>(cmd: string): Promise<T> => {
    if (cmd in answers) return Promise.resolve(answers[cmd]() as T)
    refused.add(cmd)
    return Promise.reject(new Error(`${cmd} is not answered in the JTTY probe`))
  },
}

/** Each part, and whether it is on screen: inside the window, held by every ancestor that clips its
 *  overflow, and the topmost thing at its centre. */
function measure() {
  const holds = (o: DOMRect | { left: number; top: number; right: number; bottom: number }, i: DOMRect) =>
    i.left >= o.left - 0.5 && i.right <= o.right + 0.5 && i.top >= o.top - 0.5 && i.bottom <= o.bottom + 0.5
  const win = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  const onScreen = (el: Element | null | undefined) => {
    if (!el) return false
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1 || !holds(win, r)) return false
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a)
      if (/(hidden|auto|scroll|clip)/.test(s.overflowX + s.overflowY) && !holds(a.getBoundingClientRect(), r)) return false
    }
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return top != null && (top === el || el.contains(top))
  }
  const dock = document.querySelector('.cockpit-txdock')
  const prompt = document.querySelector('.jtty-log-prompt')
  const byText = (root: Element | null, text: string) =>
    [...(root?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === text) ?? null
  const parts: Record<string, Element | Element[] | null> = {
    messages: dock?.querySelector(`select[aria-label="${t('jtty.style.aria')}"]`) ?? null,
    live: dock?.querySelector('.jtty-live') ?? null,
    escStop: dock?.querySelector('.jtty-stop') ?? null,
    editKeys: dock?.querySelector('.jtty-fkeys-edit') ?? null,
    keys: [...(dock?.querySelectorAll(edit ? '.jtty-fkey-edit input' : '.jtty-macros .cw-macro') ?? [])],
    promptText: prompt?.querySelector('[role="status"]') ?? null,
    promptNote: prompt?.querySelector('.jtty-log-prompt-note') ?? null,
    logQso: byText(prompt, t('jtty.logPrompt.log')),
    notNow: byText(prompt, t('jtty.logPrompt.dismiss')),
    ...(edit ? { defaults: byText(dock, t('jtty.fkeys.reset.label')) } : {}),
  }
  const seen: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(parts)) seen[k] = Array.isArray(v) ? v.length === 8 && v.every(onScreen) : onScreen(v)
  // REACH: a part off screen is looked for at every position of the scrollers over it — the frame (the layout
  // contract's deficit valve, which a folded dock's rows join) and any scroller inside it, as the operator scrolls them —
  // and the scrolls put back. The send line's Live and Esc Stop are not: the keep row must stand where it is.
  if (reach) {
    const reached = (el: Element | null) => {
      if (!el) return false
      if (onScreen(el)) return true
      const scrollers: HTMLElement[] = []
      for (let a = el.parentElement; a; a = a.parentElement)
        if (a.scrollHeight > a.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(a).overflowY)) scrollers.push(a)
      const [inner, outer] = [scrollers[0], scrollers[scrollers.length - 1]]
      if (!inner || !outer) return false
      const saved = scrollers.map((e) => e.scrollTop)
      const steps = (e: HTMLElement) => { const max = e.scrollHeight - e.clientHeight; const out: number[] = []; for (let y = 0; y <= max + 5; y += 6) out.push(Math.min(y, max)); return out }
      let ok = false
      for (const o of steps(outer)) {
        outer.scrollTop = o
        for (const i of inner === outer ? [o] : steps(inner)) {
          inner.scrollTop = i
          if ((ok = onScreen(el))) break
        }
        if (ok) break
      }
      scrollers.forEach((e, n) => { e.scrollTop = saved[n] })
      return ok
    }
    for (const [k, v] of Object.entries(parts)) {
      if (seen[k] || k === 'live' || k === 'escStop') continue
      seen[k] = Array.isArray(v) ? v.length === 8 && v.every(reached) : reached(v)
    }
  }
  // WHERE THEY STAND in the frame: the prompt over the dock's log box, and Live beside Esc Stop on the send line.
  const live = parts.live as Element | null
  const esc = parts.escStop as Element | null
  seen.promptInLogBox = prompt?.closest('.kbd-dock .kbd-log') != null
  seen.liveBesideEscStop = live != null && esc != null && live.nextElementSibling === esc && live.closest('.cockpit-txdock-keep') != null
  // The eight keys' captions, each whole or cut at its key's edge (an ellipsis).
  const captions = [...(dock?.querySelectorAll('.jtty-macros .cw-macro-label') ?? [])].map((l) => ({ text: l.textContent, whole: l.scrollWidth <= l.clientWidth }))
  return { captions, viewport: document.documentElement.dataset.viewport, keys: (parts.keys as Element[]).length, seen, refused: [...refused] }
}
;(window as unknown as { __jttyProbe: () => unknown }).__jttyProbe = () => (document.querySelector('.jtty-log-prompt') ? measure() : null)

function Probe() {
  useViewport(1)
  useEffect(() => {
    let pressed = false
    const covers = [document.createElement('div'), document.createElement('div')]
    const id = window.setInterval(() => {
      const button = document.querySelector<HTMLButtonElement>('.jtty-fkeys-edit')
      const prompt = document.querySelector('.jtty-log-prompt')
      // Stacked, the fixed controls are behind Set ▾: open it first.
      const set = document.querySelector<HTMLButtonElement>('.kbd-set-btn')
      if (set && set.getAttribute('aria-expanded') !== 'true') set.click()
      if (!button || !prompt) return
      if (edit && !pressed && button.getAttribute('aria-pressed') !== 'true') button.click()
      pressed = true
      if (!control) return
      // A box over the Messages box and one over Log QSO, kept where they stand: both must read as covered.
      const select = document.querySelector(`select[aria-label="${t('jtty.style.aria')}"]`)
      const log = [...prompt.querySelectorAll('button')].find((b) => b.textContent?.trim() === t('jtty.logPrompt.log'))
      ;[select, log].forEach((el, k) => {
        if (!el) return
        const r = el.getBoundingClientRect()
        const cover = covers[k]
        Object.assign(cover.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, zIndex: '99999', background: 'red' })
        if (!cover.isConnected) document.body.appendChild(cover)
      })
    }, 100)
    return () => window.clearInterval(id)
  }, [])
  return (
    <div className="app" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div className="jtty-host">
        <JttyCockpit snap={SNAP} active onSetTxEnabled={() => {}} onSetFrequency={() => {}} theme="dark" wheelSensitivity={1} framed />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
