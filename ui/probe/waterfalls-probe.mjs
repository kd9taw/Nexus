// Every mode's waterfall in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop waterfalls`.
//
// The operator's ruling (2026-10-26, "width and height to be consistent"): every mode's waterfall starts at the
// SAME full width and the SAME default height, 25 % of its cockpit — FT8/FT4 in both layouts, Phone, CW, JS8,
// JTTY, PSK, RTTY and Tempo. SSTV keeps its bigger stage (its decoded picture shows there): its width is checked,
// its height is not. FT on its board frame (the operator, 2026-11-22: FT keeps its own height) is measured on its
// head's divider and, like SSTV, held to the width, the picture and the stops but not the 25 % (see NO_HEIGHT). The probe serves the REAL app (index.html, main.tsx, App) with the app's own Vite config and
// src/api.ts swapped for probe/waterfalls-api.ts, opens each mode with fresh storage at 1366×768 at
// 175 %, the comfort floor (1366×768), 1920×1080, 2560×1440 and 4K at 200 % (probe/sizes.mjs; the app fits its own zoom, as it does
// on those screens), and measures the strip each
// waterfall's height divider sizes. It asserts:
//   1. THE DEFAULT IS 25 % OF THE COCKPIT: the height the divider announces is 25 % of its shell's content box,
//      clamped by the range the divider announces (the layout's own floors: on a short window a cockpit's panes
//      and dock can hold the strip below 25 %, and the divider then stands at its ceiling, which is reported).
//   2. THE SAME WIDTH: every waterfall's strip is as wide as every other one at that size, net of its shell's own
//      scrollbar where the shell scrolls, within 10 px (the
//      shells' padding differs by 4 px a side; Phone's and CW's scope panels draw the picture 8 px in from each
//      edge, which the table reports).
//      Phone's and CW's scope in the Console (from 1600 px on a 1080-class window) stands between its head's two
//      side columns and is not held to it there; in the Strip, and on every other screen, it is.
//   3. THE SAME HEIGHT: every strip the layout lets reach 25 % is the same height on the screen, within 3 px,
//      wherever their cockpits are the same height.
//   4. Stop TX, Tune and Phone's PTT are on screen and the topmost thing where they stand; CW's pane region keeps
//      its floor and its shell does not scroll.
//   6. RTTY (2026-10-26): its tuning scope stands RIGHT of the waterfall in the same strip, so with the scope
//      shown the strip is exactly as tall as with it hidden (the scope costs the waterfall no height), and that is
//      the COMMON height — 25 % of the cockpit, as tall as JS8's, which has the same cockpit — wherever RTTY's own
//      panes let the strip reach it (from 1366×768 up; on a short window the decoded text's and the log strip's
//      floors hold it lower with or without the scope, as PSK's and CW's are held, and the table says so). The
//      square keeps its size (at least what it was in its old place left of the decoded text, measured before
//      the move: TUNING_BEFORE, by CSS window; the floor has no such measurement and is not held to one), its nudges and words are on screen with nothing scrolled, RTTY's cockpit does not scroll,
//      and with the scope hidden the waterfall takes the strip's full width.
//   7. THE CW SCOPE'S HiDef/Fast SWITCH (2026-10-27): on the CW scope at every size, reading HiDef (the default),
//      on screen, the topmost thing where it stands, inside the scope, and its header row not overflowing; a
//      click turns it to Fast and it is still on screen. Phone shows no such switch.
//   5. PHONE'S LEFT SIDE: with Band Activity on the side, the scope is exactly as wide as without it, and the side
//      starts under the TX strip. (Tempo's stacked collapse is below md, under the comfort floor: best effort.)
//   8. CW ON A RADIO WITH ITS OWN SCOPE (2026-11-04): its scope strip opens at 40 % of the cockpit (clamped by the
//      divider's range) in each of the RF / Audio / Both views, with Stop TX and Tune on screen; with no scope of its
//      own it opens at 25 % (check 1).
//   9. A PICTURE AT EVERY SIZE (2026-11-12, "the operator must see a waterfall"): every mode's waterfall draws at least
//      2em of picture (28 CSS px of the app's own, under its zoom), not only its head. On the floor screen FT's strip gave
//      way to its lower region alone and drew 0 px, and Phone's scope 10 px.
//  10. RTTY'S HEAD IS ONE LINE (2026-11-14): beside its tuning scope at every size, the waterfall's head (title, hint and
//      controls) stands on one line. On the floor screen it wrapped to two beside the scope (a 552-563 px waterfall)
//      and the second line came out of the picture.
//  11. EVERY STRIP DIVIDER FOLLOWS THE POINTER (2026-11-21), IN EDIT MODE (2026-11-26: a board head's height changes
//      only while its board is edited, and is applied on the drop; outside edit mode the divider's box is no control,
//      which the table's rows assert; Tempo is the one named exception, the operator's ruling on #549: its factory board
//      keeps the live drag outside edit mode while off the air, and on the air its box is no control either, which
//      the Tempo-on-the-air rows assert). So each framed screen is put in edit mode first, as an operator does, and what
//      follows the pointer is the divider itself, as a preview: the head and the transmit strip under it move once, on
//      the release. With a REAL mouse (pressed on the divider, moved 10 px at a
//      time to 40 px, each way, and let go), on every horizontal strip divider of FT in both layouts, Tempo, SSTV,
//      RTTY, CW, PSK, JS8, JTTY and Phone, at 1366×768 and 1920×1080: at every step the divider is where the pointer
//      is, or stopped at an end of the range it announces; it stays where it was let go; and the page reports no
//      ResizeObserver loop. A divider's own live paint resizes its neighbours, which it watches: re-fitted there, it
//      stood still under the pointer and jumped on release (the keyboard's steps cannot show this: each one commits).
// THE CONTROLS, run every time: JS8 with its divider moved one step (the default no longer 25 %) must fail check
// 1, and Phone with a planted 360 px margin on its board head must fail check 2. If either passes, the checks
// cannot fail and the probe says so instead of passing.
// Check 8's: the radio-scope CW page held to 25 % must fail. Check 9's: FT at 1366×768 at 175 % with its waterfall's floor taken off
// (the shape that shipped) must draw too little picture. RTTY's two (6): a planted ceiling on its strip must fail the
// Check 11's: RTTY with its strip's height pinned from the sheet for the length of each press (what a re-fit on every
// frame did) must not follow.
// common height, and a planted 60 px square must fail the scope's size. The CW switch's (7): a planted cover over
// it must fail its reach. Check 10's: a planted wide control in RTTY's head must wrap it.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a page never drew its waterfall
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FLOOR, LAPTOP, QHD, UHD_200, css, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
// Served under a name with no file behind it, beside the source (so its relative import resolves the same):
// the dependency scan reads files from disk, and the source alone lacks most of api.ts's exports.
const STUB_API = join(UI, 'probe', '__waterfalls-api.ts')
const SIZES = [BELOW_FLOOR, FLOOR, FHD, QHD, UHD_200]
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { js8: true, jtty: true, rtty: true, psk: true, sstv: true } })
/** [name, hash, extra storage]. Roster is FT's stock layout. */
const VIEWS = [
  ['FT8 Roster', 'operate', {}],
  ['FT8 Classic', 'operate', { 'nexus.operate.layout': 'classic' }],
  ['Phone', 'phone', {}],
  ['CW', 'cw', {}],
  ['JS8', 'js8', {}],
  ['JTTY', 'jtty', {}],
  ['PSK', 'psk', {}],
  ['RTTY', 'rtty', {}],
  ['Tempo', 'chat', { 'nexus.workspace': 'msg' }],
  ['SSTV', 'sstv', {}],
]
// FT's waterfall stands in its board frame's head at the head's own height (the board's fill height per width class,
// set for the operator's 1366×768 notes: at least six rows in each feed), not at 25 % of the frame: the operator's
// choice (2026-11-22), FT keeps its own height, for more calls on screen at 1366×768. Its width, its picture and its
// stop controls are still held.
// Phone and CW stand in their board frames too (2026-11-22, the same ruling as FT's, logged for the operator): their scope
// is the head's fill row, at the board's head height per width class, so they join FT here; their width, their picture and
// their stops are still held. CW's taller strip on a radio with its own scope (check 8) is a head height of the board's now.
// RTTY, PSK, JTTY, Tempo and JS8 stand in their board frames too (step six of the redesign, FT's ruling and the step's
// design: the head's fill row at the board's head height per width class); their width, their picture and their stops
// are still held, and RTTY's tuning scope still stands right of the waterfall, in the head's row.
const NO_HEIGHT = new Set(['SSTV', 'FT8 Roster', 'FT8 Classic', 'Phone', 'CW', 'RTTY', 'PSK', 'JTTY', 'Tempo', 'JS8'])
/** RTTY's tuning square on screen, CSS px, in its old place left of the decoded text (measured on the tree before
 *  the 2026-10-26 move, in these CSS windows): the size it keeps. 4K at 200 % is the 1920×1080 window; the floor's
 *  780×438 was never measured, so there is nothing to hold it to. */
