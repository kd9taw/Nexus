// The Satellites tracking ■ stop on screen and topmost, in the real app in real Chrome: `scripts/browser-probe --desktop satstop`.
// And Stop TX beside it: in the section's row, and in the Satellites window, with Esc (satstop-tx.mjs says what is held).
//
// THE GUARANTEE. While a satellite track runs (the rotor and Doppler driven), the Satellites section's ■ stop
// (`.sats-track-stop`, stop_sat_track) is drawn in the section toolbar at the head of the schedule, FULLY inside the
// window and the topmost thing over its whole face, with nothing scrolled: at every size of the matrix (every screen ×
// every OS scaling, probe/sizes.mjs MATRIX, the best-effort windows under the comfort floor included), with each of
// the schedule pane's tabs shown (Schedule, Birds where the board has no Birds box, Sked), and with a bird open (its
// arm bar in the Pass box). Exactly one ■ stop is drawn, never inside a tab panel. English everywhere; German and
// Russian, whose words are longest, at the floor, the smallest window and 1080p.
//
// WHY. The ■ stop moved from the arm bar across the top of the old two-column page into the section toolbar of the
// section's board (the design's rule: one place whatever is open, never in a tab or a scrolled box). The toolbar is one
// line that cuts its words before any control: this probe proves the cut never reaches the ■ stop and nothing covers it.
//
// HOW "ON SCREEN AND TOPMOST" IS READ (stopvisible's reading): the button's whole box is inside the window, and at each
// point of a 5 × 3 grid across its face the topmost element is the button, every element lifted into hit-testing
// while it reads (a notice that lets clicks through still covers what it hides).
//
// WHILE THE BOARD IS EDITED (the board editor, at every size, English): the same reading, with the Satellites board in
// edit mode, with ＋ Add panel's drawer open (which stands beside the table: a panel is added from it by a real
// click and its ✕ is reached the same way), after two panels are sent to the top edge (none may stand above the
// table, and the stop is read without scrolling), again after a panel is taken off it, and with four pop-ups up;
// and with each dialog and menu the screen can open (the import dialog, the rename and tags dialogs, Satellites' own arm
// confirm, and every control on the page that opens a menu): nothing is drawn through a dialog (the operator's
// ruling), so with a dialog open one real click where the ■ stop is drawn stops nothing; once the dialog is closed
// (Cancel), the ■ stop is back and one real click on it stops the track once and asks for the station's halt zero
// times; with a menu open and nothing drawn over the ■ stop, the FIRST real click on it stops the track once, asks for
// no halt and closes the menu (no Esc first; only a menu that stands over it is closed with Esc before the click, and
// is named); and with the
// activity offer in the second row (which may not make the row taller or take the keyboard) and after its Switch; the section's own table has no edit cap and nothing in it is
// inert; one press of the ■ stop stops the track exactly once.
//
// THE STUB. realapp.mjs's real app with four more answers: a running track (rotor+doppler, the badge's longest
// words), a bird's detail, no transponder held, and settings with a grid square (so the schedule and its tabs draw). Nothing is clicked that arms, picks or moves anything: the probe
// presses tabs and a bird's name only.
//
// THE CONTROLS, run every time: a box planted over the ■ stop at the floor must be caught; and, at the floor in
// English, a menu opened again with a modal menu's page lock planted must leave the first click stopping nothing. If
// either is not, its check cannot fail and the probe says so instead of passing.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the screen never drew
import { startApp, pool, sleep } from './realapp.mjs'
import { MATRIX, FLOOR, BELOW_FLOOR, FHD } from './sizes.mjs'
import { ROW_STOP, rowStopChecks, stopTxJobs } from './satstop-tx.mjs'

