// STOP TX AND THE OVERLAYS OVER IT, in real Chrome: `scripts/browser-probe --desktop stopabove`.
//
// The operator's ruling: nothing shows Stop TX through a menu or a dialog. An overlay open over Stop TX covers it, like
// any other control; the operator closes it (Esc, or its own way) and Stop TX is there again. jsdom cannot stack or
// hit-test, so this is where both halves are proved. The page is probe/stopabove.html: the real TopBar as the Logbook
// gives it, inside the real `.app`, with one overlay over it (src/probe/stopabove.tsx). For every overlay kind — a
// ui/Dialog, a ConfirmHost question, the prompt to log, the launch radio picker, an aria-modal Logbook scrim, the band
// pill's menu and the NOW panel (each opened with a real click) — at every size below, it asserts:
//   1. WITH NOTHING OPEN, STOP TX IS ON TOP AND STOPS: its centre and every point of a 5 × 3 grid across it are Stop TX,
//      topmost, and one real click there stops once;
//   2. AN OVERLAY THAT COVERS THE WINDOW (every kind but the two menus) COVERS STOP TX: no point of that grid is Stop TX,
//      and a real click at its centre stops nothing. While the band pill's menu is open nothing is asserted about Stop
//      TX. The NOW panel is not modal (a press outside it lands where it was aimed): where it leaves Stop TX on top at
//      every grid point, one real click there must stop exactly once and close the panel, the first click, with the
//      panel open; a size where it covers Stop TX asserts nothing, and a run that clicks it at no size is red;
//   3. STOP TX DOES NOT MOVE: its box with the overlay open is its box with nothing open;
//   4. CLOSED, IT IS GONE AND STOP TX IS BACK: the overlay closed its own way is no longer drawn, and Stop TX is on top
//      at its centre and every grid point again, where it was, and one real click there stops once.
// THE CONTROLS, at the ui/Dialog case of each size: Stop TX lifted above the overlay (the shape of the show-through
// this ruling removed) must come back as drawn through by check 2; and a plain box planted over Stop TX after the
// close must come back red by check 4. At the NOW panel's case, wherever it is clicked: a listener that swallows the
// next click (the shape of a panel whose press outside only closes it) must come back as not stopping. If any reads
// clear, the check cannot fail and the probe says so.
//
// THE FILLED IOTA BOX, in the two log forms that have no box of their own: the prompt to log (`overlay=logconfirm`,
// opened with its box filled) and the log strip (`overlay=strip`, a call typed with real key input), each with the
// station's reference (EU-901, "from the spot") under a very long group name (`&iota=1`), at 1366×768 and 1920×1080
// (the OS at 100 %) at the app's smallest (65 %) and largest (175 %) UI scale, and 900×600 at 175 % (xs). Asserted: the box holds the reference and is the topmost thing
// at its centre, the group name is drawn whole inside its form and covers the centre of no control, the source is
// shown, nothing scrolls sideways (the page none; the prompt none at all — its two columns of boxes once ran ~80 px
// past its card at every scale; the form's content runs no wider than the same form's with no box), and Log is inside
// the window and topmost (the prompt's once, the strip's once scrolled to). Its CONTROL, per form (`&iotacontrol=1`, 1366×768 at 175 %): the name may not wrap, and
// must come back NOT drawn whole.
//
// THE ISLAND PICKER beside that box (the group's islands answered, one with a 200-character name, which the probe
// picks). Asserted, at the same sizes, against the same form with NO picker (`&islands=0`, the layout before it):
//   (a) Log, Stop TX and every other control of the form stay inside the window and are no narrower than without the
//       picker (to 1 px), and the form's content runs no wider than without it;
//   (b) the picker is usable: inside its form, the topmost thing at its centre, at least 6em wide, holding the long
//       name, and that name in its title when the box cuts it short.
// Its CONTROL, per form (`&islandcontrol=1`, 1366×768 at 175 %): the picker's containment taken away, so the select
// is as wide as its longest option again; it must come back RED.
//
// THE PROMPT TO LOG'S PROP MODE, on probe/sizes.mjs's safety screens (SAFETY_CORE) at the app's 100 %, the floor
// screen at the app's 175 %, and 4K at 200 % at the app's 175 %: the picker takes the grid's whole row and its box holds its longest name
// ("Non-satellite repeater or transponder") in its own font, the prompt and the page do not scroll sideways, Log and
// Discard are in view and on top as the prompt opens, with no scroll (the row it adds once put them below the capped
// card's fold at 175 %), and Log is in the window and on top. In one column the box held ~125 px of a 229 px name — red on that layout.
//
// A DOUBLE CLICK ON A QUESTION'S ANSWER (the confirm question, 1366×768 and 1920×1080): a plain button lies on the page
// right under the answer, and the answer is pressed twice at the pace of a hand (80 to 400 ms from press to press, by
// mouse and by touch). The question is answered, and the button under it hears neither the second press nor its click;
// the keyboard is back on the control that asked. At once after an answer: a single click a little beside it, and
// one in the same place later on, reach the button; one click on Stop TX stops once; Esc and Space reach the page; and a
// stop control lying under the answer does get the second click. Red before the dialog swallowed that click.
//
// exit: 0 every case clear · 1 a red, or a control that could not fail · 2 the page never drew
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, LAPTOP, SAFETY_CORE, QHD, UHD_200, UW5K, UWQHD, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
/** [window (probe/sizes.mjs), the size class it must come out as]. 700×800 is below any supported screen — the xs
 *  layout lives only in a window dragged that small (no supported screen reaches xs at the app's 100 %). */
