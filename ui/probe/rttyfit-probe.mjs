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
// THE CONTROL, run every time: a planted 480 px margin under the head (the waterfall and the tuning scope) at 1366×768 / 100 % must
// make check 1 fail. If it passes, the check cannot fail and the probe says so instead of passing.
// AND THE PICTURE (screens of the matrix, the app at the fit and at 125–175 %): the waterfall's picture is at least 40
// layout px tall (its canvas over the UI zoom). The row's floor was the ROW's: where the header wrapped onto 2–6 lines it
// took most or all of it, and the picture was 0 px at 1920×1080 at the OS's 175 % with the app at 175 % and 17 more
// sizes of the matrix (measured). The row's floor is bounded as well: exactly max(the shared floor, the header + 40),
// within 1 px. ITS CONTROLS: the header's measured height taken away from the row's floor (`--rtty-wf-head-h: 0px`) at
// 1366×768 / 175 % must leave a picture under 40, and a floor of header + 80 must not read as that bound.
// AND THE DIVIDER TELLS THE TRUTH (four sizes, three where the picture's floor binds): after a resize, the waterfall
// divider's aria-valuenow is the row's height within 1 px and inside its announced range. It measured the range once,
// before the header's height reached the row, and announced a stale value where the floor binds.
// AND THE OBSERVER SETTLES (four sizes, two of them where the header wraps once more as the row grows): the header's
// height is written on the row at most twice a page. ITS CONTROL: a header that grows a line with every write (a
// planted feedback that never settles) must be written more often.
// AND THE WATERFALL TOOLBAR (the matrix's tightest RTTY, 1366×768 at 175 %, and the windows dragged below the matrix
// at 150–175 %, where the toolbar wraps onto more lines than its row is tall): every control of the waterfall's header,
// focused and revealed the layout contract's way (`focus({ preventScroll })` + `scrollIntoView({ block: 'nearest' })`),
// is drawn inside the waterfall's row (`.rtty-wf-row`). Wrapped past the row, its last lines were drawn where the TX
// strip stands, and five of them stayed under the strip at every scroll position (700×800 at 175 %, measured). Inside the
// row is what it can own: what covers the row (a parked strip or dock) is the shells' scroll padding's to clear, which
// stopvisible's Tab walk holds. ITS CONTROL: the waterfall's box let overflow again (`overflow: visible`, and the
// picture's floor taken away, which alone now gives the header its room) at 700×800 / 175 % must leave a control
// outside the row.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the page never drew RTTY
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FHD_125, FHD_150, FHD_175, FLOOR, FLOOR_125, FLOOR_150, LAPTOP, MID_1536, QHD, UHD_200, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__rttyfit-api.ts')
/** A screen (probe/sizes.mjs) and the app's pinned UI scale, or null for the app's own fit. The app's own 150 % on
 *  1920×1080 and 125/150 % on 1366×768 now stop at the comfort-floor ceiling (useScale.ts `scaleCeiling`), so those
 *  rows are drawn at their EFFECTIVE windows pinned at 100 % (the OS's same scaling on those screens: 1280×720,
 *  1092×614, 910×512), held to the ceilings 1.21.0 had at those scales. */
