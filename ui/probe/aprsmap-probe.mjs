// The APRS cockpit's map in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop aprsmap`.
//
// The APRS map took the Connect map's tools: a toolbar (the map picker, the age and kind filters, Tracks,
// Labels, Map on the left, zoom and Centre), a Layers panel, trails and labels, and the station card over the
// map; in the board frame the card is a widget of its own beside the map. The probe serves the REAL app (index.html, main.tsx, App) with the app's own Vite config and src/api.ts
// swapped for probe/waterfalls-api.ts with probe/aprsmap-api.ts appended (a small local net, one car with a
// track), opens APRS with fresh storage at the representative screens (probe/sizes.mjs SAFETY_CORE: 1366×768 at 175 %
// and the comfort floor up, to 4K at 200 %), and asserts:
//   1. Nothing scrolls sideways: not the page, not the cockpit.
//   2. Stop TX and the TX latch are on screen and the topmost thing where they stand.
//   3. Every control of the map's toolbar is inside the map and the topmost thing where it stands, and the
//      Layers panel is on the map.
//   4. The map draws: its canvas is the map's size and has stations and land painted on it.
//   5. A station picked in the list opens its card (in its own widget, in the window; or inside the map, below the
//      toolbar, where the board holds no card widget), with Follow on screen,
//      and Stop TX and the latch are still on screen with the card open. Where the board holds the card as a tab beside
//      Messages, Messages is in front as the station is picked, and the card must come in front of it.
//   6. The internet chip opens its panel where it can be seen and used: the topmost thing at the panel's centre is
//      the panel, and every control in it (the feed switch, Radius, Watched calls) is in the window and the topmost
//      thing where it stands. The chip stands in the radio line, whose row clips what runs past it (radioLine.css), so
//      a panel drawn inside the row was cut to the row and the map toolbar was what a click there reached.
// THE CONTROL, run every time: a planted rule that stops the toolbar wrapping (one 3000 px row) at the floor
// must make check 3 fail. If it passes, the check cannot fail and the probe says so instead of passing. In the same
// run a planted rule that cuts the internet panel away (`clip-path`) must make check 6 fail.
// AND THE BODY'S FLOOR (the app pinned at 150–175 % on screens where the header and the TX strip take most of the
// shell): the body (the board frame's canvas), the map and the rail (the station list), is at least 10em tall (its own
// em), and the map and the rail are both drawn. It was 0 px where the two took the whole shell, the beacon's fields clipped where the TX strip stands
// (900×600 at 175 %, and 1366×768 at the OS's 150 % with the app at 150 %, measured on the old cockpit). In the board
// frame the head and the TX strip leave the canvas room at those sizes, so the squeeze is planted as well (the head as
// tall as the window can never hold) and the floor must hold the body there too. ITS CONTROL: under the squeeze, the
// floor taken away (`min-height: 0`) at 900×600 / 175 % must leave the body under it.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the page never drew APRS
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { CORE, FLOOR_150, SAFETY_CORE, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__aprsmap-api.ts')
const SIZES = SAFETY_CORE
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { aprs: true } })
const PLANT = '.aprs-map-toolbar { flex-wrap: nowrap !important } .aprs-map-toolbar::after { content: ""; flex: 0 0 3000px }'
const INET_PLANT = '.aprs-inet-panel { clip-path: inset(0 0 100% 0) !important }'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const MEASURE = `(() => {
  // APRS stands in its board frame (AprsCockpit frame): the frame is its shell.
  const shell = document.querySelector('main.board-frame[data-frame="aprs"]')
  const map = shell?.querySelector('.aprs-map')
  const canvas = map?.querySelector('.map-canvas-wrap > canvas')
  if (!shell || !map || !canvas || !document.documentElement.getAttribute('data-viewport')) return null
  const vis = (el) => el && el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
  const top = (b) => {
    const q = b.getBoundingClientRect()
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === b || b.contains(t))
  }
  const reach = (b) => {
    if (!vis(b)) return false
    const q = b.getBoundingClientRect()
    if (q.bottom > innerHeight + 0.5 || q.top < -0.5 || q.right > innerWidth + 0.5 || q.left < -0.5) return false
    return top(b)
  }
  const btn = (re) => [...shell.querySelectorAll('button')].find((b) => vis(b) && re.test(b.textContent.trim()))
  const m = map.getBoundingClientRect()
  const inMap = (el) => { const q = el.getBoundingClientRect(); return q.left >= m.left - 0.5 && q.right <= m.right + 0.5 && q.top >= m.top - 0.5 && q.bottom <= m.bottom + 0.5 }
  const bar = map.querySelector('.aprs-map-toolbar')
  const tools = bar ? [...bar.querySelectorAll('button, select')].filter((e) => e.closest('[hidden]') == null) : []
  const off = tools.filter((e) => !(vis(e) && inMap(e) && reach(e))).map((e) => e.getAttribute('aria-label') || e.title || e.textContent.trim())
  // What the canvas holds: painted pixels in a coarse grid (the base map and the stations both count).
  const ctx = canvas.getContext('2d')
  let painted = 0
  try {
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    for (let i = 0; i < d.length; i += 4 * 97) if (d[i + 3] > 0) painted++
  } catch { painted = -1 }
  // In the frame the card is a board widget of its own (aprsStationCard), beside the map, not over it.
  const card = shell.querySelector('.aprs-card')
  const cardOwn = card?.closest('[data-widget="aprsStationCard"]') != null
  const se = document.scrollingElement
  return {
    vp: document.documentElement.getAttribute('data-viewport'),
    pageX: Math.max(0, se.scrollWidth - se.clientWidth),
    pageY: Math.max(0, se.scrollHeight - se.clientHeight),
    shellX: Math.max(0, shell.scrollWidth - shell.clientWidth),
    stops: [['Stop TX', btn(/^stop tx$/i)], ['TX latch', shell.querySelector('.cockpit-txstrip button[aria-pressed]') ?? btn(/^tx (on|off)$/i)]]
      .map(([n, b]) => [n, b ? reach(b) : null]),
    tools: tools.length,
    off,
    layers: !!map.querySelector('.map-layers') && inMap(map.querySelector('.map-layers')),
    canvas: { w: Math.round(canvas.getBoundingClientRect().width), h: Math.round(canvas.getBoundingClientRect().height), painted },
    wrap: (() => { const r = map.querySelector('.map-canvas-wrap').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } })(),
    card: card ? (() => {
      const c = card.getBoundingClientRect(), b = bar.getBoundingClientRect()
      const follow = [...card.querySelectorAll('button')].find((x) => /^follow$/i.test(x.textContent.trim()))
      // In its own widget the card scrolls in its pane, as the operator scrolls it: Follow is judged scrolled to.
      if (cardOwn && follow) follow.scrollIntoView({ block: 'nearest' })
      const inWin = c.top >= -0.5 && c.left >= -0.5 && c.right <= innerWidth + 0.5
      return { own: cardOwn, front: vis(card), inMap: cardOwn ? inWin : inMap(card), belowBar: cardOwn || c.top >= b.bottom - 0.5, follow: follow ? reach(follow) : null }
    })() : null,
  }
})()`

