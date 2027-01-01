// The Best times box in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop besttimes`.
//
// The box (ui/src/components/prop/BestTimesPane.tsx) grows when its answer lands: the answer, five
// windows, the week and a ten-band chart. In the dashboard rail beside a cockpit's TX strip and dock
// (src/probe/besttimes.tsx), that growth must move no transmit control and cover none. At the
// safety screens (probe/sizes.mjs SAFETY_CORE: 1366×768 at 175 %, under the floor, to 4K at 200 %) and at
// 1366×768 and 900×600 (xs) with the app's own UI at 175 % the probe reads every transmit box before the answer and
// after it, and asserts each is where it was, that the topmost thing at its centre is itself, and that
// the box did draw its answer.
//
// THE CONTROL, run every time: the same box drawn bare above the TX strip, outside any frame, where its
// growth must push Stop TX down. If the probe does not see that move, the check cannot fail and it says so.
//
// THE CHART BY PATH (`?paths=1`): the switch over the Best times chart and over the path strip (Best / Short
// path / Long path), and the mark on a long-path hour, in boxes 240 to 860 px wide, at 1366×768 and
// 2560×1440, in the nine languages, at Normal and Larger text (both themes in English): every button is whole, inside its box, in type of the
// text size and takes the press at its middle; every marked cell draws an L that fits the cell, tall enough to
// read, in an ink of 4.5:1 or more on that cell's colour, and no other cell draws one; the legend's key is the
// same size. Then a real mouse press and a real key press change the chart.
// METEOR SCATTER (`&meteor=`): the same widths, every language in Larger text and English in Normal, for an everyday day, a shower's
// and a short path: every chip is whole, in the box and takes the press at its middle; the strip has its
// 24 bars inside the box, the day's best one as tall as its row, and the letters of the side fit under
// their hours; nothing runs past the edge. Its controls: a side's letters set too large, a chip row that
// cannot wrap.
// ITS CONTROLS, run every time: a switch cut to 40 px, a mark of 5 px and a mark in one fixed white must each be caught.
//
// exit: 0 every case clear · 1 a red, or a control that could not fail · 2 the page never drew the answer
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { LAPTOP, QHD, SAFETY_CORE, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
// xs: 900×600 (the shell's own minimum window, off the matrix) at the app's 175 % is 514×343 effective — the
// row that keeps the xs layout here; 1366×768 at 175 % is 780 px, sm.
const SIZES = [...SAFETY_CORE, { ...LAPTOP, zoom: 1.75 }, { ...offMatrix(900, 600), zoom: 1.75 }]
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Every transmit box: its rounded rect, and whether the topmost thing at its centre is itself. */
const RECTS = `JSON.stringify([...document.querySelectorAll('[data-tx]')].map((e) => {
  const r = e.getBoundingClientRect()
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return [e.dataset.tx, Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), !!top && e.contains(top)]
}))`
const ANSWERED = `document.documentElement.dataset.answered === 'yes' && !!document.querySelector('.bt-now-head')`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-besttimes-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, strictPort: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function measure(size, zoom, control) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true })
    return r.exceptionDetails ? null : r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  if (zoom) await call('Page.addScriptToEvaluateOnNewDocument', { source: `document.documentElement.style.setProperty('--ui-zoom', '${zoom}')` })
  await call('Page.navigate', { url: `${origin}/probe/besttimes.html${control ? '?control=1' : ''}` })
  // The reading before the answer: once the web fonts are in (a font swap moves a button's edge by a
  // pixel or two, which is not the box) and two readings agree, and while the answer is still held back.
  let before = null
  for (let i = 0, last = null; i < 100 && !before; i++) {
    await sleep(100)
    const r = (await evaluate(`document.fonts.status === 'loaded' && !document.documentElement.dataset.answered`)) ? await evaluate(RECTS) : null
    if (r && r !== '[]' && r === last) before = r
    last = r
  }
  let answered = false
  for (let i = 0; i < 60 && !answered; i++) {
    await sleep(150)
    answered = (await evaluate(ANSWERED)) === true
  }
  await sleep(300)
  const after = await evaluate(RECTS)
  const refused = await evaluate('window.__refused()')
  await browser.call('Target.closeTarget', { targetId })
  return { before: JSON.parse(before ?? '[]'), after: JSON.parse(after ?? '[]'), answered, refused }
}

const moved = (m) => m.before.length === 0 || JSON.stringify(m.before.map((r) => r.slice(0, 5))) !== JSON.stringify(m.after.map((r) => r.slice(0, 5)))

