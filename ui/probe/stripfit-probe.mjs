// The keyboard and image screens' TX strips in every language, in the real app in real Chrome:
// `scripts/browser-probe --desktop stripfit`.
//
// THE REPORT. JS8's strip ran 11 px past its own end at 1366×768 in German, and its meters were cut there and in
// Russian (each bar's track 2 px, the bar's reading past its column): JS8's strip carries the idle watchdog's chip and
// Drop queue, whose words are long in those languages, and the meters cell, a zero basis with no floor, took what was
// left. RTTY's had the same shape in every language and is held by rttyfit's check 4, in English; nothing held the
// others' in the languages where the words are long.
//
// TEMPO'S (the MSG workspace) ran 10–45 px past its end at 1366×768 in every language, its bars 2 px: it carries Hold,
// the CQ run, Call CQ, the heartbeat and Roam, and its drive slider has no − / + whose rule would have shortened it.
//
// The probe serves the REAL app (probe/realapp.mjs) and opens RTTY, PSK, JS8, JTTY, SSTV and Tempo with fresh storage in all
// nine languages, and asserts:
//   1. FROM THE COMFORT FLOOR UP (1366×768, 1440×900, the md frames, and 1600×900, the narrowest lg one) THE STRIP
//      HOLDS WHAT IT CARRIES: it does not scroll sideways, each of its cells stands inside it, and in the meters cell
//      the power, its − / + and every bar stand whole inside the cell (rttyfit's check 4, on every screen and language),
//      and every bar's track is at least as long as its name (TRACK_MIN): JS8's were 2 px, a bar that reads nothing.
//      RTTY'S ONLY AT LG: at 1600×900 they were 4–9 px in German, Spanish, French, Italian and Russian, 21 in English
//      (its sequencer's cells take their whole widths there); at md (1366×768) they are 16–29 px, under TRACK_MIN in
//      six languages, and RTTY's md strip has no room left that is not a control or a word (an open layout question),
//      so there RTTY is held to whole bars only. Tempo's are held
//      to it at md (1366×768, 1440×900); at 1600×900 its mode cell draws its words, its meters take a second line of the
//      strip in seven languages, and in Chinese they stay on the first, whole, at 19 px.
//   2. STOP TX AND TUNE ARE ON SCREEN AND TOPMOST at their centre, with the screen at the top of its scroll, at the
//      floor and under it (1366×768 at 175 %, a 780×438 window, where the strip takes more than one line).
//   3. TEMPO'S HOLD TX, the one strip here that draws it, says "Hold Tx" off and "Hold Tx ON" on in one box: at the floor,
//      in every language, its box, Stop TX's and Tune's are the same with it on and off.
// NOT COVERED: FT's, Phone's, CW's and APRS's strips; the alarm's words and the strip's
// height through an alarm (alarmcell); every scroll position (digishell, stopvisible).
// A screen whose meters cell is missing, or holds no bars, at a size of check 1 is red, not skipped.
// THE CONTROLS, run every time: JS8's meters cell held 200 px wide at 1366×768 must read as cut and as bars under
// TRACK_MIN (check 1); JS8's meters cell taken away at 1366×768 must read as red (check 1); and a box planted over the
// strip at 1366×768 must read as covering Stop TX (check 2); and Tempo's
// Hold Tx with only the face shown taking room must change its width (check 3). If any is not caught, the check cannot fail and the probe
// says so instead of passing.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew its strip
import { startApp, pool } from './realapp.mjs'
import { BELOW_FLOOR, FLOOR, MID, offMatrix } from './sizes.mjs'

