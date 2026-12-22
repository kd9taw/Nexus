// The scope's title row on the Phone and CW boards, in the real app, in real Chrome: `scripts/browser-probe --desktop scopehead`.
//
// THE REPORT (#607). On the Phone Console at 4K, the RF panadapter's title row drew its span buttons (±50k … ±2.5k) on
// top of the scope's own toolbar beside them: the CI-V RF badge, the dB readout and the G slider. The span group was
// `flex: 1 1 0; min-width: 0` with buttons that never shrink, so the group could be laid out narrower than its buttons
// and they spilled over whatever stood next to it; the row's own `flex-wrap: wrap` never wrapped, because an item of
// no basis and no floor never forces a line. It is not a 4K thing: it is any scope cell narrower than the row's chrome.
//
// The probe serves the REAL app (index.html, App) with src/api.ts swapped for probe/waterfalls-api.ts, opens Phone and
// CW on their factory boards, with a radio whose own scope is seen (an Icom CI-V sweep: the panadapter's span buttons
// and its toolbar) and with the audio scope (the audio span chips), at the comfort floor, full HD, 1440p and 4K at 100,
// 125, 150, 175 and 200 %, and checks, in the scope cell's title row:
//   (a) NOTHING OVERLAPS: no two of its atoms (the title, every button, select, input and label, every status line, and
//       every bare text box of the toolbar) share more than half a pixel each way;
//   (b) NOTHING STANDS OUTSIDE IT: every atom lies within the row's own width, so nothing is cut by the cell.
// It also prints the row's height and the picture's box at each screen; SCOPEHEAD_OUT=<file> writes them as JSON (what
// "nothing else in the scope moves at the floor" is compared on, across two trees).
// THE CONTROL, run every time: the span group made to shrink under its buttons again (the rule #607 shipped with) on
// Phone at 4K at 200 % with the CI-V scope must be caught by (a).
//
// ONE ROW ON A LAPTOP (1366×768, all nine languages). Phone's radio scope and CW's (the radio's scope and the audio
// view) had two rows over the picture there: the span controls and the full toolbar. The set-once controls (G, Z, the
// 3-D view, pause, the scroll direction, the source badge, the ▲dB readout) stand behind the scope's ⚙ now. Checked:
//   (c) ONE ROW: every atom of the row crosses one common line, and the row is no taller than its buttons;
//   (d) THE PICTURE is at least 98 px high on Phone and 112 on CW;
//   (e) WHAT STAYS IS IN THE ROW: Phone's nine span buttons, CW's zero beat and S reading, and its audio view's HiDef;
//   (f) NOTHING IS LOST, BY KEYBOARD: Enter on the ⚙ opens it, Tab from there reaches all of G, Z, 3-D, pause and the
//       scroll direction, the badge and the ▲dB readout are drawn, and TX On, Tune and Stop TX keep their boxes;
//   (g) A CHANGED ONE SHOWS on the closed ⚙: paused, the 3-D view and scrolling up, still in one row.
// The rows carry what may stand in them at worst: the widest S reading, the hints that the radio's scope is slow and
// sweeps part of the band, CW's filter note and the way to an Icom's own scope.
//
// THE KEYED METERS OF PHONE'S STRIP (1366×768 and 1280×720, all nine languages, a kilowatt's readings). SWR's reading
// was drawn over PO, and ALC's over COMP, where the strip's meters cell was narrower than its three columns. Checked:
//   (h) no name, reading or button of the meters overlaps another or is cut, none stands outside the cell or under the
//       control after it, and TX On, Tune and Stop TX stand where they stand with nothing keyed (1366×768).
// PHONE'S STRIP WITH A TRANSMITTER ALARM UP, and with none (1280×720 to 2560×1440, all nine languages, VOX off and on,
// no alarm, one, two). The alarm's words come first there. What each cell is held to is the EQUAL SHARE: the alarm, the
// readout and the meters each a third of the line's free room, and past the meters' useful width half of the rest.
//   (i) with an alarm up its cell is never narrower than its equal share;
//   (j) with none, the readout shows every item its equal share would hold;
//   (k) the meters overlap nowhere, alarm or none, and an alarm moves no control: TX On, Tune, Stop TX, VOX and Split;
//   (l) at 1366×768 the scope's row leaves no idle room by the RF / Audio buttons while its title or a hint is cut, and
//       in English both are whole.
// THEIR CONTROLS, run every time: the row's shortening parts held at their full width must be caught by (c), the meters'
// columns with no floor at an equal share of the line by (h), an alarm cell that does not grow by (i), and a readout
// capped short of its items by (j).
//
// Every screen visited must draw: one that never does is a red, not a skip.
//
// exit: 0 every check held · 1 a red (a screen that never drew is one), or a control that could not fail · 2 no screen drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, FHD_150, FLOOR, QHD, at, css, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__scopehead-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIZES = [FLOOR, FHD, QHD, ...[100, 125, 150, 175, 200].map((p) => at(3840, 2160, p))]
const VIEWS = [['Phone', 'phone'], ['CW', 'cw']]
const FEEDS = [['CI-V scope', true], ['audio scope', false]]

