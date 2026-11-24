// No analog face in a digital cockpit, in real Chrome: `scripts/browser-probe --desktop analog`.
//
// THE RULE (src/analogFaces.ts, which this probe loads through Vite so it judges exactly as its jsdom twin,
// components/noAnalogDigital.test.tsx, does): no needle, dial or segment face in any digital cockpit (FT, Tempo, RTTY,
// PSK, JTTY, JS8, SSTV, APRS), as shipped and under every setting. No exception (the operator, 2026-11-22): the large
// TX Meters pane of FT and SSTV draws bars and numbers. The rotator's compass is not an analog face (a bearing).
//
// WHAT IT RUNS: the REAL app (probe/realapp.mjs) on every digital route, with fresh storage (every default) and a radio
// on the air that reports every meter (`probe.radio`: power, ALC and its zone, SWR on a verified scale, compression,
// the PA temperature, the S-meter, an amplifier's output, SWR, volts, amps and temperature), in Dark and in Light, at every screen of probe/sizes.mjs `SPEC` and `SAFETY_CORE` (so
// every size tier the matrix reaches, sm to xl, at the app's own fit). Every built-in theme is jsdom's to sweep: a
// theme retunes colour tokens and never adds an element.
//
// WHAT IT ASSERTS, per page and size: no element matching the rule's selector anywhere in the document (hidden
// keep-alive hosts included: a face mounted there is one a re-show puts on screen). And that the case is real: the
// TX meters are on screen as bars on the routes that draw them (a radio that never keyed would make "no needle"
// vacuous); a route that draws no TX meters at all is named in the output.
//
// THE LARGE PANE, held as well: FT and SSTV with the large pane ticked in ⊞ Panels draw no face, in it or anywhere.
//
// THE CONTROL, run every time: a needle face planted in FT's QSO strip at 1920×1080 must be caught.
//
// UNDER EVERY SETTING: with Settings ▸ Workspace ▸ TX meters at Needle (Phone's and CW's look, stored app-wide),
// each digital route is measured again, and a face it draws on screen is a RED.
//
// ANALOG_VIEWS=operate,sstv narrows a local run.
//
// exit: 0 every page holds · 1 a face where the rule forbids one, or a control that could not fail · 2 a page never drew
import { SAFETY_CORE, SPEC } from './sizes.mjs'
import { pool, startApp } from './realapp.mjs'

const ON_AIR = { transmitting: true, rigKeyed: true, txEnabled: true, smeterDb: -73, txPoW: 80, ratedWatts: 100, txAlc: 0.3, txAlcZone: 0.5,
  txSwr: 1.3, swrScaleVerified: true, txCompDb: 6, compLevel: 40, comp: true, paTempC: 41,
  amp: { family: 'acom', model: 'ACOM 1200S', linked: true, reason: '', operate: true, transmitting: true, outputWatts: 600, bandLabel: '20m',
    swr: 1.2, swrAtu: null, volts: 48, amps: 12, temp: 52, tempCelsius: true, alarm: '', alarmRaised: false, warning: '', warningRaised: false } }
const SIZES = [...SPEC.map((e) => e.size), ...SAFETY_CORE].filter((s, i, all) => all.findIndex((x) => x.w === s.w && x.h === s.h && x.scale === s.scale) === i)
  .sort((a, b) => a.w - b.w)
const THEMES = ['dark', 'light']

const app = await startApp('analog')
const rule = await app.server.ssrLoadModule('/src/analogFaces.ts')
const VIEWS = process.env.ANALOG_VIEWS ? rule.DIGITAL_VIEWS.filter((v) => process.env.ANALOG_VIEWS.split(',').includes(v)) : [...rule.DIGITAL_VIEWS]

/** The faces on the page: [where, inside the large pane?] for each, and whether TX meters are drawn as bars. */
const MEASURE = `(() => {
  const d = document.documentElement
  if (!d.getAttribute('data-viewport') || !document.querySelector('.app main, .app .shell')) return null
  const faces = [...document.querySelectorAll(${JSON.stringify(rule.ANALOG_FACE_SELECTOR)})].map((el) => {
    const host = el.closest('[data-pane], [data-widget], .cockpit-qso, .cockpit-txstrip, .cockpit-header, .radio-line, .cockpit-txdock, main')
    return { face: (el.getAttribute('data-analog-face') || el.getAttribute('class') || el.tagName).split(' ')[0],
      where: host ? (host.getAttribute('data-pane') || host.className.toString().split(' ')[0]) : 'document',
      inPane: el.closest('[data-pane="txMetersPane"]') != null, shown: el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0 }
  })
  const vis = (el) => el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0
  const meters = [...document.querySelectorAll('.ph-txmeters, .cq-telemetry')].filter(vis).length
  return { vp: d.getAttribute('data-viewport'), faces, meters }
})()`
const TICK = `(async () => {
  const vis = (el) => el && el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0
  if ([...document.querySelectorAll('[data-pane="txMetersPane"]')].some(vis)) return 'shown'
  const btn = [...document.querySelectorAll('main .panels-menu-btn, .board-tools .panels-menu-btn')].find(vis)
  if (!btn) return null
  btn.click()
  await new Promise((r) => setTimeout(r, 300))
  const box = [...document.querySelectorAll('.panels-menu-pop label')].find((l) => l.textContent.trim() === 'TX Meters, large')?.querySelector('input')
  if (box && !box.checked) box.click()
  await new Promise((r) => setTimeout(r, 100))
  if (btn.getAttribute('aria-expanded') === 'true') btn.click()
  btn.blur()
  return box ? 'ticked' : null
})()`
const PLANT = `(() => { const s = document.querySelector('.cockpit-qso'); if (!s) return null; const f = document.createElement('div'); f.className = 'ph-txneedle-face'; s.appendChild(f); return 1 })()`

