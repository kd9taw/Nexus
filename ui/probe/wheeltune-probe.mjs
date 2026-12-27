// Mouse-wheel tuning in real Chrome, over the docked surfaces that tune with it: `scripts/browser-probe --desktop wheeltune`.
//
// WHY. Every wheel-tune surface goes through ONE hook (src/useWheelTune.ts: a native `passive:false` listener on the
// surface, a coalesced flush that calls `setFrequency`), and a refused or dropped tune shows nothing at the station. So
// a wheel that stops tuning is silent: an overlay over the dial, a parent that swallows the wheel, an enable gate that
// reads one flag too many. jsdom cannot see any of those (it has no hit-testing and dispatches
// synthetic events straight at the node), so until this probe nothing on the CI path held wheel tuning at all.
//
// THE GUARANTEE, on FT (Operate), Phone, CW, RTTY and Tempo, in the Full and the Simple layout, at the comfort floor
// (1366×768) and at 1920×1080. A REAL wheel notch (CDP `Input.dispatchMouseEvent` type `mouseWheel`, which Chrome
// hit-tests like a hand on the mouse) over each surface below reaches the stubbed `setFrequency` exactly once per
// notch, UP for a notch up and DOWN for a notch down, by exactly the step that surface promises:
//   · the main dial's 1 kHz digit (`[data-decade="3"]`, 1000 Hz) and 100 Hz digit (`[data-decade="2"]`, 100 Hz):
//     every screen, both layouts, both sizes;
//   · the readout outside the digits (its MHz unit), at the selected tuning step: Phone and CW (the cockpits that pass
//     `wheelTune`; the others decline there by design, so the page keeps its scroll);
//   · the scope picture (`.ph-scope-canvas`: Phone's listener is on the wrap round it, CW's on the whole panel), at the
//     selected step: Phone and CW;
//   · VFO A's band activity (`.vfo-act`, the first in the document; VFO B's is inert by design), at the selected step:
//     Phone and CW where the layout draws it.
//   The selected step is seeded to 500 Hz on every screen (`nexus.<screen>.tuneStep`), which no digit has, so a surface
//   that tuned at a digit's step or the cockpit default (100 Hz) is told apart from one that tuned at the selected one.
//   NOT covered: the Band Activity pane's band-strip track (Phone and CW) and the pop-out band map. Both ask the same
//   gate (`wheelTuneOpen`; src/components/wheelTuneGate.test.tsx counts the calls per file); neither is wheeled here.
//   Each notch is the only one in its burst (the probe waits past the hook's idle re-seed), so the call is the dial plus
//   or minus one step, read against the stub snapshot's 14.074 MHz. Before each notch, the point is checked to be on
//   the surface (`elementFromPoint`): a surface covered by something else is named as covered, not as dead.
//
// THE GATES, on every screen in the Full layout at 1920×1080: with the snapshot carrying `transmitting`, `rigKeyed`,
// `txBusyReason` or `tuning` (pushed live through the stub's `subscribeSnapshot`, the way the station's snapshot
// arrives), a notch over EVERY surface sends NOTHING, and the probe names the flag that closed it. The rule: never move the
// VFO under a live over. Every wheel surface asks one predicate (src/wheelTuningPolicy.ts `wheelTuneOpen`), and it reads
// all four flags. `txBusyReason` is the engine's transmitter arbiter, but `rigKeyed` (a hand mic or a straight key keying
// the radio, read back over CAT) is not one of its owners, so the arbiter stays silent while the rig is keyed from the
// shack and only the `rigKeyed` term closes the wheel then. A surface that tunes under any flag is red and names it.
// (`tuning` alone, without `txBusyReason`, is synthetic: the engine's tune is an arbiter owner. It is pushed anyway,
// because the predicate reads it for a snapshot too old to carry the arbiter.) After each flag the clean snapshot is
// pushed back and the 1 kHz digit must tune again, so a gate check that passed only because the page went dead is red.
//
// THE CONTROL, run every time (Phone, Full, 1920×1080): a capture-phase wheel listener planted on `window` that stops
// the event (what a parent that swallows the wheel would do) must turn the 1 kHz digit's check red. If it does not,
// the check cannot fail, and the probe says so and exits 1. `WHEELTUNE_PLANT=swallow` plants the same listener on every
// page of the run, so the whole probe must go red (the control's demonstration end to end).
//
// THE FILTER WIDTH AND THE NOTCH (#674), on Phone and CW in the Full layout at the floor, in all nine languages (so in
// the longest one, whichever that is on each screen). A real click on the number between − and + opens a box in its
// place: every button, box and slider on the page, Stop TX included, keeps its place and size to the pixel; the box
// lies on the number, is on top, has the keyboard and shows four digits whole. Real keys type a width and Enter sends
// it once and gives the keyboard back to the page. One wheel notch over the number is one step, once. Phone's notch
// frequency opens and types the same way. Its control: the box put into the flow must be caught moving something.
// WHEELTUNE_PLANT=inflow does that on every page.
//
// LEAVING THE BOX, on Phone and CW in English: with a number typed and not entered, a real click on the FT tab goes to FT
// and sends NOTHING (the width would land in the FT8 filter). A real click on a plain part of the cockpit, and a real
// Tab, send it once. And every element on the screen that has a press handler of its own drops it: they are found from
// the handlers React holds, not from a list here, and each gets a press that reaches only the box's own listener.
//
// VFO B'S DIGITS IN SPLIT (#647), on Phone and CW in the Full layout at the floor. A real click on the top half of its
// 1 kHz digit, one on the bottom half and a real notch each send `setSplit` once, 1 kHz up or down from the split, and
// `setFrequency` never; with each flag of THE GATES set, or on a satellite pass whose uplink Nexus steers, none sends
// anything. The digits stand where they stand with
// split off, at the same size, inside the panel. Its control: with split off the same click must send nothing, so a
// check that reads the wrong digits is caught.
//
// SCOPE. WHEELTUNE_VIEWS ("FT,Phone"), WHEELTUNE_LAYOUTS ("full"), WHEELTUNE_SIZES ("1920") narrow a run. A run narrowed
// away from Phone, Full or 1920 has no control, and says so.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew
import { startApp, sleep, pool } from './realapp.mjs'
import { FLOOR, FHD, css } from './sizes.mjs'

