// YOUR OWN STATION ON EVERY MAP, in the real app in real Chrome: `scripts/browser-probe --desktop owntag`.
//
// The callsign tag (features/ownStationTag) on Conditions (Flat, Globe, Beam, 3D), the Conditions board on the side stage
// beside FT, Satellites and APRS, over a station with a crowd of spots round it. Held here:
//   TAG      one tag, with the callsign, wholly inside the map, with nothing of the page standing over it, in the
//            theme's reversed inks as pixels; in both themes and at Text size Normal, Large and Larger;
//   SPOTS    no pixel of any spot, station, sun or moon on the map is changed by drawing it: the map is read just before
//            the tag goes on and again after; on the 3-D globe, whose spots are page elements, its canvas is clear over each;
//   IN SIGHT the 3-D globe shows every spot in sight from over the station, before anyone has turned it, and none of the
//            far side's, so SPOTS judges the same spots on every run;
//   CROWD    with every near side taken the tag stands further out, still drawn;
//   POINTER  a hover on a spot beside the ring answers, a click on an APRS station opens its card, and a click on a
//            3-D spot chooses it;
//   KEYS     the 3-D globe's key is on screen over the globe's foot;
//   HEAD     the map head names the station in all nine languages, with every control of the bar on screen.
// It also prints what a draw of a busy 2-D map costs. OWNTAG_SHOTS=<dir>: a picture of each map judged, the light theme's
// larger texts and ordinary board among them.
// CONTROL: a tag drawn on a spot (planted), on a 2-D map and on the 3-D globe, must be caught by SPOTS.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep, UI } from './realapp.mjs'
import { FLOOR, FLOOR_125, QHD } from './sizes.mjs'

