// THE KEYS STAND UNDER THE MAP, AND THE MAP STILL ANSWERS THE POINTER, in the real app in real Chrome:
// `scripts/browser-probe --desktop mapkeys`.
//
// The colour key and the MUF scale used to lie over the bottom of the 2-D maps. They stand in a strip under the map
// (MapView `.map-keys`), which makes the map's box shorter, and the strip's height changes with the window and the
// language. Held here, on Conditions with a few decoded stations, the MUF scale and the reach rings on:
//   KEYS     on Flat, Globe and Beam, at the floor and at 1440p: nothing of either key covers any of the map, both are
//            on screen and topmost under it, and the map gives up at most MAX_STRIP px for them, in all nine languages;
//   PAIRS    every sample (a dot, a line, a colour bar) stands on one line beside its own words, wherever the strip wraps;
//   MARKS    the MUF scale's band marks stand apart from one another, at Text size Large and Larger too;
//   POINTER  a station is hovered and clicked exactly where it is DRAWN (read off the canvas's own calls, not off the
//            hit test), a drag moves what is drawn by as much as the pointer went, and all of it again after the
//            window, and so the map's box, changes size. In the main window and in the two pop-outs with a map;
//   FOLDED   with nothing on record, the 3-D globe's Layers and Propagation start folded at the floor and open at
//            1440p, and APRS's Layers starts folded on a map under 900 px wide; a panel opened is open after a reload.
// CONTROLS: a strip pulled up over the map must be caught by KEYS, and a hover 60 px off a station must miss it.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep, UI } from './realapp.mjs'
import { FLOOR, QHD } from './sizes.mjs'

