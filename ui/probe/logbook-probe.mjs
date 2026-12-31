// The Logbook's width and its column moves in real Chrome, for what jsdom cannot see:
// `scripts/browser-probe --desktop logbook`.
//
// The probe serves src/probe/logbook.tsx (the real Logbook in the app's `.app` > `main.layout single`, at
// the zoom the app picks for the window) at the representative screens (probe/sizes.mjs SAFETY_CORE: 1366×768 at
// 175 % and the comfort floor up, to 4K at 200 %) and asserts, at each:
//   · the Logbook's panel spans the content box of the window it is in — no gutter beside it wider than
//     the layout's own padding — and its table (with the docked card, where there is one) spans the panel;
//   · nothing scrolls sideways at the page: not the document, not the view's host, not the panel;
//   · with the default columns the table fits and does not scroll sideways; with every column the
//     chooser offers (`?cols=wide`) it is wider than the window, and it is the table's OWN scroller that
//     scrolls sideways, carrying the sticky header with the rows;
//   · a real mouse drag of the Notes header onto the Call header's left half puts Notes first, saves
//     that order, and sorts nothing; a press with no travel on Country then still sorts by Country.
//
//   · a row is as tall as its targets and its rule, no taller (33 px with the 32 px targets), and each target
//     is whole inside its own row;
//   · a row shows two buttons, ✎ Edit and ⋯, each a target of at least 32×32 px in the app's own px,
//     at least 24 px on screen at any zoom, at least 6 px apart, wholly inside its cell and the one
//     thing under its own centre; no row text is cut short without a tooltip to read it in full; the
//     callsign, date and time are never cut where the window is at least 1024 px of the app's own
//     width; nothing a click or a tap can reach in a row is invisible (a sweep across every row on
//     screen, every 4 px), and a real click on the empty end of the action cell and a real touch tap
//     on the middle of a row send the station nothing but the docked card's own READS of the contact it then
//     shows (CARD_READS, on a window wide enough for the full card in the dock: its history, the call's other
//     contacts and its path; never a write, an upload or a delete); the ⋯ menu, opened by a real click on the LAST row on screen, lies
//     wholly inside the window with 32 px items (scrolling inside itself where the window is too short for
//     them, its satellite item then reached with the wheel), its satellite submenu too, opening it sends nothing,
//     and Escape closes it with the keyboard back on the ⋯ — at 1366×768 at 175 %, 2560×1440 and 4K at 200 % at the
//     window's own zoom; 1366×768 at 175 % and unscaled at 100 %; 1366×768 at the OS's 125 % (1092 px, nearest the
//     1024 edge); 1366×768 at 150 %; 1920×1200 at 150 % (a 1280×800 window); and 1920×1080 at 100, 125 and 150 %;
//     in both themes;
//   · where the contact card docks, the table stands at exactly its useful width and the card takes the
//     rest of the row to the panel's edge; with no card the table spans the panel;
//   · at Normal and at Larger text, across the windows either side of where the card docks (1880 to 2560 px
//     at 100 %): a docked card is never under its least width and never squeezes the table under its useful
//     width, a window that holds both docks it, and one that does not keeps the table alone;
//   · the docked card's ✕ (#779): with the card scrolled to its end, the ✕ is wholly in the panel, at least
//     24 px, clear of the heading and the thing under its own centre; a real click on it takes the panel
//     away, gives the table the whole body and the row the keyboard, and sends the station nothing; a real
//     click on that row brings the panel back. On the short card and the full one, in English, German and
//     Russian, at Normal and Larger text; and at the comfort floor, where no card docks, there is no ✕.
//     Its CONTROL: the head let scroll away with the card (`?control=loosehead`), which must be caught;
//   · a 20,000-contact log renders only the rows in view (it stays virtualised), measured while
//     scrolling.
//
// THE CONTROL, run every time: at 1920×1080 the old centred measure put back on the panel
// (`?control=cap`). There the panel must come back NARROWER than the content box; if it does not, the
// width check cannot fail and the probe says so instead of passing. And the row sweep's own: the old
// 22 px row buttons put back (`?control=thin`), which the target-size check must catch by name, the row's
// padding put back round its buttons (`?control=padded`), which the row-height check must catch, and a row
// button hidden the way the old rows hid theirs (`?control=blind`), which the blind sweep must catch, and a row
// that sends a delete when it is clicked (`?control=clickasks`), which the click check must name. And the
// dock sweep's: the card's least width in the sheet put out of step with the dock decision
// (`?control=widecard`), which must squeeze the table beside the card and be caught.
//
//   · the Export tray at the comfort floor (1366×768 at the window's own zoom) in every language: the
//     "ADIF for" picker, its label and Export ADIF wholly in the window and each the thing under its own
//     centre, and each of the picker's two options whole in its box (#600). Its CONTROL: the picker
//     squeezed narrower than its options (`?control=narrowkind`), which must be caught;
//   · your own call at the same floor in every language: the tray's "made as" picker and the Filters
//     panel's My call picker list the log's calls whole, and Export ADIF carries the chosen call's count.
//     CONTROL: both squeezed (`?control=narrowcall`), which must be caught.
//   · Band and Mode in Log QSO at the same floor in every language (#765): the form opened with a real click,
//     each list as wide as its widest line, inside the form and the thing under its own centre; and by real keys,
//     with the list closed: a letter or digit goes to the next that starts with it (8: only 80m), ↓ and ↑ step, End is
//     Other…, whose box takes the keyboard; Enter there takes the typed band without logging the contact, Esc
//     there drops it, both with the keyboard back on the list; Tab goes on to Freq and Esc on the list closes the
//     form. Its CONTROLS: the lists squeezed (`?control=narrowlists`) and the same keys pressed with the keyboard
//     on the Grid box, both of which must be caught.
//
// LOGBOOK_PROBE_SHOTS=<dir> also saves a screenshot of each size of the sweep, and of its menu open.
//
// exit: 0 every size clear · 1 a red, or a control that could not fail · 2 the page never drew the table
import { createServer } from 'vite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FLOOR, FLOOR_125, LAPTOP, QHD, SAFETY_CORE, UHD_200, at as screenAt, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const SIZES = SAFETY_CORE
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** What the full card asks the station when the dock shows a contact (a wide window): each a read of that
 *  contact, none a change. A click or a tap on a row may send these and nothing else. */
const CARD_READS = new Set(['qso_history', 'ask_log', 'log_path_grades', 'contact_path_day'])
/** What the Logbook asks by itself every 5 s, whatever is clicked (the shared log's state,
 *  `useSharedLog`): it can fall into any click's window, and is none of the click's asking. */
const OWN_QUESTION = 'shared_log_overview'
/** The commands the page has sent that are neither the docked card's reads nor the Logbook's own question. */
const NOT_READS_LIST = `window.__calls().filter((c) => !${JSON.stringify([...CARD_READS, OWN_QUESTION])}.includes(c))`
const NOT_READS = `${NOT_READS_LIST}.length`

/** The view's boxes, in window px, and every sideways scroll that could be the page's or the table's. */
const MEASURE = `(() => {
  const main = document.querySelector('main.layout.single')
  const panel = main?.querySelector(':scope > .panel.log-view')
  const table = panel?.querySelector('.logbook-table')
  const scroll = table?.querySelector('.log-scroll')
  const head = table?.querySelector('.logbook-row.head')
  if (!main || !panel || !table || !scroll || !head || !table.querySelector('.logbook-row:not(.head):not(.placeholder)')) return null
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) } }
  const body = panel.querySelector(':scope > .log-body')
  const dock = body?.querySelector(':scope > .log-dock') ?? null
  const m = box(main), p = box(panel), t = box(table), b = box(body ?? table)
  const pad = parseFloat(getComputedStyle(main).paddingLeft) * z
  const side = (el) => el.scrollWidth > el.clientWidth + 1
  return {
    vp: document.documentElement.getAttribute('data-viewport') ?? 'UNSET',
    zoom: z,
    window: innerWidth,
    main: m, panel: p, table: t,
    pad: Math.round(pad),
    gutter: { left: p.left - m.left, right: m.right - p.right },
    // The table and the docked card share the body, which spans the panel; without a card the table does.
    tableInset: { left: b.left - p.left, right: p.right - b.right },
    docked: !!dock,
    body: b,
    dock: dock ? box(dock) : null,
    // The card's least width as the sheet resolves it (--log-dock-min, at this text size), and the gap
    // between table and card, in window px: what a window must hold beside the table for the card.
    dockMin: (() => {
      if (!body) return null
      const t = document.createElement('div')
      t.style.cssText = 'position:absolute;visibility:hidden;width:var(--log-dock-min)'
      body.appendChild(t)
      const w = t.getBoundingClientRect().width
      t.remove()
      return Math.round(w)
    })(),
    dockCssMin: dock ? Math.round(parseFloat(getComputedStyle(dock).minWidth) * z) : null,
    gap: body ? Math.round((parseFloat(getComputedStyle(body).columnGap) || 0) * z) : 0,
    rootFont: getComputedStyle(document.documentElement).fontSize,
    // The table's useful width as the Logbook set it, in window px.
    usefulPx: Math.round((parseFloat(table.style.getPropertyValue('--log-useful-w')) || 0) * z),
    panelMaxWidth: getComputedStyle(panel).maxWidth,
    pageSideways: document.scrollingElement.scrollWidth > innerWidth + 1,
    hostSideways: side(main),
    panelSideways: side(panel),
    tableSideways: side(scroll),
    tableOverflowX: getComputedStyle(scroll).overflowX,
    headers: [...head.querySelectorAll(':scope > [data-col]')].map((h) => h.dataset.col),
    sorted: [...head.querySelectorAll(':scope > [aria-sort]')].filter((h) => h.getAttribute('aria-sort') !== 'none').map((h) => h.dataset.col + ':' + h.getAttribute('aria-sort')),
    saved: window.__saved.map((s) => (s && s.order ? s.order.slice(0, 3).join(',') : JSON.stringify(s))),
  }
})()`

