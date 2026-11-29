// Two live canvases on a 4K screen, in real Chrome: `scripts/browser-probe --desktop perf`.
//
// THE RISK (UI redesign build plan, risks): on a 4K screen the redesign draws two canvases at once (a waterfall and a
// scope today; the side stage later), and a frame that costs too much makes every pane beside them stutter. This
// probe is the instrument the redesign's steps are held to: what one second of the screen costs the page's main thread.
//
// WHAT IT RUNS: the REAL app (probe/realapp.mjs) on FT with a radio that has its own scope (`probe.rigScope`) and the
// RF scope pane ticked on in ⊞ Panels, so FT's waterfall and the RF scope both draw live rows from the stub, at
// 3840×2160 and at 4K at 150 % maximised (probe/sizes.mjs). After a warm-up it samples SAMPLE_S seconds and reads:
//   · busy — the main thread's task time per second of wall time (CDP Performance.getMetrics `TaskDuration`);
//   · frames — the 95th-percentile interval between animation frames, and the long tasks (> 50 ms) seen;
//   · unit — the page's own time for a fixed piece of arithmetic of about 50 ms, the median of three runs taken just
//     before the sample and three just after, and the mean of those two medians (one alone moved with whatever else
//     the machine was doing at that moment).
// The asserted figure is `cost` = busy ÷ unit: the main-thread time per second in units of what this machine needs for
// a fixed job, so a slower or faster runner moves both together. Both canvases must be on screen and must have drawn
// during the sample (a frozen canvas would make the case cheap and the check vacuous).
//
// WHAT IT ASSERTS, against ui/probe/perf-baseline.json: each case's cost ≤ its baseline × `factor`. The factor is wide
// (the figure is a regression alarm for a screen that costs several times what it did, not a benchmark); frame
// intervals and long tasks are PRINTED ONLY: on a shared CI runner they follow the runner's load, not the code.
// `PERF_RECORD=1` measures each case three times and writes the median as its baseline (reviewed in the diff), and
// asserts nothing. `PERF_REPORT_ONLY=1`
// prints the comparison and never fails on cost (for a machine known to be overloaded).
//
// THE CONTROL, run every time: 25 ms of busy work planted in every animation frame of the 3840×2160 case must exceed
// the allowance; if it does not, the check cannot fail and the probe says so.
//
// exit: 0 within the allowance · 1 over it, or a control that could not fail · 2 a canvas never drew
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { UHD, UHD_150_MAX } from './sizes.mjs'
import { UI, sleep, startApp } from './realapp.mjs'

const BASELINE_FILE = join(UI, 'probe', 'perf-baseline.json')
const RECORD = process.env.PERF_RECORD === '1'
const REPORT_ONLY = process.env.PERF_REPORT_ONLY === '1'
const SAMPLE_S = 8
const CASES = [['FT, waterfall and RF scope', 'operate', UHD], ['FT, waterfall and RF scope', 'operate', UHD_150_MAX]]
/** Ticks FT's RF scope pane in the ⊞ Panels menu (it ships hidden; FT's stands in the shell's second row), and closes the
 *  menu with its own button. */
const TICK = `(async () => {
  const vis = (el) => el && el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0
  if ([...document.querySelectorAll('[data-pane="rfScope"]')].some(vis)) return 'shown'
  const btn = [...document.querySelectorAll('main .panels-menu-btn, .board-tools .panels-menu-btn')].find(vis)
  if (!btn) return null
  btn.click()
  await new Promise((r) => setTimeout(r, 300))
  const box = [...document.querySelectorAll('.panels-menu-pop label')].find((l) => l.textContent.trim() === 'RF scope')?.querySelector('input')
  if (box && !box.checked) box.click()
  await new Promise((r) => setTimeout(r, 100))
  if (btn.getAttribute('aria-expanded') === 'true') btn.click()
  btn.blur()
  return box ? 'ticked' : null
})()`

