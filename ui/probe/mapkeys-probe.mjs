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
//   ZOOM     on Flat and Beam, on the board, in full screen, in a window narrower than high and in a pop-out: zoomed in, dragged
//            to the edge and out again with the minus, or in with the wheel at one corner and out at the other, the whole map
//            is painted where it was when it opened, not small and not in a corner; a double click moves nothing; and a map zoomed
//            in far from the middle still covers that place after full screen is left;
//   FOLDED   with nothing on record, the 3-D globe's Layers and Propagation start folded at the floor and open at
//            1440p, and APRS's Layers starts folded on a map under 900 px wide; a panel opened is open after a reload;
//   BOARDS   added to the stock board of every screen that offers it, and to a free board in its own window, the map fills
//            its panel less its bars at the floor, full HD and 3440×1440, with at least MIN_MAP px of it, and Stop TX, the
//            transmit strip and the dock stand where they stand without it; at Text size Large and Larger too, where no
//            control of another panel may be out of the pointer's reach that is in it without the map; on FT also in a
//            panel made taller, on Flat, Globe, Beam and 3-D, a station answering the pointer where it is drawn;
//   HEAD     moved above the transmit strip, beside the radio line and the waterfall, on every screen with a board, down
//            to 1366×768 at 175 %, the map's least height moves nothing: Stop TX, the strip and the dock stand where
//            they stand with a map that asks for none, at the stock divider and with the divider at its least; on FT the
//            divider is also dragged with the mouse, in edit mode.
//   STATION  a contact with a station nobody spotted writes its call on Flat, Globe and Beam with its bearing in the corner,
//            and goes when the contact ends; Only the station you work takes the four stations off the map and brings
//            them back; in the open Layers menu and in the map's own panel each layer's reason stands inside its row, over
//            no other words and no slider, in all nine languages at the floor.
// CONTROLS: a reason pulled up over its row must be caught by STATION, a strip pulled up over the map must be caught by KEYS, a hover 60 px off a station must miss it, and a map
// left at its bars' height in its panel must be caught by BOARDS, a least height put back in the head by HEAD.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep, UI } from './realapp.mjs'
import { BELOW_FLOOR, FHD, FLOOR, QHD, UWQHD } from './sizes.mjs'

