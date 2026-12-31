// FT's transmit strip's lines in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop ftline`.
//
// FT's transmit strip (OperateQsoStrip, `.cockpit-ftstrip`) is fixed cells on explicit lines: how many lines, and which
// cells stand on each, the strip decides live from its cells' fixed widths (one line where one fits, else two, else
// three), so they follow the language, the text size and the window and never the state. It replaced a wrapping row whose words moved Stop TX, and whose empty alarm cell (1.24.0) stood before the
// next-over box and pushed it ~620 px in at 2560x1440 (operator report).
//
// The probe serves the REAL app (index.html, App, OperateCockpit) with src/api.ts swapped for probe/waterfalls-api.ts,
// as alarmcell-probe does, on the supported screens (probe/sizes.mjs: 1366×768, 1440×900, 1920×1080 and 2560×1440, and
// 1366×768 at 175 % (780×438)), each at the app's 65 and 100 %, 2560×1440 at 175 % too, and the other screens' 175 %
// windows drawn at their effective size at the app's 100 % (JOBS below: the app's own 175 % stops at the comfort-floor
// ceiling there), with the dashboard rail off and on, in all nine languages (switched live), and
// again at Larger text (Settings ▸ Text size) with the rail off, and asserts, with no alarm, with an alarm, and with a
// contact's words filled in:
//   (a) every line starts at the strip's content edge (its left border and padding), to 1 px;
//   (b) line 1 opens with the ARM cell: the note cell is never ahead of it;
//   (c) Stop TX is wholly inside the window and topmost at its centre, and with an alarm up the note cell's words are
//       on screen and topmost (scrolled to, as alarmcell-probe judges them, where the strip scrolls);
//   (d) the strip's line count and height are the same in every state at a size, and Stop TX's box does not move
//       (0.5 px); nor does Hold Tx's, which the contact's state turns on ("Hold Tx" / "Hold Tx ON");
//   (e) every cell stands whole inside the strip (a line too long for its width is a form picked that does not fit);
//   (f) EVERY CONTROL OF THE STRIP CAN BE REACHED: scrolled through the screen's whole range, 6 px at a time, each button,
//       input and range in the strip is at some position wholly inside the window and topmost at its centre (on main the
//       meters' "larger" button stood below a 438 px window at 1366×768 @175 % at every scroll position);
//   (g) THE CALLSIGN BEING WORKED IS READ WHOLE (#750: "W…"): with an 11-character call, the TX state, the repeat count
//       and Resend stand whole in the state cell, none of them over another, no box cuts the call or ends it in an ellipsis,
//       and no control of the strip stands over another. Judged on every row above, and on its own in the Full and Simple layouts at 1366×768, in every language,
//       at Normal and Larger text, for three calls, a first and a twelfth send, transmit off, on and keyed;
//       there the cell and Resend keep one box through all of them. FTLINE_CALL=only runs this alone; FTLINE_CALL=matrix
//       runs it alone over every window of probe/sizes.mjs.
//   (h) AN UNKEY ALARM AND THE MESSAGE GOING OUT ARE READ WHOLE, whose cell gave the callsign its room: with one and two more
//       notes beside it, "PTT OFF NOT CONFIRMED" stands whole or its short words do ("TX MAY BE ON"), at the windows where
//       they were once cut; so do the words, or the short words, that FT2 on Deep runs late; in the Simple layout "K1ABC KD9TAW R-10" keeps its report. The strip keeps its height and Stop TX its box
//       and its click through all of it. FTLINE_WORDS=only runs this alone.
// KNOWN rows (below): the ones red on main's FT cockpit too, each with its reason; any other red on them is still red,
// and one whose defining red is gone fails until its entry is removed.
// FTLINE_OUT=<file> writes every row's geometry for a before/after diff. FTLINE_LOCALES, FTLINE_SCALES and FTLINE_SIZES
// narrow a run.
//
// THE CONTROLS, run every time: the labels' unseen faces taken out at 2560x1440 100 %: (d) must see Hold Tx change its
// width; the note cell planted first on line 1 and growing (`order: -1`) at 2560x1440 100 %:
// (b) must then catch it; and the strip's ruler made to lie (every fixed width marked at nothing) at 2560x1440 100 %,
// so the strip picks a form its cells do not fit: (e) must then find a cell cut. If either is not caught, the probe
// says so instead of passing. (g)'s control: the state cell held at the 15ch it once had must read as a cut call.
// (h)'s: the words held to one row, the "+N" beside them, must read as cut.
//
// exit: 0 every case holds · 1 a red, or a control that could not fail · 2 a page never drew its strip
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, LAPTOP, MATRIX, MID, QHD, SPEC } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__ftline-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SCALES = process.env.FTLINE_SCALES ? process.env.FTLINE_SCALES.split(',') : ['65', '100', '175']
const LOCALES = process.env.FTLINE_LOCALES ? process.env.FTLINE_LOCALES.split(',') : ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const SIZES = process.env.FTLINE_SIZES ? process.env.FTLINE_SIZES.split(',').map((s) => s.split('x').map(Number)) : [BELOW_FLOOR, LAPTOP, MID, FHD, QHD].map((z) => [z.w, z.h])
/** [the app's pinned scale, windows]. The app's own 175 % stops at the comfort-floor ceiling (useScale.ts `scaleCeiling`:
 *  100 % on 1366×768 and 1440×900, 125 % on 1920×1080), so 175 % runs where it still applies (2560×1440) and the other
 *  screens' 175 % windows are drawn at their EFFECTIVE size at 100 % (780×438, 822×514, 1097×617): 1366×768 at 175 % is
 *  still the size the operator reported from, reached by the OS's scaling now. FTLINE_SCALES / FTLINE_SIZES give the
 *  plain cross product. */
