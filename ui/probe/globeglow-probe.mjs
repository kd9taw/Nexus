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
//            any where the graphics card needs half a second for each. What the card needs is played, so a slow test machine judges the same.
// The aurora is its glow on the ground and the curtains standing on it; the stations heard, the spots, MUF and the rest are pools of light,
// and a flare and the polar cap one soft veil each.
// CONTROL: curtains given a color brighter than their cap must be caught. GLOBEGLOW_SHOTS=<dir>: a picture of each view.
// GLOBEGLOW_ONLY=<0..7>: one case of the eight (seven skies, then the frames), for a short run by hand.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { startApp, sleep, UI } from './realapp.mjs'
import { FLOOR } from './sizes.mjs'

const THRESHOLD = Number(/GLOBE_BLOOM_THRESHOLD = ([\d.]+)/.exec(await readFile(join(UI, 'src/features/globeBasemap.ts'), 'utf8'))[1])
const CAP = 0.45
/** The aurora with its curtains, where they stand over each other: more than the ground's layers, and still well under the bloom's threshold. */
const CURTAIN_CAP = 0.6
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
export async function readRotatorState(): Promise<any> { return null }
${['getLogStats', 'getBestTimes', 'getPathRegions', 'getSolarIndices', 'getKpForecast', 'getSolarRegions', 'getXray']
    .map((n) => `export async function ${n}(): Promise<any> { throw new Error('this station has none') }`).join('\n')}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
const OFF = ['onlyStation', 'sats', 'pass', 'cqzones', 'grid']
const LAYERS = JSON.stringify(Object.fromEntries(['spots', 'decodes', 'arcs', 'rxarcs', 'paths', 'onlyStation', 'dxped', 'heat', 'openings', 'flare', 'aurora', 'muf', 'pca', 'greyline', 'sunMoon', 'sats', 'pass', 'rings', 'cqzones', 'coverage', 'states', 'grid', 'lights'].map((k) => [k, !OFF.includes(k)])))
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
      if (camera.isPerspectiveCamera && !window.__own) { window.__drawnFrom = performance.now(); window.__frames++; window.__globe = { r, scene, camera, target: r.getRenderTarget() } }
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
      const alone = (re) => without(/^field:|^light:|^auroraEdge$/, () => { const os = []; __globe.scene.traverse((o) => { if (re.test(o.name) && o.__on) os.push(o) }); for (const o of os) o.visible = true; try { return frame() } finally { for (const o of os) o.visible = false } })
      __globe.scene.traverse((o) => { o.__on = o.visible })
      const heat = alone(HEAT), aurora = alone(AURORA), glow = alone(GLOW)
      const most = (f) => { let m = 0; for (let p = 0; p < f.lum.length; p++) m = Math.max(m, f.lum[p] - bare.lum[p]); return m }
      let sum = 0
      for (let p = 0; p < heat.lum.length; p++) sum += Math.min(1, heat.lum[p]) - Math.min(1, bare.lum[p])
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
      return { hot, brightest: r3(brightest), heat: r3(most(heat)), sum: Math.round(sum * (${HIGH} / bare.h) ** 2), aurora: r3(most(aurora)), glow: r3(most(glow)), busy: r3(on(heat, ${JSON.stringify(beside(BUSY))})), lone: r3(on(heat, ${JSON.stringify(beside(LONE))})), step: r3(step), covers, lines: n > 50 ? r3(is / was) : null, veil: lies ? { lies, tint: r3(tint.map((v) => v / lies)), lines: crossed > 50 ? r3(keeps / stood) : null } : null, shine: r3(shine / (covers || 1)) }
    },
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
async function open(sky, { scale = 1, theme = 'dark', reduced = false, card = null } = {}) {
  const size = process.env.GLOBEGLOW_BIG ? { w: 2560, h: 1000 } : FLOOR
  const p = await app.openPage('connect', { ...size, scale }, { ...SEEN, 'tempo-theme': theme, 'probe.sky': sky, 'nexus.connect.intents': JSON.stringify({ dx: { map: '3d' } }), 'nexus.connect.globe3d.layers': LAYERS })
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
  if (crowd && m.sum > WAS[scale][alt] / 2) red(`DIM ${tag}: the band heat puts ${m.sum} of light on the screen (it was ${WAS[scale][alt]}, half of that at most)`)
  if (m.lone[2] < 0.02) red(`SEEN ${tag}: a lone 40 m spot's warmth is gone (${m.lone})`)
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
const ONLY = process.env.GLOBEGLOW_ONLY
const runs = (k) => ONLY == null || ONLY === String(k)
/** Frames drawn over `secs` once everything that moves on a change has settled. */
const frames = async (p, secs) => { await sleep(4000); const a = await p.evaluate('__frames'); await sleep(secs * 1000); return (await p.evaluate('__frames')) - a }
try {
  for (const [k, [sky, scale, theme]] of [['watch', 1, 'dark'], ['watch', 2, 'light'], ['storm', 1, 'light'], ['storm', 2, 'dark'], ['quiet', 1, 'dark'], ['flare', 1, 'dark'], ['proton', 1, 'light']].entries()) {
    if (!runs(k)) continue
    const p = await open(sky, { scale, theme })
    for (const alt of VIEWS) {
      const at = await p.evaluate(`(() => { __glow.place(${alt}, ${JSON.stringify(SKIES[sky].from)}); const b = __globe.r.domElement.getBoundingClientRect(); return [b.left + 60, b.top + b.height * .8] })()`)
      // A still globe draws nothing: a press on the empty sky beside it wakes it, so the screen has this view too.
      const wake = async () => { for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 }); await sleep(2300) }
      const stands = async () => p.evaluate(`__glow.read(${JSON.stringify((await p.call('Page.captureScreenshot', { format: 'png' })).data)})`)
      await wake()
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
    const n = await frames(p, 10)
    say(`the aurora alone${reduced ? ', reduced motion' : ''}, a card that needs ${card} ms a frame: ${n} frames in 10 s`)
    if (reduced ? n > 0 : n > RATE * 10 + 2) red(`FRAMES: ${n} frames in 10 s${reduced ? ' with reduced motion' : ''} (at most ${RATE} a second)`)
    if (card === 500 && n > 3) red(`FRAMES: ${n} frames in 10 s, and the card needs half a second for each`)
    if (!reduced && card === 1 && n < 5) red(`FRAMES: the aurora does not move (${n} frames in 10 s)`)
    await p.close()
  }
  if (runs(7)) {
    const p = await open('watch', { card: 1 })
    say(`with an open band breathing too: ${await frames(p, 10)} frames in 10 s`)
    await p.close()
  }
  if (!code) say(ONLY == null ? 'GREEN: no layer turns white, both are seen, and a still globe stays still' : `case ${ONLY} alone is green`)
} catch (e) { console.error(`globeglow: could not be judged: ${e.stack ?? e}`); code = 2 }
await app.stop()
process.exit(code)
