// The scope's title row on the Phone and CW boards, in the real app, in real Chrome: `scripts/browser-probe --desktop scopehead`.
//
// THE REPORT (#607). On the Phone Console at 4K, the RF panadapter's title row drew its span buttons (±50k … ±2.5k) on
// top of the scope's own toolbar beside them: the CI-V RF badge, the dB readout and the G slider. The span group was
// `flex: 1 1 0; min-width: 0` with buttons that never shrink, so the group could be laid out narrower than its buttons
// and they spilled over whatever stood next to it; the row's own `flex-wrap: wrap` never wrapped, because an item of
// no basis and no floor never forces a line. It is not a 4K thing: it is any scope cell narrower than the row's chrome.
//
// The probe serves the REAL app (index.html, App) with src/api.ts swapped for probe/waterfalls-api.ts, opens Phone and
// CW on their factory boards, with a radio whose own scope is seen (an Icom CI-V sweep: the panadapter's span buttons
// and its toolbar) and with the audio scope (the audio span chips), at the comfort floor, full HD, 1440p and 4K at 100,
// 125, 150, 175 and 200 %, and checks, in the scope cell's title row:
//   (a) NOTHING OVERLAPS: no two of its atoms (the title, every button, select, input and label, every status line, and
//       every bare text box of the toolbar) share more than half a pixel each way;
//   (b) NOTHING STANDS OUTSIDE IT: every atom lies within the row's own width, so nothing is cut by the cell.
// It also prints the row's height and the picture's box at each screen; SCOPEHEAD_OUT=<file> writes them as JSON (what
// "nothing else in the scope moves at the floor" is compared on, across two trees).
// THE CONTROL, run every time: the span group made to shrink under its buttons again (the rule #607 shipped with) on
// Phone at 4K at 200 % with the CI-V scope must be caught by (a).
//
// Every screen visited must draw: one that never does is a red, not a skip.
//
// exit: 0 every check held · 1 a red (a screen that never drew is one), or a control that could not fail · 2 no screen drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, FLOOR, QHD, at, css, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__scopehead-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIZES = [FLOOR, FHD, QHD, ...[100, 125, 150, 175, 200].map((p) => at(3840, 2160, p))]
const VIEWS = [['Phone', 'phone'], ['CW', 'cw']]
const FEEDS = [['CI-V scope', true], ['audio scope', false]]

