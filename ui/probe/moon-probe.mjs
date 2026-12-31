// The Moon panel and FT's EME board in real Chrome: `scripts/browser-probe --desktop moonpanel`.
//
// The page (src/probe/moon.tsx) draws FT's real board frame with the real EME factory board, FT's real strip and dock,
// over FT's self-fed slices it publishes for each named state, with the Moon's figures its own answer. jsdom lays
// nothing out, so at the comfort floor (1366×768) and at 1920×1080, dark and light, this asserts:
//   (a) THE PANEL HOLDS ITS HEIGHT, and what stands under it its place, to 0.5 px, in every state: FT8, JT65 and Q65,
//       with and without a DX grid, the Moon up and down, a window now, later and none, no grid of the operator's, and
//       after a Doppler method is picked;
//   (b) THE BOARD'S THREE COLUMNS STAND SIDE BY SIDE with nothing cut: Band Activity, Rx Frequency and the Moon each
//       whole in the window, every decoded message whole in its row, the panel whole in its cell, and the frame not
//       scrolling;
//   (c) NOTHING THE PANEL SAYS IS CUT in English: no figure past its edge, no line shortened, no sentence past its two
//       lines. In the other eight languages no figure is past the edge (a long sentence may be shortened there: its
//       whole text is the tooltip); each shortened one is printed;
//   (d) THE DOPPLER METHODS, by the panel's one switch (features/widgets/ft/emeDecode `DOPPLER_CHOICES_SHOWN`). Off:
//       no method, no Sked line and no state line is drawn, and the panel ends where its last line of words ends. On: each
//       method is whole and topmost, and a real click on one the station here refuses puts the reason on the state line
//       and leaves None chosen;
//   (e) STOP TX is whole in the window and topmost in every state;
//   (f) LARGE AND LARGER TEXT at both sizes, English and German: no value and no unit of a figure is past the edge. The
//       last figure's name gives way there instead (its whole text is the tooltip).
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so:
//   · the DX lines' and the sentences' heights let go must fail (a);
//   · the panel made 200 px narrower must fail (c), and Rx Frequency made 340 px wide must fail (b);
//   · room left under the last line must fail (d) with the methods off, and the methods made to let the pointer
//     through with them on;
//   · the strip pushed off the window's top must fail (e);
//   · the last figure's name kept whole must fail (f).
// MOON_SHOTS=<dir> keeps a picture of each size and theme.
//
// exit: 0 every case holds · 1 a red, or a control that could not fail · 2 a page never drew
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, FLOOR, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SHOTS = process.env.MOON_SHOTS || ''
/** The most room under the panel's last line of words: less than a line. */
const MAX_GAP = 4
const LANGS = ['de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']

