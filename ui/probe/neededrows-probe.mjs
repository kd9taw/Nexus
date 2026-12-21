// THE NEEDED BOARD DRAWS THE ROWS IN VIEW, in the real app in real Chrome: `scripts/browser-probe --desktop neededrows`.
//
// With a busy feed and a young log the board lists thousands of stations, and it drew every one as a real row of some
// thirteen elements: the pop-out, which opens by itself on a fresh install, held gigabytes. It now draws the rows in view
// and a few beyond them (components/useRowWindow.ts). jsdom lays nothing out and so draws them all; what is held here,
// with 5,000 needs whose rows are of several heights:
//   HOSTS    the Needed section, the pop-out, every cockpit's Needed pane, the dashboard rail's box and the Conditions box:
//            at the top, deep in the list and at its end, the rows drawn are those in view plus at most MARGIN each way,
//            they fill the view with no gap and no overlap, and each says its true place and the list's true length;
//   SIZES    the same in the pop-out at its smallest and at 1366×768 at 175 %, and with the app's own scale pinned at 150 %;
//   SCROLL   the wheel through the pop-out's list: in every frame the view is full of rows;
//   HOLD     a refresh with the same list, with new stations above, with one above and one near the top of the view, and
//            with every row re-ranked, read against where the list was scrolled; a new station over a list scrolled by a
//            few px, in the pop-out, the dashboard rail and Conditions; and a click on a heading;
//   KEYS     End, Home and the arrows reach a row that was not drawn, in view with the keyboard on it; a row that held the
//            keyboard keeps it when a refresh sends it thousands of places away, and Enter works that station;
//   PRESS    a real press and release with a refresh between them works no station, and the two clicks of a double-click
//            with a refresh between them each work the station drawn under the pointer at that click, never another;
//   SMALL    an empty list says so, and three rows are three rows;
//   COST     the page's elements and the longest pause over a refresh, printed (the elements are held to a ceiling).
// CONTROLS: a planted gap and a planted row count must each be caught.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a board never drew
import { startApp, sleep } from './realapp.mjs'
import { BELOW_FLOOR, FHD, FLOOR, UHD, css } from './sizes.mjs'

const NEEDS = 5000
/** The most rows drawn beyond those in view, on each side: the board's overscan, one cut by the edge, and one the keyboard holds. */
const MARGIN = 14
/** The pop-out's elements at 1920×1080 with 5,000 needs: the rows in view and the board's own controls. */
const NODES_MAX = 2500