// Check 6: the internet panel, after its chip is clicked.
const INET = `(() => {
  const p = document.querySelector('.aprs-inet-panel')
  if (!p) return null
  const q = p.getBoundingClientRect()
  const on = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0 || r.top < -0.5 || r.left < -0.5 || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5) return false
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return t != null && (t === el || el.contains(t))
  }
  const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
  return {
    box: [Math.round(q.left), Math.round(q.top), Math.round(q.width), Math.round(q.height)],
    centre: hit != null && p.contains(hit),
    hit: hit ? hit.tagName.toLowerCase() + (hit.className && typeof hit.className === 'string' ? '.' + hit.className.trim().split(/\\s+/).join('.') : '') : null,
    off: [...p.querySelectorAll('input, [role="switch"]')].filter((c) => !on(c)).map((c) => c.closest('label')?.textContent.trim() || c.type),
    controls: p.querySelectorAll('input, [role="switch"]').length,
  }
})()`

// THE API SWAP — the waterfalls probe's answers with the APRS ones appended.
const realSrc = await readFile(REAL_API, 'utf8')
const stubSrc = (await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')) + '\n' + (await readFile(join(UI, 'probe', 'aprsmap-api.ts'), 'utf8'))
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode =
  stubSrc +
  `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names
    .filter((n) => !own.has(n))
    .map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`)
    .join('\n')
