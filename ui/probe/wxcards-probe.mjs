// The space-weather cards on the map can be closed, in the real app, in real Chrome:
// `scripts/browser-probe --desktop wxcards`.
//
// What jsdom cannot say (the rules for when a closed card comes back are features/wxCardsClosed.test.ts):
//   (a) FLAT at the floor (1366×768), Text size Normal and Larger, and 3D at 1920×1080 with spots behind the cards: the
//       X on each card and the button for the closed ones are at least 24 px and take the press at every point of their
//       face; the button is over no control and not on the station's callsign tag. On 3D the spots stand behind.
//       In a window 300 px wide, two cards and "+N more": the same in its list, and closing the last card there
//       puts the keyboard on the button.
//   (b) THE KEYBOARD: from the button, Shift+Tab reaches the X of the card above it, Enter closes that card and the
//       keyboard is on the button; Space on it brings every card back, and the keyboard is on the first card's X.
//   (c) A RELOAD keeps the cards closed. A flare twice as strong, of the same R level, brings its card back
//       with no reload, and that card alone.
//   (d) A SECOND WINDOW (the POTA map's own): the card closed in the first is closed there; closing and bringing back
//       there closes and brings back in the first, and closing in the first closes there, neither reloaded.
//   (e) BESIDE FT on the side stage at 3440×1440: Stop TX stands where it stood as cards close, and takes the press.
// THE CONTROLS, run every time: the 3-D globe with its spots let out over the cards again, an X with a sheet over its
// corner and a button moved onto another control must each be caught.
//
// WXCARDS_SHOTS=<dir>: a picture of each state judged.
// exit: 0 every check held · 1 a red (a screen that never drew is one), or a control that could not fail
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep, UI } from './realapp.mjs'
import { FLOOR, FHD, UWQHD } from './sizes.mjs'

const PROP = JSON.parse(await readFile(join(UI, 'src/remote-web/__fixtures__/navigation-connect.json'), 'utf8')).prop
// Spots all over the side of the globe that is in view, so that some stand where the cards are.
PROP.spots = Array.from({ length: 70 }, (_, i) => { const r = Math.sqrt((i + 0.5) / 70), a = i * 2.39996
  return { call: `N0C${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + (i * 7) % 26)}`, lat: 30 + 32 * r * Math.sin(a), lon: -60 + 95 * r * Math.cos(a), band: ['20m', '15m', '10m', '40m'][i % 4], mode: 'FT8', freqMhz: 14.074, heardMe: i % 9 === 0, ageSecs: 60, approx: false, gridRarity: null } })
