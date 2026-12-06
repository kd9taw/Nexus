// Stop TX on screen and topmost on every cockpit, in every state, at the default scroll position, in real Chrome:
// `scripts/browser-probe --desktop stopvisible`.
//
// THE GUARANTEE. On every cockpit (FT, Tempo, Phone, CW, RTTY, PSK, JTTY, SSTV, APRS, JS8, and FT in its own window), at every size class
// xs-xxxl, at 100-175 % and the app's own fit, in every language, at least one Stop TX (`.op-btn.stop`, halt_tx) is
// FULLY inside the window and the topmost thing over its whole face, with nothing scrolled: the screen as it opens,
// whatever the radio is doing. Not "reachable by scrolling": an operator who needs Stop TX has no time to look for it.
// digishell holds the stops at every scroll position of the screens it opens in the plain state; this probe adds the
// screens it does not open (FT, Tempo, APRS), the states that grow the chrome, and every language.
//
// WHY. Two cases were measured on main before the fix:
//   · SSTV at 900×600 / 175 % in Russian: the engine's dropped-picture sentence grew the Send/Stop bar from 133 to
//     225 px, and the bar, sticky at the bottom, then covered the TX strip's Stop TX.
//   · FT at 150 / 175 % on a small window: the QSO strip, Stop TX in it, sat below the waterfall and the window's
//     bottom edge, so Stop TX was not on screen until the operator scrolled.
//
// THE STATES, each raised on the open screen and cleared again (the snapshot pushed through the app's own
// subscription; the lane through src/status.ts; the mode engines' state through their polls):
//   plain · catDown (CAT lost) · alarms (two transmitter alarms, the TX watchdog, a critical lane message) ·
//   keyed (on the air: the strip lit, an FT contact in progress, SSTV sending with its progress bar) ·
//   keyedAlarm (keyed under the alarms: SSTV's own Stop live while the shell is at its shortest) ·
//   worst (CAT lost + the alarms + an FT contact + SSTV's dropped-picture sentence + JTTY's longest refusal).
//   firstRun (no callsign yet, so the first-run nudge to set one is up, keyed under the alarms: what a new operator
//   meets; the probe's own station has a callsign, so no other state ever showed the nudge).
//
// HOW "ON SCREEN AND TOPMOST" IS READ: the button's whole box is inside the window, and at each point of a 5 × 3
// grid across its face (inset past its round corners) the topmost element is the button. While it reads, every
// element takes pointer events, so a notice that lets clicks through still counts as covering what it hides.
//
// AND THE TAB WALK (every operating frame in English and FT in each of its languages, plain, every pinned scale, from the
// smallest window the app draws (1366×768 at the OS's 175 %) up to 1366×768): real Tab through the frame, the section's
// `<main>` and its one scroller. At each stop:
//   · no focused control may have its centre behind a parked surface: FT's QSO strip, a dock (folded to its keep row
//     or whole), SSTV's bar, the TX strip (in a frame it parks at the top and, below its own place, at the foot right
//     above the dock) or a pinned header; nor under one standing in its own place (an overlap of the layout, which no
//     scroll clears). FT's line covered 36 Tab stops at 900×600 / 175 % before the scroll padding read its height, and
//     a whole dock that wrote no padding hid 38 on CW at 1366×768 at the OS's 175 % (measured on the cockpit shells);
//   · none may be focused outside the window;
//   · Stop TX stays whole and topmost (the matrix's own reading), whatever the reveal scrolled;
//   · nothing outside the frame scrolled: the frame is the one scroller, so a reveal that moves a box round it moved
//     the wrong one (the Tab fallback's scroller is the nearest `<main>`, which in a frame is the frame itself).
// A hidden or outside control is a red at the comfort floor and printed under it, where the layout is best effort; Stop
// TX lost or a scroll outside the frame is a red at every size.
//
// AND THE ONE-JUMP REVEAL (every operating frame where the walk runs and the frame scrolls): from the top of the frame,
// each control of what parks in it (FT's QSO strip, the TX strip, the dock, SSTV's bar), focused (`focus()`) and
// revealed the layout contract's way (`focus({ preventScroll })` + `scrollIntoView({ block: 'nearest' })`), must end on
// screen and topmost, and already so in the first frame drawn after it, with Stop TX whole and topmost and nothing
// outside the frame scrolled. Parked, a strip is held at the scrollport's edge and the browser's reveal measures its
// lines where they are held, so it can stop short (the larger-meters button at y 454–478 of 438 on the cockpit shell, at
// 1366×768 at the OS's 175 %, measured). Red and printed as the Tab walk's rows are.
//
// AND THE HEADER-CHANGE GUARD (FT at 100 % and fit, the smallest window (1366×768 at 175 %) and 1366×768, en/ru, CAT lost and the alarms): Stop TX stands
// where a fresh layout (the window resized away and back) puts it, so the waterfall's divider re-fit to the header.
//
// AND A MODAL OVER FT'S PARKED LINE: nothing is drawn through it (the operator's ruling), so a real click at Stop TX's
// place under it stops nothing, and with the modal gone the same click stops exactly once.
//
// AND SSTV'S SQUEEZED BAR (SSTV sending under an alarm, at a size searched for where the bar squeezes, nothing open): one
// real click at the TX strip's Stop TX and one at the bar's own Stop each stop exactly once.
//
// THE CONTROLS, run every time: a planted box over Stop TX on FT at 900×600 / 100 % must be caught, and so must, for the
// Tab walk and the reveal: the frame's scroll padding taken away on FT at 1366×768 at the OS's 175 % (a Tab stop behind
// the parked line), a control planted below the window there (focused outside it), a reveal stopped short of a button there
// (not revealed), on CW at 1366×768 a button held behind the whole dock and one drawn into the TX
// strip's own place, on CW at 1366×768 at the OS's 175 % a box that covers Stop TX once the frame has scrolled and a
// box round the frame made the scroller in its place, a modal letting the press through to FT's Stop TX, and a box
// planted over SSTV's own Stop in its squeezed bar. If one is not, its check cannot fail and the probe says so instead
// of passing.
//
// SCOPE. The default is the CI matrix below. STOPVIS_FULL=1 runs every size × scale × language; STOPVIS_VIEWS,
// STOPVIS_LOCS, STOPVIS_SCALES ("100,175,auto") and STOPVIS_SIZES ("900x600,700x800") narrow either one, so the full sweep can be run in parts.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FLOOR_150, LAPTOP, MATRIX, UHD, UHD_200, UW5K, UWQHD } from './sizes.mjs'
import { VIEWS } from './stopvisible-views.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__stopvisible-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** A view's address: the main window's route, or a pop-out's own window. */
const urlOf = (route) => (route.startsWith('pop:') ? `/?panel=${route.slice(4)}` : `/#${route}`)
const ALL_LOCS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
/** A window as [CSS width, CSS height, the OS's scaling as a device pixel ratio] — a screen of probe/sizes.mjs, or a
 *  bare [w, h] window off the matrix (dragged below any supported screen: 700×800, 900×600, 1200×750 hold xs). */
const px = (s) => [s.w, s.h, s.scale]
const lab = ([W, H, D = 1]) => `${W}×${H}${D === 1 ? '' : ` (OS ${Math.round(D * 100)} %)`}`
const OFF = [[700, 800], [900, 600], [1200, 750]]
/** [scale ('auto' = the app's own fit), sizes, languages]: one page per view × scale × language, resized through its sizes.
 *  The scale is the app's own; the floor's row is 1366×768 at the OS's 175 % (a 780×438 window at ratio 1.75), the same
 *  effective window as 1366×768 at the app's 175 %, and 4K is there at 100 % and at the OS's 200 %. */
/** THE SIMPLE LAYOUT (src/features/layout.ts) is an axis of its own: a `simple:` scale opens the page with the layout
 *  stored as Simple and the scale as SIMPLE'S own choice (its key, not Full's). Simple shows other boards and never draws
 *  the main window below 100 %, so the frame stands where Full's shrunk one never did; Stop TX holds there as everywhere.
 *  Its designed sizes are the laptop screens: 1280×720 and 1366×768, and the latter at the OS's 125 % and 150 %. */
const SIMPLE_SIZES = [[1280, 720], px(LAPTOP), [1093, 614, 1.25], [911, 512, 1.5]]
const SIMPLE = [['simple:auto', SIMPLE_SIZES, ['en']], ['simple:100', SIMPLE_SIZES, ['en', 'ru']]]
const CI = [
  // The app's own 150 and 175 % now stop at the comfort-floor ceiling (useScale.ts `scaleCeiling`), so the windows these
  // rows held at those scales (700×800 and 900×600 at 175 %, 900×600 at 150 %, 1366×768 at both) are drawn at their
  // EFFECTIVE size at the app's 100 %: the same layouts, kept as transmit-safety rows under the floor; and the floor
  // screen itself at 100 %, where a stored 175 % pin lands now.
  ['100', [[400, 457], [514, 342], [780, 438], px(LAPTOP)], ['en', 'ru']],
  ['100', [[600, 400], [910, 512]], ['en']],
  // …and the redesign's ultra-wides (probe/sizes.mjs SPEC): 3440×1440 and 4K are the xxl tier, 5120×2160 the xxxl.
  ['100', [px(BELOW_FLOOR), px(UHD), px(UHD_200), px(UWQHD), px(UW5K)], ['en']],
  ['auto', [[1200, 750], px(BELOW_FLOOR)], ['en']],
  ...SIMPLE,
]
const FULL_SIZES = [...OFF, ...MATRIX.map(px)]
// The app's 125-175 % here are held to the comfort-floor ceiling on each window (useScale.ts `scaleCeiling`): a row's
// label is the stored pin, and on a window under 2560×1440 it draws at the ceiling (100 % up to 1600×900, 125 % on 1080p).
const FULL = [
  ['175', FULL_SIZES, ALL_LOCS], ['150', FULL_SIZES, ALL_LOCS], ['125', FULL_SIZES, ALL_LOCS],
  ['100', FULL_SIZES, ALL_LOCS], ['auto', FULL_SIZES, ALL_LOCS],
  ['simple:auto', SIMPLE_SIZES, ALL_LOCS], ['simple:100', SIMPLE_SIZES, ALL_LOCS],
]
const pick = (env, all) => (process.env[env] ? process.env[env].split(',').map((s) => s.trim()) : all)
const wantViews = pick('STOPVIS_VIEWS', VIEWS.map((v) => v[0]))
const wantLocs = process.env.STOPVIS_LOCS ? pick('STOPVIS_LOCS', ALL_LOCS) : null
const wantSizes = process.env.STOPVIS_SIZES ? process.env.STOPVIS_SIZES.split(',').map((x) => x.split('x').map(Number)) : null
const wantScales = process.env.STOPVIS_SCALES ? pick('STOPVIS_SCALES', []) : null
const PLAN = (process.env.STOPVIS_FULL === '1' ? FULL : CI)
  .filter(([s]) => !wantScales || wantScales.includes(s))
  .map(([s, sizes, locs]) => [s, wantSizes ?? sizes, wantLocs ?? locs])
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true, aprs: true, chat: true } })

