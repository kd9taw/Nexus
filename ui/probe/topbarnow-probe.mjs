// The shell's bars through transmit, in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop topbarnow`.
//
// STOP TX NEVER MOVES, and the global bar and its second row are above every cockpit: chrome that changes height moves
// the whole cockpit, Stop TX with it. The top bar this replaces once did exactly that: it carried the now-bar as its last
// group, on its first line where the group's own content width fit and on a second line where it did not, so at
// 1920×1080 at 150 % OS scaling the TX/RX sign's "TX" let it fit and "RX" did not, and every transmit moved the cockpit
// and Stop TX 18.9 px (found 2026-11-12, in 1.24.0). The NOW chips are now in the global bar's one line, and what is on
// that line is the bar's fit level (shell/useBarFit): a level may change with the radio's state; the height may not.
//
// The probe serves the REAL app (index.html, App, every cockpit) with src/api.ts swapped for probe/waterfalls-api.ts, as
// alarmcell-probe does, with a snapshot it can push live. On FT, Phone, CW and the Logbook (whose Stop TX is the second
// row's), on the supported screens and OS scalings (operator ruling 2026-11-11: 1366×768 to 4K at 100-200 %;
// probe/sizes.mjs `at()`, the window is the screen over the scaling at that device pixel ratio, the app at its own fit)
// and on the redesign's ultra-wides (3440×1440, 3840×1600, 5120×2160), it steps the radio through idle, TX enabled,
// transmitting, tuning, a QSO recording, CAT lost and idle again, with the NOW chips empty and with all three feed pills
// up, and asserts: the chrome's height (bar + row), the cockpit's top and every Stop TX on screen stand where they stood
// at the first state of that window, to 0.5 px, and the NOW chips (or the button they fold into) are drawn whole, inside
// the bar and the window. Across the two chip contents, the same: the chips may never decide the chrome's height.
//
// THE CONTROL, run every time: a planted bar whose height does follow the radio (the TX lamp given a line of its own
// while transmitting). There transmitting must move the cockpit; if it does not, the check cannot fail and the probe says
// so instead of passing.
//
// THE SHARED LOG'S PILL: a third NOW-chip content adds a Client's lane (two contacts waiting) to the three feeds, so the
// pill is drawn and held to everything above. Wherever the chips are in the line, the pill must be drawn whole and never
// over a transmit control or Stop TX. And it must not change on the air: on each view, at the first size, while
// transmitting, the lane's answer changes (seven waiting) and the pill must still say two after the overview has been
// asked again; back on receive it must catch up. Its CONTROLS: the same change without transmitting must reach the pill
// (the check can see a change), and the pill moved over Stop TX must be caught as over it.
//
// TOPBARNOW_SIZES ("1920x1080@150,1366x768@100") and TOPBARNOW_VIEWS ("operate,cw") narrow a local run.
//
// exit: 0 every case holds · 1 a red, or a control that could not fail · 2 a page never drew
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { at } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__topbarnow-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** [screen w, screen h, OS scaling %] — every supported screen (the 2026-11-11 ruling). */
const ALL_SIZES = [[1366, 768, 100], [1366, 768, 125], [1366, 768, 150], [1366, 768, 175], [1440, 900, 150],
  [1920, 1080, 100], [1920, 1080, 125], [1920, 1080, 150], [1920, 1080, 175], [2560, 1440, 100], [2560, 1440, 150],
  [3840, 2160, 150], [3840, 2160, 200], [3440, 1440, 100], [3840, 1600, 100], [5120, 2160, 100]]
const pick = process.env.TOPBARNOW_SIZES?.split(',').map((s) => s.match(/^(\d+)x(\d+)@(\d+)$/).slice(1).map(Number))
const SIZES = pick ?? ALL_SIZES
/** As the webview sees OS scaling (probe/sizes.mjs): the CSS window is the screen over the scale, at that device pixel ratio. */
const win = ([sw, sh, pct]) => { const s = at(sw, sh, pct); return { w: s.w, h: s.h, dpr: s.scale, name: `${sw}×${sh} @${pct} %` } }
const VIEWS = process.env.TOPBARNOW_VIEWS?.split(',') ?? ['operate', 'phone', 'cw', 'logbook']

