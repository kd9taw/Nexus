// The transmitter alarm cell in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop alarmcell`.
//
// The cell (TxAlarmBanner, cockpit-panes.css `.ch-txalarm`) stands in every operating screen's TX strip and is ALWAYS
// DRAWN at one constant size, so a transmitter alarm coming or going must never change the strip's height or move
// Stop TX. It broke twice by language: a floor too wide for the TX state's line put the cell on a line of its own
// (the strip grew and controls under it could not be reached), and a cell with no height of its own made that line
// 0 px tall until an alarm arrived (Stop TX moved 26.5 px in Russian, 23 px in Spanish, Chinese, Japanese and German).
//
// The probe serves the REAL app (index.html, App, every cockpit) with src/api.ts swapped for probe/waterfalls-api.ts,
// as digishell-probe does, with a snapshot it can push live. On FT, Phone, CW, RTTY, PSK, JTTY, SSTV and JS8, at
// the windows that were 700×800, 900×600 (dragged below any supported screen) and 1366×768 at the app's 150 and 175 %
// (the xs and sm tiers). The app's own scale now stops at the comfort-floor ceiling (useScale.ts `scaleCeiling`), so
// each is drawn at its EFFECTIVE size at the app's 100 % (467×533, 400×457, 600×400, 514×342, 910×512, 780×438): the
// same layouts, kept as this transmit-safety probe's rows under the floor. In ALL EIGHT languages (switched
// live, so one page serves a screen and a zoom), it pushes a transmitter alarm and takes it away again, and asserts:
// the strip is the same height and Stop TX at the same place with the alarm as without, and the alarm's words are on
// screen and topmost at their centre.
//
// FT'S CONTACT STATES (2026-11-12): the same, for what changes with the contact rather than the alarm. On FT, both layouts,
// at 1366×768 at the app's 150 and 175 % (the sm tier, where the strip is two short lines and parks at the shell's foot),
// on the floor screen at its own fit (1366×768 at 175 % OS scaling, 65 %), 1440×900 at 150 %, 1920×1080 at 100 %, 2560×1440 (the one-row xl strip) and 4K at 200 %, it
// steps a contact through a script (Auto-CQ on, a DX call and report, a long message, transmitting with readings, the
// watchdog's stop, contacts waiting to log, Auto-CQ off) and asserts Stop TX stands at one place, within 0.5 px, in every
// state, without temperatures and with the radio's and an amplifier's reported (the meters' third row). 1.24.0 moved it
// 29–35 px at 1366×768 150–175 %: Auto-CQ and the call wrapped the strip's first line.
// And on each of those pages, at the end of the contact, every position of FT's own scroll (every 6 px, top to end)
// leaves Stop TX wholly on screen and the topmost thing at its centre (the operator accepted FT scrolling on the floor
// screen so its waterfall draws, on exactly this condition, 2026-11-12; at the 15 % lower floor it no longer needs to).
// Every one of FT's strip cells (`[data-cell]`, fixed widths: a cell's own words end in an ellipsis by design) must stand
// whole inside the strip and the window in every state: a cell pushed past the strip's end is a line too long for its width.
// AT LARGER TEXT (Settings ▸ Text size, 1.25) too, both layouts, every one of those pages: the TX state's word ("▲
// TRANSMITTING") on Stop TX's line wrapped to a line of its own on the first transmit at 1366×768 with the app at 175 %,
// and Stop TX moved 41.8 px (2026-11-13); the word now stands in the contact's box, so it is held to the same.
// THE CONTACT CONTROLS: FT's state cell made content-width and put before the ARM cell on its line at 2560×1440 100 %
// (the one-line strip, where the state shares Stop TX's line): the contact's words must then move Stop TX; and a cell
// pushed past the strip's end must read as cut.
//
// THE ×N REPEAT COUNTER (#630): FT's state cell shows how many times the current message has gone out once it passes
// one, in every form, the short ones (sm/md/xs and Full's last resorts) and the Simple layout's included. In a short form
// the cell is one ellipsized line of a fixed width, so the counter stands beside the words as its own item. On the floor
// screen, 1366×768 at the app's 150 and 175 % and the contact pages' other screens, Full and Simple, in ALL NINE
// languages, with the long message's call (×12) up: the counter is drawn whole inside its cell (no ancestor clips it,
// no ellipsis takes it) and topmost at its centre; every strip cell stands whole; Stop TX and Tune are whole on screen
// and topmost. THE CONTROL: the counter squeezed to 1ch must read as cut.
//
// THE UNKEY ALARMS' WORDS: an unkey the radio did not confirm, and one it did not take, mean the radio may still be on the
// air. On RTTY and JS8 at 1366×768 the cell cut both headlines after OFF ("PTT OFF…", "PTT AUS…"): the opposite. So on every
// screen, at the narrowest window of the md and the lg frames (1366×768, 1600×900) and at 1366×768 with the largest Text size, in all nine languages, with one of them up and with both: the words painted hold the whole headline, or the whole of
// the short words the cell has instead ("TX MAY BE ON"); the full words are there for a screen reader; and TX On/Off, Tune and
// Stop TX stand where they stood with no alarm. Under the floor (`ALARMCELL_WORDS_SIZES`, not run by default) the short words
// may be cut, a headline never. THE CONTROL: the short words spread out must read as cut.
// THE SAME WORDS IN THE TOP BAR: its status lane has the room the bar leaves, and cut the same headlines ("PTT AUS"). On
// two screens with no TX strip, where the lane is the only place they show, at the same windows, in all nine languages: each
// of them reads whole, or as the whole short words, or, where those do not fit either, as its flag alone, never as a part of
// either; a screen reader has the full words; and nothing else in the bar moves. `ALARMCELL_LANE=<view>,...` names other
// screens. THE CONTROL: the words squeezed must read as cut.
// THE PAGE UNDER THEM: the full words a screen reader hears are still in the bar where the short ones are drawn. Placed
// against the page, they reached past the window's right edge: the page got a horizontal scroll bar and Stop TX rose 10 px.
// So on FT and the Logbook, at 780×438 and 1366×768, at every Text size and in all nine languages, an unkey alarm gives the
// page no sideways scroll and leaves every Stop TX where it was. THE CONTROL: the words placed against the page again.
// `ALARMCELL_ONLY=words` runs these three parts alone.
//
// THE FIRST-RUN NUDGE: every screen and zoom again, in English, with no callsign set, so the first-run nudge to set one
// (OnboardingBanner) is wherever the app draws it, as a new operator meets it. The probe's own station has a callsign,
// so before 2026-11-13 no row ever showed it.
//
// THE CONTROL, run every time: the one height taken off (`height: auto`, the shape that shipped the second break), the
// cell's and, in the digital frames, the readout's that holds it, on the screens and languages where the readout stands
// on a line of its own (SSTV and JTTY at 514×342; without its height an alarm grew SSTV's strip 16 px, measured). There
// an alarm must move Stop TX; if it does not, the check cannot fail and the probe says so instead of passing. (It stood
// on RTTY and CW at 467×533, the old cockpits' cell on a line of its own; in the board frames that line has other
// content, and the plant moved nothing.)
// THE REACH CONTROL: the words left unpainted (`visibility: hidden`) on FT at 514×342 (900×600 at 175 %), whose strip
// is reached by scrolling. Every position of the shell's scroll is tried, so the words must then be judged hidden;
// if they are not, the reach check cannot fail.
//
// exit: 0 every case holds · 1 a red, or a control that could not fail · 2 a page never drew its strip
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, FLOOR, BELOW_FLOOR, MID, QHD, UHD_200 } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'waterfalls-api.ts')
const STUB_API = join(UI, 'probe', '__alarmcell-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true } })
const ALL_SCREENS = [['FT', 'operate'], ['Phone', 'phone'], ['CW', 'cw'], ['RTTY', 'rtty'], ['PSK', 'psk'], ['JTTY', 'jtty'], ['SSTV', 'sstv'], ['JS8', 'js8']]
// `ALARMCELL_SCREENS=FT,RTTY` narrows a local run to those screens (CI runs them all).
const SCREENS = process.env.ALARMCELL_SCREENS ? ALL_SCREENS.filter(([n]) => process.env.ALARMCELL_SCREENS.split(',').includes(n)) : ALL_SCREENS
const SCALES = process.env.ALARMCELL_SCALES ? process.env.ALARMCELL_SCALES.split(',') : ['100']
// The old floor row, 1024 wide (683 / 585 px at 150 / 175 %), went with the 2026-11-11 ruling; it was NOT the same window as
// 1366×768 there (910 / 780 px, sm). xs stays covered by 700×800 and 900×600, which is why this one could go.
// The effective windows of 700×800, 900×600 and 1366×768 at the app's 150 and 175 % (see the header).
const SIZES = process.env.ALARMCELL_SIZES ? process.env.ALARMCELL_SIZES.split(',').map((s) => s.split('x').map(Number)) : [[467, 533], [400, 457], [600, 400], [514, 342], [910, 512], [780, 438]]
const LOCALES = process.env.ALARMCELL_LOCALES ? process.env.ALARMCELL_LOCALES.split(',') : ['en', 'ru', 'de', 'fr', 'es', 'it', 'ja', 'zh', 'zh-hant']
const ALARM = { id: 1, text: 'High SWR: 3.2:1 — transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: Date.UTC(2026, 10, 8, 14, 22, 33) }
/** ALARMCELL_OUT=<file> writes every row's measures, every transmit control's box with them, for a before/after diff. */
const OUT = process.env.ALARMCELL_OUT ?? null
// Where the digital strip's readout stands on a line of its own, so its missing height moves Stop TX (measured). The
// TX-state caption's `min-width: 0` changes nothing here today: 514×342 is the xs tier, where the caption's floor is
// already 0 (`--txstrip-state-floor`). It is a guard for the day that floor reaches xs, when a caption at its 14em floor
// would share the readout's line and the plant would move nothing.
const NO_HEIGHT = '.ch-txalarm{height:auto!important}.cockpit-txstrip-readout-alarm{height:auto!important}.cockpit-txstrip-state{min-width:0!important}'
const CONTROL = [['SSTV', 'sstv', '100', 'en', [514, 342]], ['JTTY', 'jtty', '100', 'de', [514, 342]]]
const UNPAINTED = '.ch-txalarm-text,.ftstrip-note-words{visibility:hidden!important}'
const REACH_CONTROL = ['FT', 'operate', '100', 'en', [514, 342]]
/** FT's contact, step by step: [name, radio fields, snapshot fields]. Each step is settled before it is measured. */
const Q = (o) => ({ state: 'Idle', dxcall: null, rxReport: null, running: false, cqRunning: false, txNow: null, stalled: false, txCount: 0, watchdogStopped: false, ...o })
const CQ = { running: true, cqRunning: true }
const CONTACT_STEPS = [
  ['idle', { txEnabled: false }, { qso: Q({}), logQsoWaiting: 0 }],
  ['Auto-CQ on', { txEnabled: true }, { qso: Q({ ...CQ, state: 'CallingCq', txNow: 'CQ KD9TAW EN52', txCount: 1 }) }],
  ['a DX call and report', {}, { qso: Q({ ...CQ, state: 'AwaitRR73', dxcall: 'JA1XYZ', rxReport: -12, txNow: 'JA1XYZ KD9TAW R-12', txCount: 3 }) }],
  ['a long message', {}, { qso: Q({ ...CQ, state: 'AwaitRR73', dxcall: 'VP2V/JA1XYZ', rxReport: -12, txNow: 'VP2V/KD9TAW/QRP JA1XYZ/P RR73', txCount: 12 }) }],
  ['transmitting', { transmitting: true, rigKeyed: true, txPoW: 100, txAlc: 0.3, txSwr: 1.2 }, {}],
  ['the watchdog stops it', { transmitting: false, rigKeyed: false, txEnabled: false }, { qso: Q({ ...CQ, state: 'AwaitRR73', dxcall: 'VP2V/JA1XYZ', rxReport: -12, txNow: 'VP2V/KD9TAW/QRP JA1XYZ/P RR73', txCount: 12, stalled: true, watchdogStopped: true }) }],
  ['two to log', {}, { logQsoWaiting: 2 }],
  ['Auto-CQ on again', { txEnabled: true }, { qso: Q({ ...CQ, state: 'CallingCq', txNow: 'CQ KD9TAW EN52', txCount: 1 }) }],
  ['Auto-CQ off', {}, { qso: Q({}) }],
]
/** [name, window, app scale, device scale]. */
const CONTACT_PAGES = [
  // 1366×768 at the app's 175 and 150 %, drawn at their effective windows (the app's own scale stops at 100 % there now).
  ['1366×768 175 % (780×438)', [780, 438], '100', 1],
  ['1366×768 150 % (910×512)', [910, 512], '100', 1],
  [`${BELOW_FLOOR.name} (fit)`, [BELOW_FLOOR.w, BELOW_FLOOR.h], 'auto', BELOW_FLOOR.scale],
  [`${MID.name} 150 % (960×600)`, [960, 600], '100', 1],
  [`${FHD.name} 100 %`, [FHD.w, FHD.h], '100', 1],
  // NOT 1920×1080 at 150 % OS scaling: there the TOP BAR's now-bar fits its first line while transmitting and takes a
  // second line otherwise, so the whole cockpit, Stop TX with it, moves 18.9 px on the first transmit (1.24.0 too). A
  // top-bar finding of its own (reported 2026-11-12), not the strip's; FT's strip is still at that size.
  [`${QHD.name} 100 %`, [QHD.w, QHD.h], '100', 1],
  [`${UHD_200.name} (fit)`, [UHD_200.w, UHD_200.h], 'auto', UHD_200.scale],
]
/** The state cell of a content width, before the ARM cell: what the fixed cells and the ARM-first order prevent. */
const CONTACT_LOOSE = '.cockpit-ftstrip [data-cell=state]{order:-1!important;width:auto!important}.cockpit-ftstrip .ftstrip-state-words{flex:none!important}'
/** The page the contact controls run on: the one-line strip, where the state shares Stop TX's line. 2560×1440, not
 *  1920×1080: there the rotor's held width (OperateQsoStrip useStripForm) gives it a line of its own below two lines,
 *  and the state no longer shares Stop TX's line, so loose words could not move it. */
const CONTACT_CONTROL_PAGE = 5
/** The cells control: one cell pushed past the strip's end. */
const CONTACT_CLIPPED = '.cockpit-ftstrip [data-cell=period]{margin-inline-start:4000px!important}'
/** The ×N counter's pages: the contact pages and the floor screen itself, each in Full and in Simple. */
const ATTEMPTS_PAGES = [[`${FLOOR.name}`, [FLOOR.w, FLOOR.h], '100', 1], ...CONTACT_PAGES]
const ATTEMPTS_STEP = CONTACT_STEPS.find(([n]) => n === 'a long message')
/** The counter control: squeezed to one ch, which must read as cut. */
const ATTEMPTS_SQUEEZED = '.cockpit-ftstrip .cq-attempts{display:inline-block!important;max-width:1ch!important;overflow:hidden!important}'
/** The unkey alarms: [name, radio fields]. */
const UNKEY_AT = Date.UTC(2026, 11, 23, 14, 22, 33) / 1000
const UNCONFIRMED = { audioError: 'The radio has not confirmed the unkey.', audioErrorKind: 'unkeyUnconfirmed' }
const FAILED = { slotUnkeyFailed: { at: UNKEY_AT, why: 'RPRT -1' } }
const NO_UNKEY = { audioError: null, audioErrorKind: null, slotUnkeyFailed: null }
const UNKEY = [['not confirmed', UNCONFIRMED], ['failed', FAILED], ['both', { ...UNCONFIRMED, ...FAILED }]]
const WORDS_SIZES = process.env.ALARMCELL_WORDS_SIZES ? process.env.ALARMCELL_WORDS_SIZES.split(',').map((x) => x.split('x').map((v) => (isNaN(v) ? v : Number(v)))) : [[1366, 768], [1600, 900], [1366, 768, 'larger']]
const WORDS_ONLY = process.env.ALARMCELL_ONLY === 'words'
/** The words control: the short words spread out, which must read as cut. */
const WORDS_SPREAD = '.alarm-short{letter-spacing:9px!important}'
/** Where the transmit controls stand, and the alarm's words: painted (by the letter), and as a screen reader has them. */
const WORDS = `(async () => {
  const { t } = await import('/src/i18n/index.ts')
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const strip = [...document.querySelectorAll('.cockpit-qso, .cockpit-txstrip')].find(vis)
  const at = (sel) => [...strip.querySelectorAll(sel)].filter(vis).map((b) => { const r = b.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10) })
  const place = { h: Math.round(strip.getBoundingClientRect().height * 10) / 10, buttons: at('.op-btn, .cq-txctl button') }
  const w = strip.querySelector('.ch-txalarm-text, .ftstrip-note[data-level="alarm"] > .ftstrip-note-words')
  if (!w) return { place, none: true }
  const box = w.getBoundingClientRect(), em = parseFloat(getComputedStyle(w).fontSize), g = document.createRange()
  const over = w.scrollWidth > w.clientWidth + 1 || w.scrollHeight > w.clientHeight + 2
  let painted = '', cut = false
  const walk = document.createTreeWalker(w, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n && !cut; n = walk.nextNode()) {
    const e = n.parentElement
    if (e.closest('.sr-only') || e.closest('[aria-hidden]:first-child:not(.alarm-short)') || getComputedStyle(e).display === 'none') continue
    for (let i = 0; i < n.data.length; i++) {
      g.setStart(n, i); g.setEnd(n, i + 1)
      const r = g.getBoundingClientRect()
      if (!r.width) { painted += n.data[i]; continue }
      const last = r.bottom + r.height / 2 > box.bottom
      if ((r.top + r.bottom) / 2 > box.bottom || r.right > box.right - (over && last ? em : 0) + 0.5) { cut = true; break }
      painted += n.data[i]
    }
  }
  const c = w.closest('.ch-txalarm, .ftstrip-note').getBoundingClientRect()
  return { place, painted: painted.trim(), read: w.textContent, title: w.title, cell: [Math.round(c.width), Math.round(c.height)], short: t('shell.lane.unkey.short'),
    heads: { 'not confirmed': t('shell.lane.audio.unkeyUnconfirmed'), failed: t('shell.lane.slotUnkeyFailed.message') } }
})()`
/** The screens the top bar is read on. */
const LANE_VIEWS = process.env.ALARMCELL_LANE ? process.env.ALARMCELL_LANE.split(',') : ['logbook', 'settings']
/** The top bar's critical chips, each as painted, and where everything else in the bar stands. */
const LANE = `(async () => {
  const { t } = await import('/src/i18n/index.ts')
  const bar = document.querySelector('.shell-bar'), lane = bar?.querySelector('.status-lane')
  if (!lane || !document.documentElement.getAttribute('data-viewport')) return null
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10) }
  const end = lane.getBoundingClientRect(), g = document.createRange()
  const chips = [...lane.querySelectorAll('.tier-critical')].map((c) => {
    let painted = ''
    const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const e = n.parentElement
      if (e.closest('.sr-only') || !e.getClientRects().length) continue
      const own = e.getBoundingClientRect(), cut = e.scrollWidth > e.clientWidth + 1, em = parseFloat(getComputedStyle(e).fontSize)
      for (let i = 0; i < n.data.length; i++) {
        g.setStart(n, i); g.setEnd(n, i + 1)
        if (g.getBoundingClientRect().right > Math.min(own.right - (cut ? em : 0), end.right) + 0.5) break
        painted += n.data[i]
      }
    }
    const read = [...c.childNodes].filter((e) => e.getAttribute?.('aria-hidden') !== 'true').map((e) => e.textContent).join('')
    return { painted: painted.trim(), read, right: Math.round(c.getBoundingClientRect().right * 10) / 10 }
  })
  return { room: Math.round(end.width), fit: Number(bar.dataset.fit), end: Math.round(end.right * 10) / 10, chips, lang: document.documentElement.lang,
    place: [box(bar), ...[...bar.querySelectorAll('button, input, select')].filter((e) => !lane.contains(e) && e.getClientRects().length).map(box)],
    short: t('shell.lane.unkey.short'), heads: [t('shell.lane.audio.unkeyUnconfirmed'), t('shell.lane.slotUnkeyFailed.message')] }
})()`
const ATTEMPTS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const strip = [...document.querySelectorAll('.cockpit-ftstrip')].find(vis)
  if (!strip) return { error: 'no strip' }
  const form = strip.getAttribute('data-strip-form')
  // Whole: inside every box between it and the strip that clips (an ellipsis is such a box), inside the window once
  // scrolled into view, and the topmost thing at its centre.
  // '' when whole at some position of the operator's own scroll, else why not (at the last position tried). A strip
  // parked at the shell's foot spends a scrollIntoView on its own offset, so, as for the alarm's words, every position
  // of the shell's scroll is tried, top to end every 6 px. The scroll is instant (a smooth one is read mid-way) and
  // put back after.
  let sc = strip; while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement
  const whole = (e) => {
    if (!e || !vis(e)) return 'not drawn'
    e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    let why = wholeHere(e)
    if (why && sc) {
      const saved = sc.scrollTop, max = sc.scrollHeight - sc.clientHeight
      for (let p = 0; p <= max + 5 && why; p += 6) { sc.scrollTo({ top: Math.min(p, max), behavior: 'instant' }); why = wholeHere(e) }
      sc.scrollTo({ top: saved, behavior: 'instant' })
    }
    return why
  }
  const wholeHere = (e) => {
    const r = e.getBoundingClientRect()
    if (e.scrollWidth > e.clientWidth + 0.5 && getComputedStyle(e).display !== 'inline') return 'its own box cuts it'
    for (let a = e.parentElement; a && a !== strip.parentElement; a = a.parentElement) {
      if (getComputedStyle(a).overflowX === 'visible') continue
      const q = a.getBoundingClientRect()
      if (r.left < q.left - 0.5 || r.right > q.right + 0.5 || r.top < q.top - 0.5 || r.bottom > q.bottom + 0.5) return 'cut by ' + a.className.toString().slice(0, 40)
    }
    if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) return 'off the window at ' + Math.round(r.top)
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return hit && (hit === e || e.contains(hit)) ? '' : 'under ' + (hit ? (hit.className?.toString?.() || hit.tagName).slice(0, 40) : 'nothing')
  }
  const cnt = strip.querySelector('[data-cell=state] .cq-attempts')
  const stop = [...strip.querySelectorAll('.ftstrip-arm button')].find((b) => /^stop tx$/i.test(b.textContent.trim()))
  const tune = strip.querySelector('.ftstrip-arm .op-btn.tune')
  const s = strip.getBoundingClientRect()
  const cut = [...strip.querySelectorAll('[data-cell]')].filter((e) => e.childNodes.length > 0).filter((e) => {
    const r = e.getBoundingClientRect()
    return !(r.width > 0 && r.left >= s.left - 0.5 && r.right <= s.right + 0.5 && r.right <= innerWidth + 0.5)
  }).map((e) => e.getAttribute('data-cell'))
  return { form, count: cnt ? cnt.textContent : null, counter: whole(cnt), stop: whole(stop), tune: whole(tune), cut }
})()`

const realSrc = await readFile(REAL_API, 'utf8')
let stubSrc = await readFile(STUB_SRC, 'utf8')
stubSrc = stubSrc.replace('export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
  `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`)
stubSrc += "\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\n"
// Lists the screens map over must be lists: Phone's voice keyer threw on the generic `{}` and Phone never drew.
stubSrc += "export async function getVoiceMessages(): Promise<any> { return [] }\n"
if (!stubSrc.includes('__push')) throw new Error('alarmcell-probe: the stub no longer has the snapshot subscriber to patch')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`).join('\n')
const swap = {
  name: 'alarmcell-probe-api', enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) { return id === STUB_API ? stubCode : null },
}