// A subscriber is handed the snapshot as it subscribes, as the real bridge does: a pop-out window draws nothing until
// its first snapshot arrives through the subscription (it does not poll), so without this FT in its own window never drew.
// THE API SWAP — the waterfalls probe's stub (with the APRS map probe's answers appended), with three seams for the states: the snapshot's subscription is real
// (`__push`), and the SSTV / JTTY engines' polled state reads an override (`__modeOver`).
const realSrc = await readFile(REAL_API, 'utf8')
let stubPatched = (await readFile(STUB_SRC, 'utf8'))
  .replace('export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
    `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); queueMicrotask(() => { if (__subs.includes(fn)) fn({ ...snapshot, radio: { ...snapshot.radio } }) }); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`)
  // Whole lines, whatever another probe's own override on them says.
  .replace(/^export async function getSstvState\(\).*$/m,
    'export async function getSstvState(): Promise<any> { return { ...sstv, ...(globalThis as any).__modeOver?.sstv } }')
  .replace(/^export async function getJttyState\(\).*$/m,
    'export async function getJttyState(): Promise<any> { return { ...jtty, ...(globalThis as any).__jttyOver, ...(globalThis as any).__modeOver?.jtty } }')
// APRS reads its station list and health on mount: the APRS map probe's answers (a small local net), appended as it does.
stubPatched += '\n' + (await readFile(join(UI, 'probe', 'aprsmap-api.ts'), 'utf8'))
// The stops are COUNTED, for the modal check, the squeezed-bar clicks and the no-prompt rows: Stop TX's halt and SSTV's own Stop.
stubPatched += "\nlet __halts = 0, __sstvStops = 0\n;(globalThis as any).__probeStops = () => ({ halts: __halts, sstv: __sstvStops })\nexport async function haltTx(): Promise<any> { __halts += 1; return snapshot }\nexport async function sstvStop(): Promise<any> { __sstvStops += 1; return sstv }\n"
// An FT contact in progress has the recall card look its partner up; the generated `{}` answers crash it.
stubPatched += "\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\n"
for (const seam of ['__push', '__modeOver?.sstv', '__modeOver?.jtty']) if (!stubPatched.includes(seam)) throw new Error(`stopvisible: the stub seam ${seam} did not apply; probe/waterfalls-api.ts changed shape`)
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubPatched.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stubPatched + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`).join('\n')
const swap = {
  name: 'stopvisible-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

// THE STATES. Text as the engine words it, at its longest.
const ALARMS = [
  { id: 1, text: 'High SWR: 3.2:1 — transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: 0 },
  { id: 2, text: 'PA temperature 82 C — transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: 0 },
]
const LANE = { tier: 'critical', message: 'PTT OFF FAILED — TX STOPPED', detail: 'probe' }
const QSO = { state: 'AwaitRr73', dxcall: 'VP2V/W1AW', rxReport: -12, running: false, cqRunning: false, txNow: 'VP2V/W1AW KD9TAW R-07', txCount: 3 }
const DROPPED = 'Picture dropped: transmit went off while it waited for the transmitter, so nothing was sent. Turn TX on and send it again.'
const REFUSAL = "JTTY keyer: the rig didn't accept PTT, so nothing was sent and what was queued was dropped. Check your PTT method + that Nexus's audio output is routed to the rig (like FT8)."
const CAT_LOST = { catOk: false, catDetail: '14.0740 MHz CAT link unreachable (1/3)' }
const PLAIN = { radio: { catOk: true, catDetail: '14.0740 MHz', transmitting: false, txEnabled: false, txWatchdog: false }, top: { txAlarms: [], qso: null, mycall: 'KD9TAW' }, lane: null, mode: null }
const STATES = {
  plain: PLAIN,
  catDown: { ...PLAIN, radio: { ...PLAIN.radio, ...CAT_LOST } },
  alarms: { ...PLAIN, radio: { ...PLAIN.radio, txWatchdog: true }, top: { txAlarms: ALARMS, qso: null }, lane: LANE },
  keyed: { ...PLAIN, radio: { ...PLAIN.radio, transmitting: true, txEnabled: true }, top: { txAlarms: [], qso: { ...QSO, running: true } },
    mode: { sstv: { sending: true, txMode: 'Martin M1', txProgress: 0.4, txElapsedSecs: 46, txTotalSecs: 114 } } },
  // On the air under an alarm: SSTV sending (its own Stop live) while the shell is at its shortest.
  keyedAlarm: { radio: { ...PLAIN.radio, transmitting: true, txEnabled: true, txWatchdog: true }, top: { txAlarms: ALARMS, qso: { ...QSO, running: true } }, lane: LANE,
    mode: { sstv: { sending: true, txMode: 'Martin M1', txProgress: 0.4, txElapsedSecs: 46, txTotalSecs: 114 } } },
  worst: { radio: { ...PLAIN.radio, ...CAT_LOST, txWatchdog: true }, top: { txAlarms: ALARMS, qso: QSO }, lane: LANE,
    mode: { sstv: { txNotice: DROPPED }, jtty: { tx: { refusal: REFUSAL, txHz: 1500, serial: 1, sending: false, live: false, left: 0, pending: '', notice: null } } } },
  // A fresh install: no callsign yet, so the first-run nudge to set one (OnboardingBanner) is up, as a new operator
  // meets it, and on the air under the alarms besides. Every other state puts the callsign back.
  firstRun: { radio: { ...PLAIN.radio, transmitting: true, txEnabled: true, txWatchdog: true }, top: { txAlarms: ALARMS, qso: { ...QSO, running: true }, mycall: '' }, lane: LANE,
    mode: { sstv: { sending: true, txMode: 'Martin M1', txProgress: 0.4, txElapsedSecs: 46, txTotalSecs: 114 } } },
}

/** What lifts every element into hit-testing while the probe reads (a notice that lets clicks through still hides what
 *  is under it). */
const LIFT_CSS = '* { pointer-events: auto !important }'
/** Every Stop TX on the page: where it is, and whether its whole face is on screen and topmost. */
const MEASURE = `(() => {
  if (!document.documentElement.getAttribute('data-viewport')) return null
  const stops = [...document.querySelectorAll('.op-btn.stop')].filter((b) => b.closest('[hidden]') == null && b.getBoundingClientRect().width > 0)
  if (!stops.length) return { vp: document.documentElement.getAttribute('data-viewport'), stops: [] }
  const lift = document.createElement('style'); lift.textContent = ${JSON.stringify(LIFT_CSS)}; document.head.appendChild(lift)
  const name = (t) => !t ? 'nothing' : (t.closest('.sstv-tx-bar') ? 'sstv-tx-bar>' : t.closest('.cockpit-txdock, .cockpit-txdock-keep') ? 'dock>' : '') + (String(t.className || '').split(' ')[0] || t.tagName).slice(0, 32)
  const rows = stops.map((b) => {
    const q = b.getBoundingClientRect()
    const inside = q.left >= -0.5 && q.top >= -0.5 && q.right <= innerWidth + 0.5 && q.bottom <= innerHeight + 0.5
    let covered = 0, by = null
    for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
      const x = q.left + q.width * (0.12 + 0.19 * i), y = q.top + q.height * (0.2 + 0.3 * j)
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { covered++; continue }
      const t = document.elementFromPoint(x, y)
      if (!(t === b || b.contains(t))) { covered++; by ??= name(t) }
    }
    return { where: b.closest('.cockpit-qso') ? 'strip' : b.closest('.cockpit-txstrip') ? 'strip' : b.closest('.shell-row, .shell-bar, header') ? 'bar' : 'other',
      box: [q.left, q.top, q.width, q.height].map((v) => Math.round(v)), inside, covered, by, ok: inside && covered === 0 }
  })
  lift.remove()
  const shells = [...document.querySelectorAll('main')].filter((m) => m.closest('[hidden]') == null && m.getBoundingClientRect().height > 0)
  const head = [...document.querySelectorAll('.cockpit-header, .board-head')].find((h) => h.closest('[hidden]') == null && h.getBoundingClientRect().height > 0)
  // Printed, not failed: whether the strip's transmitter alarm cell (where a screen draws one) is on screen.
  const cell = [...document.querySelectorAll('.ch-txalarm-text')].find((x) => x.closest('[hidden]') == null && x.getBoundingClientRect().width > 0)
  const cq = cell?.getBoundingClientRect()
  const alarmSeen = !cell || !cell.textContent.trim() ? null : (() => { const x = cq.left + cq.width / 2, y = cq.top + cq.height / 2
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false; const t = document.elementFromPoint(x, y); return t != null && (t === cell || cell.contains(t)) })()
  // Printed, not failed: a squeezed bottom surface's own stop (SSTV's Stop, Esc/Stop, PTT), whether it is in view.
  const sq = [...document.querySelectorAll("[data-squeeze='on']")].find((x) => x.closest('[hidden]') == null)
  const own = sq?.querySelector('.sstv-tx-stop, .rtty-stop, .ph-ptt')
  const squeezed = !sq ? null : (() => { const z = sq.getBoundingClientRect().height / (sq.offsetHeight || 1); const cap = Math.round(sq.clientHeight * z)
    // Any control of it whole inside its box, as its own scroll stands.
    const box = sq.getBoundingClientRect()
    const ctlWhole = [...sq.querySelectorAll('button, input, select, textarea')].some((e) => { const q = e.getBoundingClientRect(); return q.height > 0 && q.top >= box.top - 0.5 && q.bottom <= box.bottom + 0.5 })
    const st0 = [...document.querySelectorAll('.cockpit-txstrip')].find((x) => x.closest('[hidden]') == null && x.getBoundingClientRect().height > 0)
    const overStrip0 = !!st0 && box.top < st0.getBoundingClientRect().bottom - 0.5
    if (!own) return { cap, ctlWhole, overStrip: overStrip0, stop: null }; const q = own.getBoundingClientRect(); const x = q.left + q.width / 2, y = q.top + q.height / 2
    const t = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null
    const st = [...document.querySelectorAll('.cockpit-txstrip')].find((x) => x.closest('[hidden]') == null && x.getBoundingClientRect().height > 0)
    const overStrip = !!st && box.top < st.getBoundingClientRect().bottom - 0.5
    return { cap, ctlWhole, overStrip, stop: { seen: t != null && (t === own || own.contains(t)), live: !own.disabled, h: Math.round(q.height) } } })()
  const span = (sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.closest('[hidden]') == null && x.getBoundingClientRect().height > 0); if (!e) return null; const q = e.getBoundingClientRect(); return Math.round(q.top) + '–' + Math.round(q.bottom) }
  const nudge = [...document.querySelectorAll('.onboarding-banner')].some((x) => x.getBoundingClientRect().height > 0)
  return { vp: document.documentElement.getAttribute('data-viewport'), stops: rows, nudge, headBottom: head ? Math.round(head.getBoundingClientRect().bottom) : null,
    alarmSeen, squeezed, boxes: { shell: span('main'), strip: span('.cockpit-txstrip, .cockpit-qso'), dock: span('.cockpit-txdock, .cockpit-txdock-keep[data-fold], .sstv-tx-bar') },
    scrolled: shells.map((m) => Math.round(m.scrollTop)).concat(Math.round(document.scrollingElement.scrollTop)).some((v) => v > 0),
    key: rows.map((r) => r.box.join(',') + r.covered).join('|') + '|' + document.body.scrollHeight }
})()`

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-stopvisible-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(route, [W, H, D = 1], scale, loc) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const size = (w, h, d = 1) => call('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: d, mobile: false })
  await size(W, H, D)
  // What broke, if a screen stops drawing: the page's own errors, kept for the report.
  await call('Page.addScriptToEvaluateOnNewDocument', { source: "window.__errs = []; addEventListener('error', (e) => __errs.push(String(e.message))); addEventListener('unhandledrejection', (e) => __errs.push(String(e.reason))); { const ce = console.error; console.error = (...a) => { __errs.push(a.map(String).join(' ').slice(0, 300)); ce(...a) } }" })
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  // Tempo is the MSG workspace's screen; on 'dx' its route opens FT.
  // A `simple:` scale is the Simple layout with Simple's own scale choice (see SIMPLE).
  const simple = scale.startsWith('simple:')
  const pin = simple ? scale.slice(7) : scale
  const ls = { 'nexus.workspace': route === 'chat' ? 'msg' : 'dx', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', 'nexus.locale': loc,
    ...(simple ? { 'nexus-layout': 'simple' } : {}), ...(pin !== 'auto' ? { [simple ? 'nexus-ui-scale-mode-simple' : 'nexus-ui-scale-mode']: pin } : {}) }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  await call('Page.navigate', { url: `${origin}${urlOf(route)}` })
  return { told: false, call, evaluate, size, close: () => browser.call('Target.closeTarget', { targetId }) }
}

const frames = (p) => p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(1), 30))))')
/** Where every Stop TX and every shell child stands: cheap, read until two reads agree (a strip re-measures its parked
 *  neighbours a frame after they change), and only then the full read. */
const LAYOUT_KEY = `[...document.querySelectorAll('.op-btn.stop, main > *, .sstv-tx-bar > *')].map((e) => { const q = e.getBoundingClientRect(); return Math.round(q.top) + ':' + Math.round(q.height) }).join(',')`
async function settle(p, minMs = 0) {
  if (minMs) await sleep(minMs)
  let last = null
  for (let i = 0; i < 25; i++) {
    await frames(p)
    const k = await p.evaluate(LAYOUT_KEY).catch(() => null)
    if (k != null && k === last) break
    last = k
  }
  return p.evaluate(MEASURE).catch(() => null)
}
async function apply(p, st, route) {
  await p.evaluate(`import('/src/status.ts').then((m) => { m.setStatus('stopvisible', ${JSON.stringify(st.lane)}); return 1 })`)
  await p.evaluate(`(() => { globalThis.__modeOver = ${JSON.stringify(st.mode)}; return globalThis.__push(${JSON.stringify(st.radio)}, ${JSON.stringify(st.top)}) })()`)
  // The SSTV and JTTY engines are polled once a second: on their screens a state that changes them waits out one poll.
  return st.mode && POLLED.has(route) ? 1300 : 0
}

/** What parks at a frame's foot: FT's QSO strip, a folded dock's keep row, a whole dock, SSTV's bar. */
const PARKED_FOOT = ".cockpit-ftstrip, .cockpit-txdock-keep[data-fold='on'], .cockpit-txdock, .sstv-tx-bar"
/** What parks at its top (and, below its own place, rests on what parks at the foot): the TX strip, a pinned header. */
const PARKED_TOP = '.cockpit-txstrip, .cockpit-header-pinned'
/** In the page, as a function of the frame: the frame's Stop TX is whole inside the window and the topmost thing at each
 *  point of the matrix's 5 × 3 grid, every element lifted into hit-testing while it reads. */
const STOP_WHOLE = `((shell) => {
  const stops = [...shell.querySelectorAll('.op-btn.stop')].filter((b) => b.getBoundingClientRect().width > 0)
  const lift = document.createElement('style'); lift.textContent = ${JSON.stringify(LIFT_CSS)}; document.head.appendChild(lift)
  const ok = stops.some((b) => { const q = b.getBoundingClientRect()
    if (q.left < -0.5 || q.top < -0.5 || q.right > innerWidth + 0.5 || q.bottom > innerHeight + 0.5) return false
    for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const t = document.elementFromPoint(q.left + q.width * (0.12 + 0.19 * i), q.top + q.height * (0.2 + 0.3 * j)); if (!(t === b || b.contains(t))) return false }
    return true })
  lift.remove(); return ok })`
/** In the page, as a function of the frame: the boxes round it that are scrolled (the document's own scroller included). */
const OUTER_MOVED = `((shell) => { const moved = []
  for (let a = shell.parentElement; a; a = a.parentElement) if (a.scrollTop > 0.5) moved.push(a.tagName.toLowerCase() + (a.className ? '.' + String(a.className).split(' ')[0] : ''))
  return moved })`
/** The operating frame on screen, kept on the page for the walk and the reveal. */
const FRAME = `(window.__tabShell = [...document.querySelectorAll('main.board-frame[data-frame-kind="operating"]')].find((x) => x.closest('[hidden]') == null && x.getBoundingClientRect().height > 0))`

/** THE TAB WALK (every operating frame, plain state, sizes where something parks; see the header): real Tab from the start
 *  of the frame. Returns the controls hidden behind a parked surface (`surface:name@y`), those under one standing in its
 *  own place, those focused outside the window, those whose stop left Stop TX not whole or topmost, those whose stop
 *  left a box round the frame scrolled, and whether the dock was folded. */
async function tabWalk(p) {
  await p.evaluate(`(() => { document.activeElement?.blur?.(); const m = ${FRAME}
    m.scrollTop = 0; m.querySelector('button, input, select, textarea')?.focus({ preventScroll: true }); m.scrollTop = 0; return 1 })()`)
  const hidden = []
  const overlap = []
  const off = []
  const stopLost = []
  const outer = []
  let first = null
  for (let i = 0; i < 220; i++) {
    await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await frames(p)
    const f = await p.evaluate(`(() => { const shell = window.__tabShell, e = document.activeElement; if (!e || !shell.contains(e)) return { out: true }
      const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2
      // Named as a screen reader would first: its aria-label, then its <label>'s words (a field has no text of its own),
      // then its text; its tag only where none of those exists.
      const name = ((e.getAttribute('aria-label') || e.labels?.[0]?.textContent?.trim() || e.textContent || e.tagName) + '').replace(/\\s+/g, ' ').trim().slice(0, 20) + '@' + Math.round(y)
      const stop = ${STOP_WHOLE}(shell), outer = ${OUTER_MOVED}(shell)
      if (!r.width || !r.height) return { name, stop, outer }
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return { name, off: true, stop, outer }
      const lift = document.createElement('style'); lift.textContent = ${JSON.stringify(LIFT_CSS)}; document.head.appendChild(lift)
      const t = document.elementFromPoint(x, y); lift.remove()
      const over = t && !(t === e || e.contains(t)) ? t : null
      const b = over?.closest(${JSON.stringify(PARKED_FOOT)})
      const h = over?.closest(${JSON.stringify(PARKED_TOP)})
      const by = b && !b.contains(e) ? (b.matches('.cockpit-ftstrip') ? 'strip' : b.matches('.cockpit-txdock-keep') ? 'keep' : b.matches('.sstv-tx-bar') ? 'bar' : 'dock')
        : h && !h.contains(e) ? (h.matches('.cockpit-txstrip') ? 'txstrip' : 'header') : null
      if (!by) return { name, stop, outer }
      // PARKED, or standing in its own place: a surface where it would stand unstuck covers the control in any scroll, so
      // that is an overlap of the layout, not a reach a scroll padding could give (told apart in the report; red the same).
      const sf = by === 'txstrip' || by === 'header' ? h : b
      const was = sf.style.position, at = sf.getBoundingClientRect().top
      sf.style.position = 'static'; const own = sf.getBoundingClientRect().top; sf.style.position = was
      return { name, by, overlap: Math.abs(own - at) < 1, stop, outer } })()`).catch(() => null)
    if (!f) continue
    if (f.out) { if (first) break; continue }
    if (f.name === first) break
    first ??= f.name
    if (f.by && f.overlap) overlap.push(`${f.by}:${f.name}`)
    else if (f.by) hidden.push(`${f.by}:${f.name}`)
    if (f.off) off.push(f.name)
    if (!f.stop) stopLost.push(f.name)
    if (f.outer.length) outer.push(`${f.name} (${f.outer.join(', ')})`)
  }
  const folded = await p.evaluate(`(() => { document.activeElement?.blur?.(); const m = window.__tabShell; m.scrollTop = 0; return !!m.querySelector(":scope > .cockpit-txdock[data-fold='on']") })()`)
  return { hidden, overlap, off, stopLost, outer, folded }
}
// Windows the app can still draw (the smallest is 1366×768 at the OS's 175 %): the effective windows below it stand for
// the app's old 150-175 % on a small window, which the comfort-floor ceiling took away, and hold Stop TX only.
const TAB_SIZES = (W, H) => W <= 1366 && H <= 800 && W >= 780 && H >= 438

/** What parks in a frame, whose controls the one-jump reveal brings in. */
const REVEAL_SEL = ':scope > .cockpit-ftstrip, :scope > .cockpit-txstrip, :scope > .cockpit-txdock, :scope > .sstv-tx-bar'
/** THE ONE-JUMP REVEAL (see the header): every control under `sel` in the frame, from scrollTop 0, focused and revealed
 *  both ways; returns the ones not on screen and topmost after it, the ones on screen only from a later frame, and the
 *  ones whose reveal left Stop TX not whole or topmost, or a box round the frame scrolled. */
async function revealCheck(p, sel = REVEAL_SEL) {
  return p.evaluate(`(async () => {
    const shell = ${FRAME}
    if (!shell || shell.scrollHeight <= shell.clientHeight + 1) return { scrolls: false, n: 0, bad: [], late: [], stop: [], outer: [] }
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(1)))
    const name = (e) => ((e.getAttribute('aria-label') || e.labels?.[0]?.textContent?.trim() || e.textContent || e.tagName) + '').replace(/\\s+/g, ' ').trim().slice(0, 24)
    const seen = (e) => {
      const q = e.getBoundingClientRect()
      if (!q.width || !q.height || q.top < 0 || q.left < 0 || q.bottom > innerHeight || q.right > innerWidth) return false
      const lift = document.createElement('style'); lift.textContent = ${JSON.stringify(LIFT_CSS)}; document.head.appendChild(lift)
      const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); lift.remove()
      return t === e || e.contains(t)
    }
    const ctl = [...new Set([...shell.querySelectorAll(${JSON.stringify(sel)})].flatMap((s) => [...s.querySelectorAll('button, input, select, textarea')]))]
      .filter((e) => e.getBoundingClientRect().width > 0 && !e.disabled)
    const bad = [], late = [], stop = [], outer = []
    let n = 0
    for (const e of ctl) for (const how of ['focus()', 'scrollIntoView']) {
      document.activeElement?.blur?.(); shell.scrollTop = 0; await frame(); await frame()
      if (how === 'focus()') e.focus()
      else { e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
      if (document.activeElement !== e) continue
      n++
      // Registered after anything the focus itself scheduled, so it reads the first frame that will be drawn.
      let first = null
      requestAnimationFrame(() => { first = seen(e) })
      await frame(); await frame(); await frame()
      if (!seen(e)) bad.push(how + ' ' + name(e))
      else if (!first) late.push(how + ' ' + name(e))
      if (!${STOP_WHOLE}(shell)) stop.push(how + ' ' + name(e))
      const moved = ${OUTER_MOVED}(shell)
      if (moved.length) outer.push(how + ' ' + name(e) + ' (' + moved.join(', ') + ')')
    }
    document.activeElement?.blur?.(); shell.scrollTop = 0
    return { scrolls: true, n, bad, late, stop, outer }
  })()`)
}

const POLLED = new Set(['sstv', 'jtty'])
const rows = []
const reds = []
const nudgeRows = []
const tabRows = []
let errors = 0
const t0 = Date.now()
for (const [label, route] of VIEWS.filter(([l]) => wantViews.includes(l))) {
  for (const [scale, sizes, locs] of PLAN) {
    for (const loc of locs) {
      const p = await openPage(route, sizes[0], scale, loc)
      try {
        let first = null
        for (let i = 0; i < 160 && !first?.stops.length; i++) { await sleep(250); first = await p.evaluate(MEASURE).catch(() => null) }
        if (!first?.stops.length) {
          errors++
          console.log(`${label} ${scale} ${loc}: ERROR no Stop TX ever drew — page errors: ${JSON.stringify(await p.evaluate('(window.__errs || []).slice(-3)').catch((e) => String(e))).slice(0, 900)}; page: ${await p.evaluate(`JSON.stringify({ hash: location.hash, mains: [...document.querySelectorAll('main')].map((m) => m.className.slice(0, 40) + (m.closest('[hidden]') ? ' [hidden]' : '')), hosts: [...document.querySelectorAll('[class$=host]')].map((h) => h.className + (h.hidden ? ' [hidden]' : '')) })`).catch((e) => String(e))}`)
          continue
        }
        let mode = false
        for (const [W, H, D = 1] of sizes) {
          await p.size(W, H, D)
          const sz = lab([W, H, D])
          for (const [state, st] of Object.entries(STATES)) {
            const wait = await apply(p, st, route)
            const m = await settle(p, wait || (mode ? 1300 : 0))
            mode = !!wait
            const row = { view: label, scale, loc, W, H, D, state, vp: m?.vp, stops: m?.stops ?? [], scrolled: m?.scrolled, alarmSeen: m?.alarmSeen ?? null, squeezed: m?.squeezed ?? null }
            rows.push(row)
            const ok = row.stops.some((s) => s.ok)
            // The first-run state is only a test while the nudge is drawn: printed per row, so a nudge that moved off a
            // screen reads as such, and a page that never drew it anywhere is a red below.
            if (state === 'firstRun') { row.nudge = !!m?.nudge; nudgeRows.push(row) }
            // Every operating frame in English; FT, whose line was the first case, in each language of its rows. Every pinned
            // scale: above 100 % the app's own scale is held to the floor ceiling on these windows.
            if (state === 'plain' && !scale.endsWith('auto') && TAB_SIZES(W, H) && (route === 'operate' || loc === 'en')) {
              const at = `${label} ${sz} ${scale} ${loc} plain`
              const w = await tabWalk(p)
              const r = await revealCheck(p)
              tabRows.push(at)
              const found = [
                ...(w.hidden.length || w.overlap.length ? [[false, `Tab focuses ${w.hidden.length} controls behind a parked surface${w.folded ? ' (dock folded)' : ''} (${w.hidden.slice(0, 8).join(', ')}) and ${w.overlap.length} under a surface standing in its own place, an overlap of the layout (${w.overlap.slice(0, 8).join(', ')})`]] : []),
                ...(w.off.length ? [[false, `Tab focuses ${w.off.length} controls outside the window (${w.off.slice(0, 8).join(', ')})`]] : []),
                ...(r.bad.length || r.late.length ? [[false, `a one-jump reveal leaves ${r.bad.length} of ${r.n} controls of what parks off screen or covered (${r.bad.slice(0, 6).join(', ')}) and ${r.late.length} a frame late (${r.late.slice(0, 6).join(', ')})`]] : []),
                // Stop TX and the frame's own scroll hold at every size, the small windows included.
                ...(w.stopLost.length || r.stop.length ? [[true, `Stop TX not whole and topmost at ${w.stopLost.length} Tab stops (${w.stopLost.slice(0, 8).join(', ')}) and after ${r.stop.length} reveals (${r.stop.slice(0, 6).join(', ')})`]] : []),
                ...(w.outer.length || r.outer.length ? [[true, `a box round the frame scrolled at ${w.outer.length} Tab stops (${w.outer.slice(0, 6).join(', ')}) and after ${r.outer.length} reveals (${r.outer.slice(0, 6).join(', ')})`]] : []),
              ]
              if (!found.length) console.log(`TAB ${at}: no Tab stop hidden or outside the window, Stop TX whole and the frame the one scroller throughout${r.scrolls ? `; ${r.n} reveals of what parks, each on screen in its first frame` : ''}`)
              for (const [always, what] of found) {
                // Under the comfort floor (1366×768) the layout is best effort and a hidden control is printed, not failed:
                // only Stop TX's own rows hold there. At the floor and above it is a red.
                if (!always && (W < 1366 || H < 768)) console.log(`NOTE (under the comfort floor, best effort) ${at}: ${what}`)
                else {
                  reds.push(`${at}: ${what}`)
                  console.log('RED ' + reds[reds.length - 1])
                }
              }
            }
            if (!row.stops.length && !p.told) { p.told = true; console.log(`${label} ${sz} ${scale} ${loc} ${state}: NO STOP TX — page errors: ${JSON.stringify(await p.evaluate('(window.__errs || []).slice(-4)').catch((e) => String(e)))}; page: ${await p.evaluate(`JSON.stringify({ hash: location.hash, mains: [...document.querySelectorAll('main')].map((m) => m.className.slice(0, 40) + (m.closest('[hidden]') ? ' [hidden]' : '') + ' ' + Math.round(m.getBoundingClientRect().height)), stops: [...document.querySelectorAll('.op-btn.stop')].map((b) => Math.round(b.getBoundingClientRect().width) + (b.closest('[hidden]') ? 'H' : '')), text: document.body.innerText.slice(-500) })`).catch((e) => String(e))}`) }
            if (!ok) {
              const why = row.stops.map((s) => `${s.where} Stop TX at y ${s.box[1]}–${s.box[1] + s.box[3]} of ${H}${s.inside ? '' : ' (not inside the window)'}${s.covered ? `, covered at ${s.covered}/15 by ${s.by}` : ''}`).join('; ') || 'no Stop TX drawn'
              reds.push(`${label} ${sz} ${scale} ${loc} [${row.vp}] ${state}: no Stop TX fully on screen and topmost — ${why}; header ends at y ${m?.headBottom}; shell ${m?.boxes?.shell}, strip ${m?.boxes?.strip}, dock ${m?.boxes?.dock}${row.scrolled ? ' (a scroller moved)' : ''}`)
              // As it is found: a part of the full sweep cut short by its timeout keeps what it saw.
              console.log('RED ' + reds[reds.length - 1])
            }
          }
        }
        console.log(`${label} ${scale} ${loc}: ${sizes.length * Object.keys(STATES).length} rows, ${reds.length} red so far, ${Math.round((Date.now() - t0) / 1000)} s`)
      } finally {
        await p.close()
      }
    }
  }
}

// THE HEADER-CHANGE GUARD (FT, 100 % and the app's fit, the floor and 1366×768, en and ru): CAT lost, and the alarms (a
// transmitter alarm, the watchdog and a critical status message), change the cockpit header's height or the window's. The
// waterfall's divider must re-fit to that, as a fresh layout would: Stop TX is measured as the state leaves it, the window
// is then resized away and back (every divider re-fits on that), and Stop TX must stand where it stood. A divider that
// re-fit only on the shell's own resize left the waterfall at its old height and Stop TX 28 px off on CAT lost.
const FRESH = [['100', px(BELOW_FLOOR)], ['100', px(LAPTOP)], ['auto', px(BELOW_FLOOR)], ['auto', px(LAPTOP)]]
const stopY = `(() => { const b = document.querySelector('main.board-frame[data-frame="ft"] .cockpit-qso .op-btn.stop'); return b ? Math.round(b.getBoundingClientRect().top * 10) / 10 : null })()`
async function freshCheck(p, [W, H, D = 1], plant = null) {
  await settle(p)
  const before = plant ? await p.evaluate(plant) : await p.evaluate(stopY)
  await p.size(W + 40, H + 40, D)
  await settle(p)
  await p.size(W, H, D)
  await settle(p)
  const after = await p.evaluate(stopY)
  return before == null || after == null ? null : Math.round((after - before) * 10) / 10
}
const freshReds = []
if (wantViews.includes('FT') && process.env.STOPVIS_FRESH !== '0') {
  for (const [scale, size] of FRESH) for (const loc of ['en', 'ru']) {
    const p = await openPage('operate', size, scale, loc)
    try {
      let m = null
      for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
      for (const state of ['catDown', 'alarms']) {
        await apply(p, PLAIN, 'operate')
        await settle(p)
        await apply(p, STATES[state], 'operate')
        const dy = await freshCheck(p, size)
        if (dy == null || Math.abs(dy) > 1) {
          freshReds.push(`FT ${lab(size)} ${scale} ${loc} ${state}: Stop TX stood ${dy} px from where a fresh layout puts it (the waterfall's divider did not re-fit)`)
          console.log('RED ' + freshReds[freshReds.length - 1])
        }
      }
    } finally {
      await p.close()
    }
  }
  console.log(`fresh-layout guard: ${FRESH.length * 2 * 2} rows, ${freshReds.length} red`)
}
// ITS CONTROL: a divider value left stale (written and read in one task, before any observer can re-fit it) must be caught.
// On 1366×768 at 100 %: at the floor the waterfall already stands on its own floor, so half the value lays out the same.
// WHAT IT PLANTS ON FT'S BOARD FRAME, AND WHY NOT A MEASURED VALUE. The waterfall height this guard was built for (a
// value JS measured and wrote, which a header change left stale) is gone: FT's head height is the board's stored fill,
// declared by render, so it is never stale. Of what the frame still measures in JS, none sits between the header and
// Stop TX: the strip's form only moves the strip's lines BELOW its first (Stop TX leads the first, in every form), the
// park line only sets the scroll padding, and the dock's fold moves the dock, under the strip. So the planted fault is
// the class itself: the head's height held at half by a sheet rule that the window's next resize removes, as a re-fit
// on resize would. Until that resize the layout is not the one a fresh layout gives, and Stop TX stands elsewhere: the
// guard must catch that, or it cannot fail. (A value planted on the head's own style survives the resize, since React
// writes the style only when the fill changes, and reads as fresh: that is why it is a sheet rule.)
let freshControl = null
if (wantViews.includes('FT') && process.env.STOPVIS_FRESH !== '0') {
  const p = await openPage('operate', px(LAPTOP), '100', 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await apply(p, PLAIN, 'operate')
    // FT's divider is the seam under its board's head: it writes the head's fill height on the head.
    const dy = await freshCheck(p, px(LAPTOP), `(() => { const head = document.querySelector('main.board-frame[data-frame="ft"] > .board-head'); const v = parseFloat(head.style.getPropertyValue('--board-head-fill')) || 8.5
      const s = document.createElement('style'); s.textContent = 'main.board-frame[data-frame="ft"] > .board-head { --board-head-fill: ' + (v / 2) + 'em !important }'
      document.head.appendChild(s); addEventListener('resize', () => s.remove(), { once: true }); return ${stopY} })()`)
    freshControl = dy != null && Math.abs(dy) > 1
    console.log(`CONTROL — FT ${lab(px(LAPTOP))} 100 % with the divider's value left stale: Stop TX ${dy} px from a fresh layout${freshControl ? ' (caught)' : ''}`)
  } finally {
    await p.close()
  }
}

