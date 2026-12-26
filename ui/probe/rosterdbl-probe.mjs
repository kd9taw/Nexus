// The Call Roster's double-click in the real app, in real Chrome: `scripts/browser-probe --desktop rosterdbl`.
//
// THE REPORT (operator, 1.25.0, with a video): a double-click on a Call Roster row worked a DIFFERENT station, the
// row above or below. The tooltip said "Double-click to work KM7CAB"; a moment later the roster stood one row lower
// and the QSO was with KB2DJJ, the row above. MEASURED: the roster's filter bar wraps, and its Spot button names the
// selected station ("Spot" with nothing selected, "Spot KM7CAB" after a click). The first click of the double-click
// selected the row, the longer label pushed the bar onto another line, the grid below it moved down a row, and the
// second click landed on the row that had moved under the pointer, whose double-click worked that station.
//
// The probe serves the REAL app (index.html, main.tsx, App) with the app's own Vite config and src/api.ts swapped for
// probe/waterfalls-api.ts with a heard roster pushed in, in the Roster layout, and checks these:
//   THE BAR (the layout): the grid's top, measured from the roster's own top, is the same with nothing selected and
//     with the longest call selected (3D2/KD9TAW/P), at the app's fit and at its 175 % on 1366×768 and 1920×1080, at
//     the roster's own width there AND with the roster held at every width from 240 to 900 px in 10 px steps (the
//     pane can be any width its seam gives it; a bar that re-wraps at ONE width is the bug).
//   THE GESTURE (the action): a real double-click whose two clicks land on different rows, because the grid is moved
//     down one row between them (a box planted above it), works the station the FIRST click landed on.
//   THE SCORE CHIPS: with an Open Spotting Network score beside every call, each row keeps its height, each chip is
//     drawn inside its row, the credit line stands under the grid, and a double-click ON a chip works its row (its
//     control: a chip planted to swallow its clicks must work nothing).
//   THE HEARD-ME MARKS (#714): with a mark on every station, each already carrying B4 and L, every Call Roster and Band
//     Activity row keeps the height and the column positions it has without; the mark is whole and in its row; the
//     roster's ↗ is as whole as it was and its SNR stands where it stood, clear of the mark; a double-click ON a mark works its row. Its controls: a mark planted tall and
//     one planted to swallow its clicks must each be caught. ROSTERDBL_SHOTS names a folder for its pictures.
//   THE CREDIT, at the length the server sends: in both FT layouts at 1366×768 (Normal and the largest text) and
//     1920×1080, one credit is drawn (the roster's; Band Activity's with no roster), whole, inside its box and under
//     nothing; no control of the screen moves, changes size or is covered when it comes, Stop TX above all; and the
//     other panes' lists keep their height. With the roster on a tab not shown (Normal text), then closed, then Band Activity closed
//     too, the next pane draws it. And in a cockpit's narrow Needed pane (JS8) it is whole. Its controls: the credit
//     held to one line, and a copy let back into every pane, must each be caught.
//   AFTER THE LINK: a click on a row's ↗ (it opens the station's card, and a gesture begun on it is begun on no row),
//     the card closed, and 600 ms later a real double-click on another row works that row, once.
// THE CONTROL, run every time: the Spot button let back to its label's own width must be caught by the bar check at
// some width, or the check cannot fail and the probe says so instead of passing.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the roster never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { ALL_FEATURES } from './realapp.mjs'
import { FHD, LAPTOP, css } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__rosterdbl-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const LONG = '3D2/KD9TAW/P'
const SIZES = [LAPTOP, FHD]
const SCALES = ['auto', '175']
const WIDTHS = Array.from({ length: 67 }, (_, i) => 240 + i * 10)

// THE API SWAP — the waterfalls probe's stub, with the snapshot's subscription made real (`__push`) and every
// station worked recorded (`__worked`).
const realSrc = await readFile(REAL_API, 'utf8')
let stub = (await readFile(STUB_SRC, 'utf8'))
  .replace('export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
    `const __subs: any[] = []
;(globalThis as any).__push = (top: any) => { const { radio, ...rest } = top || {}; Object.assign(snapshot, rest); Object.assign(snapshot.radio, radio || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`)
// Who heard me (Getting Out's answer), as a page was opened with it.
  .replace("{ return { count: 0, maxKm: 0, reports: [] } }", "{ return { count: 0, maxKm: 0, reports: [], marks: JSON.parse(localStorage.getItem('probe.heard') ?? '[]') } }")