const t0 = Date.now()
const BASE_HZ = 14_074_000 // the stub snapshot's dial (waterfalls-api.ts)
const STEP = 500 // the selected tuning step seeded on every screen
const ALL_VIEWS = [['FT', 'operate', 'operate'], ['Phone', 'phone', 'phone'], ['CW', 'cw', 'cw'], ['RTTY', 'rtty', 'rtty'], ['Tempo', 'chat', 'chat']]
const pick = (env, all, key) => (process.env[env] ? all.filter((x) => process.env[env].split(',').includes(key(x))) : all)
const VIEWS = pick('WHEELTUNE_VIEWS', ALL_VIEWS, (v) => v[0])
const LAYOUTS = pick('WHEELTUNE_LAYOUTS', ['full', 'simple'], (l) => l)
const SIZES = pick('WHEELTUNE_SIZES', [FLOOR, FHD], (s) => String(s.w))
const PLANT = process.env.WHEELTUNE_PLANT ?? ''
if (PLANT && PLANT !== 'swallow' && PLANT !== 'inflow') { console.error(`wheeltune: WHEELTUNE_PLANT takes "swallow" or "inflow", not "${PLANT}"`); process.exit(2) }

// The surfaces. `find` runs in the page and returns the element to wheel over (or null when this screen and layout do
// not draw it); `step` is the Hz one notch must move. Every surface must close under every flag in GATES.
const GATES = [['transmitting', true], ['rigKeyed', true], ['txBusyReason', 'probe: another owner holds the transmitter'], ['tuning', true]]
const visible = `(e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }`
const dial = `(() => [...document.querySelectorAll('.ch-readout')].filter(${visible}).sort((a, b) => { const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return rb.width * rb.height - ra.width * ra.height })[0] ?? null)()`
const SURFACES = [
  { id: 'digit 1 kHz', find: `${dial}?.querySelector('[data-decade="3"]') ?? null`, step: 1000 },
  { id: 'digit 100 Hz', find: `${dial}?.querySelector('[data-decade="2"]') ?? null`, step: 100 },
  { id: 'readout', find: `${dial}?.querySelector('.readout-unit') ?? null`, step: STEP, only: ['Phone', 'CW'] },
  { id: 'scope', find: `[...document.querySelectorAll('.ph-scope-canvas')].filter(${visible})[0] ?? null`, step: STEP, only: ['Phone', 'CW'] },
  { id: 'VFO A', find: `[...document.querySelectorAll('.vfo-act')].filter(${visible})[0] ?? null`, step: STEP, only: ['Phone', 'CW'] },
]
// Where a surface MUST be drawn (a missing one is red there): the dial's digits everywhere; the readout, the scope and
// VFO A on Phone and CW in the Full layout; the scope on Phone and CW in the Simple layout too. Elsewhere a surface that
// is not drawn is printed as absent.
const required = (s, view, layout) => s.id.startsWith('digit') || (layout === 'full' ? true : s.id === 'scope')

