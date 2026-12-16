// The operator's own free boards on the Conditions screen, in real Chrome: `scripts/browser-probe --desktop freeboard`.
//
// A free board is one of the board library's free home: listed on Conditions after the screen's stock boards, drawn
// there where it was picked, and edited in place. It has no transmit strip and no dock, and can hold nothing that
// transmits. This probe opens the REAL app on Conditions at the laptop floor and full HD and asserts, as an operator
// would go:
//   (a) Boards ▸ New blank board makes a board of the operator's own and shows it: the frame is a free frame with a
//       canvas and nothing else (no transmit strip, no dock, no head); and a COPY of the stock board, with its panels
//       on it, is the same bare frame with no transmit control and no sender in it;
//   (b) Boards ▸ Edit this board… begins edit mode there: the edit bar stands in Conditions' own bar, with Done whole
//       in the window and topmost;
//   (c) ＋ Add panel lists more than twenty panels and none that transmits (no sender of any mode is offered), and no
//       panel a cockpit hands over;
//   (d) a row clicked adds its panel to the board; Done leaves edit mode and the board keeps it;
//   (e) Esc with the palette open halts exactly once, as everywhere, and closes the palette;
//   (f) the screen's own stock board is one click away again, and the board made is still in the list;
//   (g) IN A WINDOW OF ITS OWN (the window's address, the same library) the board is drawn in a bare free frame, the
//       window holds no transmit control at all, Edit begins edit mode in the window's head, Esc on a panel there asks
//       for exactly what Esc asks for in that window outside edit mode, which is the station's halt, once a press
//       (keyed too, on a panel and on the page), and on the air the editor is paused.
//   (i) A BOARD FILE that names senders is imported through the Boards menu: the dialog names each sender as left out
//       and holds no transmit control, Esc with it open halts exactly once, and the board added holds no sender.
//   (h) IN ITS WINDOW EVERY PANEL DRAWS WHAT IT DRAWS ON CONDITIONS: a board of the four display panels and the clock
//       is measured panel by panel (elements and canvases) in both places; none is an empty box in the window.
//   (j) THE BAND FIGURES' MATRIX on the stock DX chase board ("Next hour by area", made-up figures, three characters
//       in every cell of a row): each figure stands clear of the next one and inside its own cell, and each band head
//       clear of the next head, at every Text size, at the box's own smallest, stock and largest text size, in the
//       box as the board draws it and in boxes from 240 to 900 px wide. The text is never smaller than at Normal, it
//       grows where the box has room, and the matrix is wider than its box only where 12 px text needs it to be.
//
// THE CONTROLS, run every time: a sender's row planted into the palette's list must be caught by (c); and figures set
// half as large again, band heads set half as large again, and Larger text with the matrix's cap taken away by (j).
//
// exit: 0 every check held · 1 a red, or the control not caught · 2 the screen never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FLOOR, UWQHD, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__freeboard-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Every mode's screen on: a fresh profile hides some. */
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true, aprs: true, chat: true } })