const realSrc = await readFile(REAL_API, 'utf8')
const stub = (await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')) + `
export async function resolveEntity(): Promise<any> { return 'United States' }
export async function qrzLookup(): Promise<any> { return null }
export async function haltTx(): Promise<any> { return {} }
export async function getVoiceMessages(): Promise<any> { return [] }
`
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
// Stops and sends never answer (a screen would read a state out of a made-up answer); everything else answers {}.
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => (/stop|abort|halt|cancel|send|transmit/i.test(n)
    ? `export function ${n}(..._a: unknown[]): Promise<any> { return new Promise(() => {}) }`
    : `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`)).join('\n')
const swap = {
  name: 'scopehead-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

const HELPERS = (frame) => `(() => {
  const fr = () => document.querySelector('main.board-frame[data-frame="${frame}"]')
  const head = () => fr()?.querySelector('.radio-scope-cell .ph-scope-head')
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[hidden]') && getComputedStyle(el).visibility !== 'hidden' }
  const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.className || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 30)
  // The row's atoms: what the eye reads as one thing. Controls and status lines whole; the title whole; any other box
  // that holds text of its own (a badge, a readout). An atom inside another atom is part of it.
  const atoms = () => {
    const h = head()
    const all = [...h.querySelectorAll('.ph-scope-title, button, select, input, label, [role="status"], *')].filter((el) => {
      if (!seen(el)) return false
      if (el.matches('.ph-scope-title, button, select, input, label, [role="status"]')) return true
      return [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    })
    const set = [...new Set(all)]
    return set.filter((el) => !set.some((o) => o !== el && o.contains(el)))
  }
  window.__sh = {
    ready: () => !!(fr() && head() && fr().querySelector('.op-btn.stop')),
    measure: () => {
      const h = head()
      const hb = box(h)
      const list = atoms().map((el) => ({ label: label(el), ...box(el) }))
      const overlaps = []
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j]
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        if (ox > 0.5 && oy > 0.5) overlaps.push(a.label + ' × ' + b.label + ' (' + Math.round(ox) + '×' + Math.round(oy) + ' px)')
      }
      const outside = list.filter((a) => a.x < hb.x - 0.5 || a.x + a.w > hb.x + hb.w + 0.5).map((a) => a.label)
      const cell = h.closest('.radio-scope-cell')
      const pic = [...cell.querySelectorAll('canvas')].filter(seen).map(box)
      const rows = new Set(list.map((a) => Math.round(a.y + a.h / 2))).size
      return { atoms: list.length, overlaps, outside, head: hb, cell: box(cell), pic, rows, span: !!h.querySelector('.ph-span'), tools: !!h.querySelector('.radio-scope-tools') }
    },
  }
  return 1
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-scopehead-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(size, route, rigScope, style = null) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(500)
  await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('tempo-theme','dark'); localStorage.setItem('nexus.locale', 'en'); localStorage.setItem('nexus-ui-scale-mode', '"100"'); localStorage.setItem('nexus.firstRunDismissed','1'); ${rigScope ? "localStorage.setItem('probe.rigScope','1');" : ''} 1`)
  await call('Page.navigate', { url: `${origin}/#${route}` })
  let ok = false
  for (let i = 0; i < 160 && !ok; i++) {
    await sleep(250)
    ok = await evaluate(`${HELPERS(route)} && window.__sh.ready()`).catch(() => false)
  }
  if (ok && style) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(style)}; document.head.appendChild(s); return 1 })()`)
  // The CI-V sweep's first frames arrive after the mount; the toolbar's badge and readout come with them.
  if (ok) await sleep(2500)
  return { ok, evaluate, close: () => browser.call('Target.closeTarget', { targetId }) }
}

const t0 = Date.now()
const reds = []
const red = (s) => { reds.push(s); console.log('RED ' + s) }
const out = []
let drew = 0
const r1 = (n) => Math.round(n * 10) / 10

for (const size of SIZES) for (const [view, route] of VIEWS) for (const [feed, rig] of FEEDS) {
  const p = await openPage(size, route, rig)
  try {
    const tag = `${size.name} (${css(size)}) ${view}, ${feed}`
    if (!p.ok) { red(`${tag}: the screen never drew`); continue }
    drew++
    const m = await p.evaluate('window.__sh.measure()')
    out.push({ size: size.name, view, feed, ...m })
    console.log(`${tag}: ${m.atoms} atoms on ${m.rows} line(s), row ${r1(m.head.w)}×${r1(m.head.h)}${m.span ? ', span in the row' : ''}${m.tools ? ', toolbar in the row' : ''}; picture ${m.pic.map((b) => `${r1(b.x)},${r1(b.y)} ${r1(b.w)}×${r1(b.h)}`).join(' · ') || 'none'}`)
    if (m.atoms < 2) red(`${tag}: the title row has ${m.atoms} atoms; the check sees nothing`)
    if (!m.pic.length) red(`${tag}: the scope drew no picture`)
    for (const o of m.overlaps) red(`${tag}: overlap ${o}`)
    if (m.outside.length) red(`${tag}: outside the row's width: ${m.outside.join(' · ')}`)
  } finally {
    await p.close()
  }
}

// THE CONTROL: the span group shrinking under its buttons again (#607's rule) must be caught by (a).
let caught = false
{
  const size = at(3840, 2160, 200)
  const p = await openPage(size, 'phone', true, '.radio-scope-cell .ph-scope-head .ph-span{flex:1 1 0!important;min-width:0!important;flex-wrap:nowrap!important}')
  try {
    if (p.ok) {
      const m = await p.evaluate('window.__sh.measure()')
      caught = m.overlaps.length > 0
      console.log(`CONTROL — the span group squeezed under its buttons: ${caught ? `caught (${m.overlaps.length} overlaps, e.g. ${m.overlaps[0]})` : 'NOT caught'}`)
    } else console.log('CONTROL — the screen never drew')
  } finally {
    await p.close()
  }
}

if (process.env.SCOPEHEAD_OUT) await writeFile(process.env.SCOPEHEAD_OUT, JSON.stringify(out, null, 1))
await browser.close?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true }).catch(() => {})
if (!drew) { console.log('scopehead: ERROR no screen drew'); process.exit(2) }
if (!caught) red('CONTROL: the span group squeezed under its buttons was not caught — check (a) cannot fail')
console.log(reds.length ? `scopehead: FAIL — ${reds.length} red` : `scopehead: PASS — ${drew} screens, the control caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
process.exit(reds.length ? 1 : 0)