if (!stub.includes('probe.heard')) throw new Error('rosterdbl: the stub seam probe.heard did not apply; probe/waterfalls-api.ts changed shape')
if (!stub.includes('__push')) throw new Error('rosterdbl: the stub seam __push did not apply; probe/waterfalls-api.ts changed shape')
stub += `
const __worked: string[] = []
;(globalThis as any).__worked = () => __worked
export async function callStation(call: string): Promise<any> { __worked.push(call); return { ...snapshot, radio: { ...snapshot.radio } } }
// A row's click selects it through the engine, which answers with the snapshot naming it, as the station does.
export async function selectPeer(peer: string | null): Promise<any> { snapshot.activePeer = peer; return { ...snapshot, radio: { ...snapshot.radio } } }
export async function getDeclination(): Promise<any> { return 0 }
// The recall card the selection opens asks these; answered as a station with no callbook does.
export async function resolveEntity(): Promise<any> { return 'United States' }
export async function qrzLookup(): Promise<any> { return null }
// Esc is the stop key too (useEscStop): the halt answers with the snapshot, as the station does.
export async function haltTx(): Promise<any> { return { ...snapshot, radio: { ...snapshot.radio } } }
`
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`).join('\n')
const swap = {
  name: 'rosterdbl-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

// The heard roster: fourteen stations, all this slot, strongest first so the order is fixed, the long call among them.
const CALLS = ['W1AW', 'TN8GD', 'KC4WQ', 'NM3B', 'K0PT', 'KB2DJJ', 'KM7CAB', LONG, 'NL7FJ', 'N0AK', 'KD2WDR', 'AE0LB', 'KM4SXE', 'N5RJR']
const STATIONS = CALLS.map((call, i) => ({ call, grid: 'EM28', snr: 10 - i * 2, lastHeardSlot: 100, heardCount: 1, presence: 'heard', worked: false,
  freqHz: 600 + i * 100, calling: null, country: 'United States' }))

// The credit as the server sends it today: long enough to need two to four lines in most panes.
const CREDIT = 'Data from the Open Spotting Network (openspotting.org). Data from PSK Reporter by Philip Gladstone. Live spots from mqtt.pskreporter.info by Tom Fanning M0LTE.'
const PUBLISH = `import('/src/features/osnScores.ts').then((m) => { m.publishOsnScores({ scores: ${JSON.stringify(CALLS.map((call, i) => ({ call, band: '20m', mode: 'FT8', p: (i + 1) / 20, leftS: 600 })))}, attribution: ${JSON.stringify(CREDIT)} }); return 1 })`
// Every other one on the RX offset, so Rx Frequency holds rows too.
const DECODES = CALLS.map((from, i) => ({ from, snr: 10 - i, dtSec: 0.1, freqHz: i % 2 ? 1500 : 300 + i * 60, message: `CQ ${from} EM28`, isCq: true, directedToMe: false, worked: false, country: 'United States', tier: 'FT8', rv: 0 }))

// FT stands in its board frame since the redesign (main.board-frame[data-frame=ft]); the roster is a widget there.
const ROSTER = `[...document.querySelectorAll('main.board-frame[data-frame=ft] .operate-roster')].find((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().width > 0)`
/** The grid's top from the roster's own top and in the window, the bar's lines, Spot's label and the roster's width. */
const MEASURE = `(() => {
  const r = ${ROSTER}
  if (!r) return null
  const g = r.querySelector('.or-grid'), bar = r.querySelector('.or-filters'), spot = r.querySelector('.or-spot')
  const rr = r.getBoundingClientRect(), gr = g.getBoundingClientRect()
  // The bar's lines: its items' vertical centres, a new line wherever one sits below the last by more than 8 px.
  const mids = [...bar.children].filter((k) => k.getBoundingClientRect().width > 0).map((k) => { const q = k.getBoundingClientRect(); return q.top + q.height / 2 }).sort((a, b) => a - b)
  const lines = mids.reduce((n, m, i) => n + (i > 0 && m - mids[i - 1] > 8 ? 1 : 0), mids.length ? 1 : 0)
  return { rel: Math.round((gr.top - rr.top) * 10) / 10, abs: Math.round(gr.top * 10) / 10, lines, w: Math.round(rr.width),
    spot: spot ? spot.textContent : null, vp: document.documentElement.getAttribute('data-viewport'),
    zoom: getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom').trim() || '1' }
})()`
const holdWidth = (w) => `(() => { const r = ${ROSTER}; if (!r) return 0; if (${w} == null) { r.style.removeProperty('flex'); r.style.removeProperty('width') } else { r.style.flex = 'none'; r.style.width = ${w} + 'px' } return 1 })()`
const rowCentre = (call) => `(() => { const r = ${ROSTER}; const row = [...r.querySelectorAll('.or-row[role=row]')].find((x) => x.querySelector('.or-call')?.textContent.includes(${JSON.stringify(call)}))
  if (!row) return null; row.scrollIntoView({ block: 'nearest' }); const q = row.getBoundingClientRect(); return { x: q.left + Math.min(40, q.width / 4), y: q.top + q.height / 2, h: q.height } })()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-rosterdbl-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(s, scale, { layout = 'roster', text = 'normal', route = 'operate', ready = ROSTER, heard = null } = {}) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.scale, mobile: false })
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  const ls = { 'nexus.workspace': 'dx', 'tempo-theme': 'dark', 'nexus.locale': 'en', 'nexus.operateLayout': layout, 'nexus-text-size': text, ...(scale !== 'auto' ? { 'nexus-ui-scale-mode': scale } : {}),
    ...(heard ? { 'probe.heard': JSON.stringify(heard) } : {}),
    ...(route === 'operate' ? {} : { 'nexus.features.v1': ALL_FEATURES }) }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await call('Page.navigate', { url: `${origin}/#${route}` })
  /** One press and release; `n` is the click count the browser reports (2 = the second click of a double-click). */
  const press = async (at, n) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: n })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: n })
  }
  for (let i = 0; i < 120; i++) { await sleep(250); if (await evaluate(`!!(${ready})`).catch(() => false)) break }
  await evaluate(`globalThis.__push({ stations: ${JSON.stringify(STATIONS)}, radio: { slot: 100 } })`)
  await sleep(400)
  const key = async (k) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: k === 'Escape' ? 27 : 0 })
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: k === 'Escape' ? 27 : 0 })
  }
  const shot = async (file) => writeFile(file, Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  return { evaluate, press, key, shot, close: () => browser.call('Target.closeTarget', { targetId }) }
}
const frames = (p) => p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(1), 30))))')
/** Every width, measured; `null` is the roster's own width. */
async function sweep(p) {
  const out = new Map()
  for (const w of [null, ...WIDTHS]) {
    await p.evaluate(holdWidth(w))
    await frames(p)
    out.set(w, await p.evaluate(MEASURE))
  }
  await p.evaluate(holdWidth(null))
  await frames(p)
  return out
}