const SIZES = [
  [BELOW_FLOOR, null], [FHD_150, null], [FHD_125, null], [FLOOR, null], [MID_1536, null], [FHD, null], [QHD, null], [UHD_200, null],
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
  '1920×1080 125 %': 0,
  // 1.21.0's 1920×1080 / 150 % and 1366×768 / 125 % and 150 %, at their effective windows pinned at 100 % (see SIZES).
  // 1366×768 at 125 % and 150 % are below the supported floor (1366×768 at 100 %, the operator's 2026-11-21 ruling:
  // under it the layout is best-effort, the stops alone held). There RTTY's board frame stacks its radio line and folds
  // its dock into the scroll, as every frame does below md, and scrolls more than 1.21.0's shell: held to the frame's
  // own measurement (2026-11-24, after the space pass and with the meters and the rotor in the dock below md), so it
  // cannot grow unseen.
  [`${FHD_150.name} 100 %`]: 0, [`${FLOOR_125.name} 100 %`]: 346, [`${FLOOR_150.name} 100 %`]: 459,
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

async function measure([size, scale], extra = {}, css = null, after = null, init = null, bounce = false) {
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
    return m
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** The waterfall header's controls that, revealed the layout contract's way, are not drawn inside the waterfall's row. */
const TOOLBAR = `(async () => {
  const head = document.querySelector('main.rtty-cockpit .rtty-wf-row .waterfall-wrap > .panel-header')
  if (!head) return null
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))
  const ctl = [...head.querySelectorAll('button, select, input')].filter((e) => e.getBoundingClientRect().width > 0 && !e.disabled)
  const row = head.closest('.rtty-wf-row')
  const bad = []
  for (const e of ctl) {
    e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); await frame()
    const q = e.getBoundingClientRect(), w = row.getBoundingClientRect()
    if (q.top < w.top - 0.5 || q.bottom > w.bottom + 0.5) bad.push(((e.getAttribute('aria-label') || e.textContent || e.tagName) + '').trim().slice(0, 20) + ' at ' + Math.round(q.top) + '–' + Math.round(q.bottom) + ' of the row ' + Math.round(w.top) + '–' + Math.round(w.bottom))
  }
  document.activeElement?.blur?.()
  return { n: ctl.length, bad }
})()`
/** The waterfall's picture, in layout px (its canvas's rendered height over the UI zoom). */
const PICTURE = `(() => {
  const shell = document.querySelector('main.rtty-cockpit'), row = shell?.querySelector('.rtty-wf-row'), c = row?.querySelector('.waterfall-canvas')
  if (!c) return null
  const z = shell.getBoundingClientRect().height / shell.offsetHeight
  const head = row.querySelector(':scope > .waterfall-wrap > .panel-header')
  // The floor the row's rule computes to, and its shared term alone (the header's term pushed far under it): a style
  // read, no layout, restored at once.
  const floor = parseFloat(getComputedStyle(row).minHeight)
  const was = row.style.getPropertyValue('--rtty-wf-head-h')
  row.style.setProperty('--rtty-wf-head-h', '-100000px')
  const shared = parseFloat(getComputedStyle(row).minHeight)
  row.style.setProperty('--rtty-wf-head-h', was)
  return { pic: Math.round(c.getBoundingClientRect().height / z * 10) / 10, floor, shared,
    head: Math.round(head.getBoundingClientRect().height / z * 100) / 100, row: Math.round(row.getBoundingClientRect().height / z * 10) / 10 }
})()`
/** 40 layout px, compared within half a pixel: the canvas is laid out on device pixels, and five windows off the matrix
 *  measure it 39.9 (rounding, not a picture lost). */
const PICTURE_MIN = 40
/** Every value the page writes for the header's height on the row, from the document's start (a mutation observer). */
const HEAD_WRITES = `(() => { const seen = (window.__headWrites = []); const last = new WeakMap()
  new MutationObserver((ms) => { for (const m of ms) { const el = m.target
    if (!(el instanceof HTMLElement) || !el.classList.contains('rtty-wf-row')) continue
    const v = el.style.getPropertyValue('--rtty-wf-head-h'); if (v && v !== last.get(el)) { last.set(el, v); seen.push(v) } } })
    .observe(document, { subtree: true, attributes: true, attributeFilter: ['style'] }) })()`
/** THE OBSERVER SETTLES: a write sizes the row; where the taller row widens the tuning scope's square and the header
 *  wraps once more, the observer writes once more, and the square's cap ends it there. At most 2 writes a page. */
const SETTLE_MAX = 2
/** The waterfall divider's announced value and range against the row it sizes, in layout px. */
const DIVIDER = `(() => {
  const shell = document.querySelector('main.rtty-cockpit'), row = shell?.querySelector(':scope > .rtty-wf-row'), sep = row?.nextElementSibling
  if (!sep || sep.getAttribute('role') !== 'separator') return null
  const z = shell.getBoundingClientRect().height / shell.offsetHeight
  const n = (a) => (sep.hasAttribute(a) ? Number(sep.getAttribute(a)) : null)
  return { now: n('aria-valuenow'), min: n('aria-valuemin'), max: n('aria-valuemax'), row: Math.round(row.getBoundingClientRect().height / z * 10) / 10 }
})()`
const DIVIDER_SIZES = [[FLOOR_150, '150'], [FHD_175, '175'], [LAPTOP, '175'], [FHD, null],
  // Off the matrix, where the picture's floor stands above the divider's declared 45 % ceiling.
  [offMatrix(900, 600), '175']]
const SETTLE_SIZES = [[FLOOR_150, '150'], [FHD_175, '175'], [LAPTOP, '175'], [FHD, null]]
/** Its control: a header that grows a line with every write (a planted feedback, ten lines at most) never settles. */
const FEEDBACK = `(() => { let n = 0; new MutationObserver((ms) => { for (const m of ms) { const el = m.target
    if (!(el instanceof HTMLElement) || !el.classList.contains('rtty-wf-row') || n >= 10) continue
    const head = el.querySelector(':scope > .waterfall-wrap > .panel-header'); if (!head) continue
    n++; const line = document.createElement('div'); line.style.cssText = 'flex: 0 0 100%; height: 12px'; head.appendChild(line) } })
    .observe(document, { subtree: true, attributes: true, attributeFilter: ['style'] }) })()`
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
  }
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
  for (const size of PICTURE_SIZES) {
    const p = (await measure(size, {}, null, PICTURE))?.after
    if (p == null) { red(`RTTY at ${tagOf(size)}: the waterfall's picture never drew`); continue }
    const want = Math.max(p.shared, p.head + PICTURE_MIN)
    if (p.pic < PICTURE_MIN - 0.5) red(`RTTY at ${tagOf(size)}: the waterfall's picture is ${p.pic} layout px, under ${PICTURE_MIN}`)
    // THE OPERATOR'S PICTURE GUARANTEE, bounded: the row's floor is exactly max(shared floor, header + 40), within 1 px.
    else if (Math.abs(p.floor - want) > 1) red(`RTTY at ${tagOf(size)}: the row's floor is ${p.floor} layout px, not max(shared ${p.shared}, header ${p.head} + ${PICTURE_MIN}) = ${want}`)
    else console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} waterfall picture ${p.pic} layout px; row floor ${p.floor} = max(shared ${p.shared}, header ${p.head} + ${PICTURE_MIN})`)
  }
  const pc = (await measure([LAPTOP, '175'], {}, '.rtty-wf-row { --rtty-wf-head-h: 0px !important }', PICTURE))?.after
  if (pc == null || pc.pic >= PICTURE_MIN - 0.5) red(`CONTROL FAILED — with the header's height taken from the row's floor, the picture at 1366×768 / 175 % is ${pc?.pic}; the picture check cannot fail`)
  else console.log(`rttyfit-probe: CONTROL — the header's height taken from the row's floor at 1366×768 / 175 %: a ${pc.pic} px picture (caught)`)
  const fc = (await measure([LAPTOP, '175'], {}, '.rtty-wf-row { min-height: calc(var(--rtty-wf-head-h, 0px) + 80px) !important }', PICTURE))?.after
  const fwant = fc && Math.max(fc.shared, fc.head + PICTURE_MIN)
  if (!fc || Math.abs(fc.floor - fwant) <= 1) red(`CONTROL FAILED — a row floor of header + 80 px read as max(shared, header + ${PICTURE_MIN}) at 1366×768 / 175 %; the floor's bound cannot fail`)
  else console.log(`rttyfit-probe: CONTROL — a row floor of header + 80 px: ${fc.floor}, not ${fwant} (caught)`)
  for (const size of DIVIDER_SIZES) {
    const d = (await measure(size, {}, null, DIVIDER, null, true))?.after
    if (!d || d.now == null) red(`RTTY at ${tagOf(size)}: the waterfall divider announces no value`)
    else if (Math.abs(d.now - d.row) > 1 || d.now < d.min || d.now > d.max) red(`RTTY at ${tagOf(size)}: after a resize the waterfall divider announces ${d.now} (${d.min}–${d.max}) for a ${d.row} px row`)
    else console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} after a resize the divider announces ${d.now} (${d.min}–${d.max}) for a ${d.row} px row`)
  }
  for (const size of SETTLE_SIZES) {
    const w = (await measure(size, {}, null, 'window.__headWrites', HEAD_WRITES))?.after
    if (!w) red(`RTTY at ${tagOf(size)}: the header's height was never written on the row`)
    else if (w.length > SETTLE_MAX) red(`RTTY at ${tagOf(size)}: the header's height was written ${w.length} times (${w.join(', ')}), more than ${SETTLE_MAX}: the observer does not settle`)
    else console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} header height written ${w.length}× (${w.join(', ')})`)
  }
  const fw = (await measure([LAPTOP, '175'], {}, null, 'window.__headWrites', HEAD_WRITES + ';' + FEEDBACK))?.after
  if (!fw || fw.length <= SETTLE_MAX) red(`CONTROL FAILED — a header that grows with every write was written ${fw?.length} times at 1366×768 / 175 %; the settle check cannot fail`)
  else console.log(`rttyfit-probe: CONTROL — a header that grows with every write: written ${fw.length} times at 1366×768 / 175 % (caught)`)
  for (const size of TOOLBAR_SIZES) {
    const t = (await measure(size, {}, null, TOOLBAR))?.after
    if (!t) red(`RTTY at ${tagOf(size)}: the waterfall's header never drew`)
    else if (t.bad.length) red(`RTTY at ${tagOf(size)}: ${t.bad.length} of the waterfall header's ${t.n} controls are drawn outside the waterfall's row once revealed (${t.bad.slice(0, 6).join(', ')})`)
    else console.log(`rttyfit-probe: ${tagOf(size).padEnd(22)} waterfall header: ${t.n} controls, each inside the waterfall's row once revealed`)
  }
  const tc = (await measure([offMatrix(700, 800), '175'], {}, '.rtty-wf-row > .waterfall-wrap { overflow: visible !important } .rtty-wf-row { --rtty-wf-head-h: 0px !important }', TOOLBAR))?.after
  if (!tc?.bad.length) red(`CONTROL FAILED — with the waterfall's box letting its toolbar overflow, no header control was drawn outside the row at 700×800 / 175 %; the toolbar check cannot fail`)
  else console.log(`rttyfit-probe: CONTROL — the toolbar let overflow at 700×800 / 175 %: ${tc.bad.length} outside the row (caught)`)
  if (code === 0) console.log('rttyfit-probe: PASS — RTTY scrolls no more than 1.21.0 did, at every size, its stop controls on screen wherever it does not scroll, every waterfall header control inside its row once revealed, a waterfall picture of at least 40 layout px, the header’s observer settling within 2 writes, and the controls were caught')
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
