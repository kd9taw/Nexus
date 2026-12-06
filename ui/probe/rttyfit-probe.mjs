// RTTY's cockpit fitting the window in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop rttyfit`.
//
// When the tuning scope moved beside the waterfall, RTTY's cockpit started to scroll inside the window where it
// had fit before (1.21.0): 117 px at 1920×1080 with the UI pinned at 150 %, and more than before at 1366×768 at
// 125 % and 150 %. The probe serves the REAL app (index.html, main.tsx, App) with the app's own Vite config and src/api.ts
// swapped for probe/waterfalls-api.ts (the waterfalls probe's answers), opens RTTY with fresh storage at the
// common screens (probe/sizes.mjs: 1366×768 at 175 %, under the comfort floor, to 4K at 200 %, OS-scaled where named;
// at the zoom the app fits there) and at stored 125 % and 150 % pins on 1920×1080 and 1366×768 (held to the comfort-floor
// ceiling), with the tuning scope shown (its default) and hidden, and asserts:
//   1. THE COCKPIT SCROLLS NO MORE THAN 1.21.0 DID: RTTY's board frame's own scroll range (the deficit valve,
//      which scrolls the header away) is at most BEFORE's for that size, measured with this probe on 1.21.0;
//      0 wherever it was 0. The page itself never scrolls.
//   2. Wherever the cockpit does not scroll, Stop TX, Tune, the dock's Esc/Stop macro and the TX latch are on
//      screen and the topmost thing where they stand (Esc/Stop is disabled while nothing is sending; it is
//      still there).
//   3. The tuning scope's nudges and words are on screen and its column does not scroll, wherever the cockpit
//      does not scroll.
//   4. THE TX STRIP'S METERS ARE WHOLE from the comfort floor up: the meters cell and the strip hold what they carry,
//      and every bar, the power and its − / + stand whole inside the cell (RTTY's bars were cut 32 px at 1366×768).
//      Wherever the cockpit does not scroll, the power's − / + and its reading are on screen and take their own click
//      (under the floor, 780×438, the + and the reading stood off the window). ITS CONTROL: the cell planted 200 px wide
//      at 1366×768 must be caught as cut.
// THE CONTROL, run every time: a planted 480 px margin under the head (the waterfall and the tuning scope) at 1366×768 / 100 % must
// make check 1 fail. If it passes, the check cannot fail and the probe says so instead of passing.
// AND THE PICTURE (screens of the matrix, the app at the fit and at 125–175 %): the waterfall's picture is at least 40
// layout px tall (its canvas over the UI zoom). The operator's ruling on RTTY's 0 px picture (2026-11-22): where the
// waterfall's header wrapped onto 2–6 lines it took most or all of its strip, and the picture was 0 px at 1920×1080 at the
// OS's 175 % with the app at 175 % and 17 more sizes of the matrix (measured). RTTY stands in its board frame since the
// redesign: the waterfall is a widget of the frame's head, in its picture box (`.digital-pane-box`), and the head's
// fill height is the board's, so the old cockpit's measured row floor (`.rtty-wf-row`, `--rtty-wf-head-h`) and the
// bound and the observer checks held to it went with that cockpit; the main window never draws it. On the sm pages it is
// measured in all nine languages: there the board hides the divider, and the head's sm fill must hold the worst
// language's wrapped header and 40 px. The head's fill row has a measured floor (BoardCanvas `useHeadFloor`, the old
// cockpit row's: the header's height and 40 px), so a header planted 30em tall at 1366×768 / 175 % must still leave 40.
// ITS CONTROL: that header with the head's floor taken away must leave a picture under 40.
// AND THE DIVIDER TELLS THE TRUTH (five sizes): the head's height is edited only in edit mode (features/boards/BoardCanvas:
// outside it the divider's box stands under the head and is no control), so the page is put in edit mode as an operator
// does (Boards ▸ Edit this board…, with the real mouse); after a resize, the head's divider (the frame's seam under the
// head) announces the waterfall's cell's height within 1 px, inside its announced range. Before edit mode its box is
// inert: no separator, and the pointer passes through it. Under md the app hides every divider (styles.css,
// `[data-viewport='sm'] .pane-splitter`); what it announces is read there all the same, as before. ITS CONTROLS: the
// waterfall's cell planted 30 px tall at 1920×1080 must make the divider's value miss its row; and the divider read in
// edit mode, held to the inert rule, must be red.
// AND THE WATERFALL TOOLBAR (the matrix's tightest RTTY, 1366×768 at 175 %, and the windows dragged below the matrix
// at 150–175 %, where the toolbar wraps onto more lines than its box is tall): every control of the waterfall's header,
// focused and revealed the layout contract's way (`focus({ preventScroll })` + `scrollIntoView({ block: 'nearest' })`),
// is drawn inside the waterfall's box. Wrapped past it, its last lines were drawn where the TX strip stands, and five of
// them stayed under the strip at every scroll position (700×800 at 175 %, measured on the old cockpit). Inside the box
// is what it can own: what covers the box (a parked strip or dock) is the shells' scroll padding's to clear, which
// stopvisible's Tab walk holds. ITS CONTROL: the box and its cell let overflow and the header's last control pushed
// 600 px under its line, at 700×800 / 175 %, with the head's measured floor taken away (it grows the row to hold the
// header, the pushed control with it), must leave a control outside the box.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the page never drew RTTY
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FHD_125, FHD_150, FHD_175, FLOOR, FLOOR_125, FLOOR_150, LAPTOP, MID, MID_1536, QHD, UHD_200, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__rttyfit-api.ts')
/** A screen (probe/sizes.mjs) and the app's pinned UI scale, or null for the app's own fit. The app's own 150 % on
 *  1920×1080 and 125/150 % on 1366×768 now stop at the comfort-floor ceiling (useScale.ts `scaleCeiling`), so those
 *  rows are drawn at their EFFECTIVE windows pinned at 100 % (the OS's same scaling on those screens: 1280×720,
 *  1092×614, 910×512), held to the ceilings 1.21.0 had at those scales. */