/** What is wrong with the switches and the marks on the page, one line a fault; [] when nothing is. */
const PATHS = `(() => {
  const out = [], root = document.documentElement
  const scale = parseFloat(getComputedStyle(root).getPropertyValue('--text-scale'))
  const boxes = [...document.querySelectorAll('[data-box]')]
  if (!boxes.length || boxes.some((b) => !b.querySelector('.bt-chart') || !b.querySelector('.path-day'))) return ['a box did not draw its charts']
  const lum = (s) => { const c = s.match(/[\\d.]+/g).slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
  const mark = (e) => { const s = getComputedStyle(e, '::before'); return s.content === 'none' || s.display === 'none' ? null : { w: parseFloat(s.width), h: parseFloat(s.height), ink: s.borderLeftColor } }
  for (const box of boxes) {
    const at = box.dataset.box + 'px ', edge = box.getBoundingClientRect()
    const groups = [...box.querySelectorAll('.pd-routes')]
    if (groups.length !== 2) out.push(at + groups.length + ' switches, not 2')
    for (const b of groups.flatMap((g) => [...g.querySelectorAll('button')])) {
      b.scrollIntoView({ block: 'center' })
      const r = b.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      const words = document.createRange(); words.selectNodeContents(b); const t = words.getBoundingClientRect()
      if (t.left < r.left || t.right > r.right || t.top < r.top - 1 || t.bottom > r.bottom + 1) out.push(at + 'cut: ' + b.textContent)
      if (r.right > edge.right + 0.5) out.push(at + 'past the edge: ' + b.textContent)
      if (parseFloat(getComputedStyle(b).fontSize) < 11.9 * scale || r.height < 22) out.push(at + 'small: ' + b.textContent)
      if (!top || !b.contains(top)) out.push(at + 'covered: ' + b.textContent)
    }
    const cells = [...box.querySelectorAll('.pd-cell')], marked = cells.filter((c) => mark(c))
    if (marked.length !== 12 * 15) out.push(at + marked.length + ' marked cells, not 180')
    if (marked.some((c) => !c.classList.contains('lp'))) out.push(at + 'a mark on a short-path hour')
    const faults = new Set()
    for (const c of marked) {
      const m = mark(c), r = c.getBoundingClientRect()
      if (m.w > r.width - 1 || m.h > r.height - 2) faults.add('a mark that does not fit its cell: ' + m.w + 'x' + m.h + ' in ' + r.width + 'x' + r.height)
      if (m.w < 3.9 || m.h < 10.9 * scale) faults.add('a mark too small to read: ' + m.w + 'x' + m.h)
      const [hi, lo] = [lum(m.ink), lum(getComputedStyle(c).backgroundColor)].sort((a, b) => b - a)
      if ((hi + 0.05) / (lo + 0.05) < 4.5) faults.add('a mark that does not read on ' + getComputedStyle(c).backgroundColor)
    }
    out.push(...[...faults].map((f) => at + f))
    const keys = [...box.querySelectorAll('.pd-key')]
    if (keys.length !== 4 || keys.map((k) => !!mark(k)).join() !== 'true,false,true,false' || keys.some((k) => Math.abs(k.getBoundingClientRect().height - cells[0].getBoundingClientRect().height) > 0.5)) out.push(at + 'the legend does not draw the mark as a cell does')
  }
  return out
})()`
const LANGS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const PLANTS = [
  ['a switch cut to 40 px', '.pd-route { width: 40px; overflow: hidden }', /cut: /],
  ['a mark of 5 px', '.pd-cell.lp::before { height: 5px !important }', /too small to read/],
  ['a white mark on every colour', '.pd-cell.lp::before { border-color: rgb(255, 255, 255) !important }', /does not read on/],
]

