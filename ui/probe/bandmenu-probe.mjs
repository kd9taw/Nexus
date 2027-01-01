// The band menu opens straight below its button, on every screen, in real Chrome:
// `scripts/browser-probe --desktop bandmenu`.
//
// THE PROMISE (components/BandMenu, the operator's ruling of 2026-12-27; FT's band menu had it since 2026-12-05): the band
// list drops directly below the button that opened it, lined up with its left edge, also where it then covers Stop TX.
// On SSTV it stood far to the right of its button, moved there to keep clear of Stop TX. The REAL app is served
// (realapp.mjs) with a full band plan, and on every screen that draws a band menu (FT, Tempo, RTTY, PSK, JTTY, SSTV, JS8,
// Phone, CW, the shell's bar over the Logbook, and FT's own window) the menu is opened with
// a real click and held to:
//   1. ITS PLACE: its top GAP px under the button's foot and its left edge on the button's, unless the window's right
//      edge needs it moved left; no translate and no pointer from the fit that keeps the other menus clear;
//   2. INSIDE THE WINDOW, and where it is longer than the room there it scrolls inside itself to its last row.
// At the floor, 1080p and 1440p; under the floor (780×438); and at the floor and 1080p in German and Russian with the
// larger text. And at the floor with THE BUTTON LOW (planted at 62 % of the window's height, where a radio line moved
// under a tall waterfall stands; not on the Logbook, whose button is the shell's bar's): there is more room above it than below, and the list still opens below.
// With THE BUTTON AT THE FOOT (planted with less than two rows of room under it), at the floor and under it, the list opens
// ABOVE its button instead, with all the height there: whole where it fits, never two rows of it.
//   3. ESC IS STILL THE STOP: the menu open, a transmission starts: the menu stays where it is. One press of Esc closes it
//      AND makes the same stop calls one press makes with no menu open (never none); Stop TX is then on top at its centre
//      and on a 9 × 5 grid, and one click on it stops. A press outside closes the menu too.
//   4. THE TICKED BAND IS IN SIGHT as the list opens. Measured with the radio on the last band of the list (23 cm) wherever
//      a list has to scroll; only the list itself has scrolled, nothing else on the page, and the keyboard is on the list.
//   5. A PRESS ON A HEADING (Phone and CW draw none: on the gap round the rows) CLOSES THE LIST, and picks and stops nothing: pressed again, the same spot is what stands
//      under it.
//   6. NO SCROLL BAR AND NO DEAD SPOT. The list may stand over Stop TX, and a press on a scroll bar does nothing, however
//      often. So it draws none (also where only the older ::-webkit-scrollbar rule is read), and real presses down the
//      strip where one would stand each close the list. On FT, SSTV and Phone, in German and Russian with the larger
//      text (at the floor with the button low, and at 1092×614, 910×512 and 780×438), a GRID OF PRESSES over the whole list:
//      each is on a band, which it picks, or closes the list and picks nothing; never does one leave it open. And the
//      list still scrolls by wheel, finger, arrow key, End, Home and typing.
//   7. RADEV2'S CHANNELS (the screen "Phone, RADEV2": Phone with that mode, as its station answers it). They stand under
//      their bands, so the list is the longest there is; every check above is held with them, and at the floor with the
//      large text as well. The ticked channel is in sight as the list opens, also on the last one of the list
//      (28.720); every row's words are whole, in every language; and a real press on a locked row closes the list and asks
//      for nothing, while one on a free channel is one tune.
// APRS has no band menu (its channel list is the system's own select): held to drawing none, so one added later is
// added here.
//
// THE CONTROL, every run and on every screen: the open menu pushed 60 px right must be red by check 1.
//
// BANDMENU_GRID=16 presses every 16 px down the list (48 by itself). BANDMENU_ONLY=sstv,cw runs those screens alone (exit 3, never a PASS). BANDMENU_SHOTS=<folder> writes a picture of
// each screen at 1080p with its menu open.
//
// exit: 0 every case holds · 1 a red, or the control could not fail · 2 a screen never drew · 3 a partial run, green
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pool, sleep, startApp } from './realapp.mjs'
import { BELOW_FLOOR, FHD, FLOOR, FLOOR_125, FLOOR_150, QHD } from './sizes.mjs'

