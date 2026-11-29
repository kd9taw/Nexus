// The transmit meters with the finals temperature and the COMP row's controls, in real Chrome, for
// what jsdom cannot see: `scripts/browser-probe --desktop txmeters`.
//
// The probe serves src/probe/txmeters.tsx with the app's own Vite config at the representative screens
// (probe/sizes.mjs SAFETY_CORE: 1366×768 at 175 %, under the comfort floor, and the floor up to 4K at 200 %), in °C and in °F, and asserts, in Phone's dock, the TX strip's meters cell (the
// compact dock, md and up; there the strip must also stay one line, no taller than its own buttons, with
// Stop TX on top) and Operate's telemetry cell:
//   · nothing scrolls sideways: the page, the panels and every meter row are no wider than they show;
//   · the COMP row's level bar is a usable width beside its PROC and bandwidth chips, and the row is
//     no taller than a meter row without them;
//   · the level bar, PROC, the bandwidth chip and both temperature rows are the topmost thing where
//     they stand, and the temperatures read in the chosen units;
//   · a real mouse drag on the bar sets the level where the pointer is, and real clicks on PROC and
//     the chip ask for the processor off and the radio's next step;
//   · all of that with the needle faces too, whose dials must be as high as the readout and, on the
//     windows 1920 px and wider, about twice the old face's arc, with the strip still no taller. (md windows such
//     as 1440×900 draw it about 6em, which the operator ruled fine, 2026-11-12. Under the comfort floor the layout
//     is best effort; the COMP-silent sweep below still runs there for Stop TX's place at unkey.)
//
//   · after an over in which COMP stayed silent, its "⊘ not reported" note whole inside its host, and in
//     Operate's cell (which clips) inside its row too, at xs through xl and at 100 % and 175 % zoom, with
//     the Operate cell and Stop TX where they stood while keyed. Its control widens the note.
//
//   · the large TX meters pane, in its real frame: in a short pane no face stands over another, and where
//     the rows cannot all fit (two columns forced) they keep their floor and the pane body scrolls to the last.
//     Its control puts back a track with no floor, where the faces must overlap and the probe must see it.
//
// THE CONTROL, run every time: the same page with a 400-character bandwidth step. There the probe
// must see the COMP row overflow; if it does not, the check cannot fail and the probe says so.
//
// exit: 0 every size clear · 1 a red, or a control that could not fail · 2 a page never drew
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, SAFETY_CORE, FHD, LAPTOP, QHD, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const SIZES = SAFETY_CORE.map((s, i) => ({ ...s, units: i % 2 ? 'imperial' : 'metric' }))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const MEASURE = `(() => {
  const topmost = (el) => {
    if (!el) return false
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return false
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false
    const hit = document.elementFromPoint(x, y)
    return hit != null && el.contains(hit)
  }
  const wider = (el) => (el ? el.scrollWidth - el.clientWidth : null)
  const dock = document.querySelector('[data-probe="dock"] .ph-txmeters')
  const cell = document.querySelector('[data-probe="cell"]')
  if (!dock || !cell) return null
  const rows = [...dock.querySelectorAll('.ph-txmeter')]
  const comp = dock.querySelector('.ph-txmeter.has-ctl')
  const swr = rows[0]
  const track = comp?.querySelector('[role="slider"]')
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  const temps = (root) => [...root.querySelectorAll('.ph-txmeter.temp')].map((r) => ({
    label: r.querySelector('.ph-txmeter-label').textContent,
    value: r.querySelector('.ph-txmeter-value').textContent,
    on: topmost(r.querySelector('.ph-txmeter-value')),
  }))
  return {
    page: wider(document.scrollingElement),
    dock: wider(dock),
    rowOverflow: Math.max(...rows.map(wider)),
    cellOverflow: cell.querySelector('.ph-txmeters').scrollWidth - cell.clientWidth,
    compH: comp ? Math.round(comp.getBoundingClientRect().height) : null,
    swrH: Math.round(swr.getBoundingClientRect().height),
    trackW: track ? Math.round(track.getBoundingClientRect().width) : null,
    track: track ? box(track) : null,
    trackOn: topmost(track),
    procOn: topmost(comp?.querySelector('[data-ctl="proc"]')),
    proc: comp?.querySelector('[data-ctl="proc"]') ? box(comp.querySelector('[data-ctl="proc"]')) : null,
    bwOn: topmost(comp?.querySelector('[data-ctl="txbw"]')),
    bw: comp?.querySelector('[data-ctl="txbw"]') ? box(comp.querySelector('[data-ctl="txbw"]')) : null,
    dockTemps: temps(dock),
    cellTemps: temps(cell),
    // The needle faces, where they are drawn: the narrowest dial in the dock or strip host, in em, so
    // a window's zoom cannot pass for a size, and how high a dial stands.
    dialEm: (() => {
      const dials = [...dock.querySelectorAll('.ph-txneedle-dial')]
      if (!dials.length) return null
      return Math.min(...dials.map((d) => d.getBoundingClientRect().width)) / parseFloat(getComputedStyle(dock).fontSize)
    })(),
    dialH: (() => {
      const d = dock.querySelector('.ph-txneedle-dial')
      return d ? Math.round(d.getBoundingClientRect().height) : null
    })(),
    // The strip host only: the strip's height against its own buttons. The meters must not raise it.
    strip: (() => {
      const s = document.querySelector('[data-probe="strip"]')
      if (!s) return null
      const stop = s.querySelector('.op-btn.stop').getBoundingClientRect()
      const cs = getComputedStyle(s)
      const chrome = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
      const cluster = s.querySelector('.cq-txctl').getBoundingClientRect()
      return { h: Math.round(s.getBoundingClientRect().height), button: Math.round(stop.height), cluster: Math.round(cluster.height), chrome: Math.round(chrome), stopOn: topmost(s.querySelector('.op-btn.stop')) }
    })(),
  }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-txmeters-probe-'))
const server = await createServer({
  root: UI,
  configFile: join(UI, 'vite.config.ts'),
  cacheDir,
  logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, strictPort: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function measure(size, units, control, host, needle = false) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true })
    return r.exceptionDetails ? { error: r.exceptionDetails.exception?.description ?? r.exceptionDetails.text } : r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/txmeters.html?units=${units}${control ? '&control=1' : ''}${host === 'strip' ? '&host=strip' : ''}${needle ? '&needle=1' : ''}` })
  let last = null
  for (let i = 0; i < 80; i++) {
    await sleep(150)
    const now = await evaluate(MEASURE)
    if (now && !now.error && last && JSON.stringify(now) === JSON.stringify(last)) break
    last = now
  }
  let asked = null
  if (last && !last.error && !control && last.track && last.proc && last.bw) {
    const mouse = (type, x, y, buttons = 1) =>
      call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 })
    const t = last.track
    const y = t.y + t.h / 2
    await mouse('mousePressed', t.x + t.w * 0.75, y)
    await mouse('mouseMoved', t.x + t.w * 0.25, y)
    await mouse('mouseReleased', t.x + t.w * 0.25, y, 0)
    for (const b of [last.proc, last.bw]) {
      await mouse('mousePressed', b.x + b.w / 2, b.y + b.h / 2)
      await mouse('mouseReleased', b.x + b.w / 2, b.y + b.h / 2, 0)
    }
    await sleep(200)
    asked = await evaluate('window.__asked')
  }
  await browser.call('Target.closeTarget', { targetId })
  return { m: last, asked }
}