const IDLE = { transmitting: false, rigKeyed: false, txEnabled: false, tuning: false, txBusyReason: null, qsoRecording: false, catOk: true }
const STEPS = [
  ['idle', IDLE],
  ['TX enabled', { txEnabled: true }],
  ['transmitting', { transmitting: true, rigKeyed: true }],
  ['back to receive', { transmitting: false, rigKeyed: false }],
  ['tuning', { tuning: true, txBusyReason: 'tune' }],
  ['a QSO recording', { tuning: false, txBusyReason: null, qsoRecording: true }],
  ['CAT lost', { qsoRecording: false, catOk: false }],
  ['idle again', IDLE],
]
const FEED = (state, lastEventSecs) => ({ enabled: true, state, lastEventSecs })
/** The now-bar's two contents: no feeds (the stub's), and the three feed pills up, one of them retrying. */
const THREE_FEEDS = { cluster: FEED('live', 12), phoneCluster: FEED('reconnecting', 245), pskr: FEED('live', 3), phoneClusterHost: 'dxc.example.net +2', phoneSpotsSeen: 4, clusterViaOtherWindow: false }
/** A Client's lane, connected, with `waiting` contacts not yet at the station. */
const LANE = (waiting) => ({ role: 'client', station: 'probe', waiting, refused: 0, unavailable: null, lane: true, connected: true, sentBack: 0 })
/** The now-bar's contents: no feeds (the stub's), the three feed pills up with one retrying, and those with the shared
 *  log's pill. Each is [name, feed health, shared-log overview]. */
const NOWBARS = [
  ['empty', null, null],
  ['three feeds', THREE_FEEDS, null],
  ['shared log', THREE_FEEDS, LANE(2)],
]
/** How long the pill takes to ask again (features/sharedLogStatus.tsx EVERY_MS), with room. */
const ASK_AGAIN_MS = 6500
// The control: a bar whose height follows the radio — the TX lamp takes a whole line of the bar while transmitting.
const STATE_SIZED = '.shell-bar > .txrx-indicator.tx{flex:0 0 100%!important}'

const realSrc = await readFile(REAL_API, 'utf8')
let stubSrc = await readFile(STUB_SRC, 'utf8')
stubSrc = stubSrc.replace('export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
  `const __subs: any[] = []
;(globalThis as any).__push = (radio: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`)
  .replace('export async function getFeedHealth(): Promise<any> { return null }', 'export async function getFeedHealth(): Promise<any> { return (globalThis as any).__feed ?? null }')