/** The canvases on screen, each with a cheap fingerprint of its pixels (a canvas that draws changes it). */
const CANVASES = `(() => {
  const vis = (el) => el.closest('[hidden]') == null && el.getBoundingClientRect().width > 50 && el.getBoundingClientRect().height > 30
  return [...document.querySelectorAll('canvas')].filter(vis).map((c) => {
    // Drawn down into a small canvas of our own, which reads whatever context the canvas has.
    let sum = 0
    try { const o = document.createElement('canvas'); o.width = 64; o.height = 16; const g = o.getContext('2d'); g.drawImage(c, 0, 0, 64, 16); const d = g.getImageData(0, 0, 64, 16).data; for (let i = 0; i < d.length; i += 7) sum = (sum * 31 + d[i]) >>> 0 } catch { sum = -1 }
    const r = c.getBoundingClientRect()
    return { w: Math.round(r.width), h: Math.round(r.height), bw: c.width, bh: c.height, sum }
  })
})()`
const UNIT = `(() => {
  const once = () => { const t = performance.now(); let x = 0; for (let i = 0; i < 3.5e7; i++) x += Math.sqrt(i) * 1.0000001; window.__sink = x; return performance.now() - t }
  const runs = [once(), once(), once()].sort((a, b) => a - b)
  return runs[1]
})()`
const FRAMES = `new Promise((done) => {
  const ts = [], longs = []
  let po = null
  try { po = new PerformanceObserver((l) => { for (const e of l.getEntries()) longs.push(e.duration) }); po.observe({ type: 'longtask', buffered: false }) } catch {}
  const t0 = performance.now()
  const tick = (t) => { ts.push(t); if (t - t0 < ${SAMPLE_S * 1000}) requestAnimationFrame(tick); else { po?.disconnect(); const iv = ts.slice(1).map((v, i) => v - ts[i]).sort((a, b) => a - b); done({ frames: ts.length, p95: Math.round(iv[Math.floor(iv.length * 0.95)] ?? 0), longTasks: longs.length, longMs: Math.round(longs.reduce((a, b) => a + b, 0)) }) } }
  requestAnimationFrame(tick)
})`
const PLANT = `(() => { const spin = () => { const t = performance.now(); while (performance.now() - t < 25) {} requestAnimationFrame(spin) }; requestAnimationFrame(spin); return 1 })()`

const metric = async (p, name) => (await p.call('Performance.getMetrics', {})).metrics.find((m) => m.name === name)?.value ?? 0

async function measure(app, route, size, plant) {
  const p = await app.openPage(route, size, { 'probe.rigScope': '1' })
  try {
    await p.call('Performance.enable', {})
    const drawn = await app.settle(p, `document.querySelector('.app main') ? document.querySelectorAll('canvas').length : null`)
    if (drawn == null) return { error: 'the screen never drew' }
    if ((await p.activeView()) !== route) return { error: `the app showed ${await p.activeView()}, not ${route}` }
    if ((await p.evaluate(TICK)) == null) return { error: 'the RF scope pane could not be ticked on' }
    await sleep(3000)
    const unitBefore = await p.evaluate(UNIT)
    if (plant) await p.evaluate(plant)
    await sleep(500)
    const before = await p.evaluate(CANVASES)
    const task0 = await metric(p, 'TaskDuration'), wall0 = Date.now()
    const frames = await p.evaluate(FRAMES)
    const task1 = await metric(p, 'TaskDuration'), wall = (Date.now() - wall0) / 1000
    const after = await p.evaluate(CANVASES)
    const unitAfter = await p.evaluate(UNIT)
    const unit = (unitBefore + unitAfter) / 2
    const busy = (task1 - task0) / wall // seconds of task per second
    const live = after.filter((c, i) => before[i] && c.sum !== before[i].sum).length // the order is the document's both times
    return { canvases: after.length, live, busyPct: Math.round(busy * 1000) / 10, unitMs: Math.round(unit * 10) / 10,
      unitSpread: `${Math.round(unitBefore * 10) / 10}/${Math.round(unitAfter * 10) / 10}`,
      cost: Math.round(((busy * 1000) / unit) * 100) / 100, ...frames, sizes: after.map((c) => `${c.w}×${c.h} (${c.bw}×${c.bh})`).join(', ') }
  } finally { await p.close() }
}

