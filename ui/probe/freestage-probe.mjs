// The side stage's free board beside a cockpit, and a free place on the air, in real Chrome:
// `scripts/browser-probe --desktop freestage`.
//
// The side stage shows a free board beside a cockpit (the Dashboard button). It keeps its own choice of board from the
// library's free home and is edited in place, in the stage's own bar, while the cockpit beside it goes on operating.
// This probe opens the REAL app at 3440×1440 on FT and on RTTY with the stage open, and Conditions at the smallest
// window and the laptop floor, and asserts:
//   · ON THE AIR, with the stage's Boards menu open: every stop control on screen is clear (its mirror in the stop
//     layer counts as itself), one click on Stop TX stops, and no board change is live in the menu;
//   · a new blank board in the stage is drawn in a bare free frame (no transmit strip, no dock, no head, no transmit
//     control), and Edit begins there: the stage's frame is edited, the edit bar stands in the stage, the cockpit has
//     no cap, and THE COCKPIT'S SECTION TABS ARE STILL THERE (seen, enabled, with no bar over them);
//   · a transmission that begins closes the stage's palette and pauses its editor, covers no stop control, and the
//     palette does not open; Esc with the keyboard in the stage's edit bar, and in its palette, stops exactly what Esc
//     stops with the keyboard on the page;
//   · the cockpit's own "Edit this board" takes the session: two places are never edited at once; a change of screen
//     while the stage is edited leaves no edit layer behind;
//   · on Conditions: a copy of the stock board is a bare free frame; on the air its editor pauses and Esc halts once;
//     a delete is undone exactly; a delete's Undo pressed on the air puts nothing back.
//
// exit: 0 every check held · 1 a red · 2 a page never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FLOOR, UWQHD, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__freestage-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Every mode's screen on: a fresh profile hides some. */
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true, aprs: true, chat: true } })