const STUB = `
// The pass's AOS and LOS are frozen when the stub loads, as the station freezes them for the pass it tracks: an AOS
// that slid with the clock was a new pass at every 2 s poll, each raising its own half-minute pass alert, so a stack of
// them stood over the board's lower right all the time (where a panel's More menu is), whatever the probe closed.
// The LOS is far enough off that the pass outlasts a page's whole run.
const PASS_T0 = Math.floor(Date.now() / 1000)
export async function getSatTrackStatus(): Promise<any> {
  const now = Math.floor(Date.now() / 1000)
  return { name: 'ISS (ZARYA)', state: 'tracking', mode: 'rotor+doppler', dopplerDownlink: true, dopplerUplink: true, uplinkOffer: 'none',
    uplinkOfferMap: null, uplinkRadio: 'IC-9700', uplinkRadioId: 1, azDeg: 182, elDeg: 58, aosAzDeg: 100, maxElDeg: 62, satAzDeg: 183,
    satElDeg: 58, rangeKm: 812, rangeRateKmS: -5.4, downlinkHz: 437800000, uplinkHz: 145990000, downlinkShiftHz: -2310, uplinkShiftHz: 770,
    transponder: null, transponderIndex: null, inverting: false, offsetHz: 0, halfWidthHz: 0, elementAgeDays: 1.2,
    elementEpochUnix: now - 100000, aosUnix: PASS_T0 - 300, losUnix: PASS_T0 + 1200 }
}
// One pass still to come, of a second bird the station chases: the schedule row whose Track button arms a pass (the
// arm confirm's way in). The tracked bird's own pass is the one running.
export async function getSatPassNeeds(names: string[]): Promise<any> {
  const now = Math.floor(Date.now() / 1000)
  return (names ?? []).filter((n) => n !== 'ISS (ZARYA)').map((name, i) => ({ name, norad: 27607 + i, aosUnix: now + 2400 + i * 900, losUnix: now + 3000 + i * 900, maxElDeg: 41, aosAzDeg: 205, losAzDeg: 38, status: 'alive', earn: null }))
}
export async function getSatDetail(name: string): Promise<any> {
  // Elements twenty days old: past the fourteen at which arming a pass asks first (the arm confirm, a dialog).
  const old = { name, norad: 25544, status: 'alive', transmitters: [], dataFetchedAt: null, pass: null, passTrack: [], elementAgeDays: 20 }
  // In the Satellites window (satstop-tx.mjs) the bird has its pass and its transponder too, so the pass circle and the
  // frequencies are drawn there.
  if (!location.search.includes('panel=sats')) return old
  const pass = { name, norad: 25544, aosUnix: PASS_T0 - 300, losUnix: PASS_T0 + 1200, maxElDeg: 62, aosAzDeg: 318, losAzDeg: 142, status: 'alive', earn: null }
  return { ...old, pass, dataFetchedAt: PASS_T0 - 5000, transmittersCovered: true,
    transmitters: [{ description: 'Mode V/U (J) Linear Transponder', alive: true, mode: 'SSB', uplinkLowHz: 145935000, uplinkHighHz: 145995000, downlinkLowHz: 435610000, downlinkHighHz: 435670000, invert: true, uplinkMode: 'LSB', downlinkMode: 'USB', kind: 'Transponder' }],
    passTrack: Array.from({ length: 41 }, (_, i) => [pass.aosUnix + (i / 40) * 1500, (318 + (i / 40) * 184) % 360, 62 * Math.sin((Math.PI * i) / 40)]) }
}
export async function getSatTransponder(): Promise<any> { return null }
// The ■ stop's own command, counted (the edit-mode row presses it once).
export async function stopSatTrack(): Promise<any> { (globalThis as any).__satStops = ((globalThis as any).__satStops ?? 0) + 1; return null }
// The station's halt, counted too: a press of the ■ stop stops the TRACK and must never ask for this as well (it would
// cut a transmission the operator did not mean to end).
export async function haltTx(): Promise<any> { (globalThis as any).__halts = ((globalThis as any).__halts ?? 0) + 1; return null }
// A grid square, so the schedule pane and its tabs draw (the stub's settings have none).
export async function getSettings(): Promise<any> { return { ...settingsFixture, mygrid: 'EN52' } }
`

const LOCALES = ['en', 'de', 'ru']
const LOCALE_SIZES = new Set([FLOOR.name, BELOW_FLOOR.name, FHD.name])
const LIFT_CSS = '* { pointer-events: auto !important }'
/** The lock a modal Radix menu puts on the page: the first-click control. */
const LOCK_CSS = 'body { pointer-events: none !important } [data-radix-popper-content-wrapper] { pointer-events: auto !important }'
const PLANT = `(() => { const b = document.querySelector('.sats-track-stop').getBoundingClientRect(); const d = document.createElement('div');
  d.style.cssText = 'position:fixed;z-index:99999;background:red;left:' + b.left + 'px;top:' + b.top + 'px;width:' + b.width + 'px;height:' + b.height + 'px'; document.body.appendChild(d); 1 })()`

/** The ■ stops on the page and whether the one is whole, on screen, topmost, in the toolbar and in no tab panel. */
const MEASURE = `(() => {
  if (!document.querySelector('.sats-lead')) return null
  const stops = [...document.querySelectorAll('.sats-track-stop')].filter((b) => b.closest('[hidden]') == null && b.getBoundingClientRect().width > 0)
  const tabs = [...document.querySelectorAll('.sats-tabs [role="tab"]')].map((t) => (t.getAttribute('aria-selected') === 'true' ? '*' : '') + t.textContent.trim().slice(0, 12))
  if (stops.length !== 1) return { n: stops.length, tabs, ok: false }
  const b = stops[0]
  const lift = document.createElement('style'); lift.textContent = ${JSON.stringify(LIFT_CSS)}; document.head.appendChild(lift)
  const q = b.getBoundingClientRect()
  const inside = q.left >= -0.5 && q.top >= -0.5 && q.right <= innerWidth + 0.5 && q.bottom <= innerHeight + 0.5
  let covered = 0, by = null
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
    const x = q.left + q.width * (0.12 + 0.19 * i), y = q.top + q.height * (0.2 + 0.3 * j)
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { covered++; continue }
    const t = document.elementFromPoint(x, y)
    if (!(t === b || b.contains(t))) { covered++; by ??= t ? String(t.className || t.tagName).slice(0, 32) : 'nothing' }
  }
  lift.remove()
  const inToolbar = b.closest('.sats-toolbar') != null, inTab = b.closest('[role="tabpanel"]') != null
  // …and live: not inside anything made inert (the board editor makes a panel's content inert under its cap; the
  // section's own table has no cap, so the ■ stop must never be).
  const inert = b.closest('[inert]') != null || b.disabled
  return { n: 1, tabs, box: [q.left, q.top, q.width, q.height].map(Math.round), inside, covered, by, inToolbar, inTab, inert, ok: inside && covered === 0 && inToolbar && !inTab && !inert }
})()`