// The probe's answers in place of the stub's: `setFrequency` records each call, and `subscribeSnapshot` keeps the app's
// subscribers so the probe can push a snapshot carrying a gate flag (`__probeRadio({ rigKeyed: true })`, `{}` restores).
// The flag is written into the stub's own snapshot too, so a command that answers it later cannot quietly clear it.
const stub = `
export async function setFilterWidth(hz: number): Promise<any> { ((globalThis as any).__hz ??= []).push(hz); return snapshot }
export async function setNotchFreq(hz: number): Promise<any> { ((globalThis as any).__hz ??= []).push(hz); return snapshot }
export async function setIfShift(hz: number): Promise<any> { ((globalThis as any).__hz ??= []).push(hz); return snapshot }
export async function setContourFreq(hz: number): Promise<any> { ((globalThis as any).__hz ??= []).push(hz); return snapshot }
export async function setContourLevel(db: number): Promise<any> { ((globalThis as any).__hz ??= []).push(db); return snapshot }
export async function setSplit(txMhz: number | null): Promise<any> { ((globalThis as any).__split ??= []).push(txMhz); return snapshot }
export async function setFrequency(dialMhz: number, band: string, mode: string): Promise<any> { ((globalThis as any).__sf ??= []).push([dialMhz, band, mode]); return snapshot }
export function subscribeSnapshot(fn: any): () => void {
  const g = globalThis as any
  ;(g.__snapSubs ??= new Set()).add(fn)
  g.__probeBase ??= { ...snapshot.radio }
  g.__probeRadio = (patch: any) => {
    for (const k of Object.keys(snapshot.radio)) if (!(k in g.__probeBase)) delete snapshot.radio[k]
    Object.assign(snapshot.radio, g.__probeBase, patch)
    const s = { ...snapshot, radio: { ...snapshot.radio } }
    for (const f of g.__snapSubs) f(s)
    return true
  }
  return () => g.__snapSubs.delete(fn)
}
`
const SWALLOW = `(() => { window.addEventListener('wheel', (e) => { e.stopPropagation() }, { capture: true, passive: false }); return true })()`

const app = await startApp('wheeltune', { stub })
const reds = []
const lines = []
let drewNothing = false

/** One notch (`dir` +1 up, -1 down) over `s`: the calls it sent, or why it could not be tried. */
async function notch(page, s, dir) {
  const at = await page.evaluate(`(() => {
    const e = ${s.find}
    if (!e) return null
    const r = e.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    const hit = document.elementFromPoint(x, y)
    const d = (n) => n ? n.tagName.toLowerCase() + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\\s+/).join('.') : '') : 'nothing'
    return { x, y, inside: !!hit && (hit === e || e.contains(hit)), hit: d(hit) }
  })()`)
  if (!at) return { absent: true }
  if (!at.inside) return { covered: at.hit }
  await page.evaluate('globalThis.__sf = []; 1')
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
  await sleep(80)
  await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: -100 * dir })
  // The flush lands 120 ms after the notch; past 400 ms idle the next notch re-seeds from the snapshot's dial.
  await sleep(650)
  return { sent: await page.evaluate('JSON.stringify(globalThis.__sf ?? [])').then(JSON.parse) }
}

/** The verdict on one notch that must tune: null when it held, else what went wrong. */
function judgeTune(s, dir, r) {
  if (r.covered) return `covered: the point over it hits ${r.covered}`
  if (r.sent.length !== 1) return `sent ${r.sent.length} setFrequency call(s) for one notch ${dir > 0 ? 'up' : 'down'}: ${JSON.stringify(r.sent)}`
  const hz = Math.round(r.sent[0][0] * 1e6)
  const want = BASE_HZ + dir * s.step
  if (hz !== want) return `notch ${dir > 0 ? 'up' : 'down'} sent ${hz} Hz, want ${want} (${dir > 0 ? '+' : '-'}${s.step} Hz from ${BASE_HZ})`
  return null
}

async function openView([label, route, stepKey], layout, size) {
  const storage = { 'nexus-layout': layout, [`nexus.${stepKey}.tuneStep`]: String(STEP) }
  const page = await app.openPage(route, size, storage)
  let drawn = false
  // Up to a minute: the first pages of a run wait on Vite's cold compile, three at once.
  for (let i = 0; i < 240 && !drawn; i++) {
    await sleep(250)
    drawn = await page.evaluate(`!!(${dial})?.querySelector('[data-decade]') && typeof globalThis.__probeRadio === 'function'`).catch(() => false)
  }
  await sleep(600)
  return { page, drawn }
}

