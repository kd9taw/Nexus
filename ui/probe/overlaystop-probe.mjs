// The digital docks' own overlays never stand over a stop control, in real Chrome: `scripts/browser-probe --desktop overlaystop`.
//
// RTTY, PSK, JTTY and JS8 stand in their board frames with a keyboard dock (components/KeyboardDock), and the dock opens two
// things of its own over the canvas: the fixed controls behind `Set ▾` (where they do not stand in the keys or the send
// line) and the whole log form behind `Form ▴`. Both are capped at the room between the transmit strip and the dock
// (`--kbd-form-room`, measured), so neither can reach Stop TX, and the Set panel is a dialog to the stop layer
// (components/StopLayer), which puts a mirror over any stop control it does cover. jsdom lays nothing out, so only a
// browser can see that the caps hold.
//
// The probe serves the REAL app (probe/realapp.mjs: index.html, App, every cockpit, src/api.ts swapped for the probe
// stub) and opens each of RTTY, PSK, JTTY and JS8 at every screen of the matrix (probe/sizes.mjs MATRIX: eight screens at
// 100–175 %, 4K to 200 %), with nothing open, Set open, Form open, and both open, and with the frame scrolled to its top,
// its middle and its end. Every stop control in the frame (each `data-stop-control`, the TX latch and RTTY's arm/Auto
// buttons; not JS8's `.js8-arm` buttons — AUTOREPLY, RELAY, HB ACK, HB, HB NET and the repeating CQ, which arm or
// send and stop nothing), disabled ones included, must be:
//   · inside the window,
//   · the topmost thing at its centre,
//   · its own (or its stop-layer mirror's) at 90 % or more of a 9 × 5 grid of points over it.
// Where the dock folds (the strip's fold), Set and Form join the frame's flow and cover nothing; they are still opened.
//
// THE CONTROL, run every time: at 1366×768, RTTY with Set open, a plain box (no overlay role, so no mirror) planted over
// the top half of Stop TX must come back red. If it does not, the check cannot fail and the probe says so.
//
// THE SIMPLE LAYOUT (src/features/layout.ts) is an axis of its own, at 1280×720 and 1366×768: the four keyboard frames
// again, and FT, CW and Phone with each of the Simple layout's sheets open (⋯ Radio, the picture's ⚙, FT's strip ⋯ and
// FT's dock Tx ▴), under the same rule. A sheet asked for that did not open is a red: it measured nothing.
//
// OVERLAYSTOP_FRAMES=rtty narrows a local run.
//
// exit: 0 every row held · 1 a red, or a control that could not fail · 2 a frame never drew
import { MATRIX } from './sizes.mjs'
import { pool, startApp } from './realapp.mjs'

const FRAMES = ['rtty', 'psk', 'jtty', 'js8'].filter((f) => !process.env.OVERLAYSTOP_FRAMES || process.env.OVERLAYSTOP_FRAMES.split(',').includes(f))
const OVERLAYS = [[], ['set'], ['form'], ['set', 'form']]
const SCROLLS = ['top', 'mid', 'end']
/** THE SIMPLE LAYOUT'S AXIS (src/features/layout.ts), at the two sizes it is designed for: the four keyboard frames
 *  with their own overlays as above, and FT, CW and Phone with the Simple layout's sheets (components/FrameSheet): ⋯
 *  Radio, the picture's ⚙, FT's strip ⋯ and FT's dock Tx ▴, each opened by its own button, one at a time. */
const SIMPLE_SIZES = [{ w: 1280, h: 720, scale: 1, name: '1280×720 Simple' }, { w: 1366, h: 768, scale: 1, name: '1366×768 Simple' }]
const SIMPLE_SHEETS = { ft: ['radio', 'scope', 'strip', 'tx'], cw: ['radio', 'scope'], phone: ['radio', 'scope'] }
const SIMPLE_FRAMES = ['ft', 'cw', 'phone'].filter((f) => !process.env.OVERLAYSTOP_FRAMES || process.env.OVERLAYSTOP_FRAMES.split(',').includes(f))
const ROUTE = { ft: 'operate' }
const SIMPLE_RADIO = { phone: { dialMhz: 14.25, band: '20m', sideband: 'USB', operatingMode: 'USB' }, cw: { dialMhz: 14.03, band: '20m', sideband: 'USB', operatingMode: 'cw' } }
const simpleStorage = (frame) => ({ 'nexus-layout': 'simple', ...(SIMPLE_RADIO[frame] ? { 'probe.radio': JSON.stringify(SIMPLE_RADIO[frame]) } : {}) })

