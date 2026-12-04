// An empty callsign card on a board, in the real app, in real Chrome: `scripts/browser-probe --desktop cardcell`.
//
// THE REPORTS. #596: on an FT board with the callsign card in a column of its own, the card emptied when the QSO ended
// and its column stayed as a blank gap; in 1.25.1 the card's column went away and Band Activity and Rx Frequency
// widened into it (a low-vision operator running large text needs that width). #598: on a Phone board an empty card
// had no ✕ and could not be dragged in edit mode: it was no height, so its cap had nowhere to stand.
//
// The probe serves the REAL app (index.html, App) with src/api.ts swapped for probe/waterfalls-api.ts, seeds a board
// of the operator's own on FT (Band Activity | the card | Rx Frequency, weights 3:2:3) and on Phone (its factory board
// with the card added), at the comfort floor and full HD, and checks:
//   (a) FT, NO STATION: the card's cell takes no width, and Band Activity, Rx Frequency and the one gap between them
//       fill the canvas's width;
//   (b) FT, A STATION SELECTED: the card is back between the two, at its saved share (2/8 of the canvas less the
//       gaps); cleared, closed again; a feed's scroll position and the keyboard's place do not move across the close
//       and the return; the stored library is byte-identical after the cycle;
//   (c) STOP TX, THE STRIP AND THE DOCK stand where they were, and Stop TX is topmost at its centre, in every state;
//   (d) EDIT MODE, FT AND PHONE, NO STATION: nothing is closed; the empty card's frame is at least a cap line tall and
//       the point at the centre of its ✕ hits the ✕; carried by its cap's line onto another panel it moves there; its
//       ✕ then takes it off the board;
//   (f) FT, THE WATERFALL POPPED OUT (#604), on the factory board and on the seeded own one, at 780×438, the floor and
//       full HD: popped by its own ⧉ with the real mouse, the head closes up (shorter by at least 40 px) and the canvas
//       takes the room (at least 40 px taller); Stop TX is wholly in the window, topmost at its centre, and one real click on it
//       stops once, before and after; the row's re-dock chip, clicked, brings the waterfall back and the head, the
//       strip, Stop TX and the canvas stand where they stood; the stored library is byte-identical after the cycle.
//   (e) FT, OUTSIDE EDIT MODE, NO STATION: the canvas offers no live handle (the edge between the two feeds drawn is,
//       on the board saved, an edge with the hidden card) and no place for a carried panel; where a handle is offered
//       anyway, its drag must not change the stored library. With a station the same pointer finds Band Activity's
//       right handle: the check can see a handle.
// THE CONTROLS, run every time: the closed cell forced back into the layout must be caught by (a), and a head held at
// its height must be caught by (f).
//
// Every screen visited must draw: one that never does is a red, not a skip.
//
// exit: 0 every check held · 1 a red (a board that never drew is one), or a control that could not fail · 2 no board drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FLOOR, css, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__cardcell-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIZES = [FLOOR, FHD]

