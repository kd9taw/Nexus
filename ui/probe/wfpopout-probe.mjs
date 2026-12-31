// FT's popped-out waterfall gives its room back WHEREVER it stands, in the real app, in real Chrome:
// `scripts/browser-probe --desktop wfpopout`.
//
// THE RULING (#604): out in its own window, the waterfall leaves FT's board, so the decode windows and the roster take
// its room; never during a transmission. Popped out while one is on the air, its room is held, through the over's end and
// between overs, until transmit is off, and closes on the next snapshot with nothing else done. With TX On and nothing on
// the air the ⧉ itself closes it, at once: Stop TX moves once, up or down, at the operator's own click, and no over moves it after. Re-dock
// is its twin: with nothing on the air the waterfall is back at once; during an over nothing moves, nor when the over ends.
// THE REPORT it was written for (4K screen): on the factory board a pop-out frees the room. But close the waterfall,
// tick it back on in ⊞ Panels, and it comes back in the CANVAS, in a place of its own beside Band Activity (the board
// of the operator's own that the first tick made puts a re-added panel in the canvas); popped out from there, its cell
// stayed, drawing "Waterfall popped out — click to re-dock". The first fix only took it out of the head.
//
// The probe serves the REAL app with src/api.ts swapped for probe/waterfalls-api.ts (realapp.mjs), its snapshot POLLED
// every 300 ms with the radio's TX fields read from storage on each poll, as the station's poll delivers them. On FT
// (Roster and Classic) at 3840×2160 and 1920×1080:
//   (a) THE FACTORY BOARD (the waterfall in the head), its own ⧉ with TX Off: the waterfall leaves the head, the head
//       gets shorter and the board under it takes the room;
//   (b) THE OPERATOR'S PATH: ⊞ Panels, Waterfall unticked (the board as drawn then is U), ticked back on (A: it stands
//       in the canvas, not the head). Its ⧉ with TX Off: the board is drawn exactly as U (every cell's box within 2 px,
//       no waterfall, no re-dock card, no empty block in the canvas); the shell's re-dock chip: exactly A again;
//   (c) on the same board, an over on the air, then its ⧉: nothing moves (every cell's box and Stop TX's top as A, the
//       re-dock card in the waterfall's cell), nor when the over ends with TX still On; then TX Off and nothing else:
//       within two seconds the board is U. Re-docked, then TX On with nothing on the air and its ⧉: the board is U at
//       once, and an over that starts and ends after it moves nothing.
//   (e) THE Rx AND Tx BOXES ARE ALWAYS ON SCREEN (#693). On a window narrower than lg they stand in the docked
//       waterfall's title bar. (i) The main window at the floor (1366×768) and at 2560×1600 at 175 %, the waterfall popped
//       out, TX On and TX Off: they are in More ▾, each box drawn, inside the window and topmost at its centre. (ii) The
//       popped-out window itself (its opening size, its smallest, a maximised one; at 100 % and 175 %): both boxes in its
//       title bar, drawn, inside the window and topmost; a typed Rx and a click on Tx's up arrow reach the station's
//       set_rx_offset / set_tx_offset. CONTROL: a title bar with the boxes hidden is caught.
//   (d) NO HIDDEN WRITE (FHD Roster, the board of (b), a station picked so the callsign card is drawn): popped with TX
//       Off, the canvas offers no live drag (no `data-board-live`, no handle on Band Activity), and a real drag down
//       from Band Activity's top edge leaves the SAVED board byte-identical through the re-dock. The board drawn then is
//       not the board saved, so a seam there would size the waterfall's hidden cell (a drag that moved nothing on screen
//       came back as a bigger waterfall on re-dock). Its control: the same drag on the docked board DOES write.
//   (f) EVERY FACTORY BOARD FT HAS (the app's own list, so a new one is swept without being named here: Roster, Classic,
//       Simple, Guided, whose compact waterfall pops out from behind ⚙), at 1366×768, 1920×1080 and 3840×2160: popped
//       with TX Off, no waterfall and no re-dock card on the board, the head shorter with no empty row left in it, the
//       board taller, no empty block; the chip puts it back; an over holds it with the card (Stop TX unmoved) and TX Off
//       closes it; TX On with nothing on the air frees it at the click; on Guided, a board of the operator's own made from it by a ⊞ Panels untick pops out the same way.
//       (a)–(c) above swept Roster and Classic only, and a fault on the Simple or Guided board passed them: with the
//       Simple and Guided boards drawn with their waterfall while popped, (a)–(e) stay green and (f) is red 18 times.
// THE CONTROL, run every time: U compared with A (the board with the waterfall in it) must be caught as different,
// and A with one cell blanked (visibility: hidden, its box kept, nothing drawn there) must be caught as an empty block.
//
// exit: 0 every check held · 1 a red (a screen that never drew is one), or a control that could not fail
import { startApp, sleep, ALL_FEATURES } from './realapp.mjs'
import { FHD, UHD, FLOOR, at as sizeAt } from './sizes.mjs'