const STUB = `
Object.assign(settingsFixture, { mygrid: 'EN52', mycall: 'KD9TAW' })
Object.assign(snapshot, { mygrid: 'EN52', mycall: 'KD9TAW' })
const S = () => Math.floor(Date.now() / 1000)
const wx = () => ({ x: 1.6e-4, s: 1, g: 1, serial: 1134, kp: 5.33, ...JSON.parse(localStorage.getItem('probe.wx') ?? '{}') })
export async function getPropagation(): Promise<any> { const p: any = ${JSON.stringify(PROP)}; const w = wx(); return { ...p, asOf: S() - 60, spaceWx: { sfi: 178, kp: w.kp, aIndex: 32, xrayClass: 'X1.6', flare: true, fetched: true, xrayLong: w.x, sfiAt: S() - 3600, kpAt: S() - 120, xrayAt: S() - 60, aDay: S() - 86400 } } }
export async function getXrayNow(): Promise<any> { const w = wx(), n = S(); const f = (age: number) => w.x * Math.exp(-Math.abs(age - 600) / 2400)
  return { flux: w.x, asOf: n - 60, series: Array.from({ length: 72 }, (_, i) => [n - (71 - i) * 300, Math.max(2e-6, f((71 - i) * 300))]), recent: Array.from({ length: 70 }, (_, i) => [n - (70 - i) * 60, Math.max(2e-6, f((70 - i) * 60))]), event: { at: n - 60, beginAt: n - 2400, beginClass: 'C4.0', maxAt: n - 600, maxClass: 'X1.6', endAt: null, endClass: null }, drap: null } }
export async function getPca(): Promise<any> { const w = wx(); return { j10: 10 ** w.s * 4, a30Day: 2.4, a30Night: 0.5, cutoffDeg: 60, points: [[70, -100], [72, -60], [75, 20], [70, 100]].map(([lat, lon]) => ({ lat, lon, db30: 2.4 })), protonsAt: S() - 240, sScale: w.s, sepRecoveryH: 14, edge: null, protonEvent: true, protonEventUntil: S() + 1500, protonWhy: 'held' } }
export async function getAurora(): Promise<any> { const pts: any[] = []; for (let lon = -180; lon < 180; lon += 6) for (let lat = 60; lat < 72; lat += 3) pts.push({ lat, lon, prob: 40, p: 40 }); return { points: pts, observedAt: S() - 1200, forecastAt: S() + 1800, fetchedAt: S() - 60, edge: { north: Array(24).fill(58), south: Array(24).fill(null) } } }
export async function getArrivalOutlook(): Promise<any> { const w = wx(), d = Math.floor(S() / 86400) * 86400; return { watch: w.g ? { serial: w.serial, code: w.g > 1 ? 'WATA50' : 'WATA20', issued: S() - 7200, days: [], comment: null, window: [d + 86400, d + 3 * 86400], maxG: w.g } : null, model: { runAt: S() - 9000, fetchedAt: S() - 1800, peak: { at: S() + 80000, speed: 612, density: 9, cloud: true }, arrival: null }, l1: null, rationale: null } }
// The station's state reaches a pop-out by its push alone.
export function subscribeSnapshot(fn: (s: any) => void): () => void { const id = setTimeout(() => fn({ ...snapshot })); return () => clearTimeout(id) }
export async function getOtaMapSpots(): Promise<any> { return [] }
export async function getOtaSpots(): Promise<any> { return [] }
export async function getOpeningsLog(): Promise<any> { return [] }
export async function getContests(): Promise<any> { return [] }
export async function getPotaActivator(): Promise<any> { return { calls: [], parks: [] } }
export async function getDeclination(): Promise<any> { return null }
export async function getMoonStatus(): Promise<any> { return null }
export async function readRotatorState(): Promise<any> { return null }
export async function contactPathDay(): Promise<any> { return null }
export async function getSatellites(): Promise<any> { return null }
export async function getKc2gMuf(): Promise<any> { return [] }
${['getLogStats', 'getBestTimes', 'getPathRegions', 'getSolarIndices', 'getKpForecast', 'getSolarRegions'].map((n) => `export async function ${n}(): Promise<any> { throw new Error('none') }`).join('\n')}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
// A clock that starts at a fixed hour, so the sun and the watch's countdown stand where they stood: one for every window
// and every load, as a computer has one. A window behind another would take its closes for dated ahead and show the cards.
const CLOCK = `(() => { const Real = Date, off = ${Date.UTC(2026, 11, 22, 18, 7) - Date.now()}; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off) } static now() { return Real.now() + off } } })()`
// The tag's box on every map canvas (css px of the window), recorded as it is drawn.
const TAGREC = `(() => { const C = CanvasRenderingContext2D.prototype, was = C.roundRect; C.roundRect = function (x, y, w, h, r) { const c = this.canvas; if (c.classList.contains('globe3d-own') || c.parentElement?.classList.contains('map-canvas-wrap')) { const a = this.getTransform().transformPoint(new DOMPoint(x, y)), b = this.getTransform().transformPoint(new DOMPoint(x + w, y + h)); c.__tag = [a.x / c.width, a.y / c.height, b.x / c.width, b.y / c.height] } return was.call(this, x, y, w, h, r) } })()`
// Software drawing, and the globe asks the card's name.
const GPU = `(() => { for (const G of [WebGLRenderingContext, WebGL2RenderingContext]) { const get = G.prototype.getParameter; G.prototype.getParameter = function (p) { return p === 37446 ? 'ANGLE (probe)' : get.call(this, p) } } })()`

const reds = []
const red = (why) => { reds.push(why); console.error(`wxcards: RED — ${why}`) }
const say = (s) => console.log(`wxcards: ${s}`)
const app = await startApp('wxcards', { stub: STUB, switches: ['--enable-unsafe-swiftshader'] })
// Narrower than the shell lets a pop-out be: it stands for a map in a small place on a board of the operator's own.
const NARROW = { w: 300, h: 700, scale: 1 }
const LAYERS = Object.fromEntries(['flare', 'pca', 'aurora'].map((k) => [k, { visible: true }]))
const intents = (more = {}) => JSON.stringify({ dx: { ...more, layers: LAYERS }, pota: { layers: LAYERS } })

async function open(route, size, storage) {
  const p = await app.openPage(route, size, { ...SEEN, ...storage })
  await p.call('Page.enable', {})
  for (const source of [CLOCK, TAGREC, GPU]) await p.call('Page.addScriptToEvaluateOnNewDocument', { source })
  await p.call('Page.reload', {})
  return p
}
/** A second window of the same profile (openPage gives each page storage of its own), on a pop-out panel. */
async function second(p, panel, size) {
  const { targetInfo } = await p.call('Target.getTargetInfo', {})
  const { targetId } = await app.browser.call('Target.createTarget', { url: 'about:blank', newWindow: true, browserContextId: targetInfo.browserContextId })
  const { sessionId } = await app.browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, a) => app.browser.call(m, a, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', { width: size.w, height: size.h, deviceScaleFactor: 1, mobile: false })
  await call('Page.enable', {})
  for (const source of [CLOCK, TAGREC, GPU]) await call('Page.addScriptToEvaluateOnNewDocument', { source })
  await call('Page.navigate', { url: `${app.origin}/?panel=${panel}` })
  return { call, evaluate, close: () => app.browser.call('Target.closeTarget', { targetId }).catch(() => {}) }
}
const shot = async (p, name) => process.env.WXCARDS_SHOTS && writeFile(join(process.env.WXCARDS_SHOTS, `${name}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
async function until(p, what, expr, ms = 90_000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) if (await p.evaluate(`!!(${expr})`).catch(() => false)) return
  await shot(p, 'never')
  throw new Error(`never: ${what}. The page says: ${(await p.evaluate('document.body.innerText').catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)}`)
}
const click = async (p, [x0, y0, x1, y1]) => {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: (x0 + x1) / 2, y: (y0 + y1) / 2, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 })
  await sleep(400)
}
const KEY = { Tab: ['Tab', 9], Enter: ['Enter', 13, '\r'], Space: [' ', 32, ' '] }
const press = async (p, code, modifiers = 0) => {
  const [key, vk, text] = KEY[code]
  await p.call('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) })
  await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers })
  await sleep(400)
}

