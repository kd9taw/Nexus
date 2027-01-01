// The club log on a joined laptop in real Chrome, for what jsdom cannot see:
// `scripts/browser-probe --desktop clublog`.
//
// Every laptop at a club now lists the club's contacts under its club board, as the host does. The probe
// serves src/probe/clublog.tsx (a laptop joined to an Illinois QSO Party club of five positions with long
// names, sent the newest 100 of 4,321 contacts) with the app's own Vite config, on the Contest screen and in
// the club board pop-out, at the representative screens (probe/sizes.mjs SAFETY_CORE: 1366×768 at 175 % and the floor up,
// to 4K at 200 %), and asserts:
//   · the list is there, under the club board, with its head ("the newest 100 of 4321 contacts");
//   · nothing scrolls sideways: the page, the screen's scroller, the list and its rows are no wider than
//     they show;
//   · the newest contact's cells (time, call, exchange, band, mode and the position that logged it) are on
//     screen once the screen scrolls to them: inside the window, held by every box that clips them, and the
//     topmost thing where they stand;
//   · the hundredth contact is reached by scrolling, and its cells are then on screen too.
//
// THE CONTROL, run every time: the same page with the newest row made 4000 px wide (wider than any window of the
// screen matrix: 2400 px once was, and fits a 2560 window). There the probe must see the sideways overflow; if it
// does not, the check cannot fail and the probe says so instead.
//
// Then a laptop set to another class than its Winter Field Day club (`?view=otherclass`), in English and in
// German: the line that names both, the one that says how many contacts already went, and the button are on
// screen inside the club block with nothing sideways, and a real mouse press on the button sends the club's
// class and section, once, and nothing before it. ITS CONTROL: with something laid over the button the same
// press must arrive nowhere, and the probe must say the button is covered.
//
// exit: 0 every size clear · 1 a red, or a control that could not fail · 2 a page never drew the list
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { SAFETY_CORE, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const SIZES = SAFETY_CORE
const VIEWS = ['contest', 'popout']
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const PLANT = `(() => {
  const row = document.querySelector('[role=region][aria-label="Club log"] .fd-log-row')
  if (!row) return false
  row.style.minWidth = '4000px'
  return true
})()`

/** Whether the list is drawn, how far each box scrolls sideways, and which cells are on screen. */
const MEASURE = `(() => {
  const holds = (o, i) => i.left >= o.left - 0.5 && i.right <= o.right + 0.5 && i.top >= o.top - 0.5 && i.bottom <= o.bottom + 0.5
  const win = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  const onScreen = (el) => {
    if (!el) return false
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1 || !holds(win, r)) return false
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a)
      if (/(hidden|auto|scroll|clip)/.test(s.overflowX + s.overflowY) && !holds(a.getBoundingClientRect(), r)) return false
    }
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return top != null && (top === el || el.contains(top))
  }
  const wider = (el) => (el ? el.scrollWidth - el.clientWidth : 0)
  const list = document.querySelector('[role=region][aria-label="Club log"]')
  if (!list) return null
  const rows = [...list.querySelectorAll('.fd-log-row')]
  if (rows.length < 100) return null
  const cells = (row) => [...row.querySelectorAll('.fd-col')].filter((c) => (c.textContent ?? '').trim() !== '')
  const head = list.firstElementChild
  const scroller = list.querySelector('.fd-log-scroll')
  const newest = cells(rows[0])
  const newestOn = newest.length >= 6 && newest.every(onScreen)
  const last = cells(rows[rows.length - 1])
  const lastOn = last.length >= 6 && last.every(onScreen)
  const club = list.closest('[aria-label="Club sync"]')
  let sideways = { page: wider(document.scrollingElement), list: wider(list), scroller: wider(scroller), row: wider(rows[0]) }
  for (let a = list.parentElement; a; a = a.parentElement) sideways.ancestors = Math.max(sideways.ancestors ?? 0, wider(a))
  return {
    rows: rows.length,
    head: (head?.textContent ?? '').trim(),
    headOn: onScreen(head),
    underBoard: club != null && club.contains(list),
    newestOn,
    lastOn,
    sideways,
    refused: window.__refused?.() ?? [],
  }
})()`

const COVER = `(() => {
  const over = document.createElement('div')
  over.style.cssText = 'position:fixed;inset:0;z-index:99999'
  document.body.append(over)
})()`

/** The other-class line, its count and its button: what is on screen, where to press, what was sent. */
const OTHER = `(() => {
  const line = document.querySelector('[aria-label] [data-club-link=otherExchange]')
  const count = document.querySelector('[data-club-link=otherExchangeLogged]')
  const button = line?.querySelector('button')
  if (!line || !count || !button) return null
  const shown = (el) => {
    el.scrollIntoView({ block: 'nearest' })
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + Math.min(r.width / 2, 20), r.top + Math.min(r.height / 2, 8))
    return r.width > 1 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && top != null && el.contains(top)
  }
  const said = { line: shown(line), count: shown(count), button: shown(button) }
  const r = button.getBoundingClientRect()
  let sideways = 0
  for (let a = line; a; a = a.parentElement) sideways = Math.max(sideways, a.scrollWidth - a.clientWidth)
  return { said, sideways, text: line.textContent, at: [r.left + r.width / 2, r.top + r.height / 2], sent: window.__moved }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-clublog-probe-'))
const server = await createServer({
  root: UI,
  configFile: join(UI, 'vite.config.ts'),
  cacheDir,
  logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, strictPort: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function measure(size, view, control) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true })
    return r.exceptionDetails ? { error: r.exceptionDetails.exception?.description ?? r.exceptionDetails.text } : r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/clublog.html?view=${view}` })
  let last = null
  for (let i = 0; i < 100; i++) {
    await sleep(150)
    if (control) await evaluate(PLANT)
    const now = await evaluate(MEASURE)
    if (now && !now.error && last && JSON.stringify(now) === JSON.stringify(last)) break
    last = now
  }
  await browser.call('Target.closeTarget', { targetId })
  return last
}