/** In the page: everything the checks read, in one pass. */
const MEASURE = `(() => {
  const own = (el, x, y) => { const t = document.elementFromPoint(x, y); return !!t && (el === t || el.contains(t)) }
  const whole = (el) => {
    if (!el) return 'not drawn'
    const q = el.getBoundingClientRect()
    if (q.width <= 0 || q.height <= 0) return 'no box'
    if (q.left < -0.5 || q.top < -0.5 || q.right > innerWidth + 0.5 || q.bottom > innerHeight + 0.5) return 'off the window'
    return own(el, q.left + q.width / 2, q.top + q.height / 2) ? '' : 'covered'
  }
  const panel = document.querySelector('.moon-panel')
  if (!panel) return null
  const r1 = (v) => Math.round(v * 10) / 10
  const q = panel.getBoundingClientRect()
  const pane = panel.closest('.board-pane') ?? panel.parentElement
  const cell = panel.closest('.board-cell')
  const box = (id) => { const e = document.querySelector('.board-widget[data-widget="' + id + '"]'); if (!e) return null; const b = e.getBoundingClientRect(); return { l: r1(b.left), t: r1(b.top), r: r1(b.right), b: r1(b.bottom) } }
  const under = box('recall') ?? box('stations')
  const past = [], cut = []
  for (const f of panel.querySelectorAll('.moon-fig, .moon-fig .mono, .moon-method')) { const b = f.getBoundingClientRect(); if (b.right > q.right + 0.5) past.push(f.textContent) }
  for (const s of panel.querySelectorAll('.moon-text, .moon-note, .moon-name')) if (s.scrollWidth > s.clientWidth + 1) cut.push(s.textContent)
  for (const s of panel.querySelectorAll('.moon-two')) if (s.scrollHeight > s.clientHeight + 2) cut.push(s.textContent)
  // A message is cut when its own words reach past its cell (the chips after them may be).
  const words = (e) => { const r = document.createRange(); r.selectNodeContents(e.querySelector('.decode-msg-text') ?? [...e.childNodes].find((n) => n.nodeType === 3 && n.data.trim()) ?? e); return r.getBoundingClientRect() }
  const rows = [...document.querySelectorAll('.board-widget .decode-msg')]
  const messages = rows.filter((e) => words(e).right > e.getBoundingClientRect().right + 0.5).map((e) => e.textContent)
  const cellBox = cell.getBoundingClientRect()
  const frame = document.querySelector('.board-frame')
  return {
    h: r1(q.height), w: r1(q.width), top: r1(q.top), bottom: r1(q.bottom), cellBottom: r1(cellBox.bottom), paneCut: r1(pane.scrollHeight - pane.clientHeight), cellCut: r1(cell.scrollHeight - cell.clientHeight),
    under: under && under.t, band: box('bandActivity'), rx: box('rxfreq'), moon: box('moon'), card: box('recall'), stations: box('stations'), scroll: r1(frame.scrollHeight - frame.clientHeight),
    past, cut, rows: rows.length, messages, stop: whole(document.querySelector('.cockpit-ftstrip [data-stop-control="stop-tx"]')),
    methods: [...panel.querySelectorAll('.moon-method')].map((m) => { const b = m.getBoundingClientRect(); return { why: whole(m), x: b.left + b.width / 2, y: b.top + b.height / 2, name: m.textContent } }),
    state: panel.dataset.moonState, none: !!panel.querySelector('.moon-method input')?.checked,
    blocks: panel.querySelectorAll('.moon-block').length, status: panel.querySelectorAll('[role="status"]').length, gap: r1(q.bottom - Math.max(...[...panel.querySelectorAll('.moon-line, .moon-two')].filter((e) => e.textContent.trim()).map((e) => e.getBoundingClientRect().bottom))),
  }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-moon-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(size, theme, lang, css, text = 'normal') {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/moon.html?${new URLSearchParams({ theme, lang, text })}` })
  let drawn = false
  for (let i = 0; i < 200 && !drawn; i++) {
    await sleep(100)
    drawn = await evaluate(`!!(window.__moon && window.__moon.ready !== '' && document.querySelector('.moon-panel') && document.fonts.status === 'loaded')`).catch(() => false)
  }
  if (css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
  const click = async (x, y) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  const shot = async (file) => {
    const { data } = await call('Page.captureScreenshot', { format: 'png' })
    await writeFile(file, Buffer.from(data, 'base64'))
  }
  return { drawn, evaluate, click, shot, close: () => browser.call('Target.closeTarget', { targetId }) }
}

async function settled(p) {
  let last = null
  for (let i = 0; i < 40; i++) {
    await sleep(60)
    const m = await p.evaluate(MEASURE)
    const k = JSON.stringify(m)
    if (m && k === last) return m
    last = k
  }
  return JSON.parse(last)
}
async function setState(p, name) {
  await p.evaluate(`(window.__moon.set(${JSON.stringify(name)}), 1)`)
  for (let i = 0; i < 80 && (await p.evaluate('window.__moon.ready')) !== name; i++) await sleep(40)
  return settled(p)
}

