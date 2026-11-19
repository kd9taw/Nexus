// THE STYLE CENSUS: every element's computed style, in real Chrome, on the real app.
//
// It answers one question exactly: did a change move or repaint anything? For each view and each look
// (theme, Night, High contrast, every built-in theme) it hashes every element's full computed style,
// its ::before and its ::after, keyed by the element's path; two runs compared element by element
// show every difference. Custom properties are left out: a token can only change the picture
// through a real property, and those are compared (and a runtime clock variable on <html> would
// otherwise differ between any two reads). `boxes` records every element's box, for a geometry diff
// between two looks on the same tree: a palette swap must move no box.
//
//   node probe/style-census.mjs styles <out.json> [look,look]   computed styles per view per look
//   node probe/style-census.mjs boxes <out.json> <look,look>     every element's box per view per look
//   node probe/style-census.mjs full <look> <view> <path>        one element's full computed style
//   node probe/style-census.mjs diff <a.json> <b.json>           every element that differs (exit 1 if any)
//   node probe/style-census.mjs boxdiff <boxes.json> <lookA> <lookB>   every box that differs between two looks
//
// The app is served with src/api.ts swapped for probe/waterfalls-api.ts plus decodes, a QSO and a
// 40-contact log, so the FT8, Phone, CW and Logbook views have real content. Nothing here asserts
// by itself; the diffs are the measurement. Run it from ui/ against two trees to compare them.
import { createServer } from 'vite'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { at, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__stylecensus-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let stub = (await readFile(STUB_SRC, 'utf8'))
  .replace(/^export async function askLog\(\).*$/m, 'export async function askLog(q: any): Promise<any> { return answerAs(q, LOG) }')
  .replace("stations: [], conversations: [], activePeer: null, qso: null, fieldDay: null, recentDecodes: [],",
    "stations: STATIONS, conversations: [], activePeer: null, qso: QSO, fieldDay: null, recentDecodes: DECODES,")
if (!stub.includes('answerAs(q, LOG)') || !stub.includes('recentDecodes: DECODES')) throw new Error('stub seams did not apply')
stub = `import { answerAs } from '../src/features/logAnswers.testkit'
const NOW = Math.floor(Date.now() / 1000)
const CALLS = ['DL1XYZ', 'JA1ABC', 'VK3DEF', 'G4ABC', 'EA8XX', 'K1ABC', 'W5XYZ', 'PY2AB', 'ZL1AA', 'OH2BH', 'F5ABC', 'VE3XYZ', 'N9BNE', 'IK2AAA', 'SP9KR']
const GRIDS = ['JO62', 'PM95', 'QF22', 'IO91', 'IL18', 'FN42', 'EM12', 'GG66', 'RF72', 'KP20', 'JN18', 'FN03', 'EM69', 'JN45', 'KN09']
const DECODES: any[] = CALLS.map((c, i) => ({ from: c, snr: -20 + i * 2, dtSec: 0.1 * (i % 4), freqHz: 400 + i * 170,
  message: i % 3 === 0 ? 'CQ ' + c + ' ' + GRIDS[i] : i === 4 ? 'KD9TAW ' + c + ' -12' : 'K1ABC ' + c + ' R-0' + (i % 9),
  isCq: i % 3 === 0, directedToMe: i === 4, worked: i % 4 === 1, country: 'United States', grid: GRIDS[i], newDxcc: i === 6, newBand: i === 9,
  tier: 'FT8', rv: 0 }))
const STATIONS: any[] = CALLS.map((c, i) => ({ call: c, grid: GRIDS[i], snr: -20 + i * 2, lastHeardSlot: 0, heardCount: 1 + i, presence: 'active',
  worked: i % 4 === 1, country: 'United States', tier: 'FT8' }))
const QSO: any = { state: 'AwaitReport', dxcall: 'N9BNE', rxReport: -12, running: false, cqRunning: false, txNow: 'N9BNE KD9TAW EN52', txCount: 1 }
const LOG: any[] = Array.from({ length: 40 }, (_, n) => ({ id: 'id-' + n, call: CALLS[n % CALLS.length], grid: GRIDS[n % GRIDS.length],
  band: n % 2 ? '40m' : '20m', freqMhz: n % 2 ? 7.074 : 14.074, mode: n % 3 ? 'FT8' : n % 2 ? 'CW' : 'SSB', rstSent: '-10', rstRcvd: '-12',
  name: 'Pat', qth: 'Springfield', comment: n % 3 ? null : 'Big signal on the long path', notes: null, country: 'United States',
  whenUnix: NOW - n * 900, confirmed: n % 4 === 0, awardConfirmed: n % 4 === 0,
  qslRcvd: { card: false, lotw: n % 4 === 0, eqsl: false, qrz: false }, extra: [] }))
` + stub + `
export async function resolveEntity(): Promise<any> { return 'United States' }
export async function qrzLookup(call: string): Promise<any> { return { call, name: 'Barry N Evans', qth: 'Indianapolis', grid: 'EM69vu', state: 'IN', nickname: null, country: 'United States', dxcc: 291, cqZone: 4, ituZone: 8, image: null } }
export async function haltTx(): Promise<any> { return snapshot }
`
const realSrc = await readFile(REAL_API, 'utf8')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`).join('\n')
const swap = {
  name: 'stylecensus-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

const VIEWS = [['ft8', 'operate'], ['phone', 'phone'], ['cw', 'cw'], ['logbook', 'logbook']]
// Every built-in theme, read from the table so a new one joins the census the day it lands.
const SKIN_TABLE = await readFile(join(UI, 'src', 'features', 'skins.ts'), 'utf8')
const skinIds = (base) => [...SKIN_TABLE.matchAll(/id: '([\w-]+)',[\s\S]*?base: '(\w+)'/g)].filter((m) => m[2] === base).map((m) => m[1])
const SKINS = skinIds('dark')
const LIGHT_SKINS = skinIds('light')
/** The looks: [name, storage]. Dark, Light, Night, both High contrasts, every built-in theme, and one theme at Night. */
const CONFIGS = [
  ['dark', { 'tempo-theme': 'dark' }],
  ['light', { 'tempo-theme': 'light' }],
  ['dark-night', { 'tempo-theme': 'dark', 'nexus-night': 'on' }],
  ['dark-hc', { 'tempo-theme': 'dark', 'nexus-high-contrast': '1' }],
  ['light-hc', { 'tempo-theme': 'light', 'nexus-high-contrast': '1' }],
  ...SKINS.map((s) => [s, { 'tempo-theme': 'dark', 'nexus-skin': s }]),
  ...LIGHT_SKINS.map((s) => [s, { 'tempo-theme': 'light', 'nexus-skin': s }]),
  ['slate-night', { 'tempo-theme': 'dark', 'nexus-skin': 'slate', 'nexus-night': 'on' }],
]

const [cmd, out, only] = process.argv.slice(2)
if (cmd === 'diff' || cmd === 'boxdiff') {
  const { readFileSync } = await import('node:fs')
  if (cmd === 'diff') {
    const [a, b] = [out, only].map((f) => JSON.parse(readFileSync(f, 'utf8')))
    let pages = 0, els = 0, diffs = 0
    for (const k of Object.keys(a)) {
      if (!b[k]) { console.log('MISSING page', k); diffs++; continue }
      pages++
      if (a[k].attrs !== b[k].attrs) { console.log('ATTRS', k, a[k].attrs, '|', b[k].attrs); diffs++ }
      const A = a[k].styles, B = b[k].styles
      for (const p of new Set([...Object.keys(A), ...Object.keys(B)])) {
        els++
        if (A[p] !== B[p]) { diffs++; if (diffs < 40) console.log('DIFF', k, A[p] ? '' : '(only in b)', B[p] ? '' : '(only in a)', p.slice(-160)) }
      }
    }
    console.log(`${pages} pages, ${els} elements compared, ${diffs} differences`)
    process.exit(diffs ? 1 : 0)
  }
  const boxes = JSON.parse(readFileSync(out, 'utf8'))
  const [la, lb] = [only, process.argv[5]]
  let els = 0, moved = 0
  for (const [view] of VIEWS) {
    const A = boxes[`${la}/${view}`], B = boxes[`${lb}/${view}`]
    if (!A || !B) { console.log('MISSING', view); moved++; continue }
    for (const p of new Set([...Object.keys(A), ...Object.keys(B)])) {
      els++
      if (A[p] !== B[p]) { moved++; if (moved < 40) console.log('MOVED', view, A[p] ?? '(absent)', '→', B[p] ?? '(absent)', p.slice(-140)) }
    }
  }
  console.log(`${els} boxes compared, ${moved} differ`)
  process.exit(moved ? 1 : 0)
}

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-stylecensus-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function open(hash, size, storage) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  // Freeze what animates, so the census reads one state: transitions and animations off.
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  const ls = { 'nexus.workspace': 'dx', 'nexus.locale': 'en', ...storage }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await call('Page.navigate', { url: `${origin}/#${hash}` })
  // Settled: the element count and the root attributes read the same twice in a row.
  let last = ''
  for (let i = 0; i < 80; i++) {
    await sleep(400)
    const k = await evaluate(`document.querySelectorAll('*').length + '|' + [...document.documentElement.attributes].map((a) => a.name + '=' + a.value).join(',')`).catch(() => '')
    if (i > 6 && k === last) break
    last = k
  }
  await sleep(800)
  return { call, evaluate, close: () => browser.call('Target.closeTarget', { targetId }) }
}

