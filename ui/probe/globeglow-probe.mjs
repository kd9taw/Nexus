// THE LIGHT OF THE 3-D GLOBE'S LAYERS, in the real app in real Chrome: `scripts/browser-probe --desktop globeglow`.
//
// An operator sent a picture of Conditions' 3-D globe with a pure white patch over the whole U.S. and another at the pole. This
// is that station: 18 of the 23 layers on, NOAA's own aurora grid of that evening (ovation-grid.json), an evening's 1,500 decodes, 400 spots
// (150 of them on the country's one point), 700 worked grids. Held here, as pixels read from the globe's own frame BEFORE the bloom, at three
// zooms, at one and two device pixels per CSS pixel, on a quiet day, under a G1 watch, in a strong storm, in a flare and in a proton event:
//   HOT      no pixel is over the bloom's threshold that is not over it without the layers (what is over it, the bloom spreads);
//   CAP      neither the aurora's glow on the ground nor the band heat adds more light to a pixel than CAP, however much lies there,
//            and the aurora with its curtains no more than CURTAIN_CAP, nor in the mean where it lies more than its sky's `shine`
//            (the curtains stop at a cap of their own, so far too strong ones show in the mean, not in the brightest pixel);
//   DIM      a busy band's heat puts at most half the light on the screen that it did as dots, at each zoom (WAS);
//   SEEN     both are there to see: a lone spot, a busy place clearly more than it, in the band's color, and the aurora's band;
//   SOFT     the aurora's glow on the ground is a band, not dots: from one pixel to the next its light hardly changes;
//   LINES    the coast, borders and states keep at least half their contrast under both, there and on the finished screen;
//   VEIL     a flare's blackout and the polar cap are there to see, orange and violet, and the coast, borders and states keep at least
//            half their contrast under them;
//   FRAMES   still, the globe draws at most RATE frames a second for the light's slow motion, none with reduced motion, and hardly
//            any where the graphics card needs half a second for each; and the curtains do move in them, and stand still without. What the card needs is played, so a slow test machine judges the same.
// The aurora is its glow on the ground and the curtains standing on it; the stations heard, the spots, MUF and the rest are pools of light,
// and a flare and the polar cap one soft veil each.
// Then the marks drawn over that light (MARKS), at one and two device pixels per CSS pixel:
//   the path to the station followed is as wide as it says and solid, its long way round dashed; a rare square in sight has its ring, a
//   common one and one behind the globe none; the beam runs along the rotator's bearing, and without a heading there is not a pixel of it and
//   the layer's row says why; a square of old stations has about half the light of the same square heard just now; none of the marks is over
//   the bloom's threshold, nor takes contrast from the coast beside it; and none asks for a frame of its own, still or hidden.
// And the signal lines (SIGNAL): to a station that hears me and to one I hear there is one fine line each, whole from end to end (never a
//   dash), in the key's green and pale blue, under the bloom's threshold; the light along it runs out from me on the first and toward me on
//   the second; left alone it moves at most RATE times a second, not at all with reduced motion, and not on a card that draws once a second.
// CONTROL: curtains given a color brighter than their cap must be caught. GLOBEGLOW_SHOTS=<dir>: a picture of each view.
// GLOBEGLOW_ONLY=<0..9>: one case of the ten (seven skies, the frames, the marks at 1x and 2x), for a short run by hand.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { startApp, sleep, UI } from './realapp.mjs'
import { FLOOR } from './sizes.mjs'