// THE CONTROL: a box planted over FT's Stop TX must be caught.
let control = null
{
  const p = await openPage('operate', [900, 600], '100', 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await apply(p, PLAIN, 'operate')
    await p.evaluate(`(() => { const b = document.querySelector('.op-btn.stop'); const q = b.getBoundingClientRect(); const d = document.createElement('div')
      d.style.cssText = 'position:fixed;z-index:99999;background:#000;left:' + q.left + 'px;top:' + (q.top + q.height / 2) + 'px;width:' + q.width + 'px;height:' + q.height + 'px'
      document.body.appendChild(d); return 1 })()`)
    m = await settle(p)
    control = m ? !m.stops.some((s) => s.ok) : null
  } finally {
    await p.close()
  }
}

// THE TAB CONTROLS (FT at 1366×768 at the OS's 175 %, where its frame scrolls): the frame's scroll padding taken away must
// leave a Tab stop behind FT's parked line; a control planted in the frame below the window must be read as focused
// outside it; and a button whose reveal stops short (its scroll margin) must come out of the one-jump reveal not revealed.
let tabControl = null
let offControl = null
let revealControl = null
{
  const p = await openPage('operate', px(BELOW_FLOOR), '100', 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await apply(p, PLAIN, 'operate')
    await settle(p)
    await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.layout.single, .board-frame { scroll-padding-bottom: 0 !important }'; document.head.appendChild(s)
      const b = document.createElement('button'); b.setAttribute('aria-label', 'off-window plant'); b.style.cssText = 'position: fixed; left: 10px; top: calc(100vh + 200px)'
      document.querySelector('main.board-frame[data-frame="ft"]').appendChild(b); return 1 })()`)
    const { hidden, off } = await tabWalk(p)
    tabControl = hidden.length > 0
    offControl = off.some((n) => n.startsWith('off-window plant'))
    console.log(`CONTROL — FT ${lab(px(BELOW_FLOOR))} 100 % with the frame's scroll padding taken away: ${hidden.length} Tab stops behind the parked line${hidden.length ? ' (caught)' : ''}`)
    console.log(`CONTROL — FT ${lab(px(BELOW_FLOOR))} 100 % with a control planted below the window: ${offControl ? 'focused outside the window (caught)' : 'not read as outside the window'}`)
    // A reveal that stops short: a box in the flow before the dock, below the window at the top of the scroll, whose
    // button's negative scroll margin has every reveal stop 200 px before it, under the parked surfaces and the window's foot.
    await p.evaluate(`(() => { const m = document.querySelector('main.board-frame[data-frame="ft"]'); const box = document.createElement('div'); box.className = 'reveal-plant'
      box.style.cssText = 'flex: 0 0 auto; margin-top: 600px'
      const b = document.createElement('button'); b.textContent = 'reveal plant'; b.style.scrollMarginBottom = '-200px'; box.appendChild(b); m.insertBefore(box, m.querySelector(':scope > .cockpit-txdock')); return 1 })()`)
    const r = await revealCheck(p, ':scope > .reveal-plant')
    revealControl = r.scrolls && r.bad.length > 0
    console.log(`CONTROL — FT ${lab(px(BELOW_FLOOR))} 100 % with a reveal that stops short of a button: ${r.bad.length} of ${r.n} reveals not on screen${revealControl ? ' (caught)' : ''}`)
  } finally {
    await p.close()
  }
}