/** The other-class view at `size`: what is wrong with it before and after one real press, as words. */
async function pressOther(size, lang, control) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/clublog.html?view=otherclass&lang=${lang}` })
  let m = null
  for (let i = 0; i < 100; i++) {
    await sleep(150)
    const now = await evaluate(OTHER)
    const still = now && JSON.stringify(now) === JSON.stringify(m)
    m = now
    if (still) break
  }
  if (!m) {
    await browser.call('Target.closeTarget', { targetId })
    return null
  }
  if (control) m = (await evaluate(COVER), await evaluate(OTHER))
  const f = Object.entries(m.said).filter(([, on]) => !on).map(([what]) => `the ${what} is not on screen or is covered`)
  if (m.sideways > 0) f.push(`sideways by ${m.sideways} px`)
  if (!m.text.includes('3O WI') || !m.text.includes('1H WI')) f.push(`the line does not name both: "${m.text}"`)
  if (m.sent.length) f.push('something was sent before the press')
  const [x, y] = m.at
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
  await sleep(300)
  const sent = JSON.stringify(await evaluate('window.__moved'))
  if (sent !== '[[["CLASS","3O"],["SECTION","WI"]]]') f.push(`the press sent ${sent}`)
  await browser.call('Target.closeTarget', { targetId })
  return f
}

/** What is wrong with a measure, as words; empty when nothing is. */
function faults(m) {
  const f = []
  for (const [box, px] of Object.entries(m.sideways)) if (px > 0) f.push(`${box} scrolls sideways by ${px} px`)
  if (!m.underBoard) f.push('the list is not in the club block')
  if (!m.headOn || !/newest 100 of 4321/.test(m.head)) f.push(`the head is not on screen as it should read: "${m.head}"`)
  if (!m.newestOn) f.push("the newest contact's cells are not all on screen")
  if (!m.lastOn) f.push("the hundredth contact's cells are not all on screen once scrolled to")
  return f
}

let code = 0
try {
  for (const view of VIEWS) {
    for (const size of SIZES) {
      const m = await measure(size, view, false)
      console.log(`clublog-probe: ${view} ${size.name}: ${JSON.stringify(m)}`)
      if (!m || m.error) {
        console.error(`clublog-probe: the list never drew in ${view} at ${size.name}`)
        code = 2
        continue
      }
      const red = faults(m)
      if (red.length) {
        console.error(`clublog-probe: RED in ${view} at ${size.name} — ${red.join('; ')}`)
        code = code || 1
      }
      const c = await measure(size, view, true)
      const caught = c && !c.error ? faults(c) : []
      console.log(`clublog-probe: CONTROL ${view} ${size.name}: caught ${JSON.stringify(caught)}`)
      if (!caught.some((s) => s.includes('sideways') || s.includes('not all on screen'))) {
        console.error(`clublog-probe: CONTROL FAILED in ${view} at ${size.name} — the planted wide row was not seen; the check cannot fail`)
        code = code || 1
      }
    }
  }
  for (const lang of ['en', 'de']) {
    for (const size of SIZES) {
      const red = await pressOther(size, lang, false)
      const caught = await pressOther(size, lang, true)
      console.log(`clublog-probe: otherclass ${lang} ${size.name}: ${JSON.stringify(red)}; CONTROL caught ${JSON.stringify(caught)}`)
      if (!red || !caught) {
        console.error(`clublog-probe: the other-class line never drew in ${lang} at ${size.name}`)
        code = 2
      } else if (red.length) {
        console.error(`clublog-probe: RED other class in ${lang} at ${size.name} — ${red.join('; ')}`)
        code = code || 1
      } else if (!caught.some((s) => s.includes('button')) || !caught.some((s) => s.includes('the press sent []'))) {
        console.error(`clublog-probe: CONTROL FAILED, other class in ${lang} at ${size.name} — a covered button passed`)
        code = code || 1
      }
    }
  }
  if (code === 0)
    console.log(
      `clublog-probe: PASS — a joined laptop's club log under its club board, its head, newest and hundredth contact on screen with nothing sideways, on the Contest screen and in the pop-out, and the line and button of a laptop on another class, at ${SIZES.map((s) => s.name).join(' and ')}; each control caught`,
    )
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
