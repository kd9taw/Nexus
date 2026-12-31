// "CLOSE UP WHEN NOBODY IS PICKED" ON FT'S CALLSIGN CARD, in the real app in real Chrome:
// `scripts/browser-probe --desktop cardclose`.
//
// A double-click calls the station it lands on, and transmits. The card once came and went as a station did, the lists
// beside it jumped, and the second click called another station. The operator can have it come and go again, by a switch
// in the card's ⚙; the rule that keeps the rows still is features/widgets/ft/cardCloseUp. Held here, with real mouse
// events, on Classic, Roster, Guided and EME's one-line card, with the card in a column of its own and under Band Activity:
//   THE ROOM    switched on, with nobody picked the card is gone and its room is the lists'; with a station it is back at
//               the height kept; switched off it stands there with nobody;
//   THE CLICKS  a double-click at 60 to 900 ms between its clicks, in every list, with nobody picked, with a caller taken
//               or a contact ended just before it and between its clicks, and begun with a quick move of the mouse just as
//               the card is due: each works the station aimed at, once. With the card under Band Activity also by a mouse
//               that rests there as a caller is taken or a contact ends: that list goes back to its newest line when its
//               height changes. And FRAME BY FRAME, for as long as the page is open, whatever stands under a mouse that is
//               not moving stays there (0 px);
//   IT COMES    the mouse resting on a list the card does not move: about a second after the click that picked; on one it
//               does move: not until the mouse has left;
//   THE FRAME   Stop TX (topmost), Tune, the transmit strip and the dock stand at one place through all of it;
//   THE SWITCH  found and set by the keyboard alone in Edit this board, on a stock board; kept over a reload; there while
//               the card is closed up; its words whole in the nine languages, Normal and Large text.
// THE CONTROL, every run: the card put back under a resting mouse by hand must be caught by the frame reader.
// CARDCLOSE_ALL=1 runs every list by every case at both sizes (by hand, about ten minutes); CARDCLOSE_SHOTS=<folder> writes pictures.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pool, startApp, sleep } from './realapp.mjs'
import { FHD, FLOOR } from './sizes.mjs'

const STUB = `
const __subs: any[] = [], __worked: string[] = []
;(globalThis as any).__worked = () => __worked.splice(0)
;(globalThis as any).__push = (top: any) => { const { radio, ...rest } = top; Object.assign(snapshot, rest); Object.assign(snapshot.radio, radio); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }
export async function callStation(call: string): Promise<any> { __worked.push(call); return { ...snapshot, radio: { ...snapshot.radio } } }
`
const CALLS = ['K0ABC', 'W7XYZ', 'N4QQA', 'K1ZZB', 'W8XXC', 'N5QZD', 'K2ZQE', 'W9XQF', 'N6QXG', 'K3ZXH', 'W0XZI', 'N7QQJ', 'K4ZZK', 'W1XXL']
const CALLER = CALLS[13]
const HEARD = {
  stations: CALLS.map((call, i) => ({ call, grid: 'EM28', snr: 10 - i, lastHeardSlot: 100, heardCount: 1, presence: 'heard', worked: false, freqHz: 400 + i * 40, calling: null, country: 'United States' })),
  recentDecodes: CALLS.map((from, i) => ({ from, snr: 10 - i, dtSec: 0.1, freqHz: i % 2 ? 1500 : 300 + i * 40, message: `CQ ${from} EM28`, isCq: true, directedToMe: false, worked: false, country: 'United States', tier: 'FT8', rv: 0 })),
  radio: { slot: 100 },
}
const QSO = { qso: { dxcall: CALLER, dxgrid: 'EM28', state: 'report', txNow: null } }
const NOBODY = { qso: null }
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.zoomResetDone',
  'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.firstRunDismissed'].map((k) => [k, '1']))