const realSrc = await readFile(REAL_API, 'utf8')
const SUBSCRIBE = 'export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }'
const waterfallsApi = await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')
const SETTINGS = 'getSettings(): Promise<any> { return settingsFixture }'
if (!waterfallsApi.includes(SETTINGS)) throw new Error('waterfalls-api.ts answers getSettings another way: teach this probe its new line')
// A page's own settings over the fixture's (`probe.settings`, JSON).
if (!waterfallsApi.includes(SUBSCRIBE)) throw new Error('waterfalls-api.ts has another subscribeSnapshot: teach this probe its new line')
// …and a live snapshot to push (`__push`), so an alarm comes and goes on a drawn page.
const stub = waterfallsApi.replace(SUBSCRIBE, `const __subs: any[] = []
;(globalThis as any).__push = (top: any) => { Object.assign(snapshot, top); const s = { ...snapshot }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`).replace(SETTINGS, "getSettings(): Promise<any> { return { ...settingsFixture, ...JSON.parse(localStorage.getItem('probe.settings') ?? '{}') } }") + `
export async function resolveEntity(): Promise<any> { return 'United States' }
export async function qrzLookup(): Promise<any> { return null }
export async function haltTx(): Promise<any> { return {} }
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
  name: 'scopehead-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

const HELPERS = (frame) => `(() => {
  const fr = () => document.querySelector('main.board-frame[data-frame="${frame}"]')
  const head = () => fr()?.querySelector('.radio-scope-cell .ph-scope-head')
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[hidden]') && getComputedStyle(el).visibility !== 'hidden' }
  const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.className || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 30)
  // The row's atoms: what the eye reads as one thing. Controls and status lines whole; the title whole; any other box
  // that holds text of its own (a badge, a readout). An atom inside another atom is part of it.
  const atoms = () => {
    const h = head()
    const all = [...h.querySelectorAll('.ph-scope-title, button, select, input, label, [role="status"], *')].filter((el) => {
      if (!seen(el)) return false
      if (el.matches('.ph-scope-title, button, select, input, label, [role="status"]')) return true
      return [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    })
    const set = [...new Set(all)]
    return set.filter((el) => !set.some((o) => o !== el && o.contains(el)))
  }
  const overlapsOf = (list) => {
    const out = []
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j]
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      if (ox > 0.5 && oy > 0.5) out.push(a.label + ' × ' + b.label + ' (' + Math.round(ox) + '×' + Math.round(oy) + ' px)')
    }
    return out
  }
  const gear = () => [...fr().querySelectorAll('.radio-scope-cell button[aria-expanded]')].find((b) => b.textContent.includes('⚙'))
  // The set-once controls, by their place (their names are in nine languages): G's and Z's sliders, and 3-D, pause and
  // the scroll direction, the first three buttons of the ⚙'s own before the look of a slow scope.
  const setOnce = () => {
    const g = fr().querySelector('.ph-scope-gear')
    return g ? [...g.querySelectorAll(':scope > label.ph-scope-gz input'), ...[...g.querySelectorAll(':scope > .ph-scope-btn')].slice(0, -1)] : []
  }
  window.__sh = {
    gear, setOnce,
    strip: () => ['.op-btn.monitor', '.op-btn.tune', '.op-btn.stop'].map((q) => { const e = fr().querySelector('.cockpit-txstrip ' + q); const b = e && box(e); return b ? [b.x, b.y, b.w, b.h].map((n) => Math.round(n * 10) / 10).join(',') : 'none' }).join(' '),
    row: () => {
      const list = atoms().map((el) => ({ label: label(el), ...box(el) }))
      const top = Math.max(...list.map((a) => a.y)), bottom = Math.min(...list.map((a) => a.y + a.h))
      const h = head()
      return { one: top < bottom, h: box(h).h, spans: Math.max(0, ...[...h.querySelectorAll('.ph-span')].map((g) => g.querySelectorAll('button').length)),
        hidef: [...h.querySelectorAll('.ph-scope-smeter > .ph-scope-btn[aria-pressed]')].some(seen), zb: !!h.querySelector('.zb-read') && seen(h.querySelector('.zb-read')),
        s: !!h.querySelector('.ph-scope-smeter-track') && seen(h.querySelector('.ph-scope-smeter-track')), mark: gear()?.querySelector('.ph-scope-gear-marks')?.textContent ?? '' }
    },
    open: () => ({ open: gear().getAttribute('aria-expanded') === 'true', setOnce: setOnce().filter(seen).length, src: [...fr().querySelectorAll('.ph-scope-gear .ph-scope-src')].some(seen), dyn: [...fr().querySelectorAll('.ph-scope-gear .ph-scope-dyn')].some(seen) }),
    push: (alarms) => globalThis.__push({ txAlarms: alarms }),
    alarmed: () => (fr().querySelector('.ch-txalarm-text') ? 1 : 0) + (fr().querySelector('.ch-txalarm-queue') ? 1 : 0),
    // The strip's sharing cells, and what an equal share of the same room would give each.
    share: () => {
      const st = fr().querySelector('.cockpit-txstrip'), w = (q) => st.querySelector(q)?.getBoundingClientRect().width ?? 0
      const alarm = w('.ch-txalarm'), read = w('.cockpit-txstrip-readout'), meters = w('.cockpit-txstrip-meters'), free = alarm + read + meters
      const grid = st.querySelector('.cockpit-txstrip-meters-grid'), gs = getComputedStyle(grid), gap = parseFloat(gs.columnGap)
      const cols = gs.gridTemplateColumns.split(' ').length, most = cols * ((21 * parseFloat(gs.fontSize) - gap) / 2) + (cols - 1) * gap
      const equal = Math.max(free / 3, (free - most) / 2)
      const ro = st.querySelector('.cockpit-txstrip-readout').getBoundingClientRect(), items = [...st.querySelectorAll('.cockpit-txstrip-readout .ph-txc-cell')]
      const igap = items.length ? parseFloat(getComputedStyle(items[0].parentElement).columnGap) || 0 : 0
      let used = 0
      const owed = []
      for (const it of items) { used += (owed.length ? igap : 0) + it.getBoundingClientRect().width; if (used > equal) break; owed.push(it) }
      const seenIn = (it) => { const b = it.getBoundingClientRect(); return b.top < ro.bottom - 4 && b.right <= ro.right + 1 }
      return { alarm, read, meters, equal, lost: owed.filter((it) => !seenIn(it)).map((it) => it.dataset.txc), shown: items.filter(seenIn).map((it) => it.dataset.txc).join(' '),
        controls: [...st.querySelectorAll('button')].filter((b) => seen(b) && !b.closest('.ch-txalarm, .cockpit-txstrip-meters')).map((b) => { const x = box(b); return [x.x, x.y, x.w].map((n) => Math.round(n * 2) / 2).join('/') }).join(' ') }
    },
    slack: () => {
      const h = head(), chips = h.querySelector('.radio-scope-tools').nextElementSibling, last = chips.lastElementChild.getBoundingClientRect()
      const cut = [...h.querySelectorAll('.ph-scope-title, .ph-scope-title .ph-scope-sub, [role="status"]')].filter((e) => e.scrollWidth > e.clientWidth + 1)
      return { idle: chips.getBoundingClientRect().right - last.right, cut: cut.map(label), hints: h.querySelectorAll('[role="status"]').length }
    },
    meters: () => {
      const cell = fr().querySelector('.cockpit-txstrip-meters'), cb = box(cell), next = cell.nextElementSibling && box(cell.nextElementSibling)
      const parts = [...cell.querySelectorAll('.ph-txmeter-label, .ph-txmeter-value, .ph-txmeter button')].filter(seen)
      const list = parts.map((el) => ({ label: label(el), ...box(el) }))
      return { n: list.length, overlaps: overlapsOf(list), cut: parts.filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0).map(label),
        outside: list.filter((a) => a.x < cb.x - 0.5 || a.x + a.w > cb.x + cb.w + 0.5 || (next && a.x + a.w > next.x + 0.5)).map((a) => a.label) }
    },
    ready: () => !!(fr() && head() && fr().querySelector('.op-btn.stop')),
    measure: () => {
      const h = head()
      const hb = box(h)
      const list = atoms().map((el) => ({ label: label(el), ...box(el) }))
      const overlaps = []
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j]
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        if (ox > 0.5 && oy > 0.5) overlaps.push(a.label + ' × ' + b.label + ' (' + Math.round(ox) + '×' + Math.round(oy) + ' px)')
      }
      const outside = list.filter((a) => a.x < hb.x - 0.5 || a.x + a.w > hb.x + hb.w + 0.5).map((a) => a.label)
      const cell = h.closest('.radio-scope-cell')
      const pic = [...cell.querySelectorAll('canvas')].filter(seen).map(box)
      const rows = new Set(list.map((a) => Math.round(a.y + a.h / 2))).size
      return { atoms: list.length, overlaps, outside, head: hb, cell: box(cell), pic, rows, span: !!h.querySelector('.ph-span'), tools: !!h.querySelector('.radio-scope-tools') }
    },
  }
  return 1
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-scopehead-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(size, route, rigScope, style = null, stored = {}) {
  // A profile of its own: pages open side by side, and a shared store would hand one page another's language and view.
  const { browserContextId } = await browser.call('Target.createBrowserContext', {})
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true, browserContextId })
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
  await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('tempo-theme','dark'); localStorage.setItem('nexus.locale', 'en'); localStorage.setItem('nexus-ui-scale-mode', '"100"'); localStorage.setItem('nexus.firstRunDismissed','1'); ${rigScope ? "localStorage.setItem('probe.rigScope','1');" : ''} for (const [k, v] of Object.entries(${JSON.stringify(stored)})) localStorage.setItem(k, v); 1`)
  await call('Page.navigate', { url: `${origin}/#${route}` })
  let ok = false
  for (let i = 0; i < 160 && !ok; i++) {
    await sleep(250)
    ok = await evaluate(`${HELPERS(route)} && window.__sh.ready()`).catch(() => false)
  }
  if (ok && style) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(style)}; document.head.appendChild(s); return 1 })()`)
  // The CI-V sweep's first frames arrive after the mount; the toolbar's badge and readout come with them.
  if (ok) await sleep(2500)
  return { ok, evaluate, call, close: () => browser.call('Target.disposeBrowserContext', { browserContextId }) }
}

const t0 = Date.now()
const reds = []
const red = (s) => { reds.push(s); console.log('RED ' + s) }
const out = []
let drew = 0
const r1 = (n) => Math.round(n * 10) / 10

// SCOPEHEAD_ONLY=laptop runs the one-row and keyed-meter checks alone (a working run: it says so, and exits 3 when green).
const LAPTOP_ONLY = process.env.SCOPEHEAD_ONLY === 'laptop'
for (const size of LAPTOP_ONLY ? [] : SIZES) for (const [view, route] of VIEWS) for (const [feed, rig] of FEEDS) {
  const p = await openPage(size, route, rig)
  try {
    const tag = `${size.name} (${css(size)}) ${view}, ${feed}`
    if (!p.ok) { red(`${tag}: the screen never drew`); continue }
    drew++
    const m = await p.evaluate('window.__sh.measure()')
    out.push({ size: size.name, view, feed, ...m })
    console.log(`${tag}: ${m.atoms} atoms on ${m.rows} line(s), row ${r1(m.head.w)}×${r1(m.head.h)}${m.span ? ', span in the row' : ''}${m.tools ? ', toolbar in the row' : ''}; picture ${m.pic.map((b) => `${r1(b.x)},${r1(b.y)} ${r1(b.w)}×${r1(b.h)}`).join(' · ') || 'none'}`)
    if (m.atoms < 2) red(`${tag}: the title row has ${m.atoms} atoms; the check sees nothing`)
    if (!m.pic.length) red(`${tag}: the scope drew no picture`)
    for (const o of m.overlaps) red(`${tag}: overlap ${o}`)
    if (m.outside.length) red(`${tag}: outside the row's width: ${m.outside.join(' · ')}`)
  } finally {
    await p.close()
  }
}