// Every element's full computed style and its ::before/::after, as one string, hashed (FNV-1a); keyed by its
// path. Text and canvas pixels are not styles, so the clock and the random spectrum do not enter it.
// One slice of the page per call: a whole page in one evaluate can outlast the browser runtime's 10 s
// command limit on a loaded machine. `CENSUS(from, to)` hashes elements [from, to) of the same list.
const CENSUS_SLICE = 300
const CENSUS = (from, to) => `(() => {
  const h = (s) => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0 } return x.toString(16) }
  // Custom properties are left out: a runtime one on <html> (the slot clock's) changes between two reads and is inherited
  // by every element, and a token can only change the picture through a real property, which is compared.
  const dump = (cs) => { let s = ''; for (let i = 0; i < cs.length; i++) { const p = cs[i]; if (p.startsWith('--')) continue; s += p + ':' + cs.getPropertyValue(p) + ';' } return s }
  const out = {}
  const path = (el) => { const parts = []; for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
    const i = e.parentElement ? [...e.parentElement.children].indexOf(e) : 0; parts.push(e.tagName.toLowerCase() + (e.classList.length ? '.' + [...e.classList].join('.') : '') + ':' + i) } return parts.reverse().join('>') }
  const all = [document.documentElement, ...document.querySelectorAll('body *')].slice(${from}, ${to})
  for (const el of all) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue
    out[path(el)] = h(dump(getComputedStyle(el)) + '|' + dump(getComputedStyle(el, '::before')) + '|' + dump(getComputedStyle(el, '::after')))
  }
  return out
})()`
const FULL = (p) => `(() => { const el = [document.documentElement, ...document.querySelectorAll('body *')].find((e) => { const parts = []; for (let x = e; x && x !== document.documentElement; x = x.parentElement) { const i = x.parentElement ? [...x.parentElement.children].indexOf(x) : 0; parts.push(x.tagName.toLowerCase() + (x.classList.length ? '.' + [...x.classList].join('.') : '') + ':' + i) } return parts.reverse().join('>') === ${JSON.stringify(p)} }); if (!el) return null; const cs = getComputedStyle(el); const o = {}; for (let i = 0; i < cs.length; i++) o[cs[i]] = cs.getPropertyValue(cs[i]); return o })()`