const PAGE = `(() => {
  const fr = () => document.querySelector('main.board-frame[data-frame=ft]')
  const vis = (e) => !!e && !e.closest('[hidden]') && e.getBoundingClientRect().height > 0
  const box = (e) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map((n) => Math.round(n * 2) / 2).join() }
  const ROW = '.decode-row, [data-first-click]'
  const callOf = (row) => (row.matches('.decode-row') ? /CQ (\\S+)/.exec(row.textContent)?.[1] : row.querySelector('.station-call, .gd-call, .or-call')?.textContent.trim().split(/\\s/)[0].replace(/[^A-Z0-9/]/g, '')) ?? null
  const widget = (w) => [...(fr()?.querySelectorAll('.board-canvas [data-widget="' + w + '"]') ?? [])].find(vis)
  if (!fr()?.querySelector('.op-btn.stop') || !globalThis.__push) return false
  if (window.__cc) return true
  // FRAME BY FRAME: what is under the mouse, while the mouse does not move. A row the app itself puts elsewhere (a new
  // station heard) never happens here: nothing is heard after the start but with the mouse off the lists.
  const mouse = { x: -1, y: -1 }, seen = { frames: 0, moved: [] }
  let was = null
  for (const t of ['pointermove', 'pointerdown']) window.addEventListener(t, (e) => { if (e.clientX !== mouse.x || e.clientY !== mouse.y) { mouse.x = e.clientX; mouse.y = e.clientY; was = null } }, true)
  const look = () => {
    seen.frames++
    const e = mouse.x < 0 ? null : document.elementFromPoint(mouse.x, mouse.y)?.closest(ROW)
    const now = e && fr().contains(e) ? { call: callOf(e), at: box(e).split(',').slice(0, 2).join() } : null
    if (was && (now?.call !== was.call || now.at !== was.at)) seen.moved.push(was.call + ' ' + was.at + ' -> ' + (now ? now.call + ' ' + now.at : 'nothing'))
    was = now
    requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
  // When the card last came or went, and when the mouse next set off.
  new MutationObserver((all) => { if (all.some((m) => m.target.matches('.board-widget[data-widget=recall], .board-cell'))) window.__cc.changes.push(performance.now()) }).observe(fr().querySelector('.board-canvas'), { subtree: true, attributes: true, attributeFilter: ['hidden'] })
  window.addEventListener('pointermove', () => { window.__cc.setOff ??= performance.now() }, true)
  window.__cc = {
    seen, changes: [], setOff: null,
    // (A panel too low to show a row under its own head is scrolled to its stations first, as the operator would.)
    rows: (w) => { const b = widget(w); if (!b) return []
      const all = () => [...b.querySelectorAll(ROW)].filter((r) => !r.parentElement.closest('[data-first-click]')).map((r) => { const q = r.getBoundingClientRect(), y = Math.round(q.top + q.height / 2); let x = Math.round(q.left + 8), e = null
        for (; x < q.right - 4; x += 10) { e = document.elementFromPoint(x, y); if (e && r.contains(e) && !e.closest('a, input, select, .station-work, .gd-call-btn, .station-qrz') && (r.matches('.station-card') || !e.closest('button'))) break; e = null }
        return { x, y, call: callOf(r), ok: !!e } }).filter((r) => r.ok && r.call)
      let got = all(); if (!got.length) { b.querySelector(ROW)?.scrollIntoView({ block: 'start' }); got = all() } return got },
    read: () => { const c = widget('recall')?.querySelector('.recall-card'), stop = [...fr().querySelectorAll('.op-btn.stop')].find(vis), q = stop.getBoundingClientRect()
      return { card: c ? Math.round(c.getBoundingClientRect().height * 2) / 2 : 0, about: c?.querySelector('.recall-call, .recall-name')?.textContent ?? null,
        lists: Object.fromEntries([...fr().querySelectorAll('.board-canvas .board-widget')].filter((e) => vis(e) && e.dataset.widget !== 'recall').map((e) => [e.dataset.widget, box(e)])),
        frame: JSON.stringify({ stop: box(stop), tune: box([...fr().querySelectorAll('.op-btn.tune')].find(vis)), strip: box([...fr().children].find((k) => k.contains(stop))), dock: box(fr().lastElementChild) }),
        top: stop.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)), dialog: [...document.querySelectorAll('[role=dialog]')].some(vis) } },
  }
  return true
})()`

