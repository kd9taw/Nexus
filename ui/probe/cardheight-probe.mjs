// THE HEIGHT OF FT'S CALLSIGN CARD, in the real app in real Chrome: `scripts/browser-probe --desktop cardheight`.
//
// The card is one height whoever it is about, so that no list under it moves; the operator sets that height by its
// handle, and it starts tall enough for the last contact's date, which stands straight under the name. On FT's Classic,
// Roster and Guided boards at 1366×768 and 1920×1080, at the standard and the Large text size, over a station with every
// badge, a callbook name and a note, one that answers the operator, one with a long name and place that answers too, one
// new to the log, and nobody, each with its distance and bearing, held here:
//   THE DATE    as the board comes, the last contact's date, band and mode are whole inside the card with nothing
//               scrolled, under the name and over the place, in the nine languages; a station new to the log has no
//               such line (Roster at 1366 draws the one-line card, which has none);
//   THE ROOM    in Classic at 1366×768 Stations keeps at least 160 px of the 196 it had under the old card;
//   NOTHING MOVES  at 60, 100, 150 and 200 % the card is one height for all five, and no row of any list moves;
//   THE LISTS   none stands under its own least height, at any of them;
//   THE FRAME   Stop TX (topmost), Tune, the transmit strip and the dock stand where they stood as the board came;
//   BY HAND     the handle under the card dragged 60 px: the card is taller by that within half a step, the board kept
//               it, a reload draws it again; Shift and the down arrow on its cap in edit mode: one step more; the Size
//               dialog says it in percent; no handle of the card says "Fixed height";
//   CLAMPED     a height out of range is drawn at the end of the range, a damaged one at the usual height, and at 200 %
//               the card is never over half of a small window, also when the window shrinks under it.
// CONTROLS: the card at its old height must lose the date, and a card as tall as what it holds must move a list.
// CARDHEIGHT_SHOTS=<folder> writes a picture of each board as it comes.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep } from './realapp.mjs'
import { FHD, FLOOR } from './sizes.mjs'

const STUB = `
const __subs: any[] = []
;(globalThis as any).__push = (top: any) => { const { radio, ...rest } = top; Object.assign(snapshot, rest); Object.assign(snapshot.radio, radio); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }
const NOW = Math.floor(Date.now() / 1000)
const Q = (call: string, notes: string) => [
  { id: 'a' + call, call, whenUnix: NOW - 86400 * 40, band: '20m', mode: 'FT8', rstSent: '-07', rstRcvd: '-12', comment: 'tnx QSO', notes, confirmed: true },
  { id: 'b' + call, call, whenUnix: NOW - 86400 * 400, band: '40m', mode: 'FT8', rstSent: '-10', rstRcvd: '-15', comment: '', notes: '', confirmed: false } ]
const LOG: any = { N9BNE: Q('N9BNE', 'Barry, Indy club'), W9XYZ: Q('W9XYZ', ''), DL1ABC: Q('DL1ABC', '') }
export async function rotatorBearingToCall(): Promise<any> { return { km: 412, pointed: { bearing: 132, to: 'grid', grid: 'EM69', country: null } } }
export async function askLog(q: any): Promise<any> {
  if (q.kind === 'callHistory') { const qsos = LOG[q.call] ?? []; return { qsos, count: qsos.length, workedBefore: qsos.length > 0, dupeThisBand: qsos.length > 0, lastUnix: qsos[0]?.whenUnix ?? null, confirmedCount: qsos.length ? 1 : 0, bands: [], modes: [] } }
  if (q.kind === 'entity') return { newEntity: false, slots: { workedEver: true, bandUnknown: false, bandsWorked: ['20m', '40m'], modesWorked: ['SSB'] } }
  throw new Error('no log')
}
const BOOK: any = { N9BNE: { name: 'Barry N Evans', qth: 'Indianapolis', grid: 'EM69vu', state: 'IN' }, W9XYZ: { name: 'Dale R Hughes', qth: 'Fort Wayne', grid: 'EN71', state: 'IN' }, DL1ABC: { name: 'Hans-Joachim Oberhauser', qth: 'Garmisch-Partenkirchen', grid: 'JN57nm', state: null, country: 'Fed. Rep. of Germany' } }
export async function qrzLookup(call: string): Promise<any> { const b = BOOK[call]; return b ? { call, nickname: null, country: 'United States', dxcc: 291, cqZone: 4, ituZone: 8, image: null, ...b } : null }
`
const CALLS = ['K0ABC', 'W7XYZ', 'N4QQA', 'K1ZZB', 'W8XXC', 'N5QZD', 'K2ZQE', 'W9XQF', 'N6QXG', 'K3ZXH', 'W0XZI', 'N7QQJ', 'K4ZZK', 'W1XXL', 'W9XYZ', 'DL1ABC']
const HEARD = {
  stations: CALLS.map((call, i) => ({ call, grid: 'EM28', snr: 10 - i, lastHeardSlot: 100, heardCount: 1, presence: 'heard', worked: false, freqHz: 400 + i * 40, calling: i > 13 ? 'KD9TAW' : null, country: 'United States' })),
  recentDecodes: CALLS.map((from, i) => ({ from, snr: 10 - i, dtSec: 0.1, freqHz: i % 2 ? 1500 : 300 + i * 40, message: `CQ ${from} EM28`, isCq: true, directedToMe: false, worked: false, country: 'United States', tier: 'FT8', rv: 0 })),
  radio: { slot: 100 },
}
const WHO = [null, 'N9BNE', 'W9XYZ', 'DL1ABC', 'K4ZZK']
const WORKED = WHO.slice(1, 4)
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.zoomResetDone',
  'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.firstRunDismissed'].map((k) => [k, '1']))
