// THE FILLED AREAS OF THE 3-D GLOBE, in the real app in real Chrome: `scripts/browser-probe --desktop globefills`.
//
// Conditions' 3-D globe over EN52 with every layer on, a proton event, an M flare and three opening wedges of 12,000 km
// and more that lie over each other (the picture an operator sent: a wedge in dark hatched patches). Held here, as
// pixels read from the globe's own frame before the bloom, at five zooms, at one and two device pixels per CSS pixel,
// from over the wedges and from the side (as in a spin), on Chrome's software renderer:
//   FILLS   no pixel of a wedge is missing, darker or lighter than the wedges over it add up to, whatever else is drawn there;
//   LAYERS  nothing on the globe (aurora, MUF, flare, polar cap, coverage, zones, lines) fights the ground for a pixel: the
//           frame is the one a depth buffer fine enough for the view draws;
//   STEADY  the same at every step of a slow turn.
// The app ends a wedge at 5,000 km; here that limit is lifted, since the longest are the hardest to draw.
// CONTROLS: wedges that hide each other (depth written, each a hair above the last), and the camera's near plane at the
// library's 0.05, are each planted and must be caught. GLOBEFILLS_SHOTS=<dir>: a picture of each view.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep, UI } from './realapp.mjs'
import { FLOOR } from './sizes.mjs'

