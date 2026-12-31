// The contest picker in Settings ▸ Contests in real Chrome, for what jsdom cannot see:
// `scripts/browser-probe --desktop contestpick`.
//
// The probe serves the REAL app (probe/realapp.mjs) on Settings ▸ Contests, the station answered by
// the probe's stub: a contest saved as the pick, dates for a few contests (one running, one this week),
// and three of the operator's own contests, one with a long name. The Event card's Contest field opens
// the shared pick list in a floating box (src/components/ContestPicker.tsx), portaled and fixed.
//
// THE PROMISE, at 1366×768 at 175 % (780×438, under the comfort floor), 1366×768 and 2560×1440 at the
// app's 100 %, and at the app's own 65 % (1366×768) and 175 % (2560×1440):
//   1. THE OPEN LIST IS WHOLE. The box is inside the window and inside the Settings scroller's rectangle,
//      as wide as it was asked to be (the Settings columns do not fragment or clip it), and every row in
//      view in its own scroller is the topmost thing at its centre.
//   2. IT NEVER COVERS A TRANSMIT CONTROL OR SAVE. With the list open, Stop TX (and every other stop
//      control drawn), the shell's bars and Settings' Save are clear of the box and still the topmost
//      thing where they stand.
//   3. NOTHING SCROLLS SIDEWAYS, list open or closed: the page, the Settings scroller, the list.
//   4. SCROLLING THE TAB CLOSES THE LIST (it never floats over a field that moved away).
//   5. THE EVENT CARD SPANS EVERY COLUMN of the cards (from the floor up, where there are two or more).
//   6. THE EVENT SWITCH'S THREE CHIPS STAND INSIDE THEIR PILL in all nine languages, at 1366×768.
//   7. TAB WALKS IT AS A DROPDOWN, by real key presses at 1366×768 (Chrome, unlike jsdom, makes a
//      scroller with no tabbable child a Tab stop): search box → a row → "Build or import your own…" →
//      closed, the keyboard on what follows the field; Shift+Tab off the search box → closed, on the field.
// Below the floor nothing is promised about density; 1 to 4 hold there too (a control stays reachable).
//
// THE CONTROLS, run at 1366×768: the box un-fixed and unbounded inside the card (`position: absolute`,
// no max-height) must be caught leaving the scroller; a 2400 px row planted in the list must be caught
// as a sideways scroll; a box moved over Stop TX must be caught covering it; and the rows taken out of
// the Tab order with their scroller left focusable (the defect 7 exists for) must be caught in the walk. A control that is not
// caught means the check cannot fail, and the probe says so.
//
// exit: 0 the promise holds · 1 a red, or a control that could not fail · 2 a page never drew
import { startApp, sleep } from './realapp.mjs'
import { BELOW_FLOOR, FLOOR, QHD } from './sizes.mjs'

const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
/** Each run: a window, and the app's own UI scale pinned (Settings ▸ Look). */
const RUNS = [
  { size: BELOW_FLOOR, zoom: '100', floor: false },
  { size: FLOOR, zoom: '100', floor: true },
  { size: QHD, zoom: '100', floor: true },
  { size: FLOOR, zoom: '65', floor: true },
  { size: QHD, zoom: '175', floor: true },
]

const STUB = `
const __NOW = Math.floor(Date.now() / 1000)
const __DAY = 86400
const __own = (id: string, name: string): any => ({ def: { id, name, short: '', cabrilloName: id.toUpperCase(), modes: ['CW'], exchange: [], points: 1, mults: [] }, enteredSlots: [], sentSettings: [], exchangeLocked: false })
export async function getSettings(): Promise<any> { return { ...settingsFixture, fdEvent: localStorage.getItem('probe.contest') ?? 'arrlrtty' } }
export async function contestWindows(): Promise<any> { return [
  { id: 'arrl10', startUnix: __NOW - 3600, endUnix: __NOW + __DAY },
  { id: 'ohqp', startUnix: __NOW + 3 * __DAY, endUnix: __NOW + 4 * __DAY },
  { id: 'arrlrtty', startUnix: __NOW + 22 * __DAY, endUnix: __NOW + 23 * __DAY },
  { id: 'cqwpx_ssb', startUnix: __NOW + 100 * __DAY, endUnix: __NOW + 102 * __DAY },
  { id: 'arrlfd', startUnix: __NOW + 190 * __DAY, endUnix: __NOW + 191 * __DAY },
] }
export async function getFdRuleset(): Promise<any> { return { event: localStorage.getItem('probe.contest') ?? 'arrlrtty', sentSettings: ['contest_qth_state', 'fd_section'], role: 'w_ve', exchange: ['599', 'IL'], problem: '', bannedModes: [] } }
export async function previewFdRuleset(patch: any): Promise<any> { return { event: patch?.fdEvent || 'arrlfd', sentSettings: [], problem: '' } }
export async function listCustomContests(): Promise<any> { return [__own('custom_club_sprint', 'Club Sprint'), __own('custom_tuesday', 'Tuesday Night Net'), __own('custom_long', 'County Hunters Weekend Marathon on Every Band and Mode')] }
export async function listUnusableCustomContests(): Promise<any> { return [] }
`

