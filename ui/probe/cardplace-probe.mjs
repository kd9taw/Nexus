// FT's callsign card keeps its place, and a double-click works the station it was aimed at, in the real app, in real
// Chrome: `scripts/browser-probe --desktop cardplace1|cardplace2`.
//
// THE FAULT. The card was no height with nobody picked and 90 px or more with somebody, so every time it came or went
// the list under it jumped. It comes and goes with no click at all, when a CQ takes a caller or a contact ends, and a
// double-click begun just after worked THE STATION THAT SLID UNDER THE POINTER, not the one aimed at (Stations in
// Classic, Band Activity in Roster and Guided, any list on a board of the operator's own; in a column of its own the
// card gave the column back, which moved the lists beside it sideways).
//
// The probe serves the REAL app (index.html, App) with src/api.ts swapped for probe/waterfalls-api.ts with a heard
// roster and decodes pushed in, on the factory boards (Classic, Roster, Guided) and five of the operator's own (the
// card in a column of its own; over the Call Roster; over Stats over Band Activity; at the shortest and the tallest it
// can be set, over Band Activity), at 1366×768, 1440×900, 1920×1080
// and 3440×1440, and checks, with real mouse events:
//   NOTHING MOVES: a caller taken, a contact ended, one click in each list, F4, a contest's station and its next: no
//     row of any list moves by more than 1 px. (Guided's Workable drops the station that became the contact: the rows
//     under it close up, and its own guard refuses a press on a row that just moved.)
//   THE AIMED STATION: a double-click begun 100 ms after a caller is taken or a contact ends, one with that between its
//     clicks, and a plain and a slow (900 ms) one on the top row with nobody picked, each work the aimed call, once.
//     In Workable a press on a moved row may work nobody; no list may ever work another station.
//   ONE CLICK on a decode shows its station in the card, and sends nothing but the DX box and look-ups (#735).
//   THE CARD'S BOX is the same with nobody picked, a station new to the log, and one with six contacts and a note; with
//     nobody picked its words are whole, in the nine languages.
//   HIDDEN by its ✕, the lists of its column take all its room back.
//   STOP TX, TUNE and THE TX STRIP stand at the same place in every state, and no dialog covers the page.
// THE CONTROL, run every time: the card let go of its place (no height with nobody picked) must be caught.
//
// CARDPLACE_BOARDS picks the boards (names below, comma-separated) and CARDPLACE_SIZES the sizes (`1920x1080`); each
// run prints one JSON line a board with every box, so two builds can be compared.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 no board drew
import { createServer } from 'vite'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, FLOOR, MID, UWQHD, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__cardplace-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const nameOf = (s) => `${s.w}x${s.h}`
const SIZES = [FLOOR, MID, FHD, UWQHD].filter((s) => !process.env.CARDPLACE_SIZES || process.env.CARDPLACE_SIZES.split(',').includes(nameOf(s)))