const READ = `(() => { const ft = document.querySelector('main.board-frame[data-frame=ft]'), vis = (e) => !!e && !e.closest('[hidden]') && e.getBoundingClientRect().height > 0
  const box = (e) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map((n) => Math.round(n * 2) / 2).join() }
  const c = [...ft.querySelectorAll('[data-widget=recall] .recall-card')].find(vis); if (!c) return null
  const r = c.getBoundingClientRect(), last = c.querySelector('.recall-last, .recall-log-row'), row = last?.getBoundingClientRect(), stop = [...ft.querySelectorAll('.op-btn.stop')].find(vis), q = stop.getBoundingClientRect()
  const lists = [...ft.querySelectorAll('.board-canvas .board-widget')].filter((e) => vis(e) && !['recall', 'guidedContact'].includes(e.dataset.widget))
  const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
  return { line: c.classList.contains('recall-line'), h: Math.round(r.height * 2) / 2, w: Math.round(r.width), scrolled: c.scrollTop, bar: c.offsetHeight - c.clientHeight > 4, date: row ? row.bottom <= r.top + c.clientTop + c.clientHeight + 0.5 && row.top >= r.top && row.height > 0 && [...last.children].slice(0, 2).every((e) => e.getBoundingClientRect().right <= r.right && e.scrollWidth <= e.clientWidth + 1) : null,
    says: last?.textContent ?? null, under: row ? row.top >= c.querySelector('.recall-name-row').getBoundingClientRect().bottom - 0.5 && row.bottom <= c.querySelector('.recall-where').getBoundingClientRect().top + 0.5 : null, geo: !!c.querySelector('.recall-geo'), calling: !!c.querySelector('.recall-calling'), needs: row ? Math.ceil(row.bottom - r.top + c.scrollTop + r.height - c.clientHeight - c.clientTop) : null, vh: innerHeight,
    lists: Object.fromEntries(lists.map((e) => [e.dataset.widget, box(e)])), low: lists.filter((e) => e.getBoundingClientRect().height + 1 < parseFloat(getComputedStyle(e).minHeight || 0)).map((e) => e.dataset.widget),
    column: (() => { const l = c.closest('.board-cell'); return l.scrollHeight - l.clientHeight })(),
    frame: { stop: box(stop), tune: box([...ft.querySelectorAll('.op-btn.tune')].find(vis)), strip: box([...ft.children].find((k) => k.contains(stop))), dock: box(ft.lastElementChild) }, stopTop: stop.contains(top),
    who: c.textContent.slice(0, 40), dialog: [...document.querySelectorAll('[role=dialog]')].some(vis) } })()`

const app = await startApp('cardheight', { stub: STUB })
const reds = []
const say = (ok, what) => { if (!ok) reds.push(what); console.log(`${ok ? 'ok ' : 'RED'} ${what}`) }
let boards = null
const mine = (name, height) => ({ ...boards[name], ...(boards[name].own ? { layouts: boards[name].own } : {}), own: undefined, id: 'mycard', name: 'My board', settings: { ...boards[name].settings, ...(height === undefined ? {} : { recall: { height } }) } })

