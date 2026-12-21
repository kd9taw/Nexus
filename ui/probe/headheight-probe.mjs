// What stands above the transmit strip keeps its height, whatever the radio is doing, in real Chrome:
// `scripts/browser-probe --desktop headheight`.
//
// An operating frame's head stands above its transmit strip, so the head's height decides where Stop TX stands. A
// panel may stand in the head only if its height is the same idle, in a contact and on the air (a feed's row there is
// one fixed height; a strip must be declared to hold: boardSchema `head`). A strip that grew a line when a contact
// began, or when the transmitter keyed, would move Stop TX under the operator's pointer. jsdom lays nothing out, so
// this is where that declaration is held to the picture.
//
// The probe serves the REAL app (probe/realapp.mjs) and, on each screen below, draws
//   · its stock board, and
//   · a board of the operator's own whose head holds, one under another, EVERY STRIP declared for the head that the
//     screen may host (read from the registry in the page, so a strip declared tomorrow is measured tomorrow) and
//     every panel the stock board's head holds, its feeds (a waterfall, a scope) included. A feed needs no
//     declaration to stand in a head (its row there is one fixed height), so the feeds measured are the ones a
//     stock head holds, not every feed there is,
// at the comfort floor, under it and at full HD, in three states pushed as the station's own snapshot: idle; in a
// contact (a station being worked, transmit enabled); on the air (transmitting). In each state it reads the head's
// height, every head panel's height, and where Stop TX stands. All three states must agree to the pixel, panel by
// panel.
//
// And THE RECEIVER'S NAME: on the stock board the station then says which receiver the dial belongs to ("Sub", on a
// radio that names one). Nothing above may move for it, nor the dial's own box or digits, and the name must be drawn
// whole: inside the dial's well, clear of the digits, and on top where it stands. (Under the comfort floor Phone's
// sticky dock may stand over the dial, its digits too, until the screen is scrolled: there, and only while the digits
// are covered as well, the name may be.)
//
// THE CONTROLS, run every time: a head panel planted to be one line taller while transmitting must come back red, and
// so must the receiver's name laid in the dial's row instead of above the unit.
//
// exit: 0 every head held its height · 1 a red, or the control not caught · 2 a screen never drew
import { BELOW_FLOOR, FHD, FLOOR } from './sizes.mjs'
import { ALL_FEATURES, pool, sleep, startApp } from './realapp.mjs'

/** The stub's snapshot, pushed to every subscriber: how the station says what the radio is doing. */
const STUB = `
const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return 1 }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }
`
/** The screens, each with the place its board belongs to. */
const SCREENS = [
  { route: 'operate', frame: 'ft' },
  { route: 'phone', frame: 'phone' },
  { route: 'cw', frame: 'cw' },
  { route: 'rtty', frame: 'rtty' },
]
const STATES = [
  { name: 'idle', radio: { transmitting: false, txEnabled: false, rigKeyed: false }, top: { activePeer: null } },
  { name: 'in a contact', radio: { transmitting: false, txEnabled: true, rigKeyed: false }, top: { activePeer: 'K1ABC' } },
  { name: 'on the air', radio: { transmitting: true, txEnabled: true, rigKeyed: true }, top: { activePeer: 'K1ABC' } },
]
const SIZES = [FLOOR, BELOW_FLOOR, FHD]

/** The head as drawn: its height, each panel's height by id, and Stop TX's top. */
const READ = (frame) => `(() => {
  const f = document.querySelector('main.board-frame[data-frame="${frame}"]')
  if (!f || f.getBoundingClientRect().height < 1) return null
  const head = f.querySelector('.board-head')
  const stop = [...f.querySelectorAll('[data-stop-control="stop-tx"]')].find((b) => b.getBoundingClientRect().width > 0)
  const r = (el) => Math.round(el.getBoundingClientRect().height * 100) / 100
  return { head: head ? r(head) : 0, panels: Object.fromEntries([...(head?.querySelectorAll('.board-widget') ?? [])].map((w) => [w.dataset.item, r(w)])), stop: stop ? Math.round(stop.getBoundingClientRect().top * 100) / 100 : null, onAir: !!document.querySelector('.txrx-indicator.tx') }
})()`

/** The dial as drawn: its well and its digits, and the receiver's name when there is one. `name.ok`: whole inside the
 *  well, clear of the digits, and what a pointer at its middle finds. `covered`: something stands over the digits. */
const DIAL = (frame, belowFloor) => `(() => {
  const well = [...document.querySelectorAll('main.board-frame[data-frame="${frame}"] .ch-readout')].find((e) => e.getBoundingClientRect().width > 0)
  const val = well?.querySelector('.readout-val')
  if (!val) return null
  const box = (e) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.right, q.bottom].map((n) => Math.round(n * 100) / 100) }
  const el = well.querySelector('.readout-receiver')
  let name = null
  if (el) {
    const [l, t, r, b] = box(el), w = box(well), v = box(val)
    const inside = l >= w[0] - 0.5 && t >= w[1] - 0.5 && r <= w[2] + 0.5 && b <= w[3] + 0.5
    name = { text: el.textContent, box: [l, t, r, b], inside, clear: l >= v[2] - 0.5, onTop: document.elementFromPoint((l + r) / 2, (t + b) / 2) === el }
    const d = document.elementFromPoint((v[0] + v[2]) / 2, (v[1] + v[3]) / 2)
    name.covered = !val.contains(d)
    name.ok = inside && name.clear && (name.onTop || (${belowFloor} && name.covered))
  }
  return { well: box(well), val: box(val), name }
})()`