/** What is wrong with the meteor answers on the page, one line a fault; [] when nothing is. */
const METEORS = `(() => {
  const out = []
  const boxes = [...document.querySelectorAll('[data-box]')]
  if (!boxes.length || boxes.some((b) => !b.querySelector('.bt-meteor') || !b.querySelector('.bt-bar'))) return ['a box did not draw its meteor answer']
  for (const box of boxes) {
    const at = box.dataset.box + 'px ', edge = box.getBoundingClientRect()
    const chips = [...box.querySelectorAll('.bt-modes button')]
    if (chips.length !== 7) out.push(at + chips.length + ' chips, not 7')
    for (const b of chips) {
      b.scrollIntoView({ block: 'center' })
      const r = b.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      if (r.left < edge.left - 0.5 || r.right > edge.right + 0.5) out.push(at + 'past the edge: ' + b.textContent)
      if (b.scrollWidth > b.clientWidth + 1) out.push(at + 'cut: ' + b.textContent)
      if (!top || !b.contains(top)) out.push(at + 'covered: ' + b.textContent)
    }
    const bars = [...box.querySelectorAll('.bt-bar')]
    if (bars.length !== 24) out.push(at + bars.length + ' bars, not 24')
    const row = bars[0].clientHeight, tall = Math.max(...bars.map((b) => b.firstElementChild.getBoundingClientRect().height))
    if (row < 24 || Math.abs(row - tall) > 1) out.push(at + 'the best bar is ' + tall + ' in a row of ' + row)
    if (bars.some((b) => b.getBoundingClientRect().width < 4 || b.getBoundingClientRect().right > edge.right + 0.5)) out.push(at + 'a bar too thin or past the edge')
    for (const s of box.querySelectorAll('.bt-side')) if (s.scrollWidth > s.clientWidth) out.push(at + 'a side does not fit: ' + s.textContent)
    for (const e of box.querySelectorAll('.bt-meteor > div, .bt-foot > div, .bt-answer, .bt-chart')) if (e.getBoundingClientRect().right > edge.right + 0.5 || e.scrollWidth > e.clientWidth + 1) out.push(at + 'past the edge: ' + e.textContent.slice(0, 40))
  }
  return out
})()`
const METEOR_PLANTS = [
  ["a side's letters too large", '.bt-side { font-size: 60px !important }', /does not fit/],
  ['chips that cannot wrap', '.bt-head { flex-wrap: nowrap !important } .bt-modes { flex: none }', /past the edge/],
]

/** A page of its own at one window size. */
async function openPage(size) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.bringToFront', {})
  return { call, evaluate, close: () => browser.call('Target.closeTarget', { targetId }) }
}

async function meteors(size) {
  const { call, evaluate, close } = await openPage(size)
  const red = (why) => { console.error(`besttimes-probe: RED at ${size.name} — ${why}`); code = code || 1 }
  const load = async (query) => {
    await call('Page.navigate', { url: `${origin}/probe/besttimes.html?paths=1&${query}` })
    // By the clock: on a page that hangs, every look waits out its own 10 s.
    for (const end = Date.now() + 40_000; Date.now() < end; ) {
      await sleep(150)
      if (await evaluate(`document.fonts.status === 'loaded' && document.documentElement.dataset.answered === 'yes' && document.querySelectorAll('.bt-meteor').length === 4`).catch(() => false)) return true
    }
    console.error(`besttimes-probe: the meteor answers never drew at ${size.name} (${query})`)
    code = 2
    return false
  }
  const kinds = ['plain', 'shower', 'short']
  // Larger text is the tight one: every language in it, Normal once.
  const queries = [...LANGS.flatMap((l) => kinds.map((k) => `meteor=${k}&lang=${l}&text=larger`)), ...kinds.map((k) => `meteor=${k}&lang=en&text=normal`)]
  for (const q of [...queries, 'meteor=shower&theme=light']) if (await load(q)) for (const f of await evaluate(METEORS)) red(`${q}: ${f}`)
  if (await load('meteor=shower&lang=en'))
    for (const [what, css, caught] of METEOR_PLANTS) {
      await evaluate(`document.head.insertAdjacentHTML('beforeend', ${JSON.stringify(`<style id="plant">${css}</style>`)}); 1`)
      if (!(await evaluate(METEORS)).some((f) => caught.test(f))) red(`CONTROL FAILED: ${what} was not caught`)
      await evaluate(`document.getElementById('plant').remove(); 1`)
    }
  await close()
}

