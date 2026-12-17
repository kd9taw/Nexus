// FT's Guided board in real Chrome: `scripts/browser-probe --desktop guided`.
//
// The page (src/probe/guided.tsx) draws FT's real board frame with the real Guided factory board, FT's real strip and
// its real dock with the six Tx rows behind one key, over FT's self-fed slices it publishes for each named state.
// jsdom lays nothing out, so at the comfort floor (1366×768), at 1920×1080 and at a phone-sized window (400×860, off
// the matrix: the main window's own minimum is larger, so it is reached by zoom on a scaled screen or a streamed
// window), in both themes, this asserts:
//   (a) THE CARD AND CALLING YOU HOLD THEIR HEIGHT through every state (STATES: no band, idle, calling CQ, each of the
//       five steps, answering, the watchdog, the stall, TX off, one caller, three callers, everything at once), to
//       0.5 px, and the Workable list's first row does not move: a list that moved under the pointer between two
//       clicks would call another station;
//   (b) STOP TX IS WHOLE IN THE WINDOW AND TOPMOST in every state, at the top and at the end of the frame's scroll (its
//       centre its own and 90 % of 45 points across it);
//   (c) A CALL BUTTON TAKES THE CLICK: the first Workable row's Call, brought into view in its own list, is whole and
//       topmost, and a real mouse click at its centre reaches the frame's onCall with that row's call, once.
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so:
//   · the card's height let go (`height: auto`) must make it change height between states (a);
//   · the Call button made to let the pointer through must fail (c);
//   · the strip pushed off the window's top (`margin-top: -400px`) must fail (b).
// Screenshots of each size and theme in the idle, contact and calling states go to GUIDED_SHOTS (a folder; default
// none).
//
// exit: 0 every case holds · 1 a red, or a control that could not fail · 2 a page never drew
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, FLOOR, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PHONE = offMatrix(400, 860)
const SIZES = [FLOOR, FHD, PHONE]
const STATES = ['empty', 'idle', 'cq', 'step1', 'step2', 'step3', 'step4', 'step5', 'answering', 'confirming', 'watchdog', 'stalled', 'txoff', 'calling1', 'calling3', 'everything']
const SHOTS = process.env.GUIDED_SHOTS || ''

/** In the page, once: `whole(el)`: '' when el is wholly in the window and topmost, else why not. */
const HELPERS = `(() => {
  const own = (el, t) => !!t && (el === t || el.contains(t))
  const label = (t) => t ? ((typeof t.className === 'string' && t.className ? t.className : t.tagName) + '').slice(0, 40) : 'nothing'
  window.__reach = {
    whole(el) {
      const q = el.getBoundingClientRect()
      if (q.width <= 0 || q.height <= 0) return 'not drawn'
      if (q.left < -0.5 || q.top < -0.5 || q.right > innerWidth + 0.5 || q.bottom > innerHeight + 0.5) return 'off the window'
      const mid = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
      if (!own(el, mid)) return 'centre under ' + label(mid)
      let mine = 0, n = 0, other = null
      for (let j = 1; j <= 5; j++) for (let i = 1; i <= 9; i++) {
        n++
        const x = q.left + (q.width * i) / 10, y = q.top + (q.height * j) / 6, t = document.elementFromPoint(x, y)
        if (own(el, t)) mine++
        else other = other ?? label(t) + ' @' + Math.round(x) + ',' + Math.round(y)
      }
      return mine / n >= 0.9 ? '' : Math.round((100 * mine) / n) + ' % its own, ' + other
    },
  }
  return 1
})()`