/** A board of the operator's own for the frame: its stock board with the head replaced by every head panel the frame
 *  may host, one under another, shown on the frame's screen. Answers the ids put in the head. */
const OWN_HEAD = (frame) => `Promise.all([import('/src/features/widgets/boardHost.ts'), import('/src/features/boards/boardLibrary.ts'), import('/src/features/widgets/factoryBoards.ts'), import('/src/features/widgets/registry.ts'), import('/src/features/boards/boardSchema.ts')]).then(([h, lib, fb, reg, schema]) => {
  const stock = fb.factoryBoards('${frame}')[0]
  // Every strip declared for the head that the frame may host, AND every panel the stock board's own head holds (its
  // feeds among them: a waterfall, a scope), so each stands in this head too, one under another.
  const strips = reg.WIDGET_CATALOG.ids.filter((id) => { const s = reg.WIDGET_CATALOG.get(id); return s.head === true && schema.widgetAllowed(s, '${frame}') })
  const stockHead = Object.values(stock.head ?? {}).flatMap((l) => l.cells.flatMap((c) => c.items.map((i) => i.widget)))
  const ids = [...new Set([...strips, ...stockHead])]
  let made = null
  h.changeBoardLibrary((l) => {
    const copy = lib.copyOf(l, '${frame}', stock, 'Every head panel', fb.factoryBoards('${frame}'))
    if (!copy.ok) return null
    const head = { cols: 1, cells: ids.map((id, y) => ({ x: 0, y, w: 1, h: 1, items: [{ key: id, widget: id }] })) }
    const without = (layouts) => Object.fromEntries(Object.entries(layouts).map(([t, l]) => [t, { ...l, cells: l.cells.map((c) => ({ ...c, items: c.items.filter((i) => !ids.includes(i.widget)) })).filter((c) => c.items.length > 0) }]))
    const board = { ...copy.board, head: { xs: head }, layouts: without(copy.board.layouts) }
    delete board.headFill
    const out = lib.replaceBoard(copy.library, '${frame}', board)
    if (!out.ok) return null
    made = out.board.id
    return out.library
  })
  if (made) h.showBoard('${frame}', made)
  return made ? ids : null
})`