const realSrc = await readFile(REAL_API, 'utf8')
let stubSrc = (await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')).replace(
  'export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
  `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return 1 }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`,
)
// The APRS map probe's answers, for the APRS screen (lists its screen reads; the generic `{}` is no list).
stubSrc += '\n' + (await readFile(join(UI, 'probe', 'aprsmap-api.ts'), 'utf8'))
if (!stubSrc.includes('__push')) throw new Error('freestage: the stub seam did not apply; probe/waterfalls-api.ts changed shape')
// Every stop the app asks for, counted by name (the Esc check); lists a screen reads on mount.
stubSrc += "\nconst __stops: Record<string, number> = {}\nconst __calls: Record<string, number> = {}\n;(globalThis as any).__stops = () => ({ ...__stops })\n;(globalThis as any).__calls = () => ({ ...__calls })\nexport async function haltTx(): Promise<any> { __stops.haltTx = (__stops.haltTx ?? 0) + 1; return snapshot }\nexport async function getVoiceMessages(): Promise<any> { return [] }\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\n"
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
// A mode's own stop or abort is counted and never answers: its screen would read a state out of the generic `{}`.
const stopLike = (n) => /stop|abort|halt|cancel/i.test(n)
// A digital mode's own send is counted and never answers either: its screen reads its engine's state out of the
// answer, and the generic `{}` is none.
const modeSend = (n) => /^(rtty|psk|jtty|js8|sstv|aprs)/i.test(n) && /send|transmit/i.test(n)
const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` + names.filter((n) => !own.has(n)).map((n) => (stopLike(n)
  ? `export function ${n}(..._a: unknown[]): Promise<any> { __stops[${JSON.stringify(n)}] = (__stops[${JSON.stringify(n)}] ?? 0) + 1; return new Promise(() => {}) }`
  // Everything else is counted too (what a key asks the radio for), and answers with the snapshot where the app reads
  // one back (a key or a transmit switch), else with the generic `{}`.
  : modeSend(n)
  ? `export function ${n}(..._a: unknown[]): Promise<any> { __calls[${JSON.stringify(n)}] = (__calls[${JSON.stringify(n)}] ?? 0) + 1; return new Promise(() => {}) }`
  : `export async function ${n}(..._a: unknown[]): Promise<any> { __calls[${JSON.stringify(n)}] = (__calls[${JSON.stringify(n)}] ?? 0) + 1; return ${/ptt|^set|^key|tune/i.test(n) ? 'snapshot' : '{}'} }`)).join('\n')
const swap = {
  name: 'freestage-probe-api',
  enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) {
    return id === STUB_API ? stubCode : null
  },
}
await writeFile(STUB_API, '// generated by probe/freeboard-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-freestage-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap], server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()
const COVERAGE = `(() => {
  const layer = document.querySelector('.stop-layer')
  const inLayer = (e) => layer != null && layer.contains(e)
  return [...document.querySelectorAll('[data-stop-control]')]
    .filter((e) => {
      // On screen: a stop control scrolled out of the window is not one an overlay can cover.
      const q = e.getBoundingClientRect()
      return q.width > 0 && e.closest('[hidden]') == null && q.right > 0 && q.bottom > 0 && q.left < innerWidth && q.top < innerHeight
    })
    .map((b) => {
      const q = b.getBoundingClientRect()
      const l = Math.max(q.left, 0), t = Math.max(q.top, 0), r = Math.min(q.right, innerWidth), btm = Math.min(q.bottom, innerHeight)
      const at = (x, y) => {
        const all = document.elementsFromPoint(x, y)
        const under = all.find((e) => !inLayer(e))
        const raw = under != null && (under === b || b.contains(under))
        const top = all[0]
        const eff = top != null && (inLayer(top) ? top.closest('[data-stop-mirror]') != null : raw)
        return [raw, eff]
      }
      let raw = 0, eff = 0, n = 0
      for (let j = 1; j <= 5; j++) for (let i = 1; i <= 9; i++) {
        const [a, c] = at(l + ((r - l) * i) / 10, t + ((btm - t) * j) / 6)
        n += 1; raw += a ? 1 : 0; eff += c ? 1 : 0
      }
      const [cr, ce] = at((l + r) / 2, (t + btm) / 2)
      return { stop: b.getAttribute('data-stop-control'), box: [q.left, q.top, q.width, q.height].map(Math.round),
        raw: Math.round((raw / n) * 100), eff: Math.round((eff / n) * 100), centreRaw: cr, centreEff: ce,
        mirror: layer != null && layer.querySelector('[data-stop-mirror]') != null }
    })
})()`

// ── THE SCENARIOS ──
const reds = []
let drew = 0
const red = (l) => { reds.push(l); console.log('RED ' + l) }
const info = (l) => console.log('     ' + l)
const box = `((el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })`
const KEYED = { transmitting: true, txEnabled: true }
const UNKEYED = { transmitting: false, txEnabled: false }

async function openPage(size, hash, extra = {}) {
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
  await sleep(300)
  const ex = Object.entries(extra).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(' ')
  await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('nexus.features.v1', ${JSON.stringify(FEATURES)}); localStorage.setItem('tempo-theme','dark'); localStorage.setItem('nexus.locale','en'); localStorage.setItem('nexus-ui-scale-mode', '"100"'); localStorage.setItem('nexus.firstRunDismissed','1'); ${ex} 1`)
  await call('Page.navigate', { url: `${origin}/#${hash}` })
  const click = async (b) => { if (!b) return false; const [x, y] = [b.x + b.w / 2, b.y + b.h / 2]; for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(300); return true }
  const key = async (k, code, vk) => { for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk }); await sleep(200) }
  const waitFor = async (expr, n = 160) => { for (let i = 0; i < n; i++) { if (await evaluate(expr).catch(() => false)) return true; await sleep(250) } return false }
  const menuItem = async (scope, text, btnSel) => {
    const btn = await evaluate(`${box}(document.querySelector(${JSON.stringify(btnSel ?? (scope + ' .board-menu-btn'))}))`)
    if (!btn) return 'nobtn'
    await click(btn)
    let item = null
    for (let i = 0; i < 20 && !item; i++) { await sleep(100); item = await evaluate(`${box}([...document.querySelectorAll('[role="menuitem"]')].find((i) => (i.textContent ?? '').includes(${JSON.stringify(text)}) && i.getAttribute('aria-disabled') !== 'true'))`) }
    if (!item) { await key('Escape', 'Escape', 27); return 'noitem' }
    await click(item)
    await sleep(600)
    return 'ok'
  }
  const stops = async () => { const s = await evaluate('globalThis.__stops()'); return Object.values(s).reduce((a, b) => a + b, 0) }
  const stopsBy = () => evaluate('globalThis.__stops()')
  const push = (radio) => evaluate(`globalThis.__push(${JSON.stringify(radio)}, null)`).then(() => sleep(500))
  return { evaluate, call, click, key, waitFor, menuItem, stops, stopsBy, push, close: () => browser.call('Target.closeTarget', { targetId }) }
}
const diffStops = (a, b) => Object.fromEntries(Object.keys({ ...a, ...b }).map((k) => [k, (b[k] ?? 0) - (a[k] ?? 0)]).filter(([, v]) => v))
const caps = (sel) => `document.querySelectorAll(${JSON.stringify(sel + ' .board-edit-cap')}).length`