const doc = JSON.parse(await readFile(BASELINE_FILE, 'utf8').catch(() => '{"factor":3,"cases":{}}'))
const key = (route, size) => `${route} ${size.name}`
const fmt = (m) => `busy ${m.busyPct} % of the main thread (unit ${m.unitMs} ms from ${m.unitSpread} before/after, cost ${m.cost}) · frames ${m.frames} in ${SAMPLE_S} s, p95 ${m.p95} ms · long tasks ${m.longTasks} (${m.longMs} ms) · canvases ${m.canvases}, ${m.live} drawing: ${m.sizes}`

let code = 0
const app = await startApp('perf')
try {
  let worst = 0
  for (const [name, route, size] of CASES) {
    const runs = []
    for (let r = 0; r < (RECORD ? 3 : 1); r++) {
      const m = await measure(app, route, size)
      if (m.error) { console.error(`perf-probe: ${name} at ${size.name}: ${m.error}`); code = 2; break }
      console.log(`perf-probe: ${name} at ${size.name}: ${fmt(m)}`)
      if (m.canvases < 2 || m.live < 2) { console.error(`perf-probe: ${name} at ${size.name}: ${m.live} of ${m.canvases} canvases drew — the two-canvas case is not running`); code = 2; break }
      runs.push(m)
    }
    if (runs.length < (RECORD ? 3 : 1)) continue
    const m = runs[0]
    if (RECORD) {
      const costs = runs.map((x) => x.cost).sort((a, b) => a - b)
      doc.cases[key(route, size)] = { cost: costs[1], runs: costs }
      console.log(`perf-probe:   baseline ${costs[1]} (the median of ${costs.join(', ')})`)
      continue
    }
    const base = doc.cases[key(route, size)]
    if (!base) { console.error(`perf-probe: no baseline for ${key(route, size)} (run PERF_RECORD=1 and review the diff)`); code = code || 1; continue }
    const allow = base.cost * doc.factor
    worst = Math.max(worst, m.cost / allow)
    const over = m.cost > allow
    console.log(`perf-probe:   cost ${m.cost} against the allowance ${Math.round(allow * 100) / 100} (baseline ${base.cost} × ${doc.factor})${over ? ' — OVER' : ''}`)
    if (over && !REPORT_ONLY) { console.error(`perf-probe: RED ${name} at ${size.name}: cost ${m.cost} > ${Math.round(allow * 100) / 100}`); code = code || 1 }
  }
  if (RECORD) {
    await writeFile(BASELINE_FILE, JSON.stringify(doc, null, 2) + '\n')
    console.log('perf-probe: RECORDED the baselines into ui/probe/perf-baseline.json — review the diff')
  } else {
    const [name, route, size] = CASES[0]
    const m = await measure(app, route, size, PLANT)
    const allow = (doc.cases[key(route, size)]?.cost ?? Infinity) * doc.factor
    console.log(`perf-probe: CONTROL 25 ms planted in every frame, ${name} at ${size.name}: ${m.error ?? fmt(m)}${m.cost > allow ? ' — caught' : ''}`)
    if (!(m.cost > allow)) { console.error('perf-probe: CONTROL FAILED — the planted per-frame work stayed inside the allowance; the check cannot fail'); code = code || 1 }
    if (code === 0) console.log(`perf-probe: PASS — ${CASES.length} cases inside ${doc.factor} × their baselines (worst at ${Math.round(worst * 100)} % of its allowance)${REPORT_ONLY ? ' (report only)' : ''}; the planted per-frame work caught`)
  }
  process.exitCode = code
} finally {
  await app.stop()
}