// THE DOCK CONTROLS (CW at 1366×768, the floor, its dock whole): a button planted at the frame's foot under the dock (sticky
// at the bottom, below the dock's level), after a tall spacer that keeps its own place, and the dock's, far down the
// frame's scroll, so no reveal can bring it clear and the dock is parked wherever the walk scrolls, must be read as
// focused behind the dock and make the row red. Then a button drawn into the TX strip's own place (pulled up under it in
// the flow) moves with the strip's own place, so no scroll separates the two: it must make the row red, as an overlap.
let dockControl = null
let overlapControl = null
{
  const p = await openPage('cw', px(LAPTOP), '100', 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await apply(p, PLAIN, 'cw')
    await settle(p)
    await p.evaluate(`(() => { const sh = document.querySelector('main.board-frame[data-frame="cw"]'); const b = document.createElement('button'); b.setAttribute('aria-label', 'dock plant')
      b.style.cssText = 'position: sticky; bottom: 0; z-index: 1; flex: 0 0 auto; align-self: flex-start'
      const gap = document.createElement('div'); gap.className = 'dock-plant-gap'; gap.style.cssText = 'flex: 0 0 2000px'
      const dock = sh.querySelector(':scope > .cockpit-txdock'); sh.insertBefore(gap, dock); sh.insertBefore(b, dock); return 1 })()`)
    const d = await tabWalk(p)
    dockControl = !d.folded && d.hidden.some((h) => h.startsWith('dock:dock plant'))
    console.log(`CONTROL — CW ${lab(px(LAPTOP))} 100 % with a button planted under the whole dock: ${dockControl ? 'read as behind the dock (caught)' : `not caught (folded ${d.folded}, hidden ${d.hidden.join(', ')})`}`)
    await p.evaluate(`(() => { document.querySelector('[aria-label="dock plant"]')?.remove(); document.querySelector('.dock-plant-gap')?.remove()
      const sh = document.querySelector('main.board-frame[data-frame="cw"]'); const strip = sh.querySelector(':scope > .cockpit-txstrip'); const box = document.createElement('div')
      box.style.cssText = 'flex: 0 0 auto; position: relative; z-index: 1; margin-top: -' + strip.offsetHeight + 'px; padding-left: 40px'
      const b = document.createElement('button'); b.setAttribute('aria-label', 'overlap plant'); b.textContent = '•'; box.appendChild(b); strip.after(box); return 1 })()`)
    const o = await tabWalk(p)
    overlapControl = [...o.hidden, ...o.overlap].some((h) => h.includes(':overlap plant@'))
    console.log(`CONTROL — CW ${lab(px(LAPTOP))} 100 % with a button drawn into the TX strip's own place: ${overlapControl ? 'read as under it (caught)' : `not caught (hidden ${o.hidden.join(', ')}; overlap ${o.overlap.join(', ')})`}`)
  } finally {
    await p.close()
  }
}

