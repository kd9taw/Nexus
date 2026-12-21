#!/usr/bin/env node
// ui/linux-budget/run.mjs: what the app costs in WebKitGTK, the engine Nexus runs in on Linux.
//
// WHY THIS EXISTS. Every other speed and layout check here drives Chrome. 1.26.2 shipped with all of them green and
// froze on Linux for up to a minute and more: one CSS rule that Chrome takes in its stride made WebKit restyle the
// whole page for every list row that moved, and hidden screens kept lists of thousands of rows to move (#670, #690,
// #697). Nothing that runs on a push could see it.
//
// WHAT IT RUNS. The real app, built as it ships, over the probes' stand-in for the backend (probe/realapp.mjs) with a
// busy station behind it (station.ts): no Rust, no radio, no network. page.py opens it in a bare WebKitGTK window on a
// virtual screen and has it do the same work each time (three refreshes of 3,000 needed stations, with polls, decodes,
// a live waterfall and a contest's flood of spots, counted in polls rather than seconds), on FT with the Spots and Needed lists hidden, on RTTY with both shown, and on FT again.
//
// WHAT IT JUDGES (judge.mjs, against limits.json). Counts first: they come out the same on every run, so their
// limits are tight. The longest pause and the processor time are the kernel's count of time the page really ran, over
// the time the same process needs for a fixed job (the calibration): they still move with the machine, so their
// limits are wide. Time by the clock is printed and never judged.
//
// THE CONTROL, every run: the rule of 1.26.2 is planted in the running page and must break the pause limit. It freezes
// the page in proportion to the rows that move, so the control brings its own: a list of 1,000 rows re-ordered on each
// refresh, as the Needed board was before it drew only the rows in view. Without the rule those rows pause the page for
// about a fifth of the limit; with it, for several times the limit, whatever the app's own lists draw.
//
// SETTING THE LIMITS. `--runs 10` prints each measure's spread. The counts (nodes, created, inserts) repeat
// exactly and are set a fifth over their normal value; the pause between three times the worst good run and a third of
// the planted freeze; the processor time at nearly twice the worst good run, so it catches work that doubles, not work
// that grows by a third; memory half over. Raise a limit only with the reason in the commit: the screen that draws more on purpose, and by how much.
//
// usage: node ui/linux-budget/run.mjs [--out DIR] [--runs N]
//   N runs of one build, for setting limits: the last lines give each measure's least, middle and most.
// exit: 0 within the limits, the control caught · 1 over a limit · 2 could not measure (which is red too)
// needs: npm --prefix ui ci, and from the distribution: python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1 xvfb xauth
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = (name) => fileURLToPath(new URL(name, import.meta.url))
const args = process.argv.slice(2)
const option = (name, or) => { const i = args.indexOf(name); return i < 0 ? or : args.splice(i, 2)[1] }
const out = resolve(option('--out', join(tmpdir(), 'nexus-linux-budget')))
const runs = Number(option('--runs', '1'))
if (args.length || !(runs >= 1)) {
  console.error('usage: node ui/linux-budget/run.mjs [--out DIR] [--runs N]')
  process.exit(2)
}

// EVERYTHING THAT CAN FAIL BEFORE THE MEASURING (a module, limits.json, the stub, the build folder) runs inside the
// `try` below, and anything thrown later outside it lands in `notMeasured`: a check that could not measure exits 2,
// never 1, which says a limit was broken.
let stub = null, dist = null
const notMeasured = (why) => {
  stop()
  if (dist) rmSync(dist, { recursive: true, force: true })
  if (stub) rmSync(stub.STUB_API, { force: true })
  console.error(`linux-budget: RED, NOT MEASURED: ${why}`)
  process.exit(2)
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => notMeasured(`stopped by ${signal}`))
process.on('uncaughtException', (e) => notMeasured(e.stack ?? e))
process.on('unhandledRejection', (e) => notMeasured(e?.stack ?? e))

// The first-start pages and notices the app opens over the screen, marked as seen. A new one this list does not know is
// caught by the dialog count (station.ts `dialogs`), which judge.mjs refuses to measure under.
const storage = (features) => ({ 'nexus.workspace': 'dx', 'nexus.features.v1': features, 'tempo-theme': 'dark', 'nexus.locale': 'en', 'nexus.operateLayout': 'roster',
  ...Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
    'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen'].map((k) => [k, '1'])) })
