// The waterfall and scope dividers under a REAL pointer drag in real Chrome, for what jsdom cannot see:
// `scripts/browser-probe --desktop seamdrag`.
//
// THE REPORT (the maintainer on 1.25.0-beta.2, and #549): "I was able to resize the height of the waterfall by
// dragging the bar before, why suddenly not working or so slow?" On FT, since 1.24.0, the divider stood still under
// the pointer for the whole drag and jumped on release: the strip divider's ResizeObserver also watches the strip's
// neighbours past a box-less wrapper, the lower region under the waterfall resized on every move, and its re-fit
// painted the STORED height back over the drag's (components/PaneSeam `dragging`). SSTV's divider had done the same
// since before 1.23, with 30 "ResizeObserver loop" errors a drag. Measured with this probe's own drag: FT and SSTV
// frozen on 1.24.0, 1.25.0-beta.2 and main; Tempo, RTTY and CW following.
//
// The probe serves the REAL app with src/api.ts swapped for probe/waterfalls-api.ts and opens each screen with fresh
// storage at 1366×768 and 1920×1080. Real CDP mouse events (press, 12 moves of 8 px, a frame each, release) and
// asserts:
//   1. THE DIVIDER FOLLOWS THE POINTER: after each move it stands where the pointer is (±1.5 px), or, once it has
//      stopped, it stopped at its range's end: it never moves again, and after the release it is still there and
//      announces its maximum (aria-valuenow = aria-valuemax). FT, Tempo, SSTV, RTTY, CW, Phone, PSK, JTTY and JS8.
//   2. NO "ResizeObserver loop" error during the drag.
//   EDIT MODE: the head's height is edited only in edit mode (features/boards/BoardCanvas): outside it the divider's box
//      stands under the head and is no control (no separator, the pointer passes through). So on every screen but Tempo
//      the box is first held inert, then edit mode begins as an operator begins it (Boards ▸ Edit this board…, with the
//      real mouse), and checks 1-3 drag the divider there. Tempo is the one named exception (the operator's ruling on
//      #549): its factory board keeps the live drag outside edit mode, off the air, and is dragged without edit mode;
//      the waterfalls probe holds it refused on the air.
//   3. A HEADER CHANGE UNDER A HELD PRESS IS NOT LOST (the review of the fix): FT's waterfall held at its ceiling by a
//      stored head height at the schema's ceiling, the board head's radio line (the cockpit header before the board
//      frame) 28 px taller; the press held without a move while the header goes back, then
//      released. Stop TX must stand where it stands when the header goes back with no press at all (±1 px). A re-fit
//      skipped during the press and never made up left it 4-9 px off.
// THE CONTROLS, run every time: (a) the regression planted on FT at 1366×768 (every style the drag paints put back
// after each move, as the stale re-fit did) must make check 1 fail; (b) check 3 with the head's height FROZEN as the press
// begins (a fit skipped during the press and never made up, the review's finding) must make check 3 fail. The board
// head's divider is a value seam (the head's fill height is the sheet's, from a stored em), so no ResizeObserver
// re-fit stands between a header change and Stop TX any more; the plant freezes the box such a re-fit would size.
// (c) Tempo's live divider (off the air, outside edit mode) held to the inert rule must be red.
// If any holds, the check cannot fail and the probe says so instead of passing.
//
// exit: 0 held everywhere · 1 a red, or a control that could not fail · 2 a screen never drew its divider
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, LAPTOP, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__seamdrag-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIZES = [LAPTOP, FHD]
/** [label, route, the divider's accessible name]. Tempo is the MSG workspace's `chat` view. Every operating section
 *  stands in its board frame since the redesign, and its one strip divider is the frame's seam under the board's head
 *  (features/boards/BoardCanvas `HeadSeam`, a PaneSeam): one name on every screen, where each cockpit once named its own. */
const HEAD_SEAM = 'Waterfall and scope height'
const SCREENS = [
  ['FT', 'operate', HEAD_SEAM],
  ['Tempo', 'chat', HEAD_SEAM],
  ['SSTV', 'sstv', HEAD_SEAM],
  ['RTTY', 'rtty', HEAD_SEAM],
  ['CW', 'cw', HEAD_SEAM],
  // Every other cockpit with a strip divider (PaneSeam): the same drag, since a change to the primitive reaches them all.
  ['Phone', 'phone', HEAD_SEAM],
  ['PSK', 'psk', HEAD_SEAM],
  ['JTTY', 'jtty', HEAD_SEAM],
  ['JS8', 'js8', HEAD_SEAM],
]
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true, aprs: true, chat: true } })
const MOVES = 12
const STEP = 8