const GAP = 4
const EDGE = 8
/** [name, route]. `popout` is FT's own window. */
const RADEV2 = 'phone-radev2'
const SCREENS = [['FT', 'operate'], ['Tempo', 'chat'], ['RTTY', 'rtty'], ['PSK', 'psk'], ['JTTY', 'jtty'], ['SSTV', 'sstv'], ['JS8', 'js8'], ['Phone', 'phone'], ['Phone, RADEV2', RADEV2], ['CW', 'cw'], ['Logbook', 'logbook'], ['FT window', 'popout']]
const ONLY = process.env.BANDMENU_ONLY?.split(',') ?? null
const RUN = SCREENS.filter(([, r]) => !ONLY || ONLY.includes(r))
/** The screens the grid of presses runs on, and its step down the list. */
const GRID_SCREENS = ['operate', 'sstv', 'phone', RADEV2]
const GRID_PX = Number(process.env.BANDMENU_GRID ?? 48)
const SHOTS = process.env.BANDMENU_SHOTS
const PIN = { 'nexus-ui-scale-mode': '100' }
const LARGE = { ...PIN, 'nexus-text-size': 'larger' }
/** The radio on the list's last band. */
const LAST_BAND = { 'probe.radio': JSON.stringify({ dialMhz: 1296.174, band: '23cm' }) }
/** Where a planted button's top stands, in window px (FT's own window draws the app at a zoom, so the plant is set by measure): `low`, more room above it than below; `foot`, less than two rows of room below it. */
const PLANTS = { low: (h) => h * 0.62, foot: (h) => h - 80 }
const CASES = [
  [FLOOR, PIN, 'en'], [FHD, PIN, 'en'], [QHD, PIN, 'en'], [BELOW_FLOOR, PIN, 'en', '', LAST_BAND],
  [FLOOR, LARGE, 'de'], [FLOOR, LARGE, 'ru'], [FHD, LARGE, 'de'], [FHD, LARGE, 'ru'],
  [FLOOR, PIN, 'en', 'low', LAST_BAND], [FLOOR, PIN, 'en', 'foot'], [BELOW_FLOOR, PIN, 'en', 'foot', LAST_BAND],
]
/** On RADEV2's last channel, and the radio's own text sizes beside the cases' normal and larger. */
const ON_2872 = { 'probe.radio': JSON.stringify({ dialMhz: 28.72, band: '10m' }) }
const RADEV2_CASES = [...['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant'].map((lang) => [FLOOR, { ...PIN, 'nexus-text-size': 'large' }, lang, '', ON_2872]), [FLOOR, PIN, 'en', '', ON_2872]]
const GRID_CASES = ['de', 'ru'].flatMap((lang) => [[FLOOR, LARGE, lang, 'low'], [FLOOR_125, LARGE, lang], [FLOOR_150, LARGE, lang], [BELOW_FLOOR, LARGE, lang]])

// The band plan as the app ships FT8's, so the list is as long as an operator's; the stops counted; a snapshot
// pushed to a window as it opens (FT's own waits for one) and again when it changes, so a transmission can start under an open menu.
const STUB = `
const __PLAN = ([['160m', 1.84, 'HF'], ['80m', 3.573, 'HF'], ['60m', 5.3715, 'HF'], ['40m', 7.074, 'HF'], ['30m', 10.136, 'HF'], ['20m', 14.074, 'HF'], ['17m', 18.1, 'HF'], ['15m', 21.074, 'HF'], ['12m', 24.915, 'HF'], ['10m', 28.074, 'HF'], ['6m', 50.313, 'VHF'], ['4m', 70.154, 'VHF'], ['2m', 144.174, 'VHF'], ['70cm', 432.065, 'UHF'], ['33cm', 902.065, 'UHF'], ['23cm', 1296.174, 'UHF']] as [string, number, string][])
  .map(([band, dialMhz, group]) => ({ band, label: band.replace(/(c?m)$/, ' $1') + ' · FT8', dialMhz, mode: 'USB', group, note: '' }))
${['getBandPlan', 'getLicensedBandPlan'].map((n) => `export async function ${n}(): Promise<any> { return __PLAN }`).join('\n')}
Object.defineProperty(snapshot, 'freedvNative', { get: () => { const made = localStorage.getItem('probe.freedv'); return made ? JSON.parse(made) : undefined }, enumerable: true })
const __stops: Record<string, number> = {}
;(globalThis as any).__stops = () => ({ ...__stops })
const __stop = (n: string, r: any) => { __stops[n] = (__stops[n] ?? 0) + 1; return r }
export async function haltTx(): Promise<any> { return __stop('haltTx', snapshot) }
export async function stopCw(): Promise<any> { return __stop('stopCw', snapshot) }
export async function rttyStop(): Promise<any> { return __stop('rttyStop', rtty) }
export async function pskStop(): Promise<any> { return __stop('pskStop', psk) }
export async function jttyStop(): Promise<any> { return __stop('jttyStop', jtty) }
${['setFrequency', 'sstvTune', 'pickBand'].map((n) => `export async function ${n}(): Promise<any> { return __stop('${n}', snapshot) }`).join('\n')}
const __subs: ((s: any) => void)[] = []
;(globalThis as any).__transmit = (on: boolean) => { snapshot.radio = { ...snapshot.radio, transmitting: on }; __subs.forEach((f) => f({ ...snapshot })); return __subs.length }
export function subscribeSnapshot(fn: (s: any) => void): () => void { __subs.push(fn); setTimeout(() => fn({ ...snapshot }), 0); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }
`