const PROP = JSON.parse(await readFile(join(UI, 'src/remote-web/__fixtures__/navigation-connect.json'), 'utf8')).prop
const wedge = (band, mode, bearingDeg, maxKm) => ({ band, mode, octant: 'S', bearingDeg, maxKm, probability: 0.7, stations: 40, confidence: 'Likely', confidenceScore: 0.7, reciprocalPairs: 3, anomalyZ: 5, onsetSecs: 600, isNew: false, note: '' })
PROP.openings = [wedge('20m', 'Unknown', 170, 14000), wedge('6m', 'Sporadic-E', 190, 12000), wedge('10m', 'F2', 215, 12000)]
PROP.spots = []
const STUB = `
Object.assign(settingsFixture, { mygrid: 'EN52', mycall: 'N0CALL' })
Object.assign(snapshot, { mygrid: 'EN52', mycall: 'N0CALL' })
const now = () => Math.floor(Date.now() / 1000)
export async function getPropagation(): Promise<any> { const p: any = ${JSON.stringify(PROP)}; return { ...p, spaceWx: { ...p.spaceWx, xrayLong: 3e-5, xrayClass: 'M3', flare: true, xrayAt: now() } } }
export async function getKc2gMuf(): Promise<any> {
  return [[51, -89], [21, -77], [4, -89], [-12, -101], [21, -157], [-33, -70], [10, -84], [0, -110], [-20, -80]].map(([lat, lon]) => ({ lat, lon, mufMhz: 24, fof2Mhz: 8, ageSecs: 300, confidence: 90 }))
}
export async function getAurora(): Promise<any> {
  const points: any[] = []
  for (let lon = -180; lon < 180; lon += 3) for (const s of [1, -1]) for (let l = 60; l <= 72; l += 2) points.push({ lat: s * l, lon, prob: 20 + 4 * (l - 60) })
  return { points, observedAt: now() - 600, forecastAt: now() + 1200, fetchedAt: now(), edge: { north: Array(24).fill(59), south: Array(24).fill(-59) } }
}
export async function getPca(): Promise<any> {
  const points: any[] = []
  for (let lon = -180; lon < 180; lon += 5) for (const s of [1, -1]) for (let l = 62; l < 90; l += 3) points.push({ lat: s * l, lon, db30: 4 })
  return { j10: 200, a30Day: 5, a30Night: 1, cutoffDeg: 62, points, protonsAt: now(), sScale: 2, protonEvent: true, protonEventUntil: now() + 1800, protonWhy: 'held', edge: null }
}
export async function getSatellites(): Promise<any> { return null }
export async function getOpeningsLog(): Promise<any> { return [] }
export async function getDeclination(): Promise<any> { return null }
export async function getMoonStatus(): Promise<any> { return null }
export async function readRotatorState(): Promise<any> { return null }
${['getLogStats', 'getBestTimes', 'getPathRegions', 'getArrivalOutlook', 'getSolarIndices', 'getKpForecast', 'getSolarRegions', 'getXray']
    .map((n) => `export async function ${n}(): Promise<any> { throw new Error('this station has none') }`).join('\n')}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
const LAYERS = JSON.stringify(Object.fromEntries(['spots', 'arcs', 'rxarcs', 'states', 'lights', 'flare', 'aurora', 'muf', 'pca', 'heat', 'openings', 'sats', 'pass', 'rings', 'cqzones', 'coverage', 'decodes', 'dxped', 'greyline', 'sunMoon'].map((k) => [k, true])))
const GPU = `(() => { for (const G of [WebGLRenderingContext, WebGL2RenderingContext]) { const get = G.prototype.getParameter; G.prototype.getParameter = function (p) { return p === 37446 ? 'ANGLE (probe)' : get.call(this, p) } } })()`
// three.js announces each scene and renderer to this object (its own devtools hook): the globe's scene, camera and the
// frame it draws before the bloom are read from there, with nothing added to the app.
const HOOK = `(() => {
  const d = window.__THREE_DEVTOOLS__ = new EventTarget()
  d.addEventListener('observe', ({ detail: r }) => {
    if (!r.render) return
    const was = r.render
    r.render = function (scene, camera) {
      if (camera.isPerspectiveCamera && !window.__own) window.__globe = { r, scene, camera, target: r.getRenderTarget() }
      return was.call(this, scene, camera)
    }
  })
  const half = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e ? s * 2 ** (e - 15) * (1 + f / 1024) : s * 2 ** -14 * (f / 1024) }
  const table = Float32Array.from({ length: 65536 }, (_, i) => half(i))
  const wedges = () => { const out = []; __globe.scene.traverse((o) => { if (o.__globeObjType === 'polygon') out.push(o) }); return out }
  const cams = {
    // Over (lat, lng) at 'alt' globe radii, as three-globe places a point of view.
    place(lat, lng, alt) {
      const c = __globe.camera, r = 100 * (1 + alt), phi = (90 - lat) * Math.PI / 180, th = (90 - lng) * Math.PI / 180
      c.position.set(r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th)); c.lookAt(0, 0, 0); c.updateMatrixWorld()
    },
  }
  const frame = () => {
    const { r, scene, camera, target } = __globe, t = (window.__t ??= target.clone())
    if (t.width !== target.width || t.height !== target.height) t.setSize(target.width, target.height)
    window.__own = true
    const old = r.getRenderTarget(); r.setRenderTarget(t); r.clear(); r.render(scene, camera)
    const px = new Uint16Array(t.width * t.height * 4); r.readRenderTargetPixels(t, 0, 0, t.width, t.height, px); r.setRenderTarget(old)
    window.__own = false
    return { px, w: t.width, h: t.height }
  }
  // Set 'props' on things for the length of 'run', then put them back.
  const during = (sets, run) => { const was = sets.map(([o, p]) => [o, Object.fromEntries(Object.keys(p).map((k) => [k, o[k]]))]); for (const [o, p] of sets) Object.assign(o, p); try { return run() } finally { for (const [o, p] of was) Object.assign(o, p) } }
  // A wedge's mesh draws one material per geometry group, its cap last: with side walls, the walls first.
  const mats = (o) => o.children[0].geometry.groups.map((q) => o.children[0].material[q.materialIndex])
  const caps = () => [...new Set(wedges().map((o) => mats(o).at(-1)))]
  const nearAt = (near, run) => { const c = __globe.camera, was = c.near; c.near = near; c.updateProjectionMatrix(); try { return run() } finally { c.near = was; c.updateProjectionMatrix() } }
  const differ = (a, b, only) => { let n = 0, of = 0; const m = new Uint8Array(a.w * a.h)
    for (let i = 0, p = 0; p < m.length; p++, i += 4) { if (only && !only[p]) continue; of++
      if (Math.max(...[0, 1, 2].map((k) => Math.abs(Math.min(4, table[a.px[i + k]]) - Math.min(4, table[b.px[i + k]])))) > 0.02) { m[p] = 1; n++ } } return { n, of, m } }
  window.__fills = {
    ...cams, wedges, caps, during, frame, nearAt, differ,
    judge() {
      const g = wedges(), c = __globe.camera, alt = c.position.length() - 100, fine = Math.max(0.05, alt * 0.5)
      const now = frame()
      const flat = caps().map((m) => [m, { depthTest: false, depthWrite: false, side: 0 }])
      const sides = g.flatMap((o) => { return mats(o).slice(0, -1).map((m) => [m, { visible: false }]) })
      const lines = []; __globe.scene.traverse((o) => { if (o.isLine && o.material?.transparent) lines.push([o.material, { depthWrite: false }]) })
      const right = nearAt(fine, () => during([...flat, ...sides, ...lines], frame))
      const without = nearAt(fine, () => during([...lines, ...g.map((o) => [o, { visible: false }])], frame))
      const covered = differ(right, without)
      const fills = differ(now, right, covered.m)
      const bare = during(g.map((o) => [o, { visible: false }]), frame)
      const bareFine = nearAt(fine, () => during(g.map((o) => [o, { visible: false }]), frame))
      const layers = differ(bare, bareFine)
      return { alt: +(alt / 100).toFixed(2), near: +c.near.toFixed(3), wedges: g.length, covered: covered.n, bad: fills.n, layersBad: layers.n }
    },
  }
})()`

const SHOTS = process.env.GLOBEFILLS_SHOTS
let code = 0
const red = (why) => { code = 1; console.error(`globefills: RED — ${why}`) }
const say = (s) => console.log(`globefills: ${s}`)
const LONG = {
  name: 'long-wedges', enforce: 'pre',
  transform(code, id) {
    if (!id.split('?')[0].endsWith('/src/features/openingWedges.ts')) return null
    const long = code.replace('WEDGE_MAX_KM = 5000', 'WEDGE_MAX_KM = 20000')
    if (long === code) throw new Error('globefills: openingWedges.ts no longer has the limit this probe lifts')
    return long
  },
}
const app = await startApp('globefills', { stub: STUB, switches: ['--enable-unsafe-swiftshader'], plugins: [LONG] })
const shot = async (p, name) => SHOTS && writeFile(join(SHOTS, `${name}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
const VIEWS = [[0.25, 5, -95], [0.8, 0, -98], [1.5, 0, -98], [2.5, -5, -95], [6, 0, -98], [2.2, 0, -40]]
async function open(scale) {
  const p = await app.openPage('connect', { ...FLOOR, scale }, { ...SEEN, 'nexus.connect.intents': JSON.stringify({ dx: { map: '3d' } }), 'nexus.connect.globe3d.layers': LAYERS })
  await p.call('Page.enable', {})
  for (const source of [GPU, HOOK]) await p.call('Page.addScriptToEvaluateOnNewDocument', { source })
  await p.call('Page.reload', {})
  for (const t0 = Date.now(); ; await sleep(500)) {
    if (await p.evaluate(`!!window.__globe && __fills.wedges().length === ${PROP.openings.length} && !!__globe.scene.getObjectByName('coast') && !!__globe.scene.getObjectByName('cloud:aurora')`).catch(() => false)) break
    if (Date.now() - t0 > 120_000) { await shot(p, 'never'); throw new Error('the 3-D globe and its wedges never came: ' + await p.evaluate(`JSON.stringify([!!window.__globe, window.__globe && __globe.scene.children.map((c) => c.name || c.type)])`)) }
  }
  await sleep(3000)
  return p
}
// The globe's own tick (the openings' 1 s breath) runs its controls once, so the app has seen the new view.
const go = async (p, [alt, lat, lng]) => { await p.evaluate(`__fills.place(${lat}, ${lng}, ${alt}); 1`); await sleep(2300) }
/** The view as judged, and red on more than a few pixels. A pixel at the edge of a line or a dot may round either way. */
function judge(tag, m, scale) {
  say(`${tag}: ${m.bad} of ${m.covered} wedge pixels wrong, ${m.layersBad} pixels of the other layers fight the ground (near plane ${m.near})`)
  if (m.covered < 1500 * scale) return red(`${tag}: the wedges are hardly in view (${m.covered} px)`), false
  const fills = m.bad > 20 * scale * scale, layers = m.layersBad > 30 * scale * scale
  if (fills) red(`${tag}: ${m.bad} pixels of the wedges are missing, darker or lighter than their fills`)
  if (layers) red(`${tag}: ${m.layersBad} pixels of the layers are lost to the ground`)
  return !fills && !layers
}
/** Run `f` expecting reds: they are taken back, and none is a red of its own. */
async function control(what, f) {
  const was = code
  const ok = await f()
  code = was
  if (ok) red(`CONTROL FAILED: ${what} was not caught`)
  else say(`CONTROL: ${what} was caught`)
}
try {
  for (const scale of [1, 2]) {
    const p = await open(scale)
    for (const v of VIEWS) {
      await go(p, v)
      const tag = `${v[0]} radii up over ${v[1]}, ${v[2]}, at ${scale}x`
      judge(tag, await p.evaluate('__fills.judge()'), scale)
      await shot(p, `globe-${scale}x-${v[0]}-${v[2]}`)
    }
    if (scale === 1) {
      // STEADY: a slow turn, each step judged against its own right picture, so nothing boils as the globe spins.
      await go(p, VIEWS[2])
      const turn = await p.evaluate(`(() => { const out = []; for (let i = 0; i < 12; i++) { __fills.place(${VIEWS[2][1]}, ${VIEWS[2][2]} + i * 0.7, ${VIEWS[2][0]}); out.push(__fills.judge()) } return out })()`)
      judge('worst step of a turn', turn.reduce((a, b) => (b.bad + b.layersBad > a.bad + a.layersBad ? b : a)), 1)
      await go(p, VIEWS[2])
      await control('wedges that write depth, a hair apart', async () => judge('planted', await p.evaluate(`(() => {
        const w = __fills.wedges(); w.forEach((o, i) => { o.children[0].scale.setScalar(1.006 + i * 0.0004); o.children[0].updateMatrixWorld() })
        try { return __fills.during(__fills.caps().map((m) => [m, { depthWrite: true }]), __fills.judge) } finally { for (const o of w) { o.children[0].scale.setScalar(1.006); o.children[0].updateMatrixWorld() } }
      })()`), 1))
      await go(p, VIEWS[4])
      await control("the camera's near plane at 0.05 from far out", async () => judge('planted', await p.evaluate('__fills.nearAt(0.05, __fills.judge)'), 1))
    }
    await p.close()
  }
  if (!code) say('GREEN: every wedge pixel is what its fills add up to, and no layer fights the ground')
} catch (e) { console.error(`globefills: could not be judged: ${e.stack ?? e}`); code = 2 }
await app.stop()
process.exit(code)