async function open(size, name, { text = 'normal', own = null } = {}) {
  const p = await app.openPage('operate', size, { ...SEEN, 'nexus-text-size': text, 'nexus.operateLayout': name === 'Classic' ? 'classic' : 'roster', ...(boards ? { 'nexus.boards.place': JSON.stringify({ v: 1, places: { ft: own ? own.id : boards[name].id } }) } : {}),
    ...(own ? { 'nexus.boards.library': JSON.stringify({ v: 2, homes: { ft: { boards: [own] } } }) } : {}) })
  p.drawn = async () => {
    for (let i = 0; i < 160; i++) { await sleep(250); if (await p.evaluate(`!!(document.querySelector('main.board-frame[data-frame=ft] .op-btn.stop') && globalThis.__push)`).catch(() => false)) { await p.evaluate(`globalThis.__push(${JSON.stringify(HEARD)})`); await sleep(1200); if (await p.read()) return; throw new Error(`${name} at ${size.name}: no card on the board`) } }
    throw new Error(`${name} never drew at ${size.name}`)
  }
  p.read = () => app.settle(p, READ, 60)
  await p.drawn()
  p.about = async (call) => { await p.evaluate(`globalThis.__push({ qso: ${call ? JSON.stringify({ dxcall: call, dxgrid: null, state: 'report', txNow: null }) : 'null'} })`); await sleep(700); return p.read() }
  p.speak = async (locale) => { await p.evaluate(`import('/src/i18n/index.ts').then((m) => { m.setLocale(${JSON.stringify(locale)}); return m.getLocale() })`); await sleep(120) }
  p.mouse = (type, x, y, more = {}) => p.call('Input.dispatchMouseEvent', { type, x, y, ...more })
  p.at = (expr) => p.evaluate(`(() => { const e = ${expr}; if (!e) return null; const q = e.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`)
  p.click = async (expr) => { const at = await p.at(expr); if (!at) throw new Error(`nothing to press: ${expr}`); await p.mouse('mouseMoved', at.x, at.y); for (const type of ['mousePressed', 'mouseReleased']) await p.mouse(type, at.x, at.y, { button: 'left', clickCount: 1 }); await sleep(350) }
  p.kept = () => p.evaluate(`(JSON.parse(localStorage.getItem('nexus.boards.library') ?? 'null')?.homes?.ft?.boards ?? []).map((b) => b.settings?.recall?.height ?? null)`)
  p.plant = async (css) => { await p.evaluate(`(() => { document.getElementById('plant')?.remove(); const s = document.createElement('style'); s.id = 'plant'; s.textContent = ${JSON.stringify(css)}; document.head.append(s); return 1 })()`); await sleep(300) }
  return p
}
const movedOf = (a, b) => Object.keys(a).filter((k) => k !== 'guidedWorkable' && a[k] !== b[k]).map((k) => `${k} ${a[k]} -> ${b[k]}`)
/** The card with nobody and about each station: one height, no list moved. */
async function everybody(p) {
  const all = []
  for (const who of WHO) all.push(await p.about(who))
  return { all, still: all.every((m) => Math.abs(m.h - all[0].h) <= 0.5), moved: all.flatMap((m) => movedOf(all[0].lists, m.lists)) }
}