const SIZES = [[offMatrix(700, 800), 'xs'], [QHD, 'xl'], [UWQHD, 'xxl'], [UW5K, 'xxxl']]
// STOPABOVE_LOCALE=it runs every case with the page in that language (`&lang=` on each page).
const LANG_Q = process.env.STOPABOVE_LOCALE ? `lang=${process.env.STOPABOVE_LOCALE}&` : ''
/** [overlay, how to tell it is open]. */
const OVERLAYS = [
  ['dialog', `document.querySelector('.ui-dialog') != null`],
  ['confirm', `document.querySelector('.ui-dialog') != null`],
  ['logconfirm', `document.querySelector('.logconfirm-backdrop') != null`],
  ['radiopicker', `document.querySelector('.radio-picker-overlay') != null`],
  ['scrim', `document.querySelector('.logconfirm-backdrop .logconfirm') != null`],
  ['bandmenu', `document.querySelector('[role="menu"]') != null`],
  // The global bar's folded NOW chips, opened from its Now button: a panel under the bar, over the row.
  ['nowpanel', `document.querySelector('.shell-now-panel') != null`],
]
const STOP = '.shell-row .op-btn.stop'
/** Check 2's control: Stop TX lifted above every overlay and taking presses through a locked page. */
const LIFT = `${STOP} { position: relative !important; z-index: 2147483600 !important; pointer-events: auto !important }`
/** Check 4's control: a plain box over Stop TX after the overlay has closed. */
const PLANT = `(() => {
  const b = document.querySelector(${JSON.stringify(STOP)}).getBoundingClientRect()
  const d = document.createElement('div')
  d.className = 'probe-plant'
  Object.assign(d.style, { position: 'fixed', left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px', zIndex: '2147483600', background: 'transparent' })
  document.body.appendChild(d)
  return 1
})()`
/** How each overlay is closed, its own way: Esc, or a press on one of its own controls (null: Esc). */
const CLOSE = {
  logconfirm: '.logconfirm-discard',
  radiopicker: '.radio-picker-btn',
  scrim: '.logconfirm-backdrop',
}
/** The overlays that may stand beside Stop TX rather than over it: check 2's cover is not asserted while one is open. */
const MENUS = new Set(['bandmenu', 'nowpanel'])
/** The NOW panel's control: the next click, wherever it lands, is swallowed before the page sees it. */
const SWALLOW = `(() => { window.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault() }, { capture: true, once: true }); return 1 })()`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const BOX = `(() => {
  const b = document.querySelector(${JSON.stringify(STOP)})
  if (!b) return null
  const q = b.getBoundingClientRect()
  return [q.left, q.top, q.width, q.height].map((v) => Math.round(v * 10) / 10)
})()`
/** Stop TX's centre and a 5 × 3 grid across it: how many of those points it is the topmost thing at, and what is
 *  topmost at the first point it is not. */
