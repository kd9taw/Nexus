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
//      TX On/Off, the first of the four, is one box with either word, so the latch never moves its left edge.
//      (That it does not move with the radio's state or a status message is topbarnow's and topbar's.)
//   5. THE SLOT TIMING IS ON THE ELEVEN SCREENS, AND NEVER MOVES THEIR TRANSMIT BUTTONS. From md up the countdown, the
//      clock chip (with Repair clock when it is offered) and DT are in the second row, in the line or behind the one
//      button the row folds them into; the button opens all of it inside the window, over none of the transmit buttons. In each of the nine languages,
//      with Repair clock offered, narrowing a window from 1700 to 1100 px a step at a time (pinned at 100 %) and at the
//      laptop's fit, 1920×1080 and 3440×1440: within a size class the row's level never falls as the window narrows;
//      below its tightest level the row is one line; and at every width Stop TX stands where it stands in the
//      same window with no slot timing drawn (the twin: the timing hidden and the row's spacing at stock), or on a
//      line above that, never lower and never further left. Below md the timing is not drawn there.
//   6. AN AREA'S QUICK LIST COVERS NO TRANSMIT CONTROL AND MOVES NOTHING. On the Logbook and the Contest screen (the
//      row's four transmit buttons) and on FT, CW, RTTY and SSTV (a cockpit's own stops), at every matrix and spec
//      screen at the app's fit, and pinned at 100 % at the floor, the laptop and a 700 px window (xs): a real
//      pointer resting on each area with more than one section opens its list, wholly inside the window, with the
//      keyboard's focus where it was; the list lies over none of TX On/Off, Tune, Stop TX and Hold Tx; every stop
//      control on screen is where it was and is the topmost thing over its whole face (itself, or its mirror in the
//      stop layer exactly over it); neither bar changed size; and the pointer leaving closes it. From the keyboard:
//      ↓ on a focused area opens its list with focus on a section, and Esc closes it with focus back on the area.
//
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so instead of passing:
//   · the areas put in a box that scrolls sideways (promise 1 must name the hidden areas);
//   · the bar made wider than a 1366 px window by a planted block (promise 2 must see a second line);
//   · the second row cut to one clipped line packed to the left at the floor (promise 4 must lose Stop TX);
//   · TX On/Off with no floor under its two words (promise 4 must see its edge move with the latch);
//   · an area's list forced over the row's right end with the stop layer taken away (promise 6 must see it over the
//     transmit buttons and Stop TX no longer on top);
//   · the timing's button made 30em wide on a full row (promise 5 must see Stop TX pushed off its line), and DT taken
//     out of a wide row (promise 5 must name it missing).
//
// SHELL_ONLY=nav|languages|order|stop|timing|menus narrows a local run; SHELL_LOCALES=en,ru narrows the languages.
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
    // CONTROL: the row cut to one clipped line at the floor.
    const [[, c]] = await sweep('settings', [FLOOR], PIN, '.shell-row{flex-wrap:nowrap!important;justify-content:flex-start!important;overflow:hidden!important}.shell-row>*{flex:none!important}.shell-sections{min-width:60em!important}')
    const caught = c && (!c.stop || !c.stop.inside || c.stop.covered > 0)
    console.log(`shell-probe: CONTROL the row clipped to one line at the floor: ${c ? JSON.stringify(c.stop) : 'never drew'}`)
    if (!caught) { console.error('shell-probe: CONTROL FAILED — with the row clipped Stop TX still read as on screen; promise 4 cannot fail'); code = code || 1 }
  }

  // ── 5. the slot timing on the eleven screens ───────────────────────────────────────────────────────────────────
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
    // sections) and Settings (no sections at all). All eleven in English without it.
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
        return [loc, { closed: m, open, after: await page.evaluate(TIMING) }]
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
    }

    // Below md the timing is not drawn on these screens (the top bar dropped it there too). Pinned at 100 %, so
    // the floor is the small size it is on a real screen (at the harness's fit it is zoomed out to md).
    const [[, small]] = await read('logbook', [FLOOR], { ...REPAIR, ...PIN })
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

  // ── 6. the areas' quick lists ──────────────────────────────────────────────────────────────────────────────────
  if (want('menus')) {
    /** The page as it stands: the open list (if any), the row's transmit buttons, every stop control, the bars. */
    const MENUS = `(() => {
      const d = document.documentElement, bar = document.querySelector('header.shell-bar')
      const z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
      const vwE = parseFloat(d.style.getPropertyValue('--vw-eff'))
      if (!bar || !d.getAttribute('data-viewport') || !Number.isFinite(vwE) || Math.abs(vwE * z - innerWidth) > 1) return null
      const r1 = (v) => Math.round(v * 10) / 10
      const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(r1) }
      const drawn = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[hidden]') }
      const row = document.querySelector('.shell-row'), list = document.querySelector('.shell-area-menu[role="menu"]'), tx = row?.querySelector('.op-controls')
      const over = (a, b) => { const p = a.getBoundingClientRect(), q = b.getBoundingClientRect(); return p.left < q.right && p.right > q.left && p.top < q.bottom && p.bottom > q.top }
      // A stop control is on top where the topmost thing at a point is itself or its mirror in the stop layer.
      const stops = [...document.querySelectorAll('[data-stop-control]')].filter((e) => drawn(e) && !e.closest('.stop-layer')).map((e) => {
        const q = e.getBoundingClientRect()
        let covered = 0, mirrored = 0
        for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const x = q.left + q.width * (0.12 + 0.19 * i), y = q.top + q.height * (0.2 + 0.3 * j)
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
          const t = document.elementFromPoint(x, y)
          if (t && (t === e || e.contains(t))) continue
          if (t && t.closest('.stop-layer')) mirrored++
          else covered++ }
        return { what: e.getAttribute('data-stop-control'), box: box(e), covered, mirrored, underList: !!list && over(list, e) } })
      const lr = list?.getBoundingClientRect()
      return { vp: d.getAttribute('data-viewport'), areas: [...bar.querySelectorAll('.shell-areas > .shell-area[aria-haspopup="menu"]')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.area, x: r1(r.left + r.width / 2), y: r1(r.top + r.height / 2) } }),
        list: list ? { area: bar.querySelector('.shell-area[aria-expanded="true"]')?.dataset.area ?? null, items: list.querySelectorAll('[role="menuitem"]').length, box: box(list),
          inside: lr.left >= -0.5 && lr.top >= -0.5 && lr.right <= innerWidth + 0.5 && lr.bottom <= innerHeight + 0.5, overTx: !!tx && over(list, tx), overBar: lr.top < bar.getBoundingClientRect().bottom - 0.5 } : null,
        stops, bar: box(bar), row: row ? box(row) : null, tx: tx ? box(tx) : null,
        focus: document.activeElement ? (document.activeElement.className || document.activeElement.tagName).toString().split(' ')[0] + '|' + (document.activeElement.dataset?.area ?? document.activeElement.dataset?.section ?? '') : '' }
    })()`
    const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 0.6)
    const moveTo = (page, x, y) => page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, pointerType: 'mouse' })
    /** What is wrong with one open list against the page before it opened, as words. */
    const menuFaults = (m, rest, area) => {
      const out = []
      if (!m.list) return [`the ${area} list did not open`]
      if (m.list.area !== area) out.push(`the open list is ${m.list.area}'s`)
      if (m.list.items < 2) out.push(`${m.list.items} item(s) in the list`)
      if (!m.list.inside) out.push(`the list runs outside the window (${m.list.box})`)
      if (m.list.overBar) out.push('the list lies over the global bar')
      if (m.list.overTx) out.push(`the list (${m.list.box}) lies over the row's transmit buttons (${m.tx})`)
      if (m.focus !== rest.focus) out.push(`keyboard focus moved from ${rest.focus || 'nothing'} to ${m.focus}`)
      if (!same(m.bar, rest.bar) || (m.row && !same(m.row, rest.row))) out.push(`the bars changed size (${m.bar} / ${m.row}, were ${rest.bar} / ${rest.row})`)
      if (m.tx && !same(m.tx, rest.tx)) out.push(`the transmit buttons moved from ${rest.tx} to ${m.tx}`)
      if (m.stops.length !== rest.stops.length) out.push(`${m.stops.length} stop control(s) on screen, ${rest.stops.length} before`)
      m.stops.forEach((st, i) => {
        const was = rest.stops[i]
        if (was && !same(st.box, was.box)) out.push(`${st.what} moved from ${was.box} to ${st.box}`)
        if (st.covered) out.push(`${st.what} is covered at ${st.covered} of 15 points`)
      })
      return out
    }
    /** One page on `view`: at each size, the page at rest, then each area's list opened by a resting pointer. */
    const lists = async (view, sizes, storage, css = null) => {
      const page = await app.openPage(view, sizes[0], storage)
      const out = []
      try {
        if (!(await app.settle(page, MENUS))) return sizes.map((s) => [s, null])
        if (css) await style(page, css)
        for (const s of sizes) {
          await page.resize(s)
          await moveTo(page, 2, s.h - 2)
          const rest = await app.settle(page, MENUS)
          if (!rest || (await page.activeView()) !== view) { out.push([s, null]); continue }
          const opened = []
          for (const a of rest.areas) {
            await moveTo(page, a.x, a.y)
            await sleep(260)
            const m = await app.settle(page, MENUS, 12, 60)
            opened.push([a.id, m])
            // The pointer leaves: the list closes after its grace (asked for until it has, for up to 2 s on a loaded box).
            await moveTo(page, 2, s.h - 2)
            for (let i = 0; i < 20; i++) { await sleep(100); if (!(await page.evaluate(`!!document.querySelector('.shell-area-menu')`))) break }
          }
          out.push([s, { rest, opened, after: await page.evaluate(MENUS) }])
        }
      } finally {
        await page.close()
      }
      return out
    }
    const VIEWS = ['logbook', 'fieldDay', 'operate', 'cw', 'rtty', 'sstv']
    const XS = offMatrix(700, 800)
    const jobs = VIEWS.flatMap((v) => [['fit', {}, EVERY_SIZE], ['100 %', PIN, [XS, FLOOR, LAPTOP]]].map(([name, st, sizes]) => async () => [v, name, await lists(v, sizes, st)]))
    let rows = 0, mirrored = 0
    const tiers = new Set()
    for (const [view, scale, res] of await pool(jobs, 4)) {
      for (const [s, r] of res) {
        const at = `${view} at ${s.name} (${s.w}×${s.h}), ${scale}`
        if (!r) { never(`${at}: never drew`); continue }
        tiers.add(r.rest.vp)
        if (r.rest.areas.length < 4) red(`${at}: only ${r.rest.areas.length} area(s) have a list`)
        if (r.rest.stops.length === 0) red(`${at}: no stop control on screen`)
        for (const [area, m] of r.opened) {
          rows++
          const faults = m ? menuFaults(m, r.rest, area) : ['never read']
          if (faults.length) red(`${at} [${r.rest.vp}], ${area}: ${faults.join('; ')}`)
          if (m) mirrored += m.stops.filter((st) => st.mirrored > 0).length
        }
        if (r.after?.list) red(`${at}: a list is still open after the pointer left`)
      }
    }
    if (!tiers.has('xs') || !tiers.has('sm')) red(`the lists were opened at ${[...tiers].sort().join(' ')} only: the narrow windows, where the row's transmit buttons are nearest, were not reached`)
    console.log(`shell-probe: MENUS ${rows} lists opened by a resting pointer over ${VIEWS.length} screens (${[...tiers].sort().join(' ')}); a stop control stood under a list and was mirrored above it ${mirrored} time(s)`)

    // The keyboard: ↓ on a focused area opens its list with focus on a section; Esc closes it, focus back on the area.
    {
      const page = await app.openPage('logbook', FHD, {})
      try {
        if (!(await app.settle(page, MENUS))) never('logbook, the keyboard: never drew')
        else {
          await page.evaluate(`document.querySelector('.shell-area[data-area="log"]').focus(), 1`)
          const key = (k, code) => page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code }).then(() => page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code }))
          await key('ArrowDown', 40)
          await sleep(150)
          const open = await page.evaluate(MENUS)
          await key('Escape', 27)
          await sleep(150)
          const shut = await page.evaluate(MENUS)
          if (!open.list || open.list.area !== 'log' || !open.focus.startsWith('shell-area-item|logbook')) red(`logbook, the keyboard: ↓ on the Log area gave ${open.list ? `the ${open.list.area} list` : 'no list'} with focus on ${open.focus}`)
          if (shut.list || shut.focus !== 'shell-area|log') red(`logbook, the keyboard: after Esc the list is ${shut.list ? 'open' : 'closed'} and focus is on ${shut.focus}`)
        }
      } finally {
        await page.close()
      }
    }

    // CONTROL: the list forced over the row's right end, and the stop layer taken away.
    const [[, c]] = await lists('logbook', [FHD], PIN, '.shell-area-menu{left:auto!important;right:0!important;top:36px!important;min-height:120px}.stop-layer{display:none!important}')
    const cf = c ? c.opened.flatMap(([area, m]) => (m ? menuFaults(m, c.rest, area) : [])) : []
    console.log(`shell-probe: CONTROL a list forced over the row's right end with no stop layer: ${[...new Set(cf)].join('; ') || 'nothing wrong read'}`)
    if (!cf.some((f) => f.includes("lies over the row's transmit buttons")) || !cf.some((f) => f.includes('is covered at'))) { console.error('shell-probe: CONTROL FAILED — a list over the transmit buttons with no stop layer read as clear; promise 6 cannot fail'); code = code || 1 }
  }

  if (code === 0) console.log(`shell-probe: PASS${ONLY ? ` (${ONLY} only)` : ''} — navigation never scrolls at any matrix or spec screen; the bar and its row are one line at 1366 px in ${LOCALES.join(', ')}; a full bar gives way in its order; the second row's Stop TX is on screen, topmost and at the right end on the eleven screens without a cockpit; the slot timing is on those screens from md up and never moves their Stop TX; an area's quick list covers no transmit control and moves nothing; the seven controls are caught`)
  else console.error(`shell-probe: ${reds} red`)
  await sleep(50)
  process.exitCode = code
} finally {
  await app.stop()
}
