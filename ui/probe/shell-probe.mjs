// The shell in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop shell`.
//
// THE PROMISES (the global bar and its second row, shell/shell.css and shell/useBarFit):
//   1. NAVIGATION NEVER SCROLLS. At every supported screen and OS scaling (probe/sizes.mjs MATRIX) and at every
//      screen the redesign is drawn and verified at (SPEC), at the app's own fit and pinned at 100 %, every area
//      and every section of the area on screen is wholly inside the window and the topmost thing where it is
//      drawn; neither bar scrolls or clips; the page does not scroll sideways; nothing in the bars runs past the
//      window's edge; the callsign, the TX lamp, CAT and the clock are on screen. THE DASHBOARD SWITCH NEVER LEAVES
//      THE BAR: beside a cockpit, in every window that shows the rail (lg and up), it is in the bar's line as the
//      bar's own (never among the NOW chips), on screen, on top and enabled, with its word while the chips are in the
//      line and as its icon alone once they fold; one real click flips it in either form. (Promise 2 holds the same
//      in each of the nine languages.)
//   2. THE BAR IS ONE LINE AT 1366 px IN EVERY LANGUAGE. In each of the nine languages, on a cockpit (the dial as
//      text) and on the Logbook (the frequency control, the bar's widest shape), at 1366 px wide exactly (the
//      laptop screen pinned at 100 %), at the laptop's own fit, at 1920×1080 and at 3440×1440: the bar is one line,
//      44 px; the row is one line, 34 px; and in Japanese and both Chinese no navigation label is set in small caps.
//      THE SAME WITH SATELLITES AS AN AREA OF ITS OWN (a satellite starred, shell/areas.ts): at 1366 px pinned and at
//      the laptop's fit the bar draws nine areas, still on one line, in every language.
//   3. WHAT LEAVES A FULL BAR LEAVES IN ORDER. Narrowing a window from 2600 to 1000 px a step at a time (English and
//      Russian, a cockpit and the Logbook): the fit level never falls as the window narrows, what is drawn matches
//      the level (the version, then the feed chips, then every chip, then the dial's Hz, then the spacing, then
//      the brand word), and the bar takes a second line only once the last level is reached.
//   4. STOP TX IN THE SECOND ROW, on the fourteen screens with no cockpit: wholly on screen and the topmost thing over
//      its whole face, at least 32 px tall, one of the row's four in their order, the row's last item and at its
//      right end, enabled; and at one size it stands at the same place on all fourteen wherever the row is one line.
//      TX On/Off, the first of the four, is one box with either word, so the latch never moves its left edge. HOLD
//      TX, the last, reads "Hold Tx ON" while it is on: in each of the nine languages, at the stock and Larger text,
//      all four stand in the same boxes with it on and off.
//      (That it does not move with the radio's state or a status message is topbarnow's and topbar's.)
//   5. THE SLOT TIMING IS ON THE FOURTEEN SCREENS, AND NEVER MOVES THEIR TRANSMIT BUTTONS. From md up the countdown, the
//      clock chip (with Repair clock when it is offered) and DT are in the second row, in the line or behind the one
//      button the row folds them into; the button opens all of it inside the window, over none of the transmit buttons. In each of the nine languages,
//      with Repair clock offered, narrowing a window from 1700 to 1100 px a step at a time (pinned at 100 %) and at the
//      laptop's fit, 1920×1080 and 3440×1440: within a size class the row's level never falls as the window narrows;
//      below its tightest level the row is one line; and at every width Stop TX stands where it stands in the
//      same window with no slot timing drawn (the twin: the timing hidden and the row's spacing at stock), or on a
//      line above that, never lower and never further left. Below md the timing is not drawn there. The open panel
//      survives a re-fit of the row (the window 1 px wider): still open, the same button with the keyboard on it,
//      and Esc still closes it and gives the keyboard back to the button.
//   6. FT'S COUNTDOWN IS IN ITS ROW, LARGE, AND MOVES NOTHING BUT THROUGH THE ROW'S FOLDS (#603). On FT in each of the
//      nine languages, at the comfort floor (1366×768 at its fit and pinned at 100 %), 1920×1080 and 3440×1440: the
//      countdown is in the row's line, wholly on screen and on top, its digits 15 px (1.25.1's); and against the same
//      window with the countdown not drawn (the twin: the row as it stood before the countdown came back), nothing in
//      the global bar moves, FT's own Stop TX does not move, and the row is one line of the same height. FT's row is
//      full at the floor, so the countdown may cost it the row's own folds (the gear into Help, then the board's
//      segments into its menu), which are printed; where it costs none, the sections and every tool right of the
//      countdown stand exactly where they stood, and the tools left of it keep their line and their widths.
//   7. THE BARS HOLD STILL. Around the width where the second row takes its tightest level, the window made 1 px wider
//      at a time, and at some of those widths another section opened and the first one back: once it has settled the
//      row (and the global bar) never changes its fold level again. A button whose padding eases when a level
//      changes it is measured half way, which changes the level, which changes the padding, with no end: the row
//      flipped between one line and two several times a second, and Stop TX with it.
//   8. THE LOG TAG FOLDS NOTHING AWAY. In a window on a profile's own logbook (the longest name it draws whole), on FT, CW
//      and the Logbook at the comfort floor and under it, at the fit and pinned at 100 %, in LOGTAG_LOCALES (English,
//      French and Russian; all nine by hand): the tag is on screen with LOG whole; and against the same window without it
//      the bar has the same height and lines, every Stop TX stands where it stood, the call, the TX lamp, CAT and the
//      clock are on screen, and off the operating screens the status lane keeps the whole room of an alarm's flag.
//      THE STRIP THAT SAYS CONTACTS ARE LOGGED NOWHERE (OwnLogbookWarning.tsx) COVERS NOTHING: in the same windows with it
//      drawn, its whole sentence is on screen, and every Stop TX is whole in the window, enabled and the topmost thing.
//
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so instead of passing:
//   · the areas put in a box that scrolls sideways (promise 1 must name the hidden areas);
//   · the Dashboard switch put back among the NOW chips and folded away (promise 1 must say it is not the bar's own
//     and not on screen);
//   · the bar made wider than a 1366 px window by a planted block (promise 2 must see a second line);
//   · the second row cut to one clipped line packed to the left at the floor (promise 4 must lose Stop TX);
//   · TX On/Off with no floor under its two words (promise 4 must see its edge move with the latch);
//   · Hold Tx with no floor under its two wordings (promise 4 must see Stop TX move with it);
//   · the timing's button made 30em wide on a full row (promise 5 must see Stop TX pushed off its line), and DT taken
//     out of a wide row (promise 5 must name it missing);
//   · FT's countdown made 30em wide at the floor (promise 6 must see something else move);
//   · the row's buttons easing every property they have (promise 7 must see the level flip);
//   · the strip of promise 8 laid over the window (it must say Stop TX is covered).
//
// SCOPE. The default is every part. CI runs it as two halves (scripts/browser-probe's shell1 and shell2), each a
// SHELL_PARTS list of the parts of ALL_PARTS (./shell-parts.mjs), each part with its own controls; scripts/gates.test.mjs
// holds the halves to every part exactly once, so a half may PASS. A name that is not a part is refused, never dropped.
// SHELL_ONLY=nav|languages|order|stop|timing|ftcount|still|logtag narrows a local run; SHELL_LOCALES=en,ru narrows the languages.
//
// exit: 0 every promise holds · 1 a red, or a control that could not fail · 2 a screen never drew, or a SHELL_PARTS or
// SHELL_ONLY name that is not a part of the probe
import { BELOW_FLOOR, FHD, LAPTOP, MATRIX, SPEC, UW5K, UWQHD, offMatrix } from './sizes.mjs'
import { pool, sleep, startApp } from './realapp.mjs'
import { NAV } from './nav-measure.mjs'
import { ALL_PARTS } from './shell-parts.mjs'