const app = await startApp('cardclose', { stub: STUB })
const t0 = Date.now()
const ALL = process.env.CARDCLOSE_ALL === '1'
const reds = []
const say = (ok, what) => { if (!ok) reds.push(what); console.log(`${ok ? 'ok ' : 'RED'} ${what}`) }
let doubles = 0, frames = 0

const HEAD = { xs: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'radioLine', widget: 'radioLine' }] }, { x: 0, y: 1, w: 1, h: 1, items: [{ key: 'waterfall', widget: 'waterfall' }] }] } }
const col = (x, ...ks) => ({ x, y: 0, w: 1, h: 1, items: ks.map((k) => ({ key: k, widget: k === 'recallLine' ? 'recall' : k })) })
const lay = (cells, colWeights) => { const l = { cols: cells.length, colWeights, cells }; return { md: l, lg: l, xl: l } }
const BOARDS = {
  classic: { layouts: lay([col(0, 'bandActivity'), col(1, 'rxfreq'), col(2, 'recall', 'stations')], [1.25, 1, 0.7]), lists: ['stations', 'bandActivity', 'rxfreq'] },
  roster: { layouts: lay([col(0, 'callRoster'), col(1, 'recall', 'bandActivity', 'rxfreq')], [1.2, 1]), lists: ['bandActivity', 'callRoster', 'rxfreq'] },
  guided: { layouts: lay([col(0, 'guidedContact', 'guidedWorkable'), col(1, 'guidedCallers', 'guidedWatching'), col(2, 'recall', 'bandActivity')], [1.5, 1, 0.95]), lists: ['bandActivity', 'guidedWorkable'] },
  line: { layouts: lay([col(0, 'recallLine', 'callRoster'), col(1, 'bandActivity', 'rxfreq')], [1.5, 1]), lists: ['callRoster', 'bandActivity'] },
  under: { layouts: lay([col(0, 'bandActivity', 'recall'), col(1, 'rxfreq'), col(2, 'stations')], [1.25, 1, 0.7]), lists: ['bandActivity', 'rxfreq'] },
  column: { layouts: lay([col(0, 'bandActivity'), col(1, 'recall'), col(2, 'rxfreq')], [3, 2, 3]), lists: ['rxfreq', 'bandActivity'] },
}