/** What is wrong with a measure, as words; empty when nothing is. */
function faults(m, units, needle = false, w = 0) {
  const f = []
  if (needle) {
    // 8em from 1920 px up only (operator ruling, 2026-11-12: "about 6em at md is fine"; 1440×900 draws 6.06em).
    if (!(m.dialEm > (w >= 1920 ? 8 : 1.5))) f.push(`the narrowest needle dial is ${m.dialEm}em wide`)
    if (!(m.dialH >= 24)) f.push(`a needle dial is ${m.dialH} px high`)
  }
  if (m.page > 0) f.push(`the page scrolls sideways by ${m.page} px`)
  if (m.dock > 0) f.push(`the dock's meters are ${m.dock} px wider than they show`)
  if (m.rowOverflow > 0) f.push(`a meter row overflows by ${m.rowOverflow} px`)
  if (m.cellOverflow > 0) f.push(`the Operate cell's meters overflow it by ${m.cellOverflow} px`)
  if (m.compH == null || m.compH > m.swrH) f.push(`the COMP row is ${m.compH} px high against a meter row's ${m.swrH}`)
  if (!(m.trackW >= 40)) f.push(`the level bar is ${m.trackW} px wide`)
  if (!m.trackOn) f.push('the level bar is not reachable')
  if (!m.procOn) f.push('PROC is not reachable')
  if (!m.bwOn) f.push('the bandwidth chip is not reachable')
  const unit = units === 'imperial' ? '°F' : '°C'
  const want = units === 'imperial' ? ['RIG 117°F', 'AMP 126°F'] : ['RIG 47°C', 'AMP 52°C']
  if (m.strip) {
    // One line: no taller than its own TX cluster and its padding and border, and Stop TX on top.
    if (m.strip.h > m.strip.cluster + m.strip.chrome + 1) f.push(`the meters raise the TX strip to ${m.strip.h} px (its TX cluster ${m.strip.cluster} + ${m.strip.chrome})`)
    if (!m.strip.stopOn) f.push('Stop TX in the strip is not reachable')
  }
  for (const [where, list] of [['dock', m.dockTemps], ['cell', m.cellTemps]]) {
    const got = list.map((r) => `${r.label} ${r.value}`)
    if (JSON.stringify(got) !== JSON.stringify(want)) f.push(`the ${where} temperatures read ${JSON.stringify(got)}, not ${unit} ${JSON.stringify(want)}`)
    if (!list.every((r) => r.on)) f.push(`a ${where} temperature is covered`)
  }
  return f
}

