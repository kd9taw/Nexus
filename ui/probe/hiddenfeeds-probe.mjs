// A HIDDEN SCREEN'S SPOTS AND NEEDED BOARDS, in the real app in real Chrome: `scripts/browser-probe --desktop hiddenfeeds`.
//
// App keeps FT and the digital cockpits mounted while another screen is up, and each builds the two boards. With a
// busy feed and an empty log the window held three hidden Needed boards of thousands of rows, worked out again on
// every refresh (#670). The jsdom twin (src/App.hiddenFeeds.test.tsx) holds the rows, the sort and the filters; what
// only a browser can say is held here, with 5,500 needs and 2,000 spots at 1920×1080:
//   1. on FT, no hidden screen holds a row, and a refresh of the needs writes nothing into one;
//   2. RTTY shown: its Needed board is full. Sorted by call, scrolled deep, left through a refresh and shown again:
//      in the first frame it has the same scroll, the same row at the top and the same sort;
//   3. RTTY left every other way, its Spots and Needed lists both scrolled: by working a Needed row with the mouse and
//      with Enter, by working a spot typed in by hand, by the menu with the keyboard on a row, with a refresh away, and by switches as
//      fast as the page takes them. Both lists are where they were in the first frame back, the tab stop on its row.
//      With new stations above them come while away, the scroll is still the one left and the tab stop on its station.
//      So is a POTA/SOTA box on an RTTY board of the operator's own, left by its HUNT button; and, scrolled away from
//      the hunted park and left again, it is not sent back to that park.
//      Taking out the row with the keyboard makes Chrome lay the page out at once, so a list emptied before its
//      screen was hidden went to its top, and the one beside it as well; only a real browser shows that.
// A board on screen draws the rows in view and a few more (neededrows-probe.mjs), so "full" is that many: FULL.
// CONTROLS: a refresh must be seen writing into the board on screen, a row planted in a hidden screen must be counted,
// and a list sent back to its top must read as moved.
import { startApp, sleep } from './realapp.mjs'
import { FHD } from './sizes.mjs'

