// RADEV2 AS A MODE OF THE PHONE SCREEN, in the real app in real Chrome: `scripts/browser-probe --desktop freedvscreen`.
//
// WHY A BROWSER. jsdom lays nothing out, and what FreeDV must not do to Phone is a matter of boxes: move PTT, Stop TX,
// Tune or the scope, or put a sixth mode button outside its group. The probe has no station: it serves the REAL app with
// the station's answer made up (components/freedvNative.testkit.ts) and `FREEDV_ACTIONS` changing only that answer.
//   (a) NOTHING MOVES: a real click on RADEV2 (its mode button), and PTT, Lock, Stop TX, Tune, the transmit strip, the dock and the
//       scope's picture keep their boxes, SSB against FreeDV; and against an over on the air in each. A window shorter
//       than its board scrolls, so the boxes are read from the board's own top there.
//   (b) THE PANE IS THERE, in front, with its status line in view.
//   (c) SIX MODE BUTTONS, each wholly inside the group and none cut, at every size and text size; the group never
//       scrolls sideways.
//   (d) NO LABEL IS CUT OR LAID OVER ANOTHER in the pane, in every language, and nothing in it runs past its sides.
//       With Larger text at 1366×768, where the board shows one line of the pane, the status and the signal are both
//       whole on screen, in every language (above the parked dock, not only inside the pane).
//       During an over the microphone's row, its bar and its word, is whole on screen in both text sizes.
//       The pane's title keeps RADEV2; the rest of it is whole or not drawn, and at 1366×768 it is there in every
//       language. The same with the radio itself keyed, whose sentence is the longest status, and there the status is whole in both text sizes.
//   (f) A BOARD WITHOUT THE PANE (the Simple board, one of the operator's own): "RADEV2 panel is hidden" with Show stands
//       in the shell's second row, whole, in one line and over nothing, in every language with Larger text; the row keeps
//       its height and nothing under it moves, neither as the line comes nor as Show is pressed, which puts the pane on
//       the board. In SSB there is no line.
//   (e) STOP TX is the topmost thing where it is drawn, in FreeDV, at every size.
//   (g) STOP TX AND TUNE, in every state of the pane at the floor, in two text sizes: whole on screen, topmost, live, and a
//       real click on each reaches the station.
//   (h) A PRESS ON PTT THAT THE STATION REFUSES IN RADEV2 (no call set, the longest reason), in every language: no ON AIR while
//       it is held, no key sent, the reason whole on screen and over none of PTT, Tune and Stop TX; the release goes out. With
//       nothing against it the same press keys, in RADEV2 and in SSB.
//   (i) NO CALLSIGN AFTER 15 S IN SYNC, in every language and text size: the line stands whole in the status line, and no
//       row of the pane moves as it comes. With Larger text the signal, which shares that line, goes under it; the rows
//       below are out of view there.
//   (j) THE QUESTION ABOUT FREEDV STATIONS (src/useFreedvListAsk.ts), which follows a real click on RADEV2: whole on screen,
//       both buttons on top of whatever is under them, and over none of PTT, Lock, Stop TX and Tune, in every language and
//       text size; nothing moves as it comes. With it up a real click on Stop TX and on Tune, a held PTT and a held Space
//       reach the station, and Esc stops (and closes it, as Not now does). A click on Not now closes it and saves nothing; one on Show saves the setting.
//       Below the floor it may scroll, and only the transmit controls are checked. PROBE_SET=ask runs this part alone.
// THE CONTROLS, run every time: a dock made one line taller in FreeDV must be caught by (a), the mode group made to
// hold its six in one line by (c), a label held to 3em by (d), a title that cannot drop its rest by (d), and a line too
// long for the row by (f), a Stop TX that is covered or dead by (g), and a message laid over PTT by (i).
//
// FREEDV_SHOTS=<dir> also writes the pictures a reader looks at (and FREEDV_SHOTS_ONLY=1 writes only those).
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a page never drew
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pool, sleep, startApp } from './realapp.mjs'
import { BELOW_FLOOR, FHD, FLOOR, MID, QHD, css } from './sizes.mjs'

const SHOTS = process.env.FREEDV_SHOTS
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const RADIO = { dialMhz: 14.236, band: '20m', txEnabled: true, txAllowed: true }

// Every snapshot the stub hands out carries the page's made-up answer, and the page hears a change of it as it would
// from the station: on the snapshot's own subscription.
const stub = `
const madeUp = () => { const made = localStorage.getItem('probe.freedv'); return made ? JSON.parse(made) : undefined }
Object.defineProperty(snapshot, 'freedvNative', { get: madeUp, enumerable: true })
const asked: string[] = []
;(globalThis as any).__asked = asked
export async function haltTx(): Promise<any> { asked.push('stop'); return snapshot }
export async function setTune(on: boolean): Promise<any> { asked.push('tune ' + on); return snapshot }
export async function setPtt(on: boolean): Promise<any> { asked.push('ptt ' + on); return snapshot }
// The desktop app's own window, for (i) alone: only there is the question about FreeDV stations asked.
export function isTauri(): boolean { return localStorage.getItem('probe.tauri') === '1' }
let settingsNow: any = settingsFixture
export async function getSettings(): Promise<any> { return settingsNow }
export async function setSettings(s: any): Promise<any> { settingsNow = s; asked.push('freedvList ' + s.freedvList); return snapshot }
export function subscribeSnapshot(fn: any): () => void {
  let last = ''
  const t = setInterval(() => { const now = localStorage.getItem('probe.freedv') ?? ''; if (now !== last) { last = now; fn({ ...snapshot }) } }, 200)
  return () => clearInterval(t)
}
`
const actions = {
  name: 'freedvscreen-actions', enforce: 'pre',
  transform(_code, id) {
    if (!id.split('?')[0].endsWith('/src/features/freedvActions.ts')) return null
    return `const put = (o) => { const n = { ...JSON.parse(localStorage.getItem('probe.freedv')), ...o }; localStorage.setItem('probe.freedv', JSON.stringify(n)) }
export const FREEDV_ACTIONS = { select: async (on) => put({ selected: on }), setSquelch: async (d) => put({ squelchDb: d }), setHearBand: async (b) => put({ hearBand: b }), turnSpeakerOn: async () => put({ speakerOn: true }), startAgain: async () => put({ helper: 'starting' }) }`
  },
}

