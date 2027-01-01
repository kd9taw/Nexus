// The space budget, in real Chrome: `scripts/browser-probe --desktop space`.
//
// THE PROMISE (UI redesign spec, "Space budget"): the window goes to content. Per screen, the share of the window that
// is content (inside a pane, a scope or a control block), at least 62 / 72 / 82 % in FT and the other digital cockpits,
// 56 / 66 / 78 % in Phone and CW, 82 / 87 / 90 % elsewhere (1366×768 / 1920×1080 / 3440×1440 and 4K); at most 2 %
// unallocated (in no box at all); every pane column ending in a pane that reaches its foot. And on every screen at every
// size, a board header's title and subtitle (`.panel-header`: POTA / SOTA's, Repeaters', Settings') stand
// apart: at least HEAD_GAP_PX between them where they share a line, so the two never read as one run-on line.
//
// HOW IT MEASURES. Every section of the real app (probe/realapp.mjs) at every screen of probe/sizes.mjs `SPEC`, at the
// app's own fit. The window is cut into 8 px cells and each cell is CHROME (inside the global bar, its second row, a
// cockpit header, a TX strip, FT's QSO strip or a TX dock), CONTENT (inside a pane, a panel, a waterfall or a
// canvas) or UNALLOCATED (neither): the dead-space audit's metric, unchanged, so today's numbers and the round-5 mocks'
// are computed the same way. Also read: the chrome above the content and below it (px), and every pane COLUMN's TAIL —
// for each box whose children include pane frames, how far its last visible frame stops short of its foot when the box
// does not scroll (a content-height pane at a column's foot leaves exactly that blank). One addition to the audit's
// classification: a non-operating section with no pane or panel box at all (Needed, Spots, DXpeditions, Stats,
// Memories, which the audit could not classify) counts its view root as its content box.
//
// HOW IT ASSERTS, against ui/src/space-budget.json (beside the layout sheet, so a layout change and its numbers are
// reviewed together). Each screen at each size has a FLOOR: today's UI misses the budget on most screens, so the floor
// is the measured baseline, and the probe asserts NO REGRESSION from it:
//   1. content share ≥ floor − `tolerancePts`;      2. unallocated ≤ floor + `tolerancePts`;
//   3. chrome above and below the content, and each kind of chrome strip's height, ≤ floor + `chromeSlackPx` (a strip
//      that breaks onto a second line grows by a line);
//   4. column tails: no more of them than the floor, and their total ≤ floor + `tailSlackPx`.
// A screen marked `"enforce": true` is held to THE BUDGET as well (content ≥ budget, unallocated ≤ 2 %, no tail):
// each redesign step that lands a screen marks it, and from then on that screen cannot fall below its budget. A
// screen measured by the whole-view fallback below is UNCLASSIFIED: it prints "unclassified" in place of a verdict, and
// may not be marked enforced (its content share is its view's box, which no layout change can move).
// Every run prints, per screen and size, the content share against the budget (MEETS, or MISSES by n points).
//
// THE FLOORS ONLY RATCHET. `SPACE_RECORD=1` measures and asserts nothing, and for each value keeps the BETTER of the
// floor already in the file and the new measurement (more content; less unallocated, chrome, strip height and tail):
// how a step that improves a screen raises its floor, reviewed in the diff. A floor goes DOWN only with the separately
// named switch `SPACE_LOWER=1` and a reason in `SPACE_LOWER_REASON`: it writes the measured values, and every value it
// worsens is listed in the file's `lowerings` with the reason, for the reviewer. space-budget.test.ts fails on any
// floor worse than the committed one without its `lowerings` entry, and on any screen leaving the enforced set.
//
// NOT YET IMPLEMENTED from the dead-space audit's probe design (each: not yet, owned by the first step that sets
// enforce on a screen):
//   · no full-width chrome row emptier than its limit (computed per visual line);
//   · no feed wider than its declared useful width (+ 20 %) while a sibling column could take the surplus;
//   · the count of scroll containers that overflow at rest;
//   · every pane hidden singly, handing its space to a neighbour rather than leaving a hole;
//   · the 12 px gutter control;
//   · the global chrome held to 44 + 34 px under `enforce`.
//
// THE CONTROLS, run every time (each must be caught, or the probe says the check cannot fail):
//   · a FORCED STRIP BREAK: FT's QSO strip wrapped onto a second line at 1920×1080, which must trip the strip-height
//     check itself (check 3), not merely some check;
//   · a CONTENT-HEIGHT PANE AT A COLUMN'S FOOT: CW's last pane in its column taken to its content height at 1920×1080,
//     which must trip the column-tail check (check 4);
//   · A TITLE RUN INTO ITS SUBTITLE: POTA / SOTA's header with the room after its title taken away at 1920×1080,
//     which must trip the head check (it also proves the header was found and measured at all).
//
// SPACE_VIEWS=operate,cw and SPACE_SIZES=1920×1080 narrow a local run (the controls run only when their view and size
// are in it).
//
// exit: 0 every screen holds · 1 a regression, or a control that could not fail · 2 a screen never drew
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SPEC } from './sizes.mjs'
import { UI, pool, startApp } from './realapp.mjs'