const STACK = `[...document.querySelectorAll('.wx-chip-stack')].find((e) => e.getClientRects().length)`
const UP = `[...${STACK}?.querySelectorAll('.wx-card') ?? []].map((e) => e.querySelector('.wx-card-x').getAttribute('aria-label').replace('Close: ', ''))`
const CLOSED = `+(${STACK}?.querySelector('.wx-closed')?.textContent ?? 0)`
const MORE = `+(${STACK}?.querySelector('.wx-chip-more')?.textContent.match(/\\d+/)?.[0] ?? 0)`
const FOCUS = `(document.activeElement?.className ?? '') + '|' + (document.activeElement?.getAttribute('aria-label') ?? '')`
/** Each X (scrolled into sight) and the button for the closed cards: its box, and how many of its points answer. */
const MEASURE = `(() => {
  const vis = (e) => e.getClientRects().length > 0, box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] }
  const stack = ${STACK}; if (!stack) return null
  const face = (e) => { // nine by nine points, less those outside a rounded corner
    const [x0, y0, x1, y1] = box(e), rad = parseFloat(getComputedStyle(e).borderTopRightRadius) || 0; let hit = 0, n = 0
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
      const x = x0 + 0.5 + (x1 - x0 - 1) * i / 8, y = y0 + 0.5 + (y1 - y0 - 1) * j / 8
      if (Math.min(x - x0, x1 - x) < rad && Math.min(y - y0, y1 - y) < rad) continue
      n++; if (e.contains(document.elementFromPoint(x, y))) hit++
    }
    return { name: e.getAttribute('aria-label'), box: box(e), hit, n }
  }
  const xs = [...document.querySelectorAll('.wx-card-x')].filter(vis).map((e) => { e.scrollIntoView({ block: 'nearest' }); return face(e) })
  const cards = stack.querySelector('.wx-chip-cards'); if (cards) cards.scrollTop = 0
  const button = stack.querySelector('.wx-closed'), b = button && box(button)
  const meet = (a, c) => a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3]
  const over = b ? [...document.querySelectorAll('button, input, select, a[href], [role=button]')].filter((e) => vis(e) && !stack.contains(e) && !e.classList.contains('globe3d-spot') && meet(b, box(e))).map((e) => e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30) || e.className) : []
  const cv = [...stack.parentElement.querySelectorAll('canvas')].find((c) => c.__tag), c = cv && box(cv)
  const tag = cv ? [c[0] + cv.__tag[0] * (c[2] - c[0]), c[1] + cv.__tag[1] * (c[3] - c[1]), c[0] + cv.__tag[2] * (c[2] - c[0]), c[1] + cv.__tag[3] * (c[3] - c[1])] : null
  const spots = [...document.querySelectorAll('.globe3d-spot')].filter((e) => vis(e) && meet(box(e), box(stack))).length
  return { zoom: Math.min(1, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1), xs, button: button ? { ...face(button), over, onTag: !!tag && meet(b, tag) } : null, tag: !!tag, spots }
})()`
function judge(m) {
  if (!m) return ['no cards on the map']
  const out = []
  for (const e of [...m.xs, ...(m.button ? [m.button] : [])]) {
    const [w, h] = [e.box[2] - e.box[0], e.box[3] - e.box[1]]
    // In a window under the floor the app draws itself smaller, the buttons with it.
    if (Math.min(w, h) < 24 * m.zoom) out.push(`"${e.name}" is ${w.toFixed(1)}×${h.toFixed(1)} px`)
    if (e.hit < e.n) out.push(`"${e.name}" takes the press at ${e.hit} of ${e.n} points`)
  }
  if (m.button?.over.length) out.push(`the button is over ${m.button.over.join(', ')}`)
  if (m.button?.onTag) out.push('the button is on the callsign tag')
  return out
}
const check = (tag, m) => { const r = judge(m); r.forEach((w) => red(`${tag}: ${w}`)); if (!r.length) say(`${tag}: ${m.xs.length} X${m.button ? ' and the button' : ''} answer at every point${m.spots ? `, ${m.spots} spots behind` : ''}`); return m }
const caught = (what, m) => (judge(m).length ? say(`control: ${what} is caught (${judge(m)[0]})`) : red(`CONTROL: ${what} was not caught`))
const same = (tag, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? say(`${tag}: ${JSON.stringify(got)}`) : red(`${tag}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`))
const all4 = `${UP}.length + ${CLOSED} + ${MORE} === 4`
const pickFlat = (p) => until(p, 'the Flat map', `[...document.querySelectorAll('.map-view')].some((v) => v.getClientRects().length && v.dataset.projection === 'world') || ([...document.querySelectorAll('.map-picker')].find((m) => m.getClientRects().length)?.children[2].click(), false)`)
const closeAll = async (p) => { for (let i = 0; i < 6; i++) { const m = await p.evaluate(MEASURE); if (!m?.xs.length) return; await click(p, m.xs[0].box) } }
const EVERY = ['Solar flare', 'Proton event', 'Aurora', 'Storm watch']