const MEASURE = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const strip = [...document.querySelectorAll('.cockpit-qso, .cockpit-txstrip')].find(vis)
  if (!strip || !document.documentElement.getAttribute('data-viewport')) return null
  // NOT BEFORE THE APP HAS PUBLISHED THIS WINDOW'S SIZE. useViewport writes data-viewport, --vw-eff and --vh-eff
  // (and through them the spacing scale) in an animation frame after a resize, and a page Chrome holds hidden
  // runs none: one of four pages sharing a window was measured at 1366x768 with the 700x800 values still up
  // (xs, not sm), and padded Stop TX 1.3 px less a side, until it came to the front between two measures and
  // read as an alarm moving Stop TX 9 px. The app never paints that layout: the frame runs before a paint.
  // Nothing published at all (no frame has run) is not a match either: NaN compares false, and passed.
  const d = document.documentElement, z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
  const vw = parseFloat(d.style.getPropertyValue('--vw-eff')), vh = parseFloat(d.style.getPropertyValue('--vh-eff'))
  if (!Number.isFinite(vw) || !Number.isFinite(vh) || Math.abs(vw * z - innerWidth) > 1 || Math.abs(vh * z - innerHeight) > 1) return null
  const stop = [...strip.querySelectorAll('button')].find((b) => /^stop tx$/i.test(b.textContent.trim()) && vis(b))
  const s = strip.getBoundingClientRect(), st = stop?.getBoundingClientRect()
  // FT's strip says the alarm in its note cell (its highest note); every other screen's in its alarm cell.
  const w = strip.querySelector('.ch-txalarm-text, .ftstrip-note[data-level="alarm"] > .ftstrip-note-words')
  // Geometry above is taken first. Where the words are off the window (FT at 150-175 %, whose strip scrolls with
  // its screen, Stop TX with it) the operator scrolls to them, as to Stop TX: they are judged scrolled into
  // view, where nothing may cover them. The scroll is put back before returning, so it never reads as a move.
  let seen = null, why = null
  if (w) {
    let sc = strip; while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement
    const saved = sc ? sc.scrollTop : null
    const wr = w.getBoundingClientRect()
    if (wr.top < 0 || wr.bottom > innerHeight) w.scrollIntoView({ block: 'nearest' })
    // Seen = the words themselves are what a point at their middle hits: on screen, topmost and painted (a word
    // that is not painted, or anything over it, is hit through or instead).
    const look = () => { const r = w.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2
      const hit = r.width > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null
      return { r, x, y, hit, seen: !!(hit && w.contains(hit)) } }
    let L = look()
    // A sticky strip (Stop TX parked at the shell's foot) spends a scrollIntoView on its own offset and the words
    // stay where they were. Then the operator's own scroll of the shell, top to end every 6 px, as digishell's
    // reach: the words must be on screen and topmost at some position of it.
    if (!L.seen && sc) { const max = sc.scrollHeight - sc.clientHeight; for (let p = 0; p <= max + 5 && !L.seen; p += 6) { sc.scrollTop = Math.min(p, max); L = look() } }
    const r = L.r, x = L.x, y = L.y, hit = L.hit
    seen = L.seen
    why = { y: Math.round(y), vh: innerHeight, hit: hit ? (hit.className?.toString?.() || hit.tagName).slice(0, 50) : null }
    if (sc && saved != null) sc.scrollTop = saved
  }
  // FT's cells (\`[data-cell]\`), each whole inside the strip and the window: a line too long for its width clips at its end.
  // A cell with nothing in it has no words to cut: the rotor's, where the station has no rotator, is not drawn.
  const cells = [...strip.querySelectorAll('[data-cell]')].filter((e) => e.childNodes.length > 0)
  const cut = strip.matches('.cockpit-ftstrip') ? cells.filter((e) => {
    const r = e.getBoundingClientRect()
    return !(r.width > 0 && r.left >= s.left - 0.5 && r.right <= s.right + 0.5 && r.right <= innerWidth + 0.5)
  }).map((e) => e.getAttribute('data-cell')) : null
  return { lang: document.documentElement.lang, h: Math.round(s.height * 10) / 10, top: Math.round(s.top * 10) / 10, cut,${OUT ? `
    ctl: [...document.querySelectorAll('.cockpit-txstrip button, .cockpit-txstrip input, .cockpit-qso button, .cockpit-qso input, .cockpit-txdock button, .cockpit-txdock input')].filter(vis).map((e) => { const q = e.getBoundingClientRect(); return [(e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 24), Math.round(q.left * 10) / 10, Math.round(q.top * 10) / 10, Math.round(q.width * 10) / 10, Math.round(q.height * 10) / 10] }),` : ''}
    stop: st ? [Math.round(st.left * 10) / 10, Math.round(st.top * 10) / 10] : null, words: !!w, seen, why }
})()`

await writeFile(STUB_API, '// generated by ui/probe/alarmcell-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-alarmcell-probe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function openPage(route, [w, h], scale, extra = {}, dpr = 1) {
  // A window of its own: the only tab of its window is the visible one, so its animation frames run (see MEASURE).
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const size = (sw, sh) => call('Emulation.setDeviceMetricsOverride', { width: sw, height: sh, deviceScaleFactor: dpr, mobile: false })
  await size(w, h)
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  const ls = { 'nexus.workspace': 'dx', 'nexus.features.v1': FEATURES, 'tempo-theme': 'dark', 'nexus-ui-scale-mode': scale, 'nexus.locale': 'en', ...extra }
  await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
  // The Page domain on first: without it the script below never ran, so the page errors the probe reports were never
  // collected (and a planted script, such as one disabling animation frames, did nothing).
  await call('Page.enable', {})
  await call('Page.addScriptToEvaluateOnNewDocument', { source: "globalThis.__errs=[]; addEventListener('error', (e) => __errs.push(String(e.message).slice(0, 200))); addEventListener('unhandledrejection', (e) => __errs.push('rejection ' + String(e.reason && (e.reason.message || e.reason)).slice(0, 200)))" })
  await call('Page.navigate', { url: `${origin}/#${route}` })
  return { evaluate, size, close: () => browser.call('Target.closeTarget', { targetId }) }
}
async function settle(p) {
  let last = null
  for (let i = 0; i < 120; i++) {
    await sleep(i < 2 ? 150 : 80)
    const m = await p.evaluate(MEASURE).catch(() => null)
    if (!m) continue
    const k = JSON.stringify(m)
    if (k === last) return m
    last = k
  }
  return last ? JSON.parse(last) : null
}
const push = (p, alarms) => p.evaluate(`globalThis.__push(null, ${JSON.stringify({ txAlarms: alarms })})`)
const locale = (p, loc) => p.evaluate(`import('/src/i18n/index.ts').then((m) => { m.setLocale(${JSON.stringify(loc)}); return m.getLocale() })`)