/** SHELL_PARTS=timing,ftcount,still is one of CI's halves (see SCOPE in the header). */
const HALF = process.env.SHELL_PARTS ? process.env.SHELL_PARTS.split(',').map((s) => s.trim()) : null
const ONLY = process.env.SHELL_ONLY ?? ''
const strangers = [...(HALF ?? []), ...(ONLY ? [ONLY] : [])].filter((s) => !ALL_PARTS.includes(s))
if (strangers.length) {
  console.error(`shell-probe: SHELL_PARTS or SHELL_ONLY names ${strangers.join(', ')}, not among ${ALL_PARTS.join(', ')}`)
  process.exit(2)
}
const want = (part) => (!HALF || HALF.includes(part)) && (ONLY === '' || ONLY === part)
const LOCALES = process.env.SHELL_LOCALES?.split(',') ?? ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
/** Pinned at the app's 100 %: the layout in the window's own px. */
const PIN = { 'nexus-ui-scale-mode': '100' }
/** Every screen of MATRIX and SPEC, once. */
const EVERY_SIZE = [...new Map([...MATRIX, ...SPEC.map((e) => e.size)].map((s) => [`${s.w}×${s.h}@${s.scale}`, s])).values()]
/** The fourteen screens with no cockpit whose Stop TX is the second row's (shell/screenChrome.ts holds the list). */
const ROW_STOP = ['logbook', 'awards', 'stats', 'needed', 'spots', 'dxped', 'fieldDay', 'pota', 'calendar', 'memories', 'program', 'card', 'mail', 'settings']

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
function navFaults(m, areas = 8) {
  const out = []
  if (m.areas !== areas) out.push(`${m.areas} areas in the bar, not ${areas}`)
  if (m.hidden.length) out.push(`not on screen or not on top: ${m.hidden.join(', ')}`)
  if (m.scrollers.length) out.push(`scrolls or clips: ${m.scrollers.join(', ')}`)
  if (m.pageSideways > 0) out.push(`the page scrolls sideways by ${m.pageSideways} px`)
  if (m.scrolled > 0) out.push('the page is scrolled')
  if (m.pastEdge > 0) out.push(`the bars run ${m.pastEdge} px past the window`)
  if (m.mustMissing.length) out.push(`off screen: ${m.mustMissing.join(', ')}`)
  out.push(...dashFaults(m))
  return out
}

/** The Dashboard switch never leaves the bar: what is wrong with the one the page holds, as words. `must`: the
 *  screen is a cockpit in a window that shows the rail (lg and up), where App always hands the switch over. */
function dashFaults(m, must = false) {
  const d = m.dash
  if (!d || d.count === 0) return must ? ['no Dashboard switch in the bar'] : []
  const out = []
  if (d.count !== 1) out.push(`${d.count} Dashboard switches on the page`)
  if (d.inNow || !d.inBar) out.push('the Dashboard switch is among the NOW chips, not the bar\'s own')
  if (!d.inside || !d.onTop) out.push(`the Dashboard switch is ${d.inside ? 'covered' : 'not on screen'}`)
  if (!d.inLine) out.push('the Dashboard switch is outside the bar\'s line')
  if (d.disabled) out.push('the Dashboard switch is disabled')
  if (!d.icon) out.push('the Dashboard switch draws no icon')
  if (d.h < 23.5 || d.w < 23.5) out.push(`the Dashboard switch is ${d.w} × ${d.h} px`)
  if (!d.name) out.push('the Dashboard switch has no name')
  // Its word is drawn while the chips are in the line, and it is its icon alone once they fold.
  if (d.word !== (m.fit < 2)) out.push(`at fit ${m.fit} the Dashboard switch ${d.word ? 'draws its word' : 'is its icon alone'}`)
  return out
}
const WIDE = ['lg', 'xl', 'xxl', 'xxxl']
const COCKPIT_VIEWS = ['operate', 'cw']