const realSrc = await readFile(REAL_API, 'utf8')
let stubSrc = (await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')).replace(
  'export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
  `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return 1 }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`,
)
// The APRS map probe's answers, for the APRS screen (lists its screen reads; the generic `{}` is no list).
stubSrc += '\n' + (await readFile(join(UI, 'probe', 'aprsmap-api.ts'), 'utf8'))
if (!stubSrc.includes('__push')) throw new Error('freeboard: the stub seam did not apply; probe/waterfalls-api.ts changed shape')
// Every stop the app asks for, counted by name (the Esc check); lists a screen reads on mount.
stubSrc += "\nconst __stops: Record<string, number> = {}\nconst __calls: Record<string, number> = {}\n;(globalThis as any).__stops = () => ({ ...__stops })\n;(globalThis as any).__calls = () => ({ ...__calls })\nexport async function haltTx(): Promise<any> { __stops.haltTx = (__stops.haltTx ?? 0) + 1; return snapshot }\nexport async function getVoiceMessages(): Promise<any> { return [] }\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\n"
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
// A mode's own stop or abort is counted and never answers: its screen would read a state out of the generic `{}`.
const stopLike = (n) => /stop|abort|halt|cancel/i.test(n)
// A digital mode's own send is counted and never answers either: its screen reads its engine's state out of the
// answer, and the generic `{}` is none.
const modeSend = (n) => /^(rtty|psk|jtty|js8|sstv|aprs)/i.test(n) && /send|transmit/i.test(n)
const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` + names.filter((n) => !own.has(n)).map((n) => (stopLike(n)
  ? `export function ${n}(..._a: unknown[]): Promise<any> { __stops[${JSON.stringify(n)}] = (__stops[${JSON.stringify(n)}] ?? 0) + 1; return new Promise(() => {}) }`
  // Everything else is counted too (what a key asks the radio for), and answers with the snapshot where the app reads
  // one back (a key or a transmit switch), else with the generic `{}`.
  : modeSend(n)
  ? `export function ${n}(..._a: unknown[]): Promise<any> { __calls[${JSON.stringify(n)}] = (__calls[${JSON.stringify(n)}] ?? 0) + 1; return new Promise(() => {}) }`
  : `export async function ${n}(..._a: unknown[]): Promise<any> { __calls[${JSON.stringify(n)}] = (__calls[${JSON.stringify(n)}] ?? 0) + 1; return ${/ptt|^set|^key|tune/i.test(n) ? 'snapshot' : '{}'} }`)).join('\n')
const swap = {
  name: 'freeboard-probe-api',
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
await writeFile(STUB_API, '// generated by probe/freeboard-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-freeboard-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap], server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

const SIZES = [FLOOR, FHD]
/** Every widget that starts a transmission, and every one only a cockpit hands over: read from the registry's own
 *  lists in the page, so the probe has no list of its own to go stale. */
const FORBIDDEN = `(async () => { const r = await import('/src/features/widgets/registry.ts'); return r.WIDGETS.filter((w) => w.transmits !== 'never' || !(w.frames === 'any' || w.frames.includes('free'))).map((w) => w.id) })()`
const sleep2 = sleep
const box = `((el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })`
const reds = []
const red = (line) => { reds.push(line); console.log('RED ' + line) }
let never = 0
let control = null
let contentRows = 0
let windowRows = 0
// (h)'s board: the four display panels a free board may hold and the clock, one tier's layout at every size.
let drawnRows = 0
let escRows = 0
let importRows = 0
const DISPLAY_PANELS = ['waterfall', 'meterBars', 'txMetersPane', 'rfScope', 'clock']
const DISPLAY_LAYOUT = { cols: 2, cells: DISPLAY_PANELS.map((w, i) => ({ x: i % 2, y: Math.floor(i / 2), w: 1, h: 1, items: [{ key: w, widget: w }] })) }
const DISPLAY_BOARD = { v: 1, id: 'probe-displays', name: 'Displays', frame: 'free', layouts: { xs: DISPLAY_LAYOUT, sm: DISPLAY_LAYOUT, md: DISPLAY_LAYOUT, lg: DISPLAY_LAYOUT, xl: DISPLAY_LAYOUT } }
/** What each panel under a root draws inside its frame: its elements and its canvases. */
const MEASURE_PANELS = (root) => `(() => Object.fromEntries([...document.querySelectorAll(${JSON.stringify(root)} + ' .board-widget')].map((w) => [w.dataset.widget, { nodes: w.querySelectorAll('*').length, canvases: w.querySelectorAll('canvas').length }])))()`

async function openPage(size) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('nexus.features.v1', ${JSON.stringify(FEATURES)}); localStorage.setItem('tempo-theme','dark'); localStorage.setItem('nexus.locale','en'); localStorage.setItem('nexus-ui-scale-mode', '"100"'); localStorage.setItem('nexus.firstRunDismissed','1'); 1`)
  await call('Page.navigate', { url: `${origin}/#connect` })
  let ok = false
  for (let i = 0; i < 160 && !ok; i++) { await sleep(250); ok = await evaluate(`!!document.querySelector('.conditions-screen .board-frame .board-widget') && !!document.querySelector('.conditions-boardbar .board-menu-btn')`).catch(() => false) }
  if (ok) await sleep(1500)
  const click = async (b) => { const [x, y] = [b.x + b.w / 2, b.y + b.h / 2]; for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(300) }
  const key = async (k, code, vk) => { for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk }); await sleep(150) }
  const menuItem = async (text) => {
    const btn = await evaluate(`${box}(document.querySelector('.conditions-boardbar .board-menu-btn'))`)
    if (!btn) return false
    await click(btn)
    let item = null
    for (let i = 0; i < 20 && !item; i++) { await sleep(100); item = await evaluate(`${box}([...document.querySelectorAll('[role="menuitem"]')].find((i) => (i.textContent ?? '').includes(${JSON.stringify(text)}) && i.getAttribute('aria-disabled') !== 'true'))`) }
    if (!item) { await key('Escape', 'Escape', 27); return false }
    await click(item)
    await sleep(500)
    return true
  }
  return { ok, evaluate, call, click, key, menuItem, close: () => browser.call('Target.closeTarget', { targetId }) }
}

// (j)'s reading, in CSS px: the least gap between each figure's drawn text and the next one's in its row (the area's
// code before the first), the same between the band heads, how far any figure runs past its own cell, the matrix's text
// size, and how much wider than its box it is.
const FIGURES = `(() => { const text = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }, n = (x) => Math.round(x * 10) / 10
  const least = (rows) => { let gap = Infinity, at = ''; for (const row of rows) for (let i = 1; i < row.length; i++) { const g = text(row[i]).left - text(row[i - 1]).right; if (g < gap) { gap = g; at = row[i - 1].textContent + ' ' + row[i].textContent } } return { gap: n(gap), at } }
  const m = document.querySelector('.osn-matrix'), cells = [...m.querySelectorAll('tbody .osn-cell')], width = (e) => e.getBoundingClientRect().width
  const past = Math.max(...cells.map((c) => { const t = text(c), b = c.getBoundingClientRect(); return Math.max(b.left - t.left, t.right - b.right) }))
  const box = m.closest('.osn-box')
  return { cells: cells.length, three: cells.filter((c) => c.textContent.length === 3).length, ...least([...m.querySelectorAll('tbody tr')].map((tr) => [tr.querySelector('.osn-field'), ...tr.querySelectorAll('.osn-cell')])), heads: least([[...m.querySelectorAll('thead .osn-band')]]), past: n(past), font: n(parseFloat(getComputedStyle(m).fontSize)), box: n(width(box)), wider: n(width(m) - width(box)) } })()`