const RULE_OF_1262 = 'main:has(.operate-roster > .osn-credit:not([hidden] *)) .operate-decodes > .osn-credit { display: none }'
/** The control's own list: 1,000 rows of thirteen elements in the RTTY screen, all put back in a new order on each refresh
 *  (the station runs the page's 30 s timers on its refreshes). */
const PLANTED_LIST = `
  const box = document.querySelector('.rtty-host').appendChild(document.createElement('div'))
  const rows = Array.from({ length: 1000 }, (_, i) => {
    const r = box.appendChild(document.createElement('div'))
    for (let c = 0; c < 12; c++) r.appendChild(document.createElement('span')).textContent = 'K' + ((i * 7919 + c) % 1000)
    return { r, i }
  })
  let turn = 0
  setInterval(() => {
    turn++
    rows.sort((a, b) => ((a.i * 31 + turn * 7) % 97) - ((b.i * 31 + turn * 7) % 97))
    for (const { r } of rows) box.insertBefore(r, null)
  }, 30_000)`
const open = (screen) => `while (!globalThis.__lb) await new Promise((r) => setTimeout(r, 100)); await __lb.go('${screen}'); await __lb.work(1)`
const plan = (features) => ({
  // Elements styled, sorted, moved and laid out, and some arithmetic: about a second of the page's main thread.
  calibrations: 3,
  calibration: `
    const box = document.body.appendChild(document.createElement('div'))
    const style = document.head.appendChild(document.createElement('style'))
    style.textContent = '.r1 span { font-weight: 700 } p { display: grid; grid-template-columns: repeat(4, 1fr) }'
    const rows = Array.from({ length: 2000 }, (_, i) => {
      const r = document.createElement('p')
      r.className = 'r' + (i % 7)
      for (let c = 0; c < 4; c++) r.appendChild(document.createElement('span')).textContent = 'cell ' + ((i * 7919 + c) % 1000)
      return r
    })
    let sum = 0
    for (let n = 0; n < 8; n++) {
      rows.sort((a, b) => ((a.textContent.length * 31 + n) % 7) - ((b.textContent.length * 17 + n) % 7))
      for (const r of rows) box.insertBefore(r, null)
      sum += box.offsetHeight
    }
    for (let i = 0; i < 3e7; i++) sum += Math.sqrt(i) % 3
    box.remove(); style.remove()
    globalThis.__sink = sum`,
  storage: `localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(storage(features))})) localStorage.setItem(k, v)`,
  phases: [
    { name: 'ft, lists hidden', open: open('operate'), work: 'await __lb.work(3)', seconds: 120 },
    { name: 'rtty, lists shown', open: open('rtty'), work: 'await __lb.work(3)', seconds: 120 },
    { name: 'ft again, lists hidden', open: open('operate'), work: 'await __lb.work(3)', seconds: 120 },
  ],
  control: { name: 'control', open: `${open('rtty')}; ${PLANTED_LIST}; const s = document.createElement('style'); s.textContent = ${JSON.stringify(RULE_OF_1262)}; document.head.append(s)`, work: 'await __lb.work(1)', seconds: 120 },
})
/** A run takes about three and a half minutes. A page that hangs the window's own process is stopped here, and is red. */
const RUN_LIMIT_S = 480

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' }
const serve = (dist) => createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  if (path === '/blank') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>blank</title><body>')
  const file = resolve(dist, '.' + decodeURIComponent(path))
  const body = file.startsWith(dist + sep) ? await readFile(file).catch(() => null) : null
  if (body) res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body)
  else res.writeHead(404).end()
})

/** Ends the run in progress: its virtual screen, its window and the page process. */
let stop = () => {}

/** The app's own setting for this engine, no accessibility bus to wait for, and X11 alone: with WAYLAND_DISPLAY left in,
 *  a window could open on the desktop of whoever runs this. page.py reports both, and judge.mjs refuses either. */
function windowEnv() {
  const env = { ...process.env, GDK_BACKEND: 'x11', WEBKIT_DISABLE_DMABUF_RENDERER: '1', NO_AT_BRIDGE: '1' }
  delete env.WAYLAND_DISPLAY
  return env
}