const ON_TOP = `(() => {
  const b = document.querySelector(${JSON.stringify(STOP)})
  if (!b) return null
  const q = b.getBoundingClientRect()
  const pts = [[q.left + q.width / 2, q.top + q.height / 2]]
  for (let j = 1; j <= 3; j++) for (let i = 1; i <= 5; i++) pts.push([q.left + (q.width * i) / 6, q.top + (q.height * j) / 4])
  let own = 0, onTop = null
  for (const [x, y] of pts) {
    const t = document.elementFromPoint(x, y)
    if (t && (t === b || b.contains(t))) own++
    else if (!onTop) onTop = t ? String(t.className || t.tagName) : null
  }
  return { own, of: pts.length, centre: pts[0], onTop }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-stopabove-probe-'))
const server = await createServer({
  root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function run([win], [overlay, isOpen], control = null) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 60) => {
    for (let i = 0; i < tries; i++) {
      await sleep(150)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  // The box once it holds still for three looks in a row (the bar settles as its fonts and chips come in).
  const settled = async () => {
    let last = null, same = 0
    for (let i = 0; i < 60; i++) {
      await sleep(150)
      const v = JSON.stringify(await evaluate(BOX).catch(() => null))
      same = v !== 'null' && v === last ? same + 1 : 0
      last = v
      if (same >= 2) return JSON.parse(v)
    }
    return null
  }
  const click = async ([x, y]) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  const halts = () => evaluate('window.__probeHalts()')
  /** One real click at Stop TX's centre: how many stops it made. */
  const clickStop = async (top) => {
    const before = await halts()
    await click(top.centre)
    await sleep(400)
    return (await halts()) - before
  }
  const style = (css) => evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(win))
    // CHECK 1, and the box Stop TX has with nothing open: the overlay must not move it.
    await call('Page.navigate', { url: `${origin}/probe/stopabove.html?${LANG_Q}overlay=none` })
    if (!(await until(`document.documentElement.getAttribute('data-viewport') && ${BOX}`))) return { error: 'the page never drew Stop TX' }
    const bare = await settled()
    const bareTop = await evaluate(ON_TOP)
    const bareHalts = await clickStop(bareTop)
    await call('Page.navigate', { url: `${origin}/probe/stopabove.html?${LANG_Q}overlay=${overlay}` })
    if (!(await until(`document.documentElement.getAttribute('data-viewport') && ${BOX}`))) return { error: 'the page never drew Stop TX' }
    const vp = await evaluate(`document.documentElement.getAttribute('data-viewport')`)
    // The bar settles its fit a frame or two after it draws (and again when the fonts land): a button of the bar
    // is read until it stands still, so the click lands on it.
    const standing = async (sel) => {
      const where = `(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return null; const q = b.getBoundingClientRect(); return [Math.round(q.left + q.width / 2), Math.round(q.top + q.height / 2)] })()`
      let at = await evaluate(where)
      for (let i = 0; i < 20; i++) {
        await sleep(200)
        const again = await evaluate(where)
        if (JSON.stringify(again) === JSON.stringify(at)) break
        at = again
      }
      return at
    }
    if (overlay === 'bandmenu') {
      const at = await standing('.shell-bar button.freq-channel')
      if (!at) return { vp, error: 'no band pill' }
      await click(at)
    }
    if (overlay === 'nowpanel') {
      const at = await standing('.shell-bar .shell-now-btn')
      // A bar wide enough to hold every chip has no Now button, and so no panel to open.
      if (!at) return { vp, skipped: 'the NOW chips are not folded at this size' }
      await click(at)
    }
    if (!(await until(isOpen, 30))) return { vp, error: 'the overlay never opened' }
    if (control === 'lift') await style(LIFT)
    const box = await settled()
    // CHECK 2: open, what is on top where Stop TX is drawn, and what a click there does.
    const open = await evaluate(ON_TOP)
    // The NOW panel beside Stop TX (not over it): the first click, with the panel open, must stop and close it.
    const clicksOpen = !MENUS.has(overlay) || (overlay === 'nowpanel' && open.own === open.of)
    if (clicksOpen && control === 'swallow') await evaluate(SWALLOW)
    const openHalts = clicksOpen ? await clickStop(open) : null
    const closedByClick = overlay === 'nowpanel' && clicksOpen ? !(await evaluate(isOpen).catch(() => true)) : null
    // CHECK 4: closed its own way. A click on a covering overlay may already have closed it (a Radix dialog's press
    // outside does); closing an overlay that is gone is a no-op.
    if (await evaluate(isOpen).catch(() => false)) {
      const sel = CLOSE[overlay]
      if (sel) {
        const at = await standing(sel)
        if (at) await click(at)
      } else {
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      }
    }
    let closed = false
    for (let i = 0; i < 30 && !closed; i++) {
      await sleep(100)
      closed = !(await evaluate(isOpen).catch(() => true))
    }
    if (control === 'plant') await evaluate(PLANT)
    const after = await settled()
    const afterTop = await evaluate(ON_TOP)
    const afterHalts = await clickStop(afterTop)
    return { vp, bare, bareTop, bareHalts, box, open, openHalts, closedByClick, closed, after, afterTop, afterHalts }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** Check 2's reds: an overlay that covers the window drew Stop TX through it. */
const drawnThrough = (r) => r.open.own > 0 || r.openHalts !== 0
/** The NOW panel's reds, where it left Stop TX on top: the first click with it open did not stop exactly once, or did
 *  not close it. */
const nowMissed = (r) => r.openHalts !== 1 || r.closedByClick !== true
/** Check 4's reds: Stop TX not wholly on top, or not stopping once, after the close. */
const notBack = (r) => r.afterTop.own !== r.afterTop.of || r.afterHalts !== 1

const same = (a, b) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= 1)

/** The filled IOTA box of `form` ('logconfirm' | 'strip'), as drawn. */
const IOTA_MEASURE = (form) => `(() => {
  const host = document.querySelector(${JSON.stringify(form === 'logconfirm' ? '.logconfirm' : '.probe-below')})
  const field = host && host.querySelector('.iota-offer')
  const input = field && field.querySelector('input')
  const name = field && field.querySelector('.iota-name-text')
  if (!input || input.value !== 'EU-901' || !name) return { waiting: true, value: input ? input.value : null }
  field.scrollIntoView({ block: 'nearest' })
  const r = (el) => el.getBoundingClientRect()
  const top = (el) => {
    const b = r(el)
    if (b.width === 0 || b.height === 0) return false
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    return !!hit && (hit === el || el.contains(hit))
  }
  const h = r(host), n = r(name)
  const controls = [...host.querySelectorAll('input, button, select, textarea')].filter((el) => r(el).width > 0)
  const covers = controls.filter((el) => { const b = r(el); const x = b.left + b.width / 2, y = b.top + b.height / 2; return x >= n.left && x <= n.right && y >= n.top && y <= n.bottom })
    .map((el) => el.getAttribute('aria-label') || el.textContent.trim() || el.tagName)
  const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  const line = parseFloat(getComputedStyle(name).lineHeight) || parseFloat(getComputedStyle(name).fontSize) * 1.2 * zoom
  const inputTop = top(input)
  const source = field.querySelector('.iota-offer-from')?.textContent.trim() ?? null
  // The island picker, when the station answered islands: pick the island with the longest name.
  const pick = field.querySelector('.iota-island-pick')
  let island = null
  if (pick) {
    const long = [...pick.options].reduce((a, o) => (o.textContent.length > a.textContent.length ? o : a))
    if (pick.value !== long.value) {
      pick.value = long.value
      pick.dispatchEvent(new Event('change', { bubbles: true }))
    }
    pick.scrollIntoView({ block: 'nearest' })
    const p = r(pick)
    const em = parseFloat(getComputedStyle(pick).fontSize)
    island = {
      picked: pick.value === long.value,
      label: long.textContent.length,
      width: Math.round(p.width),
      wideEnough: p.width >= 6 * em,
      inside: p.left >= h.left - 0.5 && p.right <= h.right + 0.5,
      top: top(pick),
      cut: pick.scrollWidth > pick.clientWidth + 1 || long.textContent.length * em * 0.4 > p.width,
      titled: pick.title === long.textContent,
    }
  }
  // Every control of the form outside the IOTA row, and Stop TX, by a name: where each is and how wide.
  const name_ = (el, i) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent.trim().slice(0, 24) || el.tagName) + '#' + i
  const placed = (el) => { const b = r(el); return { w: Math.round(b.width), in: b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5 } }
  const widths = {}
  ;[...host.querySelectorAll('input, button, select, textarea')].filter((el) => !field.contains(el) && r(el).width > 0)
    .forEach((el, i) => { el.scrollIntoView({ block: 'nearest' }); widths[name_(el, i)] = placed(el) })
  const stop = document.querySelector('.topbar .op-btn.stop')
  if (stop) {
    stop.scrollIntoView({ block: 'nearest' })
    widths['Stop TX'] = placed(stop)
  }
  const log = ${form === 'logconfirm' ? `host.querySelector('.logconfirm-log')` : `[...host.querySelectorAll('button')].find((b) => /^log$/i.test(b.textContent.trim()))`}
  if (log) log.scrollIntoView({ block: 'nearest' })
  const l = log && r(log)
  return {
    zoom,
    page: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
    overflow: host.scrollWidth - host.clientWidth,
    extent: host.scrollWidth,
    form: { left: Math.round(h.left), right: Math.round(h.right) },
    name: { left: Math.round(n.left), right: Math.round(n.right), top: Math.round(n.top), bottom: Math.round(n.bottom) },
    nameLines: Math.round(n.height / line),
    nameWhole: n.width > 0 && n.left >= h.left - 0.5 && n.right <= h.right + 0.5 && name.scrollWidth <= name.clientWidth + 1,
    covers, inputTop, source,
    // To half a pixel: a scroll offset is whole pixels and a box at a fractional UI scale is not, so a Log scrolled
    // into view can sit a fraction of a pixel past the edge (0.17–0.22 px at 175 %, the picker's line moving it or not).
    logInWindow: !!l && l.left >= -0.5 && l.top >= -0.5 && l.right <= innerWidth + 0.5 && l.bottom <= innerHeight + 0.5,
    logTop: !!log && top(log),
    logWidth: l ? Math.round(l.width) : null,
    logBox: l ? [l.left, l.top, l.right, l.bottom, innerWidth, innerHeight].map((v) => Math.round(v * 100) / 100) : null,
    island, widths,
  }
})()`

/** How wide `form`'s content runs with NO IOTA box (no `&iota=1`, its `scrollWidth`): the baseline the box may add
 *  nothing to. Its content's extent is compared, not `scrollWidth - clientWidth`: a box that makes the prompt taller
 *  brings in its vertical scrollbar (the internal scroll it is given), which narrows the client box by the bar's width
 *  without anything drawn any wider. */
const BARE = (form) => `(() => {
  const host = document.querySelector(${JSON.stringify(form === 'logconfirm' ? '.logconfirm' : '.probe-below')})
  return host ? host.scrollWidth : null
})()`

async function measureBare(form, size, zoom) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe/stopabove.html?${LANG_Q}overlay=${form}&zoom=${zoom}` })
    let last = null
    for (let i = 0; i < 60; i++) {
      await sleep(150)
      const r = await call('Runtime.evaluate', { expression: BARE(form), returnByValue: true })
      const now = r.exceptionDetails ? null : r.result.value
      if (now != null && now === last) return now
      last = now
    }
    return last
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