// THE SCROLL CONTROLS (CW at 1366×768 at the OS's 175 %, where Tab scrolls the frame a long way): a box drawn over Stop TX
// the moment the frame has scrolled must be caught by the walk's Stop TX reading; and with a box round the frame made the
// scroller in its place (the frame unbounded, its parent scrolling), the reveal moves that box, which must be caught.
let stopControl = null
let outerControl = null
{
  const p = await openPage('cw', px(BELOW_FLOOR), '100', 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await apply(p, PLAIN, 'cw')
    await settle(p)
    await p.evaluate(`(() => { const sh = document.querySelector('main.board-frame[data-frame="cw"]'), b = sh.querySelector('.op-btn.stop')
      sh.addEventListener('scroll', () => { if (window.__stopPlantOff || document.querySelector('.stop-plant') || sh.scrollTop < 1) return; const q = b.getBoundingClientRect(); const d = document.createElement('div'); d.className = 'stop-plant'
        d.style.cssText = 'position:fixed;z-index:99999;background:#000;left:' + q.left + 'px;top:' + q.top + 'px;width:' + q.width + 'px;height:' + q.height + 'px'; document.body.appendChild(d) })
      return 1 })()`)
    const s = await tabWalk(p)
    stopControl = s.stopLost.length > 0
    console.log(`CONTROL — CW ${lab(px(BELOW_FLOOR))} 100 % with a box over Stop TX once the frame scrolls: ${stopControl ? `Stop TX lost at ${s.stopLost.length} Tab stops (caught)` : 'Stop TX never read as lost'}`)
    await p.evaluate(`(() => { window.__stopPlantOff = true; document.querySelector('.stop-plant')?.remove(); const sh = document.querySelector('main.board-frame[data-frame="cw"]'); sh.scrollTop = 0
      const s = document.createElement('style'); s.textContent = 'main.board-frame[data-frame="cw"] { overflow: visible !important; flex: 0 0 auto !important } .outer-plant { overflow-y: auto !important }'; document.head.appendChild(s)
      sh.parentElement.classList.add('outer-plant'); return 1 })()`)
    await settle(p)
    const o = await tabWalk(p)
    outerControl = o.outer.length > 0
    console.log(`CONTROL — CW ${lab(px(BELOW_FLOOR))} 100 % with a box round the frame scrolling in its place: ${outerControl ? `moved at ${o.outer.length} Tab stops (caught: ${o.outer[0]})` : 'never read as moved'}`)
  } finally {
    await p.close()
  }
}

