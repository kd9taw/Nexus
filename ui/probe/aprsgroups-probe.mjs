// THE APRS MAP'S LOCAL PICTURE, in the real app in real Chrome: `scripts/browser-probe --desktop aprsgroups`.
//
// What jsdom cannot see of it (MapView.aprsGroups.test.tsx holds the rest): one page per screen and theme, the stations
// changed under it as the feed would.
//   GROUPS   on Globe, Flat and Beam, with 0, 1, 330 and 1,000 stations: no counted circle touches another circle or
//            a station's mark, each has its button exactly on it, and each button's number is the one drawn;
//   PRESS    a circle answers the mouse, the keyboard and a finger, and the map closes in on it; 330 stations on one
//            position are listed, the list inside the map, and Escape closes it;
//   WAY      a picked station's packet is lettered with the digipeaters that carried it to the radio, and one whose place
//            is not known is said to be so, with one question mark where the line stops;
//   WHEEL    one notch in from the fitted view goes in, by a notch, on Globe, Flat and Beam;
//   STILL    stations heard later move nothing that is drawn, and a map nothing changes on is not painted by the clock;
//   FLAT     a map with no height, for a while, from the start, or while another map is picked, comes back with its
//            height at the same place and reach, and the screen with it;
//   OFFER    the street map's offer stands on the map clear of the Layers panel and the toolbar, every button of it on
//            top; the sheet it opens is the first thing to ask for a size, nothing is downloaded, and no request left
//            this computer; its X keeps it away over a reload;
//   KEY      the key stands under the map, inside the window, in all nine languages, and the scale is on the map;
//   STOP     Stop TX is on top where it stands and does not move by any of it.
// It prints what a paint costs with 300 and 1,000 stations. APRSGROUPS_ONLY=perf: that and Stop TX's place alone, which
// an older build answers too. APRSGROUPS_SHOTS=<dir>: pictures.
// CONTROLS: a mark planted on a circle must be caught by GROUPS, and a sheet of glass over the offer by OFFER.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep } from './realapp.mjs'
import { BELOW_FLOOR, FLOOR, QHD } from './sizes.mjs'

