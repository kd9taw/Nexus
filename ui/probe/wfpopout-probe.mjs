// FT's popped-out waterfall gives its room back WHEREVER it stands, in the real app, in real Chrome:
// `scripts/browser-probe --desktop wfpopout`.
//
// THE RULING (#604): out in its own window, the waterfall leaves FT's board, so the decode windows and the roster take
// its room; never while transmit is armed (TX On, or on the air), so Stop TX never moves under an over or between two;
// once transmit is off, the room closes on the next snapshot, with nothing else done.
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
//   (c) on the same board, TX On, then its ⧉: nothing moves (every cell's box and Stop TX's top as A, the re-dock card
//       in the waterfall's cell); then TX Off and nothing else: within two seconds the board is U.
//   (d) NO HIDDEN WRITE (FHD Roster, the board of (b), a station picked so the callsign card is drawn): popped with TX
//       Off, the canvas offers no live drag (no `data-board-live`, no handle on Band Activity), and a real drag down
//       from Band Activity's top edge leaves the SAVED board byte-identical through the re-dock. The board drawn then is
//       not the board saved, so a seam there would size the waterfall's hidden cell (a drag that moved nothing on screen
//       came back as a bigger waterfall on re-dock). Its control: the same drag on the docked board DOES write.
// THE CONTROL, run every time: U compared with A (the board with the waterfall in it) must be caught as different,
// and A with one cell blanked (visibility: hidden, its box kept, nothing drawn there) must be caught as an empty block.
//
// exit: 0 every check held · 1 a red (a screen that never drew is one), or a control that could not fail
import { startApp, sleep, ALL_FEATURES } from './realapp.mjs'
import { FHD, UHD } from './sizes.mjs'

const STUB = `
const radioNow = () => ({ ...snapshot.radio, ...JSON.parse(localStorage.getItem('probe.radio') ?? '{}') })
export function subscribeSnapshot(fn: any): () => void {
  const id = setInterval(() => fn({ ...snapshot, radio: { ...radioNow(), nextSlotMs: 15000 - (Date.now() % 15000) } }), 300)
  return () => clearInterval(id)
}
export async function getSnapshot(): Promise<any> { return { ...snapshot, radio: radioNow() } }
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
  return { head: cellsOf(H), canvas: cellsOf(C), headH: Math.round(H.getBoundingClientRect().height), canvasH: Math.round(cr.height),
    wf: [...F.querySelectorAll('.board-widget[data-widget="waterfall"]')].filter(vis).length, card: !!F.querySelector('.wf-redock'),
    stopTop: stop ? Math.round(stop.getBoundingClientRect().top) : null, holes: holes.slice(0, 4) }
})()`
const BASE = { 'nexus.features.v1': ALL_FEATURES, 'nexus.locale': 'en', 'nexus.workspace': 'dx', 'tempo-onboarded': '1', 'nexus.features.wizardSeen': '1', 'tempo-theme': 'dark',
  'nexus.shell.welcomeSeen': '1', 'nexus.shell.movedSeen': '1', 'nexus.shell.lookSeen': '1', 'nexus.shell.zoomResetDone': '1', 'nexus-layout-offered': '1', 'nexus.shell.osnSeen': '1' }

async function open(size, layout) {
  const ls = { ...BASE, 'nexus.operateLayout': layout, 'probe.radio': JSON.stringify({ txEnabled: false }) }
  const p = await app.openPage('operate', size, ls)
  const ready = `(() => { ${FRAME} return !!F?.querySelector('.wf-popout') })()`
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

  // (c) TX ON: nothing moves until transmit is off.
  await p.evaluate(`localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: true })); 1`)
  await sleep(1000)
  const armed = await p.evaluate(STATE)
  await click(p, POPOUT)
  const held = await p.evaluate(STATE)
  if (!same(held, armed) || held.stopTop !== armed.stopTop) red(`${tag}, TX On: the board moved (Stop TX ${armed.stopTop} -> ${held.stopTop})\n       held  ${show(held)}\n       armed ${show(armed)}`)
  if (!held.card) red(`${tag}, TX On: no re-dock card in the waterfall's cell`)
  await p.evaluate(`localStorage.setItem('probe.radio', JSON.stringify({ txEnabled: false })); 1`)
  await sleep(2000)
  const after = await p.evaluate(STATE)
  if (!same(after, U) || after.card) red(`${tag}, TX On then Off: the room did not close\n       after    ${show(after)}\n       unticked ${show(U)}`)
  console.log(`  ${tag}, TX On: held (Stop TX at ${held.stopTop}); TX Off: ${same(after, U) ? 'closed' : 'NOT closed'}`)

  // THE CONTROL: a cell with a box and nothing drawn in it is an empty block.
  if (size === FHD && layout === 'roster') {
    await click(p, CHIP)
    await sleep(1000)
    await p.evaluate(`(() => { ${FRAME} C.querySelector(':scope > .board-cell:last-of-type').style.visibility = 'hidden'; return 1 })()`)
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
await app.stop()
if (!drew) red('no screen drew')
console.log(reds.length ? `wfpopout: ${reds.length} red` : 'wfpopout: every check held')
process.exit(reds.length ? 1 : 0)