// NOTHING IS DRAWN THROUGH A MODAL (the operator's ruling). With a modal open over the whole window, a real click at
// Stop TX's own place on FT's parked line (1366×768 at the OS's 175 %) stops nothing: the modal takes it. With the modal
// gone, the same click stops exactly once.
// The control: the modal made to let the press through (so the click lands on Stop TX, as a show-through would): the
// click under it stops. (Lifting the button itself cannot: the parked strip is a stacking context of its own.)
const MODAL_SEL = 'main.board-frame[data-frame="ft"] .cockpit-qso .op-btn.stop'
async function modalCase(css = null) {
  const p = await openPage('operate', px(BELOW_FLOOR), '100', 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await settle(p, await apply(p, STATES.plain, 'operate'))
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    await p.evaluate(`(() => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.className = 'probe-modal'
      d.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,0.35)'; document.body.appendChild(d); return 1 })()`)
    await frames(p); await frames(p)
    const at = await p.evaluate(`(() => { const b = document.querySelector(${JSON.stringify(MODAL_SEL)}); if (!b) return null; const q = b.getBoundingClientRect()
      return { x: q.left + q.width / 2, y: q.top + q.height / 2, disabled: !!b.disabled } })()`)
    if (!at) return { error: 'no ' + MODAL_SEL }
    const click = async () => {
      const before = await p.evaluate('globalThis.__probeStops()')
      await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
      await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 })
      await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 })
      await sleep(300)
      return (await p.evaluate('globalThis.__probeStops()')).halts - before.halts
    }
    const under = await click()
    await p.evaluate("document.querySelector('.probe-modal')?.remove(); 1")
    await frames(p); await frames(p)
    return { under, after: await click(), disabled: at.disabled }
  } finally {
    await p.close()
  }
}
const modalReds = []
let modalControl = null
if (process.env.STOPVIS_MODAL !== '0' && wantViews.includes('FT')) {
  const r = await modalCase()
  console.log(`modal — FT parked line, Stop TX: ${JSON.stringify(r)}`)
  if (r.error || r.under !== 0 || r.after !== 1 || r.disabled) modalReds.push(`modal — FT parked line: ${r.error ?? (r.disabled ? 'Stop TX was disabled' : `a click at Stop TX under the modal stopped ${r.under} times (drawn through it), and with the modal gone ${r.after} times, not once`)}`)
  const c = await modalCase('.probe-modal { pointer-events: none !important }')
  modalControl = c.under === 1
  console.log(`CONTROL — FT parked line with the modal letting the press through: the click under it stopped ${c.under} times${modalControl ? ' (caught)' : ''}`)
  for (const r of modalReds) console.log('RED ' + r)
}

// SSTV'S OWN STOP IN ITS SQUEEZED BAR, CLICKED. While SSTV sends under an alarm the shell is at its shortest and the
// Send/Stop bar squeezes (`data-squeeze='on'`, its own scroll). Where it does, with nothing open, one real click at the TX
// strip's Stop TX stops once (halt_tx), and one real click at the bar's own Stop stops the picture once (sstv_stop): the
// matrix reads Stop TX only, and prints whether the bar's Stop is seen, so this is what holds that stop to working.
// The size is searched for, and the bar asserted squeezed, never assumed: the shell's room depends on the top bar and the
// header, which other changes move. The app's own 175 % no longer reaches a small window (the comfort-floor ceiling), so
// after the smallest real window the search tries the EFFECTIVE windows it once measured at the app's 100 %: 900×600,
// 800×520, 700×500 and 640×480 at 175 %.
// The control: a box planted over the bar's own Stop; the same click must stop nothing.
const SQUEEZE_AT = [[px(BELOW_FLOOR), 'ru'], [px(BELOW_FLOOR), 'ja'], [[514, 342], 'ru'], [[514, 342], 'ja'], [[457, 297], 'ru'], [[400, 285], 'ja'], [[365, 274], 'ru']]
const SQUEEZED_BAR = "main.board-frame[data-frame='sstv'] .sstv-tx-bar[data-squeeze='on']"
const SSTV_STOPS = [
  ['Stop TX', 'main.board-frame[data-frame="sstv"] .cockpit-txstrip .op-btn.stop', 'halts'],
  ['its own Stop', 'main.board-frame[data-frame="sstv"] .sstv-tx-bar .sstv-tx-stop', 'sstv'],
]
async function squeezedSstv() {
  for (const [size, loc] of SQUEEZE_AT) {
    const p = await openPage('sstv', size, '100', loc)
    try {
      let m = null
      for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
      await settle(p, await apply(p, STATES.keyedAlarm, 'sstv'))
      if (await p.evaluate(`!!document.querySelector(${JSON.stringify(SQUEEZED_BAR)})`)) return [size, loc]
    } finally {
      await p.close()
    }
  }
  return null
}
/** One real click at the centre of `sel` on SSTV, sending under an alarm, at `size` and `loc`: how many `kind` stops it made. */
async function squeezeCase(size, loc, sel, kind, plant = false) {
  const p = await openPage('sstv', size, '100', loc)
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await settle(p, await apply(p, STATES.keyedAlarm, 'sstv'))
    const at = await p.evaluate(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return null; const q = b.getBoundingClientRect()
      return { x: q.left + q.width / 2, y: q.top + q.height / 2, box: [q.left, q.top, q.width, q.height].map(Math.round), disabled: !!b.disabled } })()`)
    if (!at) return { error: 'no ' + sel }
    if (plant) await p.evaluate(`(() => { const d = document.createElement('div'); d.className = 'probe-plant'
      d.style.cssText = 'position:fixed;z-index:2147483600;left:${at.box[0]}px;top:${at.box[1]}px;width:${at.box[2]}px;height:${at.box[3]}px'; document.body.appendChild(d); return 1 })()`)
    const squeezed = await p.evaluate(`!!document.querySelector(${JSON.stringify(SQUEEZED_BAR)})`)
    const before = await p.evaluate('globalThis.__probeStops()')
    await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
    await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 })
    await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 })
    await sleep(300)
    const after = await p.evaluate('globalThis.__probeStops()')
    return { stops: after[kind] - before[kind], box: at.box, disabled: at.disabled, squeezed }
  } finally {
    await p.close()
  }
}
const squeezeReds = []
let squeezeControl = null
if (process.env.STOPVIS_SQUEEZE !== '0' && wantViews.includes('SSTV')) {
  const sqAt = await squeezedSstv()
  if (!sqAt) squeezeReds.push(`squeezed bar — SSTV: no size of ${SQUEEZE_AT.map(([s, l]) => `${lab(s)} ${l}`).join(', ')} at 100 % squeezes the bar while sending under an alarm: the case cannot run`)
  else {
    console.log(`squeezed bar — SSTV's bar squeezes at ${lab(sqAt[0])} 100 % ${sqAt[1]}`)
    for (const [what, sel, kind] of SSTV_STOPS) {
      const r = await squeezeCase(sqAt[0], sqAt[1], sel, kind)
      console.log(`squeezed bar — SSTV, ${what}, nothing open: ${JSON.stringify(r)}`)
      if (r.error || r.stops !== 1 || r.disabled || !r.squeezed) squeezeReds.push(`squeezed bar — SSTV, ${what}: ${r.error ?? (r.disabled ? 'it was disabled' : !r.squeezed ? 'the bar was not squeezed' : `one real click stopped ${r.stops} times, not once`)}`)
    }
    const c = await squeezeCase(sqAt[0], sqAt[1], SSTV_STOPS[1][1], 'sstv', true)
    squeezeControl = !c.error && c.stops === 0
    console.log(`CONTROL — SSTV's own Stop in its squeezed bar with a box planted over it: the click stopped ${c.stops ?? c.error} times${squeezeControl ? ' (caught)' : ''}`)
  }
  for (const r of squeezeReds) console.log('RED ' + r)
}