const SIZES = [
  [BELOW_FLOOR, null], [FHD_150, null], [FHD_125, null], [FLOOR, null], [MID, null], [MID_1536, null], [offMatrix(1600, 900), null], [FHD, null], [QHD, null], [UHD_200, null],
  [FHD, '125'], [FHD_150, '100'], [FLOOR_125, '100'], [FLOOR_150, '100'],
]
/** The most the cockpit may scroll at each size, its own CSS px (`scrollHeight - clientHeight` of the shell), with
 *  the tuning scope shown or hidden. Measured with this probe on 1.21.0, in its default layout (scope shown):
 *  0 at every size the app fits by itself and at 1920×1080 / 125 %; 141 and 239 at 1366×768 / 125 % and 150 %,
 *  where even 1.21.0 had to scroll; and 28 at 1920×1080 / 150 %, which is held to 0 here, the size the report
 *  was about (the app's own fixtures measured 0 there on 1.21.0). With the scope hidden 1.21.0 scrolled more
 *  (117 / 281 / 379); the scope no longer changes RTTY's height, so both are held to the same ceiling. */
const BEFORE = {
  '1366×768 fit': 0, '1536×864 fit': 0, '1920×1080 fit': 0, '2560×1440 fit': 0,
  // Added with check 4 (the TX strip's meters): the mid laptop and 1600×900, the narrowest md and lg strips at or above
  // the comfort floor after 1366×768. Neither scrolls.
  '1440×900 fit': 0, '1600×900 (off-matrix) fit': 0,
  '1920×1080 125 %': 0,
  // 1.21.0's 1920×1080 / 150 % and 1366×768 / 125 % and 150 %, at their effective windows pinned at 100 % (see SIZES).
  // 1366×768 at 125 % and 150 % are below the supported floor (1366×768 at 100 %, the operator's 2026-11-21 ruling:
  // under it the layout is best-effort, the stops alone held). There RTTY's board frame stacks its radio line and folds
  // its dock into the scroll, as every frame does below md, and scrolls more than 1.21.0's shell: held to the frame's
  // own measurement (2026-11-24, after the space pass and with the meters and the rotor in the dock below md), so it
  // cannot grow unseen.
  // Both raised by the 35 px RTTY's head gained at sm (2026-11-29: its sm fill 6em → 8.5em, 84 → 119 px, so the waterfall
  // keeps a picture of at least 40 px in every language; the picture rule outranks this scroll budget).
  [`${FHD_150.name} 100 %`]: 0, [`${FLOOR_125.name} 100 %`]: 346 + 35, [`${FLOOR_150.name} 100 %`]: 459 + 35,
  // New with the 2026-11 screen matrix, so never measured on 1.21.0: OS-scaled screens. Each is a size the app fits by
  // itself, so each is held to the fit rule's 0. (This browser runs the classic fit; the app's scaled rule is Tauri's
  // alone and only ever picks a smaller zoom, so these are the tighter case.)
  [`${BELOW_FLOOR.name} fit`]: 0, [`${FHD_150.name} fit`]: 0, [`${FHD_125.name} fit`]: 0, [`${UHD_200.name} fit`]: 0,
  // The control's page (below): the floor pinned at 100 %, the tightest window at or above the comfort floor.
  '1366×768 100 %': 0,
}
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true } })
const NO_TUNING = { 'nexus.panels.rtty.main': JSON.stringify({ v: 1, state: { tuning: 'removed' }, share: {} }) }
// RTTY stands in its board frame: the waterfall and the tuning scope are the frame's head (`.board-head`). The frame's
// canvas absorbs a margin up to its floor before the frame scrolls, so the plant is taller than the canvas at the floor.
const PLANT = '.board-frame[data-frame="rtty"] > .board-head { margin-bottom: 480px !important }'
/** Check 4's control: the strip's meters cell held 200 px wide, narrower than what it holds (two columns of bars alone are 168). */
const METERS_PLANT = '.board-frame[data-frame="rtty"] .cockpit-txstrip-meters { flex: none !important; min-width: 0 !important; width: 200px !important }'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const MEASURE = `(() => {
  const shell = document.querySelector('main.board-frame[data-frame="rtty"]')
  if (!shell || shell.getBoundingClientRect().height < 1 || !document.documentElement.getAttribute('data-viewport')) return null
  if (!shell.querySelector('.waterfall-canvas')) return null
  const vis = (el) => el && el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
  const reach = (b) => {
    if (!vis(b)) return false
    const q = b.getBoundingClientRect()
    if (q.bottom > innerHeight + 0.5 || q.top < -0.5 || q.right > innerWidth + 0.5 || q.left < -0.5) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === b || b.contains(t))
  }
  const btn = (re) => [...shell.querySelectorAll('button')].find((b) => vis(b) && re.test(b.textContent.trim()))
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  const se = document.scrollingElement
  const col = shell.querySelector('.rtty-tuning')
  return {
    vp: document.documentElement.getAttribute('data-viewport'), z,
    // The valve, in the cockpit's own CSS px.
    valve: Math.max(0, Math.round(shell.scrollHeight - shell.clientHeight)),
    page: Math.max(0, se.scrollHeight - se.clientHeight),
    shellH: Math.round(shell.getBoundingClientRect().height),
    strip: (() => { const s = shell.querySelector(':scope > .board-head'); return s ? Math.round(s.getBoundingClientRect().height) : null })(),
    stops: [['Stop TX', btn(/^stop tx$/i)], ['Tune', btn(/^tune$/i)], ['Esc/Stop macro', btn(/^(esc|stop)\\b/i)],
      ['TX latch', shell.querySelector('.cockpit-txstrip button[aria-pressed]') ?? btn(/^tx (on|off)$/i)]]
      .map(([n, b]) => [n, b ? reach(b) : null]),
    // Check 4: the TX strip's meters cell (Power, its − / +, the bars). From the comfort floor up nothing in it is cut:
    // the cell and the strip hold their content, and every bar and the power controls stand whole inside the cell's box.
    meters: (() => {
      const strip = [...shell.querySelectorAll('.cockpit-txstrip')].find(vis)
      const cell = strip && [...strip.querySelectorAll('.cockpit-txstrip-meters')].find(vis)
      if (!cell) return { floor: innerWidth / z >= 1365 && innerHeight / z >= 767, cell: false }
      const c = cell.getBoundingClientRect()
      const cut = [...cell.querySelectorAll('.ph-txmeter, .cockpit-pwr, .cockpit-pwr-steps')].filter(vis)
        .filter((e) => { const r = e.getBoundingClientRect(); return r.left < c.left - 0.5 || r.right > c.right + 0.5 || e.scrollWidth > e.clientWidth + 1 }).length
      return {
        floor: innerWidth / z >= 1365 && innerHeight / z >= 767, cell: true, cut,
        over: Math.max(cell.scrollWidth - cell.clientWidth, strip.scrollWidth - strip.clientWidth),
      }
    })(),
    // …and wherever the cockpit does not scroll, the power's − / + and its reading are on screen and take their own click.
    power: [['power −', '.cockpit-pwr-steps button:first-child'], ['power +', '.cockpit-pwr-steps button:last-child'], ['power reading', '.cockpit-pwr-val']]
      .map(([n, sel]) => { const e = [...shell.querySelectorAll(sel)].find(vis); return [n, e ? reach(e) : null] }),
    tuning: vis(col) ? {
      scrolls: col.scrollHeight > col.clientHeight + 1,
      controls: [...col.querySelectorAll('.rtty-tuning-btn, .rtty-tuning-status')].every((e) => {
        const r = e.getBoundingClientRect(), q = col.getBoundingClientRect()
        return r.height > 0 && r.top >= q.top - 1 && r.bottom <= q.bottom + 1 && r.bottom <= innerHeight
      }),
    } : null,
  }
})()`