/** The least clear space between two figures, and between two heads, in CSS px: less reads as one number. */
const FIGURE_GAP = 2
/** The narrowest box the matrix must fit without scrolling sideways. */
const FIGURE_FITS = 281
const figureFaults = (m) => [m.gap < FIGURE_GAP && `the figures "${m.at}" stand ${m.gap} px apart`, m.heads.gap < FIGURE_GAP && `the heads "${m.heads.at}" stand ${m.heads.gap} px apart`,
  m.past > 0 && `a figure runs ${m.past} px past its cell`, m.wider > 1 && m.box >= FIGURE_FITS && `the matrix is ${m.wider} px wider than its box`].filter(Boolean)
const FIGURE_WIDTHS = [null, 240, 281, 320, 400, 401, 480, 560, 561, 640, 760, 900]
let figureRows = 0
const figureControls = {}

const FRAME = `document.querySelector('.conditions-screen .board-frame')`
const t0 = Date.now()
let rows = 0
for (const size of SIZES) {
  const at = `Conditions ${size.name ?? `${size.w}×${size.h}`}`
  const p = await openPage(size)
  try {
    if (!p.ok) { never++; console.log(`NEVER DREW ${at}`); continue }
    rows++
    const forbidden = await p.evaluate(FORBIDDEN)
    if (forbidden.length < 20) red(`${at}: the case is vacuous: the registry names ${forbidden.length} panels a free board may not hold`)
    const stockBoard = await p.evaluate(`${FRAME}.querySelector('.board-canvas').getAttribute('data-board')`)
    // (a)
    if (!(await p.menuItem('New blank board'))) { red(`${at}: Boards ▸ New blank board is not offered`); continue }
    const made = await p.evaluate(`(() => { const f = ${FRAME}; return { board: f.querySelector('.board-canvas')?.getAttribute('data-board'), kind: f.getAttribute('data-frame-kind'), kids: [...f.children].map((k) => k.className.split(' ')[0]), tx: f.querySelectorAll('.cockpit-txstrip, .cockpit-txdock, .op-btn, .board-head').length } })()`)
    if (!made.board || made.board === stockBoard || made.board.startsWith('factory:')) red(`${at}: the new board is not on screen (canvas shows "${made.board}")`)
    if (made.kind !== 'free' || made.kids.join() !== 'board-canvas' || made.tx) red(`${at}: the operator's free board is drawn in a frame that is not a bare free frame: ${JSON.stringify(made)}`)
    // …and on a board with something on it: a copy of the stock board on screen (the blank one above holds nothing,
    // so "no transmit control in it" said nothing). Made, checked, and left for the blank one again.
    {
      await p.click(await p.evaluate(`${box}(document.querySelector('.conditions-boards .conditions-board'))`))
      await sleep(400)
      if (!(await p.menuItem('Duplicate this board'))) red(`${at}: Boards ▸ Duplicate this board is not offered on a stock board`)
      else {
        const copy = await p.evaluate(`(() => { const f = ${FRAME}; return { board: f.querySelector('.board-canvas')?.getAttribute('data-board'), widgets: f.querySelectorAll('.board-widget').length, kids: [...f.children].map((k) => k.className.split(' ')[0]), tx: [...f.querySelectorAll('.cockpit-txstrip, .cockpit-txdock, .op-btn, .board-head, [data-stop-control]')].length, senders: ${JSON.stringify(forbidden)}.filter((id) => f.querySelector('[data-widget="' + id + '"]')) } })()`)
        if (!copy.board || copy.board.startsWith('factory:') || copy.widgets < 3) red(`${at}: the case is vacuous: the copy of the stock board is not on screen with its panels (${JSON.stringify(copy)})`)
        if (copy.kids.join() !== 'board-canvas' || copy.tx || copy.senders.length) red(`${at}: a copy of the stock board, with ${copy.widgets} panels, is not a bare free frame or holds a transmit control: ${JSON.stringify(copy)}`)
        contentRows++
      }
      // Back to the blank board made above, by its name in the list.
      const btn = await p.evaluate(`${box}(document.querySelector('.conditions-boardbar .board-menu-btn'))`)
      await p.click(btn)
      const blank = await p.evaluate(`${box}([...document.querySelectorAll('[role="menuitem"]')].find((i) => (i.textContent ?? '').includes('Your board') && !(i.textContent ?? '').startsWith('✓')))`)
      if (blank) await p.click(blank)
      else await p.key('Escape', 'Escape', 27)
      await sleep(400)
    }
    // (b)
    if (!(await p.menuItem('Edit this board'))) { red(`${at}: Boards ▸ Edit this board… is not offered for the operator's own free board`); continue }
    const bar = await p.evaluate(`(() => { const b = document.querySelector('.conditions-boardbar .shell-edit'); const d = b?.querySelector('.shell-edit-done'); if (!d) return null; const r = d.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { whole: r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, top: !!t && (t === d || d.contains(t)), editing: ${FRAME}.hasAttribute('data-board-editing') } })()`)
    if (!bar) { red(`${at}: the edit bar is not in Conditions' bar`); continue }
    if (!bar.whole || !bar.top) red(`${at}: Done is ${!bar.whole ? 'not whole in the window' : 'covered'}`)
    if (!bar.editing) red(`${at}: the frame is not in edit mode`)
    // (c)
    await p.click(await p.evaluate(`${box}(document.querySelector('.conditions-boardbar .shell-edit-add'))`))
    const listed = await p.evaluate(`[...${FRAME}.querySelectorAll('.board-palette [role="option"]')].map((o) => o.dataset.widget)`)
    if (listed.length <= 20) red(`${at}: the palette lists ${listed.length} panels`)
    const bad = listed.filter((id) => forbidden.includes(id))
    if (bad.length) red(`${at}: the palette of a free board offers what it may not hold: ${bad.join(', ')}`)
    // Its control: a sender's row planted in the list is caught by the same reading.
    if (control == null) {
      const planted = await p.evaluate(`(() => { const list = ${FRAME}.querySelector('.board-palette [role="option"]'); const c = list.cloneNode(true); c.dataset.widget = ${JSON.stringify(forbidden[0])}; list.parentElement.appendChild(c); const ids = [...${FRAME}.querySelectorAll('.board-palette [role="option"]')].map((o) => o.dataset.widget); c.remove(); return ids })()`)
      control = planted.some((id) => forbidden.includes(id))
      console.log(`CONTROL — a row for "${forbidden[0]}" planted in the palette: ${control ? 'caught' : 'NOT caught'}`)
    }
    // (e) Esc in the palette: one halt, the palette shut, still editing.
    const h0 = (await p.evaluate('globalThis.__stops()')).haltTx ?? 0
    await p.evaluate(`${FRAME}.querySelector('.board-palette input[type="search"]').focus(); 1`)
    await p.key('Escape', 'Escape', 27)
    const afterEsc = await p.evaluate(`({ halts: (globalThis.__stops().haltTx ?? 0) - ${h0}, palette: !!${FRAME}.querySelector('.board-palette'), editing: ${FRAME}.hasAttribute('data-board-editing') })`)
    if (afterEsc.halts !== 1) red(`${at}: Esc in the palette halted ${afterEsc.halts} times`)
    if (afterEsc.palette || !afterEsc.editing) red(`${at}: after Esc the palette is ${afterEsc.palette ? 'open' : 'shut'} and edit mode ${afterEsc.editing ? 'on' : 'off'}`)
    // (d)
    await p.click(await p.evaluate(`${box}(document.querySelector('.conditions-boardbar .shell-edit-add'))`))
    const row = await p.evaluate(`(() => { const r = ${FRAME}.querySelector('.board-palette [role="option"]:not([data-on])'); r.scrollIntoView({ block: 'nearest' }); const q = r.getBoundingClientRect(); return { widget: r.dataset.widget, box: { x: q.left, y: q.top, w: q.width, h: q.height } } })()`)
    await p.click(row.box)
    await sleep(500)
    const has = () => p.evaluate(`[...${FRAME}.querySelectorAll('.board-widget')].map((w) => w.dataset.widget)`)
    if (!(await has()).includes(row.widget)) red(`${at}: a click on the palette's row for "${row.widget}" did not add it`)
    if (process.env.FREEBOARD_SHOTS) { const shot = await p.call('Page.captureScreenshot', { format: 'png' }); await writeFile(join(process.env.FREEBOARD_SHOTS, `freeboard-edit-${size.w}x${size.h}.png`), Buffer.from(shot.data, 'base64')) }
    await p.key('Escape', 'Escape', 27)
    await p.click(await p.evaluate(`${box}(document.querySelector('.conditions-boardbar .shell-edit-done'))`))
    const done = await p.evaluate(`({ editing: ${FRAME}.hasAttribute('data-board-editing'), bar: !!document.querySelector('.conditions-boardbar .shell-edit'), caps: ${FRAME}.querySelectorAll('.board-edit-cap').length })`)
    if (done.editing || done.bar || done.caps) red(`${at}: Done did not leave edit mode: ${JSON.stringify(done)}`)
    if (!(await has()).includes(row.widget)) red(`${at}: the panel added is gone after Done`)
    // (f) The screen's own stock board again, and the board made still listed.
    await p.click(await p.evaluate(`${box}(document.querySelector('.conditions-boards .conditions-board'))`))
    await sleep(500)
    const back = await p.evaluate(`${FRAME}.querySelector('.board-canvas').getAttribute('data-board')`)
    if (!back || !back.startsWith('factory:')) red(`${at}: a click on a stock board did not show it (canvas shows "${back}")`)
    const btn = await p.evaluate(`${box}(document.querySelector('.conditions-boardbar .board-menu-btn'))`)
    await p.click(btn)
    const names = await p.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent ?? '')`)
    if (!names.some((n) => /New board|Blank|board/i.test(n) && n.includes('Your board'))) red(`${at}: the board made is not in the Boards list: ${names.join(' | ').slice(0, 200)}`)
    await p.key('Escape', 'Escape', 27)
    // (i) A BOARD FILE, IMPORTED: a file that names two senders beside two panels is picked in Boards ▸ Import a board…
    // (the file handed to the menu's own file input, as the system's open dialog hands it). The dialog names the
    // senders as left out; Esc with the dialog open halts exactly once, as everywhere; opened again, a real click on
    // Add to my boards adds a board with no sender on it, and the board on screen is still the one that was.
    {
      const FILE = JSON.stringify({ format: 'nexus-board', app: '0.25.0', board: { v: 1, id: 'theirs', name: 'From a file', frame: 'free', layouts: { xl: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'clock', widget: 'clock' }, { key: 'callRoster', widget: 'callRoster' }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ key: 'bandActivity', widget: 'bandActivity' }, { key: 'contests', widget: 'contests' }] }] } } } })
      const pickFile = () => p.evaluate(`(() => { const i = document.querySelector('.conditions-boardbar input[data-board-import]'); if (!i) return false; const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(FILE)}], 'from-a-file.nexus-board.json', { type: 'application/json' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
      const dialog = () => p.evaluate(`(() => { const d = document.querySelector('.ui-dialog.board-import'); if (!d) return null; return { left: [...d.querySelectorAll('.board-import-left li')].map((li) => li.textContent), buttons: [...d.querySelectorAll('button')].map((b) => b.textContent), tx: d.querySelectorAll('.op-btn, [data-stop-control]').length } })()`)
      const shownBefore = await p.evaluate(`${FRAME}.querySelector('.board-canvas').getAttribute('data-board')`)
      if (!(await pickFile())) red(`${at}: the Boards menu has no file input for an import`)
      else {
        await sleep(600)
        const d1 = await dialog()
        if (!d1) red(`${at}: picking a board file opened no import dialog`)
        else {
          if (d1.left.length !== 2 || !d1.left.every((l) => /transmission|another screen/.test(l))) red(`${at}: the import dialog does not name the two senders as left out: ${JSON.stringify(d1.left)}`)
          if (d1.tx) red(`${at}: the import dialog holds ${d1.tx} transmit or stop controls`)
          const h1 = (await p.evaluate('globalThis.__stops()')).haltTx ?? 0
          await p.key('Escape', 'Escape', 27)
          const afterEsc = { halts: ((await p.evaluate('globalThis.__stops()')).haltTx ?? 0) - h1, open: !!(await dialog()) }
          if (afterEsc.halts !== 1) red(`${at}: Esc with the import dialog open halted ${afterEsc.halts} times`)
          if (afterEsc.open) red(`${at}: Esc did not close the import dialog`)
          const libBefore = await p.evaluate(`import('/src/features/widgets/boardHost.ts').then((m) => (m.boardLibraryState().library.homes.free?.boards ?? []).length)`)
          await pickFile()
          await sleep(600)
          const add = await p.evaluate(`(() => { const b = [...document.querySelectorAll('.ui-dialog.board-import button')].find((x) => x.textContent === 'Add to my boards'); if (!b) return null; const q = b.getBoundingClientRect(); const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return top === b || b.contains(top) ? { x: q.left, y: q.top, w: q.width, h: q.height } : null })()`)
          if (!add) red(`${at}: Add to my boards is not on top in the import dialog`)
          else {
            await p.click(add)
            await sleep(500)
            const got = await p.evaluate(`Promise.all([import('/src/features/widgets/boardHost.ts'), import('/src/features/widgets/registry.ts')]).then(([h, r]) => { const all = h.boardLibraryState().library.homes.free?.boards ?? []; const b = all.find((x) => x.name === 'From a file'); const ws = b ? Object.values(b.layouts).flatMap((l) => l.cells.flatMap((c) => c.items.map((i) => i.widget))) : []; return { n: all.length, found: !!b, widgets: ws, senders: ws.filter((w) => r.WIDGET_CATALOG.get(w)?.transmits !== 'never') } })`)
            const shownAfter = await p.evaluate(`${FRAME}.querySelector('.board-canvas').getAttribute('data-board')`)
            if (!got.found || got.n !== libBefore + 1) red(`${at}: Add to my boards added no board (${libBefore} boards, then ${got.n})`)
            else if (got.senders.length || got.widgets.slice().sort().join() !== 'clock,contests') red(`${at}: the imported board holds ${JSON.stringify(got.widgets)}; senders on it: ${JSON.stringify(got.senders)}`)
            else importRows++
            if (shownAfter !== shownBefore) red(`${at}: adding without switching changed the board on screen from "${shownBefore}" to "${shownAfter}"`)
            if (await dialog()) red(`${at}: the import dialog is still open after the board was added`)
          }
        }
      }
    }
    // (g) THE BOARD IN A WINDOW OF ITS OWN: the same page taken to the window's address (the library is the same one).
    {
      const id = await p.evaluate(`import('/src/features/widgets/boardHost.ts').then((m) => (m.boardLibraryState().library.homes.free?.boards ?? []).find((b) => JSON.stringify(b).includes(${JSON.stringify(row.widget)}))?.id ?? null)`)
      const name = id ? await p.evaluate(`import('/src/features/boards/boardWindowName.ts').then((m) => m.boardWindowPanel(${JSON.stringify(id)}))`) : null
      if (!name) red(`${at}: the board made has no window name (id "${id}")`)
      else {
        await p.call('Page.navigate', { url: `${origin}/?panel=${name}` })
        let drew = false
        for (let i = 0; i < 120 && !drew; i++) { await sleep(250); drew = await p.evaluate(`!!document.querySelector('.board-window .board-frame .board-widget')`).catch(() => false) }
        if (!drew) red(`${at}: the board's own window (?panel=${name}) never drew the board`)
        else {
          await sleep(1200)
          const w = await p.evaluate(`(() => { const f = document.querySelector('.board-window .board-frame'); return { kind: f.getAttribute('data-frame-kind'), kids: [...f.children].map((k) => k.className.split(' ')[0]), widgets: [...f.querySelectorAll('.board-widget')].map((x) => x.dataset.widget), tx: document.querySelectorAll('.cockpit-txstrip, .cockpit-txdock, .op-btn, .board-head, [data-stop-control]').length, buttons: [...document.querySelectorAll('.board-window-head button')].map((b) => b.textContent.trim()) } })()`)
          if (w.kind !== 'free' || w.kids.join() !== 'board-canvas' || !w.widgets.includes(row.widget)) red(`${at}: the board's window does not draw the board in a bare free frame: ${JSON.stringify(w)}`)
          if (w.tx) red(`${at}: the board's window holds ${w.tx} transmit controls or frame parts`)
          // Esc in the window: what it asks for before edit mode, and with the keyboard on a panel in edit mode.
          const escAsks = async () => { const a = await p.evaluate('globalThis.__stops()'); await p.key('Escape', 'Escape', 27); const b = await p.evaluate('globalThis.__stops()'); return JSON.stringify(Object.keys({ ...a, ...b }).map((k) => [k, (b[k] ?? 0) - (a[k] ?? 0)]).filter(([, v]) => v)) }
          const plain = await escAsks()
          await p.click(await p.evaluate(`${box}(document.querySelector('.board-window-head button'))`))
          const ed = await p.evaluate(`({ caps: document.querySelectorAll('.board-window .board-edit-cap').length, bar: !!document.querySelector('.board-window-head .shell-edit') })`)
          if (!ed.caps || !ed.bar) red(`${at}: Edit in the board's window did not begin edit mode: ${JSON.stringify(ed)}`)
          await p.evaluate(`document.querySelector('.board-window .board-edit-cap')?.focus(); 1`)
          const inEdit = await escAsks()
          if (inEdit !== plain) red(`${at}: in the board's window Esc on a panel asked for ${inEdit}, and before edit mode for ${plain}`)
          // …and what it asks for is the station's halt, once a press, as the main window's Esc does (e).
          const ONE_HALT = JSON.stringify([['haltTx', 1]])
          if (plain !== ONE_HALT) red(`${at}: Esc in the board's window, not editing, asked for ${plain}, not one halt`)
          if (inEdit !== ONE_HALT) red(`${at}: Esc on a panel being edited in the board's window asked for ${inEdit}, not one halt`)
          // On the air: the editor pauses, nothing is offered.
          await p.evaluate('globalThis.__push({ transmitting: true, txEnabled: true })')
          await sleep(500)
          const air = await p.evaluate(`({ paused: document.querySelector('.board-window-head .shell-edit')?.hasAttribute('data-paused'), x: document.querySelectorAll('.board-window .board-edit-cap button').length })`)
          if (!air.paused || air.x) red(`${at}: on the air the board window's editor is not paused: ${JSON.stringify(air)}`)
          // Keyed, with the keyboard on a panel of the paused editor and then on the page: one halt a press.
          await p.evaluate(`document.querySelector('.board-window .board-edit-cap')?.focus(); 1`)
          const keyedOnPanel = await escAsks()
          await p.evaluate(`document.activeElement?.blur(); 1`)
          const keyedOnPage = await escAsks()
          if (keyedOnPanel !== ONE_HALT || keyedOnPage !== ONE_HALT) red(`${at}: keyed, Esc in the board's window asked for ${keyedOnPanel} on a panel and ${keyedOnPage} on the page, not one halt each`)
          else escRows++
          await p.evaluate('globalThis.__push({ transmitting: false, txEnabled: false })')
          windowRows++
          if (process.env.FREEBOARD_SHOTS) { const shot = await p.call('Page.captureScreenshot', { format: 'png' }); await writeFile(join(process.env.FREEBOARD_SHOTS, `boardwindow-${size.w}x${size.h}.png`), Buffer.from(shot.data, 'base64')) }
        }
      }
    }
    // (h) WHAT THE PANELS DRAW IN THE WINDOW: a board of the display panels and the clock is shown on Conditions, where
    // each is measured (elements and canvases inside its frame), then in its own window, where each must draw as much:
    // a window that stages nothing for its panels draws every one as an empty box.
    {
      await p.call('Page.navigate', { url: `${origin}/#connect` })
      let up = false
      for (let i = 0; i < 160 && !up; i++) { await sleep(250); up = await p.evaluate(`!!document.querySelector('.conditions-screen .board-frame .board-widget')`).catch(() => false) }
      await p.evaluate(`import('/src/features/widgets/boardHost.ts').then((m) => { m.changeBoardLibrary((l) => ({ ...l, homes: { ...l.homes, free: { ...(l.homes.free ?? { boards: [] }), boards: [...(l.homes.free?.boards ?? []).filter((b) => b.id !== ${JSON.stringify(DISPLAY_BOARD.id)}), ${JSON.stringify(DISPLAY_BOARD)}] } } })); m.showBoard('conditions', ${JSON.stringify(DISPLAY_BOARD.id)}); return 1 })`)
      await sleep(2500)
      const inMain = await p.evaluate(MEASURE_PANELS('.conditions-screen'))
      const name = await p.evaluate(`import('/src/features/boards/boardWindowName.ts').then((m) => m.boardWindowPanel(${JSON.stringify(DISPLAY_BOARD.id)}))`)
      await p.call('Page.navigate', { url: `${origin}/?panel=${name}` })
      let drew = false
      for (let i = 0; i < 120 && !drew; i++) { await sleep(250); drew = await p.evaluate(`!!document.querySelector('.board-window .board-frame .board-widget')`).catch(() => false) }
      if (!drew) red(`${at}: the display board's own window (?panel=${name}) never drew the board`)
      else {
        // A pop-out window has no snapshot until the station sends one (it subscribes, it does not ask): send two, as
        // the station does every poll.
        for (let i = 0; i < 2; i++) { await p.evaluate('globalThis.__push({}, {})'); await sleep(1200) }
        await sleep(1500)
        const inWindow = await p.evaluate(MEASURE_PANELS('.board-window'))
        for (const id of DISPLAY_PANELS) {
          const m = inMain[id], w = inWindow[id]
          if (!m || m.nodes <= 4) { red(`${at}: the comparison is vacuous for "${id}": on Conditions it draws ${JSON.stringify(m ?? null)}`); continue }
          if (!w || w.nodes <= 4 || w.nodes * 2 < m.nodes || w.canvases < m.canvases) red(`${at}: "${id}" draws ${m.nodes} elements and ${m.canvases} canvases on Conditions and ${w ? `${w.nodes} and ${w.canvases}` : 'nothing'} in the board's own window`)
          else drawnRows++
        }
        if (process.env.FREEBOARD_SHOTS) { const shot = await p.call('Page.captureScreenshot', { format: 'png' }); await writeFile(join(process.env.FREEBOARD_SHOTS, `boardwindow-displays-${size.w}x${size.h}.png`), Buffer.from(shot.data, 'base64')) }
      }
    }
    // (j)
    {
      await p.call('Page.navigate', { url: `${origin}/?figures#connect` })
      let up = false
      for (let i = 0; i < 160 && !up; i++) { await sleep(250); up = await p.evaluate(`!!document.querySelector('.conditions-boards .conditions-board')`).catch(() => false) }
      await sleep(1500)
      await p.evaluate(`document.querySelector('.conditions-boards .conditions-board').click(); 1`)
      const m = await p.evaluate(`(async () => {
        const f = await import('/src/features/osnFigures.ts'), feeds = await import('/src/features/connectFeeds.ts'), { t } = await import('/src/i18n/index.ts')
        const asOf = Math.floor(Date.now() / 1000) - 60
        const out = (next) => f.OSN_BANDS.map((band, i) => ({ band, open: true, next: next[i % next.length], usual: 3, days: 4 }))
        const region = (field, next) => ({ field, out: out(next), in: [], best: null, highest: null })
        const bands = { v: 1, asOf, nextAsOf: asOf + 900, field: 'EN', attribution: 'made up', regions: [region('JO', [1]), region('FK', [1, 0.96]), region('PM', [0, 1])] }
        const none = async () => ({ gate: 'on', phase: 'none', reply: null, why: null })
        f.setOsnFiguresSource({ state: async () => ({ gate: 'on', field: 'EN', notices: false, watch: [], watchIsDefault: true }), bands: async () => ({ gate: 'on', phase: 'current', reply: bands, why: null }), dxcc: none, reach: none, notices: async () => [], setWatch: async () => {} })
        // ...and settings that use them, as that station's would be: the stub's own leave the network off.
        f.noteOsnSettings({ osn: { takePart: true, showScores: false, consented: true, figures: true } }, false)
        await feeds.refreshFeed(f.OSN_STATE)
        const title = t('connect.pane.osnBands.title')
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 150))
          const tab = [...document.querySelectorAll('.pane-tab')].find((e) => e.textContent.trim() === title)
          if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click()
          if (document.querySelector('.osn-matrix tbody .osn-cell')) break
        }
        await document.fonts.ready
        await new Promise((r) => setTimeout(r, 300))
        return document.querySelector('.osn-matrix tbody .osn-cell') ? ${FIGURES} : null
      })()`)
      if (!m || m.three < 11) red(`${at}: the case is vacuous: the band figures' matrix is not drawn with three-character figures (${JSON.stringify(m)})`)
      else {
        figureRows++
        console.log(`${at}: band figures: ${m.cells} cells, ${m.three} of three characters, the closest two ("${m.at}") ${m.gap} px apart, text ${m.past} px past its cell`)
        // The Text size as the app applies it (useTextSize), the box's own as its frame does (PaneFrame), and a width.
        const at3 = (text, own, width, css = '') => p.evaluate(`(async () => { const box = document.querySelector('.osn-box'), s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s)
          document.documentElement.setAttribute('data-text-size', '${text}'); box.closest('.pane-body').style.setProperty('--box-text-scale', '${own}'); box.style.width = '${width ? `${width}px` : ''}'
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const m = ${FIGURES}; s.remove(); return m })()`)
        let least = m, leastHeads = m, read = 0
        for (const width of FIGURE_WIDTHS) for (const own of [0.8, 1, 1.6]) {
          let normal = null
          for (const text of ['normal', 'large', 'larger']) {
            const f = await at3(text, own, width)
            read++
            const where = `${at}: Text size ${text}, the box's own ${own * 100} %, ${width ?? 'stock'} px wide (${f.box})`
            for (const fault of figureFaults(f)) red(`${where}: in the band figures' matrix ${fault}`)
            normal ??= f.font
            if (f.font < normal || (own >= 1 && f.font < 12)) red(`${where}: the matrix's text is ${f.font} px, at Normal ${normal}`)
            if (own === 1 && width === 640 && text === 'larger' && f.font <= normal) red(`${where}: the matrix's text does not grow in a box with room (${f.font} px)`)
            if (f.gap < least.gap) least = f
            if (f.heads.gap < leastHeads.heads.gap) leastHeads = f
          }
        }
        console.log(`${at}: band figures at ${read} text and box sizes: the closest two figures ${least.gap} px apart ("${least.at}", box ${least.box}), the closest two heads ${leastHeads.heads.gap} px ("${leastHeads.heads.at}", box ${leastHeads.box})`)
        if (Object.keys(figureControls).length === 0) {
          const control = async (name, what, ...args) => { figureControls[name] = figureFaults(await at3(...args)).some((f) => f.includes(what)); console.log(`CONTROL — ${name}: ${figureControls[name] ? 'caught' : 'NOT caught'}`) }
          await control('the figures set half as large again', 'the figures', 'normal', 1, null, '.osn-matrix .osn-cell { font-size: 1.5em !important }')
          await control('the band heads set half as large again', 'the heads', 'normal', 1, null, '.osn-matrix .osn-band { font-size: 1.5em !important }')
          await control('Larger text without the cap, its figures', 'the figures', 'larger', 1, null, '.osn-matrix { font-size: var(--fs-micro) !important; min-width: 0 !important }')
          await control('Larger text without the cap, its heads', 'the heads', 'larger', 1.6, null, '.osn-matrix { font-size: var(--fs-micro) !important; min-width: 0 !important }')
        }
        await at3('normal', 1, null)
      }
      if (process.env.FREEBOARD_SHOTS) { const shot = await p.call('Page.captureScreenshot', { format: 'png' }); await writeFile(join(process.env.FREEBOARD_SHOTS, `figures-${size.w}x${size.h}.png`), Buffer.from(shot.data, 'base64')) }
    }
    console.log(`${at}: own free board made, edited (${listed.length} panels offered, ${bad.length ? `${bad.length} FORBIDDEN` : 'none forbidden'}), "${row.widget}" added, stock board back`)
  } finally {
    await p.close()
  }
}

