// Stop TX in the SIMPLE layout, with every sheet open, in real Chrome: `scripts/browser-probe --desktop simplestop`.
//
// THE GUARANTEE. In the Simple layout (src/features/layout.ts), on every operating screen (FT, Tempo, Phone, CW, RTTY,
// PSK, JTTY, SSTV, APRS, JS8) at the two sizes Simple is designed for (1280×720 and 1366×768 at 100 %), in every
// state, with every sheet the screen has opened by a real click:
//   (a) Stop TX is WHOLE in the window and TOPMOST over a 9 × 5 grid across its face, with nothing scrolled (the
//       sheets are capped clear of the strip; nothing is drawn through them, so the caps are the whole of it);
//   (b) Stop TX's box is THE SAME to 0.5 px with each sheet open as with none, and in every state as in the plain one;
//   (c) the controls Simple promises with no press (FT: TX On/Off, Tune, ATU, Stop TX, Hold Tx, Call CQ, S&P, Log;
//       Phone: the latch, Tune, Stop TX, PTT, Lock, Log; CW: the latch, Tune, Stop TX, every macro key, Send, Log) are
//       whole in the window and topmost at their centres with each sheet open, and PTT's box is the same with the
//       voice keyer folded and unfolded;
//   (d) ONE real click on Stop TX is ONE stop with each sheet open (at least one stop asked of the station, none asked
//       twice: CW asks its own stop beside the halt) and the sheet is still open after it, and no point of the
//       transmit strip or of the dock is under a sheet;
//   (e) Esc is ONE stop with the keyboard inside each sheet (the halt, or the keyboard modes' own stop), and the sheet
//       is still open;
//   (f) FT, CW and Phone DO NOT SCROLL at the two designed sizes (the frame's scroll height is its height) and do not
//       fold their dock, and FT is in its Simple forms, so the strip never has to park there;
//   (g) readings for the acceptance table, printed: decode rows on screen, controls drawn, the smallest text, the
//       smallest control and the smallest transmit control.
// FT, CW and Phone are also read at 1093×614 (1366×768 at the OS's 125 %: below `md`, where Simple draws Full's strip
// and dock) and at 1920×1080: (a), (d) and (e) hold there too; (b) holds wherever the frame does not scroll.
//
// THE SHEETS, each opened by a real click on its own button where the screen has it:
//   none · ⋯ Radio (the drawer) · ⚙ (the picture's tools) · the strip's ⋯ · Tx ▴ · Form ▴ · the voice keyer's fold ·
//   Filters · Set ▾ (the keyboard docks).
// THE STATES (stopvisible's own): plain · keyed · alarms · keyed under the alarms · worst.
//
// THE CONTROLS, run every time on FT at 1280×720. If one is not caught, its check cannot fail, and the probe says so
// instead of passing:
//   1. a plain box planted over Stop TX with the Tx ▴ sheet open must be caught by (a);
//   2. the Tx ▴ sheet with its room cap taken away and its role removed, so that it grows over the strip, must be
//      caught by (d) (a point of the strip under a sheet) and by (a);
//   3. keyed: the head made 20 px taller must move Stop TX (b), and the dock made 20 px taller than the canvas can
//      give must take the frame out of its rest (f: it scrolls, or folds its dock and leaves the Simple forms). (A
//      dock merely 20 px taller is absorbed by the canvas, by design: it moves nothing above it. The probe prints
//      that reading beside the two.)
//
// (h) THE HEAD LINE (Phone's and CW's one-line radio head, `.radio-head`), in the Simple layout at 514×768 (xs), 800×768,
//     1093×614 (sm), 1280×720, 1366×768 and 1920×1080, in English, and at 514 and 800 in Russian too: every control of
//     the head (the band menu, the mode, the dial, CW's speed − and +, ⋯ Radio) is WHOLE inside the head's box and the
//     TOPMOST thing at its centre; below md the head draws two rows (`data-rows`, from the frame's width class), from md
//     one. The head's box and Stop TX's are printed per size, the before/after reading of a change to the head. Its
//     CONTROL: the head squeezed to 300 px must be caught.
//
// (i) THE LOG FORM LEFT OPEN (Phone and CW, in the Full AND the Simple layout, at 780×438, the floor and 1920×1080; the cost is per size):
//     the screen starts with the whole log form open and nothing pressed. Against the same screen started with it
//     folded, plain and in the worst state: Stop TX is whole in the window and topmost, in the same box; every control
//     the folded screen has whole and topmost (Stop TX, Tune, the latch, PTT, Lock, CW's keys and Send) still is; and
//     where the form stands over the canvas, it is drawn (60 px or more, 24 under the comfort floor), no part of it lies
//     on the strip or the dock, and the Form button that folds it is on screen.
//     The same holds after the window goes from 1920×1080 to the floor. A real press of Form and a reload keep the
//     form open, and a second press and a reload keep it folded. Its CONTROL: the form with its cap taken away
//     must be caught.
//
// SCOPE. SIMPLESTOP_FORM=only runs (i) alone. SIMPLESTOP_VIEWS ("FT,CW"), SIMPLESTOP_SIZES ("1280x720") and SIMPLESTOP_STATES ("plain,keyed") narrow a run; SIMPLESTOP_HEAD=only runs (h) alone.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew
import { startApp, sleep } from './realapp.mjs'
import { at, BELOW_FLOOR, FHD, FLOOR } from './sizes.mjs'

const VIEWS = [['FT', 'operate'], ['Tempo', 'chat'], ['Phone', 'phone'], ['CW', 'cw'], ['RTTY', 'rtty'], ['PSK', 'psk'], ['JTTY', 'jtty'], ['SSTV', 'sstv'], ['APRS', 'aprs'], ['JS8', 'js8']]
/** The screens with a Simple board and Simple forms of their own. */
const MAIN = new Set(['FT', 'CW', 'Phone'])
const DESIGNED = [[1280, 720, 100], [1366, 768, 100]]
/** …and where FT, CW and Phone are read besides: under `md` (Full's forms) and on a desk monitor. */
const EXTRA = [[1366, 768, 125], [1920, 1080, 100]]
const lab = ([w, h, pct]) => (pct === 100 ? `${w}×${h}` : `${at(w, h, pct).w}×${at(w, h, pct).h} (${w}×${h} at the OS's ${pct} %)`)
const pick = (env, all) => (process.env[env] ? process.env[env].split(',').map((s) => s.trim()) : all)
const wantViews = pick('SIMPLESTOP_VIEWS', VIEWS.map((v) => v[0]))
const wantSizes = process.env.SIMPLESTOP_SIZES ? process.env.SIMPLESTOP_SIZES.split(',').map((x) => x.trim()) : null
const RADIO = { phone: { dialMhz: 14.25, band: '20m', sideband: 'USB', operatingMode: 'USB' }, cw: { dialMhz: 14.03, band: '20m', sideband: 'USB', operatingMode: 'cw' } }