const TRIGGER = `[...document.querySelectorAll('button.band-menu-trigger')].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null && !e.disabled)`
const STOP = `[...document.querySelectorAll('[data-stop-control="stop-tx"]')].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null)`
/** The button's centre once it is drawn, on top there. */
const AT = `(() => { const b = ${TRIGGER}; if (!b) return null; const q = b.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2, t = document.elementFromPoint(x, y); return t && b.contains(t) ? [x, y] : null })()`
/** The open band menu against its button, and what it covers of Stop TX. */
const MENU = `(() => {
  const m = document.querySelector('[role="menu"].band-menu')
  if (!m) return null
  const b = document.getElementById(m.getAttribute('aria-labelledby')), s = ${STOP}
  const box = (e) => { const q = e.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom } }
  const mb = box(m), sb = s ? box(s) : null
  return { button: b ? box(b) : null, menu: mb, w: innerWidth, h: innerHeight, zoom: getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom').trim(),
    rows: m.querySelectorAll('[role="menuitemradio"]').length, side: m.getAttribute('data-side'), over: m.hasAttribute('data-over-stops'),
    moved: (m.style.translate || '') + (m.parentElement.style.translate || ''), pointer: !!document.querySelector('.ui-menu-pointer'),
    scrolls: m.scrollHeight - m.clientHeight, whole: m.scrollHeight + m.offsetHeight - m.clientHeight, focused: m.contains(document.activeElement),
    ticked: (() => { const c = [...m.querySelectorAll('[aria-checked="true"]')].at(-1)?.getBoundingClientRect(); return c ? { t: c.top, b: c.bottom } : null })(), onStop: !!sb && mb.l < sb.r && mb.r > sb.l && mb.t < sb.b && mb.b > sb.t }
})()`
/** Whether the last row can be scrolled into the menu's own box. */
const LAST = `(() => { const m = document.querySelector('[role="menu"].band-menu'); const was = m.scrollTop; m.scrollTop = m.scrollHeight; const r = [...m.querySelectorAll('[role="menuitemradio"]')].at(-1).getBoundingClientRect(), q = m.getBoundingClientRect(); m.scrollTop = was; return r.top >= q.top - 0.5 && r.bottom <= q.bottom + 0.5 })()`
/** RADEV2's rows of the open list: how many, how many locked, the ones whose words are cut, run together or pass the list's edge. */
const CHANNELS = `(() => { const m = document.querySelector('[role="menu"].band-menu'), all = [...m.querySelectorAll('.band-menu-channel')], q = m.getBoundingClientRect()
  const box = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }
  const bad = all.filter((r) => { const own = r.getBoundingClientRect(), [a, b] = [...r.children].map(box); return own.right > q.right + 0.5 || a.right > own.right || (b && (b.left < a.right + 4 || b.right > own.right + 0.5 || b.height > a.height * 1.8)) }).map((r) => r.textContent)
  return { n: all.length, locked: all.filter((r) => r.hasAttribute('data-disabled')).length, bad, ticked: [...m.querySelectorAll('[aria-checked="true"]')].at(-1)?.querySelector('.band-menu-label').textContent } })()`
