// THE PROMPT TO LOG, DRAGGED (#661), in the real app in real Chrome with a real mouse:
// `scripts/browser-probe --desktop logmove`.
//
// "Log this QSO?" is dragged by its heading. On every cockpit, at 1366×768 at the OS's 175 % (the smallest window),
// 1366×768, and 1920×1080 with the app's own scale up, a contact waiting and the keyboard in the Comment box:
//   FOLLOWS  dragged sideways in the open it moves by the pointer's own distance;
//   CLEAR    dragged to the middle of every Stop TX, PTT, TX strip and dock on the screen, and off each corner of the
//            window, it stands clear at every step of the drag and when dropped: its box and its edge handle meet no
//            transmit surface, nothing of it is at any point of a 5 × 3 grid over a stop control or PTT, it is wholly
//            inside the window, and its Log button is on screen and topmost;
//   KEPT     the next prompt opens where the last one was left, and the Comment box kept the keyboard through it all;
//   GROWS    a field that makes it 400 px taller leaves it clear;
//   KEYED    so does the cockpit going on the air with the prompt open;
//   NO FRAME no frame is painted with it over a transmit surface while the window, the text size or the app's scale
//            changes under it (at 1366×768);
//   SMALLER  so does the window shrinking to 780×438 with the prompt open, and a prompt opened there with a place saved
//            on a far bigger window;
//   BACK     a double-click on the heading puts it where it stood before it was ever dragged.
// CONTROLS, on FT and Phone at 1366×768: the card held over Stop TX, and over PTT, must be caught by CLEAR's own reading
// and by NO FRAME's.
//
// The surfaces are named here, not read from the app's list, so a surface dropped from that list is a red.
// LOGMOVE_VIEWS=FT,Phone narrows it. LOGMOVE_SHOTS=<dir> saves pictures.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pool, sleep, startApp } from './realapp.mjs'
import { BELOW_FLOOR, FHD, LAPTOP } from './sizes.mjs'
import { VIEWS } from './stopvisible-views.mjs'

const STUB = `
const subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; subs.forEach((f) => f(s)); return subs.length }
export function subscribeSnapshot(fn: any): () => void { subs.push(fn); return () => { const i = subs.indexOf(fn); if (i >= 0) subs.splice(i, 1) } }
export async function discardPendingLog(): Promise<any> { snapshot.pendingLog = null; return { ...snapshot } }
`
const PENDING = { call: 'IA5X', grid: 'JN52', band: '20m', mode: 'FT8', rstSent: '-12', rstRcvd: '-09', comment: null, qsoDate: '2026-11-13', timeOn: '14:22:33' }
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
const RADIO = { txEnabled: false, txAllowed: true, catOk: true, transmitting: false }

const SURFACES = '.cockpit-txstrip, .cockpit-qso, .cockpit-txdock, .cockpit-txdock-keep, .sstv-tx-bar, .op-controls, .ph-ptt, .op-btn.stop, [data-stop-control]'
const POINTS = '.op-btn.stop, [data-stop-control], .ph-ptt'
/** Where the card stands, and everything wrong with it there. */
const READ = `(() => {
  const back = document.querySelector('.log-prompt-backdrop'), card = back?.querySelector('.logconfirm')
  if (!card) return null
  const c = card.getBoundingClientRect(), handle = back.querySelector('.logconfirm-widen').getBoundingClientRect()
  const shown = (sel) => [...document.querySelectorAll(sel)].filter((e) => !back.contains(e) && !e.closest('[hidden]')).map((e) => [e, e.getBoundingClientRect()])
    .filter(([, r]) => r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight)
  const name = (e) => e.getAttribute('data-stop-control') || String(e.className).split(' ')[0]
  const meets = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
  const bad = []
  for (const [e, r] of shown(SURFACES)) for (const [what, a] of [['the card', c], ['its edge handle', handle]])
    if (meets(a, r)) bad.push(what + ' meets ' + name(e) + ' at ' + [r.left, r.top, r.right, r.bottom].map(Math.round))
  for (const [e, r] of shown(POINTS)) for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++)
    if (document.elementsFromPoint(r.left + r.width * (0.1 + 0.2 * i), r.top + r.height * (0.2 + 0.3 * j)).some((x) => x.closest('.logconfirm-frame'))) { bad.push('it is over ' + name(e)); i = 5; break }
  if (c.left < -0.5 || c.top < -0.5 || c.right > innerWidth + 0.5 || c.bottom > innerHeight + 0.5) bad.push('it is not wholly inside the window')
  const log = card.querySelector('.logconfirm-log'), l = log.getBoundingClientRect()
  if (document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2) !== log) bad.push('its Log button is not on top')
  return { box: [c.left, c.top, c.right, c.bottom].map((v) => Math.round(v * 10) / 10), bad: [...new Set(bad)], surfaces: shown(SURFACES).length,
    focus: document.activeElement?.closest('.logconfirm-comment') != null }
})()`.replaceAll('SURFACES', JSON.stringify(SURFACES)).replaceAll('POINTS', JSON.stringify(POINTS))

