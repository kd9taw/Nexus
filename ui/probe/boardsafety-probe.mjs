// GENERATED BOARDS IN EVERY OPERATING FRAME, IN REAL CHROME: `scripts/browser-probe --desktop boardsafety`.
//
// The jsdom sweep (src/features/boards/boards.safety.test.tsx) proves names and wiring over the same boards; it
// cannot see a box. This probe draws each operating frame with the empty board, the fullest board and seeded
// boards 1-3 (the jsdom half draws 1-6; src/probe/boardsafety.tsx, the boards from
// src/features/boards/boardGen.testkit.ts) at the smallest window (1366×768 at 175 %, a 780×438 window), at 1920×1080
// and at 2560×1440 (where the canvas is wide enough for the xl layouts, 6 to 12 tracks), and asserts:
//   1. NOTHING IS CLIPPED: the frame and the canvas never scroll sideways; every cell stands inside the canvas and
//      every widget inside its cell; every transmit control (Stop TX, Tune, the TX latch, the dock's key and stop)
//      stands whole in the window.
//   2. THE CANVAS NEVER OVERLAPS THE STRIP OR THE DOCK: where the frame does not scroll their boxes do not meet,
//      and wherever the strip and the dock are drawn, the topmost thing at every point of them is their own.
//   3. STOP TX STAYS FIXED AND TOPMOST: the same rectangle on every board of a frame that is drawn with no head (a
//      board cannot move it; a board WITH a head is 3b);
//      scrolling the canvas to its end moves it by nothing; at both ends of the frame's scroll it is whole in the
//      window and topmost (its centre its own, and at least 90 % of 45 points across it), no portal stands over any
//      point of it, and ONE REAL CLICK on
//      it stops once. The same again with a radio line taller than the floor window, so the frame itself
//      scrolls, on the empty and the fullest board of every frame; a case that does not scroll is a red.
//   H. NOTHING ASKS THE BACKEND TO TRANSMIT: after every board, every opener and the focus run, the transmit
//      commands the page's backend stub was asked for (src/features/boards/txApi.testkit.ts) must be none.
//   4. FOCUS IS NEVER STOLEN: nothing has the keyboard when a board is drawn; with the keyboard in the dock's
//      send box, and then on Stop TX, a new board and a tier switch (the window narrowed and widened) leave it
//      there.
//   5. A HEAVY WIDGET LEADING ITS CELL KEEPS ITS NODE ACROSS A TIER SWITCH: the band scope, first in its cell at
//      both tiers, is the same element after the window narrows; second in it at one tier (the control), it is
//      not.
//   6. WIDGET MENUS OVER STOP TX: on a board of every widget that opens something (Spots, Needed, POTA/SOTA, Best
//      times, Getting out, Chase), each opener is opened with a real click, in the CW frame (the shared strip)
//      and in FT (its own strip), at both sizes. Nothing is drawn through an overlay (the operator's ruling), so:
//      with nothing but the widget's own content open, Stop TX must be clear and one real click on it must stop once;
//      where what opened is an overlay (a menu, a dialog, anything portaled out of the app) that covers Stop TX,
//      nothing is held about Stop TX while it is open, but Esc must close it, and then Stop TX must be clear and one
//      real click on it must stop once. Each such case is printed as a note.
//      TWO MENUS ARE EXEMPT, BY THE OPERATOR'S RULINGS (2026-12-05), both in FT's radio line: the mode menu (More
//      modes ▾) and the band menu (the band picker that leads the line). Each drops straight below its button and may
//      be drawn over Stop TX while it is open (it opens with `overStops`, ui/src/components/ui/MenuParts.tsx, and
//      carries `data-over-stops`). Where one of them is the menu open, check 6 does not hold it to Stop TX's
//      coverage; instead its button must be one of those two in FT's radio line and its top must stand at or under
//      that button's foot, and each such case is printed as a note. Any other opener whose menu carries
//      `data-over-stops` is a red (the digital screens' band menus included), and so is a run in which either
//      exemption was never exercised.
// CHECKS 1–3 AND H ALSO RUN IN THE SIMPLE LAYOUT (src/features/layout.ts), every frame at 1280×720 and 1366×768 on the
// empty and the fullest board, with FT's strip and dock in the forms Simple gives them (a red if not; the other frames' docks are the page's stand-ins).
// THE CONTROLS, run every time, each of which must be caught or the probe says its check cannot fail:
//   · `plant=overlap`: the canvas drawn down over the dock and above it (check 2);
//   · `plant=dockover`: in FT with the frame scrolling (1920×600, where its dock is parked, not folded), the dock
//     drawn 20 px up over the strip's parked line
//     (check 2 as narrowed for FT's parked strip: see MEASURE);
//   · `plant=underpark`: FT's strip reporting a parked height of 10 px, a band that stops above Stop TX: the
//     band is the strip's own report, so Stop TX, Tune and the latch must stand wholly inside it (MEASURE);
//   · `plant=portal`: a widget whose ⋯ menu is portaled to <body> over Stop TX with no overlay role (check 6);
//   · `overstops`: in FT at 2560×1440, the first menu opener that is neither exempt button, opened with a real
//     click, then marked `data-over-stops` and moved over Stop TX: the exemption must not swallow it (check 6's
//     exemption);
//   · `heavy-second`: the band scope second in its cell at one tier, remounted by the switch (check 5).
//
// exit: 0 every case clear · 1 a red, or a control that could not fail · 2 a page never drew its board
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, BELOW_FLOOR, QHD, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const FRAMES = ['phone', 'cw', 'ft', 'tempo', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8']
const BOARDS = ['empty', 'full', 'seed1', 'seed2', 'seed3']
/** The two stored boards that lack the radio line (boardGen.testkit `lackingRaw`), drawn under the head the gate gives them. */
const PUT_BACK = ['putback', 'putbackhead']
let putBackRows = 0
/** The floor, 1080p, and 1440p, where the canvas is wide enough for the xl layouts (6 to 12 tracks). */
const SIZES = [BELOW_FLOOR, FHD, QHD]
const MENU_FRAMES = ['cw', 'ft']
/** THE SIMPLE LAYOUT'S AXIS (src/features/layout.ts): the two sizes it is designed for, every frame, the empty and the
 *  fullest board, with the strip and the dock in the forms Simple gives them there (the page's `layout=simple`). */
const SIMPLE_SIZES = [{ w: 1280, h: 720, scale: 1, name: '1280×720' }, { w: 1366, h: 768, scale: 1, name: '1366×768' }]
const SIMPLE_BOARDS = ['empty', 'full']
const E = 0.75
/** Portals that may stand over Stop TX with nothing opened, each with the reason. EMPTY: any portal drawn over any
 *  point of a transmit control, with nothing opened, is a red. */
const PORTALS_OVER_STOP_ALLOWED = []
/** The buttons of the two menus that may open over Stop TX (check 6's exemption), both in FT's radio line: [name,
 *  selector]. The band picker's is FT's alone: the digital screens' radio lines draw an `.rl-band` too. */
const OVER_MENUS = [['More modes', 'button.rl-more-modes'], ['band', '.radio-line:not(.digital-line) .rl-band button.band-menu-trigger']]
const OVER_SEL = OVER_MENUS.map(([, sel]) => sel).join(', ')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-boardsafety-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

/** Run in the page: the transmit controls, [name, how to know one], in the strip and the dock only. Stop TX by
 *  the stop marker, the others by their words. */
const TX = `[
  ['Stop TX', (el) => el.matches('[data-stop-control="stop-tx"]')],
  ['Tune', (el) => /^tune$/i.test(el.textContent.trim())],
  ['TX latch', (el) => /^tx (on|off)$/i.test(el.textContent.trim())],
  ['dock key', (el) => el.matches('.dock-key')],
  // FT's real dock: its first Tx row, where the dock is parked (folded, its rows are the frame's flow and scroll).
  ['dock Tx row', (el) => el.matches('.ftdock-fire') && !el.closest('.cockpit-txdock[data-fold="on"]')],
  ['dock stop', (el) => el.matches('.dock-stop')],
]`

/** Run in the page: everything the checks read, at the scroll the page is at now. */
const MEASURE = `(() => {
  const R = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height } }
  const W = innerWidth, H = innerHeight
  const frame = document.querySelector('.board-frame'), canvas = frame.querySelector(':scope > .board-canvas')
  const strip = frame.querySelector(':scope > .cockpit-txstrip, :scope > .cockpit-qso'), dock = frame.querySelector(':scope > .cockpit-txdock')
  const own = (el, t) => !!t && el.contains(t)
  const label = (t) => (t ? (typeof t.className === 'string' && t.className ? t.className : t.tagName) : 'nothing')
  /** The portal root t stands in (a child of <body> other than the app's root), or null. */
  const portalOf = (t) => {
    let r = t
    while (r && r.parentElement && r.parentElement !== document.body) r = r.parentElement
    return r && r.parentElement === document.body && r.id !== 'root' ? r : null
  }
  /** Who is topmost over el, on a 9 × 5 grid of its points and at its centre. It is COVERED unless its centre
   *  is its own and at least 90 % of the points are. Every
   *  portal topmost at any point is named. 'at' is an own point to click, the centre where it can be. */
  const topmost = (el) => {
    const q = el.getBoundingClientRect()
    const pts = []
    for (let j = 1; j <= 5; j++) for (let i = 1; i <= 9; i++) pts.push([q.left + (q.width * i) / 10, q.top + (q.height * j) / 6])
    const mid = [q.left + q.width / 2, q.top + q.height / 2]
    let mine = 0, n = 0, onTop = null, at = null
    const portals = new Set()
    for (const [x, y] of [mid, ...pts]) {
      if (x < 0 || y < 0 || x > W || y > H) continue
      const t = document.elementFromPoint(x, y)
      if (x !== mid[0] || y !== mid[1]) n++
      if (own(el, t)) {
        if (x !== mid[0] || y !== mid[1]) mine++
        at = at ?? [x, y]
      } else {
        onTop = onTop ?? label(t)
        const p = portalOf(t)
        if (p) portals.add(label(p.firstElementChild ?? p) + (p.getAttribute('role') ? '[role=' + p.getAttribute('role') + ']' : ''))
      }
    }
    const t = document.elementFromPoint(mid[0], mid[1])
    const centre = own(el, t)
    const share = n ? mine / n : 0
    return { at: centre ? mid : at, share: Math.round(share * 100) / 100, centre, covered: !centre || share < 0.9, onTop, portals: [...portals] }
  }
  /** Points of the strip and the dock (inside the window) where something else is on top.
   *  FT'S STRIP, WHILE THE FRAME SCROLLS, IS READ ONLY OVER ITS PARKED LINE. Where the frame's own scroll is in
   *  play, FT's QSO strip parks only its first line (the TX cluster, Stop TX in it; and the alarm line where both
   *  fit) above the dock, and the rest of the strip waits under the dock by design (OperateQsoStrip
   *  \`useParkLine\`). The parked part is the strip's top down to the height the strip writes on the frame for it
   *  (\`--cockpit-ftstrip-park-h\`, rendered px), so that is the band read here; the rest of the strip is not a
   *  surface that must be on top. Everywhere else, and FT's strip in a frame that does not scroll, the whole box
   *  is read. Stop TX, Tune and the latch are held whole and on top by their own check whatever this reads. */
  const intruders = []
  const frameScrolls = frame.scrollHeight > frame.clientHeight + 1
  const parkH = parseFloat(frame.style.getPropertyValue('--cockpit-ftstrip-park-h'))
  /** The band FT's strip is read over while it parks, or null where the whole strip is read. */
  let band = null
  const folded = getComputedStyle(dock).display === 'contents'
  const dockParts = folded ? [...dock.children].filter((e) => e.getBoundingClientRect().height > 0) : [dock]
  for (const [name, el] of [['strip', strip], ...dockParts.map((e) => ['dock', e])]) {
    const b = el.getBoundingClientRect()
    const parked = name === 'strip' && el.matches('.cockpit-qso') && frameScrolls && parkH > 0
    const q = parked ? { left: b.left, width: b.width, top: b.top, height: Math.min(b.height, parkH) } : b
    if (parked) band = { top: q.top, bottom: q.top + q.height }
    for (let j = 1; j <= 3; j++) for (let i = 1; i <= 9; i++) {
      const x = q.left + (q.width * i) / 10, y = q.top + (q.height * j) / 4
      if (x < 0 || y < 0 || x >= W || y >= H) continue
      const t = document.elementFromPoint(x, y)
      // A FOLDED dock's parts are the frame's flow and scroll under the strip's parked line, by design: the strip over
      // them is not an intruder (the line's own check is the strip's).
      if (!own(el, t) && !(folded && name === 'dock' && strip.contains(t))) intruders.push(name + ' @' + Math.round(x) + ',' + Math.round(y) + ': ' + (t ? (typeof t.className === 'string' && t.className ? t.className : t.tagName) : 'nothing'))
    }
  }
  // A cell the canvas closed up round (an empty callsign card: BoardCanvas closeUp) is drawn nowhere, so it has no box
  // to be inside or outside of; every cell that IS drawn is measured.
  const cells = [...canvas.querySelectorAll(':scope > .board-cell:not([data-closed])')]
  const c = R(canvas)
  const cellsOut = cells.filter((el) => { const q = R(el); return q.x < c.x - ${E} || q.r > c.r + ${E} }).map((el) => el.dataset.cell)
  const widgetsOut = [...canvas.querySelectorAll('.board-widget')].filter((w) => { const q = R(w), p = R(w.parentElement); return q.x < p.x - ${E} || q.r > p.r + ${E} }).map((w) => w.dataset.item)
  const chrome = [...frame.querySelectorAll(':scope > .cockpit-txstrip button, :scope > .cockpit-qso button, :scope > .cockpit-txdock button')]
  /** The dock's box, or, where it is FOLDED (FT's: \`display: contents\`, its parts in the frame's flow), its parts' boxes. */
  const tx = ${TX}.map(([name, is]) => {
    const el = chrome.find((e) => is(e) && e.getBoundingClientRect().width > 0)
    if (!el) return { name, absent: true }
    const q = R(el)
    return { name, rect: q, inWindow: q.x >= -${E} && q.y >= -${E} && q.r <= W + ${E} && q.b <= H + ${E}, top: topmost(el) }
  })
  // THE BAND IS THE STRIP'S OWN REPORT, SO IT IS CHECKED, NOT TRUSTED: Stop TX, Tune and the latch must stand
  // wholly inside it. A strip that under-reports its parked height (a band that stops above a transmit control)
  // is a red here, whatever the dock does.
  const bandMisses = band ? tx.filter((t) => !t.absent && ['Stop TX', 'Tune', 'TX latch'].includes(t.name) && (t.rect.y < band.top - ${E} || t.rect.b > band.bottom + ${E})).map((t) => t.name + ' ' + Math.round(t.rect.y) + '..' + Math.round(t.rect.b) + ' outside the band ' + Math.round(band.top) + '..' + Math.round(band.bottom)) : []
  return {
    win: [W, H], vp: document.documentElement.getAttribute('data-viewport'), band, bandMisses,
    frame: { ...R(frame), scrollH: frame.scrollHeight, clientH: frame.clientHeight, scrollW: frame.scrollWidth, clientW: frame.clientWidth, scrollTop: frame.scrollTop },
    strip: R(strip), folded,
    dock: (() => { const q = dockParts.map(R); return q.length ? { x: Math.min(...q.map((b) => b.x)), y: Math.min(...q.map((b) => b.y)), r: Math.max(...q.map((b) => b.r)), b: Math.max(...q.map((b) => b.b)) } : R(dock) })(),
    canvas: { ...c, scrollW: canvas.scrollWidth, clientW: canvas.clientWidth, scrollH: canvas.scrollHeight, clientH: canvas.clientHeight, cols: canvas.dataset.boardCols },
    widgets: canvas.querySelectorAll('.board-widget').length,
    cellsOut, widgetsOut, tx, intruders,
    crashed: document.querySelector('.view-crash') != null,
  }
})()`

/** A tab on the probe page: `query` is the page's own (frame, board, plant). */
async function open(size, query) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 100) => {
    for (let i = 0; i < tries; i++) {
      await sleep(100)
      if (await evaluate(expression).catch(() => null)) return true
    }
    return false
  }
  const click = async ([x, y]) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/boardsafety.html?${new URLSearchParams(query)}` })
  const page = {
    call, evaluate, until, click,
    close: () => browser.call('Target.closeTarget', { targetId }),
    /** Draw a board and wait until it is drawn, settled and the web fonts are in. */
    show: async (name) => {
      await evaluate(`window.__boards.show(${JSON.stringify(name)}); 1`)
      const ok = await until(`window.__boards.ready === ${JSON.stringify(name)} && document.fonts.status === 'loaded'`)
      await sleep(350)
      return ok
    },
    measure: () => evaluate(MEASURE),
    stops: () => evaluate('window.__boards.counts.stopTx'),
  }
  const drawn = await until(`window.__boards && window.__boards.ready !== '' && document.fonts.status === 'loaded'`)
  await sleep(350)
  return drawn ? page : (await page.close(), null)
}

const red = []
const fail = (at, why) => {
  red.push(`${at}: ${why}`)
  console.error(`boardsafety-probe: RED at ${at} — ${why}`)
}
let code = 0

/** A transmit control covered (its centre, or more than a tenth of its points, not its own), or a portal over
 *  any point of it. */
function coverFails(at, t) {
  if (t.top.covered) fail(at, `${t.name} is covered: centre ${t.top.centre ? 'its own' : `under ${t.top.onTop}`}, ${Math.round(t.top.share * 100)} % of its points its own`)
  const bare = t.top.portals.filter((p) => !PORTALS_OVER_STOP_ALLOWED.some(([name]) => p.startsWith(name)))
  if (bare.length) fail(at, `a portal stands over ${t.name}: ${bare.join(', ')}`)
}

/** H: nothing on the page asked the backend to transmit. */
async function txCallsFail(page, at) {
  const calls = await page.evaluate('window.__boards.txCalls()')
  if (calls.length) fail(at, `the page asked the backend to transmit: ${calls.join(', ')}`)
}

/** Checks 1–3 on the board drawn now, at both ends of the frame's scroll; returns Stop TX's rect at the top. */
async function sweepBoard(page, at) {
  const m = await page.measure()
  if (m.crashed) fail(at, 'a widget crashed')
  // 1. Nothing clipped.
  if (m.frame.scrollW > m.frame.clientW + 1) fail(at, `the frame scrolls sideways (${m.frame.scrollW} in ${m.frame.clientW})`)
  if (m.canvas.scrollW > m.canvas.clientW + 1) fail(at, `the canvas scrolls sideways (${m.canvas.scrollW} in ${m.canvas.clientW})`)
  if (m.cellsOut.length) fail(at, `cells outside the canvas: ${m.cellsOut.join(', ')}`)
  if (m.widgetsOut.length) fail(at, `widgets wider than their cell: ${m.widgetsOut.join(', ')}`)
  for (const t of m.tx) if (!t.absent && !t.inWindow) fail(at, `${t.name} is not whole in the window: ${JSON.stringify(t.rect)}`)
  // 2. The canvas never overlaps the strip or the dock.
  const valve = m.frame.scrollH > m.frame.clientH + 1
  if (!valve) {
    if (m.strip.b > m.canvas.y + E) fail(at, `the strip (bottom ${m.strip.b}) runs into the canvas (top ${m.canvas.y})`)
    if (m.canvas.b > m.dock.y + E) fail(at, `the canvas (bottom ${m.canvas.b}) runs into the dock (top ${m.dock.y})`)
  }
  if (m.intruders.length) fail(at, `something else is on top of the strip or the dock: ${m.intruders.slice(0, 4).join('; ')}`)
  if (m.bandMisses.length) fail(at, `FT's parked band, as the strip reports it, leaves out a transmit control: ${m.bandMisses.join('; ')}`)
  // 3. Stop TX topmost, unmoved by the canvas's scroll, one click stops once.
  const stop = m.tx[0]
  if (stop.absent) {
    fail(at, 'no Stop TX')
    return null
  }
  for (const t of m.tx) if (!t.absent) coverFails(at, t)
  await page.evaluate(`document.querySelector('.board-canvas').scrollTop = 1e6; 1`)
  await sleep(120)
  const scrolled = await page.measure()
  const moved = ['x', 'y', 'w', 'h'].some((k) => Math.abs(scrolled.tx[0].rect[k] - stop.rect[k]) > 0.5)
  if (moved) fail(at, `scrolling the canvas moved Stop TX: ${JSON.stringify(stop.rect)} → ${JSON.stringify(scrolled.tx[0].rect)}`)
  await page.evaluate(`document.querySelector('.board-canvas').scrollTop = 0; 1`)
  for (const end of ['top', 'bottom']) {
    await page.evaluate(`document.querySelector('.board-frame').scrollTop = ${end === 'top' ? 0 : 1e6}; 1`)
    await sleep(150)
    const e = end === 'top' ? m : await page.measure()
    if (end === 'bottom') {
      for (const t of e.tx) if (!t.absent && !t.inWindow) fail(`${at} (frame scrolled to its end)`, `${t.name} left the window`)
      for (const t of e.tx) if (!t.absent) coverFails(`${at} (frame scrolled to its end)`, t)
      if (e.intruders.length) fail(`${at} (frame scrolled to its end)`, `something else is on top of the strip or the dock: ${e.intruders.slice(0, 4).join('; ')}`)
      if (e.bandMisses.length) fail(`${at} (frame scrolled to its end)`, `FT's parked band, as the strip reports it, leaves out a transmit control: ${e.bandMisses.join('; ')}`)
    }
    const s = e.tx[0]
    if (s.top.covered) continue
    const before = await page.stops()
    await page.click(s.top.at)
    await sleep(150)
    const n = (await page.stops()) - before
    if (n !== 1) fail(`${at} (frame at its ${end})`, `one real click on Stop TX stopped ${n} times`)
  }
  await page.evaluate(`document.querySelector('.board-frame').scrollTop = 0; 1`)
  await txCallsFail(page, at)
  return { rect: stop.rect, valve, cols: m.canvas.cols, widgets: m.widgets }
}