/** [name, route, the board frame's name]. Tempo's route is the MSG workspace's chat. */
const SCREENS = [['RTTY', 'rtty', 'rtty'], ['PSK', 'psk', 'psk'], ['JS8', 'js8', 'js8'], ['JTTY', 'jtty', 'jtty'], ['SSTV', 'sstv', 'sstv'], ['Tempo', 'chat', 'tempo']]
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const FIT = [FLOOR, MID, offMatrix(1600, 900)]
/** A bar's name is 24 px; a track shorter than that is not read by its length. */
const TRACK_MIN = 24
/** Whose bars are held to TRACK_MIN, and at which frame tiers. */
const TRACK_HELD = { RTTY: ['lg'], PSK: ['md', 'lg'], JS8: ['md', 'lg'], JTTY: ['md', 'lg'], SSTV: ['md', 'lg'], Tempo: ['md'] }
const REACH_ONLY = [BELOW_FLOOR]
const METERS_PLANT = '.board-frame[data-frame="js8"] .cockpit-txstrip-meters { flex: none !important; min-width: 0 !important; width: 200px !important }'
const GONE_PLANT = '.board-frame[data-frame="js8"] .cockpit-txstrip-meters { display: none !important }'
const COVER_PLANT = '.board-frame[data-frame="js8"] .cockpit-txstrip::after { content: ""; position: fixed; inset: 0; z-index: 2147483647 }'

const ONE_FACE = '.cockpit-txstrip .txstrip-face:not([data-shown]) { display: none !important }'
const HOLD = `(() => {
  const strip = [...document.querySelectorAll('main.board-frame[data-frame="tempo"] .cockpit-txstrip')].find((e) => e.getBoundingClientRect().width > 0)
  const b = strip?.querySelector('.op-btn.hold')
  if (!b || !document.documentElement.getAttribute('data-viewport')) return null
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10) }
  return { words: b.querySelector('[data-shown]')?.textContent ?? b.textContent, boxes: [b, ...strip.querySelectorAll('.op-btn.stop, .op-btn.tune')].map(box) }
})()`

const MEASURE = (frame) => `(() => {
  const shell = document.querySelector('main.board-frame[data-frame="${frame}"]')
  const vis = (e) => e && e.closest('[hidden]') == null && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0
  const strip = shell && [...shell.querySelectorAll('.cockpit-txstrip')].find(vis)
  if (!strip) return null
  const name = (e) => (e.className?.toString?.() || e.tagName).trim().split(/\\s+/)[0]
  const inside = (e, box) => { const r = e.getBoundingClientRect(); return r.left >= box.left - 0.5 && r.right <= box.right + 0.5 }
  const reach = (e) => {
    if (!vis(e)) return false
    const q = e.getBoundingClientRect()
    if (q.bottom > innerHeight + 0.5 || q.top < -0.5 || q.right > innerWidth + 0.5 || q.left < -0.5) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === e || e.contains(t))
  }
  const s = strip.getBoundingClientRect()
  const cell = [...strip.querySelectorAll('.cockpit-txstrip-meters')].find(vis)
  const c = cell?.getBoundingClientRect()
  return {
    tier: shell.dataset.frameTier,
    over: strip.scrollWidth - strip.clientWidth,
    cellsOut: [...strip.children].filter(vis).filter((e) => !inside(e, s)).map(name),
    meters: cell ? {
      over: cell.scrollWidth - cell.clientWidth,
      cut: [...cell.querySelectorAll('.ph-txmeter, .cockpit-pwr, .cockpit-pwr-steps')].filter(vis)
        .filter((e) => !inside(e, c) || e.scrollWidth > e.clientWidth + 1).map(name),
      tracks: [...cell.querySelectorAll('.ph-txmeter-track')].filter(vis).length,
      track: Math.min(...[...cell.querySelectorAll('.ph-txmeter-track')].filter(vis).map((e) => Math.round(e.getBoundingClientRect().width))),
    } : null,
    stops: [['Stop TX', '.op-btn.stop'], ['Tune', '.op-btn.tune']].map(([n, sel]) => [n, reach(strip.querySelector(sel))]),
  }
})()`