const MAX_STRIP = 35
/** The least room between two band marks of the MUF scale, px. */
const MIN_GAP = 2
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const PROP = JSON.parse(await readFile(join(UI, 'src/remote-web/__fixtures__/navigation-connect.json'), 'utf8')).prop
// Every band open to the model, so the three highest are ringed: they have the widest skip zones.
PROP.advisory.bands = PROP.advisory.bands.map((b) => ({ ...b, modeled: 'Open' }))
/** Four stations round the operator's own grid (EN52), clear of one another on every map. */
const CALLS = { K5TST: 'EM12', W7TST: 'DN17', VE1TST: 'FN84', KP4TST: 'FK68' }
const STUB = `
Object.assign(settingsFixture, { mygrid: 'EN52' })
snapshot.stations = ${JSON.stringify(Object.entries(CALLS).map(([call, grid]) => ({ call, grid, snr: -10, lastHeardSlot: 1, heardCount: 2, presence: 'active', worked: false })))} as any
export async function getPropagation(): Promise<any> { return ${JSON.stringify(PROP)} }
export async function getKc2gMuf(): Promise<any> {
  return [[51, -89], [42, -77], [34, -89], [42, -101], [21, -157], [51, 0], [36, 140]].map(([lat, lon]) => ({ lat, lon, mufMhz: 24, fof2Mhz: 8, ageSecs: 300, confidence: 90 }))
}
// The station's state reaches a pop-out by its push alone; the station picked comes back in it, to every window.
const windows = new Set<(s: any) => void>()
export function subscribeSnapshot(fn: (s: any) => void): () => void { windows.add(fn); setTimeout(() => fn({ ...snapshot })); return () => windows.delete(fn) }
export async function selectPeer(peer: string | null): Promise<any> { snapshot.activePeer = peer; windows.forEach((fn) => fn({ ...snapshot })); return { ...snapshot } }
export async function getOtaMapSpots(): Promise<any> { return [] }
export async function getOtaSpots(): Promise<any> { return [] }
export async function getOpeningsLog(): Promise<any> { return [] }
export async function getContests(): Promise<any> { return [] }
export async function getPotaActivator(): Promise<any> { return { calls: [], parks: [] } }
export async function getPca(): Promise<any> { return null }
export async function getDeclination(): Promise<any> { return null }
export async function getMoonStatus(): Promise<any> { return null }
export async function readRotatorState(): Promise<any> { return null }
export async function contactPathDay(): Promise<any> { return null }
${['getLogStats', 'getBestTimes', 'getPathRegions', 'getArrivalOutlook', 'getAurora', 'getSolarIndices', 'getKpForecast', 'getSolarRegions']
    .map((n) => `export async function ${n}(): Promise<any> { throw new Error('this station has none') }`).join('\n')}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
// Every circle the map draws, as a point in the window: from the canvas's own transform and box, before any hit test.
const RECORD = `(() => { const err = console.error; window.__errs = []; console.error = (...a) => { window.__errs.push(a.map(String).join(' ').slice(0, 400)); err(...a) }
  const C = CanvasRenderingContext2D.prototype, arc = C.arc, clear = C.clearRect
  const onMap = (c) => c?.parentElement?.classList.contains('map-canvas-wrap') && !c.hasAttribute('aria-hidden') && c.clientWidth > 0
  window.__arcs = []
  C.clearRect = function (...a) { if (onMap(this.canvas)) window.__arcs = []; return clear.apply(this, a) }
  C.arc = function (x, y, r, ...a) { if (onMap(this.canvas)) { const p = this.getTransform().transformPoint(new DOMPoint(x, y)); window.__arcs.push([p.x / this.canvas.width, p.y / this.canvas.height]) } return arc.call(this, x, y, r, ...a) } })()`
// A software renderer is refused the 3-D globe; the probe's Chrome has no other.
const GPU = `(() => { for (const G of [WebGLRenderingContext, WebGL2RenderingContext]) { const get = G.prototype.getParameter; G.prototype.getParameter = function (p) { return p === 37446 ? 'ANGLE (probe)' : get.call(this, p) } } })()`
const CANVAS = `[...document.querySelectorAll('.map-canvas-wrap > canvas:not([aria-hidden])')].find((c) => c.getBoundingClientRect().width > 0)`

const KEYS = `(() => {
  const cv = ${CANVAS}; if (!cv || document.querySelector('.ui-dialog')) return null
  const view = cv.closest('.map-view'), m = cv.getBoundingClientRect()
  const keys = ['.map-legend', '.muf-legend'].map((k) => [k, view.querySelector(k)])
  const parts = keys.flatMap(([, el]) => el ? [el, ...el.querySelectorAll('*')] : []).concat([...view.querySelectorAll('.map-keys')])
  const over = parts.filter((e) => { const r = e.getBoundingClientRect(); return Math.min(r.right, m.right) - Math.max(r.left, m.left) > 0.5 && Math.min(r.bottom, m.bottom) - Math.max(r.top, m.top) > 0.5 }).map((e) => (e.getAttribute('class') || e.textContent).slice(0, 30))
  const lone = [], covered = []
  let pairs = 0
  for (const s of view.querySelectorAll('.map-legend-dot, .map-legend-line, .map-legend-bar, .muf-legend-bar')) {
    const words = [s.nextElementSibling, s.previousElementSibling].filter((e) => e?.textContent.trim()).map((e) => e.getBoundingClientRect())
    const r = s.getBoundingClientRect()
    if (words.some((w) => r.top + r.height / 2 >= w.top - 6 && r.top + r.height / 2 <= w.bottom + 6 && w.left - r.right <= 12 && r.left - w.right <= 12)) pairs++
    else lone.push(s.className)
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + Math.max(1, r.height / 2))
    if (!t || !(t === s || t.closest('.map-legend, .muf-legend, .map-keys'))) covered.push(s.className)
  }
  const marks = [...view.querySelectorAll('.muf-legend-ticks > span')].map((e) => e.getBoundingClientRect())
  const gaps = marks.slice(1).map((r, i) => Math.round((r.left - marks[i].right) * 10) / 10)
  return { gaps, map: [Math.round(m.width), Math.round(m.height)], under: Math.round((view.getBoundingClientRect().bottom - m.bottom) * 10) / 10, over: [...new Set(over)], pairs, lone, covered,
    missing: keys.filter(([, el]) => !el).map(([k]) => k), reach: !!view.querySelector('.map-legend-line.reach') }
})()`

const reds = []
const red = (why) => { reds.push(why); console.error(`mapkeys: RED — ${why}`) }
const say = (s) => console.log(`mapkeys: ${s}`)
const app = await startApp('mapkeys', { stub: STUB, switches: ['--enable-unsafe-swiftshader'] })

/** A page on `route` (or the pop-out `panel`), the recorder in it from the start. */
async function open(route, size, storage = {}, panel = null, script = RECORD) {
  const p = await app.openPage(route, size, { ...SEEN, ...storage })
  await p.call('Page.enable', {})
  await p.call('Page.addScriptToEvaluateOnNewDocument', { source: script })
  if (panel) await p.call('Page.navigate', { url: `${app.origin}/?panel=${panel}` })
  else await p.call('Page.reload', {})
  return p
}
const until = async (p, what, expr, ms = 90_000) => {
  let why = ''
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(250)) if (await p.evaluate(`!!(${expr})`).catch((e) => ((why = String(e)), false))) return
  await shot(p, `never-${Date.now()}`)
  throw new Error(`never: ${what}. ${why} The page says: ${(await p.evaluate(`document.body.innerText`).catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)} Its errors: ${await p.evaluate(`(window.__errs ?? []).slice(0, 5).join(' | ')`).catch(() => '')}`)
}
/** MAPKEYS_SHOTS=<dir>: a picture of each page judged. */
const shot = async (p, name) => process.env.MAPKEYS_SHOTS && writeFile(join(process.env.MAPKEYS_SHOTS, `${name}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
/** Press the map picker's nth choice (Globe, 3D, Flat, Beam) until that map is up: a press while the board is still
 *  mounting can be lost. The Conditions bar's own: the hidden APRS screen has a picker of its own, first in the page. */