const t0 = Date.now()
const reds = []
const red = (s) => { reds.push(s); console.log('RED ' + s) }
let drew = 0

/** The bar check at one size and scale: every width, nothing selected against the long call selected. `style` plants
 *  a rule first (the control). Returns the widths where the grid moved. */
async function barCheck(s, scale, style) {
  const p = await openPage(s, scale)
  try {
    if (style) await p.evaluate(`(() => { const e = document.createElement('style'); e.textContent = ${JSON.stringify(style)}; document.head.appendChild(e); return 1 })()`)
    const first = await p.evaluate(MEASURE)
    if (!first) return null
    if (first.spot !== 'Spot') red(`${s.name} ${scale}: the Spot button reads "${first.spot}" with nothing selected`)
    const none = await sweep(p)
    const at = await p.evaluate(rowCentre(LONG))
    if (!at) { red(`${s.name} ${scale}: no ${LONG} row to select`); return [] }
    // In the window too, at the roster's own width: measured right before and right after the click (finding the
    // row may have scrolled the cockpit to it, so the sweep's own-width reading is not the before).
    await frames(p)
    const a0 = await p.evaluate(MEASURE)
    await p.press(at, 1)
    await sleep(150)
    await frames(p)
    const b0 = await p.evaluate(MEASURE)
    const sel = await sweep(p)
    const moved = []
    if (Math.abs(a0.abs - b0.abs) > 0.5) moved.push({ w: `at its own ${a0.w} px, in the window`, a: a0, b: b0 })
    for (const [w, a] of none) {
      const b = sel.get(w)
      if (!a || !b) continue
      if (b.spot !== `Spot ${LONG}`) red(`${s.name} ${scale}: Spot reads "${b.spot}" with ${LONG} selected`)
      if (Math.abs(a.rel - b.rel) > 0.5) moved.push({ w: w == null ? `at its own ${a.w} px` : `held at ${w} px`, a, b })
    }
    const own = none.get(null)
    if (!style) console.log(`${s.name} ${scale} (${css(s)}) [${own.vp} ×${own.zoom}]: roster ${own.w} px, bar ${own.lines} line(s); grid moved at ${moved.length}/${none.size} widths`)
    return moved
  } finally {
    await p.close()
  }
}

for (const s of SIZES) for (const scale of SCALES) {
  const moved = await barCheck(s, scale)
  if (moved == null) { console.log(`${s.name} ${scale}: no roster drawn`); continue }
  drew++
  for (const m of moved.slice(0, 6)) red(`${s.name} ${scale}, the roster ${m.w}: selecting ${LONG} moves the grid ${Math.round((m.b.rel - m.a.rel) * 10) / 10} px (in the window ${Math.round((m.b.abs - m.a.abs) * 10) / 10}) (bar ${m.a.lines} → ${m.b.lines} lines; window top ${m.a.abs} → ${m.b.abs})`)
  if (moved.length > 6) red(`${s.name} ${scale}: … and at ${moved.length - 6} more widths`)
}

// THE GESTURE: a double-click whose second click lands one row lower, because the grid moved between the clicks.
{
  const p = await openPage(FHD, 'auto')
  try {
    const target = 'KM7CAB'
    const at = await p.evaluate(rowCentre(target))
    if (!at) red(`gesture: no ${target} row`)
    else {
      await p.press(at, 1)
      await sleep(60)
      // The shift the re-wrapping bar made: one row's height pushed in above the grid.
      await p.evaluate(`(() => { const r = ${ROSTER}; const d = document.createElement('div'); d.id = 'shift'; d.style.cssText = 'flex:none;height:${at.h}px'; r.insertBefore(d, r.querySelector('.or-grid')); return 1 })()`)
      await frames(p)
      const under = await p.evaluate(`(() => { const e = document.elementFromPoint(${at.x}, ${at.y}); return e?.closest('.or-row')?.querySelector('.or-call')?.textContent.replace('↗', '').trim() ?? null })()`)
      await p.press(at, 2)
      await sleep(200)
      const worked = await p.evaluate('globalThis.__worked()')
      console.log(`gesture: first click on ${target}, the second on ${under}; worked ${JSON.stringify(worked)}`)
      if (under === target || under == null) red(`gesture: the planted shift did not move another row under the pointer (${under}) — the check cannot fail`)
      if (worked.length !== 1 || worked[0] !== target) red(`gesture: a double-click begun on ${target} worked ${JSON.stringify(worked)}`)
    }
  } finally {
    await p.close()
  }
}