/** Open what `want` names and close what it does not, scroll the frame to `scroll`, and judge every stop control. */
const PROBE = (frame, want, scroll, plant = false) => `(async () => {
  const f = document.querySelector('main.board-frame[data-frame="${frame}"]')
  if (!f || f.getBoundingClientRect().height < 1 || !document.documentElement.getAttribute('data-viewport')) return null
  const want = ${JSON.stringify(want)}
  const setBtn = f.querySelector('.kbd-set-btn'), formBtn = f.querySelector('.kbd-log-formbtn')
  const toggle = (b, on) => { if (b && !b.disabled && (b.getAttribute('aria-expanded') === 'true') !== on) b.click() }
  toggle(setBtn, want.includes('set'))
  toggle(formBtn, want.includes('form'))
  // The Simple layout's sheets, each by its own button (a frame shows one at a time).
  for (const id of ['radio', 'scope', 'strip', 'tx']) toggle(f.querySelector('[data-sheet-button="' + id + '"]'), want.includes(id))
  await new Promise((r) => setTimeout(r, 300))
  const max = f.scrollHeight - f.clientHeight
  f.scrollTop = ${JSON.stringify(scroll)} === 'top' ? 0 : ${JSON.stringify(scroll)} === 'mid' ? Math.round(max / 2) : max
  await new Promise((r) => setTimeout(r, 300))
  document.querySelector('.overlaystop-plant')?.remove()
  if (${plant}) {
    const stop = f.querySelector('[data-stop-control="stop-tx"]')
    const q = stop?.getBoundingClientRect()
    if (!q || q.width < 1) return { planted: false }
    const box = Object.assign(document.createElement('div'), { className: 'overlaystop-plant' })
    Object.assign(box.style, { position: 'fixed', left: q.left + 'px', top: q.top + 'px', width: q.width + 'px', height: q.height / 2 + 'px', zIndex: '2147483646', background: 'red' })
    document.body.appendChild(box)
    await new Promise((r) => setTimeout(r, 200))
  }
  const name = (el) => !el ? 'nothing' : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ').slice(0, 2).join('.') : '')
  const ctl = [...f.querySelectorAll('[data-stop-control], .rtty-tx-latch, .rtty-arm:not(.js8-arm)')].filter((b) => b.closest('[hidden]') == null)
  const out = ctl.map((b) => {
    const c = b.getAttribute('data-stop-control') || b.className.split(' ').slice(0, 3).join('.')
    const q = b.getBoundingClientRect()
    if (q.width < 1 || q.height < 1) return { c, drawn: false }
    const inside = q.left >= -0.5 && q.top >= -0.5 && q.right <= innerWidth + 0.5 && q.bottom <= innerHeight + 0.5
    const mine = (t) => t != null && (t === b || b.contains(t) || t.closest('.stop-layer') != null)
    let hit = 0, n = 0, by = null
    for (let i = 0; i < 9; i++) for (let j = 0; j < 5; j++) {
      const x = q.left + q.width * (0.05 + 0.1125 * i), y = q.top + q.height * (0.1 + 0.2 * j)
      n++
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
      const t = document.elementFromPoint(x, y)
      if (mine(t)) hit++
      else by ??= name(t)
    }
    const cx = q.left + q.width / 2, cy = q.top + q.height / 2
    const centre = cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight && mine(document.elementFromPoint(cx, cy))
    return { c, drawn: true, inside, frac: +(hit / n).toFixed(2), centre, by }
  })
  return { vp: document.documentElement.getAttribute('data-viewport'), max, sheets: [...document.querySelectorAll('[data-frame-sheet]')].filter((e) => !e.hidden && e.getBoundingClientRect().height > 1).map((e) => e.getAttribute('data-frame-sheet')), set: f.querySelector('.kbd-set-panel') != null, form: f.querySelector('.kbd-log')?.getAttribute('data-form') ?? null,
    fold: f.querySelector('.cockpit-txdock')?.getAttribute('data-fold') ?? null, out }
})()`
const bad = (m) => m.out.filter((o) => o.drawn && (!o.inside || o.frac < 0.9 || !o.centre))
const DRAWN = (frame) => `!!document.querySelector('main.board-frame[data-frame="${frame}"] .cockpit-txstrip, main.board-frame[data-frame="${frame}"] .cockpit-ftstrip') && !!document.documentElement.getAttribute('data-viewport') || null`