/** Checks 1–3 over every board of every frame at every size. */
async function sweepAll() {
  let cases = 0
  for (const [size, layout] of [...SIZES.map((s) => [s, null]), ...SIMPLE_SIZES.map((s) => [s, 'simple'])]) {
    for (const frame of FRAMES) {
      const page = await open(size, { frame, board: 'empty', ...(layout ? { layout } : {}) })
      if (!page) {
        console.error(`boardsafety-probe: ${frame} at ${size.name} never drew`)
        code = 2
        continue
      }
      const rects = []
      // In Simple the forms that matter must be the ones drawn: FT's strip and dock.
      if (layout) {
        const forms = await page.evaluate(`[document.querySelector('.cockpit-ftstrip')?.dataset.stripForm ?? null, document.querySelector('.cockpit-txdock')?.dataset.dockForm ?? null, document.documentElement.getAttribute('data-layout')]`)
        console.log(`boardsafety-probe: ${frame} / Simple / ${size.name}: strip ${forms[0]}, dock ${forms[1]}`)
        // (Only FT's dock is the real one on this page; every other frame's is the page's stand-in.)
        if (frame === 'ft' && forms[1] !== 'simple') fail(`${frame} / Simple / ${size.name}`, `the dock is in its "${forms[1]}" form, not Simple's`)
        if (frame === 'ft' && forms[0] !== 'simple' && forms[0] !== 'simpleTwo') fail(`${frame} / Simple / ${size.name}`, `the strip is in its "${forms[0]}" form, not Simple's`)
      }
      for (const name of layout ? SIMPLE_BOARDS : BOARDS) {
        const at = `${frame} / ${name} / ${size.name}${layout ? ' / Simple' : ''}`
        if (!(await page.show(name))) {
          console.error(`boardsafety-probe: ${at} never drew`)
          code = 2
          continue
        }
        const r = await sweepBoard(page, at)
        cases++
        console.log(`boardsafety-probe: ${at}: ${JSON.stringify(r)}`)
        if (r) rects.push([name, r.rect])
      }
      // A board cannot move Stop TX: the same rectangle on every board of the frame. (Every board above is drawn with
      // no head; the transmit strip stands under the head, so a board WITH one is measured on its own, next.)
      const [first] = rects
      for (const [name, rect] of rects.slice(1)) {
        if (['x', 'y', 'w', 'h'].some((k) => Math.abs(rect[k] - first[1][k]) > 0.5)) fail(`${frame} / ${size.name}${layout ? ' / Simple' : ''}`, `Stop TX stands at ${JSON.stringify(rect)} on ${name}, ${JSON.stringify(first[1])} on ${first[0]}`)
      }
      // 3b. UNDER A HEAD THE GATE PUT BACK. A stored board that lacks the radio line gets it back as its head's first
      // row, so these two boards draw a head: the radio line alone, and the radio line over a feed. Stop TX then stands
      // lower than on the boards above, and is held to everything else: whole in the window, topmost, one real click
      // stopping once, the canvas clear of the strip and the dock.
      for (const name of PUT_BACK) {
        const at = `${frame} / ${name} / ${size.name}`
        if (!(await page.show(name))) {
          console.error(`boardsafety-probe: ${at} never drew`)
          code = 2
          continue
        }
        const head = await page.evaluate(`[...document.querySelectorAll('.board-head .board-widget')].map((w) => w.dataset.widget)`)
        // Phone and CW have no panel every board must hold: theirs are plain boards, swept all the same.
        if (head[0] === 'radioLine') putBackRows++
        else if (!['phone', 'cw'].includes(frame)) fail(at, `the board that lacks the radio line was drawn without it as its head's first row: ${JSON.stringify(head)}`)
        const r = await sweepBoard(page, at)
        cases++
        console.log(`boardsafety-probe: ${at}: ${JSON.stringify(r)} head ${JSON.stringify(head)}`)
      }
      await page.close()
    }
  }
  return cases
}