/** One row's controls and text, in the app's own px (window px ÷ zoom) and in window px. */
const ROW = `(() => {
  const table = document.querySelector('main.layout.single .logbook-table')
  const row = table?.querySelector('.logbook-row:not(.head):not(.placeholder)')
  const cell = row?.querySelector('.log-rowactions')
  if (!row || !cell) return null
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  const cr = cell.getBoundingClientRect()
  const rr = row.getBoundingClientRect()
  const ctrls = [...cell.children].map((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return {
      label: el.getAttribute('aria-label') || el.textContent,
      text: el.tagName === 'SELECT' ? el.options[0]?.textContent : el.textContent,
      left: r.left, right: r.right,
      w: +(r.width / z).toFixed(1), h: +(r.height / z).toFixed(1),
      screenW: +r.width.toFixed(1), screenH: +r.height.toFixed(1),
      inCell: r.left >= cr.left - 0.5 && r.right <= cr.right + 0.5 && r.top >= cr.top - 0.5 && r.bottom <= cr.bottom + 0.5,
      inRow: r.top >= rr.top - 0.5 && r.bottom <= rr.bottom + 0.5,
      inWindow: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
      hit: !!hit && (hit === el || el.contains(hit)),
    }
  })
  const gaps = ctrls.slice(1).map((c, i) => +((c.left - ctrls[i].right) / z).toFixed(1))
  // Text cut short: an element whose content is wider than its box, with no tooltip on it or on a
  // cell around it (the row's own "double-click to open" title does not count — it names no text).
  const cut = [...row.querySelectorAll('.log-cell, .log-cell *')]
    .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'hidden')
    .filter((el) => { const t = el.closest('[title]'); return !t || t === row || !t.getAttribute('title') })
    .map((el) => el.className + ': ' + el.textContent.slice(0, 40))
  return {
    vp: document.documentElement.getAttribute('data-viewport') ?? 'UNSET',
    zoom: z,
    rowH: +(row.getBoundingClientRect().height / z).toFixed(1),
    // A row with no day band (the first contact of a UTC day carries one above its cells, so the first row
    // is taller by the band): the first such row drawn, whose height is the row's own.
    cellsH: +(([...table.querySelectorAll('.logbook-row:not(.head):not(.placeholder)')].find((r) => !r.dataset.day) ?? row).getBoundingClientRect().height / z).toFixed(1),
    controls: ctrls.map(({ left, right, ...c }) => c),
    gaps,
    cut,
    tableSideways: table.querySelector('.log-scroll').scrollWidth > table.querySelector('.log-scroll').clientWidth + 1,
  }
})()`
/** The Country cells on screen, scrolled through the whole log: how many flags are drawn, each name that is cut
 *  though it would fit its cell with no flag beside it, each flag drawn in part, each name that starts right of the
 *  cells' left edge ("lead", their inner offset, is the least of them), the rows' heights (the day
 *  bands' own rows left out), and what the page asked the network for meanwhile. */
const FLAGS = `(async () => {
  performance.setResourceTimingBufferSize(5000)
  const before = performance.getEntriesByType('resource').length
  const s = document.querySelector('.log-scroll')
  const cutBy = [], partial = [], starts = [], undrawn = [], heights = new Set(), seen = new Set(), drawn = new Set()
  for (let i = 0; i < 200; i++) {
    for (const row of document.querySelectorAll('.logbook-row:not(.head):not(.placeholder)')) {
      if (!row.dataset.day) heights.add(Math.round(row.getBoundingClientRect().height * 10) / 10)
      const cell = row.querySelector('.log-country'), name = cell?.textContent
      if (!cell || seen.has(name)) continue
      seen.add(name)
      const all = document.createRange(); all.selectNodeContents(cell.querySelector('.flag-line-text') ?? cell.querySelector('button') ?? cell)
      starts.push([name, Math.round((all.getBoundingClientRect().left - cell.getBoundingClientRect().left) * 10) / 10])
      const mark = cell.querySelector('.flag-mark'), text = cell.querySelector('.flag-line-text')
      if (!mark) continue
      const r = document.createRange(); r.selectNodeContents(text)
      if (text.scrollWidth > text.clientWidth && r.getBoundingClientRect().width <= cell.getBoundingClientRect().width - 1) cutBy.push(name)
      const b = mark.getBoundingClientRect(), p = mark.querySelector('img').getBoundingClientRect()
      const whole = p.left >= b.left - 0.5 && p.right <= b.right + 0.5 && p.top >= b.top - 0.5 && p.bottom <= b.bottom + 0.5
      const gone = p.top >= b.bottom - 0.5
      if (whole && p.width > 4) drawn.add(name)
      else if (!gone) partial.push(name)
      else undrawn.push(name + ' ' + Math.round(cell.getBoundingClientRect().right - r.getBoundingClientRect().right))
    }
    const at = s.scrollTop
    s.scrollTop += s.clientHeight * 0.8
    await new Promise((ok) => setTimeout(ok, 30))
    if (s.scrollTop === at) break
  }
  // And back up: a row drawn again must ask for nothing.
  for (; s.scrollTop > 0; await new Promise((ok) => setTimeout(ok, 30))) s.scrollTop -= s.clientHeight * 0.8
  const asked = [...new Set(performance.getEntriesByType('resource').slice(before).map((e) => e.name).filter((n) => !n.startsWith('data:')))]
  const lead = Math.min(...starts.map(([, x]) => x))
  const indented = starts.filter(([, x]) => x - lead > 0.5).map(([n, x]) => n + ' by ' + (x - lead).toFixed(1) + ' px')
  return { names: seen.size, drawn: drawn.size, undrawn, cutBy, indented, partial, heights: [...heights], asked }
})()`
/** The row sweep: the window's own zoom at 1366×768 at 175 % and at the top, the app's 100 % at both ends of the
 *  floor screen, and 1366×768 at the OS's 125 % (1092 px, the row nearest the 1024 px edge of the call/date/time
 *  contract, scanFaults). The 150 % rows are the effective windows of the OS's (or, before the comfort-floor ceiling,
 *  the app's) 150 % on those screens: the row's buttons and menu must stay reachable there too. 1920×1080 also at the
 *  app's 125 %, its ceiling there. */
const WUXGA_150 = screenAt(1920, 1200, 150) // a 1280×800 window
const ROW_SIZES = [
  { ...BELOW_FLOOR, zoom: null }, { ...BELOW_FLOOR, zoom: 1 }, { ...FLOOR_125, zoom: 1 }, { ...LAPTOP, zoom: 1.5 },
  { ...FLOOR, zoom: 1 }, { ...WUXGA_150, zoom: 1 }, { ...WUXGA_150, zoom: 1.5 },
  { ...FHD, zoom: 1 }, { ...FHD, zoom: 1.25 }, { ...FHD, zoom: 1.5 }, { ...QHD, zoom: null }, { ...UHD_200, zoom: null },
]
/** What a whole screen of rows shows: the contacts wholly in view, whether the callsign, date and
 *  time are cut on any of them (and the width each column has, in window px), and every control a
 *  click or a tap reaches across each row on screen that cannot be seen. */