async function open(size, name, { on = true, text = 'normal', stock = null } = {}) {
  const kept = { ...(on ? { closeUp: true } : {}), height: 1.2 }
  const own = stock ? null : { v: 1, id: 'mine', name: 'Mine', frame: 'ft', head: HEAD, headFill: { md: 10.5 }, layouts: BOARDS[name].layouts, settings: { recall: kept, recallLine: on ? { closeUp: true } : {} } }
  const p = await app.openPage('operate', size, { ...SEEN, 'nexus-text-size': text, 'nexus.operateLayout': stock ?? 'classic', ...(own ? { 'nexus.boards.place': JSON.stringify({ v: 1, places: { ft: 'mine' } }), 'nexus.boards.library': JSON.stringify({ v: 2, homes: { ft: { boards: [own] } } }) } : {}) })
  p.drawn = async () => {
    for (let i = 0; i < 160; i++) { await sleep(250); if (await p.evaluate(PAGE).catch(() => false)) { await p.evaluate(`globalThis.__push(${JSON.stringify(HEARD)})`); await sleep(900); return } }
    throw new Error(`${stock ?? name} never drew at ${size.name}`)
  }
  p.read = () => app.settle(p, 'window.__cc.read()', 60)
  p.push = (o) => p.evaluate(`globalThis.__push(${JSON.stringify(o)})`)
  let slot = HEARD.radio.slot
  p.hear = () => p.push({ recentDecodes: HEARD.recentDecodes, radio: { slot: ++slot } })
  p.rows = (w) => p.evaluate(`window.__cc.rows(${JSON.stringify(w)})`)
  p.mouse = (type, at, more = {}) => p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...more })
  p.move = (at) => p.mouse('mouseMoved', at)
  p.press = async (at, n) => { await p.mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount: n }); await p.mouse('mouseReleased', at, { button: 'left', clickCount: n }) }
  p.key = async (key, code, vk, modifiers = 0) => { for (const type of [key === 'Enter' ? 'keyDown' : 'rawKeyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }) }
  p.shot = async (what) => { if (!process.env.CARDCLOSE_SHOTS) return; const { data } = await p.call('Page.captureScreenshot', { format: 'png' }); await writeFile(join(process.env.CARDCLOSE_SHOTS, `${what}.png`), Buffer.from(data, 'base64')) }
  /** Nobody picked, no contact, the mouse at rest off every list, and the card closed up. */
  p.reset = async () => { await p.move({ x: 3, y: 3 }); await p.push(NOBODY); await p.key('F4', 'F4', 115); await sleep(1150); await p.evaluate('globalThis.__worked(), 1') }
  /** What the frame reader caught, and the page's frames counted. */
  p.still = async (tag) => { const s = await p.evaluate('window.__cc.seen'); frames += s.frames; say(s.moved.length === 0 && s.frames > 100, `${tag}: nothing moved under a resting mouse in ${s.frames} frames${s.moved.length ? `: ${s.moved.length} times, ${s.moved[0]}` : ''}`) }
  await p.drawn()
  return p
}

const CASES = [
  ['nobody picked, 60 ms', { gap: 60 }], ['nobody picked, 400 ms', { gap: 400 }], ['nobody picked, 900 ms', { gap: 900 }],
  ['a caller taken just before', { before: QSO }], ['a contact ended just before', { open: true, before: NOBODY }],
  ['a caller taken between the clicks', { between: QSO, gap: 400 }], ['a contact ended between the clicks', { open: true, between: NOBODY, gap: 400 }],
  // A caller taken or a contact ended while the mouse rests off the lists, and a quick move aimed so long after it. The
  // hand sets off EYE_MS after what it aimed at was on screen: before the card is due, just after it, long after it.
  ...[150, 400, 700].map((d) => [`aimed ${d} ms after a caller is taken`, { before: QSO, dash: d }]),
  ...[150, 400, 700].map((d) => [`aimed ${d} ms after a contact ended`, { open: true, before: NOBODY, dash: d }]),
  // The mouse at rest on a row in the upper half while the card is due, in a list that has just heard a new period.
  ['the mouse resting there as a caller is taken', { before: QSO, rest: true }], ['the mouse resting there as a contact ends', { open: true, before: NOBODY, rest: true }],
]
const EYE_MS = 200
let unseen = 0

async function clicks(size, name) {
  const tag = `${name} at ${size.name}`
  const p = await open(size, name)
  let none
  try {
    await p.reset()
    none = await p.read()
    say(none.card === 0 && !none.dialog && none.top, `${tag}: nobody picked, the card is gone (${none.card} px), Stop TX on top`)
    await p.shot(`on-nobody-${name}-${size.w}`)
    await p.push(QSO); await sleep(900)
    const some = await p.read()
    say(some.card > 20 && some.about.includes(CALLER), `${tag}: a station, the card is back (${some.card} px, ${some.about})`)
    say(some.frame === none.frame && some.top, `${tag}: Stop TX, Tune, the strip and the dock stand where they stood${some.frame === none.frame ? '' : `: ${none.frame} -> ${some.frame}`}`)
    await p.shot(`on-picked-${name}-${size.w}`)

    const lists = BOARDS[name].lists
    let n = 0
    for (const [i, w] of lists.entries()) for (const [k, [what, c]] of CASES.entries()) {
      // CI: on the three layouts every case in the list that the card moves (the first), every fourth one in the others;
      // with the one-line card, the column and the card under Band Activity, every second one and every fourth; the resting
      // mouse there alone, always.
      if (c.rest ? name !== 'under' || i > 0 : !ALL && (k + i) % (i > 0 ? 4 : ['line', 'column', 'under'].includes(name) ? 2 : 1)) continue
      /** One double-click; false where the hand's timing slipped and it has to be made again. */
      const once = async () => {
        await p.reset()
        if (c.open) { await p.push(QSO); await sleep(1000) }
        if (c.dash) { await p.push(c.before); await sleep(c.dash) }
        if (c.rest) { await p.hear(); await sleep(400) }
        const aimed = await p.evaluate('performance.now()')
        const rows = (await p.rows(w)).filter((r) => r.call !== CALLER)
        if (!rows.length) { say(false, `${tag}, ${w}: no row in reach`); return true }
        const at = rows[Math.floor(rows.length / (c.rest ? 4 : 2))]
        if (c.dash) {
          await sleep(EYE_MS - 30)
          await p.evaluate('window.__cc.setOff = null, 1')
          await p.move({ x: 60, y: 3 })
          // The card changed after the aim and the hand set off later than a hand does, or changed before it and the hand
          // was faster than one (a slow computer): made again.
          const { off, change } = await p.evaluate('(() => { const off = window.__cc.setOff; return { off, change: window.__cc.changes.filter((t) => t < off).at(-1) ?? 0 } })()')
          if (change > aimed ? off - change >= EYE_MS - 5 : off - change <= EYE_MS + 5) return false
          if (change > aimed) unseen++
          for (let s = 1; s <= 4; s++) { await p.move({ x: 3 + ((at.x - 3) * s) / 4, y: 3 + ((at.y - 3) * s) / 4 }); await sleep(15) }
        } else {
          await p.move(at)
          if (c.rest) await sleep(600)
          if (c.before) { await p.push(c.before); await sleep(c.rest ? 800 : 100) }
        }
        await p.press(at, 1)
        if (c.between) { await sleep(60); await p.push(c.between) }
        await sleep(c.gap ?? 120)
        await p.press(at, 2)
        await sleep(150)
        const worked = await p.evaluate('globalThis.__worked()')
        doubles++; n++
        // (Guided's own guard refuses a press on a row that just moved: there a double-click may work nobody.)
        if (worked.join() !== at.call && !(w === 'guidedWorkable' && worked.length === 0 && (c.before || c.between))) say(false, `${tag}, a double-click in ${w}, ${what}: aimed at ${at.call}, worked ${worked.join(', ') || 'nobody'}`)
        return true
      }
      for (let i = 0; i < 4 && !(await once()); i++);
    }
    say(true, `${tag}: ${n} double-clicks made`)

    // IT COMES, where the mouse rests: on a list it moves, only once the mouse has left; on one it does not, by itself.
    const [moves, stays] = lists
    await p.reset()
    let at = (await p.rows(moves)).at(-1)
    await p.move(at); await p.press(at, 1); await sleep(2500)
    const held = (await p.read()).card
    await p.move({ x: 3, y: 3 }); await sleep(900)
    const after = await p.read()
    say(held === 0 && after.card === some.card, `${tag}: a click in ${moves}, which it moves: ${held} px while the mouse is there, ${after.card} px once it has left`)
    await p.reset()
    at = (await p.rows(stays))[1]
    await p.move(at); await p.press(at, 1); await sleep(600)
    const soon = await p.evaluate('window.__cc.read().card')
    await sleep(900)
    const then = await p.read()
    say(soon === 0 && then.card === some.card, `${tag}: a click in ${stays}, which it does not move: ${soon} px after 0.6 s, ${then.card} px after 1.5 s, the mouse still there`)
    say(then.frame === none.frame && then.top, `${tag}: Stop TX, Tune, the strip and the dock stand where they stood at the end`)
    await p.still(tag)

    // THE CONTROL: the card put back under a resting mouse.
    if (name === 'classic') {
      await p.reset()
      await p.move((await p.rows(moves)).at(-1)); await sleep(300)
      const before = await p.evaluate('window.__cc.seen.moved.length')
      await p.evaluate(`(() => { const w = document.querySelector('.board-canvas .board-widget[data-widget=recall]'); w.hidden = false; w.style.display = 'flex'; return 1 })()`); await sleep(300)
      say((await p.evaluate('window.__cc.seen.moved.length')) > before, 'CONTROL: the card put back by hand under the mouse is caught')
    }
  } finally { await p.close() }
  await room(size, name, none)
}

/** The room it gives, `a` read with the switch on: the same board with it off keeps the card with nobody picked. */
async function room(size, name, a) {
  const tag = `${name} at ${size.name}`
  const p = await open(size, name, { on: false })
  try {
    await p.reset()
    const b = await p.read()
    const px = (m, w, i) => Number(m.lists[w].split(',')[i])
    const own = name === 'column'
    const grew = own ? px(a, 'bandActivity', 2) + px(a, 'rxfreq', 2) - px(b, 'bandActivity', 2) - px(b, 'rxfreq', 2) : Object.keys(a.lists).reduce((n, w) => n + px(a, w, 3) - px(b, w, 3), 0)
    say(b.card > 20 && grew >= (own ? 150 : b.card - 1), `${tag}: off, the card stands there with nobody (${b.card} px); on, the lists have ${Math.round(grew)} px more ${own ? 'width' : 'height'}`)
    say(a.frame === b.frame, `${tag}: Stop TX, Tune, the strip and the dock stand at one place, on or off`)
    await p.shot(`off-nobody-${name}-${size.w}`)
  } finally { await p.close() }
}

/** The switch by the keyboard alone, on the stock Classic board; kept over a reload; there while the card is closed up. */
async function byHand() {
  const p = await open(FLOOR, 'classic', { stock: 'classic' })
  try {
    const gear = `[...document.querySelectorAll('.board-edit-cap[data-edit-item=recall] .be-gear')].find((e) => e.getBoundingClientRect().height > 0)`
    const items = `[...document.querySelectorAll('[role=menuitem]')]`
    const focus = async (expr, what) => { const ok = await p.evaluate(`(() => { const e = ${expr}; if (!e) return false; e.focus(); return document.activeElement === e })()`); if (!ok) throw new Error(`by hand: no ${what} to give the keyboard`); await sleep(80) }
    const enter = async () => { await p.key('Enter', 'Enter', 13); await sleep(450) }
    const edit = async () => {
      await focus(`[...document.querySelectorAll('.board-menu-btn')].find((b) => b.getBoundingClientRect().width)`, 'Boards menu'); await enter()
      const n = await p.evaluate(`${items}.findIndex((e) => /Edit this board/.test(e.textContent))`)
      if (n < 0) throw new Error('by hand: Boards has no Edit this board')
      for (let i = 0; i < 20 && !(await p.evaluate(`/Edit this board/.test(document.activeElement?.textContent ?? '')`)); i++) { await p.key('ArrowDown', 'ArrowDown', 40); await sleep(60) }
      await enter()
    }
    /** Tab from the card's cap to its ⚙, and open it. */
    const options = async () => {
      await focus(`(() => { const c = document.querySelector('.board-edit-cap[data-edit-item=recall]'); return c?.matches('[tabindex]') ? c : c?.querySelector('[tabindex], button') })()`, 'cap')
      for (let i = 0; i < 6 && !(await p.evaluate(`document.activeElement === ${gear}`)); i++) { await p.key('Tab', 'Tab', 9); await sleep(80) }
      if (!(await p.evaluate(`document.activeElement === ${gear}`))) throw new Error('by hand: Tab never reached the card’s ⚙')
      await enter()
      return p.evaluate(`${items}.map((e) => { const q = e.getBoundingClientRect(); return { says: e.textContent, whole: e.scrollWidth <= e.clientWidth + 1 && q.left >= 0 && q.right <= innerWidth && q.top >= 0 && q.bottom <= innerHeight && [...e.children].every((k) => k.scrollWidth <= k.clientWidth + 1) } })`)
    }
    const done = async () => { await p.key('Escape', 'Escape', 27); await sleep(200); await p.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Done' && e.getBoundingClientRect().height); b?.focus(); return 1 })()`); await enter(); await p.move({ x: 3, y: 3 }); await sleep(1300) }
    const kept = () => p.evaluate(`(JSON.parse(localStorage.getItem('nexus.boards.library') ?? 'null')?.homes?.ft?.boards ?? []).map((b) => b.settings?.recall?.closeUp ?? null)`)
    const was = (await p.read()).card
    await edit()
    const list = await options()
    say(list.length === 1 && /Close up when nobody is picked$/.test(list[0].says), `by hand: the card’s ⚙, reached by Tab, offers ${JSON.stringify(list.map((x) => x.says))}`)
    await p.shot('switch')
    if (!(await p.evaluate(`document.activeElement?.getAttribute('role') === 'menuitem'`))) await p.key('ArrowDown', 'ArrowDown', 40)
    await enter(); await done()
    const now = await p.read()
    say(was > 20 && now.card === 0 && (await kept()).join() === 'true', `by hand: switched on by Enter, the card (${was} px) is gone after Done, kept in a board of the operator’s own`)
    await p.call('Page.reload'); await p.drawn(); await p.move({ x: 3, y: 3 }); await sleep(1200)
    say((await p.read()).card === 0, 'by hand: a reload keeps it')
    await edit()
    say((await p.read()).card > 20, 'by hand: closed up, Edit this board draws the card again, with its ⚙')
    const cut = []
    const LOCALES = await p.evaluate(`import('/src/i18n/index.ts').then((m) => m.availableLocales())`)
    for (const text of ['normal', 'large']) for (const l of LOCALES) {
      await p.evaluate(`import('/src/i18n/index.ts').then((m) => { m.setLocale(${JSON.stringify(l)}); document.documentElement.setAttribute('data-text-size', ${JSON.stringify(text)}); return 1 })`); await sleep(120)
      const m = await options()
      if (m.length !== 1 || !m[0].whole) cut.push(`${l} ${text}: ${JSON.stringify(m)}`)
      await p.key('Escape', 'Escape', 27); await sleep(150)
    }
    say(LOCALES.length === 9 && cut.length === 0, `by hand: the switch’s words are whole in ${LOCALES.length} languages, Normal and Large${cut.length ? `: ${cut[0]}` : ''}`)
    await p.evaluate(`import('/src/i18n/index.ts').then((m) => { m.setLocale('en'); document.documentElement.setAttribute('data-text-size', 'normal'); return 1 })`); await sleep(200)
    await options()
    if (!(await p.evaluate(`document.activeElement?.getAttribute('role') === 'menuitem'`))) await p.key('ArrowDown', 'ArrowDown', 40)
    await enter(); await done()
    say((await p.read()).card === was, 'by hand: switched off again, the card stands there with nobody, as before')
  } finally { await p.close() }
}

try {
  const jobs = [byHand]
  for (const name of Object.keys(BOARDS)) for (const size of ALL ? [FLOOR, FHD] : [name === 'guided' || name === 'roster' ? FHD : FLOOR]) jobs.push(() => clicks(size, name))
  await pool(jobs.map((j) => () => j().catch((e) => { reds.push(String(e)); console.log(`RED ${e.stack ?? e}`) })), 5)
} finally { await app.stop() }
if (doubles === 0) reds.push('no double-click was made')
if (unseen === 0) reds.push('no hand ever set off just after the card changed: that case was not tried')
console.log(reds.length ? `cardclose: ${reds.length} RED` : `cardclose: every check held: ${doubles} double-clicks (${unseen} by a hand that set off as the card changed), ${frames} frames, in ${Math.round((Date.now() - t0) / 1000)} s`)
process.exit(reds.length ? 1 : 0)