/** In the page: the card's, Calling you's and the first Workable row's boxes; Stop TX at both ends of the scroll. */
const MEASURE = `(() => {
  const frame = document.querySelector('.board-frame')
  const stop = document.querySelector('.cockpit-ftstrip [data-stop-control="stop-tx"]')
  const card = document.querySelector('.gd-contact'), callers = document.querySelector('.gd-callers')
  if (!frame || !stop || !card || !callers) return null
  const r1 = (v) => Math.round(v * 10) / 10
  const saved = frame.scrollTop, max = frame.scrollHeight - frame.clientHeight
  frame.scrollTop = 0
  const topOk = window.__reach.whole(stop)
  const cardBox = card.getBoundingClientRect(), callersBox = callers.getBoundingClientRect()
  // Where the Workable list stands (its own box, so a state with no rows is read too).
  const list = document.querySelector('.gd-workable')
  const rowsTop = list ? r1(list.getBoundingClientRect().top) : null
  frame.scrollTop = max
  const endOk = window.__reach.whole(stop)
  frame.scrollTop = saved
  return { card: r1(cardBox.height), callers: r1(callersBox.height), rowsTop, topOk, endOk, state: card.dataset.state, step: card.dataset.step ?? '', vp: document.documentElement.getAttribute('data-viewport'), max: Math.round(max) }
})()`

/** In the page: the first Call button, brought into view in its own list, and whether it is whole and topmost. */
const CALL_AT = `(() => {
  const btn = document.querySelector('.gd-workable .gd-row .gd-call-btn')
  if (!btn) return { why: 'no Call button' }
  btn.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const row = btn.closest('.gd-row')
  const q = btn.getBoundingClientRect()
  return { why: window.__reach.whole(btn), x: q.left + q.width / 2, y: q.top + q.height / 2, w: Math.round(q.width), h: Math.round(q.height), call: row.querySelector('.gd-call').textContent }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-guided-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(size, theme, css) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/guided.html?${new URLSearchParams({ theme })}` })
  let drawn = false
  for (let i = 0; i < 150 && !drawn; i++) {
    await sleep(100)
    drawn = await evaluate(`!!(window.__guided && window.__guided.ready !== '' && document.fonts.status === 'loaded')`).catch(() => false)
  }
  await evaluate(HELPERS)
  if (css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
  await sleep(200)
  const shot = async (file) => {
    const { data } = await call('Page.captureScreenshot', { format: 'png' })
    await writeFile(file, Buffer.from(data, 'base64'))
  }
  const click = async (x, y) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  return { drawn, evaluate, shot, click, close: () => browser.call('Target.closeTarget', { targetId }) }
}
async function setState(p, name) {
  await p.evaluate(`(window.__guided.set(${JSON.stringify(name)}), 1)`)
  for (let i = 0; i < 50; i++) {
    await sleep(40)
    if ((await p.evaluate(`window.__guided.ready`)) === name) break
  }
  let last = null
  for (let i = 0; i < 30; i++) {
    await sleep(i < 2 ? 120 : 60)
    const m = await p.evaluate(MEASURE).catch(() => null)
    const k = JSON.stringify(m)
    if (m && k === last) return m
    last = k
  }
  return last ? JSON.parse(last) : null
}