/** The middle of the first channel row in sight, locked or free. */
const CHANNEL_AT = (locked) => `(() => { const m = document.querySelector('[role="menu"].band-menu'), q = m.getBoundingClientRect(); for (const r of m.querySelectorAll('.band-menu-channel')) { if (r.hasAttribute('data-disabled') !== ${locked} || r.getAttribute('aria-checked') === 'true') continue; r.scrollIntoView({ block: 'nearest' }); const b = r.getBoundingClientRect(); if (b.top >= q.top && b.bottom <= q.bottom) return [b.left + b.width / 2, b.top + b.height / 2] } return null })()`
/** Every scrolled box of the page but the menu, as words: opening the menu must leave them as they were. */
const SCROLLED = `[document.scrollingElement, ...document.querySelectorAll('body *')].filter((e) => (e.scrollTop || e.scrollLeft) && !e.closest('[role="menu"]')).map((e) => e.className + ' ' + e.scrollTop + ',' + e.scrollLeft).join('; ')`
/** A point of the menu on no row (its first heading, or the gap at its left edge). */
const HEADING = `(() => { const m = document.querySelector('.band-menu'), h = m.querySelector('.band-menu-group'), q = (h ?? m).getBoundingClientRect(), x = h ? q.left + q.width / 2 : q.left + 3, y = q.top + q.height / 2, t = document.elementFromPoint(x, y); return t && m.contains(t) && !t.closest('[role^="menuitem"]') ? [x, y] : null })()`
/** The width of the list's scroll bar in px: as it is drawn, and with `scrollbar-width` put aside, as an engine without it draws it. */
const BAR = `(() => { const m = document.querySelector('.band-menu'), w = () => { const c = getComputedStyle(m); return m.offsetWidth - m.clientWidth - parseFloat(c.borderLeftWidth) - parseFloat(c.borderRightWidth) }, now = w(); m.style.scrollbarWidth = 'auto'; const old = w(); m.style.scrollbarWidth = ''; return { now, old } })()`
/** The open list once it stands still, by the page's own frames: its box and how far it is scrolled. */
const STILL = `(async () => { let was = ''; for (let i = 0; i < 240; i++) { await new Promise((r) => requestAnimationFrame(r)); const m = document.querySelector('[role="menu"].band-menu'); if (!m || !m.contains(document.activeElement)) continue; const q = m.getBoundingClientRect(), now = [q.left, q.top, q.right, q.bottom, m.scrollTop]; if (q.width && String(now) === was) return now; was = String(now) } return null })()`
/** What stands at a point: a band row (`ticked` or not), the QO-100 row (it opens Satellites, not a band), the list between its rows, or something else. */
const HIT = (x, y) => `(() => { const m = document.querySelector('[role="menu"].band-menu'), t = document.elementFromPoint(${x}, ${y}); if (!t || !m.contains(t)) return 'outside'; const r = t.closest('[role="menuitemradio"]'); return r?.textContent.includes('QO-100') ? 'satellite' : r ? (r.getAttribute('aria-checked') === 'true' ? 'ticked' : 'row') : 'gap' })()`
/** How far the list is scrolled, how far it can be, and the row the keyboard is on: its place in the list, its name, and whether it is in sight. */
const AWAY = `(() => { const m = document.querySelector('[role="menu"].band-menu'); if (!m) return null; const rows = [...m.querySelectorAll('[role="menuitemradio"]')], i = rows.indexOf(document.activeElement), q = m.getBoundingClientRect(), r = rows[i]?.getBoundingClientRect(); return { top: m.scrollTop, end: m.scrollHeight - m.clientHeight, i, n: rows.length, name: rows[i]?.textContent ?? '', seen: !!r && r.top >= q.top - 0.5 && r.bottom <= q.bottom + 0.5 } })()`
/** Stop TX's own points of the 9 × 5 grid and its centre. */
const WHOLE = `(() => { const b = ${STOP}; if (!b) return null; const q = b.getBoundingClientRect(); const pts = [[q.left + q.width / 2, q.top + q.height / 2]]
  for (let j = 1; j <= 5; j++) for (let i = 1; i <= 9; i++) pts.push([q.left + (q.width * i) / 10, q.top + (q.height * j) / 6])
  return { lost: pts.filter(([x, y]) => { const t = document.elementFromPoint(x, y); return !(t && b.contains(t)) }).length, at: pts[0] } })()`