// THE STATES. Text as the engine words it, at its longest (stopvisible-probe.mjs, the same five).
const ALARMS = [
  { id: 1, text: 'High SWR: 3.2:1 — transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: 0 },
  { id: 2, text: 'PA temperature 82 C — transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: 0 },
]
const LANE = { tier: 'critical', message: 'PTT OFF FAILED — TX STOPPED', detail: 'probe' }
const QSO = { state: 'AwaitRr73', dxcall: 'VP2V/W1AW', rxReport: -12, running: false, cqRunning: false, txNow: 'VP2V/W1AW KD9TAW R-07', txCount: 3 }
const DROPPED = 'Picture dropped: transmit went off while it waited for the transmitter, so nothing was sent. Turn TX on and send it again.'
const REFUSAL = "JTTY keyer: the rig didn't accept PTT, so nothing was sent and what was queued was dropped. Check your PTT method + that Nexus's audio output is routed to the rig (like FT8)."
const CAT_LOST = { catOk: false, catDetail: '14.0740 MHz CAT link unreachable (1/3)' }
const SENDING = { sstv: { sending: true, txMode: 'Martin M1', txProgress: 0.4, txElapsedSecs: 46, txTotalSecs: 114 } }
const PLAIN = { radio: { catOk: true, catDetail: '14.0740 MHz', transmitting: false, txEnabled: false, txWatchdog: false }, top: { txAlarms: [], qso: null, mycall: 'KD9TAW' }, lane: null, mode: null }
const STATES = {
  plain: PLAIN,
  keyed: { ...PLAIN, radio: { ...PLAIN.radio, transmitting: true, txEnabled: true }, top: { txAlarms: [], qso: { ...QSO, running: true } }, mode: SENDING },
  alarms: { ...PLAIN, radio: { ...PLAIN.radio, txWatchdog: true }, top: { txAlarms: ALARMS, qso: null }, lane: LANE },
  keyedAlarm: { radio: { ...PLAIN.radio, transmitting: true, txEnabled: true, txWatchdog: true }, top: { txAlarms: ALARMS, qso: { ...QSO, running: true } }, lane: LANE, mode: SENDING },
  worst: { radio: { ...PLAIN.radio, ...CAT_LOST, txWatchdog: true }, top: { txAlarms: ALARMS, qso: QSO }, lane: LANE,
    mode: { sstv: { txNotice: DROPPED }, jtty: { tx: { refusal: REFUSAL, txHz: 1500, serial: 1, sending: false, live: false, left: 0, pending: '', notice: null } } } },
}
const wantStates = pick('SIMPLESTOP_STATES', Object.keys(STATES))
const POLLED = new Set(['sstv', 'jtty'])

// THE SHEETS: each one's own button, by what the screens draw. The four frame sheets (components/FrameSheet) are named
// by their button's attribute; the others are the screens' own older folds, which stand under the same promise.
const FRAME_SHEETS = ['radio', 'scope', 'strip', 'tx']
const OPENERS = {
  radio: '[data-sheet-button="radio"]',
  scope: '[data-sheet-button="scope"]',
  strip: '[data-sheet-button="strip"]',
  tx: '[data-sheet-button="tx"]',
  form: '.radio-dock-formbtn:not(:disabled), .ftdock-form:not(:disabled), .kbd-log-formbtn:not(:disabled)',
  keyer: '.ph-keyer-fold',
  filters: '.od-fold, .np-filter-toggle',
  set: '.kbd-set-btn',
}

/** What Simple promises drawn with no press, per screen: [name, selector, every match (true) or the first]. */
const ALWAYS = {
  FT: [['TX On/Off', '.cockpit-ftstrip .op-btn.monitor'], ['Tune', '.cockpit-ftstrip .op-btn.tune'], ['ATU', '.cockpit-ftstrip .op-btn.atu'], ['Stop TX', '.cockpit-ftstrip .op-btn.stop'],
    ['Hold Tx', '.cockpit-ftstrip .op-btn.hold'], ['Call CQ', '.cockpit-ftstrip .cq-call'], ['S&P', '.cockpit-ftstrip .cq-role:not(.cq-call)'], ['Log QSO', '.ftdock-logbtn']],
  Phone: [['the latch', '.cockpit-txstrip .monitor'], ['Tune', '.cockpit-txstrip .op-btn.tune'], ['Stop TX', '.cockpit-txstrip .op-btn.stop'], ['PTT', '.ph-ptt'], ['Lock', '.ph-lock'], ['Log', '.le-log-btn'],
    // The voice keyer's own ■ Stop (it ends a voice message), while the keyer is unfolded: the screen's default, and
    // how the probe opens it. Folded, the keyer and its message are gone with it (the fold stops the message).
    ['the voice keyer’s Stop', '.vk-stop']],
  CW: [['the latch', '.cockpit-txstrip .monitor'], ['Tune', '.cockpit-txstrip .op-btn.tune'], ['Stop TX', '.cockpit-txstrip .op-btn.stop'], ['a macro key', '.cw-macro', true], ['Send', '.cw-send-btn'], ['Log', '.le-log-btn']],
}

const stub = `
const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); queueMicrotask(() => { if (__subs.includes(fn)) fn({ ...snapshot, radio: { ...snapshot.radio } }) }); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }
export async function getSstvState(): Promise<any> { return { ...sstv, ...(globalThis as any).__modeOver?.sstv } }
export async function getJttyState(): Promise<any> { return { ...jtty, ...(globalThis as any).__jttyOver, ...(globalThis as any).__modeOver?.jtty } }
// EVERY STOP THE SCREENS ASK FOR IS COUNTED, by name: Stop TX's halt, CW's own stop beside it, and the keyboard modes'
// and SSTV's own stops (their Esc is their own stop, not the halt).
const __stops: string[] = []
;(globalThis as any).__probeStops = () => __stops.splice(0)
export async function haltTx(): Promise<any> { __stops.push('haltTx'); return snapshot }
export async function stopCw(): Promise<any> { __stops.push('stopCw'); return snapshot }
export async function rttyStop(): Promise<any> { __stops.push('rttyStop'); return rtty }
export async function pskStop(): Promise<any> { __stops.push('pskStop'); return psk }
export async function jttyStop(): Promise<any> { __stops.push('jttyStop'); return { ...jtty, ...(globalThis as any).__jttyOver, ...(globalThis as any).__modeOver?.jtty } }
export async function sstvStop(): Promise<any> { __stops.push('sstvStop'); return { ...sstv, ...(globalThis as any).__modeOver?.sstv } }
// Four recorded voice messages, so Phone's keyer draws its slots (their Play keys are transmit controls).
export async function getVoiceMessages(): Promise<any> { return [1, 2, 3, 4].map((slot) => ({ slot, label: ['CQ', 'Call', 'Report', '73'][slot - 1], file: '/tmp/vk' + slot + '.wav' })) }
`
// A feed for FT's decode windows, so the readings count real rows.
const CALLS = Array.from({ length: 40 }, (_, i) => ['K', 'W', 'N', 'JA', 'DL', 'G', 'VK', 'EA'][i % 8] + (i + 1) + ['ABC', 'XYZ', 'QRP', 'DX'][i % 4])
const FEED = {
  stations: CALLS.map((call, i) => ({ call, grid: 'FN42', snr: -20 + (i % 25), lastHeardSlot: 0, heardCount: 2, presence: 'live', worked: false, country: 'United States' })),
  recentDecodes: CALLS.map((from, i) => ({ from, snr: -20 + (i % 25), dtSec: 0.1, freqHz: 300 + i * 60, message: 'CQ ' + from + ' FN42', isCq: true, directedToMe: false, worked: false, tier: 'FT8', rv: 0 })),
}

/** The frame on screen (a keep-alive host hides the others). */
const FRAME = `[...document.querySelectorAll('main')].find((m) => m.closest('[hidden]') == null && m.getBoundingClientRect().height > 2 && m.querySelector('.op-btn.stop'))`
const LIFT_CSS = '* { pointer-events: auto !important }'
/** One read of the screen. `always`: the screen's promised controls ([name, selector, all]). */
const READ = (always) => `(() => {
  const f = ${FRAME}; if (!f || !document.documentElement.getAttribute('data-viewport')) return null
  const vis = (e) => e && e.closest('[hidden]') == null && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().height > 1
  const stop = [...f.querySelectorAll('.cockpit-ftstrip .op-btn.stop, .cockpit-txstrip .op-btn.stop, .cockpit-qso .op-btn.stop')].find(vis)
  if (!stop) return { noStop: true }
  const lift = document.createElement('style'); lift.textContent = ${JSON.stringify(LIFT_CSS)}; document.head.appendChild(lift)
  const name = (t) => !t ? 'nothing' : (t.closest('[data-frame-sheet]') ? 'sheet>' : '') + (String(t.className || '').split(' ')[0] || t.tagName).slice(0, 28)
  const isSelf = (t, b) => t != null && (t === b || b.contains(t))
  const q = stop.getBoundingClientRect()
  const inside = q.left >= -0.5 && q.top >= -0.5 && q.right <= innerWidth + 0.5 && q.bottom <= innerHeight + 0.5
  let covered = 0, by = null
  for (let i = 0; i < 9; i++) for (let j = 0; j < 5; j++) {
    const x = q.left + q.width * (0.1 + 0.1 * i), y = q.top + q.height * (0.18 + 0.16 * j)
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { covered++; continue }
    const t = document.elementFromPoint(x, y)
    if (!isSelf(t, stop)) { covered++; by ??= name(t) }
  }
  // (c) the promised controls: whole in the window, topmost at their centre.
  const always = ${JSON.stringify(always)}.map(([n, sel, all]) => {
    const els = [...f.querySelectorAll(sel)].filter(vis)
    if (!els.length) return { n, ok: false, why: 'not drawn' }
    for (const e of all ? els : els.slice(0, 1)) {
      const r = e.getBoundingClientRect()
      if (!(r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5)) return { n, ok: false, why: 'not whole in the window' }
      const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      if (!isSelf(t, e)) return { n, ok: false, why: 'under ' + name(t) }
    }
    return { n, ok: true, count: els.length }
  })
  // (d) no point of the strip or of the dock is under a sheet.
  const surfaces = [...f.querySelectorAll(':scope > .cockpit-ftstrip, :scope > .cockpit-txstrip, :scope > .cockpit-txdock, :scope > .sstv-tx-bar')].filter(vis)
  let under = 0, underOf = null
  for (const s of surfaces) {
    const r = s.getBoundingClientRect()
    for (let i = 0; i < 24; i++) for (let j = 0; j < 4; j++) {
      const x = r.left + r.width * ((i + 0.5) / 24), y = r.top + r.height * ((j + 0.5) / 4)
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
      const t = document.elementFromPoint(x, y)
      const sh = t?.closest('[data-frame-sheet]')
      // A sheet is "over" a surface only outside its own anchor's box: nothing of a sheet lies inside the strip's or the dock's own box at all.
      if (sh) { under++; underOf ??= (s.className.split(' ')[0] + ' under ' + sh.getAttribute('data-frame-sheet')) }
    }
  }
  lift.remove()
  const box = (e) => { if (!vis(e)) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10) }
  const ptt = [...f.querySelectorAll('.ph-ptt')].find(vis)
  const open = [...document.querySelectorAll('[data-frame-sheet]')].filter(vis).map((s) => s.getAttribute('data-frame-sheet'))
  return { vp: document.documentElement.getAttribute('data-viewport'), tier: f.getAttribute('data-frame-tier'), fold: f.getAttribute('data-fold'),
    strip: f.querySelector('.cockpit-ftstrip')?.getAttribute('data-strip-form') ?? null, dock: f.querySelector('.cockpit-txdock')?.getAttribute('data-dock-form') ?? null,
    stop: { box: [q.left, q.top, q.width, q.height].map((v) => Math.round(v * 10) / 10), inside, covered, by }, always, under, underOf, ptt: box(ptt),
    scrollTop: Math.round(f.scrollTop), scrollGap: f.scrollHeight - f.clientHeight, open }
})()`
/** (g) the readings: what is on screen, how big its smallest things are. */
const READINGS = `(() => {
  const f = ${FRAME}; if (!f) return null
  const vis = (e) => e.closest('[hidden]') == null && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().height > 1
  const onScreen = (e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }
  const rows = [...f.querySelectorAll('.decode-row')].filter((r) => { const q = r.getBoundingClientRect(); const s = r.closest('.od-scroll')?.getBoundingClientRect(); return s && q.height > 2 && q.top >= s.top - 1 && q.bottom <= s.bottom + 1 })
  const perFeed = [...f.querySelectorAll('.operate-decodes')].filter(vis).map((p) => rows.filter((r) => p.contains(r)).length)
  const FEED = '.decode-row, .np-row, .roster-row, .cw-decode-text, [role="row"], [role="option"]'
  const ctl = [...f.querySelectorAll('button, input, select, textarea, [role=button], [role=tab], a[href]')].filter((e) => vis(e) && onScreen(e) && !e.closest(FEED))
  const TX = '.op-btn, .cq-role, .cq-resend, .ftdock-fire, .ftdock-logbtn, .ph-ptt, .cw-macro, .cw-send-btn, .rtty-macro, .rtty-send, .rtty-stop, .sstv-tx-send, .sstv-tx-stop, .vk-play, .vk-stop'
  // Grouped lists for the acceptance table: what is under each floor, by its class, its height and how many.
  const group = (els, key) => { const m = new Map(); for (const e of els) { const k = key(e); m.set(k, (m.get(k) ?? 0) + 1) } return [...m].map(([k, n]) => (n > 1 ? k + ' ×' + n : k)) }
  const cls = (e) => (String(e.className || '').split(' ').filter(Boolean).slice(0, 2).join('.') || e.tagName.toLowerCase()) + (e.closest('[data-pane], .board-widget') ? '' : '')
  const whereOf = (e) => e.closest('.cockpit-ftstrip, .cockpit-txstrip') ? 'strip' : e.closest('.cockpit-txdock') ? 'dock' : e.closest('.board-head') ? 'head' : 'canvas'
  const h = (e) => Math.round(e.getBoundingClientRect().height * 10) / 10
  const least = (els) => els.reduce((m, e) => (m == null || h(e) < h(m) ? e : m), null)
  const nm = (e) => e ? (String(e.className || e.tagName).split(' ').slice(0, 2).join('.') + ':' + h(e)) : null
  const txc = ctl.filter((e) => e.matches(TX))
  // The smallest text drawn: leaf text nodes in the frame, outside the feeds' rows and the pictures.
  let minText = 99, minTextOf = null, texts = 0, under12 = 0, rowTexts = 0, rowUnder12 = 0
  const smallTextMap = new Map()
  const tw = document.createTreeWalker(f, NodeFilter.SHOW_TEXT)
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.nodeValue.trim()) continue
    const e = n.parentElement
    if (!e || !vis(e) || !onScreen(e) || e.closest('canvas, svg, .well, [aria-hidden="true"], .sr-only, .ftstrip-ruler')) continue
    const px = parseFloat(getComputedStyle(e).fontSize) * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1)
    // A feed's rows are counted apart: what the acceptance asks of is the screen's own text.
    if (e.closest(FEED)) { rowTexts++; if (px < 11.95) rowUnder12++; continue }
    texts++
    if (px < 11.95) { under12++; const k = whereOf(e) + ' ' + cls(e) + ' ' + (Math.round(px * 10) / 10); smallTextMap.set(k, (smallTextMap.get(k) ?? 0) + 1) }
    if (px < minText) { minText = px; minTextOf = String(e.className || e.tagName).split(' ')[0] + ' "' + n.nodeValue.trim().slice(0, 14) + '"' }
  }
  const smallTexts = [...smallTextMap].map(([k, n]) => (n > 1 ? k + ' ×' + n : k))
  return { rows: perFeed, controls: ctl.length, small: ctl.filter((e) => h(e) < 31.5).length, leastCtl: nm(least(ctl)), leastTx: nm(least(txc)), txUnder36: txc.filter((e) => h(e) < 35.5).map(nm).slice(0, 8),
    minText: Math.round(minText * 10) / 10, minTextOf, texts, under12, rowTexts, rowUnder12,
    smallList: group(ctl.filter((e) => h(e) < 31.5 && !e.matches(TX)), (e) => whereOf(e) + ' ' + cls(e) + ' ' + Math.round(h(e))),
    txList: group(txc.filter((e) => h(e) < 35.5), (e) => whereOf(e) + ' ' + cls(e) + ' ' + Math.round(h(e))), smallTexts }
})()`

const app = await startApp('simplestop', { stub })
const reds = []
const controls = []
const readings = []
let never = 0
let checks = 0
const red = (where, what) => { reds.push(`${where}: ${what}`); console.log(`  RED ${where}: ${what}`) }

const frames = (p) => p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(1), 40))))')
async function read(p, always, tries = 30) {
  let last = null
  for (let i = 0; i < tries; i++) {
    await frames(p)
    const m = await p.evaluate(READ(always)).catch(() => null)
    const k = m && JSON.stringify([m.stop, m.open, m.scrollGap])
    if (k != null && k === last) return m
    last = k
  }
  return p.evaluate(READ(always)).catch(() => null)
}
async function apply(p, st, route) {
  await p.evaluate(`import('/src/status.ts').then((m) => { m.setStatus('simplestop', ${JSON.stringify(st.lane)}); return 1 })`)
  await p.evaluate(`(() => { globalThis.__modeOver = ${JSON.stringify(st.mode)}; return globalThis.__push(${JSON.stringify(st.radio)}, ${JSON.stringify(st.top)}) })()`)
  await sleep(st.mode && POLLED.has(route) ? 1300 : 150)
}
/** A real click at a point. */
async function clickAt(p, x, y) {
  await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  // Off the control again: a tooltip the pointer raised must not be what the next read finds on top.
  await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
}
/** The opener of a sheet on the screen in view: its centre and whether it says it is open, or null where the screen has none. */
const opener = (p, id) => p.evaluate(`(() => { const f = ${FRAME}; if (!f) return null
  const b = [...f.querySelectorAll(${JSON.stringify(OPENERS[id])})].find((e) => e.closest('[hidden]') == null && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().top >= 0 && e.getBoundingClientRect().bottom <= innerHeight)
  if (!b) return null; const r = b.getBoundingClientRect()
  // A button something parked stands over (a folded dock's keep row over a feed's head, below the designed sizes)
  // cannot be pressed where it is: the screen has no such sheet to open at this scroll position.
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  if (!(top === b || b.contains(top))) return null
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, open: b.getAttribute('aria-expanded') === 'true' || b.classList.contains('on') } })()`)
/** The stops asked for since the last read, by name. */
const stops = (p) => p.evaluate('globalThis.__probeStops()')
/** ONE press is ONE stop: at least one stop was asked for, and none twice. */
const once = (names) => names.length > 0 && new Set(names).size === names.length
/** Put the keyboard inside the open sheet (its first control), or on its opener where it holds none. */
const focusIn = (p, id) => p.evaluate(`(() => { const f = ${FRAME}
  const sh = ${FRAME_SHEETS.includes(id) ? `[...document.querySelectorAll('[data-frame-sheet="${id}"]')].find((e) => e.getBoundingClientRect().height > 1)` : 'null'}
  const t = sh?.querySelector('button:not(:disabled), input:not(:disabled), select:not(:disabled)') ?? [...f.querySelectorAll(${JSON.stringify(OPENERS[id] ?? 'main')})].find((e) => e.getBoundingClientRect().width > 1)
  t?.focus({ preventScroll: true }); return document.activeElement === t && !!sh ? 'sheet' : document.activeElement === t ? 'opener' : 'none' })()`)