/** One size and theme: every state measured, then the Call click. */
async function run(size, theme, css = null, shots = false) {
  const at = `${size.name} ${theme}`
  const p = await openPage(size, theme, css)
  try {
    if (!p.drawn) return { at, error: 'the page never drew' }
    const seen = []
    for (const s of STATES) {
      const m = await setState(p, s)
      if (!m) return { at, error: `nothing measured at "${s}"` }
      seen.push([s, m])
      if (shots && SHOTS && ['idle', 'step3', 'calling1', 'empty', 'txoff'].includes(s)) {
        const tag = { idle: 'idle', step3: 'contact', calling1: 'calling', empty: 'empty', txoff: 'alarm' }[s]
        if (theme === 'dark' || ['idle', 'contact', 'calling'].includes(tag)) await p.shot(join(SHOTS, `ft-guided-built-${size.name.replace(/[^0-9×a-z-]/g, '')}-${theme}-${tag}.png`))
      }
    }
    // The heights and the list's place against the idle state's (a).
    const base = seen.find(([s]) => s === 'idle')[1]
    const heightBad = seen.filter(([, m]) => Math.abs(m.card - base.card) > 0.5 || Math.abs(m.callers - base.callers) > 0.5).map(([s, m]) => `${s}: card ${m.card} / callers ${m.callers} vs ${base.card} / ${base.callers}`)
    const listBad = seen.filter(([, m]) => m.rowsTop != null && base.rowsTop != null && Math.abs(m.rowsTop - base.rowsTop) > 0.5).map(([s, m]) => `${s}: Workable starts at ${m.rowsTop} vs ${base.rowsTop}`)
    const stopBad = seen.filter(([, m]) => m.topOk || m.endOk).map(([s, m]) => `${s}: ${m.topOk ? 'top ' + m.topOk : ''}${m.endOk ? ' end ' + m.endOk : ''}`)
    // (c) Call, at the idle state.
    await setState(p, 'idle')
    const before = await p.evaluate(`window.__guided.counts.call`)
    const c = await p.evaluate(CALL_AT)
    let callBad = c.why ? `Call on ${c.call ?? '?'}: ${c.why}` : ''
    if (!callBad) {
      await p.click(c.x, c.y)
      await sleep(150)
      const after = await p.evaluate(`({ n: window.__guided.counts.call, last: window.__guided.last.call })`)
      if (after.n !== before + 1) callBad = `a click at Call's centre reached onCall ${after.n - before} times`
      else if (after.last?.[0] !== c.call) callBad = `a click on ${c.call}'s Call called ${after.last?.[0]}`
    }
    return { at, vp: base.vp, card: base.card, callers: base.callers, call: c.w ? `${c.w}×${c.h}` : '', heightBad, listBad, stopBad, callBad }
  } finally {
    await p.close()
  }
}

const reds = []
let checks = 0
const report = (r) => {
  if (r.error) {
    console.log(`NEVER DREW  ${r.at}: ${r.error}`)
    return 'never'
  }
  checks++
  const bad = [...r.heightBad, ...r.listBad, ...r.stopBad, ...(r.callBad ? [r.callBad] : [])]
  console.log(`${bad.length ? 'RED ' : 'ok  '} ${r.at} [${r.vp}] card ${r.card} px, Calling you ${r.callers} px, Call ${r.call}${bad.length ? '\n      ' + bad.join('\n      ') : ''}`)
  if (bad.length) reds.push(r.at)
  return bad.length ? 'red' : 'ok'
}

const t0 = Date.now()
if (SHOTS) await mkdir(SHOTS, { recursive: true })
let never = 0
try {
  for (const size of SIZES) for (const theme of ['dark', 'light']) if (report(await run(size, theme, null, true)) === 'never') never++
  // THE CONTROLS: each must be caught, or its check cannot fail.
  const controls = [
    ['the card let go', '.gd-contact, .gd-callers { height: auto !important }', (r) => r.heightBad.length > 0 || r.listBad.length > 0],
    ['Call lets the pointer through', '.gd-call-btn { pointer-events: none !important }', (r) => !!r.callBad],
    ['the strip pushed off the top', '.cockpit-ftstrip { margin-top: -400px !important }', (r) => r.stopBad.length > 0],
  ]
  for (const [name, css, caught] of controls) {
    const r = await run(FLOOR, 'dark', css)
    const ok = !r.error && caught(r)
    console.log(`control ${ok ? 'caught' : 'NOT CAUGHT'}: ${name}`)
    if (!ok) reds.push(`control: ${name}`)
  }
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
console.log(`\nguided: ${checks} cases in ${Math.round((Date.now() - t0) / 1000)} s; ${reds.length} red; ${never} never drew`)
if (never) process.exit(2)
if (reds.length) {
  console.log('guided: RED — ' + reds.join(' · '))
  process.exit(1)
}
console.log('guided: PASS')