try {
  // ── 1. navigation never scrolls ────────────────────────────────────────────────────────────────────────────────
  if (want('nav')) {
    const VIEWS = ['operate', 'cw', 'logbook', 'needed', 'connect', 'settings']
    const jobs = VIEWS.flatMap((v) => [['fit', {}], ['100 %', PIN]].map(([name, st]) => async () => [v, name, await sweep(v, EVERY_SIZE, st)]))
    let rows = 0, dashRows = 0
    for (const [view, scale, res] of await pool(jobs, 4)) {
      for (const [s, m] of res) {
        const at = `${view} at ${s.name} (${s.w}×${s.h}), ${scale}`
        if (!m || m.wrongView !== undefined) { never(`${at}: ${m ? `the app showed ${m.wrongView}` : 'the bar never drew'}`); continue }
        rows++
        const faults = navFaults(m)
        if (COCKPIT_VIEWS.includes(view) && WIDE.includes(m.vp) && m.dash.count === 0) faults.push('no Dashboard switch in the bar')
        if (m.dash.count) dashRows++
        if (faults.length) red(`${at} [${m.vp}, zoom ${m.zoom}, fit ${m.fit}]: ${faults.join('; ')}`)
      }
      const tiers = [...new Set(res.map(([, m]) => m?.vp).filter(Boolean))].join(' ')
      console.log(`shell-probe: NAV ${view}, ${scale}: ${res.length} sizes (${tiers})`)
    }
    console.log(`shell-probe: NAV ${rows} rows over ${EVERY_SIZE.length} sizes × ${VIEWS.length} screens × 2 scales; the Dashboard switch stood in the bar's line in ${dashRows} of them`)
    if (dashRows === 0) red('no row drew a Dashboard switch: the check on it did not run')
    // The switch is pressed where it is drawn: one real click flips it, as its icon alone on a full bar too.
    for (const [name, size, st] of [['its word', UWQHD, {}], ['its icon alone', LAPTOP, {}]]) {
      const page = await app.openPage('cw', size, st)
      try {
        const m = await app.settle(page, NAV)
        if (!m || !m.dash.count) { red(`cw at ${size.name}: no Dashboard switch to press`); continue }
        await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: m.dash.x, y: m.dash.y, button: 'left', clickCount: 1 })
        await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: m.dash.x, y: m.dash.y, button: 'left', clickCount: 1 })
        await sleep(400)
        const after = await app.settle(page, NAV)
        console.log(`shell-probe: NAV the Dashboard switch at ${size.name} (fit ${m.fit}, ${m.dash.word ? 'its word' : 'its icon alone'}): pressed ${m.dash.pressed} → ${after?.dash.pressed}`)
        if (!after || after.dash.pressed === m.dash.pressed) red(`cw at ${size.name}: a click on the Dashboard switch (${name}) changed nothing`)
        else for (const f of dashFaults(after, true)) red(`cw at ${size.name}, after the press: ${f}`)
      } finally {
        await page.close()
      }
    }
    // CONTROL: the Dashboard switch put back among the NOW chips and folded away with them.
    {
      const page = await app.openPage('cw', FHD, {})
      try {
        await app.settle(page, NAV)
        await page.evaluate(`(() => { const d = document.querySelector('.shell-bar > .nb-rail'), now = document.querySelector('.shell-now'); if (d && now) { now.appendChild(d); d.style.display = 'none' } return 1 })()`)
        const m = await page.evaluate(NAV)
        const f = m ? dashFaults(m, true) : []
        console.log(`shell-probe: CONTROL the Dashboard switch folded in among the NOW chips at ${FHD.name}: ${f.join('; ') || 'nothing wrong read'}`)
        if (!f.some((x) => x.includes('among the NOW chips')) || !f.some((x) => x.includes('not on screen'))) { console.error('shell-probe: CONTROL FAILED — a Dashboard switch folded in among the NOW chips read as the bar\'s own and on screen; the check cannot fail'); code = code || 1 }
      } finally {
        await page.close()
      }
    }
    // CONTROL: the areas in a box that scrolls sideways.
    const [[, c]] = await sweep('logbook', [FHD], PIN, '.shell-areas{flex-wrap:nowrap!important;overflow-x:auto!important;max-width:9em!important}')
    const caught = c && navFaults(c).length > 0
    console.log(`shell-probe: CONTROL the areas in a 9em scroller at ${FHD.name}: ${c ? navFaults(c).join('; ') || 'nothing wrong read' : 'never drew'}`)
    if (!caught) { console.error('shell-probe: CONTROL FAILED — areas in a sideways scroller read as reachable; promise 1 cannot fail'); code = code || 1 }
  }

  // ── 2. one line at 1366 px in nine languages ───────────────────────────────────────────────────────────────────
  if (want('languages')) {
    // A satellite starred: Satellites stands in the bar as a ninth area (every section is switched on here).
    const STAR = { 'nexus.sats.chasing': '["RS-44"]' }
    const CASES = [[LAPTOP, PIN, '1366 px wide, pinned at 100 %', 8], [LAPTOP, {}, '1366×768 at its fit', 8], [FHD, {}, '1920×1080', 8], [UWQHD, {}, '3440×1440', 8],
      [LAPTOP, { ...PIN, ...STAR }, '1366 px wide, pinned at 100 %, Satellites an area of its own', 9], [LAPTOP, STAR, '1366×768 at its fit, Satellites an area of its own', 9]]
    const jobs = LOCALES.flatMap((loc) => ['cw', 'operate', 'logbook', 'needed'].flatMap((view) => CASES.map(([size, st, name, areas]) => async () =>
      [loc, view, name, (await sweep(view, [size], { 'nexus.locale': loc, ...st }))[0][1], areas])))
    const levels = {}
    for (const [loc, view, name, m, areas] of await pool(jobs, 4)) {
      const at = `${loc} ${view} at ${name}`
      if (!m || m.wrongView !== undefined) { never(`${at}: never drew`); continue }
      ;(levels[`${view} at ${name}`] ??= []).push(`${loc} ${m.fit}`)
      for (const f of navFaults(m, areas)) red(`${at}: ${f}`)
      if (COCKPIT_VIEWS.includes(view) && WIDE.includes(m.vp) && m.dash.count === 0) red(`${at} [${m.vp}]: no Dashboard switch in the bar`)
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
    const AT = { fit: [BELOW_FLOOR, LAPTOP, FHD, UWQHD, UW5K], '100 %': [BELOW_FLOOR, LAPTOP] }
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
    // TX On/Off is one button with two words: its box is the same with either, so the latch never moves its edge.
    const LATCH = `(() => { const b = document.querySelector('.shell-row .op-controls > button'); if (!b || !document.documentElement.getAttribute('data-viewport')) return null
      const r = b.getBoundingClientRect(); return { word: b.textContent.trim(), left: Math.round(r.left * 100) / 100, width: Math.round(r.width * 100) / 100 } })()`
    const latch = async (on, css = null) => {
      const page = await app.openPage('logbook', FHD, { ...PIN, 'probe.radio': JSON.stringify({ txEnabled: on }) })
      try {
        if (!(await app.settle(page, LATCH))) return null
        if (css) await style(page, css)
        return await app.settle(page, LATCH)
      } finally {
        await page.close()
      }
    }
    const [off, on] = [await latch(false), await latch(true)]
    if (!off || !on) never('logbook, TX On/Off: never drew')
    else if (off.word !== 'TX Off' || on.word !== 'TX On') never(`logbook, TX On/Off: the button read ${JSON.stringify(off.word)} and ${JSON.stringify(on.word)}`)
    else {
      console.log(`shell-probe: STOP TX On/Off at ${FHD.name}: left ${off.left} px, ${off.width} px wide as TX Off; left ${on.left} px, ${on.width} px wide as TX On`)
      if (Math.abs(off.left - on.left) > 0.05 || Math.abs(off.width - on.width) > 0.05) red(`logbook at ${FHD.name}: TX On/Off is at ${off.left} px, ${off.width} px wide as TX Off and at ${on.left} px, ${on.width} px wide as TX On`)
    }
    // CONTROL: the button with no floor.
    const NO_FLOOR = '.shell-tx .op-btn.monitor{min-width:0!important}'
    const [offBare, onBare] = [await latch(false, NO_FLOOR), await latch(true, NO_FLOOR)]
    console.log(`shell-probe: CONTROL TX On/Off with no floor: ${offBare && onBare ? `${offBare.width} px as TX Off, ${onBare.width} px as TX On` : 'never drew'}`)
    if (!offBare || !onBare || Math.abs(offBare.left - onBare.left) <= 0.05) { console.error('shell-probe: CONTROL FAILED — with no floor the two words still stood in one box; the latch check cannot fail'); code = code || 1 }
    // HOLD TX is the row's last button, so a wider ON wording would push the other three left: every box the same on and off.
    const FOUR = `(() => { const b = [...document.querySelectorAll('.shell-row .op-controls > button')]; if (b.length !== 4 || !document.documentElement.getAttribute('data-viewport')) return null
      return { words: b[3].textContent.trim(), boxes: b.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 100) / 100) }) } })()`
    const holdTx = async (loc, textSize, on, css = null) => {
      const page = await app.openPage('logbook', FHD, { ...PIN, 'nexus.locale': loc, 'nexus-text-size': textSize, 'probe.radio': JSON.stringify({ holdTxFreq: on }) })
      try {
        if (!(await app.settle(page, FOUR))) return null
        if (css) await style(page, css)
        return await app.settle(page, FOUR)
      } finally {
        await page.close()
      }
    }
    const holdMoved = (a, b) => a.boxes.some((box, i) => box.some((v, j) => Math.abs(v - b.boxes[i][j]) > 0.05))
    const holdJobs = LOCALES.flatMap((loc) => ['standard', 'larger'].map((text) => async () => [loc, text, await holdTx(loc, text, false), await holdTx(loc, text, true)]))
    for (const [loc, text, a, b] of await pool(holdJobs, 4)) {
      const at = `logbook at ${FHD.name} in ${loc}, ${text} text, Hold Tx`
      if (!a || !b) { never(`${at}: never drew`); continue }
      console.log(`shell-probe: STOP ${at}: ${a.boxes[3][2]} px as ${JSON.stringify(a.words)}, ${b.boxes[3][2]} px as ${JSON.stringify(b.words)}; Stop TX's left ${a.boxes[2][0]} / ${b.boxes[2][0]} px`)
      if (a.words === b.words) red(`${at}: it reads ${JSON.stringify(a.words)} on and off`)
      if (holdMoved(a, b)) red(`${at}: the four moved with it: ${JSON.stringify(a.boxes)} off, ${JSON.stringify(b.boxes)} on`)
    }
    // CONTROL: the button with no floor.
    const HOLD_BARE = '.shell-tx .op-btn.hold{min-width:0!important}'
    const [holdOff, holdOn] = [await holdTx('en', 'standard', false, HOLD_BARE), await holdTx('en', 'standard', true, HOLD_BARE)]
    console.log(`shell-probe: CONTROL Hold Tx with no floor: ${holdOff && holdOn ? `${holdOff.boxes[3][2]} px off, ${holdOn.boxes[3][2]} px on` : 'never drew'}`)
    if (!holdOff || !holdOn || !holdMoved(holdOff, holdOn)) { console.error('shell-probe: CONTROL FAILED — with no floor the four still stood still; the Hold Tx check cannot fail'); code = code || 1 }
    // CONTROL: the row cut to one clipped line at the floor.
    const [[, c]] = await sweep('settings', [BELOW_FLOOR], PIN, '.shell-row{flex-wrap:nowrap!important;justify-content:flex-start!important;overflow:hidden!important}.shell-row>*{flex:none!important}.shell-sections{min-width:60em!important}')
    const caught = c && (!c.stop || !c.stop.inside || c.stop.covered > 0)
    console.log(`shell-probe: CONTROL the row clipped to one line at the floor: ${c ? JSON.stringify(c.stop) : 'never drew'}`)
    if (!caught) { console.error('shell-probe: CONTROL FAILED — with the row clipped Stop TX still read as on screen; promise 4 cannot fail'); code = code || 1 }
  }

  // ── 5. the slot timing on the fourteen screens ───────────────────────────────────────────────────────────────────
  if (want('timing')) {
    /** The row's timing and its Stop TX, as drawn. Null before the app has published this window's size. */
    const TIMING = `(() => {
      const d = document.documentElement, row = document.querySelector('.shell-row')
      const z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
      const vwE = parseFloat(d.style.getPropertyValue('--vw-eff'))
      if (!row || !d.getAttribute('data-viewport') || !Number.isFinite(vwE) || Math.abs(vwE * z - innerWidth) > 1) return null
      const r1 = (v) => Math.round(v * 10) / 10
      const drawn = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      const inside = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 }
      const onTop = (e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t != null && (t === e || e.contains(t)) }
      const lines = (el) => new Set([...el.children].filter(drawn).map((e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.height / 2) / (10 * z)) })).size
      const tools = row.querySelector('.shell-tools'), stop = row.querySelector('.op-controls [data-stop-control="stop-tx"]'), q = stop?.getBoundingClientRect()
      const part = (root, sel) => { const e = root?.querySelector(sel); return drawn(e) && inside(e) && onTop(e) }
      const parts = (root) => ({ slot: part(root, '.slot-clock'), chip: part(root, '.timesync'), dt: part(root, '.dt-readout'), repair: part(root, '.clock-repair-btn'), note: part(root, '.clock-repair-note') })
      const panel = row.querySelector('.shell-timing-panel')
      return { vp: d.getAttribute('data-viewport'), level: Number(row.dataset.fit), rowLines: lines(row), toolLines: lines(tools), rowH: r1(row.getBoundingClientRect().height / z),
        stop: q ? [q.left, q.top].map(r1) : null, inline: parts(tools.querySelector(':scope > .shell-timing') ? null : tools), button: part(tools, ':scope > .shell-timing > .shell-timing-btn'),
        panel: panel ? parts(panel) : null,
        // The open panel against the four transmit buttons: it may lie over none of them.
        panelOverTx: (() => { const tx = row.querySelector('.op-controls'); if (!panel || !tx) return false
          const a = panel.getBoundingClientRect(), b = tx.getBoundingClientRect(); return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top })(),
        focusOnButton: document.activeElement === tools.querySelector('.shell-timing-btn'),
        pageSideways: Math.max(0, document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth) }
    })()`
    /** The twin: the same row with no slot timing drawn, and the spacing the row's tightest level changes put back
     *  to the sheet's stock values (shell.css `.shell-row`, `.shell-tools`, `.tier-btn`, `.theme-chip`). */
    const TWIN = '.shell-row :is(.slot-clock,.clock-stack,.timesync,.dt-readout,.shell-timing){display:none!important}' +
      '.shell-row[data-fit]{column-gap:8px!important;padding-left:10px!important}.shell-row[data-fit] .shell-tools{column-gap:8px!important}' +
      '.shell-row[data-fit] .shell-tools .tier-btn{padding:0 9px!important}.shell-row[data-fit] .shell-tools .theme-chip{padding-left:var(--space-2)!important;padding-right:var(--space-2)!important}'
    const REPAIR = { 'probe.radio': JSON.stringify({ clockRepairAvailable: true }) }
    const widths = []
    for (let w = 1700; w >= 1100; w -= 40) widths.push(offMatrix(w, 800))
    /** One page on `view`, read at each of `sizes` (a real resize each time), with `css` planted first. */
    const read = async (view, sizes, storage, css = null) => {
      const page = await app.openPage(view, sizes[0], storage)
      const out = []
      try {
        if (!(await app.settle(page, TIMING))) return sizes.map((s) => [s, null])
        if (css) await style(page, css)
        for (const s of sizes) {
          await page.resize(s)
          const m = await app.settle(page, TIMING)
          out.push([s, m && (await page.activeView()) !== view ? null : m])
        }
      } finally {
        await page.close()
      }
      return out
    }
    /** What is wrong with one reading against its twin, as words. */
    const timingFaults = (m, twin, repair) => {
      const out = []
      const want = ['slot', 'chip', 'dt', ...(repair ? ['repair', 'note'] : [])]
      if (m.level < 2) { const gone = want.filter((k) => !m.inline[k]); if (gone.length) out.push(`not in the line: ${gone.join(', ')}`) }
      else if (!m.button) out.push(`level ${m.level} and the timing's button is not on screen`)
      if (m.level < 3 && (m.rowLines !== 1 || m.toolLines !== 1)) out.push(`level ${m.level} and the row is ${m.rowLines} line(s), its tools ${m.toolLines}`)
      if (m.pageSideways > 0) out.push(`the page scrolls sideways by ${m.pageSideways} px`)
      if (!m.stop || !twin.stop) out.push('no Stop TX in the row')
      else {
        if (Math.abs(m.stop[0] - twin.stop[0]) > 0.6) out.push(`Stop TX is at x ${m.stop[0]}, ${twin.stop[0]} with no timing`)
        if (m.stop[1] > twin.stop[1] + 0.6) out.push(`Stop TX is at y ${m.stop[1]}, pushed down from ${twin.stop[1]} with no timing`)
      }
      if (m.rowH > twin.rowH + 0.6) out.push(`the row is ${m.rowH} px tall, ${twin.rowH} with no timing`)
      return out
    }
    // In every language with Repair clock offered (the widest timing): the Logbook, a Hunt screen (the longest
    // sections) and Settings (no sections at all). All fourteen in English without it.
    const CASES = [...LOCALES.flatMap((loc) => ['logbook', 'needed', 'settings'].map((v) => [loc, v, true])), ...ROW_STOP.map((v) => ['en', v, false])]
    const SIZES = [...widths, LAPTOP, FHD, UWQHD]
    const jobs = CASES.map(([loc, view, repair]) => async () => {
      const st = { 'nexus.locale': loc, ...(repair ? REPAIR : {}) }
      // The sweep is pinned at 100 %; the three screens after it are at the app's own fit.
      const tip = [...(await read(view, widths, { ...st, ...PIN })), ...(await read(view, [LAPTOP, FHD, UWQHD], st))]
      const twin = [...(await read(view, widths, { ...st, ...PIN }, TWIN)), ...(await read(view, [LAPTOP, FHD, UWQHD], st, TWIN))]
      return [loc, view, repair, tip, twin]
    })
    let rows = 0
    const reached = new Set()
    for (const [loc, view, repair, tip, twin] of await pool(jobs, 4)) {
      // A size class is its own run: the area's word is drawn from lg up, so the row's needs change at the class's edge.
      let last = -1, lastVp = null
      const steps = []
      SIZES.forEach((s, i) => {
        const at = `${loc} ${view}${repair ? ', Repair clock offered,' : ''} at ${s.name}`
        const m = tip[i][1], t = twin[i][1]
        if (!m || !t) { never(`${at}: never drew`); return }
        rows++
        reached.add(m.level)
        if (i < widths.length) {
          if (m.vp !== lastVp) { last = -1; lastVp = m.vp }
          if (m.level < last) red(`${at}: the row's level fell from ${last} to ${m.level} as the window narrowed`)
          if (m.level !== last) steps.push(`${m.level} from ${s.w} (${m.vp})`)
          last = Math.max(last, m.level)
        }
        const faults = timingFaults(m, t, repair)
        if (faults.length) red(`${at} [${m.vp}, level ${m.level}]: ${faults.join('; ')}`)
      })
      console.log(`shell-probe: TIMING ${loc} ${view}${repair ? ' +repair' : ''}, 1700 → 1100 px: level ${steps.join(', ')}`)
    }
    console.log(`shell-probe: TIMING ${rows} rows over ${CASES.length} cases × ${SIZES.length} sizes; levels reached: ${[...reached].sort().join(', ')}`)
    if (![0, 1, 2, 3].every((l) => reached.has(l))) red(`the sweep reached only level(s) ${[...reached].sort().join(', ')} of 0, 1, 2, 3 — it did not exercise the fold`)

    // The button opens all of it inside the window, at the tightest level, in every language; Esc gives the
    // keyboard back to the button.
    for (const [loc, res] of await pool(LOCALES.map((loc) => async () => {
      const page = await app.openPage('needed', offMatrix(1100, 800), { 'nexus.locale': loc, ...REPAIR, ...PIN })
      try {
        const m = await app.settle(page, TIMING)
        if (!m || !m.button) return [loc, { closed: m }]
        await page.evaluate(`document.querySelector('.shell-timing-btn').click()`)
        await sleep(150)
        const open = await page.evaluate(TIMING)
        await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
        await sleep(150)
        const after = await page.evaluate(TIMING)
        // Opened again with the keyboard on the button, then the window made 1 px wider: the row's fit is taken
        // again from its first level and climbs back to where it was. The panel must still be open, on the same
        // button, the keyboard still on it, and Esc must still close it.
        const MARK = `(() => { const b = document.querySelector('.shell-timing-btn'); return { same: !!b && b.dataset.probeMark === '1', focus: !!b && document.activeElement === b } })()`
        await page.evaluate(`(() => { const b = document.querySelector('.shell-timing-btn'); b.dataset.probeMark = '1'; b.focus(); b.click() })()`)
        await sleep(150)
        const before = await page.evaluate(TIMING)
        await page.resize(offMatrix(1101, 800))
        const nudged = await app.settle(page, TIMING)
        const kept = await page.evaluate(MARK)
        await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
        await sleep(150)
        return [loc, { closed: m, open, after, refit: { before, nudged, kept, after: await page.evaluate(TIMING), afterMark: await page.evaluate(MARK) } }]
      } finally {
        await page.close()
      }
    }), 4)) {
      const at = `${loc} needed at 1100 px, the timing's panel`
      if (!res.closed) { never(`${at}: never drew`); continue }
      if (!res.open) { red(`${at}: level ${res.closed.level} and no button to open`); continue }
      const gone = res.open.panel ? Object.entries(res.open.panel).filter(([, ok]) => !ok).map(([k]) => k) : ['the panel']
      if (gone.length) red(`${at}: not on screen and on top in the open panel: ${gone.join(', ')}`)
      if (res.open.panelOverTx) red(`${at}: the open panel lies over the row's transmit buttons`)
      if (res.open.stop.join() !== res.closed.stop.join()) red(`${at}: Stop TX moved from ${res.closed.stop} to ${res.open.stop} when the panel opened`)
      if (res.after.panel || !res.after.focusOnButton) red(`${at}: after Esc the panel is ${res.after.panel ? 'still open' : 'closed'} and the keyboard is ${res.after.focusOnButton ? '' : 'not '}on the button`)
      const { before, nudged, kept, after, afterMark } = res.refit
      const atRefit = `${at} across a 1 px resize`
      if (!before?.panel) { red(`${atRefit}: the panel did not open again`); continue }
      if (!nudged) { never(`${atRefit}: the window never settled at 1101 px`); continue }
      if (nudged.level < 2) red(`${atRefit}: the timing unfolded (level ${before.level} → ${nudged.level}), so the check is vacuous`)
      const faults = [!nudged.panel && 'the panel shut', !kept.same && 'the button was drawn anew', !kept.focus && 'the keyboard left the button'].filter(Boolean)
      if (faults.length) red(`${atRefit} (level ${before.level} → ${nudged.level}): ${faults.join(', ')}`)
      if (after.panel || !after.focusOnButton || !afterMark.same) red(`${atRefit}: after Esc the panel is ${after.panel ? 'still open' : 'closed'} and the keyboard is ${after.focusOnButton ? '' : 'not '}on the ${afterMark.same ? '' : 'new '}button`)
    }

    // Below md the timing is not drawn on these screens (the top bar dropped it there too). Pinned at 100 %, so
    // the floor is the small size it is on a real screen (at the harness's fit it is zoomed out to md).
    const [[, small]] = await read('logbook', [BELOW_FLOOR], { ...REPAIR, ...PIN })
    if (!small || !['sm', 'xs'].includes(small.vp)) never(`logbook at the floor: ${small ? `drew at ${small.vp}, not below md` : 'never drew'}`)
    else if (small.button || Object.values(small.inline).some(Boolean)) red(`logbook at the floor [${small.vp}]: slot timing is drawn below md`)

    // CONTROL: the timing's button made 30em wide on a full row.
    const full = [offMatrix(1100, 800)]
    const [[, wide]] = await read('needed', full, { ...REPAIR, ...PIN }, '.shell-timing-btn{min-width:30em!important}')
    const [[, wideTwin]] = await read('needed', full, { ...REPAIR, ...PIN }, TWIN)
    const pushed = wide && wideTwin ? timingFaults(wide, wideTwin, true) : []
    console.log(`shell-probe: CONTROL the timing's button 30em wide at 1100 px: ${pushed.join('; ') || 'nothing wrong read'}`)
    if (!pushed.some((f) => f.includes('pushed down') || f.includes('px tall'))) { console.error('shell-probe: CONTROL FAILED — a 30em button on a full row did not read as pushing Stop TX; promise 5 cannot fail'); code = code || 1 }
    // CONTROL: DT taken out of a wide row.
    const [[, noDt]] = await read('logbook', [FHD], REPAIR, '.shell-row .dt-readout{display:none!important}')
    const [[, noDtTwin]] = await read('logbook', [FHD], REPAIR, TWIN)
    const missed = noDt && noDtTwin ? timingFaults(noDt, noDtTwin, true) : []
    console.log(`shell-probe: CONTROL DT hidden at ${FHD.name}: ${missed.join('; ') || 'nothing wrong read'}`)
    if (!missed.some((f) => f.includes('not in the line: dt'))) { console.error('shell-probe: CONTROL FAILED — a row without DT read as whole; promise 5 cannot fail'); code = code || 1 }
  }

  // ── 6. FT's countdown (#603) ───────────────────────────────────────────────────────────────────────────────────
  if (want('ftcount')) {
    /** FT's bars as drawn: every box of the global bar and the row, FT's own Stop TX, the row's fit. */
    const FTROW = `(() => {
      const d = document.documentElement, bar = document.querySelector('header.shell-bar'), row = document.querySelector('.shell-row')
      const z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
      const vwE = parseFloat(d.style.getPropertyValue('--vw-eff'))
      if (!bar || !row || !d.getAttribute('data-viewport') || !Number.isFinite(vwE) || Math.abs(vwE * z - innerWidth) > 1) return null
      const r1 = (v) => Math.round(v * 10) / 10
      const drawn = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(r1) }
      const inside = (e) => { const r = e.getBoundingClientRect(); return r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 }
      const onTop = (e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t != null && (t === e || e.contains(t)) }
      const lines = (el) => new Set([...el.children].filter(drawn).map((e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.height / 2) / (10 * z)) })).size
      const key = (e, i) => i + ':' + (e.className && typeof e.className === 'string' ? e.className.split(' ')[0] : e.tagName)
      const boxes = (el) => [...el.children].filter(drawn).map((e, i) => [key(e, i), box(e)])
      const tools = row.querySelector('.shell-tools'), count = tools?.querySelector(':scope > .slot-clock')
      // Split in the DOM's order, so the twin (the countdown there, not drawn) splits where the tip does.
      const all = tools ? [...tools.children] : [], cut = count ? all.indexOf(count) : all.length
      const named = (els) => els.filter(drawn).map((e) => [e.className.split(' ')[0], box(e)])
      const digits = count?.querySelector('.slot-count')
      const stop = [...document.querySelectorAll('[data-stop-control="stop-tx"]')].find((e) => !e.closest('.shell-row') && drawn(e))
      return { vp: d.getAttribute('data-viewport'), fit: Number(row.dataset.fit), boardsFolded: row.hasAttribute('data-boards-folded'), gear: !!row.querySelector('.shell-gear'),
        rowLines: lines(row), toolLines: tools ? lines(tools) : 0, rowH: r1(row.getBoundingClientRect().height / z),
        count: drawn(count) ? { inside: inside(count), onTop: onTop(count), px: r1(parseFloat(getComputedStyle(digits).fontSize) / parseFloat(getComputedStyle(digits).getPropertyValue('--text-scale') || '1')) } : null,
        bar: boxes(bar), sections: boxes(row.querySelector('.shell-sections')),
        left: named(all.slice(0, cut)), right: named(all.slice(cut + 1)),
        stop: stop ? box(stop) : null }
    })()`
    const NO_COUNT = '.shell-row .shell-tools > .slot-clock{display:none!important}'
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 0.6)
    /** What is wrong with one reading against its twin (the countdown not drawn), as words. */
    const ftFaults = (m, t) => {
      const out = []
      if (!m.count) out.push('no countdown in the row')
      else {
        if (!m.count.inside || !m.count.onTop) out.push(`the countdown is ${m.count.inside ? 'covered' : 'not wholly on screen'}`)
        if (m.count.px < 14.5) out.push(`the countdown's digits are ${m.count.px} px, not 1.25.1's 15`)
      }
      if (m.rowLines !== 1 || m.toolLines !== 1) out.push(`the row is ${m.rowLines} line(s), its tools ${m.toolLines}`)
      if (m.rowH !== t.rowH) out.push(`the row is ${m.rowH} px tall, ${t.rowH} without the countdown`)
      // The row's own folds may be what the countdown costs (printed, not red); a fold undone by it would be a fault.
      if (m.fit < t.fit || (t.boardsFolded && !m.boardsFolded)) out.push(`the row folds less with the countdown than without (level ${m.fit} against ${t.fit})`)
      const folded = m.fit !== t.fit || m.boardsFolded !== t.boardsFolded
      const same = (name, a, b, cmp) => {
        if (a.length !== b.length || a.some(([k], i) => k !== b[i][0])) { out.push(`${name}: ${a.map(([k]) => k).join(',')} against ${b.map(([k]) => k).join(',')} without the countdown`); return }
        a.forEach(([k, r], i) => { if (!cmp(r, b[i][1])) out.push(`${name}: ${k} at ${r} against ${b[i][1]} without the countdown`) })
      }
      same('the global bar', m.bar, t.bar, near)
      if (!folded) {
        same('the sections', m.sections, t.sections, near)
        same('the tools right of the countdown', m.right, t.right, near)
        same('the tools left of it', m.left, t.left, (a, b) => Math.abs(a[1] - b[1]) <= 0.6 && Math.abs(a[2] - b[2]) <= 0.6 && Math.abs(a[3] - b[3]) <= 0.6)
      }
      if (!m.stop || !t.stop) out.push('no FT Stop TX on screen')
      else if (!near(m.stop, t.stop)) out.push(`FT's Stop TX at ${m.stop} against ${t.stop} without the countdown`)
      return out
    }
    /** One page on FT, read at each of `sizes`, with `css` planted first. */
    const read = async (sizes, storage, css = null) => {
      const page = await app.openPage('operate', sizes[0], storage)
      const out = []
      try {
        if (!(await app.settle(page, FTROW))) return sizes.map(() => null)
        if (css) await style(page, css)
        for (const s of sizes) {
          await page.resize(s)
          const m = await app.settle(page, FTROW)
          out.push(m && (await page.activeView()) === 'operate' ? m : null)
        }
      } finally {
        await page.close()
      }
      return out
    }
    const CASES = [[[LAPTOP], {}, '1366×768 at its fit'], [[LAPTOP], PIN, '1366 px, pinned at 100 %'], [[FHD, UWQHD], {}, '']]
    const jobs = LOCALES.flatMap((loc) => CASES.map(([sizes, st, name]) => async () => {
      const storage = { 'nexus.locale': loc, ...st }
      return [loc, sizes, name, await read(sizes, storage), await read(sizes, storage, NO_COUNT)]
    }))
    let rows = 0
    const costs = []
    for (const [loc, sizes, name, tip, twin] of await pool(jobs, 4)) {
      sizes.forEach((s, i) => {
        const at = `${loc} operate at ${name || s.name}`
        const m = tip[i], t = twin[i]
        if (!m || !t) { never(`${at}: never drew`); return }
        rows++
        const cost = [m.gear !== t.gear && 'the gear into Help', m.boardsFolded !== t.boardsFolded && 'the board segments into its menu'].filter(Boolean)
        if (cost.length) costs.push(`${loc} at ${name || s.name}: ${cost.join(', ')}`)
        const f = ftFaults(m, t)
        if (f.length) red(`${at} [${m.vp}, level ${m.fit}]: ${f.join('; ')}`)
      })
    }
    console.log(`shell-probe: FTCOUNT ${rows} rows (${LOCALES.length} languages × 4 windows); what the countdown cost the row's folds: ${costs.join('; ') || 'nothing'}`)
    // CONTROL: the countdown 30em wide at the floor must move something else.
    const [wide] = await read([LAPTOP], {}, '.shell-row .shell-tools > .slot-clock{min-width:30em!important}')
    const [wideTwin] = await read([LAPTOP], {}, NO_COUNT)
    const moved = wide && wideTwin ? ftFaults(wide, wideTwin) : []
    console.log(`shell-probe: CONTROL FT's countdown 30em wide at ${LAPTOP.name}: ${moved.join('; ') || 'nothing wrong read'}`)
    if (!moved.length) { console.error('shell-probe: CONTROL FAILED — a 30em countdown on FT\'s row read as moving nothing; promise 6 cannot fail'); code = code || 1 }
  }

  // ── 7. the bars hold still ─────────────────────────────────────────────────────────────────────────────────────
  if (want('still')) {
    const size = (w) => offMatrix(w, 800)
    const LEVEL = `(() => { const r = document.querySelector('.shell-row'); return r?.querySelector('.op-controls') ? Number(r.dataset.fit) : null })()`
    /** How many times the row's and the bar's level changed over 400 ms. */
    const CHANGES = `new Promise((done) => {
      const seen = { row: 0, bar: 0 }
      const watch = (k, e) => { const o = new MutationObserver((m) => { seen[k] += m.length }); o.observe(e, { attributes: true, attributeFilter: ['data-fit'] }); return o }
      const on = [watch('row', document.querySelector('.shell-row')), watch('bar', document.querySelector('.shell-bar'))]
      setTimeout(() => { on.forEach((o) => o.disconnect()); done(seen) }, 400)
    })`
    /** The changes that do not stop: one late re-fit on a slow machine is over by the second reading. */
    const endless = async (page) => {
      await sleep(400)
      const first = await page.evaluate(CHANGES)
      if (!first.row && !first.bar) return null
      await sleep(600)
      const again = await page.evaluate(CHANGES)
      return again.row || again.bar ? again : null
    }
    const section = (page, id) => page.evaluate(`document.querySelector('[data-section="${id}"]').click()`)
    const ANIMATED = '.shell-row .theme-chip,.shell-row .tier-btn{transition-property:all!important}'
    const CASES = [['ja', 'logbook', 'awards'], ['ru', 'needed', 'spots']]
    for (const r of await pool(CASES.map(([loc, view, other]) => async () => {
      const storage = { 'nexus.locale': loc, 'probe.radio': JSON.stringify({ clockRepairAvailable: true }), ...PIN }
      // Where the tightest level begins, with nothing easing: the edge moves with the machine's fonts.
      let lo = 1100, hi = 1700
      const still = await app.openPage(view, size(lo), storage)
      try {
        if ((await app.settle(still, LEVEL)) == null) return { loc, view, drew: false }
        await style(still, '*{transition:none!important}')
        const tight = async (w) => { await still.resize(size(w)); return (await app.settle(still, LEVEL)) >= 3 }
        if (!(await tight(lo)) || (await tight(hi))) return { loc, view, drew: true, edge: null }
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (await tight(mid)) lo = mid; else hi = mid }
      } finally {
        await still.close()
      }
      const page = await app.openPage(view, size(lo - 60), storage)
      try {
        if ((await app.settle(page, LEVEL)) == null) return { loc, view, drew: false }
        const loops = []
        let checked = 0
        for (let w = lo - 16; w <= lo + 2; w++) {
          await page.resize(size(w))
          let m = await endless(page)
          checked++
          if (m) loops.push(`${w} px (row ${m.row}, bar ${m.bar} in 0.4 s)`)
          if (m || (lo - w) % 5) continue
          await section(page, other)
          await sleep(400)
          await section(page, view)
          m = await endless(page)
          checked++
          if (m) loops.push(`${w} px, back from ${other} (row ${m.row}, bar ${m.bar} in 0.4 s)`)
        }
        // CONTROL: the buttons easing every property, over the same widths until it is seen.
        await style(page, ANIMATED)
        let control = null
        for (let w = lo - 16; w <= lo && !control; w += 2) { await page.resize(size(w)); control = await endless(page) }
        return { loc, view, drew: true, edge: lo, loops, checked, control }
      } finally {
        await page.close()
      }
    }), 2)) {
      const at = `${r.loc} ${r.view}, Repair clock offered`
      if (!r.drew) { never(`${at}: never drew`); continue }
      if (r.edge == null) { red(`${at}: from 1100 to 1700 px the row's tightest level has no edge, so the check is vacuous`); continue }
      console.log(`shell-probe: STILL ${at}: the tightest level up to ${r.edge} px; ${r.checked} readings from ${r.edge - 16} to ${r.edge + 2} px, ${r.loops.length} never settled; CONTROL every property easing: ${r.control ? `row ${r.control.row} changes in 0.4 s` : 'still'}`)
      if (r.loops.length) red(`${at}: the fold level never settles at ${r.loops.join('; ')}`)
      if (!r.control) { console.error(`shell-probe: CONTROL FAILED — ${at}: with the buttons easing every property the level never flipped; promise 7 cannot fail`); code = code || 1 }
    }
  }

  // ── 8. the LOG tag folds nothing away ──────────────────────────────────────────────────────────────────────────
  if (want('logtag')) {
    const LOCS = (process.env.LOGTAG_LOCALES ?? 'en,fr,ru').split(',')
    const TAGGED = { 'probe.ownLogbook': 'EVENT-2026-DX-15' }
    const READ = `(() => { const m = ${NAV}
      if (!m) return null
      const box = (e) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map((v) => Math.round(v * 10) / 10) }
      const tag = document.querySelector('.shell-bar > .shell-logtag, .shell-logline'), log = tag?.querySelector('.shell-logtag-tag') ?? tag, lane = document.querySelector('.shell-bar > .status-lane')
      const inWindow = (q) => q.width > 0 && q.left >= -0.5 && q.right <= innerWidth + 0.5 && q.top >= -0.5
      return { ...m, stops: [...document.querySelectorAll('.op-btn.stop')].filter((b) => !b.closest('[hidden]') && b.getBoundingClientRect().width > 0).map(box),
        tag: tag && { box: box(tag), text: tag.textContent, log: (() => { const q = log.getBoundingClientRect(), b = tag.getBoundingClientRect(); return inWindow(q) && q.left >= b.left && q.right <= b.right + 0.5 })() },
        flag: !lane ? 'no status lane' : !lane.classList.contains('status-lane-keep') ? null : (() => { const q = lane.getBoundingClientRect(), min = parseFloat(getComputedStyle(lane).minWidth) * m.zoom
          return min > 0 && q.width >= min - 0.5 && inWindow(q) ? null : 'the status lane is ' + q.width + ' px, an alarm flag needs ' + min })() } })()`
    const SIZES = [LAPTOP, BELOW_FLOOR]
    const read = async (view, storage, css) => {
      const page = await app.openPage(view, SIZES[0], storage)
      try {
        const out = []
        // The profile's name comes after the first paint.
        for (let i = 0; storage['probe.ownLogbook'] && i < 80 && !(await page.evaluate(`!!document.querySelector('.shell-logtag, .shell-logline')`)); i++) await sleep(250)
        if (css) await style(page, css) // the page is drawn by now, so it has a head
        for (const s of SIZES) { await page.resize(s); out.push(await app.settle(page, READ)) }
        return out
      } finally {
        await page.close()
      }
    }
    const faults = (off, on) => {
      const out = []
      if (off.tag) out.push('the station’s own window has the tag')
      if (!on.tag) return ['no LOG tag in the bar']
      if (!on.tag.log) out.push(`LOG is cut (the tag ${on.tag.box[2]} px)`)
      if (!on.stops.length || JSON.stringify(on.stops) !== JSON.stringify(off.stops)) out.push(`Stop TX moved ${JSON.stringify(off.stops)} → ${JSON.stringify(on.stops)}`)
      if (on.barH !== off.barH || on.barLines !== off.barLines) out.push(`the bar went from ${off.barLines} line(s), ${off.barH} px to ${on.barLines}, ${on.barH} px`)
      if (on.mustMissing.length) out.push(`off screen: ${on.mustMissing.join(', ')}`)
      if (on.hidden.length || on.pastEdge > off.pastEdge) out.push(`hidden: ${on.hidden.join(', ')}; ${on.pastEdge} px past the edge`)
      if (on.flag) out.push(on.flag)
      return out
    }
    const jobs = LOCS.flatMap((loc) => ['operate', 'cw', 'logbook'].flatMap((view) => [['fit', {}], ['100 %', PIN], ['100 % and Larger text', { ...PIN, 'nexus-text-size': 'larger' }]].map(([scale, st]) => async () => {
      const base = { 'nexus.locale': loc, ...st }
      return [`${loc} ${view}, ${scale}`, await read(view, base), await read(view, { ...base, ...TAGGED })]
    })))
    for (const [name, off, on] of await pool(jobs, 4)) SIZES.forEach((s, i) => {
      const at = `the LOG tag, ${name} at ${s.name}`
      if (!off[i] || !on[i]) return never(`${at}: never drew`)
      for (const f of faults(off[i], on[i])) red(`${at} (fit ${off[i].fit} → ${on[i].fit}): ${f}`)
      console.log(`shell-probe: LOGTAG ${name} at ${s.name}: fit ${off[i].fit} → ${on[i].fit}, the tag ${on[i].tag?.box[2]} px, Stop TX ${JSON.stringify(on[i].stops)}`)
    })
    // CONTROL: LOG at a width of its own that the bar cannot fold for, in the line and under the call (where the last
    // level puts it), and, on FT, where the tag is in the line, a tag too narrow for LOG.
    for (const [what, view, css, says] of [['900 px wide', 'logbook', '.shell-logtag{flex:none!important;width:900px!important;min-width:900px!important;max-width:none!important}.shell-logline{width:900px!important}', 'the bar went'],
      ['held to 1em', 'operate', '.shell-logtag{min-width:0!important;max-width:1em!important}', 'LOG is cut']]) {
      const plain = await read(view, PIN), got = await read(view, { ...PIN, ...TAGGED }, css)
      const f = plain[0] && got[0] ? faults(plain[0], got[0]) : []
      console.log(`shell-probe: CONTROL the LOG tag ${what}: ${f.join('; ') || 'nothing wrong read'}`)
      if (!f.some((x) => x.startsWith(says))) { console.error(`shell-probe: CONTROL FAILED — the LOG tag ${what} read as harmless; promise 8 cannot fail`); code = code || 1 }
    }

    // The strip that says contacts from other programs are logged nowhere now.
    const STRIP = `(() => { const strip = document.querySelector('.own-log-warning')
      if (!strip) return null
      const whole = (q) => q.width > 0 && q.left >= -0.5 && q.right <= innerWidth + 0.5 && q.top >= -0.5 && q.bottom <= innerHeight + 0.5
      const onTop = (e) => { const q = e.getBoundingClientRect()
        return [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]].every(([x, y]) => e.contains(document.elementFromPoint(q.left + q.width * x, q.top + q.height * y))) }
      const stops = [...document.querySelectorAll('.op-btn.stop')].filter((b) => !b.closest('[hidden]') && b.getBoundingClientRect().width > 0)
      const out = []
      if (!whole(strip.getBoundingClientRect()) || !onTop(strip) || strip.scrollWidth > strip.clientWidth + 1) out.push('the sentence is not whole on screen')
      const hide = strip.querySelector('button')
      if (!hide || !whole(hide.getBoundingClientRect()) || !onTop(hide) || hide.scrollWidth > hide.clientWidth + 1) out.push('Hide is not whole on screen')
      if (!stops.length) out.push('Stop TX is not drawn')
      for (const b of stops) {
        if (!whole(b.getBoundingClientRect())) out.push('Stop TX is not whole in the window')
        else if (!onTop(b)) out.push('Stop TX is covered')
        if (b.disabled) out.push('Stop TX is disabled')
      }
      return { height: Math.round(strip.getBoundingClientRect().height), out } })()`
    const readStrip = async (view, storage, css) => {
      const page = await app.openPage(view, SIZES[0], { ...storage, ...TAGGED, 'probe.unloggedPort': '2239' })
      try {
        for (let i = 0; i < 80 && !(await page.evaluate(`!!document.querySelector('.own-log-warning')`)); i++) await sleep(250)
        if (css) await style(page, css)
        const out = []
        for (const s of SIZES) { await page.resize(s); out.push(await app.settle(page, STRIP)) }
        return out
      } finally {
        await page.close()
      }
    }
    const strips = LOCS.flatMap((loc) => ['operate', 'cw', 'phone', 'logbook'].flatMap((view) => [['fit', {}], ['100 % and Larger text', { ...PIN, 'nexus-text-size': 'larger' }]]
      .map(([scale, st]) => async () => [`${loc} ${view}, ${scale}`, await readStrip(view, { 'nexus.locale': loc, ...st })])))
    for (const [name, got] of await pool(strips, 4)) SIZES.forEach((s, i) => {
      const at = `the strip about contacts logged nowhere, ${name} at ${s.name}`
      if (!got[i]) return never(`${at}: never drew`)
      for (const f of got[i].out) red(`${at}: ${f}`)
      console.log(`shell-probe: STRIP ${name} at ${s.name}: ${got[i].height} px${got[i].out.length ? '' : ', Stop TX free'}`)
    })
    const [over] = await readStrip('operate', {}, '.own-log-warning{position:fixed!important;inset:0!important;z-index:2147483647!important}')
    console.log(`shell-probe: CONTROL the strip laid over the window: ${over?.out.join('; ') || 'nothing wrong read'}`)
    if (!over?.out.includes('Stop TX is covered')) { console.error('shell-probe: CONTROL FAILED — the strip over Stop TX read as harmless; promise 8 cannot fail'); code = code || 1 }
  }

  if (code === 0 && HALF) console.log(`shell-probe: this run is the half SHELL_PARTS=${HALF.join(',')}; the parts ${ALL_PARTS.filter((p) => !HALF.includes(p)).join(', ')} run in the other half`)
  if (code === 0 && HALF && !ONLY) console.log(`shell-probe: PASS (SHELL_PARTS=${HALF.join(',')}) — ${HALF.join(', ')} held, each with its controls caught`)
  else if (code === 0) console.log(`shell-probe: PASS${ONLY ? ` (${ONLY} only)` : ''} — navigation never scrolls at any matrix or spec screen; the bar and its row are one line at 1366 px in ${LOCALES.join(', ')}; a full bar gives way in its order; the second row's Stop TX is on screen, topmost and at the right end on the fourteen screens without a cockpit; the slot timing is on those screens from md up and never moves their Stop TX; the Dashboard switch never leaves the bar; FT's countdown is in its row and moves nothing but through the row's folds; the bars' fold level settles and stays; the ten controls are caught`)
  else console.error(`shell-probe: ${reds} red`)
  await sleep(50)
  process.exitCode = code
} finally {
  await app.stop()
}