async function runCase(view, layout, size) {
  const [label] = view
  const tag = `${label} ${layout} ${css(size)}`
  const out = []
  const red = (msg) => { reds.push(`${tag}: ${msg}`); out.push(`  RED  ${msg}`) }
  const { page, drawn } = await openView(view, layout, size)
  let active = null
  try {
    if (!drawn) { drewNothing = true; red(`the main dial never drew (active view ${await page.activeView()})`); return [tag, ...out] }
    active = await page.activeView()
    if (PLANT === 'swallow') await page.evaluate(SWALLOW)
    const present = []
    for (const s of SURFACES) {
      if (s.only && !s.only.includes(label)) continue
      const up = await notch(page, s, +1)
      if (up.absent) {
        if (required(s, label, layout)) red(`${s.id}: not drawn`)
        else out.push(`  --   ${s.id}: not drawn in this layout`)
        continue
      }
      const down = await notch(page, s, -1)
      const why = judgeTune(s, +1, up) ?? judgeTune(s, -1, down)
      if (why) red(`${s.id}: ${why}`)
      else { out.push(`  ok   ${s.id}: ±${s.step} Hz, one call each way`); present.push(s) }
    }
    // The gates, once per screen.
    if (layout === 'full' && size === FHD && present.length) {
      for (const [flag, value] of GATES) {
        await page.evaluate(`globalThis.__probeRadio(${JSON.stringify({ [flag]: value })})`)
        await sleep(400)
        const said = []
        for (const s of present) {
          const r = await notch(page, s, +1)
          if (r.absent) { red(`gate ${flag}: ${s.id} disappeared while ${flag} was set`); continue }
          if (r.covered) { red(`gate ${flag}: ${s.id} covered (${r.covered})`); continue }
          if (r.sent.length === 0) said.push(`${s.id} closed by ${flag}`)
          else red(`gate ${flag}: ${s.id} TUNED with ${flag} set (${JSON.stringify(r.sent)})`)
        }
        await page.evaluate('globalThis.__probeRadio({})')
        await sleep(400)
        const again = judgeTune(SURFACES[0], +1, await notch(page, SURFACES[0], +1))
        if (again) red(`gate ${flag}: after the clean snapshot came back the 1 kHz digit did not tune (${again}) — the gate check cannot be trusted`)
        out.push(`  gate ${flag}: ${said.join('; ')}${again ? '' : '; reopens'}`)
      }
    }
    // The control: a swallowing listener must turn the 1 kHz digit red.
    if (!PLANT && label === 'Phone' && layout === 'full' && size === FHD) {
      await page.evaluate(SWALLOW)
      const s = SURFACES[0]
      const why = judgeTune(s, +1, await notch(page, s, +1))
      if (why) out.push(`  control (a window capture listener that stops the wheel): caught — ${why}`)
      else red('control: a listener swallowing every wheel event did NOT turn the 1 kHz digit red — this check cannot fail')
    }
  } finally {
    await page.close()
  }
  return [`${tag} (view ${active})${PLANT ? ` (planted: ${PLANT})` : ''}`, ...out]
}