await browser.stop?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true })
await rm(STUB_API, { force: true })
void sleep2
console.log(`\n${rows} rows, ${Math.round((Date.now() - t0) / 1000)} s`)
if (never) { console.log(`freeboard: ${never} screens never drew`); process.exit(2) }
if (rows > 0 && contentRows === 0) { reds.push('the case is vacuous: no board with panels on it was checked for transmit controls'); console.log('RED ' + reds.at(-1)) }
if (rows > 0 && drawnRows === 0) { reds.push('the case is vacuous: no panel was measured in a board window against what it draws on Conditions'); console.log('RED ' + reds.at(-1)) }
if (rows > 0 && importRows === 0) { reds.push('the case is vacuous: no board file was imported'); console.log('RED ' + reds.at(-1)) }
if (rows > 0 && escRows === 0) { reds.push('the case is vacuous: Esc was never pressed in a keyed board window'); console.log('RED ' + reds.at(-1)) }
if (rows > 0 && windowRows === 0) { reds.push('the case is vacuous: no board was drawn in a window of its own'); console.log('RED ' + reds.at(-1)) }
if (rows > 0 && figureRows === 0) { reds.push('the case is vacuous: the band figures were never measured'); console.log('RED ' + reds.at(-1)) }
const figureControl = Object.keys(figureControls).length === 4 && Object.values(figureControls).every(Boolean)
if (!figureControl) console.log('CONTROL FAILED: band figures or heads set too large were not caught: the figures check cannot fail')
if (control !== true) console.log('CONTROL FAILED: a sender planted in the palette was not caught: the no-sender check cannot fail')
if (reds.length || control !== true || !figureControl) { console.log(`freeboard: RED — ${reds.length} reds`); process.exit(1) }
console.log('freeboard: PASS — a free board of the operator’s own is made, shown in a bare free frame, edited in Conditions’ own bar, offered no sender and no cockpit’s panel, keeps what is added, Esc still halts, and the band figures stand clear of each other')
process.exit(0)