const realSrc = await readFile(REAL_API, 'utf8')
const SEAMS = [
  ['export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }', `const __subs: any[] = []
;(globalThis as any).__push = (top: any) => { const { radio, ...rest } = top || {}; Object.assign(snapshot, rest); Object.assign(snapshot.radio, radio || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`],
  // The log's answers for a call the page plants a history for (`__hist`); else none, as before.
  ["export async function askLog(): Promise<any> { throw new Error('no log') }", `export async function askLog(q: any): Promise<any> { const h = (globalThis as any).__hist
  if (q?.kind === 'callHistory' && h?.[q.call]) return h[q.call]
  throw new Error('no log') }`],
]
let stub = await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')
for (const [from, to] of SEAMS) {
  if (!stub.includes(from)) throw new Error(`cardplace: probe/waterfalls-api.ts changed shape: ${from.slice(0, 60)}`)
  stub = stub.replace(from, to)
}
stub += `
const __worked: string[] = []
const __sent: string[] = []
;(globalThis as any).__worked = () => __worked.splice(0)
;(globalThis as any).__sent = () => __sent.splice(0)
const __snap = () => ({ ...snapshot, radio: { ...snapshot.radio } })
export async function callStation(call: string): Promise<any> { __sent.push('callStation'); __worked.push(call); return __snap() }
export async function selectPeer(peer: string | null): Promise<any> { __sent.push('selectPeer'); snapshot.activePeer = peer; return __snap() }
export async function getDeclination(): Promise<any> { return 0 }
export async function readRotator(): Promise<any> { return 120 }
export async function resolveEntity(): Promise<any> { return 'United States' }
export async function qrzLookup(): Promise<any> { return null }
`
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
// A command that changes the station answers with the snapshot, as the station does; every other one with nothing.
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { __sent.push(${JSON.stringify(n)}); return ${/^(set|clear|halt|start|rewrite|call|override|select|stop|resend)/.test(n) && n !== 'setDxBox' ? '__snap()' : '{}'} }`).join('\n')
const swap = {
  name: 'cardplace-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

// Fourteen made-up stations, all heard this slot, strongest first; every other one on the RX offset, so Rx Frequency
// holds rows too.
const CALLS = ['K0ABC', 'W7XYZ', 'N4QQA', 'K1ZZB', 'W8XXC', 'N5QZD', 'K2ZQE', 'W9XQF', 'N6QXG', 'K3ZXH', 'W0XZI', 'N7QQJ', 'K4ZZK', 'W1XXL']
const CALLER = CALLS[2], NEXT = CALLS[13]
const HEARD = {
  stations: CALLS.map((call, i) => ({ call, grid: 'EM28', snr: 10 - i, lastHeardSlot: 100, heardCount: 1, presence: 'heard', worked: false, freqHz: 400 + i * 40, calling: null, country: 'United States' })),
  recentDecodes: CALLS.map((from, i) => ({ from, snr: 10 - i, dtSec: 0.1, freqHz: i % 2 ? 1500 : 300 + i * 40, message: `CQ ${from} EM28`, isCq: true, directedToMe: false, worked: false, country: 'United States', tier: 'FT8', rv: 0 })),
  radio: { slot: 100 },
}
const QSO = (call) => ({ qso: { dxcall: call, dxgrid: 'EM28', state: 'report', txNow: null } })
const CONTEST = (call) => ({ qso: null, fieldDay: { dxcall: call, state: 'report', running: true, myClass: '1D', mySection: 'WI', log: [], qsoCount: 0, points: 0, sectionsWorked: [], dupes: 0 } })
const NOBODY = { qso: null, fieldDay: null, activePeer: null }
const HISTORY = { count: 6, confirmedCount: 1, dupeThisBand: true, qsos: Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, call: CALLS[4], whenUnix: 1_700_000_000 + i * 86_400, band: '20m', mode: 'FT8', freqMhz: 14.074, rstSent: '-05', rstRcvd: '-10', comment: 'a contact', notes: 'met at the club' })) }

const HEAD = { xs: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'radioLine', widget: 'radioLine' }] }, { x: 0, y: 1, w: 1, h: 1, items: [{ key: 'waterfall', widget: 'waterfall' }] }] } }
const col = (x, ...ks) => ({ x, y: 0, w: 1, h: 1, items: ks.map((k) => ({ key: k, widget: k })) })
const mine = (id, lay, settings) => ({ board: id, library: [{ v: 1, id, name: id, frame: 'ft', head: HEAD, headFill: { md: 10.5 }, layouts: { md: lay, lg: lay, xl: lay }, ...(settings ? { settings } : {}) }] })
const BOARDS = {
  classic: { layout: 'classic' },
  roster: { layout: 'roster' },
  guided: { board: 'factory:ft-guided' },
  ownmid: mine('ownmid', { cols: 3, colWeights: [3, 2, 3], cells: [col(0, 'bandActivity'), col(1, 'recall'), col(2, 'rxfreq')] }),
  ownstack: mine('ownstack', { cols: 2, colWeights: [1.2, 1], cells: [col(0, 'recall', 'callRoster'), col(1, 'bandActivity', 'rxfreq')] }),
  ownstats: mine('ownstats', { cols: 2, colWeights: [1.2, 1], cells: [col(0, 'callRoster'), col(1, 'recall', 'stats', 'bandActivity')] }),
  // …and the card at the shortest and the tallest the operator can set it, over a list.
  ownshort: mine('ownshort', { cols: 2, colWeights: [1.2, 1], cells: [col(0, 'callRoster'), col(1, 'recall', 'bandActivity')] }, { recall: { height: 0.6 } }),
  owntall: mine('owntall', { cols: 2, colWeights: [1.2, 1], cells: [col(0, 'callRoster'), col(1, 'recall', 'bandActivity')] }, { recall: { height: 2 } }),
}
const PICKED = (process.env.CARDPLACE_BOARDS ?? Object.keys(BOARDS).join(',')).split(',')
const LISTS = ['bandActivity', 'rxfreq', 'stations', 'callRoster', 'guidedWorkable']

const PAGE = `(() => {
  const fr = () => document.querySelector('main.board-frame[data-frame=ft]')
  const vis = (e) => !!e && e.closest('[hidden]') == null && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0
  const box = (e) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map((n) => Math.round(n * 10) / 10) }
  const callOf = (row) => (row.matches('.decode-row') ? /CQ (\\S+)/.exec(row.textContent)?.[1] : row.querySelector('.station-call, .gd-call, .or-call')?.textContent.trim().split(/\\s/)[0].replace(/[^A-Z0-9/]/g, '')) ?? null
  const widget = (w) => [...(fr()?.querySelectorAll('[data-widget="' + w + '"]') ?? [])].find(vis)
  // The rows of a list the pointer can reach now: a point on the row that is no control of its own, its place, its call.
  const rows = (w) => { const b = widget(w); if (!b) return null
    const sel = b.querySelector('.decode-row') ? '.decode-row' : '[data-first-click]'
    return [...b.querySelectorAll(sel)].filter((r) => !r.parentElement.closest('[data-first-click]')).map((r) => { const q = r.getBoundingClientRect(); const y = Math.round(q.top + q.height / 2); let x = Math.round(q.left + 8), e = null
      for (; x < q.right - 4; x += 10) { e = document.elementFromPoint(x, y); if (e && r.contains(e) && !e.closest('a, input, select, .station-work, .gd-call-btn, .station-qrz') && (r.matches('.station-card') || !e.closest('button'))) break; e = null }
      return { x, y, top: q.top, left: q.left, call: callOf(r), ok: !!e } }).filter((r) => r.ok && r.call) }
  window.__cp = {
    ready: () => !!(fr()?.querySelector('.op-btn.stop') && globalThis.__push),
    lists: () => Object.fromEntries(${JSON.stringify(LISTS)}.map((w) => [w, rows(w)]).filter(([, r]) => r)),
    canvas: () => fr().querySelector('.board-canvas').getBoundingClientRect().height,
    boxes: () => Object.fromEntries([...(fr()?.querySelectorAll('.board-canvas [data-widget]') ?? [])].filter(vis).map((e) => [e.dataset.widget, box(e)])),
    // What stands over the lists and must not move with the card: Stop TX, Tune, the strip and the dock.
    tx: () => { const stop = [...fr().querySelectorAll('.op-btn.stop')].find(vis), tune = [...fr().querySelectorAll('.op-btn.tune')].find(vis); const q = stop.getBoundingClientRect(); const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
      return { stop: box(stop), tune: tune ? box(tune) : null, strip: box([...fr().children].find((k) => k.contains(stop))), dock: box(fr().lastElementChild), top: !!t && (t === stop || stop.contains(t)) } },
    dialog: () => [...document.querySelectorAll('[role=dialog], [role=alertdialog], dialog[open]')].filter(vis).map((e) => e.getAttribute('aria-label') ?? e.className)[0] ?? null,
    card: () => { const c = widget('recall'); return c ? { text: c.querySelector('.recall-id')?.textContent ?? '', idle: c.querySelector('.recall-idle-hint')?.textContent ?? null, box: box(c.firstElementChild ?? c) } : null },
    // The words of the empty card, whole: nothing cut or scrolled in it.
    whole: () => { const c = widget('recall')?.querySelector('.recall-card'); if (!c) return null; const h = c.querySelector('.recall-idle-hint'); return !!h && c.scrollHeight <= c.clientHeight + 1 && h.scrollWidth <= h.clientWidth + 1 },
    // How far the card's column scrolls: a list already at its floor gives the card its room by scrolling the column.
    over: () => { const c = widget('recall')?.closest('.board-cell'); return c ? c.scrollHeight - c.clientHeight : 0 },
    hide: () => { const b = widget('recall')?.querySelector('button.cockpit-popout'); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } },
  }
  return window.__cp.ready()
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-cardplace-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(size, { layout = 'roster', board = null, library = null }, { locale = 'en', style = null } = {}) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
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
  const ls = { 'nexus.workspace': 'dx', 'tempo-theme': 'dark', 'nexus.locale': locale, 'nexus.operateLayout': layout, 'nexus.firstRunDismissed': '1',
    ...(board ? { 'nexus.boards.place': JSON.stringify({ v: 1, places: { ft: board } }) } : {}),
    ...(library ? { 'nexus.boards.library': JSON.stringify({ v: 2, homes: { ft: { boards: library } } }) } : {}) }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await call('Page.navigate', { url: `${origin}/#operate` })
  let ok = false
  for (let i = 0; i < 160 && !ok; i++) { await sleep(250); ok = await evaluate(PAGE).catch(() => false) }
  if (!ok) return { ok, close: () => browser.call('Target.closeTarget', { targetId }) }
  if (style) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(style)}; document.head.appendChild(s); return 1 })()`)
  const push = (o) => evaluate(`globalThis.__push(${JSON.stringify(o)})`)
  await push(HEARD)
  await sleep(900)
  const press = async (at, n) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: n })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: n })
  }
  const move = (at) => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
  const f4 = async () => { for (const type of ['rawKeyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: 'F4', code: 'F4', windowsVirtualKeyCode: 115 }) }
  const cp = (expr) => evaluate(`window.__cp.${expr}`)
  /** Nobody picked, no contact, nothing recorded, and the pointer off every list. */
  const reset = async () => {
    await move({ x: 2, y: 2 })
    await push(NOBODY)
    await f4()
    await sleep(550) // past any double-click and Guided's guard on a row that just moved
    await evaluate('globalThis.__worked(), globalThis.__sent(), 1')
  }
  return { ok, evaluate, cp, push, press, move, f4, reset, close: () => browser.call('Target.closeTarget', { targetId }) }
}

const t0 = Date.now()
const reds = []
const red = (s) => { reds.push(s); console.log('RED ' + s) }
const table = []
let drew = 0
let doubles = 0

/** The rows that moved between two readings, as `list: call dy dx`. `gone` is a station that may leave Workable. */
function moved(a, b, gone) {
  const out = []
  for (const w of Object.keys(a)) for (const r of a[w]) {
    const q = b[w]?.find((x) => x.call === r.call)
    if (!q || (w === 'guidedWorkable' && gone)) continue
    if (Math.abs(q.top - r.top) > 1 || Math.abs(q.left - r.left) > 1) { out.push(`${w}: ${r.call} moved ${Math.round(q.top - r.top)} down, ${Math.round(q.left - r.left)} across`); break }
  }
  return out
}
const same = (a, b) => (a == null) === (b == null) && (a == null || a.every((n, i) => Math.abs(n - b[i]) <= 0.5))

async function boardChecks(size, name) {
  const tag = `${size.name} ${name}`
  const p = await openPage(size, BOARDS[name])
  try {
    if (!p.ok) return red(`${tag}: the board never drew`)
    drew++
    await p.reset()
    const tx0 = await p.cp('tx()')
    const out = { size: nameOf(size), board: name, tx: tx0, empty: await p.cp('boxes()'), moves: {}, doubles: {} }
    const txHolds = async (when) => {
      const tx = await p.cp('tx()')
      for (const k of ['stop', 'tune', 'strip', 'dock']) if (!same(tx0[k], tx[k])) red(`${tag}, ${when}: ${k} moved from ${tx0[k]} to ${tx[k]}`)
      if (!tx.top) red(`${tag}, ${when}: Stop TX is not topmost`)
      const d = await p.cp('dialog()')
      if (d) red(`${tag}, ${when}: a dialog covers the page (${d})`)
    }
    const first = await p.cp('lists()')
    if (!Object.values(first).some((r) => r.length)) return red(`${tag}: no list has a row in reach`)
    // Guided draws the card from the full HD class up; every other board here draws it at every size.
    const hasCard = name !== 'guided' || size.w >= 1920
    const step = async (ev, act, gone = false) => {
      const a = await p.cp('lists()')
      await act()
      await sleep(450)
      const m = moved(a, await p.cp('lists()'), gone)
      out.moves[ev] = m
      for (const x of m) red(`${tag}, ${ev}: ${x}`)
      await txHolds(ev)
    }
    // NOTHING MOVES.
    await step('a caller taken', () => p.push(QSO(CALLER)), true)
    await step('the contact ended', () => p.push(NOBODY), true)
    for (const w of Object.keys(first)) {
      if (!first[w].length) continue
      await p.reset()
      const at = (await p.cp('lists()'))[w][Math.min(3, first[w].length - 1)]
      await step(`one click in ${w}`, () => p.press(at, 1))
      const c = await p.cp('card()')
      if (hasCard && !c?.text.includes(at.call)) red(`${tag}, one click in ${w}: the card does not show ${at.call} (${c?.text || 'empty'})`)
      const sent = await p.evaluate('globalThis.__sent()')
      const acts = sent.filter((x) => /^(call|override|start|halt|stop|resend|clear|setTx|setTune|setFreq|setRx|pointR|rotator(?!Bearing))/i.test(x) || (x === 'selectPeer' && (w === 'bandActivity' || w === 'rxfreq')))
      if (acts.length) red(`${tag}, one click in ${w}: sent ${acts.join(', ')}`)
      await step(`F4 after a click in ${w}`, p.f4)
    }
    await p.reset()
    await step('a contest takes a caller', () => p.push(CONTEST(CALLER)), true)
    const contest = await p.cp('card()')
    if (hasCard && !contest?.text.includes(CALLER)) red(`${tag}: the card does not show the contest's station (${contest?.text || 'empty'})`)
    await step('the contest’s next station', () => p.push(CONTEST(NEXT)), true)
    await p.reset()

    // THE AIMED STATION.
    const dbl = async (w, ev, { open = false, top = false, before = null, between = null, gap = 120 }) => {
      await p.reset()
      if (open) { await p.push(QSO(CALLER)); await sleep(550) }
      const rows = ((await p.cp('lists()'))[w] ?? []).filter((r) => r.call !== CALLER && r.call !== NEXT)
      if (!rows.length) return
      const at = rows[top ? 0 : Math.floor(rows.length / 2)]
      await p.move(at)
      if (before) { await p.push(before); await sleep(100) }
      await p.press(at, 1)
      if (between) { await sleep(60); await p.push(between) }
      await sleep(gap)
      await p.press(at, 2)
      await sleep(300)
      const worked = await p.evaluate('globalThis.__worked()')
      const verdict = worked.length === 0 ? 'nobody' : worked.length === 1 && worked[0] === at.call ? 'aimed' : `ANOTHER (aimed ${at.call}, worked ${worked.join(', ')})`
      doubles++
      out.doubles[`${w}, ${ev}`] = verdict
      if (verdict !== 'aimed' && !(verdict === 'nobody' && w === 'guidedWorkable' && (before || between))) red(`${tag}, double-click in ${w}, ${ev}: worked ${verdict}`)
    }
    for (const w of Object.keys(first)) {
      await dbl(w, 'caller taken just before', { before: QSO(CALLER) })
      await dbl(w, 'contact ended just before', { open: true, before: NOBODY })
      await dbl(w, 'caller taken between the clicks', { between: QSO(CALLER) })
      await dbl(w, 'contact ended between the clicks', { open: true, between: NOBODY })
      await dbl(w, 'top row, nobody picked', { top: true })
      await dbl(w, 'top row, 900 ms between the clicks', { top: true, gap: 900 })
    }

    // THE CARD'S BOX.
    await p.reset()
    const c0 = await p.cp('card()')
    if (hasCard && !c0) red(`${tag}: the card is not on the board with nobody picked`)
    if (c0) {
      if (!c0.idle) red(`${tag}: the card says nothing with nobody picked`)
      if (!(await p.cp('whole()'))) red(`${tag}: the empty card's words are cut or scroll`)
      await p.push(QSO(CALLS[3]))
      await sleep(300)
      const c1 = await p.cp('card()')
      await p.evaluate(`(globalThis.__hist = { ${CALLS[4]}: ${JSON.stringify(HISTORY)} }, 1)`)
      await p.push(QSO(CALLS[4]))
      await sleep(400)
      const c2 = await p.cp('card()')
      out.card = { empty: c0.box, plain: c1?.box, history: c2?.box }
      if (!same(c0.box, c1?.box) || !same(c0.box, c2?.box)) red(`${tag}: the card's box is ${c0.box} empty, ${c1?.box} for a new station, ${c2?.box} for one with six contacts`)
      await p.reset()
      // HIDDEN: the lists of its column take its room.
      const x = await p.cp('hide()')
      if (!x) red(`${tag}: the empty card has no ✕`)
      else {
        const b0 = await p.cp('boxes()')
        const h0 = await p.cp('canvas()')
        const over = await p.cp('over()')
        await p.press(x, 1)
        await sleep(700)
        const b1 = await p.cp('boxes()')
        out.hidden = b1
        if (b1.recall) red(`${tag}: the ✕ did not hide the card`)
        const under = Object.keys(b0).filter((w) => w !== 'recall' && Math.abs(b0[w][0] - b0.recall[0]) < 1)
        // Guided's ✕ makes a board of the operator's own, whose transmit strip is the full one: the canvas gives that up.
        const room = b0.recall[3] - over - (h0 - (await p.cp('canvas()')))
        const grew = under.reduce((n, w) => n + ((b1[w]?.[3] ?? 0) - b0[w][3]), 0)
        if (under.length && grew < room - 1) red(`${tag}: with the card hidden its column's panels grew ${Math.round(grew)} px, not the ${Math.round(room)} it left`)
      }
    }
    table.push(out)
    console.log(JSON.stringify(out))
  } finally {
    await p.close()
  }
}