// AFTER THE LINK: a later, separate double-click on a row works it, though the last press was on a row's ↗.
{
  const p = await openPage(FHD, 'auto')
  try {
    const link = await p.evaluate(`(() => { const r = ${ROSTER}; const row = [...r.querySelectorAll('.or-row[role=row]')].find((x) => x.querySelector('.or-call')?.textContent.includes('KB2DJJ'))
      const a = row?.querySelector('.qrz-link'); if (!a) return null; const q = a.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`)
    const at = await p.evaluate(rowCentre('KM7CAB'))
    if (!link || !at) red(`after the link: no ↗ on KB2DJJ or no KM7CAB row`)
    else {
      await p.press(link, 1)
      await sleep(300)
      const opened = await p.evaluate(`!!document.querySelector('.call-card, [class*="callcard"], [class*="call-card"]')`)
      await p.key('Escape')
      await sleep(600)
      await p.press(at, 1)
      await sleep(60)
      await p.press(at, 2)
      await sleep(200)
      const worked = await p.evaluate('globalThis.__worked()')
      console.log(`after the link: ↗ clicked (card ${opened ? 'opened' : 'not seen'}), then a double-click on KM7CAB worked ${JSON.stringify(worked)}`)
      if (worked.length !== 1 || worked[0] !== 'KM7CAB') red(`after the link: a double-click on KM7CAB worked ${JSON.stringify(worked)}`)
    }
  } finally {
    await p.close()
  }
}