const TUNING_BEFORE = { '1366×768': 142, '1920×1080': 201, '2560×1440': 202 }
const RTTY_NO_TUNING = { 'nexus.panels.rtty.main': JSON.stringify({ v: 1, state: { tuning: 'removed' }, share: {} }) }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The waterfall strip and everything the checks read, in CSS px (`cs`) and on-screen px (`px`). */
const MEASURE = `(() => {
  const vis = (el) => el && el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0
  const zoomOf = (el) => el.currentCSSZoom || parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  const content = (el) => {
    const s = getComputedStyle(el), n = (v) => parseFloat(v) || 0
    return el.getBoundingClientRect().height / zoomOf(el) - n(s.paddingTop) - n(s.paddingBottom) - n(s.borderTopWidth) - n(s.borderBottomWidth)
  }
  // FT, Phone and CW on their board frames: the waterfall (FT) or the scope (Phone, CW) is a widget of the board's head,
  // and the head's divider (under the head) sets the head's fill height, which is its.
  const frame = [...document.querySelectorAll('.board-frame')].find(vis)
  const headWf = frame && [...frame.querySelectorAll('.board-head [data-widget="waterfall"], .board-head [data-widget="radioScope"]')].find(vis)
  // The divider's BOX stands under the head at all times; it is a divider (a separator that announces a height) only
  // while the board is being edited. Outside edit mode the height is read off the head itself.
  const headSeam = headWf && [...frame.querySelectorAll('.board-head-seam')].find(vis)
  const headLive = !!headSeam && headSeam.getAttribute('role') === 'separator'
  const sep = headSeam ?? [...document.querySelectorAll('.pane-splitter.horizontal[role="separator"]')].filter(vis).find((s) => {
    const p = s.previousElementSibling
    return p && (p.matches('.waterfall-wrap, .ph-scope-panel') || p.querySelector('.waterfall-canvas, .ph-scope-canvas-wrap'))
  })
  // Tempo stacked: every divider is hidden in the collapse, and the strip is the workspace's own.
  const strip = headSeam ? headWf : sep ? sep.previousElementSibling : [...document.querySelectorAll('.layout[data-three-pane] > .waterfall-wrap')].find(vis)
  if (!strip || !strip.querySelector('.waterfall-canvas, .ph-scope-canvas-wrap')) return null
  const canvas = strip.querySelector('.waterfall-canvas, .ph-scope-canvas-wrap')
  const shell = strip.closest('main')
  const r = strip.getBoundingClientRect(), c = canvas.getBoundingClientRect()
  // (A head whose divider is not live: the height it stands at, which is all of its range until the board is edited.)
  const num = (a) => (headSeam && !headLive ? r.height / zoomOf(strip) : sep ? Number(sep.getAttribute(a)) : null)
  // Is this button the topmost thing at its own centre, inside the window?
  const reach = (b) => {
    const q = b.getBoundingClientRect()
    if (q.width < 1 || q.bottom > innerHeight || q.top < 0 || q.right > innerWidth) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === b || b.contains(t))
  }
  const stops = [...shell.querySelectorAll('button')].filter((b) => vis(b) && /^(stop tx|tune|stop)$/i.test(b.textContent.trim()))
  const ptt = shell.querySelector('.ph-ptt')
  // A frame's region is its board canvas.
  const region = shell.querySelector(':scope .cockpit-panes') ?? shell.querySelector(':scope > .board-canvas')
  const side = shell.querySelector('.cockpit-left')
  const txstrip = shell.querySelector('.cockpit-txstrip')
  return {
    vp: document.documentElement.getAttribute('data-viewport'),
    z: zoomOf(strip),
    now: num('aria-valuenow'), min: num('aria-valuemin'), max: num('aria-valuemax'),
    shellCs: content(shell), stripCs: r.height / zoomOf(strip),
    // In a board frame the waterfall shares its head row with other widgets (RTTY's tuning scope, a ticked radio scope):
    // the strip's width is the head's, as the cockpit's strip was the row holding both.
    framed: !!headSeam,
    // The head's divider is a live control (true only while the board is edited).
    headLive,
    // The waterfall's own cell in a board frame's head (its widget box): what a waterfall alone in the row fills.
    cellW: headSeam ? (() => {
      // The box the waterfall stands in inside its cell (a frame's picture box, its border inside the cell): its
      // content width, in window px.
      const box = strip.querySelector('.waterfall-wrap')?.parentElement ?? strip
      const st = getComputedStyle(box), z = zoomOf(box)
      return Math.round(box.getBoundingClientRect().width - ((parseFloat(st.borderLeftWidth) || 0) + (parseFloat(st.borderRightWidth) || 0)) * z)
    })() : null,
    px: { w: Math.round(headSeam ? strip.closest('.board-head').getBoundingClientRect().width : r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), canvasW: Math.round(c.width), canvasH: Math.round(c.height) },
    stops: stops.map((b) => [b.textContent.trim(), reach(b)]),
    ptt: ptt ? reach(ptt) : null,
    region: region ? { h: region.getBoundingClientRect().height / zoomOf(region), floor: parseFloat(getComputedStyle(region).minHeight) || 0 } : null,
    shellScrolls: shell.scrollHeight > shell.clientHeight + 1,
    // Phone's and CW's Console: the scope stands between two side columns of the head (Band, Mode and Filter on
    // its left, Levels on its right), so its width is the head's less those columns by design.
    betweenColumns: (() => { const h = strip.closest('.board-head'); const w = h && h.getBoundingClientRect().width; return !!h && [...h.children].some((c) => c !== strip.closest('.board-cell') && c.getBoundingClientRect().height > r.height + 40 && c.getBoundingClientRect().width < w / 3) })(),
    // The shell's own scrollbar, in window px: a shell that scrolls (its deficit valve) shows one, and the strip is
    // that much narrower. Check 2 compares widths net of it (offsetWidth less clientWidth, less the borders).
    scrollbar: (() => { const s = getComputedStyle(shell), n = (v) => parseFloat(v) || 0
      return Math.round((shell.offsetWidth - shell.clientWidth - n(s.borderLeftWidth) - n(s.borderRightWidth)) * zoomOf(shell) * 10) / 10 })(),
    wfW: Math.round(strip.querySelector('.waterfall-wrap')?.getBoundingClientRect().width ?? r.width),
    // The waterfall's head: how many lines its shown children stand on (a child starting below the middle of the
    // line before starts a new one), and its height on screen.
    head: (() => {
      const h = strip.querySelector('.waterfall-wrap > .panel-header')
      if (!h) return null
      const kids = [...h.children].filter(vis).map((k) => k.getBoundingClientRect()).sort((a, b) => a.top - b.top)
      let lines = 0, mid = -Infinity
      for (const k of kids) if (k.top >= mid) { lines++; mid = k.top + k.height / 2 }
      return { lines, h: Math.round(h.getBoundingClientRect().height) }
    })(),
    side: side ? { top: Math.round(side.getBoundingClientRect().top) } : null,
    txBottom: txstrip ? Math.round(txstrip.getBoundingClientRect().bottom) : null,
    next: (() => { const n = [...shell.children].find((e) => e.matches('.grid-stations')); return n ? Math.round(n.getBoundingClientRect().top) : null })(),
    vhEff: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vh-eff')) || null,
    // The strip's own em, which its sheet's \`8em\` is (14 px at the body font, not the root's 16).
    fontPx: parseFloat(getComputedStyle(strip).fontSize) || null,
    // The CW scope's HiDef/Fast switch, where one is shown.
    hidef: (() => {
      const b = [...strip.querySelectorAll('button')].find((x) => vis(x) && /^(HiDef|Fast)$/.test(x.textContent.trim()))
      if (!b) return null
      const q = b.getBoundingClientRect(), row = b.parentElement
      return {
        label: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), reach: reach(b),
        inStrip: q.left >= r.left - 1 && q.right <= r.right + 1 && q.top >= r.top - 1,
        rowOverflows: row.scrollWidth > row.clientWidth + 1,
      }
    })(),
    // RTTY's tuning display: its square, where it stands against the waterfall, and whether its nudges and words
    // are on screen without its column scrolling.
    tuning: (() => {
      const col = shell.querySelector('.rtty-tuning')
      if (!vis(col)) return null
      const q = col.getBoundingClientRect(), b = col.querySelector('.rtty-tuning-box').getBoundingClientRect()
      const wf = shell.querySelector('.waterfall-wrap')
      const w = wf ? wf.getBoundingClientRect() : null
      const inCol = (el) => { const e = el.getBoundingClientRect(); return e.height > 0 && e.top >= q.top - 1 && e.bottom <= q.bottom + 1 && e.bottom <= innerHeight }
      return {
        side: Math.round(Math.min(b.width, b.height)), boxW: Math.round(b.width), boxH: Math.round(b.height),
        left: Math.round(q.left), top: Math.round(q.top), bottom: Math.round(q.bottom),
        wfRight: w ? Math.round(w.right) : null, inStrip: (headSeam ? strip.closest('.board-head') : strip).contains(col),
        // In a board frame: the height of the cell the square stands in (its row of the head), which caps it.
        cellH: headSeam && col.closest('.board-widget') ? Math.round(col.closest('.board-widget').getBoundingClientRect().height) : null,
        scrolls: col.scrollHeight > col.clientHeight + 1,
        controls: [...col.querySelectorAll('.rtty-tuning-btn, .rtty-tuning-status')].every(inCol),
      }
    })(),
  }
})()`