let red = 0
const check = (ok, what, more = '') => { if (!ok) red++; console.log(`${ok ? '  ok ' : '  RED'} ${what}${ok ? '' : ` ${more}`}`) }

const app = await startApp(process.env.PROBE_TAG ?? 'freedvscreen', { stub, plugins: [actions] })
const kit = await app.server.ssrLoadModule('/src/components/freedvNative.testkit.ts')
/** A state as of the moment it is asked for (an over's clock runs from then). */
const native = (name, over = {}) => { const now = Math.floor(Date.now() / 1000); return { ...kit.idleFreedv(now), ...kit.freedvStates(now)[name], ...over } }
const STATES = kit.freedvStates(0)

const READ = `(() => {
  const fr = document.querySelector('main.board-frame[data-frame="phone"]')
  if (!fr || !fr.querySelector('.ph-ptt') || !fr.querySelector('.board-canvas')) return null
  const top = fr.scrollTop
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top + (e.closest('.cockpit-txdock, .cockpit-txstrip') ? 0 : top), r.width, r.height].map((n) => Math.round(n * 10) / 10) }
  const strip = fr.querySelector(':scope > .cockpit-txstrip')
  return {
    PTT: box(fr.querySelector('.ph-ptt')), Lock: box(fr.querySelector('.ph-lock')), 'Stop TX': box(strip.querySelector('.op-btn.stop')),
    Tune: box([...strip.querySelectorAll('button')].find((b) => /^(Tune|Tuning…)$/.test(b.textContent.trim())) ?? strip.querySelectorAll('button')[1]),
    strip: box(strip), dock: box(fr.querySelector(':scope > .cockpit-txdock')), scope: box(fr.querySelector('.radio-scope-cell canvas') ?? fr.querySelector('.radio-scope-cell')),
  }
})()`
const PANE = `(() => {
  const root = document.querySelector('[data-testid="freedv-native"]')
  if (!root) return null
  const body = root.closest('.pane-body').getBoundingClientRect()
  const dock = document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txdock').getBoundingClientRect()
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const whole = (e) => { if (!e || !vis(e)) return false; const r = e.getBoundingClientRect(); return r.top >= body.top - 1 && r.bottom <= Math.min(body.bottom, dock.top > body.top ? dock.top : innerHeight) + 1 && r.left >= body.left - 1 && r.right <= body.right + 1 }
  // Every box that holds words of its own: cut (its words wider than it), past the pane's sides, or over another.
  const words = [...root.querySelectorAll('*')].filter((e) => vis(e) && !e.closest('select, .freedv-pane') && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
  const name = (e) => e.textContent.trim().slice(0, 40)
  const textBox = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }
  const cut = words.filter((e) => { const t = textBox(e), r = e.getBoundingClientRect(); return e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' || t.right > body.right + 1 || t.left < body.left - 1 || (e.matches('button') && t.width > r.width + 1) }).map(name)
  const over = []
  for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length; j++) {
    const a = words[i], b = words[j]
    if (a.contains(b) || b.contains(a)) continue
    const p = textBox(a), q = textBox(b)
    if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2) over.push(name(a) + ' × ' + name(b))
  }
  // The pane's title: the mode's name whole, and the rest of it whole or not on screen at all.
  const long = root.closest('.pane-frame').querySelector('.pane-title-long'), lr = long.getBoundingClientRect(), more = long.lastElementChild.getBoundingClientRect(), nm = long.firstElementChild.getBoundingClientRect()
  const more2 = more.top >= lr.bottom - 1 ? 'gone' : more.right <= lr.right + 0.5 ? 'whole' : 'CUT'
  const title = nm.right <= lr.right + 0.5 && nm.bottom <= lr.bottom + 1 && long.firstElementChild.textContent === 'RADEV2' ? more2 : 'NAME CUT'
  // The status dot stands beside its sentence, never on a line of its own.
  const dot = root.querySelector('.fdv-dot').getBoundingClientRect(), said = root.querySelector('.fdv-status strong').getBoundingClientRect()
  if (dot.bottom <= said.top || dot.top >= said.bottom) cut.push('DOT ALONE')
  const slow = root.querySelector('[data-notice="slow"]'), range = document.createRange()
  if (slow) range.selectNodeContents(slow)
  const slowLines = slow ? new Set([...range.getClientRects()].map((q) => Math.round(q.top))).size : 0
  return { slowLines, said: root.querySelector('.fdv-status strong').textContent, title, status: whole(root.querySelector('.fdv-status')), signal: whole(root.querySelector('[role="meter"]')), mic: whole(root.querySelector('.fdv-mic')), cut, over, wide: root.scrollWidth > root.clientWidth + 1, body: Math.round(body.height), need: root.scrollHeight }
})()`
/** Where each row of the pane stands, and the status. */
const ROWS = `(() => {
  const rows = [...document.querySelectorAll('.fdv-main > *, .fdv-heardbox')]
  const s = document.querySelector('.fdv-status strong')
  if (!s) return null
  const px = (n) => Math.round(n * 10) / 10
  const end = Math.min(s.closest('.pane-body').getBoundingClientRect().bottom, document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txdock').getBoundingClientRect().top)
  return { line: px(rows[0].getBoundingClientRect().height), seen: rows.filter((e) => e.getBoundingClientRect().bottom <= end + 1).length, said: s.textContent, wide: px(s.getBoundingClientRect().width), room: px(s.parentElement.getBoundingClientRect().width), at: rows.map((e) => { const r = e.getBoundingClientRect(); return [px(r.left), px(r.top), px(r.width), px(r.height)].join(' ') }).join(' | ') }
})()`
const MODES = `(() => {
  const g = document.querySelector('.ph-mode-six')
  if (!g) return null
  const r = g.getBoundingClientRect()
  const bs = [...g.querySelectorAll('.ph-mode-btn')]
  const bad = bs.filter((b) => { const q = b.getBoundingClientRect(); const t = document.createRange(); t.selectNodeContents(b); const w = t.getBoundingClientRect(); return q.width === 0 || q.left < r.left - 0.5 || q.right > r.right + 0.5 || q.top < r.top - 0.5 || q.bottom > r.bottom + 0.5 || w.width > q.width + 0.5 }).map((b) => b.textContent)
  const pane = g.closest('.pane-body')
  // The least room left in a button beside its word, px.
  const room = Math.round(10 * Math.min(...bs.map((b) => { const t = document.createRange(); t.selectNodeContents(b); return b.getBoundingClientRect().width - t.getBoundingClientRect().width }))) / 10
  return { room, n: bs.length, rows: new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size, bad, side: g.scrollWidth > g.clientWidth + 1 || (pane ? pane.scrollWidth > pane.clientWidth + 1 : false) }
})()`
const STOP = `(() => { const b = document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txstrip .op-btn.stop'); const r = b.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !b.disabled && (at === b || b.contains(at)) })()`