// THE SCORE CHIPS (components/OsnScoreChip.tsx): an Open Spotting Network score beside every call, published into
// the app's own store as the station's answer would be: on 20 m in FT8, the band and mode this roster shows (a
// score stands only beside a row of its own band AND mode, and one with no mode is never kept). At the laptop's 175 % and at 1920×1080: every row still one
// row tall, each chip drawn inside its row and its call's cell, the credit line under the grid, and a real
// double-click ON a chip works that row's station, once (a chip is information only and takes no press). THE
// CONTROL: the same double-click with the chip planted to swallow its clicks must work nothing.
async function chipRun(s, scale, swallow) {
  const p = await openPage(s, scale)
  try {
    const before = await p.evaluate(`(() => { const r = ${ROSTER}; return r ? [...r.querySelectorAll('.or-row[role=row]')].filter((x) => x.querySelector('.or-call')).map((x) => { const e = x.querySelector('.or-call').getBoundingClientRect(), l = x.querySelector('.qrz-link')?.getBoundingClientRect()
      return { h: Math.round(x.getBoundingClientRect().height), link: !!l && l.width > 0 && l.left >= e.left - 0.5 && l.right <= e.right + 0.5 } }) : null })()`)
    await p.evaluate(PUBLISH)
    await frames(p)
    if (swallow) await p.evaluate(`(() => { for (const c of document.querySelectorAll('.osn-chip')) for (const t of ['mousedown', 'click', 'dblclick']) c.addEventListener(t, (e) => e.stopPropagation()); return 1 })()`)
    const m = await p.evaluate(`(() => { const r = ${ROSTER}; if (!r) return null
      // The station rows (the header row names no station).
      const rows = [...r.querySelectorAll('.or-row[role=row]')].filter((x) => x.querySelector('.or-call'))
      const out = rows.map((x) => { const c = x.querySelector('.osn-chip'), cell = x.querySelector('.or-call'), link = x.querySelector('.qrz-link'); const q = x.getBoundingClientRect(), k = c?.getBoundingClientRect(), e = cell?.getBoundingClientRect(), l = link?.getBoundingClientRect()
        return { call: cell?.firstChild?.textContent ?? '', h: Math.round(q.height), chip: c?.textContent ?? null,
          // A chip may be cut short by a full cell (a long call at a large scale); the ↗ before it never is.
          seen: !!k && k.width > 0 && k.right <= e.right + 0.5, inRow: !!k && k.top >= q.top - 0.5 && k.bottom <= q.bottom + 0.5,
          link: !!l && l.width > 0 && l.left >= e.left - 0.5 && l.right <= e.right + 0.5 } })
      const credit = r.querySelector('.osn-credit'), g = r.querySelector('.or-grid')
      const cq = credit?.getBoundingClientRect(), gq = g.getBoundingClientRect(), rq = r.getBoundingClientRect()
      return { out, credit: credit ? { text: credit.textContent, shown: cq.height > 0 && cq.top >= gq.bottom - 0.5 && cq.bottom <= rq.bottom + 0.5 } : null, grid: Math.round(gq.height) } })()`)
    const chipAt = await p.evaluate(`(() => { const r = ${ROSTER}; const row = [...r.querySelectorAll('.or-row[role=row]')].find((x) => x.querySelector('.or-call')?.textContent.includes('KM7CAB'))
      const c = row?.querySelector('.osn-chip'); if (!c) return null; c.scrollIntoView({ block: 'nearest' }); const q = c.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`)
    let worked = null
    if (chipAt) {
      await p.press(chipAt, 1)
      await sleep(60)
      await p.press(chipAt, 2)
      await sleep(250)
      worked = await p.evaluate('globalThis.__worked()')
    }
    return { before, m, chipAt, worked }
  } finally {
    await p.close()
  }
}
for (const [s, scale] of [[LAPTOP, '175'], [FHD, 'auto']]) {
  const r = await chipRun(s, scale, false)
  const tag = `chips ${s.name} ${scale}`
  if (!r.m) { red(`${tag}: no roster drawn`); continue }
  const cut = r.m.out.filter((x) => x.chip && !x.seen).map((x) => x.call)
  console.log(`${tag}: ${r.m.out.filter((x) => x.chip).length}/${r.m.out.length} chips (cut short by a full cell: ${JSON.stringify(cut)}), rows ${JSON.stringify([...new Set(r.m.out.map((x) => x.h))])} px (before ${JSON.stringify([...new Set((r.before ?? []).map((x) => x.h))])}), credit ${JSON.stringify(r.m.credit)}, grid ${r.m.grid} px; a double-click on KM7CAB's chip worked ${JSON.stringify(r.worked)}`)
  if (r.m.out.length !== CALLS.length) red(`${tag}: ${r.m.out.length} station rows, not ${CALLS.length}`)
  r.m.out.forEach((x, i) => {
    if (!x.chip) red(`${tag}: no chip beside ${x.call}`)
    else if (!x.inRow) red(`${tag}: the chip beside ${x.call} reaches outside its row`)
    if (r.before?.[i]?.link && !x.link) red(`${tag}: the chip pushed ${x.call}'s ↗ out of its cell`)
  })
  if (cut.length > 2) red(`${tag}: chips cut short on ${cut.length} rows (${cut.join(', ')}), not just the long calls`)
  const tall = r.m.out.filter((x, i) => r.before && x.h !== r.before[i]?.h)
  if (tall.length) red(`${tag}: a chip changed the height of ${tall.map((x) => x.call).join(', ')}`)
  if (!r.m.credit?.shown) red(`${tag}: the credit line is not drawn under the grid (${JSON.stringify(r.m.credit)})`)
  if (r.m.grid < 40) red(`${tag}: the grid is ${r.m.grid} px tall under the credit line`)
  if (!r.chipAt) red(`${tag}: no chip on KM7CAB to press`)
  else if (JSON.stringify(r.worked) !== '["KM7CAB"]') red(`${tag}: a double-click on KM7CAB's chip worked ${JSON.stringify(r.worked)}`)
}
{
  const c = await chipRun(FHD, 'auto', true)
  const ok = c.chipAt && Array.isArray(c.worked) && c.worked.length === 0
  console.log(`CONTROL — a chip that swallows its clicks: ${ok ? 'caught (the double-click worked nothing)' : `NOT caught (${JSON.stringify(c.worked)})`}`)
  if (!ok) red('CONTROL: a chip planted to swallow its clicks still worked the row — the chip press check cannot fail')
}

// THE HEARD-ME MARKS (components/HeardMeMark.tsx). The same screen opened twice, with no report and with one from every
// station on 20 m in FT8; every station worked on this band and a LoTW user, so the call cell is as full as it gets.
const plant = (css) => `(() => { const e = document.createElement('style'); e.textContent = ${JSON.stringify(css)}; document.head.appendChild(e); return 1 })()`
const FULL = STATIONS.map((x) => ({ ...x, worked: true, workedBand: true, lotwUser: true }))
const FULL_DECODES = DECODES.map((x) => ({ ...x, worked: true, workedBand: true, lotwUser: true }))
const HEARD = () => CALLS.map((call) => ({ call, band: '20m', mode: 'FT8', time: Math.floor(Date.now() / 1000) - 480, snr: -14 }))
const MARK_ROWS = `(() => {
  const read = (rows, name) => rows.filter((x) => x.getBoundingClientRect().width > 0).map((x) => {
    const q = x.getBoundingClientRect(), m = x.querySelector('.heard-me-mark'), k = m?.getBoundingClientRect(), cell = m?.parentElement.getBoundingClientRect()
    const call = x.querySelector('.or-call'), e = call?.getBoundingClientRect(), l = x.querySelector('.or-call .qrz-link')?.getBoundingClientRect()
    return { name: name(x), h: Math.round(q.height * 10) / 10, cols: [...x.children].map((c) => { const b = c.getBoundingClientRect(); return Math.round((b.left - q.left) * 10) / 10 + '+' + Math.round(b.width * 10) / 10 }).join(' '),
      mark: !!m, snr: ((c) => { if (!c) return null; const g = document.createRange(); g.setStart(c, [...c.childNodes].findIndex((n) => n.nodeType === 3)); g.setEnd(c, c.childNodes.length); const b = g.getBoundingClientRect(); return { l: Math.round((b.left - q.left) * 10) / 10, r: Math.round((b.right - q.left) * 10) / 10, clear: !k || k.right <= b.left + 0.5 } })(x.querySelector('.or-snr')), whole: !!k && k.width > 0 && k.left >= cell.left - 0.5 && k.right <= cell.right + 0.5 && k.top >= q.top - 0.5 && k.bottom <= q.bottom + 0.5, cell: e ? Math.round(e.width) : null,
      link: l ? Math.round((e.right - l.right) * 10) / 10 : null } })
  const r = ${ROSTER}
  return { 'Call Roster': r ? read([...r.querySelectorAll('.or-row')].filter((x) => x.querySelector('.or-call')), (x) => x.querySelector('.or-call').firstChild.textContent) : [],
    'Band Activity': read([...document.querySelectorAll('main.board-frame[data-frame=ft] .operate-decodes:not(.compact) .decode-row')], (x) => x.querySelector('.decode-msg').textContent.split(' ')[1]) } })()`
