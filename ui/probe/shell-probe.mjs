// The shell in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop shell`.
//
// THE PROMISES (the global bar and its second row, shell/shell.css and shell/useBarFit):
//   1. NAVIGATION NEVER SCROLLS. At every supported screen and OS scaling (probe/sizes.mjs MATRIX) and at every
//      screen the redesign is drawn and verified at (SPEC), at the app's own fit and pinned at 100 %, every area
//      and every section of the area on screen is wholly inside the window and the topmost thing where it is
//      drawn; neither bar scrolls or clips; the page does not scroll sideways; nothing in the bars runs past the
//      window's edge; the callsign, the TX lamp, CAT and the clock are on screen.
//   2. THE BAR IS ONE LINE AT 1366 px IN EVERY LANGUAGE. In each of the nine languages, on a cockpit (the dial as
//      text) and on the Logbook (the frequency control, the bar's widest shape), at 1366 px wide exactly (the
//      laptop screen pinned at 100 %), at the laptop's own fit, at 1920×1080 and at 3440×1440: the bar is one line,
//      44 px; the row is one line, 34 px; and in Japanese and both Chinese no navigation label is set in small caps.
//   3. WHAT LEAVES A FULL BAR LEAVES IN ORDER. Narrowing a window from 2600 to 1000 px a step at a time (English and
//      Russian, a cockpit and the Logbook): the fit level never falls as the window narrows, what is drawn matches
//      the level (the version, then the feed chips, then every chip, then the dial's Hz, then the spacing, then
//      the brand word), and the bar takes a second line only once the last level is reached.
//   4. STOP TX IN THE SECOND ROW, on the eleven screens with no cockpit: wholly on screen and the topmost thing over
//      its whole face, at least 32 px tall, one of the row's four in their order, the row's last item and at its
//      right end, enabled; and at one size it stands at the same place on all eleven wherever the row is one line.
//      (That it does not move with the radio's state or a status message is topbarnow's and topbar's.)
//
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so instead of passing:
//   · the areas put in a box that scrolls sideways (promise 1 must name the hidden areas);
//   · the bar made wider than a 1366 px window by a planted block (promise 2 must see a second line);
//   · the second row cut to one clipped line packed to the left at the floor (promise 4 must lose Stop TX).
//
// SHELL_ONLY=nav|languages|order|stop narrows a local run; SHELL_LOCALES=en,ru narrows the languages.
//
// exit: 0 every promise holds · 1 a red, or a control that could not fail · 2 a screen never drew
import { FHD, FLOOR, LAPTOP, MATRIX, SPEC, UW5K, UWQHD, offMatrix } from './sizes.mjs'
import { pool, sleep, startApp } from './realapp.mjs'
import { NAV } from './nav-measure.mjs'

const ONLY = process.env.SHELL_ONLY ?? ''
const want = (part) => ONLY === '' || ONLY === part
const LOCALES = process.env.SHELL_LOCALES?.split(',') ?? ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
/** Pinned at the app's 100 %: the layout in the window's own px. */
const PIN = { 'nexus-ui-scale-mode': '100' }
/** Every screen of MATRIX and SPEC, once. */
const EVERY_SIZE = [...new Map([...MATRIX, ...SPEC.map((e) => e.size)].map((s) => [`${s.w}×${s.h}@${s.scale}`, s])).values()]
/** The eleven screens with no cockpit whose Stop TX is the second row's (shell/screenChrome.ts holds the list). */
const ROW_STOP = ['logbook', 'awards', 'stats', 'needed', 'spots', 'dxped', 'fieldDay', 'pota', 'memories', 'program', 'settings']

let code = 0
let reds = 0
const red = (msg) => { console.error(`shell-probe: RED ${msg}`); reds++; code = code || 1 }
const never = (msg) => { console.error(`shell-probe: ${msg}`); code = 2 }

const app = await startApp('shell')
const style = (page, css) => page.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)