/** Reads every frame as it is painted, into `__frames`: [frames read, those with the card over a transmit surface, frames
 *  read since the window's size or the root's style is another than when the reading began]. An animation frame is too early (the app may still move things in it) and a task is too late, so it reads in the last
 *  of a chain of size observers, which the browser runs after the frame's layout and before its paint. The chain stands
 *  in the prompt's own backdrop: a change there is the prompt's own, so watching does not make the app measure again. */
const WATCH = `(() => {
  globalThis.__frames = [0, [], 0]
  const state = () => [innerWidth, innerHeight, document.documentElement.style.cssText].join(), before = state()
  const back = document.querySelector('.log-prompt-backdrop'), chain = []
  for (let i = 0, at = back; i < 5; i++) { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:0;top:0;height:0;width:10px;visibility:hidden;pointer-events:none'; at.append(d); chain.push(d); at = d }
  const flip = (e) => { e.style.width = e.style.width === '10px' ? '11px' : '10px' }
  const read = () => {
    const card = back.querySelector('.logconfirm'), c = card.getBoundingClientRect(), f = globalThis.__frames
    f[0]++
    if (state() !== before) f[2]++
    const over = [...document.querySelectorAll(SURFACES)].filter((e) => !back.contains(e) && !e.closest('[hidden]')).filter((e) => { const r = e.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && c.left < r.right - 0.5 && c.right > r.left + 0.5 && c.top < r.bottom - 0.5 && c.bottom > r.top + 0.5 })
    if (over.length) f[1].push(over.map((e) => e.getAttribute('data-stop-control') || String(e.className).split(' ')[0]).join(', ') + ' (card ' + [c.left, c.top, c.right, c.bottom].map(Math.round) + ')')
  }
  let first = true
  const ro = new ResizeObserver((es) => { if (first) { first = false; return } for (const { target } of es) { const i = chain.indexOf(target); if (i === chain.length - 1) read(); else flip(chain[i + 1]) } })
  chain.forEach((d) => ro.observe(d))
  let on = true
  const tick = () => { if (on) { flip(chain[0]); requestAnimationFrame(tick) } }
  requestAnimationFrame(tick)
  globalThis.__unwatch = () => { on = false; ro.disconnect(); chain[0].remove(); return globalThis.__frames }
  return 1
})()`.replaceAll('SURFACES', JSON.stringify(SURFACES))

const reds = []
const red = (why) => { reds.push(why); console.log(`RED ${why}`) }
const shots = process.env.LOGMOVE_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const wanted = process.env.LOGMOVE_VIEWS?.split(',')
const app = await startApp('logmove', { stub: STUB })
let dead = 0
let checks = 0
let frames = 0
const caught = {}