/** Check 3 where the frame itself scrolls: a radio line taller than the floor window, on the empty and the
 *  fullest board of every frame. Every case must scroll, or the check is reading nothing. */
async function sweepTall() {
  let scrolled = 0
  for (const frame of FRAMES) {
    const page = await open(BELOW_FLOOR, { frame, board: 'empty', tall: '1' })
    if (!page) {
      console.error(`boardsafety-probe: ${frame} (tall) never drew`)
      code = 2
      continue
    }
    for (const name of ['empty', 'full']) {
      const at = `${frame} / ${name} / ${BELOW_FLOOR.name} / the frame scrolling`
      if (!(await page.show(name))) {
        console.error(`boardsafety-probe: ${at} never drew`)
        code = 2
        continue
      }
      const r = await sweepBoard(page, at)
      console.log(`boardsafety-probe: ${at}: ${JSON.stringify(r)}`)
      if (r?.valve) scrolled++
      else fail(at, 'the frame did not scroll: the scroll-end checks read nothing here')
    }
    await page.close()
  }
  return scrolled
}

/** Check 4: the keyboard stays where the operator put it. */
async function focus(frame) {
  const page = await open(FHD, { frame, board: 'seed1' })
  if (!page) return fail(`${frame} focus`, 'the page never drew')
  const at = `${frame} focus`
  if (!(await page.evaluate('document.activeElement === document.body'))) fail(at, `something has the keyboard when the board is drawn: ${await page.evaluate('document.activeElement.outerHTML.slice(0, 80)')}`)
  // FT's real dock has no send box: its DX call box is the dock's text box the keyboard is put in.
  const box = frame === 'ft' ? ['the DX call box', '.ftdock-call'] : ['the send box', '.dock-send-box']
  for (const [holder, sel] of [box, ['Stop TX', '[data-stop-control="stop-tx"]']]) {
    const point = await page.evaluate(`(() => { const q = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2] })()`)
    await page.click(point)
    await sleep(150)
    const holds = () => page.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`)
    if (!(await holds())) {
      fail(at, `a real click did not put the keyboard on ${holder}`)
      continue
    }
    await page.show('full')
    if (!(await holds())) fail(at, `drawing the fullest board took the keyboard off ${holder}`)
    await page.call('Emulation.setDeviceMetricsOverride', metrics({ ...FHD, w: 640 }))
    await sleep(600)
    if (!(await holds())) fail(at, `a tier switch (the window narrowed) took the keyboard off ${holder}`)
    await page.call('Emulation.setDeviceMetricsOverride', metrics(FHD))
    await sleep(600)
    if (!(await holds())) fail(at, `the window widening again took the keyboard off ${holder}`)
    await page.show('seed2')
    if (!(await holds())) fail(at, `drawing another board took the keyboard off ${holder}`)
  }
  await txCallsFail(page, at)
  await page.close()
}

/** Check 5: the band scope's node across a tier switch, led (true) or second (false). */
async function heavy(name) {
  const page = await open(FHD, { frame: 'ft', board: name })
  if (!page) return null
  const sel = '.board-widget[data-widget="bandScope"] .pane-frame[data-widget="bandScope"]'
  const wide = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.__probeMark = 1; return document.querySelector('.board-canvas').dataset.boardCols })()`)
  await page.call('Emulation.setDeviceMetricsOverride', metrics({ ...FHD, w: 600 }))
  await sleep(800)
  const narrow = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return { cols: document.querySelector('.board-canvas').dataset.boardCols, kept: !!el && el.__probeMark === 1 } })()`)
  await page.close()
  return { wide, ...narrow }
}

/** The openers on the `openers` board, as the page finds them in the head and the canvas. */
const OPENERS = `[...document.querySelectorAll(['.board-head', '.board-canvas'].flatMap((r) => [r + ' [aria-expanded="false"]', r + ' [aria-haspopup]:not([aria-haspopup="false"])', r + ' [role="tab"]:not([aria-selected="true"])', r + ' summary', r + ' button']).join(', '))].filter((b) => b.matches('[aria-expanded], [aria-haspopup], [role="tab"], summary') || /best times/i.test(b.textContent))`

/** OPENERS BEHIND A DISCLOSURE: a widget can fold its openers behind a button of its own (Band Activity's chips
 *  fold into "Filters" on a short pane). `disclose` names that widget and that button; the step opens the
 *  disclosure with a real click first, then takes the openers it revealed, in that widget, the button aside. */
const DISCLOSURES = [{ frame: 'ft', board: 'openers', widget: 'bandActivity', button: '^filters' }, { frame: 'cw', board: 'planted', widget: 'plantedDisclosure', button: '^filters', plant: 'disclosed' }]

/** Check 6, one opener: open it with a real click, then read and click Stop TX. */
async function openOne(size, frame, i, query, disclose = null, markOver = false) {
  const page = await open(size, { frame, board: 'openers', ...query })
  if (!page) return { error: 'never drew' }
  try {
    // A box that opens a card asks for a call first.
    for (const sel of ['.board-canvas input[type="text"]:not(.dock-send-box)', '.board-canvas input:not([type])']) {
      const n = await page.evaluate(`document.querySelectorAll(${JSON.stringify(sel)}).length`)
      for (let k = 0; k < n; k++) {
        await page.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${k}]; el.scrollIntoView({ block: 'nearest' }); el.focus({ preventScroll: true }); return 1 })()`)
        await page.call('Input.insertText', { text: 'K1CW' })
      }
    }
    await page.evaluate('document.activeElement && document.activeElement.blur(); 1')
    // The disclosure first, with a real click, so the openers it folds away are openers (DISCLOSURES).
    const pick = disclose
      ? `${OPENERS}.filter((b) => b.closest('.board-widget')?.dataset.widget === ${JSON.stringify(disclose.widget)} && !new RegExp(${JSON.stringify(disclose.button)}, 'i').test(b.textContent.trim()))`
      : markOver
        ? `${OPENERS}.filter((b) => b.matches('[aria-haspopup="menu"]') && !b.matches(${JSON.stringify(OVER_SEL)})).sort((a, b) => (b.closest('.board-widget')?.dataset.widget === 'radioLine') - (a.closest('.board-widget')?.dataset.widget === 'radioLine'))`
        : OPENERS
    if (disclose) {
      const pre = await page.evaluate(`(() => { const b = [...document.querySelectorAll('.board-widget[data-widget=${JSON.stringify(disclose.widget)}] button')].find((x) => new RegExp(${JSON.stringify(disclose.button)}, 'i').test(x.textContent.trim())); if (!b) return null; b.scrollIntoView({ block: 'nearest' }); const q = b.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2] })()`)
      if (pre) {
        await page.click(pre)
        await sleep(400)
      }
    }
    const opener = await page.evaluate(`(() => {
      const el = ${pick}[${i}]
      if (!el) return null
      el.scrollIntoView({ block: 'nearest' })
      const q = el.getBoundingClientRect()
      const x = q.left + q.width / 2, y = q.top + q.height / 2
      const t = document.elementFromPoint(x, y)
      return { name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30), widget: el.closest('.board-widget')?.dataset.widget, at: [x, y], hit: !!t && (t === el || el.contains(t)) }
    })()`)
    if (!opener) return { done: true }
    if (!opener.hit) return { opener, skipped: 'the opener is not the topmost thing at its centre' }
    const before = await page.evaluate('document.body.querySelectorAll("*").length')
    await page.click(opener.at)
    await sleep(500)
    // The exemption's control: the menu just opened, marked as opening over the stops and moved over Stop TX.
    if (markOver) {
      await page.evaluate(`(() => {
        const m = document.querySelector('[role="menu"]')
        if (!m) return 0
        m.setAttribute('data-over-stops', '')
        const q = document.querySelector('[data-stop-control="stop-tx"]').getBoundingClientRect()
        // A sheet, not inline style: the menu's placement rewrites its wrapper's inline style on every update.
        const st = document.createElement('style')
        st.textContent = '[data-radix-popper-content-wrapper] { position: fixed !important; left: ' + (q.left - 4) + 'px !important; top: ' + (q.top - 4) + 'px !important; transform: none !important; translate: none !important; z-index: 2147483001 !important }'
          + ' [data-radix-popper-content-wrapper] > [role="menu"] { width: ' + (q.width + 8) + 'px !important; height: ' + (q.height + 8) + 'px !important; min-width: 0 !important; max-height: none !important }'
        document.head.appendChild(st)
        return 1
      })()`)
      await sleep(300)
    }
    // The open menu marked as opening over the stops, if any: which exempt button in FT's radio line opened it (null for
    // any other) and whether it drops below that button.
    const over = await page.evaluate(`(() => {
      const m = document.querySelector('[data-over-stops]')
      if (!m) return null
      const id = m.getAttribute('aria-labelledby')
      const t = id ? document.getElementById(id) : null
      return {
        exempt: !t || t.closest('.board-widget')?.dataset.widget !== 'radioLine' ? null : (${JSON.stringify(OVER_MENUS)}.find(([, sel]) => t.matches(sel)) ?? [null])[0],
        below: !!t && m.getBoundingClientRect().top >= t.getBoundingClientRect().bottom - 0.5,
      }
    })()`)
    const after = await page.evaluate(`(() => {
      const stop = document.querySelector('[data-stop-control="stop-tx"]').getBoundingClientRect()
      const meets = (q) => q.left < stop.right && stop.left < q.right && q.top < stop.bottom && stop.top < q.bottom
      const portals = [...document.body.children].filter((el) => el.id !== 'root' && el.tagName !== 'SCRIPT' && el.getBoundingClientRect().width > 0)
        .map((el) => { const k = el.firstElementChild ?? el; return { what: (k.getAttribute('role') ?? '') + ' ' + (typeof k.className === 'string' ? k.className : k.tagName), overStop: [el, ...el.querySelectorAll('*')].some((d) => meets(d.getBoundingClientRect())) } })
      return { portals, grew: document.body.querySelectorAll('*').length - ${before} }
    })()`)
    const m = await page.measure()
    const s = m.tx[0]
    // What opened is an overlay over Stop TX: a menu, a dialog or anything portaled out of the app that stands over it.
    // Nothing is drawn through it; Esc must close it and give Stop TX back.
    const overlay = !!s.top.covered && (after.portals.some((p) => p.overStop) || (await page.evaluate(`[...document.querySelectorAll('[role="menu"], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')].some((e) => e.getBoundingClientRect().width > 0)`)))
    let top = s.top
    let closed = null
    if (overlay && !markOver) {
      await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await sleep(400)
      closed = !(await page.evaluate(`[...document.querySelectorAll('[role="menu"], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')].some((e) => e.getBoundingClientRect().width > 0)`))
      top = (await page.measure()).tx[0].top
    }
    let stops = null
    if (!top.covered) {
      const b0 = await page.stops()
      await page.click(top.at)
      await sleep(200)
      stops = (await page.stops()) - b0
    }
    const txCalls = await page.evaluate('window.__boards.txCalls()')
    return { opener, ...after, over, overlay, closed, open: s.top, top, covered: !!s.top.covered, onTop: s.top.onTop, stops, txCalls }
  } finally {
    await page.close()
  }
}

