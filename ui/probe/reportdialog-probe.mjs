// REPORT A PROBLEM in real Chrome: `scripts/browser-probe --desktop reportdialog`.
//
// The page is probe/reportdialog.html: the shell's real bars (Stop TX in the row, the radio transmitting) inside the
// real `.app`, the app's Esc stop, and the real Report a problem dialog open over them
// (src/probe/reportdialog.tsx). jsdom cannot lay out, stack or hit-test, so the feature's two geometric promises are
// held here:
//
//   STOP TX UNDER THE DIALOG, at 1366×768, two windows dragged below the floor (1024 wide
//   and 900×600, both off the matrix) and 1366×768 at the app's 175 %, in English and German:
//     1. with the dialog open, the dialog covers Stop TX: on its centre and a 5 × 3 grid across it, Stop TX is the
//        topmost thing nowhere (nothing is drawn through the dialog);
//     2. one real Esc stops once, and the same Esc closes the dialog;
//     3. closed, Stop TX is the topmost thing at its centre and every grid point, and one real click there stops once.
//   Its CONTROL, at every size: Stop TX lifted above the dialog (the show-through this rule removed) must come back as
//   drawn through by check 1; if it reads as covered, the check cannot fail and the probe says so instead of passing.
//
//   EVERY CONTROL REACHABLE, at the two off-matrix windows, in German and Russian, on both steps of the dialog
//   (the preview, and the saved step with its no-network help opened):
//     4. every button, tick-box and disclosure of the dialog, scrolled to the middle of the dialog (as far as it
//        scrolls), is inside the dialog's box and the window and is the topmost thing at its centre;
//     5. no label is cut: no control or row runs wider than its own box, nothing is drawn with an ellipsis, and the
//        dialog does not scroll sideways;
//     6. the action row is whole: every button of it inside the dialog's width, and on screen at once when the row is
//        scrolled into view;
//     7. a dialog taller than its box scrolls by hand (a scroller, not a clip: scrollIntoView moves even a clip).
//   Its CONTROLS (900×600, Russian): the action row's two buttons held on one line at 40em each, wider than the
//   dialog, which must come back with the row NOT whole and a button unreachable; and the items' names held on one
//   line in a 4em box with an ellipsis, which must come back cut.
//
// exit: 0 every case clear · 1 a red, or a control that could not fail · 2 the page never drew
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FLOOR, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const W1024 = offMatrix(1024, 768)
const W900 = offMatrix(900, 600)
/** [window, app zoom] for the stop checks. */
const STOP_SIZES = [[FLOOR, 1], [W1024, 1], [W900, 1], [FLOOR, 1.75]]
const STOP_LANGS = ['en', 'de']
const REACH_SIZES = [W1024, W900]
const REACH_LANGS = ['de', 'ru']
/** The control: Stop TX lifted above the dialog and taking presses through the locked page. */
const LIFT = '.shell-row .op-btn.stop { position: relative !important; z-index: 2147483600 !important; pointer-events: auto !important }'
const SQUEEZE = '.report-dialog .confirm-actions { flex-wrap: nowrap !important } .report-dialog .confirm-actions button { white-space: nowrap !important; min-width: 40em !important; flex: none !important }'
/** The second control: the items' names held on one line in a narrow box, drawn with an ellipsis. */
const ELLIPSIS = '.report-item-name { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; max-width: 4em !important }'
const STOP = '.shell-row .op-btn.stop'
const DIALOG = '.ui-dialog.report-dialog'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
    else if (!onTop) onTop = t ? (String(t.className) || t.tagName) : null
  }
  return { own, of: pts.length, onTop, centre: pts[0] }
})()`

/** Every control of the dialog, reached one by one; what failed, by name. */
const REACH = `(() => {
  const d = document.querySelector(${JSON.stringify(DIALOG)})
  if (!d) return null
  const name = (el) => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 60)
  const r = (el) => el.getBoundingClientRect()
  const unreachable = [], cut = []
  const controls = [...d.querySelectorAll('button, input, summary, [role="region"]')].filter((el) => el.getClientRects().length > 0)
  for (const el of controls) {
    // Into the middle of the dialog's scroller, as far as it scrolls: a control at its very top stays at the top,
    // so one that something stands over there is still caught.
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
    const b = r(el), box = r(d)
    const x = b.left + b.width / 2, y = b.top + b.height / 2
    const hit = document.elementFromPoint(x, y)
    const inside = b.left >= box.left - 1 && b.right <= box.right + 1 && b.top >= box.top - 1 && b.bottom <= box.bottom + 1
      && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.left >= -1 && b.top >= -1
    if (!inside || !hit || !(hit === el || el.contains(hit) || (el.tagName === 'INPUT' && hit.closest('label') === el.closest('label') && hit.closest('label'))))
      unreachable.push({ what: name(el), inside, hit: hit ? (String(hit.className) || hit.tagName) : null })
  }
  for (const el of d.querySelectorAll('button, label, summary, li, p, h3, .report-item-name, .report-item-size')) {
    if (el.getClientRects().length === 0) continue
    const s = getComputedStyle(el)
    if (s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) cut.push({ what: name(el), why: 'ellipsis' })
    else if (el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'visible') cut.push({ what: name(el), why: 'clipped' })
    const box = r(d), b = r(el)
    if (b.right > box.right + 1 || b.left < box.left - 1) cut.push({ what: name(el), why: 'outside the dialog' })
  }
  const sideways = d.scrollWidth > d.clientWidth + 1
  // scrollIntoView scrolls even a clipping box, which a wheel or a finger cannot: a dialog taller than its box must be
  // a scroller the operator can use.
  const oy = getComputedStyle(d).overflowY
  const scrolls = d.scrollHeight <= d.clientHeight + 1 || oy === 'auto' || oy === 'scroll'
  const row = d.querySelector('.confirm-actions')
  row.scrollIntoView({ block: 'nearest' })
  const box = r(d)
  const rowButtons = [...row.querySelectorAll('button')].map((b) => r(b))
  const rowWhole = rowButtons.length > 0 && rowButtons.every((b) => b.left >= box.left - 1 && b.right <= box.right + 1 && b.top >= box.top - 1 && b.bottom <= box.bottom + 1)
  return { controls: controls.length, unreachable, cut, sideways, rowWhole, scrolls }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-reportdialog-probe-'))
const server = await createServer({
  root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function page(win, query) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      await sleep(150)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(win))
  await call('Page.navigate', { url: `${origin}/probe/reportdialog.html?${query}` })
  const drawn = await until(`document.querySelector(${JSON.stringify(STOP)}) && document.querySelector('${DIALOG} input[type=checkbox]') ? true : null`)
  const click = async ([x, y]) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  const style = (css) => evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
  const close = () => browser.call('Target.closeTarget', { targetId })
  return { call, evaluate, until, drawn, click, style, close }
}

async function stopCase(win, zoom, lang, control) {
  const p = await page(win, `lang=${lang}&zoom=${zoom}`)
  try {
    if (!p.drawn) return { error: 'the page never drew' }
    await sleep(600) // the bar settles its fit a frame or two after it draws
    if (control) await p.style(LIFT)
    await sleep(200)
    const open = await p.evaluate(ON_TOP)
    if (control) return { open }
    const escBefore = await p.evaluate('window.__probeHalts()')
    await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await sleep(500)
    const escHalts = (await p.evaluate('window.__probeHalts()')) - escBefore
    const closedByEsc = !(await p.evaluate(`document.querySelector(${JSON.stringify(DIALOG)}) != null`)) && !(await p.evaluate('window.__probeOpen()'))
    const after = await p.evaluate(ON_TOP)
    const before = await p.evaluate('window.__probeHalts()')
    await p.click(after.centre)
    await sleep(400)
    return { open, escHalts, closedByEsc, after, halts: (await p.evaluate('window.__probeHalts()')) - before }
  } finally {
    await p.close()
  }
}

async function reachCase(win, lang, squeeze) {
  const p = await page(win, `lang=${lang}`)
  try {
    if (!p.drawn) return { error: 'the page never drew' }
    if (squeeze) await p.style(squeeze)
    await sleep(500)
    // Open every disclosure, so what is inside one is reached too.
    await p.evaluate(`document.querySelectorAll('${DIALOG} details').forEach((d) => { d.open = true }); 1`)
    await sleep(200)
    const preview = await p.evaluate(REACH)
    if (squeeze) return { preview }
    // Save, with a real click, and the saved step the same way.
    const save = await p.evaluate(`(() => { const b = document.querySelector('${DIALOG} .confirm-actions .settings-save'); b.scrollIntoView({ block: 'nearest' }); const q = b.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2] })()`)
    await p.click(save)
    if (!(await p.until(`document.querySelector('${DIALOG} [role=status]') ? true : null`, 40))) return { preview, error: 'Save did not reach the saved step' }
    await p.evaluate(`document.querySelectorAll('${DIALOG} details').forEach((d) => { d.open = true }); 1`)
    await sleep(200)
    const saved = await p.evaluate(REACH)
    return { preview, saved }
  } finally {
    await p.close()
  }
}

const clear = (m) => m && m.unreachable.length === 0 && m.cut.length === 0 && !m.sideways && m.rowWhole && m.scrolls && m.controls > 5

let code = 0
try {
  for (const lang of STOP_LANGS) {
    for (const [win, zoom] of STOP_SIZES) {
      const at = `${win.name}${zoom === 1 ? '' : ` at the app's ${zoom * 100} %`}, ${lang}`
      const r = await stopCase(win, zoom, lang, false)
      console.log(`reportdialog-probe: stop ${at}: ${JSON.stringify(r)}`)
      if (r.error) {
        console.error(`reportdialog-probe: ${at}: ${r.error}`)
        code = 2
        continue
      }
      const red = []
      if (r.open.own !== 0) red.push(`Stop TX is drawn through the dialog (on top at ${r.open.own} of ${r.open.of} points)`)
      if (r.escHalts !== 1) red.push(`Esc stopped ${r.escHalts} times, not once`)
      if (!r.closedByEsc) red.push('Esc did not close the dialog')
      if (r.after.own !== r.after.of) red.push(`closed, Stop TX is on top at ${r.after.own} of ${r.after.of} points (${r.after.onTop} is)`)
      if (r.halts !== 1) red.push(`closed, one click on Stop TX stopped ${r.halts} times, not once`)
      if (red.length) {
        console.error(`reportdialog-probe: RED at ${at} — ${red.join('; ')}`)
        code = code || 1
      }
      const c = await stopCase(win, zoom, lang, true)
      console.log(`reportdialog-probe: CONTROL stop ${at}, Stop TX lifted above the dialog: ${JSON.stringify(c)}`)
      if (c.error || c.open.own === 0) {
        console.error(`reportdialog-probe: CONTROL FAILED at ${at} — Stop TX lifted above the dialog still read as covered, so the check above cannot fail`)
        code = code || 1
      }
    }
  }
  for (const lang of REACH_LANGS) {
    for (const win of REACH_SIZES) {
      const at = `${win.name}, ${lang}`
      const r = await reachCase(win, lang, false)
      console.log(`reportdialog-probe: reach ${at}: ${JSON.stringify(r)}`)
      if (r.error && !r.preview) {
        console.error(`reportdialog-probe: ${at}: ${r.error}`)
        code = 2
        continue
      }
      if (r.error || !clear(r.preview) || !clear(r.saved)) {
        console.error(`reportdialog-probe: RED at ${at} — a control cannot be reached, a label is cut, the dialog scrolls sideways or cannot be scrolled by hand, or the action row is not whole`)
        code = code || 1
      }
    }
  }
  const c = await reachCase(W900, 'ru', SQUEEZE)
  console.log(`reportdialog-probe: CONTROL reach ${W900.name}, ru, the action row held on one line: ${JSON.stringify(c)}`)
  if (!c.preview || c.preview.rowWhole || c.preview.unreachable.length === 0) {
    console.error('reportdialog-probe: CONTROL FAILED — an action row forced past the dialog came back whole and reachable, so the check cannot fail')
    code = code || 1
  }
  const e = await reachCase(W900, 'ru', ELLIPSIS)
  console.log(`reportdialog-probe: CONTROL reach ${W900.name}, ru, the items' names cut with an ellipsis: ${JSON.stringify(e)}`)
  if (!e.preview || !e.preview.cut.some((x) => x.why === 'ellipsis')) {
    console.error('reportdialog-probe: CONTROL FAILED — names drawn with an ellipsis were not seen as cut, so the check cannot fail')
    code = code || 1
  }
  if (code === 0) console.log('reportdialog-probe: PASS — the dialog covers Stop TX at every size, Esc stops once and closes it, Stop TX is then on top and stops on one click, every control is reachable and whole, and all three controls fail as they must')
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