const STUB = `
const slotNow = () => Number(localStorage.getItem('probe.slot') ?? 0) || 15000 - (Date.now() % 15000)
const radioNow = () => ({ ...snapshot.radio, ...JSON.parse(localStorage.getItem('probe.radio') ?? '{}') })
export function subscribeSnapshot(fn: any): () => void {
  const id = setInterval(() => fn({ ...snapshot, radio: { ...radioNow(), nextSlotMs: slotNow() } }), 300)
  return () => clearInterval(id)
}
export async function getSnapshot(): Promise<any> { return { ...snapshot, radio: radioNow() } }
export async function setRxOffset(hz: number): Promise<any> { localStorage.setItem('probe.setRx', String(hz)); return { ...snapshot, radio: radioNow() } }
export async function setTxOffset(hz: number): Promise<any> { localStorage.setItem('probe.setTx', String(hz)); return { ...snapshot, radio: radioNow() } }
`
const app = await startApp('wfpopout', { stub: STUB })
const reds = []
const red = (what) => {
  reds.push(what)
  console.log(`  RED  ${what}`)
}
const SHOTS = process.env.WFPOPOUT_SHOTS || ''

const FRAME = `const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }; const F = [...document.querySelectorAll('main.board-frame')].find(vis); const H = F?.querySelector(':scope > .board-head'); const C = F?.querySelector(':scope > .board-canvas');`
/** The board as drawn: each region's cells (box and widgets), Stop TX's top, the re-dock card, every empty point. */
const STATE = `(() => { ${FRAME}
  if (!H || !C) return null
  const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] }
  const cellsOf = (R) => [...R.querySelectorAll(':scope > .board-cell')].filter(vis).map((c) => ({ box: box(c), w: [...c.querySelectorAll('.board-widget')].map((w) => w.dataset.widget).join('+') }))
  const holes = []
  const cells = [...C.querySelectorAll(':scope > .board-cell')].filter(vis)
  const cr = C.getBoundingClientRect()
  for (const c of cells) {
    const r = c.getBoundingClientRect(), y = r.top + Math.min(40, r.height / 2)
    // Three misses in a row (24 px) are a block; one is the grid's gap between two cells.
    let miss = 0
    for (let x = cr.left + 6; x < cr.right - 6; x += 8) {
      const at = document.elementFromPoint(x, y)
      miss = !at || !cells.some((k) => k.contains(at) && getComputedStyle(at).visibility !== 'hidden') ? miss + 1 : 0
      if (miss === 3) holes.push([Math.round(x - cr.left), Math.round(y - cr.top)])
    }
  }
  const stop = [...F.querySelectorAll('button')].find((b) => vis(b) && /^stop tx$/i.test((b.getAttribute('aria-label') || b.textContent).trim()))
  const hr = H.getBoundingClientRect(), hc = [...H.querySelectorAll(':scope > .board-cell')].filter(vis)
  const headSlack = hc.length ? Math.round(hr.bottom - Math.max(...hc.map((c) => c.getBoundingClientRect().bottom))) : Math.round(hr.height)
  return { head: cellsOf(H), canvas: cellsOf(C), headH: Math.round(hr.height), canvasH: Math.round(cr.height), headSlack,
    wf: [...F.querySelectorAll('.board-widget[data-widget="waterfall"]')].filter(vis).length, card: !!F.querySelector('.wf-redock'),
    stopTop: stop ? Math.round(stop.getBoundingClientRect().top) : null, holes: holes.slice(0, 4) }
})()`
const BASE = { 'nexus.features.v1': ALL_FEATURES, 'nexus.locale': 'en', 'nexus.workspace': 'dx', 'tempo-onboarded': '1', 'nexus.features.wizardSeen': '1', 'tempo-theme': 'dark',
  'nexus.shell.welcomeSeen': '1', 'nexus.shell.movedSeen': '1', 'nexus.shell.lookSeen': '1', 'nexus.shell.zoomResetDone': '1', 'nexus-layout-offered': '1', 'nexus.shell.osnSeen': '1' }