// ── The filter width and the notch, typed ──
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const IN_FLOW = `(() => { const s = document.createElement('style'); s.textContent = '.hz-entry-input { position: static !important; display: block; height: 40px }'; document.head.append(s); return true })()`
/** Every control on the page but the entry's own, by place: what may not move when the box opens. */
const CONTROLS = `JSON.stringify([...document.querySelectorAll('button, input, select, textarea')].filter((e) => !e.closest('.hz-entry')).map((e) => { const r = e.getBoundingClientRect(); return [(e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 40), r.left, r.top, r.width, r.height] }).filter((c) => c[3] > 0))`
const ENTRIES = [
  { id: 'filter width', host: '.ph-filter-val', typed: { Phone: 1950, CW: 1250 }, step: { Phone: 2500, CW: 550 } },
  { id: 'notch', host: '.ph-power-val:has(.hz-entry)', typed: { Phone: 1234 } },
  // The IF shift (#674): signed, so a minus is typed too. Drawn because the radio below declares a shift.
  { id: 'IF shift', host: '[data-chain="SHIFT"] .ph-filter-val', typed: { Phone: -300 } },
  // The contour (#696): its frequency, and its level, signed. Drawn because the radio below declares a contour.
  { id: 'contour frequency', host: '[data-chain="CONTOUR"] .ph-filter:first-of-type .ph-filter-val', typed: { Phone: 800 } },
  { id: 'contour level', host: '[data-chain="CONTOUR"] .ph-filter:last-of-type .ph-filter-val', typed: { Phone: -20 } },
]
/** A radio that declares an IF shift and a contour, as an FTDX10 does on Hamlib: Phone draws both rows. */
const SHIFT_RADIO = {
  ifShiftHz: 0, ifShiftRange: { minHz: -1200, maxHz: 1200, stepHz: 20 },
  contour: { on: true, freqHz: 1000, levelDb: 0, freqRange: { min: 10, max: 3200, step: 1 }, levelRange: { min: -40, max: 20, step: 1 } },
}
async function key(page, k, text) {
  const code = { key: k, code: k, windowsVirtualKeyCode: k === 'Enter' ? 13 : 0, ...(text ? { text } : {}) }
  await page.call('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...code })
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', ...code })
}
async function click(page, at) {
  for (const type of ['mousePressed', 'mouseReleased']) await page.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 })
}
/** Open one entry's box by a real click: what moved, or what is wrong with the box. */
async function openEntry(page, host) {
  const at = await page.evaluate(`(() => {
    const e = [...document.querySelectorAll('${host}')].filter(${visible})[0]
    if (!e) return null
    e.scrollIntoView({ block: 'center' })
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
    return { x, y, l: r.left, t: r.top, r: r.right, b: r.bottom, inside: e.contains(document.elementFromPoint(x, y)) }
  })()`)
  if (!at) return { why: 'not drawn' }
  if (!at.inside) return { why: 'covered' }
  await sleep(200)
  const before = JSON.parse(await page.evaluate(CONTROLS))
  await click(page, at)
  await sleep(200)
  const after = JSON.parse(await page.evaluate(CONTROLS))
  const moved = before.length !== after.length
    ? [`${before.length} controls became ${after.length}`]
    : before.flatMap((b, i) => (b.slice(1).some((v, k) => Math.abs(v - after[i][k + 1]) > 0.5) ? [`${b[0]} moved from ${b.slice(1).map(Math.round)} to ${after[i].slice(1).map(Math.round)}`] : []))
  const box = await page.evaluate(`(() => {
    const i = document.querySelector('.hz-entry-input')
    if (!i) return null
    const r = i.getBoundingClientRect()
    const was = i.value, all = i.selectionStart === 0 && i.selectionEnd === was.length
    i.value = '4000'
    const whole = i.scrollWidth <= i.clientWidth
    i.value = was
    i.select()
    return { on: r.left >= ${at.l} - 8 && r.right <= ${at.r} + 8 && r.top >= ${at.t} - 8 && r.bottom <= ${at.b} + 8 && r.width >= 20 && r.height >= 12,
      top: document.elementFromPoint(${at.x}, ${at.y}) === i, focus: document.activeElement === i, whole, all, at: [r.left, r.top, r.width, r.height].map(Math.round) }
  })()`)
  const why = !box ? 'a click opened no box' : !box.on ? `the box is not on the number: ${box.at}` : !box.top ? 'the box is covered' : !box.focus ? 'the box has not the keyboard' : !box.whole ? 'the box cuts off four digits' : !box.all ? 'the old number is not selected, so typing adds to it' : null
  return { at, moved, why, checked: before.length }
}
async function runEntries([label, route], locale) {
  const tag = `${label} filter entry ${locale} ${css(FLOOR)}`
  const out = []
  const red = (msg) => { reds.push(`${tag}: ${msg}`); out.push(`  RED  ${msg}`) }
  const radio = { filterWidthHz: label === 'CW' ? 500 : 2400, manualNotch: true, notchFreqHz: 1500, nr: true, nrLevel: 0.3, ...SHIFT_RADIO }
  const page = await app.openPage(route, FLOOR, { 'nexus-layout': 'full', 'nexus.locale': locale, 'probe.radio': JSON.stringify(radio) })
  try {
    await page.call('Emulation.setFocusEmulationEnabled', { enabled: true })
    let drawn = false
    for (let i = 0; i < 240 && !drawn; i++) {
      await sleep(250)
      drawn = await page.evaluate(`[...document.querySelectorAll('.ph-filter-val')].some(${visible})`).catch(() => false)
    }
    if (!drawn) { drewNothing = true; red('the filter width never drew'); return [tag, ...out] }
    await sleep(800)
    if (PLANT === 'inflow') await page.evaluate(IN_FLOW)
    for (const e of ENTRIES) {
      const want = e.typed[label]
      if (!want) continue
      const o = await openEntry(page, e.host)
      if (o.why) { red(`${e.id}: ${o.why}`); continue }
      if (o.moved.length) { red(`${e.id}: opening the box moved ${o.moved.length}: ${o.moved.slice(0, 3).join('; ')}`); continue }
      await page.evaluate('globalThis.__hz = []; 1')
      for (const d of String(want)) await key(page, d, d)
      await sleep(100)
      const typing = await page.evaluate('JSON.stringify(globalThis.__hz)')
      await key(page, 'Enter', '\r')
      await sleep(300)
      const sent = await page.evaluate('JSON.stringify(globalThis.__hz)')
      const left = await page.evaluate(`!document.querySelector('.hz-entry-input') && document.activeElement === document.body`)
      if (typing !== '[]') red(`${e.id}: typing sent ${typing}`)
      else if (sent !== `[${want}]`) red(`${e.id}: typed ${want} and Enter sent ${sent}`)
      else if (!left) red(`${e.id}: after Enter the keyboard is still in the box`)
      else out.push(`  ok   ${e.id}: the box opens in place (${o.checked} controls still), ${want} sent once`)
      if (!e.step) continue
      await page.evaluate('globalThis.__hz = []; 1')
      // Past the slider wheel's latch and rest.
      await sleep(500)
      await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: o.at.x, y: o.at.y })
      await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: o.at.x, y: o.at.y, deltaX: 0, deltaY: -100 })
      await sleep(500)
      const rolled = JSON.parse(await page.evaluate('JSON.stringify(globalThis.__hz)'))
      // From the stub's own width: its snapshot never changes.
      if (rolled.length !== 1 || rolled[0] !== e.step[label]) red(`${e.id}: one wheel notch up sent ${JSON.stringify(rolled)}`)
      else out.push(`  ok   ${e.id}: one wheel notch up is one step, sent once`)
    }
    if (!PLANT && locale === 'en') {
      await page.evaluate(IN_FLOW)
      const o = await openEntry(page, ENTRIES[0].host)
      if (o.moved?.length) out.push(`  control (the box put into the flow): caught — ${o.moved[0]}`)
      else red('control: a box put into the flow moved nothing this check sees — it cannot fail')
    }
  } finally {
    await page.close()
  }
  return [tag, ...out]
}