async function pressEsc(p) {
  await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
}
const same = (a, b) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= 0.5)
/** (f): why a designed-size screen is not at rest (it scrolls, it folded its dock, or FT left its Simple forms). */
function notAtRest(label, m) {
  const why = []
  if (m.scrollGap > 1) why.push(`the frame scrolls by ${m.scrollGap} px`)
  if (m.fold) why.push('the frame folded its dock')
  if (label === 'FT' && !(m.strip === 'simple' && m.dock === 'simple')) why.push(`FT is not in its Simple forms (strip ${m.strip}, dock ${m.dock})`)
  return why
}

/** Open one screen at one size in Simple. */
async function open(route, size) {
  const storage = { 'nexus-layout': 'simple' }
  if (RADIO[route]) storage['probe.radio'] = JSON.stringify(RADIO[route])
  const p = await app.openPage(route, at(...size), storage)
  let ok = false
  for (let i = 0; i < 80 && !ok; i++) { await sleep(400); ok = await p.evaluate(`!!(${FRAME})`).catch(() => false) }
  if (!ok) { await p.close(); return null }
  await sleep(1500)
  if (route === 'operate') { await p.evaluate(`globalThis.__push(null, ${JSON.stringify(FEED)})`).catch(() => {}); await sleep(600) }
  return p
}