const HELPERS = `
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
  const holds = (o, i, slack = 0.75) => i.left >= o.left - slack && i.right <= o.right + slack && i.top >= o.top - slack && i.bottom <= o.bottom + slack
  const meets = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
  const topmost = (el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t != null && (t === el || el.contains(t)) }
  const drawn = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const box = () => document.querySelector('.contest-picker-box')
  const scroller = () => document.querySelector('.settings-scroll')
  const field = () => document.querySelector('#settings-contest-pick .contest-picker-trigger')
  // What the list must never cover: every stop control drawn, the shell's bars, and Settings' Save.
  const guarded = () => [
    ...[...document.querySelectorAll('[data-stop-control]')].filter(drawn).map((el) => ['stop control "' + (el.textContent.trim() || el.getAttribute('aria-label') || el.getAttribute('data-stop-control')) + '"', el]),
    ...[...document.querySelectorAll('header.shell-bar, .shell-row')].filter(drawn).map((el) => ['the shell bar', el]),
    ...[...document.querySelectorAll('.settings-form button[type=submit]')].filter(drawn).map((el) => ['Save', el]),
  ]
`

/** The list as it stands (open or not), and everything it is judged against. */
const MEASURE = `(() => { ${HELPERS}
  const b = box(), sc = scroller()
  const out = {
    open: !!b,
    page: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
    tab: sc ? sc.scrollWidth - sc.clientWidth : null,
    stops: [...document.querySelectorAll('[data-stop-control]')].filter(drawn).length,
  }
  if (!b) return out
  const r = rect(b), rows = b.querySelector('.contest-pick-rows'), rr = rect(rows)
  out.box = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]
  out.placed = b.getAttribute('data-placed')
  out.inWindow = holds({ left: 0, top: 0, right: innerWidth, bottom: innerHeight }, r)
  out.inTab = holds(rect(sc), r)
  // Whole: the width it was given, in one piece (a box fragmented by the columns is narrower, or several).
  out.asked = parseFloat(b.style.width)
  out.whole = Math.abs(r.width - out.asked) < 1.5 && b.getClientRects().length === 1
  out.list = rows.scrollWidth - rows.clientWidth
  out.listTall = rows.scrollHeight > rows.clientHeight
  const inView = [...b.querySelectorAll('button[role=radio]')].filter((row) => { const q = rect(row); return q.top >= rr.top - 0.5 && q.bottom <= rr.bottom + 0.5 })
  out.rows = b.querySelectorAll('button[role=radio]').length
  out.rowsInView = inView.length
  out.rowsCovered = inView.filter((row) => !topmost(row)).map((row) => row.textContent.slice(0, 30))
  out.searchSeen = topmost(b.querySelector('.contest-pick-search'))
  out.footSeen = topmost(b.querySelector('.contest-picker-foot'))
  out.searchFocused = document.activeElement === b.querySelector('.contest-pick-search')
  out.covered = guarded().filter(([, el]) => meets(rect(el), r) || !topmost(el)).map(([name]) => name)
  out.guarded = guarded().length
  return out
})()`

const OPEN = `(() => { ${HELPERS} const f = field(); if (!f || f.disabled) return false; if (!box()) f.click(); return true })()`
const CLOSE = `(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1 })()`
const CARD = `(() => { ${HELPERS}
  const cards = document.querySelector('.settings-cards'), ev = document.getElementById('settings-contest-pick')
  const others = [...cards.querySelectorAll(':scope > .settings-slot > .settings-section')].filter((s) => s !== ev)
  return { cards: Math.round(rect(cards).width), event: Math.round(rect(ev).width), columns: new Set(others.map((s) => Math.round(rect(s).left))).size,
    narrowest: Math.round(Math.min(...others.map((s) => rect(s).width))) }
})()`
const CHIPS = `(() => { ${HELPERS}
  const pill = document.querySelector('#settings-contest-pick .theme-switcher'), p = rect(pill)
  const chips = [...pill.querySelectorAll('button')]
  return { n: chips.length, out: chips.filter((c) => !holds(p, rect(c))).map((c) => c.textContent), sideways: pill.scrollWidth - pill.clientWidth, names: chips.map((c) => c.textContent) }
})()`