async function measureIota(form, size, zoom, control, extra = '') {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true })
    return r.exceptionDetails ? null : r.result.value
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe/stopabove.html?${LANG_Q}overlay=${form}&iota=1&zoom=${zoom}${control ? '&iotacontrol=1' : ''}${extra}` })
    if (form === 'strip') {
      let focused = false
      for (let i = 0; i < 100 && !focused; i++) {
        await sleep(100)
        focused = await evaluate(`(() => { const i = document.querySelector('input.le-call'); if (!i) return false; i.focus(); return document.activeElement === i })()`)
      }
      if (!focused) return null
      await call('Input.insertText', { text: 'IA5X' })
    }
    let last = null
    for (let i = 0; i < 100; i++) {
      await sleep(150)
      const now = await evaluate(IOTA_MEASURE(form))
      if (now && !now.waiting && last && !last.waiting && JSON.stringify(now) === JSON.stringify(last)) break
      last = now
    }
    // What the source line should read in the language on the page: the catalog's own text for it, not the English,
    // so the check is the same check in every language (STOPABOVE_LOCALE). Read from the page's own i18n module.
    if (last) {
      const w = await call('Runtime.evaluate', { expression: "import('/src/i18n/index.ts').then((m) => m.t('iota.offer.fromSpot'))", awaitPromise: true, returnByValue: true })
      last.sourceWant = w.exceptionDetails ? null : w.result.value
    }
    return last
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** The double click on an answer, at `size`: what went wrong, in words (none: clear). */
async function doubleClick(size) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const mouse = async ([x, y], count) => {
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: count })
    await sleep(30)
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: count })
  }
  // The browser counts taps by itself.
  const touch = async ([x, y]) => {
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await sleep(30)
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const bad = []
  /** Ask from a focused button, with `under` (a stop control if `stop`) lying under the answer; the answer's centre. */
  const ask = (stop = false) => evaluate(`(async () => {
    const { confirmDialog } = await import('/src/confirm.tsx')
    document.querySelectorAll('.probe-asker, .probe-under').forEach((e) => e.remove())
    const make = (cls, css) => { const b = document.createElement('button'); b.className = cls; b.textContent = cls; b.style.cssText = 'position:fixed;' + css; document.body.append(b); return b }
    const asker = make('probe-asker', 'left:4px;bottom:4px'), under = make('probe-under', 'z-index:1')
    ${stop ? `under.setAttribute('data-stop-control', 'stop-tx')` : ''}
    window.__heard = []; window.__answers = []
    for (const k of ['pointerdown', 'mousedown', 'click', 'dblclick']) under.addEventListener(k, () => window.__heard.push(k))
    asker.focus()
    void confirmDialog({ title: 'Post this spot?', body: 'The probe asks.', confirmLabel: 'Post' }).then((a) => window.__answers.push(a))
    await new Promise((r) => setTimeout(r, 300))
    const q = document.querySelector('.ui-dialog .settings-save').getBoundingClientRect()
    Object.assign(under.style, { left: q.left - 60 + 'px', top: q.top - 20 + 'px', width: q.width + 120 + 'px', height: q.height + 40 + 'px' })
    return [q.left + q.width / 2, q.top + q.height / 2]
  })()`)
  const heard = () => evaluate(`({ answers: window.__answers, heard: window.__heard, focus: document.activeElement?.className, open: !!document.querySelector('.ui-dialog') })`)
  /** Two presses, `gap` ms from press to press. */
  const twice = async (press, at, gap) => {
    const from = Date.now()
    await press(at, 1)
    await sleep(Math.max(0, gap - (Date.now() - from)))
    await press(at, 2)
    await sleep(300)
    return heard()
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe/stopabove.html?${LANG_Q}overlay=confirm` })
    let drawn = false
    for (let i = 0; i < 60 && !drawn; i++) { await sleep(150); drawn = await evaluate(`document.querySelector('.ui-dialog') != null && ${BOX} != null`).catch(() => false) }
    if (!drawn) return ['the page never drew']
    // The page's own question goes first: one asked over it would give the keyboard back to nothing.
    for (let i = 0; i < 40 && (await evaluate(`document.querySelector('.ui-dialog') != null`)); i++) {
      for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await sleep(150)
    }
    for (const [how, press] of [['mouse', mouse], ['touch', touch]]) for (const gap of [80, 150, 250, 400]) {
      const r = await twice(press, await ask(), gap)
      if (r.open || r.answers.join() !== 'true') bad.push(`${how} ${gap} ms: answered [${r.answers}], open ${r.open}`)
      if (r.heard.length) bad.push(`${how} ${gap} ms: the button under the answer heard ${r.heard.join(' ')}`)
      if (r.focus !== 'probe-asker') bad.push(`${how} ${gap} ms: the keyboard is on ${r.focus || 'the page'}`)
    }
    // What must get through at once.
    let at = await ask()
    await mouse(at, 1); await mouse([at[0] + 30, at[1]], 1); await sleep(200)
    let r = await heard()
    if (r.heard.join() !== 'pointerdown,mousedown,click') bad.push(`a click beside the answer, at once: ${r.heard.join(' ') || 'nothing'}`)
    at = await ask()
    await mouse(at, 1); await sleep(650); await mouse(at, 1); await sleep(200)
    r = await heard()
    if (r.heard.join() !== 'pointerdown,mousedown,click') bad.push(`a click in the same place, later: ${r.heard.join(' ') || 'nothing'}`)
    // The browser's own count decides: a system set to a shorter double-click time calls this one a new click.
    at = await ask()
    await mouse(at, 1); await sleep(200); await mouse(at, 1); await sleep(200)
    r = await heard()
    if (!r.heard.includes('click')) bad.push(`a click in the same place, soon, that the browser counts as new: ${r.heard.join(' ') || 'nothing'}`)
    r = await twice(mouse, await ask(true), 150)
    if (!r.heard.includes('pointerdown') || !r.heard.includes('click')) bad.push(`a stop control under the answer, second click: ${r.heard.join(' ') || 'nothing'}`)
    at = await ask()
    const stop = (await evaluate(ON_TOP)).centre, before = await evaluate('window.__probeHalts()')
    await mouse(at, 1); await mouse(stop, 1); await sleep(200)
    const halts = (await evaluate('window.__probeHalts()')) - before
    if (halts !== 1) bad.push(`Stop TX at once after an answer: ${halts} stops`)
    at = await ask()
    await evaluate(`window.__keys = []; for (const k of ['keydown', 'keyup']) document.body.addEventListener(k, (e) => window.__keys.push(k + ' ' + e.code)); 1`)
    await mouse(at, 1)
    for (const [code, key, vk] of [['Escape', 'Escape', 27], ['Space', ' ', 32]]) for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk })
    await sleep(100)
    const keys = (await evaluate('window.__keys')).join()
    if (keys !== 'keydown Escape,keyup Escape,keydown Space,keyup Space') bad.push(`keys at once after an answer: ${keys || 'none'}`)
    return bad
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