const PANE_MEASURE = `(() => {
  const body = document.querySelector('.pane-body')
  const faces = [...document.querySelectorAll('.txmeters-pane-meter')].map((e) => e.getBoundingClientRect())
  if (!body || faces.length !== 3) return null
  let overlap = 0
  faces.forEach((a, i) => faces.slice(i + 1).forEach((b) => {
    const dx = Math.min(a.right, b.right) - Math.max(a.left, b.left), dy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    if (dx > 0.5 && dy > 0.5) overlap = Math.max(overlap, dy)
  }))
  const face = document.querySelector('.txmeters-pane-meter')
  body.scrollTop = body.scrollHeight
  const last = document.querySelectorAll('.txmeters-pane-meter')[2].getBoundingClientRect()
  const box = body.getBoundingClientRect()
  return { overlap: Math.round(overlap), scrolls: body.scrollHeight > body.clientHeight + 1, lastInView: last.bottom <= box.bottom + 1, sideways: body.scrollWidth > body.clientWidth + 1, floorPx: parseFloat(getComputedStyle(document.querySelector('.txmeters-pane')).gridAutoRows.split('(')[1]), minFaceH: Math.round(Math.min(...faces.map((r) => r.height))), cols: document.querySelector('.txmeters-pane').style.getPropertyValue('--txmeters-pane-cols') }
})()`

async function measurePane(box, css) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result?.value
  await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })
  await call('Page.navigate', { url: `${origin}/probe/txmeters.html?pane=${box}` })
  let m = null
  for (let i = 0; i < 80 && !m; i++) {
    await sleep(150)
    m = await evaluate(PANE_MEASURE)
  }
  await sleep(300)
  if (css) {
    await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    await sleep(300)
  }
  m = await evaluate(PANE_MEASURE)
  await browser.call('Target.closeTarget', { targetId })
  return m
}