/** One screen at one zoom: every size, every language, the alarm pushed and taken away. */
async function sweep(name, route, scale, sizes, locales, css, banner = false) {
  const rows = []
  const p = await openPage(route, sizes[0], scale)
  try {
    if (!(await settle(p))) return [{ name, scale, error: 'the strip never drew' }]
    if (!(await push(p, []))) return [{ name, scale, error: 'no snapshot subscriber' }]
    if (banner) {
      // No callsign: the first-run nudge (OnboardingBanner) is up wherever the app draws it, as a new operator meets it.
      await p.evaluate(`globalThis.__push(null, { mycall: '' })`)
      await settle(p)
    }
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    for (const [w, h] of sizes) {
      await p.size(w, h)
      await settle(p)
      for (const loc of locales) {
        if ((await locale(p, loc)) !== loc) { rows.push({ name, scale, w, h, loc, error: `the language did not switch to ${loc}` }); continue }
        await push(p, []); let off = await settle(p)
        if (!off) { await sleep(2000); off = await settle(p) }
        await push(p, [ALARM]); let on = await settle(p)
        if (!on) { await sleep(2000); on = await settle(p) }
        if (!off || !on) {
          const raw = await p.evaluate(`JSON.stringify({ m: ${MEASURE}, hash: location.hash, vp: document.documentElement.getAttribute('data-viewport'), mains: [...document.querySelectorAll('main')].map((e) => e.className.toString().slice(0, 40) + (e.getBoundingClientRect().height > 0 ? '' : ' (hidden)')), strips: [...document.querySelectorAll('.cockpit-txstrip, .cockpit-qso')].map((e) => Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height)), errs: (globalThis.__errs || []).slice(0, 3), body: document.body.innerText.slice(0, 300) })`).catch((e) => `threw: ${String(e.message ?? e).slice(0, 160)}`)
          rows.push({ name, scale, w, h, loc, error: `no measurement (${off ? 'with' : 'without'} the alarm; now ${raw})` })
          continue
        }
        const moved = off.h !== on.h || JSON.stringify(off.stop) !== JSON.stringify(on.stop) || off.top !== on.top
        rows.push({ name, scale, w, h, loc, off, on, moved, hidden: on.words && !on.seen, banner })
      }
    }
  } finally { await p.close() }
  return rows
}