const SCAN = `(() => {
  const table = document.querySelector('main.layout.single .logbook-table')
  const scroll = table?.querySelector('.log-scroll')
  const head = table?.querySelector('.logbook-row.head')
  if (!scroll || !head) return null
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  const sr = scroll.getBoundingClientRect()
  const top = Math.max(sr.top, head.getBoundingClientRect().bottom)
  const bottom = Math.min(sr.bottom, innerHeight)
  const cols = [...head.querySelectorAll(':scope > [data-col]')].map((h) => h.dataset.col)
  const rows = [...table.querySelectorAll('.logbook-row:not(.head):not(.placeholder)')]
  const seen = rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= top - 1 && b.bottom <= bottom + 1 })
  const cut = {}
  for (const id of ['call', 'date', 'time']) {
    const i = cols.indexOf(id)
    if (i < 0) { cut[id] = null; continue }
    let n = 0, px = 0, sample = ''
    for (const r of seen) {
      const cell = r.querySelectorAll(':scope > .log-cell')[i]
      if (!cell) continue
      px = +cell.getBoundingClientRect().width.toFixed(1)
      sample = cell.textContent.trim()
      if ([cell, ...cell.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible')) n++
    }
    cut[id] = { cut: n, of: seen.length, screenPx: px, sample }
  }
  const blind = new Set()
  const CTRL = 'button, select, a[href], input, textarea, [role="button"], [role="menuitem"]'
  for (const r of seen) {
    const b = r.getBoundingClientRect()
    const y = b.top + b.height / 2
    for (let x = b.left + 1; x < b.right - 1; x += 4) {
      const c = document.elementFromPoint(x, y)?.closest(CTRL)
      if (!c) continue
      for (let a = c; a && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a)
        if (+cs.opacity === 0 || cs.visibility === 'hidden') { blind.add((c.getAttribute('aria-label') || c.textContent) + ' (' + (a === c ? 'itself' : a.className) + ')'); break }
      }
    }
  }
  const act = seen[0]?.querySelector('.log-rowactions')?.getBoundingClientRect()
  return {
    vp: document.documentElement.getAttribute('data-viewport') ?? 'UNSET', zoom: z,
    effWidth: Math.round(innerWidth / z),
    onScreen: seen.length, cut, blind: [...blind],
    actionsPx: act ? +(act.width / z).toFixed(1) : null,
  }
})()`
/** The ⋯ menu that is open, and its submenu if one is: their boxes against the window, the item
 *  heights in the app's px, and where the keyboard is. */
const MENU = `(() => {
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
  const menus = [...document.querySelectorAll('[role="menu"]')]
  return {
    menus: menus.map((m) => {
      const r = m.getBoundingClientRect()
      return {
        inWindow: r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
        box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)],
        items: [...m.querySelectorAll('[role="menuitem"]')].map((i) => ({ text: i.textContent, h: +(i.getBoundingClientRect().height / z).toFixed(1) })),
      }
    }),
    focus: document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || null,
  }
})()`
/** What one size of the sweep demands of a screen of rows (empty when clear). */
function scanFaults(m) {
  const out = []
  for (const b of m.blind) out.push(`clickable while invisible: ${b}`)
  // Below the supported floor (1024 px of the app's own width) nothing is promised but reach.
  if (m.effWidth >= 1024) {
    if (!m.onScreen) out.push('no contact wholly on screen')
    for (const [id, c] of Object.entries(m.cut)) if (c && c.cut) out.push(`${id} cut on ${c.cut} of ${c.of} rows on screen (${c.screenPx} px for "${c.sample}")`)
  }
  return out
}
/** The row's height against its targets: never shorter than the tallest (a target would be cut or would
 *  reach into the next row), never more than 2 px taller (the 1 px rule under it, and under a fractional zoom the row's edges snapped to
 *  whole screen px: 1.6 px at the 65 % the app fits itself to on the smallest screen). */
function rowHeightFaults(m) {
  const tallest = Math.max(...m.controls.map((c) => c.h))
  const out = []
  if (m.cellsH < tallest - 0.5) out.push(`the row is ${m.cellsH} px, shorter than its ${tallest} px targets`)
  if (m.cellsH > tallest + 2) out.push(`the row is ${m.cellsH} px, taller than its ${tallest} px targets and its rule`)
  return out
}
/** What the row sweep demands, as one list of reasons (empty when clear). */
function rowFaults(m) {
  const out = []
  for (const c of m.controls) {
    if (c.w < 32 || c.h < 32) out.push(`"${c.text}" is ${c.w}×${c.h} px, under 32×32`)
    if (c.screenW < 24 || c.screenH < 24) out.push(`"${c.text}" is ${c.screenW}×${c.screenH} on screen, under 24×24`)
    if (!c.inCell) out.push(`"${c.text}" is cut by its cell`)
    if (!c.inRow) out.push(`"${c.text}" reaches out of its own row`)
    // Off the window (the Logbook's own toolbar can fill a small window at a big zoom), nothing is
    // under its centre to ask; that is reported with the screen scan, not as a hit fault.
    if (c.inWindow && !c.hit) out.push(`"${c.text}" is not what is under its own centre`)
  }
  // THE ROW'S HEIGHT: its targets' height and its 1 px rule, no more (33 px with the 32 px targets, taller
  // only where the targets are: the zooms under 75 %, where they keep 24 px on screen). Read on a row with
  // no day band.
  for (const f of rowHeightFaults(m)) out.push(f)
  m.gaps.forEach((g, i) => { if (g < 6) out.push(`${g} px between "${m.controls[i].text}" and "${m.controls[i + 1].text}"`) })
  for (const c of m.cut) out.push(`row text cut short with no tooltip: ${c}`)
  if (m.tableSideways) out.push('the default table scrolls sideways')
  return out
}

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-logbook-probe-'))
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

async function open(size, query) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return r.exceptionDetails ? null : r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/logbook.html${query}` })
  // Settled: the table drawn, the size class published, two reads the same.
  let last = null
  for (let i = 0; i < 150; i++) {
    await sleep(100)
    const now = await evaluate(MEASURE)
    if (now && now.vp !== 'UNSET' && last && JSON.stringify(now) === JSON.stringify(last)) break
    last = now
  }
  const close = () => browser.call('Target.closeTarget', { targetId })
  const mouse = async (type, x, y) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
  /** The centre of header `id`, or a point `frac` across it. */
  const at = (id, frac = 0.5) =>
    evaluate(`(() => { const h = document.querySelector('.logbook-row.head > [data-col="${id}"]'); if (!h) return null; const r = h.getBoundingClientRect(); return { x: r.left + r.width * ${frac}, y: r.top + r.height / 2 } })()`)
  return { evaluate, close, mouse, at, call, first: last }
}

/** A real click on the empty end of the third row's action cell, then a real touch tap mid-row: where
 *  they landed (`spot`), and what they asked the station for (`asked`) until `wait` ms after the tap. */
async function clickAndTap(page, wait = 300) {
  const sent = (await page.evaluate(NOT_READS_LIST)).length
  const spot = await page.evaluate(`(() => {
    const rows = [...document.querySelectorAll('.logbook-row:not(.head):not(.placeholder)')]
    const cell = rows[2]?.querySelector('.log-rowactions')
    const first = cell?.firstElementChild
    if (!cell || !first) return null
    const c = cell.getBoundingClientRect(), f = first.getBoundingClientRect()
    const x = (c.left + f.left) / 2, y = c.top + c.height / 2
    if (y > innerHeight) return { below: true }
    const hit = document.elementFromPoint(x, y)
    // The tap lands mid-row: Chrome moves a tap that falls within a finger's width of a button
    // onto that button (touch adjustment), which is right for a VISIBLE one, so a tap beside ✎
    // edits. What must not happen is a tap on a blank part of the row doing anything.
    const r = rows[2].getBoundingClientRect()
    const tx = r.left + r.width / 2
    const tapHit = document.elementFromPoint(tx, y)
    return { x, y, tx, gap: +(f.left - c.left).toFixed(1), control: !!hit?.closest('button, select, [role="button"]') || !!tapHit?.closest('button, select, [role="button"]') }
  })()`)
  if (!spot || spot.below || spot.gap < 1) return { spot, asked: [] }
  await page.mouse('mouseMoved', spot.x, spot.y)
  await page.mouse('mousePressed', spot.x, spot.y)
  await page.mouse('mouseReleased', spot.x, spot.y)
  // Apart, so the two are not one double-click (which opens the contact card, as it should).
  await sleep(700)
  await page.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: spot.tx, y: spot.y }] })
  await page.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(wait)
  return { spot, asked: (await page.evaluate(NOT_READS_LIST)).slice(sent) }
}

let code = 0
const red = (msg) => {
  console.error(`logbook-probe: RED — ${msg}`)
  code = code || 1
}
/** The width checks: a gutter no wider than the layout's padding, the table across the panel. */
const widthOk = (m) => m.gutter.left <= m.pad + 2 && m.gutter.right <= m.pad + 2 && m.tableInset.left <= 2 && m.tableInset.right <= 2
/** The docked card's checks: the table at exactly its useful width (never wider while the card is
 *  there, never narrower so the card took a reading width from it), the card taking the rest of the
 *  body to its right edge; and with no card, the table across the whole body. */
const dockFaults = (m) => {
  const out = []
  if (m.docked) {
    if (m.table.width > m.usefulPx + 2) out.push(`the table is ${m.table.width} px, wider than its useful ${m.usefulPx} px, beside the card`)
    if (m.table.width < m.usefulPx - 2) out.push(`the table is ${m.table.width} px, narrower than its useful ${m.usefulPx} px: the card took a reading width`)
    if (Math.abs(m.dock.right - m.body.right) > 2) out.push(`the card ends ${m.body.right - m.dock.right} px short of the body: the surplus is not the card's`)
  } else if (Math.abs(m.table.width - m.body.width) > 2) out.push(`no card, yet the table (${m.table.width} px) does not span the body (${m.body.width} px)`)
  return out
}
/** The dock sweep's checks, on top of `dockFaults`: a docked card at no less than its least width; and
 *  where there is no card, a body with no room for one beside the table at its useful width (so the
 *  card is kept away only where it would not fit). Room is measured on the body, the card's own row; the
 *  decision keeps a margin for the panel's edges a little wider than this wrapper's (22 px at 100 %), so
 *  a card kept away is a fault only where the body holds it with DOCK_SLACK_PX to spare. */
