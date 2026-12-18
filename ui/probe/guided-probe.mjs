// FT's Guided board in real Chrome: `scripts/browser-probe --desktop guided`.
//
// The page (src/probe/guided.tsx) draws FT's real board frame with the real Guided factory board, FT's real strip and
// its real dock with the six Tx rows behind one key, over FT's self-fed slices it publishes for each named state.
// jsdom lays nothing out, so at the comfort floor (1366×768), at 1920×1080 and at a phone-sized window (400×860, off
// the matrix: the main window's own minimum is larger, so it is reached by zoom on a scaled screen or a streamed
// window), in both themes, this asserts:
//   (a) CALLING YOU HOLDS ITS HEIGHT through every state (STATES: no band, idle, calling CQ, each of the five steps,
//       answering, the watchdog, the stall, TX off, one caller, three callers, everything at once, on the air), to
//       0.5 px; THE CARD HAS TWO: ONE LINE while not in a contact (under half the full card) and the full card during
//       one, each the same in every state of its kind, and the Workable list's top moves only between the two (once
//       when a contact starts and once when it ends, the operator's pick): a list that moved under the pointer
//       between two clicks within a contact would call another station;
//   (b) STOP TX IS WHOLE IN THE WINDOW AND TOPMOST in every state, at the top and at the end of the frame's scroll (its
//       centre its own and 90 % of 45 points across it);
//   (c) A CALL BUTTON TAKES THE CLICK: the first Workable row's Call, brought into view in its own list, is whole and
//       topmost, and a real mouse click at its centre reaches the frame's onCall with that row's call, once;
//   (e) A ROW THAT MOVED UNDER THE POINTER DOES NOT CALL ANOTHER STATION: the Call buttons' boxes are read, the rows
//       are moved (a contact starts and the card grows; a contact ends and it shrinks; a station leaves Workable), and
//       at once a real click lands on a point that was one station's Call and is now another's: it must call nobody,
//       and that row must say "moved, press again"; the same click half a second later must call the station now under
//       it (so the point really changed stations, and the ignored press was the guard's). And with the pointer already
//       resting on one station's Call when a station above it leaves, the row holds its place and the click calls
//       the station it rested on. Every pixel row of each Call is tried for such a point, at every size: on the phone a
//       contact starting or ending moves the rows by about one line of the card, more than the gap between two Calls,
//       so a point in the top of a Call lands on the station above (three heights per Call missed it);
//   (f) A SCROLL OF A LIST IS NOT A MOVE: Workable (idle), and Calling you where it has its own scroller (three callers),
//       is wheel-scrolled by a real mouse; a second later a real click on the first whole Call (Answer) in it must call
//       that station, once. The operator moved the list and saw it move; refusing the press would teach "press twice";
//   (g) WORKABLE HAS ROOM DURING A CONTACT: at the phone-sized window, in a contact, at least four whole Workable rows
//       show in the list's own box (the other sizes report their count);
//   (h) A SCROLL THE BROWSER MADE IS A MOVE: in a contact, Workable scrolled 20 px short of its end, the card above it
//       shrinks by a change that brings no render of the list (a class, with layout read in the same task, as a fit
//       hook reads it: a pane hidden, the window grown). The list grows, the browser clamps its scroll and fires a scroll
//       event before the guard's next frame, and the rows move under the pointer. As in (e): a click at once on a point
//       that changed station calls nobody and marks the row; the same click after the window calls the station now
//       under it, once. Required at the comfort floor and the phone; at 1920×1080 only where the list scrolls;
//   (d) THE SLIMMER BOARD (the operator's picks): in every state the strip draws no RX line (state cell), no free text,
//       no Hold Tx, S&P or ATU, and the radio line no band chip beside its band menu; the TX meters are drawn only on
//       the air; behind the dock's Tx messages key Hold Tx, S&P and the free text box are whole and topmost and a real
//       click reaches Hold Tx's and S&P's handlers; in ⋯ Radio's drawer ATU is whole and topmost and a click reaches it.
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so:
//   · the card's height let go (`height: auto`) must make it change height between states (a);
//   · the Call button made to let the pointer through must fail (c);
//   · the strip pushed off the window's top (`margin-top: -400px`) must fail (b);
//   · the idle card given the full card's height must fail (a);
//   · a state cell put back in the strip must fail (d);
//   · the guard kept from seeing a scroll of a list (the list's scroll events stopped before they reach it, so the
//     press itself is the first to see the rows moved) must fail (f);
//   · Workable's rows made taller at the phone-sized window must fail (g);
//   · (e) and (h) carry their own: the same click after the window must call the station now under the point.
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
const STATES = ['empty', 'idle', 'cq', 'step1', 'step2', 'step3', 'step4', 'step5', 'answering', 'confirming', 'watchdog', 'stalled', 'txoff', 'calling1', 'calling3', 'everything', 'onair']
/** The states drawn on the air (src/probe/guided.tsx `ON_AIR`): the only ones with the TX meters. */
const ON_AIR = new Set(['onair'])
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
  // The slimmer board (d): what the strip and the radio line draw.
  const strip = document.querySelector('.cockpit-ftstrip')
  const names = [...strip.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim())
  const slim = {
    state: !!strip.querySelector('[data-cell="state"]'),
    free: !!strip.querySelector('[data-cell="free"], input[type="text"]'),
    moved: names.filter((n) => /^(hold tx|s&p|atu( on)?)$/i.test(n)),
    bandTag: !!document.querySelector('.radio-line .freq-band-tag'),
    meters: !!document.querySelector('.txmeters-open'),
    lines: strip.querySelectorAll(':scope > .ftstrip-line').length,
    stripH: r1(strip.getBoundingClientRect().height),
  }
  return { card: r1(cardBox.height), callers: r1(callersBox.height), rowsTop, topOk, endOk, state: card.dataset.state, step: card.dataset.step ?? '', vp: document.documentElement.getAttribute('data-viewport'), max: Math.round(max), slim }
})()`

/** In the page: open a toggle (the dock's Tx messages key, or ⋯ Radio), then each named control: whole and topmost, and
 *  where it is to be clicked, its centre. */
const OPEN_AND_READ = (toggle, controls) => `(async () => {
  const key = document.querySelector(${JSON.stringify(toggle)})
  if (!key) return { why: 'no ' + ${JSON.stringify(toggle)} }
  key.click()
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const out = {}
  for (const [name, sel] of ${JSON.stringify(controls)}) {
    const el = document.querySelector(sel)
    if (!el) { out[name] = { why: 'not drawn' }; continue }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const q = el.getBoundingClientRect()
    out[name] = { why: window.__reach.whole(el), x: q.left + q.width / 2, y: q.top + q.height / 2 }
  }
  return out
})()`
const TUCKED = [['Hold Tx', '.ftdock-tucked .op-btn.hold'], ['S&P', '.ftdock-tucked .cq-role'], ['free text', '.ftdock-tucked .cq-free > input'], ['Send', '.ftdock-tucked .cq-free > button']]
const RADIO_ATU = [['ATU', '.rl-drawer .op-btn.atu']]

/** In the page: the first Call button, brought into view in its own list, and whether it is whole and topmost. */
const CALL_AT = `(() => {
  const btn = document.querySelector('.gd-workable .gd-row .gd-call-btn')
  if (!btn) return { why: 'no Call button' }
  btn.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const row = btn.closest('.gd-row')
  const q = btn.getBoundingClientRect()
  return { why: window.__reach.whole(btn), x: q.left + q.width / 2, y: q.top + q.height / 2, w: Math.round(q.width), h: Math.round(q.height), call: row.querySelector('.gd-call').textContent }
})()`

/** In the page: every enabled Workable Call that is whole and topmost, by call, with its box. */
const CALL_BOXES = `(() => {
  const out = {}
  for (const b of document.querySelectorAll('.gd-workable .gd-row .gd-call-btn:not(:disabled)')) {
    if (window.__reach.whole(b)) continue
    const q = b.getBoundingClientRect()
    out[b.closest('.gd-row').querySelector('.gd-call').textContent] = { l: q.left, t: q.top, r: q.right, b: q.bottom }
  }
  return out
})()`
/** In the page: a list's scroller (by selector), brought into view, its centre and how far it can scroll. */
const SCROLLER_AT = (sel) => `(() => {
  const s = document.querySelector(${JSON.stringify(sel)})
  if (!s) return null
  s.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const q = s.getBoundingClientRect()
  return { x: q.left + q.width / 2, y: q.top + q.height / 2, room: Math.round(s.scrollHeight - s.clientHeight) }
})()`
/** In the page: the scroller's scrollTop, and the first enabled button (by selector) in it that is whole and topmost. */
const FIRST_WHOLE = (sel, btn, callSel) => `(() => {
  const s = document.querySelector(${JSON.stringify(sel)})
  for (const b of s.querySelectorAll(${JSON.stringify(btn)})) {
    if (b.disabled || window.__reach.whole(b)) continue
    const q = b.getBoundingClientRect()
    return { top: Math.round(s.scrollTop), x: q.left + q.width / 2, y: q.top + q.height / 2, call: b.closest(${JSON.stringify(callSel)}).querySelector('.gd-call').textContent }
  }
  return { top: Math.round(s.scrollTop), why: 'no whole, enabled button' }
})()`
/** In the page: how many Workable rows show whole inside the list's own box, scrolled to its top. */
const WHOLE_ROWS = `(() => {
  const s = document.querySelector('.gd-workable .gd-rows')
  if (!s) return { n: 0, h: 0 }
  s.scrollTop = 0
  const box = s.getBoundingClientRect()
  const n = [...s.querySelectorAll('.gd-row')].filter((r) => { const q = r.getBoundingClientRect(); return q.top >= box.top - 0.5 && q.bottom <= box.bottom + 0.5 }).length
  return { n, h: Math.round(box.height) }
})()`

/** In the page, after a change: a point inside one station's Call before (window.__before) and another's now, tried at
 *  every pixel row of each Call (a move a little larger than the gap between two Calls leaves such a point only in a
 *  thin band at a Call's edge). */
const MOVED_POINT = `(async () => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const now = ${CALL_BOXES}
  for (const [b, q] of Object.entries(now)) {
    const x = (q.l + q.r) / 2
    for (let y = Math.floor(q.t) + 1.5; y < q.b - 1; y += 1) {
      const a = Object.entries(window.__before).find(([, w]) => x > w.l + 1 && x < w.r - 1 && y > w.t + 1 && y < w.b - 1)
      if (!a || a[0] === b) continue
      // The point is on b's Call now, by hit-testing, not only by its box.
      const hit = document.elementFromPoint(x, y)?.closest('.gd-call-btn')
      if (hit && hit.closest('.gd-row').querySelector('.gd-call').textContent === b) return { x, y, was: a[0], now: b }
    }
  }
  // None: how far a station's Call moved, if any did.
  const k = Object.keys(now).find((c) => window.__before[c])
  return { none: true, dy: k ? Math.round(now[k].t - window.__before[k].t) : 0 }
})()`

/** (h): in a contact, Workable scrolled 20 px short of its end (less than the card's shrink, so the browser clamps it) (or '' and why not). The card's shrink rule rides along. */
const SCROLL_NEAR_END = `(() => {
  const s = document.querySelector('.gd-workable .gd-rows')
  const card = document.querySelector('.gd-contact')
  if (!s || !card) return 'no list or card'
  const max = s.scrollHeight - s.clientHeight
  if (max < 40) return 'the list does not scroll here (room ' + Math.round(max) + ' px): nothing to test'
  if (!document.getElementById('probe-shrink')) {
    const st = document.createElement('style')
    st.id = 'probe-shrink'
    st.textContent = '.gd-contact.probe-shrink { height: 1.9em !important; min-height: 0 !important }'
    document.head.appendChild(st)
  }
  s.scrollTop = max - 20
  window.__scrolled = s.scrollTop
  return ''
})()`
/** (h): the card shrinks by a class, and layout is read in the same task (as a fit hook reads it). */
const SHRINK_CARD = `(document.querySelector('.gd-contact').classList.add('probe-shrink'), void document.body.offsetHeight, 1)`
/** (h): the card back; whether the list's scroll was clamped by the shrink. */
const UNSHRINK_CARD = `(() => {
  const s = document.querySelector('.gd-workable .gd-rows')
  const top = s ? s.scrollTop : null
  document.querySelector('.gd-contact')?.classList.remove('probe-shrink')
  return { was: Math.round(window.__scrolled ?? -1), top: top == null ? null : Math.round(top), clamped: top != null && top < (window.__scrolled ?? 0) - 0.5 }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-guided-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(size, theme, css, js) {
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
  if (js) await evaluate(js)
  await sleep(200)
  const shot = async (file) => {
    const { data } = await call('Page.captureScreenshot', { format: 'png' })
    await writeFile(file, Buffer.from(data, 'base64'))
  }
  const click = async (x, y) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  const mouse = (x, y) => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  const wheel = async (x, y, dy) => {
    await mouse(x, y)
    await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy })
  }
  return { drawn, evaluate, shot, click, mouse, wheel, close: () => browser.call('Target.closeTarget', { targetId }) }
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
async function run(size, theme, css = null, shots = false, js = null) {
  const at = `${size.name} ${theme}`
  const p = await openPage(size, theme, css, js)
  try {
    if (!p.drawn) return { at, error: 'the page never drew' }
    const seen = []
    for (const s of STATES) {
      const m = await setState(p, s)
      if (!m) return { at, error: `nothing measured at "${s}"` }
      seen.push([s, m])
      if (shots && SHOTS && ['idle', 'step3', 'calling1', 'empty', 'txoff'].includes(s)) {
        const tag = { idle: 'idle', step3: 'contact', calling1: 'calling', empty: 'empty', txoff: 'alarm' }[s]
        if (theme === 'dark' || ['idle', 'contact', 'calling'].includes(tag)) await p.shot(join(SHOTS, `ft-guided-slim-${size.name.replace(/[^0-9×a-z-]/g, '')}-${theme}-${tag}.png`))
      }
    }
    // The heights and the list's place (a): Calling you against the idle state's; the card and the list against the
    // first state of their kind (not in a contact: idle; in one: step 3), and the idle card one line.
    const base = seen.find(([s]) => s === 'idle')[1]
    const inContact = seen.find(([s]) => s === 'step3')[1]
    const kindOf = (m) => (m.state === 'contact' ? inContact : base)
    const heightBad = seen
      .filter(([, m]) => Math.abs(m.card - kindOf(m).card) > 0.5 || Math.abs(m.callers - base.callers) > 0.5)
      .map(([s, m]) => `${s}: card ${m.card} / callers ${m.callers} vs ${kindOf(m).card} / ${base.callers}`)
    // One line idle: under half the full card; on a phone the card in a contact is two lines itself (so Workable keeps
    // its rows), and the idle card must still be the shorter by a line.
    if (!(size === PHONE ? base.card < inContact.card - 14 : base.card < inContact.card / 2)) heightBad.push(`the idle card is not one line: ${base.card} px against the contact card's ${inContact.card}`)
    const listBad = seen.filter(([, m]) => m.rowsTop != null && kindOf(m).rowsTop != null && Math.abs(m.rowsTop - kindOf(m).rowsTop) > 0.5).map(([s, m]) => `${s}: Workable starts at ${m.rowsTop} vs ${kindOf(m).rowsTop}`)
    // (d) the slimmer board, in every state.
    const slimBad = seen.flatMap(([s, m]) => [
      ...(m.slim.state ? [`${s}: the strip draws its RX line`] : []),
      ...(m.slim.free ? [`${s}: the strip draws the free text`] : []),
      ...(m.slim.moved.length ? [`${s}: the strip draws ${m.slim.moved.join(', ')}`] : []),
      ...(m.slim.bandTag ? [`${s}: two band pickers`] : []),
      ...(m.slim.meters !== ON_AIR.has(s) ? [`${s}: the TX meters ${m.slim.meters ? 'drawn off the air' : 'not drawn on the air'}`] : []),
    ])
    const stopBad = seen.filter(([, m]) => m.topOk || m.endOk).map(([s, m]) => `${s}: ${m.topOk ? 'top ' + m.topOk : ''}${m.endOk ? ' end ' + m.endOk : ''}`)
    // (c) Call, at the idle state.
    await setState(p, 'idle')
    // A press within ~400 ms of a row moving is not taken (e): the click comes after the last state's move settles.
    await sleep(600)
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
    // (e) Rows that moved under the pointer.
    const shiftBad = []
    const settle = async (state) => {
      await setState(p, state)
      await sleep(700)
    }
    const counted = async () => p.evaluate(`({ n: window.__guided.counts.call, last: window.__guided.last.call?.[0] ?? null })`)
    const movedCase = async (what, start, change, prep = null) => {
      await p.mouse(2, 2)
      await settle(start)
      if (prep) {
        const why = await p.evaluate(prep)
        if (why) return why
        await sleep(700)
      }
      await p.evaluate(`(window.__before = ${CALL_BOXES}, 1)`)
      const n0 = (await counted()).n
      await p.evaluate(change)
      const pt = await p.evaluate(MOVED_POINT)
      if (pt.none) return shiftBad.push(`${what}: no point went from one station's Call to another's (nothing to test; moved ${pt.dy} px)`)
      await p.click(pt.x, pt.y)
      await sleep(60)
      const a = await counted()
      const mark = await p.evaluate(`[...document.querySelectorAll('.gd-workable .gd-row[data-moved]')].map((r) => r.querySelector('.gd-call').textContent)`)
      if (a.n !== n0) shiftBad.push(`${what}: a click aimed at ${pt.was}'s Call just after the move called ${a.last}`)
      else if (!mark.includes(pt.now)) shiftBad.push(`${what}: the ignored press did not mark ${pt.now}'s row (marked: ${mark.join(', ') || 'none'})`)
      if (shots && SHOTS && theme === 'dark' && what === 'a station leaves') await p.shot(join(SHOTS, `ft-guided-slim-${size.name.replace(/[^0-9×a-z-]/g, '')}-${theme}-moved-press-again.png`))
      await sleep(600)
      await p.click(pt.x, pt.y)
      await sleep(100)
      const b = await counted()
      if (b.n !== a.n + 1 || b.last !== pt.now) shiftBad.push(`${what}: the same click after the window reached ${b.last} ${b.n - a.n} time(s), not ${pt.now} once`)
    }
    await movedCase('a contact starts', 'idle', `(window.__guided.set('step1'), 1)`)
    await movedCase('a contact ends', 'step3', `(window.__guided.set('idle'), 1)`)
    await movedCase('a station leaves', 'idle', `(window.__guided.drop([document.querySelector('.gd-workable .gd-row .gd-call').textContent]), 1)`)
    // (h) The list grows while scrolled near its end: the browser's own scroll moves the rows.
    {
      const why = await movedCase('the list grew while scrolled (a scroll the browser made)', 'step3', SHRINK_CARD, SCROLL_NEAR_END)
      if (typeof why === 'string' && size !== FHD) shiftBad.push(`the list grew while scrolled: ${why}`)
      const clamp = await p.evaluate(UNSHRINK_CARD)
      if (typeof why !== 'string' && !clamp.clamped) shiftBad.push(`the list grew while scrolled: the browser did not clamp its scroll (${clamp.was} → ${clamp.top}): nothing to test`)
    }
    // The pointer resting on a Call when a station above it leaves: the rows hold, the click calls that station.
    {
      await settle('idle')
      const boxes = await p.evaluate(CALL_BOXES)
      const names = Object.keys(boxes)
      if (names.length < 2) shiftBad.push(`held: fewer than two whole Call buttons (${names.length})`)
      else {
        const aim = names[1]
        const q = boxes[aim]
        const x = (q.l + q.r) / 2, y = (q.t + q.b) / 2
        await p.mouse(x, y)
        await sleep(100)
        const n0 = (await counted()).n
        await p.evaluate(`(window.__guided.drop([document.querySelector('.gd-workable .gd-row .gd-call').textContent]), 1)`)
        await sleep(80)
        await p.click(x, y)
        await sleep(100)
        const a = await counted()
        if (a.n !== n0 + 1 || a.last !== aim) shiftBad.push(`held: the pointer rested on ${aim}'s Call as a station above left; the click reached ${a.last} ${a.n - n0} time(s)`)
      }
      await p.mouse(2, 2)
    }
    // (f) A scroll of the list is not a move.
    const scrollCase = async (what, state, sel, btn, rowSel, must) => {
      await p.mouse(2, 2)
      await settle(state)
      const at = await p.evaluate(SCROLLER_AT(sel))
      if (!at || at.room < 8) {
        if (must) shiftBad.push(`${what}: the list does not scroll here (room ${at?.room ?? 'none'}): nothing to test`)
        return
      }
      await p.wheel(at.x, at.y, 100)
      await sleep(1000)
      const b = await p.evaluate(FIRST_WHOLE(sel, btn, rowSel))
      if (!b.top) return shiftBad.push(`${what}: a wheel over the list did not scroll it`)
      if (b.why) return shiftBad.push(`${what}: ${b.why}`)
      const n0 = (await counted()).n
      await p.click(b.x, b.y)
      await sleep(100)
      const a = await counted()
      if (a.n !== n0 + 1 || a.last !== b.call) shiftBad.push(`${what}: a click on ${b.call}'s button a second after scrolling the list reached ${a.last} ${a.n - n0} time(s), not ${b.call} once`)
      await p.mouse(2, 2)
    }
    await scrollCase('Workable scrolled', 'idle', '.gd-workable .gd-rows', '.gd-call-btn', '.gd-row', size !== FHD)
    await scrollCase('Calling you scrolled', 'calling3', '.gd-callers .gd-caller-rows', '.gd-answer', '.gd-caller', size === PHONE)
    // (g) Workable's room during a contact.
    await settle('step3')
    const room = await p.evaluate(WHOLE_ROWS)
    const roomBad = size === PHONE && room.n < 4 ? [`in a contact Workable shows ${room.n} whole row(s) in ${room.h} px; at least 4 must show`] : []
    // (d) Behind the dock's key, and in ⋯ Radio: each whole and topmost, and a real click reaches its handler.
    const reach = async (toggle, controls, clicks) => {
      const bad = []
      const got = await p.evaluate(OPEN_AND_READ(toggle, controls))
      if (got.why) return [got.why]
      for (const [name] of controls) if (got[name].why) bad.push(`${name}: ${got[name].why}`)
      for (const [name, counter] of clicks) {
        if (got[name].why) continue
        const n0 = await p.evaluate(`window.__guided.counts.${counter}`)
        await p.click(got[name].x, got[name].y)
        await sleep(120)
        const n1 = await p.evaluate(`window.__guided.counts.${counter}`)
        if (n1 !== n0 + 1) bad.push(`a click at ${name}'s centre reached its handler ${n1 - n0} times`)
      }
      await p.evaluate(`(document.querySelector(${JSON.stringify(toggle)}).click(), 1)`)
      await sleep(120)
      return bad
    }
    if (shots && SHOTS && theme === 'dark') {
      const tag = size.name.replace(/[^0-9×a-z-]/g, '')
      for (const [state, what] of [['idle', 'idle'], ['step3', 'contact']]) {
        await setState(p, state)
        await p.evaluate(`(document.querySelector('.ftdock-txbtn').click(), 1)`)
        await sleep(250)
        await p.shot(join(SHOTS, `ft-guided-slim-${tag}-${theme}-${what}-txmessages.png`))
        await p.evaluate(`(document.querySelector('.ftdock-txbtn').click(), 1)`)
      }
      await setState(p, 'onair')
      await p.shot(join(SHOTS, `ft-guided-slim-${tag}-${theme}-onair.png`))
      await setState(p, 'idle')
      await p.evaluate(`(document.querySelector('.rl-radio-btn').click(), 1)`)
      await sleep(250)
      await p.shot(join(SHOTS, `ft-guided-slim-${tag}-${theme}-idle-radio.png`))
      await p.evaluate(`(document.querySelector('.rl-radio-btn').click(), 1)`)
      await sleep(150)
    }
    await setState(p, 'idle')
    const tuckBad = (await reach('.ftdock-txbtn', TUCKED, [['Hold Tx', 'hold'], ['S&P', 'sandp']])).map((w) => `Tx messages: ${w}`)
    const atuBad = (await reach('.rl-radio-btn', RADIO_ATU, [['ATU', 'atu']])).map((w) => `⋯ Radio: ${w}`)
    slimBad.push(...tuckBad, ...atuBad)
    return { at, vp: base.vp, card: base.card, contactCard: inContact.card, callers: base.callers, call: c.w ? `${c.w}×${c.h}` : '', strip: `${base.slim.lines} line(s), ${base.slim.stripH} px`, heightBad, listBad, stopBad, callBad, slimBad, shiftBad, roomBad, room: `${room.n} rows in ${room.h} px` }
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
  const bad = [...r.heightBad, ...r.listBad, ...r.stopBad, ...(r.callBad ? [r.callBad] : []), ...r.slimBad, ...r.shiftBad, ...r.roomBad]
  console.log(`${bad.length ? 'RED ' : 'ok  '} ${r.at} [${r.vp}] card ${r.card} px idle / ${r.contactCard} px in a contact, Calling you ${r.callers} px, Call ${r.call}, strip ${r.strip}, Workable in a contact ${r.room}${bad.length ? '\n      ' + bad.join('\n      ') : ''}`)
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
    ['the idle card given the full height', '.gd-contact-idle { height: 8.6em !important }', (r) => r.heightBad.length > 0],
    [
      'a state cell put back in the strip',
      null,
      (r) => r.slimBad.some((w) => /RX line/.test(w)),
      `(() => { const d = document.createElement('div'); d.setAttribute('data-cell', 'state'); document.querySelector('.cockpit-ftstrip').appendChild(d); return 1 })()`,
    ],
    [
      'the guard kept from seeing a scroll of a list',
      null,
      (r) => r.shiftBad.some((w) => /^Workable scrolled: a click/.test(w)),
      `(window.addEventListener('scroll', (e) => { if (e.target instanceof Element && e.target.matches('.gd-rows, .gd-caller-rows')) e.stopImmediatePropagation() }, true), 1)`,
    ],
    ['Workable rows made taller on the phone', '.gd-workable .gd-row { min-height: 90px !important }', (r) => r.roomBad.length > 0, null, PHONE],
  ]
  for (const [name, css, caught, js, size] of controls) {
    const r = await run(size ?? FLOOR, 'dark', css, false, js ?? null)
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