async function heardRun(s, scale, heard, { style, swallow, shot } = {}) {
  const p = await openPage(s, scale, { heard })
  try {
    await p.evaluate(`globalThis.__push({ stations: ${JSON.stringify(FULL)}, recentDecodes: ${JSON.stringify(FULL_DECODES)} })`)
    if (style) await p.evaluate(plant(style))
    await sleep(500)
    if (swallow) await p.evaluate(`(() => { for (const c of document.querySelectorAll('.heard-me-mark')) for (const t of ['mousedown', 'click', 'dblclick']) c.addEventListener(t, (e) => e.stopPropagation()); return 1 })()`)
    await frames(p)
    const rows = await p.evaluate(MARK_ROWS)
    if (shot && process.env.ROSTERDBL_SHOTS) await p.shot(join(process.env.ROSTERDBL_SHOTS, shot))
    const worked = {}
    if (heard) for (const [pane, row] of [['Call Roster', `[...${ROSTER}.querySelectorAll('.or-row')]`], ['Band Activity', `[...document.querySelectorAll('main.board-frame[data-frame=ft] .operate-decodes:not(.compact) .decode-row')]`]]) {
      const at = await p.evaluate(`(() => { const m = ${row}.find((x) => x.textContent.includes('KM7CAB'))?.querySelector('.heard-me-mark'); if (!m) return null; m.scrollIntoView({ block: 'nearest' }); const q = m.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`)
      if (!at) { worked[pane] = null; continue }
      const n = await p.evaluate('globalThis.__worked().length')
      await sleep(600) // past the double-click before it
      await p.press(at, 1)
      await sleep(60)
      await p.press(at, 2)
      await sleep(250)
      worked[pane] = (await p.evaluate('globalThis.__worked()')).slice(n)
    }
    return { rows, worked }
  } finally {
    await p.close()
  }
}
function heardFaults(bare, marked) {
  const out = []
  for (const pane of ['Call Roster', 'Band Activity']) {
    const a = bare.rows[pane], b = marked.rows[pane]
    if (!a.length || a.length !== b.length) { out.push(`${pane}: ${a.length} rows without reports, ${b.length} with`); continue }
    b.forEach((x, i) => {
      const o = a[i]
      if (o.mark) out.push(`${pane}: ${o.name} is marked with no report`)
      if (!x.mark) out.push(`${pane}: ${x.name} is not marked`)
      else if (!x.whole) out.push(`${pane}: the mark on ${x.name} is cut or outside its row`)
      if (x.h !== o.h) out.push(`${pane}: ${x.name}'s row went from ${o.h} to ${x.h} px tall`)
      if (x.snr && (x.snr.l !== o.snr.l || x.snr.r !== o.snr.r)) out.push(`${pane}: ${x.name}'s SNR moved`)
      if (x.snr && !x.snr.clear) out.push(`${pane}: the mark on ${x.name} lies over its SNR`)
      if (x.cols !== o.cols) out.push(`${pane}: ${x.name}'s columns moved (${o.cols} → ${x.cols})`)
      if (o.link != null && o.link >= -0.5 && x.link < -0.5) out.push(`${pane}: ${x.name}'s ↗ is pushed ${-x.link} px out of its ${x.cell} px cell`)
    })
    if (JSON.stringify(marked.worked[pane]) !== '["KM7CAB"]') out.push(`${pane}: a double-click on KM7CAB's mark worked ${JSON.stringify(marked.worked[pane])}`)
  }
  return out
}
for (const [s, scale] of [[LAPTOP, 'auto'], [LAPTOP, '175'], [FHD, 'auto']]) {
  const bare = await heardRun(s, scale, null, { shot: `heardme-${s.w}-${scale}-none.png` })
  const marked = await heardRun(s, scale, HEARD(), { shot: `heardme-${s.w}-${scale}-marked.png` })
  const faults = heardFaults(bare, marked)
  const c = marked.rows['Call Roster']
  console.log(`marks ${s.name} ${scale}: ${c.length} roster rows (call cell ${c[0]?.cell} px, ↗ to its edge ${JSON.stringify(c.map((x) => x.link))}), ${marked.rows['Band Activity'].length} Band Activity rows; ${faults.length} faults`)
  for (const f of faults.slice(0, 8)) red(`marks ${s.name} ${scale}: ${f}`)
  if (s === LAPTOP && scale === 'auto') for (const [what, opt, sign] of [
    ['a mark taller than its row', { style: '.heard-me-mark{line-height:40px!important}' }, 'px tall'],
    ['a mark that swallows its clicks', { swallow: true }, 'mark worked []'],
  ]) {
    const hit = heardFaults(bare, await heardRun(s, scale, HEARD(), opt)).find((f) => f.includes(sign))
    console.log(`CONTROL — ${what}: ${hit ? `caught (${hit})` : 'NOT caught'}`)
    if (!hit) red(`CONTROL: ${what} was not caught — the mark check cannot fail`)
  }
}