/** FT's contact stepped through CONTACT_STEPS on one page: Stop TX's place at every step, and its widest move. */
/** A radio that reports its finals' temperature, with an amplifier that reports its own: the meters' third row. */
const TEMPS = { paTempC: 45, amp: { linked: true, temp: 50, tempCelsius: true } }
async function contactSweep([name, size, scale, dpr], layout, css, temps = false, textSize = null) {
  const p = await openPage('operate', size, scale, { ...(layout === 'Classic' ? { 'nexus.operate.layout': 'classic' } : {}), ...(textSize ? { 'nexus-text-size': textSize } : {}) }, dpr)
  try {
    if (!(await settle(p))) return { name, layout, error: 'the strip never drew' }
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    const at = [], cuts = []
    for (const [step, radio0, top] of CONTACT_STEPS) {
      const radio = temps && step === 'idle' ? { ...radio0, ...TEMPS } : radio0
      if (!(await p.evaluate(`globalThis.__push(${JSON.stringify(radio)}, ${JSON.stringify(top)})`))) return { name, layout, error: 'no snapshot subscriber' }
      const m = await settle(p)
      if (!m?.stop) return { name, layout, error: `no Stop TX at "${step}"` }
      at.push([step, m.stop])
      if (m.cut?.length) cuts.push(`${step}: ${m.cut.join(', ')}`)
    }
    const span = (i) => Math.max(...at.map(([, s]) => s[i])) - Math.min(...at.map(([, s]) => s[i]))
    const scroll = await p.evaluate(`(() => {
      const shell = document.querySelector('main.board-frame[data-frame="ft"]')
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      const stop = [...shell.querySelectorAll('.cockpit-qso button')].find((b) => /^stop tx$/i.test(b.textContent.trim()) && vis(b))
      if (!stop) return { error: 'no Stop TX' }
      const saved = shell.scrollTop, max = shell.scrollHeight - shell.clientHeight
      const bad = []
      for (let y = 0; y <= max + 5; y += 6) {
        shell.scrollTop = Math.min(y, max)
        const r = stop.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        if (r.top < 0 || r.bottom > innerHeight || !hit || !(hit === stop || stop.contains(hit))) bad.push(shell.scrollTop)
      }
      shell.scrollTop = saved
      return { max, bad }
    })()`)
    return { name, layout, at, moved: Math.round(Math.max(span(0), span(1)) * 10) / 10, scroll, cuts }
  } finally { await p.close() }
}