const CALL = 'N0CALL'
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const PROP = JSON.parse(await readFile(join(UI, 'src/remote-web/__fixtures__/navigation-connect.json'), 'utf8')).prop
/** Spots over the station's own part of the world: `n` of them, spread evenly over an ellipse round EN52. */
const crowd = (n, dLat, dLon) => Array.from({ length: n }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996
  return { ...PROP.spots?.[0], call: `K${i % 10}T${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + (Math.floor(i / 26) % 26))}`, lat: 42.5 + dLat * r * Math.sin(a), lon: -89 + dLon * r * Math.cos(a),
    band: ['20m', '15m', '10m', '40m'][i % 4], mode: 'FT8', freqMhz: 14.074, heardMe: i % 9 === 0, ageSecs: 60, approx: false, gridRarity: null }
})
PROP.spots = [...crowd(260, 14, 26), ...crowd(240, 60, 150)]
const STUB = `
const CALL = (window as any).__call ?? '${CALL}'
Object.assign(settingsFixture, { mygrid: 'EN52', mycall: CALL })
Object.assign(snapshot, { mygrid: 'EN52', mycall: CALL })
export async function getPropagation(): Promise<any> { const p: any = ${JSON.stringify(PROP)}; return (window as any).__few ? { ...p, spots: p.spots.filter((_: any, i: number) => i % 5 === 4) } : p }
export async function getKc2gMuf(): Promise<any> {
  return [[51, -89], [42, -77], [34, -89], [42, -101], [21, -157], [51, 0], [36, 140]].map(([lat, lon]) => ({ lat, lon, mufMhz: 24, fof2Mhz: 8, ageSecs: 300, confidence: 90 }))
}
export async function getSatellites(): Promise<any> {
  const t0 = Math.floor(Date.now() / 1000)
  const bird = (name: string, norad: number, lat: number, lon: number) => ({ name, norad, lat, lon, altKm: 420, footprintKm: 2200, amateur: true, status: 'alive', classes: ['fm'], track: Array.from({ length: 21 }, (_, i) => [t0 + (i - 10) * 60, lat - 10 + i, lon - 20 + 2 * i]) })
  return { tleAgeDays: 1, usableCount: 2, agingCount: 0, heldBackCount: 0, tleFetchedAt: 0, tleSource: 'bundled', passes: [], excluded: [], birds: [bird('ISS (ZARYA)', 25544, 46, -97), bird('SO-50', 27607, 20, -60)] }
}
export async function getSatDetail(name: string): Promise<any> {
  return { name, norad: 25544, status: 'alive', transmitters: [], dataFetchedAt: null, pass: null, passTrack: [], elementAgeDays: 1 }
}
export async function getSatPassNeeds(names: string[]): Promise<any> {
  const now = Math.floor(Date.now() / 1000)
  return (names ?? []).map((name, i) => ({ name, norad: 25544 + i, aosUnix: now + 2400 + i * 900, losUnix: now + 3000 + i * 900, maxElDeg: 41, aosAzDeg: 205, losAzDeg: 38, status: 'alive', earn: null }))
}
const picked = new Set<(s: any) => void>()
export function subscribeSnapshot(fn: (s: any) => void): () => void { picked.add(fn); setTimeout(() => fn({ ...snapshot })); return () => picked.delete(fn) }
export async function selectPeer(peer: string | null): Promise<any> { snapshot.activePeer = peer; picked.forEach((fn) => fn({ ...snapshot })); return { ...snapshot } }
export async function getAprsStations(): Promise<any> {
  return { ttlMin: 60, fadeAfterMin: 20, stations: [
    aprsStation('N0CAR-9', 42.62, -88.95, '>', { speedKnots: 35, courseDeg: 45 }), aprsStation('N0FIX', 42.4, -88.6, '-'),
    aprsStation('N0WX', 42.3, -89.5, '_'), aprsStation('N0DIG-1', 42.9, -89.4, '#') ] }
}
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
// Each paint of a map canvas, or of the 3-D globe's tag canvas: its circles and the tag's pill (device px; the APRS map
// letters its names and its rings on plates, which are pills drawn before the tag), how long it took, and,
// with window.__proof set, its pixels just before the tag is drawn.
const RECORD = `(() => {
  const C = CanvasRenderingContext2D.prototype
  const isMap = (c) => c?.classList.contains('globe3d-own') || (c?.parentElement?.classList.contains('map-canvas-wrap') && !c.hasAttribute('aria-hidden')) && c.clientWidth > 0
  const at = (ctx, x, y) => { const p = ctx.getTransform().transformPoint(new DOMPoint(x, y)); return [p.x, p.y] }
  window.__costs = []
  const wrap = (k, f) => { const was = C[k]; C[k] = function (...a) { if (isMap(this.canvas)) f.call(this, a); return was.apply(this, a) } }
  wrap('clearRect', function () {
    const paint = { arcs: [], pills: [], texts: [], before: null }, t0 = performance.now()
    this.canvas.__paint = paint
    queueMicrotask(() => window.__costs.push([paint.since ? performance.now() - paint.since : 0, performance.now() - t0]))
  })
  wrap('arc', function ([x, y, r]) { const p = this.canvas.__paint; if (p && !(p.marks != null && p.pills.length)) p.arcs.push([...at(this, x, y), r * this.getTransform().a]) })
  wrap('roundRect', function ([x, y, w, h]) { const p = this.canvas.__paint; if (p) { const a = at(this, x, y), b = at(this, x + w, y + h); p.pills.push([a[0], a[1], b[0], b[1]]) } })
  wrap('fillText', function ([s]) { const p = this.canvas.__paint; if (p?.pills.length) p.texts.push(s) })
  wrap('measureText', function ([s]) {
    const p = this.canvas.__paint
    // The tag is the last thing drawn, and nothing else on these maps letters the station's call.
    if (!p || s !== (window.__call ?? '${CALL}')) return
    p.marks = p.arcs.length
    p.pills = []
    p.texts = []
    p.since = performance.now()
    if (window.__proof) p.before = this.getImageData(0, 0, this.canvas.width, this.canvas.height).data
  })
})()`
const GPU = `(() => { for (const G of [WebGLRenderingContext, WebGL2RenderingContext]) { const get = G.prototype.getParameter; G.prototype.getParameter = function (p) { return p === 37446 ? 'ANGLE (probe)' : get.call(this, p) } } })()`
const CANVAS = `[...document.querySelectorAll('.map-canvas-wrap > canvas:not([aria-hidden])')].find((c) => c.getBoundingClientRect().width > 0)`
const GLOBE = `document.querySelector('.globe3d-own')`

/** The tag on `cv` as judged: see TAG and SPOTS in the header. */
const TAG = (cv) => `(() => {
  const cv = ${cv}, p = cv?.__paint; if (!p) return null
  const box = cv.getBoundingClientRect(), z = box.width / cv.width
  const [x0, y0, x1, y1] = p.pills[0] ?? []
  const out = { pills: p.pills.length, text: p.texts[0] ?? null, map: [Math.round(box.width), Math.round(box.height)], pill: p.pills[0]?.map((v) => Math.round(v * z)) ?? null }
  if (!p.pills.length) return out
  out.inside = x0 >= 0 && y0 >= 0 && x1 <= cv.width && y1 <= cv.height
  const over = document.elementFromPoint(box.left + ((x0 + x1) / 2) * z, box.top + ((y0 + y1) / 2) * z)
  out.over = over === cv || over?.closest('.scene-container, .map-canvas-wrap, .globe3d-wrap')?.contains(cv) || (over && cv.parentElement.contains(over) && !over.closest('.map-layers, .globe3d-layers, .map-insights, .wx-chip-stack, .map-path, .map-keys')) ? null : (over?.className || over?.tagName)
  const ctx = cv.getContext('2d'), px = [...ctx.getImageData(Math.round(x0 + (y1 - y0) * 0.16), Math.round((y0 + y1) / 2), 1, 1).data]
  const probe = document.createElement('i'); probe.style.color = 'var(--text)'; document.body.appendChild(probe)
  out.ink = getComputedStyle(probe).color; probe.remove(); out.px = px
  const want = out.ink.match(/[\\d.]+/g).slice(0, 3).map(Number)
  out.inkRight = px[3] === 255 && want.every((v, i) => Math.abs(v - px[i]) <= 6)
  // The ring and the dot, where the spots leave any of them to be drawn.
  const ring = p.arcs.slice(p.marks)[0]
  out.reach = ring ? Math.round(Math.hypot((x0 + x1) / 2 - ring[0], (y0 + y1) / 2 - ring[1]) * z) : null
  return out
})()`
/** The markers whose pixels the tag changed: every circle drawn before it, read before and after. */
const TOUCHED = `(() => {
  const cv = ${CANVAS}, p = cv?.__paint; if (!p?.before) return null
  const now = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data
  let touched = 0, judged = 0
  for (const [x, y, r] of p.arcs.slice(0, p.marks)) {
    if (r > 40 || x < 0 || y < 0 || x >= cv.width || y >= cv.height) continue
    judged++
    let hit = false
    for (let j = Math.ceil(y - r + 1); j < y + r - 1 && !hit; j++) for (let i = Math.ceil(x - r + 1); i < x + r - 1; i++) {
      if (Math.hypot(i - x, j - y) > r - 1 || i < 0 || j < 0 || i >= cv.width || j >= cv.height) continue
      const k = (j * cv.width + i) * 4
      if (Math.abs(now[k] - p.before[k]) + Math.abs(now[k + 1] - p.before[k + 1]) + Math.abs(now[k + 2] - p.before[k + 2]) > 6) { hit = true; break }
    }
    if (hit) touched++
  }
  return { judged, touched }
})()`

/** The 3-D globe's spots on screen, and how many of them the tag's canvas is drawn on over. */
const COVERED = `(() => { const cv = ${GLOBE}; if (!cv) return null; const b = cv.getBoundingClientRect(), z = cv.width / b.width, ctx = cv.getContext('2d'); let on = 0, n = 0
  for (const e of document.querySelectorAll('.globe3d-spot')) { const r = e.getBoundingClientRect(); if (!r.width || getComputedStyle(e).display === 'none') continue; const x = r.left + r.width / 2, y = r.top + r.height / 2; if (x < b.left || y < b.top || x > b.right || y > b.bottom) continue; n++
    const d = ctx.getImageData(Math.round((x - b.left - 4) * z), Math.round((y - b.top - 4) * z), Math.max(1, Math.round(8 * z)), Math.max(1, Math.round(8 * z))).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) { on++; break } }
  return { n, on } })()`
/** The spots in sight from over EN52 at the globe's opening height (2.2 radii up): out to the globe's edge, and past it by
 *  what a spot's own height (0.01 radii) adds. */
const IN_SIGHT = PROP.spots.filter((s) => {
  const [a, b, d] = [s.lat, 42.5, s.lon + 89].map((v) => (v * Math.PI) / 180)
  return Math.acos(Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(d)) < Math.acos(1 / 3.2) + Math.acos(1 / 1.01)
}).length

const SHOTS = process.env.OWNTAG_SHOTS
const reds = []
const red = (why) => { reds.push(why); console.error(`owntag: RED — ${why}`) }
const say = (s) => console.log(`owntag: ${s}`)
const app = await startApp('owntag', { stub: STUB, switches: ['--enable-unsafe-swiftshader'] })
// Every page's clock starts here and runs on, so the sun stands where it did on the last run. At this hour it is
// closest to the tag's line on a small flat map: with the sun marked smaller than its glow, the long call went red.
const CLOCK = `(() => {
  const Real = Date, off = ${Date.UTC(2026, 11, 22, 18, 7)} - Real.now()
  window.Date = class extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + off) }
    static now() { return Real.now() + off }
  }
})()`
async function open(route, size, storage = {}, script = RECORD, call = null, few = false) {
  const p = await app.openPage(route, size, { ...SEEN, ...storage })
  await p.call('Page.enable', {})
  await p.call('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK })
  await p.call('Page.addScriptToEvaluateOnNewDocument', { source: script })
  if (few) await p.call('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__few = true' })
  if (call) await p.call('Page.addScriptToEvaluateOnNewDocument', { source: `window.__call = '${call}'` })
  await p.call('Page.reload', {})
  return p
}
const until = async (p, what, expr, ms = 60_000) => {
  let why = ''
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(250)) if (await p.evaluate(`!!(${expr})`).catch((e) => ((why = String(e)), false))) return
  await shot(p, `never-${what.replace(/\W+/g, '-')}`)
  throw new Error(`never: ${what}. ${why}`)
}
const shot = async (p, name) => SHOTS && writeFile(join(SHOTS, `${name}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
const mouse = (p, type, [x, y], down = false) => p.call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: down ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 })
const click = async (p, at) => { await mouse(p, 'mouseMoved', at); await sleep(80); await mouse(p, 'mousePressed', at, true); await mouse(p, 'mouseReleased', at) }
const hoverText = async (p, at) => { await mouse(p, 'mouseMoved', at); await sleep(80); return p.evaluate(`document.querySelector('.map-hover')?.textContent ?? ''`) }
const pick = (p, n, kind) => until(p, `the ${kind} map picked`, `${CANVAS}?.closest('.map-view').dataset.projection === '${kind}' || ([...document.querySelectorAll('.map-picker')].find((m) => m.getClientRects().length)?.children[${n}].click(), false)`)
const text = (p, size) => p.evaluate(`document.documentElement.setAttribute('data-text-size', '${size}'); 1`)