async function open(size, layout, extra = {}) {
  const ls = { ...BASE, 'nexus.operateLayout': layout, 'probe.radio': JSON.stringify({ txEnabled: false }), ...extra }
  const p = await app.openPage('operate', size, ls)
  const ready = `(() => { ${FRAME} return !!F?.querySelector('.board-widget[data-widget="waterfall"] .wf-popout') })()`
  for (let i = 0; i < 180 && !(await p.evaluate(ready).catch(() => false)); i++) await sleep(250)
  return (await p.evaluate(ready).catch(() => false)) ? p : (await p.close(), null)
}
/** A real click at the middle of the element `find` (an expression) returns. */
async function click(p, find) {
  const at = await p.evaluate(`(() => { const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }; const e = (${find}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (!at) return false
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
  await sleep(900)
  return true
}
const POPOUT = `[...document.querySelectorAll('main.board-frame .wf-popout')].find((b) => vis(b) && b.textContent.trim() === '⧉')`
const CHIP = `[...document.querySelectorAll('button')].find((b) => vis(b) && b.textContent.trim() === '⧉ Re-dock waterfall')`
const MENU = `[...document.querySelectorAll('.panels-menu-btn')].find(vis)`
const TICK = `[...document.querySelectorAll('.panels-menu-pop label')].find((l) => vis(l) && l.textContent.trim() === 'Waterfall')?.querySelector('input')`
/** The Waterfall's tick in ⊞ Panels, the menu closed again after it (Escape). */
async function tickWaterfall(p) {
  if (!(await p.evaluate(`(() => { const vis = (e) => e.getBoundingClientRect().width > 0; return !!(${TICK}) })()`))) await click(p, MENU)
  const ok = await click(p, TICK)
  for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(500)
  return ok
}
const OVER = `localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: true, transmitting: true })); 1`
const TX_ON = `localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: true })); 1`
const TX_OFF = `localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: false })); 1`
/** Popped during an over and held (`held`): the over ends, TX still On, and nothing moves. */
async function stillAfterOver(p, tag, held) {
  await p.evaluate(TX_ON)
  await sleep(1000)
  const s = await p.evaluate(STATE)
  if (!same(s, held) || s.stopTop !== held.stopTop || !s.card) red(`${tag}, the over ended, TX On: the board moved without a click (Stop TX ${held.stopTop} -> ${s.stopTop})\n       now  ${show(s)}\n       held ${show(held)}`)
}
/** Docked, TX On, nothing on the air: the ⧉ (`pop`) frees the room at once (`want`: the board as popped with TX Off), and
 *  an over that starts and ends after it moves nothing. Then Re-dock with TX On: back at once (`docked`), and during an
 *  over nothing moves until Re-dock is pressed with nothing on the air. Leaves TX off, the waterfall out. */
async function freedAtClick(p, tag, pop, want) {
  await p.evaluate(TX_ON)
  await sleep(1000)
  const docked = await p.evaluate(STATE)
  if (!docked.wf) red(`CONTROL ${tag}: no docked waterfall to pop out with TX On`)
  if (!(await pop())) red(`${tag}, TX On, nothing on the air: no ⧉ on the waterfall`)
  const freed = await p.evaluate(STATE)
  if (!same(freed, want) || freed.card || freed.wf || freed.stopTop !== want.stopTop) red(`${tag}, TX On, nothing on the air: the ⧉ did not free the room at once\n       now    ${show(freed)}\n       wanted ${show(want)}`)
  for (const [what, radio] of [['an over started', OVER], ['the over ended', TX_ON], ['TX Off', TX_OFF]]) {
    await p.evaluate(radio)
    await sleep(1000)
    const s = await p.evaluate(STATE)
    if (!same(s, freed) || s.stopTop !== freed.stopTop) red(`${tag}, freed with TX On, then ${what}: the board moved (Stop TX ${freed.stopTop} -> ${s.stopTop})`)
  }
  const step = async (what, act, at) => {
    await act()
    const s = await p.evaluate(STATE)
    if (!same(s, at) || s.stopTop !== at.stopTop || s.card) red(`${tag}, TX On, ${what}: the board is not as it must be (Stop TX ${s.stopTop}, not ${at.stopTop})\n       now    ${show(s)}\n       wanted ${show(at)}`)
  }
  const radio = (r) => async () => { await p.evaluate(r); await sleep(1000) }
  const chip = async () => { if (!(await click(p, CHIP))) red(`${tag}, TX On: no re-dock chip in the shell's row`) }
  await step('waterfall out', radio(TX_ON), freed)
  await step('Re-dock, nothing on the air', chip, docked)
  await step('re-docked, an over started', radio(OVER), docked)
  await step('re-docked, the over ended', radio(TX_ON), docked)
  await step('popped out again', pop, freed)
  await step('out, an over started', radio(OVER), freed)
  await step('Re-dock during the over', chip, freed)
  await step('Re-dock during an over that has ended', radio(TX_ON), freed)
  await step('Re-dock pressed again, nothing on the air', chip, docked)
  await step('popped out a third time', pop, freed)
  await step('TX Off', radio(TX_OFF), freed)
  console.log(`  ${tag}, TX On, nothing on the air: freed at the click (Stop TX ${docked.stopTop} -> ${freed.stopTop}), back at Re-dock`)
}
async function shot(p, name) {
  if (!SHOTS) return
  const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
  const { writeFileSync } = await import('node:fs')
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, 'base64'))
}
/** Two drawings of the board the same: every cell of both regions with the same widgets and its box within 2 px. */
function same(a, b) {
  const cells = (s) => [...s.head, ...s.canvas]
  const x = cells(a), y = cells(b)
  return x.length === y.length && x.every((c, i) => c.w === y[i].w && c.box.every((v, k) => Math.abs(v - y[i].box[k]) <= 2))
}
const show = (s) => `head [${s.head.map((c) => c.w)}] canvas [${s.canvas.map((c) => `${c.w}@${c.box[0]},${c.box[1]} ${c.box[2]}x${c.box[3]}`).join(' | ')}]`