const pick = (p, n, kind) => until(p, `the ${kind} map picked`, `${CANVAS}?.closest('.map-view').dataset.projection === '${kind}' || ([...document.querySelectorAll('.map-picker')].find((m) => m.getClientRects().length)?.children[${n}].click(), false)`)
const MAPS = [['Flat', 2, 'world'], ['Globe', 0, 'globe'], ['Beam', 3, 'aeqd']]
const keysReady = (kind) => `${CANVAS}?.closest('.map-view').dataset.projection === '${kind}' && ${KEYS}?.reach`

function judgeKeys(tag, k, normal = true) {
  const out = []
  if (!k) return [`${tag}: the map never drew, or a dialog stands over it`]
  if (k.missing.length) out.push(`${tag}: no ${k.missing.join(', ')}`)
  if (k.over.length) out.push(`${tag}: over the map: ${k.over.slice(0, 6).join(', ')}`)
  if (Math.min(...k.gaps) < MIN_GAP) out.push(`${tag}: the MUF scale's band marks run together: ${k.gaps.join(', ')} px apart`)
  if (normal && k.under > MAX_STRIP) out.push(`${tag}: the keys take ${k.under} px from the map, more than ${MAX_STRIP}`)
  if (k.lone.length) out.push(`${tag}: samples parted from their words: ${k.lone.join(', ')}`)
  if (k.covered.length) out.push(`${tag}: samples not on screen or covered: ${k.covered.join(', ')}`)
  if (k.pairs + k.lone.length < 11) out.push(`${tag}: ${k.pairs + k.lone.length} samples, expected five dots, four lines and two scales`)
  return out
}

const mouse = (p, type, [x, y], down = false) => p.call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !down ? 'none' : 'left', buttons: down ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 })
const click = async (p, at) => { await mouse(p, 'mouseMoved', at); await mouse(p, 'mousePressed', at, true); await mouse(p, 'mouseReleased', at) }
const hoverText = async (p, at) => { await mouse(p, 'mouseMoved', at); await sleep(60); return p.evaluate(`document.querySelector('.map-hover')?.textContent ?? ''`) }
/** Where each station is drawn: the drawn circles nothing else covers, asked by a real hover which station each is. */
async function drawn(p) {
  const at = {}
  const pts = await p.evaluate(`(() => { const cv = ${CANVAS}, r = cv.getBoundingClientRect(); const seen = new Set()
    return window.__arcs.map(([x, y]) => [r.left + x * r.width, r.top + y * r.height]).filter(([x, y]) => { const k = Math.round(x) + ',' + Math.round(y); return !seen.has(k) && seen.add(k) && document.elementFromPoint(x, y) === cv }) })()`)
  for (const pt of pts.slice(0, 150)) {
    const words = await hoverText(p, pt)
    const call = Object.keys(CALLS).find((c) => words.includes(c))
    // The nearest circle to a station's own place is its dot: a neighbour's within the hit radius is not.
    if (call && !at[call]) at[call] = pt
    if (Object.keys(at).length === Object.keys(CALLS).length) break
  }
  return at
}
async function judgePointer(p, tag, kind) {
  await sleep(1200)
  let at = await drawn(p)
  const n = Object.keys(at).length
  if (n < 3) {
    await shot(p, `${tag.replace(/\W+/g, '-')}-unanswered`)
    return red(`${tag}: ${n} of ${Object.keys(CALLS).length} stations answer a hover where they are drawn (${await p.evaluate('window.__arcs.length')} circles drawn)`)
  }
  const [call, pt] = Object.entries(at)[0]
  if ((await hoverText(p, [pt[0], pt[1] - 60])).includes(call)) red(`${tag}: CONTROL FAILED — a hover 60 px off ${call} still finds it`)
  await click(p, pt)
  await sleep(500)
  const chosen = await p.evaluate(`document.querySelector('.map-path-call')?.textContent ?? null`)
  if (chosen?.trim() !== call) red(`${tag}: a click on ${call} where it is drawn chose ${chosen}`)
  await sleep(500)
  await click(p, pt)
  // A drag from open map: what is drawn goes with the pointer on Flat and Beam; the globe turns.
  const from = [pt[0] + 30, pt[1] + 30]
  await mouse(p, 'mouseMoved', from)
  await mouse(p, 'mousePressed', from, true)
  for (let i = 1; i <= 6; i++) await mouse(p, 'mouseMoved', [from[0] + i * 8, from[1] - i * 5], true)
  await mouse(p, 'mouseReleased', [from[0] + 48, from[1] - 30])
  await sleep(800)
  at = await drawn(p)
  const now = at[call]
  if (!now) red(`${tag}: after a drag ${call} does not answer where it is drawn`)
  else if (kind !== 'globe' && Math.hypot(now[0] - pt[0] - 48, now[1] - pt[1] + 30) > 3) red(`${tag}: a drag of 48, -30 moved ${call} by ${Math.round(now[0] - pt[0])}, ${Math.round(now[1] - pt[1])}`)
  else if (Math.hypot(now[0] - pt[0], now[1] - pt[1]) < 5) red(`${tag}: a drag did not move the map`)
  say(`${tag}: ${n} stations answer where they are drawn, ${call} chosen by a click, and after a drag it is ${now ? `${Math.round(now[0] - pt[0])}, ${Math.round(now[1] - pt[1])} px on` : 'lost'}`)
}