// ── VFO B's digits in split ──
async function runSplit([label, route]) {
  const tag = `${label} VFO B in split ${css(FLOOR)}`
  const out = []
  const red = (msg) => { reds.push(`${tag}: ${msg}`); out.push(`  RED  ${msg}`) }
  const SPLIT = 14.07932
  const page = await app.openPage(route, FLOOR, { 'nexus-layout': 'full' })
  const push = async (patch) => { await page.evaluate(`globalThis.__probeRadio(${JSON.stringify(patch)})`); await sleep(500) }
  const read = () => page.evaluate(`(() => {
    const e = [...document.querySelectorAll('.radio-vfo-read')].filter(${visible})[0]
    if (!e) return null
    const text = document.createRange(), val = e.querySelector('.readout-val')
    text.selectNodeContents(val ?? e.firstChild)
    const v = text.getBoundingClientRect(), b = e.getBoundingClientRect(), p = e.closest('.radio-vfo').getBoundingClientRect(), s = getComputedStyle(val ?? e)
    const d = e.querySelector('[data-decade="3"]')?.getBoundingClientRect()
    return { text: text.toString(), left: v.left, right: v.right, height: b.height, panel: p.right, look: [s.fontSize, s.fontWeight, s.fontFamily, s.color].join(' '), digit: d ? { x: d.left + d.width / 2, top: d.top + d.height * 0.25, bottom: d.top + d.height * 0.75 } : null }
  })()`)
  const sent = async (act) => {
    await page.evaluate('globalThis.__split = []; globalThis.__sf = []; 1')
    await act()
    await sleep(650)
    return page.evaluate('JSON.stringify([globalThis.__split, globalThis.__sf])')
  }
  const at = (r, half) => ({ x: r.digit.x, y: r.digit[half] })
  const wheel = (r) => async () => {
    await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(r, 'top') })
    await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at(r, 'top'), deltaX: 0, deltaY: -100 })
  }
  try {
    let drawn = false
    for (let i = 0; i < 240 && !drawn; i++) {
      await sleep(250)
      drawn = await page.evaluate(`typeof globalThis.__probeRadio === 'function' && [...document.querySelectorAll('.radio-vfo-read')].some(${visible})`).catch(() => false)
    }
    if (!drawn) { drewNothing = true; red('VFO B never drew'); return [tag, ...out] }
    await push({ splitTxMhz: null, vfoB: { mhz: SPLIT, mode: 'USB', unreadable: false } })
    const off = await read()
    await push({ splitTxMhz: SPLIT })
    const on = await read()
    if (!on?.digit) { red('split on: no digits to step'); return [tag, ...out] }
    if (off?.digit) red('split off: the digits step')
    if (on.text !== '14.07932' || off?.text !== on.text) red(`it reads "${off?.text}" with split off and "${on.text}" in split`)
    if (Math.abs(on.left - off.left) > 0.5 || Math.abs(on.right - off.right) > 1 || Math.abs(on.height - off.height) > 0.5 || on.look !== off.look) red(`split moves or changes the digits: ${JSON.stringify(off)} then ${JSON.stringify(on)}`)
    if (on.right > on.panel) red('the digits run out of the panel')
    const steps = [['a click on the top half', () => click(page, at(on, 'top')), 14.08032], ['a click on the bottom half', () => click(page, at(on, 'bottom')), 14.07832], ['a notch up', wheel(on), 14.08032]]
    for (const [how, act, want] of steps) {
      const got = await sent(act)
      if (got !== JSON.stringify([[want], []])) red(`${how} of the 1 kHz digit sent ${got}, want setSplit ${want} alone`)
      else out.push(`  ok   ${how} of the 1 kHz digit: setSplit ${want}, once`)
    }
    for (const [flag, value] of [...GATES, ['splitUplinkSteered', true]]) {
      await push({ splitTxMhz: SPLIT, [flag]: value })
      for (const [how, act] of steps) {
        const got = await sent(act)
        if (got !== '[[],[]]') red(`gate ${flag}: ${how} sent ${got}`)
      }
      out.push(`  gate ${flag}: closed`)
    }
    await push({ splitTxMhz: null, vfoB: { mhz: SPLIT, mode: 'USB', unreadable: false } })
    const got = await sent(steps[0][1])
    if (got !== '[[],[]]') red(`control: with split off the click sent ${got}`)
    else out.push('  control (split off): the same click sends nothing')
  } finally {
    await page.close()
  }
  return [tag, ...out]
}