const stub = await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')
const names = [...(await readFile(REAL_API, 'utf8')).matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`).join('\n')
const swap = {
  name: 'seamdrag-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-seamdrag-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
// Vite answers the first page only once it has bundled the app's dependencies: ask for it once before Chrome does.
await fetch(`${origin}/`).then((r) => r.text())
const browser = await chrome()

/** The plant for control (a): every inline style the drag changes is put back after each move, as the stale re-fit
 *  painted the stored height back over the drag's. The dividers are taken too, with no style of their own at the press:
 *  in edit mode the divider's preview is a style it paints on itself. */
const PLANT_FROZEN = `(() => {
  let snap = null
  addEventListener('pointerdown', () => { snap = new Map([...document.querySelectorAll('[style], [role=separator]')].map((e) => [e, e.getAttribute('style')])) }, true)
  addEventListener('pointermove', () => { if (snap) setTimeout(() => { for (const [e, s] of snap) if (e.getAttribute('style') !== s) { if (s == null) e.removeAttribute('style'); else e.setAttribute('style', s) } }, 0) }, true)
  addEventListener('pointerup', () => { snap = null }, true)
})()`

/** The plant for control (b), run as the press begins: the board head's height painted inline at what it is then and
 *  never painted back, as a fit skipped during a press and never made up leaves it. */
const PLANT_STALE_HEAD = `(() => {
  const h = [...document.querySelectorAll('.board-frame .board-head')].find((e) => e.closest('[hidden]') == null && e.offsetHeight > 0)
  h.style.height = h.offsetHeight + 'px'
  return 1
})()`

async function openPage(size, route, extra = {}, before = null) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const ev = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const go = (url) => call('Page.navigate', { url }).catch((e) => { if (!/timed out: Page\.navigate/.test(String(e))) throw e })
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.enable', {})
  if (before) await call('Page.addScriptToEvaluateOnNewDocument', { source: before })
  await call('Page.addScriptToEvaluateOnNewDocument', { source: "window.__roerr = 0; addEventListener('error', (e) => { if (/ResizeObserver/.test(String(e.message))) window.__roerr++ })" })
  await go(`${origin}/probe-blank`)
  await sleep(300)
  const ls = { 'nexus.workspace': route === 'chat' ? 'msg' : 'dx', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', 'nexus.locale': 'en', ...extra }
  await ev(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await go(`${origin}/#${route}`)
  const mouse = (type, x, y, buttons) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 })
  const frame = () => ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))')
  return { ev, mouse, frame, close: () => browser.call('Target.closeTarget', { targetId }) }
}

const SEP = (label) => `[...document.querySelectorAll('[role=separator][aria-label=${JSON.stringify(label)}]')].find((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().height > 0)`
const seamAt = (p, label) => p.ev(`(() => { const s = ${SEP(label)}; if (!s) return null; const r = s.getBoundingClientRect(); return { x: Math.round(r.left + Math.min(r.width / 2, 200)), y: r.top + r.height / 2, now: s.getAttribute('aria-valuenow'), max: s.getAttribute('aria-valuemax') } })()`)
/** The box under the head outside edit mode, as an operator's pointer meets it: null until a frame has drawn it. */
const BOX = `(() => { const s = [...document.querySelectorAll('.board-frame > .board-head-seam')].find((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().height > 0); return s ? { separator: s.getAttribute('role') === 'separator', pointer: getComputedStyle(s).pointerEvents !== 'none' } : null })()`
const inertRed = (where, b) => (b && (b.separator || b.pointer) ? `${where}: outside edit mode the head's divider is a live control (${JSON.stringify(b)})` : null)
/** Outside edit mode the box (held to the inert rule by the caller), then edit mode begun from Boards ▸ Edit this board…
 *  with the real mouse. Tempo (the exception) is left as it is. Returns { box, editing }. */