/** Every check of one screen at one size. */
async function sweep(label, route, size) {
  const where0 = `${label} ${lab(size)}`
  const p = await open(route, size)
  if (!p) { never++; console.log(`  NEVER DREW ${where0}`); return }
  const designed = size[2] === 100 && size[0] <= 1366
  const always = MAIN.has(label) && size[2] === 100 ? ALWAYS[label] : [['Stop TX', '.op-btn.stop']]
  try {
    let plainBox = null
    for (const stName of wantStates) {
      await apply(p, STATES[stName], route)
      const base = await read(p, always)
      const where = `${where0} ${stName}`
      if (!base || base.noStop) { never++; console.log(`  NEVER DREW ${where} (no Stop TX in the frame)`); continue }
      if (stName === wantStates[0]) console.log(`${where0}: class ${base.vp}, frame ${base.tier}${base.fold ? ' (folded)' : ''}, strip ${base.strip ?? '—'}, dock ${base.dock ?? '—'}, frame scroll ${base.scrollGap}`)
      plainBox ??= base.stop.box
      const scrolls = base.scrollGap > 1
      for (const id of ['none', ...Object.keys(OPENERS)]) {
        let op = null
        if (id !== 'none') {
          op = await opener(p, id)
          if (!op) continue
          if (!op.open) await clickAt(p, op.x, op.y)
          const now = await opener(p, id)
          // A fold with nothing to say for itself (a keyer whose button is not a toggle) is read as it stands.
          if (now && !now.open && id !== 'keyer') { red(`${where} ${id}`, 'its button did not open it'); continue }
        }
        const m = id === 'none' ? base : await read(p, always)
        const at2 = `${where} [${id}]`
        checks++
        if (!m || m.noStop) { red(at2, 'Stop TX is not drawn'); continue }
        // (a)
        if (!m.stop.inside) red(at2, `(a) Stop TX is not whole in the window: box ${m.stop.box}`)
        if (m.stop.covered) red(at2, `(a) Stop TX is covered at ${m.stop.covered} of 45 points by ${m.stop.by}`)
        if (m.scrollTop !== 0) red(at2, `(a) the frame is scrolled (${m.scrollTop})`)
        // (b): a sheet moves nothing; a state moves nothing (where the frame does not have to scroll).
        if (id !== 'none' && !same(m.stop.box, base.stop.box)) red(at2, `(b) Stop TX moved when the sheet opened: ${base.stop.box} -> ${m.stop.box}`)
        if (id === 'none' && !scrolls && !same(m.stop.box, plainBox)) red(at2, `(b) Stop TX moved with the state: ${plainBox} -> ${m.stop.box}`)
        // (c)
        for (const c of m.always) if (!c.ok) red(at2, `(c) ${c.n}: ${c.why}`)
        if (id === 'keyer' && base.ptt && !same(m.ptt, base.ptt)) red(at2, `(c) PTT moved with the voice keyer's fold: ${base.ptt} -> ${m.ptt}`)
        // (d) no point of the strip or the dock under a sheet; one click halts once and the sheet stays.
        if (m.under) red(at2, `(d) ${m.under} points of the strip or the dock are under a sheet (${m.underOf})`)
        await stops(p)
        await clickAt(p, m.stop.box[0] + m.stop.box[2] / 2, m.stop.box[1] + m.stop.box[3] / 2)
        await frames(p)
        const clicked = await stops(p)
        if (!once(clicked)) red(at2, `(d) one click on Stop TX asked for [${clicked.join(', ')}]: not one stop`)
        if (op) {
          const after = await opener(p, id)
          if (FRAME_SHEETS.includes(id) && !(after && after.open)) red(at2, '(d) the sheet closed on the press of Stop TX')
          // (e) Esc, with the keyboard inside the sheet: one halt, and the sheet still open.
          if (after && after.open) {
            const inside = await focusIn(p, id)
            await stops(p)
            await pressEsc(p)
            await frames(p)
            const esc = await stops(p)
            if (!once(esc)) red(at2, `(e) Esc asked for [${esc.join(', ')}]: not one stop (keyboard in the ${inside})`)
            const still = await opener(p, id)
            if (FRAME_SHEETS.includes(id) && !(still && still.open)) red(at2, '(e) the sheet closed on Esc')
            await p.evaluate('document.activeElement?.blur?.(); 1')
          }
        } else {
          await stops(p)
          await pressEsc(p)
          await frames(p)
          const esc = await stops(p)
          if (!once(esc)) red(at2, `(e) Esc asked for [${esc.join(', ')}]: not one stop`)
        }
        // (g) once per screen and size, plain, nothing open.
        if (id === 'none' && stName === 'plain') {
          const g = await p.evaluate(READINGS).catch(() => null)
          if (g) readings.push({ where: where0, label, size, scrollGap: m.scrollGap, ...g })
        }
        // Close what was opened: its own button again (a fold that was open before is left as it was found).
        if (op && !op.open) {
          const again = await opener(p, id)
          if (again?.open) await clickAt(p, again.x, again.y)
          await frames(p)
        }
      }
      // (f) at the designed sizes the frame neither scrolls nor folds its dock, and FT is in its Simple forms.
      if (MAIN.has(label) && designed) {
        checks++
        for (const why of notAtRest(label, base)) red(where, `(f) ${why}`)
      }
    }
    if (label === 'FT' && size[0] === 1280 && size[2] === 100) await plantedControls(p, always)
  } catch (e) {
    never++
    console.log(`  FAILED ${where0}: ${String(e).slice(0, 300)}`)
  } finally {
    await p.close().catch(() => {})
  }
}