// The app's own UI zoom at its two ends, on the floor screen and on 1080p, both unscaled by the OS.
const IOTA_SIZES = [
  { ...LAPTOP, zoom: 0.65 },
  { ...LAPTOP, zoom: 1.75 },
  { ...FHD, zoom: 0.65 },
  { ...FHD, zoom: 1.75 },
  // xs: the shell's own 900×600 minimum window at the app's 175 % (514×343 effective); 1366×768 at 175 % is sm.
  { ...offMatrix(900, 600), zoom: 1.75 },
]
const IOTA_FORMS = ['logconfirm', 'strip']

/** The prompt to log's Prop mode picker, as drawn: it takes the grid's whole row, and its box is wide enough for the
 *  longest propagation mode's name in its own font (an arrow of 1.6 em allowed for). In half the row the closed box
 *  cut "Non-satellite repeater or transponder" to its first ~20 characters. */
const PROPMODE_MEASURE = `(() => {
  const card = document.querySelector('.logconfirm')
  const grid = card && card.querySelector('.logconfirm-grid')
  const sel = grid && grid.querySelector('select')
  const log = card && card.querySelector('.logconfirm-log')
  const stop = document.querySelector(${JSON.stringify(STOP)})
  if (!sel || !log || !stop) return { waiting: true }
  const r = (el) => el.getBoundingClientRect()
  const box = (el) => { const b = r(el); return [b.left, b.top, b.width, b.height].map((v) => Math.round(v * 10) / 10) }
  const cs = getComputedStyle(sel)
  const ctx = document.createElement('canvas').getContext('2d')
  ctx.font = cs.font
  const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  // The canvas measures in the select's own CSS px; its box is drawn at the zoom the .app carries.
  const scale = sel.offsetWidth ? r(sel).width / sel.offsetWidth : 1
  const widest = Math.max(...[...sel.options].map((o) => ctx.measureText(o.textContent).width)) * scale
  const usable = (sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 1.6 * parseFloat(cs.fontSize)) * scale
  const g = r(grid), b = r(sel)
  const before = box(log)
  // As the prompt opens, with NO scroll: Log and Discard drawn whole inside the window and the card's
  // visible box, and on top at their centres. (Checked again below only after scrolling Log in.)
  const discard = card.querySelector('.logconfirm-discard')
  const c = r(card)
  const seen = (el) => {
    if (!el) return false
    const q = r(el)
    const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return q.top >= Math.max(0, c.top) - 0.5 && q.bottom <= Math.min(innerHeight, c.bottom) + 0.5 &&
      q.left >= 0 && q.right <= innerWidth && !!hit && (hit === el || el.contains(hit))
  }
  const logOnOpen = seen(log), discardOnOpen = seen(discard)
  // This runs again until two reads agree, so the scroll is put back: every read sees the prompt as it opened.
  const scrolled = card.scrollTop
  log.scrollIntoView({ block: 'nearest' })
  const l = r(log)
  const hit = document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2)
  card.scrollTop = scrolled
  return {
    zoom, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight,
    widest: Math.round(widest), usable: Math.round(usable),
    spans: Math.abs(b.left - g.left) <= 1 && Math.abs(b.right - g.right) <= 1,
    page: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
    overflow: card.scrollWidth - card.clientWidth,
    cardScrolls: card.scrollHeight > card.clientHeight + 1,
    log: before, stop: box(stop), logOnOpen, discardOnOpen,
    logInWindow: l.left >= 0 && l.top >= 0 && l.right <= innerWidth && l.bottom <= innerHeight,
    logTop: !!hit && (hit === log || log.contains(hit)),
  }
})()`