if (!stubSrc.includes('__push') || !stubSrc.includes('__feed')) throw new Error('topbarnow-probe: the stub no longer has the snapshot subscriber or the feed health to patch')
stubSrc += "\nexport async function sharedLogOverview(): Promise<any> { return (globalThis as any).__sharedLog ?? {} }"
stubSrc += "\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\nexport async function getVoiceMessages(): Promise<any> { return [] }\n"
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`).join('\n')
const swap = {
  name: 'topbarnow-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

const MEASURE = `(() => {
  const bar = document.querySelector('.shell-bar'), row = document.querySelector('.shell-row')
  if (!bar || !document.documentElement.getAttribute('data-viewport')) return null
  // Not before the app has published this window's size (see alarmcell-probe's MEASURE): a layout the app never paints.
  const d = document.documentElement, z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
  const vw = parseFloat(d.style.getPropertyValue('--vw-eff')), vh = parseFloat(d.style.getPropertyValue('--vh-eff'))
  if (!Number.isFinite(vw) || !Number.isFinite(vh) || Math.abs(vw * z - innerWidth) > 1 || Math.abs(vh * z - innerHeight) > 1) return null
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const r1 = (v) => Math.round(v * 10) / 10
  const b = bar.getBoundingClientRect()
  const main = [...document.querySelectorAll('main')].find(vis)
  const stops = [...document.querySelectorAll('button')].filter((e) => vis(e) && /^stop tx$/i.test(e.textContent.trim()))
    .map((e) => { const r = e.getBoundingClientRect(); return [r1(r.left), r1(r.top)] })
  const slot = bar.querySelector('.shell-now')
  // Every word of the now-bar: each of its parts drawn, its text not cut inside it, inside the now-bar's box, the bar and
  // the window.
  let cut = null, line = null
  if (slot) {
    const s = slot.getBoundingClientRect()
    line = r1(s.top - b.top)
    // In the line: every chip. Folded: the one button that opens them.
    const parts = [...slot.querySelectorAll(':scope > .now-bar > *, :scope > .shell-now-btn')].filter((e) => !e.classList.contains('nb-label'))
    cut = parts.filter((e) => {
      const r = e.getBoundingClientRect()
      return !(r.width > 0 && r.height > 0 && e.scrollWidth <= e.clientWidth + 1 && r.left >= s.left - 0.5 && r.right <= s.right + 0.5 &&
        r.top >= s.top - 0.5 && r.bottom <= s.bottom + 0.5 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && r.bottom <= b.bottom + 0.5 && r.right <= innerWidth + 0.5)
    }).map((e) => '"' + e.textContent.trim().slice(0, 30) + '"')
  }
  return { vp: d.getAttribute('data-viewport'), zoom: z, fit: bar.dataset.fit, bar: r1(b.height + (row ? row.getBoundingClientRect().height : 0)), main: main ? r1(main.getBoundingClientRect().top) : null,
    stops, now: !!slot, line, cut, ind: bar.querySelector('.txrx-indicator')?.textContent ?? null, pill: pill() }
  // The shared log's pill where it is drawn in the line: its words, whether it is whole, and every transmit control or
  // Stop TX it overlaps. Null where it is not in the line (folded behind the Now button, or no shared log).
  function pill() {
    const e = slot && slot.querySelector(':scope > .now-bar > .nb-sharedlog')
    if (!e || !vis(e)) return null
    const r = e.getBoundingClientRect()
    const tx = [...document.querySelectorAll('.shell-tx button, .op-btn.stop, button')].filter((x) => vis(x) &&
      (x.closest('.shell-tx') || /^stop tx$/i.test(x.textContent.trim())))
    const over = tx.filter((x) => { const q = x.getBoundingClientRect(); return r.left < q.right - 0.5 && r.right > q.left + 0.5 && r.top < q.bottom - 0.5 && r.bottom > q.top + 0.5 })
      .map((x) => x.textContent.trim().slice(0, 20))
    return { text: e.textContent.trim(), whole: e.scrollWidth <= e.clientWidth + 1, over }
  }
})()`

await writeFile(STUB_API, '// generated by ui/probe/topbarnow-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-topbarnow-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(route, feed, first, sharedLog = null) {
  // A window of its own: the only tab of its window is the visible one, so its animation frames run.
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const size = (s) => call('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.dpr, mobile: false })
  await size(first)
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  const ls = { 'nexus.workspace': 'dx', 'tempo-theme': 'dark', 'nexus-ui-scale-mode': 'auto', 'nexus.locale': 'en' }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await call('Page.enable', {})
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `globalThis.__feed = ${JSON.stringify(feed)}; globalThis.__sharedLog = ${JSON.stringify(sharedLog)}` })
  await call('Page.navigate', { url: `${origin}/#${route}` })
  return { evaluate, size, close: () => browser.call('Target.closeTarget', { targetId }) }
}
async function settle(p) {
  let last = null
  for (let i = 0; i < 120; i++) {
    await sleep(i < 2 ? 150 : 80)
    const m = await p.evaluate(MEASURE).catch(() => null)
    if (!m) continue
    const k = JSON.stringify(m)
    if (k === last) return m
    last = k
  }
  return last ? JSON.parse(last) : null
}
const fmt = (m) => `chrome ${m.bar}, fit ${m.fit}, cockpit ${m.main}, Stop TX ${JSON.stringify(m.stops)}, NOW at +${m.line} [${m.ind}]`