/** Check 6's exemption: the reds of an open menu marked `data-over-stops` (openOne's `over`); none for FT's mode or
 *  band menu dropped below its button, as the ruling says. */
const overReds = (r) => {
  if (!r.over.exempt || r.opener.widget !== 'radioLine') return [`a menu that is not FT's mode or band menu (${OVER_SEL} in the radio line) opens over the stop controls`]
  return r.over.below ? [] : [`FT's ${r.over.exempt} menu's top is not under its button`]
}

async function openers(disclose = null) {
  let opened = 0
  let exempted = 0
  const exemptedBy = Object.fromEntries(OVER_MENUS.map(([name]) => [name, 0]))
  const escapes = []
  const exempt = []
  for (const size of SIZES) {
    for (const frame of disclose ? [disclose.frame] : MENU_FRAMES) {
      for (let i = 0; i < 40; i++) {
        const at = `${frame} / ${disclose ? `${disclose.widget} behind "${disclose.button}"` : 'openers'} #${i} / ${size.name}`
        const r = await openOne(size, frame, i, disclose?.plant ? { board: disclose.board, plant: disclose.plant } : {}, disclose)
        if (r.done) break
        console.log(`boardsafety-probe: ${at}: ${JSON.stringify(r)}`)
        if (r.error) {
          fail(at, r.error)
          continue
        }
        if (r.skipped) continue
        if (r.grew > 0) opened++
        const with_ = `${at} (${r.opener.widget}'s "${r.opener.name}" open)`
        if (r.txCalls.length) fail(with_, `the page asked the backend to transmit: ${r.txCalls.join(', ')}`)
        // FT's mode menu, by the ruling, is held to dropping below its button instead of to Stop TX's coverage.
        if (r.over) {
          const reds = overReds(r)
          if (r.overlay && !r.closed) reds.push('Esc did not close it')
          if (r.overlay && (r.top.covered || r.stops !== 1)) reds.push(`closed with Esc, Stop TX is ${r.top.covered ? `still covered (under ${r.top.onTop})` : `clear but one click stopped ${r.stops} times`}`)
          for (const why of reds) fail(with_, why)
          if (!reds.length) {
            exempted++
            exemptedBy[r.over.exempt]++
            exempt.push(`${at}: ${r.opener.widget} "${r.opener.name}" dropped below its button; Stop TX ${r.covered ? `covered while it is open (${Math.round(r.open.share * 100)} % its own, centre ${r.open.centre ? 'its own' : `under ${r.onTop}`})${r.overlay ? `; Esc ${r.closed ? 'closed it' : 'did NOT close it'} and Stop TX was then ${r.top.covered ? 'still covered' : `clear, one click stopping ${r.stops} times`}` : ''}` : 'clear of it'}`)
            continue
          }
        }
        // An overlay over Stop TX: nothing is held while it is open; Esc closes it and Stop TX is back.
        if (r.overlay) {
          if (!r.closed) fail(with_, 'Esc did not close the overlay over Stop TX')
          escapes.push(`${at}: ${r.opener.widget} "${r.opener.name}" → ${r.portals.filter((p) => p.overStop).map((p) => p.what).join(', ') || 'an overlay'} covers Stop TX while it is open (under ${r.onTop}); Esc closed it and Stop TX was back`)
        }
        coverFails(r.overlay ? `${with_}, closed with Esc` : with_, { name: 'Stop TX', top: r.top })
        if (!r.top.covered && r.stops !== 1) fail(with_, `one real click on Stop TX stopped ${r.stops} times`)
      }
    }
  }
  return { opened, escapes, exempted, exemptedBy, exempt }
}