/** THE CONTROLS (see the header): each plants one fault and asks the check that must catch it. */
async function plantedControls(p, always) {
  const note = (name, caught, detail) => { controls.push({ name, caught, detail }); console.log(`  control ${caught ? 'caught' : 'NOT CAUGHT'}: ${name} (${detail})`) }
  await apply(p, STATES.plain, 'operate')
  const tx = await opener(p, 'tx')
  if (!tx) { note('1. a box planted over Stop TX with Tx ▴ open', false, 'no Tx ▴ button on FT at 1280×720'); note('2. the Tx ▴ sheet uncapped, no role', false, 'no Tx ▴ button'); return }
  if (!tx.open) await clickAt(p, tx.x, tx.y)
  const clean = await read(p, always)
  // 1. a plain box over Stop TX.
  await p.evaluate(`(() => { const s = [...document.querySelectorAll('.cockpit-ftstrip .op-btn.stop')].find((e) => e.getBoundingClientRect().width > 1).getBoundingClientRect()
    const d = document.createElement('div'); d.id = 'probe-plant'; d.style.cssText = 'position:fixed;z-index:2147483647;background:#808;left:' + (s.left + 4) + 'px;top:' + (s.top + 2) + 'px;width:' + (s.width - 8) + 'px;height:' + (s.height - 4) + 'px'; document.body.appendChild(d); return 1 })()`)
  const m1 = await read(p, always)
  note('1. a plain box planted over Stop TX with the Tx ▴ sheet open', !!m1 && m1.stop.covered > 0 && clean.stop.covered === 0, `(a) covered at ${m1?.stop.covered} of 45 points by ${m1?.stop.by}; clean ${clean.stop.covered}`)
  await p.evaluate(`document.getElementById('probe-plant')?.remove(); 1`)
  // 2. the sheet with its cap taken away and its role removed: it grows up over the strip.
  await p.evaluate(`(() => { const sh = [...document.querySelectorAll('[data-frame-sheet="tx"]')].find((e) => e.getBoundingClientRect().height > 1)
    sh.removeAttribute('role'); const st = document.createElement('style'); st.id = 'probe-plant'; st.textContent = '[data-frame-sheet="tx"] { max-height: none !important; height: 560px !important; z-index: 9 !important }'; document.head.appendChild(st); return 1 })()`)
  const m2 = await read(p, always)
  note('2. the Tx ▴ sheet with its room cap taken away and its role removed', !!m2 && m2.under > 0 && m2.stop.covered > 0 && clean.under === 0, `(d) ${m2?.under} points of the strip under the sheet (${m2?.underOf}), (a) Stop TX covered at ${m2?.stop.covered}; clean ${clean.under}`)
  await p.evaluate(`document.getElementById('probe-plant')?.remove(); [...document.querySelectorAll('[data-frame-sheet="tx"]')].forEach((e) => e.setAttribute('role', 'dialog')); 1`)
  const back = await opener(p, 'tx')
  if (back?.open) await clickAt(p, back.x, back.y)
  // 3. keyed: 20 px more above Stop TX moves it; a dock 20 px taller than the canvas can give scrolls the frame.
  await apply(p, STATES.keyed, 'operate')
  const k0 = await read(p, always)
  await p.evaluate(`(() => { const st = document.createElement('style'); st.id = 'probe-plant'; st.textContent = 'main.board-frame[data-frame="ft"] > .board-head { margin-bottom: 20px !important }'; document.head.appendChild(st); return 1 })()`)
  const k1 = await read(p, always)
  note('3a. keyed: the head made 20 px taller', !!k1 && !same(k1.stop.box, k0.stop.box), `(b) Stop TX ${k0.stop.box} -> ${k1?.stop.box}`)
  await p.evaluate(`document.getElementById('probe-plant')?.remove(); 1`)
  // What the dock merely 20 px taller does: the canvas gives the room, nothing above moves (printed, by design).
  await p.evaluate(`(() => { const d = [...document.querySelectorAll('main.board-frame[data-frame="ft"] > .cockpit-txdock')][0]; const st = document.createElement('style'); st.id = 'probe-plant'; st.textContent = 'main.board-frame[data-frame="ft"] > .cockpit-txdock { min-height: ' + (d.offsetHeight + 20) + 'px !important }'; document.head.appendChild(st); return 1 })()`)
  const k2 = await read(p, always)
  console.log(`  reading: the Simple dock 20 px taller, keyed: Stop TX ${same(k2.stop.box, k0.stop.box) ? 'did not move' : 'MOVED'}, frame scroll ${k2.scrollGap} (the canvas gives the room)`)
  await p.evaluate(`document.getElementById('probe-plant')?.remove(); 1`)
  await p.evaluate(`(() => { const f = document.querySelector('main.board-frame[data-frame="ft"]'); const d = f.querySelector(':scope > .cockpit-txdock'); const c = f.querySelector(':scope > .board-canvas')
    const spare = c.offsetHeight - (parseFloat(getComputedStyle(c).minHeight) || 0)
    const st = document.createElement('style'); st.id = 'probe-plant'; st.textContent = 'main.board-frame[data-frame="ft"] > .cockpit-txdock { min-height: ' + Math.ceil(d.offsetHeight + spare + 20) + 'px !important }'; document.head.appendChild(st); return 1 })()`)
  const k3 = await read(p, always)
  note('3b. keyed: the Simple dock made 20 px taller than the canvas can give', !!k3 && notAtRest('FT', k3).length > 0 && notAtRest('FT', k0).length === 0, `(f) ${k3 ? notAtRest('FT', k3).join('; ') || 'still at rest' : 'no read'}`)
  await p.evaluate(`document.getElementById('probe-plant')?.remove(); 1`)
  await apply(p, STATES.plain, 'operate')
}