// THE CONTROL: the span group shrinking under its buttons again (#607's rule) must be caught by (a).
let caught = false
{
  const size = at(3840, 2160, 200)
  const p = await openPage(size, 'phone', true, '.radio-scope-cell .ph-scope-head .ph-span{flex:1 1 0!important;min-width:0!important;flex-wrap:nowrap!important}')
  try {
    if (p.ok) {
      const m = await p.evaluate('window.__sh.measure()')
      caught = m.overlaps.length > 0
      console.log(`CONTROL — the span group squeezed under its buttons: ${caught ? `caught (${m.overlaps.length} overlaps, e.g. ${m.overlaps[0]})` : 'NOT caught'}`)
    } else console.log('CONTROL — the screen never drew')
  } finally {
    await p.close()
  }
}

// ONE ROW ON A LAPTOP, and THE KEYED METERS (the header says what is checked).
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const REST = { smeterDb: 60, scopeRate: { speed: 'slow', sweepsPerSec: 1 }, ratedWatts: 100, paTempC: 41, txEnabled: true, atu: true, filterWidthHz: 500 }
const KEYED = { transmitting: true, rigKeyed: true, txEnabled: true, smeterDb: null, txPoW: 1480, ratedWatts: 1500, txAlc: 1, txAlcZone: 0.5, txSwr: 12.5, swrScaleVerified: true, txCompDb: 24, compLevel: 40, comp: true, paTempC: 104, atu: true }
const ICOM_OFF = { rigModel: 3073, rigConn: 'serial', icomNativeCat: false, baud: 115200, nativeScope: undefined }
const ROWS = [
  { name: 'Phone, the radio’s scope', route: 'phone', rig: true, minPic: 98, stored: {} },
  { name: 'CW, the radio’s scope', route: 'cw', rig: true, minPic: 112, stored: { 'nexus.cw.scopeView': 'rf', 'nexus.cw.rfSpan': 'band' } },
  { name: 'CW, the audio view', route: 'cw', rig: false, minPic: 112, stored: { 'probe.settings': JSON.stringify(ICOM_OFF) } },
]
const ROW_MAX = 34 // the row's buttons, 32 px, and rounding
const press = async (p, key, code, vk) => {
  for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}) })
  await sleep(120)
}
const rowReds = (m, r, row) => [
  ...(!r.one || r.h > ROW_MAX ? [`more than one row: ${r1(r.h)} px high`] : []),
  ...(!(m.pic[0]?.h >= row.minPic) ? [`the picture is ${r1(m.pic[0]?.h ?? 0)} px high, under ${row.minPic}`] : []),
  ...m.overlaps.map((o) => `overlap ${o}`),
  ...(m.outside.length ? [`outside the row's width: ${m.outside.join(' · ')}`] : []),
  ...(row.route === 'phone' && r.spans !== 9 ? [`${r.spans} span buttons in the row, not nine`] : []),
  // HiDef is the audio view's: an audio analysis, which does nothing to the radio's own sweep.
  ...(row.route === 'cw' && !((r.hidef || row.rig) && r.zb && r.s) ? [`not in the row: ${[['HiDef', r.hidef || row.rig], ['zero beat', r.zb], ['the S reading', r.s]].filter(([, on]) => !on).map(([n]) => n).join(', ')}`] : []),
]
const restStrip = {}
const jobs = []
for (const locale of LOCALES) for (const row of ROWS) jobs.push(async () => {
  const tag = `one row: ${FLOOR.name} ${locale} ${row.name}`
  const p = await openPage(FLOOR, row.route, row.rig, null, { 'nexus.locale': locale, 'probe.radio': JSON.stringify(REST), ...row.stored })
  try {
    if (!p.ok) { red(`${tag}: the screen never drew`); return }
    drew++
    const m = await p.evaluate('window.__sh.measure()'), r = await p.evaluate('window.__sh.row()'), strip = await p.evaluate('window.__sh.strip()')
    if (row.route === 'phone') restStrip[locale] = strip
    out.push({ size: FLOOR.name, view: row.name, locale, strip, ...m })
    console.log(`${tag}: row ${r1(m.head.h)} px, picture ${r1(m.pic[0]?.h ?? 0)} px, TX On · Tune · Stop TX ${strip}`)
    for (const x of rowReds(m, r, row)) red(`${tag}: ${x}`)
    if (r.mark) red(`${tag}: the ⚙ is marked "${r.mark}" with nothing changed`)
    // (f) by keyboard.
    if (!await p.evaluate('(() => { const g = window.__sh.gear(); g?.focus(); return document.activeElement === g && !!g })()')) { red(`${tag}: no ⚙ to focus`); return }
    await press(p, 'Enter', 'Enter', 13)
    await sleep(400)
    const o = await p.evaluate('window.__sh.open()')
    if (!o.open || o.setOnce !== 5) red(`${tag}: ⚙ ${o.open ? 'opened' : 'did not open'} by Enter with ${o.setOnce} of the 5 set-once controls`)
    if (!o.dyn || (row.rig && !o.src)) red(`${tag}: behind the ⚙ there is no ${!o.dyn ? '▲dB readout' : 'source badge'}`)
    const reached = new Set()
    for (let i = 0; i < 40 && reached.size < 5; i++) {
      await press(p, 'Tab', 'Tab', 9)
      const at = await p.evaluate('window.__sh.setOnce().indexOf(document.activeElement)')
      if (at >= 0) reached.add(at)
    }
    if (reached.size !== 5) red(`${tag}: Tab from the ⚙ reaches ${reached.size} of the 5 set-once controls`)
    const after = await p.evaluate('window.__sh.strip()')
    if (after !== strip) red(`${tag}: opening the ⚙ moved TX On · Tune · Stop TX: ${strip} -> ${after}`)
    // (g) changed, then closed.
    await p.evaluate('(() => { for (const b of window.__sh.setOnce().filter((e) => e.tagName === "BUTTON")) b.click(); return 1 })()')
    await sleep(300)
    await p.evaluate('(() => { window.__sh.gear().click(); return 1 })()')
    await sleep(500)
    const r2 = await p.evaluate('window.__sh.row()'), m2 = await p.evaluate('window.__sh.measure()')
    if (r2.mark !== '⏸◭↑') red(`${tag}: paused, in 3-D and scrolling up, the closed ⚙ shows "${r2.mark}"`)
    for (const x of rowReds(m2, r2, row)) red(`${tag}, marked: ${x}`)
  } finally { await p.close() }
})
const pool = async (list) => { let i = 0; await Promise.all(Array.from({ length: 4 }, async () => { while (i < list.length) await list[i++]() })) }
await pool(jobs)
const meterReds = (m) => [
  ...(m.n < 10 ? [`${m.n} names and readings; five meters have ten`] : []),
  ...m.overlaps.map((o) => `overlap ${o}`),
  ...(m.cut.length ? [`cut: ${m.cut.join(' · ')}`] : []),
  ...(m.outside.length ? [`outside the meters' cell: ${m.outside.join(' · ')}`] : []),
]
await pool(LOCALES.flatMap((locale) => [FLOOR, FHD_150].map((size) => async () => {
  const tag = `keyed meters: ${size.name} (${css(size)}) ${locale} Phone`
  const p = await openPage(size, 'phone', true, null, { 'nexus.locale': locale, 'probe.radio': JSON.stringify(KEYED) })
  try {
    if (!p.ok) { red(`${tag}: the screen never drew`); return }
    drew++
    const m = await p.evaluate('window.__sh.meters()'), strip = await p.evaluate('window.__sh.strip()')
    out.push({ size: size.name, view: 'keyed', locale, strip, ...m })
    console.log(`${tag}: ${m.n} names, readings and buttons, ${m.overlaps.length} overlaps, TX On · Tune · Stop TX ${strip}`)
    for (const x of meterReds(m)) red(`${tag}: ${x}`)
    // Keyed, the strip draws TX On as a lamp of the same place; what is compared is where the three stand.
    if (size === FLOOR && restStrip[locale] && strip !== restStrip[locale]) red(`${tag}: keying moved TX On · Tune · Stop TX: ${restStrip[locale]} -> ${strip}`)
  } finally { await p.close() }
})))
// PHONE'S STRIP, ALARMS UP AND NONE.
const ALARM = (id, text) => ({ id, text, radioId: 1, radioName: 'IC-7300', atMs: Date.UTC(2026, 11, 21, 14, 22, 33) })
const ALARMS = [[], [ALARM(1, 'The radio did not confirm the unkey')], [ALARM(1, 'The radio did not confirm the unkey'), ALARM(2, 'High SWR')]]
const STRIP_SIZES = [FHD_150, FLOOR, at(1440, 900, 100), at(1600, 900, 100), FHD, QHD]
const STRIP_RADIO = { ...KEYED, transmitting: false, rigKeyed: false, smeterDb: 12, txEmissionMhz: 14.285 }
/** The alarm rows on one page at one size; its reds. */
const alarmRows = async (p, size) => {
  await p.call('Emulation.setDeviceMetricsOverride', metrics(size))
  const found = []
  let rest = null
  for (const [n, alarms] of ALARMS.entries()) {
    await p.evaluate(`window.__sh.push(${JSON.stringify(alarms)})`)
    let up = -1
    for (let i = 0; i < 60 && up !== n; i++) { await sleep(150); up = await p.evaluate('window.__sh.alarmed()') }
    if (up !== n) { found.push(`${n} alarm(s) pushed, ${up} drawn`); continue }
    await sleep(500)
    const s = await p.evaluate('window.__sh.share()'), m = await p.evaluate('window.__sh.meters()')
    found.push(...meterReds(m).map((x) => `${n} alarm(s): ${x}`))
    if (n && s.alarm < s.equal - 1) found.push(`${n} alarm(s): the alarm cell is ${r1(s.alarm)} px, under its equal share of ${r1(s.equal)}`)
    if (!n && s.lost.length) found.push(`the readout lost ${s.lost.join(', ')} (${r1(s.read)} px; its equal share is ${r1(s.equal)})`)
    if (!n) rest = s
    else if (rest && s.controls !== rest.controls) found.push(`${n} alarm(s) moved a control: ${rest.controls} -> ${s.controls}`)
    out.push({ size: size.name, view: 'strip', alarms: n, ...s })
  }
  return found
}
await pool(LOCALES.flatMap((locale) => [false, true].map((vox) => async () => {
  const tag = `alarms: ${locale}${vox ? ' VOX' : ''} Phone`
  const p = await openPage(FLOOR, 'phone', true, null, { 'nexus.locale': locale, 'probe.radio': JSON.stringify({ ...STRIP_RADIO, vox }) })
  try {
    if (!p.ok) { red(`${tag}: the screen never drew`); return }
    drew++
    const k = await p.evaluate('window.__sh.slack()')
    if (k.cut.length && k.idle > 1) red(`${tag}: ${r1(k.idle)} px idle by the RF / Audio buttons while cut: ${k.cut.join(' · ')}`)
    if (locale === 'en' && (k.cut.length || k.hints !== 1)) red(`${tag}: with ${k.hints} hint(s) up, cut: ${k.cut.join(' · ')}`)
    for (const size of STRIP_SIZES) for (const x of await alarmRows(p, size)) red(`${tag} ${size.name} (${css(size)}): ${x}`)
    console.log(`${tag}: ${STRIP_SIZES.length} windows read`)
  } finally { await p.close() }
})))
// Their controls.
const control = async (what, size, route, style, stored, reads) => {
  const p = await openPage(size, route, true, style, stored)
  try {
    const found = p.ok ? await reads(p) : []
    console.log(`CONTROL — ${what}: ${found.length ? `caught (${found[0]})` : 'NOT caught'}`)
    if (!found.length) red(`CONTROL: ${what} was not caught`)
  } finally { await p.close() }
}
await control('the row’s shortening parts at their full width', FLOOR, 'cw', '.radio-scope-cell .ph-scope-head > *, .radio-scope-cell .ph-scope-head > .ph-scope-palette > *{flex:none!important;max-width:none!important}', { 'nexus.locale': 'ru', 'probe.radio': JSON.stringify(REST), ...ROWS[1].stored },
  async (p) => rowReds(await p.evaluate('window.__sh.measure()'), await p.evaluate('window.__sh.row()'), ROWS[1]).filter((x) => x.startsWith('more than one row')))