let drew = 0
for (const size of [UHD, FHD]) for (const layout of ['roster', 'classic']) {
  const tag = `${size.name} ${layout}`
  // (a) THE FACTORY BOARD.
  let p = await open(size, layout)
  if (!p) { red(`${tag}: FT never drew`); continue }
  drew++
  const f0 = await p.evaluate(STATE)
  if (!(await click(p, POPOUT))) red(`${tag}: no ⧉ on the waterfall`)
  const f1 = await p.evaluate(STATE)
  if (f1.wf || f1.card) red(`${tag}, factory: the waterfall or its re-dock card is still drawn`)
  if (!(f1.headH < f0.headH) || f1.canvasH - f0.canvasH < (f0.headH - f1.headH) / 2) red(`${tag}, factory: the room was not freed (head ${f0.headH} -> ${f1.headH}, board ${f0.canvasH} -> ${f1.canvasH})`)
  console.log(`  ${tag}, factory board, TX Off: head ${f0.headH} -> ${f1.headH} px, board ${f0.canvasH} -> ${f1.canvasH} px`)
  await p.close()

  // (b) THE OPERATOR'S PATH: closed, re-added, popped out.
  p = await open(size, layout)
  if (!p) { red(`${tag}: FT never drew (re-add)`); continue }
  if (!(await tickWaterfall(p))) red(`${tag}: no Waterfall tick in ⊞ Panels`)
  const U = await p.evaluate(STATE)
  if (U.wf) red(`${tag}: unticked, the waterfall is still drawn`)
  await tickWaterfall(p)
  const A = await p.evaluate(STATE)
  const where = A.head.some((c) => c.w.includes('waterfall')) ? 'head' : A.canvas.some((c) => c.w.includes('waterfall')) ? 'canvas' : 'nowhere'
  console.log(`  ${tag}, re-added in ⊞ Panels: it stands in the ${where}; ${show(A)}`)
  if (where === 'nowhere') red(`${tag}: re-added, the waterfall is not drawn`)
  if (same(U, A)) red(`CONTROL ${tag}: the board with the waterfall compared the same as the board without it`)
  await shot(p, `${size.w}x${size.h}-${layout}-readded`)
  await click(p, POPOUT)
  const P = await p.evaluate(STATE)
  await shot(p, `${size.w}x${size.h}-${layout}-readded-popped`)
  if (P.wf || P.card) red(`${tag}, re-added then popped (TX Off): the waterfall's cell is still drawn${P.card ? ' with the re-dock card' : ''}`)
  if (P.holes.length) red(`${tag}, re-added then popped: an empty block in the canvas at ${JSON.stringify(P.holes)}`)
  if (!same(P, U)) red(`${tag}, re-added then popped: the board is not drawn as it is without the waterfall\n       popped   ${show(P)}\n       unticked ${show(U)}`)
  console.log(`  ${tag}, popped (TX Off): board ${A.canvasH} -> ${P.canvasH} px; ${show(P)}`)
  if (!(await click(p, CHIP))) red(`${tag}: no re-dock chip in the shell's row`)
  const R = await p.evaluate(STATE)
  if (!same(R, A)) red(`${tag}, re-docked: the waterfall is not back where it stood\n       re-docked ${show(R)}\n       before    ${show(A)}`)

  // (c) AN OVER: nothing moves until transmit is off.
  await p.evaluate(OVER)
  await sleep(1000)
  const armed = await p.evaluate(STATE)
  await click(p, POPOUT)
  const held = await p.evaluate(STATE)
  if (!same(held, armed) || held.stopTop !== armed.stopTop) red(`${tag}, on the air: the board moved (Stop TX ${armed.stopTop} -> ${held.stopTop})\n       held  ${show(held)}\n       armed ${show(armed)}`)
  if (!held.card) red(`${tag}, on the air: no re-dock card in the waterfall's cell`)
  await stillAfterOver(p, tag, held)
  await p.evaluate(`localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: false })); 1`)
  await sleep(2000)
  const after = await p.evaluate(STATE)
  if (!same(after, U) || after.card) red(`${tag}, an over, then TX Off: the room did not close\n       after    ${show(after)}\n       unticked ${show(U)}`)
  console.log(`  ${tag}, on the air: held (Stop TX at ${held.stopTop}); TX Off: ${same(after, U) ? 'closed' : 'NOT closed'}`)
  await click(p, CHIP)
  await freedAtClick(p, tag, () => click(p, POPOUT), after)

  // THE CONTROL: a cell with a box and nothing drawn in it is an empty block.
  if (size === FHD && layout === 'roster') {
    await click(p, CHIP)
    await sleep(1000)
    // (The last cell on screen, by its class: the canvas's last child may be a panel's edge handle.)
    await p.evaluate(`(() => { ${FRAME} [...C.querySelectorAll(':scope > .board-cell')].filter(vis).at(-1).style.visibility = 'hidden'; return 1 })()`)
    const s = await p.evaluate(STATE)
    if (!s.holes.length) red(`CONTROL: a blanked canvas cell was not caught as an empty block`)
    else console.log(`  CONTROL: a blanked canvas cell is caught (${s.holes.length} empty points)`)
  }
  await p.close()
}
// (d) NO HIDDEN WRITE: a seam dragged on the popped board never reaches the saved board.
{
  const tag = `${FHD.name} roster`
  const LIB = `localStorage.getItem('nexus.boards.library')`
  const LIVE = `(() => { ${FRAME} return { live: !!C?.hasAttribute('data-board-live'), handles: [...document.querySelectorAll('.board-edit-handle')].filter(vis).length } })()`
  /** Band Activity's top edge: its live handle where one is drawn, else the panel's own top edge. */
  const TOP = `(() => { ${FRAME} const h = [...document.querySelectorAll('.board-edit-handle[data-handle-of="bandActivity"][data-handle="top"]')].find(vis); const w = [...(C?.querySelectorAll('.board-widget[data-widget="bandActivity"]') ?? [])].find(vis); const r = (h ?? w)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: h ? r.top + r.height / 2 : r.top + 2, handle: !!h } : null })()`
  const hoverBand = async (p) => {
    const at = await p.evaluate(`(() => { ${FRAME} const w = [...(C?.querySelectorAll('.board-widget[data-widget="bandActivity"]') ?? [])].find(vis); const r = w?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + 12 } : null })()`)
    if (at) await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none' })
    await sleep(600)
  }
  const dragDown = async (p) => {
    await hoverBand(p)
    const at = await p.evaluate(TOP)
    if (!at) return null
    await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none' })
    await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 })
    for (let k = 1; k <= 10; k++) {
      await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y + k * 20, button: 'left' })
      await sleep(60)
    }
    await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y + 200, button: 'left', clickCount: 1 })
    await sleep(1200)
    return at
  }
  const p = await open(FHD, 'roster')
  if (!p) red(`${tag}: FT never drew (hidden write)`)
  else {
    await p.evaluate(`import('/src/features/widgets/selectionBus.ts').then((m) => (m.selectStation('K1ABC'), 1))`)
    await sleep(800)
    await tickWaterfall(p)
    await tickWaterfall(p)
    const A = await p.evaluate(STATE)
    if (!A.canvas.some((c) => c.w.includes('waterfall') && c.w.includes('bandActivity'))) red(`${tag}, hidden write: the re-added waterfall does not share Band Activity's cell (${show(A)})`)
    await click(p, POPOUT)
    const lib0 = await p.evaluate(LIB)
    await hoverBand(p)
    const L = await p.evaluate(LIVE)
    if (L.live || L.handles) red(`${tag}, popped: the canvas drawn without the waterfall offers live drags (data-board-live ${L.live}, ${L.handles} handles)`)
    const at = await dragDown(p)
    if (!at) red(`${tag}, popped: no Band Activity to drag`)
    const lib1 = await p.evaluate(LIB)
    await click(p, CHIP)
    await sleep(800)
    const lib2 = await p.evaluate(LIB)
    const R = await p.evaluate(STATE)
    if (lib1 !== lib0 || lib2 !== lib0) red(`${tag}, popped: a drag on a board the operator could not see wrote the saved board (on the ${at?.handle ? 'live handle' : 'panel edge'})`)
    if (!same(R, A)) red(`${tag}, re-docked after the drag: the waterfall is not back as it stood\n       re-docked ${show(R)}\n       before    ${show(A)}`)
    console.log(`  ${tag}, popped: live ${L.live}, ${L.handles} handles; saved board after a drag + re-dock ${lib2 === lib0 ? 'byte-identical' : 'CHANGED'}`)
    // THE CONTROL: docked, the same drag on the live handle writes the saved board, so the check above could fail.
    const c = await dragDown(p)
    const lib3 = await p.evaluate(LIB)
    if (!c?.handle || lib3 === lib2) red(`CONTROL ${tag}: the drag on the docked board's live handle wrote nothing (handle ${!!c?.handle}), so the hidden-write check cannot fail`)
    else console.log(`  CONTROL: the same drag on the docked board writes the saved board`)
    await p.close()
  }
}
// (e) THE Rx AND Tx BOXES ARE ALWAYS ON SCREEN.
{
  /** Each offset box (Rx, Tx) found inside `root`: drawn, wholly inside the window, and the topmost thing at its centre. */
  const BOXES = (root) => `(() => { const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
    const R = (${root}); if (!R) return null
    return ['Rx', 'Tx'].map((n) => { const e = [...R.querySelectorAll('input[type="number"]')].find((i) => vis(i) && i.getAttribute('aria-label') === n + ' offset in Hz')
      if (!e) return { n, ok: false, why: 'not drawn' }
      const r = e.getBoundingClientRect(), inside = r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { n, ok: inside && (top === e || e.contains(top)), why: !inside ? 'outside the window ' + JSON.stringify([r.left, r.top, r.right, r.bottom].map(Math.round)) + ' of ' + innerWidth + 'x' + innerHeight : top === e ? '' : 'covered by ' + (top?.className || top?.tagName) }
    }) })()`
  const judge = (tag, b) => {
    if (!b) return red(`${tag}: no place to look for the boxes`)
    for (const x of b) if (!x.ok) red(`${tag}: the ${x.n} box ${x.why}`)
    console.log(`  ${tag}: ${b.map((x) => `${x.n} ${x.ok ? 'on screen' : 'MISSING (' + x.why + ')'}`).join(', ')}`)
  }
  // (i) The main window, md: popped, TX On and TX Off, the boxes are in More ▾.
  for (const size of [FLOOR, sizeAt(2560, 1600, 175)]) for (const tx of [true, false]) {
    const tag = `${size.name}, main window, popped, TX ${tx ? 'On' : 'Off'}`
    const p = await open(size, 'roster')
    if (!p) { red(`${tag}: FT never drew`); continue }
    if (tx) {
      await p.evaluate(`localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: true })); 1`)
      await sleep(1000)
    }
    if (!(await click(p, POPOUT))) red(`${tag}: no ⧉ on the waterfall`)
    const inBar = await p.evaluate(`(() => { ${FRAME} return [...(F?.querySelectorAll('.board-widget[data-widget="waterfall"] input[type="number"]') ?? [])].filter(vis).length })()`)
    if (inBar) red(`${tag}: the popped waterfall's slot still draws ${inBar} offset boxes`)
    if (!(await click(p, `[...document.querySelectorAll('.radio-line .rl-more')].find(vis)`))) red(`${tag}: no More ▾ on the radio line`)
    judge(tag + ', More ▾', await p.evaluate(BOXES(`[...document.querySelectorAll('[role="menu"]')].find((m) => m.getBoundingClientRect().width > 0)`)))
    if (tx) await shot(p, `main-${size.w}x${size.h}-popped-tx-on-more`)
    await p.close()
  }
  // (ii) The popped-out window itself: its opening size (900×300), its smallest (380×180), and maximised on the two screens.
  const POP = (w, h, scale, name) => ({ w, h, scale, name })
  const pops = [POP(900, 300, 1, '900x300 @100%'), POP(380, 180, 1, '380x180 @100%'), POP(1366, 728, 1, '1366x768 maximised'),
    POP(900, 300, 1.75, '900x300 @175%'), POP(1462, 880, 1.75, '2560x1600 @175% maximised')]
  const WFHEAD = `document.querySelector('.detached-waterfall .waterfall-wrap > .panel-header')`
  for (const size of pops) {
    const tag = `pop-out ${size.name}`
    const p = await app.openPage('operate', size, { ...BASE, 'probe.radio': JSON.stringify({ txEnabled: true, transmitting: true }) })
    await p.call('Page.navigate', { url: `${app.origin}/?panel=waterfall` })
    let b = null
    for (let i = 0; i < 120 && !(b = await p.evaluate(BOXES(WFHEAD)).catch(() => null))?.every((x) => x.ok); i++) await sleep(250)
    judge(`${tag}, TX on the air`, b)
    await shot(p, `popout-${size.name.replace(/[^0-9a-z]+/gi, '-')}`)
    if (size.w === 900 && size.scale === 1) {
      // A typed Rx (select, type, Enter) and a real click on Tx's up arrow reach the station's two commands.
      const rx = await p.evaluate(`(() => { const e = ${WFHEAD}.querySelector('input[aria-label="Rx offset in Hz"]'); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
      await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: rx.x, y: rx.y, button: 'left', clickCount: 3 })
      await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rx.x, y: rx.y, button: 'left', clickCount: 3 })
      await p.call('Input.insertText', { text: '1234' })
      for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await sleep(500)
      const tx = await p.evaluate(`(() => { const e = ${WFHEAD}.querySelector('input[aria-label="Tx offset in Hz"]'); const r = e.getBoundingClientRect(); return { x: r.right - 5, y: r.top + r.height / 4 } })()`)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: tx.x, y: tx.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
      await sleep(200)
      // The box commits on blur, as docked.
      await p.evaluate(`document.activeElement?.blur(); 1`)
      await sleep(500)
      const got = await p.evaluate(`({ rx: localStorage.getItem('probe.setRx'), tx: localStorage.getItem('probe.setTx') })`)
      if (got.rx !== '1234') red(`${tag}: a typed Rx of 1234 did not reach set_rx_offset (${got.rx})`)
      if (got.tx !== '1501') red(`${tag}: a click on Tx's up arrow did not reach set_tx_offset as 1501 (${got.tx})`)
      console.log(`  ${tag}: typed Rx -> set_rx_offset(${got.rx}); Tx's up arrow -> set_tx_offset(${got.tx})`)
      // THE CONTROL: the boxes hidden in the title bar must be caught.
      await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.detached-waterfall .cockpit-offsets { visibility: hidden }'; document.head.appendChild(s); return 1 })()`)
      const c = await p.evaluate(BOXES(WFHEAD))
      if (c?.some((x) => !x.ok)) console.log(`  CONTROL: a title bar with its boxes hidden is caught`)
      else red(`CONTROL ${tag}: hidden boxes were judged on screen; the check cannot fail`)
    }
    await p.close()
  }
}
// (f) EVERY FACTORY BOARD FT HAS, read from the app's own list (src/features/widgets/factoryBoards.ts), so a board
// added later is swept without anyone adding it here: Roster, Classic, and the Simple and Guided boards, whose
// waterfall is the compact picture with its ⧉ behind ⚙. Picked with the Boards record, at the floor, FHD and 4K:
// popped with TX Off, no waterfall and no re-dock card stands on the board, the head is shorter by the waterfall's
// room with no empty row left in it, the board under it is taller, and nothing in the canvas is an empty block; the
// shell's chip puts it back as it stood; then an over and its ⧉: nothing moves (Stop TX included) and the card holds the
// cell; TX Off and nothing else: drawn as the TX Off pop-out was; re-docked, TX On with nothing on the air and its ⧉:
// drawn so at once, and an over after it moves nothing. On the Guided board, a board of the operator's own
// made from it (⊞ Panels, Band Activity unticked) pops out the same way.
{
  const POP = async (p) => {
    // The compact waterfall's ⧉ is in its title bar, which its ⚙ opens over the picture.
    if (!(await p.evaluate(`(() => { const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }; return !!(${POPOUT}) })()`)))
      await click(p, `[...document.querySelectorAll('main.board-frame .board-widget[data-widget="waterfall"] .panel-tools-btn')].find(vis)`)
    return click(p, POPOUT)
  }
  const probe0 = await open(FHD, 'roster')
  const ids = probe0 ? await probe0.evaluate(`import('/src/features/widgets/factoryBoards.ts').then((m) => m.factoryBoards('ft').map((b) => b.id))`) : []
  await probe0?.close()
  if (ids.length < 4) red(`every factory board: the app listed ${ids.length} FT factory boards (${ids.join(', ')}); Roster, Classic, Simple and Guided at least`)
  const tx = (on) => `localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: ${on} })); 1`
  for (const id of ids) for (const size of [FLOOR, FHD, UHD]) {
    const tag = `${size.name} ${id}`
    const p = await open(size, 'roster', { 'nexus.boards.place': JSON.stringify({ v: 1, places: { ft: id } }) })
    if (!p) { red(`${tag}: FT never drew`); continue }
    drew++
    const D = await p.evaluate(STATE)
    if (!(await POP(p))) { red(`${tag}: no ⧉ on the waterfall`); await p.close(); continue }
    const P = await p.evaluate(STATE)
    await shot(p, `every-${size.w}x${size.h}-${id.replace(/\W+/g, '-')}-popped`)
    if (P.wf || P.card) red(`${tag}, popped (TX Off): the waterfall${P.card ? '’s re-dock card' : ''} is still drawn on the board`)
    if (!(P.headH < D.headH) || P.canvasH - D.canvasH < (D.headH - P.headH) / 2) red(`${tag}, popped: the room was not freed (head ${D.headH} -> ${P.headH}, board ${D.canvasH} -> ${P.canvasH})`)
    if (P.headSlack > D.headSlack + 2) red(`${tag}, popped: an empty row is left in the head (${P.headSlack} px under its last cell, ${D.headSlack} docked)`)
    if (P.holes.length) red(`${tag}, popped: an empty block in the canvas at ${JSON.stringify(P.holes)}`)
    if (!(await click(p, CHIP))) red(`${tag}: no re-dock chip in the shell's row`)
    const R = await p.evaluate(STATE)
    if (!same(R, D) || !R.wf) red(`${tag}, re-docked: the waterfall is not back where it stood\n       re-docked ${show(R)}\n       before    ${show(D)}`)
    await p.evaluate(OVER)
    await sleep(1000)
    const armed = await p.evaluate(STATE)
    await POP(p)
    const held = await p.evaluate(STATE)
    await shot(p, `every-${size.w}x${size.h}-${id.replace(/\W+/g, '-')}-popped-on-air`)
    if (!same(held, armed) || held.stopTop !== armed.stopTop) red(`${tag}, on the air: the board moved (Stop TX ${armed.stopTop} -> ${held.stopTop})\n       held  ${show(held)}\n       armed ${show(armed)}`)
    if (!held.card) red(`${tag}, on the air: no re-dock card in the waterfall's cell`)
    await stillAfterOver(p, tag, held)
    await p.evaluate(tx(false))
    await sleep(2000)
    const after = await p.evaluate(STATE)
    if (!same(after, P) || after.card || after.wf) red(`${tag}, an over, then TX Off: not drawn as the TX Off pop-out\n       after  ${show(after)}\n       popped ${show(P)}`)
    console.log(`  ${tag}: TX Off head ${D.headH} -> ${P.headH} px, board ${D.canvasH} -> ${P.canvasH} px; on the air held (Stop TX at ${held.stopTop}), TX Off ${same(after, P) ? 'closed' : 'NOT closed'}`)
    await click(p, CHIP)
    await freedAtClick(p, tag, () => POP(p), P)
    // A board of the operator's own, made from the Guided board by its first ⊞ Panels tick.
    if (id === 'factory:ft-guided' && size === FHD) {
      await click(p, CHIP)
      await click(p, MENU)
      const ticked = await click(p, `[...document.querySelectorAll('.panels-menu-pop label')].find((l) => vis(l) && l.textContent.trim() === 'Band Activity')?.querySelector('input')`)
      for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await sleep(500)
      const own = await p.evaluate(`JSON.parse(localStorage.getItem('nexus.boards.place') ?? '{}').places?.ft ?? ''`)
      if (!ticked || /^factory:/.test(own)) red(`${tag}: unticking Band Activity made no board of the operator's own (${own})`)
      const O = await p.evaluate(STATE)
      await POP(p)
      const OP = await p.evaluate(STATE)
      if (!O.wf || OP.wf || OP.card || !(OP.headH < O.headH) || OP.holes.length) red(`${tag}, own board ${own}: popped, the waterfall's room was not freed\n       popped ${show(OP)}\n       docked ${show(O)}`)
      console.log(`  ${tag}, own board ${own} from it: popped head ${O.headH} -> ${OP.headH} px, ${OP.wf || OP.card ? 'NOT freed' : 'freed'}`)
    }
    await p.close()
  }
}
// (g) THE COUNTDOWN MOVES NOTHING. FST4's longest period is 1800 s: on the Guided board at the floor the strip took a
// second line, and the board under it lost 35 px, while the count to the next period had four digits, and gave it back
// at 999 s, every period. The same board, cell by cell, at 1795, 115 and 9 s left.
{
  const tag = `${FLOOR.name} factory:ft-guided, an 1800 s period`
  const left = (ms) => `localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: false, trPeriodSecs: 1800 })); localStorage.setItem('probe.slot', '${ms}'); 1`
  const p = await open(FLOOR, 'roster', { 'nexus.boards.place': JSON.stringify({ v: 1, places: { ft: 'factory:ft-guided' } }), 'probe.radio': JSON.stringify({ txEnabled: false, trPeriodSecs: 1800 }), 'probe.slot': '1795000' })
  if (!p) red(`${tag}: FT never drew`)
  else {
    const at = {}
    for (const ms of [1795000, 115000, 9000]) {
      await p.evaluate(left(ms))
      await sleep(1500)
      const words = await p.evaluate(`document.querySelector('main.board-frame .cq-next .ftstrip-face[data-shown]')?.textContent ?? ''`)
      if (!words.includes(String(Math.floor(ms / 1000)).slice(0, -1))) red(`${tag}: the countdown reads "${words}" with ${ms / 1000} s left, so this check proves nothing`)
      at[ms] = await p.evaluate(STATE)
      if (!same(at[ms], at[1795000]) || at[ms].stopTop !== at[1795000].stopTop) red(`${tag}: the board moved as the countdown ran (${ms / 1000} s left; Stop TX ${at[1795000].stopTop} -> ${at[ms].stopTop})\n       now     ${show(at[ms])}\n       at 1795 ${show(at[1795000])}`)
    }
    console.log(`  ${tag}: the board stands still from 1795 s to 9 s left (canvas at ${at[9000].canvas[0]?.box[1]})`)
    // THE CONTROL: the fault put back (no room kept, the cell as wide as the figure it shows) must be caught.
    await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.cockpit-ftstrip .cq-next .ftstrip-face:not([data-shown]) { display: none !important }'; document.head.appendChild(s); return 1 })()`)
    await sleep(800)
    if (same(await p.evaluate(STATE), at[9000])) red(`CONTROL ${tag}: a countdown that keeps no room moved nothing, so the check cannot fail`)
    else console.log(`  CONTROL: a countdown that keeps no room is caught moving the board`)
    await p.close()
  }
}
await app.stop()
if (!drew) red('no screen drew')
console.log(reds.length ? `wfpopout: ${reds.length} red` : 'wfpopout: every check held')
process.exit(reds.length ? 1 : 0)