const app = await startApp('overlaystop')
let code = 0
try {
  // One page per frame and overlay, resized through the matrix: the overlay stays as the operator left it.
  const jobs = FRAMES.flatMap((frame) => OVERLAYS.map((want) => async () => {
    const p = await app.openPage(frame, MATRIX[0])
    const lines = []
    let reds = 0
    try {
      if (!(await app.settle(p, DRAWN(frame), 120, 250))) return { lines: [`overlaystop-probe: ${frame} never drew`], reds: 0, never: true }
      for (const size of MATRIX) {
        await p.resize(size)
        await app.settle(p, `document.querySelector('main.board-frame[data-frame="${frame}"]')?.getAttribute('data-frame-tier') ?? null`, 20, 150)
        for (const scroll of SCROLLS) {
          const m = await p.evaluate(PROBE(frame, want, scroll))
          const tag = `${frame} ${size.name} vp=${m?.vp} open=[${want}] set=${m?.set} form=${m?.form} fold=${m?.fold} scroll=${scroll}/${m?.max}`
          if (!m) { lines.push(`overlaystop-probe: NO MEASURE ${tag}`); reds++; continue }
          const b = bad(m)
          if (b.length) { reds++; lines.push(`overlaystop-probe: RED ${tag}: ${JSON.stringify(b)}`) }
          else lines.push(`overlaystop-probe: ok  ${tag}: ${m.out.filter((o) => o.drawn).map((o) => o.c).join(',')}`)
        }
      }
    } finally { await p.close() }
    return { lines, reds }
  }))
  // THE SIMPLE AXIS: one page per frame, size and overlay.
  const simpleJob = (frame, size, want) => async () => {
    const p = await app.openPage(ROUTE[frame] ?? frame, size, simpleStorage(frame))
    const lines = []
    let reds = 0
    try {
      if (!(await app.settle(p, DRAWN(frame), 120, 250))) return { lines: [`overlaystop-probe: ${frame} (Simple) never drew`], reds: 0, never: true }
      await app.settle(p, `document.querySelector('main.board-frame[data-frame="${frame}"]')?.getAttribute('data-frame-tier') ?? null`, 20, 150)
      for (const scroll of SCROLLS) {
        const m = await p.evaluate(PROBE(frame, want, scroll))
        const tag = `${frame} ${size.name} vp=${m?.vp} open=[${want}] sheets=[${m?.sheets}] set=${m?.set} form=${m?.form} fold=${m?.fold} scroll=${scroll}/${m?.max}`
        if (!m) { lines.push(`overlaystop-probe: NO MEASURE ${tag}`); reds++; continue }
        const b = bad(m)
        // A sheet asked for and not open measured nothing: a red, never a clear row.
        const unopened = want.filter((w) => ['radio', 'scope', 'strip', 'tx'].includes(w) && !m.sheets.includes(w))
        if (unopened.length) { reds++; lines.push(`overlaystop-probe: RED ${tag}: the ${unopened.join(', ')} sheet did not open`) }
        else if (b.length) { reds++; lines.push(`overlaystop-probe: RED ${tag}: ${JSON.stringify(b)}`) }
        else lines.push(`overlaystop-probe: ok  ${tag}: ${m.out.filter((o) => o.drawn).map((o) => o.c).join(',')}`)
      }
    } finally { await p.close() }
    return { lines, reds }
  }
  for (const size of SIMPLE_SIZES) {
    for (const frame of FRAMES) for (const want of OVERLAYS) jobs.push(simpleJob(frame, size, want))
    for (const frame of SIMPLE_FRAMES) for (const want of [[], ...SIMPLE_SHEETS[frame].map((s) => [s])]) jobs.push(simpleJob(frame, size, want))
  }
  const results = await pool(jobs, 3)
  for (const r of results) {
    for (const l of r.lines) (l.includes(' RED ') || l.includes('NO MEASURE') || l.includes('never drew') ? console.error : console.log)(l)
    if (r.never) code = 2
    else if (r.reds) code = code || 1
  }
  // THE CONTROL: a plain box over the top half of Stop TX, no overlay role, so no mirror: it must read red.
  if (FRAMES.includes('rtty')) {
    const size = MATRIX.find((s) => s.w === 1366 && s.h === 768 && s.scale === 1) ?? MATRIX[0]
    const p = await app.openPage('rtty', size)
    try {
      await app.settle(p, DRAWN('rtty'), 120, 250)
      const m = await p.evaluate(PROBE('rtty', ['set'], 'top', true))
      const caught = m?.out ? bad(m).some((o) => o.c === 'stop-tx') : false
      console.log(`overlaystop-probe: CONTROL ${size.name}, a plain box over half of Stop TX: ${JSON.stringify(m?.out?.find((o) => o.c === 'stop-tx') ?? m)}`)
      if (!caught) {
        console.error('overlaystop-probe: CONTROL FAILED — a covered Stop TX came back clear; the check cannot be trusted')
        code = code || 1
      }
    } finally { await p.close() }
  }
  if (code === 0) console.log(`overlaystop-probe: PASS — every stop control of ${FRAMES.join(', ')} inside the window and topmost (centre and 90 % of its grid) at ${MATRIX.length} screens, with nothing, Set, Form and both open, at the frame's top, middle and end, and in the Simple layout at 1280×720 and 1366×768 (those frames, and ${SIMPLE_FRAMES.join(', ')} with each Simple sheet open); the control's covered Stop TX caught`)
  process.exitCode = code
} finally {
  await app.stop()
}
