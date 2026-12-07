// THE CONFIRM CHIP'S WORD, in the real app in real Chrome: `scripts/browser-probe --desktop needchip`.
//
// A station worked on a band but not yet confirmed carries the Confirm need chip. On the Needed board its word is the
// board's filter chip's word, in every language (#628), and is longer than "LoTW". The FT Call Roster, the Tempo
// Stations rail, the station list and the band map key still say "LoTW": the roster's Need cell clips whatever does not
// fit (`.or-need`, overflow hidden, chips that never shrink), so a longer word there would push the chips after it, and
// the rarity pill, out of sight with nothing on screen to say so. On the roster and the rail this probe therefore
// compares "LoTW" with "LoTW" today: it is a tripwire that goes red the day a longer word reaches them.
//
// The probe serves the REAL app with src/api.ts swapped for probe/waterfalls-api.ts, a heard roster in the snapshot and
// need alerts for it (each row a confirmation beside another need, confirm first or last, some with a rarity pill), and
// at the comfort floor (probe/sizes.mjs FLOOR) in all nine languages it measures, on the FT Call Roster, the Tempo
// Stations rail and the Needed board:
//   1. NOTHING LOST TO THE WORD: every chip of every row (each need chip, the rarity pill or gem) that is wholly on
//      screen with the word put back to "LoTW", in place, in the same row, is wholly on screen with the real word: not
//      clipped by its cell or the rail, not cut inside itself, not wrapped onto a second line;
//   2. THE FILTER BAR: on the Needed board every chip of the filter bar is drawn whole and on one line, the four Hide
//      chips included.
// THE CONTROL, run every time: the word planted far too long ("UNCONFIRMED-QSL-CARD-WAITING") must be caught by check 1
// on the FT Call Roster in English, or the check cannot fail and the probe says so instead of passing.
// NEEDCHIP_LOCALES ("en,ja,…") names the languages; every one is the full sweep.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a surface never drew its rows
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FLOOR, css } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__needchip-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const LOCALES = process.env.NEEDCHIP_LOCALES ? process.env.NEEDCHIP_LOCALES.split(',') : ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const OLD_WORD = 'LoTW'
const LONG_WORD = 'UNCONFIRMED-QSL-CARD-WAITING'

// THE ROWS. Each call is heard on 20 m FT8 (the stub's radio) and needs a confirmation there beside one other need,
// the confirmation first in some rows and last in others, and a rare or ultra-rare grid on some. Heard on Tempo (the
// Tempo rail lists only its own stations; the FT roster lists every heard one).
const OTHER = ['NewGrid', 'NewZone', 'NewState', 'NewBand', 'NewGrid', 'NewZone', 'NewState', 'NewIota']
const CALLS = ['W1AW', 'TN8GD', 'KC4WQ', 'NM3B', 'K0PT', 'KB2DJJ', 'KM7CAB', 'NL7FJ']
const RARITY = [null, 'rare', 'ultraRare', null, 'ultraRare', 'rare', null, 'ultraRare']
const STATIONS = CALLS.map((call, i) => ({ call, grid: 'EM28', snr: 10 - i, lastHeardSlot: 0, heardCount: 1, presence: 'heard', worked: false,
  freqHz: 600 + i * 150, calling: null, country: 'United States', gridRarity: RARITY[i], tier: 'TempoFast' }))
const ALERTS = CALLS.map((call, i) => ({ call, entity: 'United States', band: '20m', zone: 5, mode: 'FT8', freqMhz: 14.074, grid: 'EM28',
  tags: i % 2 ? [OTHER[i], 'Confirm'] : ['Confirm', OTHER[i]], priority: 2, headline: `${call} needed`, evidence: 'Heard here', gridRarity: RARITY[i] }))

// THE API SWAP — the waterfalls probe's stub with the roster in its snapshot and the alerts answered.
let stub = await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')
const seams = [
  ['  stations: [], conversations: [],', `  stations: ${JSON.stringify(STATIONS)}, conversations: [],`],
  ['export async function getNeedAlerts(): Promise<any> { return [] }', `export async function getNeedAlerts(): Promise<any> { return ${JSON.stringify(ALERTS)} }`],
]
for (const [from, to] of seams) {
  if (!stub.includes(from)) throw new Error(`needchip: the stub seam "${from.slice(0, 40)}…" did not apply; probe/waterfalls-api.ts changed shape`)
  stub = stub.replace(from, to)
}
stub += '\n' + (await readFile(join(UI, 'probe', 'aprsmap-api.ts'), 'utf8'))
stub += "\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\nexport async function getDeclination(): Promise<any> { return 0 }\n"
const realSrc = await readFile(REAL_API, 'utf8')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`).join('\n')
const swap = {
  name: 'needchip-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-needchip-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true, aprs: true, chat: true } })

// [name, route, storage, the visible frame's rows]. The roster in FT's Roster layout; Tempo's Stations rail; the Needed
// section's board.
const SURFACES = [
  ['FT Call Roster', 'operate', { 'nexus.workspace': 'dx', 'nexus.operateLayout': 'roster' }, '.or-row[role=row]'],
  ['Tempo Stations', 'operate', { 'nexus.workspace': 'msg' }, '.station-card'],
  ['Needed board', 'needed', { 'nexus.workspace': 'dx' }, '.np-row:not(.np-header)'],
]

async function openPage(route, s, loc, extra) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.scale, mobile: false })
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  const ls = { 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', 'nexus.locale': loc, ...extra }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await call('Page.navigate', { url: `${origin}/#${route}` })
  return { evaluate, close: () => browser.call('Target.closeTarget', { targetId }) }
}
const frames = (p) => p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(1), 30))))')