const SIZE = at(1600, 900, 100)
try {
  if (cmd === 'styles') {
    const result = {}
    for (const [name, storage] of CONFIGS.filter(([n]) => !only || only.split(',').includes(n))) {
      for (const [view, hash] of VIEWS) {
        const p = await open(hash, SIZE, storage)
        const attrs = await p.evaluate(`[...document.documentElement.attributes].map((a) => a.name + '=' + a.value).filter((a) => !a.startsWith('style=')).join(' ')`)
        const total = await p.evaluate(`1 + document.querySelectorAll('body *').length`)
        const styles = {}
        for (let from = 0; from < total; from += CENSUS_SLICE) Object.assign(styles, await p.evaluate(CENSUS(from, from + CENSUS_SLICE)))
        result[`${name}/${view}`] = { attrs, styles }
        console.log(name, view, Object.keys(result[`${name}/${view}`].styles).length, 'elements;', attrs)
        await p.close()
      }
    }
    await writeFile(out, JSON.stringify(result))
  } else if (cmd === 'boxes') {
    // node … boxes <out.json> <cfg,cfg>: every element's box (x, y, w, h to 0.1 px) per view, for a geometry diff.
    const result = {}
    for (const [name, storage] of CONFIGS.filter(([n]) => only.split(',').includes(n))) {
      for (const [view, hash] of VIEWS) {
        const p = await open(hash, SIZE, storage)
        result[`${name}/${view}`] = await p.evaluate(`(() => { const o = {}; const path = (el) => { const parts = []; for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const i = e.parentElement ? [...e.parentElement.children].indexOf(e) : 0; parts.push(e.tagName.toLowerCase() + (e.classList.length ? '.' + [...e.classList].join('.') : '') + ':' + i) } return parts.reverse().join('>') }
          for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); o[path(el)] = [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(',') } return o })()`)
        console.log(name, view)
        await p.close()
      }
    }
    await writeFile(out, JSON.stringify(result))
  } else if (cmd === 'full') {
    // node … full <config> <view> <path>: one element's full computed style, for a census mismatch.
    const [, cfg, view, p] = process.argv.slice(2)
    const c = CONFIGS.find(([n]) => n === cfg)
    const page = await open(VIEWS.find(([v]) => v === view)[1], SIZE, c[1])
    console.log(JSON.stringify(await page.evaluate(FULL(p))))
    await page.close()
  } else {
    console.error('usage: styles | boxes | full | diff | boxdiff (see the header)')
    process.exitCode = 2
  }
} finally {
  await browser.stop()
  await server.close()
}
process.exit(process.exitCode ?? 0)