const realSrc = await readFile(REAL_API, 'utf8')
const stub = (await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')) + `
export async function resolveEntity(): Promise<any> { return 'United States' }
export async function qrzLookup(): Promise<any> { return null }
// Stop TX counts its presses and never answers (an answer is the snapshot the app then draws).
export function haltTx(): Promise<any> { (globalThis as any).__halts = ((globalThis as any).__halts ?? 0) + 1; return new Promise(() => {}) }
export async function getVoiceMessages(): Promise<any> { return [] }
`
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
// Stops and sends never answer (a screen would read a state out of a made-up answer); everything else answers {}.
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => (/stop|abort|halt|cancel|send|transmit/i.test(n)
    ? `export function ${n}(..._a: unknown[]): Promise<any> { return new Promise(() => {}) }`
    : `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`)).join('\n')
const swap = {
  name: 'cardcell-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

// THE BOARDS, built in the page from the app's own modules (the same instances the app then reads), and stored.
const SEED = `(async () => {
  const ft = await import('/src/features/widgets/ft/ftBoards.tsx')
  const fb = await import('/src/features/widgets/factoryBoards.ts')
  const be = await import('/src/features/boards/boardEdit.ts')
  const reg = await import('/src/features/widgets/registry.ts')
  const it = (k) => ({ key: k, widget: k })
  const lay = { cols: 3, colWeights: [3, 2, 3], cells: [{ x: 0, y: 0, w: 1, h: 1, items: [it('bandActivity')] }, { x: 1, y: 0, w: 1, h: 1, items: [it('recall')] }, { x: 2, y: 0, w: 1, h: 1, items: [it('rxfreq')] }] }
  const c = ft.FT_CLASSIC_BOARD
  const ftBoard = { v: 1, id: 'cardmid', name: 'Card middle', frame: 'ft', head: c.head, headFill: c.headFill, layouts: { md: lay, lg: lay, xl: lay } }
  const base = fb.factoryBoards('phone')[0]
  const added = be.addWidget({ ...base, id: 'cardphone', name: 'Card phone' }, 'recall', { catalog: reg.WIDGET_CATALOG, home: 'phone' })
  if (!added.ok) throw new Error('phone board: ' + added.reason)
  localStorage.setItem('nexus.boards.library', JSON.stringify({ v: 2, homes: { ft: { boards: [ftBoard] }, phone: { boards: [added.board] } } }))
  localStorage.setItem('nexus.boards.place', JSON.stringify({ v: 1, places: { ft: 'cardmid', phone: 'cardphone' } }))
  return 1
})()`

const HELPERS = (frame) => `(() => {
  const fr = () => document.querySelector('main.board-frame[data-frame="${frame}"]')
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  const strip = () => fr()?.querySelector(':scope > .cockpit-txstrip, :scope > .cockpit-ftstrip') ?? [...(fr()?.children ?? [])].find((k) => k.querySelector('.op-btn.stop'))
  const dock = () => fr()?.querySelector(':scope > .cockpit-txdock') ?? fr()?.lastElementChild
  const stop = () => strip()?.querySelector('.op-btn.stop') ?? fr()?.querySelector('.op-btn.stop')
  const canvas = () => fr()?.querySelector(':scope > .board-canvas')
  const cell = (k) => canvas()?.querySelector(':scope > .board-cell[data-cell="' + k + '"]')
  const cardCell = () => canvas()?.querySelector(':scope > .board-cell:has(> .board-widget[data-widget="recall"])')
  const card = () => canvas()?.querySelector('.board-widget[data-widget="recall"]')
  window.__cc = {
    ready: () => !!(fr() && stop() && card()),
    editing: () => !!fr()?.querySelector('.board-edit-cap'),
    chrome: () => { fr().scrollTop = 0; const s = stop(); const r = s.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { stop: box(s), strip: box(strip()), dock: box(dock()), top: !!t && (t === s || s.contains(t) || !!t.closest('[data-stop-mirror]')) } },
    widths: () => { const cv = canvas(); const cs = getComputedStyle(cv); const inner = cv.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      return { canvas: inner, gap: parseFloat(cs.columnGap) || 0, ba: box(cell('bandActivity'))?.w ?? null, rx: box(cell('rxfreq'))?.w ?? null, card: box(cardCell())?.w ?? 0, closed: !!cardCell()?.hasAttribute('data-closed'),
        order: [...cv.querySelectorAll(':scope > .board-cell')].filter((c) => c.getBoundingClientRect().width > 0).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((c) => c.dataset.cell) } },
    // A feed's scroller made to scroll (a tall block planted in it), scrolled, and the keyboard put in it.
    plant: () => { const w = cell('rxfreq'); const sc = [...w.querySelectorAll('*')].find((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight > 40); if (!sc) return null
      const d = document.createElement('div'); d.id = 'cc-tall'; d.style.height = '3000px'; sc.appendChild(d); sc.scrollTop = 400; sc.tabIndex = -1; sc.focus({ preventScroll: true }); sc.id = sc.id || 'cc-scroller'; return { top: sc.scrollTop, id: sc.id } },
    scroll: (id) => { const sc = document.getElementById(id); return { top: sc?.scrollTop ?? null, focused: document.activeElement === sc } },
    library: () => localStorage.getItem('nexus.boards.library'),
    // The empty card in edit mode: its frame's height, its ✕'s box and whether its centre hits it, and its cap's line.
    capOf: () => { const w = card(); const x = [...(w?.querySelectorAll('.be-x') ?? [])].find((b) => !b.classList.contains('be-gear')); const tag = w?.querySelector('.be-tag')
      const xb = box(x); const t = xb && xb.w > 0 && xb.h > 0 ? document.elementFromPoint(xb.x + xb.w / 2, xb.y + xb.h / 2) : null
      const nb = box(w?.querySelector('.be-name') ?? tag)
      return { h: box(w)?.h ?? 0, x: xb, hits: !!t && (t === x || x.contains(t)), from: nb && nb.w > 0 ? [nb.x + Math.min(nb.w / 2, 30), nb.y + nb.h / 2] : null, cell: w?.closest('.board-cell')?.dataset.cell ?? null, name: tag?.textContent ?? '' } },
    // The middle of another panel of the canvas, to carry the card to.
    target: () => { const w = [...canvas().querySelectorAll('.board-widget')].find((e) => e.dataset.widget !== 'recall' && !e.closest('[hidden]') && e.getBoundingClientRect().height > 80 && e.getBoundingClientRect().width > 80); if (!w) return null; const q = w.getBoundingClientRect(); return { at: [q.left + q.width / 2, q.top + q.height / 2], key: w.dataset.item } },
    hasCard: () => !!card(),
    // Outside edit mode: whether the canvas takes live gestures, its live handles, and Band Activity's right one.
    live: () => ({ on: !!canvas()?.hasAttribute('data-board-live'), handles: canvas()?.querySelectorAll('.board-edit-handle[data-live]').length ?? 0,
      right: box(canvas()?.querySelector('.board-edit-handle[data-live][data-handle-of="bandActivity"][data-handle="right"]')) }),
    baMid: () => { const b = box(cell('bandActivity')?.querySelector('.board-widget')); return b ? [b.x + b.w / 2, b.y + b.h * 0.6] : null },
    ghosts: () => document.querySelectorAll('.board-edit-ghost').length,
    // Where the card itself stands: its cell's place and the stack it is in.
    // (f): the head's and the canvas's boxes, Stop TX wholly inside the window, the waterfall's ⧉ and the row's chip.
    head: () => box(fr()?.querySelector(':scope > .board-head')),
    canvasBox: () => box(canvas()),
    inWindow: () => { const r = stop()?.getBoundingClientRect(); return !!r && r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight },
    popAt: () => { const b = box([...(fr()?.querySelectorAll('.board-head button.wf-popout') ?? [])].find((e) => e.textContent.trim() === '⧉')); return b && b.w > 0 ? [b.x + b.w / 2, b.y + b.h / 2] : null },
    chipAt: () => { const b = box([...document.querySelectorAll('[data-shell-slot="boardTools"] button')].find((e) => e.title && e.textContent.includes('⧉') && !e.classList.contains('cockpit-popout'))); return b && b.w > 0 ? [b.x + b.w / 2, b.y + b.h / 2] : null },
    stopAt: () => { const b = box(stop()); return b ? [b.x + b.w / 2, b.y + b.h / 2] : null },
    halts: () => globalThis.__halts ?? 0,
    headButtons: () => [...(fr()?.querySelectorAll('.board-head .board-widget') ?? [])].map((w) => w.dataset.widget + '[' + [...w.querySelectorAll('button')].map((e) => (e.className || '-') + ':' + (e.textContent || '').trim().slice(0, 6)).join(' ') + ']').join(' '),
    hasWaterfall: () => !!fr()?.querySelector('.board-head .board-widget[data-widget="waterfall"]'),
    cardAt: () => { const c = card()?.closest('.board-cell'); return c ? c.style.getPropertyValue('--board-cell-col') + '/' + c.style.getPropertyValue('--board-cell-row') + ':' + [...c.querySelectorAll(':scope > .board-widget')].map((w) => w.dataset.item).join('+') : null },
  }
  return 1
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-cardcell-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(size, route, frame, style = null, seed = true) {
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
  await sleep(500)
  await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('tempo-theme','dark'); localStorage.setItem('nexus.locale', 'en'); localStorage.setItem('nexus-ui-scale-mode', '"100"'); localStorage.setItem('nexus.firstRunDismissed','1'); 1`)
  if (seed) await evaluate(SEED)
  await call('Page.navigate', { url: `${origin}/#${route}` })
  let ok = false
  for (let i = 0; i < 160 && !ok; i++) {
    await sleep(250)
    ok = await evaluate(`${HELPERS(frame)} && window.__cc.ready()`).catch(() => false)
  }
  if (ok && style) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(style)}; document.head.appendChild(s); return 1 })()`)
  if (ok) await sleep(1000)
  const mouse = async (type, [x, y], buttons = 0) => call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
  return { ok, evaluate, mouse, close: () => browser.call('Target.closeTarget', { targetId }) }
}
const frames = (p) => p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(1), 60))))')
const select = (p, c) => p.evaluate(`import('/src/features/widgets/selectionBus.ts').then((m) => (m.selectStation(${JSON.stringify(c)}), 1))`)
const arrange = (p, place) => p.evaluate(`import('/src/features/boards/boardEditMode.ts').then((m) => (m.requestArrange(${JSON.stringify(place)}), 1))`)
const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol
const sameBox = (a, b) => a && b && near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h)
const r1 = (n) => Math.round(n * 10) / 10

const t0 = Date.now()
const reds = []
const red = (s) => { reds.push(s); console.log('RED ' + s) }
let drew = 0

/** (a): the closed card takes no width and the two feeds and one gap fill the canvas. Returns whether it held. */
function closedHolds(w) {
  return w.card <= 0.5 && w.ba != null && w.rx != null && near(w.ba + w.rx + w.gap, w.canvas, 2)
}

async function ftChecks(size) {
  const p = await openPage(size, 'operate', 'ft')
  try {
    if (!p.ok) return red(`${size.name} (${css(size)}) FT: the board never drew`)
    drew++
    const tag = `${size.name} (${css(size)}) FT`
    const lib0 = await p.evaluate('window.__cc.library()')
    const chrome0 = await p.evaluate('window.__cc.chrome()')
    const closed = await p.evaluate('window.__cc.widths()')
    console.log(`${tag}: no station — card ${r1(closed.card)} px${closed.closed ? ' (closed)' : ''}, Band Activity ${r1(closed.ba)} + Rx Frequency ${r1(closed.rx)} + gap ${closed.gap} of ${r1(closed.canvas)}`)
    if (!closedHolds(closed)) red(`${tag}: with no station the card's cell is ${r1(closed.card)} px wide and the feeds fill ${r1((closed.ba ?? 0) + (closed.rx ?? 0) + closed.gap)} of ${r1(closed.canvas)} px`)
    const planted = await p.evaluate('window.__cc.plant()')
    if (!planted) red(`${tag}: no scroller in Rx Frequency to hold the scroll check on`)
    await select(p, 'K1ABC')
    await sleep(400)
    await frames(p)
    const open = await p.evaluate('window.__cc.widths()')
    const share = (open.canvas - 2 * open.gap) * (2 / 8)
    console.log(`${tag}: K1ABC selected — order ${open.order.join(' | ')}, card ${r1(open.card)} px (its share ${r1(share)})`)
    if (open.closed || open.order.join(',') !== 'bandActivity,recall,rxfreq') red(`${tag}: with a station the card is not back between the feeds (${open.order.join(' | ')})`)
    if (!near(open.card, share, 2)) red(`${tag}: the card came back ${r1(open.card)} px wide, not its saved share ${r1(share)}`)
    const chrome1 = await p.evaluate('window.__cc.chrome()')
    if (planted) {
      const s = await p.evaluate(`window.__cc.scroll(${JSON.stringify(planted.id)})`)
      if (s.top !== planted.top || !s.focused) red(`${tag}: the card's return moved Rx Frequency's scroll (${planted.top} → ${s.top}) or took the keyboard (${s.focused ? 'kept' : 'lost'})`)
    }
    await select(p, null)
    await sleep(300)
    await frames(p)
    const again = await p.evaluate('window.__cc.widths()')
    if (!closedHolds(again)) red(`${tag}: cleared, the card's cell is ${r1(again.card)} px wide and does not give its room back`)
    if (planted) {
      const s = await p.evaluate(`window.__cc.scroll(${JSON.stringify(planted.id)})`)
      if (s.top !== planted.top || !s.focused) red(`${tag}: the card's close moved Rx Frequency's scroll (${planted.top} → ${s.top}) or took the keyboard (${s.focused ? 'kept' : 'lost'})`)
    }
    const chrome2 = await p.evaluate('window.__cc.chrome()')
    for (const [when, c] of [['with a station', chrome1], ['cleared', chrome2]]) {
      for (const k of ['stop', 'strip', 'dock']) if (!sameBox(chrome0[k], c[k])) red(`${tag}: ${k} moved ${when}`)
      if (!c.top) red(`${tag}: Stop TX is not topmost ${when}`)
    }
    if (!chrome0.top) red(`${tag}: Stop TX is not topmost with no station`)
    if ((await p.evaluate('window.__cc.library()')) !== lib0) red(`${tag}: the stored library changed through a close and a return`)
    await liveChecks(p, tag, lib0)
    await editChecks(p, tag, 'ft', chrome0)
  } finally {
    await p.close()
  }
}