// How much of a box is on screen: its own extent against the window and every box that clips it, up to the document.
// Class-free past the row and chip selectors, so it reads any version of the surfaces.
const LIB = `
  const vis = (el) => { const q = el.getBoundingClientRect(); if (q.width <= 0 || q.height <= 0) return 0
    let l = q.left, r = q.right, t = q.top, b = q.bottom
    l = Math.max(l, 0); r = Math.min(r, innerWidth)
    // Up and down only up to the row: a row scrolled below the list is not a chip lost to a word.
    let inRow = el.closest('[data-nc-row]') != null
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e), k = e.getBoundingClientRect()
      if (s.overflowX !== 'visible') { l = Math.max(l, k.left); r = Math.min(r, k.right) }
      if (inRow && s.overflowY !== 'visible') { t = Math.max(t, k.top); b = Math.min(b, k.bottom) }
      if (e.dataset.ncRow != null) inRow = false
    }
    return Math.max(0, r - l) * Math.max(0, b - t) / (q.width * q.height) }
  // Whole: on screen, its text not cut inside it, and on one line.
  const whole = (el) => { const v = vis(el); const cut = el.scrollWidth > el.clientWidth + 1
    const rg = document.createRange(); rg.selectNodeContents(el); const tops = new Set([...rg.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top)))
    return { v: Math.round(v * 100) / 100, cut, lines: tops.size, ok: v >= 0.99 && !cut && tops.size <= 1 } }
`
const visibleRows = (rowSel) => `[...document.querySelectorAll(${JSON.stringify(rowSel)})].filter((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().width > 0 && e.querySelector('.need-chip'))`
/** Every row's chips: the row's call, each chip's class and word, and whether it is whole. */
const measureRows = (rowSel) => `(() => { ${LIB}
  const rows = ${visibleRows(rowSel)}
  return rows.map((row) => { row.dataset.ncRow = ''
    const call = ${JSON.stringify(CALLS)}.find((c) => row.textContent.includes(c)) ?? '?'
    const chips = [...row.querySelectorAll('.need-chip, .rarity-chip, .rarity-gem')].map((c) => ({ k: c.className.toString().replace(/\\s+/g, '.'), w: c.textContent, ...whole(c) }))
    return { call, chips } }) })()`
/** Put `word` into every Confirm chip, in its own text node (React keeps the node; the page is closed after). */
const setWord = (rowSel, word) => `(() => { let n = 0; for (const row of ${visibleRows(rowSel)}) for (const c of row.querySelectorAll('.need-chip.need-confirm')) { const tn = [...c.childNodes].find((k) => k.nodeType === 3); if (tn) { tn.nodeValue = ${JSON.stringify(word)}; n++ } } return n })()`
const measureBar = `(() => { ${LIB}
  const bar = [...document.querySelectorAll('.np-filters')].find((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().width > 0)
  if (!bar) return null
  return [...bar.querySelectorAll('button')].map((b) => ({ k: (b.dataset.hide ? 'hide:' + b.dataset.hide : b.className.toString().replace(/\\s+/g, '.')), w: b.textContent, ...whole(b) })) })()`