const THRESHOLD = Number(/GLOBE_BLOOM_THRESHOLD = ([\d.]+)/.exec(await readFile(join(UI, 'src/features/globeBasemap.ts'), 'utf8'))[1])
/** Under this many radii up the globe takes its finer lines, and has none until they are read. */
const FINE_BELOW = Number(/GLOBE_TEN_BELOW = ([\d.]+)/.exec(await readFile(join(UI, 'src/features/globeBasemap.ts'), 'utf8'))[1])
const CAP = 0.45
/** The aurora with its curtains, where they stand over each other: more than the ground's layers, and still well under the bloom's threshold. */
const CURTAIN_CAP = 0.6
/** The signal lines' swell: its half length as a share of the line (features/globeLines). */
const REACH = Number(/LINE_LOOK = \{[^}]*reach: ([\d.]+)/.exec(await readFile(join(UI, 'src/features/globeLines.ts'), 'utf8'))[1])
/** The most frames a second the light's own motion may ask for. */
const RATE = Number(/AMBIENT_RATES = \[(\d+)/.exec(await readFile(join(UI, 'src/features/globeLight.ts'), 'utf8'))[1])
/** The light the heat of these 400 spots put on the screen while it was dots added up, by device pixels per CSS pixel (the lines over it are one
 * device pixel wide) and by zoom (radii up): the sum of what each pixel gained, white at most, on a frame HIGH CSS pixels high. Measured
 * 2026-12-31 on the globe as it drew dots, in this same busy sky at MOMENT. */
const WAS = { 1: { 0.8: 2834, 1.95: 2481, 3.2: 2115 }, 2: { 0.8: 2915, 1.95: 2615, 3.2: 2256 } }
const HIGH = 391
/** When every sky without a `clock` of its own is: a layer lies over the ground, and by day the ground is darker than the city lights by night, so
 * the same heat adds more light then. Of the hours tried in December and June, it adds the most at 14 and 15 UTC in December. */
const MOMENT = Date.UTC(2026, 11, 31, 15)
const PROP = JSON.parse(await readFile(join(UI, 'src/remote-web/__fixtures__/navigation-connect.json'), 'utf8')).prop
const OVATION = [...inflateSync(Buffer.from(JSON.parse(await readFile(join(UI, 'probe/ovation-grid.json'), 'utf8')).grid, 'base64'))]
  .map((prob, k) => ({ lat: Math.floor(k / 180) * 2 - 90, lon: ((k % 180) * 2 + 180) % 360 - 180, prob }))

let seed = 7
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const some = (n, f) => Array.from({ length: n }, f)
const spot = (lat, lon, band, ageSecs) => ({ call: 'N0' + Math.floor(rnd() * 1e6), lat, lon, band, heardMe: false, ageSecs, time: 0, approx: false, freqMhz: null, mode: 'CW' })
const inBox = (n, la0, la1, lo0, lo1, bands) => some(n, () => spot(Math.floor(la0 + rnd() * (la1 - la0)) + 0.5, Math.floor((lo0 + rnd() * (lo1 - lo0)) / 2) * 2 + 1, bands[Math.floor(rnd() * bands.length)], rnd() < 0.7 ? rnd() * 500 : 900))
const square = (la, lo) => String.fromCharCode(65 + Math.floor((lo + 180) / 20), 65 + Math.floor((la + 90) / 10)) + Math.floor(((lo + 180) % 20) / 2) + Math.floor((la + 90) % 10)
// The busy place (the U.S.'s one point) and the lone spot, both 40 m, for SEEN.
const BUSY = [37.6, -91.87], LONE = [61, -100]
// Both are read 3 degrees west of the spot, on open ground, not under a dot.
const beside = ([lat, lon]) => [lat, lon - 3 / Math.cos(lat * Math.PI / 180)]
const lone = () => spot(...LONE, '40m', 60)
const SPOTS = [...some(150, () => spot(...BUSY, '40m', rnd() * 500)), ...inBox(120, 31, 43, -90, -74, ['40m', '40m', '40m', '20m']), ...inBox(50, 32, 48, -124, -108, ['20m', '20m', '20m', '40m']),
  ...inBox(60, 43, 56, -2, 18, ['40m', '80m']), ...inBox(19, 8, 24, -90, -60, ['20m', '40m']), lone()]
const DECODES = some(1500, (_, i) => ({ call: `K${i}`, grid: square(30 + rnd() * 16, -98 + rnd() * 24), snr: -10, lastHeardUnix: 0 }))
const GRIDS = [...new Set([...some(700, () => square(29 + rnd() * 20, -124 + rnd() * 54)), ...some(250, () => square(37 + rnd() * 20, -9 + rnd() * 32)), ...some(150, () => square(-34 + rnd() * 55, -100 + rnd() * 55))])]
const wedge = { band: '20m', mode: 'Unknown', octant: 'SW', bearingDeg: 230, maxKm: 3000, probability: 0.7, stations: 40, confidence: 'Likely', confidenceScore: 0.7, reciprocalPairs: 3, anomalyZ: 5, onsetSecs: 600, isNew: false, note: '' }

// The marks: the station followed, far out over the Atlantic (JO62); three stations in one ordinary square, whose age is changed as we look; and
// rare squares, one of water and one of a sliver of land in sight, one on the far side of the Earth.
const HOME = [42.5, -89], FOLLOWED = [52.5, 13], ORDINARY = ['DN70', 40.5, -105], WATER = ['FM13', 33.5, -73], SLIVER = ['CN70', 40.5, -125], FAR = ['OF76', -33.5, 113]
// A station that reported hearing me, in Alaska: its line runs clear of the beam, the path and the rings, and it is out of sight from over Europe,
// where the sparks are counted.
const HEARS_ME = [61.5, -149.5]
const heard = (call, [grid], gridRarity = null) => ({ call, grid, gridRarity, presence: 'active', snr: -10, lastHeardUnix: 0, worked: false })
const AZ = 135
// The outlook is the station's own only at its own distance (features/pathRibbon).
const KM = (() => { const R = Math.PI / 180, [a, b] = [HOME[0] * R, FOLLOWED[0] * R]; return 6371 * Math.acos(Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos((FOLLOWED[1] - HOME[1]) * R)) })()
const geometry = (distKm, bearingDeg, segmentsNow) => ({ distKm, bearingDeg, maxGmlatDeg: 60, nowHour: 0, hours: [], segmentsNow })
const OUTLOOK = { engine: 'p533', bands: [], mufNow: 18, mufHourly: Array(24).fill(18), geometry: geometry(KM, 40, [{ from: 0.8, to: 0.9, kind: 'polar' }]),
  longPath: { engine: 'p533', bands: [], mufNow: 18, mufHourly: Array(24).fill(18), geometry: geometry(40030 - KM, 220, []) },
  routes: [{ band: '20m', verdict: 'long', confidence: 'likely', marginDb: 6, shortBcr: 0.3, longBcr: 0.8, reasons: [{ kind: 'margin', better: 'long' }] }] }

/** The skies. `xray`: the X-rays now (W/m²); `protons`: the cap's absorption (dB at 30 MHz); `from`: where the globe is looked at from;
 * `clock`: the moment it all happens at (MOMENT where it has none); `shine`: the most light
 * the aurora may have in the mean. `kp`: the Kp now; `watch`: NOAA's G watch; `aurora`: what NOAA's chances are multiplied by. */
const SKIES = {
  quiet: { kp: 2, watch: 0, aurora: 0, spots: [lone(), spot(45, -70, '20m', 60)], decodes: [], openings: [] },
  watch: { kp: 2, watch: 1, aurora: 1, shine: 0.072, spots: SPOTS, decodes: DECODES, openings: [wedge] },
  storm: { kp: 8.3, watch: 4, aurora: 2.4, shine: 0.031, spots: SPOTS, decodes: DECODES, openings: [wedge] },
  // Noon over the Great Lakes at midsummer: an ordinary M1.5 flare, the blackout over everything in view. Then an S1 proton event, from over the pole.
  flare: { kp: 2, watch: 0, aurora: 0, spots: [lone(), spot(45, -70, '20m', 60)], decodes: [], openings: [], xray: 1.5e-5, clock: Date.UTC(2026, 5, 21, 18) },
  proton: { kp: 2, watch: 0, aurora: 0, spots: [lone(), spot(45, -70, '20m', 60)], decodes: [], openings: [], protons: 1.4, from: [76, -88], clock: Date.UTC(2026, 5, 21, 6) },
  // Nothing moves but the aurora: the frames it asks for.
  shimmer: { kp: 2, watch: 1, aurora: 1, spots: [lone()], decodes: [], openings: [] },
  // One station that hears me: its line, and its spot's pool of light under the far end (which asks for the same slow frames by itself).
  signal: { kp: 2, watch: 0, aurora: 0, spots: [{ ...spot(...HEARS_ME, '20m', 60), heardMe: true, call: 'TF1HM' }], decodes: [], openings: [] },
  marks: { kp: 2, watch: 0, aurora: 0, spots: [{ ...spot(...FOLLOWED, '40m', 60), call: 'DL1RR' }, { ...spot(48.5, 1, '40m', 2400), call: 'F1OLD' }, { ...spot(...HEARS_ME, '20m', 60), heardMe: true, call: 'TF1HM' }], openings: [],
    decodes: [heard('DL1RR', ['JO62']), heard('K0AA', ORDINARY), heard('K0AB', ORDINARY), heard('K0AC', ORDINARY), heard('K4SEA', WATER, 'ultraRare'), heard('K7ISL', SLIVER, 'rare'), heard('VK6ISL', FAR, 'rare')] },
}
const STUB = `
const now = () => Math.floor(Date.now() / 1000)
const SKY: any = (${JSON.stringify(SKIES)} as any)[localStorage.getItem('probe.sky') ?? 'watch']
Object.assign(settingsFixture, { mygrid: 'EN52', mycall: 'N0CALL' })
Object.assign(snapshot, { mygrid: 'EN52', mycall: 'N0CALL', stations: SKY.decodes })
export async function askLog(q: any): Promise<any> { return q?.kind === 'workedGrids' ? (SKY.decodes.length ? ${JSON.stringify(GRIDS)} : []) : (await import('/src/features/logAnswers.ts')).answerFrom([], q, 1) }
export async function getPropagation(): Promise<any> {
  const p: any = ${JSON.stringify(PROP)}
  return { ...p, openings: SKY.openings, spots: SKY.spots.map((s: any) => ({ ...s, time: now() - s.ageSecs })), spaceWx: { ...p.spaceWx, kp: SKY.kp, kpAt: now() - 60, xrayLong: SKY.xray ?? 3e-7, xrayClass: SKY.xray ? 'M1.5' : 'B3', flare: !!SKY.xray, xrayAt: now() } }
}
export async function getKc2gMuf(): Promise<any> {
  return [[51, -89], [21, -77], [4, -89], [-12, -101], [21, -157], [-33, -70], [10, -84], [38, -28], [65, -147], [64, -51], [40, -105], [37, -76], [42, -71]].map(([lat, lon]) => ({ lat, lon, mufMhz: 12, fof2Mhz: 5, ageSecs: 300, confidence: 90 }))
}
export async function getAurora(): Promise<any> {
  const points = (${JSON.stringify(OVATION)} as any[]).map((p) => ({ ...p, prob: Math.min(90, p.prob * SKY.aurora) })).filter((p) => p.prob >= 8 && Math.abs(p.lat) > 30)
  return { points, observedAt: now() - 600, forecastAt: now() + 1200, fetchedAt: now(), edge: { north: Array(24).fill(59), south: Array(24).fill(-59) } }
}
export async function getArrivalOutlook(): Promise<any> { return { watch: SKY.watch ? { serial: 1, code: 'WATA20', maxG: SKY.watch, days: [], comment: null, window: [now() - 3600, now() + 86400], issued: now() - 7200 } : null, model: null, l1: null, rationale: null } }
export async function getPca(): Promise<any> {
  if (!SKY.protons) return null
  const points = [1, -1].flatMap((s) => Array.from({ length: 15 }, (_, i) => Array.from({ length: 90 }, (_, k) => ({ lat: s * (60 + i * 2), lon: k * 4 - 180, db30: SKY.protons }))).flat())
  const edge = [60, -60].map((lat) => Array.from({ length: 73 }, (_, i) => [i * 5 - 180, lat]))
  return { j10: 12, a30Day: SKY.protons, a30Night: 0.6, cutoffDeg: 58, points, protonsAt: now() - 60, sScale: 1, sepRecoveryH: 30, protonEvent: true, protonEventUntil: now() + 1700, protonWhy: 'held', edge }
}
export async function getSatellites(): Promise<any> { return null }
export async function getOpeningsLog(): Promise<any> { return [] }
export async function getDeclination(): Promise<any> { return null }
export async function getMoonStatus(): Promise<any> { return null }
export async function readRotatorState(): Promise<any> { const az = localStorage.getItem('probe.az'); return az == null ? null : { azDeg: Number(az), reading: 'position' } }
export async function getPathOutlook(): Promise<any> { return ${JSON.stringify(OUTLOOK)} }
export async function selectPeer(call: any): Promise<any> { (snapshot as any).activePeer = call; return { ...snapshot } }
const told = new Set<(s: any) => void>()
export function subscribeSnapshot(fn: (s: any) => void): () => void { told.add(fn); return () => told.delete(fn) }
;(window as any).__age = (presence: string) => { (snapshot as any).stations = (snapshot as any).stations.map((s: any) => ({ ...s, presence })); told.forEach((fn) => fn({ ...snapshot })) }
${['getLogStats', 'getBestTimes', 'getPathRegions', 'getSolarIndices', 'getKpForecast', 'getSolarRegions', 'getXray']
    .map((n) => `export async function ${n}(): Promise<any> { throw new Error('this station has none') }`).join('\n')}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
const OFF = ['onlyStation', 'sats', 'pass', 'cqzones', 'grid']
const layers = (...more) => JSON.stringify(Object.fromEntries(['spots', 'decodes', 'arcs', 'rxarcs', 'paths', 'onlyStation', 'dxped', 'heat', 'openings', 'flare', 'aurora', 'muf', 'pca', 'greyline', 'sunMoon', 'sats', 'pass', 'rings', 'cqzones', 'coverage', 'states', 'grid', 'lights', ...more].map((k) => [k, !OFF.includes(k)])))
const GPU = `(() => { for (const G of [WebGLRenderingContext, WebGL2RenderingContext]) { const get = G.prototype.getParameter; G.prototype.getParameter = function (p) { return p === 37446 ? 'ANGLE (probe)' : get.call(this, p) } } })()`
// The page's clock set to a moment, running on from there.
const clockAt = (ms) => `(() => { const real = Date, off = ${ms} - real.now(); window.Date = class extends real { constructor(...a) { if (a.length) super(...a); else super(real.now() + off) } static now() { return real.now() + off } } })()`
// A graphics card that needs `ms` for a frame, as its fences tell it, on a computer that needs nothing: the globe times a frame by the page's
// clock, so the time this machine takes to draw it and to come back to it is taken out of that clock. A busy test machine judges the same.
const cardOf = (ms) => `(() => {
  const G = WebGL2RenderingContext.prototype, at = new WeakMap(), fence = G.fenceSync, ask = G.getSyncParameter, real = performance.now.bind(performance)
  let lost = 0
  const now = performance.now = () => real() - lost
  G.fenceSync = function (...a) { const f = fence.apply(this, a); lost += now() - (window.__drawnFrom ?? now()); if (f) at.set(f, now()); return f }
  G.getSyncParameter = function (f, k) {
    if (k !== this.SYNC_STATUS) return ask.call(this, f, k)
    const late = now() - at.get(f) - ${ms}
    if (late < 0) return this.UNSIGNALED
    lost += late
    return this.SIGNALED
  }
})()`
// three.js announces each renderer to this object (its own devtools hook): the scene, the camera and the frame drawn before the bloom are read there.
const HOOK = `(() => {
  const d = window.__THREE_DEVTOOLS__ = new EventTarget()
  window.__frames = 0
  d.addEventListener('observe', ({ detail: r }) => {
    if (!r.render) return
    const was = r.render
    r.render = function (scene, camera) {
      // The points of the coast in the last frame the globe drew by itself: the finer lines have more, and while they are read there are none.
      if (camera.isPerspectiveCamera && !window.__own) { window.__coast = scene.getObjectByName('coast')?.geometry.attributes.position.count ?? 0; window.__drawnFrom = performance.now(); window.__frames++; window.__globe = { r, scene, camera, target: r.getRenderTarget() } }
      return was.call(this, scene, camera)
    }
  })
  const table = Float32Array.from({ length: 65536 }, (_, h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e ? s * 2 ** (e - 15) * (1 + f / 1024) : s * 2 ** -14 * (f / 1024) })
  const at = (lat, lng, r) => { const phi = (90 - lat) * Math.PI / 180, th = (90 - lng) * Math.PI / 180; return [r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th)] }
  const named = (re) => { const out = []; __globe.scene.traverse((o) => { if (re.test(o.name) && o.visible) out.push(o) }); return out }
  const frame = () => {
    const { r, scene, camera, target } = __globe, t = (window.__t ??= target.clone())
    if (t.width !== target.width || t.height !== target.height) t.setSize(target.width, target.height)
    window.__own = true
    const old = r.getRenderTarget(); r.setRenderTarget(t); r.clear(); r.render(scene, camera)
    const w = Math.floor(t.width), h = Math.floor(t.height), px = new Uint16Array(w * h * 4); r.readRenderTargetPixels(t, 0, 0, w, h, px); r.setRenderTarget(old)
    window.__own = false
    const lum = new Float32Array(w * h)
    for (let p = 0, i = 0; p < lum.length; p++, i += 4) lum[p] = .2126 * table[px[i]] + .7152 * table[px[i + 1]] + .0722 * table[px[i + 2]]
    return { px, w, h, lum }
  }
  const without = (re, run) => { const os = named(re); for (const o of os) o.visible = false; try { return run() } finally { for (const o of os) o.visible = true } }
  const LINES = /^(coast|borders|states)$/, HEAT = /:heat$/, AURORA = /:aurora$|^light:curtains$/, GLOW = /:aurora$/, VEIL = /:(flare|pca)$/
  const G = window.__glow = {
    frame, named,
    place(alt, [lat, lng] = [48, -88]) { const c = __globe.camera; c.position.set(...at(lat, lng, 100 * (1 + alt))); c.lookAt(0, 0, 0); c.updateMatrixWorld(); },
    layers(mask) { __globe.scene.traverse((o) => { if (/^field:|^light:|^auroraEdge$/.test(o.name)) o.traverse((k) => { k.layers.mask = mask }) }) },
    judge() {
      // The heat at the top of its breath, whenever this is.
      for (const o of named(HEAT)) if (o.material.uniforms) o.material.uniforms.strength.value = 1; else o.material.opacity = .9
      const all = frame(), bare = without(/^field:|^light:|^auroraEdge$/, frame), T = ${THRESHOLD}
      let hot = 0, brightest = 0
      for (let p = 0; p < all.lum.length; p++) if (all.lum[p] > T && bare.lum[p] <= T) { hot++; brightest = Math.max(brightest, all.lum[p]) }
      // One layer alone over the bare globe, so neither hides the other's light.
      const alone = (re, off = /^field:|^light:|^auroraEdge$/) => without(off, () => { const os = []; __globe.scene.traverse((o) => { if (re.test(o.name) && o.__on) os.push(o) }); for (const o of os) o.visible = true; try { return frame() } finally { for (const o of os) o.visible = false } })
      __globe.scene.traverse((o) => { o.__on = o.visible })
      const heat = alone(HEAT), aurora = alone(AURORA), glow = alone(GLOW)
      const most = (f) => { let m = 0; for (let p = 0; p < f.lum.length; p++) m = Math.max(m, f.lum[p] - bare.lum[p]); return m }
      // What the heat puts on the screen, with the signal lines over it as the operator has them: they were in this sum while the library
      // drew them as arcs, and a line hides the heat under it.
      const LINED = /^field:|^light:(?!lines$)|^auroraEdge$/, lined = alone(HEAT, LINED), ground = without(LINED, frame)
      let sum = 0
      for (let p = 0; p < lined.lum.length; p++) sum += Math.min(1, lined.lum[p]) - Math.min(1, ground.lum[p])
      // The light a layer puts on one place: the mean of 7 x 7 pixels there, as red, green and blue.
      const on = (f, [lat, lng]) => {
        const v = __globe.camera.position.clone().set(...at(lat, lng, 100)).project(__globe.camera), x0 = Math.round((v.x + 1) / 2 * f.w), y0 = Math.round((v.y + 1) / 2 * f.h), sum = [0, 0, 0]
        for (let y = y0 - 3; y <= y0 + 3; y++) for (let x = x0 - 3; x <= x0 + 3; x++) for (let c = 0; c < 3; c++) { const i = (y * f.w + x) * 4 + c; sum[c] += (table[f.px[i]] - table[bare.px[i]]) / 49 }
        return sum
      }
      // The glow's light from pixel to pixel (its edge line left out; the curtains have rays), and how much of the frame the aurora covers.
      let step = 0, covers = 0, shine = 0
      for (let y = 1; y < bare.h; y++) for (let x = 1; x < bare.w; x++) {
        const p = y * bare.w + x, d = glow.lum[p] - bare.lum[p]
        // Where the ground itself is even (no line, no globe's edge).
        if (Math.abs(bare.lum[p] - bare.lum[p - 1]) + Math.abs(bare.lum[p] - bare.lum[p - bare.w]) > .01) continue
        if (Math.abs(aurora.lum[p] - bare.lum[p]) > .01) { covers++; shine += aurora.lum[p] - bare.lum[p] }
        step = Math.max(step, Math.abs(d - (glow.lum[p - 1] - bare.lum[p - 1])), Math.abs(d - (glow.lum[p - bare.w] - bare.lum[p - bare.w])))
      }
      // The lines: what they stand out by, with both layers against without.
      const layers = (f) => without(/^light:|^auroraEdge$/, f), plain = without(LINES, () => without(/^field:|^light:|^auroraEdge$/, frame)), under = layers(frame), noLines = without(LINES, () => layers(frame))
      // As the screen shows them: nothing brighter than white, and in the screen's own steps.
      const shown = (v) => { const c = Math.max(0, Math.min(1, v)); return c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055 }
      const differ = (a, b, p) => Math.hypot(...[0, 1, 2].map((c) => shown(table[a.px[p * 4 + c]]) - shown(table[b.px[p * 4 + c]])))
      let was = 0, is = 0, n = 0
      // The veil alone over the bare globe: the light it adds where it lies (red, green and blue), and what the lines keep there.
      const veil = alone(VEIL), veiled = without(LINES, () => alone(VEIL)), tint = [0, 0, 0]
      let lies = 0, stood = 0, keeps = 0, crossed = 0
      for (let p = 0; p < bare.lum.length; p++) {
        if (veiled.lum[p] - plain.lum[p] <= .02) continue
        lies++
        for (let c = 0; c < 3; c++) tint[c] += table[veiled.px[p * 4 + c]] - table[plain.px[p * 4 + c]]
        // By light alone: a blue line on orange still differs in color where the eye no longer finds it.
        const by = (a, b) => Math.abs(shown(a.lum[p]) - shown(b.lum[p])), d = by(bare, plain)
        if (d > .1) { crossed++; stood += d; keeps += Math.min(d, by(veil, veiled)) }
      }
      G.pairs = []
      // Each line pixel with a pixel of open ground four to its side, for read().
      for (let p = 4; p < bare.lum.length - 4; p += 3) if (differ(bare, plain, p) > .15) { const q = [p - 4, p + 4].find((k) => differ(bare, plain, k) < .01); if (q != null) G.pairs.push([p, q]) }
      G.size = [bare.w, bare.h]
      for (let p = 0; p < bare.lum.length; p++) { if (Math.abs(noLines.lum[p] - plain.lum[p]) <= .02) continue; const d = differ(bare, plain, p); if (d > .15) { n++; was += d; is += Math.min(d, differ(under, noLines, p)) } }
      const r3 = (v) => Array.isArray(v) ? v.map(r3) : +v.toFixed(3)
      return { hot, brightest: r3(brightest), heat: r3(most(heat)), sum: Math.round(sum * (${HIGH} / bare.h) ** 2), aurora: r3(most(aurora)), glow: r3(most(glow)), busy: r3(on(heat, ${JSON.stringify(beside(BUSY))})), lone: on(heat, ${JSON.stringify(beside(LONE))}).map((v) => +v.toFixed(4)), step: r3(step), covers, lines: n > 50 ? r3(is / was) : null, veil: lies ? { lies, tint: r3(tint.map((v) => v / lies)), lines: crossed > 50 ? r3(keeps / stood) : null } : null, shine: r3(shine / (covers || 1)) }
    },
    // Along a line of places [lat, lng], what the lines named re draw there, with hide left out of both pictures: how much of the way they are
    // there (0 to 1), how wide (pixels; most at the widest), and in what color (the middle one).
    along(re, places, hide = /^$/) {
      const all = without(hide, frame), off = without(hide, () => without(re, frame)), cam = __globe.camera
      const xy = places.map(([lat, lng]) => { const v = cam.position.clone().set(...at(lat, lng, 100.5)).project(cam); return [(v.x + 1) / 2 * all.w, (v.y + 1) / 2 * all.h] })
      const drawn = (x, y) => { const i = (Math.floor(y) * all.w + Math.floor(x)) * 4; return Math.hypot(...[0, 1, 2].map((c) => table[all.px[i + c]] - table[off.px[i + c]])) > .03 ? i : -1 }
      let there = 0, wide = 0, most = 0; const ink = []
      for (let k = 0; k + 1 < xy.length; k++) {
        const [x, y] = xy[k], dx = xy[k + 1][0] - x, dy = xy[k + 1][1] - y, n = Math.hypot(dx, dy) || 1
        let run = 0
        for (let s = -8; s <= 8; s += .25) if (drawn(x - dy / n * s, y + dx / n * s) >= 0) run += .25
        const i = drawn(x, y)
        if (i >= 0) { there++; wide += run; most = Math.max(most, run); ink.push([0, 1, 2].map((c) => +table[all.px[i + c]].toFixed(2))) }
      }
      return { there: +(there / (xy.length - 1)).toFixed(2), wide: +(wide / (there || 1)).toFixed(2), most, ink: ink[ink.length >> 1] ?? null }
    },
    // The signal line that ends nearest far, as it is drawn with its light at the moment head (where along the way the swell stands, 0 at its
    // sending end; null: as it is): how much of it between a fifth and nine tenths of the way has light (1 = whole), how wide it is there
    // (pixels), its color (the middle one, as added light), and where along it (share of the way from me) the light is strongest.
    signal(far, head = null, reach = 0.1) {
      const m = named(/^light:lines$/)[0]
      if (!m) return null
      const g = m.geometry.attributes, per = 98, n = g.position.count / per, cam = __globe.camera, goal = at(far[0], far[1], 100), P = g.position.array
      let k = 0, best = 1e9
      for (let i = 0; i < n; i++) { const j = (i * per + per - 1) * 3, d = Math.hypot(P[j] - goal[0], P[j + 1] - goal[1], P[j + 2] - goal[2]); if (d < best) { best = d; k = i } }
      const [phase, pace, way] = [0, 1, 2].map((c) => g.life.array[k * per * 4 + c]), u = m.material.uniforms, was = u.time.value
      // The shader's own rule: the swell's head is at fract(time / pace + phase) * (1.6 + 4 reach) - 2 reach.
      if (head != null) u.time.value = pace * ((((head + 2 * reach) / (1.6 + 4 * reach) - phase) % 1 + 1) % 1)
      const all = frame(), off = without(/^light:lines$/, frame)
      u.time.value = was
      const xy = []
      for (let i = 0; i < per; i += 2) { const j = (k * per + i) * 3, v = cam.position.clone().set(P[j], P[j + 1], P[j + 2]).project(cam); xy.push([(v.x + 1) / 2 * all.w, (v.y + 1) / 2 * all.h]) }
      const added = (x, y) => { const i = (Math.floor(y) * all.w + Math.floor(x)) * 4; return [0, 1, 2].map((c) => table[all.px[i + c]] - table[off.px[i + c]]) }
      let there = 0, steps = 0, wide = 0, peak = 0, where = 0; const ink = []
      for (let s = 0.2 * 48; s <= 0.9 * 48; s += 0.25) {
        const i = Math.min(47, Math.floor(s)), f = s - i, dx = xy[i + 1][0] - xy[i][0], dy = xy[i + 1][1] - xy[i][1], len = Math.hypot(dx, dy) || 1, x = xy[i][0] + dx * f, y = xy[i][1] + dy * f
        let run = 0, most = 0, color = null
        for (let t = -6; t <= 6; t += 0.25) { const c = added(x - dy / len * t, y + dx / len * t), d = Math.hypot(...c); if (d > 0.03) run += 0.25; if (Math.abs(t) <= 1 && d > most) { most = d; color = c } }
        steps++
        if (most > 0.03) { there++; wide += run; ink.push(color) }
        if (most > peak) { peak = most; where = s / 48 }
      }
      ink.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
      return { lines: n, way, there: +(there / steps).toFixed(3), wide: +(wide / (there || 1)).toFixed(2), ink: ink.length ? ink[ink.length >> 1].map((v) => +v.toFixed(3)) : null, peak: +where.toFixed(2) }
    },
    // The pixels of the rare squares' two inks round a place on the canvas over the globe (or on all of it), drawn anew for the camera as it stands.
    ringed(place) {
      frame()
      const c = document.querySelector('.globe3d-own'), v = place && __globe.camera.position.clone().set(...at(place[0], place[1], 100)).project(__globe.camera), k = c.width / c.clientWidth
      const r = Math.round(24 * k), [x, y, w, h] = v ? [Math.round((v.x + 1) / 2 * c.width) - r, Math.round((1 - v.y) / 2 * c.height) - r, 2 * r, 2 * r] : [0, 0, c.width, c.height]
      const d = c.getContext('2d').getImageData(x, y, w, h).data, count = (R, G, B) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 90 && Math.abs(d[i] - R) + Math.abs(d[i + 1] - G) + Math.abs(d[i + 2] - B) < 40) n++; return n }
      return { sliver: count(245, 165, 36), water: count(192, 132, 252) }
    },
    // The light of the decodes' pools on one place, alone over the bare globe: the mean of 9 x 9 pixels.
    heardAt([lat, lng]) {
      const bare = without(/^field:|^light:/, frame), lit = without(/^field:|^light:(?!heard$)/, frame), v = __globe.camera.position.clone().set(...at(lat, lng, 100)).project(__globe.camera)
      const x0 = Math.round((v.x + 1) / 2 * bare.w), y0 = Math.round((v.y + 1) / 2 * bare.h)
      let sum = 0
      for (let y = y0 - 4; y <= y0 + 4; y++) for (let x = x0 - 4; x <= x0 + 4; x++) { const p = y * bare.w + x; sum += (lit.lum[p] - bare.lum[p]) / 81 }
      return +sum.toFixed(4)
    },
    // The marks against the bloom's threshold; and the coast's pixels beside them, for read().
    marks(re) {
      const all = frame(), off = without(re, frame), plain = without(re, () => without(LINES, frame)), T = ${THRESHOLD}
      let hot = 0, brightest = 0, covers = 0
      const same = (p) => Math.abs(all.lum[p] - off.lum[p]) < .002
      for (let p = 0; p < all.lum.length; p++) { if (!same(p)) { covers++; brightest = Math.max(brightest, all.lum[p]) } if (all.lum[p] > T && off.lum[p] <= T) hot++ }
      G.size = [all.w, all.h]; G.pairs = []
      for (let p = 4; p < all.lum.length - 4; p += 3) if (same(p) && Math.abs(off.lum[p] - plain.lum[p]) > .05) { const q = [p - 4, p + 4].find((k) => same(k) && Math.abs(off.lum[k] - plain.lum[k]) < .002); if (q != null) G.pairs.push([p, q]) }
      return { hot, covers, brightest: +brightest.toFixed(3), coast: G.pairs.length }
    },
    mask(re, mask) { for (const o of named(re)) o.traverse((k) => { k.layers.mask = mask }) },
    // The same lines on the finished screen, bloom and all: how far a line stands from the ground beside it (0 to 1, the middle one of them all).
    async read(png) {
      const box = __globe.r.domElement.getBoundingClientRect(), img = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob()), c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d')
      x.drawImage(img, 0, 0)
      const d = x.getImageData(0, 0, c.width, c.height).data, k = c.width / innerWidth, [w, h] = G.size
      const at = (p) => { const sx = Math.round((box.left + (p % w + .5) / w * box.width) * k), sy = Math.round((box.top + (h - 1 - Math.floor(p / w) + .5) / h * box.height) * k); return (Math.min(c.height - 1, sy) * c.width + Math.min(c.width - 1, sx)) * 4 }
      const far = G.pairs.map(([p, q]) => { const a = at(p), b = at(q); return Math.hypot(d[a] - d[b], d[a + 1] - d[b + 1], d[a + 2] - d[b + 2]) / 255 }).sort((a, b) => a - b)
      return +(far[far.length >> 1] ?? 0).toFixed(3)
    },
  }
})()`

const SHOTS = process.env.GLOBEGLOW_SHOTS
let code = 0
const red = (why) => { code = 1; console.error(`globeglow: RED — ${why}`) }
const say = (s) => console.log(`globeglow: ${s}`)
const app = await startApp('globeglow', { stub: STUB, switches: ['--enable-unsafe-swiftshader'] })
const shot = async (p, name) => SHOTS && writeFile(join(SHOTS, `${name}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
async function open(sky, { scale = 1, theme = 'dark', reduced = false, card = null, more = {} } = {}) {
  const size = process.env.GLOBEGLOW_BIG ? { w: 2560, h: 1000 } : FLOOR
  const p = await app.openPage('connect', { ...size, scale }, { ...SEEN, 'tempo-theme': theme, 'probe.sky': sky, 'nexus.connect.intents': JSON.stringify({ dx: { map: '3d' } }), 'nexus.connect.globe3d.layers': layers(), ...more })
  await p.call('Page.enable', {})
  if (reduced) await p.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  for (const source of [GPU, HOOK, clockAt(SKIES[sky].clock ?? MOMENT), ...(card ? [cardOf(card)] : [])]) await p.call('Page.addScriptToEvaluateOnNewDocument', { source })
  await p.call('Page.reload', {})
  const need = `!!window.__globe && !!__glow.named(/^coast$/).length && !!__glow.named(/:heat$/).length` + (SKIES[sky].aurora ? ` && !!__glow.named(/:aurora$/).length` : '') + (SKIES[sky].decodes.length ? ` && !!__glow.named(/^light:heard$/).length` : '')
    + (SKIES[sky].xray || SKIES[sky].protons ? ` && !!__glow.named(/:(flare|pca)$/).length` : '')
  for (const t0 = Date.now(); ; await sleep(500)) {
    if (await p.evaluate(need).catch(() => false)) break
    if (Date.now() - t0 > 120_000) { await shot(p, 'never'); throw new Error(`the globe and its layers never came (${sky})`) }
  }
  // One moment of the light's motion, the same in every run, except where the motion itself is judged.
  if (!card) await p.evaluate(`import('/src/features/globeLight.ts').then((m) => m.setLightClock(() => 40))`)
  await sleep(3000)
  return p
}
/** One view against every promise; true where all hold. */
function judge(tag, m, { aurora, shine, crowd, scale, alt, veil }) {
  say(`${tag}: ${JSON.stringify(m)}`)
  const was = code
  const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
  code = 0
  if (m.hot > 8) red(`HOT ${tag}: ${m.hot} pixels are over the bloom's threshold because of the layers (up to ${m.brightest}, 1 = full white)`)
  if (m.heat > CAP) red(`CAP ${tag}: the band heat adds ${m.heat} (cap ${CAP})`)
  if (m.glow > CAP) red(`CAP ${tag}: the aurora's glow on the ground adds ${m.glow} (cap ${CAP})`)
  if (m.aurora > CURTAIN_CAP) red(`CAP ${tag}: the aurora with its curtains adds ${m.aurora} (cap ${CURTAIN_CAP})`)
  if (shine && m.shine > shine) red(`CAP ${tag}: the aurora with its curtains has ${m.shine} of light in the mean (at most ${shine})`)
  // The dots were as large in any window, the heat is not: WAS is this window's only.
  if (crowd && !process.env.GLOBEGLOW_BIG && m.sum > WAS[scale][alt] / 2) red(`DIM ${tag}: the band heat puts ${m.sum} of light on the screen (it was ${WAS[scale][alt]}, half of that at most)`)
  // 0.0195 is what 0.02 was while this value came rounded.
  if (m.lone[2] < 0.0195) red(`SEEN ${tag}: a lone 40 m spot's warmth is gone (${m.lone})`)
  if (crowd && !(lum(m.busy) > 1.5 * lum(m.lone))) red(`SEEN ${tag}: a busy place is no warmer than one spot (${m.busy} against ${m.lone})`)
  if (crowd && !(m.busy[2] > 1.5 * m.busy[1] && m.busy[1] > 1.5 * m.busy[0])) red(`SEEN ${tag}: the busy place has lost 40 m's blue (${m.busy})`)
  if (aurora && m.covers < 500) red(`SEEN ${tag}: the aurora is not there to see (${m.covers} px)`)
  if (aurora && m.step > 0.06) red(`SOFT ${tag}: the aurora's glow on the ground jumps by ${m.step} from one pixel to the next`)
  if (m.lines != null && m.lines < 0.5) red(`LINES ${tag}: the coast and borders keep ${m.lines} of their contrast under the layers`)
  if (m.stands < 0.5 * m.bare) red(`LINES ${tag}: on the screen the coast and borders stand out by ${m.stands}, and by ${m.bare} without the layers`)
  if (veil) {
    const { lies = 0, tint: [r, g, b] = [0, 0, 0], lines = null } = m.veil ?? {}
    if (lies < 5000) red(`VEIL ${tag}: the ${veil} is not there to see (${lies} px)`)
    else if (veil === 'flare' ? !(r > 0.05 && r > 1.5 * g && g > 1.5 * b) : !(b > 0.05 && b > 1.2 * r && r > 1.5 * g)) red(`VEIL ${tag}: the ${veil} has lost its color (${[r, g, b]})`)
    if (lines != null && lines < 0.5) red(`VEIL ${tag}: the coast and borders keep ${lines} of their contrast under the ${veil}`)
  }
  const ok = code === 0
  code = was || code
  return ok
}
const VIEWS = [0.8, 1.95, 3.2]
/** Every 25 km of the great circle from HOME on this bearing, from `a` to `b` km out. */
const out = (bearing, a, b) => some(Math.round((b - a) / 25), (_, i) => {
  const R = Math.PI / 180, d = (a + i * 25) / 6371, th = bearing * R, la = HOME[0] * R
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(th))
  return [la2 / R, HOME[1] + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2)) / R]
})
const toward = ([lat, lon]) => { const R = Math.PI / 180, dl = (lon - HOME[1]) * R; return Math.atan2(Math.sin(dl) * Math.cos(lat * R), Math.cos(HOME[0] * R) * Math.sin(lat * R) - Math.sin(HOME[0] * R) * Math.cos(lat * R) * Math.cos(dl)) / R }
/** The marks drawn over the light, each against what it promises. */
async function marks(scale) {
  const tag = `${scale}x`, was = code
  code = 0
  const p = await open('marks', { scale, reduced: true, more: { 'nexus.connect.globe3d.layers': layers('beam'), 'nexus.connect.layersPanel.collapsed': '0' } })
  const go = (alt, at) => p.evaluate(`__glow.place(${alt}, ${JSON.stringify(at)}); 1`)
  const until = async (what, js) => { for (const t0 = Date.now(); Date.now() - t0 < 30_000; await sleep(250)) if (await p.evaluate(js)) return; throw new Error(`${what} never came (${await p.evaluate(`JSON.stringify([__glow.named(/./).map((o) => o.name), document.querySelectorAll('.globe3d-spot').length])`)})`) }
  const why = () => p.evaluate(`document.querySelector('.globe3d-layers')?.textContent.includes('no heading from a rotator')`)
  const beam = (places) => p.evaluate(`__glow.along(/^beam$/, ${JSON.stringify(places)}, /^beam-|^path-/)`)
  // THE BEAM: none without a heading, and the row says so; along the bearing with one.
  await go(1.95, HOME)
  await until('the reason', `!!document.querySelector('.globe3d-layers')?.textContent.includes('no heading from a rotator')`).catch(() => red(`BEAM ${tag}: with no heading the layer's row does not say so`))
  const none = await beam(out(AZ, 500, 5000)), objects = await p.evaluate('__glow.named(/^beam/).length')
  if (none.there > 0 || objects > 0) red(`BEAM ${tag}: with no heading there is a line (${JSON.stringify(none)}, ${objects} objects)`)
  await p.evaluate(`localStorage.setItem('probe.az', '${AZ}')`)
  await until('the beam', '__glow.named(/^beam$/).length > 0')
  const line = await beam(out(AZ, 500, 5000)), beside = await beam(out(AZ + 15, 500, 5000))
  const edge = await p.evaluate(`__glow.along(/^beam-edge$/, ${JSON.stringify(out(AZ, 500, 5000))}, /^beam(-sides)?$|^path-/)`)
  const sides = await Promise.all([-30, 30].map((d) => p.evaluate(`__glow.along(/^beam-sides$/, ${JSON.stringify(out(AZ + d, 1500, 5000))}, /^path-/)`)))
  say(`beam ${tag}: ${JSON.stringify({ none, line, beside, edge, sides, why: await why() })}`)
  if (line.there < 0.95 || line.wide < 2.2 * scale || Math.min(...(line.ink ?? [0])) < 0.6) red(`BEAM ${tag}: at ${AZ} degrees there is no solid near-white line of 2.5 px (${JSON.stringify(line)})`)
  // Black on the night's black shows nowhere: the edge is judged where the ground has light.
  if (edge.most < line.most + 1.2 * scale || !(Math.max(...(edge.ink ?? [1])) < 0.1)) red(`BEAM ${tag}: it has no dark edge (${JSON.stringify(edge)} under ${JSON.stringify(line)})`)
  if (beside.there > 0.05) red(`BEAM ${tag}: a line where the rotator does not point`)
  for (const s of sides) if (s.there < 0.4 || s.there > 0.85 || s.wide < 1.2 * scale) red(`BEAM ${tag}: a side is not a dashed line of 1.5 px (${JSON.stringify(s)})`)
  if (await why()) red(`BEAM ${tag}: the row still says there is no heading`)
  // THE SIGNAL LINES: one to the station that hears me, one to each I hear. Whole, fine, in their colors; the light runs the signal's way.
  const sig = (far, head) => p.evaluate(`__glow.signal(${JSON.stringify(far)}, ${head}, ${REACH})`)
  const tx = await sig(HEARS_ME, null), rx = await sig(SLIVER.slice(1), null)
  say(`signal ${tag}: ${JSON.stringify({ tx, rx })}`)
  if (!tx || !rx) red(`SIGNAL ${tag}: the signal lines are not the light's own fine lines (no line of light in the scene)`)
  else {
    for (const [name, l, way] of [['to the station that hears me', tx, 1], ['to a station I hear', rx, -1]]) {
      if (l.there < 0.98) red(`SIGNAL ${tag}: the line ${name} is not whole: it has light on ${l.there} of its way (a dash, or a gap)`)
      if (l.wide < 0.6 * scale || l.wide > 3 * scale) red(`SIGNAL ${tag}: the line ${name} is ${l.wide} px wide (a fine line: about ${scale} to ${2 * scale})`)
      if (l.way !== way) red(`SIGNAL ${tag}: the line ${name} says the signal goes the wrong way (${l.way})`)
    }
    if (tx.ink && !(tx.ink[1] > 1.5 * tx.ink[0] && tx.ink[1] > 1.5 * tx.ink[2])) red(`SIGNAL ${tag}: the line to the station that hears me is not the key's green (${tx.ink})`)
    if (rx.ink && !(rx.ink[2] > rx.ink[1] && rx.ink[1] > rx.ink[0])) red(`SIGNAL ${tag}: the line to a station I hear is not the key's pale blue (${rx.ink})`)
    // The light's way: a moment with the swell a third along its way, and a later one with it two thirds along.
    const [out1, out2, in1, in2] = [await sig(HEARS_ME, 0.35), await sig(HEARS_ME, 0.65), await sig(SLIVER.slice(1), 0.35), await sig(SLIVER.slice(1), 0.65)]
    say(`signal ${tag}, the light's way: out ${out1.peak} then ${out2.peak}, in ${in1.peak} then ${in2.peak}`)
    if (!(out2.peak > out1.peak + 0.15)) red(`SIGNAL ${tag}: on the line to the station that hears me the light does not run out from me (${out1.peak} then ${out2.peak})`)
    if (!(in2.peak < in1.peak - 0.15)) red(`SIGNAL ${tag}: on the line to a station I hear the light does not run toward me (${in1.peak} then ${in2.peak})`)
    const hot = await p.evaluate(`__glow.marks(/^light:lines$/)`)
    say(`signal ${tag}, against the bloom: ${JSON.stringify(hot)}`)
    if (hot.covers < 200) red(`SIGNAL ${tag}: there is nothing to judge (${JSON.stringify(hot)})`)
    if (hot.hot > 0) red(`HOT ${tag}: ${hot.hot} pixels of the signal lines are over the bloom's threshold (up to ${hot.brightest})`)
  }
  // THE PATH: click the station's spark, and its two ways round are drawn.
  await go(1.95, [48, -40])
  await p.evaluate(`(() => { const el = document.querySelector('.globe3d-spot'); if (!el) throw new Error('no spark'); el.click() })()`)
  await until('the path', `__glow.named(/^path-lp$/).length > 0 && __glow.named(/^path-sp-polar$/).length > 0`)
  const path = (which, places) => p.evaluate(`__glow.along(/^path-${which}$/, ${JSON.stringify(places)}, /^beam|^path-${which}-/)`)
  const short = await path('sp', out(toward(FOLLOWED), 1000, 5500))
  await go(1.95, HOME)
  const long = await path('lp', out(toward(FOLLOWED) + 180, 1000, 5500))
  say(`path ${tag}: ${JSON.stringify({ short, long })}`)
  if (short.there < 0.95 || short.wide < 1.8 * scale) red(`PATH ${tag}: the short path is not a solid line of 2 px (${JSON.stringify(short)})`)
  if (short.ink && !(short.ink[0] > 0.5 && short.ink[1] > 0.35 && short.ink[2] < 0.35)) red(`PATH ${tag}: a marginal short path is not yellow (${short.ink})`)
  if (long.there < 0.4 || long.there > 0.8 || long.wide < 1.3 * scale) red(`PATH ${tag}: the long path is not a dashed line of 1.5 px (${JSON.stringify(long)})`)
  // THE RINGS: there round a rare square in its ink, not round another, and not through the globe.
  const at = (place) => p.evaluate(`__glow.ringed(${JSON.stringify(place)})`)
  const [water, sliver, ordinary] = [await at(WATER.slice(1)), await at(SLIVER.slice(1)), await at(ORDINARY.slice(1))]
  await go(1.95, [-33, 113])
  const far = await at(null)
  say(`rings ${tag}: ${JSON.stringify({ water, sliver, ordinary, far })}`)
  if (water.water < 12 * scale || water.sliver > 0) red(`RING ${tag}: the water-only square has no violet ring (${JSON.stringify(water)})`)
  if (sliver.sliver < 12 * scale || sliver.water > 0) red(`RING ${tag}: the rare square has no amber ring (${JSON.stringify(sliver)})`)
  if (ordinary.water + ordinary.sliver > 0) red(`RING ${tag}: an ordinary square is ringed (${JSON.stringify(ordinary)})`)
  if (far.sliver < 12 * scale || far.water > 0) red(`RING ${tag}: from the other side only the square there has a ring, and none shows through the globe (${JSON.stringify(far)})`)
  // THE BLOOM AND THE COAST, with everything drawn, over the sunlit south-east.
  await go(1.95, [20, -75])
  const wake = async () => { const b = await p.evaluate(`(() => { const b = __globe.r.domElement.getBoundingClientRect(); return [b.left + 60, b.top + b.height * .8] })()`); for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: b[0], y: b[1], button: 'left', clickCount: 1 }); await sleep(2300) }
  await wake()
  const m = await p.evaluate(`__glow.marks(/^beam|^path-/)`)
  const stands = async () => p.evaluate(`__glow.read(${JSON.stringify((await p.call('Page.captureScreenshot', { format: 'png' })).data)})`)
  m.stands = await stands()
  await shot(p, `marks-${tag}`)
  await p.evaluate('__glow.mask(/^beam|^path-/, 0); 1'); await wake()
  m.bare = await stands()
  await p.evaluate('__glow.mask(/^beam|^path-/, 1); 1')
  say(`marks ${tag}: ${JSON.stringify(m)}`)
  if (m.covers < 500 || m.coast < 50) red(`MARKS ${tag}: there is nothing to judge (${JSON.stringify(m)})`)
  if (m.hot > 0) red(`HOT ${tag}: ${m.hot} pixels of the marks are over the bloom's threshold (up to ${m.brightest})`)
  if (m.stands < 0.95 * m.bare) red(`LINES ${tag}: beside the marks the coast stands out by ${m.stands}, and by ${m.bare} without them`)
  // AGE: the same square, heard just now and then stale.
  await go(1.2, ORDINARY.slice(1))
  const fresh = await p.evaluate(`__glow.heardAt(${JSON.stringify(ORDINARY.slice(1))})`)
  await p.evaluate(`__age('stale'); 1`)
  await sleep(2500)
  const old = await p.evaluate(`__glow.heardAt(${JSON.stringify(ORDINARY.slice(1))})`)
  say(`age ${tag}: ${fresh} heard just now, ${old} stale (${(old / fresh).toFixed(2)})`)
  if (!(fresh > 0.005) || old / fresh > 0.6 || old / fresh < 0.3) red(`AGE ${tag}: a square of stale stations has ${old} of light, and ${fresh} when they were fresh (about half)`)
  // Close up, where a spot is a spark: the old one's is half as strong on the screen (only those in sight are in the page).
  await go(0.4, [50.5, 7])
  await until('the sparks', `document.querySelector('[style*="--spark"]')?.style.getPropertyValue('--spark') === '1.00'`)
  await sleep(500)
  const sparks = await p.evaluate(`[...document.querySelectorAll('.globe3d-spot')].map((e) => +getComputedStyle(e).opacity).sort()`)
  say(`sparks ${tag}: one spot a minute old, one of forty minutes: ${sparks.reverse()}`)
  if (sparks.join() !== '1,0.5') red(`SPARK ${tag}: the old spot's spark is not half as strong as the new one's (${sparks})`)
  // FRAMES: with reduced motion the same heading, read every two seconds, draws nothing; and hidden, a new one does not either. The spots are
  // asked for every 30 s and wake the globe, with these marks or without, so of two spans of 10 s the stiller one counts.
  const still = Math.min(await frames(p, 10), await frames(p, 10))
  const before = await p.evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); localStorage.setItem('probe.az', '200'); __frames`)
  await sleep(6000)
  const hidden = await p.evaluate('__frames') - before
  say(`frames of the marks ${tag}: ${still} in 10 s still, ${hidden} in 6 s hidden while the rotator turned`)
  if (still > 0) red(`FRAMES ${tag}: the marks ask for ${still} frames in every 10 s, and nothing changes`)
  if (hidden > 0) red(`FRAMES ${tag}: ${hidden} frames in a hidden window`)
  await p.close()
  code = was || code
}
const ONLY = process.env.GLOBEGLOW_ONLY
const runs = (k) => ONLY == null || ONLY === String(k)
/** Frames drawn over `secs` once everything that moves on a change has settled. */
const frames = async (p, secs) => { await sleep(4000); const a = await p.evaluate('__frames'); await sleep(secs * 1000); return (await p.evaluate('__frames')) - a }
try {
  for (const [k, [sky, scale, theme]] of [['watch', 1, 'dark'], ['watch', 2, 'light'], ['storm', 1, 'light'], ['storm', 2, 'dark'], ['quiet', 1, 'dark'], ['flare', 1, 'dark'], ['proton', 1, 'light']].entries()) {
    if (!runs(k)) continue
    const p = await open(sky, { scale, theme })
    const far = await p.evaluate('__glow.named(/^coast$/)[0].geometry.attributes.position.count')
    for (const alt of VIEWS) {
      const at = await p.evaluate(`(() => { __glow.place(${alt}, ${JSON.stringify(SKIES[sky].from)}); const b = __globe.r.domElement.getBoundingClientRect(); return [b.left + 60, b.top + b.height * .8] })()`)
      // A still globe draws nothing: a press on the empty sky beside it wakes it, so the screen has this view too.
      const wake = async () => { for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 }); await sleep(2300) }
      const stands = async () => p.evaluate(`__glow.read(${JSON.stringify((await p.call('Page.captureScreenshot', { format: 'png' })).data)})`)
      // Judged with this height's own lines in the picture: they come when they are read, which takes a slow machine longer than one wake.
      for (const t0 = Date.now(); ;) {
        await wake()
        const coast = await p.evaluate('__coast')
        if (coast > 0 && (coast > far) === (alt < FINE_BELOW)) break
        if (Date.now() - t0 > 120_000) { await shot(p, 'no-lines'); throw new Error(`the coast, borders and states for ${alt} radii up never came into the picture (${sky}, ${scale}x: ${coast} points of coast, ${far} from afar)`) }
      }
      const m = await p.evaluate('__glow.judge()')
      m.stands = await stands()
      await shot(p, `${sky}-${scale}x-${alt}`)
      // The same screen with the layers off, for what the lines stood out by there.
      await p.evaluate('__glow.layers(0); 1'); await wake()
      m.bare = await stands()
      await p.evaluate('__glow.layers(1); 1')
      judge(`${sky}, ${alt} radii up, ${scale}x, ${theme}`, m, { aurora: SKIES[sky].aurora > 0, shine: SKIES[sky].shine, crowd: SKIES[sky].spots.length > 100, scale, alt, veil: SKIES[sky].xray ? 'flare' : SKIES[sky].protons ? 'polar cap' : null })
    }
    if (sky === 'watch' && scale === 1) {
      const was = code
      const caught = await p.evaluate(`(() => { const u = __glow.named(/^light:curtains$/)[0].material.uniforms, old = ['hem', 'low', 'top'].map((k) => u[k].value.clone()); for (const k of ['hem', 'low', 'top']) u[k].value.setRGB(30, 30, 30); try { return __glow.judge().hot } finally { ['hem', 'low', 'top'].forEach((k, i) => u[k].value.copy(old[i])) } })()`)
      code = was
      if (caught > 300) say(`CONTROL: curtains brighter than their cap were caught (${caught} px)`)
      else red(`CONTROL FAILED: curtains brighter than their cap were not caught (${caught} px)`)
    }
    await p.close()
  }
  if (runs(7)) for (const [reduced, card] of [[false, 1], [true, 1], [false, 500]]) {
    const p = await open('shimmer', { reduced, card })
    const clock = () => p.evaluate(`__glow.named(/^light:curtains$/)[0].material.uniforms.time.value`)
    const from = await clock(), n = await frames(p, 10), moved = (await clock()) !== from
    say(`the aurora alone${reduced ? ', reduced motion' : ''}, a card that needs ${card} ms a frame: ${n} frames in 10 s, the curtains ${moved ? 'moved' : 'stood still'}`)
    if (reduced ? n > 0 : n > RATE * 10 + 2) red(`FRAMES: ${n} frames in 10 s${reduced ? ' with reduced motion' : ''} (at most ${RATE} a second)`)
    if (card === 500 && n > 3) red(`FRAMES: ${n} frames in 10 s, and the card needs half a second for each`)
    if (!reduced && card === 1 && (n < 5 || !moved)) red(`FRAMES: the aurora does not move (${n} frames in 10 s)`)
    if (reduced && moved) red('FRAMES: the aurora moves with reduced motion')
    await p.close()
  }
  if (runs(7)) for (const [reduced, card] of [[false, 1], [true, 1], [false, 150]]) {
    const p = await open('signal', { reduced, card })
    const clock = () => p.evaluate(`__glow.named(/^light:lines$/)[0]?.material.uniforms.time.value ?? null`)
    const from = await clock(), n = await frames(p, 10), to = await clock(), moved = to !== from
    say(`a signal line and its station's pool${reduced ? ', reduced motion' : ''}, a card that needs ${card} ms a frame: ${n} frames in 10 s, its light ${moved ? 'moved' : 'stood still'}`)
    if (from == null) red('SIGNAL: there is no line of light to the station that hears me')
    if (reduced ? n > 0 : n > RATE * 10 + 2) red(`FRAMES: the signal line asks for ${n} frames in 10 s${reduced ? ' with reduced motion' : ''} (at most ${RATE} a second)`)
    if (!reduced && card === 1 && (n < 5 || !moved)) red(`FRAMES: the light along the signal line does not move (${n} frames in 10 s)`)
    if (reduced && moved) red('FRAMES: the light along the signal line moves with reduced motion')
    if (card === 150 && moved) red('FRAMES: on a card that draws once a second the light along the signal line hops instead of standing still')
    await p.close()
  }
  if (runs(7)) {
    const p = await open('watch', { card: 1 })
    say(`with an open band breathing too: ${await frames(p, 10)} frames in 10 s`)
    await p.close()
  }
  for (const [k, scale] of [[8, 1], [9, 2]]) if (runs(k)) await marks(scale)
  if (!code) say(ONLY == null ? 'GREEN: no layer turns white, both are seen, and a still globe stays still' : `case ${ONLY} alone is green`)
} catch (e) { console.error(`globeglow: could not be judged: ${e.stack ?? e}`); code = 2 }
await app.stop()
process.exit(code)