// The list the page is served, and the calls it works. `__list` re-makes it: how many, which ranking, how many new ones on top.
const STUB = `
const BANDS = ['160m','80m','40m','30m','20m','17m','15m','12m','10m','6m']
const MODES = ['Digital','CW','Phone']
const TAGS = [['NewBand'], ['NewEntity'], ['NewMode','Confirm'], ['NewGrid','NewBand','NewMode','NewZone','Confirm','NewState']]
const W = globalThis as any
const call = (i: number) => 'K' + (i % 10) + String.fromCharCode(65 + (i % 26), 65 + (Math.floor(i / 26) % 26), 65 + (Math.floor(i / 676) % 26))
const make = (i: number, priority: number, name = call(i)) => ({ call: name, entity: 'Entity ' + (i % 300), band: BANDS[i % 10], zone: 1 + (i % 40), tags: TAGS[i % 7 < 4 ? i % 7 : 0],
  priority, headline: 'New band', mode: MODES[i % 3], freqMhz: 14 + (i % 350) / 1000, admittedAt: null, evidence: i % 5 ? 'heard by K9LC' : null })
W.__opts = { n: ${NEEDS}, rank: 0, fresh: 0, near: '' }
W.__needTick = 0
W.__worked = []
export async function getNeedAlerts(): Promise<any> {
  W.__needTick++
  const { n, rank, fresh, near } = W.__opts
  const old = Array.from({ length: n }, (_, i) => make(i, rank ? 1 + ((i * (7919 + 20 * rank)) % n) : n - i))
  // 'near' names a station: a new one like it is listed just below it.
  const at = Array.from({ length: n }, (_, i) => i).find((i) => call(i) === near)
  return [...Array.from({ length: fresh }, (_, i) => make(i, 1e6 - i, 'ZZ' + i + 'NEW')), ...(at === undefined ? [] : [make(at, n - at - 0.5, 'ZZ9NEAR')]), ...old]
}
export async function workSpot(_m: string, _f: number, _b: string, c: string): Promise<any> { W.__worked.push(c); return snapshot }
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen'].map((k) => [k, '1']))

const LIB = `(() => {
  const shown = (e) => e.getClientRects().length > 0
  const W = window
  /** The board on screen: its grid, the element that scrolls it, and the part of the list on screen (under the headings). */
  W.__board = () => {
    const g = [...document.querySelectorAll('.np-grid:not(.sp-grid)')].filter((e) => shown(e) && e.getBoundingClientRect().width > 0)[0]
    if (!g) return null
    let s = g; while (s && !/auto|scroll/.test(getComputedStyle(s).overflowY)) s = s.parentElement
    let top = g.querySelector('.np-header').getBoundingClientRect().bottom, bottom = innerHeight
    for (let e = g; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.overflowY !== 'visible' && e !== document.documentElement && e !== document.body) { const q = e.getBoundingClientRect(); const z = q.height / (e.offsetHeight || 1); top = Math.max(top, q.top + e.clientTop * z); bottom = Math.min(bottom, q.top + (e.clientTop + e.clientHeight) * z) } }
    return { g, s, top, bottom, rows: [...g.querySelectorAll('.np-row:not(.np-header)')] }
  }
  /** Where the board stands. 'lastTop' is on the screen, for the headings move too in a list scrolled a little. 'gap' is the worst hole or overlap between neighbours in view, or at the edges of the view, px. */
  W.__look = () => {
    const b = W.__board(); if (!b) return null
    const boxes = b.rows.map((r) => ({ r, q: r.getBoundingClientRect() }))
    const seen = boxes.filter((x) => x.q.bottom > b.top + 0.5 && x.q.top < b.bottom - 0.5).sort((x, y) => x.q.top - y.q.top)
    const at = (x) => Number(x.r.getAttribute('aria-rowindex'))
    let gap = seen.length ? Math.max(0, seen[0].q.top - b.top) : b.bottom - b.top
    for (let i = 1; i < seen.length; i++) gap = Math.max(gap, Math.abs(seen[i].q.top - seen[i - 1].q.bottom))
    const count = Number(b.g.getAttribute('aria-rowcount')), end = seen.at(-1)
    if (end && at(end) !== count) gap = Math.max(gap, b.bottom - end.q.bottom)
    const callOf = (x) => x && x.r.querySelector('.qrz-link-call').textContent
    return { drawn: boxes.length, inView: seen.length, first: callOf(seen[0]), firstAt: seen[0] ? at(seen[0]) : null, firstTop: seen[0] ? Math.round((seen[0].q.top - b.top) * 10) / 10 : null,
      last: callOf(end), lastTop: end ? Math.round(end.q.top * 10) / 10 : null, lastAt: end ? at(end) : null, inOrder: seen.every((x, i) => i === 0 || at(x) === at(seen[i - 1]) + 1), gap: Math.round(gap * 10) / 10,
      count, scroll: b.s.scrollTop, height: Math.round(b.bottom - b.top), scroller: b.s.className || b.s.tagName, said: Number(b.g.parentElement.querySelector('.np-count').textContent) }
  }
  W.__frames = (n = 2) => new Promise((ok) => { const f = (k) => k ? requestAnimationFrame(() => f(k - 1)) : setTimeout(ok, 0); f(n) })
  return 1
})()`
// App's own pollers, so a refresh comes when the probe asks for one. The page's clock is moved on a poll's period
// at each refresh, as the real timer's would have: a timer's read waits out a gap after the last read
// (features/spotFeed, five seconds for the needs), so two refreshes run by hand 2.5 s apart would read nothing new.
const INIT = `(() => { const real = window.setInterval; window.__polls = []; window.setInterval = (fn, ms, ...a) => { if (ms === 30000 || ms === 15000) window.__polls.push(fn); return real(fn, ms, ...a) }
  window.__ahead = 0; const rn = performance.now.bind(performance); performance.now = () => rn() + window.__ahead })()`

const reds = []
const red = (why) => { reds.push(why); console.error(`neededrows: RED — ${why}`) }
const say = (s) => console.log(`neededrows: ${s}`)
let never = 0
const app = await startApp('neededrows', { stub: STUB })

async function open(route, size, storage = {}) {
  const p = await app.openPage('stats', size, { ...SEEN, ...storage })
  await p.call('Page.enable', {})
  await p.call('Page.addScriptToEvaluateOnNewDocument', { source: INIT })
  await p.call('Page.navigate', { url: 'about:blank' })
  await p.call('Page.navigate', { url: app.origin + (route.startsWith('pop:') ? `/?panel=${route.slice(4)}` : `/#${route}`) })
  for (let i = 0; i < 240; i++) {
    await sleep(250)
    if (!(await p.evaluate(`window.__needTick > 0 && !!document.querySelector('.np-grid')`).catch(() => false))) continue
    await p.evaluate(LIB)
    if ((await p.evaluate('window.__look()'))?.drawn) break
  }
  await sleep(1500)
  p.look = async () => (await p.evaluate('window.__frames(3)'), p.evaluate('window.__look()'))
  p.scrollTo = async (px) => (await p.evaluate(`(window.__board().s.scrollTop = ${px}, 1)`), p.look())
  /** A refresh of the needs, served as \`opts\`, and the longest the page's frames stood still over it. */
  p.refresh = async (opts = {}) => {
    const r = await p.evaluate(`new Promise((ok) => { Object.assign(window.__opts, ${JSON.stringify(opts)}); let last = performance.now(), worst = 0, on = true
      const f = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; if (on) requestAnimationFrame(f) }; requestAnimationFrame(f)
      window.__ahead += 30000; last += 30000; window.__polls.forEach((fn) => fn()); setTimeout(() => { on = false; ok(Math.round(worst)) }, 2500) })`)
    return r
  }
  p.mouse = (type, x, y, more = {}) => p.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...more })
  p.key = async (key) => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { End: 35, Home: 36, ArrowUp: 38, ArrowDown: 40, Enter: 13 }[key], ...(key === 'Enter' && type === 'keyDown' ? { text: '\\r' } : {}) }) }
  return p
}