/** The ×N counter on one page, one layout, every language: [{ loc, ...ATTEMPTS }]. */
async function attemptsSweep([name, size, scale, dpr], layout, css) {
  const p = await openPage('operate', size, scale, layout === 'Simple' ? { 'nexus-layout': 'simple' } : {}, dpr)
  try {
    if (!(await settle(p))) return [{ name, layout, error: 'the strip never drew' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    const [, radio, top] = ATTEMPTS_STEP
    if (!(await p.evaluate(`globalThis.__push(${JSON.stringify({ ...radio, txEnabled: true })}, ${JSON.stringify(top)})`))) return [{ name, layout, error: 'no snapshot subscriber' }]
    const rows = []
    for (const loc of LOCALES) {
      if ((await locale(p, loc)) !== loc) { rows.push({ name, layout, loc, error: `the language did not switch to ${loc}` }); continue }
      await settle(p)
      rows.push({ name, layout, loc, ...(await p.evaluate(ATTEMPTS)) })
    }
    return rows
  } finally { await p.close() }
}

/** The unkey alarms' words on one screen at one size, every language: [{ name, size, loc, alarm, why, ...WORDS }]. */
async function wordsSweep(name, route, size, locales, css) {
  const p = await openPage(route, size, '100')
  const rows = []
  try {
    // Twice as long as elsewhere: with `ALARMCELL_ONLY=words` these are the first pages, which wait for the bundle.
    if (!(await settle(p)) && !(await settle(p))) return [{ name, size, error: 'the strip never drew' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    // The Text size on the page itself: these pages share one storage and open together.
    const text = size[2] ?? 'normal'
    await p.evaluate(`document.documentElement.setAttribute('data-text-size', ${JSON.stringify(text)}); 1`)
    for (const loc of locales) {
      if ((await locale(p, loc)) !== loc) { rows.push({ name, size, loc, error: `the language did not switch to ${loc}` }); continue }
      const at = async (radio) => {
        await p.evaluate(`globalThis.__push(${JSON.stringify({ ...NO_UNKEY, ...radio })}, { txAlarms: [] })`)
        await settle(p)
        return p.evaluate(WORDS)
      }
      const off = await at({})
      for (const [alarm, radio] of UNKEY) {
        const on = await at(radio)
        if (on.none || !off.none) { rows.push({ name, size, loc, alarm, error: on.none ? 'the alarm is not shown' : 'an alarm was up before it' }); continue }
        const heads = alarm === 'both' ? Object.values(on.heads) : [on.heads[alarm]]
        const whole = heads.some((h) => on.painted.startsWith(h)) || on.painted === on.short
        const low = size[0] < 1366 || size[1] < 768
        const why = [!whole && !(low && on.short.startsWith(on.painted)) && `the strip reads ${JSON.stringify(on.painted)} (cell ${on.cell.join('×')} px)`,
          !heads.some((h) => on.read.includes(h) && on.title.includes(h)) && 'the full words are not in the text a screen reader reads and in the hover',
          (await p.evaluate(`document.documentElement.getAttribute('data-text-size')`)) !== text && `the Text size is not ${text}`,
          JSON.stringify(on.place) !== JSON.stringify(off.place) && `the strip moved: ${JSON.stringify(off.place)} → ${JSON.stringify(on.place)}`].filter(Boolean)
        rows.push({ name, size, loc, alarm, why, ...on })
      }
    }
  } finally { await p.close() }
  return rows
}
async function wordsPart() {
  const jobs = SCREENS.flatMap(([name, route]) => WORDS_SIZES.map((size) => [name, route, size]))
  const all = []
  const worker = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) all.push(...await wordsSweep(j[0], j[1], j[2], LOCALES, null)) }
  await Promise.all([worker(), worker(), worker(), worker()])
  for (const r of all) {
    const at = `${r.name} at ${r.size.join('×')} ${r.loc ?? ''}, unkey ${r.alarm ?? ''}`
    if (r.error) { console.error(`alarmcell-probe: ${at}: ${r.error}`); code = 2; continue }
    if (r.why.length) { console.error(`alarmcell-probe: RED ${at} — ${r.why.join('; ')}`); code = code || 1 }
  }
  if (OUT) await writeFile(`${OUT}.words`, JSON.stringify(all, null, 1))
  const ok = all.filter((r) => !r.error)
  console.log(`alarmcell-probe: the unkey alarms' words: ${ok.length} rows (${SCREENS.length} screens × ${WORDS_SIZES.length} sizes × ${LOCALES.length} languages × ${UNKEY.length}), ${ok.filter((r) => r.painted === r.short).length} with the short words, ${ok.filter((r) => r.why.length).length} red`)
  const rows = await wordsSweep('RTTY', 'rtty', [1366, 768], ['en'], WORDS_SPREAD)
  const caught = rows.length === UNKEY.length && rows.every((r) => !r.error && r.why.some((w) => w.startsWith('the strip reads')))
  console.log(`alarmcell-probe: WORDS CONTROL RTTY 1366×768 en, the short words spread out: ${rows.map((r) => r.error ?? r.why.join('; ')).join(' | ')}${caught ? ' (caught)' : ''}`)
  if (!caught) { console.error('alarmcell-probe: WORDS CONTROL FAILED — words past the cell were judged whole; the words check cannot fail'); code = code || 1 }
}

/** The top bar's words on one screen at one size, every language. */
async function laneSweep(name, size, locales, css) {
  const p = await openPage(name, size, '100')
  const rows = []
  const read = async () => {
    for (let i = 0, last = null; i < 160; i++) {
      await sleep(80)
      const m = await p.evaluate(LANE).catch(() => null), k = JSON.stringify(m)
      if (m && k === last) return m
      last = k
    }
    return null
  }
  try {
    if (!(await read())) return [{ name, size, error: 'the top bar never drew' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    await p.evaluate(`document.documentElement.setAttribute('data-text-size', ${JSON.stringify(size[2] ?? 'normal')}); 1`)
    for (const loc of locales) {
      if ((await locale(p, loc)) !== loc) { rows.push({ name, size, loc, error: `the language did not switch to ${loc}` }); continue }
      const at = async (radio) => { await p.evaluate(`globalThis.__push(${JSON.stringify({ ...NO_UNKEY, ...radio })}, { txAlarms: [] })`); return read() }
      const off = await at({})
      for (const [alarm, radio] of UNKEY) {
        const on = await at(radio)
        if (!on || !off || off.chips.length || on.chips.length !== (alarm === 'both' ? 2 : 1)) { rows.push({ name, size, loc, alarm, error: `the bar shows ${on?.chips.length} alarms, and ${off?.chips.length} with none up` }); continue }
        const why = [...on.chips.flatMap((c) => [
          ![...on.heads, on.short, ''].includes(c.painted) && `the bar reads ${JSON.stringify(c.painted)} (room ${on.room} px)`,
          !on.heads.some((h) => c.read.includes(h)) && 'the full words are not in the text a screen reader reads']),
          JSON.stringify(on.place) !== JSON.stringify(off.place) && 'the bar moved'].filter(Boolean)
        rows.push({ name, size, loc, alarm, why, ...on })
      }
    }
  } finally { await p.close() }
  return rows
}
async function lanePart() {
  const jobs = LANE_VIEWS.flatMap((name) => WORDS_SIZES.map((size) => [name, size]))
  const all = []
  const worker = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) all.push(...await laneSweep(j[0], j[1], LOCALES, null)) }
  await Promise.all([worker(), worker(), worker(), worker()])
  for (const r of all) {
    const at = `the top bar, ${r.name} at ${r.size.join('×')} ${r.loc ?? ''}, unkey ${r.alarm ?? ''}`
    if (r.error) { console.error(`alarmcell-probe: ${at}: ${r.error}`); code = 2; continue }
    if (r.why.length) { console.error(`alarmcell-probe: RED ${at} — ${r.why.join('; ')}`); code = code || 1 }
  }
  if (OUT) await writeFile(`${OUT}.lane`, JSON.stringify(all, null, 1))
  const ok = all.filter((r) => !r.error), first = (f) => ok.filter((r) => f(r.chips[0].painted, r)).length
  console.log(`alarmcell-probe: the unkey alarms' words in the top bar: ${ok.length} rows (${LANE_VIEWS.length} screens × ${WORDS_SIZES.length} sizes × ${LOCALES.length} languages × ${UNKEY.length}), the first alarm whole in ${first((p, r) => r.heads.includes(p))}, its short words in ${first((p, r) => p === r.short)}, its flag alone in ${first((p) => p === '')}, ${ok.filter((r) => r.why.length).length} red`)
  const rows = await laneSweep(LANE_VIEWS[0], [1366, 768], ['en'], '.status-chip span{max-width:3em!important;overflow:hidden!important}')
  const caught = rows.length === UNKEY.length && rows.every((r) => !r.error && r.why.some((w) => w.startsWith('the bar reads')))
  console.log(`alarmcell-probe: TOP BAR CONTROL ${LANE_VIEWS[0]} 1366×768 en, the words squeezed: ${rows.map((r) => r.error ?? r.why.join('; ')).join(' | ')}${caught ? ' (caught)' : ''}`)
  if (!caught) { console.error('alarmcell-probe: TOP BAR CONTROL FAILED — cut words were judged whole; the check cannot fail'); code = code || 1 }
}

/** The page an unkey alarm comes up on: how far it scrolls sideways, what a scroll bar takes of its height, every Stop TX. */
const PAGE = `(() => {
  const d = document.documentElement, z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
  const vw = parseFloat(d.style.getPropertyValue('--vw-eff')), vh = parseFloat(d.style.getPropertyValue('--vh-eff'))
  if (!(Math.abs(vw * z - innerWidth) <= 1 && Math.abs(vh * z - innerHeight) <= 1)) return null
  const stop = [...document.querySelectorAll('button')].filter((b) => /^stop tx$/i.test(b.textContent.trim())).map((b) => b.getBoundingClientRect())
    .filter((q) => q.width > 0 && q.height > 0).map((q) => [q.left, q.top, q.width, q.height].map((v) => Math.round(v * 10) / 10))
  return stop.length ? { side: d.scrollWidth - innerWidth, bar: innerHeight - d.clientHeight, stop, alarms: document.querySelectorAll('.shell-bar .status-chip-fitted').length, text: d.getAttribute('data-text-size') } : null
})()`
async function pageSweep(route, size, text, locales, css) {
  const p = await openPage(route, size, '100'), rows = []
  const read = async () => {
    for (let i = 0, last = null; i < 160; i++) {
      await sleep(80)
      const m = await p.evaluate(PAGE).catch(() => null), k = JSON.stringify(m)
      if (m && k === last) return m
      last = k
    }
    return null
  }
  try {
    if (!(await read())) return [{ route, size, text, error: 'no Stop TX was drawn' }]
    if (css) await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    await p.evaluate(`document.documentElement.setAttribute('data-text-size', ${JSON.stringify(text)}); 1`)
    for (const loc of locales) {
      if ((await locale(p, loc)) !== loc) { rows.push({ route, size, text, loc, error: `the language did not switch to ${loc}` }); continue }
      const at = async (radio) => { await p.evaluate(`globalThis.__push(${JSON.stringify({ ...NO_UNKEY, ...radio })}, { txAlarms: [] })`); return read() }
      const off = await at({})
      for (const [alarm, radio] of UNKEY) {
        const on = await at(radio)
        if (!on || !off || off.alarms || on.alarms !== (alarm === 'both' ? 2 : 1) || on.text !== text) { rows.push({ route, size, text, loc, alarm, error: `not the page asked for: ${JSON.stringify({ off, on })}` }); continue }
        const why = [(on.side > 0 || on.bar > 0) && `the page scrolls sideways (${on.side} px past the window, a scroll bar of ${on.bar} px)`,
          JSON.stringify(on.stop) !== JSON.stringify(off.stop) && `Stop TX moved: ${JSON.stringify(off.stop)} → ${JSON.stringify(on.stop)}`].filter(Boolean)
        rows.push({ route, size, text, loc, alarm, why, off, on })
      }
    }
  } finally { await p.close() }
  return rows
}
async function pagePart() {
  const views = ['operate', 'logbook'], sizes = [[780, 438], [FLOOR.w, FLOOR.h]], texts = ['normal', 'large', 'larger']
  const jobs = views.flatMap((v) => sizes.flatMap((size) => texts.map((text) => [v, size, text])))
  const all = []
  const worker = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) all.push(...await pageSweep(...j, LOCALES, null)) }
  await Promise.all([worker(), worker(), worker(), worker()])
  for (const r of all) {
    const at = `the page, ${r.route} at ${r.size.join('×')}, Text size ${r.text}, ${r.loc ?? ''}, unkey ${r.alarm ?? ''}`
    if (r.error) { console.error(`alarmcell-probe: ${at}: ${r.error}`); code = 2; continue }
    if (r.why.length) { console.error(`alarmcell-probe: RED ${at} — ${r.why.join('; ')}`); code = code || 1 }
  }
  if (OUT) await writeFile(`${OUT}.page`, JSON.stringify(all, null, 1))
  const ok = all.filter((r) => !r.error)
  console.log(`alarmcell-probe: the page under an unkey alarm: ${ok.length} rows (${views.length} screens × ${sizes.length} sizes × ${texts.length} Text sizes × ${LOCALES.length} languages × ${UNKEY.length}), ${ok.filter((r) => r.why.length).length} red`)
  const rows = await pageSweep('operate', [780, 438], 'large', ['ru'], '.status-chip-fitted{position:static!important}')
  const caught = rows.some((r) => !r.error && r.why.length === 2)
  console.log(`alarmcell-probe: PAGE CONTROL FT 780×438 ru, Text size large, the full words placed against the page: ${rows.map((r) => r.error ?? (r.why.join('; ') || 'nothing')).join(' | ')}${caught ? ' (caught)' : ''}`)
  if (!caught) { console.error('alarmcell-probe: PAGE CONTROL FAILED — a page that scrolls sideways and lifts Stop TX was judged still; the check cannot fail'); code = code || 1 }
}