/** Everything in the cockpit with a press handler, aside from text boxes, the entries themselves and the bare canvas
 *  under the panes (its handlers are for arranging). */
// The other screens stay on the page, hidden, each in its own `main`.
const ACTING = `[...[...document.querySelectorAll('main')].find((m) => m.querySelector('.hz-entry')).querySelectorAll('*')].filter((e) => {
  const k = Object.keys(e).find((n) => n.startsWith('__reactProps$')), p = k ? e[k] : {}
  return ['onClick', 'onDoubleClick', 'onMouseDown', 'onPointerDown', 'onChange'].some((h) => typeof p[h] === 'function')
    && !e.matches('.hz-entry *, input:not([type]), input[type="text"], input[type="search"], input[type="number"], textarea') && !e.querySelector('.hz-entry') && !e.matches('.board-canvas')
})`
async function runLeave([label, route]) {
  const tag = `${label} leaving a filter box ${css(FHD)}`
  const out = []
  const red = (msg) => { reds.push(`${tag}: ${msg}`); out.push(`  RED  ${msg}`) }
  const radio = { filterWidthHz: label === 'CW' ? 500 : 2400, manualNotch: true, notchFreqHz: 1500, nr: true, nrLevel: 0.3, ...SHIFT_RADIO }
  const page = await app.openPage(route, FHD, { 'nexus-layout': 'full', 'probe.radio': JSON.stringify(radio) })
  const sent = () => page.evaluate('JSON.stringify(globalThis.__hz)')
  const isOpen = () => page.evaluate(`!!document.querySelector('.hz-entry-input')`)
  const point = (find) => page.evaluate(`(() => { const e = ${find}; if (!e) return null; const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, inside: !!hit && e.contains(hit) } })()`)
  try {
    await page.call('Emulation.setFocusEmulationEnabled', { enabled: true })
    const drawn = `[...document.querySelectorAll('.ph-filter-val')].some(${visible})`
    const ready = async () => {
      for (let i = 0; i < 240; i++) { await sleep(250); if (await page.evaluate(drawn).catch(() => false)) { await sleep(800); return true } }
      return false
    }
    if (!(await ready())) { drewNothing = true; red('the filter width never drew'); return [tag, ...out] }
    for (const e of ENTRIES) {
      const hz = e.typed[label]
      if (!hz) continue
      const typeIt = async (hz) => {
        const o = await openEntry(page, e.host)
        if (o.why) { red(`${e.id}: ${o.why}`); return false }
        await page.evaluate('globalThis.__hz = []; 1')
        for (const d of String(hz)) await key(page, d, d)
        return true
      }
      const expectSent = async (how, want, hz) => {
        await sleep(400)
        const got = await sent()
        if (got !== want) red(`${e.id}: ${hz} typed, then ${how}: sent ${got}, want ${want}`)
        else if (await isOpen()) red(`${e.id}: ${hz} typed, then ${how}: the box is still open`)
        else out.push(`  ok   ${e.id}: ${hz} typed, then ${how}: sent ${got}`)
      }
      if (await typeIt(hz)) {
        const at = await point(`[...document.querySelectorAll('.ph-filter-lbl')].filter(${visible})[0]`)
        if (!at?.inside) red(`${e.id}: no plain part to press`)
        else { await click(page, at); await expectSent('a click on a plain part of the cockpit', `[${hz}]`, hz) }
      }
      // Another number: the notch now stands at the first one, which is not sent twice.
      if (await typeIt(hz + 10)) {
        for (const type of ['rawKeyDown', 'keyUp']) await page.call('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
        await expectSent('Tab', `[${hz + 10}]`, hz + 10)
      }
      if (await typeIt(hz)) {
        // In runs of 40: one command to the browser may take 10 s.
        const n = await page.evaluate(`${ACTING}.length`)
        const r = { n, kept: [], kinds: {} }
        for (let from = 0; from < n; from += 40) {
          const seen = JSON.parse(await page.evaluate(`(async () => {
            const wait = () => new Promise((r) => setTimeout(r, 30))
            const seen = []
            for (let i = ${from}; i < ${Math.min(n, from + 40)}; i++) {
              if (!document.querySelector('.hz-entry-input')) { document.querySelector('${e.host} .hz-entry-btn').click(); await wait() }
              const el = ${ACTING}[i]
              if (!el || !document.querySelector('.hz-entry-input')) { seen.push(['number ' + i + ' could not be pressed', true]); continue }
              const pane = el.closest('[data-pane],[data-widget]')
              const where = pane ? pane.dataset.pane ?? pane.dataset.widget : el.closest('.cockpit-txstrip') ? 'TX strip' : el.closest('.radio-dock, .cockpit-txdock') ? 'dock' : 'frame'
              el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: false }))
              await wait()
              seen.push([where + ': ' + el.tagName.toLowerCase() + '.' + String(el.className?.baseVal ?? el.className).split(' ')[0], !!document.querySelector('.hz-entry-input')])
            }
            return JSON.stringify(seen)
          })()`))
          for (const [name, open] of seen) {
            r.kinds[name] = (r.kinds[name] ?? 0) + 1
            if (open && !r.kept.includes(name)) r.kept.push(name)
          }
        }
        const got = await sent()
        if (r.n < 30) red(`${e.id}: only ${r.n} controls found; the search for them is broken`)
        else if (r.kept.length) red(`${e.id}: a press on these does not drop it: ${r.kept.join(', ')}`)
        else if (got !== '[]') red(`${e.id}: pressing the controls sent ${got}`)
        else out.push(`  ok   ${e.id}: a press on any of ${r.n} controls drops it: ${Object.entries(r.kinds).map(([k, n]) => `${k} ${n}`).join(', ')}`)
        if (await isOpen()) await key(page, 'Escape')
      }
      if (await typeIt(hz)) {
        const tab = (text) => point(`[...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '${text}' && !b.closest('main')).filter(${visible})[0]`)
        const at = await tab('FT')
        if (!at?.inside) { red('the FT tab is not there to click'); continue }
        await click(page, at)
        await sleep(1200)
        const view = await page.activeView()
        if (view !== 'operate') red(`a click on the FT tab shows ${view}`)
        await expectSent('a click on the FT tab', '[]', hz)
        const back = await tab(label)
        if (!back?.inside) { red(`the ${label} tab is not there to click`); break }
        await click(page, back)
        if (!(await ready())) { red(`${label} did not come back`); break }
      }
    }
  } finally {
    await page.close()
  }
  return [tag, ...out]
}

try {
  const jobs = []
  for (const view of VIEWS) if (['Phone', 'CW'].includes(view[0]) && LAYOUTS.includes('full') && SIZES.includes(FHD)) jobs.push(() => runLeave(view))
  for (const view of VIEWS) if (['Phone', 'CW'].includes(view[0]) && LAYOUTS.includes('full') && SIZES.includes(FLOOR)) for (const l of LOCALES) jobs.push(() => runEntries(view, l))
  for (const view of VIEWS) if (['Phone', 'CW'].includes(view[0]) && LAYOUTS.includes('full') && SIZES.includes(FLOOR)) jobs.push(() => runSplit(view))
  for (const view of VIEWS) for (const layout of LAYOUTS) for (const size of SIZES) jobs.push(() => runCase(view, layout, size))
  // Each page is its own window and browser context; three at once keep the run short without starving the frames.
  for (const out of await pool(jobs, 3)) lines.push(...out)
} finally {
  await app.stop()
}
console.log(lines.join('\n'))
if (!PLANT && !(VIEWS.some((v) => v[0] === 'Phone') && LAYOUTS.includes('full') && SIZES.includes(FHD))) console.log('\nwheeltune: control not run (narrowed away from Phone, Full, 1920)')
const secs = Math.round((Date.now() - t0) / 1000)
if (reds.length) {
  console.log(`\nwheeltune: RED — ${reds.length} check(s) failed in ${secs} s:\n${reds.map((r) => '  ' + r).join('\n')}`)
  process.exit(drewNothing ? 2 : 1)
}
console.log(`\nwheeltune: every wheel surface tuned one step each way, every gate held and the filter and notch boxes opened in place (${VIEWS.length} screens × ${LAYOUTS.length} layouts × ${SIZES.length} sizes) in ${secs} s`)