/** The pane: in the shapes a short pane can take, and with two rows forced where they cannot fit. */
async function checkPane() {
  const TWO = '.txmeters-pane { grid-template-columns: repeat(2, minmax(0, 1fr)) !important }'
  const red = []
  for (const box of ['280x180', '280x240', '280x330', '600x130', '1200x400', '300x700']) {
    const m = await measurePane(box)
    console.log(`txmeters-probe: the pane in ${box}: ${JSON.stringify(m)}`)
    if (!m) { red.push(`the pane never drew in ${box}`); continue }
    if (m.overlap > 0) red.push(`in ${box} one face stands ${m.overlap} px over another`)
    if (m.scrolls) red.push(`in ${box} the faces scroll, where a column choice keeps them in view`)
    if (m.sideways) red.push(`in ${box} the pane scrolls sideways`)
    if (m.minFaceH < m.floorPx - 1) red.push(`in ${box} a face is ${m.minFaceH} px high, under its floor of ${m.floorPx}`)
  }
  // Short enough that two rows of the faces' floor (4.3em) cannot fit: it must scroll.
  const forced = await measurePane('280x130', TWO)
  console.log(`txmeters-probe: the pane in 280x130 with two rows forced: ${JSON.stringify(forced)}`)
  if (!forced || forced.overlap > 0 || !forced.scrolls || !forced.lastInView) red.push(`two rows forced in a short pane should scroll to the last face with no overlap: ${JSON.stringify(forced)}`)
  const control = await measurePane('280x130', `${TWO} .txmeters-pane { grid-auto-rows: minmax(0, 1fr) !important } .txmeters-pane-meter { min-height: 4.3em }`)
  console.log(`txmeters-probe: CONTROL the pane with no track floor: ${JSON.stringify(control)}`)
  if (!(control?.overlap > 0)) red.push('CONTROL FAILED: the planted overlap was not seen; the check cannot fail')
  return red
}

const OVER_MEASURE = `(() => {
  const cell = document.querySelector('[data-probe="cell"]')
  if (!cell || !cell.querySelector('.ph-txmeter')) return null
  const r = (el) => el.getBoundingClientRect()
  const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
  const notes = [...document.querySelectorAll('.ph-unavail')].map((n) => ({
    host: n.closest('[data-probe]').dataset.probe,
    inRow: inside(r(n), r(n.closest('.ph-txmeter'))),
    inHost: inside(r(n), r(n.closest('[data-probe]'))),
    text: n.textContent,
  }))
  const stop = document.querySelector('.op-btn.stop')
  const c = r(cell)
  return { notes, cell: [Math.round(c.left), Math.round(c.top), Math.round(c.width), Math.round(c.height)], stop: stop ? [Math.round(r(stop).left), Math.round(r(stop).top)] : null }
})()`

async function measureOver(size, query, css) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result?.value
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/txmeters.html?${query}` })
  // The control's style goes in once the meters have drawn: earlier, it can land in the
  // about:blank document the navigation is still replacing, and the check would see nothing planted.
  let planted = !css
  let last = null
  for (let i = 0; i < 80; i++) {
    await sleep(150)
    const now = await evaluate(OVER_MEASURE)
    if (now && !planted) {
      await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
      planted = true
      last = null
      continue
    }
    if (i > 4 && now && last && JSON.stringify(now) === JSON.stringify(last)) break
    last = now
  }
  await browser.call('Target.closeTarget', { targetId })
  return last
}

/** COMP silent through an over: its note whole in every host, at every viewport class and zoom. */
async function checkUnreported() {
  const red = []
  const classify = (effW) => (effW < 768 ? 'xs' : effW < 1100 ? 'sm' : effW < 1600 ? 'md' : effW < 2400 ? 'lg' : 'xl')
  // 640×900 is below every supported screen and stays for xs at 100 %; 4480×1440 (a super-wide) for xl at 175 %.
  const WINDOWS = [{ w: 640, h: 900, scale: 1, name: '640×900' }, BELOW_FLOOR, LAPTOP, FHD, QHD, { w: 4480, h: 1440, scale: 1, name: '4480×1440' }]
  const overFaults = (m, keyed) => {
    const f = []
    if (!m) return ['the meters never drew']
    if (m.notes.length !== 2) f.push(`${m.notes.length} ⊘ notes, not one in each of the page's two hosts`)
    for (const n of m.notes) {
      // Operate's cell is the host that clips, so there its note must stay inside its own row too.
      if (n.host === 'cell' && !n.inRow) f.push(`the ${n.host}'s note overflows its row`)
      if (!n.inHost) f.push(`the ${n.host}'s note is clipped by its host`)
      if (!n.text.includes('⊘')) f.push(`the ${n.host}'s note reads ${JSON.stringify(n.text)}`)
    }
    if (keyed && JSON.stringify(m.cell) !== JSON.stringify(keyed.cell)) f.push(`the Operate cell moved from ${keyed.cell} to ${m.cell} at unkey`)
    if (keyed && JSON.stringify(m.stop) !== JSON.stringify(keyed.stop)) f.push(`Stop TX moved from ${keyed.stop} to ${m.stop} at unkey`)
    return f
  }
  for (const zoom of [1, 1.75]) for (const win of WINDOWS) for (const host of ['dock', 'strip']) {
    const vp = classify(win.w / zoom)
    // The TX strip is drawn from md up (below it the dock is), so the strip host runs only there.
    if (host === 'strip' && (vp === 'xs' || vp === 'sm')) continue
    const q = `vp=${vp}&zoom=${zoom}${host === 'strip' ? '&host=strip' : ''}`
    const keyed = await measureOver(win, `over=keyed&${q}`)
    const m = await measureOver(win, `over=1&${q}`)
    console.log(`txmeters-probe: COMP silent, ${win.name} zoom ${zoom} (${vp}) in the ${host}: ${JSON.stringify(m)}`)
    const f = overFaults(m, keyed)
    if (f.length) red.push(`${win.name} zoom ${zoom} (${vp}) in the ${host}: ${f.join('; ')}`)
  }
  const control = await measureOver(FHD, 'over=1&vp=lg&zoom=1', '.ph-unavail { padding-right: 30em }')
  const caught = overFaults(control)
  console.log(`txmeters-probe: CONTROL COMP's note widened: caught ${JSON.stringify(caught)}`)
  if (!caught.some((s) => s.includes('clipped'))) red.push('CONTROL FAILED: a widened ⊘ note was not seen clipped; the check cannot fail')
  return red
}