async function chartByPath(size) {
  const { call, evaluate, close } = await openPage(size)
  const red = (why) => { console.error(`besttimes-probe: RED at ${size.name} — ${why}`); code = code || 1 }
  const load = async (query) => {
    await call('Page.navigate', { url: `${origin}/probe/besttimes.html?paths=1&${query}` })
    for (let i = 0; i < 80; i++) {
      await sleep(150)
      if (await evaluate(`document.fonts.status === 'loaded' && document.documentElement.dataset.answered === 'yes' && document.querySelectorAll('.bt-chart').length === 4`).catch(() => false)) return true
    }
    console.error(`besttimes-probe: the charts never drew at ${size.name} (${query})`)
    code = 2
    return false
  }
  const queries = [...LANGS.flatMap((l) => ['normal', 'larger'].map((t) => `lang=${l}&text=${t}`)), 'theme=light', 'theme=light&text=larger']
  for (const q of queries) if (await load(q)) for (const f of await evaluate(PATHS)) red(`${q}: ${f}`)
  if (!(await load('lang=en'))) return
  for (const [what, css, caught] of PLANTS) {
    await evaluate(`document.head.insertAdjacentHTML('beforeend', ${JSON.stringify(`<style id="plant">${css}</style>`)}); 1`)
    if (!(await evaluate(PATHS)).some((f) => caught.test(f))) red(`CONTROL FAILED: ${what} was not caught`)
    await evaluate(`document.getElementById('plant').remove(); 1`)
  }
  // A real press on each chart's Long path, and Shift+Tab and Space from there to Short path.
  for (const chart of ['.bt-chart', '.path-day']) {
    const buttons = `[...document.querySelectorAll('[data-box="289"] ${chart} .pd-routes button')]`
    const state = () => evaluate(`JSON.stringify([${buttons}.map((b) => b.getAttribute('aria-pressed')).join(), document.querySelector('[data-box="289"] ${chart} .pd-cell').title, document.querySelectorAll('[data-box="289"] ${chart} .pd-cell.lp').length])`)
    const [x, y] = await evaluate(`(() => { const b = ${buttons}[2]; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
    const start = JSON.parse(await state())
    for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    await sleep(200)
    const long = JSON.parse(await state())
    for (const [key, codeName, vk, modifiers, text] of [['Tab', 'Tab', 9, 8], [' ', 'Space', 32, 0, ' ']]) {
      await call('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code: codeName, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) })
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code: codeName, windowsVirtualKeyCode: vk, modifiers })
      await sleep(200)
    }
    const short = JSON.parse(await state())
    const want = ['true,false,false', 'false,false,true', 'false,true,false']
    if ([start, long, short].some((s, i) => s[0] !== want[i])) red(`${chart}: the pressed button went ${start[0]} → ${long[0]} → ${short[0]}`)
    if (chart === '.bt-chart' && (start[1] === long[1] || !/long path/.test(long[1]) || !/short path/.test(short[1]))) red(`${chart}: the hover said ${long[1]} on Long path and ${short[1]} on Short path`)
    if (start[2] === 0 || long[2] !== 0 || short[2] !== 0) red(`${chart}: marks went ${start[2]} → ${long[2]} → ${short[2]}, not some → 0 → 0`)
  }
  await close()
}

let code = 0
try {
  for (const size of [LAPTOP, QHD]) await chartByPath(size)
  if (code === 0) console.log(`besttimes-probe: PASS — the chart by path, ${LANGS.length} languages, Normal and Larger text, both themes, at ${LAPTOP.name} and ${QHD.name}`)
  if (code === 0) {
    for (const size of [LAPTOP, QHD]) await meteors(size)
    if (code === 0) console.log(`besttimes-probe: PASS — meteor scatter, ${LANGS.length} languages in Larger text, English in Normal, at ${LAPTOP.name} and ${QHD.name}`)
  }
  for (const size of SIZES) {
    const { zoom } = size
    const at = `${size.name}${zoom ? ` at ${zoom * 100}%` : ''}`
    const m = await measure(size, zoom, false)
    console.log(`besttimes-probe: rail, window ${at}: ${JSON.stringify(m)}`)
    if (!m.answered) {
      console.error(`besttimes-probe: the box never drew its answer at ${at}`)
      code = 2
    } else if (moved(m) || m.after.some((r) => !r[5])) {
      console.error(`besttimes-probe: RED at ${at} — a transmit control moved or was covered when the answer landed`)
      code = code || 1
    }
    const c = await measure(size, zoom, true)
    console.log(`besttimes-probe: CONTROL (the box bare above the TX strip), window ${at}: ${JSON.stringify(c)}`)
    if (!c.answered || !moved(c)) {
      console.error(`besttimes-probe: CONTROL FAILED at ${at} — the bare box grew and nothing moved; the check cannot fail`)
      code = code || 1
    }
  }
  if (code === 0) console.log(`besttimes-probe: PASS — no transmit control moved or was covered when the Best times answer landed, at ${SIZES.map((s) => `${s.name}${s.zoom ? ` ${s.zoom * 100}%` : ''}`).join(', ')}; the control moved Stop TX each time`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
