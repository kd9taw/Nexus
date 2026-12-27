// THE OPENING WEDGES' NAMES, ARROWS AND HOVER, in the real app in real Chrome: `scripts/browser-probe --desktop openwedges`.
//
// Conditions' Flat, Globe, Beam and 3-D maps from the middle of North America, Alaska, New Zealand and Europe, with five
// openings live: one of them has paths of 12,000 km and four fifths of its stations within 2,400, two are of one kind and
// overlap, one is of a kind that cannot be told. At five zooms, and dragged off centre at each, held here:
//   NAMED    each wedge of which a fair part is on the map's bare ground (tested against the areas as they were filled) has
//            its name, once, and a wedge of which nothing is has none;
//   INSIDE   a name is wholly inside the map, with nothing of the page standing over it, on no other name and not on the
//            station's tag, and it stands at its own wedge or is joined to it by a line;
//   ONE FILL no point of the map is filled twice in one colour;
//   ARROW    a wedge some path goes farther than has an arrow, one no path does has none;
//   READABLE a name stands on a solid tag bordered in its wedge's colour, the band first and largest, no word under 12 px on
//            the screen, at least 4.5:1 against the tag as painted, in one size at every zoom: also in both themes, at one
//            and two device pixels per CSS pixel, at the Larger text size and in French, Russian and Japanese;
//   HOVER    a pointer on a name says the band, the way, both distances and the number of stations;
//   COVERED  a wedge stays in sight: with one opening of 800, 1,500, 2,400 or 5,000 km in each of 8 directions from EN52, at
//            the opening zoom of every map, in a window of 1920x1080 and of 1366x768, at most a quarter of its fill lies
//            under tags, its own name's and the callsign's;
//   CROWDED  the same from EN52 and from the far north of Norway with 60 spots all round, which take the sides beside the
//            station: at 1,500 and 2,400 km, in the larger window.
// CONTROLS: a name moved half a map aside, and a fill drawn twice, a tag in the wedge's own green, and names
// placed over the far edge and then on the wedge, as they once were, must be caught. OPENWEDGES_SHOTS=<dir>: a picture of each.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep, UI } from './realapp.mjs'
import { FHD, FLOOR } from './sizes.mjs'