/** (e), on a page with no station: no live gesture on a closed-up canvas; with a station, a live handle is offered. */
async function liveChecks(p, tag, lib0) {
  const hover = async () => {
    const at = await p.evaluate('window.__cc.baMid()')
    if (!at) return null
    // From outside the canvas, so the pointer ENTERS the panel (a panel is made hot as the pointer comes over it).
    await p.mouse('mouseMoved', [2, 2])
    await sleep(60)
    await p.mouse('mouseMoved', at)
    await sleep(250)
    await frames(p)
    return p.evaluate('window.__cc.live()')
  }
  const closed = await hover()
  if (!closed) return red(`${tag} live: Band Activity is not drawn`)
  console.log(`${tag} live, no station: canvas ${closed.on ? 'takes' : 'takes no'} live gestures, ${closed.handles} handle(s)`)
  if (closed.on) red(`${tag} live: with the card closed up the canvas still takes live gestures (a carried panel has a place)`)
  if (closed.handles > 0) red(`${tag} live: with the card closed up ${closed.handles} live handle(s) are offered on Band Activity`)
  if (closed.right) {
    // The reporter's drag: Band Activity's right edge, a few units to the right, with the real mouse.
    const from = [closed.right.x + closed.right.w / 2, closed.right.y + closed.right.h / 2]
    await p.mouse('mouseMoved', from)
    await p.mouse('mousePressed', from, 1)
    for (let i = 1; i <= 8; i++) { await p.mouse('mouseMoved', [from[0] + i * 15, from[1]], 1); await sleep(30) }
    await p.mouse('mouseReleased', [from[0] + 120, from[1]], 0)
    await sleep(500)
    if ((await p.evaluate('window.__cc.library()')) !== lib0) red(`${tag} live: a drag of Band Activity's right edge with the card closed up changed the stored board`)
  }
  // The control: a station draws the card, and the same pointer finds the handle.
  await select(p, 'K1ABC')
  await sleep(400)
  const open = await hover()
  console.log(`${tag} live, K1ABC selected: canvas ${open?.on ? 'takes' : 'takes no'} live gestures, Band Activity's right handle ${open?.right ? 'offered' : 'NOT offered'}`)
  if (!open?.on || !open.right) red(`${tag} live: with the card drawn no live handle was found on Band Activity — check (e) cannot fail`)
  await p.mouse('mouseMoved', [2, 2])
  await select(p, null)
  await sleep(300)
  await frames(p)
}