let code = 0
/** One part of the probe. One that could not be judged does not hide the next. */
/** MAPKEYS_ONLY=<words>: just the parts whose name has them, while working on one. */
const only = process.env.MAPKEYS_ONLY
const part = async (what, run) => {
  if (only && !what.includes(only)) return
  try { await run() } catch (e) { console.error(`mapkeys: ${what} could not be judged: ${e.stack ?? e}`); code = 2 }
}
try {
  // The dev server builds the app on its first page, slowly on a busy machine.
  const first = await open('connect', FLOOR)
  await until(first, 'the first page', CANVAS, 300_000)
  await first.close()

  // KEYS and PAIRS in English on every map, then in every other language on Flat.
  for (const lang of LOCALES) await part(lang, async () => {
    const p = await open('connect', FLOOR, { 'nexus.locale': lang })
    for (const [name, n, kind] of lang === 'en' ? MAPS : MAPS.slice(0, 1)) {
      await pick(p, n, kind)
      for (const size of [FLOOR, QHD]) {
        await p.resize(size)
        await until(p, `${name} with its keys`, keysReady(kind))
        const k = await app.settle(p, KEYS)
        await shot(p, `${name}-${size.w}-${lang}`)
        const tag = `${name} ${size.name} ${lang}`
        say(`${tag}: map ${k?.map.join('×')}, ${k?.under} px under it, ${k?.pairs} samples beside their words, over the map: ${k?.over.length ? k.over.length + ' parts' : 'nothing'}`)
        for (const x of judgeKeys(tag, k)) red(x)
      }
      if (lang === 'en') {
        await p.resize(FLOOR)
        await judgePointer(p, `${name} ${FLOOR.name}`, kind)
        await p.resize({ w: 1500, h: 900, scale: 1 })
        await judgePointer(p, `${name} after a resize to 1500×900`, kind)
        await p.resize(FLOOR)
      }
    }
    // Large and Larger: the strip grows with the text (MAX_STRIP is Normal's), and everything else still holds.
    if (lang === 'en') for (const text of ['large', 'larger']) {
      await p.resize(FLOOR)
      await p.evaluate(`document.documentElement.setAttribute('data-text-size', '${text}'); 1`)
      const k = await app.settle(p, KEYS)
      await shot(p, `text-${text}`)
      say(`Text size ${text}: band marks ${k?.gaps.join(', ')} px apart, ${k?.under} px under the map`)
      for (const x of judgeKeys(`Text size ${text}`, k, false)) red(x)
      await p.evaluate(`document.documentElement.setAttribute('data-text-size', 'normal'); 1`)
    }
    if (lang === 'en') {
      await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.map-keys { position: relative; margin-top: -40px }'; document.head.appendChild(s); return 1 })()`)
      const caught = judgeKeys('planted', await app.settle(p, KEYS)).filter((x) => x.includes('over the map'))
      if (!caught.length) red('CONTROL FAILED — a strip pulled 40 px up over the map was not caught')
      else say(`CONTROL — ${caught[0]} (caught)`)
    }
    await p.close()
  })

  // The pop-outs: the dashboard window and the POTA map.
  for (const [panel, kind] of [['connect', 'globe'], ['operatemap', 'globe']]) await part(`pop-out ${panel}`, async () => {
    const size = { w: 1100, h: 800, scale: 1 }
    const p = await open('connect', size, {}, panel)
    await until(p, `the ${panel} window's map`, `${KEYS} && window.__arcs.length`)
    const k = await app.settle(p, KEYS)
    say(`pop-out ${panel}: map ${k?.map.join('×')}, ${k?.under} px under it`)
    // Its reach rings follow the parks on the air: none here, so only what covers the map is judged.
    if (!k || k.over.length || k.lone.length || k.missing.length) red(`pop-out ${panel}: ${JSON.stringify(k)}`)
    // Its Propagation panel starts open, over the stations on a map this small: folded first, as an operator would.
    const fold = await p.evaluate(`(() => { const b = document.querySelector('.map-insights:not(.collapsed) .mi-collapse')?.getBoundingClientRect(); return b && [b.left + b.width / 2, b.top + b.height / 2] })()`)
    if (fold) {
      await click(p, fold)
      await until(p, 'the Propagation panel folded', `!document.querySelector('.map-insights:not(.collapsed)')`)
    }
    await judgePointer(p, `pop-out ${panel}`, kind)
    await p.resize({ w: 900, h: 640, scale: 1 })
    await judgePointer(p, `pop-out ${panel} made smaller`, kind)
    await p.close()
  })

  // FOLDED.
  const FOLD = (layers) => `(() => { const l = document.querySelector('${layers}'), r = document.querySelector('.map-insights'); return l && { layers: !l.classList.contains('collapsed'), rail: r && !r.classList.contains('collapsed'), w: Math.round(l.parentElement.getBoundingClientRect().width) } })()`
  for (const [size, want] of [[FLOOR, false], [QHD, true]]) await part(`3-D ${size.name}`, async () => {
    const p = await open('connect', size, { 'nexus.connect.intents': JSON.stringify({ dx: { map: '3d' } }) }, null, GPU)
    await until(p, 'the 3-D globe', `document.querySelector('.globe3d-wrap .globe3d-layers') && document.querySelector('.map-insights')`)
    const f = await app.settle(p, FOLD('.globe3d-layers'))
    await shot(p, `3d-${size.w}`)
    say(`3-D ${size.name}: Layers ${f.layers ? 'open' : 'folded'}, Propagation ${f.rail ? 'open' : 'folded'} (globe ${f.w} px)`)
    if (f.layers !== want || f.rail !== want) red(`3-D ${size.name}: Layers and Propagation should start ${want ? 'open' : 'folded'}: ${JSON.stringify(f)}`)
    if (!want && !f.layers && !f.rail) {
      for (const sel of ['.globe3d-layers.collapsed', '.map-insights.collapsed']) {
        const at = await p.evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
        await click(p, at)
        await sleep(500)
      }
      await p.call('Page.reload', {})
      await until(p, 'the 3-D globe again', `document.querySelector('.globe3d-wrap .globe3d-layers') && document.querySelector('.map-insights')`)
      const g = await app.settle(p, FOLD('.globe3d-layers'))
      if (!g.layers || !g.rail) red(`3-D ${size.name}: opened, and folded again after a reload: ${JSON.stringify(g)}`)
      else say(`3-D ${size.name}: both opened with the mouse, and both open after a reload`)
    }
    await p.close()
  })
  for (const size of [FLOOR, QHD]) await part(`APRS ${size.name}`, async () => {
    const p = await open('aprs', size)
    await until(p, 'the APRS map', `document.querySelector('.aprs-map .map-layers')`)
    const f = await app.settle(p, FOLD('.aprs-map .map-layers'))
    await shot(p, `aprs-${size.w}`)
    say(`APRS ${size.name}: Layers ${f.layers ? 'open' : 'folded'} on a ${f.w} px map`)
    if (f.layers !== f.w >= 900) red(`APRS ${size.name}: Layers starts ${f.layers ? 'open' : 'folded'} on a ${f.w} px map`)
    await p.close()
  })
  if (reds.length) code = 1
} catch (e) {
  console.error(`mapkeys: ${e.stack ?? e}`)
  code = 2
} finally {
  await app.stop()
}
say(code === 0 ? 'every check held' : `${reds.length} red`)
process.exit(code)