const STUB = `
const W: any = window
export function isTauri(): any { return true }
export async function getAprsStations(): Promise<any> { if (W.__served !== W.__aprs) { W.__served = W.__aprs; W.__servedAt = performance.now() } return { ttlMin: 60, fadeAfterMin: 20, stations: W.__aprs ?? [] } }
const asked = (n: string) => ((W.__asked ??= []).push(n))
export async function streetMapInfo(): Promise<any> { return { folder: '/maps', bench: false } }
export async function streetMapPacks(): Promise<any> { return [] }
export async function streetMapUnfinished(): Promise<any> { return [] }
export async function streetMapSize(): Promise<any> { asked('size'); return { bytes: 126000000, tiles: 21000, buildDate: '2026-12-01', freeBytes: 9e11, fits: true } }
export async function streetMapDownload(): Promise<any> { asked('download'); return new Promise(() => {}) }
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
// Each paint of the map's canvas: its circles, its words, and how long it took from the clear to the last call.
const RECORD = `(() => {
  const C = CanvasRenderingContext2D.prototype
  const isMap = (c) => c?.parentElement?.classList.contains('map-canvas-wrap') && !c.hasAttribute('aria-hidden') && c.closest('.aprs-map') && c.clientWidth > 0
  const S = window.__map = { paints: 0, times: [], arcs: [], texts: [], t0: 0, end: 0 }
  const wrap = (n, f) => { const o = C[n]; C[n] = function (...a) { if (!isMap(this.canvas)) return o.apply(this, a); if (n === 'clearRect') f(this, a); const r = o.apply(this, a); if (n !== 'clearRect') f(this, a); S.end = performance.now(); return r } }
  const px = (ctx, x, y) => { const p = ctx.getTransform().transformPoint(new DOMPoint(x, y)), z = ctx.canvas.width / ctx.canvas.clientWidth; return [p.x / z, p.y / z] }
  wrap('clearRect', () => { if (S.t0) S.times.push(S.end - S.t0); if (S.times.length > 400) S.times.shift(); S.paints++; S.arcs = []; S.texts = []; S.t0 = performance.now() })
  wrap('arc', (ctx, a) => { if (Math.abs(a[4] - a[3]) > 6.28) S.arcs.push([...px(ctx, a[0], a[1]), a[2], ctx.getLineDash().length]) })
  wrap('fillText', (ctx, a) => S.texts.push([a[0], ...px(ctx, a[1], a[2])]))
  for (const n of ['fill', 'stroke', 'drawImage', 'strokeText', 'restore']) wrap(n, () => {})
})()`
const HELP = `
const map = document.querySelector('.aprs-map'), wrap = map?.querySelector('.map-canvas-wrap')
const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v * 10) / 10) }
const top = (e) => { const r = e.getBoundingClientRect(), t = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); return !!t && (t === e || e.contains(t)) }
const within = (e, o) => { const a = box(e), b = box(o); return a[0] >= b[0] - 1 && a[1] >= b[1] - 1 && a[2] <= b[2] + 1 && a[3] <= b[3] + 1 }
const meet = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5
const stop = [...document.querySelectorAll('.cockpit-txstrip button')].find((b) => b.getClientRects().length && /stop tx/i.test(b.textContent))
`
const js = (body) => `(() => { ${HELP} ${body} })()`
const STATE = js(`
  if (!wrap || !stop) return null
  const w = wrap.getBoundingClientRect(), z = w.width / wrap.clientWidth
  const btn = [...wrap.querySelectorAll('.aprs-groups > button')].map((b) => { const r = b.getBoundingClientRect(); return { x: ((r.left + r.right) / 2 - w.left) / z, y: ((r.top + r.bottom) / 2 - w.top) / z, r: r.width / 2 / z, n: +/\\d+/.exec(b.getAttribute('aria-label'))[0], at: [(r.left + r.right) / 2, (r.top + r.bottom) / 2] } })
  return { groups: btn, arcs: __map.arcs.map((a) => a.map((v) => Math.round(v * 10) / 10)), texts: __map.texts, map: box(wrap), scale: wrap.querySelector('.aprs-scale')?.textContent, stop: box(stop), stopTop: top(stop) }`)

const only = process.env.APRSGROUPS_ONLY
const SHOTS = process.env.APRSGROUPS_SHOTS
const reds = []
const red = (why) => { reds.push(why); console.error(`aprsgroups: RED — ${why}`) }
const say = (s) => console.log(`aprsgroups: ${s}`)
const app = await startApp('aprsgroups', { stub: STUB, switches: ['--enable-unsafe-swiftshader'] })

// ── The stations: a repeatable net round EN52's centre. `net(n)` has a quarter of them heard on the radio (at most 24),
// the rest from the internet, in towns.
const HOME = { lat: 42.5, lon: -89 }
const rnd = (i, k) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v) }
/** Heard by the radio in the station's own frame, over this path. */
const came = (path, atUnix = Math.floor(Date.now() / 1000) - 60) => { const r = { atUnix, how: 'heard', by: null, path }; return { posFrom: r, rfLast: r } }
const st = (i, call, north, east, over = {}) => {
  const now = Math.floor(Date.now() / 1000)
  return { call, lat: HOME.lat + north / 111.2, lon: HOME.lon + east / 82, symbolTable: '/', symbolCode: ['>', '-', '#', '_', 'k', '['][i % 6], kind: 'position', text: '', speedKnots: null,
    courseDeg: null, path: [], ...came([], now - 30 - (i % 40) * 45), raw: '', lastHeardUnix: now - 30 - (i % 40) * 45, lastRfUnix: now - 30 - (i % 40) * 45, lastInetUnix: null, sourceKind: 'rf', packets: 2, firstHeardUnix: now - 3600 + i, wx: null, ...over }
}
const inet = { sourceKind: 'inet', lastRfUnix: null, lastInetUnix: 1, posFrom: { atUnix: 1, how: 'inet', by: null, path: [] }, rfLast: null }
const call = (i, p = 'N') => `${p}${i % 10}X${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + (Math.floor(i / 26) % 26))}${i >= 676 ? '-7' : ''}`
const TOWNS = [[14, 9], [-18, 22], [6, -31], [28, -12], [-30, -20], [-8, 41], [35, 30], [-41, 6]]
const net = (n) => Array.from({ length: n }, (_, i) => {
  if (i < Math.min(24, Math.ceil(n / 4))) return st(i, call(i, 'W'), (rnd(i, 1) - 0.5) * 80, (rnd(i, 2) - 0.5) * 90, { sourceKind: i % 5 === 4 ? 'both' : 'rf', ...(i % 4 === 0 ? { speedKnots: 12 + 3 * (i % 12), courseDeg: (i * 47) % 360 } : {}) })
  const [a, b] = TOWNS[i % TOWNS.length]
  const wide = i % 7 === 0 ? 60 : 7
  return st(i, call(i), a + (rnd(i, 3) - 0.5) * wide, b + (rnd(i, 4) - 0.5) * wide, inet)
})
const spot = (n) => Array.from({ length: n }, (_, i) => st(i, call(i), 12, 14, inet))

async function open(size, storage = {}) {
  const p = await app.openPage('aprs', size, { ...SEEN, ...storage })
  p.hosts = []
  await p.call('Page.enable', {})
  await p.call('Page.addScriptToEvaluateOnNewDocument', { source: RECORD })
  // Every request of the page, by its own account; a page that asked another computer for anything lists it here.
  await p.call('Page.addScriptToEvaluateOnNewDocument', { source: `window.__far = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => { const h = new URL(e.name, location.href); if (/^(https?|wss?):$/.test(h.protocol) && h.host !== location.host) __far.push(e.name) })).observe({ type: 'resource', buffered: true })` })
  await p.call('Page.reload', {})
  await until(p, 'the map', js(`return wrap && stop && window.__map.paints`), 300_000)
  return p
}
const until = async (p, what, expr, ms = 40_000) => {
  let why = ''
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) if (await p.evaluate(`!!(${expr})`).catch((e) => ((why = String(e)), false))) return
  await shot(p, `never-${what.replace(/\W+/g, '-')}`)
  throw new Error(`never: ${what}. ${why}`)
}
const shot = async (p, name) => SHOTS && writeFile(join(SHOTS, `${name}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
const mouse = (p, type, [x, y], down = false) => p.call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: down ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 })
const click = async (p, at) => { await mouse(p, 'mouseMoved', at); await mouse(p, 'mousePressed', at, true); await mouse(p, 'mouseReleased', at) }
const tap = async (p, [x, y]) => { await p.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await p.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) }
const key = async (p, k, code = k, n = 0) => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: n, ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }) }
const button = (p, name) => p.evaluate(js(`const b = [...map.querySelectorAll('.map-toolbar button')].find((b) => b.textContent.trim() === '${name}' || b.getAttribute('aria-label') === '${name}'); b?.click(); return !!b`))
const PICK = { globe: 'Globe', world: 'Flat', aeqd: 'Beam' }
const pick = async (p, kind) => { await button(p, PICK[kind]); await until(p, `the ${kind} map`, js(`return map.querySelector('.map-view').dataset.projection === '${kind}'`)) }
/** Hand the page these stations as its feed's answer and wait for them to be drawn. */
async function hear(p, list) {
  await p.evaluate(`window.__aprs = ${JSON.stringify(list)}; 1`)
  await until(p, `${list.length} stations drawn`, `__served === __aprs && performance.now() - __servedAt > 500 && performance.now() - __map.end > 400`)
  await sleep(150)
}
const state = (p) => app.settle(p, STATE)

