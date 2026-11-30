// Tempo's waterfall made tall, in real Chrome: `scripts/browser-probe --desktop tempotall`.
//
// THE REPORT (#549): "i seem to not be able to resize the waterfall display ... when i try to drag it down it just
// blocks". The three-pane screen let its waterfall row drag to 65 % of the window, the panes under it held by a floor
// of their own. In the board frame the waterfall is a widget in the head, and the head's fill height stopped at 30 %
// of the window, the cap every frame's head has. Tempo's head may now take up to 65 %, and only what the canvas under
// it does not need for its floor (cockpit-panes.css `.board-head`, `--board-head-room`).
//
// The probe serves the REAL app with src/api.ts swapped for probe/waterfalls-api.ts, opens Tempo with fresh storage
// at each size, and asserts:
//   1. THE DRAG REACHES THE TARGET: a real pointer drag of the divider under the head to the window's foot leaves the
//      waterfall at least `TARGET` of the window, unless the canvas's floor stops it first (then it stops exactly
//      there, ±2 px), and never more than 65 % plus a pixel.
//   2. THE PANES BELOW KEEP THEIR FLOOR: the canvas stands at least its floor (its own min-height: min(18em, 25 % of
//      the window)) tall,
//      and the frame does not scroll (the whole frame, strip and dock included, fits the window).
//   3. THE TX DOCK AND STOP TX DO NOT SHRINK, and stand inside the window; Stop TX is the topmost element at its
//      centre.
//   4. A STORED HEIGHT LARGER THAN THE WINDOW CLAMPS ON LOAD: a head fill height of 200 em stored for every width
//      class, read on this window, draws the same as the drag's end (checks 1-3 hold).
// exit: 0 held everywhere · 1 a red · 2 the screen never drew its divider
import { createServer } from 'vite'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, LAPTOP, QHD, UHD, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__tempotall-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** The floor and 1080p, and the tall windows, where the head's own ceilings (the cap, the schema's em bound) bind first. */
const SIZES = [LAPTOP, FHD, QHD, UHD]
/** The share of the window the waterfall must reach where the canvas's floor leaves room (the three-pane's 65 %). */
const TARGET = 0.65
const LABEL = 'Waterfall and scope height'
const SHOTS = process.env.TEMPOTALL_SHOTS
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { chat: true } })
const MEASURE_ONLY = process.argv.includes('--measure')

const stub = await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')
const names = [...(await readFile(REAL_API, 'utf8')).matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`).join('\n')
const swap = {
  name: 'tempotall-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-tempotall-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
await fetch(`${origin}/`).then((r) => r.text())
const browser = await chrome()

async function openPage(size, extra = {}) {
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
  await go(`${origin}/probe-blank`)
  await sleep(300)
  const ls = { 'nexus.workspace': 'msg', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', 'nexus.locale': 'en', ...extra }
  await ev(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await go(`${origin}/#chat`)
  const mouse = (type, x, y, buttons) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 })
  const frame = () => ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))')
  const shot = async (file) => {
    if (!SHOTS) return
    const { data } = await call('Page.captureScreenshot', { format: 'png' })
    const { writeFile } = await import('node:fs/promises')
    await mkdir(SHOTS, { recursive: true })
    await writeFile(join(SHOTS, file), Buffer.from(data, 'base64'))
  }
  return { ev, mouse, frame, shot, close: () => browser.call('Target.closeTarget', { targetId }) }
}

const SEP = `[...document.querySelectorAll('main.board-frame[data-frame="tempo"] [role=separator][aria-label=${JSON.stringify(LABEL)}]')].find((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().height > 0)`
const seamAt = (p) => p.ev(`(() => { const s = ${SEP}; if (!s) return null; const r = s.getBoundingClientRect(); return { x: Math.round(r.left + Math.min(r.width / 2, 200)), y: r.top + r.height / 2 } })()`)
async function drawn(p) {
  for (let i = 0; i < 80; i++) {
    const s = await seamAt(p).catch(() => null)
    if (s) return s
    await sleep(250)
  }
  return null
}