// The line about the hidden pane, and the row it stands in: whole, on screen, over nothing and under nothing.
const LINE = `(() => {
  const row = document.querySelector('.shell-row'), l = document.querySelector('.freedv-hidden-line')
  const out = { row: Math.round(row.getBoundingClientRect().height * 10) / 10, line: !!l }
  if (!l) return out
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const b = l.querySelector('button'), r = l.getBoundingClientRect(), q = b.getBoundingClientRect(), t = document.createRange()
  t.selectNodeContents(l)
  const w = t.getBoundingClientRect(), rr = row.getBoundingClientRect(), at = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
  out.whole = r.left >= rr.left && r.right <= Math.min(rr.right, innerWidth) + 0.5 && r.top >= rr.top - 0.5 && r.bottom <= rr.bottom + 0.5 && w.width <= r.width + 1 && b.scrollWidth <= b.clientWidth + 1
  out.top = at === b
  out.at = [q.left + q.width / 2, q.top + q.height / 2]
  // Anything else of the row that holds words or takes a press, laid over the line.
  out.over = [...row.querySelectorAll('button, [role="meter"], .rx-level-label, a')].filter((e) => !l.contains(e) && vis(e)).filter((e) => { const p = e.getBoundingClientRect(); return Math.min(p.right, r.right) - Math.max(p.left, r.left) > 1 && Math.min(p.bottom, r.bottom) - Math.max(p.top, r.top) > 1 }).map((e) => e.textContent.trim().slice(0, 30))
  out.words = l.firstChild.textContent + ' [' + b.textContent + ']'
  out.fold = (row.dataset.fit !== '0' ? 'gear in Help' : '') + (row.hasAttribute('data-boards-folded') ? ', Auto|Console|Strip in the board menu' : '')
  return out
})()`
/** Stop TX and Tune: where to click each, and what is wrong with it (nothing: whole, on top and live). */
const KEYS = `(() => Object.fromEntries([['stop', '.op-btn.stop'], ['tune', '.op-btn.tune']].map(([k, q]) => {
  const b = document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txstrip ' + q)
  if (!b) return [k, { bad: 'not there' }]
  const r = b.getBoundingClientRect(), at = [r.left + r.width / 2, r.top + r.height / 2], top = document.elementFromPoint(...at)
  const whole = r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5
  return [k, { at, bad: b.disabled ? 'dead' : !whole ? 'not whole on screen' : b.contains(top) ? '' : 'under ' + top?.className }]
})))()`
const click = async (p, at, types = ['mouseMoved', 'mousePressed', 'mouseReleased']) => {
  for (const type of types) await p.call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) })
}
const take = (p) => p.evaluate('__asked.splice(0).join(", ")')
/** What stands on the screen while PTT is held: the button's words, the message and what it lies over. */
const HELD = `(() => {
  const b = document.querySelector('.ph-ptt'), r = b.getBoundingClientRect(), t = [...document.querySelectorAll('.ui-toast')].at(-1), m = t?.querySelector('.ui-toast-msg')
  const out = { at: [r.left + r.width / 2, r.top + r.height / 2], keyed: b.classList.contains('keyed') || b.getAttribute('aria-pressed') === 'true', words: b.textContent.trim(), said: m?.textContent ?? null }
  if (!t) return out
  const q = t.getBoundingClientRect()
  out.whole = q.left >= 0 && q.top >= 0 && q.right <= innerWidth + 0.5 && q.bottom <= innerHeight + 0.5 && m.scrollWidth <= m.clientWidth + 1 && m.scrollHeight <= m.clientHeight + 1
  out.over = ['.ph-ptt', '.op-btn.stop', '.op-btn.tune'].filter((s) => { const p = document.querySelector('main.board-frame ' + s).getBoundingClientRect(); return Math.min(p.right, q.right) > Math.max(p.left, q.left) && Math.min(p.bottom, q.bottom) > Math.max(p.top, q.top) })
  return out
})()`