/** (h) THE HEAD LINE: the sizes and languages it is read at ([w, h, pct, locale]). */
const HEAD_AT = [[514, 768, 100, 'en'], [514, 768, 100, 'ru'], [800, 768, 100, 'en'], [800, 768, 100, 'ru'], [1366, 768, 125, 'en'], [1280, 720, 100, 'en'], [1366, 768, 100, 'en'], [1920, 1080, 100, 'en']]
const HEAD_READ = `(() => {
  const f = ${FRAME}; if (!f) return null
  const head = [...f.querySelectorAll('.radio-head')].find((e) => e.getBoundingClientRect().width > 1)
  if (!head) return { noHead: true }
  const hb = head.getBoundingClientRect()
  const ctl = [...head.querySelectorAll('button, select, input, [role=button], a[href]')].filter((e) => !e.closest('.radio-drawer') && e.getBoundingClientRect().width > 1)
  const bad = []
  for (const e of ctl) {
    const r = e.getBoundingClientRect()
    const nm = (e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || e.className).trim().slice(0, 24)
    if (!(r.left >= hb.left - 0.5 && r.right <= hb.right + 0.5 && r.top >= hb.top - 0.5 && r.bottom <= hb.bottom + 0.5)) { bad.push(nm + ' cut at ' + Math.round(r.left) + '..' + Math.round(r.right) + ' in ' + Math.round(hb.left) + '..' + Math.round(hb.right)); continue }
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    if (!(t === e || e.contains(t))) bad.push(nm + ' under ' + (t ? String(t.className || t.tagName).split(' ')[0] : 'nothing'))
  }
  const stop = [...f.querySelectorAll('.cockpit-txstrip .op-btn.stop')].find((e) => e.getBoundingClientRect().width > 1)
  const bx = (r) => [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10)
  return { tier: f.getAttribute('data-frame-tier'), rows: head.getAttribute('data-rows'), head: bx(hb), stop: stop ? bx(stop.getBoundingClientRect()) : null,
    controls: ctl.length, more: !!head.querySelector('.radio-head-more'), speed: head.querySelectorAll('.radio-head-speed > button').length, bad }
})()`
const headReads = []
async function headSweep(label, route, [w, h, pct, loc]) {
  const size = at(w, h, pct)
  const where = `${label} ${lab([w, h, pct])} ${loc}`
  const storage = { 'nexus-layout': 'simple', 'nexus.locale': loc, 'probe.radio': JSON.stringify(RADIO[route]) }
  const p = await app.openPage(route, size, storage)
  try {
    let m = null
    for (let i = 0; i < 80 && !(m && !m.noHead); i++) { await sleep(400); m = await p.evaluate(HEAD_READ).catch(() => null) }
    if (!m || m.noHead) { never++; console.log(`  NEVER DREW (h) ${where}: no head line`); return }
    await sleep(800)
    m = await p.evaluate(HEAD_READ)
    checks++
    headReads.push({ where, ...m })
    console.log(`  (h) ${where}: frame ${m.tier}, rows ${m.rows ?? '—'}, head ${m.head}, Stop TX ${m.stop}, ${m.controls} controls${m.bad.length ? ', CUT: ' + m.bad.join('; ') : ''}`)
    if (!m.more) red(`(h) ${where}`, '⋯ Radio is not drawn')
    if (label === 'CW' && m.speed !== 2) red(`(h) ${where}`, `CW's speed − and + are not both drawn (${m.speed})`)
    for (const b of m.bad) red(`(h) ${where}`, b)
    const small = m.tier === 'xs' || m.tier === 'sm'
    if (m.rows !== (small ? '2' : '1')) red(`(h) ${where}`, `the head draws ${m.rows ?? 'no'} rows on a ${m.tier} frame (${small ? 2 : 1} wanted)`)
    // The control, once per screen at 1366×768: the head squeezed to 300 px must cut a control.
    if (w === 1366 && pct === 100) {
      await p.evaluate(`(() => { const st = document.createElement('style'); st.id = 'probe-plant'; st.textContent = '.radio-head { width: 300px !important; max-width: 300px !important }'; document.head.appendChild(st); return 1 })()`)
      await frames(p)
      const c = await p.evaluate(HEAD_READ)
      const caught = !!c && c.bad.length > 0 && m.bad.length === 0
      controls.push({ name: `(h) ${label}: the head squeezed to 300 px`, caught, detail: `${c?.bad.length} cut` })
      console.log(`  control ${caught ? 'caught' : 'NOT CAUGHT'}: (h) ${label}: the head squeezed to 300 px (${c?.bad.length} cut)`)
    }
  } finally {
    await p.close().catch(() => {})
  }
}