// THE CREDIT. Every pane that can draw it (its list's height, and its credit if one is drawn), and every control
// outside the lists' rows: where it is, and whether a press reaches it.
const SCREEN = `(() => {
  const on = (e) => e.closest('[hidden]') == null && e.getBoundingClientRect().width > 0
  const panes = [...document.querySelectorAll('.operate-roster, .operate-decodes, .np-board')].filter(on).map((e) => {
    const c = e.querySelector(':scope > .osn-credit'), list = e.querySelector('.or-grid, .od-scroll, .np-grid')
    const name = e.matches('.operate-roster') ? 'Call Roster' : e.matches('.np-board') ? 'Needed' : e.matches('.compact') ? 'Rx Frequency' : 'Band Activity'
    const out = { name, list: Math.round(list.getBoundingClientRect().height * 10) / 10, credit: null }
    if (!c || !on(c)) return out
    const q = c.getBoundingClientRect(), hit = document.elementFromPoint(q.left + 4, q.top + q.height / 2)
    // Cut by its own box, or by anything round it that clips or scrolls.
    let cut = c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1 || q.bottom > innerHeight + 0.5
    for (let o = e; o && o !== document.body; o = o.parentElement) { const st = getComputedStyle(o), k = o.getBoundingClientRect()
      if (st.overflowX !== 'visible' && (q.left < k.left - 0.5 || q.right > k.right + 0.5)) cut = true
      if (st.overflowY !== 'visible' && (q.top < k.top - 0.5 || q.bottom > k.bottom + 0.5)) cut = true }
    out.credit = { text: c.textContent, w: Math.round(q.width), h: Math.round(q.height), cut, hit: !!hit && c.contains(hit) }
    return out })
  const controls = [...document.querySelectorAll('button, input, select')].filter((e) => on(e) && e.closest('[role=row], [role=option], .decode-row') == null).map((e) => {
    const q = e.getBoundingClientRect(), hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return { name: (e.getAttribute('aria-label') || e.textContent || e.className || e.tagName).trim().slice(0, 40), stop: e.matches('.op-btn.stop'),
      at: [q.left, q.top, q.width, q.height].map((v) => Math.round(v * 10) / 10).join(','), hit: !!hit && (e.contains(hit) || hit.contains(e)) } })
  return { panes, controls } })()`