try {
  const first = await open(FHD)
  boards = await first.evaluate(`import('/src/features/widgets/ft/ftBoards.tsx').then((m) => JSON.parse(JSON.stringify({ Classic: m.FT_CLASSIC_BOARD, Roster: m.FT_ROSTER_BOARD, Guided: m.FT_GUIDED_BOARD })))`)
  const LOCALES = await first.evaluate(`import('/src/i18n/index.ts').then((m) => m.availableLocales())`)
  await first.close()
  // (The stock Roster board's card is put on by the screen, over Band Activity: here it is on the board itself.)
  const col = (x, ...ks) => ({ x, y: 0, w: 1, h: 1, items: ks.map((k) => ({ key: k, widget: k })) })
  const over = { cols: 2, colWeights: [1.2, 1], cells: [col(0, 'callRoster'), col(1, 'recall', 'bandActivity', 'rxfreq')] }
  boards.Roster.own = { md: over, lg: over, xl: over }

  for (const size of [FLOOR, FHD]) for (const text of ['normal', 'large']) for (const name of ['Classic', 'Roster', 'Guided']) {
    if (name === 'Guided' && size === FLOOR) continue // Guided's board has no card at this width.
    const tag = `${name} at ${size.name}, ${text} text`
    const p = await open(size, name, { text })
    const { all, still, moved } = await everybody(p)
    const [idle, ...some] = all
    say(!idle.dialog && idle.stopTop, `${tag}: drawn, nothing over it, Stop TX on top`)
    say(some.every((m) => m.scrolled === 0) && (idle.line ? name === 'Roster' && size === FLOOR : some.slice(0, 3).every((m) => m.date === true) && some[3].date === null), `${tag}: ${idle.line ? 'the one-line card' : `the last contact's date is whole in the card as it comes (${idle.h} px tall, ${idle.w} wide; it needs ${some.map((m) => m.needs ?? 0)})`}`)
    if (!idle.line) {
      say(some.slice(0, 3).every((m) => m.under && /^\d\d [A-Z][a-z]{2} \d\d20m FT8/.test(m.says)) && some[3].says === null, `${tag}: it says "${some[0].says}", under the name and over the place; a station new to the log has no such line`)
      say(some.every((m) => m.geo) && some[1].calling && some[2].calling, `${tag}: each card has its bearing, and two say whom they are calling`)
      const cut = []
      for (const call of WORKED) {
        await p.about(call)
        for (const locale of LOCALES) { await p.speak(locale); const m = await p.read(); if (!m.date || !m.under || m.scrolled) cut.push(`${call} ${locale} needs ${m.needs} of ${m.h}`) }
        await p.speak('en')
      }
      say(LOCALES.length === 9 && cut.length === 0, `${tag}: whole in the nine languages${cut.length ? `: ${cut.length} cut, ${cut[0]}` : ''}`)
    }
    if (name === 'Classic' && size === FLOOR && text === 'normal') { const h = Number(idle.lists.stations.split(',')[3]); say(h >= 160, `${tag}: Stations keeps ${h} px`) }
    say(some.every((m) => !m.bar), `${tag}: no sideways scrollbar in the card`)
    say(still && moved.length === 0, `${tag}: one height for nobody and four stations, no list moved${still ? '' : `: ${all.map((m) => m.h)} px`}${moved.length ? `: ${moved[0]}` : ''}`)
    say(idle.low.length === 0, `${tag}: no list under its least height${idle.low.length ? `: ${idle.low}` : ''} (its column scrolls ${idle.column} px)`)
    if (process.env.CARDHEIGHT_SHOTS) { await p.about('N9BNE'); const { data } = await p.call('Page.captureScreenshot', { format: 'png' }); await writeFile(join(process.env.CARDHEIGHT_SHOTS, `card-${name}-${size.w}x${size.h}-${text}.png`), Buffer.from(data, 'base64')) }
    if (name === 'Classic' && text === 'normal' && size === FLOOR) {
      await p.plant('.recall-card { --card-usual: 6.4em !important }')
      say((await p.about('N9BNE')).date === false, 'CONTROL: the card at its old height is caught without its date')
      await p.plant('.cockpit-recall-hold { flex: 0 0 auto !important }')
      const loose = await everybody(p)
      say(!loose.still && loose.moved.length > 0, `CONTROL: a card as tall as what it holds is caught moving a list (${loose.moved[0] ?? 'nothing moved'})`)
    }
    await p.close()
    if (idle.line || text === 'large') continue
    const o = await open(size, name, { own: mine(name) }), asIs = await o.read()
    await o.close()
    for (const height of [0.6, 1.5, 2]) {
      const q = await open(size, name, { own: mine(name, height) })
      const at = await everybody(q)
      const m = at.all[0]
      say(Math.abs(m.h - Math.min(asIs.h * height, m.vh / 2)) <= 2, `${tag}, set to ${height * 100} %: ${m.h} px (${asIs.h} px as it comes)`)
      say(at.still && at.moved.length === 0 && m.low.length === 0, `${tag}, set to ${height * 100} %: no list moves or stands under its least height${at.moved[0] ? `: ${at.moved[0]}` : ''}${m.low.length ? `: ${m.low}` : ''} (its column scrolls ${m.column} px)`)
      say(JSON.stringify(m.frame) === JSON.stringify(asIs.frame) && m.stopTop, `${tag}, set to ${height * 100} %: Stop TX, Tune, the strip and the dock stand where they stood`)
      await q.close()
    }
  }

  // BY HAND, on a board of the operator's own.
  for (const size of [FLOOR, FHD]) {
    const p = await open(size, 'Classic', { own: mine('Classic') })
    const was = await p.about('N9BNE')
    const card = `[...document.querySelectorAll('[data-widget=recall] .recall-card')].find((e) => e.getBoundingClientRect().height > 0)`
    const over = await p.at(card)
    await p.mouse('mouseMoved', over.x, over.y); await sleep(400)
    const grip = await p.at(`document.querySelector('.board-edit-handle[data-live][data-handle=bottom]')`)
    say(grip != null, `by hand at ${size.name}: the card has a handle on its lower edge`)
    if (!grip) { await p.close(); continue }
    await p.mouse('mouseMoved', grip.x, grip.y)
    await p.mouse('mousePressed', grip.x, grip.y, { button: 'left', buttons: 1, clickCount: 1 })
    for (let d = 10; d <= 60; d += 10) await p.mouse('mouseMoved', grip.x, grip.y + d, { button: 'left', buttons: 1 })
    await sleep(200)
    const says = await p.evaluate(`document.querySelector('.board-edit-handle[data-dragging]')?.textContent ?? null`)
    await p.mouse('mouseReleased', grip.x, grip.y + 60, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(500)
    const now = await p.read(), kept = await p.kept()
    say(Math.abs(now.h - was.h - 60) <= was.h / 20 + 1 && kept.length === 1 && says === `height ${Math.round(kept[0] * 100)} %`, `by hand at ${size.name}: dragged 60 px, ${was.h} -> ${now.h} px, "${says}", the board keeps ${kept}`)
    say(JSON.stringify(now.frame) === JSON.stringify(was.frame) && now.stopTop, `by hand at ${size.name}: Stop TX, Tune, the strip and the dock stand where they stood`)
    await p.call('Page.reload'); await p.drawn()
    say((await p.about('W9XYZ')).h === now.h, `by hand at ${size.name}: a reload draws it again, for another station`)
    const item = (re) => `[...document.querySelectorAll('[role=menuitem]')].find((e) => ${re}.test(e.textContent))`
    await p.click(`[...document.querySelectorAll('.board-menu-btn')].find((b) => b.getBoundingClientRect().width)`)
    await p.click(item(/Edit this board/))
    const cap = `document.querySelector('.board-edit-cap[data-edit-item=recall]')`
    await p.evaluate(`(() => { const c = ${cap}; (c.matches('[tabindex]') ? c : c.querySelector('[tabindex], button')).focus(); return 1 })()`); await sleep(300)
    for (const type of ['rawKeyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 8 })
    await sleep(400)
    const stepped = await p.kept()
    say(Math.abs(stepped[0] - kept[0] - 0.1) < 0.001, `by hand at ${size.name}: Shift and the down arrow, ${kept} -> ${stepped}`)
    const handles = await p.evaluate(`[...document.querySelectorAll('.board-edit-handle[data-handle-of=recall]')].map((e) => [e.dataset.handle, 'fixed' in e.dataset, e.textContent])`)
    say(handles.some(([id]) => id === 'bottom') && handles.every(([, fixed]) => !fixed), `by hand at ${size.name}: in edit mode its handles are ${JSON.stringify(handles.map(([id]) => id))}, none "Fixed height"`)
    await p.click(`${cap}.querySelector('.be-more')`); await p.click(item(/^Size/))
    const said = await p.evaluate(`document.querySelector('[data-size-height]')?.textContent.trim() ?? null`)
    say(said === `${Math.round(stepped[0] * 100)} % of its usual height`, `by hand at ${size.name}: the Size dialog says "${said}"`)
    await p.close()
  }

  // CLAMPED.
  const usual = await open(FHD, 'Classic', { own: mine('Classic') }), plain = (await usual.read()).h
  await usual.close()
  for (const [kept, share] of [[99, 2], [-5, 0.6], ['tall', 1], [null, 1], [{}, 1]]) {
    const p = await open(FHD, 'Classic', { own: mine('Classic', kept) })
    const { h } = await p.read()
    say(Math.abs(h - plain * share) <= 2, `clamped: ${JSON.stringify(kept)} kept is drawn at ${share * 100} % (${h} px)`)
    await p.close()
  }
  const p = await open(FHD, 'Classic', { own: mine('Classic', 2) })
  for (const small of [{ w: 1366, h: 600, scale: 1 }, { w: 1366, h: 480, scale: 1 }]) {
    await p.resize(small); await sleep(900)
    const m = await p.read()
    say(m != null && (m.h <= small.h / 2 + 1 && m.stopTop && m.low.length === 0), `clamped: shrunk to ${small.w}x${small.h} at 200 %, the card is ${m?.h} px, Stop TX on top`)
  }
  await p.resize(FHD); await sleep(900)
  say(Math.abs((await p.read()).h - plain * 2) <= 2, 'clamped: the window large again, the card is 200 % again')
  await p.close()
} catch (e) { reds.push(String(e)); console.log(`RED ${e.stack ?? e}`) } finally { await app.stop() }
console.log(reds.length ? `cardheight: ${reds.length} RED` : 'cardheight: every check held')
process.exit(reds.length ? 1 : 0)