function judgeGroups(tag, s, quiet = false) {
  const out = []
  const g = s.groups
  for (let i = 0; i < g.length; i++) {
    if (!s.arcs.some((a) => Math.hypot(a[0] - g[i].x, a[1] - g[i].y) < 1.5 && Math.abs(a[2] - g[i].r) < 1 )) out.push(`${tag}: the button of ${g[i].n} is on no circle`)
    if (!s.texts.some((t) => t[0] === String(g[i].n) && Math.hypot(t[1] - g[i].x, t[2] - g[i].y) < 2)) out.push(`${tag}: the circle of ${g[i].n} is lettered with something else`)
    for (let j = i + 1; j < g.length; j++) if (Math.hypot(g[i].x - g[j].x, g[i].y - g[j].y) < g[i].r + g[j].r) out.push(`${tag}: the circles of ${g[i].n} and ${g[j].n} overlap`)
    // A station's mark is every circle on the canvas that is no counted one's.
    const under = s.arcs.find((a) => !g.some((q) => Math.hypot(a[0] - q.x, a[1] - q.y) < 1.5) && Math.hypot(a[0] - g[i].x, a[1] - g[i].y) < a[2] + g[i].r - 0.3)
    if (under) out.push(`${tag}: the circle of ${g[i].n} covers a mark at ${under.slice(0, 2)}`)
  }
  if (!quiet) out.forEach(red)
  return out
}