const BUDGET_FILE = join(UI, 'src', 'space-budget.json')
const RECORD = process.env.SPACE_RECORD === '1'
const LOWER = process.env.SPACE_LOWER === '1'
const LOWER_REASON = process.env.SPACE_LOWER_REASON ?? ''
if (LOWER && (!RECORD || LOWER_REASON.trim().length < 10)) {
  console.error('space-probe: SPACE_LOWER=1 lowers floors only with SPACE_RECORD=1 and a reason in SPACE_LOWER_REASON (a sentence a reviewer can read)')
  process.exit(2)
}
const ALL_VIEWS = [
  ['operate', 'digital'], ['chat', 'digital'], ['rtty', 'digital'], ['psk', 'digital'], ['jtty', 'digital'], ['js8', 'digital'],
  ['sstv', 'digital'], ['aprs', 'digital'], ['phone', 'voice'], ['cw', 'voice'],
  ['connect', 'other'], ['needed', 'other'], ['spots', 'other'], ['dxped', 'other'], ['logbook', 'other'], ['stats', 'other'], ['fieldDay', 'other'], ['pota', 'other'], ['memories', 'other'], ['program', 'other'], ['card', 'other'], ['calendar', 'other'],
  ['sats', 'other'], ['awards', 'other'], ['settings', 'other'],
]
const VIEWS = process.env.SPACE_VIEWS ? ALL_VIEWS.filter(([v]) => process.env.SPACE_VIEWS.split(',').includes(v)) : ALL_VIEWS
const SIZES = process.env.SPACE_SIZES ? SPEC.filter((e) => process.env.SPACE_SIZES.split(',').includes(e.size.name)) : SPEC