/** Everything the checks read, in CSS px. */
const MEASURE = `(() => {
  const frame = [...document.querySelectorAll('main.board-frame[data-frame="tempo"]')].find((f) => f.closest('[hidden]') == null)
  // Rects are the window's px (zoomed: where a box stands on the window); h and w are the element's own CSS px (the
  // rect over its zoom), the unit its min-height, --vh-eff and the divider's values are in.
  const zoom = (e) => { const z = e.currentCSSZoom; return typeof z === 'number' && z > 0 ? z : 1 }
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); const z = zoom(e); return { top: b.top, bottom: b.bottom, h: b.height / z, w: b.width / z, cx: b.left + b.width / 2, cy: b.top + b.height / 2 } }
  const vh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vh-eff')) || innerHeight
  const canvas = frame.querySelector(':scope > .board-canvas')
  const stop = [...frame.querySelectorAll('.op-btn.stop:not([data-stop-mirror])')].find((b) => b.getBoundingClientRect().width > 0)
  const s = r(stop)
  const top = s ? document.elementFromPoint(s.cx, s.cy) : null
  return {
    vh, innerH: innerHeight,
    wf: r(frame.querySelector('.board-head [data-widget="waterfall"]')),
    head: r(frame.querySelector('.board-head')),
    canvas: r(canvas),
    canvasFloor: parseFloat(getComputedStyle(canvas).minHeight),
    convo: r(frame.querySelector('[data-widget="tempoConversation"]')),
    dock: r(frame.querySelector(':scope > .cockpit-txdock')),
    strip: r(frame.querySelector(':scope > .cockpit-txstrip')),
    stop: s,
    stopTopmost: !!(stop && top && (top === stop || stop.contains(top))),
    frameOverflow: frame.scrollHeight - frame.clientHeight,
    frameBottom: frame.getBoundingClientRect().bottom,
    aria: (() => { const e = ${SEP}; return e ? [e.getAttribute('aria-valuenow'), e.getAttribute('aria-valuemax')] : null })(),
  }
})()`

async function settle(p) {
  await p.frame()
  await sleep(250)
  await p.frame()
}

/** The divider dragged by a real pointer to the window's foot, in steps. */
async function dragToFoot(p, size) {
  const s = await seamAt(p)
  await p.mouse('mouseMoved', s.x, s.y, 0)
  await p.mouse('mousePressed', s.x, s.y, 1)
  const steps = 24
  for (let i = 1; i <= steps; i++) {
    await p.mouse('mouseMoved', s.x, s.y + ((size.h - 4 - s.y) * i) / steps, 1)
    await p.frame()
  }
  await p.mouse('mouseReleased', s.x, size.h - 4, 0)
  await settle(p)
  await sleep(300)
}

const fmt = (m) => `wf ${Math.round(m.wf.h)} (${((100 * m.wf.h) / m.vh).toFixed(1)} %), canvas ${Math.round(m.canvas.h)} (floor ${Math.round(m.canvasFloor)}), conversation ${Math.round(m.convo?.h ?? 0)}, strip ${Math.round(m.strip?.h ?? 0)}@${Math.round(m.strip?.top ?? 0)}, Stop TX ${m.stop ? `${Math.round(m.stop.h)}×${Math.round(m.stop.w)}@${Math.round(m.stop.top)}` : 'MISSING'}, dock ${Math.round(m.dock?.h ?? 0)}@${Math.round(m.dock?.top ?? 0)}–${Math.round(m.dock?.bottom ?? 0)}, frame overflow ${m.frameOverflow}, aria ${m.aria?.join('/')}`