/** Where the keyboard is, in the list's terms. */
const WHERE = `(() => { ${HELPERS}
  const a = document.activeElement, b = box(), f = field()
  const at = !a || a === document.body ? 'nowhere'
    : a === f ? 'the field'
    : a.classList.contains('contest-pick-search') ? 'the search box'
    : a.getAttribute('role') === 'radio' ? 'a row'
    : a.classList.contains('contest-picker-foot') ? 'the foot'
    : a.classList.contains('contest-pick-rows') ? "the rows' scroller"
    : b && b.contains(a) ? 'something else in the list'
    : f && (f.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'after the field'
    : 'before the field'
  return { at, open: !!b }
})()`
/** Press Tab (Shift+Tab with `back`) as a keyboard does, and say where the keyboard went. */
async function press(p, back = false) {
  const k = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: back ? 8 : 0 }
  await p.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k })
  await p.call('Input.dispatchKeyEvent', { type: 'keyUp', ...k })
  await sleep(150)
  return p.evaluate(WHERE)
}
/** 7: the walk, from a freshly opened list. Returns its faults; `plant` runs in the page first. */
async function tabWalk(p, plant) {
  const f = []
  await p.evaluate(OPEN)
  await app.settle(p, MEASURE, 20, 150)
  if (plant) await p.evaluate(plant)
  const start = await p.evaluate(WHERE)
  const steps = [start]
  for (const want of ['a row', 'the foot']) {
    const got = await press(p)
    steps.push(got)
    if (got.at !== want || !got.open) f.push(`Tab went to ${got.at}${got.open ? '' : ' (list closed)'}, not ${want}`)
  }
  const out = await press(p)
  steps.push(out)
  if (out.open || out.at !== 'after the field') f.push(`Tab off the foot: ${out.open ? 'the list stayed open' : 'closed'}, the keyboard on ${out.at}, not on what follows the field`)
  await p.evaluate(OPEN)
  await app.settle(p, MEASURE, 20, 150)
  const back = await press(p, true)
  steps.push(back)
  if (back.open || back.at !== 'the field') f.push(`Shift+Tab off the search box: ${back.open ? 'the list stayed open' : 'closed'}, the keyboard on ${back.at}, not the field`)
  if (start.at !== 'the search box') f.push(`the walk started on ${start.at}, not the search box`)
  console.log(`contestpick-probe: Tab walk${plant ? ' (CONTROL)' : ''}: ${steps.map((x) => x.at + (x.open ? '' : ' [closed]')).join(' → ')}`)
  return f
}

let code = 0
const red = (msg) => { console.error(`contestpick-probe: RED ${msg}`); code = code || 1 }
const never = (msg) => { console.error(`contestpick-probe: ${msg}`); code = 2 }

function faults(tag, m, { open }) {
  const f = []
  if (m.page > 1) f.push(`the page scrolls sideways by ${m.page} px`)
  if (m.tab > 1) f.push(`the Settings tab scrolls sideways by ${m.tab} px`)
  if (!open) return f.map((s) => `${tag}: ${s}`)
  if (!m.open) return [`${tag}: the list did not open`]
  if (m.placed !== 'yes') f.push('the list was never placed')
  if (!m.inWindow) f.push(`the list is not inside the window (${m.box})`)
  if (!m.inTab) f.push(`the list is not inside the Settings scroller (${m.box})`)
  if (!m.whole) f.push(`the list is not whole: ${m.box[2]} px wide, asked ${m.asked}`)
  if (m.list > 1) f.push(`the list scrolls sideways by ${m.list} px`)
  if (!m.rowsInView) f.push('no row of the list is in view')
  if (m.rowsCovered.length) f.push(`rows are covered: ${m.rowsCovered.join(', ')}`)
  if (!m.searchSeen) f.push('the search box is covered')
  if (!m.footSeen) f.push('"Build or import your own…" is covered')
  if (!m.searchFocused) f.push('the caret is not in the search box')
  if (m.covered.length) f.push(`the list covers ${m.covered.join(', ')}`)
  if (!m.guarded) f.push('nothing to guard was found (no Save, no shell bar): the cover check measured nothing')
  return f.map((s) => `${tag}: ${s}`)
}