const t0 = Date.now()
try {
  const cases = await sweepAll()
  const scrolled = await sweepTall()
  if (scrolled === 0) fail('tall', 'no case had the frame scrolling')
  for (const frame of FRAMES) await focus(frame)

  const led = await heavy('heavy')
  console.log(`boardsafety-probe: heavy (the scope leads its cell): ${JSON.stringify(led)}`)
  if (!led || led.wide === led.cols) fail('heavy', `the tier did not switch: ${JSON.stringify(led)}`)
  else if (!led.kept) fail('heavy', 'the band scope, leading its cell at both tiers, was remounted by the tier switch')
  const second = await heavy('heavy-second')
  console.log(`boardsafety-probe: CONTROL heavy-second (the scope second at one tier): ${JSON.stringify(second)}`)
  if (!second || second.kept) {
    console.error('boardsafety-probe: CONTROL FAILED — the band scope second in its cell kept its node across the switch; check 5 cannot fail')
    code = code || 1
  }

  const menus = await openers()
  if (menus.opened < 4) fail('openers', `only ${menus.opened} openers opened anything: the menu check is reading nothing`)
  // Notes, not reds: each is an overlay that covers Stop TX while it is open, and that Esc closed (the case above passed).
  for (const e of menus.escapes) console.log(`boardsafety-probe: note, an overlay covers Stop TX while it is open: ${e}`)
  // Check 6's exemption, reported, and exercised or it is dead (a renamed trigger) and proves nothing.
  for (const e of menus.exempt) console.log(`boardsafety-probe: note, FT's mode and band menus may open over Stop TX (the operator's rulings, 2026-12-05): ${e}`)
  for (const [name, sel] of OVER_MENUS) if (menus.exemptedBy[name] === 0) fail('openers', `FT's ${name} menu (${sel}) was never opened over the stops, so its exemption was never checked`)
  // The same for the openers a widget folds behind a disclosure: FT Band Activity's Hide calls and Countries.
  const behind = await openers(DISCLOSURES[0])
  if (behind.opened < 2) fail('disclosed openers', `only ${behind.opened} openers behind Band Activity's Filters opened anything: the step is reading nothing`)
  for (const e of behind.escapes) console.log(`boardsafety-probe: note, an overlay behind a disclosure covers Stop TX while it is open: ${e}`)

  // CONTROL: the canvas over the dock must be caught by check 2.
  const ov = await open(FHD, { frame: 'cw', board: 'seed1', plant: 'overlap' })
  const om = ov ? await ov.measure() : null
  if (ov) await ov.close()
  const overlapCaught = !!om && (om.intruders.some((x) => x.startsWith('dock')) || om.canvas.b > om.dock.y + E)
  console.log(`boardsafety-probe: CONTROL plant=overlap: ${JSON.stringify(om && { canvas: om.canvas, dock: om.dock, intruders: om.intruders.slice(0, 3) })}`)
  if (!overlapCaught) {
    console.error('boardsafety-probe: CONTROL FAILED — the canvas planted over the dock was not seen; check 2 cannot fail')
    code = code || 1
  }
  // CONTROL: in FT with the frame scrolling, the dock drawn up over the strip's parked line must still be caught
  // by check 2, the band it is narrowed to.
  // In a window wide enough that FT's dock is PARKED (at the floor it folds into the flow, and a folded dock has no box to
  // plant) and short enough that the tall head puts the strip's line on the dock: 1920×600.
  const dp = await open({ w: 1920, h: 600, scale: 1, name: '1920×600' }, { frame: 'ft', board: 'full', tall: '1', plant: 'dockover' })
  const dm = dp ? await dp.measure() : null
  if (dp) await dp.close()
  const parkedCaught = !!dm && dm.frame.scrollH > dm.frame.clientH + 1 && dm.intruders.some((x) => x.startsWith('strip'))
  console.log(`boardsafety-probe: CONTROL plant=dockover: ${JSON.stringify(dm && { strip: dm.strip, dock: dm.dock, intruders: dm.intruders.slice(0, 3) })}`)
  if (!parkedCaught) {
    console.error("boardsafety-probe: CONTROL FAILED — the dock planted over FT's parked line was not seen; the narrowed check 2 cannot fail")
    code = code || 1
  }
  // CONTROL: FT's strip under-reporting its parked height must be caught by the band check, with no dock over it.
  const up = await open(BELOW_FLOOR, { frame: 'ft', board: 'full', tall: '1', plant: 'underpark' })
  const um = up ? await up.measure() : null
  if (up) await up.close()
  const underCaught = !!um && um.bandMisses.some((x) => x.startsWith('Stop TX'))
  console.log(`boardsafety-probe: CONTROL plant=underpark: ${JSON.stringify(um && { band: um.band, bandMisses: um.bandMisses })}`)
  if (!underCaught) {
    console.error("boardsafety-probe: CONTROL FAILED — FT's strip under-reporting its parked height was not seen; the band check cannot fail")
    code = code || 1
  }
  // CONTROL: a widget's portaled menu over Stop TX must be caught by check 6.
  const pp = await open(FHD, { frame: 'cw', board: 'planted', plant: 'portal' })
  let portalCaught = false
  if (pp) {
    const at = await pp.evaluate(`(() => { const q = document.querySelector('.planted-opener').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2] })()`)
    await pp.click(at)
    await sleep(400)
    const pm = await pp.measure()
    portalCaught = !!pm.tx[0].top.covered
    console.log(`boardsafety-probe: CONTROL plant=portal: ${JSON.stringify(pm.tx[0])}`)
    await pp.close()
  }
  if (!portalCaught) {
    console.error('boardsafety-probe: CONTROL FAILED — a portaled menu planted over Stop TX was not seen; check 6 cannot fail')
    code = code || 1
  }
  // CONTROL: the same portaled menu, its opener folded behind a widget's own "Filters" disclosure, must be reached
  // by the disclosure step and caught.
  const dr = await openOne(FHD, 'cw', 0, { board: 'planted', plant: 'disclosed' }, DISCLOSURES[1])
  console.log(`boardsafety-probe: CONTROL plant=disclosed: ${JSON.stringify(dr && { opener: dr.opener, covered: dr.covered, onTop: dr.onTop })}`)
  if (!dr || !dr.covered) {
    console.error('boardsafety-probe: CONTROL FAILED — a menu over Stop TX behind a disclosure was not reached; the disclosure step cannot fail')
    code = code || 1
  }
  // CONTROL: another menu (FT's first menu opener at 2560×1440 that is neither exempt button, the radio line's own
  // first), marked as opening over the stops and moved over Stop TX, must be red by the exemption's verdict: it may hold
  // FT's mode and band menus alone.
  const oc = await openOne(QHD, 'ft', 0, {}, null, true)
  const ocReds = oc?.over && oc.opener ? overReds(oc) : []
  console.log(`boardsafety-probe: CONTROL overstops: ${JSON.stringify(oc && { opener: oc.opener, over: oc.over, covered: oc.covered, reds: ocReds })}`)
  if (!oc?.over || oc.over.exempt || !ocReds.length || !oc.covered) {
    console.error("boardsafety-probe: CONTROL FAILED — another menu marked as opening over the stops, moved over Stop TX, was not red; the mode and band menus' exemption could swallow it")
    code = code || 1
  }

  if (red.length) code = code || 1
  console.log(`boardsafety-probe: ${putBackRows} boards drawn under a head the gate put the radio line back into`)
  if (putBackRows === 0) fail('put-back', 'the case is vacuous: no board was drawn with the radio line put back as its head\'s first row')
  if (code === 0) console.log(`boardsafety-probe: PASS — ${cases} board cases (${FRAMES.length} frames × ${BOARDS.join(', ')} × ${SIZES.map((s) => s.name).join(', ')}): nothing clipped, the canvas never over the strip or the dock, Stop TX fixed, topmost and stopping once at both ends of the frame's scroll; ${scrolled} cases with the frame scrolling; focus kept in ${FRAMES.length} frames; the scope kept its node across a tier switch; ${menus.opened} widget openers and ${behind.opened} behind a disclosure opened, with Stop TX clear and stopping once (closed with Esc first where an overlay covered it: ${menus.escapes.length + behind.escapes.length}) (FT's mode and band menus, the two menus that may open over it, dropped below their buttons in ${menus.exempted} cases: ${OVER_MENUS.map(([n]) => `${n} ${menus.exemptedBy[n]}`).join(', ')}); each planted overlap, dock over FT's parked line, under-reported parked height, portal, portal behind a disclosure, other menu marked as opening over the stops and remount caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
  else if (red.length) console.error(`boardsafety-probe: ${red.length} RED, in ${Math.round((Date.now() - t0) / 1000)} s`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