try {
  for (const size of SIZES) for (const name of PICKED) await boardChecks(size, name)

  // THE NINE LANGUAGES, at the narrowest card there is: Classic's third column at the comfort floor.
  if (PICKED.includes('classic') && SIZES.includes(FLOOR)) {
    const all = (await readdir(join(UI, 'src', 'i18n'))).filter((f) => /^[a-z]{2}(-[A-Za-z]+)?\.ts$/.test(f)).map((f) => f.slice(0, -3))
    for (const locale of all) {
      const p = await openPage(FLOOR, BOARDS.classic, { locale })
      try {
        if (!p.ok) { red(`${locale}: Classic never drew`); continue }
        await p.reset()
        const c = await p.cp('card()')
        if (!(await p.cp('whole()'))) red(`${locale}: the empty card's words are cut or scroll at ${FLOOR.name} ("${c?.idle}")`)
      } finally { await p.close() }
    }
    console.log(`languages: ${all.join(' ')}`)
  }

  // THE CONTROL: a card that gives its place up with nobody picked must be caught, by the rows and by the double-click.
  {
    const p = await openPage(FHD, BOARDS.classic, { style: '.board-widget[data-widget="recall"]:has(.recall-idle) { display: none !important }' })
    try {
      if (!p.ok) red('control: Classic never drew')
      else {
        await p.reset()
        const a = await p.cp('lists()')
        await p.push(QSO(CALLER))
        await sleep(450)
        const m = moved(a, await p.cp('lists()'), false)
        console.log(`control, the card let go of its place: ${m[0] ?? 'nothing moved'}`)
        if (!m.length) red('control: with the card let go of its place no row moved — the check cannot fail')
      }
    } finally { await p.close() }
  }
} finally {
  await (browser.stop ?? browser.close)?.()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
if (!drew) { console.log('cardplace: ERROR no board drew'); process.exit(2) }
console.log(reds.length ? `cardplace: FAIL — ${reds.length} red` : `cardplace: PASS — ${drew} boards, ${doubles} double-clicks, the control caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
process.exit(reds.length ? 1 : 0)