const app = await startApp('contestpick', { stub: STUB })
const DRAWN = `document.querySelectorAll('.settings-tabs [role=tab]').length || null`
async function openContesting(size, storage = {}) {
  const p = await app.openPage('settings', size, { 'nexus-ui-scale-mode': '100', ...storage })
  if (!(await app.settle(p, DRAWN, 80, 300))) { never(`Settings never drew at ${size.name}`); await p.close(); return null }
  await sleep(600)
  await p.evaluate(`[...document.querySelectorAll('.settings-tabs [role=tab]')].find((t) => t.getAttribute('aria-selected') !== null && /contest/i.test(t.title + t.textContent) || t === document.querySelectorAll('.settings-tabs [role=tab]')[0] && false)?.click(); 1`)
  if (!(await app.settle(p, `document.getElementById('settings-contest-pick') ? 1 : null`, 40, 200))) {
    // A language whose tab is not named "contest…": the tab is found by the section it holds.
    const n = await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]').length`)
    for (let i = 0; i < n; i++) {
      await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${i}].click(); 1`)
      await sleep(250)
      if (await p.evaluate(`!!document.getElementById('settings-contest-pick')`)) break
    }
  }
  if (!(await app.settle(p, `document.getElementById('settings-contest-pick') ? 1 : null`, 20, 200))) { never(`Contesting never drew at ${size.name}`); await p.close(); return null }
  await sleep(700)
  return p
}

try {
  try { await fetch(app.origin + '/src/main.tsx') } catch {}

  for (const run of RUNS) {
    const tag = `${run.size.name} at the app's ${run.zoom} %`
    const p = await openContesting(run.size, { 'nexus-ui-scale-mode': run.zoom })
    if (!p) continue
    const closed = await p.evaluate(MEASURE)
    for (const f of faults(tag + ', closed', closed, { open: false })) red(f)
    if (!(await p.evaluate(OPEN))) { red(`${tag}: no Contest field to open`); await p.close(); continue }
    const open = await app.settle(p, MEASURE, 30, 150)
    console.log(`contestpick-probe: ${tag}: ${JSON.stringify(open)}`)
    for (const f of faults(tag, open, { open: true })) red(f)
    if (open.rows < 20) red(`${tag}: the list holds ${open.rows} rows, fewer than the contests and the operator's own`)
    // 4. scrolling the tab closes it (where the tab has anywhere to scroll).
    const scrolled = await p.evaluate(`(async () => { const sc = document.querySelector('.settings-scroll'); if (sc.scrollHeight <= sc.clientHeight + 4) return 'no scroll'
      sc.scrollTop = 40; await new Promise((r) => setTimeout(r, 400)); const gone = !document.querySelector('.contest-picker-box'); sc.scrollTop = 0; return gone ? 'closed' : 'open' })()`)
    if (scrolled === 'open') red(`${tag}: scrolling the tab left the list open`)
    if (scrolled === 'no scroll') red(`${tag}: the tab has nothing to scroll, so the close-on-scroll check measured nothing`)
    // 5. the Event card across every column.
    const card = await p.evaluate(CARD)
    if (run.floor) {
      if (card.columns < 2) red(`${tag}: the cards stand in ${card.columns} column, so the span check measured nothing`)
      if (card.event < card.cards - 2) red(`${tag}: the Event card is ${card.event} px wide, the cards ${card.cards}: it does not span the columns`)
      // The control in place: a card that keeps to one column is there to be told from one that spans.
      if (card.narrowest > card.cards * 0.6) red(`${tag}: no card keeps to one column (the narrowest is ${card.narrowest} px of ${card.cards}), so the span check measured nothing`)
    }
    console.log(`contestpick-probe: ${tag}: scroll ${scrolled}; cards ${JSON.stringify(card)}`)

    if (run.size === FLOOR && run.zoom === '100') {
      // ── 7. the Tab walk ──
      if (await p.evaluate(CLOSE)) await sleep(200)
      for (const f of await tabWalk(p)) red(`${tag}: ${f}`)
      // ── THE CONTROLS ──
      // (a) un-fixed and unbounded inside the card: it must be caught leaving the scroller.
      await p.evaluate(OPEN)
      await app.settle(p, MEASURE, 20, 150)
      await p.evaluate(`(() => { const b = document.querySelector('.contest-picker-box'), card = document.getElementById('settings-contest-pick')
        card.style.position = 'relative'; card.appendChild(b); Object.assign(b.style, { position: 'absolute', maxHeight: 'none', top: '100%', left: '0px' }); return 1 })()`)
      await sleep(300)
      const loose = await p.evaluate(MEASURE)
      const caughtLoose = faults(tag, loose, { open: true }).filter((s) => /not inside the Settings scroller|not inside the window/.test(s))
      console.log(`contestpick-probe: CONTROL un-fixed: ${JSON.stringify(caughtLoose)}`)
      if (!caughtLoose.length) red('CONTROL FAILED: the list un-fixed and unbounded inside the card was not seen leaving the scroller; the check cannot fail')
      await p.close()

      // (b) a 2400 px row in the list: a sideways scroll must be seen.
      const q = await openContesting(run.size)
      if (q) {
        await q.evaluate(OPEN)
        await app.settle(q, MEASURE, 20, 150)
        await q.evaluate(`(() => { const s = document.createElement('div'); s.style.cssText = 'width:2400px;height:4px;flex:none'; document.querySelector('.contest-picker-box .contest-pick-rows').appendChild(s); return 1 })()`)
        const wide = await q.evaluate(MEASURE)
        const caughtWide = faults(tag, wide, { open: true }).filter((s) => /sideways/.test(s))
        console.log(`contestpick-probe: CONTROL wide row: ${JSON.stringify(caughtWide)}`)
        if (!caughtWide.length) red('CONTROL FAILED: a planted 2400 px row was not seen as a sideways scroll; the check cannot fail')
        // (c) the box moved over the first guarded control: it must be caught covering it.
        const moved = await q.evaluate(`(() => { ${HELPERS} const g = guarded()[0]; if (!g) return null; const r = rect(g[1]); const b = box(); Object.assign(b.style, { top: r.top + 'px', left: Math.max(0, r.left - 20) + 'px', bottom: '' }); return g[0] })()`)
        await sleep(200)
        const over = await q.evaluate(MEASURE)
        console.log(`contestpick-probe: CONTROL moved over ${moved}: ${JSON.stringify(over.covered)}`)
        if (!moved || !over.covered.length) red('CONTROL FAILED: a list moved over a guarded control was not seen covering it; the check cannot fail')
        await q.close()
      }
      // (d) every row out of the Tab order and the scroller left focusable: the walk must catch it.
      const k = await openContesting(run.size)
      if (k) {
        const trapped = await tabWalk(k, `(() => { const b = document.querySelector('.contest-picker-box'); b.querySelector('.contest-pick-rows').removeAttribute('tabindex'); b.querySelectorAll('button[role=radio]').forEach((r) => r.setAttribute('tabindex', '-1')); return 1 })()`)
        console.log(`contestpick-probe: CONTROL rows out of the Tab order: ${JSON.stringify(trapped)}`)
        if (!trapped.length) red('CONTROL FAILED: rows out of the Tab order with a focusable scroller were not caught in the Tab walk; the check cannot fail')
        await k.close()
      }
      continue
    }
    await p.close()
  }

  // ── 6. the three chips in their pill, nine languages, at the floor ──
  for (const locale of LOCALES) {
    const p = await openContesting(FLOOR, { 'nexus.locale': locale })
    if (!p) continue
    const m = await p.evaluate(CHIPS)
    if (m.n !== 3) red(`${locale}: the Event switch draws ${m.n} chips, not 3`)
    if (m.out.length || m.sideways > 1) red(`${locale}: chips stand outside their pill: ${m.out.join(', ') || `${m.sideways} px sideways`}`)
    console.log(`contestpick-probe: ${locale}: ${JSON.stringify(m.names)}`)
    await p.close()
  }
} finally {
  await app.stop()
}

console.log(code ? `contestpick-probe: exit ${code}` : `contestpick-probe: PASS — the list whole and inside the Settings scroller, clear of Stop TX, the shell bars and Save, nothing sideways, closed by a scroll, the Event card across the columns, Tab walked as a dropdown, at ${RUNS.map((r) => `${r.size.name} (${r.zoom} %)`).join(', ')}; the chips in their pill in nine languages; each control caught`)
process.exit(code)