/** One reading judged: rows drawn, no hole, true places. */
function judge(at, m, { end = false } = {}) {
  if (!m || !m.drawn) { never++; red(`${at}: the board drew no row`); return }
  if (m.drawn > m.inView + 2 * MARGIN + 2) red(`${at}: ${m.drawn} rows drawn for ${m.inView} in view`)
  if (m.gap > 1.5) red(`${at}: a hole or an overlap of ${m.gap} px among the rows in view (${JSON.stringify(m)})`)
  if (m.count !== m.said + 1) red(`${at}: a screen reader is told ${m.count} rows of ${m.said} stations and the headings`)
  if (!m.inOrder || m.firstAt == null || Number.isNaN(m.firstAt)) red(`${at}: the rows in view do not say places that follow one another (${m.firstAt}…${m.lastAt})`)
  if (end && m.lastAt !== m.count) red(`${at}: the foot of the list shows row ${m.lastAt} of ${m.count}`)
}
/** Scrolled by a few px is not at the top: a new station moves no row in view. */
async function nudged(at, p) {
  const was = await p.scrollTo(10)
  await p.refresh({ fresh: 1 })
  const now = await p.look()
  await p.refresh({ fresh: 0 })
  await p.scrollTo(0)
  say(`${at}: scrolled 10 px, a new station above: ${JSON.stringify([was.last, was.lastTop])} to ${JSON.stringify([now.last, now.lastTop])}`)
  if (was.scroll < 5) red(`${at}: the list did not scroll: nothing was tried`)
  if (now.last !== was.last || Math.abs(now.lastTop - was.lastTop) > 1.5) red(`${at}: scrolled 10 px, a new station above moved the rows in view`)
}
async function walk(at, p) {
  // In a stacked cockpit the board stands below the fold of the screen's own scroller.
  await p.evaluate(`(window.__board()?.g.scrollIntoView({ block: 'center' }), 1)`)
  await p.scrollTo(0)
  const top = await p.look()
  say(`${at}: ${JSON.stringify(top)}`)
  judge(`${at}, top`, top)
  if (!top) return
  if (top.firstAt !== 2) red(`${at}: the first row says place ${top.firstAt}`)
  judge(`${at}, deep`, await p.scrollTo(31234))
  await p.scrollTo(1e8)
  const foot = await p.scrollTo(1e8)
  judge(`${at}, foot`, foot, { end: true })
  await p.scrollTo(0)
}