/** One page on `view`, measured at each of `sizes` in turn (a real resize each time). `[size, measure]` rows. */
async function sweep(view, sizes, storage = {}, css = null) {
  const page = await app.openPage(view, sizes[0], storage)
  const out = []
  try {
    if (!(await app.settle(page, NAV))) return sizes.map((s) => [s, null])
    if (css) await style(page, css)
    for (const s of sizes) {
      await page.resize(s)
      const m = await app.settle(page, NAV)
      out.push([s, m && (await page.activeView()) !== view ? { wrongView: await page.activeView() } : m])
    }
  } finally {
    await page.close()
  }
  return out
}

/** Promise 1's reading of one measure: what is wrong with the navigation, as words. */
function navFaults(m) {
  const out = []
  if (m.areas !== 8) out.push(`${m.areas} areas in the bar, not 8`)
  if (m.hidden.length) out.push(`not on screen or not on top: ${m.hidden.join(', ')}`)
  if (m.scrollers.length) out.push(`scrolls or clips: ${m.scrollers.join(', ')}`)
  if (m.pageSideways > 0) out.push(`the page scrolls sideways by ${m.pageSideways} px`)
  if (m.scrolled > 0) out.push('the page is scrolled')
  if (m.pastEdge > 0) out.push(`the bars run ${m.pastEdge} px past the window`)
  if (m.mustMissing.length) out.push(`off screen: ${m.mustMissing.join(', ')}`)
  return out
}

