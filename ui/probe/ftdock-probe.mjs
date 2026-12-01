// FT's strip and dock in its board frame, in real Chrome: `scripts/browser-probe --desktop ftdock`.
//
// FT's frame (features/boards/BoardFrame) stacks its head, its transmit strip (components/OperateQsoStrip, Stop TX in
// its first line), the canvas and its dock (components/FtDock: Generate, Clear, Tx1–Tx6, the meters below lg, the log
// box). Where the frame scrolls, the strip's first line parks at the foot above the dock (features/boards/useDockPark);
// where the frame is small or short the dock FOLDS into the flow (`data-fold`) and nothing of it is parked. jsdom lays
// nothing out, so this probe draws the board safety page (src/probe/boardsafety.tsx, `frame=ft`: the real strip, the
// real dock over the cockpit's own Tx machine, the real TX meters cell, real widgets on the generated boards) and, on
// the empty and the fullest FT board, at the floor windows (780×438, 910×512, 700×800, 900×600, each at the app's 100,
// 150 and 175 %), at 1920×1080, 2560×1440, 3440×1440 and 4K at 200 % (each at 100 and 175 %), and with a head taller
// than the window at 1920×1080 and the floor (so the frame scrolls and the line parks over an unfolded dock), asserts:
//   (a) STOP TX HOLDS STILL through the strip's and the dock's states (STATES below: TX on, a tuner, a contact and its
//       report, the next row armed, contacts waiting to log, a contest's CQ in Tx6, a long Tx5 and Tx6, a long lookup
//       line, an alarm, everything at once): its box, to 0.5 px, at the top of the frame's scroll and at its end;
//   (b) STOP TX IS WHOLE IN THE WINDOW AND TOPMOST in every state, at both ends of the scroll (its centre its own and
//       90 % of 45 points across it; its mirror in the stop layer counts as itself);
//   (c) DEEP SCROLL: scrolled through the frame's whole range 6 px at a time, idle and with everything up, Stop TX stays
//       whole and topmost at EVERY position, and every point sampled across its line (every 7 px of the line's width,
//       at its top, middle and foot) lands on the strip: never on a Tx row, nor on anything else of the dock;
//   (d) REACH: in the same sweep, every control of the strip and the dock (button, input, role=button: the TX meters'
//       "Show the transmit meters larger" among them) is at some position wholly in the window and topmost.
// THE SIMPLE LAYOUT (src/features/layout.ts) at 1280×720 and 1366×768, the Tx ▴ sheet closed and open: the same four,
// and the dock in its Simple form, the sheet as it was left, and no scroll.
// FTDOCK_OUT=<file> writes every row's measurements.
//
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so:
//   · a content-width cell before Stop TX (TX On/Off drawn at its shown face's width) must move Stop TX (a);
//   · ATU drawn only where the radio reports a tuner must move Stop TX (a);
//   · the fold taken away at 780×438 (the dock parked whole at the foot) must leave a control unreachable, Stop TX
//     covered, or a dock control hit through the parked line (c, d);
//   · the strip left where the frame draws it, before the canvas, while the dock is folded at 780×438 (the frame puts it
//     last then, cockpit-panes.css `.cockpit-ftstrip[data-fold='on']`) must take Stop TX out of the window somewhere
//     in the scroll (b, c).
//
// TX 6 ROOM (`tx6Room`): from the comfort floor up (sizes.mjs COMFORT, and 3440×1440), at the app's 100 %, the Tx 6
// box shows its whole message (22 characters, its limit) beside the CQ chip, and Tx 1–Tx 4's standard messages to a
// plain call are not cut. CONTROL: the dock's columns before the chip had room (three equal ones and a 480 px log box)
// must cut Tx 6 at the floor.
//
// exit: 0 every case holds · 1 a red, or a control that could not fail · 2 a page never drew
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { COMFORT, FHD, FLOOR, QHD, UHD_200, UWQHD, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const win = (w, h) => ({ w, h, scale: 1, name: `${w}×${h}` })
const FLOOR_WINDOWS = [win(780, 438), win(910, 512), win(700, 800), win(900, 600)]
/** THE SIMPLE LAYOUT'S CASES (src/features/layout.ts): the two sizes it is designed for, with FT's strip and dock in
 *  their Simple forms, the Tx ▴ sheet closed and open. The dock must come out in its `simple` form there, or the
 *  case read Full's dock and is a red. */
const SIMPLE_CASES = [win(1280, 720), win(1366, 768)].flatMap((s) => [[s, 1, false, 'simple'], [s, 1, false, 'simple+tx']])
/** [window, app zoom, tall head, layout ('simple', or 'simple+tx' with the Tx ▴ sheet open; absent: Full)]. */
const ALL_CASES = [
  ...FLOOR_WINDOWS.flatMap((s) => [1, 1.5, 1.75].map((z) => [s, z, false])),
  ...[FHD, QHD, UWQHD, UHD_200].flatMap((s) => [1, 1.75].map((z) => [s, z, false])),
  [FHD, 1, true], [win(780, 438), 1, true],
  ...SIMPLE_CASES,
]
/** FTDOCK_CASES=0,3,…: those cases only (a smoke run); FTDOCK_CONTROLS=0 skips the controls. */
const CASES = process.env.FTDOCK_CASES ? process.env.FTDOCK_CASES.split(',').map((i) => ALL_CASES[Number(i)]) : ALL_CASES
const BOARDS = process.env.FTDOCK_BOARDS ? process.env.FTDOCK_BOARDS.split(',') : ['empty', 'full']
const LONG = 'Japan · 10,212 km · 317° · 4× before on 20 m · new on FT4 · LoTW and eQSL user since 2009 · QSL via JA1XYZ direct'
const CONTACT = { state: 'AwaitReport', dxcall: 'VP2V/JA1XYZ', dxgrid: 'PM95', rxReport: -12, running: true, cqRunning: true, txNow: null, txCount: 12, stalled: true }
/** The states Stop TX must hold still through: [name, the dock/strip state, radio fields, Tx5, Tx6]. */
const STATES = [
  ['idle', {}, {}],
  ['TX on, a tuner', {}, { txEnabled: true, atu: false }],
  ['a contact with its report', { qso: CONTACT }, { txEnabled: true }],
  ['the next row armed, 99 waiting', { qso: { ...CONTACT, txNow: 'VP2V/JA1XYZ KD9TAW R-12' }, logWaiting: 99 }, { txEnabled: true, transmitting: true }],
  ['a contest CQ in Tx6', { contestCq: 'CQ FD KD9TAW EN52' }, {}],
  ['a long Tx5 and Tx6', {}, {}, 'TNX 73 GL OM', 'CQ DX KD9TAW EN52 XX'],
  ['a long lookup line', { lookup: LONG }, {}],
  ['an alarm', { alarm: true }, {}],
  ['everything at once', { qso: { ...CONTACT, txNow: 'VP2V/JA1XYZ KD9TAW R-12' }, logWaiting: 99, lookup: LONG, alarm: true },
    { txEnabled: true, transmitting: true, atu: true }, 'TNX 73 GL OM', 'CQ DX KD9TAW EN52 XX'],
]
// Both of the faces' holds let go: the hidden face drawn as nothing, and the latch's own em floor (styles.css
// `.cq-txctl .op-btn.monitor`), so TX On/Off is as wide as the face it shows.
const CONTENT_PLANT = '.cockpit-ftstrip .ftstrip-arm .ftstrip-face:not([data-shown]) { display: none !important } .cockpit-ftstrip .ftstrip-arm .op-btn { min-width: 0 !important }'
const ATU_PLANT = '.cockpit-ftstrip .ftstrip-arm .op-btn.atu:disabled { display: none !important }'
const NOFOLD_PLANT = ".ft-dock.cockpit-txdock[data-fold='on'] { display: flex !important }"
// The strip left where the frame draws it (before the canvas) while the dock is folded: scrolled down to the folded dock,
// its place passes the top of the window and Stop TX goes with it.
const INPLACE_PLANT = ".cockpit-ftstrip[data-fold='on'] { order: 0 !important }"

/** In the page: Stop TX's box at the top and at the end of the frame's scroll, and whether it is whole and topmost. */
const MEASURE = `(() => {
  const frame = document.querySelector('.board-frame')
  const stop = document.querySelector('.cockpit-ftstrip [data-stop-control="stop-tx"]')
  if (!frame || !stop || !document.querySelector('.ft-dock')) return null
  const r1 = (v) => Math.round(v * 10) / 10
  const box = (e) => { const r = e.getBoundingClientRect(); return [r1(r.left), r1(r.top), r1(r.width), r1(r.height)] }
  const saved = frame.scrollTop, max = frame.scrollHeight - frame.clientHeight
  frame.scrollTop = 0; const top = box(stop), topOk = window.__ftReach.whole(stop)
  frame.scrollTop = max; const end = box(stop), endOk = window.__ftReach.whole(stop)
  frame.scrollTop = saved
  return { top, end, topOk, endOk, fold: frame.getAttribute('data-fold') === 'on', form: document.querySelector('.ft-dock').dataset.dockForm,
    max: Math.round(max), vp: document.documentElement.getAttribute('data-viewport'),
    heights: [['head', frame.querySelector(':scope > .board-head')], ['strip', document.querySelector('.cockpit-ftstrip')], ['canvas', frame.querySelector(':scope > .board-canvas')],
      ...[...document.querySelector('.ft-dock').children].map((e) => [e.className.split(' ')[0], e])].map(([n, e]) => n + ' ' + (e ? r1(e.getBoundingClientRect().height) : '-')).join(', ') }
})()`

/** In the page, once: `whole(el)` — '' when el is wholly in the window and topmost (its centre its own and 90 % of a 9×5
 *  grid of its points; a mirror in the stop layer counts as itself), else why not. */
const HELPERS = `(() => {
  const own = (el, t) => !!t && (el === t || el.contains(t) || (el.matches('[data-stop-control]') && !!t.closest('.stop-layer [data-stop-mirror]')))
  const label = (t) => t ? ((typeof t.className === 'string' && t.className ? t.className : t.tagName) + '').slice(0, 40) : 'nothing'
  window.__ftReach = {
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

/** In the page: the deep-scroll sweep (c, d). */
const SWEEP = `(async () => {
  const frame = document.querySelector('.board-frame')
  const strip = document.querySelector('.cockpit-ftstrip'), dock = document.querySelector('.ft-dock')
  const stop = strip.querySelector('[data-stop-control="stop-tx"]')
  const line = strip.querySelector(':scope > .ftstrip-line')
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const name = (e) => (e.getAttribute('aria-label') || e.title || e.textContent || e.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40)
  const sel = 'button, input, select, [role="button"]'
  const ctls = [...strip.querySelectorAll(sel), ...dock.querySelectorAll(sel)].filter((e) => vis(e) && !e.closest('[aria-hidden="true"]'))
  const seen = new Set(), why_ = new Map(), stopBad = [], through = []
  const frameTick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
  const max = frame.scrollHeight - frame.clientHeight
  let positions = 0, samples = 0
  for (let y = 0; y <= max + 5; y += 6) {
    frame.scrollTop = Math.min(y, max)
    await frameTick()
    positions++
    const why = window.__ftReach.whole(stop)
    if (why) stopBad.push(frame.scrollTop + ': ' + why)
    for (const e of ctls) {
      if (seen.has(e)) continue
      const w = window.__ftReach.whole(e)
      if (!w) seen.add(e)
      else if (w !== 'off the window' || !why_.has(e)) why_.set(e, w + ' at ' + Math.round(frame.scrollTop))
    }
    const lr = line.getBoundingClientRect(), sr = strip.getBoundingClientRect()
    for (let x = Math.max(lr.left, sr.left) + 2; x < Math.min(lr.right, sr.right) - 2; x += 7) for (const py of [lr.top + 1, (lr.top + lr.bottom) / 2, lr.bottom - 1]) {
      if (py < 0 || py >= innerHeight || x < 0 || x >= innerWidth) continue
      samples++
      const hit = document.elementFromPoint(x, py)
      if (hit && strip.contains(hit)) continue
      if (hit && hit.closest('.stop-layer [data-stop-mirror]')) continue
      const row = hit && hit.closest('.ftdock-row')
      through.push((row ? 'Tx row ' + name(row.querySelector('.ftdock-fire')) : (hit && dock.contains(hit) ? 'the dock ' : '') + ((hit && typeof hit.className === 'string' && hit.className) || hit?.tagName || 'nothing').slice(0, 30)) + ' @' + Math.round(x) + ',' + Math.round(py) + ' scroll ' + frame.scrollTop)
    }
  }
  frame.scrollTop = 0
  await frameTick()
  return { max: Math.round(max), positions, samples, controls: ctls.length, unreached: ctls.filter((e) => !seen.has(e)).map((e) => name(e) + ' (' + why_.get(e) + ')'), stopBad: stopBad.slice(0, 4), stopBadN: stopBad.length,
    through: through.slice(0, 4), throughN: through.length, txRowThrough: through.filter((t) => t.startsWith('Tx row')).length }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-ftdock-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(size, zoom, tall, board, css, layout) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  const q = new URLSearchParams({ frame: 'ft', board, ...(zoom !== 1 ? { zoom: String(zoom) } : {}), ...(tall ? { tall: '1' } : {}), ...(layout ? { layout: 'simple' } : {}) })
  await call('Page.navigate', { url: `${origin}/probe/boardsafety.html?${q}` })
  let drawn = false
  for (let i = 0; i < 150 && !drawn; i++) {
    await sleep(100)
    drawn = await evaluate(`!!(window.__boards && window.__boards.ready !== '' && document.fonts.status === 'loaded')`).catch(() => false)
  }
  await evaluate(HELPERS)
  if (css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
  await sleep(300)
  // The Tx ▴ sheet, opened by its own button (it stays open through the states: only a press closes it).
  if (layout === 'simple+tx') { await evaluate(`document.querySelector('.ft-dock [data-sheet-button="tx"]')?.click(); 1`); await sleep(300) }
  return { drawn, evaluate, close: () => browser.call('Target.closeTarget', { targetId }) }
}
/** Measure until two readings agree. */
async function settle(p) {
  let last = null
  for (let i = 0; i < 60; i++) {
    await sleep(i < 2 ? 200 : 100)
    const m = await p.evaluate(MEASURE).catch(() => null)
    if (!m) continue
    const k = JSON.stringify(m)
    if (k === last) return m
    last = k
  }
  return last ? JSON.parse(last) : null
}
const IDLE_RADIO = { txEnabled: false, transmitting: false, atu: null }
async function setState(p, [, dock, radio, tx5, tx6]) {
  await p.evaluate(`(() => { const b = window.__boards; b.dock(${JSON.stringify(dock)}); b.radio(${JSON.stringify({ ...IDLE_RADIO, ...radio })}); return 1 })()`)
  await sleep(60)
  // Tx5 and Tx6 as the operator edits them; Generate puts both back to the generated text.
  await p.evaluate(`(() => { const t = window.__boards.ftTx; ${tx5 || tx6 ? `${tx5 ? `t.handleTx5(${JSON.stringify(tx5)});` : ''} ${tx6 ? `window.__boards.ftTx.handleTx6(${JSON.stringify(tx6)});` : ''}` : 't.handleGenerate();'} return 1 })()`)
}

/** One case: Stop TX through every state, then the sweep with everything up and idle. */
async function run([size, zoom, tall, layout], board, css = null, states = STATES) {
  const at = `${board} / ${size.name}${zoom !== 1 ? ` @app ${Math.round(zoom * 100)} %` : ''}${tall ? ' / tall head' : ''}${layout ? ` / ${layout === 'simple+tx' ? 'Simple, Tx ▴ open' : 'Simple'}` : ''}`
  const p = await openPage(size, zoom, tall, board, css, layout)
  try {
    if (!p.drawn) return { at, error: 'the page never drew' }
    const seen = []
    for (const st of states) {
      await setState(p, st)
      const m = await settle(p)
      if (!m) return { at, error: `no Stop TX or dock at "${st[0]}"` }
      seen.push([st[0], m])
    }
    const base = seen[0][1]
    const diff = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 0.5)
    const moved = seen.filter(([, m]) => diff(m.top, base.top) || diff(m.end, base.end)).map(([n, m]) => `${n}: ${JSON.stringify([m.top, m.end])} vs ${JSON.stringify([base.top, base.end])}${m.heights !== base.heights ? ` (heights ${m.heights} vs ${base.heights})` : ''}`)
    const bad = seen.filter(([, m]) => m.topOk || m.endOk).map(([n, m]) => `${n}: ${m.topOk ? 'top ' + m.topOk : ''}${m.endOk ? ' end ' + m.endOk : ''}`)
    const sweeps = []
    for (const st of [states[states.length - 1], states[0]]) {
      await setState(p, st)
      await settle(p)
      sweeps.push([st[0], await p.evaluate(SWEEP)])
    }
    const sheet = layout ? await p.evaluate(`!!document.querySelector('.ft-dock > [data-frame-sheet="tx"]')`) : null
    return { at, layout, sheet, fold: base.fold, form: base.form, vp: base.vp, scroll: base.max, stop: base.top, moved, bad, sweeps,
      unreached: [...new Set(sweeps.flatMap(([, s]) => s.unreached))] }
  } finally {
    await p.close()
  }
}

/** Tx 6's 22 characters and the standard rows, in one window: what is cut, or ''. */
// A width probe of Tx 6's 22-character limit, not a message: it is no valid directed CQ (its last word is no grid).
const TX6_FULL = 'CQ POTA KD9TAW/P EN52X'
async function tx6Room(size, css = null) {
  const p = await openPage(size, 1, false, 'empty', css)
  try {
    if (!p.drawn) return { at: size.name, error: 'the page never drew' }
    await p.evaluate(`(() => { const t = window.__boards.ftTx; t.selectDecode('JA1XYZ', 'PM95'); t.handleTx6(${JSON.stringify(TX6_FULL)}); return 1 })()`)
    await sleep(300)
    return { at: size.name, ...(await p.evaluate(`(() => {
      const tx6 = document.querySelector('.ft-dock .ftdock-tx6'), chip = document.querySelector('.ft-dock .ftdock-cqword')
      const cut = [...document.querySelectorAll('.ft-dock .ftdock-row > span.ftdock-text')].filter((e) => e.scrollWidth > e.clientWidth + 0.5).map((e) => e.textContent)
      if (tx6.value !== ${JSON.stringify(TX6_FULL)}) return { error: 'Tx 6 holds ' + tx6.value }
      const c = chip.getBoundingClientRect(), b = tx6.getBoundingClientRect()
      return { form: document.querySelector('.ft-dock').dataset.dockForm, tx6: [tx6.clientWidth, tx6.scrollWidth], beside: c.right <= b.left + 0.5 && Math.abs(c.top + c.height / 2 - (b.top + b.height / 2)) < 2,
        why: [tx6.scrollWidth > tx6.clientWidth + 0.5 ? 'Tx 6 cut (' + tx6.clientWidth + ' of ' + tx6.scrollWidth + ' px)' : '', ...cut.map((t) => 'cut: ' + t)].filter(Boolean).join(' · ') }
    })()`)) }
  } finally {
    await p.close()
  }
}

let code = 0
const rows = []
const red = (msg) => {
  console.error(`ftdock-probe: RED ${msg}`)
  code = code || 1
}
const t0 = Date.now()
try {
  for (const board of BOARDS) {
    for (const c of CASES) {
      const r = await run(c, board)
      rows.push(r)
      if (r.error) {
        console.error(`ftdock-probe: ${r.at}: ${r.error}`)
        code = 2
        continue
      }
      const sw = r.sweeps.map(([n, s]) => `${n}: ${s.positions} positions, ${s.samples} line points, ${s.controls} controls`).join('; ')
      console.log(`ftdock-probe: ${r.at} (${r.vp}, dock ${r.fold ? 'folded' : 'parked'} ${r.form}, frame scrolls ${r.scroll} px): Stop TX at ${JSON.stringify(r.stop)} ${r.moved.length ? 'MOVED' : 'still'} through ${STATES.length} states; ${sw}`)
      if (r.layout && r.form !== 'simple') red(`${r.at} — the dock is in its "${r.form}" form, not Simple's`)
      if (r.layout && r.sheet !== (r.layout === 'simple+tx')) red(`${r.at} — the Tx ▴ sheet is ${r.sheet ? 'open' : 'not open'} at the end of the states`)
      if (r.layout && r.scroll > 1) red(`${r.at} — the frame scrolls ${r.scroll} px at a size Simple is designed for`)
      if (r.moved.length) red(`${r.at} — Stop TX moved: ${r.moved.join(' · ')}`)
      if (r.bad.length) red(`${r.at} — Stop TX not whole and topmost: ${r.bad.join(' · ')}`)
      for (const [n, s] of r.sweeps) {
        if (s.stopBadN) red(`${r.at} ${n} — Stop TX not whole and topmost at ${s.stopBadN} scroll positions: ${s.stopBad.join(' · ')}`)
        if (s.throughN) red(`${r.at} ${n} — ${s.throughN} points across Stop TX's line land off the strip (${s.txRowThrough} on a Tx row): ${s.through.join(' · ')}`)
      }
      if (r.unreached.length) red(`${r.at} — controls no scroll position brings whole on screen and topmost: ${r.unreached.join(' | ')}`)
    }
  }
  const ROOM = [...COMFORT, UWQHD]
  for (const size of process.env.FTDOCK_ROOM === '0' ? [] : ROOM) {
    const r = await tx6Room(size)
    if (r.error) {
      console.error(`ftdock-probe: tx6Room ${r.at}: ${r.error}`)
      code = 2
      continue
    }
    console.log(`ftdock-probe: tx6Room ${r.at} (${r.form}): Tx 6 ${r.tx6[0]} of ${r.tx6[1]} px${r.beside ? ', beside the chip' : ''}${r.why ? ' — ' + r.why : ''}`)
    if (r.why) red(`tx6Room ${r.at} — ${r.why}`)
    if (!r.beside) red(`tx6Room ${r.at} — the CQ chip is not beside the Tx 6 box`)
  }
  if (process.env.FTDOCK_ROOM !== '0') {
    const before = ".ft-dock .ftdock-rows { grid-template-columns: repeat(3, minmax(0, 1fr)) !important } .ft-dock .ftdock-log { width: 480px !important }"
    const r = await tx6Room(FLOOR, before)
    const hit = !r.error && /Tx 6 cut/.test(r.why)
    console.log(`ftdock-probe: CONTROL tx6Room ${r.at}, the columns before the chip had room: ${hit ? `caught (${r.why})` : `judged fine ${r.error ?? ''}`}`)
    if (!hit) {
      console.error('ftdock-probe: CONTROL FAILED — Tx 6 room: the old columns were not caught')
      code = code || 1
    }
  }
  const ok = rows.filter((r) => !r.error)
  console.log(`ftdock-probe: ${ok.length} cases, ${ok.filter((r) => r.fold).length} folded, ${ok.filter((r) => r.scroll > 0).length} with the frame scrolling; ${ok.filter((r) => r.moved.length).length} with Stop TX moved, ${ok.filter((r) => r.unreached.length).length} with a control out of reach`)
  if (!ok.some((r) => r.fold && r.scroll > 0)) red('no case had the dock folded and the frame scrolling: the deep-scroll sweep read nothing')
  if (!ok.some((r) => !r.fold && r.scroll > 0)) red('no case had the line parked over an unfolded dock: the parked-line check read nothing there')
  const controls = [
    ['a content-width TX On/Off before Stop TX', [FHD, 1, false], CONTENT_PLANT, (r) => r.moved.length > 0],
    ['ATU drawn only with a tuner', [FHD, 1, false], ATU_PLANT, (r) => r.moved.length > 0],
    ['the fold taken away at 780×438', [win(780, 438), 1, false], NOFOLD_PLANT,
      (r) => r.unreached.length > 0 || r.bad.length > 0 || r.sweeps.some(([, s]) => s.stopBadN || s.throughN)],
    ['the strip left in its place while the dock is folded', [win(780, 438), 1, false], INPLACE_PLANT,
      (r) => r.bad.length > 0 || r.sweeps.some(([, s]) => s.stopBadN)],
  ]
  for (const [what, c, css, caught] of process.env.FTDOCK_CONTROLS === '0' ? [] : controls) {
    const r = await run(c, 'full', css)
    rows.push({ control: what, ...r })
    const hit = !r.error && caught(r)
    const evidence = r.error ?? [...r.moved, ...r.bad, ...r.unreached, ...r.sweeps.flatMap(([, s]) => [...s.stopBad, ...s.through])].slice(0, 3).join(' · ').slice(0, 300)
    console.log(`ftdock-probe: CONTROL ${r.at}, ${what}: ${hit ? `caught (${evidence})` : `judged fine ${evidence}`}`)
    if (!hit) {
      console.error(`ftdock-probe: CONTROL FAILED — ${what} was not caught; its check cannot fail`)
      code = code || 1
    }
  }
  if (process.env.FTDOCK_OUT) await writeFile(process.env.FTDOCK_OUT, JSON.stringify(rows, null, 1))
  if (code === 0) console.log(`ftdock-probe: PASS — ${ok.length} cases (${BOARDS.join(', ')} × ${CASES.length} windows): Stop TX holds still, whole and topmost through ${STATES.length} states at both ends of the scroll and at every 6 px of it, no point of its line lands off the strip, every strip and dock control can be reached; all four controls caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