// The dead-space audit's classification, verbatim: which boxes are chrome and which are content.
const CFG = {
  // FT's radio line is a widget in its board's head, and chrome all the same: counting it as content would raise the
  // number without giving the operator anything.
  // SSTV's bar (mode, Send, Stop, progress) is its dock, under its own class: chrome, as every dock is.
  chrome: ['.shell-bar', '.shell-row', '.cockpit-header', '.radio-line', '.cockpit-txstrip', '.cockpit-qso', '.cockpit-txdock', '.sstv-tx-bar'],
  content: ['.pane-frame', '.panel', '.cockpit-waterfall', 'canvas'],
}
const measureOf = (kind) => `((cfg) => {
  const d = document.documentElement
  if (!d.getAttribute('data-viewport') || !document.querySelector('.app')) return null
  const z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
  const vwE = parseFloat(d.style.getPropertyValue('--vw-eff')), vhE = parseFloat(d.style.getPropertyValue('--vh-eff'))
  // Not before the app has published this window's size: a layout it never paints.
  if (!Number.isFinite(vwE) || Math.abs(vwE * z - innerWidth) > 1 || Math.abs(vhE * z - innerHeight) > 1) return null
  if (document.querySelector('.view-crash')) return { crash: document.querySelector('.view-crash').innerText.slice(0, 300) }
  const C = 8
  const shown = (el) => { for (let e = el; e; e = e.parentElement) { if (e.hidden) return false; const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') return false } return true }
  const vw = innerWidth, vh = innerHeight, cols = Math.floor(vw / C), rows = Math.floor(vh / C)
  const kind = new Uint8Array(cols * rows)
  const fill = (r, v) => { const x0 = Math.max(0, Math.floor(r.left / C)), x1 = Math.min(cols - 1, Math.ceil(r.right / C) - 1), y0 = Math.max(0, Math.floor(r.top / C)), y1 = Math.min(rows - 1, Math.ceil(r.bottom / C) - 1)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) kind[y * cols + x] = v }
  const boxes = (sels) => sels.flatMap((s) => [...document.querySelectorAll(s)].filter(shown).map((el) => el.getBoundingClientRect())).filter((r) => r.width > 2 && r.height > 2)
  const chrome = boxes(cfg.chrome)
  // A non-operating section drawn as one view with no pane or panel box (Needed, Spots, DXpeditions, Stats,
  // Memories) has its view root as its content box, or its content would read as nothing.
  let content = boxes(cfg.content)
  let unclassified = false
  if (!content.length && cfg.kind === 'other') { content = boxes(['.shell main']); unclassified = true }
  for (const r of content) fill(r, 2)
  for (const r of chrome) fill(r, 1)
  const n = [0, 0, 0]
  for (const k of kind) n[k]++
  const pct = (a) => Math.round((1000 * a) / kind.length) / 10
  const cTop = content.length ? Math.max(0, Math.min(...content.map((r) => r.top))) : 0
  const cBot = content.length ? Math.min(vh, Math.max(...content.map((r) => r.bottom))) : vh
  // Column tails: every box with pane frames among its children, that does not scroll, and the blank under its last.
  const tails = []
  const parents = new Set([...document.querySelectorAll('.pane-frame')].filter(shown).map((f) => f.parentElement))
  for (const p of parents) {
    if (!p || !shown(p) || p.scrollHeight > p.clientHeight + 1) continue
    const frames = [...p.children].filter((c) => c.classList.contains('pane-frame') && shown(c))
    if (!frames.length) continue
    const cs = getComputedStyle(p), pr = p.getBoundingClientRect()
    if (!(cs.display.includes('flex') && cs.flexDirection.startsWith('column')) && !cs.display.includes('grid')) continue
    const foot = pr.bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth)
    const last = frames.reduce((a, b) => (b.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? b : a))
    const gap = Math.round(foot - last.getBoundingClientRect().bottom)
    if (gap > 12) tails.push({ pane: last.getAttribute('data-pane') || last.getAttribute('aria-label') || '?', fit: last.getAttribute('data-fit'), px: gap })
  }
  // Each kind of chrome strip's height (every shown instance's, summed): a strip that breaks onto another line grows.
  const strips = {}
  for (const sel of cfg.chrome) { const h = [...document.querySelectorAll(sel)].filter(shown).reduce((a, el) => a + el.getBoundingClientRect().height, 0); if (h > 0) strips[sel] = Math.round(h) }
  // A board header's title and subtitle: the room between the title's box and the subtitle's, where they share a line.
  const heads = [...document.querySelectorAll('.panel-header > h2 + .awards-sub, .panel-header > h2 + .settings-sub')].filter(shown).map((sub) => {
    const h = sub.previousElementSibling.getBoundingClientRect(), s = sub.getBoundingClientRect()
    return { title: sub.previousElementSibling.textContent.trim().slice(0, 40), px: s.top < h.bottom && h.top < s.bottom ? Math.round(s.left - h.right) : null }
  })
  return { vp: d.getAttribute('data-viewport'), unclassified, strips, content: pct(n[2]), chrome: pct(n[1]), unalloc: pct(n[0]),
    top: Math.round(cTop), bottom: Math.round(vh - cBot), tails: tails.length, tailPx: tails.reduce((a, t) => a + t.px, 0), tailList: tails, heads }
})(${JSON.stringify({ ...CFG, kind })})`

