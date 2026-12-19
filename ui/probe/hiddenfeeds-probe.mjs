// A HIDDEN SCREEN'S SPOTS AND NEEDED BOARDS, in the real app in real Chrome: `scripts/browser-probe --desktop hiddenfeeds`.
//
// App keeps FT and the digital cockpits mounted while another screen is up, and each builds the two boards. With a
// busy feed and an empty log the window held three hidden Needed boards of thousands of rows, worked out again on
// every refresh (#670). The jsdom twin (src/App.hiddenFeeds.test.tsx) holds the rows, the sort and the filters; what
// only a browser can say is held here, with 5,500 needs and 2,000 spots at 1920×1080:
//   1. on FT, no hidden screen holds a row, and a refresh of the needs writes nothing into one;
//   2. RTTY shown: its Needed board is full. Sorted by call, scrolled deep, left through a refresh and shown again:
//      in the first frame it has the same scroll, the same row at the top and the same sort.
// CONTROLS: a refresh must be seen writing into the board on screen, a row planted in a hidden screen must be counted,
// and a list sent back to its top must read as moved.
import { startApp, sleep } from './realapp.mjs'
import { FHD } from './sizes.mjs'

const NEEDS = 5500
const STUB = `
const BANDS = ['160m','80m','40m','30m','20m','17m','15m','12m','10m','6m']
const MODES = ['Digital','CW','Phone']
let needTick = 0
const call = (i: number) => 'K' + (i % 10) + String.fromCharCode(65 + (i % 26), 65 + (Math.floor(i / 26) % 26), 65 + (Math.floor(i / 676) % 26))
export async function getNeedAlerts(): Promise<any> {
  ;(globalThis as any).__needTick = ++needTick
  return Array.from({ length: ${NEEDS} }, (_, i) => ({ call: call(i), entity: 'Entity ' + (i % 300), band: BANDS[i % 10], zone: 1 + (i % 40), tags: ['NewBand'],
    priority: 10 + ((i * 7919 + needTick * 104729) % 100), headline: 'New band', mode: MODES[i % 3], freqMhz: 14 + (i % 350) / 1000, admittedAt: Math.floor(Date.now() / 1000) - (i % 900), evidence: 'heard by K9LC' }))
}
export async function getAllSpots(): Promise<any> {
  return Array.from({ length: 2000 }, (_, i) => ({ call: call(i + needTick), entity: 'Entity ' + (i % 300), zone: 5, state: null, band: '20m', freqMhz: 14.07 + (i % 100) / 10000, mode: 'Digital',
    submode: ['RTTY','PSK','FT8','JTTY','JS8'][i % 5], spotter: 'W3LPL', corroborators: [], ageSecs: i, comment: 'cq', licensed: true, spotterLocal: true }))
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
  await until('the RTTY Needed board', `${GRID}?.querySelectorAll('.np-row:not(.np-header)').length > 1000`)
  await sleep(1000)
  const before = await p.evaluate('window.__writes.rtty')
  await refreshed()
  const drawn = (await p.evaluate('window.__writes.rtty')) - before
  console.log(`hiddenfeeds: CONTROL, writes into RTTY on screen over a refresh: ${drawn}`)
  if (drawn < 1000) red('CONTROL FAILED — a refresh of the board on screen was not seen: the check of the hidden ones cannot fail')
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
  if (!same(left, back) || back.rows < 1000) red('RTTY shown again: the Needed list is not full where it was left')

  // CONTROLS.
  await p.evaluate(`(() => { const r = document.createElement('div'); r.className = 'np-row'; document.querySelector('.psk-host').append(r); return 1 })()`)
  const caught = (await hiddenRows('CONTROL, a row planted in PSK')).some((h) => h.v === 'psk')
  await p.evaluate(`(${GRID}.scrollTop = 0, 1)`)
  const moved = !same(left, await p.evaluate(LIST))
  if (!caught || !moved) red(`CONTROL FAILED — ${caught ? '' : 'a row planted in a hidden screen was not counted; '}${moved ? '' : 'a list sent to its top read as unmoved'}`)
  code = reds.length ? 1 : 0
  if (!code) console.log(`hiddenfeeds: PASS — with ${NEEDS} needs, no hidden screen holds or redraws a row, and RTTY's Needed list comes back full with its scroll, top row and sort`)
} catch (e) {
  console.error(`hiddenfeeds: could not judge: ${e.message}`)
  code = reds.length ? 1 : 2
} finally {
  await app.stop()
}
process.exit(code)