/** The question about FreeDV stations: its words, where its buttons are, and what is wrong with where it stands. */
const ASK = `(() => {
  const t = [...document.querySelectorAll('.ui-toast')].find((x) => x.querySelector('.ui-toast-msg').textContent.includes('qso.freedv.org'))
  if (!t) return { up: false }
  const q = t.getBoundingClientRect(), v = t.closest('.ui-toast-viewport').getBoundingClientRect(), m = t.querySelector('.ui-toast-msg')
  const mid = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }
  const [show, not] = t.querySelectorAll('.ui-toast-action')
  const seen = { left: Math.max(q.left, v.left), top: Math.max(q.top, v.top), right: Math.min(q.right, v.right), bottom: Math.min(q.bottom, v.bottom) }
  return {
    up: true, words: m.textContent.slice(0, 60) + '… [' + show.textContent + '] [' + not.textContent + ']', box: [q.left, q.top, q.width, q.height].map(Math.round),
    whole: q.left >= 0 && q.top >= v.top - 0.5 && q.right <= innerWidth + 0.5 && q.bottom <= Math.min(v.bottom, innerHeight) + 0.5 && m.scrollWidth <= m.clientWidth + 1 && [show, not].every((b) => b.scrollWidth <= b.clientWidth + 1),
    top: [show, not].every((b) => document.elementFromPoint(...mid(b)) === b), focus: t.contains(document.activeElement),
    over: ['.ph-ptt', '.ph-lock', '.op-btn.stop', '.op-btn.tune'].filter((s) => { const p = document.querySelector('main.board-frame ' + s).getBoundingClientRect(); return Math.min(p.right, seen.right) > Math.max(p.left, seen.left) && Math.min(p.bottom, seen.bottom) > Math.max(p.top, seen.top) }),
    show: mid(show), not: mid(not),
  }
})()`
/** The desktop's window with every launch dialog answered. */
const DESKTOP = { 'probe.tauri': '1', ...Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1'])) }
const asksNow = async (p) => { for (let i = 0; i < 40; i++) { if ((await p.evaluate(ASK)).up) break; await sleep(150) } await sleep(400); return app.settle(p, ASK) }

/** Storage that puts a board without the pane on the Phone screen. The own board is made below, as an operator makes one. */
const WITHOUT = { 'Simple board': { 'nexus-layout': 'simple' } }

async function open(size, { freedv, radio = {}, text = 'normal', locale = 'en', theme = 'dark', extra = {} }) {
  const p = await app.openPage('phone', size, { 'nexus.firstrun.done': '1', 'nexus-ui-scale-mode': '100', 'probe.radio': JSON.stringify({ ...RADIO, ...radio }), 'probe.freedv': JSON.stringify(freedv), 'nexus-text-size': text, 'nexus.locale': locale, 'tempo-theme': theme, ...extra })
  const drew = await app.settle(p, READ, 200)
  if (!drew) { console.log(`  never drew: ${size.name} ${text} ${locale}: ${await p.evaluate('document.body.innerText.slice(0, 200)').catch(() => '')}`); throw new Error('never drew') }
  await p.evaluate('document.fonts.ready.then(() => 1)')
  return p
}
/** A real press on the FreeDV button: false where it is not there, or something else would take the press. */
async function press(p, name) {
  const at = await p.evaluate(`(() => { const b = [...document.querySelectorAll('.ph-mode-btn')].find((x) => x.textContent === ${JSON.stringify(name)} && x.closest('.ph-mode-six')); if (!b) return null; for (const block of ['center', 'start', 'end']) { b.scrollIntoView({ block }); const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; if (b.contains(document.elementFromPoint(x, y))) return [x, y] } return null })()`)
  if (!at) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 })
  await p.evaluate(`document.querySelector('main.board-frame').scrollTop = 0`)
  return true
}
const moved = (a, b) => Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k} ${JSON.stringify(a[k])} -> ${JSON.stringify(b[k])}`)

async function question() {
  console.log('(j) the question about FreeDV stations')
  const key = (p, type, k, code, vk) => p.call('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk })
  const runs = [...LOCALES.flatMap((l) => ['normal', 'larger'].map((t) => [FLOOR, t, l])), ...[MID, FHD, QHD, BELOW_FLOOR].map((s) => [s, 'normal', 'de'])]
  await pool(runs.map(([size, text, locale]) => async () => {
    const tag = `${css(size)} text ${text} ${locale}`
    const p = await open(size, { freedv: native('listening', { selected: false }), text, locale, extra: DESKTOP })
    const was = await app.settle(p, READ)
    check(!(await p.evaluate(ASK)).up && !(await p.evaluate(`!!document.querySelector('.ui-dialog')`)), `${tag}: nothing is asked in SSB, and no dialog is up`)
    check(await press(p, 'RADEV2'), `${tag}: the RADEV2 button takes the press`)
    const q = await asksNow(p), now = await app.settle(p, READ), k = await p.evaluate(KEYS)
    const best = size === BELOW_FLOOR
    check(q.up && q.over.length === 0 && !q.focus && (best || (q.whole && q.top)) && !k.stop.bad && !k.tune.bad && moved(was, now).length === 0, `${tag}: ${q.words} at ${q.box}`, JSON.stringify([q, k, moved(was, now)]))
    if (text === 'normal' && (locale === 'en' || size !== FLOOR)) {
      await take(p)
      await click(p, k.stop.at); await click(p, k.tune.at); await sleep(150)
      check((await take(p)) === 'stop, tune true', `${tag}: with it up a click on Stop TX and on Tune reaches the station`)
      const { at } = await p.evaluate(HELD)
      await click(p, at, ['mouseMoved', 'mousePressed']); await sleep(300)
      const held = await take(p)
      await click(p, at, ['mouseReleased']); await sleep(200)
      check(held === 'ptt true' && /^ptt false/.test(await take(p)), `${tag}: …and PTT keys and lets go`, held)
      await key(p, 'keyDown', ' ', 'Space', 32); await sleep(200)
      const talk = await take(p)
      await key(p, 'keyUp', ' ', 'Space', 32); await sleep(200)
      check(talk === 'ptt true' && /^ptt false/.test(await take(p)), `${tag}: …and Space`, talk)
      const not = size === FHD, b = await p.evaluate(ASK)
      if (size === FLOOR || best) {
        await key(p, 'keyDown', 'Escape', 'Escape', 27); await key(p, 'keyUp', 'Escape', 'Escape', 27); await sleep(200)
        check((await take(p)) === 'stop' && !(await p.evaluate(ASK)).up, `${tag}: …and Esc stops, closes it as Not now does, and saves nothing`)
        await p.close()
        return
      }
      // The pointer leaving PTT is a release too: off it first, so that what is counted is what the click sends.
      await click(p, [2, 2], ['mouseMoved']); await sleep(200); await take(p)
      await click(p, not ? b.not : b.show); await sleep(500)
      const saved = await take(p), gone = !(await p.evaluate(ASK)).up
      check(gone && saved === (not ? '' : 'freedvList true'), `${tag}: a click on ${not ? 'Not now closes it and saves nothing' : 'Show turns the list on'}`, JSON.stringify([gone, saved]))
    }
    await p.close()
  }), 3)
  const c = await open(FLOOR, { freedv: native('listening', { selected: false }), extra: DESKTOP })
  await press(c, 'RADEV2'); await asksNow(c)
  await c.evaluate(`(() => { const r = document.querySelector('.ph-ptt').getBoundingClientRect(), s = document.createElement('style'); s.textContent = '.ui-toast-viewport { inset: auto auto auto ' + r.left + 'px !important; top: ' + (r.top - 20) + 'px !important; max-height: none !important }'; document.head.appendChild(s); return 1 })()`)
  await sleep(300)
  check((await c.evaluate(ASK)).over.includes('.ph-ptt'), 'control: a message laid over PTT is caught by (i)')
  if (SHOTS) for (const [f, size, locale, theme] of [['dark', FLOOR, 'en', 'dark'], ['light', FLOOR, 'en', 'light'], ['german-larger-text', FLOOR, 'de', 'dark'], ['full-hd', FHD, 'en', 'dark']]) {
    await mkdir(SHOTS, { recursive: true })
    const p = await open(size, { freedv: native('listening', { selected: false }), locale, theme, text: f.includes('larger') ? 'larger' : 'normal', extra: DESKTOP })
    await press(p, 'RADEV2'); await asksNow(p)
    const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(SHOTS, `question-${f}-${size.w}x${size.h}.png`), Buffer.from(data, 'base64'))
    await p.close()
  }
  await c.close()
}

let code = 0
try {
  if (process.env.PROBE_SET === 'ask') {
    await question()
    throw null
  }
  // One tick in ⊞ Panels in SSB makes a board of the operator's own from the factory board, without the FreeDV pane.
  const o = await open(FHD, { freedv: native('listening', { selected: false }) })
  await o.evaluate(`document.querySelector('.shell-row .panels-menu-btn')?.click(), 1`)
  await sleep(400)
  await o.evaluate(`[...document.querySelectorAll('.shell-row input[type="checkbox"]')].find((x) => x.closest('label')?.textContent.trim() === 'Stats')?.click(), 1`)
  await sleep(600)
  const own = await o.evaluate(`({ 'nexus.boards.library': localStorage.getItem('nexus.boards.library'), 'nexus.boards.place': localStorage.getItem('nexus.boards.place') })`)
  if (!own['nexus.boards.library'] || own['nexus.boards.library'].includes('"freedv"')) throw new Error(`no own board without the pane: ${JSON.stringify(own).slice(0, 300)}`)
  WITHOUT['own board'] = own
  await o.close()
  if (!process.env.FREEDV_SHOTS_ONLY) {
    console.log('(a) (b) (c) (e): SSB, then a press on RADEV2')
    const grid = [FLOOR, MID, FHD, QHD, BELOW_FLOOR].flatMap((s) => ['normal', 'large', 'larger'].map((t) => [s, t]))
    await pool(grid.map(([size, text]) => async () => {
      const tag = `${css(size)} text ${text}`
      const p = await open(size, { freedv: native('call heard', { selected: false }), text })
      const ssb = await app.settle(p, READ)
      const pressed = await press(p, 'RADEV2')
      check(pressed, `${tag}: the RADEV2 button takes the press`)
      const pane = await app.settle(p, PANE)
      const fdv = await app.settle(p, READ)
      check(moved(ssb, fdv).length === 0, `${tag}: nothing moved`, moved(ssb, fdv).join('; '))
      const m = await p.evaluate(MODES)
      check(m && m.n === 6 && m.bad.length === 0 && !m.side, `${tag}: six mode buttons inside their group (${m?.rows} row(s), least room ${m?.room} px)`, JSON.stringify(m))
      check(pane && pane.cut.length === 0 && pane.over.length === 0 && !pane.wide && !/CUT/.test(pane.title), `${tag}: no label cut`, JSON.stringify(pane))
      if (size !== BELOW_FLOOR) check(pane?.status, `${tag}: the status line is in view`)
      console.log(`       ${tag}: title's rest ${pane?.title}; status ${pane?.status ? 'whole' : 'not in view'}, signal ${pane?.signal ? 'whole' : 'not in view'}; pane ${pane?.body} px of ${pane?.need}`)
      check(await p.evaluate(STOP), `${tag}: Stop TX is topmost and live`)
      await p.close()
    }), 3)

    console.log('(a) on the air')
    for (const size of [FLOOR, FHD]) {
      const a = await open(size, { freedv: native('listening', { selected: false }), radio: { transmitting: true } })
      const b = await open(size, { freedv: native('transmitting'), radio: { transmitting: true } })
      const [x, y] = [await app.settle(a, READ), await app.settle(b, READ)]
      check(moved(x, y).length === 0, `${css(size)}: an over in FreeDV stands as one in SSB`, moved(x, y).join('; '))
      await a.close(); await b.close()
    }

    console.log('(d) every language at the floor, every state')
    await pool(LOCALES.map((locale) => async () => {
      const p = await open(FLOOR, { freedv: native('call heard'), locale })
      for (const name of Object.keys(STATES)) {
        await p.evaluate(`localStorage.setItem('probe.freedv', ${JSON.stringify(JSON.stringify(native(name)))})`)
        await sleep(1200)
        const m = await app.settle(p, PANE)
        check(m && m.cut.length === 0 && m.over.length === 0 && !m.wide && m.title === 'whole' && m.slowLines <= 2, `${locale}: ${name}${m?.slowLines ? ` (the notice in ${m.slowLines} line(s))` : ''}`, JSON.stringify(m))
      }
      const six = await p.evaluate(MODES)
      check(six && six.n === 6 && six.bad.length === 0 && !six.side, `${locale}: the mode buttons`, JSON.stringify(six))
      await p.close()
    }), 3)

    console.log('(d) Larger text at the floor, every language: the status and the signal on screen')
    await pool(LOCALES.map((locale) => async () => {
      const p = await open(FLOOR, { freedv: native('call heard'), locale, text: 'larger' })
      const m = await app.settle(p, PANE)
      check(m && m.status && m.signal && !/CUT/.test(m.title) && m.cut.length === 0 && m.over.length === 0, `${locale}: a call heard`, JSON.stringify(m))
      await p.close()
    }), 3)

    console.log('(d) during an over, every language, both themes: the microphone on screen')
    await pool(LOCALES.flatMap((locale) => ['normal', 'larger'].map((text) => async () => {
      const p = await open(FLOOR, { freedv: native('transmitting'), radio: { transmitting: true }, locale, text, theme: text === 'normal' ? 'dark' : 'light' })
      for (const name of ['transmitting', 'microphone too quiet', 'microphone too loud']) {
        await p.evaluate(`localStorage.setItem('probe.freedv', ${JSON.stringify(JSON.stringify(native(name)))})`)
        await sleep(700)
        const m = await app.settle(p, PANE)
        check(m && m.status && m.mic && m.cut.length === 0 && m.over.length === 0 && !m.wide, `${locale} text ${text}: ${name}`, JSON.stringify(m))
      }
      await p.close()
    })), 3)

    console.log('(i) no callsign after 15 s in sync, every language: nothing in the pane moves as the line comes')
    await pool([...LOCALES.flatMap((l) => ['normal', 'large', 'larger'].map((t) => [l, t, FLOOR])), ...[MID, FHD].map((s) => ['de', 'normal', s])].map(([locale, text, size]) => async () => {
      const p = await open(size, { freedv: native('in sync', { offsetHz: 0 }), locale, text })
      const was = await app.settle(p, ROWS)
      await p.evaluate(`localStorage.setItem('probe.freedv', ${JSON.stringify(JSON.stringify(native('call overdue')))})`)
      await sleep(700)
      const [is, m] = [await app.settle(p, ROWS), await app.settle(p, PANE)]
      check(was && is && is.said !== was.said && /100 Hz/.test(is.said) && (text === 'larger' ? was.seen === 2 && is.line === was.line : is.at === was.at) && m.status && m.cut.length === 0 && m.over.length === 0, `${css(size)} ${locale} text ${text}: ${is?.said}`, JSON.stringify([was, is, m]))
      await p.close()
    }), 3)

    console.log('(d) on 80 m, the band with the most channels, every language')
    await pool(LOCALES.flatMap((locale) => ['normal', 'larger'].map((text) => async () => {
      const p = await open(FLOOR, { freedv: native('call heard'), radio: { dialMhz: 3.64, band: '80m' }, locale, text })
      const m = await app.settle(p, PANE)
      const n = await p.evaluate(`document.querySelectorAll('.fdv-chans button').length`)
      check(n === 5 && m.status && m.cut.length === 0 && m.over.length === 0 && !m.wide, `${locale} text ${text}: ${n} channels`, JSON.stringify(m))
      await p.close()
    })), 3)

    console.log('(d) the radio itself keyed, every language')
    await pool(LOCALES.flatMap((locale) => ['normal', 'larger'].map((text) => async () => {
      const p = await open(FLOOR, { freedv: native('call heard'), radio: { rigKeyed: true }, locale, text })
      const m = await app.settle(p, PANE)
      check(m && /Nexus/.test(m.said) && /RADEV2/.test(m.said) && m.status && m.cut.length === 0 && m.over.length === 0 && !m.wide && !/CUT/.test(m.title), `${locale} text ${text}: ${m?.said} (title's rest ${m?.title})`, JSON.stringify(m))
      check(await p.evaluate(STOP), `${locale} text ${text}: Stop TX is topmost and live`)
      await p.close()
    })), 3)

    console.log('(g) Stop TX and Tune in every state')
    await pool(['normal', 'larger'].flatMap((text) => [0, 1].map((half) => async () => {
      const p = await open(FLOOR, { freedv: native('listening'), text })
      for (const name of Object.keys(STATES).filter((_, i) => i % 2 === half)) {
        await p.evaluate(`localStorage.setItem('probe.freedv', ${JSON.stringify(JSON.stringify(native(name)))})`)
        await sleep(700)
        const drawn = await p.evaluate(`document.querySelector('[data-testid="freedv-native"]')?.dataset.status`)
        const k = await app.settle(p, KEYS)
        await take(p)
        if (k.stop.at) await click(p, k.stop.at)
        if (k.tune.at) await click(p, k.tune.at)
        await sleep(150)
        const did = await take(p)
        check(drawn && !k.stop.bad && !k.tune.bad && did === 'stop, tune true', `text ${text}: ${name} (${drawn}): a click on each reaches the station`, JSON.stringify([k, did]))
      }
      await p.close()
    })), 3)

    console.log('(h) a press on PTT that the station refuses in RADEV2')
    await pool([...LOCALES.map((l) => [l, 'normal']), ['de', 'larger'], ['en', 'larger']].map(([locale, text]) => async () => {
      const tag = `${locale} text ${text}`
      const p = await open(FLOOR, { freedv: native('call heard', { refusal: 'noCall' }), locale, text })
      const { at } = await p.evaluate(HELD)
      await take(p)
      await click(p, at, ['mouseMoved', 'mousePressed'])
      await sleep(700)
      const h = await p.evaluate(HELD), k = await p.evaluate(KEYS), sent = await take(p)
      check(!h.keyed && !/true/.test(sent) && /RADEV2/.test(h.said) && h.whole && h.over.length === 0 && !k.stop.bad && !k.tune.bad, `${tag}: ${h.words} | ${h.said}`, JSON.stringify([h, k, sent]))
      await click(p, at, ['mouseReleased'])
      await sleep(200)
      const after = await take(p)
      check(after.startsWith('ptt false') && !/true/.test(after), `${tag}: the release goes out`, after)
      if (locale === 'en' && text === 'normal') {
        for (const [mode, selected] of [['RADEV2', true], ['SSB', false]]) {
          await p.evaluate(`localStorage.setItem('probe.freedv', ${JSON.stringify(JSON.stringify(native('listening', { selected })))})`)
          await sleep(700)
          await click(p, at, ['mouseMoved', 'mousePressed'])
          await sleep(300)
          const free = await p.evaluate(HELD)
          check(free.keyed && (await take(p)) === 'ptt true', `control: the same press in ${mode} with nothing against it keys and is drawn`, JSON.stringify(free))
          await click(p, at, ['mouseReleased'])
          await sleep(200)
          await take(p)
        }
      }
      await p.close()
    }), 3)

    console.log('(f) a board without the pane: the line and its button')
    const mode = (p, on) => p.evaluate(`localStorage.setItem('probe.freedv', ${JSON.stringify(JSON.stringify(native('call heard', { selected: on })))})`)
    const runs = Object.entries(WITHOUT).flatMap(([board, extra]) => [...LOCALES.map((l) => [board, extra, FLOOR, 'larger', l]), ...(board === 'own board' ? ['en'] : LOCALES).map((l) => [board, extra, FLOOR, 'normal', l]), [board, extra, FHD, 'normal', 'en'], [board, extra, FHD, 'larger', 'de'], [board, extra, BELOW_FLOOR, 'normal', 'en']])
    await pool(runs.map(([board, extra, size, text, locale]) => async () => {
      const tag = `${board}, ${css(size)} text ${text} ${locale}`
      const p = await open(size, { freedv: native('call heard', { selected: false }), text, locale, extra })
      const [ssb, none] = [await app.settle(p, READ), await app.settle(p, LINE)]
      check(!none.line, `${tag}: no line in SSB`)
      await mode(p, true)
      await sleep(600)
      const [fdv, l] = [await app.settle(p, READ), await app.settle(p, LINE)]
      check(l.line && l.whole && l.top && l.over.length === 0, `${tag}: ${l.words}${l.fold ? ` (${l.fold})` : ''}`, JSON.stringify(l))
      check(await p.evaluate(STOP), `${tag}: Stop TX is topmost and live`)
      if (size !== BELOW_FLOOR) check(l.row === none.row && moved(ssb, fdv).length === 0, `${tag}: nothing moved as the line came`, `row ${none.row} -> ${l.row}; ${moved(ssb, fdv).join('; ')}`)
      else console.log(`       ${tag}: row ${none.row} -> ${l.row}; ${moved(ssb, fdv).join('; ') || 'nothing moved'}`)
      if (l.at) for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: l.at[0], y: l.at[1], button: 'left', clickCount: 1 })
      await sleep(600)
      const [shown, gone] = [await app.settle(p, READ), await app.settle(p, LINE)]
      const has = await p.evaluate(`({ pane: !!document.querySelector('[data-testid="freedv-native"]'), tabs: [...document.querySelectorAll('.board-canvas [role="tab"]')].map((x) => x.textContent + (x.getAttribute('aria-selected') === 'true' ? '*' : '')) })`)
      check(!gone.line && (has.pane || has.tabs.some((x) => x.startsWith('RADEV2'))), `${tag}: Show puts the panel on the board (${has.pane ? 'in front' : 'a tab'})`, JSON.stringify([gone, has]))
      if (size !== BELOW_FLOOR) check(gone.row === none.row && moved(ssb, shown).length === 0, `${tag}: nothing moved by the press`, moved(ssb, shown).join('; '))
      await p.close()
    }), 3)

    await question()

    console.log('the controls')
    const h = await open(FLOOR, { freedv: native('call heard'), extra: WITHOUT['Simple board'] })
    const before = await app.settle(h, LINE)
    await h.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.freedv-hidden-line { width: 70em !important }'; document.head.appendChild(s); return 1 })()`)
    const long = await app.settle(h, LINE)
    check(before.row !== long.row || !long.whole, 'control: a line too long for the row is caught by (f)', JSON.stringify([before, long]))
    await h.close()
    const c = await open(FLOOR, { freedv: native('call heard') })
    const was = await app.settle(c, READ)
    const plant = (css) => c.evaluate(`(() => { document.getElementById('plant')?.remove(); const s = document.createElement('style'); s.id = 'plant'; s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    await plant('main.board-frame[data-frame="phone"] > .cockpit-txdock { padding-bottom: 1.4em !important }')
    check(moved(was, await app.settle(c, READ)).length > 0, 'control: a taller dock is caught by (a)')
    await plant('.cockpit-txstrip::after { content: ""; position: absolute; inset: 0; z-index: 9 } .cockpit-txstrip { position: relative }')
    check((await app.settle(c, KEYS)).stop.bad !== '', 'control: a covered Stop TX is caught by (g)')
    await plant('.ph-mode-six { grid-template-columns: repeat(6, 5em) !important }')
    const m = await app.settle(c, MODES)
    check(m.side || m.bad.length > 0, 'control: six buttons held in one line are caught by (c)')
    await plant('.fdv-status * { max-width: 3em !important; white-space: nowrap !important; overflow: hidden !important }')
    check((await app.settle(c, PANE)).cut.length > 0, 'control: a cut label is caught by (d)')
    await plant('.fdv-status > strong[data-quiet]::after { content: " and more words than the line has room for" }')
    const quiet = await app.settle(c, ROWS)
    await c.evaluate(`localStorage.setItem('probe.freedv', ${JSON.stringify(JSON.stringify(native('call overdue')))})`)
    await sleep(700)
    check((await app.settle(c, ROWS)).at !== quiet.at, 'control: a line too long for the status line is caught by (i)')
    await plant('.pane-title-long { flex: none !important; flex-wrap: nowrap !important; width: 9em !important }')
    check(/CUT/.test((await app.settle(c, PANE)).title), 'control: a title cut through is caught by (d)')
    await c.close()
  }

  if (SHOTS) {
    await mkdir(SHOTS, { recursive: true })
    const small = { w: 780, h: 438, scale: 1, name: '780x438' }
    const name = (s) => `${s.w}x${s.h}`
    const file = (s) => s.replace(/[:',]/g, '').replace(/ /g, '-')
    const shots = [
      ...Object.keys(STATES).flatMap((s) => ['dark', 'light'].map((theme) => [`${file(s)}-${theme}`, FLOOR, s, { theme, off: s === 'not in this build' }])),
      ...['dark', 'light'].map((theme) => [`press-on-PTT-${theme}`, FLOOR, 'call heard', { theme, press: true }]),
      ['press-on-PTT-german', FLOOR, 'call heard', { locale: 'de', press: true }],
      ['call-heard-dark', FHD, 'call heard', {}], ['given-up-dark', FHD, 'given up', {}],
      ['call-heard-larger-text', FLOOR, 'call heard', { text: 'larger' }], ['given-up-larger-text', FLOOR, 'given up', { text: 'larger' }],
      ['call-heard-german', FLOOR, 'call heard', { locale: 'de' }], ['given-up-german', FLOOR, 'given up', { locale: 'de' }],
      ['call-heard', small, 'call heard', {}],
      ['ssb-with-the-sixth-button', FLOOR, 'listening', { off: true }],
      ...Object.entries(WITHOUT).map(([b, extra]) => [`hidden-${file(b)}`, FLOOR, 'call heard', { extra, bare: true }]),
    ]
    await pool(shots.map(([f, size, state, o]) => async () => {
      const p = await open(size, { ...o, freedv: native(state, o.off ? { selected: false } : o.press ? { refusal: 'noCall' } : {}) })
      await sleep(2500)
      check(o.off || (o.bare ? (await p.evaluate(LINE)).whole : (await p.evaluate(PANE)) != null), `${f} ${name(size)}: the pane, or the line about it, is in the picture`)
      if (o.press) {
        await click(p, (await p.evaluate(HELD)).at, ['mouseMoved', 'mousePressed'])
        await sleep(600)
      }
      const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(SHOTS, `${f}-${name(size)}.png`), Buffer.from(data, 'base64'))
      await p.close()
    }), 3)
    console.log(`${shots.length} pictures in ${SHOTS}`)
  }
} catch (e) {
  if (e !== null) {
    console.log(String(e?.stack ?? e))
    code = 2
  }
} finally {
  await app.stop()
}
console.log(code === 2 ? 'NO ANSWER' : red ? `${red} red` : 'every check held')
process.exit(code || (red ? 1 : 0))