function judgeTag(tag, m, call = CALL) {
  if (!m) return red(`${tag}: the map never drew`)
  say(`${tag}: ${m.pills} tag "${m.text}" at ${m.pill} on a ${m.map.join('×')} map, ${m.reach == null ? 'its ring behind spots' : `${m.reach} px out`}, under ${m.over ?? 'nothing'}`)
  if (m.pills !== 1 || m.text !== call) return red(`${tag}: ${m.pills} tags, "${m.text}"`)
  if (!m.inside) red(`${tag}: the tag runs off the map`)
  if (m.over) red(`${tag}: ${m.over} stands over the tag`)
  if (!m.inkRight) red(`${tag}: the tag is filled ${m.px}, not ${m.ink}`)
}
async function judgeSpots(p, tag, size) {
  await p.evaluate('window.__proof = true')
  // A new paint, with the pixels kept: the map redraws for a new size.
  await p.resize({ ...size, h: size.h - 2 })
  await until(p, `${tag}: a new paint`, `${CANVAS}?.__paint?.before`)
  await sleep(300)
  const t = await p.evaluate(TOUCHED)
  await p.evaluate('window.__proof = false')
  say(`${tag}: ${t?.touched} of ${t?.judged} markers touched by the tag`)
  if (!t || t.judged < 10) red(`${tag}: too few markers judged (${t?.judged})`)
  else if (t.touched) red(`${tag}: the tag changed the pixels of ${t.touched} markers`)
  return t
}