function reds(where, m, fit, track) {
  const out = []
  if (fit) {
    if (m.over > 1) out.push(`${where}: the strip scrolls sideways (${m.over} px past its end)`)
    if (m.cellsOut.length) out.push(`${where}: strip cells outside the strip: ${m.cellsOut.join(', ')}`)
    // A screen with no meters cell, or a cell with no bars, is red: its bars cannot be held to anything.
    if (!m.meters) out.push(`${where}: no meters cell in the strip`)
    else if (m.meters.tracks === 0) out.push(`${where}: no meters' bars in the meters cell`)
    if (m.meters && (m.meters.over > 1 || m.meters.cut.length))
      out.push(`${where}: the meters are cut (${m.meters.over} px past the cell; cut or outside it: ${m.meters.cut.join(', ') || 'none'})`)
    if (track && m.meters && m.meters.tracks > 0 && m.meters.track < TRACK_MIN) out.push(`${where}: a bar's track is ${m.meters.track} px, under ${TRACK_MIN}`)
  }
  for (const [n, ok] of m.stops) if (!ok) out.push(`${where}: ${n} is not on screen and topmost`)
  return out
}

const app = await startApp('stripfit')
let code = 0
let drew = true
const red = (line) => { code = 1; console.log(`RED  ${line}`) }
async function measure(route, frame, size, loc, css = null) {
  const page = await app.openPage(route, size, { 'probe.radio': JSON.stringify({ rfPower: 0.5, txLevel: 0.5, atu: true }), 'nexus.locale': loc })
  try {
    // A plant goes in once the screen has drawn its strip (before that the page may have no head yet), and the strip
    // is read again after it. The first pages wait on the dev server's first compile, so the strip is given about
    // 40 s to draw (a loaded box once took longer than settle's default 12 s, and four pages read as never drawn).
    let m = await app.settle(page, MEASURE(frame), 260)
    if (m && css) {
      await page.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
      m = await app.settle(page, MEASURE(frame))
    }
    return m && (await page.activeView()) === route ? m : null
  } finally { await page.close() }
}
try {
  const jobs = []
  for (const [name, route, frame] of SCREENS) for (const loc of LOCALES) for (const size of [...FIT, ...REACH_ONLY]) jobs.push(async () => {
    const where = `${name} at ${size.name} in ${loc}`
    const m = await measure(route, frame, size, loc)
    if (!m) { drew = false; console.log(`NEVER DREW  ${where}`); return }
    const fit = FIT.includes(size)
    const r = reds(where, m, fit, (TRACK_HELD[name] ?? []).includes(m.tier))
    for (const line of r) red(line)
    if (!r.length) console.log(`ok   ${where} (${m.tier})${fit ? `, strip ${m.over} px over, meters ${m.meters ? `${m.meters.over} px over, shortest bar ${m.meters.track} px` : 'none'}` : ''}, Stop TX and Tune reachable`)
  })
  await pool(jobs, 4)
  // CHECK 3: Hold Tx on and off.
  const holdTx = async (loc, on, css = null) => {
    const page = await app.openPage('chat', FLOOR, { 'probe.radio': JSON.stringify({ rfPower: 0.5, txLevel: 0.5, atu: true, holdTxFreq: on }), 'nexus.locale': loc })
    try {
      const m = await app.settle(page, HOLD, 260)
      if (!m || !css) return m
      await page.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
      return await app.settle(page, HOLD)
    } finally { await page.close() }
  }
  const holdMoved = (a, b) => a.boxes.length !== 3 || a.boxes.some((box, i) => box.some((v, j) => Math.abs(v - b.boxes[i][j]) > 0.5))
  await pool(LOCALES.map((loc) => async () => {
    const where = `Tempo's Hold Tx at ${FLOOR.name} in ${loc}`
    const [a, b] = [await holdTx(loc, false), await holdTx(loc, true)]
    if (!a || !b) { drew = false; console.log(`NEVER DREW  ${where}`); return }
    const same = a.words === b.words, moved = holdMoved(a, b)
    if (same) red(`${where}: it shows ${JSON.stringify(a.words)} on and off`)
    if (moved) red(`${where}: Hold Tx, Stop TX or Tune moved with it: ${JSON.stringify(a.boxes)} off, ${JSON.stringify(b.boxes)} on`)
    if (!same && !moved) console.log(`ok   ${where}: ${a.boxes[0][2]} px as ${JSON.stringify(a.words)} and as ${JSON.stringify(b.words)}`)
  }), 4)
  // THE CONTROLS.
  const [h0, h1] = [await holdTx('en', false, ONE_FACE), await holdTx('en', true, ONE_FACE)]
  if (h0 && h1 && holdMoved(h0, h1)) console.log(`stripfit-probe: CONTROL — Tempo's Hold Tx with only the face shown taking room went ${h0.boxes[0][2]} → ${h1.boxes[0][2]} px (caught)`)
  else red(`CONTROL FAILED — Tempo's Hold Tx with only the face shown taking room read as still (${JSON.stringify([h0, h1])}); check 3 cannot fail`)
  const mc = await measure('js8', 'js8', FLOOR, 'en', METERS_PLANT)
  if (mc && reds('control', mc, true, true).some((l) => l.includes('meters are cut'))) console.log(`stripfit-probe: CONTROL — JS8's meters cell planted 200 px wide at ${FLOOR.name} read as cut (caught)`)
  else red(`CONTROL FAILED — JS8's meters cell planted 200 px wide at ${FLOOR.name} passed check 1 (${JSON.stringify(mc?.meters)}); the check cannot fail`)
  if (mc && reds('control', mc, true, true).some((l) => l.includes('track is'))) console.log(`stripfit-probe: CONTROL — JS8's meters cell planted 200 px wide at ${FLOOR.name} read as bars under ${TRACK_MIN} px (caught)`)
  else red(`CONTROL FAILED — JS8's meters cell planted 200 px wide at ${FLOOR.name} passed the bar-length check (${JSON.stringify(mc?.meters)}); the check cannot fail`)
  const gc = await measure('js8', 'js8', FLOOR, 'en', GONE_PLANT)
  if (gc && reds('control', gc, true, true).some((l) => l.includes('no meters'))) console.log(`stripfit-probe: CONTROL — JS8's meters cell taken away at ${FLOOR.name} read as red (caught)`)
  else red(`CONTROL FAILED — JS8's meters cell taken away at ${FLOOR.name} passed check 1 (${JSON.stringify(gc?.meters)}); a missing cell is skipped`)
  const cc = await measure('js8', 'js8', FLOOR, 'en', COVER_PLANT)
  if (cc && reds('control', cc, false, true).some((l) => l.includes('Stop TX'))) console.log(`stripfit-probe: CONTROL — a box planted over JS8's strip at ${FLOOR.name} covers Stop TX (caught)`)
  else red(`CONTROL FAILED — a box planted over JS8's strip at ${FLOOR.name} left Stop TX reading as reachable; check 2 cannot fail`)
} finally { await app.stop() }
if (!drew) { console.log('stripfit-probe: a screen never drew its strip'); process.exit(2) }
if (code === 0) console.log(`stripfit-probe: PASS — ${SCREENS.map(([n]) => n).join(', ')} in all ${LOCALES.length} languages: from the comfort floor up (${FIT.map((s) => s.name).join(', ')}) each strip holds its cells and its meters whole, every bar of ${Object.entries(TRACK_HELD).map(([n, t]) => `${n} (${t.join('/')})`).join(', ')} at least ${TRACK_MIN} px; Stop TX and Tune on screen and topmost there and at ${REACH_ONLY.map((s) => s.name).join(', ')}; Tempo's Hold Tx one width on and off; all five controls caught. Not covered: FT, Phone, CW, APRS`)
process.exit(code)
