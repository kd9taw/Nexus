// Band Activity's row menu, "CQ DX from my country / my continent", in the real app in real Chrome:
// `scripts/browser-probe --desktop cqdxmenu`.
//
// WHY IT EXISTS. #618 gave FT Band Activity's right-click menu "CQ DX from <my country> ▸ Show them / Hide them /
// Show only them", and the same menu then gained "CQ DX from <my continent> ▸". The jsdom suite proves what the menu
// offers and what each choice hides; it cannot see whether the menu a REAL right-click opens on a row is on screen,
// whether its entries are the topmost thing under the pointer, or whether a real click on a submenu entry reaches it.
// No other probe opens this menu.
//
// The probe serves the REAL app (index.html, main.tsx, App) with the app's own Vite config and src/api.ts swapped for
// probe/waterfalls-api.ts (as rosterdbl does), with five decodes pushed in and the operator's call resolving to the
// United States, on North America. At 1366×768 and 1920×1080, it:
//   · right-clicks W1AW's row in Band Activity (a real mouse event) and finds both entries, "CQ DX from United
//     States" and "CQ DX from North America", inside the window and topmost at their centres;
//   · opens "CQ DX from North America" and clicks "Hide them" with a real click at its centre;
//   · reads Band Activity: W1AW and VE3ABC (CQ DX from North America) gone, K2DEF (a plain CQ) and DL1ABC (CQ DX from
//     Europe) still there, the status row's chip naming North America, the stored value `hide-continent`;
//   · clicks the chip's Clear and finds every row back;
//   · and that nothing was worked or transmitted by any of it (the stub records callStation and every TX call).
// AND THE COUNTRIES MENU (#822), on Band Activity's chip row, with nothing hidden yet, at 1366×768, text size Large, in all
// nine languages: as it opens, the "hide them even when they're new" switch and the words under it are whole and topmost,
// with the line that says nothing is hidden; and scrolling the menu brings every one of its rows, its search box and its
// foot note whole and topmost.
// THE CONTROLS, run every time: the row check read BEFORE the choice must report W1AW present (or it cannot see a row
// that is there), a box planted over the submenu's "Hide them" must be caught by the topmost check, and a Countries menu
// that cannot scroll must read as one with rows out of reach.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 Band Activity never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, LAPTOP, css } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__cqdxmenu-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIZES = [LAPTOP, FHD]