async function editMode(p, name) {
  let box = null
  for (let i = 0; i < 80 && !box; i++) { box = await p.ev(BOX).catch(() => null); if (!box) await sleep(250) }
  if (!box || name === 'Tempo') return { box, editing: null }
  await sleep(800)
  box = await p.ev(BOX)
  const centre = (sel, text) => p.ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getBoundingClientRect().width > 0 && (e.textContent ?? '').includes(${JSON.stringify(text)})); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
  const click = async (at) => { await p.mouse('mouseMoved', at[0], at[1], 0); await p.mouse('mousePressed', at[0], at[1], 1); await p.mouse('mouseReleased', at[0], at[1], 0); await sleep(300) }
  const menu = await centre('.board-menu-btn', '')
  if (menu) await click(menu)
  let item = null
  for (let i = 0; i < 20 && !item; i++) { await sleep(100); item = await centre('[role="menuitem"]', 'Edit this board') }
  if (item) await click(item)
  let editing = false
  for (let i = 0; i < 30 && !editing; i++) { await sleep(100); editing = await p.ev(`document.querySelector('.board-frame[data-board-editing]') != null`) }
  return { box, editing }
}
async function drawn(p, label) {
  for (let i = 0; i < 80; i++) {
    const s = await seamAt(p, label).catch(() => null)
    if (s) return s
    await sleep(250)
  }
  return null
}

/** Check 1 and 2 on one screen at one size; `plant` runs in the page first. */
async function drag(size, [name, route, label], plant = null) {
  const p = await openPage(size, route)
  try {
    if (plant) await p.ev(plant)
    const { box, editing } = await editMode(p, name)
    if (!box) return { error: `the ${label} divider's box never drew` }
    if (editing === false) return { error: 'edit mode did not begin from Boards ▸ Edit this board…', box }
    const s0 = await drawn(p, label)
    if (!s0) return { error: `the ${label} divider never drew${editing ? ' in edit mode' : ''}`, box }
    await sleep(800)
    const start = await seamAt(p, label)
    await p.ev('window.__roerr = 0; 1')
    await p.mouse('mouseMoved', start.x, start.y, 0)
    await p.mouse('mousePressed', start.x, start.y, 1)
    const trace = []
    let stoppedAt = null
    let ok = true
    for (let i = 1; i <= MOVES; i++) {
      const y = start.y + i * STEP
      await p.mouse('mouseMoved', start.x, y, 1)
      await p.frame()
      const at = (await seamAt(p, label)).y
      trace.push(`${Math.round(y)}>${Math.round(at)}`)
      if (stoppedAt == null) {
        if (Math.abs(at - y) > 1.5) stoppedAt = at
      } else if (Math.abs(at - stoppedAt) > 1.5) ok = false
    }
    await p.mouse('mouseReleased', start.x, start.y + MOVES * STEP, 0)
    await p.frame()
    await sleep(200)
    const end = await seamAt(p, label)
    // Stopped short of the pointer: only at the end of its range, where the release leaves it.
    if (stoppedAt != null && (Math.abs(end.y - stoppedAt) > 1.5 || end.now !== end.max)) ok = false
    const roerr = await p.ev('window.__roerr')
    return { box, follows: ok, roerr, trace: trace.join(' '), stoppedAt: stoppedAt == null ? null : Math.round(stoppedAt), end: Math.round(end.y), aria: [end.now, end.max] }
  } finally {
    await p.close()
  }
}

/** Check 3 on FT: where Stop TX stands after the header goes back under a held press, against no press at all. */
async function heldHeader(size, plant = false) {
  // The head's fill height is stored per width class, in em (components/ftScreen `useHeadFill`); the schema's ceiling
  // in every class holds the waterfall at the top of its range, as the stored 85 % did before the board frame.
  const ceiling = JSON.stringify(Object.fromEntries(['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'].map((t) => [t, 160])))
  const p = await openPage(size, 'operate', { 'nexus.ft.headFill': ceiling })
  try {
    const label = HEAD_SEAM
    const { editing } = await editMode(p, 'FT')
    if (!editing) return { error: 'edit mode did not begin from Boards ▸ Edit this board…' }
    if (!(await drawn(p, label))) return { error: 'the waterfall divider never drew in edit mode' }
    await sleep(800)
    // The cockpit header of old is the board head's radio line now: the first thing above the divider.
    const HEAD = `[...document.querySelectorAll('.board-frame .board-head .radio-line')].find((h) => h.closest('[hidden]') == null && h.getBoundingClientRect().height > 0)`
    const settle = async () => { await p.frame(); await sleep(150); await p.frame() }
    const tall = async (px) => { await p.ev(`(() => { const h = ${HEAD}; h.style.minHeight = ''; if (${px}) h.style.minHeight = (h.getBoundingClientRect().height + ${px}) + 'px'; return 1 })()`); await settle() }
    const stop = () => p.ev(`(() => { const b = [...document.querySelectorAll('.op-btn.stop:not([data-stop-mirror])')].find((b) => b.closest('[hidden]') == null && b.getBoundingClientRect().width > 0); return b ? Math.round(b.getBoundingClientRect().top) : null })()`)
    await tall(28)
    await tall(0)
    const control = await stop()
    await tall(28)
    const s = await seamAt(p, label)
    await p.mouse('mouseMoved', s.x, s.y, 0)
    await p.mouse('mousePressed', s.x, s.y, 1)
    await p.frame()
    if (plant) await p.ev(PLANT_STALE_HEAD)
    await tall(0)
    await p.mouse('mouseReleased', s.x, s.y, 0)
    await settle()
    await sleep(300)
    const after = await stop()
    return { control, after, holds: control != null && after != null && Math.abs(after - control) <= 1 }
  } finally {
    await p.close()
  }
}