/** What is wrong with the open menu's place, as words. */
function placeFaults(m, above = false) {
  if (!m) return ['the band menu did not open']
  if (!m.button) return ['the menu names no button']
  const out = [], n = (v) => Math.round(v * 10) / 10
  if (above) {
    if (Math.abs(m.button.t - m.menu.b - GAP) > 1.5) out.push(`its foot is at ${n(m.menu.b)}, its button's top at ${n(m.button.t)}`)
    const room = Math.min(m.whole, m.button.t - GAP - EDGE)
    if (m.menu.b - m.menu.t < room - 1.5) out.push(`it is ${n(m.menu.b - m.menu.t)} px tall with room for ${n(room)} above its button`)
  } else if (Math.abs(m.menu.t - m.button.b - GAP) > 1.5) out.push(`its top is at ${n(m.menu.t)}, its button's foot at ${n(m.button.b)}`)
  const atEdge = m.menu.l < m.button.l && Math.abs(m.menu.r - (m.w - EDGE)) <= 1.5
  if (Math.abs(m.menu.l - m.button.l) > 1.5 && !atEdge) out.push(`its left edge is at ${n(m.menu.l)}, its button's at ${n(m.button.l)}`)
  if (m.menu.l < -0.5 || m.menu.t < -0.5 || m.menu.r > m.w + 0.5 || m.menu.b > m.h + 0.5) out.push(`it runs outside the window (${n(m.menu.l)}, ${n(m.menu.t)} to ${n(m.menu.r)}, ${n(m.menu.b)} in ${m.w}×${m.h})`)
  if (m.moved) out.push(`the fit moved it (${m.moved})`)
  if (m.pointer) out.push('it carries a pointer')
  if (!m.ticked) out.push('no band is ticked, so its place was not measured')
  else if (m.ticked.t < m.menu.t - 0.5 || m.ticked.b > m.menu.b + 0.5) out.push(`its ticked band is out of sight (${n(m.ticked.t)} to ${n(m.ticked.b)} in a list from ${n(m.menu.t)} to ${n(m.menu.b)})`)
  if (!m.focused) out.push('the keyboard is not on it')
  if (m.rows < 8) out.push(`only ${m.rows} rows, too few to measure`)
  return out
}

let code = 0, ran = 0, covering = 0, scrolled = 0, strips = 0, pressed = 0, grids = 0, never = 0
const red = (msg) => { console.error(`bandmenu-probe: RED ${msg}`); code = code || 1 }
const escSaid = []
const app = await startApp('bandmenu', { stub: STUB })
const kit = await app.server.ssrLoadModule('/src/components/freedvNative.testkit.ts')
const freedv = () => ({ 'probe.freedv': JSON.stringify({ ...kit.idleFreedv(Math.floor(Date.now() / 1000)), refusal: 'notYet' }) })
const click = async (p, [x, y]) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }) }
const esc = async (p) => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(400) }
const closed = (p) => p.evaluate(`document.querySelector('[role="menu"]') == null`)
/** The stop calls `act` makes, as words. */
const stopsOf = async (p, act) => {
  const a = await p.evaluate('__stops()')
  await act()
  const b = await p.evaluate('__stops()')
  return Object.keys(b).filter((k) => b[k] !== (a[k] ?? 0)).sort().map((k) => `${k} ×${b[k] - (a[k] ?? 0)}`).join(', ') || 'none'
}

async function openMenu(p) {
  const at = await app.settle(p, AT)
  if (!at) return console.log('bandmenu-probe: the button is not on top: ' + (await p.evaluate(`(() => { const b = ${TRIGGER}; if (!b) return 'none'; const q = b.getBoundingClientRect(); const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return [q.left, q.top, q.width, q.height].map(Math.round) + ' under ' + (t ? t.tagName + '.' + t.className : 'nothing') })()`))), null
  await click(p, at)
  return app.settle(p, MENU, 12)
}

/** One real press at `at` on the open list, which must close it; what else it did is held to what stands there. Opens the list again. */
async function pressOne(p, tag, [x, y]) {
  const hit = await p.evaluate(HIT(x, y))
  const did = await stopsOf(p, async () => { await click(p, [x, y]); for (let i = 0; i < 20 && !(await closed(p)); i++) await sleep(25); await sleep(40) })
  const where = `(${Math.round(x)}, ${Math.round(y)}), ${hit === 'gap' ? 'on no row' : `on ${hit}`},`
  if (!(await closed(p))) { red(`${tag}: a press at ${where} left the list open`); await esc(p) }
  else if (hit === 'row' && !/^(setFrequency|sstvTune|pickBand) ×1$/.test(did)) red(`${tag}: a press at ${where} made the calls ${did}`)
  else if (hit === 'gap' && did !== 'none') red(`${tag}: a press at ${where} made the calls ${did}`)
  pressed += 1
  const at = await app.settle(p, AT, 40, 40)
  if (at) await click(p, at)
  const again = at && (await p.evaluate(STILL))
  if (!again) throw new Error(`the list did not open again after a press at ${where}`)
  return hit
}

