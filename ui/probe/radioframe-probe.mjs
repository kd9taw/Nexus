// Phone and CW in their board frames, in real Chrome: `scripts/browser-probe --desktop radioframe`.
//
// The two screens stand in a board frame (features/boards/BoardFrame): the head, the transmit strip (Stop TX), the
// canvas, the dock (Phone: the PTT row, the voice keyer, the log line; CW: the keys, the send row, the log line). Where
// the frame is short it scrolls; the strip parks at its top or above the dock, and the dock folds into the flow with its
// keep row (PTT, or the send row) parked at the foot. jsdom lays nothing out, so this probe opens the REAL app
// (index.html, App) with src/api.ts swapped for the waterfalls probe's stub, at the small windows the digishell probe held
// these two screens at, the safety screens (probe/sizes.mjs SAFETY_CORE) and the ultra-wide, and asserts:
//   (a) AT SEVEN SCROLL POSITIONS (the top, every sixth of the way, the end): Stop TX is whole in the window and the
//       topmost thing at its centre (its mirror in the stop layer counts as itself), and so is the keep row's key (Phone's
//       PTT, CW's Send);
//   (b) REACH: every control of the strip and the dock (button, input, select, role=button) can be brought whole into
//       the window and be the topmost thing at its centre: scrolled through the frame's whole range 6 px at a time, or,
//       for a control inside a scroller of its own (the log form in the dock's body), scrolled to as a focus scrolls to
//       it (`scrollIntoView` nearest, every scroller it stands in);
//   (d) THE TAB WALK: real Tab from the frame's first control, 120 stops: no focused control in the frame has the centre of
//       what can be seen of it (its box cut by the scrollers it stands in) under the parked strip or the dock's parked keep
//       row, nor nothing of it to be seen (the frame's scroll padding keeps a focus clear of them);
//   (c) PHONE'S VOICE KEYER FOLDS WITHOUT MOVING ANYTHING, at the windows above and at every other entry of the screen
//       matrix (probe/sizes.mjs MATRIX, where Stop TX and PTT are also held whole and topmost as the screen opens): folding it and opening it again leaves PTT, Lock and Stop TX
//       where they were (to 0.5 px) and the dock one height, and the fold did something (the keyer's state flipped and
//       its box changed: in the dock's row its width, the log line taking the room; stacked or folded, its height). The
//       spec's "PTT, Lock and Stop TX measured identical folded and unfolded".
//
//   (e) THE DASHBOARD OPENING BESIDE THE FRAME MOVES NOTHING (the operator's ruling: the side column only narrows the
//       cockpit): at 1920×1080 and 2560×1440, both screens, Stop TX is at the same place and topmost with it closed and
//       open, the head is the same widgets in the same order, and no head control is cut by its cell.
//
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so:
//   · the dock made a column of its parts' own heights, the keyer under the PTT row, must make a fold move PTT (c);
//   · the window's width class taken a step down (what the frame's own width did before) must move Stop TX (e);
//   · CW at 514×342 with the strip not parked (`position: static`) must lose Stop TX somewhere in the scroll (a);
//   · CW at 514×342 with a box planted over the whole dock must leave Send covered and dock controls unreachable (a, b);
//   · CW at 514×342 with the frame's scroll padding taken away must leave a Tab stop under a parked surface (d).
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FLOOR_150, MATRIX, SAFETY_CORE, UWQHD, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__radioframe-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** [window, the app's own scale (null: its fit)]: digishell's small windows for these two screens, the safety screens, the ultra-wide. */
const SIZES = [
  [offMatrix(514, 342), '100'], [offMatrix(400, 457), '100'], [offMatrix(731, 411), '100'], [FLOOR_150, '100'], [offMatrix(1200, 750), null],
  ...[...SAFETY_CORE, UWQHD].map((s) => [s, '100']),
]
const ALL_VIEWS = [['Phone', 'phone', '.ph-ptt'], ['CW', 'cw', '.cw-send-btn']]
/** RADIOFRAME_VIEWS=Phone and RADIOFRAME_SIZES=0,5 (indices into SIZES) narrow a run; the controls always run. */
const VIEWS = process.env.RADIOFRAME_VIEWS ? ALL_VIEWS.filter(([n]) => process.env.RADIOFRAME_VIEWS.split(',').includes(n)) : ALL_VIEWS
const RUN_SIZES = process.env.RADIOFRAME_SIZES ? process.env.RADIOFRAME_SIZES.split(',').map((i) => SIZES[Number(i)]) : SIZES

const realSrc = await readFile(REAL_API, 'utf8')
let stubSrc = (await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')).replace(
  'export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
  `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`,
)
if (!stubSrc.includes('__push')) throw new Error('radioframe: the stub seam did not apply; probe/waterfalls-api.ts changed shape')
// The voice keyer reads its recordings on mount (a list); the generated `{}` answer would crash it.
stubSrc += "\nexport async function getVoiceMessages(): Promise<any> { return [] }\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\n"
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` + names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`).join('\n')
const swap = {
  name: 'radioframe-probe-api',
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
await writeFile(STUB_API, '// generated by probe/radioframe-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-radioframe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap], server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

/** In the page: helpers on `window.__rf` for the frame of `route`. */
const HELPERS = (route, keySel) => `(() => {
  const fr = () => document.querySelector('main.board-frame[data-frame="${route}"]')
  // Whole in the window and the topmost thing at its centre; Stop TX's mirror in the stop layer counts as itself.
  const seen = (el) => {
    if (!el) return { whole: false, top: false }
    const r = el.getBoundingClientRect()
    const whole = r.width > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5
    if (!whole) return { whole, top: false }
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const m = t?.closest?.('[data-stop-mirror]')
    const top = !!t && (t === el || el.contains(t) || (!!m && Math.abs(m.getBoundingClientRect().left - r.left) < 1 && Math.abs(m.getBoundingClientRect().top - r.top) < 1))
    return { whole, top }
  }
  const stop = () => fr()?.querySelector(':scope > .cockpit-txstrip .op-btn.stop')
  const key = () => fr()?.querySelector(${JSON.stringify(keySel)})
  const controls = () => [...fr().querySelectorAll(':scope > .cockpit-txstrip, :scope > .cockpit-txdock')].flatMap((p) => [...p.querySelectorAll('button, input, select, textarea, [role="button"]')])
    .filter((el) => el.getBoundingClientRect().width > 0 && !el.closest('[hidden]'))
  const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.getAttribute('placeholder') || el.className || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40)
  window.__rf = {
    ready: () => !!(fr() && stop() && key()),
    range: () => fr().scrollHeight - fr().clientHeight,
    to: (y) => { fr().scrollTop = y; return fr().scrollTop },
    at: () => ({ stop: seen(stop()), key: seen(key()) }),
    reach: () => controls().map((el) => ({ label: label(el), ok: (() => { const s = seen(el); return s.whole && s.top })() })),
    // A control in a scroller of its own, brought into view as a focus would bring it, then the frame put back.
    reachInner: (i) => { const el = controls()[i]; const y = fr().scrollTop; el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const s = seen(el); fr().scrollTop = y; return s.whole && s.top },
    count: () => controls().length,
    // The focused control, when it is in the frame and not in a parked surface: whether its centre is under one.
    focusHidden: () => {
      const el = document.activeElement
      if (!el || !fr().contains(el) || el === fr()) return null
      const parked = [fr().querySelector(':scope > .cockpit-txstrip'), fr().querySelector(':scope > .cockpit-txdock .cockpit-txdock-keep')].filter(Boolean)
      if (parked.some((p) => p.contains(el))) return null
      // What can be seen of it: its box clipped by every scroller it stands in, up to the frame (a field in the log
      // form's own scroller is cut at that scroller's edge, and only the part left can be under anything).
      const r0 = el.getBoundingClientRect()
      if (r0.width === 0 || r0.height === 0) return null
      const r = { left: r0.left, top: r0.top, right: r0.right, bottom: r0.bottom }
      for (let a = el.parentElement; a && a !== fr(); a = a.parentElement) {
        const cs = getComputedStyle(a)
        // A box-less ancestor (display: contents, the log line's own pane frame) clips nothing.
        if (cs.display === 'contents' || (cs.overflowY === 'visible' && cs.overflowX === 'visible')) continue
        const q = a.getBoundingClientRect()
        r.left = Math.max(r.left, q.left); r.top = Math.max(r.top, q.top); r.right = Math.min(r.right, q.right); r.bottom = Math.min(r.bottom, q.bottom)
      }
      if (r.right - r.left < 1 || r.bottom - r.top < 1) return label(el)
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2
      const t = document.elementFromPoint(Math.min(Math.max(x, 0), innerWidth - 1), Math.min(Math.max(y, 0), innerHeight - 1))
      return parked.some((p) => p.contains(t)) ? label(el) + (window.__RF_DEBUG ? ' ' + JSON.stringify({ el: [r.top, r.bottom], parked: parked.map((p) => { const q = p.getBoundingClientRect(); return [q.top, q.bottom] }), win: innerHeight, scroll: fr().scrollTop }) : '') : ''
    },
  }
  return 1
})()`

/** Phone's fold: the three controls' boxes, the dock's height, the log cell's and the keyer's boxes, the keyer's state. */
const FOLD = `(() => {
  const fr = document.querySelector('main.board-frame[data-frame="phone"]')
  const box = (sel) => { const el = fr.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  return { ptt: box('.ph-ptt'), lock: box('.ph-lock'), stop: box(':scope > .cockpit-txstrip .op-btn.stop'), dockH: box(':scope > .cockpit-txdock')?.h, log: box('.cockpit-txdock .radio-dock-log'), keyer: box('.cockpit-txdock .ph-keyer-dock'), open: fr.querySelector('.ph-keyer-fold')?.getAttribute('aria-expanded') === 'true' }
})()`
const same = (p, q) => p && q && Math.abs(p.x - q.x) <= 0.5 && Math.abs(p.y - q.y) <= 0.5 && Math.abs(p.w - q.w) <= 0.5 && Math.abs(p.h - q.h) <= 0.5

async function openPage(route, keySel, [size, scale], css = null) {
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
  await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace','dx'); localStorage.setItem('tempo-theme','dark'); localStorage.setItem('nexus.locale','en'); ${scale ? `localStorage.setItem('nexus-ui-scale-mode', ${JSON.stringify(scale)});` : ''} 1`)
  await call('Page.navigate', { url: `${origin}/#${route}` })
  let ok = false
  for (let i = 0; i < 120 && !ok; i++) {
    await sleep(250)
    ok = await evaluate(`${HELPERS(route, keySel)} && window.__rf.ready()`).catch(() => false)
  }
  if (ok && css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
  if (ok) await sleep(1200)
  return { ok, evaluate, call, close: () => browser.call('Target.closeTarget', { targetId }) }
}

/** Checks (a) and (b) on an open page: the problems found. */
async function scrollChecks(p, at, keyName) {
  const reds = []
  const range = await p.evaluate('window.__rf.range()')
  for (let k = 0; k <= 6; k++) {
    const y = Math.round((range * k) / 6)
    await p.evaluate(`window.__rf.to(${y})`)
    await sleep(60)
    const m = await p.evaluate('window.__rf.at()')
    if (!m.stop.whole || !m.stop.top) reds.push(`${at}: Stop TX ${!m.stop.whole ? 'not whole in the window' : 'covered'} at scroll ${y} of ${range}`)
    if (!m.key.whole || !m.key.top) reds.push(`${at}: ${keyName} ${!m.key.whole ? 'not whole in the window' : 'covered'} at scroll ${y} of ${range}`)
  }
  const reached = new Map()
  for (let y = 0; y <= range + 5; y += 6) {
    await p.evaluate(`window.__rf.to(${Math.min(y, range)})`)
    await sleep(15)
    for (const [i, c] of (await p.evaluate('window.__rf.reach()')).entries()) reached.set(i, { label: c.label, ok: (reached.get(i)?.ok ?? false) || c.ok })
  }
  for (const [i, c] of reached) if (!c.ok && (await p.evaluate(`window.__rf.reachInner(${i})`))) reached.set(i, { ...c, ok: true })
  const lost = [...reached.values()].filter((c) => !c.ok).map((c) => c.label)
  if (lost.length) reds.push(`${at}: ${lost.length} of ${reached.size} strip and dock controls never whole and topmost at any scroll position: ${lost.join(' · ')}`)
  await p.evaluate('window.__rf.to(0)')
  return { reds, range, controls: reached.size }
}

/** Check (d) on an open page: the Tab stops left under a parked surface. */
async function tabWalk(p) {
  await p.evaluate(`(() => { window.__RF_DEBUG = ${process.env.RADIOFRAME_DEBUG === '1'}; const f = document.querySelector('main.board-frame[data-frame] :is(button, input, select)'); f?.focus({ preventScroll: true }); return 1 })()`)
  const hidden = new Set()
  for (let i = 0; i < 120; i++) {
    await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await sleep(20)
    const h = await p.evaluate('window.__rf.focusHidden()')
    if (h) hidden.add(h)
  }
  await p.evaluate('window.__rf.to(0)')
  return [...hidden]
}

const reds = []
let drew = true
let foldControl = false
/** Check (c) on an open Phone page, and its control once: the line printed for it. */
async function foldCheck(p, at) {
  let foldLine = ''
  const fold = async () => {
    await p.evaluate(`document.querySelector('main.board-frame[data-frame="phone"] .ph-keyer-fold').click(); 1`)
    await sleep(500)
    return p.evaluate(FOLD)
  }
  const a = await p.evaluate(FOLD)
  const b = await fold()
  const c = await fold()
  for (const k of ['ptt', 'lock', 'stop']) {
    if (!same(a[k], b[k])) reds.push(`${at}: folding the voice keyer moved ${k} (${JSON.stringify(a[k])} → ${JSON.stringify(b[k])})`)
    if (!same(a[k], c[k])) reds.push(`${at}: opening the voice keyer again moved ${k}`)
  }
  if (Math.abs((a.dockH ?? 0) - (b.dockH ?? 0)) > 0.5) reds.push(`${at}: folding the voice keyer changed the dock's height (${a.dockH} → ${b.dockH})`)
  // The fold did something: the keyer's state flipped and its box changed (in the row its width, the log line
  // taking the room; stacked or folded its height).
  const moved = (p, q) => !p || !q || Math.abs(p.w - q.w) >= 1 || Math.abs(p.h - q.h) >= 1
  if (a.open === b.open || !moved(a.keyer, b.keyer)) reds.push(`${at}: the fold changed nothing (open ${a.open}→${b.open}, the keyer ${JSON.stringify(a.keyer)}→${JSON.stringify(b.keyer)}): check (c) proves nothing`)
  foldLine = `; fold: PTT y ${a.ptt?.y.toFixed(1)}/${b.ptt?.y.toFixed(1)}, Stop TX y ${a.stop?.y.toFixed(1)}/${b.stop?.y.toFixed(1)}, keyer ${a.keyer?.w.toFixed(0)}×${a.keyer?.h.toFixed(0)}/${b.keyer?.w.toFixed(0)}×${b.keyer?.h.toFixed(0)}, log ${a.log?.w.toFixed(0)}/${b.log?.w.toFixed(0)}`
  if (!foldControl) {
    // The planted fault: the dock a column of its parts' own heights, the keyer under the PTT row.
    await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ".cockpit-txdock.radio-dock { display: flex !important; flex-direction: column !important; height: auto !important; --radio-dock-row: auto !important; --radio-dock-keys: auto !important } .cockpit-txdock.radio-dock > * { flex: 0 0 auto !important; height: auto !important } .cockpit-txdock.radio-dock > .ph-keyer-dock { order: 9 !important }"; document.head.appendChild(s); return 1 })()`)
    await sleep(300)
    const q0 = await p.evaluate(FOLD)
    const q1 = await fold()
    foldControl = !same(q0.ptt, q1.ptt)
    console.log(`radioframe: CONTROL at ${at}: the keyer below PTT, a fold ${foldControl ? 'moved PTT (caught)' : 'did NOT move PTT'}`)
  }
  return foldLine
}

let reachControl = false
let stageControl = false
/** Check (e): Stop TX's place and whether it is topmost, the frame's width, the head's widgets in order, and the head's
 *  controls a cell cuts (a control wider than what its cell shows of it). */
const STAGE = `(() => {
  const fr = [...document.querySelectorAll('main.board-frame[data-frame]')].find((f) => f.offsetParent !== null)
  const b = fr.querySelector(':scope > .cockpit-txstrip .op-btn.stop').getBoundingClientRect()
  const t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
  const cut = []
  for (const el of fr.querySelectorAll('.board-head :is(button, input, select)')) {
    const r = el.getBoundingClientRect()
    if (r.width < 1) continue
    const cell = el.closest('.board-cell').getBoundingClientRect()
    if (r.right > cell.right + 1 || r.left < cell.left - 1) cut.push((el.getAttribute('aria-label') || el.textContent || el.title || el.className).trim().slice(0, 30))
  }
  return { y: b.top, top: !!(t && t.closest('.op-btn.stop')), w: fr.getBoundingClientRect().width, head: [...fr.querySelectorAll('.board-head [data-widget]')].map((e) => e.dataset.widget).join(','), cut }
})()`
/** Press the global bar's Dashboard button. */
const STAGE_OPEN = `(() => { const d = [...document.querySelectorAll('button')].find((x) => /dashboard/i.test((x.getAttribute('aria-label') || '') + ' ' + (x.title || '') + ' ' + (x.textContent || '')) && !x.closest('main')); if (d) d.click(); return !!d })()`
try {
  for (const [name, route, keySel] of VIEWS) {
    const keyName = route === 'phone' ? 'PTT' : 'Send'
    for (const entry of RUN_SIZES) {
      const at = `${name} ${entry[0].name ?? `${entry[0].w}×${entry[0].h}`} ${entry[1] ?? 'fit'}`
      const p = await openPage(route, keySel, entry)
      if (!p.ok) {
        drew = false
        console.log(`radioframe: ${at}: the screen never drew its frame`)
        await p.close()
        continue
      }
      const s = await scrollChecks(p, at, keyName)
      reds.push(...s.reds)
      const hidden = await tabWalk(p)
      if (hidden.length) reds.push(`${at}: Tab leaves the focus under a parked surface on ${hidden.length}: ${hidden.join(' · ')}`)
      let foldLine = ''
      if (route === 'phone') foldLine = await foldCheck(p, at)
      console.log(`radioframe: ${at}: scrolls ${s.range} px, ${s.controls} strip and dock controls${foldLine}`)
      await p.close()
    }
  }
  // (c) AT EVERY MATRIX ENTRY (probe/sizes.mjs MATRIX, the spec's "PTT, Lock and Stop TX measured identical folded and
  // unfolded at every matrix entry"), the screens the scroll checks above did not already open: Phone as it opens, Stop TX
  // and PTT whole and topmost, and the fold.
  const done = new Set(RUN_SIZES.map(([sz]) => sz.name))
  for (const sz of process.env.RADIOFRAME_SIZES ? [] : MATRIX.filter((m) => !done.has(m.name))) {
    const at = `Phone ${sz.name} 100`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'])
    if (!p.ok) {
      drew = false
      console.log(`radioframe: ${at}: the screen never drew its frame`)
      await p.close()
      continue
    }
    const m = await p.evaluate('window.__rf.at()')
    if (!m.stop.whole || !m.stop.top) reds.push(`${at}: Stop TX ${!m.stop.whole ? 'not whole in the window' : 'covered'} as the screen opens`)
    if (!m.key.whole || !m.key.top) reds.push(`${at}: PTT ${!m.key.whole ? 'not whole in the window' : 'covered'} as the screen opens`)
    console.log(`radioframe: ${at} (matrix)${await foldCheck(p, at)}`)
    await p.close()
  }
  // (e) THE DASHBOARD OPENING BESIDE THE FRAME MOVES NOTHING: at 1920×1080 and 2560×1440, both screens, Stop TX is at
  // the same place (to 0.5 px) and topmost with the side column closed and open, the frame is narrower with it open
  // (or the check proved nothing), and no control of the head is cut by its cell.
  if (!process.env.RADIOFRAME_SIZES) {
    for (const [name, route, keySel] of VIEWS) {
      for (const sz of SAFETY_CORE.filter((x) => /^(1920×1080|2560×1440)$/.test(x.name))) {
        const at = `${name} ${sz.name} 100 (Dashboard open)`
        const p = await openPage(route, keySel, [sz, '100'])
        if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
        const a = await p.evaluate(STAGE)
        const opened = await p.evaluate(STAGE_OPEN)
        await sleep(1500)
        const b = await p.evaluate(STAGE)
        if (!opened || !(b.w < a.w - 40)) reds.push(`${at}: the side column did not open beside the frame (${a.w} → ${b.w} px): check (e) proves nothing`)
        if (Math.abs(a.y - b.y) > 0.5) reds.push(`${at}: opening the Dashboard moved Stop TX (y ${a.y} → ${b.y})`)
        if (!b.top) reds.push(`${at}: Stop TX is covered with the Dashboard open`)
        if (a.head !== b.head) reds.push(`${at}: the head re-arranged (${a.head} → ${b.head})`)
        if (b.cut.length) reds.push(`${at}: ${b.cut.length} head controls cut by their cell: ${b.cut.join(' · ')}`)
        if (!stageControl) {
          // The planted fault: the window's class taken down a step, which is what the frame's own width did.
          await p.evaluate(`(() => { const d = document.documentElement; d.setAttribute('data-viewport', 'md'); return 1 })()`)
          await sleep(1200)
          const c = await p.evaluate(STAGE)
          stageControl = Math.abs(c.y - b.y) > 0.5
          console.log(`radioframe: CONTROL at ${at}: the width class a step down, Stop TX ${stageControl ? 'moved (caught)' : 'did NOT move'}`)
        }
        console.log(`radioframe: ${at}: frame ${a.w} → ${b.w} px, Stop TX y ${a.y.toFixed(1)}/${b.y.toFixed(1)}`)
        await p.close()
      }
    }
  } else stageControl = true
  // THE SCROLL CONTROLS, CW at 514×342: the strip not parked, and a box over the whole dock.
  const caught = []
  for (const [what, css, wants] of [
    ['the strip not parked', '.cockpit-txstrip { position: static !important }', /Stop TX/],
    ['a box over the whole dock', ".cockpit-txdock { position: relative } .cockpit-txdock::after { content: ''; position: absolute; inset: 0; z-index: 99 }", /never whole and topmost/],
  ]) {
    const p = await openPage('cw', '.cw-send-btn', SIZES[0], css)
    const s = p.ok ? await scrollChecks(p, 'CONTROL', 'Send') : { reds: [] }
    const hit = s.reds.some((r) => wants.test(r))
    caught.push(hit)
    console.log(`radioframe: CONTROL — CW at 514×342 with ${what}: ${hit ? 'caught' : 'NOT caught'} (${s.reds.length} problems)`)
    await p.close()
  }
  // …and the frame's scroll padding taken away: a Tab stop must end under a parked surface.
  {
    const p = await openPage('cw', '.cw-send-btn', SIZES[0], '.board-frame { scroll-padding: 0 !important }')
    const hidden = p.ok ? await tabWalk(p) : []
    caught.push(hidden.length > 0)
    console.log(`radioframe: CONTROL — CW at 514×342 with the frame's scroll padding taken away: ${hidden.length ? `${hidden.length} Tab stops under a parked surface (caught)` : 'NOT caught'}`)
    await p.close()
  }
  reachControl = caught.every(Boolean)
} finally {
  await browser.close?.()
  await server.close()
  await rm(STUB_API, { force: true })
  await rm(cacheDir, { recursive: true, force: true })
}
for (const r of reds) console.log(`radioframe: RED ${r}`)
if (!foldControl) console.log('radioframe: CONTROL NOT CAUGHT: the keyer below PTT moved nothing on a fold, so check (c) cannot fail')
if (!reachControl) console.log('radioframe: CONTROL NOT CAUGHT: a planted fault in the strip or the dock was found fine, so checks (a) and (b) cannot fail')
if (!stageControl) console.log('radioframe: CONTROL NOT CAUGHT: the width class a step down moved nothing, so check (e) cannot fail')
const exit = !drew ? 2 : reds.length > 0 || !foldControl || !reachControl || !stageControl ? 1 : 0
console.log(`radioframe: ${exit === 0 ? 'PASS' : 'FAIL'} (${VIEWS.length} screens × ${SIZES.length} windows, ${reds.length} red)`)
process.exit(exit)