/** (d), on a page with no station: edit mode keeps the card, gives it a cap with a ✕ that hits, carries it, removes it. */
async function editChecks(p, tag, place, chrome0) {
  await arrange(p, place)
  for (let i = 0; i < 30 && !(await p.evaluate('window.__cc.editing()')); i++) await sleep(100)
  if (!(await p.evaluate('window.__cc.editing()'))) return red(`${tag}: edit mode did not begin`)
  await sleep(400)
  const w = await p.evaluate('window.__cc.widths()')
  const cap = await p.evaluate('window.__cc.capOf()')
  console.log(`${tag} edit: card ${r1(cap.h)} px tall, ✕ ${cap.x ? `${r1(cap.x.w)}×${r1(cap.x.h)}` : 'none'}, centre ${cap.hits ? 'hits it' : 'MISSES'}; cap "${cap.name.trim().slice(0, 40)}"`)
  if (w.closed) red(`${tag} edit: the empty card is closed in edit mode`)
  if (!(cap.h >= 28)) red(`${tag} edit: the empty card's frame is ${r1(cap.h)} px tall, too short for its cap`)
  if (!cap.hits) red(`${tag} edit: the empty card's ✕ cannot be hit (elementFromPoint at its centre is not the ✕)`)
  const chrome = await p.evaluate('window.__cc.chrome()')
  for (const k of ['stop', 'strip', 'dock']) if (!sameBox(chrome0[k], chrome[k])) red(`${tag} edit: ${k} moved`)
  if (!chrome.top) red(`${tag} edit: Stop TX is not topmost`)
  // Carried by its cap's line onto another panel, with the real mouse.
  const target = await p.evaluate('window.__cc.target()')
  if (cap.from && target) {
    const before = await p.evaluate('window.__cc.cardAt()')
    await p.mouse('mouseMoved', cap.from, 0)
    await p.mouse('mousePressed', cap.from, 1)
    const [x0, y0] = cap.from, [x1, y1] = target.at
    for (let i = 1; i <= 12; i++) { await p.mouse('mouseMoved', [x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * i) / 12], 1); await sleep(40) }
    await p.mouse('mouseMoved', [x1 + 2, y1 + 1], 1)
    await sleep(80)
    const ghosts = await p.evaluate('window.__cc.ghosts()')
    await p.mouse('mouseReleased', target.at, 0)
    await sleep(500)
    const after = await p.evaluate('window.__cc.cardAt()')
    console.log(`${tag} edit: carried onto ${target.key} (${ghosts} ghost): the card ${before} → ${after}`)
    if (ghosts !== 1) red(`${tag} edit: the empty card, pressed on its cap's line and carried, drew ${ghosts} ghosts (it was not picked up)`)
    // Its PLACE (another panel moved into its stack is not the card carried).
    const place = (at) => at?.split(':')[0]
    if (place(before) === place(after)) red(`${tag} edit: the empty card carried onto ${target.key} did not move (${before} → ${after})`)
  } else red(`${tag} edit: no cap line or no panel to carry the card to`)
  // Its ✕ takes it off the board.
  const now = await p.evaluate('window.__cc.capOf()')
  if (now.x && now.hits) {
    const at = [now.x.x + now.x.w / 2, now.x.y + now.x.h / 2]
    await p.mouse('mouseMoved', at)
    await p.mouse('mousePressed', at, 1)
    await p.mouse('mouseReleased', at, 0)
    await sleep(500)
    if (await p.evaluate('window.__cc.hasCard()')) red(`${tag} edit: the empty card's ✕ did not take it off the board`)
  } else red(`${tag} edit: after the carry the card's ✕ cannot be hit`)
}