/** What is wrong with the credits drawn: only `want` draws one, and it is whole. */
const creditFaults = (panes, want) => {
  const drawn = panes.filter((x) => x.credit)
  return [
    ...(drawn.length === 1 && drawn[0].name === want ? [] : [`drawn by ${drawn.map((x) => x.name).join(', ') || 'no pane'}, not by ${want} alone`]),
    ...drawn.flatMap(({ name, credit: c }) => [
      ...(c.text === CREDIT ? [] : [`${name}'s reads ${JSON.stringify(c.text)}`]),
      ...(c.cut ? [`${name}'s is cut short (${c.w}×${c.h})`] : []),
      ...(c.hit ? [] : [`${name}'s is covered`]),
    ]),
  ]
}
async function creditRun(s, layout, text, style) {
  const p = await openPage(s, 'auto', { layout, text, ready: `document.querySelector('main.board-frame[data-frame=ft] .operate-decodes.compact')` })
  try {
    await p.evaluate(`globalThis.__push({ recentDecodes: ${JSON.stringify(DECODES)} })`)
    if (style) await p.evaluate(plant(style))
    await sleep(400)
    const before = await p.evaluate(SCREEN)
    await p.evaluate(PUBLISH)
    await sleep(300)
    const after = await p.evaluate(SCREEN)
    const want = layout === 'roster' ? 'Call Roster' : 'Band Activity'
    const faults = [
      ...creditFaults(after.panes, want),
      ...(before.controls.some((b) => b.stop && b.hit) ? [] : ['no Stop TX in reach before the scores came']),
      ...(before.controls.length === after.controls.length ? [] : [`${before.controls.length} controls before the scores, ${after.controls.length} after`]),
      ...before.controls.flatMap((b, i) => { const a = after.controls[i]
        return !a || a.name !== b.name ? [`${b.name}: not where it was in the list of controls`] : a.at !== b.at ? [`${b.name} moved: ${b.at} → ${a.at}`] : b.hit && !a.hit ? [`${b.name} is covered`] : [] }),
      ...before.panes.flatMap((b, i) => b.name !== want && after.panes[i]?.list !== b.list ? [`${b.name}'s list went from ${b.list} to ${after.panes[i]?.list} px`] : []),
    ]
    const steps = []
    if (!style && layout === 'roster') {
      // The roster on a tab not shown, as the board hides one; then each pane closed by its own ✕. The tab at Normal
      // text only: hiding by hand gives Band Activity none of the roster's room, and at the largest text its 138 px
      // hold its head and one decode, so there the pane scrolls to a three-line credit.
      const hide = (on) => `(() => { const h = ${on ? ROSTER : `document.querySelector('[data-probe-hid] .operate-roster')`}.parentElement; h.toggleAttribute('hidden', ${on}); h.toggleAttribute('data-probe-hid', ${on}); h.style.display = ${on} ? 'none' : ''; return 1 })()`
      const close = (name) => `(() => { const b = [...document.querySelectorAll('main.board-frame[data-frame=ft] button')].find((e) => e.getAttribute('aria-label') === 'Hide ${name}' && e.getBoundingClientRect().width > 0); b?.click(); return !!b })()`
      const step = async (what, act, next) => {
        const did = await p.evaluate(act)
        await sleep(400)
        const f = did ? creditFaults((await p.evaluate(SCREEN)).panes, next) : ['no such control']
        steps.push(`${what} → ${next} ${f.length ? 'WRONG' : 'draws it'}`)
        faults.push(...f.map((x) => `${what}: ${x}`))
      }
      if (text === 'normal') {
        await step('the roster on a tab not shown', hide(true), 'Band Activity')
        await step('the roster back', hide(false), 'Call Roster')
      }
      await step('the roster closed', close('Call Roster'), 'Band Activity')
      await step('Band Activity closed too', close('Band Activity'), 'Rx Frequency')
    }
    return { before, after, faults, steps }
  } finally {
    await p.close()
  }
}
for (const [s, text] of [[LAPTOP, 'normal'], [LAPTOP, 'larger'], [FHD, 'normal']]) for (const layout of ['roster', 'classic']) {
  const r = await creditRun(s, layout, text)
  const tag = `credit ${s.name} ${layout}, ${text} text`
  console.log(`${tag}: ${r.after.panes.map((x, i) => `${x.name} list ${r.before.panes[i]?.list} → ${x.list}${x.credit ? ` (credit ${x.credit.w}×${x.credit.h})` : ''}`).join('; ')}; ${r.before.controls.length} controls; ${r.steps.join('; ')}${r.steps.length ? '; ' : ''}${r.faults.length} faults`)
  for (const f of r.faults.slice(0, 8)) red(`${tag}: ${f}`)
}
{
  const p = await openPage(FHD, 'auto', { route: 'js8', ready: `[...document.querySelectorAll('.np-board')].find((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().width > 0)` })
  try {
    await p.evaluate(PUBLISH)
    await sleep(300)
    const { panes } = await p.evaluate(SCREEN)
    const faults = creditFaults(panes, 'Needed')
    console.log(`credit ${FHD.name} JS8's Needed pane: ${JSON.stringify(panes.map(({ name, credit }) => ({ name, w: credit?.w, h: credit?.h })))}; ${faults.length} faults`)
    for (const f of faults) red(`credit ${FHD.name} JS8's Needed pane: ${f}`)
  } finally {
    await p.close()
  }
}
for (const [what, style, sign] of [
  ['the credit held to one line', '.osn-credit{white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}', 'cut short'],
  ['a copy in every pane', '.osn-credit{display:block!important}', 'moved'],
]) {
  const { faults } = await creditRun(LAPTOP, 'roster', 'normal', style)
  const ok = faults.some((f) => f.includes(sign))
  console.log(`CONTROL — ${what}: ${ok ? `caught (${faults.find((f) => f.includes(sign))})` : `NOT caught (${JSON.stringify(faults)})`}`)
  if (!ok) red(`CONTROL: ${what} was not caught — the credit check cannot fail`)
}

// THE CONTROL: Spot back to its label's own width must re-wrap the bar at some width.
const control = await barCheck(LAPTOP, 'auto', '.or-spot{width:auto!important;min-width:0!important;max-width:none!important}')
const caught = (control?.length ?? 0) > 0
console.log(`CONTROL — Spot at its label's own width: ${caught ? `caught at ${control.length} widths` : 'NOT caught'}`)

await browser.close?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true }).catch(() => {})
if (!drew) { console.log('rosterdbl: ERROR the roster never drew'); process.exit(2) }
if (!caught) red('CONTROL: Spot at its label\'s own width was not caught — the bar check cannot fail')
console.log(reds.length ? `rosterdbl: FAIL — ${reds.length} red` : `rosterdbl: PASS — ${drew} size/scale pairs, every width held, the gesture worked its first row, the control caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
process.exit(reds.length ? 1 : 0)