// THE API SWAP: every import that resolves to src/api.ts gets the probe's module, which answers the shapes the
// cockpits read and `{}` (or `[]`) for every other export, so no call reaches for a backend that is not there.
const realSrc = await readFile(REAL_API, 'utf8')
const stubSrc = await readFile(STUB_SRC, 'utf8')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
// Every export that answers the app's snapshot answers the stub's own `snapshot`, not `{}`: the cockpits
// hand that answer straight to the app's state, and a `{}` there is a snapshot with no `radio`, which
// takes the whole page down (`snap.radio` read on undefined). The radio-scope setters a native RF feed
// calls are the first to hit it. Read off each signature, never crossing into the next export.
const snapshotNames = new Set(
  [...realSrc.matchAll(/^export (?:async )?function (\w+)\((?:(?!\nexport )[\s\S])*?\)\s*:\s*Promise<AppSnapshot>\s*\{/gm)].map((m) => m[1]),
)
const stubCode =
  stubSrc +
  `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names
    .filter((n) => !own.has(n))
    .map((n) =>
      snapshotNames.has(n)
        ? `export async function ${n}(..._a: unknown[]): Promise<any> { return snapshot }`
        : `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`,
    )
    .join('\n')
const swap = {
  name: 'waterfalls-probe-api',
  enforce: 'pre',
  async resolveId(source, importer, opts) {
    // The dependency scan reads modules from disk: it keeps the real api.ts, which is all it needs.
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

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-waterfalls-probe-'))
const server = await createServer({
  root: UI,
  configFile: join(UI, 'vite.config.ts'),
  cacheDir,
  logLevel: 'warn',
  plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

/** One page: the app at `hash` in the window of `size` (probe/sizes.mjs) with fresh storage plus `extra`, measured once it settles.
 *  `before(evaluate)` may act on the page first (a control's plant). */
async function measure(hash, size, extra = {}, before = null) {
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
    const ls = { 'nexus.workspace': 'dx', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', ...extra }
    await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
    await call('Page.navigate', { url: `${origin}/#${hash}` })
    let m = null
    for (let i = 0; i < 120 && !m; i++) {
      await sleep(250)
      m = await evaluate(MEASURE).catch(() => null)
    }
    if (!m) return null
    if (before) await before(evaluate)
    // Settled: two reads in a row agree (the viewport stamp, the fit zoom and the observers run a frame or two late).
    let last = null
    for (let i = 0; i < 40; i++) {
      await sleep(250)
      m = await evaluate(MEASURE)
      if (last && JSON.stringify(m) === JSON.stringify(last)) break
      last = m
    }
    return m
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** Every visible horizontal strip divider of the page, as the drag check reads it: where it is on screen and the
 *  range it announces (CSS px of the app's own; `z` converts). */
const DIVIDERS = `(() => {
  const vis = (el) => el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  // A STRIP's divider (a waterfall's or a scope's height). A divider between two panes carries the seam class and is another
  // kind: it maps the pointer's place in the pair, so it steps to the pointer on a grab by design.
  return [...document.querySelectorAll('main .pane-splitter.horizontal[role="separator"]:not(.seam)')].filter(vis).filter((e) => e.getAttribute('aria-valuenow') != null).map((e, i) => {
    const r = e.getBoundingClientRect(), n = (a) => Number(e.getAttribute(a))
    e.setAttribute('data-drag-probe', String(i))
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return { i, label: e.getAttribute('aria-label'), x: r.left + r.width / 2, y: r.top + r.height / 2, now: n('aria-valuenow'), min: n('aria-valuemin'), max: n('aria-valuemax'), z, onTop: t === e || e.contains(t) }
  })
})()`
const dividerY = (i) => `(() => { const r = document.querySelector('[data-drag-probe="${i}"]')?.getBoundingClientRect(); return r ? r.top + r.height / 2 : null })()`
const twoFrames = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`

/** Check 11 for one page: every strip divider dragged with a real mouse, 40 px each way. Returns
 *  `{ dividers: [{ label, reds: [...] , moved }], loops, planted }`, or null when the page never drew. `plant` is a
 *  control's CSS, put in force by each press on a divider and taken off at its release — a fault of the DRAG, as the
 *  re-fit on every frame was, while the divider announces the range it has at rest. `planted` counts the presses where the
 *  plant's sheet was in the document, its rules parsed, before the pointer moved. */
async function dragged(hash, size, extra = {}, plant = null) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const mouse = (type, x, y, buttons) => call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    const ls = { 'nexus.workspace': 'dx', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', ...extra }
    await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
    await call('Page.navigate', { url: `${origin}/#${hash}` })
    let m = null
    for (let i = 0; i < 120 && !m; i++) {
      await sleep(250)
      m = await evaluate(MEASURE).catch(() => null)
    }
    if (!m) return null
    // A framed screen's divider works only while its board is edited: begin edit mode as an operator does (Boards ▸
    // Edit this board…), with the real mouse. Check 11 is then held on the divider the operator can actually drag.
    let editing = null
    if (m.framed && !m.headLive) {
      const centre = (sel, text) => evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getBoundingClientRect().width > 0 && (!${JSON.stringify(text)} || (e.textContent ?? '').includes(${JSON.stringify(text)}))); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
      const click = async (at) => { await mouse('mouseMoved', at[0], at[1], 0); await mouse('mousePressed', at[0], at[1], 1); await mouse('mouseReleased', at[0], at[1], 0); await sleep(300) }
      const menu = await centre('.board-menu-btn', '')
      if (menu) await click(menu)
      let item = null
      for (let i = 0; i < 20 && !item; i++) { await sleep(100); item = await centre('[role="menuitem"]', 'Edit this board') }
      if (item) await click(item)
      editing = false
      for (let i = 0; i < 30 && !editing; i++) { await sleep(100); editing = await evaluate(`!!document.querySelector('.board-frame[data-board-editing] > .board-head-seam[role="separator"]')`) }
      if (!editing) return { dividers: [], loops: 0, planted: 0, editing }
    }
    // Settled, as `measure` waits: two reads of the dividers in a row agree.
    let last = ''
    for (let i = 0; i < 40; i++) {
      await sleep(250)
      const now = JSON.stringify(await evaluate(DIVIDERS))
      if (now === last) break
      last = now
    }
    // Planted at rest, the pin also collapses the range the divider announces (it re-measures its neighbours: min = max =
    // now), and the check rightly passes a divider that stops at an announced end. That re-measure lands a frame or more
    // after the sheet, so a plant at rest was caught only while the old range was still on the divider: a race the
    // control lost on a loaded box. Armed on the press instead, the range read before the drag is the true one, and the
    // pin is in force (measured, synchronously, inside the press) before the first move.
    if (plant) await evaluate(`(() => {
      window.__planted = 0
      const s = document.createElement('style'); s.textContent = ${JSON.stringify(plant)}
      addEventListener('pointerdown', (e) => {
        if (!e.target.closest?.('[data-drag-probe]')) return
        document.head.appendChild(s)
        if (s.sheet && s.sheet.cssRules.length > 0) window.__planted++
      }, true)
      addEventListener('pointerup', () => s.remove(), true)
      return 1
    })()`)
    // A ResizeObserver loop is reported to the window as an error.
    await evaluate(`(() => { window.__roLoops = 0; window.addEventListener('error', (e) => { if (/ResizeObserver loop/.test(String(e.message))) window.__roLoops++ }); return 1 })()`)
    const out = []
    for (const d of await evaluate(DIVIDERS)) {
      const reds = []
      let moved = 0
      if (!d.onTop) { out.push({ label: d.label, reds: ['the divider is covered where it would be grabbed'], moved }); continue }
      // The room the divider announces each way, in screen px: it may stop there and nowhere else.
      const room = [(d.max - d.now) * d.z, (d.now - d.min) * d.z]
      for (const dir of [1, -1]) {
        const y0 = await evaluate(dividerY(d.i))
        await mouse('mouseMoved', d.x, y0, 0)
        await mouse('mousePressed', d.x, y0, 1)
        const at = []
        for (const step of [10, 20, 30, 40]) {
          await mouse('mouseMoved', d.x, y0 + dir * step, 1)
          await evaluate(twoFrames)
          at.push((await evaluate(dividerY(d.i))) - y0)
        }
        await mouse('mouseReleased', d.x, y0 + dir * 40, 0)
        await evaluate(twoFrames)
        await sleep(150)
        const rest = (await evaluate(dividerY(d.i))) - y0
        const end = Math.abs(at[3])
        moved = Math.max(moved, end)
        // Following: at each step it is where the pointer is, or it has stopped, and it stops only at an announced end.
        const stopsAt = room.find((r) => Math.abs(end - Math.min(40, r)) <= 3)
        const follows = at.every((v, k) => Math.abs(dir * v - (k + 1) * 10) <= 2 || Math.abs(Math.abs(v) - end) <= 2) && at.every((v) => v === 0 || Math.sign(v) === dir)
        const way = dir > 0 ? 'down' : 'up'
        if (!follows) reds.push(`dragged ${way} 10/20/30/40 px it stood at ${at.map((v) => Math.round(v)).join('/')} px`)
        else if (end < 38 && stopsAt === undefined) reds.push(`dragged ${way} it stopped after ${Math.round(end)} px, at neither end of its announced range (${Math.round(room[0])} px to its ceiling, ${Math.round(room[1])} to its floor)`)
        if (Math.abs(rest - at[3]) > 2) reds.push(`let go ${way} at ${Math.round(at[3])} px it came to rest at ${Math.round(rest)} px`)
      }
      // A divider with room to move that moved nowhere is the fault itself.
      if (Math.max(...room) >= 12 && moved < 8) reds.push(`it announces ${Math.round(Math.max(...room))} px of room and did not move under the pointer`)
      out.push({ label: d.label, reds, moved })
    }
    return { dividers: out, loops: await evaluate('window.__roLoops'), planted: plant ? await evaluate('window.__planted') : 0, editing }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** Check 7 for one page: the CW scope's HiDef/Fast switch reads `label`, on screen and uncovered, inside the scope. */
function hidefRed(name, m, label) {
  const h = m.hidef
  if (!h) return [`${name}: no HiDef/Fast switch on the scope`]
  const reds = []
  if (h.label !== label) reds.push(`${name}: the switch reads ${h.label}, not ${label}`)
  if (h.pressed !== String(label === 'HiDef')) reds.push(`${name}: the switch's pressed state is ${h.pressed} for ${h.label}`)
  if (!h.reach) reds.push(`${name}: the HiDef/Fast switch is not on screen or something covers it`)
  if (!h.inStrip) reds.push(`${name}: the HiDef/Fast switch stands outside the scope`)
  if (h.rowOverflows) reds.push(`${name}: the scope's header row overflows with the switch in it`)
  return reds
}

/** Check 1 for one page: the announced height is `share` of the shell (25 %; 40 % for CW on a radio with its
 *  own scope, check 8), clamped by the announced range. */
function defaultRed(name, m, share = 0.25) {
  const want = Math.min(m.max, Math.max(m.min, share * m.shellCs))
  if (Math.abs(m.now - want) > 2) return `${name}: the divider stands at ${m.now} CSS px, not ${Math.round(share * 100)} % of its ${m.shellCs.toFixed(0)} px cockpit (${want.toFixed(0)}, range ${m.min}–${m.max})`
  if (Math.abs(m.stripCs - m.now) > 2) return `${name}: the strip renders ${m.stripCs.toFixed(0)} CSS px, not the ${m.now} its divider announces`
  return null
}
/** Check 6 for RTTY with its tuning scope shown (`m`), against the same page with it hidden (`bare`): the
 *  scope costs no height, the strip is the common height wherever the cockpit's own panes allow it, and the
 *  scope's size and place. */
function rttyRed(tag, m, bare, js8, before) {
  const reds = []
  const want = 0.25 * m.shellCs
  if (Math.abs(m.stripCs - bare.stripCs) > 2)
    reds.push(`RTTY at ${tag}: the strip is ${m.stripCs.toFixed(0)} CSS px with the tuning scope, ${bare.stripCs.toFixed(0)} without it`)
  // The common height, wherever the strip without the scope reaches it.
  if (!m.framed && bare.stripCs >= want - 2) {
    if (Math.abs(m.now - want) > 2 || Math.abs(m.stripCs - want) > 2)
      reds.push(`RTTY at ${tag}: the strip is ${m.stripCs.toFixed(0)} CSS px (divider ${m.now}, range ${m.min}–${m.max}), not the common 25 % of its ${m.shellCs.toFixed(0)} px cockpit (${want.toFixed(0)})`)
    if (js8 && Math.abs(m.shellCs - js8.shellCs) <= 2 && Math.abs(m.px.h - js8.px.h) > 3) reds.push(`RTTY at ${tag}: the strip is ${m.px.h} px tall, JS8's ${js8.px.h}`)
  }
  const t = m.tuning
  if (!t) return [...reds, `RTTY at ${tag}: no tuning scope on screen`]
  if (!t.inStrip) reds.push(`RTTY at ${tag}: the tuning scope is not in the waterfall's strip`)
  if (t.wfRight != null && t.left < t.wfRight) reds.push(`RTTY at ${tag}: the tuning scope starts at ${t.left}, left of the waterfall's right edge ${t.wfRight}`)
  // In its board frame the square is capped by the head's row (the board's head height per width class): it must fill
  // that row's height, and the size it had before the move is held only in the cockpit.
  if (m.framed) {
    if (t.cellH != null && t.side < Math.min(before ?? Infinity, t.cellH) - 2) reds.push(`RTTY at ${tag}: the tuning square is ${t.side} px in a ${t.cellH} px row of the head`)
  } else if (before != null && t.side < before - 1) reds.push(`RTTY at ${tag}: the tuning square is ${t.side} px, smaller than its ${before} px before the move`)
  if (!t.controls) reds.push(`RTTY at ${tag}: the tuning scope's nudges or words are cut off`)
  if (t.scrolls) reds.push(`RTTY at ${tag}: the tuning scope scrolls`)
  // A board frame's own valve scrolls where it must (the rttyfit probe holds how far); the cockpit's never did.
  if (m.shellScrolls && !m.framed) reds.push(`RTTY at ${tag}: the cockpit scrolls`)
  return reds
}
/** Check 10 for RTTY with its tuning scope: the waterfall's head is one line. */
function headRed(tag, m) {
  if (!m.head) return `RTTY at ${tag}: the waterfall has no head`
  return m.head.lines > 1 ? `RTTY at ${tag}: the waterfall's head is ${m.head.lines} lines (${m.head.h} px) on a ${m.wfW} px waterfall, not one` : null
}
/** Check 9 for one page: the picture under the strip's head is at least 2em of the app's own CSS px. */
const PICTURE_MIN = 2 * 14
function pictureRed(name, m) {
  const pic = m.px.canvasH / m.z
  return pic < PICTURE_MIN ? `${name}: the waterfall draws a ${pic.toFixed(0)} px picture (${m.px.canvasH} on screen), under ${PICTURE_MIN}` : null
}
/** Checks 2 and 3 across one size's pages. */
function sameRed(size, rows) {
  const reds = []
  // Net of each shell's own scrollbar (a measurement fix, 2026-11-12): on the floor screen the shells that scroll
  // (JTTY, PSK, SSTV, FT) lost exactly their scrollbar's width, which is not the layout's to give back short of a
  // reserved gutter on every shell, at every size.
  // A scope that stands between its head's side columns (Phone's and CW's Console, from 1600 px) is not held to the
  // common width: the columns are the arrangement, and they are no part of a waterfall.
  const ws = rows.filter(([, m]) => !m.betweenColumns).map(([n, m]) => [n, Math.round((m.px.w + (m.scrollbar || 0)) * 10) / 10, m.scrollbar || 0])
  const wMin = Math.min(...ws.map(([, w]) => w)), wMax = Math.max(...ws.map(([, w]) => w))
  if (wMax - wMin > 10) reds.push(`${size}: waterfall widths differ by ${(wMax - wMin).toFixed(1)} px (each net of its shell's scrollbar): ${ws.map(([n, w, sb]) => `${n} ${w}${sb ? ` (+${sb})` : ''}`).join(', ')}`)
  const free = rows.filter(([n, m]) => !NO_HEIGHT.has(n) && m.now < m.max - 1)
  const groups = new Map()
  for (const [n, m] of free) {
    const key = [...groups.keys()].find((k) => Math.abs(k - m.shellCs) <= 2) ?? m.shellCs
    groups.set(key, [...(groups.get(key) ?? []), [n, m.px.h]])
  }
  for (const g of groups.values()) {
    const hs = g.map(([, h]) => h)
    if (Math.max(...hs) - Math.min(...hs) > 3) reds.push(`${size}: strips in same-height cockpits differ: ${g.map(([n, h]) => `${n} ${h}`).join(', ')}`)
  }
  return reds
}

/** The radio keyed (waterfalls-api's `probe.radio`): on the air, where no head's divider is a control. */
const ON_AIR = JSON.stringify({ transmitting: true, txEnabled: true })
const onAirRed = (name, m) => (!m.framed ? `${name}: the waterfall is not in its board frame's head` : m.headLive ? `${name}: the head's divider is a live control on the air` : null)

let code = 0
const red = (msg) => {
  console.error(`waterfalls-probe: RED — ${msg}`)
  code = 1
}
try {
  const table = []
  const bySize = new Map()
  const rttyBare = new Map()
  for (const size of SIZES) {
    const tag = size.name
    const rows = []
    for (const [name, hash, extra] of VIEWS) {
      const m = await measure(hash, size, extra)
      if (!m) {
        console.error(`waterfalls-probe: ${name} at ${tag} never drew a waterfall with a height divider`)
        process.exitCode = 2
        throw new Error('no waterfall')
      }
      rows.push([name, m])
      table.push(`${tag.padEnd(16)} ${name.padEnd(12)} ${String(m.px.w).padStart(5)} × ${String(m.px.h).padStart(3)} px  picture ${String(m.px.canvasW).padStart(4)} × ${String(m.px.canvasH).padStart(3)}  (25 % of ${m.shellCs.toFixed(0)} CSS px = ${(0.25 * m.shellCs).toFixed(0)}, divider ${m.now} of ${m.min}–${m.max}${m.now >= m.max - 1 ? ', AT ITS CEILING' : ''})`)
      // The head's height changes only in edit mode: on the operating screen its divider is no control. Tempo is the one
      // named exception (BoardCanvas, the operator's ruling on #549): off the air its factory board keeps the live drag.
      if (name === 'Tempo') {
        if (m.framed && !m.headLive) red(`Tempo at ${tag}: off the air the head's divider is not live outside edit mode (the drag Tempo keeps)`)
        // On the air the exception is refused: Stop TX stands right under the head.
        const air = await measure(hash, size, { ...extra, 'probe.radio': ON_AIR })
        if (!air) red(`Tempo on the air at ${tag}: never drew its waterfall`)
        else {
          const r = onAirRed(`Tempo on the air at ${tag}`, air)
          if (r) red(r)
          else console.log(`waterfalls-probe: Tempo at ${tag}: the head's divider is live off the air and no control on the air`)
        }
      } else if (m.framed && m.headLive) red(`${name} at ${tag}: the head's divider is a live control outside edit mode`)
      if (m.now == null) red(`${name} at ${tag}: no height divider beside the waterfall`)
      else if (!NO_HEIGHT.has(name)) {
        const r = defaultRed(`${name} at ${tag}`, m)
        if (r) red(r)
      }
      for (const [label, ok] of m.stops) if (!ok) red(`${name} at ${tag}: ${label} is not on screen or something covers it`)
      if (m.ptt === false) red(`${name} at ${tag}: PTT is not on screen or something covers it`)
      if (name === 'RTTY') {
        // The same page with the tuning scope hidden: the waterfall takes the strip's full width.
        const bare = await measure('rtty', size, RTTY_NO_TUNING)
        if (!bare) throw new Error(`RTTY without its tuning scope at ${tag}: no waterfall`)
        rttyBare.set(tag, bare)
        console.log(`waterfalls-probe: RTTY at ${tag}: strip ${m.px.h} px tall with the tuning scope, ${bare.px.h} without (25 %: ${(0.25 * m.shellCs * m.z).toFixed(0)}); square ${m.tuning?.side} px (before the move ${TUNING_BEFORE[css(size)] ?? 'never measured'}); waterfall ${m.wfW} × picture ${m.px.canvasH} px with it, ${bare.wfW} × ${bare.px.canvasH} without, of the ${m.px.w} px strip`)
        for (const r of rttyRed(tag, m, bare, rows.find(([n]) => n === 'JS8')?.[1], TUNING_BEFORE[css(size)])) red(r)
        console.log(`waterfalls-probe: RTTY at ${tag}: the waterfall's head is ${m.head?.lines} line(s), ${m.head?.h} px, on the ${m.wfW} px waterfall`)
        const r10 = headRed(tag, m)
        if (r10) red(r10)
        if (bare.tuning) red(`RTTY at ${tag}: the tuning scope is still shown with its entry hidden`)
        // In the board frame the strip is the head, and the waterfall stands in its cell's box (its border inside the head).
        const stripW = bare.framed ? bare.cellW : bare.px.w
        if (Math.abs(bare.wfW - stripW) > 1) red(`RTTY without its tuning scope at ${tag}: the waterfall is ${bare.wfW} px of a ${stripW} px strip`)
        for (const [label, ok] of bare.stops) if (!ok) red(`RTTY (no tuning) at ${tag}: ${label} is not on screen or something covers it`)
      }
      if (name === 'CW') {
        // The region's floor and an unscrolled shell were the 25 % rule's other half; in the board frame the frame's own
        // valve scrolls, and the radioframe probe holds its stops and its every control through the scroll.
        if (!NO_HEIGHT.has('CW')) {
          if (!m.region || m.region.h < m.region.floor - 1) red(`CW at ${tag}: its pane region is ${m.region?.h.toFixed(0)} CSS px, under its ${m.region?.floor} px floor`)
          if (m.shellScrolls) red(`CW at ${tag}: the cockpit scrolls`)
        }
        for (const r of hidefRed(`CW at ${tag}`, m, 'HiDef')) red(r)
      }
      if (name === 'Phone' && m.hidef) red(`Phone at ${tag}: shows the CW scope's HiDef/Fast switch`)
      const r9 = pictureRed(`${name} at ${tag}`, m)
      if (r9) red(r9)
    }
    bySize.set(tag, rows)
    for (const r of sameRed(tag, rows)) red(r)
  }
  console.log('waterfalls-probe: the strip each waterfall\'s divider sizes, on screen (its box, and the picture in it):')
  for (const line of table) console.log(`  ${line}`)

  // 5. Phone's left side is gone with ⊞ Arrange in the board frame until the step-9 board editor (the operator's ruling,
  // 2026-11-22), so there is no side to measure.
  // 7. The CW switch clicked to Fast stays where it was.
  for (const size of [FLOOR, FHD]) {
    const tag = size.name
    const m = await measure('cw', size, {}, async (evaluate) => {
      await evaluate(`(() => { const b = [...document.querySelectorAll('.ph-scope-panel button')].find((x) => x.textContent.trim() === 'HiDef'); b?.click(); return 1 })()`)
    })
    if (!m) red(`CW at ${tag} after the switch: no scope`)
    else {
      console.log(`waterfalls-probe: CW at ${tag}: the switch reads ${m.hidef?.label} after a click`)
      for (const r of hidefRed(`CW at ${tag} after a click`, m, 'Fast')) red(r)
    }
  }
  // 8. CW ON A RADIO WITH ITS OWN SCOPE (2026-11-04): the strip opens at 40 % of the cockpit, in each of the
  // RF / Audio / Both views (the view chip never moves Stop TX), with Stop TX and Tune on screen. Check 1
  // above is the other half: CW on a radio with no scope of its own still opens at 25 %.
  const rigScoped = new Map()
  for (const size of SIZES) {
    const tag = size.name
    for (const view of ['Both', 'RF', 'Audio']) {
      const m = await measure('cw', size, { 'probe.rigScope': '1' }, view === 'Both' ? null : async (evaluate) => {
        await evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label="What the scope shows"] button')].find((x) => x.textContent === ${JSON.stringify(view)}); b?.click(); return !!b })()`)
      })
      if (!m) { red(`CW with a radio scope (${view}) at ${tag}: no scope`); continue }
      if (view === 'Both') rigScoped.set(tag, m)
      console.log(`waterfalls-probe: CW with a radio scope, ${view}, at ${tag}: divider ${m.now} of ${m.min}–${m.max} (40 % of ${m.shellCs.toFixed(0)} = ${(0.4 * m.shellCs).toFixed(0)})`)
      // In the board frame the strip's height is the board's head height (NO_HEIGHT above): the view chip and the stops are held.
      if (!NO_HEIGHT.has('CW')) {
        const r = defaultRed(`CW with a radio scope (${view}) at ${tag}`, m, 0.4)
        if (r) red(r)
      }
      for (const [label, ok] of m.stops) if (!ok) red(`CW with a radio scope (${view}) at ${tag}: ${label} is not on screen or something covers it`)
    }
  }

  // THE CONTROLS.
  // The on-the-air rule's: Tempo's page OFF the air (its live divider, the exception) held to the on-the-air rule must be red.
  {
    const off = bySize.get('1366×768').find(([n]) => n === 'Tempo')?.[1]
    const r = off ? onAirRed('Tempo off the air (held to the on-the-air rule)', off) : null
    if (r == null) red('CONTROL FAILED — Tempo off the air passed the on-the-air rule; the check cannot fail')
    else console.log(`waterfalls-probe: CONTROL — ${r} (caught)`)
  }
  // Check 8's: the radio-scope CW page held to the no-scope rule (25 %) must be red at 1920×1080, where 25 %
  // and 40 % both fit, or check 1 could not tell a no-scope radio opening at 40 % from one at 25 %.
  if (!NO_HEIGHT.has('CW')) {
    const m = rigScoped.get('1920×1080')
    const r = m ? defaultRed('CW with a radio scope held to 25 %', m) : null
    if (r == null) red('CONTROL FAILED — the radio-scope CW strip passed the 25 % check; check 1 cannot catch a no-scope CW strip opening at 40 %')
    else console.log(`waterfalls-probe: CONTROL — ${r} (caught)`)
  }
  // Check 1's own control, on JS8's cockpit divider. JS8 stands in its board frame now (step six), as every screen on this
  // probe's list does, so check 1 (the 25 % default) holds no screen and its control has no page to run on. Said, not passed.
  if (!NO_HEIGHT.has('JS8')) {
    const step = await measure('js8', LAPTOP, {}, async (evaluate) => {
      await evaluate(`(() => { const s = document.querySelector('.js8-cockpit > .pane-splitter.horizontal'); s.focus(); s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); return 1 })()`)
    })
    if (!step || defaultRed('JS8 moved one step', step) == null) red('CONTROL FAILED — JS8 with its divider moved off the default passed check 1; the check cannot fail')
    else console.log(`waterfalls-probe: CONTROL — ${defaultRed('JS8 moved one step', step)} (caught)`)
  } else console.log('waterfalls-probe: CONTROL — check 1 (the 25 % default) has no screen left to hold: every screen here stands in a board frame')
  const wide = await measure('phone', LAPTOP, {}, async (evaluate) => {
    await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.board-frame[data-frame="phone"] .board-head { margin-right: 360px }'; document.head.appendChild(s); return 1 })()`)
  })
  const planted = bySize.get('1366×768').map(([n, m]) => [n, n === 'Phone' ? wide : m])
  const caught = wide ? sameRed('1366×768 (planted)', planted).filter((r) => r.includes('widths')) : []
  if (caught.length === 0) red('CONTROL FAILED — Phone with a planted 360 px margin passed check 2; the check cannot fail')
  else console.log(`waterfalls-probe: CONTROL — ${caught[0]} (caught)`)

  // RTTY's controls (check 6): its tuning scope taken out of the head's row, and a planted 60 px square.
  for (const [what, css] of [
    ['its tuning scope planted out of the head', '.rtty-tuning-cell { display: none !important }'],
    ['a planted 60 px square', '.rtty-tuning-box { width: 60px !important }'],
  ]) {
    const m = await measure('rtty', LAPTOP, {}, async (evaluate) => {
      await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    })
    const caught = m ? rttyRed('1366×768', m, rttyBare.get('1366×768'), bySize.get('1366×768').find(([n]) => n === 'JS8')[1], TUNING_BEFORE['1366×768']) : []
    if (caught.length === 0) red(`CONTROL FAILED — RTTY with ${what} passed check 6; the check cannot fail`)
    else console.log(`waterfalls-probe: CONTROL — RTTY with ${what}: ${caught[0]} (caught)`)
  }

  // Check 9's control: FT at 1366×768 at 175 % as it shipped in 1.24.0 (no waterfall floor, the lower region's at 35 %);
  // on its board frame, the head's fill row (the waterfall's height) with its floor taken off and nothing left above it.
  {
    const m = await measure('operate', BELOW_FLOOR, {}, async (evaluate) => {
      await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.cockpit-waterfall { min-height: 0 !important } .cockpit-lower { min-height: min(18em, calc(0.35 * var(--vh-eff))) !important } .board-head { --board-head-fill-h: 0px !important }'; document.head.appendChild(s); return 1 })()`)
    })
    const r = m ? pictureRed(`FT at ${BELOW_FLOOR.name} (its floor taken off)`, m) : null
    if (r == null) red('CONTROL FAILED — FT with its waterfall floor taken off passed check 9; the check cannot fail')
    else console.log(`waterfalls-probe: CONTROL — ${r} (caught)`)
  }

  // Check 10's control: a planted wide control in RTTY's head at 1366×768 at 175 % must wrap it.
  {
    const m = await measure('rtty', BELOW_FLOOR, {}, async (evaluate) => {
      await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.rtty-autotune { min-width: 400px !important }'; document.head.appendChild(s); return 1 })()`)
    })
    const r = m ? headRed(`${BELOW_FLOOR.name} (a planted 400 px control)`, m) : null
    if (r == null) red('CONTROL FAILED — RTTY with a planted 400 px control in its waterfall head passed check 10; the check cannot fail')
    else console.log(`waterfalls-probe: CONTROL — ${r} (caught)`)
  }

  // The CW switch's control (7): a cover planted over the scope's header must fail its reach.
  {
    const m = await measure('cw', LAPTOP, {}, async (evaluate) => {
      await evaluate(`(() => { const b = [...document.querySelectorAll('.ph-scope-panel button')].find((x) => x.textContent.trim() === 'HiDef'); const q = b.getBoundingClientRect(); const d = document.createElement('div'); d.style.cssText = 'position:fixed;z-index:99999;left:' + q.left + 'px;top:' + q.top + 'px;width:' + q.width + 'px;height:' + q.height + 'px'; document.body.appendChild(d); return 1 })()`)
    })
    const caught = m ? hidefRed('CW at 1366×768 (planted cover)', m, 'HiDef') : []
    if (caught.length === 0) red('CONTROL FAILED — a cover planted over the CW scope\'s HiDef switch passed check 7; the check cannot fail')
    else console.log(`waterfalls-probe: CONTROL — ${caught[0]} (caught)`)
  }

  // 11. Every strip divider follows a real pointer.
  {
    let dividers = 0, movedOnes = 0
    for (const size of [LAPTOP, FHD]) {
      for (const [name, hash, extra] of VIEWS) {
        const r = await dragged(hash, size, extra)
        if (!r) { red(`${name} at ${size.name}: never drew its dividers`); continue }
        if (r.editing === false) red(`${name} at ${size.name}: edit mode did not begin from Boards ▸ Edit this board…, so its head's divider could not be dragged`)
        else if (r.dividers.length === 0) red(`${name} at ${size.name}: no strip divider on screen`)
        for (const d of r.dividers) {
          dividers++
          if (d.moved >= 8) movedOnes++
          for (const why of d.reds) red(`${name} at ${size.name}, "${d.label}": ${why}`)
        }
        if (r.loops > 0) red(`${name} at ${size.name}: ${r.loops} ResizeObserver loop error(s) during the drags`)
        console.log(`waterfalls-probe: DRAG ${name} at ${size.name}: ${r.dividers.map((d) => `"${d.label}" ${Math.round(d.moved)} px`).join(', ') || 'no divider'}; ResizeObserver loops ${r.loops}`)
      }
    }
    console.log(`waterfalls-probe: DRAG ${dividers} strip dividers dragged 40 px each way with a real mouse; ${movedOnes} had room and moved`)
    if (movedOnes < dividers / 2) red(`only ${movedOnes} of ${dividers} dividers had room to move: the drag check did not exercise the drag`)
    // CONTROL: RTTY's divider held where it stands for the length of each press (its preview pinned from the sheet), which
    // is what a divider that did not follow the pointer looked like: still under the pointer, then a jump on release.
    const c = await dragged('rtty', FHD, {}, process.env.WATERFALLS_CHECK11_PLANT ?? 'main .board-head-seam { transform: none !important }')
    const caught = c ? c.dividers.flatMap((d) => d.reds) : []
    if (!c || c.dividers.length === 0) red(`CONTROL — RTTY ${c ? 'showed no strip divider' : 'never drew'} for the drag control: it did not run`)
    else if (c.planted === 0) red('CONTROL — the pin was never in force under a press: the drag control did not run')
    else if (caught.length === 0) red(`CONTROL FAILED — RTTY with its strip pinned under the drag passed check 11; the check cannot fail (${JSON.stringify(c)})`)
    else console.log(`waterfalls-probe: CONTROL — RTTY with its strip pinned under the drag: ${caught[0]} (caught)`)
  }

  if (code === 0) console.log('waterfalls-probe: PASS — every waterfall starts at 25 % of its cockpit (or its layout ceiling; CW on a radio with its own scope 40 %), as wide as every other, RTTY\'s with its tuning scope beside it at its own size and its head on one line, the CW scope\'s HiDef switch on screen, and every control was caught')
  process.exitCode = process.exitCode || code
} catch (e) {
  if (!process.exitCode) {
    console.error(`waterfalls-probe: ${e?.stack ?? e}`)
    process.exitCode = 2
  }
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