// The controls' plants, applied in the page.
const HEAD_NO_GAP = `(() => { const s = document.createElement('style'); s.textContent = '.panel-header>h2+*{margin-left:0!important}'; document.head.appendChild(s); return 1 })()`
const STRIP_BREAK = `(() => { const s = document.createElement('style'); s.textContent = '.cockpit-qso{flex-wrap:wrap!important}.cockpit-qso>*:first-child{flex-basis:100%!important}'; document.head.appendChild(s); return 1 })()`
const FOOT_CONTENT = `(() => {
  const shown = (el) => el.getBoundingClientRect().height > 0
  for (const p of new Set([...document.querySelectorAll('.pane-frame')].map((f) => f.parentElement))) {
    const frames = [...p.children].filter((c) => c.classList.contains('pane-frame') && shown(c))
    const last = frames[frames.length - 1]
    if (!last || last.getAttribute('data-fit') !== 'fill') continue
    last.style.setProperty('flex', '0 0 auto', 'important'); last.style.setProperty('height', 'auto', 'important'); last.style.setProperty('min-height', '0', 'important')
    for (const b of last.querySelectorAll('.pane-body, .pane-body > *')) { b.style.setProperty('flex', '0 0 auto', 'important'); b.style.setProperty('height', '3em', 'important'); b.style.setProperty('min-height', '0', 'important') }
    return last.getAttribute('data-pane') || 'a pane'
  }
  return null
})()`

/** The least room between a board header's title and its subtitle, in px (styles.css sets --space-3). */
const HEAD_GAP_PX = 4
const budgetDoc = JSON.parse(await readFile(BUDGET_FILE, 'utf8'))
const fmt = (m) => `content ${m.content} % · chrome ${m.chrome} % · unallocated ${m.unalloc} % · chrome above ${m.top} px, below ${m.bottom} px · tails ${m.tails} (${m.tailPx} px)${m.heads?.length ? ` · title to subtitle ${m.heads.map((h) => h.px ?? 'not on one line').join(', ')} px` : ''}`

/** Every size of one view on one page, smallest first: [size name, measure]. */
async function measureView(app, view, kind, sizes, plant) {
  const MEASURE = measureOf(kind)
  const p = await app.openPage(view, sizes[0].size)
  const rows = []
  try {
    for (const { size } of sizes) {
      await p.resize(size)
      let m = await app.settle(p, MEASURE)
      const shown = await p.activeView()
      if (m && shown !== view) m = { wrongView: shown }
      if (m && plant) { const what = await p.evaluate(plant); m = { ...(await app.settle(p, MEASURE)), planted: what } }
      rows.push([size.name, m])
    }
  } finally { await p.close() }
  return rows
}