/** One run of page.py on its own virtual screen: its steps, with a last 'broken' one if it did not end by itself. */
async function measure(url, dir) {
  await mkdir(dir, { recursive: true })
  const child = spawn('xvfb-run', ['-a', '-s', '-screen 0 1920x1080x24', '/usr/bin/python3', here('./page.py'), url, join(out, 'plan.json'), dir],
    { detached: true, env: windowEnv() })
  let text = '', err = '', broken = null
  child.stdout.on('data', (d) => { text += d })
  child.stderr.on('data', (d) => { err += d })
  stop = () => { try { process.kill(-child.pid, 'SIGKILL') } catch { /* it has ended */ } }
  const timer = setTimeout(() => { broken = `the run did not end within ${RUN_LIMIT_S} s`; stop() }, RUN_LIMIT_S * 1000)
  const code = await new Promise((ok) => { child.on('close', ok); child.on('error', (e) => { broken = e.message; ok(null) }) })
  clearTimeout(timer)
  const steps = text.split('\n').flatMap((l) => { try { return l ? [JSON.parse(l)] : [] } catch { return [] } })
  if (code !== 0 && !broken && !steps.some((s) => s.step === 'broken')) broken = `page.py ended with ${code}: ${err.trim().split('\n').slice(-3).join(' / ')}`
  if (broken) steps.push({ step: 'broken', why: broken })
  await writeFile(join(dir, 'steps.jsonl'), steps.map((s) => JSON.stringify(s)).join('\n') + '\n')
  await writeFile(join(dir, 'stderr.log'), err)
  return steps
}

const verdicts = []
let server = null
try {
  const [{ build }, { ALL_FEATURES, UI, stubApi }, { judge }] = await Promise.all([import('vite'), import('../probe/realapp.mjs'), import('./judge.mjs')])
  const limits = JSON.parse(await readFile(here('./limits.json'), 'utf8'))
  stub = await stubApi(`linuxbudget${process.pid}`, await readFile(here('./station.ts'), 'utf8'))
  dist = await mkdtemp(join(tmpdir(), 'nexus-linux-budget-app-'))
  server = serve(dist)
  await mkdir(out, { recursive: true })
  await writeFile(join(out, 'plan.json'), JSON.stringify(plan(ALL_FEATURES)))
  await build({ root: UI, configFile: join(UI, 'vite.config.ts'), logLevel: 'error', plugins: [stub.swap],
    build: { outDir: dist, emptyOutDir: true, rollupOptions: { input: join(UI, 'index.html') } } })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  for (let n = 1; n <= runs; n++) {
    const steps = await measure(`http://127.0.0.1:${server.address().port}/`, join(out, `run${n}`))
    const v = judge(steps, limits)
    verdicts.push(v)
    // Every number in the log and beside the pictures, so a run on another engine can be read without rerunning it.
    await writeFile(join(out, `run${n}`, 'verdict.json'), JSON.stringify(v, null, 1))
    console.log(`linux-budget: run ${n} of ${runs}`)
    for (const l of v.lines) console.log(`  ${l}`)
    for (const l of v.over) console.error(`linux-budget: RED, OVER THE LIMIT: ${l}`)
    for (const l of v.unmeasured) console.error(`linux-budget: RED, NOT MEASURED: ${l}`)
  }
  if (runs > 1) {
    const all = {}
    for (const v of verdicts) for (const [k, n] of Object.entries(v.values)) (all[k] ??= []).push(n)
    console.log(`linux-budget: ${runs} runs, least / middle / most:`)
    for (const [k, a] of Object.entries(all)) { a.sort((x, y) => x - y); console.log(`  ${k} (${a.length}): ${[a[0], a[Math.floor(a.length / 2)], a.at(-1)].map((x) => +x.toFixed(2)).join(' / ')}`) }
  }
} catch (e) {
  console.error(`linux-budget: RED, NOT MEASURED: ${e.stack ?? e}`)
  verdicts.push({ verdict: 'unmeasured' })
} finally {
  server?.close()
  if (dist) await rm(dist, { recursive: true, force: true })
  if (stub) await rm(stub.STUB_API, { force: true })
}
const worst = verdicts.some((v) => v.verdict === 'unmeasured') ? 2 : verdicts.some((v) => v.verdict === 'over') ? 1 : 0
if (!worst) console.log(`linux-budget: PASS: ${runs === 1 ? 'every measure is' : `in all ${runs} runs every measure was`} within its limit, and the planted freeze was caught. Pictures and numbers: ${out}`)
process.exitCode = verdicts.length ? worst : 2