/** Checks 1-3 on one measure against the stock one. Returns the reds. */
function judge(m, stock) {
  const reds = []
  const ceiling = 0.65 * m.vh + 1
  const floorStops = m.canvas.h <= m.canvasFloor + 2
  if (m.wf.h > ceiling) reds.push(`the waterfall ${Math.round(m.wf.h)} is over 65 % of the window (${Math.round(ceiling)})`)
  if (m.wf.h < TARGET * m.vh - 1 && !floorStops) reds.push(`the waterfall stopped at ${((100 * m.wf.h) / m.vh).toFixed(1)} % with the canvas at ${Math.round(m.canvas.h)}, above its floor ${Math.round(m.canvasFloor)}`)
  if (m.canvas.h < m.canvasFloor - 1) reds.push(`the canvas ${Math.round(m.canvas.h)} is under its floor ${Math.round(m.canvasFloor)}`)
  if (m.frameOverflow > 1) reds.push(`the frame scrolls by ${m.frameOverflow} px`)
  if (!m.stop) reds.push('Stop TX is not drawn')
  else {
    if (Math.abs(m.stop.h - stock.stop.h) > 0.5 || Math.abs(m.stop.w - stock.stop.w) > 0.5) reds.push(`Stop TX changed size: ${Math.round(m.stop.w)}×${Math.round(m.stop.h)}, was ${Math.round(stock.stop.w)}×${Math.round(stock.stop.h)}`)
    if (m.stop.top < 0 || m.stop.bottom > m.innerH) reds.push(`Stop TX is off the window (${Math.round(m.stop.top)}–${Math.round(m.stop.bottom)})`)
    if (!m.stopTopmost) reds.push('Stop TX is not the topmost element at its centre')
  }
  if (!m.dock) reds.push('the dock is not drawn')
  else {
    if (Math.abs(m.dock.h - stock.dock.h) > 0.5) reds.push(`the dock changed height: ${Math.round(m.dock.h)}, was ${Math.round(stock.dock.h)}`)
    if (m.dock.bottom > m.innerH + 0.5) reds.push(`the dock runs off the window (${Math.round(m.dock.bottom)} > ${m.innerH})`)
  }
  return reds
}

let code = 0
const report = []
try {
  for (const size of SIZES) {
    const where = `${size.w}×${size.h}`
    const p = await openPage(size)
    let stock = null
    try {
      if (!(await drawn(p))) {
        console.error(`tempotall-probe: ${where}: the waterfall divider never drew`)
        code = Math.max(code, 2)
        continue
      }
      await sleep(800)
      stock = await p.ev(MEASURE)
      await p.shot(`${where}-1-default.png`)
      await dragToFoot(p, size)
      const dragged = await p.ev(MEASURE)
      await p.shot(`${where}-2-dragged.png`)
      console.log(`tempotall-probe: ${where} default: ${fmt(stock)}`)
      const reds = MEASURE_ONLY ? [] : judge(dragged, stock)
      console.log(`tempotall-probe: ${reds.length ? 'RED' : 'ok '} ${where} dragged to the foot: ${fmt(dragged)}${reds.length ? ` — ${reds.join('; ')}` : ''}`)
      if (reds.length) code = Math.max(code, 1)
      report.push({ size: where, stock, dragged })
    } finally {
      await p.close()
    }
    // Check 4: a stored height too tall for this window, read on load.
    const tall = JSON.stringify({ xs: 200, sm: 200, md: 200, lg: 200, xl: 200, xxl: 200, xxxl: 200 })
    const q = await openPage(size, { 'nexus.tempo.headFill': tall, 'nexus.tempo.headFillFromThreePane': '1' })
    try {
      if (!(await drawn(q))) {
        console.error(`tempotall-probe: ${where} stored 200 em: the waterfall divider never drew`)
        code = Math.max(code, 2)
        continue
      }
      await sleep(800)
      const loaded = await q.ev(MEASURE)
      await q.shot(`${where}-3-stored-60em.png`)
      const reds = MEASURE_ONLY ? [] : judge(loaded, stock)
      console.log(`tempotall-probe: ${reds.length ? 'RED' : 'ok '} ${where} stored 200 em, on load: ${fmt(loaded)}${reds.length ? ` — ${reds.join('; ')}` : ''}`)
      if (reds.length) code = Math.max(code, 1)
    } finally {
      await q.close()
    }
  }
  if (code === 0 && !MEASURE_ONLY) console.log(`tempotall-probe: PASS — Tempo's waterfall drags to ${TARGET * 100} % of the window or to the canvas's floor, the canvas keeps its floor, the frame does not scroll, Stop TX and the dock keep their size, and a stored height too tall clamps on load`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