/** One size, theme and language through every state. */
async function run(size, theme, lang, css = null) {
  const at = `${size.name} ${theme} ${lang}`
  const p = await openPage(size, theme, lang, css)
  const bad = { height: [], board: [], cut: [], click: [], stop: [] }
  const shortened = new Set()
  try {
    if (!p.drawn) return { at, error: 'the page never drew' }
    const states = await p.evaluate('window.__moon.states')
    const choices = await p.evaluate('window.__moon.choices')
    let base = null
    const read = (name, m) => {
      base ??= m
      if (Math.abs(m.h - base.h) > 0.5 || Math.abs((m.under ?? 0) - (base.under ?? 0)) > 0.5) bad.height.push(`${name}: panel ${m.h} px, under it ${m.under}, against ${base.h} and ${base.under}`)
      if (m.past.length) bad.cut.push(`${name}: past the edge: ${m.past.join(' | ')}`)
      if (lang === 'en' && m.cut.length) bad.cut.push(`${name}: shortened: ${m.cut.join(' | ')}`)
      for (const c of m.cut) shortened.add(c)
      if (!choices && (m.methods.length || m.blocks !== 1 || m.status)) bad.click.push(`${name}: ${m.methods.length} Doppler methods, ${m.blocks} blocks and ${m.status} state lines are drawn`)
      if (!choices && m.gap > MAX_GAP) bad.click.push(`${name}: ${m.gap} px are left under the last line`)
      if (!m.rows) bad.board.push(`${name}: no decoded message is drawn`)
      if (m.messages.length) bad.board.push(`${name}: ${m.messages.length} decoded messages are cut, the first ${m.messages[0]}`)
      if (m.stop) bad.stop.push(`${name}: Stop TX ${m.stop}`)
      const { band, rx, moon } = m
      if (!band || !rx || !moon) bad.board.push(`${name}: a column is missing`)
      else if (!(band.r <= rx.l + 0.5 && rx.r <= moon.l + 0.5 && moon.r <= size.w + 0.5)) bad.board.push(`${name}: the columns are not side by side in the window`)
      if (m.bottom > m.cellBottom + 0.5 || m.paneCut > 1 || m.cellCut > 1) bad.board.push(`${name}: the panel or its column is cut (panel ends ${m.bottom}, cell ${m.cellBottom}, pane over by ${m.paneCut}, cell over by ${m.cellCut})`)
      if (m.scroll > 1) bad.board.push(`${name}: the frame scrolls by ${m.scroll} px`)
    }
    for (const name of states) {
      const m = await setState(p, name)
      read(name, m)
      if (SHOTS && !css && lang === 'en' && ['jt65dx', 'ft8'].includes(name)) await p.shot(join(SHOTS, `eme-${size.w}x${size.h}-${theme}-${name}.png`))
      if (SHOTS && !css && lang === 'de' && name === 'jt65dx') await p.shot(join(SHOTS, `eme-${size.w}x${size.h}-${theme}-${name}-de.png`))
    }
    for (const i of choices ? [1, 2] : []) {
      const m = await setState(p, 'jt65dx')
      const at = m.methods[i]
      if (at.why) bad.click.push(`${at.name}: ${at.why}`)
      await p.click(at.x, at.y)
      const after = await settled(p)
      if (after.state !== 'refused' || !after.none) bad.click.push(`${at.name}: a click left the panel at "${after.state}", None ${after.none ? '' : 'not '}chosen`)
      read(`${at.name} picked`, after)
      if (SHOTS && !css && lang === 'en' && i === 2) await p.shot(join(SHOTS, `eme-${size.w}x${size.h}-${theme}-picked.png`))
    }
    return { at, bad, base, choices, shortened: [...shortened] }
  } finally {
    await p.close()
  }
}

/** (f) at one window size and text size: the figures past the edge, or null when the page never drew. */
async function bigText(size, text, lang, css = null) {
  const p = await openPage(size, 'dark', lang, css, text)
  try {
    if (!p.drawn) return null
    const m = await setState(p, 'jt65plain')
    if (SHOTS && !css) await p.shot(join(SHOTS, `eme-${size.w}x${size.h}-${text}-${lang}.png`))
    return [...new Set(m.past)]
  } finally {
    await p.close()
  }
}