/** Real presses over the whole list: its two edges, the strip a scroll bar would take, and between. */
async function grid(p, tag) {
  const [l, t, r, b] = await p.evaluate(STILL)
  const xs = [l + 1.5, l + (r - l) / 4, l + (r - l) / 2, l + ((r - l) * 3) / 4, r - 6, r - 1.5]
  const ys = [t + 1.5]
  for (let y = t + GRID_PX / 2; y < b - 10; y += GRID_PX) ys.push(y)
  ys.push(b - 1.5)
  const n = { row: 0, ticked: 0, gap: 0, outside: 0 }
  let satellite = null
  for (const y of ys) for (const x of xs) {
    // Phone's last row leaves the screen, so it is pressed once, after all the others.
    if ((await p.evaluate(HIT(x, y))) === 'satellite') { satellite = [x, y]; continue }
    const hit = await pressOne(p, tag, [x, y])
    n[hit] += 1
    // Only the rounded corners of the box are not the list: a press there is a press outside.
    if (hit === 'outside' && !((x < l + 3 || x > r - 3) && (y < t + 3 || y > b - 3))) red(`${tag}: at (${Math.round(x)}, ${Math.round(y)}) something else stands over the list`)
  }
  if (satellite) {
    const did = await stopsOf(p, async () => { await click(p, satellite); await sleep(400) })
    if (!(await closed(p)) || did !== 'none') red(`${tag}: a press on the QO-100 row made the calls ${did} and left the list ${(await closed(p)) ? 'closed' : 'open'}`)
  }
  if (!n.row || !n.gap) red(`${tag}: the grid met ${n.row} rows and ${n.gap} gaps, so it did not measure both`)
  grids += 1
  console.log(`bandmenu-probe: ${tag}: ${xs.length} × ${ys.length} presses: ${n.row} on a band, ${n.ticked} on the ticked one, ${n.gap} on no row, ${n.outside} at a rounded corner${satellite ? ', 1 on the QO-100 row' : ''}`)
}

/** Every way to scroll the open list. */
async function scrollWays(p, tag) {
  const [l, t, r, b] = await p.evaluate(STILL)
  const x = (l + r) / 2, y = (t + b) / 2
  const key = async (k, text) => { await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: text ? `Digit${k}` : k, windowsVirtualKeyCode: { End: 35, Home: 36, ArrowDown: 40, ArrowUp: 38 }[k] ?? k.charCodeAt(0), ...(text ? { text: k } : {}) }); await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: k }); await sleep(250); return p.evaluate(AWAY) }
  const wheel = async (deltaY) => { await p.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY }); await sleep(400); return p.evaluate(AWAY) }
  const bad = (what, m) => red(`${tag}: ${what} did not scroll the list as it should (${JSON.stringify(m)})`)
  let m = await wheel(-3000)
  if (m?.top !== 0) bad('the wheel up', m)
  m = await wheel(3000)
  if (!m || m.end < 2 || m.top < m.end - 1) bad('the wheel down', m)
  await p.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  await p.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: t + 20 }] })
  for (let to = t + 30; to <= b - 20; to += 10) { await p.call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: to }] }); await sleep(16) }
  await p.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(400)
  const f = await p.evaluate(AWAY)
  await p.call('Emulation.setTouchEmulationEnabled', { enabled: false })
  if (!f || f.top > m.top - 10) bad('a finger', f)
  m = await key('Home')
  if (!m || m.i !== 0 || !m.seen) bad('Home', m)
  m = await key('End')
  if (!m || m.i !== m.n - 1 || !m.seen) bad('End', m)
  const up = []
  for (let i = 1; i < (m?.n ?? 0); i++) { m = await key('ArrowUp'); up.push(m?.seen) }
  if (!m || m.i !== 0 || up.includes(false)) bad('the arrow keys', m)
  await key('End')
  m = await key('6', true)
  if (!m || !m.name.startsWith('6') || !m.seen) bad('typing 6', m)
}