const PROP = JSON.parse(await readFile(join(UI, 'src/remote-web/__fixtures__/navigation-connect.json'), 'utf8')).prop
const wedge = (band, mode, octant, bearingDeg, typicalKm, maxKm, stations) => ({ band, mode, octant, bearingDeg, typicalKm, maxKm, probability: 0.7, stations, confidence: 'Likely', confidenceScore: 0.7, reciprocalPairs: 3, anomalyZ: 5, onsetSecs: 600, isNew: false, note: '' })
PROP.openings = [
  wedge('6m', 'Sporadic-E', 'S', 170, 2400, 12000, 41), wedge('10m', 'F2', 'SW', 215, 4300, 9000, 77), wedge('12m', 'F2', 'SW', 240, 3000, 3100, 30),
  wedge('20m', 'Unknown', 'NE', 50, 4600, 14000, 120), wedge('2m', 'Tropo', 'NW', 320, 900, 950, 6),
]
PROP.spots = []
/** name on the map: [colour, whether a path goes farther, its hover's words]. */
const NAMES = {
  '6m Sporadic-E': ['#4dff88', true, ['S (170°)', '41 stations', '2400 km', '12000 km']],
  '10m F2': ['#4dd2ff', true, ['SW (215°)', '77 stations', '4300 km', '9000 km']],
  '12m F2': ['#4dd2ff', false, ['SW (240°)', '30 stations', '3000 km', '3100 km']],
  '20m open': ['#8aa0b0', true, ['NE (50°)', '120 stations', '4600 km', '14000 km', 'Nexus cannot tell']],
  '2m Tropo': ['#ffb347', false, ['NW (320°)', '6 stations', '900 km', '950 km']],
}
const QTHS = { EN52: 'EN52', Alaska: 'BP51', 'New Zealand': 'RE66', Europe: 'JO62' }
const STUB = `
const GRID = (window as any).__grid ?? 'EN52'
Object.assign(settingsFixture, { mygrid: GRID, mycall: 'N0CALL', units: 'metric' })
Object.assign(snapshot, { mygrid: GRID, mycall: 'N0CALL' })
export async function getPropagation(): Promise<any> { return (window as any).__prop ?? ${JSON.stringify(PROP)} }
export async function getSatellites(): Promise<any> { return null }
export async function getOpeningsLog(): Promise<any> { return [] }
export async function getKc2gMuf(): Promise<any> { return [] }
export async function getPca(): Promise<any> { return null }
export async function getDeclination(): Promise<any> { return null }
export async function getMoonStatus(): Promise<any> { return null }
export async function readRotatorState(): Promise<any> { return null }
export async function getOtaMapSpots(): Promise<any> { return [] }
${['getLogStats', 'getBestTimes', 'getPathRegions', 'getArrivalOutlook', 'getAurora', 'getSolarIndices', 'getKpForecast', 'getSolarRegions', 'getXray']
    .map((n) => `export async function ${n}(): Promise<any> { throw new Error('this station has none') }`).join('\n')}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
// What each paint of a map canvas (or of the 3-D globe's own) filled and lettered in the wedges' colours, in device px.
const RECORD = `(() => {
  const NAMES = ${JSON.stringify(NAMES)}, COLOURS = Object.values(NAMES).map((n) => n[0])
  const C = CanvasRenderingContext2D.prototype
  const isMap = (c) => c?.classList.contains('globe3d-own') || (c?.parentElement?.classList.contains('map-canvas-wrap') && !c.hasAttribute('aria-hidden')) && c.clientWidth > 0
  const wrap = (k, f) => { const was = C[k]; C[k] = function (...a) { if (isMap(this.canvas)) f.call(this, a, was); return was.apply(this, a) } }
  wrap('clearRect', function () { this.canvas.__paint = { areas: [], tags: [], arrows: [], lines: [] } })
  // Whether any of an outline is on the canvas: an edge can cross a corner of it with both its ends outside.
  const seen = (cv, x, y) => x > 0 && y > 0 && x < cv.width && y < cv.height
  const step = (line) => function ([x, y]) {
    this.__n++
    const q = this.getTransform().transformPoint(new DOMPoint(x, y)), p = this.__at ?? q, n = line ? 200 : 0
    this.__at = q
    for (let i = 0; i <= n && !this.__in; i++) this.__in = seen(this.canvas, q.x + ((p.x - q.x) * i) / 200, q.y + ((p.y - q.y) * i) / 200)
  }
  wrap('beginPath', function () { this.__n = 0; this.__in = false })
  wrap('moveTo', step(false))
  wrap('lineTo', step(true))
  const box = (ctx, x0, y0, x1, y1) => { const t = ctx.getTransform(), a = t.transformPoint(new DOMPoint(x0, y0)), b = t.transformPoint(new DOMPoint(x1, y1)); return [a.x, a.y, b.x, b.y] }
  const tagNow = (ctx) => { const t = ctx.canvas.__paint?.tags.at(-1); return t && ctx.__n === 0 && t.words.length === 0 ? t : null }
  wrap('stroke', function ([given]) { const t = tagNow(this); if (t) t.border = this.strokeStyle
    if (!given && this.__n === 2 && COLOURS.includes(this.strokeStyle)) this.canvas.__paint?.lines.push(this.strokeStyle) })
  wrap('fill', function ([given]) {
    const p = this.canvas.__paint, col = this.fillStyle
    if (tagNow(this)) { tagNow(this).paper = col; return }
    if (!p || !COLOURS.includes(col) || given instanceof Path2D) return
    if (this.__n === 3) { p.arrows.push(col); return }
    if (this.__n < 5) return
    // Which points of a net over the canvas this area covers.
    const { width: W, height: H } = this.canvas, on = []
    for (let y = 0; y < 40; y++) for (let x = 0; x < 64; x++) if (this.isPointInPath((x + 0.5) * W / 64, (y + 0.5) * H / 40)) on.push(y * 64 + x)
    // For COVERED, all of it, every 2 pixels.
    const all = []
    if (window.__fine) for (let y = 1; y < H; y += 2) for (let x = 1; x < W; x += 2) if (this.isPointInPath(x, y)) all.push([x, y])
    p.areas.push({ col, on, any: this.__in, all })
  })
  wrap('roundRect', function ([x, y, w, h]) { this.canvas.__paint?.tags.push({ box: box(this, x, y, x + w, y + h), words: [] }) })
  wrap('fillText', function ([s, x, y]) {
    const p = this.canvas.__paint
    if (!p) return
    const m = this.measureText(s), px = parseFloat(this.font.match(/([\\d.]+)px/)[1]) * this.getTransform().a
    const word = { s, px, box: box(this, x - m.actualBoundingBoxLeft, y - m.actualBoundingBoxAscent, x + m.actualBoundingBoxRight, y + m.actualBoundingBoxDescent) }
    const t = p.tags.at(-1), mid = [(word.box[0] + word.box[2]) / 2, (word.box[1] + word.box[3]) / 2]
    if (t && !t.bare && mid[0] > t.box[0] && mid[0] < t.box[2] && mid[1] > t.box[1] && mid[1] < t.box[3]) t.words.push(word)
    // Lettered straight on the map.
    else if (s in NAMES || /^\\d+m Unknown$/.test(s)) p.tags.push({ box: word.box, words: [word], bare: true })
  })
  window.__names = (cv) => (cv?.__paint?.tags ?? []).filter((t) => /^\\d+m/.test(t.words[0]?.s ?? '')).map((t) => ({ ...t, s: t.words.map((w) => w.s).join(' ') }))
  const d = window.__THREE_DEVTOOLS__ = new EventTarget()
  d.addEventListener('observe', ({ detail: r }) => { if (!r.render) return; const was = r.render; r.render = function (scene, camera) { if (camera.isPerspectiveCamera) window.__globe = { scene, camera }; return was.call(this, scene, camera) } })
})()`
const GPU = `(() => { for (const G of [WebGLRenderingContext, WebGL2RenderingContext]) { const get = G.prototype.getParameter; G.prototype.getParameter = function (p) { return p === 37446 ? 'ANGLE (probe)' : get.call(this, p) } } })()`
const FLAT = `[...document.querySelectorAll('.map-canvas-wrap > canvas:not([aria-hidden])')].find((c) => c.getBoundingClientRect().width > 0)`
const OWN = `document.querySelector('.globe3d-own')`

/** The names on a map that are hard to read, and the sizes (CSS px) and lowest contrast they are lettered in. */
const READ = (cv) => `(() => {
  const cv = ${cv}, b = cv.getBoundingClientRect(), z = b.width / cv.width, faults = [], sizes = new Set(), high = new Set(); let least = Infinity
  if (Math.abs(cv.width - b.width * devicePixelRatio) > 2) faults.push('the map has ' + cv.width + ' pixels for ' + b.width + ' px at ' + devicePixelRatio + 'x: blurred')
  const lum = (p) => { const [r, g, l] = [0, 1, 2].map((i) => { const v = p[i] / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * l }
  const ratio = (p, q) => { const [a, c] = [lum(p), lum(q)].sort((m, n) => n - m); return (a + 0.05) / (c + 0.05) }
  const names = __names(cv)
  for (const n of names) {
    const px = n.words.map((w) => Math.round(w.px * z * 10) / 10)
    sizes.add(px.join('/'))
    if (Math.min(...px) < 12) faults.push(n.s + ' is lettered at ' + px.join(' and ') + ' px')
    if (!/^\\d+m$/.test(n.words[0].s) || px.slice(1).some((v) => v >= px[0])) faults.push(n.s + ': the band is not first and largest')
    if (n.bare) { faults.push(n.s + ' has no tag under it'); continue }
    if (!${JSON.stringify([...new Set(Object.values(NAMES).map((v) => v[0]))])}.includes(n.border)) faults.push(n.s + ': its tag has no border in its colour')
    for (const w of n.words) {
      const [x0, y0, x1, y1] = w.box.map(Math.round); if (x0 < 0 || y0 < 0 || x1 > cv.width || y1 > cv.height) continue
      const data = cv.getContext('2d').getImageData(x0 - 3, y0, x1 - x0 + 3, y1 - y0), W = data.width, at = (x, y) => data.data.slice((y * W + x) * 4, (y * W + x) * 4 + 4)
      const paper = at(0, data.height >> 1); let best = 0, top = 1e9, low = -1
      for (let y = 0; y < data.height; y++) for (let x = 3; x < W; x++) { const c = ratio(at(x, y), paper); best = Math.max(best, c); if (c > 4.5) { top = Math.min(top, y); low = Math.max(low, y) } }
      if (paper[3] !== 255) faults.push(n.s + ' has the map showing through its tag')
      least = Math.min(least, best)
      if (w === n.words[0]) high.add(Math.round((low - top + 1) * z * 10) / 10)
      if (best < 4.5) faults.push(n.s + ': "' + w.s + '" is only ' + best.toFixed(1) + ':1 on its tag')
    }
  }
  return { faults, sizes: [...sizes], high: [...high], least, n: names.length }
})()`
/** On the 3-D globe: `place(at)`, how far from the station and which way the ground under a canvas pixel lies, or null. */
const PLACE = `const { camera: c } = __globe, me = window.__qth, rad = Math.PI / 180
    const mul = (m, [x, y, w, k]) => [0, 1, 2, 3].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * w + m[r + 12] * k)
    const ground = (px, py) => {
      const q = mul(c.projectionMatrixInverse.elements, [px / cv.width * 2 - 1, 1 - py / cv.height * 2, 0.5, 1]).map((v, _, a) => v / a[3])
      const w = mul(c.matrixWorld.elements, q), o = c.position.toArray(), d = [0, 1, 2].map((i) => w[i] - o[i]), l = Math.hypot(...d), u = d.map((v) => v / l)
      const t = o[0] * u[0] + o[1] * u[1] + o[2] * u[2], k = t * t - (o[0] ** 2 + o[1] ** 2 + o[2] ** 2 - 1e4)
      if (k < 0 || t > 0) return null
      const g = o.map((v, i) => (v + u[i] * (-t - Math.sqrt(k))) / 100)
      return [Math.asin(g[1]), Math.atan2(g[0], g[2])]
    }
    const [la, lo] = me.map((v) => v * rad)
    const within = (g, brg, km) => !!g && g[0] < km && Math.abs((g[1] - brg + 540) % 360 - 180) < 22.5
    const place = (at) => { const g = ground(...at); if (!g) return null
      const D = g[1] - lo, km = 6371 * Math.acos(Math.min(1, Math.sin(la) * Math.sin(g[0]) + Math.cos(la) * Math.cos(g[0]) * Math.cos(D)))
      return [km, (Math.atan2(Math.sin(D) * Math.cos(g[0]), Math.cos(la) * Math.sin(g[0]) - Math.sin(la) * Math.cos(g[0]) * Math.cos(D)) / rad + 360) % 360] }`
/** The map as drawn: per name its faults, in page px. On the 3-D globe the areas are worked out from the camera, since the
 *  canvas over it does not fill them. */
const JUDGE = (cv, solid) => `(() => {
  const NAMES = ${JSON.stringify(NAMES)}, cv = ${cv}, p = cv?.__paint; if (!p) return null
  const b = cv.getBoundingClientRect(), z = b.width / cv.width, faults = [], out = { named: [], arrows: [...p.arrows], faults }
  const bare = (x, y) => { const e = document.elementFromPoint(b.left + x * z, b.top + y * z); return !!e && !e.closest('.map-layers, .globe3d-layers, .map-insights, .wx-chip-stack, .map-path, .map-keys, .globe3d-spin, .map-zoom, button, .map-hover') && !!e.closest('.map-canvas-wrap, .globe3d-wrap') }
  const names = __names(cv), pill = p.tags.find((t) => t.words[0]?.s === 'N0CALL')?.box
  const point = (i) => [((i % 64) + 0.5) * cv.width / 64, (Math.floor(i / 64) + 0.5) * cv.height / 40]
  let areas = p.areas
  if (${solid}) {
    ${PLACE}
    const net = Array.from({ length: 2560 }, (_, i) => place(point(i)))
    // A small wedge can lie between the net's points, and a sliver at the map's edge or the globe's.
    const fine = Array.from({ length: 64000 }, (_, i) => place([((i % 320) + 0.5) * cv.width / 320, (Math.floor(i / 320) + 0.5) * cv.height / 200]))
    areas = ${JSON.stringify(PROP.openings.map((o) => [o.mode, o.bearingDeg, o.typicalKm]))}.map(([mode, brg, km]) => ({ col: { 'Sporadic-E': '#4dff88', F2: '#4dd2ff', Unknown: '#8aa0b0', Tropo: '#ffb347' }[mode], on: net.flatMap((g, i) => within(g, brg, km) ? [i] : []), any: fine.some((g) => within(g, brg, km)) }))
  }
  const colours = [...new Set(Object.values(NAMES).map((n) => n[0]))]
  for (const col of colours) {
    const mine = areas.filter((a) => a.col === col), times = new Map()
    for (const a of mine) for (const i of a.on) times.set(i, (times.get(i) ?? 0) + 1)
    if (!${solid}) { const twice = [...times.values()].filter((n) => n > 1).length; if (twice > 1) faults.push(twice + ' points filled twice in ' + col) }
    const open = [...times.keys()].filter((i) => bare(...point(i))), here = Object.keys(NAMES).filter((s) => NAMES[s][0] === col)
    const got = names.filter((n) => here.includes(n.s))
    // Two of one colour are one area, so of those only the first name is certain.
    if (open.length > 12 && got.length === 0) faults.push(col + ' is in sight (' + open.length + ' points) and has no name')
    for (const n of got) {
      const mid = [(n.box[0] + n.box[2]) / 2, (n.box[1] + n.box[3]) / 2]
      const off = Math.min(...[...times.keys()].map((i) => { const [x, y] = point(i); return Math.hypot(Math.max(n.box[0] - x, 0, x - n.box[2]), Math.max(n.box[1] - y, 0, y - n.box[3])) }))
      if (times.size && off * z > 90 && !p.lines.includes(col)) faults.push(n.s + ' stands ' + Math.round(off * z) + ' px from its wedge')
      out.named.push({ s: n.s, at: [b.left + mid[0] * z, b.top + mid[1] * z] })
    }
    if (times.size === 0 && !mine.some((a) => a.any)) for (const n of got) faults.push(n.s + ' is named with none of it in sight')
  }
  for (const n of names) {
    const [x0, y0, x1, y1] = n.box
    if (/Unknown/.test(n.s)) faults.push('it reads "' + n.s + '"')
    if (names.filter((o) => o.s === n.s).length > 1) faults.push(n.s + ' is written twice')
    if (x0 < 0 || y0 < 0 || x1 > cv.width || y1 > cv.height) faults.push(n.s + ' runs off the map')
    else if (![[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, (y0 + y1) / 2]].every(([x, y]) => bare(Math.min(cv.width - 1, x), Math.min(cv.height - 1, y)))) faults.push(n.s + ' is under a panel')
    for (const o of [...names.filter((o) => o.s > n.s).map((o) => [o.s, o.box]), ...(pill ? [['the station’s tag', pill]] : [])]) if (x0 < o[1][2] && o[1][0] < x1 && y0 < o[1][3] && o[1][1] < y1) faults.push(n.s + ' covers ' + o[0])
  }
  return out
})()`

const SHOTS = process.env.OPENWEDGES_SHOTS
const reds = []
const red = (why) => { reds.push(why); console.error(`openwedges: RED — ${why}`) }
const say = (s) => console.log(`openwedges: ${s}`)
const app = await startApp('openwedges', { stub: STUB, switches: ['--enable-unsafe-swiftshader'] })
const shot = async (p, name) => SHOTS && writeFile(join(SHOTS, `${name.replace(/\W+/g, '-')}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
const mouse = (p, type, [x, y], down = false, extra = {}) => p.call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mousePressed' || type === 'mouseReleased' ? 'left' : 'none', buttons: down ? 1 : 0, ...extra })
const until = async (p, what, expr, ms = 120_000) => {
  let why = ''
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(250)) if (await p.evaluate(`!!(${expr})`).catch((e) => ((why = String(e)), false))) return
  await shot(p, `never ${what}`)
  throw new Error(`never: ${what}. ${why}`)
}
/** Every page's clock starts here, with the sun and the moon together over inland Queensland, far from every station here but New
 *  Zealand's, and runs on: a name keeps off them, and by the real clock a control went red in the hours the moon stood where a name goes. */