const t0 = Date.now()
if (SHOTS) await mkdir(SHOTS, { recursive: true })
const reds = []
let never = 0
let cases = 0
let drawnChoices = false
try {
  for (const size of [FLOOR, FHD]) {
    for (const [theme, lang] of [['dark', 'en'], ['light', 'en'], ...LANGS.map((l) => ['dark', l])]) {
      cases++
      const r = await run(size, theme, lang)
      if (r.error) {
        never++
        console.log(`NEVER ${r.at}: ${r.error}`)
        continue
      }
      drawnChoices = r.choices
      const all = Object.values(r.bad).flat()
      console.log(`${all.length ? 'RED ' : 'ok  '} ${r.at}: panel ${r.base.w}×${r.base.h}, card ${r.base.card ? Math.round(r.base.card.b - r.base.card.t) : 'none'}, Stations ${r.base.stations ? Math.round(r.base.stations.b - r.base.stations.t) : 'none'}, under its last line ${r.base.gap}, spare under the panel ${Math.round(r.base.cellBottom - r.base.bottom)}${all.length ? '\n      ' + all.join('\n      ') : ''}`)
      if (r.shortened.length) console.log(`      shortened (whole in the tooltip): ${r.shortened.join(' | ')}`)
      if (all.length) reds.push(r.at)
    }
  }
  for (const size of [FLOOR, FHD]) {
    for (const text of ['large', 'larger']) {
      for (const lang of ['en', 'de']) {
        cases++
        const past = await bigText(size, text, lang)
        if (!past) never++
        console.log(`${!past ? 'NEVER' : past.length ? 'RED ' : 'ok  '} ${size.name} ${text} text ${lang}${past?.length ? `: past the edge: ${past.join(' | ')}` : ''}`)
        if (past?.length) reds.push(`${size.name} ${text} text ${lang}`)
      }
    }
  }
  const kept = await bigText(FLOOR, 'large', 'en', '.moon-fig { flex-shrink: 0 !important }')
  console.log(`control ${kept?.length ? 'caught' : 'NOT CAUGHT'}: the last figure's name kept whole`)
  if (!kept?.length) reds.push("control: the last figure's name kept whole")
  const controls = [
    ['the fixed heights let go', '.moon-dx, .moon-two { height: auto !important }', (b) => b.height.length > 0],
    ['the panel made 200 px narrower', '.moon-panel { width: calc(100% - 200px) !important }', (b) => b.cut.length > 0],
    ['Rx Frequency made 340 px wide', '.board-widget[data-widget="rxfreq"] { max-width: 340px !important }', (b) => b.board.some((w) => /messages are cut/.test(w))],
    drawnChoices
      ? ['the methods let the pointer through', '.moon-method, .moon-method * { pointer-events: none !important }', (b) => b.click.length > 0]
      : ['room left under the last line', '.moon-body { padding-bottom: 60px !important }', (b) => b.click.length > 0],
    ['the strip pushed off the top', '.cockpit-ftstrip { margin-top: -400px !important }', (b) => b.stop.length > 0],
  ]
  for (const [name, css, caught] of controls) {
    const r = await run(FLOOR, 'dark', 'en', css)
    const ok = !r.error && caught(r.bad)
    console.log(`control ${ok ? 'caught' : 'NOT CAUGHT'}: ${name}`)
    if (!ok) reds.push(`control: ${name}`)
  }
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
console.log(`\nmoonpanel: ${cases} cases in ${Math.round((Date.now() - t0) / 1000)} s; ${reds.length} red; ${never} never drew`)
if (never) process.exit(2)
if (reds.length) {
  console.log('moonpanel: RED — ' + reds.join(' · '))
  process.exit(1)
}
console.log('moonpanel: PASS')