async function measurePropMode({ size, zoom }) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe/stopabove.html?overlay=logconfirm&zoom=${zoom}` })
    let last = null
    for (let i = 0; i < 100; i++) {
      await sleep(150)
      const r = await call('Runtime.evaluate', { expression: PROPMODE_MEASURE, returnByValue: true })
      const now = r.exceptionDetails ? null : r.result.value
      if (now && !now.waiting && last && !last.waiting && JSON.stringify(now) === JSON.stringify(last)) break
      last = now
    }
    return last
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** The safety screens (probe/sizes.mjs SAFETY_CORE: 1366×768 at 175 %, the floor screen unscaled, a mid laptop, 1080p,
 *  1440p, 4K at 200 %) at the app's 100 %, plus the floor screen at the app's 175 %, and 4K at 200 % at the app's 175 %. */
const PROPMODE_SIZES = [
  ...SAFETY_CORE.map((size) => ({ size, zoom: 1 })),
  { size: LAPTOP, zoom: 1.75 },
  { size: UHD_200, zoom: 1.75 },
]
const propAt = (s) => `${s.size.name} at ${Math.round(s.zoom * 100)}% UI`

/** What the island picker breaks, measured `m` against the same form with no picker (`base`): (a) the form's
 *  controls and Stop TX inside the window and no narrower, no more sideways scroll; (b) the picker usable. */
function islandReds(m, base, at) {
  const red = []
  if (!m.island) return ['the island picker never drew']
  if (!base || base.waiting) return ['the form never drew without the picker']
  console.log(`stopabove-probe: island picker, ${at}: ${JSON.stringify(m.island)}; widths with/without it: ${JSON.stringify(
    Object.fromEntries(Object.entries(base.widths).map(([k, b]) => [k, [m.widths[k]?.w ?? null, b.w]])),
  )}; content extent ${m.extent}/${base.extent}, sideways scroll ${m.overflow}/${base.overflow}`)
  for (const [k, b] of Object.entries(base.widths)) {
    const now = m.widths[k]
    if (!now) red.push(`${k} is gone`)
    else if (!now.in) red.push(`${k} is outside the window`)
    else if (now.w < b.w - 1) red.push(`${k} is ${now.w} px wide, ${b.w} without the picker`)
  }
  if (!m.logInWindow) red.push('Log is outside the window')
  if (m.extent > base.extent + 1) red.push(`the picker makes the form run wider: ${m.extent} px, ${base.extent} without it`)
  const i = m.island
  if (!i.picked) red.push('the long-named island was not picked')
  if (!i.inside) red.push('the picker is not inside its form')
  if (!i.top) red.push('the picker is covered')
  if (!i.wideEnough) red.push(`the picker is ${i.width} px wide, under 6em`)
  if (i.cut && !i.titled) red.push('the picked name is cut short with no title')
  return red
}

let code = 0
let ran = 0
try {
  for (const size of [LAPTOP, FHD]) {
    const bad = await doubleClick(size)
    console.log(`stopabove-probe: double click on an answer, ${size.name}: ${bad.length ? bad.length + ' red' : 'clear'}`)
    if (bad.length) {
      console.error(`stopabove-probe: RED (double click on an answer) at ${size.name} — ${bad.join('; ')}`)
      code = code || 1
    }
  }
  for (const size of PROPMODE_SIZES) {
    const at = propAt(size)
    const m = await measurePropMode(size)
    console.log(`stopabove-probe: Prop mode, ${at}: ${JSON.stringify(m)}`)
    if (!m || m.waiting) {
      console.error(`stopabove-probe: the prompt to log never drew at ${at}`)
      code = 2
      continue
    }
    const red = []
    if (Math.abs(m.zoom - size.zoom) > 0.001) red.push(`the UI scale is ${m.zoom}, not ${size.zoom}`)
    if (!m.spans) red.push('Prop mode does not take the whole row')
    if (m.usable < m.widest) red.push(`Prop mode's box holds ${m.usable} px of text, its longest name is ${m.widest} px`)
    if (m.page > 0) red.push(`the page scrolls sideways by ${m.page} px`)
    if (m.overflow > 0) red.push(`the prompt to log scrolls sideways by ${m.overflow} px`)
    if (!m.logOnOpen) red.push('Log is not in view when the prompt opens (it takes a scroll)')
    if (!m.discardOnOpen) red.push('Discard is not in view when the prompt opens (it takes a scroll)')
    if (!m.logInWindow) red.push('Log is outside the window')
    if (!m.logTop) red.push('Log is covered')
    if (red.length) {
      console.error(`stopabove-probe: RED (Prop mode) at ${at} — ${red.join('; ')}`)
      code = code || 1
    }
  }
  for (const form of IOTA_FORMS) {
    for (const size of IOTA_SIZES) {
      const { zoom } = size
      const at = `${form} ${size.name} at ${Math.round(zoom * 100)}%`
      const m = await measureIota(form, size, zoom, false)
      const bare = await measureBare(form, size, zoom)
      console.log(`stopabove-probe: filled IOTA box, ${at}: ${JSON.stringify(m)} (no box: content extent ${bare})`)
      if (!m || m.waiting) {
        console.error(`stopabove-probe: the IOTA box never filled in the ${at}`)
        code = 2
        continue
      }
      const red = []
      if (Math.abs(m.zoom - zoom) > 0.001) red.push(`the UI scale is ${m.zoom}, not ${zoom}`)
      if (m.page > 0) red.push(`the page scrolls sideways by ${m.page} px`)
      if (bare == null) red.push('the form never drew without the box')
      else if (m.extent > bare + 1) red.push(`the box makes the form run wider: ${m.extent} px, ${bare} without it`)
      if (form === 'logconfirm' && m.overflow > 0) red.push(`the prompt to log scrolls sideways by ${m.overflow} px`)
      if (!m.nameWhole) red.push(`the group name is not drawn whole inside its form ${JSON.stringify(m.name)} vs ${JSON.stringify(m.form)}`)
      if (m.covers.length) red.push(`the group name covers ${m.covers.join(', ')}`)
      if (!m.inputTop) red.push('the IOTA box is covered')
      if (!m.sourceWant || m.source !== m.sourceWant) red.push(`the source reads ${JSON.stringify(m.source)}, not ${JSON.stringify(m.sourceWant)}`)
      if (!m.logInWindow) red.push('Log is outside the window')
      if (!m.logTop) red.push('Log is covered')
      red.push(...islandReds(m, await measureIota(form, size, zoom, false, '&islands=0'), at))
      if (red.length) {
        console.error(`stopabove-probe: RED (filled IOTA box) at ${at} — ${red.join('; ')}`)
        code = code || 1
      }
    }
    const ic = await measureIota(form, LAPTOP, 1.75, false, '&islandcontrol=1')
    const icReds = ic && !ic.waiting ? islandReds(ic, await measureIota(form, LAPTOP, 1.75, false, '&islands=0'), 'control') : ['never drew']
    console.log(`stopabove-probe: CONTROL island picker uncontained, ${form} ${LAPTOP.name} at 175%: ${JSON.stringify(icReds)}`)
    if (icReds.length === 0) {
      console.error(`stopabove-probe: CONTROL FAILED (${form}) — the uncontained island picker still read as clear; the check cannot fail`)
      code = code || 1
    }
    const c = await measureIota(form, LAPTOP, 1.75, true)
    console.log(`stopabove-probe: CONTROL group name kept on one line, ${form} ${LAPTOP.name} at 175%: ${JSON.stringify(c)}`)
    if (!c || c.waiting || c.nameWhole) {
      console.error(`stopabove-probe: CONTROL FAILED (${form}) — the unwrapped group name still read as drawn whole; the check cannot fail`)
      code = code || 1
    }
  }
  const skippedNow = []
  let nowClicked = 0
  for (const size of SIZES) {
    for (const ov of OVERLAYS) {
      const tag = `${size[0].name} ${ov[0]}`
      const r = await run(size, ov)
      console.log(`stopabove-probe: ${tag}: ${JSON.stringify(r)}`)
      if (r.skipped) { skippedNow.push(size[0].name); continue }
      if (r.error) {
        console.error(`stopabove-probe: at ${tag} ${r.error}`)
        code = r.error === 'the page never drew Stop TX' ? 2 : code || 1
        continue
      }
      ran += 1
      if (ov[0] === 'nowpanel' && r.openHalts !== null) nowClicked += 1
      const red = []
      if (r.vp !== size[1]) red.push(`the window came out ${r.vp}, not ${size[1]}`)
      if (r.bareTop.own !== r.bareTop.of) red.push(`with nothing open Stop TX is on top at ${r.bareTop.own} of ${r.bareTop.of} points (${r.bareTop.onTop} is)`)
      if (r.bareHalts !== 1) red.push(`with nothing open one click on Stop TX stopped ${r.bareHalts} times, not once`)
      if (ov[0] === 'nowpanel' && r.openHalts !== null && nowMissed(r)) red.push(`with the NOW panel open beside Stop TX one click on it stopped ${r.openHalts} times (not once) and the panel ${r.closedByClick ? 'closed' : 'stayed open'}`)
      if (!MENUS.has(ov[0]) && drawnThrough(r)) red.push(`Stop TX is drawn through the overlay: on top at ${r.open.own} of ${r.open.of} points, and a click there stopped ${r.openHalts} times`)
      if (!same(r.box, r.bare)) red.push(`Stop TX moved with the overlay open: ${r.bare} → ${r.box}`)
      if (!r.closed) red.push('the overlay did not close its own way')
      if (!same(r.after, r.bare)) red.push(`Stop TX is not where it was after the close: ${r.bare} → ${r.after}`)
      if (notBack(r)) red.push(`after the close Stop TX is on top at ${r.afterTop.own} of ${r.afterTop.of} points (${r.afterTop.onTop} is), and one click stopped ${r.afterHalts} times`)
      if (red.length) {
        console.error(`stopabove-probe: RED at ${tag} — ${red.join('; ')}`)
        code = code || 1
        continue
      }
      if (ov[0] === 'nowpanel' && r.openHalts !== null) {
        // THE NOW PANEL'S CONTROL: the first click swallowed must read as missed.
        const sw = await run(size, ov, 'swallow')
        console.log(`stopabove-probe: CONTROL swallow ${tag}: ${JSON.stringify(sw)}`)
        if (sw.error || sw.openHalts === null || !nowMissed(sw)) {
          console.error(`stopabove-probe: CONTROL FAILED at ${tag} — a swallowed first click with the NOW panel open still read as stopping (${sw.error ?? JSON.stringify(sw.openHalts)}); the check cannot fail`)
          code = code || 1
        }
      }
      if (ov[0] !== 'dialog') continue
      // THE CONTROLS, at the dialog case: each must trip its check.
      const lift = await run(size, ov, 'lift')
      console.log(`stopabove-probe: CONTROL lift ${tag}: ${JSON.stringify(lift)}`)
      if (lift.error || !drawnThrough(lift)) {
        console.error(`stopabove-probe: CONTROL FAILED at ${tag} — Stop TX lifted above the dialog still read as covered (${lift.error ?? 'not drawn through'}); the check cannot fail`)
        code = code || 1
      }
      const plant = await run(size, ov, 'plant')
      console.log(`stopabove-probe: CONTROL plant ${tag}: ${JSON.stringify(plant)}`)
      if (plant.error || !notBack(plant)) {
        console.error(`stopabove-probe: CONTROL FAILED at ${tag} — a box planted over Stop TX after the close still read as on top and stopping (${plant.error ?? 'clear'}); the check cannot fail`)
        code = code || 1
      }
    }
  }
  if (skippedNow.length === SIZES.length) {
    console.error('stopabove-probe: the NOW panel was opened at no size (the chips never folded): its case did not run')
    code = code || 1
  }
  if (nowClicked === 0) {
    console.error('stopabove-probe: Stop TX was clicked with the NOW panel open at no size: the first-click case did not run')
    code = code || 1
  }
  if (ran === 0) {
    console.error('stopabove-probe: no case ran')
    code = code || 1
  }
  if (code === 0) console.log(`stopabove-probe: PASS — ${ran} cases: with nothing open Stop TX is on top at its centre and every grid point and one real click stops once; with ${OVERLAYS.filter(([o]) => !MENUS.has(o)).map(([o]) => o).join(', ')} open it is covered (on top nowhere, a click there stops nothing); with bandmenu open nothing is asserted about it; with the NOW panel open beside it (${nowClicked} sizes) the first click stops once and closes the panel; it never moves; each overlay closes its own way and Stop TX is back on top, where it was, and stops once on one click; at ${SIZES.map(([s, v]) => `${s.name} (${v})`).join(', ')}; each control (Stop TX lifted through the dialog; a box planted over it after the close; the first click swallowed with the NOW panel open) caught. The filled IOTA box of the prompt to log and of the log strip at ${IOTA_SIZES.map((s) => `${s.name} ${Math.round(s.zoom * 100)}%`).join(', ')}: filled, its long group name whole and covering nothing, the source shown, no sideways scroll (the page none; the prompt none at all; the strip no more than without the box), Log in the window and on top; each unwrapped-name control caught. The prompt to log's Prop mode at ${PROPMODE_SIZES.map(propAt).join('; ')}: the whole row, wide enough for its longest name, no sideways scroll, Log and Discard in view as it opens, Log in the window and on top. The island picker beside it, with a 200-character island picked: Log, Stop TX and every other control in the window and no narrower than without the picker, no sideways scroll added, the picker inside its form, on top, at least 6em wide and titled; each uncontained-picker control caught`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