let code = 0
const part = async (what, run) => {
  if (only && !new RegExp(only).test(what)) return
  const t0 = Date.now()
  try { await run() } catch (e) { console.error(`aprsgroups: ${what} could not be judged: ${e.stack ?? e}`); code = 2 }
  say(`(${what}: ${Math.round((Date.now() - t0) / 1000)} s)`)
}
const stopAt = new Map()
const judgeStop = (tag, size, s) => {
  const was = stopAt.get(size.name) ?? s.stop
  stopAt.set(size.name, was)
  if (!s.stopTop) red(`${tag}: Stop TX is covered`)
  if (String(was) !== String(s.stop)) red(`${tag}: Stop TX moved from ${was} to ${s.stop}`)
}

try {
  for (const size of [FLOOR, QHD, BELOW_FLOOR]) await part(`perf ${size.name}`, async () => {
    const p = await open(size)
    for (const n of [300, 1000]) {
      await hear(p, net(n))
      await sleep(500)
      const from = await p.evaluate('__map.paints')
      await sleep(6000)
      const idle = (await p.evaluate('__map.paints')) - from
      await p.evaluate('__map.times.length = 0')
      for (let i = 0; i < 12; i++) { await button(p, i % 2 ? 'Zoom out' : 'Zoom in'); await sleep(250) }
      const t = (await p.evaluate('__map.times')).slice(1).sort((a, b) => a - b)
      say(`perf ${size.name}, ${n} stations: ${t[t.length >> 1]?.toFixed(1)} ms a paint in the middle, ${t[0]?.toFixed(1)} to ${t[t.length - 1]?.toFixed(1)} (${t.length} paints); ${idle} paints in 6 s left alone`)
    }
    // 1,000 stations all over the map, 400 of them on the radio: hardly a clear place for a circle. The press itself.
    await hear(p, Array.from({ length: 1000 }, (_, i) => st(i, call(i), (rnd(i, 1) - 0.5) * 150, (rnd(i, 2) - 0.5) * 200, i < 400 ? {} : inet)))
    const took = []
    for (let i = 0; i < 12; i++) {
      took.push(await p.evaluate(js(`const b = [...map.querySelectorAll('.map-toolbar button')].find((b) => b.getAttribute('aria-label') === '${i % 2 ? 'Zoom out' : 'Zoom in'}')
        const t0 = performance.now(); b.click(); return new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now() - t0))))`)))
      await sleep(250)
    }
    took.sort((a, b) => a - b)
    say(`perf ${size.name}, 1000 stations, 400 on the radio, spread out: ${took[6].toFixed(0)} ms from a press to the picture, ${took[0].toFixed(0)} to ${took[11].toFixed(0)}`)
    const s = await p.evaluate(js('return { stop: box(stop), stopTop: top(stop) }'))
    say(`Stop TX at ${size.name}: ${s.stop}`)
    judgeStop(`perf ${size.name}`, size, s)
    await p.close()
  })

  for (const [size, theme] of [[FLOOR, 'dark'], [QHD, 'light'], [BELOW_FLOOR, 'dark']]) await part(`groups ${size.name} ${theme}`, async () => {
    const p = await open(size, { 'tempo-theme': theme })
    judgeStop(`${size.name}, nothing heard`, size, await state(p))
    let caught = false
    for (const kind of ['globe', 'world', 'aeqd']) {
      await pick(p, kind)
      for (const n of [1, 330, 1000]) {
        await hear(p, net(n))
        await button(p, 'Local')
        await sleep(400)
        const s = await state(p)
        const tag = `${size.name} ${theme} ${kind}, ${n} stations`
        say(`${tag}: ${s.groups.length} circles of ${s.groups.map((g) => g.n).slice(0, 12).join(' ')}, scale ${s.scale}`)
        judgeGroups(tag, s)
        judgeStop(tag, size, s)
        if (n > 300 && s.groups.length === 0) red(`${tag}: no circle to judge`)
        if (n > 300 && s.groups.length) caught ||= judgeGroups(tag, { ...s, arcs: [...s.arcs, [s.groups[0].x + s.groups[0].r + 4, s.groups[0].y, 10, 0]] }, true).some((w) => w.includes('covers a mark'))
        await shot(p, `${size.w}-${theme}-${kind}-${n}`)
        if (n === 1000) {
          await button(p, 'Region')
          await sleep(400)
          const r = await state(p)
          judgeGroups(`${tag}, Region`, r)
          await shot(p, `${size.w}-${theme}-${kind}-${n}-region`)
        }
      }
    }
    if (!caught) red('CONTROL FAILED — a mark planted on a circle passed GROUPS')
    else say('CONTROL — a mark planted on a circle was caught')
    await p.close()
  })

  await part('press', async () => {
    const p = await open(FLOOR)
    await hear(p, net(330))
    for (const how of ['mouse', 'keyboard', 'touch']) {
      await button(p, 'Local')
      await sleep(500)
      const s = await state(p)
      const free = s.groups.filter((g) => g.n < 200)
      let g = free[0]
      for (const q of free) if (await p.evaluate(`document.elementFromPoint(${q.at})?.tagName === 'CANVAS'`)) { g = q; break }
      if (how === 'mouse') await click(p, g.at)
      else if (how === 'touch') await tap(p, g.at)
      else {
        // One Tab stop, then an arrow, then Enter.
        await p.evaluate(js(`wrap.querySelector('.aprs-groups > button[tabindex="0"]').focus(); return 1`))
        await key(p, 'ArrowRight', 'ArrowRight', 39)
        const on = await p.evaluate(`document.activeElement?.closest('.aprs-groups') && getComputedStyle(document.activeElement).outlineStyle`)
        if (on !== 'solid') red(`press: the circle the arrow key reached shows no focus (${on})`)
        await key(p, 'Enter', 'Enter', 13)
      }
      await sleep(500)
      const a = await state(p)
      say(`press by ${how}: scale ${s.scale} to ${a.scale}, ${s.groups.length} circles to ${a.groups.length}`)
      if (a.scale === s.scale) red(`press by ${how}: the map did not close in`)
      judgeGroups(`after a press by ${how}`, a)
      judgeStop(`after a press by ${how}`, FLOOR, a)
    }
    // A click on a station opens its card, with the way its packet came.
    const digi = st(0, 'W9DIG-1', 18, 12, { symbolCode: '#' })
    await hear(p, [...net(60), digi, st(1, 'W9FAR-9', 36, 30, { symbolCode: '>', speedKnots: 30, courseDeg: 60, path: ['WIDE2-1', 'QAR', 'W9IGT'], ...came(['W9DIG-1*', 'WIDE2-1']) }), st(2, 'W9GAP-7', -34, 40, came(['W9DIG-1*', 'W9XXX-3*'])),
      st(3, 'W9OLD-9', 40, -20, { sourceKind: 'both', ...came([], Math.floor(Date.now() / 1000) - 3000), posFrom: { atUnix: Math.floor(Date.now() / 1000) - 60, how: 'inet', by: null, path: [] } }), st(4, 'W9PUT-1', 20, -40, came([])), st(5, '146.970 (W9PUT-1)', -20, -45, { symbolCode: 'r', objectBy: 'W9PUT-1', ...came([]) })])
    await button(p, 'Local')
    await sleep(400)
    const at = await p.evaluate(js(`const t = __map.texts.find((x) => x[0] === 'W9DIG-1'), w = wrap.getBoundingClientRect(), z = w.width / wrap.clientWidth
      const near = t && __map.arcs.filter((a) => a[2] > 9).sort((a, b) => Math.hypot(a[0] - t[1], a[1] - t[2]) - Math.hypot(b[0] - t[1], b[1] - t[2]))[0]; return near && [w.left + near[0] * z, w.top + near[1] * z]`))
    if (!at) red('press: the digipeater is not named on the map')
    else {
      await click(p, at)
      await until(p, 'the station card', `[...document.querySelectorAll('.aprs-card')].some((c) => c.getClientRects().length)`)
    }
    await p.evaluate(`[...document.querySelectorAll('.aprs-table tbody tr')].find((r) => r.textContent.includes('W9FAR-9'))?.click(); 1`)
    await sleep(500)
    const words = (await p.evaluate('__map.texts.map((t) => t[0])')).filter((t) => t.includes('via'))
    say(`the picked station: "${words}"`)
    if (!/ mi · \d{3}° · via W9DIG-1$/.test(words[0] ?? '')) red(`press: the picked station says "${words}"`)
    await mouse(p, 'mouseMoved', [20, 700])
    await sleep(300)
    await shot(p, 'picked')
    judgeStop('with a station picked', FLOOR, await state(p))
    // One whose second digipeater never gave its position: the words say so, and one question mark stands in the gap.
    await p.evaluate(`[...document.querySelectorAll('.aprs-table tbody tr')].find((r) => r.textContent.includes('W9GAP-7'))?.click(); 1`)
    await sleep(500)
    const gap = (await p.evaluate('__map.texts.map((t) => t[0])')).filter((t) => t.includes('via') || t === '?')
    say(`a digipeater with no position: ${JSON.stringify(gap)}`)
    if (gap.filter((t) => t === '?').length !== 1 || !gap.some((t) => t.endsWith('via W9DIG-1, W9XXX-3 (position unknown)'))) red(`press: a digipeater with no position reads ${JSON.stringify(gap)}`)
    await shot(p, 'picked-gap')
    // A position the internet gave, long after the radio heard the station; and an object: no line, and never "direct".
    for (const [name, want] of [['W9OLD-9', / · position from APRS-IS \d+[sm] ago · heard on RF 50m ago$/], ['146.970 (W9PUT-1)', / · placed by W9PUT-1$/]]) {
      await p.evaluate(`[...document.querySelectorAll('.aprs-table tbody tr')].find((r) => r.querySelector('.aprs-from').textContent === '${name}')?.click(); 1`)
      await sleep(500)
      const said = (await p.evaluate('__map.texts.map((t) => t[0])')).filter((t) => / · \d{3}° · /.test(t))
      say(`${name}: ${JSON.stringify(said)}`)
      if (said.length !== 1 || !want.test(said[0]) || /direct/.test(said[0])) red(`press: ${name} reads ${JSON.stringify(said)}`)
      await shot(p, `picked-${name.replace(/\W+/g, '-')}`)
      judgeStop(`with ${name} picked`, FLOOR, await state(p))
    }
    await hear(p, spot(330))
    await button(p, 'Local')
    await sleep(400)
    const s = await state(p)
    if (s.groups.length !== 1 || s.groups[0].n !== 330) red(`330 on one position are ${JSON.stringify(s.groups.map((g) => g.n))}`)
    await click(p, s.groups[0].at)
    await sleep(400)
    const l = await p.evaluate(js(`const d = wrap.querySelector('.aprs-group-list'); return d && { n: d.querySelectorAll('li').length, inside: within(d, wrap), on: top(d.querySelector('button')), focus: d.contains(document.activeElement) }`))
    say(`330 on one position: listed ${JSON.stringify(l)}`)
    if (!l || l.n !== 330 || !l.inside || !l.on || !l.focus) red(`330 on one position: the list is ${JSON.stringify(l)}`)
    await shot(p, 'list')
    await key(p, 'Escape', 'Escape', 27)
    await sleep(200)
    if (await p.evaluate(js(`return !!wrap.querySelector('.aprs-group-list')`))) red('Escape left the list open')
    await p.close()
  })

  await part('wheel', async () => {
    const p = await open(FLOOR)
    const reach = () => p.evaluate(js(`const b = wrap.querySelector('.aprs-scale span'); return parseFloat(b.textContent) / parseFloat(b.style.width)`))
    await hear(p, net(24))
    for (const kind of ['globe', 'world', 'aeqd']) {
      await pick(p, kind)
      await button(p, 'Local')
      await sleep(500)
      const was = await reach()
      const [x, y] = await p.evaluate(js(`const r = wrap.getBoundingClientRect(); return [r.left + r.width * 0.4, r.top + r.height * 0.6]`))
      await p.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: -100 })
      await sleep(500)
      const by = was / (await reach())
      say(`wheel ${kind}: one notch in from the fitted view, closer by ${by.toFixed(2)}`)
      if (!(by > 1.05 && by < 1.3)) red(`wheel ${kind}: one notch in made the map closer by ${by.toFixed(2)}`)
    }
    await p.close()
  })

  await part('still', async () => {
    const p = await open(FLOOR)
    const first = net(60)
    await hear(p, first)
    const s = await state(p)
    // Four that are far off or in open country: nothing that is drawn may move for them.
    await hear(p, [...first, st(900, 'W1FAR', 240, 10), st(901, 'W2FAR', -230, 60), st(902, 'N3FAR', 15, 300, inet), st(903, 'W4NEAR', 39, -39)])
    const a = await state(p)
    const lost = s.groups.filter((g) => !a.groups.some((q) => Math.hypot(q.x - g.x, q.y - g.y) < 0.6))
    say(`still: scale ${s.scale} then ${a.scale}, ${lost.length} of ${s.groups.length} circles moved`)
    if (a.scale !== s.scale || lost.length) red('new stations moved the map')
    if (String(s.map) !== String(a.map)) red('new stations changed the map box')
    const from = await p.evaluate('__map.paints')
    await sleep(10_000)
    const n = (await p.evaluate('__map.paints')) - from
    say(`still: ${n} paints in 10 s with nothing new`)
    if (n > 3) red(`${n} paints in 10 s with nothing new`)
    await p.close()
  })

  const FLAT = `document.documentElement.append(Object.assign(document.createElement('style'), { id: 'flat', textContent: '.aprs-map .map-body { flex: none !important; height: 0 !important }' })); 1`
  const flat = async (p) => { await p.evaluate(FLAT); await until(p, 'no height', js('return wrap?.clientWidth > 100 && wrap.clientHeight === 0')); await sleep(500) }
  /** What the map shows: null where the screen is lost, and Stop TX with it. */
  const shows = (p) => p.evaluate(js(`return wrap && stop && wrap.clientHeight > 100 ? { reach: parseFloat(wrap.querySelector('.aprs-scale')?.textContent) / parseFloat(wrap.querySelector('.aprs-scale span')?.style.width), names: __map.texts.filter((t) => /^W\\d/.test(t[0])).map((t) => t.map((v) => (typeof v === 'number' ? Math.round(v) : v)).join(' ')).sort().join(', ') } : null`))
  /** The height given back: whether the screen is still there, a red where it shows anything but `was`. */
  const back = async (p, tag, was, names = true) => {
    await p.evaluate(`document.getElementById('flat').remove(); 1`)
    await sleep(1000)
    const now = await shows(p)
    say(`flat, ${tag}: ${was.reach.toFixed(3)} mi a pixel, then ${now?.reach?.toFixed(3)}`)
    if (!now) red(`flat, ${tag}: the APRS screen is lost, Stop TX with it`)
    else if (!(Math.abs(now.reach / was.reach - 1) < 0.01) || !was.names || (names && now.names !== was.names)) red(`flat, ${tag}: ${JSON.stringify(was)} became ${JSON.stringify(now)}`)
    return !!now
  }
  await part('flat for a while', async () => {
    const p = await open(FLOOR)
    await hear(p, net(24))
    for (const [kind, next] of [['globe', 'world'], ['world', 'aeqd'], ['aeqd', 'globe']]) {
      await pick(p, kind)
      await button(p, 'Local')
      await button(p, 'Zoom out')
      await sleep(500)
      const was = await shows(p)
      await flat(p)
      if (!(await back(p, `${kind} with no height for a while`, was))) return
      await flat(p)
      await pick(p, next)
      if (!(await back(p, `${kind} changed to ${next} with no height`, was, false))) return
    }
    judgeStop('flat', FLOOR, await state(p))
    await p.close()
  })
  await part('flat from the start', async () => {
    const p = await open(FLOOR)
    await hear(p, net(24))
    // On the page before it has drawn anything.
    await p.call('Page.addScriptToEvaluateOnNewDocument', { source: `if (sessionStorage.flat) new MutationObserver((_, o) => { if (document.body) { o.disconnect(); ${FLAT} } }).observe(document, { childList: true, subtree: true })` })
    await p.evaluate(`sessionStorage.flat = 1`)
    for (const kind of ['world', 'aeqd', 'globe']) {
      await pick(p, kind)
      await button(p, 'Local')
      await sleep(500)
      const was = await shows(p)
      await p.call('Page.reload', {})
      await until(p, 'the screen with no height', js('return wrap && stop && wrap.clientHeight === 0'), 120_000)
      await hear(p, net(24))
      if (!(await back(p, `${kind} opened with no height`, was))) return
      judgeStop(`flat, ${kind}`, FLOOR, await state(p))
    }
    await p.close()
  })

  for (const [size, theme] of [[FLOOR, 'dark'], [QHD, 'light'], [BELOW_FLOOR, 'dark']]) await part(`offer ${size.name}`, async () => {
    const p = await open(size, { 'tempo-theme': theme })
    await hear(p, net(24))
    const LOOK = js(`const o = wrap.querySelector('.aprs-street-offer'), others = ['.map-layers', '.map-toolbar', '.aprs-scale', '.map-expand'].map((q) => map.querySelector(q)).filter((e) => e && e.getClientRects().length)
      return o && { box: box(o), inside: within(o, wrap), over: others.filter((e) => meet(box(o), box(e))).map((e) => e.className), covered: [...o.querySelectorAll('button')].filter((b) => !top(b)).length, asked: window.__asked ?? [], far: __far }`)
    const o = await p.evaluate(LOOK)
    say(`offer ${size.name}: ${JSON.stringify(o)}`)
    if (!o) { await shot(p, 'no-offer'); throw new Error('no offer') }
    if (!o.inside || o.over.length || o.covered) red(`offer ${size.name}: inside ${o.inside}, over ${o.over}, ${o.covered} buttons covered`)
    if (o.asked.length) red(`offer ${size.name}: asked for ${o.asked} before a press`)
    await shot(p, `offer-${size.w}-${theme}`)
    await p.evaluate(js(`const g = document.createElement('div'); g.id = 'glass'; g.style.cssText = 'position:absolute;inset:0;z-index:50'; wrap.append(g); return 1`))
    if ((await p.evaluate(LOOK)).covered !== 2) red('CONTROL FAILED — a sheet of glass over the offer passed OFFER')
    else say('CONTROL — a sheet of glass over the offer was caught')
    await p.evaluate(`document.getElementById('glass').remove(); 1`)
    const at = (q) => p.evaluate(js(`const r = wrap.querySelector('.aprs-street-offer ${q}').getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]`))
    await click(p, await at('.aprs-street-get'))
    await until(p, 'the download sheet', `document.querySelector('[role="dialog"]')`)
    await sleep(1200)
    const sheet = await p.evaluate(`({ words: document.querySelector('[role="dialog"]').textContent, asked: window.__asked ?? [], far: __far })`)
    say(`offer ${size.name}: the sheet asked for ${JSON.stringify(sheet.asked)}; requests to other computers: ${sheet.far.length}`)
    if (sheet.asked.includes('download') || sheet.far.length) red(`offer ${size.name}: something was fetched before Download: ${sheet.asked} ${sheet.far}`)
    if (!/124 mi/.test(sheet.words) || /\d km/.test(sheet.words)) red(`offer ${size.name}: the sheet is not in miles: ${sheet.words.slice(0, 200)}`)
    await key(p, 'Escape', 'Escape', 27)
    await sleep(400)
    await click(p, await at('button:last-child'))
    await sleep(200)
    if (await p.evaluate(LOOK)) red(`offer ${size.name}: the X left it`)
    await p.call('Page.reload', {})
    await until(p, 'the map again', js('return wrap && stop && __map.paints'))
    await hear(p, net(24))
    if (await p.evaluate(LOOK)) red(`offer ${size.name}: it came back after a reload`)
    judgeStop(`offer ${size.name}`, size, await state(p))
    await p.close()
  })

  await part('key', async () => {
    for (const lang of ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']) {
      const p = await open(FLOOR, { 'nexus.locale': lang })
      await hear(p, net(24))
      for (const size of [FLOOR, QHD]) {
        await p.resize(size)
        await sleep(900)
        const k = await p.evaluate(js(`const s = map.querySelector('.map-keys'), c = map.querySelector('.aprs-scale'), items = [...s.querySelectorAll('.map-key')], o = wrap.querySelector('.aprs-street-offer')
          return { under: box(s)[1] >= box(wrap)[3] - 1, h: Math.round(box(s)[3] - box(s)[1]), wrap: Math.round(box(wrap)[3] - box(wrap)[1]), off: items.filter((i) => !within(i, s) || box(i)[2] > innerWidth || !top(i)).map((i) => i.textContent), n: items.length, scale: within(c, wrap), offer: within(o, wrap) && [...o.querySelectorAll('button')].every(top),
            bar: [...map.querySelectorAll('.map-toolbar button')].filter((b) => b.getClientRects().length && !(within(b, map) && top(b))).map((b) => b.textContent) }`))
        say(`key ${lang} ${size.name}: ${JSON.stringify(k)}`)
        if (!k.under || k.n !== 6 || k.off.length || !k.scale || !k.offer || k.bar.length) red(`key ${lang} ${size.name}: ${JSON.stringify(k)}`)
      }
      if (lang === 'de' || lang === 'ja') await shot(p, `key-${lang}`)
      await p.close()
    }
  })
  if (reds.length && !code) code = 1
} catch (e) {
  console.error(`aprsgroups: ${e.stack ?? e}`)
  code = 2
} finally {
  await app.stop()
}
say(code === 0 ? 'every check held' : `${reds.length} red`)
process.exit(code)
