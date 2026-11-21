// FT's transmit strip's lines in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop ftline`.
//
// FT's transmit strip (OperateQsoStrip, `.cockpit-ftstrip`) is fixed cells on explicit lines: how many lines, and which
// cells stand on each, is a function of the frame's width alone (one line from md at T1, two below it and at sm, three
// at xs). It replaced a wrapping row whose words moved Stop TX, and whose empty alarm cell (1.24.0) stood before the
// next-over box and pushed it ~620 px in at 2560x1440 (operator report).
//
// The probe serves the REAL app (index.html, App, OperateCockpit) with src/api.ts swapped for probe/waterfalls-api.ts,
// as alarmcell-probe does, on the supported screens (probe/sizes.mjs: 1366×768, 1440×900, 1920×1080 and 2560×1440),
// each at the app's 65, 100 and 175 % with the dashboard rail off and on, and asserts, with no alarm, with an alarm,
// and with a contact's words filled in:
//   (a) every line starts at the strip's content edge (its left border and padding), to 1 px;
//   (b) line 1 opens with the ARM cell: the note cell is never ahead of it;
//   (c) Stop TX is wholly inside the window and topmost at its centre, and with an alarm up the note cell's words are
//       on screen and topmost (scrolled to, as alarmcell-probe judges them, where the strip scrolls);
//   (d) the strip's line count is the same in every state at a size, and Stop TX's box does not move (0.5 px);
//   (e) every cell stands whole inside the strip (a line too long for its width is a T1 set too low).
// FTLINE_OUT=<file> writes every row's geometry for a before/after diff.
// FTLINE_T1=1 instead measures T1: in all nine languages, the width the one-line md form needs (line 1's cells at
// their own widths, the note at its 12em floor, the gaps, the strip's and its box's padding), and prints it with 2 %.
//
// THE CONTROL, run every time: the note cell planted first on line 1 and growing (`order: -1`) at 2560x1440 100 %.
// (b) must then catch it; if it does not, the probe says so instead of passing.
//
// exit: 0 every case holds · 1 a red, or a control that could not fail · 2 a page never drew its strip
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, LAPTOP, MID, QHD } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__ftline-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SCALES = process.env.FTLINE_SCALES ? process.env.FTLINE_SCALES.split(',') : ['65', '100', '175']
const SIZES = process.env.FTLINE_SIZES ? process.env.FTLINE_SIZES.split(',').map((s) => s.split('x').map(Number)) : [LAPTOP, MID, FHD, QHD].map((z) => [z.w, z.h])
const ALARM = { id: 1, text: 'High SWR: 3.2:1 — transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: Date.UTC(2026, 10, 8, 14, 22, 33) }
// The note cell first on line 1, ahead of the ARM cell, growing into its room.
const PLANT = '.cockpit-ftstrip .ftstrip-note { order: -1 !important; flex: 1 1 0% !important }'
const CONTROL = ['100', true, [QHD.w, QHD.h]]
/** A contact with every word of the strip's first lines filled: AUTO-CQ, a long state, a portable call and a report. */
const RUN = { state: 'AwaitRR73', dxcall: 'VP2V/JA1XYZ', rxReport: -12, running: true, cqRunning: true, txNow: 'VP2V/KD9TAW/QRP JA1XYZ/P RR73', txCount: 12, stalled: false, watchdogStopped: false }

const realSrc = await readFile(REAL_API, 'utf8')
let stubSrc = await readFile(STUB_SRC, 'utf8')
stubSrc = stubSrc.replace('export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
  `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`)
stubSrc += "\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\n"
if (!stubSrc.includes('__push')) throw new Error('ftline-probe: the stub no longer has the snapshot subscriber to patch')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`).join('\n')
const swap = {
  name: 'ftline-probe-api', enforce: 'pre',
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
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const strip = [...document.querySelectorAll('.cockpit-ftstrip')].find(vis)
  if (!strip || !document.documentElement.getAttribute('data-viewport')) return null
  // Not before the app has published this window's size (alarmcell-probe's MEASURE says why).
  const d = document.documentElement, z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
  const vw = parseFloat(d.style.getPropertyValue('--vw-eff')), vh = parseFloat(d.style.getPropertyValue('--vh-eff'))
  if (!Number.isFinite(vw) || !Number.isFinite(vh) || Math.abs(vw * z - innerWidth) > 1 || Math.abs(vh * z - innerHeight) > 1) return null
  const stop = strip.querySelector('[data-stop-control="stop-tx"]'), arm = strip.querySelector('[data-cell="arm"]')
  // At lg the note shares the message's cell and is drawn only while there is a note.
  const note = strip.querySelector('.ftstrip-note')
  if (!stop || !arm || !vis(stop)) return null
  const r1 = (v) => Math.round(v * 10) / 10
  const box = (e) => { const r = e.getBoundingClientRect(); return [r1(r.left), r1(r.top), r1(r.width), r1(r.height)] }
  const s = strip.getBoundingClientRect(), cs = getComputedStyle(strip), sz = s.width / strip.offsetWidth
  const edge = s.left + ((parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0)) * sz
  const end = s.right - ((parseFloat(cs.borderRightWidth) || 0) + (parseFloat(cs.paddingRight) || 0)) * sz
  const lines = [...strip.querySelectorAll(':scope > .ftstrip-line')]
  // Where each line starts: its leftmost drawn cell.
  const starts = lines.map((l) => r1(Math.min(...[...l.children].filter(vis).map((c) => c.getBoundingClientRect().left))))
  const sr = stop.getBoundingClientRect()
  const top = (r) => { const x = r.left + r.width / 2, y = r.top + r.height / 2
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return 'off-window'
    const hit = document.elementFromPoint(x, y); return hit && (hit === stop || stop.contains(hit)) ? 'ok' : 'covered by ' + (hit?.className?.toString?.() || hit?.tagName || 'nothing').slice(0, 40) }
  const ctl = {}
  for (const c of strip.querySelectorAll('[data-cell]')) ctl[c.getAttribute('data-cell')] = box(c)
  const cut = [...strip.querySelectorAll('[data-cell]')].filter((c) => { const r = c.getBoundingClientRect(); return r.width > 0 && (r.right > end + 0.5 || r.right > innerWidth + 0.5) }).map((c) => c.getAttribute('data-cell'))
  const w = note?.getAttribute('data-level') === 'alarm' ? note.querySelector('.ftstrip-note-words') : null
  let words = null
  if (w) {
    let sc = strip; while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement
    const saved = sc ? sc.scrollTop : null
    const look = () => { const r = w.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2
      const hit = r.width > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null
      return { r, seen: !!(hit && w.contains(hit)) } }
    let L = look(); const first = L.seen
    if (!L.seen && sc) { const max = sc.scrollHeight - sc.clientHeight; for (let p = 0; p <= max + 5 && !L.seen; p += 6) { sc.scrollTop = Math.min(p, max); L = look() } }
    words = { box: box(w), seenUnscrolled: first, seen: L.seen }
    if (sc && saved != null) sc.scrollTop = saved
  }
  return { form: strip.getAttribute('data-strip-form'), lines: lines.length, starts, edge: r1(edge), cut,
    armFirst: arm.parentElement === lines[0] && Math.abs(arm.getBoundingClientRect().left - edge) <= 1,
    noteAhead: !!note && note.getBoundingClientRect().left < arm.getBoundingClientRect().left - 0.5 && note.parentElement === arm.parentElement,
    strip: box(strip), stop: box(stop), stopTop: top(sr), rail: !!document.querySelector('.shell[data-dash-rail="on"]'), ctl, words }
})()`

await writeFile(STUB_API, '// generated by ui/probe/ftline-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-ftline-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage([w, h], scale, rail, loc = 'en') {
  // A window of its own: the only tab of its window is the visible one, so its animation frames run.
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const size = (sw, sh) => call('Emulation.setDeviceMetricsOverride', { width: sw, height: sh, deviceScaleFactor: 1, mobile: false })
  await size(w, h)
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  const ls = { 'nexus.workspace': 'dx', 'tempo-theme': 'dark', 'nexus-ui-scale-mode': scale, 'nexus.locale': loc, ...(rail ? { 'nexus.dashrail.sections': '{"operate":true}' } : {}) }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await call('Page.navigate', { url: `${origin}/#operate` })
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
const push = (p, alarms) => p.evaluate(`globalThis.__push(null, ${JSON.stringify({ txAlarms: alarms })})`)

/** One zoom: every size, without an alarm and with one. */
async function sweep(scale, rail, sizes, css) {
  const rows = []
  const p = await openPage(sizes[0], scale, rail)
  try {
    if (!(await settle(p))) return [{ scale, error: 'the strip never drew' }]
    if (!(await push(p, []))) return [{ scale, error: 'no snapshot subscriber' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    for (const [w, h] of sizes) {
      await p.size(w, h)
      await push(p, []); const off = await settle(p)
      await push(p, [ALARM]); const on = await settle(p)
      await push(p, [])
      // A contact's words on top (Auto-CQ, a long state, a portable DX call and a report): whole, and Stop TX unmoved.
      await p.evaluate(`globalThis.__push({ txEnabled: true }, ${JSON.stringify({ qso: RUN })})`); const run = await settle(p)
      await p.evaluate(`globalThis.__push({ txEnabled: false }, { qso: null })`); await settle(p)
      if (!off || !on || !run) { rows.push({ scale, w, h, error: `no measurement ${off ? (on ? 'with the contact' : 'with') : 'without'} the alarm` }); continue }
      const offEdge = (m) => m.starts.some((x) => Math.abs(x - m.edge) > 1) || !m.armFirst || m.noteAhead
      rows.push({ scale, rail, w, h, off, on, offEdge: offEdge(off) || offEdge(on) || offEdge(run),
        stopBad: off.stopTop !== 'ok' || on.stopTop !== 'ok' || run.stopTop !== 'ok', hidden: !on.words || !on.words.seen,
        run, cut: [...off.cut, ...on.cut, ...run.cut], lines: off.lines !== on.lines || off.lines !== run.lines,
        moved: [on, run].some((m) => m.stop.some((v, i) => Math.abs(v - off.stop[i]) > 0.5)) })
    }
  } finally { await p.close() }
  return rows
}

/** T1: the frame width the one-line md form needs in one language, read off the two-line form (line 1: ARM, ROLE,
 *  NOTE; line 2: STATE, FREE TEXT, PERIOD) at 1200×900 100 %: each cell's own width, the note at its 12em floor, the
 *  line's gaps, the strip's padding and border, and what the strip's box takes round it. */
const T1_MEASURE = `(() => {
  const strip = document.querySelector('.cockpit-ftstrip')
  if (!strip || strip.getAttribute('data-strip-form') !== 'two') return null
  const cell = (id) => strip.querySelector('[data-cell="' + id + '"]')
  const w = (e) => e.getBoundingClientRect().width
  const ids = ['arm', 'role', 'state', 'free', 'period']
  if (ids.some((id) => !cell(id))) return null
  const note = strip.querySelector('.ftstrip-note'), line = strip.querySelector('.ftstrip-line')
  const z = w(strip) / strip.offsetWidth
  // The free cell at its box's full basis: its input at 220 px, whatever the line left it.
  const input = cell('free').querySelector('input')
  const free = w(cell('free')) / z + (220 - w(input) / z)
  const cs = getComputedStyle(strip), gap = parseFloat(getComputedStyle(line).columnGap) || 0
  const cells = ids.filter((id) => id !== 'free').reduce((a, id) => a + w(cell(id)) / z, 0) + free + 12 * parseFloat(getComputedStyle(note).fontSize)
  const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)
  const main = strip.closest('main')
  const round = main.clientWidth - strip.offsetWidth
  const parts = Object.fromEntries([...ids, 'rotor', 'log'].map((id) => [id, Math.round((id === 'rotor' ? (cell('period').querySelector('.rotor-strip, [class*=rotor]') ? w(cell('period').querySelector('.rotor-strip, [class*=rotor]')) : 0) : id === 'log' ? (cell('free').querySelector('.cq-log') ? w(cell('free').querySelector('.cq-log')) : 0) : w(cell(id))) / z)]))
  return { lang: document.documentElement.lang, parts, cells: Math.round(cells), gaps: 5 * gap, pad, round, need: Math.ceil(cells + 5 * gap + pad + round) }
})()`

let code = 0
try {
  if (process.env.FTLINE_T1) {
    const out = []
    for (const loc of ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']) {
      const p = await openPage([1200, 900], '100', false, loc)
      try {
        let m = null
        for (let i = 0; i < 120 && !m; i++) { await sleep(150); m = await p.evaluate(T1_MEASURE).catch(() => null) }
        out.push(m ? { loc, ...m, t1: Math.ceil(m.need * 1.02) } : { loc, error: 'the two-line strip never drew' })
      } finally { await p.close() }
    }
    for (const r of out) console.log(`ftline-probe T1: ${JSON.stringify(r)}`)
    console.log(`ftline-probe T1: the widest is ${Math.max(...out.filter((r) => !r.error).map((r) => r.t1))} px`)
    process.exitCode = out.some((r) => r.error) ? 2 : 0
  } else {
  // One zoom at a time: the pages share an origin, so their localStorage (the zoom pin) is one store.
  const all = []
  for (const s of SCALES) for (const rail of [false, true]) all.push(...await sweep(s, rail, SIZES))
  for (const r of all) {
    const at = `FT at ${r.w ?? '?'}×${r.h ?? '?'} ${r.scale} % rail ${r.rail ? (r.off?.rail ? 'on' : 'on (folded)') : 'off'}`
    if (r.error) { console.error(`ftline-probe: ${at}: ${r.error}`); code = 2; continue }
    console.log(`ftline-probe: ${at}: ${r.off.form}, ${r.off.lines} line(s) starting at ${JSON.stringify(r.off.starts)} (strip edge ${r.off.edge}), Stop TX ${r.off.stopTop}/${r.on.stopTop}/${r.run.stopTop} at ${JSON.stringify(r.off.stop)}, alarm words ${r.on.words ? `${r.on.words.seenUnscrolled ? 'seen' : r.on.words.seen ? 'seen once scrolled' : 'HIDDEN'} at ${JSON.stringify(r.on.words.box)}` : 'MISSING'}, strip ${r.off.strip[3]} → ${r.on.strip[3]} → ${r.run.strip[3]} px`)
    if (r.offEdge) { console.error(`ftline-probe: RED ${at} — a line does not start at the strip's edge, or the ARM cell does not open line 1: ${JSON.stringify([r.off.starts, r.on.starts, r.run.starts])} vs ${r.off.edge}; ARM first ${r.off.armFirst}/${r.on.armFirst}, note ahead ${r.off.noteAhead}/${r.on.noteAhead}`); code = code || 1 }
    if (r.lines) { console.error(`ftline-probe: RED ${at} — the line count changed with state: ${r.off.lines} / ${r.on.lines} / ${r.run.lines}`); code = code || 1 }
    if (r.stopBad) { console.error(`ftline-probe: RED ${at} — Stop TX is not on screen and topmost: ${r.off.stopTop} / ${r.on.stopTop}`); code = code || 1 }
    if (r.hidden) { console.error(`ftline-probe: RED ${at} — the alarm's words are not on screen and topmost`); code = code || 1 }
    if (r.cut.length) { console.error(`ftline-probe: RED ${at} — cells past the strip's end (its line is too long for the width): ${[...new Set(r.cut)].join(', ')}`); code = code || 1 }
    if (r.moved) { console.error(`ftline-probe: RED ${at} — Stop TX moved with the alarm or the contact: ${JSON.stringify([r.off.stop, r.on.stop, r.run.stop])}`); code = code || 1 }
  }
  if (process.env.FTLINE_OUT) await writeFile(process.env.FTLINE_OUT, JSON.stringify(all, null, 1))
  const ok = all.filter((r) => !r.error)
  console.log(`ftline-probe: ${ok.length} rows (${SCALES.length} zooms × ${SIZES.length} sizes × rail off/on), ${ok.filter((r) => r.offEdge).length} off the edge, ${ok.filter((r) => r.lines).length} line count changed, ${ok.filter((r) => r.moved).length} Stop TX moved, ${ok.filter((r) => r.stopBad).length} Stop TX bad, ${ok.filter((r) => r.hidden).length} alarm hidden`)
  {
    const [scale, rail, size] = CONTROL
    const [r] = await sweep(scale, rail, [size], PLANT)
    const caught = r && !r.error && r.offEdge
    console.log(`ftline-probe: CONTROL FT ${size.join('×')} ${scale} %, the note cell planted ahead of the ARM cell: ${r?.error ?? (caught ? 'caught' : 'judged in place')}`)
    if (!caught) { console.error('ftline-probe: CONTROL FAILED — the planted note cell was not caught; (b) cannot fail'); code = code || 1 }
  }
  if (code === 0) console.log(`ftline-probe: PASS — FT's strip lines start at its edge with the ARM cell first, its line count and Stop TX hold through an alarm and a contact, every cell stands whole, Stop TX is on screen and topmost and the alarm's words are seen, at ${SCALES.join(', ')} % with the dashboard rail off and on (${SIZES.map((s) => s.join('×')).join(', ')})`)
  process.exitCode = code
  }
} finally {
  await browser.stop(); await server.close(); await rm(cacheDir, { recursive: true, force: true }); await rm(STUB_API, { force: true })
}