const dockFitFaults = (m) => {
  const out = [...dockFaults(m)]
  if (m.dockMin === null || !(m.dockMin > 0)) out.push('the card\'s least width (--log-dock-min) does not resolve')
  else if (m.docked) {
    if (m.dock.width < m.dockMin - 2) out.push(`the card is ${m.dock.width} px, under its least ${m.dockMin} px`)
    if (Math.abs(m.dockCssMin - m.dockMin) > 2) out.push(`the card's min-width (${m.dockCssMin} px) is not its least width (${m.dockMin} px)`)
  } else if (m.body.width - m.usefulPx - m.gap >= m.dockMin + DOCK_SLACK_PX) out.push(`no card, yet the body (${m.body.width} px) holds the table at ${m.usefulPx} px and the card at ${m.dockMin} px`)
  return out
}
const DOCK_SLACK_PX = 30
/** A picker measured in the page: its box and its label's against the window, the thing under its centre, and
 *  its width against the width the same picker takes with nothing capping it. */
const PICKER = `((sel) => {
  const free = sel.cloneNode(true)
  for (const [k, v] of [['position', 'absolute'], ['visibility', 'hidden'], ['max-width', 'none'], ['min-width', '0'], ['width', 'auto'], ['flex', 'none']]) free.style.setProperty(k, v, 'important')
  sel.parentElement.appendChild(free)
  const need = free.getBoundingClientRect().width
  free.remove()
  const r = sel.getBoundingClientRect()
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return {
    need: +need.toFixed(1), has: +r.width.toFixed(1), whole: r.width >= need - 0.5,
    widest: [...sel.options].map((o) => o.textContent).sort((a, b) => b.length - a.length)[0],
    inWindow: r.width > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
    onTop: hit === sel, box: [r.left, r.top, r.right, r.bottom].map(Math.round),
  }
})`
/** LOG QSO'S BAND AND MODE LISTS: the form opened with a real click, both lists measured, then `keys` pressed as an
 *  operator without a mouse presses them, from `from` (a selector). What the Band list held after each. */
const FORM_LISTS = `(() => {
  const form = document.querySelector('.logbook-form')
  const [band, mode] = form ? [...form.querySelectorAll('option[value="__other__"]')].map((o) => o.parentElement) : []
  if (!band || !mode) return null
  const boxOf = ${PICKER}
  const f = form.getBoundingClientRect()
  const inForm = (el) => { const r = el.getBoundingClientRect(); return r.left >= f.left - 0.5 && r.right <= f.right + 0.5 }
  return { band: { ...boxOf(band), inForm: inForm(band), lines: band.options.length }, mode: { ...boxOf(mode), inForm: inForm(mode), lines: mode.options.length } }
})()`
const BAND_NOW = `(() => {
  const form = document.querySelector('.logbook-form')
  if (!form) return 'no form'
  const el = form.querySelectorAll('.logbook-field')[2].querySelector('select, input')
  return el.tagName + ' ' + el.value + (document.activeElement === el ? ' *' : '')
})()`
async function formLists(query, from = 'select', shot = '') {
  const page = await open(FLOOR, query)
  const openAt = await page.evaluate(`(() => { const b = [...document.querySelectorAll('.log-view button.export-btn:not(.log-group)')].at(-1); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  await page.mouse('mousePressed', openAt.x, openAt.y)
  await page.mouse('mouseReleased', openAt.x, openAt.y)
  await sleep(400)
  const m = await page.evaluate(FORM_LISTS)
  if (!m) return { page, m, steps: [] }
  const press = async (key, text) => {
    const code = { Enter: 13, Escape: 27, Tab: 9, End: 35, ArrowDown: 40, ArrowUp: 38 }[key] ?? key.charCodeAt(0)
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: code, ...(text ? { text } : {}) })
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code })
    await sleep(150)
    return page.evaluate(BAND_NOW)
  }
  await page.evaluate(`document.querySelector('.logbook-form').querySelectorAll('.logbook-field')[${from === 'select' ? 2 : 1}].querySelector('select, input').focus()`)
  const sent = await page.evaluate('window.__calls().length')
  const steps = [await press('8', '8'), await press('ArrowDown'), await press('ArrowUp'), await press('End')]
  await page.call('Input.insertText', { text: '13cm' })
  steps.push(await press('Enter', '\r'), await press('End'))
  await page.call('Input.insertText', { text: '9' })
  steps.push(await press('Escape'), await press('Tab'))
  const next = await page.evaluate(`document.activeElement === document.querySelector('.logbook-form').querySelectorAll('.logbook-field')[3].querySelector('input')`)
  const logged = await page.evaluate(`window.__calls().slice(${sent}).includes('log_qso')`)
  await page.evaluate(`document.querySelector('.logbook-form').querySelectorAll('.logbook-field')[2].querySelector('select, input').focus()`)
  if (shot) {
    const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
    await writeFile(shot, Buffer.from(data, 'base64'))
  }
  steps.push(await press('Escape'))
  return { page, m, steps, next, logged }
}
const LIST_STEPS = ['SELECT 80m *', 'SELECT 60m *', 'SELECT 80m *', 'INPUT  *', 'SELECT 13cm *', 'INPUT  *', 'SELECT 13cm *', 'SELECT 13cm', 'no form']
const listFaults = ({ m, steps, next, logged }) => {
  if (!m) return ['Log QSO offers no Band and Mode lists']
  const out = []
  for (const [name, b] of [['Band', m.band], ['Mode', m.mode]]) {
    if (!b.whole) out.push(`${name}'s options need ${b.need} px and the list has ${b.has}`)
    if (!b.inWindow || !b.inForm || !b.onTop) out.push(`${name} is ${b.inWindow ? '' : 'not wholly in the window '}${b.inForm ? '' : 'outside the form '}${b.onTop ? '' : 'covered'}`)
  }
  LIST_STEPS.forEach((want, i) => { if (steps[i] !== want) out.push(`key ${i + 1}: Band is "${steps[i]}", not "${want}"`) })
  if (!next) out.push('Tab does not go on to Freq')
  if (logged) out.push('a key pressed in the list logged a contact')
  return out
}
/** THE EXPORT TRAY: opened (each toolbar group in turn until the export's date boxes are drawn — the
 *  groups' names are in the page's language), then the ADIF-for picker, its label and Export ADIF measured:
 *  each box against the window, the thing under each centre, and the picker's width against the width it
 *  takes with nothing capping it. */