async function one([name, route], [size, scale, lang, plant, radio], pressGrid = false) {
  const tag = `${name} at ${size.name}${scale === LARGE ? ', larger text' : ''}${lang === 'en' ? '' : `, ${lang}`}${plant ? `, its button ${plant === 'low' ? 'low' : 'at the foot'}` : ''}${radio === ON_2872 ? ', on 28.720' : radio ? ', on 23 cm' : ''}`
  const seen = { 'nexus.features.wizardSeen': '1', 'nexus.shell.movedSeen': '1', 'nexus.shell.osnSeen': '1', 'nexus.shell.lookSeen': '1', 'nexus.shell.welcomeSeen': '1' }
  const p = await app.openPage(route === 'popout' ? 'operate' : route === RADEV2 ? 'phone' : route, size, { ...seen, ...scale, ...radio, ...(route === RADEV2 && freedv()), 'nexus.locale': lang })
  const shot = async (file) => { if (SHOTS) await writeFile(join(SHOTS, `${file}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64')) }
  try {
    if (route === 'popout') await p.call('Page.navigate', { url: `${app.origin}/?panel=operate` })
    if (!(await app.settle(p, AT))) { console.error(`bandmenu-probe: ${tag}: no band menu button was drawn`); await shot(`${route}-never`); never += 1; return }
    await sleep(800)
    if (plant) await p.evaluate(`(() => { const b = ${TRIGGER}; b.style.cssText += '; position: fixed; z-index: 60; top: 100px; left: 40px'; for (let e = b.parentElement; e && e !== document.body; e = e.parentElement) { if (getComputedStyle(e).position === 'static') e.style.position = 'relative'; e.style.overflow = 'visible'; e.style.contain = 'none'; e.style.zIndex = 60 } b.style.top = ${PLANTS[plant](size.h)} * 100 / b.getBoundingClientRect().top + 'px'; return 1 })()`)
    const before = await p.evaluate(SCROLLED)
    const m = await openMenu(p)
    const after = await p.evaluate(SCROLLED)
    if (!m) await shot(`${route}-failed`)
    const faults = placeFaults(m, plant === 'foot')
    if (after !== before) faults.push(`something else scrolled as it opened: "${before}" became "${after}"`)
    if (m?.scrolls > 1) { scrolled += 1; if (!(await p.evaluate(LAST))) faults.push('its last row cannot be scrolled into sight') }
    if (m?.onStop) covering += 1
    if (plant === 'foot' && m?.button && m.h - m.button.b - GAP - EDGE >= 72) faults.push('the plant left two rows of room under the button, so nothing was measured')
    if ((plant === 'low' || route === 'logbook') && radio && !(m?.scrolls > 1)) faults.push('the list does not scroll, so whether the ticked band is brought into sight was not measured')
    if (plant && m?.button && m.button.t < m.h / 2) faults.push('the plant did not put the button low, so nothing was measured')
    const px = (b) => b && [b.l, b.t, b.r, b.b].map(Math.round).join(',')
    console.log(`bandmenu-probe: ${tag} (zoom ${m?.zoom}): button ${px(m?.button)} menu ${px(m?.menu)} ${m?.rows} rows${m?.scrolls > 1 ? ', scrolls' : ''}${m?.onStop ? ', over Stop TX' : ''}`)
    if (size === FHD && lang === 'en') await shot(route)
    ran += 1
    for (const f of faults) red(`${tag}: ${f}`)
    if (m) {
      const bar = await p.evaluate(BAR)
      if (bar.now > 0.5) red(`${tag}: the list draws a scroll bar of ${bar.now} px`)
      if (bar.old > 0.5) red(`${tag}: an engine without scrollbar-width would draw a scroll bar of ${bar.old} px`)
    }
    if (route === RADEV2 && m) {
      const c = await p.evaluate(CHANNELS)
      if (c.n !== kit.channelsOf('General').length || !c.locked) red(`${tag}: ${c.n} channels, ${c.locked} locked`)
      if (c.bad.length) red(`${tag}: cut or run together: ${c.bad.join(' | ')}`)
      if (radio === ON_2872 && (c.ticked !== '28.720' || !(m.scrolls > 1))) red(`${tag}: ${c.ticked} is the last ticked row of a list that scrolls ${m.scrolls} px, so 28.720 was not measured`)
      if (!pressGrid) {
        for (const locked of [true, false]) {
          const at = await p.evaluate(CHANNEL_AT(locked))
          if (!at) { red(`${tag}: no ${locked ? 'locked' : 'free'} channel is in sight to press`); continue }
          const did = await stopsOf(p, async () => { await click(p, at); await sleep(300) })
          if (!(await closed(p)) || did !== (locked ? 'none' : 'setFrequency ×1')) red(`${tag}: a press on a ${locked ? 'locked' : 'free'} channel made the calls ${did} and left the list ${(await closed(p)) ? 'closed' : 'open'}`)
          await openMenu(p)
        }
      }
    }
    if (m?.scrolls > 1 && !pressGrid) {
      strips += 1
      for (const k of [0.25, 0.75]) await pressOne(p, tag, [m.menu.r - 6, m.menu.t + (m.menu.b - m.menu.t) * k])
    }
    if (pressGrid && m) {
      if (size === BELOW_FLOOR) { await scrollWays(p, tag); await esc(p); await openMenu(p) }
      if (!(m.scrolls > 1)) red(`${tag}: the list does not scroll, so the strip of a scroll bar was not measured`)
      await grid(p, tag)
      return
    }
    if (size !== FLOOR || scale !== PIN || plant || !m) return
    // The control, then check 3, at the floor.
    await p.evaluate(`(() => { document.querySelector('[role="menu"].band-menu').style.translate = '60px 0'; return 1 })()`)
    if (!placeFaults(await p.evaluate(MENU)).some((f) => f.startsWith('its left edge'))) red(`${tag}: CONTROL FAILED, a menu pushed 60 px right was not caught; check 1 cannot fail`)
    await p.evaluate(`(() => { document.querySelector('[role="menu"].band-menu').style.translate = ''; return 1 })()`)
    if (!(await p.evaluate('__transmit(true)'))) red(`${tag}: nothing listens to the snapshot, so no transmission started`)
    await sleep(500)
    const on = await p.evaluate(MENU)
    if (!on) red(`${tag}: the menu closed when a transmission started`)
    const withMenu = await stopsOf(p, () => esc(p))
    if (!(await closed(p))) red(`${tag}: one Esc did not close the menu`)
    const whole = await p.evaluate(WHOLE)
    if (!whole || whole.lost) red(`${tag}: after Esc Stop TX has ${whole ? `${whole.lost} of 46 points covered` : 'gone'}`)
    const without = await stopsOf(p, () => esc(p))
    escSaid.push(`${name}: ${withMenu}`)
    if (withMenu !== without) red(`${tag}: Esc with the menu open made the stop calls ${withMenu}, with none open ${without}`)
    if (withMenu === 'none' && route !== 'logbook') red(`${tag}: Esc with the menu open stopped nothing`)
    if (whole) {
      const pressed = await stopsOf(p, async () => { await click(p, whole.at); await sleep(400) })
      if (!/haltTx/.test(pressed)) red(`${tag}: a click on Stop TX after Esc made the calls ${pressed}`)
    }
    // A press outside, at the window's right end, level with the menu's middle.
    if (!(await openMenu(p))) return red(`${tag}: the menu did not open a second time`)
    await click(p, [size.w - 3, size.h - 3])
    await sleep(400)
    if (!(await closed(p))) red(`${tag}: a press outside did not close the menu`)
    if (!(await openMenu(p))) return red(`${tag}: the menu did not open a third time`)
    const heading = await p.evaluate(HEADING)
    if (!heading) return red(`${tag}: no heading or gap is in sight to press`)
    const did = await stopsOf(p, async () => { await click(p, heading); await sleep(400) })
    if (!(await closed(p))) red(`${tag}: a press on a heading or gap left the list open`)
    if (did !== 'none') red(`${tag}: a press on a heading or gap made the calls ${did}`)
  } catch (e) {
    red(`${tag}: ${e.message}`)
    await shot(`${route}-${size.w}-${lang}-threw`)
  } finally {
    await p.close()
  }
}

const jobs = [
  ...RUN.flatMap((s) => CASES.filter((c) => !(c[3] && s[1] === 'logbook')).map((c) => () => one(s, c))),
  ...RUN.filter(([, r]) => r === RADEV2).flatMap((s) => RADEV2_CASES.map((c) => () => one(s, c))),
  ...RUN.filter(([, r]) => GRID_SCREENS.includes(r)).flatMap((s) => GRID_CASES.map((c) => () => one(s, c, true))),
]
try {
  await pool(jobs, 3)
  if (!ONLY) {
    const p = await app.openPage('aprs', FHD, PIN)
    const drew = await app.settle(p, `(() => { const s = ${STOP}; return s ? { menus: ${TRIGGER} ? 1 : 0 } : null })()`)
    if (!drew) { console.error('bandmenu-probe: APRS never drew'); never += 1 }
    else if (drew.menus) red('APRS draws a band menu: add it to SCREENS')
    await p.close()
  }
  console.log(`bandmenu-probe: one Esc with the menu open and an over on the air: ${escSaid.sort().join('; ')}`)
  if (!covering) red('no list stood over Stop TX in any case, so the ruling was never exercised')
  if (!scrolled && !ONLY) red('no list was longer than its room, so its scroll was never measured')
  if (!strips) red('no list was pressed where a scroll bar would stand')
  if (!grids && !ONLY) red('no grid of presses ran')
  if (never) code = 2
  if (code === 0 && ONLY) code = 3
  console.log(`bandmenu-probe: ${code === 0 ? 'PASS' : code === 3 ? 'PARTIAL, green' : 'NOT GREEN'}: ${ran} of ${jobs.length} cases on ${RUN.map(([n]) => n).join(', ')}; ${covering} lists stood over Stop TX, ${scrolled} scrolled inside themselves, ${pressed} presses on open lists, ${grids} grids`)
} finally {
  await app.stop()
}
process.exitCode = code