/** (i) THE LOG FORM LEFT OPEN: what the header says. */
const FORM_READ = `(() => {
  const f = ${FRAME}; if (!f) return null
  const log = f.querySelector('.radio-dock-log'); if (!log) return { noLog: true }
  const form = log.querySelector(':scope > .radio-dock-form'), a = form.getBoundingClientRect()
  const over = getComputedStyle(form).position === 'absolute'
  const dock = f.querySelector(':scope > .cockpit-txdock').getBoundingClientRect(), strip = f.querySelector(':scope > .cockpit-txstrip').getBoundingClientRect()
  const meet = (p, q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 0.5 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 0.5
  return { form: log.getAttribute('data-form'), over, h: Math.round(a.height), top: Math.round(a.top), stripFoot: Math.round(strip.bottom), onDock: over && meet(a, dock), onStrip: over && meet(a, strip) }
})()`
async function formSweep(label, route, layout, sizes) {
  // The promised controls, less Log: with the form open Log is in it, and the form scrolls its own overflow.
  const always = ALWAYS[label].filter(([n]) => n !== 'Log')
  const start = async (size, form) => {
    const p = await app.openPage(route, size, { 'nexus-layout': layout, 'probe.radio': JSON.stringify(RADIO[route]), [`nexus.${route}.dock.logForm`]: form })
    let ok = false
    for (let i = 0; i < 80 && !ok; i++) { await sleep(400); ok = await p.evaluate(`!!(${FRAME})`).catch(() => false) }
    await sleep(1500)
    if (!ok) { await p.close(); return null }
    return p
  }
  const readAll = async (p) => {
    const out = {}
    for (const st of ['plain', 'worst']) {
      await apply(p, STATES[st], route)
      out[st] = { m: await read(p, always), f: await p.evaluate(FORM_READ).catch(() => null), btn: await opener(p, 'form').catch(() => null) }
    }
    return out
  }
  const bad = (a, b, leastForm = 60) => {
    const why = []
    if (!a.m || a.m.noStop || !a.f || a.f.noLog) return ['nothing to read']
    if (a.f.form !== 'open') why.push(`the form is ${a.f.form}`)
    if (!a.m.stop.inside || a.m.stop.covered) why.push(`Stop TX: inside ${a.m.stop.inside}, covered at ${a.m.stop.covered} of 45 points by ${a.m.stop.by}`)
    if (!same(a.m.stop.box, b.m.stop.box)) why.push(`Stop TX moved: ${b.m.stop.box} -> ${a.m.stop.box}`)
    if (b.m.ptt && !same(a.m.ptt, b.m.ptt)) why.push(`PTT moved: ${b.m.ptt} -> ${a.m.ptt}`)
    for (const c of b.m.always) { const now = a.m.always.find((x) => x.n === c.n); if (c.ok && !now.ok) why.push(`${c.n}: ${now.why}`) }
    if (a.f.over && a.f.h < leastForm) why.push(`the form is ${a.f.h} px tall`)
    if (a.f.over && !a.btn) why.push('the Form button, which folds it, is not on screen')
    if (a.f.onDock || a.f.onStrip) why.push(`the form lies on the ${a.f.onStrip ? 'strip' : 'dock'}`)
    return why
  }
  for (const size of sizes) {
    const where = `(i) ${label} ${layout} ${size.w}×${size.h} at ${size.scale * 100} %`
    const folded = await start(size, 'line')
    const opened = await start(size, 'open')
    if (!folded || !opened) { never++; console.log(`  NEVER DREW ${where}`); await folded?.close(); await opened?.close(); continue }
    try {
      const b = await readAll(folded)
      const a = await readAll(opened)
      for (const st of ['plain', 'worst']) {
        checks++
        // Under the comfort floor the room between the strip and the dock is what it is: the form scrolls in it.
        for (const why of bad(a[st], b[st], size.h >= FLOOR.h ? 60 : 24)) red(`${where} ${st}`, why)
      }
      console.log(`  ${where}: form ${JSON.stringify(a.plain.f)}, Stop TX ${a.plain.m?.stop?.box}, PTT ${a.plain.m?.ptt}, controls whole ${a.plain.m?.always?.filter((c) => c.ok).length} (folded ${b.plain.m?.always?.filter((c) => c.ok).length}) of ${always.length}`)
      if (size === FLOOR) {
        // The window going from 1920×1080 to the floor, with the form open.
        const p = await start(FHD, 'open')
        await p.call('Emulation.setDeviceMetricsOverride', { width: FLOOR.w, height: FLOOR.h, deviceScaleFactor: FLOOR.scale, mobile: false })
        await sleep(1500)
        const r = await readAll(p)
        checks++
        for (const why of bad(r.plain, b.plain)) red(`${where} after 1920×1080`, why)
        await p.close()
        // A real press of Form on the folded screen, then a reload: open again. And pressed closed, folded again.
        for (const want of ['open', 'line']) {
          const o = await opener(folded, 'form')
          if (!o) { red(where, 'the Form button is not on screen'); break }
          await clickAt(folded, o.x, o.y)
          await frames(folded)
          await folded.call('Page.reload', {})
          let f = null
          for (let i = 0; i < 80 && !f?.form; i++) { await sleep(400); f = await folded.evaluate(FORM_READ).catch(() => null) }
          checks++
          if (f?.form !== want) red(`${where} after a press and a reload`, `the form is ${f?.form}, not ${want}`)
        }
        // The control: the form's cap taken away.
        await opened.evaluate(`(() => { const st = document.createElement('style'); st.id = 'probe-plant'; st.textContent = '.radio-dock-form { max-height: none !important; height: 2000px !important; width: 100vw !important }'; document.head.appendChild(st); return 1 })()`)
        const c = { m: await read(opened, always), f: await opened.evaluate(FORM_READ) }
        const caught = c.m.stop.covered > 0 && c.f.onStrip && bad(a.plain, b.plain).length === 0
        controls.push({ name: `(i) ${label} ${layout}: the open form with no cap`, caught, detail: `Stop TX covered at ${c.m.stop.covered} of 45, on the strip ${c.f.onStrip}` })
        console.log(`  control ${caught ? 'caught' : 'NOT CAUGHT'}: (i) ${label} ${layout}: the open form with no cap (Stop TX covered at ${c.m.stop.covered} of 45)`)
      }
    } finally {
      await folded.close().catch(() => {})
      await opened.close().catch(() => {})
    }
  }
}

