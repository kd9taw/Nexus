// The shell's bars in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop topbar`.
//
// A status-lane message must never change the chrome's height or move a control to another line.
// The global bar is one line that wraps only when it must, and a message sized by its text once pushed a
// group of the bar onto a second line, so the whole screen moved down a row while the message was up. And on
// the screens without a cockpit (the Logbook, Field Day), the second row's Stop TX and every item of both bars
// must stand exactly where they stood (2026-11-08: a lane in the wrong group slid Stop TX 937 → 450 px).
// The probe serves src/probe/topbar.tsx with the app's own Vite config, on the FT screen and on CW, at
// the common full-screen sizes (each at the zoom the app's auto-fit gives it, plus 125 % and 150 % at
// 1920×1080) and the redesign's ultra-wides, once without a message and once with the slot-unkey-failed lane,
// and asserts: the chrome (bar + row) is the same height and every item of both starts on the same line, AT
// EVERY SIZE (operator pick 2026-11-07, "Never wraps, alarms also shown by Stop": the lane has no floor and
// may be cut to nothing on a full line; a critical item is also shown beside Stop TX in the TX strip's alarm
// cell, which TxAlarmBanner.test.tsx holds); nothing in either bar runs past the window's edge. It names the
// sizes where the message's flag was cut.
//
// THE CONTROLS, run every time: the same page with a lane whose message takes a line of the bar's flow. There the chrome must come back taller on the FT screen at the size whose bar had the LEAST room
// left, and on the Logbook the row's Stop TX must move at some size; if either does not, the check cannot
// fail and the probe says so instead of passing.
//
// exit: 0 every case holds · 1 a red, or a control that could not fail · 2 the page never drew the bar
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, FHD_125, FHD_150, BELOW_FLOOR, LAPTOP, MID, MID_1536, QHD, UHD_200, UW1600, UW5K, UWQHD, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
// A screen (probe/sizes.mjs) and the zoom the app's auto-fit picks there (useScale: min(w/1200, h/900) snapped
// down to a step, capped at 100 %; on a fractionally scaled screen `scaledFitScale`, never under 100/ratio — so
// 70 % at 1080p/150 %, 80 % at 1080p/125 % and 65 % on the floor), plus two pinned scales on a 1080p screen.
const SIZES = [
  { ...FHD, z: 1 }, { ...FHD, z: 1.25 }, { ...FHD, z: 1.5 },
  { ...MID_1536, z: 0.9 }, { ...FHD_125, z: 0.8 }, { ...FHD_150, z: 0.7 }, { ...QHD, z: 1 },
  { ...LAPTOP, z: 0.85 }, { ...MID, z: 1 }, { ...offMatrix(1512, 982), z: 1 }, { ...BELOW_FLOOR, z: 0.65 }, { ...UHD_200, z: 1 },
  // The redesign's ultra-wides (probe/sizes.mjs SPEC): the xxl and xxxl tiers.
  { ...UWQHD, z: 1 }, { ...UW1600, z: 1 }, { ...UW5K, z: 1 },
]
const VIEWS = ['operate', 'cw']
// A screen with no cockpit (no TX strip, so no alarm cell): there the lane KEEPS a critical item's flag
// (StatusLane `keepCritical`), and the bar may take a line for it. Swept at the common sizes and the small
// and zoomed ones where the bar is fullest.
// The floor pinned at 100 % is the fullest bar a supported screen gives; 900×600 and 1200×750 are windows
// dragged below their screen.
const NO_CELL_SIZES = [
  { ...offMatrix(900, 600), z: 0.65 }, { ...offMatrix(900, 600), z: 1 }, { ...BELOW_FLOOR, z: 1 }, { ...offMatrix(1200, 750), z: 0.8 },
  { ...LAPTOP, z: 1 }, { ...FHD, z: 1.75 }, { ...FHD_150, z: 1.5 }, { ...LAPTOP, z: 1.75 },
  { ...offMatrix(900, 600), z: 1.75 }, // xs at the app's top zoom (514 px); 1366×768 at 175 % is sm
]
// The flag check's own control: a lane squeezed below its flag must read as cut (the floor itself is
// cockpit-panes.test.ts's: it is always held off the operating screens, so no size here can test it by removal).
const NO_FLOOR = '.status-lane{max-width:20px!important;min-width:0!important}'
// The control's lane: one whose message takes room in the bar's flow (a whole line of it), where the real one
// takes only the line's free room. (A lane merely sized by its text no longer shows it: the bar's fit folds
// its optional items to make that room, and the line holds.)
const OLD_LANE = '.status-lane:has(.status-chip){width:100%!important;flex:0 0 100%!important;margin:0!important}'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const MEASURE = `(() => {
  const bar = document.querySelector('.shell-bar'), row = document.querySelector('.shell-row')
  if (!bar || !document.documentElement.getAttribute('data-viewport')) return null
  const b = bar.getBoundingClientRect()
  // Both bars' items: the global bar's and the second row's.
  const items = [...bar.children, ...(row ? row.children : [])]
  const lane = document.querySelector('.status-lane')
  const chip = lane?.querySelector('.status-chip')
  const flag = chip?.querySelector('svg')
  const shown = (e) => { if (!e) return false; const r = e.getBoundingClientRect(), l = lane.getBoundingClientRect(); return r.width > 0 && r.left >= l.left - 0.5 && r.right <= l.right + 0.5 && r.right <= innerWidth }
  return {
    vp: document.documentElement.getAttribute('data-viewport'),
    h: Math.round((b.height + (row ? row.getBoundingClientRect().height : 0)) * 10) / 10,
    fit: bar.dataset.fit,
    // The lane itself is left out: it is always drawn, and its own top follows what it holds (0 px tall empty).
    groups: items.filter((e) => e.getClientRects().length && !e.classList.contains('status-lane')).map((e) => e.className.split(' ').slice(0, 2).join('.') + '@' + Math.round(e.getBoundingClientRect().top)),
    lane: lane ? { w: Math.round(lane.getBoundingClientRect().width), flag: shown(flag), text: chip?.textContent ?? '' } : null,
    // The bar's own Stop TX (the TX cluster: Logbook, Field Day and every screen without a cockpit), and where
    // every group of the bar starts, left and top: none of it may move when a lane item comes or goes.
    stop: (() => { const b = row?.querySelector('.op-btn.stop'); if (!b) return null; const r = b.getBoundingClientRect(); return [Math.round(r.left * 10) / 10, Math.round(r.top * 10) / 10, Math.round(r.width * 10) / 10] })(),
    boxes: [...items, ...(row ? row.querySelectorAll('.op-controls > *') : [])].filter((e) => e.getClientRects().length && !e.classList.contains('status-lane')).map((e) => e.className.toString().split(' ')[0] + '@' + Math.round(e.getBoundingClientRect().left) + ',' + Math.round(e.getBoundingClientRect().top)),
    // The room left on the line the TX/RX group (the lane's home) sits on: the bar's content width
    // less the items on that line and the gaps between them.
    free: (() => {
      const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
      const cs = getComputedStyle(bar)
      const g = bar.querySelector(':scope > .txrx-indicator')?.getBoundingClientRect()
      if (!g) return null
      // The lane is left out: it grows into exactly this room.
      const line = [...bar.children].filter((e) => e.getClientRects().length && !e.classList.contains('status-lane')).map((e) => e.getBoundingClientRect()).filter((r) => r.top < g.bottom && r.bottom > g.top)
      const inner = (bar.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) * z
      return Math.round(inner - line.reduce((a, r) => a + r.width, 0) - (line.length - 1) * parseFloat(cs.columnGap) * z)
    })(),
    zoom: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1,
    overflowX: Math.max(0, Math.round(bar.scrollWidth - bar.clientWidth), Math.round(row ? row.scrollWidth - row.clientWidth : 0), ...[...bar.querySelectorAll('*'), ...(row ? row.querySelectorAll('*') : [])].map((e) => Math.round(e.getBoundingClientRect().right - innerWidth))),
  }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-topbar-probe-'))
const server = await createServer({
  root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, strictPort: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function measure(size, view, lane, css) {
  const { z } = size
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true })
    return r.exceptionDetails ? null : r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/topbar.html?view=${view}&zoom=${z}${lane ? '&lane=on' : ''}` })
  let last = null
  for (let i = 0; i < 80; i++) {
    await sleep(150)
    if (css && i === 10) await evaluate(`document.head.insertAdjacentHTML('beforeend', '<style>${css}</style>')`)
    const now = await evaluate(MEASURE)
    if (i > 12 && now && last && JSON.stringify(now) === JSON.stringify(last)) break
    last = now
  }
  await browser.call('Target.closeTarget', { targetId })
  return last
}