const swap = {
  name: 'aprsmap-probe-api',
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

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-aprsmap-probe-'))
const server = await createServer({
  root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function measure(size, css = null) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const settle = async () => {
    let m = null
    let last = null
    for (let i = 0; i < 40; i++) {
      await sleep(250)
      m = await evaluate(MEASURE)
      if (last && JSON.stringify(m) === JSON.stringify(last)) break
      last = m
    }
    return m
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    const ls = { 'nexus.workspace': 'dx', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark' }
    await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
    await call('Page.navigate', { url: `${origin}/#aprs` })
    let m = null
    for (let i = 0; i < 120 && !m; i++) {
      await sleep(250)
      m = await evaluate(MEASURE).catch(() => null)
    }
    if (!m) return null
    if (css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    const before = await settle()
    // Pick the car in the station list, with Messages in front where it is a tab: its card opens.
    const tabbed = await evaluate(`(() => { const t = [...document.querySelectorAll('main.board-frame[data-frame="aprs"] [role="tab"]')].find((x) => x.textContent === 'Messages'); t?.click(); return t?.getAttribute('role') === 'tab' })()`)
    await sleep(300)
    await evaluate(`(() => { const r = [...document.querySelectorAll('.aprs-table tbody tr')].find((x) => x.textContent.includes('KD9TAW-9')); r?.click(); return !!r })()`)
    const after = await settle()
    // Open the internet chip's panel.
    await evaluate(`(() => { document.querySelector('button.aprs-inet')?.click(); return 1 })()`)
    let inet = null
    for (let i = 0; i < 20 && !inet; i++) {
      await sleep(150)
      inet = await evaluate(INET)
    }
    return { before, after, inet, tabbed }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

function reds(tag, { before: m, after: a, inet: i }) {
  const out = []
  if (m.pageX > 0 || m.pageY > 0) out.push(`${tag}: the page scrolls (${m.pageX} sideways, ${m.pageY} down)`)
  if (m.shellX > 0) out.push(`${tag}: the APRS cockpit scrolls ${m.shellX} px sideways`)
  for (const [label, ok] of m.stops) if (ok !== true) out.push(`${tag}: ${label} is ${ok === null ? 'missing' : 'not on screen or covered'}`)
  if (m.tools < 9) out.push(`${tag}: the map toolbar has ${m.tools} controls, expected the picker, two filters, Tracks, Labels, Map on the left, zoom and Centre`)
  if (m.off.length) out.push(`${tag}: map toolbar controls outside the map or covered: ${m.off.join(', ')}`)
  if (!m.layers) out.push(`${tag}: no Layers panel on the map`)
  if (m.canvas.w < m.wrap.w - 2 || m.canvas.h < m.wrap.h - 2 || m.canvas.h < 100) out.push(`${tag}: the map canvas is ${m.canvas.w}×${m.canvas.h} in a ${m.wrap.w}×${m.wrap.h} map`)
  if (!(m.canvas.painted > 50)) out.push(`${tag}: the map canvas is blank (${m.canvas.painted} painted samples)`)
  if (!a.card) out.push(`${tag}: picking a station in the list opened no card`)
  else {
    if (!a.card.front) out.push(`${tag}: the card of the station picked stands behind another tab`)
    if (!a.card.inMap) out.push(`${tag}: the station card runs outside ${a.card.own ? 'the window' : 'the map'}`)
    if (!a.card.belowBar) out.push(`${tag}: the station card covers the map toolbar`)
    if (a.card.follow !== true) out.push(`${tag}: the card's Follow is ${a.card.follow === null ? 'missing' : 'not on screen'}`)
  }
  for (const [label, ok] of a.stops) if (ok !== true) out.push(`${tag}: with the card open, ${label} is not on screen or covered`)
  if (!i) out.push(`${tag}: clicking the internet chip opened no panel`)
  else {
    if (!i.centre) out.push(`${tag}: the internet panel at ${i.box.join(',')} is not what is drawn at its centre (${i.hit} is): it is cut away or covered`)
    if (i.controls < 3) out.push(`${tag}: the internet panel has ${i.controls} controls, expected the feed switch, Radius and Watched calls`)
    if (i.off.length) out.push(`${tag}: internet panel controls not on screen or covered: ${i.off.join(', ')}`)
  }
  return out
}

/** The body, the map and the rail, in layout px, at a screen with the app pinned at `scale`. */
async function measureBody(size, scale, css = null) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  // APRS stands in its board frame: the body is the frame's canvas, the map its map widget and the rail its station
  // list widget (the old cockpit's .aprs-body, .aprs-map and .aprs-rail, which the main window no longer draws).
  const BODY = `(() => { const shell = [...document.querySelectorAll('main.board-frame[data-frame="aprs"]')].find((e) => e.getBoundingClientRect().height > 0), body = shell?.querySelector(':scope > .board-canvas')
    if (!body || !document.documentElement.getAttribute('data-viewport')) return null
    const z = shell.getBoundingClientRect().height / shell.offsetHeight, h = (e) => e ? Math.round(e.getBoundingClientRect().height / z * 10) / 10 : null
    return { body: h(body), map: h(body.querySelector('[data-widget="aprsMap"]')), rail: h(body.querySelector('[data-widget="aprsStations"]')), floor: 10 * parseFloat(getComputedStyle(body).fontSize) } })()`
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    const ls = { 'nexus.workspace': 'dx', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', 'nexus-ui-scale-mode': scale }
    await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
    await call('Page.navigate', { url: `${origin}/#aprs` })
    let m = null
    for (let i = 0; i < 120 && !m; i++) {
      await sleep(250)
      m = await evaluate(BODY).catch(() => null)
    }
    if (!m) return null
    if (css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    let last = null
    for (let i = 0; i < 40; i++) {
      await sleep(250)
      m = await evaluate(BODY)
      if (last && JSON.stringify(m) === JSON.stringify(last)) break
      last = m
    }
    return m
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}
/** The squeeze the body's floor exists for, planted: the frame's head taller than the window. */
const SQUEEZE = '.board-frame[data-frame="aprs"] > .board-head { min-height: 1600px !important }'
const BODY_SIZES = [[FLOOR_150, '150'], [offMatrix(900, 600), '175'], [offMatrix(900, 600), '150'], [CORE[0], '100']]

let code = 0
const red = (msg) => {
  console.error(`aprsmap-probe: RED — ${msg}`)
  code = 1
}
let tabs = 0
try {
  for (const size of SIZES) {
    const tag = size.name
    const r = await measure(size)
    if (!r) {
      console.error(`aprsmap-probe: APRS at ${tag} never drew`)
      process.exitCode = 2
      throw new Error('no APRS')
    }
    const m = r.before
    if (r.tabbed) tabs++
    console.log(`aprsmap-probe: ${tag.padEnd(18)} viewport ${m.vp}, map ${m.wrap.w}×${m.wrap.h}, ${m.tools} toolbar controls, canvas painted ${m.canvas.painted}, card ${r.after.card ? 'open' : 'none'}${r.tabbed ? ' (picked with Messages in front)' : ''}, internet panel ${r.inet ? r.inet.box.join(',') : 'none'}`)
    for (const x of reds(tag, r)) red(x)
  }
  if (!tabs) red('no screen had Messages as a tab: the card behind a tab was never looked at')
  // THE CONTROL.
  const r = await measure(SIZES[0], PLANT + ' ' + INET_PLANT)
  const planted = r ? reds(`${SIZES[0].name} (planted)`, r) : []
  const caught = planted.filter((x) => x.includes('toolbar controls outside'))
  if (caught.length === 0) red('CONTROL FAILED — a toolbar forced onto one 3000 px row passed check 3; the check cannot fail')
  else console.log(`aprsmap-probe: CONTROL — ${caught[0]} (caught)`)
  const cut = planted.filter((x) => x.includes('internet panel at'))
  if (cut.length === 0) red('CONTROL FAILED — an internet panel cut away by a planted clip-path passed check 6; the check cannot fail')
  else console.log(`aprsmap-probe: CONTROL — ${cut[0]} (caught)`)
  for (const [size, scale] of BODY_SIZES) {
    const b = await measureBody(size, scale)
    const tag = `${size.name} at ${scale} %`
    if (!b) red(`APRS at ${tag}: the body never drew`)
    else if (b.body < b.floor - 0.5 || !(b.map > 0) || !(b.rail > 0)) red(`APRS at ${tag}: the body is ${b.body} layout px (map ${b.map}, rail ${b.rail}), under its 10em (${b.floor} px) floor or a part of it not drawn`)
    else console.log(`aprsmap-probe: ${tag.padEnd(26)} body ${b.body} layout px, map ${b.map}, rail ${b.rail}`)
  }
  // In the board frame the head and the TX strip no longer take the shell at these sizes, so the floor alone binds
  // nowhere: the squeeze is planted (the head as tall as the window can never hold), and the floor must then hold the
  // body, and with it taken away the body must fall under it.
  const sq = await measureBody(offMatrix(900, 600), '175', SQUEEZE)
  if (!sq) red('APRS at 900×600 / 175 % with the head squeezing the shell: the body never drew')
  else if (sq.body < sq.floor - 0.5 || !(sq.map > 0) || !(sq.rail > 0)) red(`APRS at 900×600 / 175 % with the head squeezing the shell: the body is ${sq.body} layout px (map ${sq.map}, rail ${sq.rail}), under its 10em (${sq.floor} px) floor or a part of it not drawn`)
  else console.log(`aprsmap-probe: 900×600 (off-matrix) at 175 % with the head squeezing the shell: body ${sq.body} layout px, map ${sq.map}, rail ${sq.rail}`)
  const bc = await measureBody(offMatrix(900, 600), '175', SQUEEZE + ' .board-frame[data-frame="aprs"] > .board-canvas { min-height: 0 !important }')
  if (!bc || bc.body >= bc.floor - 0.5) red(`CONTROL FAILED — with the body's floor taken away under the squeeze the body at 900×600 / 175 % is ${bc?.body}; the floor check cannot fail`)
  else console.log(`aprsmap-probe: CONTROL — the body's floor taken away under the squeeze at 900×600 / 175 %: ${bc.body} layout px (caught)`)
  if (code === 0) console.log(`aprsmap-probe: PASS — the APRS map and its toolbar fit at ${SIZES.map((s) => s.name).join(', ')}, the map draws, the card opens (in its widget or inside the map), the internet panel opens where it can be used, Stop TX and the TX latch stay on screen, the body keeps its 10em floor where the app is pinned large, and the controls were caught`)
  process.exitCode = process.exitCode || code
} catch (e) {
  if (!process.exitCode) {
    console.error(`aprsmap-probe: ${e?.stack ?? e}`)
    process.exitCode = 2
  }
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