const NEEDS = 5500
const FULL = 20
const STUB = `
const BANDS = ['160m','80m','40m','30m','20m','17m','15m','12m','10m','6m']
const MODES = ['Digital','CW','Phone']
let needTick = 0
const call = (i: number) => 'K' + (i % 10) + String.fromCharCode(65 + (i % 26), 65 + (Math.floor(i / 26) % 26), 65 + (Math.floor(i / 676) % 26))
export async function getNeedAlerts(): Promise<any> {
  ;(globalThis as any).__needTick = ++needTick
  return Array.from({ length: ${NEEDS} + ((globalThis as any).__fresh ?? 0) }, (_, i) => ({ call: i < ${NEEDS} ? call(i) : 'A0NEW' + (i - ${NEEDS}), entity: 'Entity ' + (i % 300), band: BANDS[i % 10], zone: 1 + (i % 40), tags: ['NewBand'],
    priority: 10 + ((i * 7919 + needTick * 104729) % 100), headline: 'New band', mode: MODES[i % 3], freqMhz: 14 + (i % 350) / 1000, admittedAt: Math.floor(Date.now() / 1000) - (i % 900), evidence: 'heard by K9LC' }))
}
export async function getAllSpots(): Promise<any> {
  return Array.from({ length: 2000 }, (_, i) => ({ call: call(i + needTick), entity: 'Entity ' + (i % 300), zone: 5, state: null, band: '20m', freqMhz: 14.07 + (i % 100) / 10000, mode: 'Digital',
    submode: ['RTTY','PSK','FT8','JTTY','JS8',null][i % 6], spotter: 'W3LPL', corroborators: [], ageSecs: i, comment: 'cq', licensed: true, spotterLocal: true }))
}
export async function getOtaSpots(program: string): Promise<any> {
  return program !== 'POTA' ? [] : Array.from({ length: 300 }, (_, i) => ({ program, reference: 'US-' + (1000 + i), name: 'Park ' + i, activator: call(i), freqKhz: 14074, mode: 'FT8', spotter: null, comment: null, grid: null }))
}
export async function workSpot(...a: any[]): Promise<any> {
  ;((globalThis as any).__worked ??= []).push(a)
  return snapshot
}
export async function setHuntTarget(c: string, program: string, reference: string): Promise<any> {
  snapshot.hunt = { call: c, program, reference }
  return { ...snapshot }
}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen'].map((k) => [k, '1']))
const HOSTS = ['operate', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8']

/** Each host: hidden or not, its nodes, and its rows of either board. */
const COUNT = `${JSON.stringify(HOSTS)}.map((v) => { const h = document.querySelector('.' + v + '-host'); return h && { v, hidden: h.hidden, nodes: h.querySelectorAll('*').length, rows: h.querySelectorAll('.np-row:not(.np-header), .sp-row').length } }).filter(Boolean)`
const GRID = `document.querySelector('.rtty-host .board-widget[data-widget="neededBoard"] .np-grid')`
/** The RTTY Needed list as the operator sees it: its scroll, the row at its top, its rows, and the column it is sorted by. */
const LIST = `(() => { const g = ${GRID}; const top = g.getBoundingClientRect().top + 40; const rows = [...g.querySelectorAll('.np-row:not(.np-header)')]
  return { scroll: g.scrollTop, first: rows.find((r) => r.getBoundingClientRect().bottom > top)?.querySelector('.np-call')?.textContent ?? null, rows: rows.length, sort: g.querySelector('.np-th.active')?.dataset.col ?? null } })()`
const SPOTS = `document.querySelector('.rtty-host .board-widget[data-widget="spotsBoard"] .np-grid')`
/** Where both RTTY lists stand, and the station holding the Needed list's tab stop. */
const PLACE = `({ needed: ${GRID}.scrollTop, spots: ${SPOTS}.scrollTop, first: ${LIST}.first, stop: ${GRID}.querySelector('.np-row[tabindex="0"]')?.getAttribute('aria-label') ?? null })`
/** The Needed row in the middle of what is on screen. */
const ROW = `(() => { const b = ${GRID}.getBoundingClientRect(); return [...${GRID}.querySelectorAll('.np-row:not(.np-header)')].find((r) => r.getBoundingClientRect().top > b.top + 120) })()`
/** The first Spots row in view of that mode. RTTY's box opens on two kinds: a skimmer's RTTY, which opens RTTY (#823)
 *  and so stays, and a spot typed in by hand ('Digital'), which goes by its frequency: here to FT. */
const SPOT = (mode) => `[...${SPOTS}.querySelectorAll('.sp-row')].find((r) => r.getBoundingClientRect().top > ${SPOTS}.getBoundingClientRect().top + 60 && r.querySelector('.np-mode-col').textContent.trim() === '${mode}')`
const same = (a, b) => a.scroll === b.scroll && a.first === b.first && a.sort === b.sort

const reds = []
const red = (why) => { reds.push(why); console.error(`hiddenfeeds: RED — ${why}`) }
const app = await startApp('hiddenfeeds', { stub: STUB })
let code = 0
try {
  const p = await app.openPage('operate', FHD, SEEN)
  const until = async (what, expr, ms = 60_000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(250)) if (await p.evaluate(expr)) return
    throw new Error(`never: ${what}`)
  }
  /** Press a section's own button, and read \`expr\` in the first frame that shows it. */
  const go = (v, expr = '1') => p.evaluate(`new Promise((ok, no) => { const b = document.querySelector('button[data-section="${v}"]'); if (!b) return no(new Error('no button for ${v}')); b.click()
    const t0 = performance.now(); const look = () => { const h = document.querySelector('.${v}-host'); if (h && !h.hidden) ok(${expr}); else if (performance.now() - t0 > 10000) no(new Error('${v} never came up')); else requestAnimationFrame(look) }; requestAnimationFrame(look) })`)
  const refreshed = async () => {
    const tick = await p.evaluate('window.__needTick')
    await until('a refresh of the needs', `window.__needTick > ${tick}`)
    await sleep(5000)
  }
  const hiddenRows = async (at) => {
    const hosts = await p.evaluate(COUNT)
    console.log(`hiddenfeeds: ${at}: ${hosts.map((h) => `${h.v}${h.hidden ? '' : ' (on screen)'} ${h.rows} rows, ${h.nodes} nodes`).join(' | ')}`)
    for (const v of HOSTS) if (!hosts.some((h) => h.v === v)) red(`${at}: no ${v} host on the page: the check looked at nothing there`)
    return hosts.filter((h) => h.hidden && h.rows > 0)
  }

  await until('the needs', `window.__needTick > 0 && ${COUNT}.length === ${HOSTS.length}`)
  await sleep(3000)
  for (const h of await hiddenRows('on FT')) red(`on FT, the hidden ${h.v} screen holds ${h.rows} rows`)
  // Every write into each host, from here on.
  await p.evaluate(`(() => { window.__writes = {}; for (const v of ${JSON.stringify(HOSTS)}) { const h = document.querySelector('.' + v + '-host'); window.__writes[v] = 0; new MutationObserver((r) => { window.__writes[v] += r.length }).observe(h, { subtree: true, childList: true, characterData: true, attributes: true }) } return 1 })()`)
  await refreshed()
  const writes = await p.evaluate('({ ...window.__writes })')
  console.log(`hiddenfeeds: writes into each screen over a refresh, FT on screen: ${JSON.stringify(writes)}`)
  for (const [v, n] of Object.entries(writes)) if (v !== 'operate' && n) red(`a refresh wrote ${n} times into the hidden ${v} screen`)

  await go('rtty')
  await until('the RTTY Needed board', `${GRID}?.querySelectorAll('.np-row:not(.np-header)').length > ${FULL}`)
  await sleep(1000)
  const before = await p.evaluate('window.__writes.rtty')
  await refreshed()
  const drawn = (await p.evaluate('window.__writes.rtty')) - before
  console.log(`hiddenfeeds: CONTROL, writes into RTTY on screen over a refresh: ${drawn}`)
  if (drawn < FULL) red('CONTROL FAILED — a refresh of the board on screen was not seen: the check of the hidden ones cannot fail')
  await p.evaluate(`(${GRID}.querySelector('.np-th[data-col="call"]').click(), 1)`)
  await sleep(1000)
  await p.evaluate(`(${GRID}.scrollTop = 40000, 1)`)
  await sleep(500)
  const left = await p.evaluate(LIST)
  if (left.scroll !== 40000 || left.sort !== 'call') throw new Error(`the list did not scroll and sort: ${JSON.stringify(left)}`)
  await go('operate')
  await sleep(500)
  for (const h of await hiddenRows('back on FT')) red(`RTTY left: the hidden ${h.v} screen holds ${h.rows} rows`)
  await refreshed()
  const back = await go('rtty', LIST)
  console.log(`hiddenfeeds: RTTY's Needed list as left ${JSON.stringify(left)}, in its first frame back ${JSON.stringify(back)}`)
  if (!same(left, back) || back.rows < FULL) red('RTTY shown again: the Needed list is not full where it was left')

  // EVERY OTHER WAY OUT.
  const up = `${JSON.stringify(HOSTS)}.find((v) => !document.querySelector('.' + v + '-host').hidden) ?? null`
  const press = async (expr) => {
    const [x, y] = await p.evaluate(`(() => { const r = (${expr}).getBoundingClientRect(); return [r.left + r.width * 0.45, r.top + r.height / 2] })()`)
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
  }
  const enter = async () => {
    for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined })
  }
  const focusRow = `(${ROW}.focus({ preventScroll: true }), 1)`
  const WAYS = [
    ['a Needed row worked with the mouse', async () => press(ROW), true],
    ['a Needed row worked with Enter, a refresh away', async () => (await p.evaluate(focusRow), await enter()), true, refreshed],
    ['a spot worked with the mouse', async () => press(SPOT('Digital')), false],
    ['the menu, the keyboard on a Needed row', async () => (await p.evaluate(focusRow), await go('operate')), true],
    ["the menu, the keyboard on a spot's button", async () => (await p.evaluate(`([...${SPOTS}.querySelectorAll('.sp-row button')].find((b) => b.getBoundingClientRect().top > ${SPOTS}.getBoundingClientRect().top + 60).focus({ preventScroll: true }), 1)`), await go('operate')), false],
    ['four quick switches, the keyboard on a Needed row', async () => {
      await p.evaluate(focusRow)
      for (const v of ['operate', 'rtty', 'psk', 'rtty', 'js8', 'rtty', 'operate']) await go(v)
    }, true],
  ]
  // AN RTTY SPOT, worked on RTTY, stays there.
  await p.evaluate(`(${SPOTS}.scrollTop = 3000, window.__worked = [], 1)`)
  await sleep(800)
  await press(SPOT('RTTY'))
  await sleep(2000)
  const stayed = await p.evaluate(up)
  const worked = await p.evaluate('window.__worked.map((a) => a[0])')
  console.log(`hiddenfeeds: an RTTY spot worked on RTTY: on screen ${stayed}, the station was asked for ${JSON.stringify(worked)}`)
  if (stayed !== 'rtty') red(`an RTTY spot worked on RTTY went to ${stayed}`)
  if (worked.length !== 1 || worked[0] !== 'rtty') red(`an RTTY spot worked on RTTY: the station was asked for ${JSON.stringify(worked)}, not once for rtty`)
  for (const [way, leave, onRow, meanwhile] of WAYS) {
    await p.evaluate(`(${GRID}.scrollTop = 20000, ${SPOTS}.scrollTop = 3000, 1)`)
    await sleep(800)
    const at = await p.evaluate(PLACE)
    if (at.needed !== 20000 || at.spots !== 3000) throw new Error(`the lists did not scroll: ${JSON.stringify(at)}`)
    if (onRow) at.stop = await p.evaluate(`${ROW}.getAttribute('aria-label')`)
    await leave()
    await until(`${way} leaves RTTY`, `(${up}) !== 'rtty'`, 15_000)
    await sleep(500)
    for (const h of await hiddenRows(way)) red(`${way}: the hidden ${h.v} screen holds ${h.rows} rows`)
    await meanwhile?.()
    const now = await go('rtty', PLACE)
    console.log(`hiddenfeeds: ${way}: left ${JSON.stringify(at)}, back ${JSON.stringify(now)}`)
    for (const k of onRow ? ['needed', 'spots', 'first', 'stop'] : ['needed', 'spots', 'first']) if (now[k] !== at[k]) red(`RTTY left by ${way}: ${k} was ${at[k]}, and is ${now[k]} in its first frame back`)
    await sleep(800)
    const later = await p.evaluate(PLACE)
    if (later.needed !== 20000 || later.spots !== 3000) red(`RTTY left by ${way}: the lists moved after it was back: ${JSON.stringify(later)}`)
  }

  // NEW STATIONS ABOVE, come while RTTY was away: its scroll is the one it was left at, and the tab stop is on its station.
  await p.evaluate(`(${GRID}.scrollTop = 20000, ${focusRow})`)
  await sleep(800)
  const was = await p.evaluate(PLACE)
  await go('operate')
  await p.evaluate('((window.__fresh = 5), 1)')
  await refreshed()
  const come = await go('rtty', PLACE)
  await sleep(800)
  const stays = await p.evaluate(PLACE)
  const top = await p.evaluate(`(${GRID}.scrollTop = 0, new Promise((ok) => setTimeout(() => ok(${LIST}.first), 800)))`)
  console.log(`hiddenfeeds: five new stations above while away: left ${JSON.stringify(was)}, back ${JSON.stringify(come)}, later ${JSON.stringify(stays)}, at the top ${top}`)
  if (!top?.startsWith('A0NEW')) red('CONTROL FAILED — no new station came above: nothing was tried')
  for (const now of [come, stays]) if (now.needed !== 20000 || now.stop !== was.stop) red(`five new stations above while away: ${JSON.stringify(now)}`)

  // A HUNT, on an RTTY board of the operator's own with the POTA/SOTA box where Spots was.
  const board = await p.evaluate(`import('/src/features/widgets/digital/digitalBoards.tsx').then((m) => JSON.stringify(m.RTTY_BOARD).replaceAll('spotsBoard', 'pota').replace('factory:rtty', 'hunting'))`)
  const own = { v: 2, homes: { rtty: { boards: [{ ...JSON.parse(board), name: 'Hunting' }] } } }
  const q = await app.openPage('operate', FHD, { ...SEEN, 'nexus.boards.library': JSON.stringify(own), 'nexus.boards.place': JSON.stringify({ v: 1, places: { rtty: 'hunting' } }) })
  const PARKS = `document.querySelector('.rtty-host .pota-spot-list')`
  const SCROLLER = `(() => { for (let e = ${PARKS}; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e })()`
  // The place is the first park in sight and where it stands: the hunt's own line, drawn above the list, moves the number.
  const PARK = `(() => { const s = ${SCROLLER}; const b = s.getBoundingClientRect(); const r = [...${PARKS}.children].find((r) => r.getBoundingClientRect().bottom > b.top + 1)
    return { scroll: s.scrollTop, hunted: ${PARKS}.querySelector('[aria-current]')?.querySelector('.pota-spot-call')?.textContent ?? null, first: r?.querySelector('.pota-spot-call')?.textContent ?? null, at: r && Math.round(r.getBoundingClientRect().top - b.top) } })()`
  const waitFor = async (what, expr) => {
    for (const t0 = Date.now(); Date.now() - t0 < 60_000; await sleep(250)) if (await q.evaluate(`!!(${expr})`)) return
    throw new Error(`never: ${what}`)
  }
  const shows = (v) => `document.querySelector('.${v}-host') && !document.querySelector('.${v}-host').hidden`
  const nav = async (v) => (await q.evaluate(`(document.querySelector('button[data-section="${v}"]').click(), 1)`), await waitFor(v, shows(v)), await sleep(500))
  await waitFor('the page', `document.querySelector('button[data-section="rtty"]') && document.querySelector('.rtty-host')`)
  await sleep(3000)
  await nav('rtty')
  await waitFor('the POTA box on RTTY', `${PARKS}?.children.length > 100`)
  await q.evaluate(`(${SCROLLER}.scrollTop = 5000, 1)`)
  await sleep(500)
  const atPark = await q.evaluate(PARK)
  if (atPark.scroll !== 5000 || atPark.hunted) throw new Error(`the parks did not scroll: ${JSON.stringify(atPark)}`)
  await q.evaluate(`(() => { const top = ${SCROLLER}.getBoundingClientRect().top; const b = [...${PARKS}.querySelectorAll('.pota-hunt-btn')].find((b) => b.getBoundingClientRect().top > top + 40); b.focus({ preventScroll: true }); b.click(); return 1 })()`)
  await waitFor('the hunt opens FT', shows('operate'))
  if (await q.evaluate(`${PARKS}?.children.length > 0`)) red('the hunt left RTTY: the hidden POTA box holds its rows')
  await nav('rtty')
  const hunted = await q.evaluate(PARK)
  console.log(`hiddenfeeds: a hunt: left ${JSON.stringify(atPark)}, back ${JSON.stringify(hunted)}`)
  if (!hunted.hunted) throw new Error('the hunted park is not marked: the checks below would look at nothing')
  if (hunted.first !== atPark.first || Math.abs(hunted.at - atPark.at) > 1) red(`RTTY left by a hunt: the parks were at ${JSON.stringify(atPark)}, and are at ${JSON.stringify(hunted)}`)
  await q.evaluate(`(${SCROLLER}.scrollTop = 300, 1)`)
  await sleep(500)
  for (let i = 0; i < 2; i++) (await nav('operate'), await nav('rtty'))
  const still = await q.evaluate(PARK)
  console.log(`hiddenfeeds: scrolled away from the hunted park, and left twice by the menu: ${JSON.stringify(still)}`)
  if (still.scroll !== 300) red(`RTTY shown again went back to the hunted park: the parks were at 300, and are at ${still.scroll}`)

  // CONTROLS.
  await p.evaluate(`(() => { const r = document.createElement('div'); r.className = 'np-row'; document.querySelector('.psk-host').append(r); return 1 })()`)
  const caught = (await hiddenRows('CONTROL, a row planted in PSK')).some((h) => h.v === 'psk')
  await p.evaluate(`(${GRID}.scrollTop = 0, 1)`)
  const moved = !same(left, await p.evaluate(LIST))
  if (!caught || !moved) red(`CONTROL FAILED — ${caught ? '' : 'a row planted in a hidden screen was not counted; '}${moved ? '' : 'a list sent to its top read as unmoved'}`)
  code = reds.length ? 1 : 0
  if (!code) console.log(`hiddenfeeds: PASS — with ${NEEDS} needs, no hidden screen holds or redraws a row, and RTTY's Needed list comes back full with its scroll, top row and sort; left ${WAYS.length} other ways, both lists and the tab stop are where they were`)
} catch (e) {
  console.error(`hiddenfeeds: could not judge: ${e.message}`)
  code = reds.length ? 1 : 2
} finally {
  await app.stop()
}
process.exit(code)