// S1 — the side stage beside a cockpit, at UWQHD (xxl).
for (const screen of ['operate', 'rtty']) {
  const at = `stage beside ${screen} ${UWQHD.name}`
  const p = await openPage(UWQHD, screen, { 'nexus.dashrail.sections': JSON.stringify({ operate: true, rtty: true }), 'nexus.stage.board': 'conditions' })
  try {
    if (!(await p.waitFor(`!!document.querySelector('.shell-stage .conditions-boardbar .board-menu-btn') && document.querySelectorAll('[data-stop-control]').length > 0`))) { red(`${at}: never drew stage+stop`); continue }
    await sleep(1500)
    drew++
    // Baseline Esc while keyed.
    await p.push(KEYED)
    await p.evaluate(`document.activeElement?.blur(); 1`)
    let s0 = await p.stopsBy(); await p.key('Escape', 'Escape', 27); const base = diffStops(s0, await p.stopsBy())
    info(`${at}: baseline Esc keyed -> ${JSON.stringify(base)}`)
    // Stage Boards menu open while keyed: stop controls clear.
    await p.click(await p.evaluate(`${box}(document.querySelector('.shell-stage .board-menu-btn'))`))
    await sleep(400)
    const menu = await p.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map((i) => [i.textContent.trim().slice(0, 30), i.getAttribute('aria-disabled')])`)
    const cov = await p.evaluate(COVERAGE)
    info(`${at}: stage menu (keyed) items ${JSON.stringify(menu)}`)
    for (const c of cov) if (c.eff < 90 || !c.centreEff) red(`${at}: stage Boards menu open: ${c.stop} covered ${JSON.stringify(c)}`)
    info(`${at}: coverage with stage menu open ${JSON.stringify(cov.map((c) => [c.stop, c.eff, c.centreEff]))}`)
    if (menu.some(([t, d]) => /New blank|Duplicate|Rename|Delete/.test(t) && d !== 'true')) red(`${at}: a board change is live in the stage menu on the air`)
    // One click on Stop TX with the stage menu open stops.
    const stopBox = await p.evaluate(`${box}([...document.querySelectorAll('[data-stop-control="stop-tx"]')].find((e) => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]')))`)
    if (stopBox) { s0 = await p.stopsBy(); await p.click(stopBox); info(`${at}: click Stop TX with menu open -> ${JSON.stringify(diffStops(s0, await p.stopsBy()))}`); if (!Object.keys(diffStops(s0, await p.stopsBy())).length) red(`${at}: Stop TX click with stage menu open stopped nothing`) }
    else info(`${at}: no visible stop-tx control (stop controls: ${JSON.stringify(cov.map((c) => c.stop))})`)
    await p.key('Escape', 'Escape', 27)
    await p.push(UNKEYED)
    // Off air: New blank in the stage.
    if ((await p.menuItem('.shell-stage', 'New blank board')) !== 'ok') { red(`${at}: New blank not offered in stage`); continue }
    const made = await p.evaluate(`(() => { const f = document.querySelector('.shell-stage .board-frame'); return { board: f.querySelector('.board-canvas')?.getAttribute('data-board'), kind: f.getAttribute('data-frame-kind'), kids: [...f.children].map((k) => k.className.split(' ')[0]), tx: f.querySelectorAll('[data-stop-control], .cockpit-txstrip, .cockpit-txdock, .op-btn, .board-head').length } })()`)
    info(`${at}: made ${JSON.stringify(made)}`)
    if (made.kind !== 'free' || made.kids.join() !== 'board-canvas' || made.tx) red(`${at}: stage own board frame not bare: ${JSON.stringify(made)}`)
    if ((await p.menuItem('.shell-stage', 'Edit this board')) !== 'ok') { red(`${at}: Edit not offered in stage`); continue }
    const st = async () => p.evaluate(`({ stageEditing: !!document.querySelector('.shell-stage .board-frame[data-board-editing]'), stageCaps: ${caps('.shell-stage')}, cockpitCaps: ${caps('main.board-frame')}, inline: !!document.querySelector('.shell-stage .shell-edit-inline'), shellBar: !!document.querySelector('.shell-edit:not(.shell-edit-inline)'), anyCaps: document.querySelectorAll('.board-edit-cap').length })`)
    let s = await st(); info(`${at}: stage edit ${JSON.stringify(s)}`)
    if (!s.stageEditing || !s.inline || s.cockpitCaps || s.shellBar) red(`${at}: stage edit state wrong ${JSON.stringify(s)}`)
    // Palette open, then keyed.
    await p.click(await p.evaluate(`${box}(document.querySelector('.shell-stage .shell-edit-add'))`))
    const pal = await p.evaluate(`!!document.querySelector('.shell-stage .board-palette')`)
    await p.push(KEYED)
    const paused = await p.evaluate(`({ palette: !!document.querySelector('.board-palette'), paused: document.querySelector('.shell-stage .shell-edit')?.hasAttribute('data-paused') })`)
    info(`${at}: palette opened=${pal}; keyed -> ${JSON.stringify(paused)}`)
    if (paused.palette || !paused.paused) red(`${at}: on the air the stage editor did not pause/close ${JSON.stringify(paused)}`)
    const cov2 = await p.evaluate(COVERAGE)
    for (const c of cov2) if (c.eff < 90 || !c.centreEff) red(`${at}: stage edit mode: ${c.stop} covered ${JSON.stringify(c)}`)
    // Edit menu blocked on air? try palette via bar button (aria-disabled)
    await p.click(await p.evaluate(`${box}(document.querySelector('.shell-stage .shell-edit-add'))`))
    if (await p.evaluate(`!!document.querySelector('.board-palette')`)) red(`${at}: palette opens on the air`)
    // Esc while keyed, focus in the stage edit bar.
    await p.evaluate(`document.querySelector('.shell-stage .shell-edit-done')?.focus(); 1`)
    s0 = await p.stopsBy(); await p.key('Escape', 'Escape', 27); const e1 = diffStops(s0, await p.stopsBy())
    info(`${at}: Esc keyed with focus in stage edit bar -> ${JSON.stringify(e1)}`)
    if (JSON.stringify(e1) !== JSON.stringify(base)) red(`${at}: Esc in stage edit mode stopped ${JSON.stringify(e1)} vs baseline ${JSON.stringify(base)}`)
    await p.push(UNKEYED)
    // Palette open, Esc off-air from the palette search: count.
    await p.click(await p.evaluate(`${box}(document.querySelector('.shell-stage .shell-edit-add'))`))
    await p.evaluate(`document.querySelector('.shell-stage .board-palette input[type="search"]')?.focus(); 1`)
    s0 = await p.stopsBy(); await p.key('Escape', 'Escape', 27); const e2 = diffStops(s0, await p.stopsBy())
    info(`${at}: Esc in stage palette -> ${JSON.stringify(e2)} palette now ${await p.evaluate(`!!document.querySelector('.board-palette')`)}`)
    if (JSON.stringify(e2) !== JSON.stringify(base)) red(`${at}: Esc in stage palette stopped ${JSON.stringify(e2)} vs baseline ${JSON.stringify(base)}`)
    // The cockpit's own Edit takes the session.
    await p.click(await p.evaluate(`${box}(document.querySelector('.shell-stage .shell-edit-add'))`))
    const row = await p.evaluate(`(() => { const r = document.querySelector('.shell-stage .board-palette [role="option"]:not([data-on])'); if (!r) return null; r.scrollIntoView({ block: 'nearest' }); const q = r.getBoundingClientRect(); return { x: q.left, y: q.top, w: q.width, h: q.height } })()`)
    await p.click(row); await sleep(500); await p.key('Escape', 'Escape', 27)
    s = await st(); info(`${at}: stage board with a panel, edited: ${JSON.stringify(s)}`)
    if (!s.stageCaps || s.cockpitCaps) red(`${at}: stage edit layer wrong after an add ${JSON.stringify(s)}`)
    const tabs = await p.evaluate(`(() => { const n = document.querySelector('nav.shell-sections'); const b = [...(n?.querySelectorAll('.shell-section') ?? [])]; return { editingAttr: n?.hasAttribute('data-editing'), tabs: b.length, hidden: b.filter((x) => getComputedStyle(x).visibility === 'hidden').length, disabled: b.filter((x) => x.disabled).length, overBar: !!n?.parentElement?.querySelector('.shell-edit') } })()`)
    info(`${at}: section tabs while the STAGE is edited: ${JSON.stringify(tabs)}`)
    // (No tab found is no pass: the row must have its tabs for this to say anything; and a tab hidden or disabled is a
    // red whether or not a bar stands over it: a free board's bar is the stage's, never this row's.)
    if (!tabs.tabs) red(`${at}: the case is vacuous: no section tab was found in the row ${JSON.stringify(tabs)}`)
    if (tabs.hidden || tabs.disabled || tabs.overBar || tabs.editingAttr) red(`${at}: the cockpit's section tabs are hidden, disabled or under a bar while the stage is edited ${JSON.stringify(tabs)}`)
    const r = await p.menuItem('', 'Edit this board', '.shell-row .board-menu-btn')
    const which = 'cockpit'
    s = await st(); info(`${at}: after the ${which} Edit (${r}): ${JSON.stringify(s)}`)
    if (which === 'cockpit' && (s.stageEditing || s.stageCaps || s.inline)) red(`${at}: two places edited at once ${JSON.stringify(s)}`)
    // Done (wherever), then edit the stage again and change screen.
    await p.click(await p.evaluate(`${box}(document.querySelector('.shell-edit-done'))`))
    if ((await p.menuItem('.shell-stage', 'Edit this board')) !== 'ok') { red(`${at}: re-edit not offered`); continue }
    s = await st(); info(`${at}: stage edited again: ${JSON.stringify(s)}`)
    await p.click(await p.evaluate(`${box}(document.querySelector('.shell-area[data-area="conditions"]'))`)); await sleep(2500)
    s = await p.evaluate(`({ conditions: !!document.querySelector('.conditions-screen:not(.shell-stage .conditions-screen)'), anyCaps: document.querySelectorAll('.board-edit-cap').length, bars: document.querySelectorAll('.shell-edit').length, editing: document.querySelectorAll('[data-board-editing]').length, stage: !!document.querySelector('.shell-stage:not([hidden]) .board-frame') })`)
    info(`${at}: -> Conditions: ${JSON.stringify(s)}`)
    if (s.anyCaps || s.bars || s.editing) red(`${at}: stale edit layer on Conditions after leaving the stage ${JSON.stringify(s)}`)
  } finally { await p.close() }
}

// S2 — Conditions itself: Esc on the air at the smallest window, delete with undo, rename, leaving while editing.
for (const size of [BELOW_FLOOR, FLOOR]) {
  const at = `Conditions ${size.name}`
  const p = await openPage(size, 'connect')
  try {
    if (!(await p.waitFor(`!!document.querySelector('.conditions-screen .board-frame .board-widget') && !!document.querySelector('.conditions-boardbar .board-menu-btn')`))) { red(`${at}: never drew`); continue }
    await sleep(1500)
    drew++
    // Copy of the stock board on screen.
    if ((await p.menuItem('.conditions-boardbar', 'Duplicate')) !== 'ok' && (await p.menuItem('.conditions-boardbar', 'opy')) !== 'ok') { red(`${at}: no copy item`); continue }
    const lib = () => p.evaluate(`import('/src/features/widgets/boardHost.ts').then((m) => JSON.stringify(m.boardLibraryState().library.homes.free ?? null))`)
    const copied = JSON.parse(await lib())
    info(`${at}: copy made: ${JSON.stringify(copied?.boards?.map((b) => [b.id, b.name, b.base, Object.values(b.layouts).flatMap((l) => l.cells.flatMap((c) => c.items.map((i) => i.widget)))]))}`)
    const fr = await p.evaluate(`(() => { const f = document.querySelector('.conditions-screen .board-frame'); return { board: f.querySelector('.board-canvas')?.getAttribute('data-board'), kids: [...f.children].map((k) => k.className.split(' ')[0]), tx: f.querySelectorAll('[data-stop-control], .op-btn, .cockpit-txstrip, .cockpit-txdock, .board-head').length } })()`)
    info(`${at}: copy on screen ${JSON.stringify(fr)}`)
    if (fr.tx || fr.kids.join() !== 'board-canvas') red(`${at}: copy frame not bare ${JSON.stringify(fr)}`)
    // Edit, palette open, then keyed: closes + paused; Esc halts once.
    if ((await p.menuItem('.conditions-boardbar', 'Edit this board')) !== 'ok') { red(`${at}: edit not offered on the copy`); continue }
    await p.click(await p.evaluate(`${box}(document.querySelector('.conditions-boardbar .shell-edit-add'))`))
    await p.push(KEYED)
    const ps = await p.evaluate(`({ palette: !!document.querySelector('.board-palette'), paused: document.querySelector('.conditions-boardbar .shell-edit')?.hasAttribute('data-paused') })`)
    if (ps.palette || !ps.paused) red(`${at}: keyed: palette ${ps.palette} paused ${ps.paused}`)
    await p.evaluate(`document.querySelector('.conditions-boardbar .shell-edit-done')?.focus(); 1`)
    let s0 = await p.stopsBy(); await p.key('Escape', 'Escape', 27); const e = diffStops(s0, await p.stopsBy())
    info(`${at}: Esc keyed in edit mode -> ${JSON.stringify(e)}`)
    if (e.haltTx !== 1 || Object.keys(e).length !== 1) red(`${at}: Esc keyed in Conditions edit mode stopped ${JSON.stringify(e)}`)
    await p.push(UNKEYED)
    await p.click(await p.evaluate(`${box}(document.querySelector('.conditions-boardbar .shell-edit-done'))`))
    // Delete with undo: exact restore.
    const before = await lib()
    if ((await p.menuItem('.conditions-boardbar', 'Delete')) !== 'ok') { red(`${at}: delete not offered`); continue }
    const mid = JSON.parse(await lib())
    const shown = await p.evaluate(`document.querySelector('.conditions-screen .board-canvas')?.getAttribute('data-board')`)
    info(`${at}: after delete boards=${mid?.boards?.length} shown=${shown}`)
    const undo = await p.evaluate(`${box}([...document.querySelectorAll('button')].find((b) => /^Undo/i.test(b.textContent.trim())))`)
    if (!undo) { red(`${at}: no Undo on the delete line`); continue }
    await p.click(undo); await sleep(500)
    const after = await lib()
    const shown2 = await p.evaluate(`document.querySelector('.conditions-screen .board-canvas')?.getAttribute('data-board')`)
    info(`${at}: after undo shown=${shown2}`)
    if (after !== before) red(`${at}: undo did not restore the library exactly\n  before ${before}\n  after  ${after}`)
    // Delete, Undo on the air (pressed later): refused.
    await p.menuItem('.conditions-boardbar', 'Delete')
    const mid2 = await lib()
    await p.push(KEYED)
    const undo2 = await p.evaluate(`${box}([...document.querySelectorAll('button')].find((b) => /^Undo/i.test(b.textContent.trim())))`)
    if (!undo2) red(`${at}: the case is vacuous: no Undo on the delete's line to press on the air`)
    await p.click(undo2); await sleep(400)
    if ((await lib()) !== mid2) red(`${at}: a delete's Undo applied on the air`)
    await p.push(UNKEYED)
  } finally { await p.close() }
}

await browser.stop?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true })
await rm(STUB_API, { force: true })
if (drew < 4) { console.log(`freestage: ${4 - drew} of 4 pages never drew`); process.exit(2) }
if (reds.length) { console.log(`freestage: RED — ${reds.length} reds`); process.exit(1) }
console.log('freestage: PASS — beside a cockpit the side stage’s board is made and edited in the stage alone (the cockpit’s section tabs stay), its menu and its editor change nothing on the air and cover no stop control, Esc there stops what it stops outside it, the cockpit’s own Edit takes the session; on Conditions a delete is undone exactly, and not on the air')
process.exit(0)