// THE API SWAP — the waterfalls probe's, verbatim in shape.
const realSrc = await readFile(REAL_API, 'utf8')
const stubSrc = await readFile(STUB_SRC, 'utf8')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode =
  stubSrc +
  `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names
    .filter((n) => !own.has(n))
    .map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`)
    .join('\n')
const swap = {
  name: 'rttyfit-probe-api',
  enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) {
    return id === STUB_API ? stubCode : null
  },
}

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-rttyfit-probe-'))
const server = await createServer({
  root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function measure([size, scale], extra = {}, css = null, after = null, init = null, bounce = false, edit = false) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    const ls = { 'nexus.workspace': 'dx', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', ...(process.env.NEXUS_PROBE_LOCALE ? { 'nexus.locale': process.env.NEXUS_PROBE_LOCALE } : {}), ...(scale ? { 'nexus-ui-scale-mode': scale } : {}), ...extra }
    await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
    if (init) {
      await call('Page.enable', {})
      await call('Page.addScriptToEvaluateOnNewDocument', { source: init })
    }
    await call('Page.navigate', { url: `${origin}/#rtty` })
    let m = null
    for (let i = 0; i < 120 && !m; i++) {
      await sleep(250)
      m = await evaluate(MEASURE).catch(() => null)
    }
    if (!m) return null
    if (css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    let last = null
    for (let i = 0; i < 40; i++) {
      await sleep(250)
      m = await evaluate(MEASURE)
      if (last && JSON.stringify(m) === JSON.stringify(last)) break
      last = m
    }
    let outside, editing, boards
    if (edit) {
      // The head's divider is a control only while the board is edited: read its box first, then begin edit mode as an
      // operator does (Boards ▸ Edit this board…), with the real mouse.
      outside = await evaluate(SEAM)
      const mouse = (type, x, y, buttons) => call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
      const centre = (sel, text) => evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getBoundingClientRect().width > 0 && (e.textContent ?? '').includes(${JSON.stringify(text)})); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
      const click = async (at) => { await mouse('mouseMoved', at[0], at[1], 0); await mouse('mousePressed', at[0], at[1], 1); await mouse('mouseReleased', at[0], at[1], 0); await sleep(300) }
      const menu = await centre('.board-menu-btn', '')
      if (menu) await click(menu)
      let item = null
      for (let i = 0; i < 20 && !item; i++) { await sleep(100); item = await centre('[role="menuitem"]', 'Edit this board') }
      // A capped menu (menuClear.ts) scrolls inside itself: as an operator does, the wheel over it until the row is in
      // sight, and the click where the row then is.
      const view = () => evaluate(`(() => { const i = [...document.querySelectorAll('[role="menuitem"]')].find((e) => (e.textContent ?? '').includes('Edit this board')); const m = i?.closest('[role="menu"]'); if (!i || !m) return null; const a = i.getBoundingClientRect(), b = m.getBoundingClientRect(); return { down: a.top > b.top, menu: [b.left + b.width / 2, b.top + b.height / 2], inside: a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5, whole: m.scrollHeight <= m.clientHeight + 1 } })()`)
      // Whether the menu opened whole (nothing capped, nothing to scroll) and how many turns of the wheel the row took.
      boards = item ? { whole: (await view())?.whole ?? null, wheels: 0 } : null
      for (let i = 0, v = item && (await view()); v && !v.inside && i < 20; i++, v = await view()) {
        boards.wheels++
        await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: v.menu[0], y: v.menu[1], deltaX: 0, deltaY: v.down ? 60 : -60, pointerType: 'mouse' })
        await sleep(100)
      }
      if (item) item = await centre('[role="menuitem"]', 'Edit this board')
      if (item) await click(item)
      editing = false
      for (let i = 0; i < 30 && !editing; i++) { await sleep(100); editing = await evaluate(`document.querySelector('main.board-frame[data-frame="rtty"][data-board-editing]') != null`) }
    }
    if (bounce) {
      // Resized away and back, as an operator dragging the window: what is read after must hold after a resize.
      await call('Emulation.setDeviceMetricsOverride', { ...metrics(size), width: size.w + 37 })
      await sleep(600)
      await call('Emulation.setDeviceMetricsOverride', metrics(size))
      for (let i = 0, last = null; i < 40; i++) {
        await sleep(250)
        m = await evaluate(MEASURE)
        if (last && JSON.stringify(m) === JSON.stringify(last)) break
        last = m
      }
    }
    if (after) m.after = await evaluate(after)
    // Read before the resize re-measured the page.
    if (edit) Object.assign(m, { outside, editing, boards })
    return m
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** RTTY's waterfall in its board frame: a widget of the frame's head, drawn in its picture box (`.digital-pane-box`). */
const WF = `[...document.querySelectorAll('main.board-frame[data-frame="rtty"] > .board-head [data-pane="waterfall"]')].find((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().height > 0)`
/** The waterfall header's controls that, revealed the layout contract's way, are not drawn inside the waterfall's box. */
const TOOLBAR = `(async () => {
  const box = ${WF}
  const head = box?.querySelector('.waterfall-wrap > .panel-header')
  if (!head) return null
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))
  const ctl = [...head.querySelectorAll('button, select, input')].filter((e) => e.getBoundingClientRect().width > 0 && !e.disabled)
  const bad = []
  for (const e of ctl) {
    e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); await frame()
    const q = e.getBoundingClientRect(), w = box.getBoundingClientRect()
    if (q.top < w.top - 0.5 || q.bottom > w.bottom + 0.5) bad.push(((e.getAttribute('aria-label') || e.textContent || e.tagName) + '').trim().slice(0, 20) + ' at ' + Math.round(q.top) + '–' + Math.round(q.bottom) + ' of the box ' + Math.round(w.top) + '–' + Math.round(w.bottom))
  }
  document.activeElement?.blur?.()
  return { n: ctl.length, bad }
})()`
/** The waterfall's picture, in layout px (its canvas's rendered height over the UI zoom), with its header and its box. */
const PICTURE = `(() => {
  const box = ${WF}, c = box?.querySelector('.waterfall-canvas'), head = box?.querySelector('.waterfall-wrap > .panel-header')
  if (!c || !head) return null
  const shell = box.closest('main'), z = shell.getBoundingClientRect().height / shell.offsetHeight
  const h = (e) => Math.round(e.getBoundingClientRect().height / z * 10) / 10
  return { pic: h(c), head: h(head), box: h(box) }
})()`
/** 40 layout px, compared within half a pixel: the canvas is laid out on device pixels, and five windows off the matrix
 *  measure it 39.9 (rounding, not a picture lost). */
const PICTURE_MIN = 40
/** The picture's control: the waterfall's header planted taller than its box, as the wrapped header of the 0 px picture was. */
const PICTURE_PLANT = '.board-frame[data-frame="rtty"] [data-pane="waterfall"] .waterfall-wrap > .panel-header { min-height: 30em !important }'
/** …and the head's measured picture floor taken away (BoardCanvas `useHeadFloor`), which holds even that header's picture. */
const NO_FLOOR = '.board-frame[data-frame="rtty"] > .board-head { --board-head-floor: 0px !important }'
/** The toolbar's control: the box and its cell let overflow, and the header's last control pushed 600 px under its line
 *  (run with NO_FLOOR: the head's floor would grow the row to hold it). */
const TOOLBAR_PLANT = '.board-frame[data-frame="rtty"] > .board-head > .board-cell, .board-frame[data-frame="rtty"] [data-pane="waterfall"] { overflow: visible !important } .board-frame[data-frame="rtty"] [data-pane="waterfall"] .waterfall-wrap > .panel-header > :last-child { margin-top: 600px !important }'
/** The head's divider (the frame's seam under the head) against the waterfall's cell it sizes, in layout px. */
const DIVIDER = `(() => {
  const box = ${WF}, cell = box?.closest('.board-cell'), shell = box?.closest('main')
  const sep = shell?.querySelector(':scope > .board-head-seam[role=separator]')
  if (!sep || !cell) return null
  const z = shell.getBoundingClientRect().height / shell.offsetHeight
  const n = (a) => (sep.hasAttribute(a) ? Number(sep.getAttribute(a)) : null)
  return { now: n('aria-valuenow'), min: n('aria-valuemin'), max: n('aria-valuemax'), row: Math.round(cell.getBoundingClientRect().height / z * 10) / 10, onScreen: Math.round(cell.getBoundingClientRect().height * 10) / 10 }
})()`
/** The box under the head, as an operator's pointer meets it: there at all, a separator, and taking the pointer. */
const SEAM = `(() => {
  const s = document.querySelector('main.board-frame[data-frame="rtty"] > .board-head-seam')
  return s ? { box: true, separator: s.getAttribute('role') === 'separator', pointer: getComputedStyle(s).pointerEvents !== 'none' } : { box: false, separator: false, pointer: false }
})()`
/** Outside edit mode the head's divider is no control: absent, or a box that is no separator and lets the pointer through. */
const inertRed = (tag, s) => (s && (s.separator || s.pointer) ? `RTTY at ${tag}: outside edit mode the head's divider is a live control (${JSON.stringify(s)})` : null)
const DIVIDER_SIZES = [[FLOOR_150, '150'], [FHD_175, '175'], [LAPTOP, '175'], [FHD, null],
  // Off the matrix.
  [offMatrix(900, 600), '175']]
/** The sm pages of PICTURE_SIZES, measured in every language as well. */
const PICTURE_SM = [[FLOOR_125, '125'], [FLOOR_125, '175'], [FHD_175, '150'], [FHD_175, '175']]
const LOCALES = ['en', 'ru', 'de', 'fr', 'es', 'it', 'ja', 'zh', 'zh-hant']
const PICTURE_SIZES = [[FLOOR, null], [LAPTOP, null], [FHD, null], [LAPTOP, '125'], [LAPTOP, '150'], [LAPTOP, '175'], [FHD, '175'],
  [FLOOR_125, '125'], [FLOOR_125, '175'], [FHD_175, '150'], [FHD_175, '175'], [FLOOR, '100']]
const TOOLBAR_SIZES = [[LAPTOP, '175'], [offMatrix(700, 800), '175'], [offMatrix(900, 600), '175'], [offMatrix(900, 600), '150']]
const tagOf = ([size, s]) => `${size.name} ${s ? `${s} %` : 'fit'}`
/** Checks 1-3 for one page; `which` 0 = scope shown, 1 = hidden. */
function reds(tag, which, m) {
  const out = []
  const name = `RTTY${which ? ' (no tuning scope)' : ''} at ${tag}`
  const cap = BEFORE[tag]
  if (m.page > 0) out.push(`${name}: the page scrolls ${m.page} px`)
  if (m.valve > cap + 2) out.push(`${name}: the cockpit scrolls ${m.valve} px, at most ${cap} (1.21.0)`)
  if (m.valve === 0) {
    for (const [label, ok] of m.stops) if (ok === false || ok === null) out.push(`${name}: ${label} is ${ok === null ? 'missing' : 'not on screen or covered'}`)
    if (!which && !m.tuning) out.push(`${name}: no tuning scope on screen`)
    if (m.tuning?.scrolls) out.push(`${name}: the tuning scope's column scrolls`)
    if (m.tuning && !m.tuning.controls) out.push(`${name}: the tuning scope's nudges or words are cut off`)
    for (const [label, ok] of m.power) if (ok === false || ok === null) out.push(`${name}: the ${label} is ${ok === null ? 'missing' : 'not on screen or covered'}`)
  }
  if (m.meters.floor && m.meters.cell && (m.meters.over > 1 || m.meters.cut > 0))
    out.push(`${name}: the TX strip's meters are cut (content ${m.meters.over} px past the cell or the strip, ${m.meters.cut} bars or power controls cut or outside the cell)`)
  return out
}

let code = 0
const red = (msg) => {
  console.error(`rttyfit-probe: RED — ${msg}`)
  code = 1
}
try {
  for (const size of SIZES) {
    const tag = tagOf(size)
    const row = []
    for (const [which, extra] of [[0, {}], [1, NO_TUNING]]) {
      const m = await measure(size, extra)
      if (!m) {
        console.error(`rttyfit-probe: RTTY at ${tag} never drew`)
        process.exitCode = 2
        throw new Error('no RTTY')
      }
      if (!/^(xs|sm|md|lg|xl)$/.test(m.vp)) red(`RTTY at ${tag}: no viewport stamp (${m.vp}) — the measurement raced the layout`)
      row.push(`${which ? 'hidden' : 'shown'}: cockpit scrolls ${m.valve} px (at most ${BEFORE[tag]}), strip ${m.strip} px, zoom ${m.z}`)
      for (const r of reds(tag, which, m)) red(r)
    }
    console.log(`rttyfit-probe: ${tag.padEnd(22)} tuning scope ${row.join(' · tuning scope ')}`)
  }
  // THE CONTROL.
  const size = [FLOOR, '100']
  const m = await measure(size, {}, PLANT)
  const caught = m ? reds(tagOf(size), 0, m).filter((r) => r.includes('cockpit scrolls')) : []
  if (caught.length === 0) red(`CONTROL FAILED — a planted 480 px margin under the head passed check 1 (cockpit scrolls ${m?.valve}); the check cannot fail`)
  else console.log(`rttyfit-probe: CONTROL — ${caught[0]} (caught)`)
  // CHECK 4'S CONTROL: the meters cell held 200 px wide at the floor must be caught as cut.
  {
    const mc = await measure([FLOOR, null], {}, METERS_PLANT)
    const hit = mc ? reds(tagOf([FLOOR, null]), 0, mc).filter((r) => r.includes('meters are cut')) : []
    if (hit.length === 0) red(`CONTROL FAILED — the meters cell planted 200 px wide at 1366×768 passed check 4 (${JSON.stringify(mc?.meters)}); the check cannot fail`)
    else console.log(`rttyfit-probe: CONTROL — ${hit[0]} (caught)`)
  }
  for (const size of PICTURE_SIZES) {
    const p = (await measure(size, {}, null, PICTURE))?.after
    if (p == null) { red(`RTTY at ${tagOf(size)}: the waterfall's picture never drew`); continue }
    if (p.pic < PICTURE_MIN - 0.5) red(`RTTY at ${tagOf(size)}: the waterfall's picture is ${p.pic} layout px, under ${PICTURE_MIN} (header ${p.head}, box ${p.box})`)
    else console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} waterfall picture ${p.pic} layout px; header ${p.head}, box ${p.box}`)
  }
  // IN EVERY LANGUAGE where the head is its sm fill (the board hides the divider under md, so the operator cannot drag it
  // taller): the waterfall's header wraps by its words, and the worst language's wrap is what the fill must hold.
  for (const size of PICTURE_SM) {
    let worst = null
    const each = []
    for (const loc of LOCALES) {
      const p = (await measure(size, { 'nexus.locale': loc }, null, PICTURE))?.after
      if (p == null) { red(`RTTY at ${tagOf(size)} ${loc}: the waterfall's picture never drew`); continue }
      if (p.pic < PICTURE_MIN - 0.5) red(`RTTY at ${tagOf(size)} ${loc}: the waterfall's picture is ${p.pic} layout px, under ${PICTURE_MIN} (header ${p.head}, box ${p.box})`)
      if (!worst || p.pic < worst.pic) worst = { ...p, loc }
      each.push(`${loc} ${p.pic}/${p.head}`)
    }
    console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} picture/header by language: ${each.join(', ')}`)
    if (worst) console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} in ${LOCALES.length} languages the least waterfall picture is ${worst.pic} layout px (${worst.loc}: header ${worst.head}, box ${worst.box})`)
  }
  // The head's floor holds a header of any height: planted 30em tall, the row grows past its cap to keep the 40 px.
  const pf = (await measure([LAPTOP, '175'], {}, PICTURE_PLANT, PICTURE))?.after
  if (pf == null || pf.pic < PICTURE_MIN - 0.5) red(`RTTY at 1366×768 / 175 % with the waterfall's header planted 30em tall: the picture is ${pf?.pic} layout px, under ${PICTURE_MIN} (the head's floor did not hold it)`)
  else console.log(`rttyfit-probe: the waterfall's header planted 30em tall at 1366×768 / 175 %: a ${pf.pic} px picture (header ${pf.head}, box ${pf.box}): the head's floor holds it`)
  const pc = (await measure([LAPTOP, '175'], {}, PICTURE_PLANT + ' ' + NO_FLOOR, PICTURE))?.after
  if (pc == null || pc.pic >= PICTURE_MIN - 0.5) red(`CONTROL FAILED — with the waterfall's header taller than its box and the head's floor taken away, the picture at 1366×768 / 175 % is ${pc?.pic}; the picture check cannot fail`)
  else console.log(`rttyfit-probe: CONTROL — the waterfall's header taller than its box, the head's floor taken away, at 1366×768 / 175 %: a ${pc.pic} px picture (caught)`)
  const dividerRed = (tag, d) => (!d || d.now == null ? `RTTY at ${tag}: in edit mode the waterfall divider announces no value`
    : Math.abs(d.now - d.row) > 1 || d.now < d.min || d.now > d.max ? `RTTY at ${tag}: after a resize the waterfall divider announces ${d.now} (${d.min}–${d.max}) for a ${d.row} px row (${d.onScreen} on screen)` : null)
  let liveInEdit = null
  for (const size of DIVIDER_SIZES) {
    const m = await measure(size, {}, null, DIVIDER, null, true, true)
    const ir = inertRed(tagOf(size), m?.outside)
    if (ir) red(ir)
    if (!m?.editing) { red(`RTTY at ${tagOf(size)}: edit mode did not begin from Boards ▸ Edit this board…`); continue }
    const d = m.after
    const r = dividerRed(tagOf(size), d)
    if (r) red(r)
    else console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} outside edit mode the divider's box is inert (${JSON.stringify(m.outside)}); in edit mode, after a resize, it announces ${d.now} (${d.min}–${d.max}) for a ${d.row} px row`)
    console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} Boards menu ${m.boards?.whole ? 'opened whole' : 'opened capped'}; Edit this board… took ${m.boards?.wheels ?? '?'} turns of the wheel`)
    liveInEdit ??= await measure(size, {}, null, SEAM, null, false, true).then((e) => e?.after ?? null)
  }
  // THE DIVIDER'S CONTROLS: the waterfall's cell planted 30 px tall, which its divider does not announce; and the box read
  // in edit mode (a live divider) held to the inert rule.
  {
    const c = (await measure([FHD, null], {}, '.board-frame[data-frame="rtty"] > .board-head > .board-cell:has([data-pane="waterfall"]) { height: 30px !important; min-height: 0 !important }', DIVIDER, null, true, true))?.after
    const r = c ? dividerRed('1920×1080 (cell planted 30 px)', c) : null
    if (r == null) red(`CONTROL FAILED — the waterfall's cell planted 30 px tall passed the divider check (${JSON.stringify(c)}); the check cannot fail`)
    else console.log(`rttyfit-probe: CONTROL — ${r} (caught)`)
    const i = inertRed('edit mode (held to the inert rule)', liveInEdit)
    if (i == null) red(`CONTROL FAILED — the head's divider in edit mode passed the inert rule (${JSON.stringify(liveInEdit)}); the check cannot fail`)
    else console.log(`rttyfit-probe: CONTROL — ${i} (caught)`)
  }
  for (const size of TOOLBAR_SIZES) {
    const t = (await measure(size, {}, null, TOOLBAR))?.after
    if (!t) red(`RTTY at ${tagOf(size)}: the waterfall's header never drew`)
    else if (t.bad.length) red(`RTTY at ${tagOf(size)}: ${t.bad.length} of the waterfall header's ${t.n} controls are drawn outside the waterfall's box once revealed (${t.bad.slice(0, 6).join(', ')})`)
    else console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} waterfall header: ${t.n} controls, each inside the waterfall's box once revealed`)
  }
  const tc = (await measure([offMatrix(700, 800), '175'], {}, TOOLBAR_PLANT + ' ' + NO_FLOOR, TOOLBAR))?.after
  if (!tc?.bad.length) red(`CONTROL FAILED — with the waterfall's box letting its toolbar overflow, no header control was drawn outside the box at 700×800 / 175 % (the head's floor taken away); the toolbar check cannot fail`)
  else console.log(`rttyfit-probe: CONTROL — the toolbar let overflow at 700×800 / 175 %: ${tc.bad.length} outside the box (caught)`)
  if (code === 0) console.log('rttyfit-probe: PASS — RTTY scrolls no more than 1.21.0 did, at every size, its stop controls and the power’s − / + on screen wherever it does not scroll, the TX strip’s meters whole from the comfort floor up, every waterfall header control inside its row once revealed, a waterfall picture of at least 40 layout px, the header’s observer settling within 2 writes, and the controls were caught')
  process.exitCode = process.exitCode || code
} catch (e) {
  if (!process.exitCode) {
    console.error(`rttyfit-probe: ${e?.stack ?? e}`)
    process.exitCode = 2
  }
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