// THE PROMPT TO LOG BESIDE THE STOPS (2026-11-13). The prompt to log (LogConfirm) is a card over the whole window, capped
// to the window's height. At 1366×768 at 175 % (the floor, a 780×438 window) that card stood over every cockpit's stop
// controls, and while Stop TX was drawn through every overlay a click meant for the Comment box was a Stop TX.
// On every cockpit, at 1366×768 at the OS's 175 % (the app's fit and 100 %) and 1366×768, with a contact waiting to be
// logged: no stop control (`[data-stop-control]`, other than the card's own) may meet the card, the card is wholly inside the
// window, and Stop TX must be on screen (inside the window; the prompt's backdrop covers it until the prompt closes:
// nothing is drawn through it). Whether Log shows without a scroll is printed. THE CONTROL: the card centred over the whole window again must meet one.
const PENDING = { call: 'IA5X', grid: 'JN52', band: '20m', mode: 'FT8', rstSent: '-12', rstRcvd: '-09', comment: null, qsoDate: '2026-11-13', timeOn: '14:22:33' }
const LOGCARD = `(() => {
  const card = document.querySelector('.logconfirm'); if (!card) return null
  const c = card.getBoundingClientRect()
  const stops = [...document.querySelectorAll('[data-stop-control]')].filter((b) => !card.contains(b) && b.closest('[hidden]') == null && b.getBoundingClientRect().width > 0)
  const rows = stops.map((b) => { const q = b.getBoundingClientRect(); const x = q.left + q.width / 2, y = q.top + q.height / 2
    const meets = q.left < c.right - 0.5 && q.right > c.left + 0.5 && q.top < c.bottom - 0.5 && q.bottom > c.top + 0.5
    const inside = q.left >= -0.5 && q.top >= -0.5 && q.right <= innerWidth + 0.5 && q.bottom <= innerHeight + 0.5
    return { kind: b.getAttribute('data-stop-control'), box: [q.left, q.top, q.width, q.height].map(Math.round), meets, inside } })
  const lb = card.querySelector('.logconfirm-log'), log = lb?.getBoundingClientRect()
  // Log as the prompt opens, before any scroll: inside the card's visible box and the window, and topmost at its centre.
  const logSeen = !!log && log.top >= c.top - 0.5 && log.bottom <= c.bottom + 0.5 && log.bottom <= innerHeight + 0.5 && (() => {
    const t = document.elementFromPoint(log.left + log.width / 2, log.top + log.height / 2); return !!t && (t === lb || lb.contains(t)) })()
  const inWindow = c.left >= -0.5 && c.top >= -0.5 && c.right <= innerWidth + 0.5 && c.bottom <= innerHeight + 0.5
  return { card: [c.left, c.top, c.width, c.height].map(Math.round), rows, log: log ? [Math.round(log.top), Math.round(log.bottom)] : null, logSeen, inWindow }
})()`
async function logCard(route, size, scale, css = null) {
  const p = await openPage(route, size, scale, 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await settle(p, await apply(p, PLAIN, route))
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    await p.evaluate(`globalThis.__push(null, { pendingLog: ${JSON.stringify(PENDING)} })`)
    let r = null
    for (let i = 0; i < 40 && !r; i++) { await frames(p); r = await p.evaluate(LOGCARD).catch(() => null) }
    await settle(p)
    return r ? await p.evaluate(LOGCARD) : null
  } finally {
    await p.close()
  }
}
const logReds = []
let logControl = null
/** Whether a pop-out window can draw the prompt to log at all: read from its module's source, not assumed. */
const POPOUT_DRAWS_PROMPT = /\bLogConfirm\b/.test(await readFile(join(UI, 'src', 'DetachedPanel.tsx'), 'utf8'))
let popRows = 0
let popControl = null
/** A window with no prompt, a contact waiting: is a card drawn, is Stop TX on screen and topmost over its whole face,
 *  and does one real click on it stop exactly once. `css`: a plant, for the control. */
async function popWithoutPrompt(route, size, scale, css = null) {
  const p = await openPage(route, size, scale, 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    if (!m?.stops.length) return { error: 'no Stop TX ever drew' }
    await settle(p, await apply(p, PLAIN, route))
    await p.evaluate(`globalThis.__push(null, { pendingLog: ${JSON.stringify(PENDING)} })`)
    for (let i = 0; i < 12; i++) await frames(p)
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    m = await settle(p)
    const stop = (m?.stops ?? []).find((s) => s.ok)
    const at = await p.evaluate(`(() => { const b = [...document.querySelectorAll('.op-btn.stop')].find((x) => { const q = x.getBoundingClientRect(); return q.width > 0 && q.bottom > 0 && q.top < innerHeight }); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`)
    if (!at) return { error: 'no Stop TX on screen' }
    const before = await p.evaluate('globalThis.__probeStops()')
    await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
    await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 })
    await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 })
    await sleep(300)
    const after = await p.evaluate('globalThis.__probeStops()')
    return { card: await p.evaluate("!!document.querySelector('.logconfirm')"), onTop: !!stop, stops: after.halts - before.halts }
  } finally {
    await p.close()
  }
}
if (process.env.STOPVIS_LOG !== '0') {
  const LOG_AT = [['auto', px(BELOW_FLOOR)], ['100', px(BELOW_FLOOR)], ['100', px(LAPTOP)]]
  for (const [label, route] of VIEWS.filter(([l]) => wantViews.includes(l))) for (const [scale, size] of LOG_AT) {
    const at = `${label} ${lab(size)} ${scale}`
    // A WINDOW THAT CANNOT DRAW THE PROMPT HAS NO PROMPT ROW, AND IS HELD TO SOMETHING STRONGER INSTEAD. The prompt to log
    // is drawn by the main window alone (App mounts LogConfirm; the pop-out's module does not import it: read from the
    // source below, so the day a pop-out gains the prompt these rows run for it with no edit here). For such a window
    // the row is `popWithoutPrompt`: with the same contact waiting, NO card is drawn, and Stop TX is on screen, the
    // topmost thing over its whole face, and one real click on it stops exactly once. Every other view's rows are as
    // they were.
    if (route.startsWith('pop:') && !POPOUT_DRAWS_PROMPT) {
      const r = await popWithoutPrompt(route, size, scale)
      console.log(`no prompt in its own window — ${at}: ${JSON.stringify(r)}`)
      if (r.error || r.card || !r.onTop || r.stops !== 1) { logReds.push(`no prompt in its own window — ${at}: ${r.error ?? (r.card ? 'a prompt card drew (its rows must run: POPOUT_DRAWS_PROMPT is wrong)' : !r.onTop ? 'Stop TX is not on screen and topmost with a contact waiting' : `one real click on Stop TX stopped ${r.stops} times`)}`); console.log('RED ' + logReds.at(-1)) }
      popRows++
      continue
    }
    const r = await logCard(route, size, scale)
    if (!r) { logReds.push(`prompt to log — ${at}: the prompt never drew`); console.log('RED ' + logReds.at(-1)); continue }
    const meets = r.rows.filter((x) => x.meets), tx = r.rows.filter((x) => x.kind === 'stop-tx')
    console.log(`prompt to log — ${at}: card ${r.card.join(',')}${r.inWindow ? '' : ' (NOT inside the window)'}, Log ${r.log?.join('–')}${r.logSeen ? ' seen' : ' NOT seen without a scroll'}; stops ${r.rows.map((x) => `${x.kind}@${x.box.join(',')}${x.meets ? ' MEETS' : ''}${x.inside ? '' : ' off the window'}`).join(' ')}`)
    if (meets.length) logReds.push(`prompt to log — ${at}: the card ${r.card.join(',')} meets ${meets.map((x) => `${x.kind} at ${x.box.join(',')}`).join(', ')}`)
    if (!tx.some((x) => x.inside)) logReds.push(`prompt to log — ${at}: no Stop TX on screen with the prompt open`)
    if (!r.inWindow) logReds.push(`prompt to log — ${at}: the card ${r.card.join(',')} is not wholly inside the window`)
    if (meets.length || !tx.some((x) => x.inside) || !r.inWindow) console.log('RED ' + logReds.at(-1))
  }
  // The control: the card's placement taken away, so it is centred over the whole window as before (base's layout).
  // The room is the backdrop's padding and the card's own width and height (LogConfirm), so all three are put back.
  const c = await logCard('operate', px(BELOW_FLOOR), '100', '.logconfirm-backdrop { padding: 0 !important } .logconfirm { width: min(420px, calc(0.92 * var(--vw-eff))) !important; max-height: calc(0.9 * var(--vh-eff)) !important }')
  // THE CONTROL for the window with no prompt: a box planted over its Stop TX must be caught (not on top, and the click
  // stops nothing). If it is not, that row cannot fail and the probe says so.
  if (popRows > 0) {
    const [, popRoute] = VIEWS.find(([, r]) => r.startsWith('pop:'))
    const c = await popWithoutPrompt(popRoute, px(LAPTOP), '100', 'body::after { content: ""; position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,0.2) }')
    popControl = !c.error && !c.onTop && c.stops === 0
    console.log(`CONTROL — FT in its own window, a box planted over the whole window: ${JSON.stringify(c)}${popControl ? ' (caught)' : ''}`)
  }
  logControl = !!c && c.rows.some((x) => x.meets)
  console.log(`CONTROL — FT at the floor (100 %), the prompt centred over the whole window: ${c ? (logControl ? 'it meets a stop (caught)' : 'it meets none') : 'never drew'}`)
}