/** The problems with one measure against its floor (and, enforced, the budget), each as [check id, message]. */
function check(kind, sizeEntry, m, row, screen) {
  const t = budgetDoc.tolerancePts, out = []
  if (screen?.enforce) {
    if (m.unclassified) out.push(['enforce', 'marked enforced, but measured by the whole-view fallback: an unclassified screen cannot be held to the budget'])
    const b = budgetDoc.budget[kind][sizeEntry.budget]
    if (m.content < b) out.push(['budget-content', `content ${m.content} % < budget ${b} %`])
    if (m.unalloc > budgetDoc.budget.unallocMax) out.push(['budget-unalloc', `unallocated ${m.unalloc} % > ${budgetDoc.budget.unallocMax} %`])
    if (m.tails > 0) out.push(['budget-tails', `${m.tails} column(s) end short of their foot: ${JSON.stringify(m.tailList)}`])
  }
  // Not a floor: a title that runs into its subtitle reads as one run-on line at any size.
  for (const h of m.heads) if (h.px !== null && h.px < HEAD_GAP_PX) out.push(['head', `the header "${h.title}" leaves ${h.px} px between its title and its subtitle (< ${HEAD_GAP_PX})`])
  if (!row) return [...out, ['floor', 'no floor recorded (run SPACE_RECORD=1 and review the diff)']]
  if (m.content < row.content - t) out.push(['content', `content ${m.content} % fell below its floor ${row.content} % (− ${t})`])
  if (m.unalloc > row.unalloc + t) out.push(['unalloc', `unallocated ${m.unalloc} % rose past its floor ${row.unalloc} % (+ ${t})`])
  if (m.top > row.top + budgetDoc.chromeSlackPx) out.push(['top', `chrome above the content ${m.top} px > ${row.top} px (+ ${budgetDoc.chromeSlackPx})`])
  if (m.bottom > row.bottom + budgetDoc.chromeSlackPx) out.push(['bottom', `chrome below the content ${m.bottom} px > ${row.bottom} px (+ ${budgetDoc.chromeSlackPx})`])
  for (const [sel, h] of Object.entries(m.strips)) if (h > (row.strips?.[sel] ?? 0) + budgetDoc.chromeSlackPx) out.push(['strip', `${sel} is ${h} px tall, its floor ${row.strips?.[sel] ?? 0} px (+ ${budgetDoc.chromeSlackPx}): a strip broke onto another line`])
  if (m.tails > row.tails || m.tailPx > row.tailPx + budgetDoc.tailSlackPx) out.push(['tails', `column tails ${m.tails} (${m.tailPx} px) > floor ${row.tails} (${row.tailPx} px, + ${budgetDoc.tailSlackPx}): ${JSON.stringify(m.tailList)}`])
  return out
}

/** The floor SPACE_RECORD writes: the better of `old` and the measure, value by value (or, lowering, the measure),
 *  and the values a lowering worsened, as [field, from, to]. */
const BETTER = { content: Math.max, unalloc: Math.min, top: Math.min, bottom: Math.min, tails: Math.min, tailPx: Math.min }
function ratchet(old, m) {
  const now = { content: m.content, unalloc: m.unalloc, top: m.top, bottom: m.bottom, strips: m.strips, tails: m.tails, tailPx: m.tailPx }
  if (!old) return [now, []]
  const worse = []
  const pick = (k) => {
    const best = BETTER[k](old[k], now[k])
    if (LOWER && best !== now[k]) worse.push([k, old[k], now[k]])
    return LOWER ? now[k] : best
  }
  // A strip the old floor did not have stands at 0 px there: a new strip is never taken in by a plain record.
  const strips = {}
  for (const sel of new Set([...Object.keys(old.strips ?? {}), ...Object.keys(now.strips)])) {
    const a = old.strips?.[sel] ?? 0, b = now.strips[sel] ?? 0
    const v = LOWER ? b : Math.min(a, b)
    if (v > 0) strips[sel] = v
    if (LOWER && b > a) worse.push([`strips.${sel}`, a, b])
  }
  // The file's own key order, so a record's diff shows only the values that moved.
  const out = { content: pick('content'), unalloc: pick('unalloc'), top: pick('top'), bottom: pick('bottom'), strips, tails: pick('tails'), tailPx: pick('tailPx') }
  return [out, worse]
}