let code = 0
const only = process.env.OWNTAG_ONLY
const part = async (what, run) => {
  if (only && !new RegExp(only).test(what)) return
  try { await run() } catch (e) { console.error(`owntag: ${what} could not be judged: ${e.stack ?? e}`); code = 2 }
}
try {
  const first = await open('connect', FLOOR)
  await until(first, 'the first page', CANVAS, 300_000)
  await first.close()

  for (const theme of ['dark', 'light']) await part(`maps ${theme}`, async () => {
    const p = await open('connect', FLOOR, { 'tempo-theme': theme })
    for (const [name, n, kind] of [['Flat', 2, 'world'], ['Globe', 0, 'globe'], ['Beam', 3, 'aeqd']]) {
      await pick(p, n, kind)
      for (const size of theme === 'dark' ? [FLOOR, QHD] : [FLOOR]) {
        await p.resize(size)
        await sleep(1200)
        const tag = `${name} ${theme} ${size.name}`
        judgeTag(tag, await app.settle(p, TAG(CANVAS)))
        await shot(p, `${name}-${theme}-${size.w}`)
        await judgeSpots(p, tag, size)
      }
      await p.resize(FLOOR)
      for (const t of theme === 'dark' || SHOTS ? ['large', 'larger'] : []) {
        await text(p, t)
        await sleep(600)
        judgeTag(`${name} ${theme} ${t}`, await app.settle(p, TAG(CANVAS)))
        await shot(p, `${name}-${theme}-${t}`)
      }
      await text(p, 'normal')
      await sleep(400)
      if (theme === 'dark') {
        const m = await app.settle(p, TAG(CANVAS))
        // CROWD: every near side is taken on this board.
        if (m?.reach && m.reach < 40) say(`${name}: a near side was free (${m.reach} px out)`)
        // POINTER: the spots drawn nearest the ring answer.
        const near = await p.evaluate(`(() => { const cv = ${CANVAS}, b = cv.getBoundingClientRect(), z = b.width / cv.width, p = cv.__paint, me = p.arcs.slice(p.marks)[0] ?? [cv.width / 2, cv.height / 2]
          return p.arcs.slice(0, p.marks).filter(([x, y, r]) => r < 10 && Math.hypot(x - me[0], y - me[1]) > 3).sort((a, c) => Math.hypot(a[0] - me[0], a[1] - me[1]) - Math.hypot(c[0] - me[0], c[1] - me[1])).slice(0, 5).map(([x, y]) => [b.left + x * z, b.top + y * z]) })()`)
        for (const at of near) if (!/K\d/.test(await hoverText(p, at))) red(`${name}: a spot beside the ring does not answer a hover`)
        say(`${name}: ${near.length} spots beside the ring answer a hover`)
      }
    }
    await p.close()
  })

  // THE STAGE: the Conditions board beside a cockpit, on a screen wide enough for it.
  await part('stage', async () => {
    const p = await open('operate', { w: 3440, h: 1440, scale: 1, name: '3440×1440' }, { 'nexus.dashrail.sections': JSON.stringify({ operate: true }), 'nexus.stage.board': 'conditions' })
    await until(p, "the stage's map", `${CANVAS}?.closest('.dash-rail') && ${CANVAS}.__paint?.pills.length`)
    await sleep(1500)
    judgeTag('the stage beside FT', await app.settle(p, TAG(CANVAS)))
    const head = await p.evaluate(`document.querySelector('.dash-rail .map-center')?.textContent.trim()`)
    if (!head?.includes(`${CALL} · EN52`)) red(`the stage beside FT: its map head says "${head}"`)
    await shot(p, 'stage-3440')
    await p.close()
  })

  // An ordinary board of 100 spots: the tag beside its ring, or how far out.
  for (const theme of SHOTS ? ['dark', 'light'] : ['dark']) await part(`ordinary ${theme}`, async () => {
    const p = await open('connect', { w: 1920, h: 1080, scale: 1, name: '1920×1080' }, { 'tempo-theme': theme }, RECORD, null, true)
    for (const [name, n, kind] of [['Flat', 2, 'world'], ['Globe', 0, 'globe'], ['Beam', 3, 'aeqd']]) {
      await pick(p, n, kind)
      await sleep(1500)
      judgeTag(`${name} ${theme}, an ordinary board`, await app.settle(p, TAG(CANVAS)))
      await shot(p, `ordinary-${name}-${theme}`)
    }
    await p.close()
    const g = await open('connect', { w: 1920, h: 1080, scale: 1, name: '1920×1080' }, { 'tempo-theme': theme, 'nexus.connect.intents': JSON.stringify({ dx: { map: '3d' } }) }, `${GPU};${RECORD}`, null, true)
    await until(g, 'the 3-D globe and its spots', `document.querySelectorAll('.globe3d-spot').length > 20`)
    await sleep(6000)
    judgeTag(`3-D ${theme}, an ordinary board`, await g.evaluate(TAG(GLOBE)))
    await shot(g, `ordinary-3D-${theme}`)
    await g.close()
  })

  // A long portable call, in High contrast and outdoors (Field mode's own zoom), and at a larger UI scale, on a quiet
  // corner of a small window too.
  for (const [name, storage] of [
    ['high contrast', { 'nexus-high-contrast': '1' }], ['high contrast light', { 'nexus-high-contrast': '1', 'tempo-theme': 'light' }],
    ['field mode', { 'nexus-field-mode': '1' }], ['UI scale 125 %', { 'nexus-ui-scale-mode': '125' }], ['night', { 'nexus-night': 'on' }],
  ]) await part(`long ${name}`, async () => {
    const long = 'EA8/N0CALL/P'
    const p = await open('connect', FLOOR, storage, RECORD, long)
    for (const [map, n, kind] of [['Flat', 2, 'world']]) {
      await pick(p, n, kind)
      for (const size of [FLOOR, QHD, FLOOR_125]) {
        await p.resize(size)
        await sleep(1000)
        const tag = `${map} ${name} ${size.name}, a long call`
        judgeTag(tag, await app.settle(p, TAG(CANVAS)), long)
        if (size === FLOOR) await shot(p, `${map}-long-${name.replace(/\W+/g, '-')}`)
        await judgeSpots(p, tag, size)
      }
    }
    await p.close()
  })

  await part('control', async () => {
    const p = await open('connect', FLOOR, {}, RECORD.replace("wrap('roundRect'", "const rr = C.roundRect; C.roundRect = function (x, y, w, h, r) { const a = this.canvas.__paint?.arcs.find((q) => q[2] < 10); const k = this.getTransform().a; return a ? rr.call(this, a[0] / k - w / 2, a[1] / k - h / 2, w, h, r) : rr.call(this, x, y, w, h, r) }\n  wrap('roundRect'"))
    await pick(p, 2, 'world')
    await sleep(1200)
    const was = reds.length
    const t = await judgeSpots(p, 'planted', FLOOR)
    reds.splice(was)
    if (t?.touched) say('CONTROL — a tag drawn on a spot was caught')
    else red('CONTROL FAILED — a tag drawn on a spot was not caught')
    await p.close()
  })

  await part('cost', async () => {
    const p = await open('connect', FLOOR)
    await pick(p, 2, 'world')
    await sleep(2500)
    const at = await p.evaluate(`(() => { const r = ${CANVAS}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
    await mouse(p, 'mouseMoved', at)
    await p.evaluate('window.__costs = []')
    for (let i = 0; i < 120; i++) { await p.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at[0], y: at[1], deltaX: 0, deltaY: i % 2 ? 100 : -100 }); await sleep(30) }
    const costs = await p.evaluate('window.__costs'), c = costs.map(([, ms]) => ms).sort((a, b) => a - b), own = costs.map(([ms]) => ms).sort((a, b) => a - b)
    say(`COST: ${c.length} draws of a map with ${PROP.spots.length} spots, median ${c[c.length >> 1]?.toFixed(2)} ms, 90 % under ${c[Math.floor(c.length * 0.9)]?.toFixed(2)} ms; placing and drawing the tag, of that: median ${own[own.length >> 1]?.toFixed(2)} ms, 90 % under ${own[Math.floor(own.length * 0.9)]?.toFixed(2)} ms`)
    await p.close()
  })

  for (const theme of ['dark', 'light']) await part(`aprs ${theme}`, async () => {
    const p = await open('aprs', FLOOR, { 'tempo-theme': theme })
    await until(p, 'the APRS map', `document.querySelector('.aprs-map .map-layers') && ${CANVAS}?.__paint?.arcs.length`)
    for (const t of ['normal', 'large', 'larger']) {
      await text(p, t)
      await sleep(800)
      judgeTag(`APRS ${theme} ${t}`, await app.settle(p, TAG(CANVAS)))
      await shot(p, `APRS-${theme}-${t}`)
      const calls = ['N0CAR-9', 'N0FIX', 'N0WX', 'N0DIG-1'], found = {}
      const pts = await p.evaluate(`(() => { const cv = ${CANVAS}, b = cv.getBoundingClientRect(), z = b.width / cv.width; return cv.__paint.arcs.map(([x, y]) => [b.left + x * z, b.top + y * z]).filter(([x, y]) => document.elementFromPoint(x, y) === cv) })()`)
      for (const at of pts) { const w = await hoverText(p, at); const c = calls.find((q) => w.includes(q)); if (c && !found[c]) found[c] = at }
      const names = Object.keys(found)
      if (names.length < 3) red(`APRS ${theme} ${t}: ${names.length} of 4 stations answer a hover where they are drawn`)
      else {
        const c = names[t.length % names.length]
        await click(p, found[c])
        await sleep(600)
        const card = await p.evaluate(`document.querySelector('.aprs-card')?.textContent ?? ''`)
        if (!card.includes(c)) red(`APRS ${theme} ${t}: a click on ${c} opened "${card.slice(0, 40)}"`)
        else say(`APRS ${theme} ${t}: ${names.length} stations answer a hover, and a click opens ${c}'s card`)
      }
    }
    await p.close()
  })

  for (const theme of ['dark', 'light']) await part(`sats ${theme}`, async () => {
    const p = await open('sats', QHD, { 'tempo-theme': theme })
    await until(p, 'the satellites screen', `document.querySelector('.sats-lead')`)
    await until(p, 'a bird opened', `document.querySelector('.sat-globe-box') || (document.querySelector('.sat-pick') ?? [...document.querySelectorAll('.sats-tabs [role="tab"]')][1])?.click()`)
    await sleep(1500)
    for (const t of ['normal', 'large', 'larger']) {
      await text(p, t)
      await sleep(800)
      judgeTag(`Satellites ${theme} ${t}`, await app.settle(p, TAG(CANVAS), 20))
      await shot(p, `Satellites-${theme}-${t}`)
    }
    await p.close()
  })

  for (const theme of ['dark', 'light']) await part(`3-D ${theme}`, async () => {
    const p = await open('connect', FLOOR, { 'tempo-theme': theme, 'nexus.connect.intents': JSON.stringify({ dx: { map: '3d' } }) }, `${GPU};${RECORD}`)
    await until(p, 'the 3-D globe and its spots', `document.querySelectorAll('.globe3d-spot').length > 50`)
    await sleep(6000)
    for (const t of theme === 'dark' ? ['normal', 'large', 'larger'] : ['normal']) {
      await text(p, t)
      await sleep(2500)
      judgeTag(`3-D ${theme} ${t}`, await p.evaluate(TAG(GLOBE)))
      const over = await p.evaluate(COVERED)
      say(`3-D ${theme} ${t}: the tag's canvas is drawn on over ${over?.on} of ${over?.n} spots`)
      if (over?.on) red(`3-D ${theme} ${t}: the tag's canvas covers ${over.on} spots`)
      if (over?.n !== IN_SIGHT) red(`3-D ${theme} ${t}: ${over?.n} spots on screen, not the ${IN_SIGHT} in sight`)
      const key = await p.evaluate(`(() => { const e = document.querySelector('.globe3d-wrap .map-legend .map-key, .globe3d-wrap .map-key'); if (!e) return 'absent'; const s = document.createElement('style'); s.textContent = '.map-keys, .map-legend, .map-key { pointer-events: auto !important }'; document.head.appendChild(s)
        const r = e.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); s.remove(); return h && (e.contains(h) || h.closest('.map-key')) ? 'on screen' : 'under ' + (h?.className || h?.tagName) })()`)
      say(`3-D ${theme} ${t}: the key is ${key}`)
      if (key !== 'on screen') red(`3-D ${theme} ${t}: the key is ${key}`)
      await shot(p, `3D-${theme}-${t}`)
    }
    // CONTROL: the tag's own box, filled over the middle of a spot.
    const planted = await p.evaluate(`(() => { const cv = ${GLOBE}, [x0, y0, x1, y1] = cv.__paint.pills[0], b = cv.getBoundingClientRect(), z = cv.width / b.width, ctx = cv.getContext('2d')
      const r = [...document.querySelectorAll('.globe3d-spot')].map((e) => e.getBoundingClientRect()).find((q) => q.width)
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillRect((r.left + r.width / 2 - b.left) * z - (x1 - x0) / 2, (r.top + r.height / 2 - b.top) * z - (y1 - y0) / 2, x1 - x0, y1 - y0); ctx.restore()
      return ${COVERED} })()`)
    if (planted?.on) say(`3-D ${theme}: CONTROL — a tag drawn on a spot was caught (${planted.on} covered)`)
    else red(`3-D ${theme}: CONTROL FAILED — a tag drawn on a spot was not caught`)
    // POINTER: a spot no other covers, near the tag's ring, chosen by a click.
    const spot = await p.evaluate(`(() => { const all = [...document.querySelectorAll('.globe3d-spot')].map((e) => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.width && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === e)
      const w = document.querySelector('.globe3d-wrap').getBoundingClientRect(), c = [w.left + w.width / 2, w.top + w.height / 2]
      const [, r] = all.sort((a, b) => Math.hypot(a[1].left - c[0], a[1].top - c[1]) - Math.hypot(b[1].left - c[0], b[1].top - c[1]))[0] ?? []; return r && [r.left + r.width / 2, r.top + r.height / 2] })()`)
    if (!spot) red(`3-D ${theme}: no spot can be reached`)
    else {
      const words = await hoverText(p, spot)
      await p.evaluate(`window.__picked = null; document.addEventListener('click', (e) => { window.__picked = e.target.className }, true); 1`)
      await click(p, spot)
      await sleep(800)
      const got = await p.evaluate('window.__picked')
      say(`3-D ${theme}: a hover on a spot says "${words.slice(0, 40)}", a click lands on ${got}`)
      if (!/K\d/.test(words) || got !== 'globe3d-spot') red(`3-D ${theme}: a spot does not answer the pointer`)
    }
    await p.close()
  })

  for (const lang of LOCALES) await part(`head ${lang}`, async () => {
    const p = await open('connect', FLOOR, { 'nexus.locale': lang })
    await until(p, 'the map head', `document.querySelector('.map-center')?.getClientRects().length`)
    for (const t of ['normal', 'larger']) for (const w of [1366, 1100]) {
      await text(p, t)
      await p.resize({ w, h: 768, scale: 1 })
      await sleep(700)
      const h = await p.evaluate(`(() => { const c = document.querySelector('.map-center'), bar = c.closest('.map-toolbar'), b = bar.getBoundingClientRect()
        const off = [...bar.querySelectorAll('button, span')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > b.right + 0.5 || r.left < b.left - 0.5 }).map((e) => e.textContent.trim())
        return { words: c.textContent.trim(), lines: Math.round(c.getBoundingClientRect().height / parseFloat(getComputedStyle(c).fontSize)), off, bar: Math.round(b.height) } })()`)
      say(`head ${lang} ${t} ${w}: "${h.words}", bar ${h.bar} px`)
      if (!h.words.includes(`${CALL} · EN52`)) red(`head ${lang}: "${h.words}"`)
      if (h.off.length) red(`head ${lang} ${t} ${w}: off the bar: ${h.off.join(', ')}`)
    }
    await shot(p, `head-${lang}`)
    await p.close()
  })
  if (reds.length && !code) code = 1
} catch (e) {
  console.error(`owntag: ${e.stack ?? e}`)
  code = 2
} finally {
  await app.stop()
}
say(code === 0 ? 'every check held' : `${reds.length} red`)
process.exit(code)