/** One route in one theme at every size: rows [size, measure]. `before` runs once the page has drawn. */
async function sweep(view, theme, sizes, storage = {}, before = null) {
  const p = await app.openPage(view, sizes[0], { 'tempo-theme': theme, 'probe.radio': JSON.stringify(ON_AIR), ...storage })
  const rows = []
  try {
    let did = null
    for (const s of sizes) {
      await p.resize(s)
      let m = await app.settle(p, MEASURE)
      const shown = await p.activeView()
      if (m && shown !== view) { rows.push([s, null, did, `the app showed ${shown}, not ${view}`]); continue }
      if (m && before && did == null) { did = await p.evaluate(before); m = await app.settle(p, MEASURE) }
      rows.push([s, m, did])
    }
  } finally { await p.close() }
  return rows
}

let code = 0
const fmt = (fs) => fs.map((f) => `${f.face} in ${f.where}`).join(', ')
try {
  const t0 = Date.now()
  const jobs = VIEWS.flatMap((v) => THEMES.map((t) => [v, t]))
  const results = await pool(jobs.map(([v, t]) => () => sweep(v, t, SIZES)), 3)
  let reds = 0
  const noMeters = new Set()
  for (const [i, [view, theme]] of jobs.entries()) {
    for (const [s, m, , why] of results[i]) {
      if (!m) { console.error(`analog-probe: ${view} (${theme}) at ${s.name}: ${why ?? 'the page never drew'}`); code = 2; continue }
      if (!m.meters) noMeters.add(view)
      if (m.faces.length) { console.error(`analog-probe: RED ${view} (${theme}) at ${s.name} (${m.vp}): ${fmt(m.faces)}`); reds++ }
    }
    console.log(`analog-probe: ${view} (${theme}): no analog face at ${results[i].map(([s, m]) => `${s.name} (${m?.vp})`).join(', ')}`)
  }
  for (const v of noMeters) console.log(`analog-probe: note — ${v} drew no TX meters at one size or more (the route has none there, so its "no face" is about the rest of the screen)`)
  if (VIEWS.includes('operate') && noMeters.has('operate')) { console.error('analog-probe: FT drew no TX meters with the radio on the air: the stock case is not the one the rule is about'); code = code || 2 }

  // THE LARGE PANE: FT and SSTV with it ticked, with Needle stored too: no face at all.
  for (const view of ['operate', 'sstv'].filter((v) => VIEWS.includes(v))) {
    for (const storage of [{}, { 'nexus-txmeter-style': 'needle' }]) {
      const rows = await sweep(view, 'dark', [SPEC[1].size], storage, TICK)
      for (const [s, m, did] of rows) {
        const look = storage['nexus-txmeter-style'] ? 'Needle stored' : 'nothing stored'
        console.log(`analog-probe: LARGE PANE ${view} at ${s.name} (${look}), the pane ${did}: ${m?.faces.length ? fmt(m.faces) : 'no face'}`)
        if (did == null) { console.error(`analog-probe: ${view}: the large pane could not be ticked on — the case is not exercised`); code = code || 2 }
        if (m?.faces.length) { console.error(`analog-probe: RED ${view} with the large pane on (${look}): ${fmt(m.faces)}`); reds++ }
      }
    }
  }

  // THE CONTROL: a needle planted in FT's strip.
  if (VIEWS.includes('operate')) {
    const [[s, m, did]] = await sweep('operate', 'dark', [SPEC[1].size], {}, PLANT)
    const caught = did === 1 && m && m.faces.length > 0
    console.log(`analog-probe: CONTROL a needle planted in FT's strip at ${s.name}: ${m ? fmt(m.faces) || 'nothing seen' : 'never drew'}${caught ? ' — caught' : ''}`)
    if (!caught) { console.error('analog-probe: CONTROL FAILED — a needle in FT was not caught; the check cannot fail'); code = code || 1 }
  }

  // UNDER EVERY SETTING: the app-global Needle look (Phone's and CW's) reaches no digital route.
  for (const view of VIEWS) {
    const [[s, m]] = await sweep(view, 'dark', [SPEC[1].size], { 'nexus-txmeter-style': 'needle' })
    // On screen only: every keep-alive cockpit is mounted, Phone's and CW's among them, and theirs may draw needles.
    const shown = m?.faces.filter((f) => f.shown) ?? []
    console.log(`analog-probe: NEEDLE STORED ${view} at ${s.name}: ${shown.length ? fmt(shown) : 'no face'}`)
    if (shown.length) { console.error(`analog-probe: RED ${view} with the TX meters' look at Needle: ${fmt(shown)}`); reds++ }
  }
  if (reds) code = code || 1
  if (code === 0) console.log(`analog-probe: PASS — ${VIEWS.length} digital routes × ${THEMES.length} themes × ${SIZES.length} sizes draw no analog face with every meter on the air, the large pane ticked on and Needle stored included; the planted needle caught, in ${Math.round((Date.now() - t0) / 1000)} s`)
  process.exitCode = code
} finally {
  await app.stop()
}