let code = 0
const app = await startApp('space')
try {
  const t0 = Date.now()
  const results = await pool(VIEWS.map(([view, kind]) => () => measureView(app, view, kind, SIZES)), 3)
  let reds = 0
  for (const [i, [view, kind]] of VIEWS.entries()) {
    const screen = budgetDoc.screens[view] ?? (budgetDoc.screens[view] = { kind, enforce: false, floors: {} })
    if (RECORD) screen.unclassified = results[i].some(([, m]) => m?.unclassified === true)
    for (const [name, m] of results[i]) {
      const entry = SIZES.find((e) => e.size.name === name)
      if (!m || m.crash || m.wrongView !== undefined) { console.error(`space-probe: ${view} at ${name}: ${m?.crash ? 'the screen crashed: ' + m.crash : m?.wrongView !== undefined ? `the app showed ${m.wrongView}, not ${view}` : 'never drew'}`); code = 2; continue }
      const b = budgetDoc.budget[kind][entry.budget]
      const verdict = m.unclassified ? 'unclassified (measured by the whole-view fallback; no verdict)'
        : m.content >= b && m.unalloc <= budgetDoc.budget.unallocMax ? 'MEETS the budget' : `MISSES the budget (${b} %) by ${Math.round((b - m.content) * 10) / 10} points`
      console.log(`space-probe: ${view} at ${name} (${m.vp}): ${fmt(m)} — ${verdict}`)
      if (RECORD) {
        const [floor, worse] = ratchet(screen.floors[name], m)
        screen.floors[name] = floor
        for (const [field, from, to] of worse) (budgetDoc.lowerings ??= []).push({ screen: view, size: name, field, from, to, reason: LOWER_REASON })
        continue
      }
      for (const [, msg] of check(kind, entry, m, screen.floors[name], screen)) { console.error(`space-probe: RED ${view} at ${name}: ${msg}`); reds++ }
    }
  }
  if (RECORD) {
    await writeFile(BUDGET_FILE, JSON.stringify(budgetDoc, null, 2) + '\n')
    console.log(`space-probe: RECORDED the floors of ${VIEWS.length} screens at ${SIZES.length} sizes into ui/src/space-budget.json (${LOWER ? `LOWERED where measured worse, listed in lowerings: ${LOWER_REASON}` : 'ratcheted: each value the better of the old floor and the new measure'}) — review the diff`)
  } else {
    if (reds) code = code || 1
    // THE CONTROLS.
    const fhd = SPEC.find((e) => e.size.name === '1920×1080')
    const want = (v) => VIEWS.some(([x]) => x === v) && SIZES.includes(fhd)
    // Each control names the check it exists to prove; tripping some other check does not count.
    const controls = [
      ['a forced strip break in FT', 'operate', 'digital', STRIP_BREAK, 'strip'],
      ['a content-height pane at a column foot in CW', 'cw', 'voice', FOOT_CONTENT, 'tails'],
      ['POTA / SOTA\'s header with no room after its title', 'pota', 'other', HEAD_NO_GAP, 'head'],
    ]
    for (const [what, view, kind, plant, id] of controls) {
      if (!want(view)) continue
      const [[, m]] = await measureView(app, view, kind, [fhd], plant)
      const found = m && !m.wrongView ? check(kind, fhd, m, budgetDoc.screens[view]?.floors[fhd.size.name], null) : []
      const own = found.filter(([k]) => k === id)
      console.log(`space-probe: CONTROL ${what} (${m?.planted ?? 'nothing planted'}): ${m && !m.wrongView ? fmt(m) : 'never drew'}${own.length ? ` — caught by the ${id} check: ${own.map(([, msg]) => msg).join('; ')}` : ''}${found.length > own.length ? ` (also: ${found.filter(([k]) => k !== id).map(([k]) => k).join(', ')})` : ''}`)
      if (!m || !m.planted || !own.length) { console.error(`space-probe: CONTROL FAILED — ${what} did not trip the ${id} check; that check cannot fail`); code = code || 1 }
    }
    if (code === 0) console.log(`space-probe: PASS — ${VIEWS.length} screens at ${SIZES.length} sizes hold their floors (enforced at the budget: ${Object.entries(budgetDoc.screens).filter(([, s]) => s.enforce).map(([v]) => v).join(', ') || 'none yet'}); every control caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
  }
  process.exitCode = code
} finally {
  await app.stop()
}