const slots = (id) => ({ rail1: id, rail2: 'clock', rail3: 'bandAdvisor', rail4: 'spaceWx' })
// Phone and CW open with their Needed pane shut; the ⊞ record docks it.
const docked = (v) => ({ [`nexus.panels.${v}.main`]: JSON.stringify({ v: 2, state: { needed: 'docked' }, share: {} }) })
const HOSTS = [
  ['Needed section', 'needed', FHD, {}], ['pop-out', 'pop:needed', FHD, {}],
  ...['phone', 'cw'].map((v) => [`${v} pane`, v, UHD, docked(v)]),
  ...['rtty', 'psk', 'js8', 'jtty'].map((v) => [`${v} pane`, v, UHD, {}]),
  ['phone pane, stacked', 'phone', BELOW_FLOOR, docked('phone')],
  ['dashboard rail box', 'phone', UHD, { 'nexus.dashrail.sections': JSON.stringify({ phone: true }), 'nexus.dashrail.config': JSON.stringify({ slots: slots('needed') }) }],
  ['Conditions box', 'connect', UHD, { 'nexus.connect.config': JSON.stringify({ slots: { left1: 'needed' }, tabs: {}, rotate: {}, overlays: {} }) }],
]
const ONLY = process.env.NEEDEDROWS_ONLY?.split(',')
const on = (part) => !ONLY || ONLY.includes(part)
let code = 0
try {
  if (on('hosts')) for (const [name, route, size, storage] of HOSTS) {
    const p = await open(route, size, storage)
    if (process.env.NEEDEDROWS_SHOTS) { const { data } = await p.call('Page.captureScreenshot', {}); (await import('node:fs')).writeFileSync(`${process.env.NEEDEDROWS_SHOTS}/${name.replace(/\W+/g, '-')}.png`, Buffer.from(data, 'base64')) }
    await walk(name, p)
    if (/rail|Conditions/.test(name)) await nudged(name, p)
    await p.close()
  }
  if (on('sizes')) for (const [size, storage] of [[{ w: 640, h: 420, scale: 1, name: 'a small window' }, {}], [BELOW_FLOOR, {}], [FLOOR, { 'nexus-ui-scale-mode': '150' }]]) {
    const p = await open('pop:needed', size, storage)
    await walk(`pop-out ${css(size)}${storage['nexus-ui-scale-mode'] ? ' at 150 %' : ''}`, p)
    await p.close()
  }
  const p = await open('pop:needed', FHD)
  if (on('cost')) {
    const pauses = []
    for (let i = 1; i <= 4; i++) pauses.push(await p.refresh({ rank: i }))
    const nodes = await p.evaluate(`document.querySelectorAll('*').length`)
    const heap = await p.call('Runtime.getHeapUsage', {})
    say(`COST, pop-out ${css(FHD)}, ${NEEDS} needs: ${nodes} elements, longest pause over each of four refreshes ${pauses.join(', ')} ms, script heap ${Math.round(heap.usedSize / 1e6)} MB`)
    if (nodes > NODES_MAX) red(`the pop-out holds ${nodes} elements with ${NEEDS} needs (at most ${NODES_MAX})`)
    await p.refresh({ rank: 0 })
  }
  if (on('scroll')) {
    await p.scrollTo(0)
    await p.evaluate(`(() => { window.__worst = { gap: 0, drawn: 0, frames: 0, back: 0 }; window.__watch = true; let was = -1
      const f = () => { const m = window.__look(); const w = window.__worst; w.frames++; w.gap = Math.max(w.gap, m.gap); w.drawn = Math.max(w.drawn, m.drawn - m.inView); if (m.scroll < was - 0.5) w.back++; was = m.scroll; if (window.__watch) requestAnimationFrame(f) }; requestAnimationFrame(f); return 1 })()`)
    for (let i = 0; i < 60; i++) { await p.mouse('mouseWheel', 600, 600, { deltaX: 0, deltaY: 120 + (i % 5) * 90, button: 'none' }); await sleep(16) }
    await sleep(600)
    const down = await p.evaluate('({ ...window.__worst })')
    const deep = await p.look()
    await p.evaluate('((window.__worst = { gap: 0, drawn: 0, frames: 0, back: 0 }), 1)')
    for (let i = 0; i < 60; i++) { await p.mouse('mouseWheel', 600, 600, { deltaX: 0, deltaY: -120 - (i % 5) * 90, button: 'none' }); await sleep(16) }
    await sleep(600)
    const up = await p.evaluate('((window.__watch = false), { ...window.__worst })')
    say(`SCROLL: to ${deep.scroll} px and back: down ${JSON.stringify(down)}, up ${JSON.stringify(up)}`)
    if (deep.scroll < 10000) red(`the wheel moved the list only ${deep.scroll} px: nothing was watched`)
    if (down.gap > 1.5 || up.gap > 1.5) red(`a frame of the scroll showed a hole of ${Math.max(down.gap, up.gap)} px`)
    if (down.back) red(`the list jumped back ${down.back} times while the wheel went down`)
  }
  if (on('hold')) {
    await p.refresh({ rank: 0, fresh: 0 })
    await nudged('pop-out', p)
    const still = await p.scrollTo(40000)
    await p.refresh()
    const same = await p.look()
    say(`HOLD: at ${JSON.stringify([still.first, still.firstTop, still.scroll])}; same list ${JSON.stringify([same.first, same.firstTop, same.scroll])}`)
    if (same.first !== still.first || same.firstTop !== still.firstTop) red('a refresh with the same list moved it')
    await p.refresh({ fresh: 5 })
    const plus = await p.look()
    await p.refresh({ fresh: 0 })
    const minus = await p.look()
    // Just below the second row in view: the first may be all but out of it.
    const second = await p.evaluate(`window.__board().g.querySelector('[aria-rowindex="${minus.firstAt + 1}"] .qrz-link-call').textContent`)
    await p.refresh({ fresh: 1, near: second })
    const near = await p.look()
    const added = await p.evaluate(`window.__board().rows.some((r) => r.querySelector('.qrz-link-call').textContent === 'ZZ9NEAR' && r.getBoundingClientRect().top > window.__board().top)`)
    say(`HOLD: one new above and one near the top of the view: last row ${JSON.stringify([minus.last, minus.lastTop])} to ${JSON.stringify([near.last, near.lastTop])}`)
    if (!added) red('the station near the top of the view is not in view: nothing was tried')
    if (near.last !== minus.last || Math.abs(near.lastTop - minus.lastTop) > 1.5) red('one new station above the view and one near its top moved the rows below it')
    await p.refresh({ fresh: 0, near: '' })
    await p.scrollTo(minus.scroll)
    await p.refresh({ rank: 3 })
    const ranked = await p.look()
    say(`HOLD: five new above ${JSON.stringify([plus.first, plus.firstTop, plus.scroll])}; gone again ${JSON.stringify([minus.first, minus.firstTop, minus.scroll])}; re-ranked ${JSON.stringify([ranked.first, ranked.firstTop, ranked.scroll])}`)
    if (plus.first !== still.first || Math.abs(plus.firstTop - still.firstTop) > 1.5) red('five new stations above the view moved the rows in it')
    if (minus.first !== still.first || Math.abs(minus.firstTop - still.firstTop) > 1.5) red('five stations leaving above the view moved the rows in it')
    if (Math.abs(ranked.scroll - minus.scroll) > 1.5) red(`a re-ranked list scrolled itself from ${minus.scroll} to ${ranked.scroll}`)
    await p.evaluate(`(window.__board().g.querySelector('.np-th[data-col="call"]').click(), 1)`)
    const sorted = await p.look()
    say(`HOLD: sorted by call ${JSON.stringify([sorted.first, sorted.firstTop, sorted.scroll])}`)
    if (Math.abs(sorted.scroll - ranked.scroll) > 1.5) red(`a click on a heading scrolled the list from ${ranked.scroll} to ${sorted.scroll}`)
    judge('after the heading', sorted)
    await p.evaluate(`(window.__board().g.querySelector('.np-th[data-col="priority"]').click(), 1)`)
    await p.refresh({ rank: 0 })
  }
  const held = () => p.evaluate(`(() => { const a = document.activeElement, r = a?.closest?.('.np-row:not(.np-header)'), b = window.__board(); if (!r) return { on: a?.className ?? a?.tagName ?? null }
    const q = r.getBoundingClientRect(); return { call: r.querySelector('.qrz-link-call').textContent, at: Number(r.getAttribute('aria-rowindex')), over: Math.round((b.top - q.top) * 10) / 10, under: Math.round((q.bottom - b.bottom) * 10) / 10 } })()`)
  if (on('keys')) {
    await p.scrollTo(0)
    await p.evaluate(`(window.__board().rows[0].focus(), 1)`)
    await p.key('End'); await sleep(400)
    const end = await held(), endLook = await p.look()
    await p.key('ArrowUp'); await sleep(100)
    const up = await held()
    await p.key('Home'); await sleep(400)
    const home = await held()
    for (let i = 0; i < 80; i++) await p.key('ArrowDown')
    await sleep(300)
    const down = await held(), downLook = await p.look()
    say(`KEYS: End ${JSON.stringify(end)}, ArrowUp ${JSON.stringify(up)}, Home ${JSON.stringify(home)}, ArrowDown ×80 ${JSON.stringify(down)}`)
    const whole = (h) => h.call && h.under <= 1.5
    if (end.at !== NEEDS + 1 || !whole(end) || end.over > 1.5) red(`End did not take the keyboard to the last row, in view: ${JSON.stringify(end)}`)
    if (up.at !== NEEDS || !whole(up)) red(`ArrowUp from the last row: ${JSON.stringify(up)}`)
    if (home.at !== 2 || !whole(home)) red(`Home did not take the keyboard to the first row: ${JSON.stringify(home)}`)
    if (down.at !== 82 || !whole(down)) red(`eighty ArrowDowns: ${JSON.stringify(down)}`)
    judge('after End', endLook, { end: true }); judge('after the arrows', downLook)
    // The same row after the wheel has left it behind, and after a refresh has sent it thousands of places away.
    await p.scrollTo(90000)
    const left = await held()
    await p.refresh({ rank: 5 })
    const sent = await held(), sentLook = await p.look()
    await p.evaluate('((window.__worked = []), 1)')
    await p.key('Enter'); await sleep(300)
    const worked = await p.evaluate('window.__worked')
    await p.key('ArrowDown'); await sleep(400)
    const next = await held()
    say(`KEYS: scrolled away ${JSON.stringify(left)}, re-ranked ${JSON.stringify(sent)}, Enter worked ${JSON.stringify(worked)}, ArrowDown ${JSON.stringify(next)}`)
    if (left.call !== down.call) red('scrolling the keyboard’s row out of view took the keyboard off it')
    if (sent.call !== down.call || Math.abs(sent.at - down.at) < 100) red(`a re-rank: the keyboard is on ${JSON.stringify(sent)}, it was on ${down.call}`)
    if (JSON.stringify(worked) !== JSON.stringify([down.call])) red(`Enter worked ${JSON.stringify(worked)}, the keyboard was on ${down.call}`)
    if (next.at !== sent.at + 1 || !whole(next) || next.over > 60) red(`ArrowDown from a row out of view: ${JSON.stringify(next)}`)
    judge('with the keyboard’s row far away', sentLook)
    await p.refresh({ rank: 0 })
  }
  if (on('press')) {
    await p.scrollTo(20000)
    const spot = () => p.evaluate(`(() => { const b = window.__board(); const q = b.g.getBoundingClientRect(); const x = q.left + q.width * 0.45, y = (b.top + b.bottom) / 2; const r = document.elementFromPoint(x, y)?.closest('.np-row'); return { x, y, call: r?.querySelector('.qrz-link-call')?.textContent ?? null } })()`)
    const worked = () => p.evaluate('window.__worked.splice(0)')
    await worked()
    const a = await spot()
    await p.mouse('mousePressed', a.x, a.y); await p.refresh({ rank: 7 })
    const under = await spot()
    await p.mouse('mouseReleased', a.x, a.y); await sleep(300)
    const pressed = await worked()
    say(`PRESS: pressed on ${a.call}, re-ranked, released on ${under.call}: worked ${JSON.stringify(pressed)}`)
    if (under.call === a.call) red('PRESS: the re-rank left the same row under the pointer: nothing was tried')
    if (pressed.some((c) => c !== a.call)) red(`a press on ${a.call} released on ${under.call} worked ${JSON.stringify(pressed)}`)
    const one = await spot()
    await p.mouse('mousePressed', one.x, one.y); await p.mouse('mouseReleased', one.x, one.y); await sleep(100)
    const stayed = await spot()
    await p.mouse('mousePressed', one.x, one.y, { clickCount: 2 }); await p.mouse('mouseReleased', one.x, one.y, { clickCount: 2 }); await sleep(300)
    const twice = await worked()
    say(`PRESS: double-click on ${one.call}, no refresh: worked ${JSON.stringify(twice)}`)
    if (stayed.call !== one.call || JSON.stringify(twice) !== JSON.stringify([one.call, one.call])) red(`a double-click on ${one.call} worked ${JSON.stringify(twice)}`)
    await p.mouse('mousePressed', one.x, one.y); await p.mouse('mouseReleased', one.x, one.y)
    await p.refresh({ rank: 9 })
    const two = await spot()
    await p.mouse('mousePressed', one.x, one.y, { clickCount: 2 }); await p.mouse('mouseReleased', one.x, one.y, { clickCount: 2 }); await sleep(300)
    const split = await worked()
    if (two.call === one.call) red('PRESS: the second re-rank left the same row under the pointer: nothing was tried')
    say(`PRESS: a click on ${one.call}, a re-rank, a click on ${two.call}: worked ${JSON.stringify(split)}`)
    if (JSON.stringify(split) !== JSON.stringify([one.call, two.call])) red(`a click on ${one.call}, a re-rank and a click on ${two.call} worked ${JSON.stringify(split)}`)
  }
  if (on('small')) {
    await p.refresh({ rank: 0, n: 3 })
    const three = await p.look()
    if (three.drawn !== 3 || three.inView !== 3 || three.count !== 4) red(`three needs: ${JSON.stringify(three)}`)
    await p.refresh({ n: 0 })
    const none = await p.evaluate(`({ says: document.querySelector('.np-empty')?.textContent ?? null, rows: document.querySelectorAll('.np-row:not(.np-header)').length })`)
    say(`SMALL: three ${JSON.stringify(three)}, none ${JSON.stringify(none)}`)
    if (!none.says || none.rows) red(`an empty list: ${JSON.stringify(none)}`)
    await p.refresh({ n: NEEDS })
    judge('filled again', await p.look())
  }
  // CONTROLS, on a board that held.
  if (!reds.length) {
    const m = await p.look()
    const catches = (bad) => { const n = reds.length, v = never, log = console.error; console.error = () => {}; judge('control', { ...m, ...bad }); console.error = log; const hit = reds.length > n; reds.length = n; never = v; return hit }
    await p.evaluate(`(() => { const b = window.__board(); const q = b.rows.filter((r) => r.getBoundingClientRect().top > b.top + 100)[0]; q.style.visibility = 'hidden'; q.className = 'np-gone'; return 1 })()`)
    const holed = await p.evaluate('window.__look()')
    if (holed.gap < 20) red(`CONTROL FAILED — a row taken out of the view was read as a hole of ${holed.gap} px`)
    if (!catches({ drawn: NEEDS }) || !catches({ gap: 30 }) || !catches({ count: 40 }) || !catches({ inOrder: false })) red('CONTROL FAILED — a bad reading was judged good')
  }
  code = reds.length ? (never ? 2 : 1) : 0
  if (!code) say(`PASS — with ${NEEDS} needs every host draws the rows in view and no more, whole, in their places`)
} catch (e) {
  console.error(`neededrows: could not judge: ${e.stack}`)
  code = reds.length ? 1 : 2
} finally {
  await app.stop()
}
process.exit(code)