const t0 = Date.now()
const formOnly = process.env.SIMPLESTOP_FORM === 'only'
try {
  if (process.env.SIMPLESTOP_HEAD !== 'only' && !formOnly) for (const [label, route] of VIEWS.filter(([l]) => wantViews.includes(l))) {
    const sizes = [...DESIGNED, ...(MAIN.has(label) ? EXTRA : [])].filter(([w, h, pct]) => !wantSizes || wantSizes.includes(`${at(w, h, pct).w}x${at(w, h, pct).h}`) || wantSizes.includes(`${w}x${h}`))
    for (const size of sizes) await sweep(label, route, size)
  }
  if (process.env.SIMPLESTOP_HEAD !== 'only') for (const [label, route] of [['Phone', 'phone'], ['CW', 'cw']].filter(([l]) => wantViews.includes(l))) {
    const sizes = [BELOW_FLOOR, FLOOR, FHD].filter(({ w, h }) => !wantSizes || wantSizes.includes(`${w}x${h}`))
    for (const layout of ['full', 'simple']) await formSweep(label, route, layout, sizes)
  }
  if (!formOnly) for (const [label, route] of [['Phone', 'phone'], ['CW', 'cw']].filter(([l]) => wantViews.includes(l))) {
    for (const s of HEAD_AT) await headSweep(label, route, s)
  }
} finally {
  await app.stop()
}

console.log('\n(g) READINGS, plain, nothing open (acceptance: FT decode rows ≥ 12 at 1280×720 and ≥ 14 at 1366×768; FT, CW, Phone frame scroll 0;')
console.log('    FT controls outside feed rows ≤ 60; no text under 12 px; no control under 32 px, no transmit control under 36 px)')
for (const r of readings) {
  console.log(`  ${r.where}: decode rows ${JSON.stringify(r.rows)}, controls ${r.controls} (${r.small} under 32 px; least ${r.leastCtl}), least transmit control ${r.leastTx}${r.txUnder36.length ? ` (under 36: ${r.txUnder36.join(' ')})` : ''}, text ${r.under12} of ${r.texts} under 12 px outside feed rows (least ${r.minText} px: ${r.minTextOf}) and ${r.rowUnder12} of ${r.rowTexts} in them, frame scroll ${r.scrollGap}`)
}
// THE SHORTFALLS, PRECISELY, on the three screens Simple restyles, at the designed sizes: every control under the
// 32 px floor, every transmit control under the 36 px floor, every text under 12 px (where · class · px · count).
for (const r of readings.filter((x) => MAIN.has(x.label) && x.size[2] === 100 && x.size[0] <= 1366)) {
  console.log(`  SHORT ${r.where}: transmit controls under 36 px: ${r.txList.join('; ') || 'none'}`)
  console.log(`  SHORT ${r.where}: other controls under 32 px: ${r.smallList.join('; ') || 'none'}`)
  console.log(`  SHORT ${r.where}: text under 12 px outside feed rows: ${r.smallTexts.join('; ') || 'none'}`)
}
console.log(`\nsimplestop: ${checks} reads in ${Math.round((Date.now() - t0) / 1000)} s; ${reds.length} red; ${controls.filter((c) => c.caught).length} of ${controls.length} controls caught; ${never} never drew`)
for (const r of reds.slice(0, 60)) console.log(`  RED ${r}`)
const plantedRan = process.env.SIMPLESTOP_HEAD !== 'only' && !formOnly && wantViews.includes('FT') && (!wantSizes || wantSizes.includes('1280x720'))
const uncaught = controls.filter((c) => !c.caught)
if (plantedRan && controls.filter((c) => !/^\([hi]\)/.test(c.name)).length < 4) console.log(`  CONTROLS: only ${controls.filter((c) => !/^\([hi]\)/.test(c.name)).length} of 4 ran: the checks they stand for may not be able to fail`)
for (const c of uncaught) console.log(`  CONTROL NOT CAUGHT: ${c.name}: its check cannot fail (${c.detail})`)
if (checks === 0) { console.log('simplestop: nothing was read (the filters named no screen at any size): that is not a pass'); process.exit(2) }
if (never > 0) process.exit(2)
if (reds.length > 0 || uncaught.length > 0 || (plantedRan && controls.filter((c) => !/^\([hi]\)/.test(c.name)).length < 4)) process.exit(1)
console.log('simplestop: PASS')