/** One surface in one language: the chips with the real word, with "LoTW" and (when asked) with the planted long word. */
async function surface([name, route, extra, rowSel], loc, words) {
  const p = await openPage(route, FLOOR, loc, extra)
  try {
    let rows = null
    for (let i = 0; i < 160; i++) { await sleep(250); rows = await p.evaluate(measureRows(rowSel)).catch(() => null); if (rows?.length >= CALLS.length) break }
    if (!rows?.length) { console.log(`needchip: ${name} ${loc}: no row with a need chip; on the page: ${await p.evaluate(`JSON.stringify({ rows: document.querySelectorAll(${JSON.stringify(rowSel)}).length, chips: document.querySelectorAll('.need-chip').length, hash: location.hash, frames: [...document.querySelectorAll('main.board-frame')].map((f) => f.dataset.frame + (f.closest('[hidden]') ? '(hidden)' : '')) })`).catch((e) => String(e))}`); return null }
    // Settled: two reads agree.
    for (let i = 0, last = ''; i < 20; i++) { await frames(p); const k = JSON.stringify(await p.evaluate(measureRows(rowSel))); if (k === last) break; last = k }
    let bar = null
    if (route === 'needed') {
      // The filter bar opens from its funnel.
      await p.evaluate(`(() => { const b = [...document.querySelectorAll('.np-filter-toggle')].find((e) => e.closest('[hidden]') == null); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); return 1 })()`)
      for (let i = 0; i < 20 && !bar; i++) { await frames(p); bar = await p.evaluate(measureBar) }
      if (!bar) bar = []
    }
    const out = { real: await p.evaluate(measureRows(rowSel)), bar }
    for (const [tag, word] of words) { await p.evaluate(setWord(rowSel, word)); await frames(p); await frames(p); out[tag] = await p.evaluate(measureRows(rowSel)) }
    return out
  } finally {
    await p.close()
  }
}
/** The chips whole with the reference word and not with the word under test, row by row. */
function lost(ref, got) {
  const out = []
  for (const r of ref) {
    const g = got.find((x) => x.call === r.call)
    r.chips.forEach((c, i) => {
      if (!c.ok) return
      const h = g?.chips[i]
      if (!h || !h.ok) out.push(`${r.call} ${c.k} ("${c.w}" whole with ${OLD_WORD}; with "${g?.chips.find((x) => x.k.includes('need-confirm'))?.w}": ${h ? `${Math.round(h.v * 100)} % on screen${h.cut ? ', cut inside' : ''}${h.lines > 1 ? `, ${h.lines} lines` : ''}` : 'gone'})`)
    })
  }
  return out
}

const reds = []
let never = 0
let control = null
const fmt = (rows) => rows.map((r) => `${r.call}[${r.chips.map((c) => `${c.k.replace(/^need-chip\.need-|^rarity-/, '')}:${c.w}${c.ok ? '' : `✗${Math.round(c.v * 100)}${c.cut ? 'cut' : ''}${c.lines > 1 ? 'wrap' : ''}`}`).join(' ')}]`).join(' ')
const ONLY = process.env.NEEDCHIP_SURFACES ? process.env.NEEDCHIP_SURFACES.split(',') : null
for (const sf of SURFACES.filter((x) => !ONLY || ONLY.some((o) => x[0].startsWith(o)))) for (const loc of LOCALES) {
  const at = `${sf[0]} ${css(FLOOR)} ${loc}`
  const ctl = sf[0] === 'FT Call Roster' && loc === 'en'
  const m = await surface(sf, loc, [['old', OLD_WORD], ...(ctl ? [['long', LONG_WORD]] : [])])
  if (!m) { never++; console.log(`needchip: ${at}: the rows never drew`); continue }
  console.log(`needchip: ${at}: real ${fmt(m.real)}`)
  console.log(`needchip: ${at}: ${OLD_WORD} ${fmt(m.old)}`)
  const l = lost(m.old, m.real)
  for (const x of l) { reds.push(`${at}: ${x}`); console.log(`RED ${at}: ${x}`) }
  if (m.bar && !m.bar.length) { const x = `${at}: the filter bar never opened`; reds.push(x); console.log('RED ' + x) }
  if (m.bar) {
    console.log(`needchip: ${at}: filter bar ${m.bar.map((b) => `${b.k}:${b.w}${b.ok ? '' : `✗${Math.round(b.v * 100)}${b.cut ? 'cut' : ''}${b.lines > 1 ? 'wrap' : ''}`}`).join(' | ')}`)
    for (const b of m.bar) if (!b.ok) { const x = `${at}: the filter bar's "${b.w}" (${b.k}) is not whole: ${Math.round(b.v * 100)} % on screen${b.cut ? ', cut inside' : ''}${b.lines > 1 ? `, ${b.lines} lines` : ''}`; reds.push(x); console.log('RED ' + x) }
  }
  if (ctl) {
    control = lost(m.old, m.long).length > 0
    console.log(`CONTROL — ${at} with the word planted as "${LONG_WORD}": ${fmt(m.long)}${control ? ' (caught)' : ''}`)
  }
}

let code = 0
if (never) { console.log(`needchip: ${never} surface(s) never drew their rows`); code = 2 }
if (reds.length) { console.log(`needchip: RED — ${reds.length}:\n  ${reds.join('\n  ')}`); code = 1 }
if (control !== true) { console.log('needchip: CONTROL FAILED — a Confirm chip planted far too long lost nothing on the FT Call Roster: the check cannot fail'); code = 1 }
if (code === 0) console.log(`needchip: PASS — on the FT Call Roster, the Tempo Stations rail and the Needed board at ${css(FLOOR)} in ${LOCALES.join(', ')}, every chip whole with "${OLD_WORD}" is whole with the real word, the Needed board's filter bar is whole and on one line, and the control was caught`)
await browser.stop()
await server.close()
await rm(cacheDir, { recursive: true, force: true })
process.exit(code)