const JOBS = process.env.FTLINE_SCALES || process.env.FTLINE_SIZES
  ? SCALES.map((s) => [s, SIZES])
  : [['65', SIZES], ['100', [...SIZES, [822, 514], [1097, 617]]], ['175', [[QHD.w, QHD.h]]]]
const ALARM = { id: 1, text: 'High SWR: 3.2:1 — transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: Date.UTC(2026, 10, 8, 14, 22, 33) }
// The note cell first on line 1, ahead of the ARM cell, growing into its room.
const PLANT = '.cockpit-ftstrip .ftstrip-note { order: -1 !important; flex: 1 1 0% !important }'
const CONTROL = ['100', true, [QHD.w, QHD.h]]
// The ruler marks every fixed width at nothing: the strip believes its widest form fits. At a window whose honest form
// is one line (`shared`), so the lie moves it to `wide` — where the honest form is two lines, the cells the ruler
// does not mark (meters, rotor) already rule out every one-line form and the lie changes nothing. With the rail off,
// 2560×1440 is `wide` already in FT's board frame (its strip spans the frame, wider than the old cockpit's), so the lie
// moved nothing there; with the dashboard rail on it is `shared`.
const LIAR = '.cockpit-ftstrip .ftstrip-ruler > span { width: 0 !important }'
const LIAR_AT = ['100', true, [QHD.w, QHD.h]]
// Every line under the first moved off the window's left edge, where no scroll reaches (pushed down, it only grew the
// scroll range): their controls must read as out of reach (f).
const SUNK = '.cockpit-ftstrip > .ftstrip-line + .ftstrip-line { transform: translateX(-4000px) }'
// Only the face shown takes room: Hold Tx is then as wide as the words it shows.
const ONE_FACE = '.cockpit-ftstrip .ftstrip-face:not([data-shown]) { display: none !important }'
const SUNK_AT = ['175', false, [LAPTOP.w, LAPTOP.h]]
/** ROWS RED ON MAIN TOO, each with its reason, the kinds of red it may show, and the one red that defines it. Measured
 *  against origin/main's FT cockpit at the same geometry (780×438 window): at the app's 175 % main never shows Stop TX
 *  whole, in any language or text size; this branch shows it except in Russian and at Larger text, in the board frame as in
 *  the cockpit before it. Any OTHER red on such
 *  a row is still a red, and a row whose defining red is gone is a red too, so the entry is removed. */
// Both entries were 780×438 with the app at 175 %, a geometry the UI scale's comfort-floor ceiling no longer draws (the
// app's own zoom stops at 100 % there; the window runs at its effective size instead), so none is left.
const KNOWN = []
const knownSeen = new Set()
/** (g): the longest calls the strip must show whole, and what the state cell goes through with each. */
const CALLS = ['W1AW/5AR', 'VK9N/DL1ABC', '<W1AW/5AR>']
const CALL_STATES = [[1, { txEnabled: false }], [12, { txEnabled: true }], [12, { txEnabled: true, transmitting: true }]]
const uniq = (sizes) => [...new Map(sizes.map((z) => [`${z.w}x${z.h}`, [z.w, z.h]])).values()]
const CALL_MODE = process.env.FTLINE_CALL ?? ''
const CALL_SIZES = process.env.FTLINE_SIZES ? SIZES : uniq(CALL_MODE === 'matrix' ? [...MATRIX, ...SPEC.map((s) => s.size)] : [LAPTOP])
const NARROW = '.cockpit-ftstrip .ftstrip-state { width: 15ch !important }'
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

/** What is wrong with the state cell's contents, as drawn (g). Null where the strip draws no state cell. */
const CALL_FN = `const callFaults = (strip) => {
  const cell = strip.querySelector('[data-cell="state"]'); if (!cell) return null
  const out = [], C = cell.getBoundingClientRect()
  const rng = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }
  const shown = (e) => e && (e.querySelector('[data-shown]') || e)
  const parts = [['TX state', shown(cell.querySelector('.cq-statecap')), 0], ['call', cell.querySelector('.cq-dx'), 1], ['count', cell.querySelector('.cq-attempts'), 0], ['Resend', cell.querySelector('.cq-resend'), 0]]
  const boxes = []
  for (const [name, e] of parts) {
    if (!e) { if (name === 'call' || name === 'Resend') out.push(name + ' not drawn'); continue }
    const r = name === 'Resend' ? e.getBoundingClientRect() : rng(e)
    if (r.width < 1) { out.push(name + ' has no width'); continue }
    boxes.push([name, r])
    if (r.left < C.left - 0.5 || r.right > C.right + 0.5) out.push(name + ' runs out of the cell')
    for (let a = e; a && a !== strip.parentElement; a = a.parentElement) {
      const cs = getComputedStyle(a); if (cs.overflowX === 'visible') continue
      const b = a.getBoundingClientRect()
      if (r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.top < b.top - 2 || r.bottom > b.bottom + 2) out.push(name + ' is cut (' + Math.round(r.width) + ' px in ' + Math.round(b.width) + ')')
      else if (name === 'call' && cs.textOverflow === 'ellipsis' && a.scrollWidth > a.clientWidth) out.push('call shares a box that ends in an ellipsis')
    }
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const [n, a] = boxes[i], [m, b] = boxes[j]
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3) out.push(n + ' over ' + m) }
  // No control of the strip stands over another: a free-text box asked to give more than it has pushes Send over the period.
  const ctls = [...strip.querySelectorAll(':scope > .ftstrip-line button, :scope > .ftstrip-line input, :scope > .ftstrip-line .cq-next')].map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width > 0 && r.height > 0)
  for (let i = 0; i < ctls.length; i++) for (let j = i + 1; j < ctls.length; j++) { const [e, a] = ctls[i], [f, b] = ctls[j]
    if (e.contains(f) || f.contains(e)) continue
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) out.push((e.className || e.tagName) + ' over ' + (f.className || f.tagName)) }
  return [...new Set(out)]
}`
const CALL_READ = `(() => { ${CALL_FN}
  const strip = [...document.querySelectorAll('.cockpit-ftstrip')].find((e) => e.getBoundingClientRect().width > 0)
  const cell = strip?.querySelector('[data-cell="state"]'); if (!cell) return null
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10) }
  const line = cell.parentElement.getBoundingClientRect(), stop = strip.querySelector('[data-stop-control="stop-tx"]')
  return { form: strip.dataset.stripForm, dx: cell.querySelector('.cq-dx')?.textContent, n: cell.querySelector('.cq-attempts')?.textContent ?? '', on: strip.classList.contains('tx'),
    cell: box(cell), resend: box(cell.querySelector('.cq-resend')), stop: box(stop), h: box(strip)[3], past: Math.round(cell.getBoundingClientRect().right - line.right), faults: callFaults(strip) }
})()`

const MEASURE = `(() => { ${CALL_FN}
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
  // The lines DRAWN: the rotor's own line is not drawn while the rotator strip draws nothing (no rotator in the station;
  // ftStrip.css, .ftstrip-line:has(> .ftstrip-rotor:only-child:empty)), and a line not drawn starts nowhere.
  const lines = [...strip.querySelectorAll(':scope > .ftstrip-line')].filter(vis)
  // Where each line starts: its leftmost drawn cell.
  const starts = lines.map((l) => r1(Math.min(...[...l.children].filter(vis).map((c) => c.getBoundingClientRect().left))))
  const sr = stop.getBoundingClientRect()
  const top = (r) => { const x = r.left + r.width / 2, y = r.top + r.height / 2
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return 'off-window'
    const hit = document.elementFromPoint(x, y); return hit && (hit === stop || stop.contains(hit)) ? 'ok' : 'covered by ' + (hit?.className?.toString?.() || hit?.tagName || 'nothing').slice(0, 40) }
  const ctl = {}, hold = arm.querySelector('.op-btn.hold')
  for (const c of strip.querySelectorAll('[data-cell]')) ctl[c.getAttribute('data-cell')] = box(c)
  const cut = [...strip.querySelectorAll('[data-cell]')].filter((c) => { const r = c.getBoundingClientRect(); return r.right > end + 0.5 || r.right > innerWidth + 0.5 }).map((c) => c.getAttribute('data-cell'))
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
    strip: box(strip), stop: box(stop), hold: hold && { box: box(hold), words: hold.querySelector('[data-shown]')?.textContent ?? hold.textContent }, stopTop: top(sr), rail: !!document.querySelector('.shell[data-dash-rail="on"]'), ctl, words, call: strip.querySelector('.cq-dx') ? callFaults(strip) : null }
})()`

await writeFile(STUB_API, '// generated by ui/probe/ftline-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-ftline-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage([w, h], scale, rail, textSize = null, layout = null) {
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
  const ls = { 'nexus.workspace': 'dx', 'tempo-theme': 'dark', 'nexus-ui-scale-mode': scale, 'nexus.locale': 'en', ...(rail ? { 'nexus.dashrail.sections': '{"operate":true}' } : {}), ...(textSize ? { 'nexus-text-size': textSize } : {}), ...(layout ? { 'nexus-layout': layout } : {}) }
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
const locale = (p, loc) => p.evaluate(`import('/src/i18n/index.ts').then((m) => { m.setLocale(${JSON.stringify(loc)}); return m.getLocale() })`)
/** (f): the strip's controls that no scroll position brings wholly into the window and topmost at their centre. */
const REACH = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const strip = [...document.querySelectorAll('.cockpit-ftstrip')].find(vis)
  if (!strip) return null
  let sc = strip.parentElement; while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement
  const ctls = [...strip.querySelectorAll('button, input, select, [role="slider"]')].filter((e) => vis(e) && !e.closest('.ftstrip-ruler'))
  const seen = new Set()
  const look = () => { for (const e of ctls) { if (seen.has(e)) continue; const r = e.getBoundingClientRect()
    if (r.top < 0 || r.left < 0 || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5) continue
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (hit && (hit === e || e.contains(hit))) seen.add(e) } }
  const saved = sc ? sc.scrollTop : 0
  look()
  if (sc) { const max = sc.scrollHeight - sc.clientHeight; for (let y = 0; y <= max + 6; y += 6) { sc.scrollTop = Math.min(y, max); look() }; sc.scrollTop = saved }
  return ctls.filter((e) => !seen.has(e)).map((e) => (e.getAttribute('aria-label') || e.title || e.textContent || e.tagName).trim().slice(0, 40))
})()`
const push = (p, alarms) => p.evaluate(`globalThis.__push(null, ${JSON.stringify({ txAlarms: alarms })})`)

/** One zoom: every size and language, without an alarm, with one, and with a contact. */
async function sweep(scale, rail, sizes, css, locales = LOCALES, textSize = null) {
  const rows = []
  const p = await openPage(sizes[0], scale, rail, textSize)
  try {
    if (!(await settle(p))) return [{ scale, error: 'the strip never drew' }]
    if (!(await push(p, []))) return [{ scale, error: 'no snapshot subscriber' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    for (const [w, h] of sizes) for (const loc of locales) {
      await p.size(w, h)
      if ((await locale(p, loc)) !== loc) { rows.push({ scale, w, h, loc, textSize, error: `the language did not switch to ${loc}` }); continue }
      await push(p, []); const off = await settle(p)
      const unreached = await p.evaluate(REACH).catch(() => null)
      await push(p, [ALARM]); const on = await settle(p)
      await push(p, [])
      // A contact's words on top (Auto-CQ, a long state, a portable DX call and a report), with Hold Tx on: whole, and
      // Stop TX and Hold Tx unmoved.
      await p.evaluate(`globalThis.__push({ txEnabled: true, holdTxFreq: true }, ${JSON.stringify({ qso: RUN })})`); const run = await settle(p)
      await p.evaluate(`globalThis.__push({ txEnabled: false, holdTxFreq: false }, { qso: null })`); await settle(p)
      if (!off || !on || !run) { rows.push({ scale, w, h, loc, textSize, error: `no measurement ${off ? (on ? 'with the contact' : 'with') : 'without'} the alarm` }); continue }
      const offEdge = (m) => m.starts.some((x) => Math.abs(x - m.edge) > 1) || !m.armFirst || m.noteAhead
      rows.push({ scale, rail, w, h, loc, textSize, off, on, offEdge: offEdge(off) || offEdge(on) || offEdge(run),
        stopBad: off.stopTop !== 'ok' || on.stopTop !== 'ok' || run.stopTop !== 'ok', hidden: !on.words || !on.words.seen,
        run, cut: [...off.cut, ...on.cut, ...run.cut], lines: off.lines !== on.lines || off.lines !== run.lines,
        grown: [on, run].some((m) => Math.abs(m.strip[3] - off.strip[3]) > 0.5), unreached,
        holdSame: !off.hold || !run.hold || off.hold.words === run.hold.words,
        holdMoved: !off.hold || !run.hold || run.hold.box.some((v, i) => Math.abs(v - off.hold.box[i]) > 0.5),
        moved: [on, run].some((m) => m.stop.some((v, i) => Math.abs(v - off.stop[i]) > 0.5)) })
    }
  } finally { await p.close() }
  return rows
}

/** (g) on its own: every size and language in one layout and text size, through CALLS and CALL_STATES. */
async function callSweep(layout, textSize, sizes, locales = LOCALES, css = null) {
  const rows = []
  const p = await openPage(sizes[0], '100', false, textSize, layout)
  try {
    if (!(await settle(p))) return [{ layout, textSize, error: 'the strip never drew' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    for (const [w, h] of sizes) {
      await p.size(w, h)
      for (const loc of locales) {
        const row = { layout, textSize: textSize ?? 'normal', w, h, loc, faults: [] }
        rows.push(row)
        if ((await locale(p, loc)) !== loc) { row.error = `the language did not switch to ${loc}`; continue }
        let first = null
        for (const dxcall of CALLS) for (const [txCount, radio] of CALL_STATES) {
          await p.evaluate(`globalThis.__push(${JSON.stringify({ transmitting: false, ...radio })}, ${JSON.stringify({ qso: { ...RUN, dxcall, txCount } })})`)
          if (!first && !(await settle(p))) { row.error = 'the strip never settled'; break }
          let m = null, last = null
          for (let i = 0; i < 60; i++) {
            m = await p.evaluate(CALL_READ).catch(() => null)
            const k = JSON.stringify(m)
            if (m && k === last && m.dx === dxcall && m.n === (txCount > 1 ? `×${txCount}` : '') && m.on === !!radio.transmitting) break
            last = k; m = null; await sleep(20)
          }
          if (!m) { row.error = `no measurement with ${dxcall}`; break }
          const what = `${dxcall} ×${txCount} ${radio.transmitting ? 'keyed' : radio.txEnabled ? 'TX on' : 'TX off'}`
          first ??= m
          Object.assign(row, { form: m.form, h0: m.h, cell: m.cell, stop: m.stop })
          for (const f of m.faults) row.faults.push(`${what}: ${f}`)
          if (m.past > 0) row.faults.push(`${what}: the state cell runs ${m.past} px past its line`)
          for (const k of ['form', 'cell', 'resend', 'stop', 'h']) if (JSON.stringify(m[k]) !== JSON.stringify(first[k])) row.faults.push(`${what}: ${k} moved, ${JSON.stringify(first[k])} to ${JSON.stringify(m[k])}`)
        }
      }
    }
  } finally { await p.close() }
  return rows
}
/** (h): is the text whole: the short words or the message in their box, the headline up to the ellipsis of its last row. */
const WORDS_READ = `(() => {
  const strip = [...document.querySelectorAll('.cockpit-ftstrip')].find((e) => e.getBoundingClientRect().width > 0)
  const note = strip?.querySelector('.ftstrip-note > .ftstrip-note-words'), msg = strip?.querySelector('.ftstrip-msgnote > .cq-now-msg')
  const el = note ? (note.querySelector('.alarm-short') ?? note.querySelector(':scope > span:not([aria-hidden]) > span')) : msg
  const box = note ?? msg; if (!el || !box) return null
  const b = box.getBoundingClientRect(), g = document.createRange(); g.selectNodeContents(el)
  const more = box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1, em = parseFloat(getComputedStyle(box).fontSize)
  const rects = [...g.getClientRects()], R = (v) => Math.round(v * 10) / 10
  const whole = rects.length > 0 && rects.every((q) => (q.top + q.bottom) / 2 < b.bottom && q.right <= b.right - (more && q.bottom + q.height / 2 > b.bottom ? em : 0) + 0.5) && !(more && el !== note?.querySelector(':scope > span:not([aria-hidden]) > span'))
  const stop = strip.querySelector('[data-stop-control="stop-tx"]'), s = stop.getBoundingClientRect(), hit = document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2)
  return { form: strip.dataset.stripForm, words: el.textContent, whole, room: R(b.width), title: box.title, stop: [s.left, s.top, s.width, s.height].map(R), hit: !!hit && stop.contains(hit), h: R(strip.getBoundingClientRect().height) }
})()`
const UNKEY = { audioError: 'The radio has not confirmed the unkey.', audioErrorKind: 'unkeyUnconfirmed' }
const QUIET = { audioError: null, audioErrorKind: null, noPowerOut: false, noPowerMenu: null, filterWidthHz: 3000, ifShiftHz: 0, transmitting: false, txEnabled: true }
const WORD_STATES = [['an unkey alarm and one note', { ...UNKEY, filterWidthHz: 500 }], ['an unkey alarm and two notes', { ...UNKEY, filterWidthHz: 500, ifShiftHz: 300 }],
  // An over that puts out no power (features/noPower.ts), with the longest menu name.
  ['no power out on an Icom', { transmitting: true, noPowerOut: true, noPowerMenu: 'DATA1 MOD' }], ['no power out', { transmitting: true, noPowerOut: true }],
  // FT2 on Deep runs late, with nothing going out: where the note shares the message's cell, a message has the cell.
  ['FT2 on Deep running late', {}, { qso: null, decodeLoad: { tier: 'FT2', threads: 1, cores: 8, medianMs: 1600, lastMs: 1600, passes: 8, lateCount: 0, droppedCount: 8, deepLate: true } }]]
const WORD_JOBS = [
  ['full', 'large', [[780, 438]]], // the top bar's hidden words once gave this window a scroll bar, and Stop TX rose 10 px
  ['full', null, [[780, 438], [820, 514], [LAPTOP.w, LAPTOP.h], [2133, 1200]]], ['full', 'larger', [[900, 600], [1000, 700], [2400, 1350], [QHD.w, QHD.h]]],
  ['simple', null, [[1280, 720], [LAPTOP.w, LAPTOP.h]]], ['simple', 'larger', [[1280, 720], [LAPTOP.w, LAPTOP.h], [MID.w, MID.h]]],
]
async function wordSweep(layout, textSize, sizes, locales = LOCALES, css = null) {
  const rows = []
  const p = await openPage(sizes[0], '100', false, textSize, layout)
  const read = async (radio, top) => {
    await p.evaluate(`globalThis.__push(${JSON.stringify({ ...QUIET, ...radio })}, ${JSON.stringify(top)})`)
    let last = null
    for (let i = 0; i < 60; i++) { await sleep(20); const m = await p.evaluate(WORDS_READ).catch(() => null), k = JSON.stringify(m); if (i > 1 && k === last) return m; last = k }
    return null
  }
  try {
    if (!(await settle(p))) return [{ layout, textSize, error: 'the strip never drew' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    for (const [w, h] of sizes) { await p.size(w, h); for (const loc of locales) {
      const row = { layout, textSize: textSize ?? 'normal', w, h, loc, faults: [] }
      rows.push(row)
      if ((await locale(p, loc)) !== loc) { row.error = `the language did not switch to ${loc}`; continue }
      const qso = { ...RUN, dxcall: 'K1ABC', txNow: 'K1ABC KD9TAW R-10' }
      await p.evaluate(`globalThis.__push(${JSON.stringify(QUIET)}, ${JSON.stringify({ qso, txAlarms: [] })})`)
      const idle = await settle(p)
      if (!idle) { row.error = 'the strip never settled'; continue }
      row.form = idle.form
      const states = [...(layout === 'simple' ? [['the message going out', { transmitting: true }]] : []), ...WORD_STATES]
      for (const [what, radio, top] of states) {
        const m = await read(radio, { qso, decodeLoad: null, ...top })
        if (!m) { row.error = `no measurement with ${what}`; break }
        if (!m.whole) row.faults.push(`${what}: "${m.words}" is cut in ${m.room} px`)
        if (!m.title.includes(top || radio.noPowerOut ? radio.noPowerMenu ?? 'Nexus' : radio.audioError ?? qso.txNow)) row.faults.push(`${what}: not whole on hover`)
        if (!m.hit) row.faults.push(`${what}: Stop TX does not take the click`)
        if (m.stop.some((v, i) => Math.abs(v - idle.stop[i]) > 0.5) || Math.abs(m.h - idle.strip[3]) > 0.5) row.faults.push(`${what}: Stop TX or the strip moved, ${JSON.stringify([idle.stop, idle.strip[3]])} to ${JSON.stringify([m.stop, m.h])}`)
      }
    } }
  } finally { await p.close() }
  return rows
}
async function wordPass() {
  const rows = []
  for (const [layout, text, sizes] of WORD_JOBS) rows.push(...await wordSweep(layout, text, sizes))
  for (const r of rows) {
    const at = `the words, ${r.layout} layout at ${r.w ?? '?'}×${r.h ?? '?'} ${r.loc ?? '?'} text ${r.textSize}`
    if (r.error) { console.error(`ftline-probe: ${at}: ${r.error}`); code = 2; continue }
    if (r.faults.length) { console.error(`ftline-probe: RED ${at} (${r.form}) — ${r.faults.join('; ')}`); code = code || 1 }
  }
  console.log(`ftline-probe: the words: ${rows.length} rows, ${rows.filter((r) => r.faults?.length).length} red`)
  const [c] = await wordSweep('full', null, [[780, 438]], ['en'], '.cockpit-ftstrip .ftstrip-note-words { -webkit-line-clamp: 1 !important } .cockpit-ftstrip .ftstrip-note-more { display: inline !important }')
  const caught = c && !c.error && c.faults.some((f) => /is cut/.test(f))
  console.log(`ftline-probe: CONTROL the words held to one row at 780×438: ${c?.error ?? (caught ? `caught (${c.faults[0]})` : 'judged whole')}`)
  if (!caught) { console.error('ftline-probe: CONTROL FAILED — cut words were not caught; (h) cannot fail'); code = code || 1 }
}
async function callPass() {
  const rows = []
  for (const layout of ['full', 'simple']) for (const text of [null, 'larger']) rows.push(...await callSweep(layout, text, CALL_SIZES))
  for (const r of rows) {
    const at = `the call, ${r.layout} layout at ${r.w ?? '?'}×${r.h ?? '?'} ${r.loc ?? '?'} text ${r.textSize}`
    if (r.error) { console.error(`ftline-probe: ${at}: ${r.error}`); code = 2; continue }
    console.log(`ftline-probe: ${at}: ${r.form}, state cell ${r.cell[2]} px, strip ${r.h0} px`)
    if (r.faults.length) { console.error(`ftline-probe: RED ${at} (${r.form}) — ${r.faults.join('; ')}`); code = code || 1 }
  }
  console.log(`ftline-probe: the call: ${rows.length} rows, ${rows.filter((r) => r.faults?.length).length} red`)
  if (process.env.FTLINE_OUT) await writeFile(`${process.env.FTLINE_OUT}.call`, JSON.stringify(rows, null, 1))
  const [c] = await callSweep('full', null, [[LAPTOP.w, LAPTOP.h]], ['en'], NARROW)
  const caught = c && !c.error && c.faults.some((f) => /call/.test(f))
  console.log(`ftline-probe: CONTROL the state cell held at 15ch at ${LAPTOP.w}×${LAPTOP.h}: ${c?.error ?? (caught ? `caught (${c.faults[0]})` : 'judged whole')}`)
  if (!caught) { console.error('ftline-probe: CONTROL FAILED — a cut call was not caught; (g) cannot fail'); code = code || 1 }
}

let code = 0
try {
  if (!process.env.FTLINE_WORDS) await callPass()
  await wordPass()
  if (!CALL_MODE && !process.env.FTLINE_WORDS) {
  // One zoom at a time: the pages share an origin, so their localStorage (the zoom pin) is one store.
  const all = []
  for (const [s, sizes] of JOBS) for (const rail of [false, true]) all.push(...await sweep(s, rail, sizes))
  for (const [s, sizes] of JOBS) all.push(...await sweep(s, false, sizes, null, LOCALES, 'larger'))
  for (const r of all) {
    const at = `FT at ${r.w ?? '?'}×${r.h ?? '?'} ${r.scale} % rail ${r.rail ? (r.off?.rail ? 'on' : 'on (folded)') : 'off'} ${r.loc ?? '?'}${r.textSize ? ` text ${r.textSize}` : ''}`
    if (r.error) { console.error(`ftline-probe: ${at}: ${r.error}`); code = 2; continue }
    console.log(`ftline-probe: ${at}: ${r.off.form}, ${r.off.lines} line(s) starting at ${JSON.stringify(r.off.starts)} (strip edge ${r.off.edge}), Stop TX ${r.off.stopTop}/${r.on.stopTop}/${r.run.stopTop} at ${JSON.stringify(r.off.stop)}, alarm words ${r.on.words ? `${r.on.words.seenUnscrolled ? 'seen' : r.on.words.seen ? 'seen once scrolled' : 'HIDDEN'} at ${JSON.stringify(r.on.words.box)}` : 'MISSING'}, strip ${r.off.strip[3]} → ${r.on.strip[3]} → ${r.run.strip[3]} px`)
    const reds = []
    if (r.offEdge) reds.push(['offEdge', `a line does not start at the strip's edge, or the ARM cell does not open line 1: ${JSON.stringify([r.off.starts, r.on.starts, r.run.starts])} vs ${r.off.edge}; ARM first ${r.off.armFirst}/${r.on.armFirst}, note ahead ${r.off.noteAhead}/${r.on.noteAhead}`])
    if (r.lines) reds.push(['lines', `the line count changed with state: ${r.off.lines} / ${r.on.lines} / ${r.run.lines}`])
    if (!r.unreached || r.unreached.length) reds.push(['unreached', `strip controls no scroll position brings on screen and topmost: ${r.unreached ? r.unreached.join(' | ') : 'not measured'}`])
    if (r.grown) reds.push(['grown', `the strip's height changed with state: ${r.off.strip[3]} / ${r.on.strip[3]} / ${r.run.strip[3]} px`])
    if (r.stopBad) reds.push(['stopBad', `Stop TX is not on screen and topmost: ${r.off.stopTop} / ${r.on.stopTop}`])
    if (r.run.call?.length) reds.push(['call', `the callsign being worked is not whole: ${r.run.call.join('; ')}`])
    if (r.hidden) reds.push(['hidden', "the alarm's words are not on screen and topmost"])
    if (r.cut.length) reds.push(['cut', `cells past the strip's end (its line is too long for the width): ${[...new Set(r.cut)].join(', ')}`])
    if (r.moved) reds.push(['moved', `Stop TX moved with the alarm or the contact: ${JSON.stringify([r.off.stop, r.on.stop, r.run.stop])}`])
    if (r.holdSame) reds.push(['holdSame', `Hold Tx shows the same words on and off: ${JSON.stringify([r.off.hold?.words, r.run.hold?.words])}`])
    if (r.holdMoved) reds.push(['holdMoved', `Hold Tx's box changed when it was turned on: ${JSON.stringify([r.off.hold, r.run.hold])}`])
    const known = KNOWN.find((k) => k.match(r))
    if (known) knownSeen.add(known)
    for (const [kind, why] of reds) {
      if (known && known.kinds.includes(kind)) console.log(`ftline-probe: KNOWN ${at} — ${why} (${known.why})`)
      else { console.error(`ftline-probe: RED ${at} — ${why}`); code = code || 1 }
    }
    if (known && !reds.some(([kind]) => kind === known.defining)) {
      console.error(`ftline-probe: RED ${at} — a known gap is gone (${known.why}): remove its entry from KNOWN`)
      code = code || 1
    }
  }
  if (process.env.FTLINE_OUT) await writeFile(process.env.FTLINE_OUT, JSON.stringify(all, null, 1))
  // An entry no row of this run matched (a narrowed run aside) names nothing: it is stale.
  if (!process.env.FTLINE_SIZES && !process.env.FTLINE_SCALES && !process.env.FTLINE_LOCALES) {
    for (const k of KNOWN) if (!knownSeen.has(k)) { console.error(`ftline-probe: RED — a KNOWN entry matched no row (${k.why}): remove it`); code = code || 1 }
  }
  const ok = all.filter((r) => !r.error)
  console.log(`ftline-probe: ${ok.length} rows (${JOBS.map(([s, z]) => `${s} % × ${z.length}`).join(', ')} sizes × ${LOCALES.length} languages × rail off/on, and Larger text rail off), ${ok.filter((r) => r.cut.length).length} cut, ${ok.filter((r) => r.offEdge).length} off the edge, ${ok.filter((r) => r.lines).length} line count changed, ${ok.filter((r) => r.grown).length} height changed, ${ok.filter((r) => !r.unreached || r.unreached.length).length} with a control out of reach, ${ok.filter((r) => r.moved).length} Stop TX moved, ${ok.filter((r) => r.stopBad).length} Stop TX bad, ${ok.filter((r) => r.hidden).length} alarm hidden`)
  {
    const [scale, rail, size] = CONTROL
    const [r] = await sweep(scale, rail, [size], PLANT, ['en'])
    const caught = r && !r.error && r.offEdge
    console.log(`ftline-probe: CONTROL FT ${size.join('×')} ${scale} %, the note cell planted ahead of the ARM cell: ${r?.error ?? (caught ? 'caught' : 'judged in place')}`)
    if (!caught) { console.error('ftline-probe: CONTROL FAILED — the planted note cell was not caught; (b) cannot fail'); code = code || 1 }
  }
  {
    const [scale, rail, size] = CONTROL
    const [r] = await sweep(scale, rail, [size], ONE_FACE, ['en'])
    const caught = r && !r.error && r.holdMoved
    console.log(`ftline-probe: CONTROL FT ${size.join('×')} ${scale} %, only the face shown taking room: ${r?.error ?? (caught ? `caught (Hold Tx ${r.off.hold?.box[2]} → ${r.run.hold?.box[2]} px)` : 'judged still')}`)
    if (!caught) { console.error('ftline-probe: CONTROL FAILED — a Hold Tx that changes width was not caught; (d) cannot fail'); code = code || 1 }
  }
  {
    const [scale, rail, size] = LIAR_AT
    const [r] = await sweep(scale, rail, [size], LIAR, ['en'])
    const caught = r && !r.error && r.cut.length > 0
    console.log(`ftline-probe: CONTROL FT ${size.join('×')} ${scale} %, the ruler marking every fixed width at nothing: ${r?.error ?? (caught ? `caught (${r.off.form}; cut ${[...new Set(r.cut)].join(', ')})` : `judged whole (${r.off.form})`)}`)
    if (!caught) { console.error('ftline-probe: CONTROL FAILED — a form the cells do not fit was not caught; (e) cannot fail'); code = code || 1 }
  }
  {
    const [scale, rail, size] = SUNK_AT
    const [r] = await sweep(scale, rail, [size], SUNK, ['en'])
    const caught = r && !r.error && r.unreached && r.unreached.length > 0
    console.log(`ftline-probe: CONTROL FT ${size.join('×')} ${scale} %, the strip's lines under the first moved out of reach: ${r?.error ?? (caught ? `caught (${r.unreached.join(' | ')})` : 'judged reachable')}`)
    if (!caught) { console.error('ftline-probe: CONTROL FAILED — controls out of reach were not caught; (f) cannot fail'); code = code || 1 }
  }
  if (code === 0) console.log(`ftline-probe: PASS — FT's strip lines start at its edge with the ARM cell first, its line count and Stop TX hold through an alarm and a contact, every cell stands whole, the callsign being worked is read whole, Stop TX is on screen and topmost, every strip control can be scrolled to, and the alarm's words are seen, at ${JOBS.map(([s, z]) => `${s} % (${z.map((x) => x.join('×')).join(', ')})`).join('; ')} with the dashboard rail off and on, in ${LOCALES.length} languages and at Larger text`)
  } else if (code === 0) console.log('ftline-probe: PASS (part only; FTLINE_CALL or FTLINE_WORDS)')
  process.exitCode = code
} finally {
  await browser.stop(); await server.close(); await rm(cacheDir, { recursive: true, force: true }); await rm(STUB_API, { force: true })
}