let code = 0
const tookLine = []
/** The FT screen's size with the least room left on the bar's line, without a message: the control's. */
let tightest = null
try {
  for (const s of SIZES) {
    for (const view of VIEWS) {
      const at = `${view} at ${s.name} ${Math.round(s.z * 100)}%`
      const off = await measure(s, view, false)
      const on = await measure(s, view, true)
      console.log(`topbar-probe: ${at}: without ${JSON.stringify(off)}`)
      console.log(`topbar-probe: ${at}: with    ${JSON.stringify(on)}`)
      if (!off || !on || !on.lane) {
        console.error(`topbar-probe: the bar or the lane was never drawn for ${at}`)
        code = 2
        continue
      }
      if (view === 'operate' && (!tightest || off.free < tightest.free)) tightest = { s, free: off.free }
      const reds = []
      // No floor: the bar holds whatever room its line has left.
      if (on.h !== off.h) reds.push(`the bar is ${on.h}px tall with the message, ${off.h}px without (${off.free}px free on its line)`)
      if (JSON.stringify(on.groups) !== JSON.stringify(off.groups)) reds.push(`a group moved line: ${JSON.stringify(off.groups)} → ${JSON.stringify(on.groups)}`)
      if (!on.lane.flag) tookLine.push(at)
      if (on.overflowX > 0 || off.overflowX > 0) reds.push(`the bar runs ${Math.max(on.overflowX, off.overflowX)}px past the window`)
      for (const r of reds) console.error(`topbar-probe: RED ${at} — ${r}`)
      if (reds.length) code = code || 1
    }
  }
  // OFF THE OPERATING SCREENS: the critical item's flag is on screen at every size, and the bar never runs past
  // the window. CONTROL: the same sizes with the floor taken off must cut the flag somewhere, or this cannot fail.
  let cutWithout = 0, stopRows = 0, stopMovedLast = 0
  for (const s of [...SIZES, ...NO_CELL_SIZES]) {
    const at = `logbook at ${s.name} ${Math.round(s.z * 100)}%`
    const on = await measure(s, 'logbook', true)
    const bare = await measure(s, 'logbook', true, NO_FLOOR)
    console.log(`topbar-probe: ${at}: with the floor ${JSON.stringify(on?.lane)}; without ${JSON.stringify(bare?.lane)}`)
    if (!on?.lane) { console.error(`topbar-probe: the lane was never drawn for ${at}`); code = 2; continue }
    if (!on.lane.flag) { console.error(`topbar-probe: RED ${at} — a critical item's flag is cut on a screen with no alarm cell`); code = code || 1 }
    // STOP TX NEVER MOVES (the bar's own, the only one on these screens), and neither does any group or TX control.
    const off = await measure(s, 'logbook', false)
    if (!off?.stop || !on.stop) { console.error(`topbar-probe: the row's Stop TX was never drawn for ${at}`); code = 2 }
    else if (JSON.stringify(off.stop) !== JSON.stringify(on.stop)) { console.error(`topbar-probe: RED ${at} — the row's Stop TX moved when a lane item came: ${JSON.stringify(off.stop)} → ${JSON.stringify(on.stop)}`); code = code || 1 }
    const movedBoxes = (off?.boxes ?? []).filter((b, i) => b !== on.boxes?.[i])
    if (movedBoxes.length) { console.error(`topbar-probe: RED ${at} — ${movedBoxes.length} of the bar's boxes moved: ${movedBoxes.slice(0, 3).join(' ')} → ${on.boxes.filter((b) => !off.boxes.includes(b)).slice(0, 3).join(' ')}`); code = code || 1 }
    stopRows++
    console.log(`topbar-probe: PLAIN ${at}: bar ${off?.h}px, stop ${JSON.stringify(off?.stop)}, groups ${JSON.stringify(off?.groups)}`)
    const offLast = await measure(s, 'logbook', false, OLD_LANE)
    const onLast = await measure(s, 'logbook', true, OLD_LANE)
    if (offLast?.stop && onLast?.stop && JSON.stringify(offLast.stop) !== JSON.stringify(onLast.stop)) stopMovedLast++
    if (on.overflowX > 0) { console.error(`topbar-probe: RED ${at} — the bar runs ${on.overflowX}px past the window`); code = code || 1 }
    if (bare?.lane && !bare.lane.flag) cutWithout++
  }
  if (cutWithout === 0) {
    console.error('topbar-probe: CONTROL FAILED — a lane squeezed below its flag read as whole; the check cannot fail')
    code = code || 1
  } else console.log(`topbar-probe: CONTROL no-cell: a lane squeezed below its flag reads as cut at ${cutWithout} size(s)`)
  if (stopMovedLast === 0) {
    console.error('topbar-probe: CONTROL FAILED — with a message taking a line of the bar no size moved the row’s Stop TX; the check cannot fail')
    code = code || 1
  } else console.log(`topbar-probe: CONTROL no-cell: a lane whose message takes a line of the bar moves the row’s Stop TX at ${stopMovedLast} of ${stopRows} size(s); as built it moves at none`)
  const s = tightest?.s ?? SIZES[0]
  const off = await measure(s, 'operate', false, OLD_LANE)
  const on = await measure(s, 'operate', true, OLD_LANE)
  console.log(`topbar-probe: CONTROL operate at ${s.name} ${Math.round(s.z * 100)}% (the least room on the bar, ${tightest?.free}px), a lane whose message takes a line: without ${off?.h}px, with ${on?.h}px ${JSON.stringify(on?.groups)}`)
  if (!off || !on || on.h === off.h) {
    console.error('topbar-probe: CONTROL FAILED — with a message taking a line the chrome was no taller; the check cannot fail')
    code = code || 1
  }
  if (code === 0) console.log(`topbar-probe: PASS — a status message leaves the bar's height and every group's line alone at every size, on the FT screen and on CW, at ${SIZES.map((x) => `${x.name} → ${Math.round(x.z * 100)}%`).join(', ')}; a message that takes a line makes the chrome taller (control); on a screen with no alarm cell a critical item's flag is on screen at every size, and taking its floor off cuts it (control). Flag cut (the item is shown by Stop TX): ${tookLine.length ? tookLine.join('; ') : 'none'}`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