/** (f): the waterfall popped out and re-docked with the real mouse. Returns the head's height popped, or null. */
async function popChecks(size, own, style = null) {
  const p = await openPage(size, 'operate', 'ft', style, own)
  const tag = `${size.name} (${css(size)}) FT ${own ? 'own board' : 'factory board'} popped`
  try {
    if (!p.ok) { red(`${tag}: the board never drew`); return null }
    drew++
    const lib0 = await p.evaluate('window.__cc.library()')
    const c0 = await p.evaluate('window.__cc.chrome()')
    const h0 = await p.evaluate('window.__cc.head()')
    const v0 = await p.evaluate('window.__cc.canvasBox()')
    const stopOnce = async (when) => {
      if (!(await p.evaluate('window.__cc.inWindow()'))) red(`${tag}: Stop TX is not wholly in the window ${when}`)
      const c = await p.evaluate('window.__cc.chrome()')
      if (!c.top) red(`${tag}: Stop TX is not topmost ${when}`)
      const at = await p.evaluate('window.__cc.stopAt()')
      const n0 = await p.evaluate('window.__cc.halts()')
      await p.mouse('mouseMoved', at)
      await p.mouse('mousePressed', at, 1)
      await p.mouse('mouseReleased', at, 0)
      await sleep(250)
      const n = (await p.evaluate('window.__cc.halts()')) - n0
      if (n !== 1) red(`${tag}: one click on Stop TX ${when} stopped ${n} times`)
      return c
    }
    await stopOnce('docked')
    const pop = await p.evaluate('window.__cc.popAt()')
    if (!pop) { red(`${tag}: the waterfall's ⧉ is not drawn (the head: ${await p.evaluate('window.__cc.headButtons()')})`); return null }
    await p.mouse('mouseMoved', pop)
    await p.mouse('mousePressed', pop, 1)
    await p.mouse('mouseReleased', pop, 0)
    await sleep(400)
    await frames(p)
    const h1 = await p.evaluate('window.__cc.head()')
    const v1 = await p.evaluate('window.__cc.canvasBox()')
    const freed = (h0?.h ?? 0) - (h1?.h ?? 0)
    console.log(`${tag}: head ${r1(h0?.h ?? 0)} → ${r1(h1?.h ?? 0)} px, canvas ${r1(v0?.h ?? 0)} → ${r1(v1?.h ?? 0)} px`)
    if (await p.evaluate('window.__cc.hasWaterfall()')) red(`${tag}: the waterfall still stands in the head`)
    if (!(freed >= 40)) red(`${tag}: popping the waterfall out freed ${r1(freed)} px of the head`)
    // The canvas takes the room (not to the pixel: the head's divider box goes with its picture row, and under the
    // floor the frame was scrolling).
    else if (!(v1.h - v0.h >= 40)) red(`${tag}: the head gave ${r1(freed)} px and the canvas took ${r1(v1.h - v0.h)} px`)
    await stopOnce('popped out')
    const chip = await p.evaluate('window.__cc.chipAt()')
    if (!chip) { red(`${tag}: no re-dock chip in the row`); return h1?.h ?? null }
    await p.mouse('mouseMoved', chip)
    await p.mouse('mousePressed', chip, 1)
    await p.mouse('mouseReleased', chip, 0)
    await sleep(400)
    await frames(p)
    const c2 = await stopOnce('re-docked')
    const h2 = await p.evaluate('window.__cc.head()')
    const v2 = await p.evaluate('window.__cc.canvasBox()')
    if (!sameBox(h0, h2)) red(`${tag}: re-docked, the head is ${r1(h2?.h ?? 0)} px, not ${r1(h0?.h ?? 0)}`)
    if (!sameBox(v0, v2)) red(`${tag}: re-docked, the canvas is ${r1(v2?.h ?? 0)} px, not ${r1(v0?.h ?? 0)}`)
    for (const k of ['stop', 'strip', 'dock']) if (!sameBox(c0[k], c2[k])) red(`${tag}: re-docked, ${k} is not where it stood`)
    if ((await p.evaluate('window.__cc.library()')) !== lib0) red(`${tag}: the stored library changed through a pop-out and a re-dock`)
    return h1?.h ?? null
  } finally {
    await p.close()
  }
}