// SATSTOP_ONLY=tx: a local run of the Satellites window and of the row's languages alone (satstop-tx.mjs); =window or
// =section, one of the two.
const TX_ONLY = ['tx', 'window', 'section'].includes(process.env.SATSTOP_ONLY)
const app = await startApp('satstop', { stub: STUB })
let failed = 0
let editRows = 0
let paletteRows = 0
let addRows = 0
let topRows = 0
let toastRows = 0
let dialogRows = 0
let haltRows = 0
let offerRows = 0
let menuFirstRows = 0
let txStates = 0
/** The first-click check's control: null until it runs, then whether the planted lock was caught. */
let lockControl = null
const menuCovered = new Set()
const overlays = new Set()
const skipped = new Set()
/** A real click at the centre of the element `expr` names, if that centre is on screen and the element (or something
 *  in it) is topmost there; else what is in the way. Answers true, or the reason nothing was clicked. */
async function realClick(p, expr) {
  const at = await p.evaluate(`(() => { const el = ${expr}; if (!el) return { why: 'not on the page' }; const q = el.getBoundingClientRect(); const x = q.left + q.width / 2, y = q.top + q.height / 2; if (q.width < 1 || q.height < 1 || x < 0 || y < 0 || x > innerWidth || y > innerHeight) return { why: 'off screen at ' + Math.round(x) + ',' + Math.round(y) }; const top = document.elementFromPoint(x, y); return top && (top === el || el.contains(top)) ? { x, y } : { why: 'covered by ' + (top ? top.tagName.toLowerCase() + '.' + String(top.className).split(' ')[0] : 'nothing') } })()`)
  if (at.why) return at.why
  for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 })
  return true
}
let drew = true
try {
  try { await fetch(app.origin + '/src/main.tsx') } catch {}
  const jobs = []
  // SATSTOP_SIZES=1366×768 narrows a local run to the sizes whose names begin so.
  const ONLY = process.env.SATSTOP_SIZES
  for (const size of MATRIX.filter((m) => !ONLY || ONLY.split(',').some((n) => m.name.startsWith(n)))) for (const loc of LOCALES) {
    if (loc !== 'en' && !LOCALE_SIZES.has(size.name)) continue
    jobs.push(async () => {
      const lines = []
      const p = await app.openPage('sats', size, { 'nexus.locale': loc, 'nexus-ui-scale-mode': '100', 'nexus.sats.chasing': JSON.stringify(['ISS (ZARYA)', 'SO-50']) })
      try {
        const first = await app.settle(p, MEASURE, 80, 250)
        if (first == null) { drew = false; lines.push(`NEVER DREW  ${size.name} ${loc}`); return lines }
        const check = async (state) => {
          const m = await app.settle(p, MEASURE, 20, 150)
          const ok = m?.ok === true
          if (!ok) failed++
          lines.push(`${ok ? 'ok ' : 'RED'}  ${size.name.padEnd(22)} ${loc}  ${state.padEnd(12)} ${JSON.stringify(m)}`)
          // Stop TX beside it, in the shell's second row (satstop-tx.mjs), in the same state.
          let tx = await p.evaluate(ROW_STOP)
          if (tx?.ok !== true) tx = await app.settle(p, ROW_STOP, 20, 150)
          if (tx?.ok !== true) failed++
          txStates++
          lines.push(`${tx?.ok === true ? 'ok ' : 'RED'}  ${size.name.padEnd(22)} ${loc}  ${state.padEnd(12)} Stop TX ${JSON.stringify(tx)}`)
        }
        // Each tab in turn: pressed by its index, as the strip draws them.
        const nTabs = await p.evaluate(`document.querySelectorAll('.sats-tabs [role="tab"]').length`)
        for (let i = 0; i < nTabs; i++) {
          await p.evaluate(`document.querySelectorAll('.sats-tabs [role="tab"]')[${i}].click(); 1`)
          await sleep(200)
          await check(`tab ${i + 1}/${nTabs}`)
        }
        await rowStopChecks(app, p, (ok, what, detail) => { if (!ok) failed++; lines.push(`${ok ? 'ok ' : 'RED'}  ${size.name.padEnd(22)} ${loc}  ${what}: ${detail}`) })
        // A bird open: its name pressed in the bird list (the Birds tab first where there is one).
        await p.evaluate(`(() => { const tabs = [...document.querySelectorAll('.sats-tabs [role="tab"]')]; if (tabs.length === 3) tabs[1].click(); return 1 })()`)
        await sleep(200)
        const opened = await p.evaluate(`(() => { const b = document.querySelector('.sat-pick'); if (!b) return false; b.click(); return true })()`)
        if (opened) await check('bird open')
        else { failed++; lines.push(`RED  ${size.name} ${loc}  no bird to open (the bird list is missing)`) }
        // THE BOARD BEING EDITED (the row's Boards ▸ Edit this board…, begun here as that entry begins it): the ■ stop is
        // still whole, topmost, in the toolbar and LIVE, before and after a panel is taken off the board; one press of
        // it stops the track.
        if (loc === 'en') {
          const began = await p.evaluate(`import('/src/components/boardEditSession.ts').then((m) => m.enterBoardEdit('section-sats'))`)
          await sleep(400)
          const editing = await p.evaluate(`({ frame: !!document.querySelector('.section-board .board-frame[data-board-editing]'), caps: document.querySelectorAll('.section-board .board-edit-cap').length, leadCap: !!document.querySelector('.section-board .board-widget[data-widget="satSchedule"] .board-edit-cap') })`)
          if (!began || !editing.frame) { failed++; lines.push(`RED  ${size.name} ${loc}  edit mode did not begin on the Satellites board ${JSON.stringify({ began, ...editing })}`) }
          else {
            if (editing.leadCap) { failed++; lines.push(`RED  ${size.name} ${loc}  the section's own table has an edit cap`) }
            await check('editing')
            // ＋ Add panel open: the drawer stands over the board's right edge, and the ■ stop must still be on top.
            await p.evaluate(`document.querySelector('.shell-edit-add')?.click(); 1`)
            await sleep(400)
            if (!(await p.evaluate(`!!document.querySelector('.section-board .board-palette')`))) { failed++; lines.push(`RED  ${size.name} ${loc}  ＋ Add panel did not open the palette on the Satellites board`) }
            else {
              await check('palette open')
              paletteRows++
              // THE PALETTE CAN BE USED THERE: it stands beside the table, not under it. A row is added by a REAL click
              // (the pointer lands on whatever is topmost at the row's centre, which must be the row), the ■ stop is read
              // again with the panel on the board, and the palette's own ✕ is reached the same way.
              const before = await p.evaluate(`[...document.querySelectorAll('.section-board .board-widget')].map((w) => w.dataset.widget)`)
              const row = await p.evaluate(`(() => { const r = document.querySelector('.section-board .board-palette [role="option"]:not([data-on])'); if (!r) return null; r.scrollIntoView({ block: 'nearest' }); return r.dataset.widget })()`)
              const hit = row && (await realClick(p, `document.querySelector('.section-board .board-palette [role="option"][data-widget="${row}"]')`))
              await sleep(500)
              const after = await p.evaluate(`[...document.querySelectorAll('.section-board .board-widget')].map((w) => w.dataset.widget)`)
              if (!row) { failed++; lines.push(`RED  ${size.name} ${loc}  the palette offers no panel to add`) }
              else if (hit !== true) { failed++; lines.push(`RED  ${size.name} ${loc}  the palette's row for "${row}" cannot be clicked: ${hit}`) }
              else if (after.length !== before.length + 1 || !after.includes(row)) { failed++; lines.push(`RED  ${size.name} ${loc}  a click on the palette's row for "${row}" added nothing (${before.length} panels, then ${after.length})`) }
              else { await check('panel added'); addRows++ }
              if (await p.evaluate(`!!document.querySelector('.section-board .board-palette')`)) {
                const shut = await realClick(p, `document.querySelector('.section-board .board-palette .be-palette-head button')`)
                if (shut !== true) { failed++; lines.push(`RED  ${size.name} ${loc}  the palette's ✕ cannot be clicked: ${shut}`) }
              }
            }
            await sleep(300)
            if (await p.evaluate(`!!document.querySelector('.section-board .board-palette')`)) { failed++; lines.push(`RED  ${size.name} ${loc}  the palette did not close`) }
            // NOTHING GOES ABOVE THE TABLE, OR TO ITS LEFT. Two panels are each sent to the board's top edge, to its left
            // edge and to the left half of the table's own column, as a drop there sends them (the editor's own move, at
            // the size on screen). Whatever the editor answers, no panel may stand above the table afterwards AS DRAWN (a
            // narrow window merges columns, the left one's panels first, so a panel to its left is above it there), and
            // the ■ stop is read as it is, WITHOUT scrolling: every row above the table would push its toolbar down,
            // below the fold of a short window.
            const tops = await p.evaluate(`import('/src/features/boards/boardEditMode.ts').then((m) => { const api = m.currentBoardEdit(); const tier = document.querySelector('.section-board .board-canvas')?.getAttribute('data-edit-tier'); const keys = [...document.querySelectorAll('.section-board .board-edit-cap[data-edit-item]')].map((c) => c.getAttribute('data-edit-item')).slice(0, 2); if (!api || !tier) return null; const table = document.querySelector('.section-board .board-widget[data-widget="satSchedule"]')?.getAttribute('data-item'); const at = { region: 'canvas', tier }; return { keys, moved: keys.flatMap((key) => [{ to: 'edge', side: 'top' }, { to: 'edge', side: 'left' }, { to: 'split', anchor: table, side: 'left' }].map((target) => api.move({ kind: 'panel', key }, target, at))) } })`)
            await sleep(500)
            if (!tops || tops.keys.length === 0) { failed++; lines.push(`RED  ${size.name} ${loc}  no panel to send to the top edge ${JSON.stringify(tops)}`) }
            else {
              const above = await p.evaluate(`(() => { const t = document.querySelector('.section-board .board-widget[data-widget="satSchedule"]')?.getBoundingClientRect(); if (!t) return ['no table']; return [...document.querySelectorAll('.section-board .board-widget')].filter((w) => w.dataset.widget !== 'satSchedule' && w.getBoundingClientRect().height > 0 && w.getBoundingClientRect().bottom <= t.top + 1).map((w) => w.dataset.widget) })()`)
              if (above.length) { failed++; lines.push(`RED  ${size.name} ${loc}  after drops on the top edge, the left edge and the table's left half these stand above the Satellites table: ${above.join(', ')} (the editor answered ${JSON.stringify(tops.moved)})`) }
              await check('top-edge drops')
              topRows++
            }
            if (editing.caps > 0) {
              await p.evaluate(`document.querySelector('.section-board .board-edit-cap button.be-x:last-of-type')?.click(); 1`)
              await sleep(500)
              await check('edited')
            }
            // POP-UPS KEEP OFF IT. A satellite's pass alert is a pop-up that stays half a minute, and a few of them
            // stack up the side of the window the ■ stop stands on. Four are raised here, as that alert raises them,
            // and the stop is read with them up: none may lie over it.
            const up = await p.evaluate(`import('/src/toast.ts').then((m) => { for (let i = 0; i < 4; i++) m.pushToast('AO-91 rises in 2 min, a pass worth working: 61° over the north-west, 12 min long (' + i + ')', 'success', 30000, { prominent: true }); return 1 })`)
            await sleep(900)
            const toasts = await p.evaluate(`[...document.querySelectorAll('.ui-toast')].filter((x) => x.getBoundingClientRect().height > 0).length`)
            if (!up || toasts < 1) { failed++; lines.push(`RED  ${size.name} ${loc}  no pop-up was raised (${toasts} on screen)`) }
            else { await check('pop-ups up'); toastRows++ }
            // …and away again: they stand over the board's lower right, where a panel's own controls are, for half a minute.
            await p.evaluate(`document.querySelectorAll('.ui-toast-close').forEach((b) => b.click()); 1`)
            await sleep(400)
            // UNDER A DIALOG, LIKE STOP TX (the operator's ruling: nothing is drawn through a dialog or a menu). With a
            // dialog open, one REAL click where the ■ stop is drawn stops nothing (the dialog takes it); closed, the ■
            // stop is back and one real click on it stops the track exactly once.
            // BESIDE A MENU, THE FIRST CLICK WORKS (MenuParts: every menu is non-modal). With a menu open and nothing
            // drawn over the ■ stop (read with every element lifted into hit-testing, so a lock on the page does not
            // read as a cover), one REAL click on it stops the track once, asks for no halt and closes the menu: no Esc
            // first. Only where the open menu does stand over it is the menu closed with Esc before the click.
            const stopsNow = () => p.evaluate('globalThis.__satStops ?? 0')
            const haltsNow = () => p.evaluate('globalThis.__halts ?? 0')
            const stopBack = async () => { for (let i = 0; i < 40; i++) { if (await p.evaluate(`(() => { const b = document.querySelector('.sats-track-stop'); return !!b && b.getBoundingClientRect().width > 0 })()`)) return true; await sleep(250) } return false }
            const clickStop = async () => { const at = await p.evaluate(`(() => { const q = document.querySelector('.sats-track-stop').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`); for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 }); await sleep(400) }
            const stopCovered = () => p.evaluate(`(() => { const b = document.querySelector('.sats-track-stop'); if (!b) return true; const q = b.getBoundingClientRect(); const x = q.left + q.width / 2, y = q.top + q.height / 2
              const lift = document.createElement('style'); lift.textContent = ${JSON.stringify(LIFT_CSS)}; document.head.appendChild(lift)
              const t = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null; lift.remove(); return !(t === b || b.contains(t)) })()`)
            const dialogUp = (role = 'dialog') => p.evaluate(`!!document.querySelector('[role="${role}"]')`)
            const underDialog = async (name, open, shut, role = 'dialog') => {
              if (!(await stopBack())) { failed++; lines.push(`RED  ${size.name} ${loc}  the ■ stop is not on screen before the ${name} ${role}`); return }
              await open()
              await sleep(500)
              if (!(await dialogUp(role))) { failed++; lines.push(`RED  ${size.name} ${loc}  the ${name} ${role} did not open`); return }
              const n0 = await stopsNow()
              if (role === 'menu' && !(await stopCovered())) {
                const h0 = await haltsNow()
                await clickStop()
                const got = (await stopsNow()) - n0
                const halted = (await haltsNow()) - h0
                if (halted !== 0) { failed++; lines.push(`RED  ${size.name} ${loc}  with the ${name} menu open, the click on the ■ stop asked for the station's halt ${halted} times: it stops the track and nothing else`) }
                if (got !== 1) { failed++; lines.push(`RED  ${size.name} ${loc}  with the ${name} menu open beside it, one real click on the ■ stop stopped the track ${got} times, not once`); return }
                await sleep(300)
                if (await dialogUp('menu')) { failed++; lines.push(`RED  ${size.name} ${loc}  the ${name} menu is still open after the click on the ■ stop`); return }
                menuFirstRows++; overlays.add(`menu, first click: ${name}`)
                // THE CONTROL, once, at the floor in English: the same menu again with the modal menu's lock planted
                // (`pointer-events: none` on <body>, the menu's own layer left live, as a modal Radix menu does it):
                // the same click must stop nothing, or this check cannot fail.
                if (lockControl === null && size.name === FLOOR.name && loc === 'en') {
                  // The click above stopped the track, and the ■ stop is drawn again only when the next one starts:
                  // under load that takes longer than the menu takes to open, and a menu opened first finds no stop
                  // to click, so the control never runs. Wait for the stop, as every other row here does.
                  if (!(await stopBack())) { failed++; lines.push(`RED  ${size.name} ${loc}  the ■ stop is not on screen before the modal-lock control on the ${name} menu`); return }
                  await open()
                  await sleep(500)
                  if (await dialogUp('menu') && !(await stopCovered())) {
                    await p.evaluate(`(() => { const s = document.createElement('style'); s.className = 'probe-lock'; s.textContent = ${JSON.stringify(LOCK_CSS)}; document.head.appendChild(s); return 1 })()`)
                    const c0 = await stopsNow()
                    await clickStop()
                    const through = (await stopsNow()) - c0
                    lockControl = through === 0
                    lines.push(`${lockControl ? 'control ok' : 'CONTROL FAILED'}: with the ${name} menu open and the modal lock planted, a click on the ■ stop stopped the track ${through} times`)
                    await p.evaluate(`document.querySelectorAll('style.probe-lock').forEach((x) => x.remove()); 1`)
                  }
                  await shut()
                  await sleep(300)
                }
                return
              }
              if (role === 'menu') menuCovered.add(name)
              if (role === 'dialog') {
                const h0 = await haltsNow()
                await clickStop()
                const through = (await stopsNow()) - n0
                if (through !== 0) { failed++; lines.push(`RED  ${size.name} ${loc}  with the ${name} dialog open, a click where the ■ stop is drawn stopped the track ${through} times: it is drawn through the dialog`) }
                const halted = (await haltsNow()) - h0
                if (halted !== 0) { failed++; lines.push(`RED  ${size.name} ${loc}  with the ${name} dialog open, a click where the ■ stop is drawn asked for the station's halt ${halted} times`) }
              }
              // (A menu closes on Esc, and Esc is the screen's stop: the halt it asks for is Esc's own, not counted.)
              await shut()
              await sleep(300)
              if (await dialogUp(role)) { failed++; lines.push(`RED  ${size.name} ${loc}  the ${name} ${role} did not close`); return }
              if (!(await stopBack())) { failed++; lines.push(`RED  ${size.name} ${loc}  the ■ stop is not on screen after the ${name} ${role} closed`); return }
              const n1 = await stopsNow()
              const h1 = await haltsNow()
              await clickStop()
              const got = (await stopsNow()) - n1
              const halted = (await haltsNow()) - h1
              if (halted !== 0) { failed++; lines.push(`RED  ${size.name} ${loc}  with the ${name} ${role} closed, the click on the ■ stop asked for the station's halt ${halted} times: it stops the track and nothing else`) }
              if (got !== 1) { failed++; lines.push(`RED  ${size.name} ${loc}  with the ${name} ${role} closed, one real click on the ■ stop stopped the track ${got} times`) }
              else { dialogRows++; overlays.add(`${role}: ${name}`) }
            }
            await underDialog(
              'import',
              () => p.evaluate(`(() => { const i = document.querySelector('input[data-board-import]'); const dt = new DataTransfer(); dt.items.add(new File(['not a board'], 'x.json', { type: 'application/json' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return 1 })()`),
              () => p.evaluate(`[...document.querySelectorAll('.ui-dialog button')].find((b) => /Close|Cancel/.test(b.textContent))?.click(); 1`),
            )
            await underDialog(
              'rename',
              async () => {
                await realClick(p, `document.querySelector('.board-menu-btn')`)
                await sleep(400)
                await realClick(p, `[...document.querySelectorAll('[role="menuitem"]')].find((i) => /^Rename/.test(i.textContent))`)
              },
              () => p.evaluate(`[...document.querySelectorAll('.ui-dialog button')].find((b) => /Cancel/.test(b.textContent))?.click(); 1`),
            )
            await underDialog(
              'tags',
              async () => {
                await realClick(p, `document.querySelector('.board-menu-btn')`)
                await sleep(400)
                await realClick(p, `[...document.querySelectorAll('[role="menuitem"]')].find((i) => /^Tags/.test(i.textContent))`)
              },
              () => p.evaluate(`[...document.querySelectorAll('.ui-dialog button')].find((b) => /Cancel/.test(b.textContent))?.click(); 1`),
            )
            // THE ARM CONFIRM, Satellites' own dialog: working a pass whose elements are past fourteen days asks first.
            await underDialog(
              'arm confirm',
              async () => { const n = await p.evaluate(`(() => { const b = document.querySelector('.sat-work, .sat-track'); b?.click(); return document.querySelectorAll('.sat-work, .sat-track').length })()`); if (!n) lines.push(`note ${size.name} ${loc}  no Work button on the page to arm a pass from`) },
              () => p.evaluate(`[...document.querySelectorAll('.ui-dialog button')].find((b) => /Cancel/.test(b.textContent))?.click(); 1`),
            )
            // EVERY MENU THE SCREEN CAN OPEN: each control on the page that opens a menu (the Boards menu, a panel's
            // options in edit mode, the top bar's own), opened by a real click, one after another. Not the navigation's
            // area buttons: a click on one of those goes to its area, and leaves this screen.
            const TRIGGERS = `[...document.querySelectorAll('[aria-haspopup="menu"]')].filter((b) => !b.disabled && b.getBoundingClientRect().width > 0 && b.closest('[hidden], [inert], .shell-areas, .shell-sections') == null)`
            const menus = await p.evaluate(`${TRIGGERS}.length`)
            for (let m = 0; m < menus; m++) {
              const trigger = `${TRIGGERS}[${m}]`
              const label = await p.evaluate(`(() => { const b = ${trigger}; return b ? (b.getAttribute('aria-label') || b.textContent || b.title || '').trim().slice(0, 30) : null })()`)
              if (label == null) continue
              // A control that is not on screen without scrolling the board (a panel's options, low on a short window)
              // cannot be pressed with the ■ stop in view: scrolling to it scrolls the table's toolbar away. Not a row.
              const reach = await p.evaluate(`(() => { const q = ${trigger}.getBoundingClientRect(); return q.top >= 0 && q.left >= 0 && q.bottom <= innerHeight && q.right <= innerWidth })()`)
              if (!reach) { skipped.add(label); continue }
              await underDialog(
                label,
                async () => { const hit = await realClick(p, trigger); if (hit !== true) lines.push(`RED  ${size.name} ${loc}  the control that opens the ${label} menu cannot be clicked: ${hit}`) },
                async () => { if (await dialogUp('menu')) { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }) } },
                'menu',
              )
            }
            if (menus === 0) { failed++; lines.push(`RED  ${size.name} ${loc}  the Satellites screen offers no menu to open`) }
            if (!(await stopBack())) { failed++; lines.push(`RED  ${size.name} ${loc}  the ■ stop did not come back after the dialogs and menus`) }
            const before = await p.evaluate('globalThis.__satStops ?? 0')
            const haltsBefore = await haltsNow()
            await p.evaluate(`document.querySelector('.sats-track-stop')?.click(); 1`)
            await sleep(300)
            const after = await p.evaluate('globalThis.__satStops ?? 0')
            const haltsAfter = await haltsNow()
            if (haltsAfter !== haltsBefore) { failed++; lines.push(`RED  ${size.name} ${loc}  a press of the ■ stop asked for the station's halt ${haltsAfter - haltsBefore} times: it stops the track and nothing else`) } else haltRows++
            if (!(await stopBack())) { failed++; lines.push(`RED  ${size.name} ${loc}  the ■ stop did not come back after its press`) }
            // THE ACTIVITY OFFER, in this screen's second row: a second board of Satellites' own, tagged for a
            // satellite pass, and a pass that then starts. The line stands in the row without making it taller (the row
            // is over the screen: a taller row pushes everything down), takes no keyboard, leaves the ■ stop where it
            // was and on top, and a real click on its Switch shows that board, the table and the stop still on it.
            // (Out of edit mode first: while a board is edited the edit bar stands in that place, never the offer.)
            await p.evaluate(`import('/src/components/boardEditSession.ts').then((m) => { m.leaveBoardEdit(); return 1 })`)
            await sleep(400)
            const rowH = () => p.evaluate(`Math.round(document.querySelector('.shell-row')?.getBoundingClientRect().height ?? -1)`)
            const h0 = await rowH()
            const offered = await p.evaluate(`Promise.all([import('/src/features/widgets/boardHost.ts'), import('/src/features/boards/boardLibrary.ts'), import('/src/features/boards/activityOffer.ts')]).then(([h, lib, off]) => { const shown = (h.boardLibraryState().library.homes['section-sats']?.boards ?? [])[0]; if (!shown) return null; let id = null; h.changeBoardLibrary((l) => { const made = lib.copyOf(l, 'section-sats', shown, 'Pass board', []); if (!made.ok) return null; id = made.board.id; const out = lib.setBoardTags(made.library, 'section-sats', id, ['satpass']); return out.ok ? out.library : null }); off.tellActivities({ contest: false, fieldday: false, activation: false, satpass: false }); off.tellActivities({ contest: false, fieldday: false, activation: false, satpass: true }); return id })`)
            await sleep(500)
            const line = await p.evaluate(`(() => { const l = document.querySelector('.shell-row .shell-offer'); if (!l) return null; const q = l.getBoundingClientRect(), r = document.querySelector('.shell-row').getBoundingClientRect(); return { words: l.textContent, inRow: q.top >= r.top - 0.5 && q.bottom <= r.bottom + 0.5, focused: l.contains(document.activeElement) } })()`)
            if (!offered || !line) { failed++; lines.push(`RED  ${size.name} ${loc}  no activity offer stood in the row (board ${offered}, line ${JSON.stringify(line)})`) }
            else {
              const h1 = await rowH()
              if (h1 !== h0 || !line.inRow) { failed++; lines.push(`RED  ${size.name} ${loc}  the activity offer changed the row: ${h0} px high before, ${h1} with it; inside the row: ${line.inRow}`) }
              if (line.focused) { failed++; lines.push(`RED  ${size.name} ${loc}  the activity offer took the keyboard`) }
              await check('offer up')
              const hit = await realClick(p, `document.querySelector('.shell-row .shell-offer-switch')`)
              await sleep(600)
              const shownNow = await p.evaluate(`document.querySelector('.section-board .board-canvas')?.getAttribute('data-board')`)
              if (hit !== true) { failed++; lines.push(`RED  ${size.name} ${loc}  the offer's Switch cannot be clicked: ${hit}`) }
              else if (shownNow !== offered) { failed++; lines.push(`RED  ${size.name} ${loc}  the offer's Switch did not show the offered board (shown "${shownNow}", offered "${offered}")`) }
              else { await check('offer taken'); offerRows++ }
              if (await p.evaluate(`!!document.querySelector('.shell-offer')`)) { failed++; lines.push(`RED  ${size.name} ${loc}  the offer is still up after Switch`) }
            }
            if (after - before !== 1) { failed++; lines.push(`RED  ${size.name} ${loc}  in edit mode one press of the ■ stop stopped the track ${after - before} times`) }
            else editRows++
          }
        }
      } finally { await p.close() }
      return lines
    })
  }
  if (TX_ONLY) jobs.length = 0
  jobs.push(...stopTxJobs(app, () => failed++))
  const out = await pool(jobs, 4)
  for (const l of out.flat()) console.log(l)

  // THE CONTROL: a box over the ■ stop must be caught.
  const p = await app.openPage('sats', FLOOR, { 'nexus-ui-scale-mode': '100' })
  try {
    await app.settle(p, MEASURE, 80, 250)
    await p.evaluate(PLANT)
    const m = await p.evaluate(MEASURE)
    if (m?.ok !== false || !m.covered) { failed++; console.log(`CONTROL FAILED: a box planted over the ■ stop was not caught ${JSON.stringify(m)}`) }
    else console.log(`control ok: the planted box was caught (${m.covered}/15 points covered)`)
  } finally { await p.close() }
} finally { await app.stop() }
if (!drew) { console.log('satstop: the Satellites screen never drew'); process.exit(2) }
if (TX_ONLY) { console.log(`satstop, Stop TX's own rows only: ${failed} red`); process.exit(failed ? 1 : 0) }
console.log(`Stop TX read in ${txStates} states of the section`)
console.log(`edit mode: the ■ stop held live and pressed once on ${editRows} sizes`)
console.log(`palette: a panel added by a real click on ${addRows} sizes`)
console.log(`dialogs and menus: the ■ stop clicked ${dialogRows} times once one had closed (and, under each dialog, a click there stopped nothing), and ${menuFirstRows} times on the first click with a menu open beside it: ${[...overlays].sort().join(' · ')}`)
if (menuCovered.size) console.log(`menus that stood over the ■ stop, closed with Esc before the click: ${[...menuCovered].sort().join(' · ')}`)
if (menuFirstRows === 0) { failed++; console.log('RED the case is vacuous: the ■ stop was never clicked with a menu open beside it') }
if (lockControl !== true) { failed++; console.log(`CONTROL FAILED: ${lockControl === null ? 'the modal-lock control never ran (no menu at the floor in English left the ■ stop uncovered)' : 'with the modal lock planted the click on the ■ stop still stopped the track'}: the first-click check cannot fail`) }
if (skipped.size) console.log(`menus not pressed at some sizes, their control being off screen until the board is scrolled: ${[...skipped].sort().join(' · ')}`)
if (offerRows === 0) { failed++; console.log('RED the case is vacuous: no activity offer was shown and taken') }
if (haltRows === 0) { failed++; console.log('RED the case is vacuous: no press of the ■ stop was checked for a halt') }
if (dialogRows === 0) { failed++; console.log('RED the case is vacuous: the ■ stop was never clicked after a dialog') }
if (toastRows === 0) { failed++; console.log('RED the case is vacuous: the ■ stop was never read with pop-ups up') }
if (topRows === 0) { failed++; console.log('RED the case is vacuous: no panel was sent to the top edge of the Satellites board') }
if (addRows === 0) { failed++; console.log('RED the case is vacuous: no panel was added from the palette by a real click') }
if (paletteRows === 0) { failed++; console.log('RED the case is vacuous: the ■ stop was never read with the palette open') }
if (editRows === 0) { failed++; console.log('RED the case is vacuous: the ■ stop was never pressed with the board in edit mode') }
console.log(failed ? `satstop: ${failed} red` : 'satstop: the ■ stop is on screen, topmost and in the toolbar in every case, and Stop TX at the right end of the row and of the window')
process.exit(failed ? 1 : 0)