try {
  // (a) and (b), then (c) and (d) on the same page.
  for (const text of ['larger', 'normal']) {
    const p = await open('connect', FLOOR, { 'nexus-text-size': text, 'nexus.connect.intents': intents() })
    await pickFlat(p); await until(p, 'four cards', all4); await until(p, 'the callsign tag', `[...document.querySelectorAll('canvas')].some((c) => c.__tag)`); await sleep(1200)
    const tag = `Flat 1366×768, ${text} text`
    const m = check(`${tag}, all up`, await p.evaluate(MEASURE)); same(`${tag}: cards`, await p.evaluate(UP), EVERY); await shot(p, `flat-${text}-up`)
    if (!m?.tag) red(`${tag}: the tag was never drawn, so nothing was compared with it`)
    await click(p, m.xs[0].box); await sleep(800)
    check(`${tag}, one closed`, await p.evaluate(MEASURE)); same(`${tag}: the first X closed its card`, await p.evaluate(UP), EVERY.slice(1)); await shot(p, `flat-${text}-one`)
    if (text === 'larger') {
      await closeAll(p); await sleep(800)
      check(`${tag}, all closed`, await p.evaluate(MEASURE)); same(`${tag}: closed`, await p.evaluate(CLOSED), 4); await shot(p, `flat-${text}-closed`)
      // CONTROL: the button moved onto the map's own first button.
      caught('a button over a control', await p.evaluate(`(() => { const s = ${STACK}, e = s.querySelector('.wx-closed'), o = [...s.parentElement.querySelectorAll('button')].find((k) => k.getClientRects().length && !s.contains(k)), a = e.getBoundingClientRect(), b = o.getBoundingClientRect(); e.style.transform = 'translate(' + (b.left - a.left) + 'px,' + (b.top - a.top) + 'px)'; const m = ${MEASURE}; e.style.transform = ''; return m })()`))
      await p.close(); continue
    }
    same('keyboard: after a press on an X', await p.evaluate(FOCUS), 'wx-closed|Closed space-weather cards: 1 (Solar flare). Show them again')
    await press(p, 'Tab', 8)
    same('keyboard: Shift+Tab', await p.evaluate(FOCUS), 'wx-card-x|Close: Storm watch')
    await press(p, 'Enter')
    same('keyboard: Enter closes it', await p.evaluate(UP), ['Proton event', 'Aurora'])
    same('keyboard: and goes to the button', (await p.evaluate(FOCUS)).split('|')[0], 'wx-closed')
    await press(p, 'Space')
    same('keyboard: Space brings all back', await p.evaluate(UP), EVERY)
    same('keyboard: and goes to the first X', await p.evaluate(FOCUS), 'wx-card-x|Close: Solar flare')
    // CONTROL: a sheet over the corner of the first X.
    caught('an X with its corner covered', await p.evaluate(`(() => { const r = ${STACK}.querySelector('.wx-card-x').getBoundingClientRect(), d = document.createElement('div'); d.style.cssText = 'position:fixed;z-index:99999;width:9px;height:9px;left:' + (r.right - 9) + 'px;top:' + (r.bottom - 14) + 'px'; document.body.append(d); const m = ${MEASURE}; d.remove(); return m })()`))

    // (d) the second window follows the first, and the first the second. That window draws no flare card.
    const x = async (w, name) => click(w, (await w.evaluate(MEASURE)).xs.find((e) => e.name === `Close: ${name}`).box)
    const follows = (w, what, up) => until(w, what, `JSON.stringify(${UP}) === ${JSON.stringify(JSON.stringify(up))}`, 5000).then(() => say(`${what}: ${up.join(', ')} up, no reload`), (e) => red(e.message))
    await x(p, 'Proton event')
    const two = await second(p, 'operatemap', { w: 900, h: 700 })
    await until(two, 'the second window’s cards', `${UP}.length + ${CLOSED} === 3`); await sleep(1200)
    same('second window: the card closed in the first is closed there', [await two.evaluate(UP), await two.evaluate(CLOSED)], [['Aurora', 'Storm watch'], 1])
    check('second window', await two.evaluate(MEASURE)); await shot(two, 'second')
    await x(two, 'Storm watch')
    await follows(p, 'the first window follows a close in the second', ['Solar flare', 'Aurora'])
    await click(two, (await two.evaluate(MEASURE)).button.box)
    await follows(p, 'the first window follows a bring-back in the second', EVERY)
    await x(p, 'Aurora')
    await follows(two, 'the second window follows a close in the first', ['Proton event', 'Storm watch'])
    await two.close()

    // (c) kept over a reload; a stronger flare opens its card, and only that, with no reload.
    await closeAll(p)
    await p.call('Page.reload', {}); await pickFlat(p); await until(p, 'the cards after a reload', all4); await sleep(1200)
    same('after a reload: still closed', [await p.evaluate(UP), await p.evaluate(CLOSED)], [[], 4])
    await p.evaluate(`window.__sameLoad = 1; localStorage.setItem('probe.wx', '{"x":3.3e-4}'); 1`)
    await until(p, 'a stronger flare to open its card', `${UP}.length`, 100_000)
    same('a stronger flare, no reload', [await p.evaluate(UP), await p.evaluate(CLOSED), await p.evaluate('window.__sameLoad')], [['Solar flare'], 3, 1])
    await shot(p, 'flat-flare-back')
    await p.close()
  }

  // (a) on a map too narrow for the cards beside its panels: two of them and "+N more" (that window draws no flare card).
  {
    const p = await open('connect', NARROW, { 'nexus.connect.intents': intents() })
    await p.call('Page.navigate', { url: `${app.origin}/?panel=operatemap` })
    await until(p, 'two cards and the rest behind "+N more"', `${UP}.length === 2 && ${MORE} === 1`); await sleep(1200)
    check('a narrow window, all up', await p.evaluate(MEASURE)); await shot(p, 'narrow-up')
    await click(p, await p.evaluate(`(() => { const r = ${STACK}.querySelector('.wx-chip-more').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })()`))
    await until(p, 'the list of the rest', `document.querySelector('.wx-more-list .wx-card-x')`, 5000); await sleep(400)
    // Under the open list the cards on the map take no press, by design: the list's own is judged.
    const l = await p.evaluate(MEASURE); l.xs = l.xs.filter((e) => e.name === 'Close: Storm watch'); l.button = null
    same('the list', l.xs.length, 1); check('the list', l); await shot(p, 'narrow-list')
    await click(p, l.xs[0].box)
    await until(p, 'the emptied list closed', `!document.querySelector('[role=dialog]')`, 5000); await sleep(300)
    same('keyboard: after the last card in the list', (await p.evaluate(FOCUS)).split('|')[0], 'wx-closed')
    check('a narrow window, one closed', await p.evaluate(MEASURE)); await shot(p, 'narrow-one')
    await p.close()
  }

  // (a) on 3D: the spots behind the cards.
  {
    const p = await open('connect', FHD, { 'nexus.connect.intents': intents({ map: '3d' }) })
    await until(p, 'four cards', all4); await until(p, 'the globe', `document.querySelectorAll('.globe3d-spot').length > 5 && document.querySelector('.globe3d-own')?.__tag`); await sleep(3500)
    const m = check('3D 1920×1080, all up', await p.evaluate(MEASURE)); await shot(p, '3d-up')
    if (!m?.spots) red('3D: no spot stood behind the cards, so nothing was shown')
    // CONTROL: the spots in the page's own stacking again, one of them where the first X is.
    caught('spots over the cards', await p.evaluate(`(() => { const s = document.querySelector('.globe3d-wrap .scene-container'), k = [...document.querySelectorAll('.globe3d-spot')].find((e) => e.getClientRects().length), x = ${STACK}.querySelector('.wx-card-x').getBoundingClientRect(), r = k.getBoundingClientRect(), was = k.style.transform; s.style.isolation = 'auto'; k.style.transform = was + ' translate(' + (x.left + 8 - r.left) + 'px,' + (x.top + 8 - r.top) + 'px)'; const m = ${MEASURE}; s.style.isolation = ''; k.style.transform = was; return m })()`))
    await closeAll(p); await sleep(800)
    check('3D 1920×1080, all closed', await p.evaluate(MEASURE)); same('3D: closed', await p.evaluate(CLOSED), 4); await shot(p, '3d-closed')
    await p.close()
  }

  // (e) beside FT.
  {
    const p = await open('operate', UWQHD, { 'nexus.dashrail.sections': JSON.stringify({ operate: true }), 'nexus.stage.board': 'conditions', 'nexus.connect.intents': intents() })
    await until(p, 'the cards beside FT', `${UP}.length`); await sleep(2500)
    const STOP = `[...document.querySelectorAll('button')].filter((e) => e.getClientRects().length && /^stop tx/i.test(e.textContent.trim())).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, e.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2))] })`
    const was = await p.evaluate(STOP)
    check('beside FT, all up', await p.evaluate(MEASURE)); await shot(p, 'stage-up')
    await closeAll(p); await sleep(800)
    check('beside FT, all closed', await p.evaluate(MEASURE)); await shot(p, 'stage-closed')
    if (!was.length || was.some((s) => !s[4])) red(`Stop TX is not there to press: ${JSON.stringify(was)}`)
    same('Stop TX as the cards close', await p.evaluate(STOP), was)
    await p.close()
  }
} catch (e) {
  red(e.message)
} finally {
  await app.stop()
}
console.log(reds.length ? `wxcards: ${reds.length} red` : 'wxcards: every check held')
process.exit(reds.length ? 1 : 0)