const MAX_STRIP = 35
/** The least room between two band marks of the MUF scale, px. */
const MIN_GAP = 2
/** The least map a panel just added to a board shows under its bars, px (Phone's and CW's narrow last column at the floor). */
const MIN_MAP = 50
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
// The FT contact, as the station would tell it.
;(globalThis as any).__contact = (dxcall: string | null, dxgrid: string | null) => { snapshot.radio = { ...snapshot.radio, operatingMode: 'digital' } as any; snapshot.qso = dxcall ? ({ state: 'report', dxcall, dxgrid } as any) : null; windows.forEach((fn) => fn({ ...snapshot })) }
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
  const C = CanvasRenderingContext2D.prototype, arc = C.arc, clear = C.clearRect, fill = C.fillText
  const onMap = (c) => c?.parentElement?.classList.contains('map-canvas-wrap') && !c.hasAttribute('aria-hidden') && c.clientWidth > 0
  window.__arcs = []; window.__words = []
  C.fillText = function (s, ...a) { if (onMap(this.canvas)) window.__words.push(String(s)); return fill.call(this, s, ...a) }
  C.clearRect = function (...a) { if (onMap(this.canvas)) { window.__arcs = []; window.__words = [] } return clear.apply(this, a) }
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
  const SAMPLES = '.map-legend-dot, .map-legend-line, .map-legend-bar, .muf-legend-bar'
  const beside = (s) => {
    const r = s.getBoundingClientRect()
    return [s.nextElementSibling, s.previousElementSibling].filter(Boolean).some((e) => {
      const w = e.getBoundingClientRect()
      return r.top + r.height / 2 >= w.top - 6 && r.top + r.height / 2 <= w.bottom + 6 && w.left - r.right <= 12 && r.left - w.right <= 12 &&
        // Two samples of one word (zone and mode): the first stands beside the second, and that one beside the word.
        (e.textContent.trim() || (e === s.nextElementSibling && e.matches(SAMPLES) && beside(e)))
    })
  }
  for (const s of view.querySelectorAll(SAMPLES)) {
    const r = s.getBoundingClientRect()
    if (beside(s)) pairs++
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
  if (k.pairs + k.lone.length < 13) out.push(`${tag}: ${k.pairs + k.lone.length} samples, expected seven dots, four lines and two scales`)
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

  // ZOOM: what the map has painted (the rest of its canvas is clear), as shares of its box.
  const PAINTED = `(() => { const c = ${CANVAS}; if (!c || document.querySelector('.ui-dialog')) return null
    const k = document.createElement('canvas'); k.width = k.height = 200
    const x = k.getContext('2d'); x.drawImage(c, 0, 0, 200, 200)
    const d = x.getImageData(0, 0, 200, 200).data, b = [200, 200, 0, 0]
    for (let i = 0; i < 40000; i++) if (d[i * 4 + 3] > 200) { const X = i % 200, Y = Math.floor(i / 200); b[0] = Math.min(b[0], X); b[1] = Math.min(b[1], Y); b[2] = Math.max(b[2], X + 1); b[3] = Math.max(b[3], Y + 1) }
    return b.map((v) => v / 2) })()`
  const TALL = { w: 800, h: 1200, scale: 1, name: 'a window narrower than high' }
  for (const [name, n, kind] of MAPS.filter(([, , k]) => k !== 'globe')) for (const [where, size, panel] of [['the board', FLOOR], ['full screen', FLOOR], [TALL.name, TALL], ['the pop-out', FLOOR, 'connect']]) await part(`zoom ${name} ${where}`, async () => {
    const tag = `zoom ${name}, ${where}`
    const p = await open('connect', size, {}, panel)
    await pick(p, n, kind)
    const press = (label, times = 1) => p.evaluate(`(async () => { for (let i = 0; i < ${times}; i++) { ${CANVAS}.closest('.map-view').querySelector('${label}').click(); await new Promise((r) => setTimeout(r, 40)) } return 1 })()`)
    const board = await app.settle(p, PAINTED)
    if (where === 'full screen') await press('.map-full-toggle')
    // The panels start open in full screen and in a pop-out, over the places used here: folded first, as an operator would.
    await until(p, 'the two panels over the map folded', `(() => { const b = [...document.querySelectorAll('.map-layers:not(.collapsed) .ml-collapse, .map-insights:not(.collapsed) .mi-collapse')]; b.forEach((e) => e.click()); return !b.length })()`)
    const whole = await app.settle(p, PAINTED)
    const box = await p.evaluate(`(() => { const r = ${CANVAS}.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] })()`)
    const at = (x, y) => [box[0] + box[2] * x, box[1] + box[3] * y]
    const wheel = async (times, deltaY, [x, y]) => { for (let i = 0; i < times; i++) await p.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY }) }
    const off = (b) => Math.max(...b.map((v, i) => Math.abs(v - whole[i])))
    const WAYS = {
      'dragged to the edge and out with the minus': [async () => {
        await press('[aria-label="Zoom in"]', 3)
        await mouse(p, 'mouseMoved', at(0.5, 0.5))
        await mouse(p, 'mousePressed', at(0.5, 0.5), true)
        for (let i = 1; i <= 6; i++) await mouse(p, 'mouseMoved', at(0.5 - i * 0.075, 0.5 + i * 0.075), true)
        await mouse(p, 'mouseReleased', at(0.05, 0.95))
      }, () => press('[aria-label="Zoom out"]', 5)],
      'in with the wheel at one corner and out at the other': [() => wheel(8, -100, at(0.8, 0.25)), () => wheel(12, 100, at(0.2, 0.75))],
    }
    for (const [way, [there, back]] of Object.entries(WAYS)) {
      await there()
      if (off(await app.settle(p, PAINTED)) < 2) red(`${tag}: CONTROL FAILED — ${way}: zoomed in, the map is painted where it was`)
      await back()
      const now = await app.settle(p, PAINTED)
      await shot(p, `${tag}-${way}`.replace(/\W+/g, '-'))
      say(`${tag}, ${way}: painted ${now.join(', ')} % of its box, as it opened ${whole.join(', ')} %`)
      if (off(now) > 1) red(`${tag}: ${way}, the map is painted in ${now.join(', ')} % of its box (left, top, right, bottom), not in ${whole.join(', ')} %`)
      await press('.map-reset')
    }
    await click(p, at(0.5, 0.3))
    await click(p, at(0.5, 0.3))
    if (off(await app.settle(p, PAINTED)) > 1) red(`${tag}: a double click moved the map`)
    if (where === 'full screen') {
      await wheel(8, -100, at(0.8, 0.25))
      await press('.map-full-toggle')
      await until(p, 'full screen left', `!${CANVAS}.closest('.map-full')`)
      const left = await app.settle(p, PAINTED)
      await shot(p, `zoom-${name}-left-full-screen`)
      say(`${tag}, zoomed in and left: painted ${left.join(', ')} % of its box, where it opens ${board.join(', ')} %`)
      if (left[0] > board[0] + 1 || left[1] > board[1] + 1 || left[2] < board[2] - 1 || left[3] < board[3] - 1) red(`${tag}: zoomed in and left, the map is painted in ${left.join(', ')} % of its box and no longer covers ${board.join(', ')} %`)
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
  // BOARDS: the map as a panel on the operator's own boards. Every board that offers it (the app's own rule says which),
  // each its stock board with the map added as Add panel adds it, beside the same board without it.
  const boards = only && !only.includes('board') ? { homes: {} } : await (async () => {
    const p = await open('connect', FLOOR)
    await until(p, 'a page to make the boards in', CANVAS, 300_000)
    const made = await p.evaluate(`(async () => {
      const [fb, be, reg, sc, fr] = await Promise.all(['widgets/factoryBoards', 'boards/boardEdit', 'widgets/registry', 'boards/boardSchema', 'boards/frames'].map((f) => import('/src/features/' + f + '.ts')))
      const catalog = reg.WIDGET_CATALOG, homes = {}
      const add = (b, home) => { const r = be.addWidget(b, 'conditionsMap', { catalog, home, factory: fb.factoryPlaces(home) }); if (!r.ok) throw new Error(home + ': ' + r.reason); return r.board }
      for (const f of fr.FRAME_IDS.filter((f) => sc.widgetAllowed(catalog.get('conditionsMap'), f))) {
        const plain = f === 'free' ? { v: 1, id: 'plain', name: 'Plain', frame: f, layouts: { md: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'spots', widget: 'spots' }] }] } } } : { ...fb.factoryBoards(f)[0], id: 'plain', name: 'Plain' }
        const withmap = { ...add(plain, f), id: 'withmap', name: 'With map' }
        homes[f] = { boards: [withmap, plain] }
        if (f === 'free') continue
        const ctx = { catalog, home: f, factory: fb.factoryPlaces(f) }
        const all = (b, edit) => ['sm', 'md', 'lg', 'xl'].reduce((x, t) => { const r = edit(x, t); if (!r.ok) throw new Error(f + ' ' + t + ': ' + r.reason); return r.board }, b)
        const inhead = { ...all(withmap, (b, t) => be.moveWidget(b, 'conditionsMap', { to: 'edge', side: 'right' }, ctx, t, 'head')), id: 'inhead', name: 'In the head' }
        homes[f].boards.push(inhead, { ...all(inhead, (b, t) => be.setHeadFill(b, t, 5, ctx)), id: 'inheadlow', name: 'In a low head' })
      }
      return { v: 2, homes }
    })()`)
    await p.close()
    return made
  })()
  const onBoard = (id) => ({ 'nexus.boards.library': JSON.stringify(boards), 'nexus.boards.place': JSON.stringify({ v: 1, places: Object.fromEntries(Object.keys(boards.homes).map((h) => [h, id])) }) })
  /** The panel, what is in it, and the transmit strip, with the board's own scroller at its top. */
  const PANEL = (frame) => `(() => {
    const f = document.querySelector('main.board-frame[data-frame="${frame}"], .board-window .board-frame'), s = f?.querySelector('.board-map')
    if (document.querySelector('.ui-dialog')) return null
    const h = (e) => Math.round(e.getBoundingClientRect().height * 10) / 10
    const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(' ') }
    const stop = f?.querySelector('.op-btn.stop'), q = stop?.getBoundingClientRect(), top = q && document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)
    const chrome = { stop: box(stop), strip: box(f?.querySelector(':scope > .cockpit-txstrip, :scope > .cockpit-ftstrip')), dock: box(f?.querySelector(':scope > .cockpit-txdock')), clear: !stop || stop.contains(top) }
    const draw = s && [...s.querySelectorAll('.map-canvas-wrap > canvas:not([aria-hidden]), .globe3d-wrap canvas')][0]
    if (!draw) return s ? null : f ? { chrome } : null
    // The 3-D globe's keys lie over its foot (styles.css .globe3d-keys): they take no room from it.
    const bars = [...s.querySelectorAll('.connect-map-bar, .map-toolbar, .map-keys:not(.globe3d-keys)')].map(h)
    return { chrome, w: Math.round(draw.getBoundingClientRect().width), panel: h(s.closest('.board-widget')), bars, map: h(draw), kind: s.querySelector('.map-view')?.dataset.projection ?? '3d' }
  })()`
  /** Every control of the board's other panels that no scrolling brings under the pointer. */
  const LOST = (frame) => `(() => {
    const f = document.querySelector('main.board-frame[data-frame="${frame}"]'), out = []
    for (const e of f.querySelectorAll('.board-widget:not([data-widget="conditionsMap"]) :is(button, select, input, textarea, a[href])')) {
      if (!e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') continue
      const reached = ['center', 'start', 'end', 'nearest'].some((block) => { e.scrollIntoView({ block, inline: 'nearest' }); const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return t && (e.contains(t) || (t.tagName === 'LABEL' && t.contains(e))) })
      if (!reached) out.push(e.closest('.board-widget').dataset.widget + ': ' + (e.getAttribute('aria-label') || e.textContent.trim() || e.title || e.className).slice(0, 40))
    }
    for (const e of [f, ...f.querySelectorAll('*')]) if (e.scrollTop) e.scrollTop = 0
    return out
  })()`
  const judgePanel = (tag, k) => {
    if (!k?.panel) return [`${tag}: the map panel never drew`]
    const room = k.panel - k.bars.reduce((a, b) => a + b, 0)
    return [
      ...(Math.abs(room - k.map) > 2 ? [`${tag}: the map is ${k.map} px tall in a panel with ${Math.round(room)} px for it (${k.panel} less its bars ${k.bars.join(' + ')})`] : []),
      ...(k.map < MIN_MAP ? [`${tag}: ${k.map} px of map in a panel just added, under ${MIN_MAP}`] : []),
    ]
  }
  const sayPanel = (tag, k) => say(`${tag}: map ${k?.w}×${k?.map} in a ${k?.panel} px panel, bars ${k?.bars?.join(' + ')}`)
  const ROUTES = { ft: 'operate', tempo: 'chat' }
  for (const frame of Object.keys(boards.homes)) await part(`board ${frame}`, async () => {
    const free = frame === 'free'
    const show = (id) => open(free ? 'connect' : ROUTES[frame] ?? frame, FLOOR, onBoard(id), free ? `board${id}` : null)
    const p = await show('withmap')
    await until(p, `the map on the ${frame} board`, `${PANEL(frame)}?.panel`)
    const bare = free ? null : await show('plain')
    if (bare) await until(bare, `the ${frame} board without the map`, `${PANEL(frame)}?.chrome.stop`)
    for (const size of [FLOOR, FHD, UWQHD]) {
      await p.resize(size)
      const k = await app.settle(p, PANEL(frame)), tag = `board ${frame} ${size.name}`
      await shot(p, `board-${frame}-${size.w}`)
      sayPanel(tag, k)
      for (const x of judgePanel(tag, k)) red(x)
      if (!bare) continue
      await bare.resize(size)
      const was = (await app.settle(bare, PANEL(frame)))?.chrome
      if (!was?.stop || JSON.stringify(was) !== JSON.stringify(k?.chrome)) red(`${tag}: the transmit controls stand elsewhere with the map on the board: ${JSON.stringify(k?.chrome)}, without it ${JSON.stringify(was)}`)
      if (!k?.chrome.clear) red(`${tag}: Stop TX is covered`)
    }
    for (const text of bare ? ['normal', 'large', 'larger'] : []) for (const size of [FLOOR, FHD]) {
      for (const q of [p, bare]) { await q.resize(size); await q.evaluate(`document.documentElement.setAttribute('data-text-size', '${text}'); 1`) }
      const k = await app.settle(p, PANEL(frame)), was = await app.settle(bare, PANEL(frame)), tag = `board ${frame} ${size.name} text ${text}`
      await shot(p, `board-${frame}-${size.w}-${text}`)
      if (text !== 'normal') {
        sayPanel(tag, k)
        for (const x of judgePanel(tag, k)) red(x)
        if (!was?.chrome.stop || JSON.stringify(was.chrome) !== JSON.stringify(k?.chrome)) red(`${tag}: the transmit controls stand elsewhere with the map on the board: ${JSON.stringify(k?.chrome)}, without it ${JSON.stringify(was?.chrome)}`)
      }
      const before = await bare.evaluate(LOST(frame)), lost = (await p.evaluate(LOST(frame))).filter((x) => !before.includes(x))
      if (lost.length) red(`${tag}: out of reach with the map on the board: ${lost.join(', ')}`)
    }
    for (const q of [p, bare]) await q?.evaluate(`document.documentElement.setAttribute('data-text-size', 'normal'); 1`)
    await bare?.close()
    if (frame === 'ft') {
      // The panel made taller, by the edit a drag of its edge makes; then every map, the stations under the pointer.
      await p.resize(FHD)
      const before = await app.settle(p, PANEL(frame))
      await p.evaluate(`Promise.all(['boards/boardEdit', 'boards/boardLibrary', 'widgets/boardHost', 'widgets/registry'].map((f) => import('/src/features/' + f + '.ts'))).then(([be, lib, host, reg]) => {
        host.changeBoardLibrary((l) => {
          let b = l.homes.ft.boards.find((x) => x.id === 'withmap')
          // As far as the edit goes at each size: the first step it does not refuse, from the largest.
          for (const t of Object.keys(b.layouts)) for (let n = 10; n > 0; n--) { const r = be.resizeStack(b, 'conditionsMap', n, { catalog: reg.WIDGET_CATALOG, home: 'ft' }, t); if (r.ok) { b = r.board; break } }
          const out = lib.replaceBoard(l, 'ft', b)
          return out.ok ? out.library : l
        })
        return 1 })`)
      const k = await app.settle(p, PANEL(frame))
      sayPanel('board ft made taller', k)
      for (const x of judgePanel('board ft made taller', k)) red(x)
      if (!(k?.panel > before?.panel + 40)) red(`board ft: made taller, the panel went from ${before?.panel} to ${k?.panel} px`)
      for (const [name, n, kind] of MAPS) {
        await until(p, `${name} on the board`, `document.querySelector('.board-map .map-view')?.dataset.projection === '${kind}' || (document.querySelector('.board-map .map-picker').children[${n}].click(), false)`)
        const m = await app.settle(p, PANEL(frame))
        await shot(p, `board-ft-${name}`)
        sayPanel(`board ft ${name}`, m)
        for (const x of judgePanel(`board ft ${name}`, m)) red(x)
        await judgePointer(p, `board ft ${name}`, kind)
      }
      // CONTROL: the panel as it was, its map as tall as its own bars.
      await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.board-map.board-map { flex: 0 1 auto }'; document.head.appendChild(s); return 1 })()`)
      const caught = judgePanel('planted', await app.settle(p, PANEL(frame))).filter((x) => x.includes('for it'))
      if (!caught.length) red('CONTROL FAILED — a map that does not fill its panel was not caught')
      else say(`CONTROL — ${caught[0]} (caught)`)
    }
    await p.close()
  })
  // HEAD. The same page twice at each size: as it is, and with the map asking for no least height and no fill.
  const ASKS = (css) => `(() => { document.getElementById('probe-asks')?.remove(); const s = document.createElement('style'); s.id = 'probe-asks'; s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`
  const NONE = '.board-head.board-head { --board-map-floor: 0px } .board-map.board-map { flex: 0 1 auto }'
  const judgeHead = async (p, frame, tag, css = '') => {
    await p.evaluate(ASKS(css))
    const k = await app.settle(p, PANEL(frame))
    await p.evaluate(ASKS(NONE))
    const was = await app.settle(p, PANEL(frame))
    await p.evaluate(ASKS(''))
    if (!k?.panel || !was?.chrome.stop) return [`${tag}: the map or Stop TX never drew`]
    say(`${tag}: Stop TX at ${k.chrome.stop}, map ${k.w}×${k.map}`)
    return [
      ...(JSON.stringify(k.chrome) !== JSON.stringify(was.chrome) ? [`${tag}: the map's least height moves the transmit controls: ${JSON.stringify(k.chrome)}, without it ${JSON.stringify(was.chrome)}`] : []),
      ...(k.chrome.clear ? [] : [`${tag}: Stop TX is covered`]),
    ]
  }
  for (const frame of Object.keys(boards.homes).filter((f) => f !== 'free')) await part(`board head ${frame}`, async () => {
    for (const id of ['inhead', 'inheadlow']) {
      const p = await open(ROUTES[frame] ?? frame, FHD, onBoard(id))
      await until(p, `the map in the ${frame} head`, `${PANEL(frame)}?.panel && document.querySelector('main.board-frame[data-frame="${frame}"] .board-head .board-map')`)
      for (const size of [FHD, UWQHD, FLOOR, BELOW_FLOOR]) {
        await p.resize(size)
        for (const x of await judgeHead(p, frame, `board ${id} ${frame} ${size.name}`)) red(x)
        if (id === 'inhead') await shot(p, `${id}-${frame}-${size.w}`)
      }
      if (frame === 'ft' && id === 'inhead') {
        await p.resize(FHD)
        const caught = await judgeHead(p, frame, 'planted', '.board-head.board-head { --board-map-floor: 22em }')
        if (!caught.length) red("CONTROL FAILED — the map's least height put back in the head was not caught")
        else say(`CONTROL — ${caught[0]} (caught)`)
        // The divider under the head, by the mouse, in edit mode (Boards ▸ Edit this board…).
        const at = (sel, text = '') => p.evaluate(`(() => { const e = [...document.querySelectorAll('${sel}')].find((e) => e.getClientRects().length && e.textContent.includes('${text}')); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
        const SEAM = 'main.board-frame[data-frame="ft"] > .board-head-seam[role="separator"]'
        await click(p, await at('.board-menu-btn'))
        await until(p, 'the Boards menu', `[...document.querySelectorAll('[role="menuitem"]')].some((e) => e.textContent.includes('Edit this board'))`)
        await click(p, await at('[role="menuitem"]', 'Edit this board'))
        await until(p, 'the divider in edit mode', `document.querySelector('${SEAM}')`)
        for (const by of [-60, 120]) {
          await app.settle(p, PANEL(frame))
          const [x, y] = await at(SEAM)
          await mouse(p, 'mouseMoved', [x, y])
          await mouse(p, 'mousePressed', [x, y], true)
          for (let i = 1; i <= 6; i++) await mouse(p, 'mouseMoved', [x, y + (by * i) / 6], true)
          await mouse(p, 'mouseReleased', [x, y + by])
          await sleep(400)
          const now = await at(SEAM)
          if (Math.abs(now[1] - y) < 20) red(`board head ft: the divider dragged by ${by} px went ${Math.round(now[1] - y)}`)
          for (const w of await judgeHead(p, frame, `board head ft, the divider dragged by ${by} px`)) red(w)
        }
      }
      await p.close()
    }
  })
  if (boards.homes.ft) await part('board 3-D', async () => {
    const p = await open('operate', FHD, onBoard('withmap'), null, `${RECORD};${GPU}`)
    await until(p, 'the 3-D globe on the board', `document.querySelector('.board-map .globe3d-wrap canvas') || (document.querySelector('.board-map .map-picker')?.children[1].click(), false)`)
    const k = await app.settle(p, PANEL('ft'))
    await shot(p, 'board-ft-3D')
    sayPanel('board ft 3-D', k)
    for (const x of judgePanel('board ft 3-D', k)) red(x)
    await p.close()
  })
  // THE STATION YOU WORK: in English on the three maps, and the rows' reasons in every language.
  const CONTACT = `document.querySelector('.map-path')?.textContent ?? ''`
  const MENU = '.map-bar-layers-pop'
  const box = (sel) => `(() => { const e = [...document.querySelectorAll('${sel}')].find((e) => e.getClientRects().length); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + Math.min(8, r.width / 2), r.y + r.height / 2] })()`
  /** Each row that says why it draws nothing: its reason inside the row and the list, on nothing else of the row. */
  const reasons = (p, row, why, list) => app.settle(p, `(() => {
    const out = { said: 0, bad: [] }
    const list = [...document.querySelectorAll('${list}')].find((e) => e.getClientRects().length).getBoundingClientRect()
    for (const r of document.querySelectorAll('${row}')) {
      const w = r.querySelector('${why}'); if (!w || !r.getClientRects().length || r.hasAttribute('data-unavailable')) continue
      out.said++
      const b = w.getBoundingClientRect(), o = r.getBoundingClientRect()
      const name = w.textContent.slice(0, 40)
      if (b.width < 20 || b.height < 6) out.bad.push(name + ': no room')
      if (b.left < o.left - 1 || b.right > o.right + 1 || b.bottom > o.bottom + 1 || b.right > list.right + 1 || w.scrollWidth > w.clientWidth + 1 && w.clientWidth) out.bad.push(name + ': outside its row')
      for (const x of r.querySelectorAll('label, input[type=range]')) { const q = x.getBoundingClientRect(); if (Math.min(q.right, b.right) - Math.max(q.left, b.left) > 1 && Math.min(q.bottom, b.bottom) - Math.max(q.top, b.top) > 1) out.bad.push(name + ': over ' + (x.textContent || 'the slider')) }
    }
    return out
  })()`)
  for (const lang of LOCALES) await part(`station ${lang}`, async () => {
    const p = await open('connect', FLOOR, { 'nexus.locale': lang, 'nexus.connect.layersPanel.collapsed': '0' })
    await pick(p, 2, 'world')
    await until(p, 'Flat with its keys', keysReady('world'))
    if (lang === 'en') for (const [name, n, kind] of MAPS) {
      await pick(p, n, kind)
      await until(p, `${name} with its keys`, keysReady(kind))
      await p.evaluate(`window.__contact('DL1TST', 'JO31'); 1`)
      await sleep(900)
      const on = await p.evaluate(`({ words: window.__words.filter((w) => w === 'DL1TST').length, card: ${CONTACT} })`)
      if (on.words !== 1) red(`station ${name}: the contact's call is written ${on.words} times on the map, expected once`)
      if (!/DL1TST.*\d+°/.test(on.card)) red(`station ${name}: the corner reads "${on.card}", expected the contact and its bearing`)
      await shot(p, `station-${name}`)
      await p.evaluate(`window.__contact(null, null); 1`)
      await sleep(900)
      const off = await p.evaluate(`({ words: window.__words.filter((w) => w === 'DL1TST').length, card: ${CONTACT} })`)
      if (off.words || off.card) red(`station ${name}: the contact ended and its line stayed`)
      say(`station ${name}: ${on.card}`)
    }
    await click(p, await p.evaluate(box('.map-bar-layers button[aria-expanded]')))
    await until(p, 'the Layers menu', `document.querySelector('${MENU}')`)
    const menu = await reasons(p, '.map-bar-layer', '.map-bar-layer-why', MENU)
    await shot(p, `menu-${lang}`)
    if (!menu?.said) red(`station ${lang}: no layer in the menu says why it draws nothing`)
    for (const x of menu?.bad ?? []) red(`station ${lang}, menu: ${x}`)
    if (lang === 'en') {
      await p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'planted'; s.textContent = '.map-bar-layer[data-note] > .map-bar-layer-why { margin-top: -16px }'; document.head.appendChild(s); return 1 })()`)
      if (!(await reasons(p, '.map-bar-layer', '.map-bar-layer-why', MENU))?.bad.length) red('CONTROL FAILED — a reason pulled up over its row was not caught')
      else say('CONTROL — a reason pulled up over its row (caught)')
      await p.evaluate(`document.getElementById('planted').remove(); 1`)
      const n = async () => { await sleep(900); return p.evaluate('window.__arcs.length') }
      await p.evaluate(`window.__contact('DL1TST', 'JO31'); 1`)
      const all = await n()
      const only = box('[data-layer="onlyStation"] input[type=checkbox]')
      await p.evaluate(`document.querySelector('[data-layer="onlyStation"]')?.scrollIntoView({ block: 'nearest' }); 1`)
      const at = await p.evaluate(only)
      if (!at) red('station en: the menu has no Only the station you work')
      else {
        await click(p, at)
        const one = await n()
        const words = await p.evaluate(`window.__words.includes('DL1TST')`)
        if (one > all - Object.keys(CALLS).length || !words) red(`station en: with Only the station you work on, ${one} circles of ${all} are drawn and the contact is ${words ? 'there' : 'gone'}`)
        await shot(p, 'only-Beam-menu')
        await click(p, await p.evaluate(only))
        const back = await n()
        if (back !== all) red(`station en: unticked, ${back} circles are drawn, ${all} before`)
        say(`station en: ${all} circles, ${one} with Only the station you work, ${back} after`)
        await click(p, await p.evaluate(only))
        await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
        await sleep(500)
        await shot(p, 'only-Beam')
        await p.evaluate(`window.__contact(null, null); 1`)
        await sleep(600)
        await shot(p, 'only-Beam-nobody')
      }
    }
    await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    const panel = await reasons(p, '.map-layer', '.map-layer-note', '.map-layers')
    await shot(p, `panel-${lang}`)
    if (!panel?.said) red(`station ${lang}: no layer in the map's panel says why it draws nothing`)
    for (const x of panel?.bad ?? []) red(`station ${lang}, panel: ${x}`)
    say(`station ${lang}: ${menu?.said} reasons in the menu, ${panel?.said} in the panel`)
    await p.close()
  })
  await part('station 3-D', async () => {
    const p = await open('connect', FLOOR, {}, null, `${RECORD};${GPU}`)
    await until(p, 'the 3-D globe', `document.querySelector('.globe3d-wrap canvas') || ([...document.querySelectorAll('.map-picker')].find((m) => m.getClientRects().length)?.children[1].click(), false)`)
    await p.evaluate(`window.__contact('DL1TST', 'JO31'); 1`)
    await sleep(3000)
    await shot(p, 'station-3D')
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
