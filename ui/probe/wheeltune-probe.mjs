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
if (PLANT && PLANT !== 'swallow') { console.error(`wheeltune: WHEELTUNE_PLANT takes "swallow", not "${PLANT}"`); process.exit(2) }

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
    if (PLANT) await page.evaluate(SWALLOW)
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

try {
  const jobs = []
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
console.log(`\nwheeltune: every wheel surface tuned one step each way and every gate held (${VIEWS.length} screens × ${LAYOUTS.length} layouts × ${SIZES.length} sizes) in ${secs} s`)