async function run(label, route, size, scale) {
  const at = `${label} ${size.name} ${scale} %`
  const p = await app.openPage(route, size, { ...SEEN, 'nexus-ui-scale-mode': scale, 'probe.radio': JSON.stringify(RADIO) })
  try {
    const drawn = await app.settle(p, `(() => { const s = [...document.querySelectorAll('.op-btn.stop')].filter((e) => e.getClientRects().length); return s.length ? s.map((e) => e.getBoundingClientRect().top) : null })()`, 400) // a minute: the first pages wait for the app to be built
    if (!drawn) { dead++; console.log(`DEAD ${at}: no Stop TX ever drew`); return }
    const read = () => app.settle(p, READ, 40, 60)
    const raise = async () => { await p.evaluate(`globalThis.__push(null, { pendingLog: ${JSON.stringify(PENDING)} })`); return read() }
    const clear = (what, r) => { checks++; if (!r) red(`${at}, ${what}: the prompt is gone`); else for (const b of r.bad) red(`${at}, ${what}: ${b} (card ${r.box})`) }
    // A held move names its button: without it Chrome drops the pointer capture a real held mouse keeps.
    const mouse = (type, x, y, clickCount = 1, held = type !== 'mouseReleased') => p.call('Input.dispatchMouseEvent', { type, x, y, pointerType: 'mouse', button: held || type !== 'mouseMoved' ? 'left' : 'none', buttons: held ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : clickCount })
    /** The middle of the heading's words, a place on the handle that no control of the card covers. */
    const grip = () => p.evaluate(`(() => { document.querySelector('.log-prompt').scrollTop = 0; const r = document.querySelector('.logconfirm-head h2').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
    const frame = () => p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))')
    /** A drag of the heading to a point, read at every step and once dropped. */
    const drag = async (what, [x, y]) => {
      const [gx, gy] = await grip()
      await mouse('mouseMoved', gx, gy, 0, false)
      await mouse('mousePressed', gx, gy)
      for (let i = 1; i <= 6; i++) { await mouse('mouseMoved', gx + ((x - gx) * i) / 6, gy + ((y - gy) * i) / 6); await frame(); clear(`${what}, step ${i} of the drag`, await p.evaluate(READ)) }
      await mouse('mouseReleased', x, y)
      const r = await read()
      clear(`${what}, dropped`, r)
      return r
    }
    /** `act` under the frame reader. The reading begins before it, so its first frame is read however slow the machine is,
     *  and goes on for half a second and five frames after it, for up to ten seconds. */
    const watched = async (act) => {
      const until = async (i, n) => { for (const end = Date.now() + 10_000; (await p.evaluate(`__frames[${i}]`)) < n && Date.now() < end;) await sleep(50) }
      await p.evaluate(WATCH)
      await until(0, 1)
      await act()
      await sleep(500)
      await until(2, 5)
      return p.evaluate('__unwatch()')
    }
    const shot = async (name) => { if (shots) await writeFile(join(shots, `${name}-${label}-${size.w}x${size.h}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64')) }

    const first = await raise()
    if (!first) { dead++; console.log(`DEAD ${at}: the prompt never drew`); return }
    await shot('0-automatic')
    await p.evaluate(`document.querySelector('.logconfirm-comment input').focus({ preventScroll: true }), 1`)

    // FOLLOWS. Once by any means into a free place, then sideways in it.
    const mid = [size.w / 2, size.h / 2]
    const a = await drag('dragged to the middle', mid)
    const [gx, gy] = await grip()
    const by = a.box[0] > 60 ? -40 : 40
    const b = await drag('dragged sideways', [gx + by, gy])
    if (Math.abs(b.box[0] - a.box[0] - by) > 2 || Math.abs(b.box[1] - a.box[1]) > 2) red(`${at}: dragged ${by} px sideways the card went from ${a.box} to ${b.box}`)

    // CLEAR.
    const targets = await p.evaluate(`[...document.querySelectorAll(${JSON.stringify(SURFACES)})].filter((e) => !e.closest('.log-prompt-backdrop, [hidden]')).map((e) => { const r = e.getBoundingClientRect(); return [String(e.className).split(' ')[0], r.left + r.width / 2, r.top + r.height / 2, r.width] }).filter((t) => t[3] > 0 && t[2] > 0 && t[2] < innerHeight)`)
    for (const [name, x, y] of targets) { await drag(`dragged to ${name}`, [x, y]); if (name === 'ph-ptt' || name === 'op-btn') await shot(`1-to-${name}`) }
    let last = null
    for (const [name, x, y] of [['the top left corner', 2, 2], ['the top right corner', size.w - 2, 2], ['the bottom left corner', 2, size.h - 2], ['the bottom right corner', size.w - 2, size.h - 2]]) last = await drag(`dragged off ${name}`, [x, y])
    await shot('2-bottom-right')
    if (!last?.focus) red(`${at}: the Comment box lost the keyboard to a drag`)

    // KEPT.
    await p.evaluate(`document.querySelector('.log-prompt .logconfirm-discard').click(), 1`)
    await sleep(200)
    if (await p.evaluate(READ)) red(`${at}: Discard did not close the prompt`)
    const again = await raise()
    clear('opened again', again)
    if (JSON.stringify(again?.box) !== JSON.stringify(last?.box)) red(`${at}: left at ${last?.box}, the next prompt opened at ${again?.box}`)

    // GROWS.
    await p.evaluate(`(() => { const d = document.createElement('div'); d.id = 'plant'; d.style.height = '400px'; document.querySelector('.log-prompt .logconfirm-grid').append(d); return 1 })()`)
    clear('grown 400 px', await read())
    await p.evaluate(`document.getElementById('plant').remove(), 1`)

    // KEYED.
    await p.evaluate(`globalThis.__push({ transmitting: true, txEnabled: true, txWatchdog: true }, null)`)
    await sleep(200)
    clear('the cockpit on the air', await read())
    await p.evaluate(`globalThis.__push(${JSON.stringify({ ...RADIO, txWatchdog: false })}, null)`)

    // NO FRAME, from both ends of the window: the room that shrinks is another one.
    if (size === LAPTOP) for (const [end, y] of [['bottom', size.h - 2], ['top', 2]]) {
      await drag(`dragged to the ${end}`, [size.w / 2, y])
      const root = (name, v) => p.evaluate(`document.documentElement.style.setProperty('${name}', '${v}'), 1`)
      for (const [what, act] of [['larger text', () => root('--text-scale', '1.3')], ['the text back', () => root('--text-scale', '1')],
        ['the app scaled up', () => root('--ui-zoom', '1.25')], ['the app scaled down', () => root('--ui-zoom', '0.8')], ['the scale back', () => root('--ui-zoom', '1')],
        ['a bigger window', () => p.resize(FHD)], ['the window back', () => p.resize(size)]]) {
        const [n, over, after] = await watched(act)
        frames += n
        if (after < 5) red(`${at}: only ${after} frames were read after ${what}`)
        if (over.length) red(`${at}, at the ${end}, ${what}: ${over.length} of ${n} frames painted with the card over ${over[0]}`)
      }
      clear(`at the ${end}, everything back`, await read())
    }

    // BACK, before the window changes.
    const [hx, hy] = await grip()
    for (const n of [1, 2]) { await mouse('mousePressed', hx, hy, n); await mouse('mouseReleased', hx, hy, n) }
    const back = await read()
    if (JSON.stringify(back?.box) !== JSON.stringify(first.box)) red(`${at}: a double-click left it at ${back?.box}, not where it first stood, ${first.box}`)

    // The controls: the card pinned over a stop, and over PTT.
    if (size === LAPTOP && (label === 'FT' || label === 'Phone')) {
      const over = label === 'FT' ? '.op-btn.stop' : '.ph-ptt'
      await p.evaluate(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(over)})].find((e) => e.getClientRects().length).getBoundingClientRect(); const s = document.createElement('style'); s.id = 'pin'
        s.textContent = '.log-prompt-backdrop { align-items: flex-start !important; justify-content: flex-start !important; padding: ' + Math.max(0, r.top - 100) + 'px 0 0 ' + r.left + 'px !important }'; document.head.append(s); return 1 })()`)
      const r = await read()
      const [n, seen] = await watched(() => p.evaluate(`document.documentElement.style.setProperty('--logmove-control', '1'), 1`))
      caught[over] = r.bad.some((x) => x.startsWith('it is over')) && r.bad.some((x) => x.startsWith('the card meets')) && n > 0 && seen.length === n
      console.log(`CONTROL ${at}: the card held over ${over}: ${caught[over] ? 'caught' : 'NOT caught'}`)
      await p.evaluate(`document.getElementById('pin').remove(), 1`)
    }

    // SMALLER.
    await drag('dragged to the bottom right again', [size.w - 2, size.h - 2])
    await p.resize(BELOW_FLOOR)
    await sleep(300)
    clear('the window shrunk to 780×438', await read())
    await p.evaluate(`document.querySelector('.log-prompt .logconfirm-discard').click(), localStorage.setItem('nexus.logPrompt.place', '3300,1900'), 1`)
    await sleep(200)
    clear('opened in 780×438 with a place saved on a bigger window', await raise())
    console.log(`${at}: ${targets.length} surfaces; stood first at ${first.box}, dropped bottom right at ${last?.box}`)
  } finally {
    await p.close()
  }
}

try {
  const jobs = VIEWS.filter(([l, r]) => !r.startsWith('pop:') && (!wanted || wanted.includes(l)))
    .flatMap(([l, r]) => [[BELOW_FLOOR, '100'], [LAPTOP, '100'], [FHD, '175']].map(([s, z]) => () => run(l, r, s, z)))
  await pool(jobs, 3)
} finally {
  await app.stop()
}
if (!wanted) for (const c of ['.op-btn.stop', '.ph-ptt']) if (!caught[c]) { red(`CONTROL: the card held over ${c} was not caught, so CLEAR and NO FRAME cannot fail`) }
console.log(`logmove: ${dead ? 'DEAD' : reds.length ? 'RED' : 'PASS'} — ${checks} places and ${frames} frames read, ${reds.length} reds, ${dead} screens never drew`)
process.exit(dead ? 2 : reds.length ? 1 : 0)