/** One view with one now-bar content: every size, every radio state. Rows: [size name, step, measure]. */
async function sweep(route, [nbName, feed, sharedLog], sizes, css) {
  const wins = sizes.map(win)
  const p = await openPage(route, feed, wins[0], sharedLog)
  const rows = []
  try {
    if (!(await settle(p))) return [{ route, nbName, error: 'the global bar never drew' }]
    if (!(await p.evaluate(`globalThis.__push(${JSON.stringify(IDLE)})`))) return [{ route, nbName, error: 'no snapshot subscriber' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    for (const s of wins) {
      await p.size(s)
      await settle(p)
      for (const [step, radio] of STEPS) {
        await p.evaluate(`globalThis.__push(${JSON.stringify(radio)})`)
        const m = await settle(p)
        rows.push({ route, nbName, size: s.name, step, m, error: m ? null : `no measurement at "${step}"` })
      }
    }
  } finally { await p.close() }
  return rows
}

/** The pill's words at three moments on one page: before, after the lane's answer changed while `keyed` (transmitting
 *  or not), and after the radio is back on receive. A window where the pill is in the line (the widest screen). */
async function pillWords(route, keyed, css) {
  const s = win([3440, 1440, 100])
  const p = await openPage(route, THREE_FEEDS, s, LANE(2))
  const words = async () => (await settle(p))?.pill?.text ?? null
  try {
    if (!(await settle(p))) return { error: 'the global bar never drew' }
    await p.evaluate(`globalThis.__push(${JSON.stringify(IDLE)})`)
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    await sleep(ASK_AGAIN_MS)
    const before = await words()
    const m = await settle(p)
    if (keyed) await p.evaluate(`globalThis.__push(${JSON.stringify({ transmitting: true, rigKeyed: true })})`)
    await p.evaluate(`globalThis.__sharedLog = ${JSON.stringify(LANE(7))}; 1`)
    await sleep(ASK_AGAIN_MS * 2)
    const during = await words()
    await p.evaluate(`globalThis.__push(${JSON.stringify({ transmitting: false, rigKeyed: false })})`)
    await sleep(ASK_AGAIN_MS)
    const after = await words()
    return { before, during, after, over: m?.pill?.over ?? null }
  } finally { await p.close() }
}
const moved = (a, b) => Math.max(Math.abs(a.bar - b.bar), Math.abs((a.main ?? 0) - (b.main ?? 0)),
  a.stops.length !== b.stops.length ? Infinity : 0, ...a.stops.map((s, i) => Math.max(Math.abs(s[0] - b.stops[i][0]), Math.abs(s[1] - b.stops[i][1]))))

let code = 0
try {
  // One page first, given up to a minute: the dev server compiles the app on its first request, and under load that
  // outlasts a page's settle, so the four workers' first pages all said "never drew" while every later one drew.
  {
    const p = await openPage(VIEWS[0], null, win(SIZES[0]))
    try { for (let i = 0; i < 6 && !(await settle(p)); i++); } finally { await p.close() }
  }
  const jobs = VIEWS.flatMap((v) => NOWBARS.map((n) => [v, n]))
  const all = []
  const worker = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) all.push(...await sweep(j[0], j[1], SIZES)) }
  await Promise.all([worker(), worker(), worker(), worker()])
  let reds = 0
  for (const route of VIEWS) {
    for (const s of SIZES.map(win)) {
      const rows = all.filter((r) => r.route === route && (r.size === s.name || r.error))
      for (const r of rows.filter((x) => x.error)) { console.error(`topbarnow-probe: ${route} ${r.nbName} ${r.size ?? ''}: ${r.error}`); code = 2 }
      const ok = rows.filter((r) => !r.error && r.size === s.name)
      if (!ok.length) continue
      const base = ok[0]
      console.log(`topbarnow-probe: ${route} at ${s.name} (${s.w}×${s.h}, ${base.m.vp}, zoom ${base.m.zoom}): ${fmt(base.m)}`)
      if (!base.m.now) { console.error(`topbarnow-probe: RED ${route} at ${s.name} — the NOW chips are not in the global bar`); reds++ }
      for (const r of ok) {
        const d = moved(base.m, r.m)
        const at = `${route} at ${s.name}, now-bar ${r.nbName}, ${r.step}`
        if (d > 0.5) { console.error(`topbarnow-probe: RED ${at} — moved ${Number.isFinite(d) ? Math.round(d * 10) / 10 : 'a Stop TX appeared/vanished'} px from ${base.nbName}/${base.step}: ${fmt(base.m)} → ${fmt(r.m)}`); reds++ }
        if (r.m.cut?.length) { console.error(`topbarnow-probe: RED ${at} — now-bar words cut: ${r.m.cut.join(', ')}`); reds++ }
        if (r.m.pill && !r.m.pill.whole) { console.error(`topbarnow-probe: RED ${at} — the shared log's pill is cut: "${r.m.pill.text}"`); reds++ }
        if (r.m.pill?.over.length) { console.error(`topbarnow-probe: RED ${at} — the shared log's pill is over ${r.m.pill.over.join(', ')}`); reds++ }
      }
    }
  }
  // The pill must be in the line somewhere, or none of its checks could fail.
  const drawn = all.filter((r) => !r.error && r.nbName === 'shared log' && r.m.pill).length
  console.log(`topbarnow-probe: the shared log's pill in the line in ${drawn} rows`)
  if (!drawn) { console.error('topbarnow-probe: RED the shared log\'s pill was never in the line: its checks cannot fail'); reds++ }
  // On the air the pill keeps its words; on receive it catches up.
  for (const route of VIEWS) {
    const w = await pillWords(route, true)
    console.log(`topbarnow-probe: ${route}, the shared log's pill through an over: ${JSON.stringify(w)}`)
    if (w.error) { console.error(`topbarnow-probe: ${route} pill: ${w.error}`); code = 2; continue }
    if (!w.before || w.during !== w.before) { console.error(`topbarnow-probe: RED ${route} — the shared log's pill changed on the air: "${w.before}" → "${w.during}"`); reds++ }
    if (!w.after || w.after === w.before) { console.error(`topbarnow-probe: RED ${route} — the shared log's pill never caught up after the over: "${w.after}"`); reds++ }
  }
  {
    // CONTROLS: the same change on receive reaches the pill; the pill moved over Stop TX is caught over it.
    const route = VIEWS.includes('logbook') ? 'logbook' : VIEWS[0]
    const c = await pillWords(route, false)
    const changed = c.before && c.during && c.during !== c.before
    console.log(`topbarnow-probe: CONTROL ${route}, the lane's answer changed on receive: ${JSON.stringify(c)}${changed ? ' (caught)' : ''}`)
    if (!changed) { console.error('topbarnow-probe: CONTROL FAILED — a change on receive never reached the pill; the on-air check cannot fail'); code = code || 1 }
    const onStop = await pillWords(route, false, '.nb-sharedlog{position:fixed!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;z-index:99999!important}')
    console.log(`topbarnow-probe: CONTROL ${route}, the pill planted over the whole window: over ${JSON.stringify(onStop.over)}${onStop.over?.length ? ' (caught)' : ''}`)
    if (!onStop.over?.length) { console.error('topbarnow-probe: CONTROL FAILED — a pill over Stop TX was not seen over it; the check cannot fail'); code = code || 1 }
  }
  if (reds) code = code || 1
  const n = all.filter((r) => !r.error).length
  console.log(`topbarnow-probe: ${n} rows (${VIEWS.length} views × ${NOWBARS.length} now-bars × ${SIZES.length} sizes × ${STEPS.length} states), ${reds} red`)
  // THE CONTROL: a bar whose height follows the radio must move the cockpit when the radio transmits.
  if (!pick || pick.some(([w, h, p]) => w === 1920 && h === 1080 && p === 150)) {
    const rows = await sweep('operate', NOWBARS[0], [[1920, 1080, 150]], STATE_SIZED)
    const ok = rows.filter((r) => !r.error)
    const d = ok.length ? Math.max(...ok.map((r) => moved(ok[0].m, r.m))) : 0
    console.log(`topbarnow-probe: CONTROL operate at 1920×1080 @150 %, a bar sized by the radio's state: ${ok.map((r) => `${r.step} ${fmt(r.m)}`).join('; ')} — moves ${Math.round(d * 10) / 10} px${d > 0.5 ? ' (caught)' : ''}`)
    if (!(d > 0.5)) { console.error('topbarnow-probe: CONTROL FAILED — with the lamp on a line of its own transmitting did not move the cockpit; the check cannot fail'); code = code || 1 }
  }
  if (code === 0) console.log(`topbarnow-probe: PASS — the chrome's height, the cockpit's top and Stop TX stand still through idle, transmit, tune, recording and CAT lost, with empty and busy NOW chips, drawn whole, on ${VIEWS.join(', ')} at ${SIZES.map((s) => win(s).name).join(', ')}; a bar sized by the radio's state moves them (control)`)
  process.exitCode = code
} finally {
  await browser.stop(); await server.close(); await rm(cacheDir, { recursive: true, force: true }); await rm(STUB_API, { force: true })
}