const CLOCK = `{ const Real = Date, off = ${Date.UTC(2026, 11, 9, 2, 20)} - Real.now(); globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off) } static now() { return Real.now() + off } } }`
/** The app in a Chrome started at two device pixels per CSS pixel. A page only told so by the protocol is not enough: there
 *  the 2-D maps' canvas is measured at one. */
let app2 = null
async function open(grid, map, script = RECORD, scale = 1, more = {}, { on = app, size = FHD } = {}) {
  if (scale === 2) app2 ??= await startApp('openwedges2x', { stub: STUB, switches: ['--enable-unsafe-swiftshader', '--force-device-scale-factor=2'] })
  // Scale 0: the browser's own.
  const p = await (scale === 2 ? app2 : on).openPage('connect', { ...size, scale: scale === 2 ? 0 : 1 }, { ...more, ...SEEN, 'nexus.units': 'metric', 'nexus.connect.intents': JSON.stringify({ dx: { map: map === '3-D' ? '3d' : map } }) })
  await p.call('Page.enable', {})
  const [f, g, d, e] = [grid.charCodeAt(0) - 65, grid.charCodeAt(1) - 65, +grid[2], +grid[3]]
  for (const source of [CLOCK, GPU, script, `window.__grid = '${grid}'; window.__qth = [${g * 10 - 90 + e + 0.5}, ${f * 20 - 180 + d * 2 + 1}]`]) await p.call('Page.addScriptToEvaluateOnNewDocument', { source })
  await p.call('Page.reload', {})
  return p
}
/** How much of the one wedge on the map lies under tags, and the tags that do it. */
const COVERED = (cv, solid, brg, km) => `(() => {
  const cv = ${cv}, p = cv.__paint, tags = p.tags.filter((t) => t.words.length).map((t) => [t.words[0].s === 'N0CALL' ? 'callsign' : 'name', t.box])
  let all = p.areas.flatMap((a) => a.all)
  if (${solid}) {
    ${PLACE}
    all = []
    for (let y = 1; y < cv.height; y += 2) for (let x = 1; x < cv.width; x += 2) { const g = place([x, y]); if (within(g, ${brg}, ${km})) all.push([x, y]) }
  }
  const share = (of) => all.filter(([x, y]) => of.some(([, b]) => x > b[0] && x < b[2] && y > b[1] && y < b[3])).length / all.length
  return { px: all.length, share: share(tags), name: share(tags.filter((t) => t[0] === 'name')), names: tags.map((t) => t[0]).sort().join(), brg: window.__prop.openings[0].bearingDeg }
})()`
const LENGTHS = [800, 1500, 2400, 5000]
/** Sixty spots all round a station, 300 to 4,800 km out. */
function spotsRound(grid) {
  const rad = Math.PI / 180, lat = ((grid.charCodeAt(1) - 65) * 10 - 90 + +grid[3] + 0.5) * rad, lon = (grid.charCodeAt(0) - 65) * 20 - 180 + +grid[2] * 2 + 1
  return Array.from({ length: 60 }, (_, i) => {
    const d = (300 + ((i * 331) % 4500)) / 6371, b = ((i * 137) % 360) * rad
    const la = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(b))
    const lo = lon + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat), Math.cos(d) - Math.sin(lat) * Math.sin(la)) / rad
    return { band: ['20m', '15m', '10m', '40m'][i % 4], mode: 'FT8', freqMhz: 14.074, heardMe: false, ageSecs: 60, approx: false, gridRarity: null, call: `K${i % 10}T${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, lat: la / rad, lon: ((lo + 540) % 360) - 180 }
  })
}
const WAYS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
/** Every length and way on one map, one opening after the other, as the app's own poll brings them. `on` is the app. */
async function covered(on, size, map, cases, say1, { grid = 'EN52', spots = [] } = {}) {
  const alone = (km, i) => ({ ...PROP, spots, openings: [wedge('6m', 'Sporadic-E', `${WAYS[i]}`, i * 45, km, 12000, 41)] })
  const flat = KINDS.find((k) => k[0] === map)
  const script = `${RECORD}; window.__fine = true; window.__prop = ${JSON.stringify(alone(...cases[0]))}; { const was = window.setInterval; window.__polls = []; window.setInterval = (f, ms, ...a) => { if (ms >= 10000) window.__polls.push(f); return was(f, ms, ...a) } }`
  const p = await open(grid, flat ? flat[2] : '3-D', script, 1, {}, { on, size })
  const cv = flat ? FLAT : OWN, out = []
  await until(p, `${map} for its wedges`, `window.__names?.(${cv}).length`, 300_000)
  await sleep(flat ? 900 : 5000)
  if (flat) await pick(p, flat[1], flat[2])
  for (const [km, i] of cases) {
    // The poll, brought forward: what is on the map is then this opening.
    await p.evaluate(`window.__prop = ${JSON.stringify(alone(km, i))}; ${cv}.__paint = null; window.__polls.forEach((f) => f()); 1`)
    await until(p, `${map}, ${km} km ${WAYS[i]}`, `window.__names(${cv}).length`)
    await sleep(flat ? 250 : 900)
    const m = await p.evaluate(COVERED(cv, !flat, i * 45, km))
    out.push({ km, way: WAYS[i], ...m })
    if (say1) await shot(p, `${map} ${size.w} ${spots.length ? `${grid} crowded ` : ''}${km} ${WAYS[i]}`)
  }
  await p.close()
  return out
}
/** One view judged. */
async function judge(p, tag, cv, solid = false) {
  const m = await p.evaluate(JUDGE(cv, solid))
  if (!m) return red(`${tag}: the map never drew`), null
  const r = await p.evaluate(READ(cv))
  for (const f of new Set([...m.faults, ...r.faults])) red(`${tag}: ${f}`)
  for (const s of r.sizes) sizes.add(s)
  return m
}
const sizes = new Set()
const oneSize = (what) => { if (sizes.size > 1) red(`${what}: names are lettered in ${sizes.size} sizes as the map is zoomed: ${[...sizes].join(', ')}`); sizes.clear() }
async function hover(p, tag, m) {
  for (const { s, at } of m.named) {
    await mouse(p, 'mouseMoved', at)
    await sleep(120)
    const got = await p.evaluate(`document.querySelector('.map-hover')?.textContent ?? ''`)
    for (const want of [s, ...NAMES[s][2]]) if (!got.includes(want)) { red(`${tag}: a hover on ${s} says "${got}", without ${want}`); break }
  }
  await mouse(p, 'mouseMoved', [2, 2])
}
const middle = (p, cv) => p.evaluate(`(() => { const r = ${cv}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width, r.height] })()`)
/** Drag the map by (dx, dy) in ten moves, judged half way too: the names go with it. */
async function drag(p, tag, cv, [x, y], dx, dy) {
  await mouse(p, 'mousePressed', [x, y], true, { clickCount: 1 })
  for (let i = 1; i <= 10; i++) {
    await mouse(p, 'mouseMoved', [x + (dx * i) / 10, y + (dy * i) / 10], true)
    if (i === 5) { await sleep(150); await judge(p, `${tag}, half way`, cv) }
  }
  await mouse(p, 'mouseReleased', [x + dx, y + dy], false, { clickCount: 1 })
  await sleep(250)
}
let code = 0
const only = process.env.OPENWEDGES_ONLY
const part = async (what, run) => {
  if (only && !new RegExp(only).test(what)) return
  try { await run() } catch (e) { console.error(`openwedges: ${what} could not be judged: ${e.stack ?? e}`); code = 2 }
}
const KINDS = [['Flat', 2, 'world'], ['Globe', 0, 'globe'], ['Beam', 3, 'aeqd']]
const pick = (p, n, kind) => until(p, `the ${kind} map`, `${FLAT}?.closest('.map-view').dataset.projection === '${kind}' || ([...document.querySelectorAll('.map-picker')].find((m) => m.getClientRects().length)?.children[${n}].click(), false)`)
try {
  for (const [place, grid] of Object.entries(QTHS)) {
    await part(`${place} 2-D`, async () => {
      const p = await open(grid, 'world')
      await until(p, 'the first page', FLAT, 300_000)
      for (const [name, n, kind] of KINDS) {
        await pick(p, n, kind)
        await sleep(900)
        const [x, y, w, h] = await middle(p, FLAT)
        let names = 0
        // Five zooms, each 1.15 to the fifth over the last; off centre and back at each.
        for (let zoom = 0; zoom < 5; zoom++) {
          const tag = `${name} from ${place}, zoom ${(1.15 ** (5 * zoom)).toFixed(1)}`
          const m = await judge(p, tag, FLAT)
          names += m?.named.length ?? 0
          await shot(p, tag)
          if (m && zoom === 0) {
            if (m.named.length !== 5) red(`${tag}: ${m.named.length} of 5 openings named on the whole map`)
            const far = m.arrows.length
            if (far !== 3) red(`${tag}: ${far} arrows, for three openings with farther paths`)
            await hover(p, tag, m)
          }
          for (const [dx, dy] of [[w * 0.3, h * 0.25], [-w * 0.3, h * 0.2]]) {
            const t = `${tag}, dragged ${Math.round(dx)},${Math.round(dy)}`
            await drag(p, t, FLAT, [x, y], dx, dy)
            names += (await judge(p, t, FLAT))?.named.length ?? 0
            if (dx > 0) await shot(p, t)
            await drag(p, `${tag}, dragged back`, FLAT, [x, y], -dx, -dy)
          }
          for (let i = 0; i < 5; i++) { await mouse(p, 'mouseWheel', [x, y], false, { deltaX: 0, deltaY: -120 }); await sleep(40) }
          await sleep(300)
        }
        oneSize(`${name} from ${place}`)
        say(`${name} from ${place}: ${names} names judged`)
        if (names < 15) red(`${name} from ${place}: only ${names} names in fifteen views`)
        await p.evaluate(`[...document.querySelectorAll('.map-view button')].find((b) => /reset/i.test(b.title + b.textContent) && b.getClientRects().length)?.click(); 1`)
      }
      await p.close()
    })
    await part(`${place} 3-D`, async () => {
      const p = await open(grid, '3-D')
      await until(p, 'the 3-D globe', `window.__globe && window.__names?.(${OWN}).length`, 180_000)
      await sleep(5000)
      let names = 0
      for (const alt of [0.3, 0.8, 1.5, 2.2, 5]) for (const [dLat, dLon] of [[0, 0], [-25, 30], [10, -80]]) {
        const tag = `3-D from ${place}, ${alt} radii up, ${dLat},${dLon} aside`
        await p.evaluate(`(() => { const c = __globe.camera, r = 100 * (1 + ${alt}), phi = (90 - Math.max(-85, Math.min(85, __qth[0] + ${dLat}))) * Math.PI / 180, th = (90 - __qth[1] - ${dLon}) * Math.PI / 180
          c.position.set(r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th)); c.lookAt(0, 0, 0); c.updateMatrixWorld() })()`)
        await sleep(1500)
        const m = await judge(p, tag, OWN, true)
        names += m?.named.length ?? 0
        await shot(p, tag)
        if (m && alt === 2.2 && dLat === 0) await hover(p, tag, m)
      }
      oneSize(`3-D from ${place}`)
      say(`3-D from ${place}: ${names} names judged`)
      if (names < 30) red(`3-D from ${place}: only ${names} names in fifteen views`)
      await p.close()
    })
  }
  // READABLE beyond the dark theme at one device pixel per CSS pixel, which every view above was held to.
  for (const [locale, theme, scale, text] of [['fr', 'light', 2, 'larger'], ['ru', 'light', 1, 'normal'], ['ja', 'dark', 2, 'normal']]) for (const map of ['2-D', '3-D']) {
    const how = `${map} in ${locale}, ${theme}, ${scale}x, ${text} text`
    await part(`readable ${how}`, async () => {
      const p = await open('EN52', map === '2-D' ? 'world' : '3-D', RECORD, scale, { 'nexus.locale': locale, 'tempo-theme': theme, 'nexus-text-size': text })
      const cv = map === '2-D' ? FLAT : OWN
      const look = async (tag, all) => {
        const r = await p.evaluate(READ(cv))
        for (const f of new Set(r.faults)) red(`${tag}, ${how}: ${f}`)
        r.sizes.forEach((s) => all.sizes.add(s)); r.high.forEach((s) => all.high.add(s)); all.least = Math.min(all.least, r.least); all.n += r.n
        await shot(p, `${tag} ${how}`)
      }
      const sum = (tag, all) => {
        say(`${tag}, ${how}: ${all.n} names at 5 zooms, lettered at ${[...all.sizes].join(', ')} px, figures ${[...all.high].join(', ')} px high as painted, at least ${all.least.toFixed(1)}:1`)
        if (all.sizes.size !== 1 || all.n < 5) red(`${tag}, ${how}: ${all.n} names in ${all.sizes.size} sizes`)
      }
      await until(p, 'the map', `window.__names?.(${cv}).length`, 300_000)
      await sleep(map === '2-D' ? 900 : 5000)
      if (map === '2-D') for (const [name, n, kind] of KINDS) {
        const all = { sizes: new Set(), high: new Set(), least: Infinity, n: 0 }
        await pick(p, n, kind)
        await sleep(900)
        const [x, y] = await middle(p, FLAT)
        for (let zoom = 0; zoom < 5; zoom++) {
          await look(`${name} zoom ${zoom}`, all)
          for (let i = 0; i < 5; i++) { await mouse(p, 'mouseWheel', [x, y], false, { deltaX: 0, deltaY: -120 }); await sleep(40) }
          await sleep(300)
        }
        sum(name, all)
      } else {
        const all = { sizes: new Set(), high: new Set(), least: Infinity, n: 0 }
        for (const alt of [0.3, 0.8, 1.5, 2.2, 5]) {
          await p.evaluate(`(() => { const c = __globe.camera; c.position.setLength(100 * (1 + ${alt})); c.updateMatrixWorld() })()`)
          await sleep(1500)
          await look(`3-D ${alt} up`, all)
        }
        sum('3-D', all)
      }
      await p.close()
    })
  }
  const least = { 1920: 40, 1366: 8 }
  for (const size of [FHD, FLOOR]) for (const map of ['Flat', 'Globe', 'Beam', '3-D']) {
    await part(`covered ${map} ${size.w}`, async () => {
      const got = await covered(app, size, map, LENGTHS.flatMap((km) => WAYS.map((_, i) => [km, i])), process.env.OPENWEDGES_EACH)
      for (const m of got) {
        const tag = `${map} at ${size.w}x${size.h}, ${m.km} km ${m.way}`
        if (m.names !== 'callsign,name') red(`${tag}: the tags on the map are "${m.names}"`)
        if (!(m.px > 0)) red(`${tag}: no point of the wedge was found`)
        if (m.share > 0.25) red(`${tag}: ${Math.round(100 * m.share)} % of the wedge lies under tags`)
        // The wedge itself was seen: 5,000 km is never a few points.
        if (m.km === 5000 && !(m.px > least[size.w] * 4)) red(`${tag}: only ${m.px} points of the wedge were found`)
      }
      const worst = got.toSorted((a, b) => b.share - a.share)
      say(`COVERED ${map} at ${size.w}x${size.h}: ${got.length} wedges, the most under tags ${worst.slice(0, 4).map((m) => `${Math.round(100 * m.share)} % (${m.km} km ${m.way})`).join(', ')}; over a quarter: ${got.filter((m) => m.share > 0.25).length}`)
      if (process.env.OPENWEDGES_EACH) for (const m of got) say(`each ${map} ${size.w} ${m.km} ${m.way} ${Math.round(100 * m.share)} own ${Math.round(100 * m.name)} of ${m.px}`)
    })
  }
  const crowdCases = [1500, 2400].flatMap((km) => WAYS.map((_, i) => [km, i]))
  for (const grid of ['EN52', 'JP99']) for (const map of ['Flat', 'Globe', 'Beam', '3-D']) {
    await part(`crowded ${map} ${grid}`, async () => {
      const got = await covered(app, FHD, map, crowdCases, process.env.OPENWEDGES_EACH, { grid, spots: spotsRound(grid) })
      for (const m of got) {
        const tag = `${map} from ${grid} with 60 spots, ${m.km} km ${m.way}`
        if (m.names !== 'callsign,name') red(`${tag}: the tags on the map are "${m.names}"`)
        if (!(m.px > 0)) red(`${tag}: no point of the wedge was found`)
        if (m.share > 0.25) red(`${tag}: ${Math.round(100 * m.share)} % of the wedge lies under tags`)
      }
      const worst = got.toSorted((a, b) => b.share - a.share)
      say(`CROWDED ${map} from ${grid}: ${got.length} wedges, the most under tags ${worst.slice(0, 4).map((m) => `${Math.round(100 * m.share)} % (${m.km} km ${m.way})`).join(', ')}; over a quarter: ${got.filter((m) => m.share > 0.25).length}`)
    })
  }
  await part('controls', async () => {
    // Names placed as they once were: over the far edge, then anywhere on the wedge, and the callsign tag with no eye to it.
    const swap = (file, pairs) => ({ name: `openwedges-old-${file}`, enforce: 'pre', transform(code, id) {
      if (!id.split('?')[0].endsWith(`/src/features/${file}`)) return null
      for (const [from, to] of pairs) { if (code.split(from).length !== 2) throw new Error(`the control finds "${from}" ${code.split(from).length - 1} times in ${file}`); code = code.replace(from, () => to) }
      return code
    } })
    const old = await startApp('openwedgesold', { stub: STUB, switches: ['--enable-unsafe-swiftshader'], plugins: [
      swap('openingWedges.ts', [['const COVER_ON = 0.18', 'const COVER_ON = 1'], ['const COVER_BESIDE = 0.08', 'const COVER_BESIDE = 1'],
        ['for (const side of [0, -0.4, 0.4, -0.98, 0.98]) {', 'const tip = view.at(destinationPoint(qth, brg, km)); if (seen(tip)) outside.push(...places(\'old\', tip[0], tip[1] - 3 - size.h / 2)); for (const side of [] as number[]) {']]),
      swap('ownStationTag.ts', [['for (const spare of o.onWedge ?', 'for (const spare of (false as boolean) ?'], ['const onWedge = o.onWedge\n', 'const onWedge = undefined as typeof o.onWedge\n'], ['(o.onWedge?.(t.box) ?? 0)', '0']]),
    ] })
    try {
      const got = await covered(old, FHD, 'Flat', [[2400, 4], [5000, 4]])
      const over = got.filter((m) => m.share > 0.25)
      const what = got.map((m) => `${Math.round(100 * m.share)} % (${m.km} km ${m.way})`).join(', ')
      if (over.length === got.length) say(`CONTROL: names placed as they once were cover ${what}: caught`)
      else red(`CONTROL FAILED: names placed as they once were cover ${what}`)
      const [hid] = await covered(old, FHD, 'Flat', [[1500, 7]], false, { grid: 'JP99', spots: spotsRound('JP99') })
      const own = `${Math.round(100 * (hid.share - hid.name))} %`
      if (hid.share - hid.name > 0.25) say(`CONTROL: among 60 spots a callsign tag with no eye to the wedge hides ${own} of it: caught`)
      else red(`CONTROL FAILED: among 60 spots a callsign tag with no eye to the wedge hides ${own} of it`)
    } finally { await old.stop() }
    for (const [what, script, catches] of [
      ['a name half a map aside', RECORD.replace("s: t.words.map((w) => w.s).join(' ') }", "s: t.words.map((w) => w.s).join(' '), ...(t.words[0].s === '6m' ? { box: t.box.map((v, i) => v + (i % 2 ? 0 : cv.width / 2)) } : {}) }"), /from its wedge|runs off/],
      ['a fill drawn twice', RECORD.replace('p.areas.push({ col, on, any: this.__in, all })', 'p.areas.push({ col, on }, { col, on })'), /filled twice/],
      ['a tag in the wedge’s own green', `${RECORD}; { const was = CanvasRenderingContext2D.prototype.roundRect; CanvasRenderingContext2D.prototype.roundRect = function (...a) { was.apply(this, a); this.__rr = true }; const fill = CanvasRenderingContext2D.prototype.fill; CanvasRenderingContext2D.prototype.fill = function (...a) { if (this.__rr) { this.__rr = false; this.fillStyle = '#4dff88' } return fill.apply(this, a) } }`, /only [\d.]+:1/],
    ]) {
      const p = await open('EN52', 'world', script)
      await until(p, 'the control map', `window.__names?.(${FLAT}).length`)
      await sleep(900)
      const was = reds.length, wasSay = console.error
      console.error = () => {}
      await judge(p, 'planted', FLAT)
      console.error = wasSay
      const caught = reds.splice(was)
      if (caught.some((r) => catches.test(r))) say(`CONTROL: ${what} was caught`)
      else red(`CONTROL FAILED: ${what} was not caught`)
      await p.close()
    }
  })
} catch (e) { console.error(`openwedges: could not be judged: ${e.stack ?? e}`); code = 2 }
if (!code && reds.length) code = 1
say(code ? `RED: ${reds.length} faults` : 'GREEN: every wedge in sight is named inside the map, and says what it is')
await app2?.stop()
await app.stop()
process.exit(code)