await control('the meters’ columns with no floor, at an equal share', FLOOR, 'phone', '.cockpit-txstrip-meters{flex:1 1 0!important;--txstrip-meters-col-floor:0!important}.cockpit-txstrip-readout,.ch-txalarm{flex:1 1 0!important}', { 'probe.radio': JSON.stringify(KEYED) },
  async (p) => meterReds(await p.evaluate('window.__sh.meters()')).filter((x) => x.startsWith('overlap')))
await control('the alarm cell held at its floor while an alarm is up', FLOOR, 'phone', '.ch-txalarm{flex-grow:0!important}', { 'probe.radio': JSON.stringify(STRIP_RADIO) },
  async (p) => (await alarmRows(p, FLOOR)).filter((x) => x.includes('the alarm cell is')))
await control('the readout capped short of its items', QHD, 'phone', '.cockpit-txstrip-readout{max-width:10em!important}', { 'probe.radio': JSON.stringify(STRIP_RADIO) },
  async (p) => (await alarmRows(p, QHD)).filter((x) => x.includes('the readout lost')))

if (process.env.SCOPEHEAD_OUT) await writeFile(process.env.SCOPEHEAD_OUT, JSON.stringify(out, null, 1))
await browser.close?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true }).catch(() => {})
if (!drew) { console.log('scopehead: ERROR no screen drew'); process.exit(2) }
if (!caught) red('CONTROL: the span group squeezed under its buttons was not caught — check (a) cannot fail')
console.log(reds.length ? `scopehead: FAIL — ${reds.length} red` : `scopehead: PASS — ${drew} screens, the control caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
if (LAPTOP_ONLY && !reds.length) { console.log('scopehead: PARTIAL — SCOPEHEAD_ONLY=laptop left the size sweep out'); process.exit(3) }
process.exit(reds.length ? 1 : 0)