const EXPORT_TRAY = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  for (const g of document.querySelectorAll('button.log-group')) {
    if (document.querySelector('.log-export-date')) break
    if (g.getAttribute('aria-expanded') !== 'true') g.click()
    await wait(150)
  }
  const sel = document.querySelector('option[value="otherLogger"]')?.parentElement
  if (!sel) return { picker: false }
  const label = sel.closest('label')
  const adif = label?.nextElementSibling
  // Your own call: its picker filled in, then a portable call chosen, so the export button carries its count.
  const mine = document.querySelector('.log-export-range option[value="none"]')?.parentElement
  const boxOf = ${PICKER}
  let madeAs = null
  if (mine) {
    const portable = [...mine.options].find((o) => o.value.endsWith('/P'))
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(mine, portable?.value ?? '')
    mine.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(150)
    madeAs = { ...boxOf(mine), count: /\\d+(?=\\D*$)/.exec(portable?.textContent ?? '')?.[0] ?? null }
  }
  // Whole options: the picker at least as wide as the same picker with nothing capping it (a copy, out of
  // the flow, every width limit lifted) — the width its widest option needs, as the browser draws it.
  const free = sel.cloneNode(true)
  for (const [k, v] of [['position', 'absolute'], ['visibility', 'hidden'], ['max-width', 'none'], ['min-width', '0'], ['width', 'auto'], ['flex', 'none']]) free.style.setProperty(k, v, 'important')
  sel.parentElement.appendChild(free)
  const need = free.getBoundingClientRect().width
  free.remove()
  const has = sel.getBoundingClientRect().width
  const widest = [...sel.options].map((o) => o.textContent).sort((a, b) => b.length - a.length)[0]
  const options = { widest, need: +need.toFixed(1), has: +has.toFixed(1), whole: has >= need - 0.5 }
  const box = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return {
      inWindow: r.width > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
      onTop: !!hit && (hit === el || el.contains(hit)),
      box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)],
    }
  }
  return {
    picker: true, options, madeAs,
    label: box(label?.querySelector('span')), select: box(sel),
    adif: box(adif), adifText: adif?.textContent ?? null,
    pageSideways: document.documentElement.scrollWidth > innerWidth + 1,
  }
})()`
/** What the export tray must be (empty when clear). */
const exportFaults = (t) => {
  if (!t) return ['the page never answered']
  if (!t.picker) return ['there is no "ADIF for" picker in the Export tray']
  const out = []
  if (!t.options.whole) out.push(`its options need ${t.options.need} px and the picker has ${t.options.has} px ("${t.options.widest}" is cut)`)
  for (const [name, b] of [['the picker\'s label', t.label], ['the picker', t.select], ['Export ADIF', t.adif]]) {
    if (!b) out.push(`${name} is missing`)
    else if (!b.inWindow) out.push(`${name} is not wholly in the window (${b.box.join(',')})`)
    else if (!b.onTop) out.push(`${name} is covered at its centre`)
  }
  out.push(...callFaults('made as', t.madeAs))
  if (t.madeAs && (!t.madeAs.count || !(t.adifText ?? '').includes(t.madeAs.count))) out.push(`Export ADIF reads "${t.adifText}", not the ${t.madeAs.count} contacts its call has`)
  if (t.pageSideways) out.push('the page scrolls sideways')
  return out
}
/** THE FILTERS PANEL'S My call picker: the panel opened, the picker scrolled to and measured as the export's is. */
const MY_CALL_FILTER = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  document.querySelector('.log-filter-chip[aria-expanded]')?.click()
  await wait(250)
  const sel = document.querySelector('.log-filter-panel option[value="none"]')?.parentElement
  if (!sel) return null
  sel.scrollIntoView({ block: 'nearest' })
  await wait(50)
  return { ...${PICKER}(sel), listed: [...sel.options].map((o) => o.textContent) }
})()`
/** What a picker of your own call must be (empty when clear). */
const callFaults = (name, p) => {
  if (!p) return [`there is no "${name}" picker with the calls of the log`]
  const out = []
  if (!p.whole) out.push(`"${name}": its options need ${p.need} px and the picker has ${p.has} px ("${p.widest}" is cut)`)
  if (!p.inWindow) out.push(`"${name}" is not wholly in the window (${p.box.join(',')})`)
  else if (!p.onTop) out.push(`"${name}" is covered at its centre`)
  return out
}
const EXPORT_LANGS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const DOCK_WINDOWS = [1880, 1906, 1920, 1960, 1978, 2000, 2560]
try {
  // THE DOCK SWEEP: Normal and Larger text, the windows either side of where the card docks at each.
  for (const text of ['normal', 'larger']) {
    let docks = 0
    for (const w of DOCK_WINDOWS) {
      const page = await open(screenAt(w, 1000, 100), `?zoom=1&text=${text}`)
      const m = page.first
      await page.close()
      if (!m) {
        console.error(`logbook-probe: the table never drew at ${w}×1000, ${text} text`)
        code = 2
        continue
      }
      console.log(`logbook-probe: dock sweep ${w}×1000 ${text} text (root ${m.rootFont}): docked ${m.docked} · table ${m.table.width}/${m.usefulPx} useful · card ${m.dock?.width ?? '-'}/${m.dockMin} least · body ${m.body.width}`)
      if (m.docked) docks++
      for (const f of dockFitFaults(m)) red(`${w}×1000, ${text} text: ${f}`)
    }
    if (!docks) red(`${text} text: the card docked at none of ${DOCK_WINDOWS.join(', ')} px — the sweep read no card`)
  }

  for (const size of SIZES) {
    // The default columns: the width, no sideways scroll anywhere, then a real drag and a real click.
    const page = await open(size, '')
    const m = page.first
    console.log(`logbook-probe: window ${size.name} default columns: ${JSON.stringify(m)}`)
    if (!m) {
      console.error(`logbook-probe: the table never drew at ${size.name}`)
      code = 2
      await page.close()
      continue
    }
    if (m.vp === 'UNSET') red(`${size.name}: the size class never landed — the reading is of no layout`)
    if (!widthOk(m)) red(`${size.name}: the panel does not span the window — gutters ${m.gutter.left}/${m.gutter.right} px against the layout's ${m.pad} px padding (max-width ${m.panelMaxWidth}), table inset ${m.tableInset.left}/${m.tableInset.right}`)
    if (m.pageSideways || m.hostSideways || m.panelSideways) red(`${size.name}: the page scrolls sideways (document ${m.pageSideways}, host ${m.hostSideways}, panel ${m.panelSideways})`)
    if (m.tableSideways) red(`${size.name}: the default table does not fit the window and scrolls sideways`)
    for (const f of dockFaults(m)) red(`${size.name}: ${f}`)

    const from = await page.at('notes')
    const onto = await page.at('call', 0.2)
    await page.mouse('mouseMoved', from.x, from.y)
    await page.mouse('mousePressed', from.x, from.y)
    for (let k = 1; k <= 8; k++) await page.mouse('mouseMoved', from.x + ((onto.x - from.x) * k) / 8, from.y)
    await page.mouse('mouseReleased', onto.x, onto.y)
    await sleep(400)
    const d = await page.evaluate(MEASURE)
    console.log(`logbook-probe: window ${size.name} after dragging Notes onto Call: headers ${d.headers.join(' ')} · sorted ${d.sorted.join(' ')} · saved ${d.saved.join(' | ')}`)
    if (d.headers[0] !== 'notes' || d.headers[1] !== 'call') red(`${size.name}: the drag did not put Notes first (${d.headers.slice(0, 3).join(' ')})`)
    if (d.saved.length !== 1 || d.saved[0] !== 'notes,call,country') red(`${size.name}: the drag saved ${JSON.stringify(d.saved)}, not one order starting Notes, Call, Country`)
    if (JSON.stringify(d.sorted) !== JSON.stringify(m.sorted)) red(`${size.name}: the drag changed the sort (${m.sorted.join(' ')} → ${d.sorted.join(' ')})`)
    const c = await page.at('country')
    await page.mouse('mouseMoved', c.x, c.y)
    await page.mouse('mousePressed', c.x, c.y)
    await page.mouse('mouseReleased', c.x + 2, c.y)
    await sleep(400)
    const s = await page.evaluate(MEASURE)
    if (!s.sorted.some((x) => x.startsWith('country:'))) red(`${size.name}: a click on Country no longer sorts (${s.sorted.join(' ')})`)
    if (s.saved.length !== 1) red(`${size.name}: the click saved a column choice`)
    await page.close()

    // Every column: wider than the window, so the TABLE scrolls sideways and the page does not.
    const wide = await open(size, '?cols=wide')
    const x = wide.first
    console.log(`logbook-probe: window ${size.name} every column: ${JSON.stringify(x)}`)
    if (!x) {
      console.error(`logbook-probe: the wide table never drew at ${size.name}`)
      code = 2
      await wide.close()
      continue
    }
    if (!widthOk(x)) red(`${size.name} wide: the panel does not span the window — gutters ${x.gutter.left}/${x.gutter.right} px`)
    for (const f of dockFaults(x)) red(`${size.name} wide: ${f}`)
    if (x.pageSideways || x.hostSideways || x.panelSideways) red(`${size.name} wide: the page scrolls sideways (document ${x.pageSideways}, host ${x.hostSideways}, panel ${x.panelSideways})`)
    if (!x.tableSideways || !['auto', 'scroll'].includes(x.tableOverflowX)) red(`${size.name} wide: the table's own scroller does not scroll sideways (overflow-x ${x.tableOverflowX}, overflowing ${x.tableSideways})`)
    const before = await wide.at('call')
    await wide.evaluate(`document.querySelector('.log-scroll').scrollLeft = 300`)
    await sleep(200)
    const after = await wide.at('call')
    if (!(before.x - after.x > 100)) red(`${size.name} wide: the header did not scroll sideways with the rows (${Math.round(before.x)} → ${Math.round(after.x)})`)
    await wide.close()
  }

  // THE ROW SWEEP: every size and zoom the operator runs, in both themes.
  const shots = process.env.LOGBOOK_PROBE_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  const shoot = async (page, name) => {
    if (!shots) return
    const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(shots, `${name}.png`), Buffer.from(data, 'base64'))
  }
  for (const size of ROW_SIZES) {
    const { zoom } = size
    for (const theme of ['dark', 'light']) {
      const page = await open(size, `?sat=1&theme=${theme}${zoom ? `&zoom=${zoom}` : ''}`)
      const tag = `${size.name} @ ${zoom ? Math.round(zoom * 100) + '%' : 'fit'} ${theme}`
      const m = await page.evaluate(ROW)
      console.log(`logbook-probe: rows ${tag}: ${JSON.stringify(m)}`)
      if (!m || m.vp === 'UNSET') red(`${tag}: no row to measure, or the size class never landed`)
      else for (const f of rowFaults(m)) red(`${tag}: ${f}`)
      const sc = await page.evaluate(SCAN)
      console.log(`logbook-probe: screen ${tag}: ${JSON.stringify(sc)}`)
      if (!sc) red(`${tag}: no screen of rows to scan`)
      else for (const f of scanFaults(sc)) red(`${tag}: ${f}`)
      const name = `${size.name.replace(/[^0-9a-z]+/gi, '-')}-${zoom ? Math.round(zoom * 100) : 'fit'}-${theme}`
      await shoot(page, name)

      // A real click on the empty end of the action cell, then a real touch tap mid-row: nothing is sent.
      const { spot, asked } = await clickAndTap(page)
      if (spot?.below) console.log(`logbook-probe: ${tag}: no row on screen to click (the toolbar fills the window)`)
      else if (!spot || spot.gap < 1) red(`${tag}: the action cell has no empty end to click (${JSON.stringify(spot)})`)
      else {
        if (spot.control) red(`${tag}: the empty end of the action cell, or the middle of the row, is a control`)
        if (asked.length) red(`${tag}: a click on the empty end of the action cell and a tap mid-row sent ${JSON.stringify(asked)}`)
      }

      // The ⋯ of the LAST row wholly on screen, opened by a real click: the menu must turn to stay
      // in the window. Then its satellite submenu, then Escape.
      const more = await page.evaluate(`(() => {
        const scroll = document.querySelector('main.layout.single .logbook-table .log-scroll').getBoundingClientRect()
        const bottom = Math.min(scroll.bottom, innerHeight)
        const all = [...document.querySelectorAll('.logbook-row:not(.head):not(.placeholder) .log-rowmore')]
        const b = all.filter((e) => e.getBoundingClientRect().bottom <= bottom).pop()
        if (!b) return null
        const r = b.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: b.getAttribute('aria-label') }
      })()`)
      if (!more && sc?.effWidth < 1024) console.log(`logbook-probe: ${tag}: no ⋯ on screen to open (the toolbar fills the window)`)
      else if (!more) red(`${tag}: no ⋯ on screen to open`)
      else {
        const before = await page.evaluate(NOT_READS)
        await page.mouse('mouseMoved', more.x, more.y)
        await page.mouse('mousePressed', more.x, more.y)
        await page.mouse('mouseReleased', more.x, more.y)
        await sleep(300)
        const open1 = await page.evaluate(MENU)
        console.log(`logbook-probe: menu ${tag}: ${JSON.stringify({ ...open1, menus: open1.menus.map((x) => ({ ...x, items: x.items.map((i) => `${i.text} ${i.h}`) })) })}`)
        if (open1.menus.length !== 1) red(`${tag}: a click on ${more.label} opened ${open1.menus.length} menus`)
        for (const mm of open1.menus) {
          if (!mm.inWindow) red(`${tag}: the ⋯ menu runs out of the window (${mm.box})`)
          for (const i of mm.items) if (i.h < 31.5) red(`${tag}: menu item "${i.text}" is ${i.h} px tall, under 32`)
        }
        await shoot(page, `${name}-menu`)
        // Where the window leaves the menu less room than its items, it scrolls inside itself
        // (`.log-rowmenu`): the satellite item is then reached as an operator reaches it, with the
        // wheel over the menu, and must come wholly into the menu's visible box before it is clicked.
        const SAT = `(() => {
          const i = [...document.querySelectorAll('[role="menuitem"][aria-haspopup="menu"]')].pop()
          if (!i) return null
          const r = i.getBoundingClientRect()
          const m = i.closest('[role="menu"]').getBoundingClientRect()
          return {
            x: r.left + r.width / 2, y: r.top + r.height / 2,
            seen: r.top >= m.top - 0.5 && r.bottom <= m.bottom + 0.5,
            menu: { x: (m.left + m.right) / 2, y: (m.top + m.bottom) / 2 },
          }
        })()`
        let sat = await page.evaluate(SAT)
        if (sat && !sat.seen) {
          await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: sat.menu.x, y: sat.menu.y, deltaX: 0, deltaY: 600 })
          await sleep(300)
          sat = await page.evaluate(SAT)
          console.log(`logbook-probe: ${tag}: the ⋯ menu scrolls inside itself; the wheel ${sat?.seen ? 'brought' : 'did NOT bring'} the satellite item into view`)
          if (sat && !sat.seen) red(`${tag}: the satellite item cannot be scrolled into the ⋯ menu's view`)
          await shoot(page, `${name}-menu-scrolled`)
        }
        if (!sat) red(`${tag}: the ⋯ menu has no satellite submenu`)
        else {
          await page.mouse('mouseMoved', sat.x, sat.y)
          await page.mouse('mousePressed', sat.x, sat.y)
          await page.mouse('mouseReleased', sat.x, sat.y)
          await sleep(300)
          const open2 = await page.evaluate(MENU)
          if (open2.menus.length !== 2) red(`${tag}: the satellite submenu did not open (${open2.menus.length} menus)`)
          for (const mm of open2.menus) if (!mm.inWindow) red(`${tag}: a menu runs out of the window with the submenu open (${mm.box})`)
        }
        if ((await page.evaluate(NOT_READS)) !== before) red(`${tag}: opening the ⋯ menu sent the station something`)
        for (let k = 0; k < 2; k++) {
          await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
          await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
          await sleep(200)
        }
        const shut = await page.evaluate(MENU)
        if (shut.menus.length) red(`${tag}: Escape left ${shut.menus.length} menu(s) open`)
        if (shut.focus !== more.label) red(`${tag}: after Escape the keyboard is on "${shut.focus}", not ${more.label}`)
      }
      await page.close()
    }
  }
  // A big log stays virtualised: only the rows in view (and the overscan) are in the page, however
  // far it scrolls.
  //
  // The scroll is 240 drawn frames, so how long it takes is the machine's frame time, never part of
  // the check: 34 ms a frame on four cores of the development box (8.2 s), more on a CI runner. It
  // used to be ONE Runtime.evaluate awaiting all 240, which browser-runtime.mjs ends after 10 s, so a
  // runner drawing slower than 42 ms a frame went red with "Browser command timed out" though the log
  // was virtualised (reproduced here on one core). So the page runs the scroll on its own and the
  // probe asks, in short calls, whether it has finished; two minutes is ample at any frame rate a
  // runner draws.
  const big = await open(FHD, '?n=20000&zoom=1')
  await big.evaluate(`(() => {
    window.__scroll = null
    const s = document.querySelector('.log-scroll')
    const frames = [], counts = []
    let last = performance.now(), i = 0
    const step = (now) => {
      frames.push(now - last); last = now
      counts.push(document.querySelectorAll('.logbook-row:not(.head)').length)
      s.scrollTop += 120
      if (++i < 240) requestAnimationFrame(step)
      else window.__scroll = { total: s.scrollHeight, maxRows: Math.max(...counts), meanFrameMs: +(frames.slice(1).reduce((a, b) => a + b, 0) / (frames.length - 1)).toFixed(1), maxFrameMs: +Math.max(...frames.slice(1)).toFixed(1) }
    }
    requestAnimationFrame(step)
    return true
  })()`)
  let perf = null
  for (const until = Date.now() + 120_000; !perf && Date.now() < until; ) {
    await sleep(250)
    perf = await big.evaluate('window.__scroll')
  }
  if (!perf) console.error('logbook-probe: the 20,000-contact scroll did not finish its 240 frames in two minutes')
  console.log(`logbook-probe: 20,000 contacts while scrolling: ${JSON.stringify(perf)}`)
  if (!perf || perf.maxRows > 80) red(`a 20,000-contact log rendered ${perf?.maxRows} rows at once — it is not virtualised`)
  await big.close()
  // THE COUNTRY FLAGS: a flag is drawn whole or not at all, cuts no country's name, moves none out of line, makes no row taller, and asks the
  // network for nothing.
  for (const size of [LAPTOP, FHD]) {
    const page = await open(size, '?n=400&flags=1&zoom=1')
    const f = await page.evaluate(FLAGS)
    console.log(`logbook-probe: country flags, window ${size.name}: ${JSON.stringify(f)}`)
    if (!f || f.drawn < 50) red(`${size.name}: only ${f?.drawn} country flags are drawn`)
    if (f?.cutBy.length) red(`${size.name}: a flag cuts the name of ${f.cutBy.join(', ')}`)
    if (f?.partial.length) red(`${size.name}: a flag is drawn in part for ${f.partial.join(', ')}`)
    if (f?.indented.length) red(`${size.name}: the Country names do not line up: ${f.indented.join(', ')}`)
    if (f && f.heights.length !== 1) red(`${size.name}: rows with and without a flag are ${f.heights.join(' / ')} px tall`)
    if (f?.asked.length) red(`${size.name}: scrolling the log asks the network for ${f.asked.slice(0, 3).join(', ')}`)
    await page.close()
  }
  const greedy = await open(LAPTOP, '?n=400&flags=1&zoom=1&control=greedyflag')
  const gf = await greedy.evaluate(FLAGS)
  console.log(`logbook-probe: CONTROL flags that always take their room, window ${LAPTOP.name}: ${gf?.cutBy.length} names cut`)
  if (!gf?.cutBy.length) {
    console.error('logbook-probe: CONTROL FAILED — flags that always take their room cut no name; the check cannot fail')
    code = code || 1
  }
  await greedy.close()
  const leading = await open(LAPTOP, '?n=400&flags=1&zoom=1&control=leadingflag')
  const lf = await leading.evaluate(FLAGS)
  console.log(`logbook-probe: CONTROL flags before their names, window ${LAPTOP.name}: ${lf?.indented.length} names out of line`)
  if (!lf?.indented.length) {
    console.error('logbook-probe: CONTROL FAILED — flags before their names move no name out of line; the check cannot fail')
    code = code || 1
  }
  await leading.close()
  const thin = await open(FHD, '?sat=1&zoom=1&control=thin')
  const tm = await thin.evaluate(ROW)
  console.log(`logbook-probe: CONTROL the old 22 px row buttons, window 1920×1080: ${JSON.stringify(tm?.controls?.map((c) => `${c.text} ${c.w}×${c.h}`))}`)
  if (!tm || rowFaults(tm).length === 0) {
    console.error('logbook-probe: CONTROL FAILED — with the old 22 px row buttons back the target-size check still passed; it cannot fail')
    code = code || 1
  }
  // The targets themselves, by name: the control must trip the SIZE check, not just any check.
  if (tm && !rowFaults(tm).some((f) => /under 32×32/.test(f))) {
    console.error('logbook-probe: CONTROL FAILED — the 22 px row buttons were not reported as under 32×32')
    code = code || 1
  }
  await thin.close()
  // The row height's control: the row's padding back round the buttons' cell (the 41 px row). The height
  // check must catch it, and the targets must still be whole there (it is the height that is wrong).
  const padded = await open(FHD, '?sat=1&zoom=1&control=padded')
  const pm = await padded.evaluate(ROW)
  console.log(`logbook-probe: CONTROL the row's padding back round its buttons, window 1920×1080: ${JSON.stringify(pm && { cellsH: pm.cellsH, controls: pm.controls.map((c) => `${c.text} ${c.w}×${c.h}`) })}`)
  if (!pm || rowHeightFaults(pm).length === 0) {
    console.error('logbook-probe: CONTROL FAILED — with the padding back round the buttons the row-height check still passed; it cannot fail')
    code = code || 1
  }
  await padded.close()

  const blindPage = await open(FHD, '?sat=1&zoom=1&control=blind')
  const bm = await blindPage.evaluate(SCAN)
  console.log(`logbook-probe: CONTROL a row button hidden as the old rows hid theirs, window 1920×1080: ${JSON.stringify(bm?.blind)}`)
  if (!bm || scanFaults(bm).length === 0) {
    console.error('logbook-probe: CONTROL FAILED — with a row button at opacity 0 the blind sweep still passed; it cannot fail')
    code = code || 1
  }
  await blindPage.close()

  // The click check's control: a row that sends a delete when it is clicked, watched for longer than the 5 s
  // between two of the Logbook's own questions. The check must name the click's and the tap's deletes, and
  // nothing else, although the Logbook asked its own question meanwhile.
  const asks = await open(FHD, '?sat=1&zoom=1&control=clickasks')
  const own = `window.__calls().filter((c) => c === '${OWN_QUESTION}').length`
  const ownBefore = await asks.evaluate(own)
  const { asked: caught } = await clickAndTap(asks, 5500)
  const ownAsked = (await asks.evaluate(own)) - ownBefore
  console.log(`logbook-probe: CONTROL a row that sends a delete when clicked, window 1920×1080: ${JSON.stringify({ caught, ownAsked })}`)
  if (JSON.stringify(caught) !== '["delete_qso","delete_qso"]' || ownAsked < 1) {
    console.error("logbook-probe: CONTROL FAILED — the click check did not name exactly the click's and the tap's deletes, or the Logbook did not ask its own question meanwhile")
    code = code || 1
  }
  await asks.close()

  // THE EXPORT TRAY at the comfort floor, in every language, then its control.
  for (const lang of EXPORT_LANGS) {
    const page = await open(FLOOR, `?lang=${lang}`)
    const t = await page.evaluate(EXPORT_TRAY)
    if (shots) {
      const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(shots, `export-tray-${lang}.png`), Buffer.from(data, 'base64'))
    }
    const f = await page.evaluate(MY_CALL_FILTER)
    if (shots) {
      const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(shots, `my-call-filter-${lang}.png`), Buffer.from(data, 'base64'))
    }
    await page.close()
    console.log(`logbook-probe: My call filter ${FLOOR.name} ${lang}: ${JSON.stringify(f)}`)
    for (const x of callFaults('My call', f)) red(`Filters, ${FLOOR.name}, ${lang}: ${x}`)
    if (f && f.listed.length !== 5) red(`Filters, ${FLOOR.name}, ${lang}: My call lists ${f.listed.join(' | ')}, not Any, the log's three calls and none recorded`)
    console.log(`logbook-probe: export tray ${FLOOR.name} ${lang}: ${JSON.stringify(t && { options: t.options, select: t.select, madeAs: t.madeAs, adif: t.adifText })}`)
    for (const f of exportFaults(t)) red(`export tray, ${FLOOR.name}, ${lang}: ${f}`)
  }
  const kindCtl = await open(FLOOR, '?lang=de&control=narrowkind')
  const kt = await kindCtl.evaluate(EXPORT_TRAY)
  await kindCtl.close()
  console.log(`logbook-probe: CONTROL the ADIF-for picker squeezed, ${FLOOR.name}: ${JSON.stringify(kt && kt.options)}`)
  if (!kt || !kt.picker || !exportFaults(kt).some((f) => /options need .* px and the picker has/.test(f))) {
    console.error('logbook-probe: CONTROL FAILED — with the ADIF-for picker squeezed the export tray check still passed; it cannot fail')
    code = code || 1
  }

  const callCtl = await open(FLOOR, '?lang=de&control=narrowcall')
  const ct = await callCtl.evaluate(EXPORT_TRAY)
  const cf = await callCtl.evaluate(MY_CALL_FILTER)
  await callCtl.close()
  console.log(`logbook-probe: CONTROL the pickers of your own call squeezed, ${FLOOR.name}: ${JSON.stringify({ madeAs: ct?.madeAs, filter: cf && { need: cf.need, has: cf.has } })}`)
  for (const [name, p] of [['made as', ct?.madeAs], ['My call', cf]]) {
    if (p && callFaults(name, p).some((f) => /options need .* px and the picker has/.test(f))) continue
    console.error(`logbook-probe: CONTROL FAILED — with the "${name}" picker squeezed its check still passed; it cannot fail`)
    code = code || 1
  }

  // BAND AND MODE IN LOG QSO, in every language, then their controls.
  for (const lang of EXPORT_LANGS) {
    const l = await formLists(`?lang=${lang}`, 'select', shots && join(shots, `form-lists-${lang}.png`))
    await l.page.close()
    console.log(`logbook-probe: Band and Mode lists ${FLOOR.name} ${lang}: ${JSON.stringify({ m: l.m, steps: l.steps, next: l.next, logged: l.logged })}`)
    for (const f of listFaults(l)) red(`Log QSO's lists, ${FLOOR.name}, ${lang}: ${f}`)
  }
  for (const [name, query, from, want] of [
    ['the lists squeezed', '?lang=de&control=narrowlists', 'select', /options need .* px and the list has/],
    ['the keys pressed on the Grid box', '', 'grid', /key 1: Band is/],
  ]) {
    const l = await formLists(query, from)
    await l.page.close()
    const faults = listFaults(l)
    console.log(`logbook-probe: CONTROL ${name}, ${FLOOR.name}: ${JSON.stringify(faults)}`)
    if (l.m && faults.some((f) => want.test(f))) continue
    console.error(`logbook-probe: CONTROL FAILED — with ${name} the check of Log QSO's lists still passed; it cannot fail`)
    code = code || 1
  }

  // THE DOCKED CARD'S ✕. The short card at 1920×1000 and at 2200×1000 (where it docks at Larger text too), the
  // full card at 3440×1440, and at 3440×500, too low for it, where it is read scrolled to its end (each at 100 %).
  const DOCK_X = `(() => {
    const dock = document.querySelector('.log-body > .log-dock, .log-dock-host > .log-dock')
    if (!dock) return null
    dock.scrollTop = dock.scrollHeight
    const x = dock.querySelector('.log-dock-top > .pane-close')
    if (!x) return { full: dock.classList.contains('log-dock-card'), x: null }
    const r = x.getBoundingClientRect(), d = dock.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(dock.querySelector('.log-dock-title'))
    const h = range.getBoundingClientRect()
    const at = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    return {
      full: dock.classList.contains('log-dock-card'), name: x.getAttribute('aria-label'), scrolled: Math.round(dock.scrollTop), at,
      x: [r.left, r.top, r.right, r.bottom].map(Math.round), w: r.width, h: r.height,
      whole: r.left >= d.left - 0.5 && r.right <= d.left + dock.clientWidth + 1.5 && r.top >= d.top - 0.5 && r.bottom <= d.bottom + 0.5,
      clear: h.right <= r.left, onTop: document.elementFromPoint(at.x, at.y) === x,
    }
  })()`
  const dockXFaults = (m) => {
    if (!m) return ['no docked card']
    if (!m.x) return ['the docked card has no ✕']
    const out = []
    if (!m.whole) out.push(`the ✕ (${m.x}) is not wholly in the panel`)
    if (m.w < 24 || m.h < 24) out.push(`the ✕ is ${m.w}×${m.h} px, under 24`)
    if (!m.clear) out.push('the heading runs under the ✕')
    if (!m.onTop) out.push('something else is under the centre of the ✕')
    return out
  }
  const ROW3 = `(() => { const r = [...document.querySelectorAll('.logbook-row:not(.head):not(.placeholder)')][3]; const b = r.getBoundingClientRect(); window.__row3 = r.dataset.index; return { x: b.left + 6, y: b.top + b.height / 2 } })()`
  const press = async (page, p) => {
    await page.mouse('mousePressed', p.x, p.y)
    await page.mouse('mouseReleased', p.x, p.y)
    await sleep(400)
  }
  const LOW = screenAt(3440, 500, 100)
  for (const [size, full, texts] of [
    [screenAt(1920, 1000, 100), false, ['normal']],
    [screenAt(2200, 1000, 100), false, ['larger']],
    [screenAt(3440, 1440, 100), true, ['normal', 'larger']],
    [LOW, true, ['larger']],
  ])
    for (const lang of ['', 'de', 'ru'])
      for (const text of texts) {
        const page = await open(size, `?zoom=1&n=1000&text=${text}${lang ? `&lang=${lang}` : ''}`)
        const where = `the card's ✕, ${size.name}, ${lang || 'en'}, ${text}`
        if (!page.first?.docked) {
          red(`${where}: no card docks`)
          await page.close()
          continue
        }
        const row = await page.evaluate(ROW3)
        await press(page, row)
        const m = await page.evaluate(DOCK_X)
        if (shots) {
          const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
          await writeFile(join(shots, `dock-close-${size.name.replace(/\W+/g, '-')}-${lang || 'en'}-${text}.png`), Buffer.from(data, 'base64'))
        }
        console.log(`logbook-probe: ${where}: ${JSON.stringify(m)}`)
        const faults = dockXFaults(m)
        for (const f of faults) red(`${where}: ${f}`)
        if (size === LOW && !(m?.scrolled > 100)) red(`${where}: the card did not scroll (${m?.scrolled} px), so nothing was read of its ✕ then`)
        if (m && full !== m.full) red(`${where}: the ${m.full ? 'full' : 'short'} card docked`)
        if (faults.length === 0) {
          const sent = await page.evaluate(NOT_READS)
          await press(page, m.at)
          const shut = await page.evaluate(MEASURE)
          const kb = await page.evaluate(`document.activeElement?.dataset?.index === window.__row3`)
          if (shut?.docked !== false || dockFaults(shut).length) red(`${where}: after the click the panel is ${shut?.docked ? 'still there' : 'gone'}: ${shut && dockFaults(shut).join('; ')}`)
          if (!kb) red(`${where}: the row did not get the keyboard back`)
          if ((await page.evaluate(NOT_READS)) !== sent) red(`${where}: closing the panel sent the station a command`)
          await press(page, await page.evaluate(`(() => { const b = document.querySelector('.logbook-row[data-index="' + window.__row3 + '"]').getBoundingClientRect(); return { x: b.left + 6, y: b.top + b.height / 2 } })()`))
          if (dockXFaults(await page.evaluate(DOCK_X)).length) red(`${where}: a click on the row did not bring the panel back`)
          // Closed with that row scrolled out of the list: the keyboard on a row in view, and the list where it is, but
          // for the part of that row the column heads covered (less than a row).
          const TOP = `document.querySelector('.log-scroll').scrollTop`
          await page.evaluate(`document.querySelector('.log-scroll').scrollTop = 6000`)
          await sleep(400)
          const far = await page.evaluate(TOP)
          const x = await page.evaluate(DOCK_X)
          if (x?.x) await press(page, x.at)
          const away = await page.evaluate(`(() => {
            const a = document.activeElement, s = document.querySelector('.log-scroll').getBoundingClientRect(), r = a.getBoundingClientRect()
            return { panel: !!document.querySelector('.log-dock'), row: a.classList.contains('logbook-row'), seen: r.top >= s.top && r.bottom <= s.bottom, top: ${TOP} }
          })()`)
          console.log(`logbook-probe: ${where}, its row scrolled away (list at ${far}): ${JSON.stringify(away)}`)
          if (far < 3000 || away.panel || !away.row || !away.seen || Math.abs(away.top - far) >= 40) red(`${where}: closed with its row scrolled away: ${JSON.stringify({ far, ...away })}`)
        }
        await page.close()
      }
  for (const lang of ['de', 'ru']) {
    const page = await open(FLOOR, `?text=larger&lang=${lang}`)
    await press(page, await page.evaluate(ROW3))
    const m = await page.evaluate(MEASURE)
    const xs = await page.evaluate(`document.querySelectorAll('.log-view .log-dock-top').length`)
    if (shots) {
      const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(shots, `dock-close-floor-${lang}-larger.png`), Buffer.from(data, 'base64'))
    }
    console.log(`logbook-probe: the comfort floor, ${lang}, larger: docked ${m?.docked}, ✕ ${xs}`)
    if (!m || m.docked || xs !== 0) red(`the comfort floor, ${lang}, larger: a card or its ✕ is drawn where none docks`)
    for (const f of m ? dockFaults(m) : []) red(`the comfort floor, ${lang}, larger: ${f}`)
    await page.close()
  }
  const looseCtl = await open(LOW, '?zoom=1&text=larger&control=loosehead')
  await press(looseCtl, await looseCtl.evaluate(ROW3))
  const lm = await looseCtl.evaluate(DOCK_X)
  await looseCtl.close()
  console.log(`logbook-probe: CONTROL the card's head let scroll away: ${JSON.stringify(lm)}`)
  if (!lm?.x || !dockXFaults(lm).some((f) => /not wholly in the panel/.test(f))) {
    console.error("logbook-probe: CONTROL FAILED — with the card's head scrolled away the ✕ check still passed; it cannot fail")
    code = code || 1
  }

  // The card's control: at 3440×1440 (where the card docks) the table's useful cap taken off, so the table
  // grows past its useful width beside the card. The dock check must catch it.
  const wideCtl = await open(screenAt(3440, 1440, 100), '?control=uncapped')
  console.log(`logbook-probe: CONTROL the table uncapped beside the card, window 3440×1440: ${JSON.stringify(wideCtl.first && { docked: wideCtl.first.docked, table: wideCtl.first.table.width, useful: wideCtl.first.usefulPx })}`)
  if (!wideCtl.first || !wideCtl.first.docked || dockFaults(wideCtl.first).length === 0) {
    console.error('logbook-probe: CONTROL FAILED — with the table uncapped beside the card the dock check still passed; it cannot fail')
    code = code || 1
  }
  await wideCtl.close()
  // The dock sweep's control: at 1920×1000, Normal text (where the 18rem card docks) the sheet's card made
  // 22.5rem wide behind the decision's back, as the old fixed threshold was at Larger text. It must squeeze
  // the table under its useful width, and the sweep's checks must say so.
  const cardCtl = await open(screenAt(1920, 1000, 100), '?zoom=1&control=widecard')
  const cm = cardCtl.first
  console.log(`logbook-probe: CONTROL the card's least width out of step with the dock decision, window 1920×1000: ${JSON.stringify(cm && { docked: cm.docked, table: cm.table.width, useful: cm.usefulPx, card: cm.dock?.width })}`)
  if (!cm || !cm.docked || !dockFitFaults(cm).some((f) => /narrower than its useful/.test(f))) {
    console.error('logbook-probe: CONTROL FAILED — with the card wider than the dock decision allows the dock sweep still passed; it cannot fail')
    code = code || 1
  }
  await cardCtl.close()
  const ctl = await open(FHD, '?control=cap')
  console.log(`logbook-probe: CONTROL the old centred measure, window 1920×1080: ${JSON.stringify(ctl.first)}`)
  if (!ctl.first || widthOk(ctl.first)) {
    console.error('logbook-probe: CONTROL FAILED — with the old 1100 px measure back on the panel the width check still passed; it cannot fail')
    code = code || 1
  }
  await ctl.close()
  if (code === 0) console.log(`logbook-probe: PASS — at ${SIZES.map((s) => s.name).join(', ')} the Logbook spans the window, nothing scrolls sideways at the page, the default table fits, every column scrolls inside the table with its header, a drag moves Notes first without sorting and a click still sorts, each row's ✎ and ⋯ are 32×32 targets 6 px apart inside a row no taller than they are with no row text cut short untold, call, date and time are whole from 1024 px up, nothing invisible in a row is clickable and its empty end sends nothing, the ⋯ menu and its submenu stay in the window with 32 px items and give the keyboard back, beside the docked card the table stands at its useful width and the card takes the rest, at Normal and Larger text the card docks exactly where it fits, its ✕ is in reach however far it is scrolled, closes it and gives the row the keyboard, a 20,000-contact log stays virtualised, the Export tray's made-as and ADIF-for pickers and Export ADIF with its count, and the Filters panel's My call picker, fit the comfort floor in every language, as do Log QSO's Band and Mode lists, which take the keys; the squeezed pickers and lists, the keys pressed elsewhere, the uncapped table beside the card, the card's head let scroll away, the card out of step with the dock decision, the old measure, the old 22 px buttons, the padded 41 px row, a hidden row button and a row that sends a delete when clicked were caught`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