// THE PROMPT TO LOG WHEN A STOP MOVES WHILE IT IS OPEN (2026-11-13). The prompt measured its room only as it opened, so a
// cockpit that went on the air or under an alarm with the prompt open moved its stops and the card stayed where it was.
// Each case: the prompt opened with the cockpit plain, the Comment box focused and the card scrolled; then the cockpit
// is put in the state. Asserted: the card meets no stop control, it is inside the window, the Comment box still has the
// focus, and the card's scroll is where it was (or at its end, if the card got shorter). THE CONTROL, on the cases in
// order until one is caught: the card held where it opened (its room pinned) must meet a stop after the same change.
const LOG_MOVES = [
  // [view, route, scale, size, state] — where that change moved a stop into the room the card opened in (measured on
  // the tree before the fix: Stop TX on the strip, and SSTV's own Stop as it starts to send). Measured with the app's own
  // 175 % on 900×600 and 700×800; that scale now stops at the comfort-floor ceiling, so the same EFFECTIVE windows are
  // drawn at the app's 100 % (514×342 and 400×457), where the change still moves a stop into the card's room.
  ['Phone', 'phone', '100', [514, 342], 'keyed'],
  ['CW', 'cw', '100', [514, 342], 'keyedAlarm'],
  ['JS8', 'js8', '100', [514, 342], 'keyed'],
  ['SSTV', 'sstv', '100', px(FLOOR_150), 'keyed'],
  ['SSTV', 'sstv', '100', [400, 457], 'worst'],
]
async function logMove(route, scale, size, state, pin) {
  const p = await openPage(route, size, scale, 'en')
  try {
    let m = null
    for (let i = 0; i < 160 && !m?.stops.length; i++) { await sleep(250); m = await p.evaluate(MEASURE).catch(() => null) }
    await settle(p, await apply(p, PLAIN, route))
    await p.evaluate(`globalThis.__push(null, { pendingLog: ${JSON.stringify(PENDING)} })`)
    let r = null
    for (let i = 0; i < 40 && !r; i++) { await frames(p); r = await p.evaluate(LOGCARD).catch(() => null) }
    await settle(p)
    const before = await p.evaluate(`(() => {
      const b = document.querySelector('.logconfirm-backdrop'), card = b.querySelector('.logconfirm')
      const box = [...card.querySelectorAll('.logconfirm-comment input')][0]
      box.focus({ preventScroll: true })
      card.scrollTop = Math.min(40, card.scrollHeight - card.clientHeight)
      if (${pin}) { const s = document.createElement('style'); s.textContent = '.logconfirm-backdrop { padding: ' + getComputedStyle(b).padding + ' !important } .logconfirm { width: ' + getComputedStyle(card).width + ' !important; max-height: ' + getComputedStyle(card).maxHeight + ' !important }'; document.head.appendChild(s) }
      return { scroll: card.scrollTop }
    })()`)
    const meetsAtOpen = (await p.evaluate(LOGCARD)).rows.filter((x) => x.meets).length
    await settle(p, await apply(p, STATES[state], route))
    await settle(p, 300)
    const after = await p.evaluate(LOGCARD)
    const kept = await p.evaluate(`(() => {
      const card = document.querySelector('.logconfirm'), e = document.activeElement
      return { focus: !!e && e.matches('.logconfirm-comment input'), scroll: card.scrollTop, end: card.scrollHeight - card.clientHeight }
    })()`)
    return { meetsAtOpen, after, before, kept }
  } finally {
    await p.close()
  }
}
const moveReds = []
let moveControl = null
if (process.env.STOPVIS_LOG !== '0') {
  for (const [label, route, scale, size, state] of LOG_MOVES.filter(([l]) => wantViews.includes(l))) {
    const at = `${label} ${lab(size)} ${scale} plain→${state}`
    const r = await logMove(route, scale, size, state, false)
    const meets = r.after?.rows.filter((x) => x.meets) ?? []
    const scrollOk = Math.abs(r.kept.scroll - Math.min(r.before.scroll, r.kept.end)) <= 1
    console.log(`prompt to log, a stop moves — ${at}: met ${r.meetsAtOpen} at open; card ${r.after?.card.join(',')} meets ${meets.map((x) => `${x.kind}@${x.box.join(',')}`).join(' ') || 'none'}; focus ${r.kept.focus ? 'kept' : 'LOST'}; scroll ${r.before.scroll}→${r.kept.scroll}`)
    const why = [r.meetsAtOpen ? `the card met a stop already at open` : null,
      meets.length ? `the card ${r.after.card.join(',')} meets ${meets.map((x) => `${x.kind} at ${x.box.join(',')}`).join(', ')}` : null,
      r.after?.inWindow ? null : 'the card is not wholly inside the window', r.kept.focus ? null : 'the Comment box lost the focus',
      scrollOk ? null : `the card's scroll went ${r.before.scroll}→${r.kept.scroll}`].filter(Boolean)
    if (why.length) { moveReds.push(`prompt to log, a stop moves — ${at}: ${why.join('; ')}`); console.log('RED ' + moveReds.at(-1)) }
  }
  // The cases in order until one moves a stop into the pinned card's room: Phone and CW stand in their board frames, where
  // a key-down no longer moves Stop TX at all, so the first case alone can no longer prove the check can fail.
  moveControl = false
  for (const [label, route, scale, size, state] of LOG_MOVES) {
    const c = await logMove(route, scale, size, state, true)
    moveControl = !!c.after?.rows.some((x) => x.meets)
    console.log(`CONTROL — ${label} ${lab(size)} ${scale} plain→${state}, the card held where it opened: ${moveControl ? 'it meets a stop (caught)' : 'it meets none'}`)
    if (moveControl) break
  }
}

await browser.stop?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true })

if (nudgeRows.length) console.log(`note: the first-run nudge is drawn in ${nudgeRows.filter((r) => r.nudge).length} of ${nudgeRows.length} first-run rows` +
  ` (drawn on: ${[...new Set(nudgeRows.filter((r) => r.nudge).map((r) => r.view))].join(', ') || 'none'})`)
console.log(`Tab walk and one-jump reveal: ${tabRows.length} rows on ${new Set(tabRows.map((r) => r.split(' ')[0])).size} frames`)
console.log(`\n${rows.length} rows (${VIEWS.filter(([l]) => wantViews.includes(l)).length} screens × ${Object.keys(STATES).length} states), ${Math.round((Date.now() - t0) / 1000)} s`)
{
  const withCell = rows.filter((r) => r.alarmSeen !== null)
  if (withCell.length) {
    const hidden = withCell.filter((r) => !r.alarmSeen)
    console.log(`note: the strip's alarm cell is on screen in ${withCell.length - hidden.length} of ${withCell.length} rows that show one` +
      (hidden.length ? `; not on screen: ${[...new Set(hidden.map((r) => `${r.view} ${r.W}×${r.H} ${r.scale} ${r.loc}`))].slice(0, 12).join(', ')}` : ''))
  }
}
if (control !== true) console.log(`CONTROL FAILED: a box planted over FT's Stop TX at 900×600 / 100 % was ${control === null ? 'never measured' : 'not caught'}`)
if (errors) { console.log(`stopvisible: ${errors} screens never drew`); process.exit(2) }
{
  const all = rows.filter((r) => r.squeezed)
  if (all.length) {
    const sliver = all.filter((r) => !r.squeezed.ctlWhole)
    console.log(`note: a squeezed bottom surface shows at least one whole control in ${all.length - sliver.length} of ${all.length} rows` +
      (sliver.length ? `; a sliver only: ${sliver.slice(0, 12).map((r) => `${r.view} ${r.W}×${r.H} ${r.scale} ${r.loc} ${r.state} (cap ${r.squeezed.cap} px)`).join('; ')}` : ''))
  }
  // The one-control cap (CockpitTxStrip capFor): the surface stands over the strip's lower part. Stop TX in those rows is
  // held by the matrix's own check; they are named here so a size that starts to use it is seen.
  const over = all.filter((r) => r.squeezed.overStrip)
  console.log(`note: the one-control cap (a squeezed surface standing over the strip below Stop TX's line) in ${over.length} rows` +
    (over.length ? `: ${over.slice(0, 12).map((r) => `${r.view} ${r.W}×${r.H} ${r.scale} ${r.loc} ${r.state}`).join('; ')}` : ''))
  const sq = rows.filter((r) => r.squeezed?.stop)
  if (sq.length) {
    const hidden = sq.filter((r) => !r.squeezed.stop.seen)
    console.log(`note: a squeezed bottom surface shows its own stop in ${sq.length - hidden.length} of ${sq.length} rows (live: ${sq.filter((r) => r.squeezed.stop.live && r.squeezed.stop.seen).length} of ${sq.filter((r) => r.squeezed.stop.live).length})` +
      (hidden.length ? `; in its scroll: ${hidden.slice(0, 16).map((r) => `${r.view} ${r.W}×${r.H} ${r.scale} ${r.loc} ${r.state} (cap ${r.squeezed.cap} px, stop ${r.squeezed.stop.h} px${r.squeezed.stop.live ? ', live' : ''})`).join('; ')}` : ''))
  }
}
if (tabControl !== true) console.log('CONTROL FAILED: with the scroll padding taken away, no Tab stop landed behind FT’s parked line: the Tab check cannot fail')
if (offControl !== true) console.log('CONTROL FAILED: a control planted below the window was not read as focused outside it: the off-window Tab check cannot fail')
if (revealControl !== true) console.log('CONTROL FAILED: a button whose reveal stops short came out revealed: the one-jump reveal check cannot fail')
if (dockControl !== true) console.log('CONTROL FAILED: a button planted under the whole dock was not read as behind it: the dock Tab check cannot fail')
if (overlapControl !== true) console.log('CONTROL FAILED: a button drawn into the TX strip’s own place was not read as under it: the overlap Tab check cannot fail')
if (stopControl !== true) console.log('CONTROL FAILED: a box over Stop TX once the frame scrolled was not caught: the walk’s Stop TX check cannot fail')
if (outerControl !== true) console.log('CONTROL FAILED: a box round the frame scrolling in its place was not caught: the one-scroller check cannot fail')
if (modalControl === false) console.log('CONTROL FAILED: a modal letting the press through did not let the click stop: the modal check cannot fail')
if (squeezeControl === false) console.log('CONTROL FAILED: a box planted over SSTV’s own Stop in its squeezed bar did not stop the click: the squeezed-bar check cannot fail')
if (squeezeReds.length) console.log(`stopvisible: RED — ${squeezeReds.length} squeezed-bar rows:\n  ${squeezeReds.join('\n  ')}`)
if (freshControl === false) console.log('CONTROL FAILED: a stale divider value was not caught: the fresh-layout guard cannot fail')
if (freshReds.length) console.log(`stopvisible: RED — ${freshReds.length} rows where Stop TX stood off a fresh layout`)
if (logControl === false) console.log('CONTROL FAILED: the prompt to log over the whole window met no stop: the prompt check cannot fail')
if (popControl === false) console.log('CONTROL FAILED: a box planted over FT’s own window was not caught: its no-prompt row cannot fail')
if (moveControl === false) console.log('CONTROL FAILED: the prompt to log held where it opened met no stop after the change: the moving-stop check cannot fail')
if (moveReds.length) console.log(`stopvisible: RED — ${moveReds.length} rows where the prompt to log met a stop that moved while it was open:\n  ${moveReds.join('\n  ')}`)
if (logReds.length) console.log(`stopvisible: RED — ${logReds.length} rows where the prompt to log met a stop control or hid Stop TX:\n  ${logReds.join('\n  ')}`)
if (reds.length || freshReds.length || modalReds.length || squeezeReds.length || logReds.length || moveReds.length || logControl === false || popControl === false || moveControl === false || modalControl === false || squeezeControl === false || freshControl === false || control !== true || tabControl !== true || offControl !== true || revealControl !== true || dockControl !== true || overlapControl !== true || stopControl !== true || outerControl !== true) { console.log(`stopvisible: RED — ${reds.length} rows with no Stop TX on screen and topmost, or a Tab walk or reveal red`); process.exit(1) }
console.log(`stopvisible: PASS — a Stop TX fully on screen and topmost in every row, no Tab stop hidden behind what parks or outside the window on any operating frame, Stop TX whole and the frame the one scroller through every Tab stop and every reveal of what parks, ${wantViews.includes('FT') && process.env.STOPVIS_FRESH !== '0' ? 'FT’s Stop TX where a fresh layout puts it after a header change, ' : ''}${wantViews.includes('FT') && process.env.STOPVIS_MODAL !== '0' ? 'a modal over FT’s parked line takes the click at Stop TX and, gone, leaves it to stop once, ' : ''}${wantViews.includes('SSTV') && process.env.STOPVIS_SQUEEZE !== '0' ? 'with SSTV’s bar squeezed while sending, one real click on Stop TX and on the bar’s own Stop each stop once, ' : ''}the prompt to log meets no stop control and leaves Stop TX on screen, also after a stop moves while it is open; every control was caught`)
process.exit(0)