let code = 0
try {
  const overRed = await checkUnreported()
  if (overRed.length) {
    console.error(`txmeters-probe: RED with COMP unreported — ${overRed.join(' | ')}`)
    code = 1
  }
  const paneRed = await checkPane()
  if (paneRed.length) {
    console.error(`txmeters-probe: RED in the large pane — ${paneRed.join('; ')}`)
    code = 1
  }
  for (const size of SIZES) for (const host of ['dock', 'strip']) for (const needle of [false, true]) {
    const { w, units } = size
    // The TX strip's meters cell is the compact dock of md and up; below md (the floor's 780 px) the app draws the
    // dock instead and the strip host is not a layout an operator can see.
    if (host === 'strip' && w < 1100) continue
    const { m, asked } = await measure(size, units, false, host, needle)
    console.log(`txmeters-probe: window ${size.name} ${units} in the ${host}${needle ? ' with needles' : ''}: ${JSON.stringify(m)} asked: ${JSON.stringify(asked)}`)
    if (!m || m.error) {
      console.error(`txmeters-probe: the meters never drew at ${size.name}`)
      code = 2
      continue
    }
    const red = faults(m, units, needle, w)
    const comp = asked?.comp ?? []
    if (!(comp.length >= 2 && Math.abs(comp[0] - 0.75) <= 0.02 && Math.abs(comp[comp.length - 1] - 0.25) <= 0.02))
      red.push(`the drag asked for ${JSON.stringify(comp)}, not 0.75 then 0.25`)
    if (JSON.stringify(asked?.proc) !== '[false]') red.push(`PROC asked for ${JSON.stringify(asked?.proc)}`)
    if (JSON.stringify(asked?.bw) !== '["WIDE"]') red.push(`the chip asked for ${JSON.stringify(asked?.bw)}, not the next step`)
    if (red.length) {
      console.error(`txmeters-probe: RED at ${size.name} in the ${host} — ${red.join('; ')}`)
      code = code || 1
    }
    const c = await measure(size, units, true, host)
    const caught = c.m && !c.m.error ? faults(c.m, units) : []
    console.log(`txmeters-probe: CONTROL window ${size.name} in the ${host}: caught ${JSON.stringify(caught)}`)
    if (!caught.some((s) => s.includes('overflow') || s.includes('sideways') || s.includes('wider'))) {
      console.error(`txmeters-probe: CONTROL FAILED at ${size.name} in the ${host} — the planted overflow was not seen; the check cannot fail`)
      code = code || 1
    }
  }
  if (code === 0) console.log(`txmeters-probe: PASS — level bar, PROC, bandwidth chip and both temperatures on screen with nothing sideways, drag and clicks reach the radio's verbs, in the dock and in the TX strip (which they do not make taller), at ${SIZES.map((s) => `${s.name} ${s.units}`).join(', ')}; each control caught`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