try {
  // ── 1. navigation never scrolls ────────────────────────────────────────────────────────────────────────────────
  if (want('nav')) {
    const VIEWS = ['operate', 'cw', 'logbook', 'needed', 'connect', 'settings']
    const jobs = VIEWS.flatMap((v) => [['fit', {}], ['100 %', PIN]].map(([name, st]) => async () => [v, name, await sweep(v, EVERY_SIZE, st)]))
    let rows = 0
    for (const [view, scale, res] of await pool(jobs, 4)) {
      for (const [s, m] of res) {
        const at = `${view} at ${s.name} (${s.w}×${s.h}), ${scale}`
        if (!m || m.wrongView !== undefined) { never(`${at}: ${m ? `the app showed ${m.wrongView}` : 'the bar never drew'}`); continue }
        rows++
        const faults = navFaults(m)
        if (faults.length) red(`${at} [${m.vp}, zoom ${m.zoom}, fit ${m.fit}]: ${faults.join('; ')}`)
      }
      const tiers = [...new Set(res.map(([, m]) => m?.vp).filter(Boolean))].join(' ')
      console.log(`shell-probe: NAV ${view}, ${scale}: ${res.length} sizes (${tiers})`)
    }
    console.log(`shell-probe: NAV ${rows} rows over ${EVERY_SIZE.length} sizes × ${VIEWS.length} screens × 2 scales`)
    // CONTROL: the areas in a box that scrolls sideways.
    const [[, c]] = await sweep('logbook', [FHD], PIN, '.shell-areas{flex-wrap:nowrap!important;overflow-x:auto!important;max-width:9em!important}')
    const caught = c && navFaults(c).length > 0
    console.log(`shell-probe: CONTROL the areas in a 9em scroller at ${FHD.name}: ${c ? navFaults(c).join('; ') || 'nothing wrong read' : 'never drew'}`)
    if (!caught) { console.error('shell-probe: CONTROL FAILED — areas in a sideways scroller read as reachable; promise 1 cannot fail'); code = code || 1 }
  }

  // ── 2. one line at 1366 px in nine languages ───────────────────────────────────────────────────────────────────
  if (want('languages')) {
    const CASES = [[LAPTOP, PIN, '1366 px wide, pinned at 100 %'], [LAPTOP, {}, '1366×768 at its fit'], [FHD, {}, '1920×1080'], [UWQHD, {}, '3440×1440']]
    const jobs = LOCALES.flatMap((loc) => ['cw', 'operate', 'logbook', 'needed'].flatMap((view) => CASES.map(([size, st, name]) => async () =>
      [loc, view, name, (await sweep(view, [size], { 'nexus.locale': loc, ...st }))[0][1]])))
    const levels = {}
    for (const [loc, view, name, m] of await pool(jobs, 4)) {
      const at = `${loc} ${view} at ${name}`
      if (!m || m.wrongView !== undefined) { never(`${at}: never drew`); continue }
      ;(levels[`${view} at ${name}`] ??= []).push(`${loc} ${m.fit}`)
      for (const f of navFaults(m)) red(`${at}: ${f}`)
      if (m.barLines !== 1 || Math.abs(m.barH - 44) > 0.6) red(`${at}: the bar is ${m.barLines} line(s), ${m.barH} px (fit ${m.fit}, effective ${m.effW} px)`)
      if (m.rowLines !== 1 || Math.abs(m.rowH - 34) > 0.6) red(`${at}: the second row is ${m.rowLines} line(s), ${m.rowH} px (effective ${m.effW} px)`)
      if (['ja', 'zh', 'zh-hant'].includes(loc) && m.caps.length) red(`${at}: set in small caps: ${m.caps.join(', ')}`)
    }
    for (const [k, v] of Object.entries(levels)) console.log(`shell-probe: LANGUAGES ${k}: fit level ${v.join(', ')}`)
    // CONTROL: the bar made 900 px wider than its window.
    const [[, c]] = await sweep('logbook', [LAPTOP], PIN, '.shell-bar > .mycall{padding-right:900px!important}')
    console.log(`shell-probe: CONTROL a 900 px block in the bar at 1366 px: ${c ? `${c.barLines} line(s), ${c.barH} px, fit ${c.fit}` : 'never drew'}`)
    if (!c || (c.barLines === 1 && Math.abs(c.barH - 44) <= 0.6)) { console.error('shell-probe: CONTROL FAILED — a bar 900 px too wide still read as one 44 px line; promise 2 cannot fail'); code = code || 1 }
  }

  // ── 3. what leaves, in order ───────────────────────────────────────────────────────────────────────────────────
  if (want('order')) {
    const widths = []
    for (let w = 2600; w >= 1000; w -= 40) widths.push(offMatrix(w, 900))
    const jobs = ['en', 'ru'].filter((l) => LOCALES.includes(l)).flatMap((loc) => ['cw', 'logbook'].map((view) => async () => [loc, view, await sweep(view, widths, { 'nexus.locale': loc, ...PIN })]))
    for (const [loc, view, res] of await pool(jobs, 4)) {
      let last = -1
      const steps = []
      for (const [s, m] of res) {
        const at = `${loc} ${view} at ${s.w} px`
        if (!m || m.wrongView !== undefined) { never(`${at}: never drew`); continue }
        if (m.fit < last) red(`${at}: the fit level fell from ${last} to ${m.fit} as the window narrowed`)
        if (m.fit !== last) steps.push(`${m.fit} from ${s.w}`)
        last = Math.max(last, m.fit)
        const f = m.fit, h = m.has
        const wrong = []
        if (h.version !== (f < 1)) wrong.push(`the version is ${h.version ? 'drawn' : 'gone'}`)
        if (h.nowButton !== (f >= 2)) wrong.push(`the Now button is ${h.nowButton ? 'drawn' : 'absent'}`)
        if (f < 2 && h.chipsInline < 3) wrong.push(`${h.chipsInline} chips in the line`)
        if (f === 2 && h.chipsInline !== 3) wrong.push(`${h.chipsInline} chips in the line, not the three verdicts`)
        if (f >= 3 && h.chipsInline !== 0) wrong.push(`${h.chipsInline} chips still in the line`)
        if (!h.dialControl && h.hz !== (f < 4)) wrong.push(`the dial's Hz are ${h.hz ? 'drawn' : 'gone'}`)
        if (h.brand !== (f < 6)) wrong.push(`the brand is ${h.brand ? 'drawn' : 'gone'}`)
        if (wrong.length) red(`${at}, fit ${f}: ${wrong.join('; ')}`)
        if (m.barLines > 1 && f < 6) red(`${at}: the bar wrapped at fit ${f}, before the last level`)
        for (const x of navFaults(m)) red(`${at}: ${x}`)
      }
      console.log(`shell-probe: ORDER ${loc} ${view}, 2600 → 1000 px: level ${steps.join(', ')}`)
      if (steps.length < 3) red(`${loc} ${view}: only ${steps.length} fit level(s) were reached between 2600 and 1000 px — the sweep did not exercise the order`)
    }
  }

  // ── 4. the second row's Stop TX ────────────────────────────────────────────────────────────────────────────────
  if (want('stop')) {
    const AT = { fit: [FLOOR, LAPTOP, FHD, UWQHD, UW5K], '100 %': [FLOOR, LAPTOP] }
    const jobs = ROW_STOP.flatMap((view) => Object.entries(AT).map(([scale, sizes]) => async () => [view, scale, await sweep(view, sizes, scale === 'fit' ? {} : PIN)]))
    const places = {}
    for (const [view, scale, res] of await pool(jobs, 4)) {
      for (const [s, m] of res) {
        const at = `${view} at ${s.name}, ${scale}`
        if (!m || m.wrongView !== undefined) { never(`${at}: ${m ? `the app showed ${m.wrongView}` : 'never drew'}`); continue }
        const st = m.stop
        if (!st) { red(`${at}: no Stop TX in the second row`); continue }
        const wrong = []
        if (!st.inside) wrong.push('not wholly on screen')
        if (st.covered) wrong.push(`covered at ${st.covered} of 15 points`)
        if (st.h < 31.5) wrong.push(`${st.h} px tall`)
        if (st.disabled) wrong.push('disabled')
        if (st.order.join('|') !== 'TX On/Off|Tune|Stop TX|Hold Tx') wrong.push(`the four read ${st.order.join(', ')}`)
        if (!st.last) wrong.push('the four are not the row’s last item')
        if (Math.abs(st.fromRight) > 1) wrong.push(`the four stand ${st.fromRight} px from the row’s right edge`)
        if (wrong.length) red(`${at} [${m.vp}]: ${wrong.join('; ')}`)
        if (m.rowLines === 1) (places[`${s.name}, ${scale}`] ??= []).push([view, st.box])
      }
    }
    for (const [size, list] of Object.entries(places)) {
      const [first, ...rest] = list
      const moved = rest.filter(([, b]) => b.some((v, i) => Math.abs(v - first[1][i]) > 0.5))
      console.log(`shell-probe: STOP at ${size}: ${JSON.stringify(first[1])} on ${list.length} one-line screen(s)`)
      for (const [view, b] of moved) red(`${view} at ${size}: Stop TX at ${JSON.stringify(b)}, on ${first[0]} at ${JSON.stringify(first[1])}`)
    }
    // CONTROL: the row cut to one clipped line at the floor.
    const [[, c]] = await sweep('settings', [FLOOR], PIN, '.shell-row{flex-wrap:nowrap!important;justify-content:flex-start!important;overflow:hidden!important}.shell-row>*{flex:none!important}.shell-sections{min-width:60em!important}')
    const caught = c && (!c.stop || !c.stop.inside || c.stop.covered > 0)
    console.log(`shell-probe: CONTROL the row clipped to one line at the floor: ${c ? JSON.stringify(c.stop) : 'never drew'}`)
    if (!caught) { console.error('shell-probe: CONTROL FAILED — with the row clipped Stop TX still read as on screen; promise 4 cannot fail'); code = code || 1 }
  }

  if (code === 0) console.log(`shell-probe: PASS${ONLY ? ` (${ONLY} only)` : ''} — navigation never scrolls at any matrix or spec screen; the bar and its row are one line at 1366 px in ${LOCALES.join(', ')}; a full bar gives way in its order; the second row's Stop TX is on screen, topmost and at the right end on the eleven screens without a cockpit; the three controls are caught`)
  else console.error(`shell-probe: ${reds} red`)
  await sleep(50)
  process.exitCode = code
} finally {
  await app.stop()
}
