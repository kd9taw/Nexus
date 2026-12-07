// THE LOTW STATE PANEL ON THE AWARDS SCREEN, in the real app in real Chrome: `scripts/browser-probe --desktop awardsstate`.
//
// When LoTW credits a contact to a different US state than the log says, Worked All States counts LoTW's, and the
// Awards screen lists each such contact in a panel of its own ("LoTW counts as another state"), under the DXCC one. It
// is the only place the operator learns WAS counts a state the Logbook does not show, so it must be on the screen and
// whole. jsdom cannot see that; this does.
//
// THE STUB. realapp.mjs's real app, with getAwards answering the hosted page's insights fixture
// (src/remote-web/__fixtures__/insights.json), which carries one state difference (N7ABC, 20m FT8, logged WA, LoTW
// OR) beside its DXCC one, on the Official Awards tab. The confirmation diagnostics answer none, and the side panels
// that read answers of their own (award status, what to QSL, custom awards, POTA activator, the DXCC chart) stay
// reading, as the hosted page's own component test leaves them. Nothing is logged, uploaded or keyed.
//
// THE CHECK, at the comfort floor and every COMFORT screen (probe/sizes.mjs): once the Awards screen has drawn the
// DXCC panel, the state panel is there; scrolled into view as the operator would scroll to it, it is wholly on
// screen (not clipped by the window or any box that clips it), it is the topmost thing at its heading and its row, its
// heading and its row are not cut inside themselves, and the row names the call and both states.
//
// THE CONTROL, run on every page: the same panel hidden (display: none) must be caught. If it is not, the check
// cannot fail and the probe says so instead of passing.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the Awards screen never drew
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, pool, UI } from './realapp.mjs'
import { COMFORT, FLOOR } from './sizes.mjs'

const insights = JSON.parse(await readFile(join(UI, 'src', 'remote-web', '__fixtures__', 'insights.json'), 'utf8'))
const diff = insights.awards.stateDisagreements?.[0]
if (!diff) {
  console.log('awardsstate: the insights fixture lists no state difference; there is nothing to probe')
  process.exit(2)
}
const dxccCall = insights.awards.dxccDisagreements?.[0]?.call
const stub = `export async function getAwards(): Promise<any> { return ${JSON.stringify(insights.awards)} }\nexport async function getConfirmationDiagnostics(): Promise<any> { return null }\nexport async function getCustomAwards(): Promise<any> { return new Promise(() => {}) }\nexport async function getWhatToQsl(): Promise<any> { return new Promise(() => {}) }\nexport async function getPotaActivator(): Promise<any> { return new Promise(() => {}) }\nexport async function getDxccChart(): Promise<any> { return new Promise(() => {}) }\nexport async function getAwardStatus(): Promise<any> { return new Promise(() => {}) }\n`

// null until the Awards screen has drawn its DXCC panel (the state panel's neighbour, from the same answer); then the
// state panel's measure, `found: false` when it is not there.
const MEASURE = `(() => {
  const panels = [...document.querySelectorAll('.aw-panel')]
  if (!panels.some((p) => p.textContent.includes(${JSON.stringify(dxccCall)}))) return null
  const panel = panels.find((p) => p.textContent.includes(${JSON.stringify(diff.call)}))
  const box = panel?.getBoundingClientRect()
  if (!panel || box.width <= 0 || box.height <= 0) return { found: false }
  panel.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  const q = panel.getBoundingClientRect()
  let l = Math.max(q.left, 0), r = Math.min(q.right, innerWidth), t = Math.max(q.top, 0), b = Math.min(q.bottom, innerHeight)
  for (let e = panel.parentElement; e && e !== document.documentElement; e = e.parentElement) {
    const s = getComputedStyle(e), k = e.getBoundingClientRect()
    if (s.overflowX !== 'visible') { l = Math.max(l, k.left); r = Math.min(r, k.right) }
    if (s.overflowY !== 'visible') { t = Math.max(t, k.top); b = Math.min(b, k.bottom) }
  }
  const shown = Math.max(0, r - l) * Math.max(0, b - t) / (q.width * q.height)
  const head = panel.querySelector('h3'), row = panel.querySelector('li')
  const cut = (el) => el != null && el.scrollWidth > el.clientWidth + 1
  const top = (el) => { if (!el) return false; const k = el.getBoundingClientRect(); const hit = document.elementFromPoint(k.left + k.width / 2, k.top + k.height / 2); return hit != null && panel.contains(hit) }
  return { found: true, shown: Math.round(shown * 100) / 100, w: Math.round(q.width), h: Math.round(q.height),
    headTop: top(head), rowTop: top(row), headCut: cut(head), rowCut: row ? [...row.children].some(cut) || cut(row) : true,
    row: row?.textContent ?? '' }
})()`

const reds = (m) => {
  if (!m.found) return ['the LoTW state panel is not on the Awards screen']
  const r = []
  if (m.shown < 0.99) r.push(`the panel is ${Math.round(m.shown * 100)} % on screen, scrolled into view`)
  if (!m.headTop) r.push('something else is on top of its heading')
  if (!m.rowTop) r.push('something else is on top of its row')
  if (m.headCut) r.push('its heading is cut inside itself')
  if (m.rowCut) r.push('its row is cut inside itself')
  for (const w of [diff.call, diff.loggedState, diff.lotwState]) if (!m.row.includes(w)) r.push(`its row does not name ${w}`)
  return r
}

const runs = [FLOOR, ...COMFORT.filter((s) => s.name !== FLOOR.name)]
let drew = true
let failed = 0
const app = await startApp('awardsstate', { stub })
try {
  await pool(runs.map((size) => async () => {
    const at = size.name
    const p = await app.openPage('awards', size, { 'nexus-ui-scale-mode': '100', 'nexus.awardsTab': 'official' })
    try {
      const m = await app.settle(p, MEASURE, 80, 250)
      if (!m) { drew = false; console.log(`NEVER DREW  ${at}`); return }
      const r = reds(m)
      console.log(`${r.length ? 'RED' : 'ok '}  ${at.padEnd(22)} ${JSON.stringify(m)}`)
      if (r.length) { failed++; console.log(`     ${r.join('; ')}`) }
      // THE CONTROL: the panel hidden must be caught.
      await p.evaluate(`(() => { const p = [...document.querySelectorAll('.aw-panel')].find((p) => p.textContent.includes(${JSON.stringify(diff.call)})); if (p) p.style.display = 'none'; return 1 })()`)
      const c = await p.evaluate(MEASURE)
      if (!c || reds(c).length === 0) { failed++; console.log(`CONTROL FAILED  ${at}: the panel hidden was not caught ${JSON.stringify(c)}`) }
    } finally { await p.close() }
  }), 3)
} finally { await app.stop() }
if (!drew) { console.log('awardsstate: the Awards screen never drew its DXCC panel'); process.exit(2) }
console.log(failed ? `awardsstate: ${failed} red` : `awardsstate: PASS — the LoTW state panel (${diff.call}, logged ${diff.loggedState}, LoTW ${diff.lotwState}) is on the Awards screen, wholly on screen when scrolled to, topmost and uncut, at ${runs.map((s) => s.name).join(', ')}; the hidden-panel control was caught on each`)
process.exit(failed ? 1 : 0)