const tidy = async () => { await browser.stop(); await server.close(); await rm(cacheDir, { recursive: true, force: true }); await rm(STUB_API, { force: true }) }

let code = 0
try {
  if (WORDS_ONLY) {
    await wordsPart()
    await lanePart()
    await pagePart()
    await tidy()
    process.exit(code)
  }
  // Four pages at a time in the one Chrome: each page is its own target with its own viewport.
  // And each screen and zoom again in English with the first-run nudge up (no callsign yet): it is a row of the window's
  // height above every screen until it is dismissed, so it is the alarm cell's case a new operator meets first.
  const jobs = SCREENS.flatMap(([name, route]) => SCALES.flatMap((scale) => [[name, route, scale, LOCALES, false], [name, route, scale, ['en'], true]]))
  const all = []
  const worker = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) all.push(...await sweep(j[0], j[1], j[2], SIZES, j[3], null, j[4])) }
  await Promise.all([worker(), worker(), worker(), worker()])
  all.sort((a, b) => `${a.name}${a.scale}${a.w}${a.loc}${a.banner}`.localeCompare(`${b.name}${b.scale}${b.w}${b.loc}${b.banner}`))
  for (const r of all) {
    const at = `${r.name} at ${r.w ?? '?'}×${r.h ?? '?'} ${r.scale} % ${r.loc ?? ''}${r.banner ? ' with the first-run nudge up' : ''}`
    if (r.error) { console.error(`alarmcell-probe: ${at}: ${r.error}`); code = 2; continue }
    if (r.moved) { console.error(`alarmcell-probe: RED ${at} — an alarm moved the strip or Stop TX: strip ${r.off.h} → ${r.on.h} px, Stop TX ${JSON.stringify(r.off.stop)} → ${JSON.stringify(r.on.stop)}`); code = code || 1 }
    if (r.hidden) { console.error(`alarmcell-probe: RED ${at} — the alarm's words are not on screen and topmost: ${JSON.stringify(r.on.why)}`); code = code || 1 }
  }
  if (OUT) await writeFile(OUT, JSON.stringify(Object.fromEntries(all.map((r) => [`${r.name} ${r.w}x${r.h} ${r.scale} ${r.loc}${r.banner ? ' nudge' : ''}`, { off: r.off, on: r.on }])), null, 1))
  const ok = all.filter((r) => !r.error)
  console.log(`alarmcell-probe: ${ok.length} rows (${SCREENS.length} screens × ${SCALES.length} zooms × ${SIZES.length} sizes × ${LOCALES.length} languages, and English with the first-run nudge up), ${ok.filter((r) => r.moved).length} moved, ${ok.filter((r) => r.hidden).length} hidden`)
  await wordsPart()
  await lanePart()
  await pagePart()
  // FT'S CONTACT STATES: Stop TX at one place through a whole contact.
  for (const page of CONTACT_PAGES) {
    for (const [layout, temps, textSize] of [['Roster', false], ['Classic', false], ['Roster', true], ['Roster', false, 'larger'], ['Classic', false, 'larger']]) {
      const r = await contactSweep(page, layout, null, temps, textSize)
      if (temps) r.layout = `${layout} with temperatures reported`
      if (textSize) r.layout = `${layout} at Larger text`
      if (r.error) { console.error(`alarmcell-probe: FT ${r.layout} ${r.name}, a contact: ${r.error}`); code = 2; continue }
      console.log(`alarmcell-probe: FT ${r.layout} ${r.name}, a contact: Stop TX moves ${r.moved} px (${r.at.map(([s, [x, y]]) => `${s} ${x},${y}`).join('; ')}); FT scrolls ${r.scroll?.max ?? '?'} px, Stop TX off screen or covered at ${JSON.stringify(r.scroll?.bad ?? r.scroll?.error)}`)
      if (r.moved > 0.5) { console.error(`alarmcell-probe: RED FT ${r.layout} ${r.name} — Stop TX moved ${r.moved} px through a contact`); code = code || 1 }
      if (r.cuts.length) { console.error(`alarmcell-probe: RED FT ${r.layout} ${r.name} — the contact's words are cut: ${r.cuts.join('; ')}`); code = code || 1 }
      if (!r.scroll || r.scroll.error || r.scroll.bad.length) { console.error(`alarmcell-probe: RED FT ${r.layout} ${r.name} — Stop TX is not on screen and topmost at every scroll position: ${JSON.stringify(r.scroll)}`); code = code || 1 }
    }
  }
  {
    const r = await contactSweep(CONTACT_PAGES[CONTACT_CONTROL_PAGE], 'Roster', CONTACT_LOOSE)
    const caught = r && !r.error && r.moved > 0.5
    console.log(`alarmcell-probe: CONTACT CONTROL FT ${CONTACT_PAGES[CONTACT_CONTROL_PAGE][0]}, the state cell loose before the ARM cell: ${r?.error ?? `Stop TX moves ${r.moved} px${caught ? ' (caught)' : ''}`}`)
    if (!caught) { console.error('alarmcell-probe: CONTACT CONTROL FAILED — with the words loose Stop TX did not move; the contact check cannot fail'); code = code || 1 }
  }
  {
    const r = await contactSweep(CONTACT_PAGES[CONTACT_CONTROL_PAGE], 'Roster', CONTACT_CLIPPED)
    const caught = r && !r.error && r.cuts.length > 0
    console.log(`alarmcell-probe: CONTACT CONTROL FT ${CONTACT_PAGES[CONTACT_CONTROL_PAGE][0]}, a cell past the strip's end: ${r?.error ?? (caught ? `cut (caught): ${r.cuts[0]}` : 'judged whole')}`)
    if (!caught) { console.error('alarmcell-probe: CONTACT CONTROL FAILED — clipped words were judged whole; the words check cannot fail'); code = code || 1 }
  }
  // THE ×N COUNTER: drawn whole in every form and language, with Stop TX and Tune whole beside it.
  {
    const want = `×${ATTEMPTS_STEP[2].qso.txCount}`
    let rows = 0, bad = 0
    for (const page of ATTEMPTS_PAGES) {
      for (const layout of ['Full', 'Simple']) {
        for (const r of await attemptsSweep(page, layout, null)) {
          const at = `FT ${r.layout} ${r.name} ${r.loc ?? ''}${r.form ? ` (${r.form})` : ''}`
          if (r.error) { console.error(`alarmcell-probe: ${at}, the ×N counter: ${r.error}`); code = 2; continue }
          rows++
          const why = [r.count !== want && `the counter reads ${JSON.stringify(r.count)}, not ${want}`, r.count === want && r.counter && `the counter is not whole and topmost (${r.counter})`,
            r.stop && `Stop TX is not whole on screen and topmost (${r.stop})`, r.tune && `Tune is not whole on screen and topmost (${r.tune})`, r.cut.length && `cut cells: ${r.cut.join(', ')}`].filter(Boolean)
          if (why.length) { bad++; console.error(`alarmcell-probe: RED ${at} — ${why.join('; ')}`); code = code || 1 }
        }
      }
    }
    console.log(`alarmcell-probe: the ×N counter: ${rows} rows (${ATTEMPTS_PAGES.length} pages × Full and Simple × ${LOCALES.length} languages), ${bad} red`)
    const [r] = (await attemptsSweep(ATTEMPTS_PAGES[1], 'Full', ATTEMPTS_SQUEEZED)).filter((x) => x.loc === 'en' || x.error)
    const caught = r && !r.error && r.count === want && !!r.counter
    console.log(`alarmcell-probe: ATTEMPTS CONTROL FT Full ${ATTEMPTS_PAGES[1][0]}, the counter squeezed to 1ch: ${r?.error ?? (caught ? `${r.counter} (caught)` : r?.count === want ? 'judged whole' : 'no counter drawn')}`)
    if (!caught) { console.error('alarmcell-probe: ATTEMPTS CONTROL FAILED — a squeezed counter was judged whole; the counter check cannot fail'); code = code || 1 }
  }
  // THE CONTROL: the cell's one height taken off must make an alarm move Stop TX somewhere it was measured to.
  let bit = 0
  for (const [name, route, scale, loc, size] of CONTROL) {
    const [r] = await sweep(name, route, scale, [size], [loc], NO_HEIGHT)
    console.log(`alarmcell-probe: CONTROL ${name} ${size.join('×')} ${scale} % ${loc}, the cell's height taken off: ${r?.error ?? `strip ${r.off.h} → ${r.on.h} px, Stop TX ${JSON.stringify(r.off.stop)} → ${JSON.stringify(r.on.stop)}`}`)
    if (r && !r.error && r.moved) bit++
  }
  if (bit === 0) { console.error('alarmcell-probe: CONTROL FAILED — with the cell’s height taken off no alarm moved Stop TX; the check cannot fail'); code = code || 1 }
  {
    const [name, route, scale, loc, size] = REACH_CONTROL
    const [r] = await sweep(name, route, scale, [size], [loc], UNPAINTED)
    const caught = r && !r.error && r.hidden
    console.log(`alarmcell-probe: CONTROL ${name} ${size.join('×')} ${scale} % ${loc}, the words unpainted: ${r?.error ?? (caught ? 'judged hidden at every scroll position (caught)' : 'judged seen')}`)
    if (!caught) { console.error('alarmcell-probe: CONTROL FAILED — unpainted alarm words were judged seen; the reach check cannot fail'); code = code || 1 }
  }
  if (code === 0) console.log(`alarmcell-probe: PASS — a transmitter alarm coming and going leaves every operating screen's TX strip the same height and Stop TX where it was, its words on screen, in all ${LOCALES.length} languages at ${SCALES.join(' and ')} % (${SIZES.map((s) => s.join('×')).join(', ')}); the cell without its height moves Stop TX (control, ${bit} of ${CONTROL.length}); FT's Stop TX stands still through a whole contact in both layouts at ${CONTACT_PAGES.map(([n]) => n).join(', ')}, and moves with the contact's words loose (control)`)
  process.exitCode = code
} finally {
  await tidy()
}