// THE API SWAP — the waterfalls probe's stub, with the snapshot's subscription made real (`__push`), the operator's
// entity and the continent table answered, and every station worked or transmit call recorded (`__sent`).
const realSrc = await readFile(REAL_API, 'utf8')
let stub = (await readFile(STUB_SRC, 'utf8'))
  .replace('export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
    `const __subs: any[] = []
;(globalThis as any).__push = (top: any) => { const { radio, ...rest } = top || {}; Object.assign(snapshot, rest); Object.assign(snapshot.radio, radio || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`)
if (!stub.includes('__push')) throw new Error('cqdxmenu: the stub seam __push did not apply; probe/waterfalls-api.ts changed shape')
stub += `
const __sent: string[] = []
;(globalThis as any).__sent = () => __sent
export async function callStation(call: string): Promise<any> { __sent.push('callStation ' + call); return { ...snapshot, radio: { ...snapshot.radio } } }
export async function setTxEnabled(on: boolean): Promise<any> { __sent.push('setTxEnabled ' + on); return { ...snapshot, radio: { ...snapshot.radio } } }
export async function selectPeer(peer: string | null): Promise<any> { snapshot.activePeer = peer; return { ...snapshot, radio: { ...snapshot.radio } } }
export async function getDeclination(): Promise<any> { return 0 }
export async function resolveEntity(call: string): Promise<any> { return call === 'KD9TAW' ? 'United States' : null }
export async function getDxccEntityContinents(): Promise<any> {
  return [['United States', 'NA'], ['Canada', 'NA'], ['Fed. Rep. of Germany', 'EU'], ['Japan', 'AS']]
}
export async function qrzLookup(): Promise<any> { return null }
export async function haltTx(): Promise<any> { return { ...snapshot, radio: { ...snapshot.radio } } }
`
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
for (const n of ['callStation', 'resolveEntity', 'getDxccEntityContinents']) if (!names.includes(n)) throw new Error(`cqdxmenu: src/api.ts no longer exports ${n}`)
const own = new Set([...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stub + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`).join('\n')
const swap = {
  name: 'cqdxmenu-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

// Five decodes, far from the RX offset (1500 Hz) so Rx Frequency stays out of the way.
const decode = (from, freqHz, message, country, snr) => ({ from, snr, dtSec: 0.2, freqHz, message, isCq: message.startsWith('CQ '),
  directedToMe: false, worked: false, tier: 'FT8', rv: 0, country })
const DECODES = [
  decode('W1AW', 400, 'CQ DX W1AW FN31', 'United States', -5),
  decode('K2DEF', 600, 'CQ K2DEF FN20', 'United States', -7),
  decode('VE3ABC', 800, 'CQ DX VE3ABC FN03', 'Canada', -9),
  decode('DL1ABC', 2600, 'CQ DX DL1ABC JO62', 'Fed. Rep. of Germany', -11),
  decode('JA1XYZ', 2800, 'CQ DX JA1XYZ PM95', 'Japan', -13),
]
const ALL = DECODES.map((d) => d.from)

const PANE = `[...document.querySelectorAll('section.operate-decodes')].find((s) => s.closest('[hidden]') == null && s.getBoundingClientRect().width > 0 && /Band Activity/.test(s.querySelector('.od-titlerow')?.textContent ?? ''))`
/** The calls Band Activity draws a row for. */
const ROWS = `(() => { const p = ${PANE}; if (!p) return null; return [...p.querySelectorAll('.decode-row')].map((r) => r.querySelector('.decode-msg')?.textContent ?? '').map((m) => (m.match(/^CQ (?:DX )?(\\S+)/) ?? [])[1]).filter(Boolean) })()`
const rowAt = (call) => `(() => { const p = ${PANE}; const row = [...p.querySelectorAll('.decode-row')].find((r) => (r.querySelector('.decode-msg')?.textContent ?? '').includes(${JSON.stringify(call)}))
  if (!row) return null; row.scrollIntoView({ block: 'nearest' }); const q = row.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`
/** A menu entry by its text, in the last open menu that has it: its centre, whether it is inside the window, and
 *  whether it is the topmost thing there — read only once the menu has left Radix's parking place and its box has
 *  held still across two frames, null before. A menu (and a submenu) mounts for a frame or two parked at
 *  `translate(0, -200%)`, above the window's top-left corner, before it is placed beside its trigger (measured: the
 *  row menu parked 7–20 ms, then placed and never moved again). A read in that window measured the entry at y < 0
 *  and called a menu that then drew on screen "outside the window", and the pointer went to the parked coordinates,
 *  so the submenu never opened. A menu placed off screen still holds still, and is still red. */
const entry = (role, re) => `(async () => { const re = new RegExp(${JSON.stringify(re)}); const find = () => { const all = [...document.querySelectorAll('[role=menu] [role=${role}]')].filter((e) => re.test(e.textContent ?? '')); return all[all.length - 1] }
  const e = find(); if (!e) return null; if (/-200%/.test(e.closest('[data-radix-popper-content-wrapper]')?.style.transform ?? '')) return null
  const was = e.getBoundingClientRect()
  for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(() => r()))
  const q = e.getBoundingClientRect(); if (find() !== e || q.left !== was.left || q.top !== was.top || q.width !== was.width || q.height !== was.height) return null
  const x = q.left + q.width / 2, y = q.top + q.height / 2
  const inside = q.left >= 0 && q.top >= 0 && q.right <= innerWidth && q.bottom <= innerHeight && q.width > 0 && q.height > 0
  const hit = document.elementFromPoint(x, y); return { x, y, inside, top: !!hit && (hit === e || e.contains(hit)), text: e.textContent } })()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-cqdxmenu-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(s, extra = {}) {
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
  const ls = { 'nexus.workspace': 'dx', 'tempo-theme': 'dark', 'nexus.locale': 'en', ...extra }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await call('Page.navigate', { url: `${origin}/#operate` })
  // The pointer GLIDES, as a hand's does: a jump straight from a submenu's trigger to its entry skips the path Radix
  // keeps a submenu open along, and a submenu that opens to the left (at 1366×768) closed under a jump.
  let last = { x: 0, y: 0 }
  const hover = async (at) => {
    for (let i = 1; i <= 12; i++) {
      const x = last.x + ((at.x - last.x) * i) / 12, y = last.y + ((at.y - last.y) * i) / 12
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await sleep(10)
    }
    last = { x: at.x, y: at.y }
  }
  const press = async (at, button = 'left') => {
    await hover(at)
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button, clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button, clickCount: 1 })
  }
  for (let i = 0; i < 120; i++) { await sleep(250); if (await evaluate(`!!(${PANE})`).catch(() => false)) break }
  await evaluate(`globalThis.__push({ recentDecodes: ${JSON.stringify(DECODES)}, radio: { slot: 100 } })`)
  for (let i = 0; i < 40; i++) { await sleep(150); if ((await evaluate(ROWS).catch(() => null))?.length) break }
  return { evaluate, press, hover, close: () => browser.call('Target.closeTarget', { targetId }) }
}
/** Wait for an expression to be truthy; its last value. */
async function until(p, expr, ms = 3000) {
  let v = null
  for (let t = 0; t < ms; t += 100) { v = await p.evaluate(expr).catch(() => null); if (v) return v; await sleep(100) }
  return v
}

const t0 = Date.now()
const reds = []
const red = (s) => { reds.push(s); console.log('RED ' + s) }
let drew = 0
let controlRows = false
let controlCover = false

for (const s of SIZES) {
  const p = await openPage(s)
  const tag = `${s.name} (${css(s)})`
  try {
    const before = await p.evaluate(ROWS)
    if (!before?.length) { console.log(`${tag}: Band Activity drew no rows`); continue }
    drew++
    // CONTROL 1: the row check sees a row that is there.
    if (before.includes('W1AW')) controlRows = true
    const missing = ALL.filter((c) => !before.includes(c))
    if (missing.length) red(`${tag}: before any choice Band Activity lacks ${missing.join(', ')}`)

    // A real right-click on W1AW's row.
    const at = await p.evaluate(rowAt('W1AW'))
    await p.press(at, 'right')
    const country = await until(p, entry('menuitem', '^CQ DX from United States'))
    const continent = await until(p, entry('menuitem', '^CQ DX from North America'))
    for (const [name, e] of [['United States', country], ['North America', continent]]) {
      if (!e) red(`${tag}: the row menu has no "CQ DX from ${name}" entry`)
      else if (!e.inside || !e.top) red(`${tag}: "CQ DX from ${name}" is ${e.inside ? '' : 'outside the window '}${e.top ? '' : 'not topmost at its centre'}`)
    }
    if (!continent) continue
    // Into the continent submenu (pointer over its trigger), then a real click on Hide them.
    await p.hover(continent)
    await p.press(continent)
    const hide = await until(p, entry('menuitemradio', '^Hide them$'))
    if (!hide) { red(`${tag}: the North America submenu has no "Hide them"`); continue }
    if (!hide.inside || !hide.top) red(`${tag}: "Hide them" is ${hide.inside ? '' : 'outside the window '}${hide.top ? '' : 'not topmost at its centre'}`)
    // CONTROL 2: a box planted over "Hide them" must be caught by the topmost check.
    await p.evaluate(`(() => { const d = document.createElement('div'); d.id = 'cover'; d.style.cssText = 'position:fixed;left:${hide.x - 20}px;top:${hide.y - 6}px;width:40px;height:12px;z-index:2147483647;background:red'; document.body.appendChild(d); return 1 })()`)
    const covered = await p.evaluate(entry('menuitemradio', '^Hide them$'))
    if (covered && !covered.top) controlCover = true
    await p.evaluate(`(document.getElementById('cover')?.remove(), 1)`)
    await p.hover({ x: hide.x, y: hide.y })
    await p.press(hide)
    await until(p, `document.querySelectorAll('[role=menu]').length === 0`)
    await sleep(200)
    const after = await p.evaluate(ROWS)
    const stored = await p.evaluate(`localStorage.getItem('nexus.decodes.cqDxHome')`)
    const chip = await p.evaluate(`(() => { const p = ${PANE}; const c = p?.querySelector('[data-testid=od-cqdx-home]'); if (!c) return null; const q = c.getBoundingClientRect(); return { text: c.textContent, shown: q.width > 0 && q.height > 0 } })()`)
    console.log(`${tag}: rows before ${JSON.stringify(before)}, after Hide (North America) ${JSON.stringify(after)}; stored ${stored}; chip ${JSON.stringify(chip?.text ?? null)}`)
    for (const c of ['W1AW', 'VE3ABC']) if (after.includes(c)) red(`${tag}: ${c} (CQ DX from North America) still drawn after Hide`)
    for (const c of ['K2DEF', 'DL1ABC', 'JA1XYZ']) if (!after.includes(c)) red(`${tag}: ${c} hidden, but it is not CQ DX from North America`)
    if (stored !== 'hide-continent') red(`${tag}: stored ${JSON.stringify(stored)}, not "hide-continent"`)
    if (!chip?.shown || !/North America/.test(chip.text)) red(`${tag}: the status chip does not name North America (${JSON.stringify(chip)})`)
    // Clear, by a real click on the chip's button.
    const clear = await p.evaluate(`(() => { const p = ${PANE}; const b = p?.querySelector('[data-testid=od-cqdx-home] button'); if (!b) return null; b.scrollIntoView({ block: 'nearest' }); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`)
    if (!clear) red(`${tag}: no Clear on the chip`)
    else {
      await p.press(clear)
      const back = await until(p, `(() => { const r = ${ROWS}; return r && r.includes('W1AW') && r.includes('VE3ABC') ? r : null })()`)
      if (!back) red(`${tag}: Clear did not bring W1AW and VE3ABC back`)
    }
    const sent = await p.evaluate('globalThis.__sent()')
    if (sent.length) red(`${tag}: the menu and the filter sent ${JSON.stringify(sent)}`)
  } finally {
    await p.close()
  }
}

// THE COUNTRIES MENU.
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const WORDS = `import('/src/i18n/index.ts').then(({ t }) => ['chip.label', 'hideNeeded', 'hideNeeded.hint', 'none'].map((k) => t('hideCountries.' + k)))`
const vis = `((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().width > 0)`
/** The Countries button in Band Activity's chips, scrolled to; its centre. */
const opener = (label) => `(() => { const b = [...document.querySelectorAll('.operate-decodes .od-controls button.od-chip')].filter(${vis}).find((e) => e.textContent.startsWith(${JSON.stringify(label)}))
  if (!b) return null; b.scrollIntoView({ block: 'nearest' }); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`
/** The open menu, read once it holds still: what stands whole and topmost as it opened, and what never does while it scrolls. */
const reach = `(async () => { const m = [...document.querySelectorAll('.country-menu')].pop(); if (!m) return null
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()))
  const was = m.getBoundingClientRect(); await frame(); await frame(); const box = m.getBoundingClientRect()
  if (/-200%/.test(m.parentElement?.style.transform ?? '') || was.top !== box.top || was.left !== box.left || was.height !== box.height) return null
  const parts = [...m.querySelectorAll('[role^=menuitem], input, .country-menu-hint, .country-menu-note')]
  const whole = (e) => { const q = e.getBoundingClientRect(), b = m.getBoundingClientRect()
    if (q.left < Math.max(0, b.left) || q.top < Math.max(0, b.top) || q.right > Math.min(innerWidth, b.right) || q.bottom > Math.min(innerHeight, b.bottom)) return false
    const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!hit && (hit === e || e.contains(hit)) }
  m.scrollTop = 0; await frame()
  const name = (e) => e.textContent || e.placeholder
  const first = parts.filter(whole).map(name), seen = new Set()
  for (let y = 0; ; y += 40) { m.scrollTop = y; await frame(); parts.filter(whole).forEach((e) => seen.add(e)); if (m.scrollTop < y) break }
  m.scrollTop = 0
  return { first, parts: parts.length, missed: parts.filter((e) => !seen.has(e)).map(name), height: Math.round(box.height), inside: box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight } })()`
let menus = 0
let controlReach = false
{
  // One page, the language switched live; the roster board, where Band Activity is the narrow side pane.
  const p = await openPage(LAPTOP, { 'nexus-text-size': 'large', 'nexus.operateLayout': 'roster' })
  for (const loc of LOCALES) {
    await p.evaluate(`import('/src/i18n/index.ts').then((m) => { m.setLocale(${JSON.stringify(loc)}); return 1 })`)
    await sleep(300)
    const [label, tick, hint, none] = await p.evaluate(WORDS)
    // Band Activity's chips are folded behind its Filters button on a short pane.
    const fold = await p.evaluate(`(() => { const b = [...document.querySelectorAll('.operate-decodes .od-fold[aria-expanded=false]')].find(${vis}); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`)
    if (fold) await p.press(fold)
    const tag = `Countries, ${loc}`
    const at = await until(p, opener(label))
    if (!at) { red(`${tag}: no such button`); continue }
    await p.press(at)
    const r = await until(p, reach)
    if (!r) { red(`${tag}: the menu did not open`); continue }
    menus++
    console.log(`${tag}: menu ${r.height} px high, ${r.first.length} of ${r.parts} parts whole as it opens, all but ${r.missed.length} by scrolling`)
    for (const w of [none, tick, hint]) if (!r.first.includes(w)) red(`${tag}: ${JSON.stringify(w)} is not whole and topmost as the menu opens`)
    if (!r.inside) red(`${tag}: the menu stands partly outside the window`)
    if (r.missed.length) red(`${tag}: never whole and topmost at any scroll position: ${JSON.stringify(r.missed)}`)
    if (loc === 'en') {
      // CONTROL 3: the menu held from scrolling, over the fit's own inline style.
      await p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'held'; s.textContent = '.country-menu { overflow: clip !important }'; document.head.appendChild(s); return 1 })()`)
      const held = await until(p, reach)
      controlReach = (held?.missed.length ?? 0) > 0
      await p.evaluate(`(document.getElementById('held')?.remove(), 1)`)
    }
    await p.press({ x: 5, y: LAPTOP.h - 5 })
    await until(p, `document.querySelectorAll('[role=menu]').length === 0`)
  }
  const sent = await p.evaluate('globalThis.__sent()')
  if (sent.length) red(`Countries: sent ${JSON.stringify(sent)}`)
  await p.close()
}

await browser.close?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true }).catch(() => {})
if (!drew) { console.log('cqdxmenu: ERROR Band Activity never drew'); process.exit(2) }
console.log(`CONTROL — the row check sees W1AW before the choice: ${controlRows ? 'yes' : 'NO'}; a box planted over "Hide them": ${controlCover ? 'caught' : 'NOT caught'}`)
if (!controlRows) red('CONTROL: the row check did not see W1AW before the choice — it cannot tell a hidden row from a missing one')
if (!controlCover) red('CONTROL: a box over "Hide them" was not caught — the topmost check cannot fail')
console.log(`CONTROL — a Countries menu that cannot scroll: ${controlReach ? 'caught' : 'NOT caught'}`)
if (!controlReach) red('CONTROL: a Countries menu held from scrolling lost no row — the reach check cannot fail')
console.log(reds.length ? `cqdxmenu: FAIL — ${reds.length} red` : `cqdxmenu: PASS — ${drew} sizes, both entries on screen and topmost, Hide by continent hid exactly North America's CQ DX, Clear brought them back, ${menus} Countries menus with the switch in view and every row in reach, nothing sent, every control caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
process.exit(reds.length ? 1 : 0)