const app = await startApp('headheight', { stub: STUB })
const reds = []
let never = 0
let rows = 0
let panelsSeen = new Set()
const declared = new Set()
let control = null
let named = 0
let nameControl = null
try {
  try { await fetch(app.origin + '/src/main.tsx') } catch {}
  const jobs = []
  for (const size of SIZES) for (const screen of SCREENS) {
    jobs.push(async () => {
      const lines = []
      const p = await app.openPage(screen.route, size, { 'nexus.locale': 'en', 'nexus-ui-scale-mode': '100', 'nexus.features.v1': ALL_FEATURES })
      try {
        const at = `${screen.frame} ${size.name}`
        const first = await app.settle(p, READ(screen.frame))
        if (!first) { never++; lines.push(`NEVER DREW ${at}`); return lines }
        for (const board of ['stock', 'every head panel']) {
          if (board !== 'stock') {
            const ids = await p.evaluate(OWN_HEAD(screen.frame))
            if (!ids) { reds.push(`${at}: the board holding every head panel could not be made`); continue }
            await sleep(600)
            for (const id of ids) declared.add(id)
          }
          const seen = []
          for (const state of STATES) {
            await p.evaluate(`globalThis.__push(${JSON.stringify(state.radio)}, ${JSON.stringify(state.top)})`)
            const m = await app.settle(p, READ(screen.frame))
            if (!m) { reds.push(`${at} / ${board} / ${state.name}: the frame is gone`); continue }
            seen.push({ state: state.name, ...m })
          }
          if (seen.length !== STATES.length) continue
          const [idle, ...rest] = seen
          // The states were the station's: the shell says on the air in the third and not in the first.
          if (idle.onAir || !rest[rest.length - 1].onAir) { reds.push(`${at} / ${board}: the radio's state did not reach the screen (on the air: idle ${idle.onAir}, transmitting ${rest[rest.length - 1].onAir})`); continue }
          for (const id of Object.keys(idle.panels)) panelsSeen.add(id)
          for (const s of rest) {
            if (s.head !== idle.head) reds.push(`${at} / ${board}: the head is ${idle.head} px high idle and ${s.head} px ${s.state}`)
            for (const [id, h] of Object.entries(idle.panels)) if (s.panels[id] !== h) reds.push(`${at} / ${board}: "${id}" in the head is ${h} px high idle and ${s.panels[id]} px ${s.state}`)
            if (s.stop !== idle.stop) reds.push(`${at} / ${board}: Stop TX stands at ${idle.stop} px idle and ${s.stop} px ${s.state}`)
          }
          rows++
          lines.push(`ok   ${at.padEnd(28)} ${board.padEnd(18)} head ${idle.head} px, ${Object.keys(idle.panels).length} panels, Stop TX at ${idle.stop}`)
          // Back to idle before the next board.
          await p.evaluate(`globalThis.__push(${JSON.stringify(STATES[0].radio)}, ${JSON.stringify(STATES[0].top)})`)
          if (board !== 'stock') continue
          // The radio names the receiver the dial belongs to.
          await app.settle(p, READ(screen.frame))
          const plain = await app.settle(p, DIAL(screen.frame, size === BELOW_FLOOR))
          if (!plain) { reds.push(`${at}: no dial was found to name a receiver on`); continue }
          await p.evaluate(`globalThis.__push({ receiver: 'sub' })`)
          const head = await app.settle(p, READ(screen.frame))
          const dial = await app.settle(p, DIAL(screen.frame, size === BELOW_FLOOR))
          const same = (d) => JSON.stringify([d.well, d.val]) === JSON.stringify([plain.well, plain.val])
          if (plain.name) reds.push(`${at}: a receiver is named before the radio names one`)
          if (dial?.name?.text !== 'Sub' || !dial.name.ok) reds.push(`${at}: the receiver's name is not drawn whole: ${JSON.stringify(dial)}`)
          if (!dial || !same(dial)) reds.push(`${at}: the dial moved when the receiver was named: ${JSON.stringify(plain)} then ${JSON.stringify(dial)}`)
          if (head?.head !== idle.head || head?.stop !== idle.stop) reds.push(`${at}: the head is ${idle.head} px high with Stop TX at ${idle.stop}, and ${head?.head} px and ${head?.stop} with the receiver named`)
          named++
          lines.push(`ok   ${at.padEnd(28)} the receiver's name ${JSON.stringify(dial?.name?.box)} in the well ${JSON.stringify(dial?.well)}, digits ${JSON.stringify(dial?.val)}`)
          if (nameControl == null && screen.frame === 'ft' && size === FLOOR) {
            await p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'planted-name'; s.textContent = '.readout-receiver { position: static !important }'; document.head.appendChild(s); return 1 })()`)
            const planted = await app.settle(p, DIAL(screen.frame, size === BELOW_FLOOR))
            nameControl = !!planted && !same(planted)
            await p.evaluate(`document.getElementById('planted-name').remove(); 1`)
          }
          await p.evaluate(`globalThis.__push({ receiver: null })`)
        }
        // THE CONTROL, once: a head panel made a line taller while transmitting is caught by the same reading.
        if (control == null && screen.frame === 'ft' && size === FLOOR) {
          control = false
          await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = 'body[data-planted-tx] .board-head .board-widget:first-child { padding-bottom: 19px }'; document.head.appendChild(s); return 1 })()`)
          const a = await app.settle(p, READ(screen.frame))
          await p.evaluate(`document.body.setAttribute('data-planted-tx', ''); 1`)
          const b = await app.settle(p, READ(screen.frame))
          control = !!a && !!b && (a.head !== b.head || a.stop !== b.stop)
        }
      } finally { await p.close() }
      return lines
    })
  }
  for (const lines of await pool(jobs, 3)) for (const l of lines) console.log(l)
} finally { await app.stop() }
console.log(`\nheadheight: ${rows} boards read in three states; panels seen in a head: ${[...panelsSeen].sort().join(', ')}`)
// Every panel put in the own board's head (the declared strips, the stock head's own panels) was drawn and measured:
// a declaration nothing measured holds nothing.
const unmeasured = [...declared].filter((id) => !panelsSeen.has(id)).sort()
if (unmeasured.length) reds.push(`declared for the head and never drawn in one: ${unmeasured.join(', ')}`)
console.log(`CONTROL — a head panel planted a line taller on the air: ${control ? 'caught' : 'NOT caught'}`)
console.log(`CONTROL — the receiver's name laid in the dial's row: ${nameControl ? 'caught' : 'NOT caught'}`)
if (named !== SIZES.length * SCREENS.length) reds.push(`the receiver's name was read on ${named} of ${SIZES.length * SCREENS.length} screens`)
for (const r of reds) console.log('RED  ' + r)
if (never) { console.log(`headheight: ${never} screens never drew`); process.exit(2) }
if (rows === 0) { console.log('RED the case is vacuous: no head was read'); process.exit(1) }
if (reds.length || control !== true || nameControl !== true) { console.log(`headheight: RED — ${reds.length} reds`); process.exit(1) }
console.log('headheight: PASS — every head, and every panel in it, is the same height idle, in a contact and on the air, and Stop TX stands where it stood; a receiver\'s name is drawn whole and moves nothing')
process.exit(0)