async function phoneChecks(size) {
  const p = await openPage(size, 'phone', 'phone')
  try {
    if (!p.ok) return red(`${size.name} (${css(size)}) Phone: the board never drew`)
    drew++
    const tag = `${size.name} (${css(size)}) Phone`
    const chrome0 = await p.evaluate('window.__cc.chrome()')
    const w = await p.evaluate('window.__cc.widths()')
    console.log(`${tag}: no call — card ${r1(w.card)} px${w.closed ? ' (closed)' : ''}`)
    if (!chrome0.top) red(`${tag}: Stop TX is not topmost`)
    await editChecks(p, tag, 'phone', chrome0)
  } finally {
    await p.close()
  }
}

for (const size of SIZES) {
  await ftChecks(size)
  await phoneChecks(size)
}
for (const size of [BELOW_FLOOR, ...SIZES]) {
  await popChecks(size, false)
  await popChecks(size, true)
}

// THE CONTROL: the closed cell forced back into the layout must be caught by (a).
let caught = false
{
  const p = await openPage(FHD, 'operate', 'ft', '.board-cell[data-closed]{display:flex!important}')
  try {
    if (p.ok) {
      const w = await p.evaluate('window.__cc.widths()')
      caught = !closedHolds(w)
      console.log(`CONTROL — the closed cell forced into the layout: ${caught ? `caught (card ${r1(w.card)} px)` : 'NOT caught'}`)
    } else console.log('CONTROL — the board never drew')
  } finally {
    await p.close()
  }
}

// (f)'s control: a head held at its height must be caught (its reds are the control's, so they are set aside).
{
  const before = reds.length
  const drewBefore = drew
  await popChecks(FHD, false, 'main.board-frame > .board-head{min-height:260px!important}')
  const caught2 = drew > drewBefore && reds.length > before
  reds.splice(before)
  console.log(`CONTROL — a head held at its height through a pop-out: ${caught2 ? 'caught' : 'NOT caught'}`)
  if (!caught2) red('CONTROL: a head held at its height was not caught — check (f) cannot fail')
}

await browser.close?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true }).catch(() => {})
if (!drew) { console.log('cardcell: ERROR no board drew'); process.exit(2) }
if (!caught) red('CONTROL: the closed cell forced into the layout was not caught — check (a) cannot fail')
console.log(reds.length ? `cardcell: FAIL — ${reds.length} red` : `cardcell: PASS — ${drew} screens, the control caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
process.exit(reds.length ? 1 : 0)