let code = 0
let tempoBox = null
try {
  for (const size of SIZES) {
    for (const screen of SCREENS) {
      const r = await drag(size, screen)
      const where = `${screen[0]} ${size.w}×${size.h}`
      if (screen[0] === 'Tempo') {
        // The exception: live outside edit mode, off the air (the operator's ruling on #549).
        tempoBox ??= r.box
        if (r.box && !(r.box.separator && r.box.pointer)) {
          console.error(`seamdrag-probe: RED ${where}: off the air, Tempo's divider is not live outside edit mode (${JSON.stringify(r.box)})`)
          code = Math.max(code, 1)
        }
      } else {
        const ir = inertRed(where, r.box)
        if (ir) {
          console.error(`seamdrag-probe: RED ${ir}`)
          code = Math.max(code, 1)
        }
      }
      if (r.error) {
        console.error(`seamdrag-probe: ${where}: ${r.error}`)
        code = Math.max(code, 2)
        continue
      }
      const ok = r.follows && r.roerr === 0
      console.log(`seamdrag-probe: ${ok ? 'ok ' : 'RED'} ${where}: ${r.follows ? 'follows' : 'DOES NOT FOLLOW'} the pointer${r.stoppedAt == null ? '' : `, stops at its end (${r.stoppedAt}, value ${r.aria.join('/')})`}, ${r.roerr} ResizeObserver-loop error(s)${ok ? '' : ` — pointer>divider ${r.trace}, released at ${r.end}`}`)
      if (!ok) code = Math.max(code, 1)
    }
    const h = await heldHeader(size)
    if (h.error) {
      console.error(`seamdrag-probe: FT ${size.w}×${size.h} header under a held press: ${h.error}`)
      code = Math.max(code, 2)
    } else {
      console.log(`seamdrag-probe: ${h.holds ? 'ok ' : 'RED'} FT ${size.w}×${size.h} header under a held press: Stop TX at ${h.after}, ${h.control} with no press`)
      if (!h.holds) code = Math.max(code, 1)
    }
  }
  const a = await drag(LAPTOP, SCREENS[0], PLANT_FROZEN)
  if (a.error || a.follows) {
    console.error(`seamdrag-probe: CONTROL FAILED — the frozen divider planted on FT at 1366×768 passed (${JSON.stringify(a)}); check 1 cannot fail`)
    code = Math.max(code, 1)
  } else console.log(`seamdrag-probe: control caught — the frozen divider on FT at 1366×768: ${a.trace}`)
  const b = await heldHeader(LAPTOP, true)
  if (b.error || b.holds) {
    console.error(`seamdrag-probe: CONTROL FAILED — the head frozen during the press and check 3 held (${JSON.stringify(b)})`)
    code = Math.max(code, 1)
  } else console.log(`seamdrag-probe: control caught — the head frozen during the press left Stop TX at ${b.after}, ${b.control} with no press`)
  const c = inertRed('Tempo off the air (held to the inert rule)', tempoBox)
  if (c == null) {
    console.error(`seamdrag-probe: CONTROL FAILED — Tempo's live divider passed the inert rule (${JSON.stringify(tempoBox)}); the edit-mode check cannot fail`)
    code = Math.max(code, 1)
  } else console.log(`seamdrag-probe: control caught — ${c}`)
  if (code === 0) console.log('seamdrag-probe: PASS — FT, Tempo, SSTV, RTTY, CW, Phone, PSK, JTTY and JS8 dividers follow the pointer with no ResizeObserver loop (in edit mode, Tempo outside it), each box is inert outside edit mode except Tempo’s, and a header change under a held press is not lost')
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
