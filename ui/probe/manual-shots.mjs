// The user manual's screenshots: the real app in real Chrome (through realapp.mjs), captured the same way every time.
// Not a probe: it judges nothing, it takes pictures. docs/manual-style-guide.md says what to crop to and how a capture
// becomes a published image (scripts/build-manual-images.py).
//
//   node ui/probe/manual-shots.mjs --list                    the pages it can capture and the files each writes
//   node ui/probe/manual-shots.mjs --page welcome,wizard     capture those pages (default: every page)
//   node ui/probe/manual-shots.mjs --out <dir>               where the PNGs and manifest.json go
//                                                            (default: <tmp>/nexus-manual-shots)
//
// Needs `npm ci` in ui/ and remote/ (Vite, and the Chrome runner in remote/test/browser-runtime.mjs).
//
// What is pinned, so two runs on two machines draw the same screen:
//   size      a 1920x1080 CSS-px window at device pixel ratio 2 — the app's own UI scale resolves to 100 % there, and
//             the run refuses to capture at any other scale;
//   look      Dark theme, English, fresh storage (the app's defaults; realapp.mjs's openPage);
//   clock     every page's clock starts at CLOCK_START in UTC and runs on from there (the top bar's clock, the FT
//             periods), and Math.random is seeded, so the waterfall's noise is the same on every run;
//   data      fixture answers only (FIXTURE_CALLS below, placeholder callsigns; the operator is manual-station.mjs's);
//   network   none: Chrome resolves no host but 127.0.0.1 and blocks https/wss outright, and every page proves it by
//             fetching a public address before it is captured and reading why Chrome refused: over https the block
//             must be the reason (it acts before any lookup), and over plain http, which the block does not name, the
//             failed name lookup must be. Either layer going missing changes its reason and fails the run.
// What is not: animation phase inside the window (a waterfall line, a blinking cursor) is whatever frame the capture
// lands on.
//
// Every page writes `<name>.png` crops; the run writes manifest.json with each crop's box (CSS px; the PNG is twice
// that), the dialog text the wizard and welcome showed, and the pinned state as each page measured it. A crop whose
// element is not on screen is MISSING, and any MISSING makes the run exit 1.
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { STATION } from './manual-station.mjs'
import { startApp, sleep } from './realapp.mjs'

const SIZE = { w: 1920, h: 1080, scale: 2, name: '1920x1080@2' }
const CLOCK_START = Date.UTC(2026, 10, 28, 14, 0, 0) // 14:00:00 UTC, a period boundary
const SEED = 20261128

// ── the pinned clock and noise, installed in every document before any of its own scripts ──
const INIT = `(() => {
  const RealDate = Date, off = ${CLOCK_START} - RealDate.now()
  function FixedDate(...a) {
    if (!new.target) return new RealDate(RealDate.now() + off).toString()
    return a.length ? new RealDate(...a) : new RealDate(RealDate.now() + off)
  }
  FixedDate.prototype = RealDate.prototype
  FixedDate.now = () => RealDate.now() + off
  FixedDate.UTC = RealDate.UTC
  FixedDate.parse = RealDate.parse
  globalThis.Date = FixedDate
  let s = ${SEED} >>> 0
  Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
})()`

// ── fixture: FT decodes and stations, placeholder callsigns only ──
const FIXTURE_CALLS = [
  ['K1ABC', 'FN42', 'United States', -7], ['VE3ABC', 'FN03', 'Canada', -12], ['G0ABC', 'IO91', 'England', -15], ['DL1ABC', 'JO62', 'Fed. Rep. of Germany', -18],
  ['EA4XYZ', 'IN80', 'Spain', -9], ['JA1XYZ', 'PM95', 'Japan', -21], ['PY2ABC', 'GG66', 'Brazil', -14], ['W7XYZ', 'CN87', 'United States', -3],
  ['N5XYZ', 'EM12', 'United States', 2], ['F4XYZ', 'JN18', 'France', -16], ['I2ABC', 'JN45', 'Italy', -11], ['ZL2ABC', 'RE78', 'New Zealand', -22],
]
function ftFixture() {
  const calls = FIXTURE_CALLS
  const base = Math.floor(((CLOCK_START / 1000) % 86400) / 15) - 3
  const decodes = []
  const msgs = (c, g, i) => [`CQ ${c} ${g}`, `CQ DX ${c} ${g}`, `${calls[(i + 3) % calls.length][0]} ${c} ${g}`, `${calls[(i + 5) % calls.length][0]} ${c} -1${i % 10}`, `${calls[(i + 7) % calls.length][0]} ${c} RR73`, `CQ POTA ${c} ${g}`]
  let n = 0
  for (let period = 0; period < 4; period++) {
    for (let i = 0; i < calls.length; i++) {
      if ((i + period) % 3 === 2) continue
      const [c, g, country, snr] = calls[i]
      const m = msgs(c, g, i)[(i + period) % 6]
      const isCq = m.startsWith('CQ')
      decodes.push({ from: c, call: c, snr: snr - (period % 2), dtSec: ((i % 5) - 2) / 10, dt: ((i % 5) - 2) / 10, freqHz: 420 + i * 197, message: m, isCq, directedToMe: false,
        worked: i % 4 === 1, workedBand: i % 8 === 1, country, newDxcc: i === 11, newGrid: i === 6 || i === 3, grid: isCq ? g : null, lotwUser: i % 2 === 0, tier: 'FT8',
        g: period, rv: 0, id: String(++n) })
    }
  }
  const stations = calls.map(([c, g, country, snr], i) => ({ call: c, grid: g, snr, lastHeardSlot: base + 3 - (i % 3), heardCount: 2 + (i % 4), presence: 'active', worked: i % 4 === 1, workedBand: i % 8 === 1,
    country, tier: 'FT8', lotwUser: i % 2 === 0, freqHz: 420 + i * 197 }))
  return { decodes, stations, base }
}
/** Radio and timing fields a live station has, so nothing reads NaN. */
const RADIO_EXTRA = { nextSlotMs: 9000, timeSyncOk: true, clockOffsetMs: 0, rxLevel: 0.35, tuning: false, txWatchdog: false, decodeDepth: 3, qsoRecording: false, txEven: false, txCycleAuto: true, holdTxFreq: false, rigMode: 'USB', rigConfirmed: true, dtSec: 0.1 }
/** The stub's answers: a period of decodes every 15 s (four in all), a waterfall with the fixture stations' tones, a
 *  contact in progress when `manual-shots.qso` is set, and a new install when `manual-shots.fresh` is. */
function stub() {
  const { decodes, stations, base } = ftFixture()
  return `
Object.assign(snapshot.radio, ${JSON.stringify(RADIO_EXTRA)}, { slot: ${base + 3} }); snapshot.mode = 'qso'
snapshot.mycall = ${JSON.stringify(STATION.call)}; snapshot.mygrid = ${JSON.stringify(STATION.grid)}
if (localStorage.getItem('manual-shots.qso') === '1') { snapshot.qso = { state: 'AwaitRr73', dxcall: 'K1ABC', dxgrid: 'FN42', rxReport: -7, running: true, cqRunning: false, txNow: 'K1ABC ${STATION.call} R-07', txCount: 1 }; snapshot.radio.txEnabled = true }
const ALL_DECODES: any[] = ${JSON.stringify(decodes)}; const T0 = Date.now(); let shownG = -1
snapshot.stations = ${JSON.stringify(stations)}
export async function getSnapshot(): Promise<any> { const g = Math.floor((Date.now() - T0) / 15000); if (g !== shownG) { shownG = g; snapshot.recentDecodes = ALL_DECODES.filter((d) => d.g <= g) } return { ...snapshot } }
export async function getSpectrumRow(): Promise<any> {
  const row = Array.from({ length: 512 }, () => 0.22 + 0.06 * Math.random())
  const t = Math.floor(Date.now() / 160)
  for (const [k, f] of ${JSON.stringify(stations.map((s) => s.freqHz))}.entries()) {
    if (Math.floor(Date.now() / 15000 + k) % 3 === 2) continue
    const tone = (t * 7 + k * 13) % 8
    const bin = Math.round(((f + tone * 6.25) / 4000) * 512)
    row[bin] = 0.55 + 0.05 * (k % 5); row[bin + 1] = 0.4
  }
  return { row, loHz: 0, hiHz: 4000, source: 'audio' }
}
export async function getSettings(): Promise<any> { return localStorage.getItem('manual-shots.fresh') === '1' ? { ...settingsFixture, setupWizardSeen: false } : settingsFixture }
`
}

// ── page helpers ──
const ELEMENTS = 'button, [role=button], [role=tab], [role=menuitem], a, label, summary'
/** A real mouse click at the centre of the first visible control whose text (or aria-label) is `text`, else whose text
 *  starts with it. */
async function click(p, text, sel = ELEMENTS) {
  const at = await p.evaluate(`(() => { const want = ${JSON.stringify(text)}; const els = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
    const e = els.find((x) => x.textContent.trim() === want || x.getAttribute('aria-label') === want) ?? els.find((x) => x.textContent.trim().startsWith(want)); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (!at) return false
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
  return true
}
const escape = async (p) => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(500) }
/** Until the page has drawn more than `min` characters of text. */
async function drawn(p, min = 200) {
  for (let i = 0; i < 90; i++) { await sleep(1000); if ((await p.evaluate('document.body.innerText.length').catch(() => 0)) > min) return }
  throw new Error('the page never drew')
}
/** The box of the first element matching `sel`. */
const boxOf = (p, sel) => p.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`)
/** The smallest ancestor of the element whose own text starts with `text` that is at least minW x minH. */
const paneOf = (p, text, minW, minH) => p.evaluate(`(() => { const want = ${JSON.stringify(text)}.toLowerCase(); let e = [...document.querySelectorAll('h1,h2,h3,h4,span,div,button,strong')].find((x) => x.children.length < 3 && x.textContent.trim().toLowerCase().startsWith(want) && x.getBoundingClientRect().width > 0); while (e) { const r = e.getBoundingClientRect(); if (r.width >= ${minW} && r.height >= ${minH}) return { x: r.left, y: r.top, width: r.width, height: r.height }; e = e.parentElement } return null })()`)
const pad = (r, n = 6) => r && { x: Math.max(0, r.x - n), y: Math.max(0, r.y - n), width: Math.min(SIZE.w - Math.max(0, r.x - n), r.width + 2 * n), height: Math.min(SIZE.h - Math.max(0, r.y - n), r.height + 2 * n) }
const dialogText = (p) => p.evaluate(`document.querySelector('.ui-dialog')?.innerText ?? ''`)

// ── the pages: each opens its own window(s) and writes its crops through `crop` ──
const PAGES = {
  operate: {
    about: 'FT8/FT4 as it opens (Roster board), its parts, the Boards menu, and the Classic board',
    files: ['operate-screen', 'shell-top-bar', 'operate-radio-line', 'operate-transmit-strip', 'operate-dock', 'operate-band-activity', 'operate-roster', 'operate-boards-menu', 'operate-classic'],
    async run({ open, crop }) {
      const p = await open('operate')
      await drawn(p); await sleep(52000) // four periods of decodes
      await crop(p, 'operate-screen', { x: 0, y: 0, width: SIZE.w, height: SIZE.h })
      await crop(p, 'shell-top-bar', { x: 0, y: 0, width: SIZE.w, height: 80 })
      const strip = await paneOf(p, 'Stop TX', 1700, 40)
      const dock = await paneOf(p, 'Generate Std Msgs', 1700, 40)
      await crop(p, 'operate-radio-line', strip && { x: 0, y: 80, width: SIZE.w, height: strip.y - 80 - 4 })
      await crop(p, 'operate-transmit-strip', pad(strip))
      await crop(p, 'operate-dock', pad(dock))
      await crop(p, 'operate-band-activity', pad(await paneOf(p, 'Band Activity', 500, 300)))
      await crop(p, 'operate-roster', pad(await paneOf(p, 'Call Roster', 500, 300)))
      await click(p, 'Boards ▾'); await sleep(900)
      const m = await boxOf(p, '.ui-menu')
      await crop(p, 'operate-boards-menu', m && { x: m.x - 330, y: 40, width: Math.min(SIZE.w - (m.x - 330), m.width + 660), height: m.y + m.height - 40 + 10 })
      await escape(p)
      await click(p, 'Classic'); await sleep(2500)
      const strip2 = await paneOf(p, 'Stop TX', 1700, 40), dock2 = await paneOf(p, 'Generate Std Msgs', 1700, 40)
      await crop(p, 'operate-classic', strip2 && dock2 && { x: 0, y: strip2.y + strip2.height + 2, width: SIZE.w, height: dock2.y - (strip2.y + strip2.height) - 4 })
      await p.close()
    },
  },
  'operate-qso': {
    about: 'FT8/FT4 with a contact in progress: the transmit strip and the dock',
    files: ['operate-qso-sequence', 'operate-dock-qso'],
    async run({ open, crop }) {
      const p = await open('operate', { 'manual-shots.qso': '1' })
      await drawn(p); await sleep(50000)
      await crop(p, 'operate-qso-sequence', pad(await paneOf(p, 'Stop TX', 1700, 40)))
      await crop(p, 'operate-dock-qso', pad(await paneOf(p, 'Generate Std Msgs', 1700, 40)))
      await p.close()
    },
  },
  welcome: {
    about: 'the welcome an install that ran the earlier layout sees once',
    files: ['shell-welcome'],
    async run({ open, crop, note }) {
      const p = await open('operate', { 'nexus.features.wizardSeen': '1' })
      await drawn(p); await sleep(4000)
      await click(p, 'Continue'); await sleep(1500)
      await crop(p, 'shell-welcome', pad(await boxOf(p, '.ui-dialog'), 0))
      note('welcomeText', await dialogText(p))
      await p.close()
    },
  },
  wizard: {
    about: 'the setup wizard on a new install, one picture per step',
    files: ['wizard-about-you', 'wizard-look', 'wizard-station', 'wizard-rig', 'wizard-log', 'wizard-layout', 'wizard-finish'],
    async run({ open, crop, note }) {
      // A new install: no storage at all but the theme, and settings that have never seen the wizard.
      const p = await open('operate', { 'manual-shots.fresh': '1' }, { fresh: true })
      await drawn(p, 50); await sleep(5000)
      await p.evaluate('globalThis.__DEFAULT_ARR = true; 1')
      const text = {}
      for (const [i, name] of this.files.entries()) {
        if (i === 0) { await click(p, 'Experienced'); await sleep(500) }
        text[name] = await dialogText(p)
        await crop(p, name, pad(await boxOf(p, '.ui-dialog'), 0))
        if (i < this.files.length - 1 && !(await click(p, 'Next'))) break
        await sleep(1500)
      }
      note('wizard', text)
      await p.close()
    },
  },
}

const { values: args } = parseArgs({ options: { list: { type: 'boolean' }, page: { type: 'string' }, out: { type: 'string' } } })
if (args.list) {
  for (const [name, page] of Object.entries(PAGES)) console.log(`${name.padEnd(12)} ${page.about}\n${' '.repeat(13)}${page.files.map((f) => f + '.png').join(' ')}`)
  process.exit(0)
}
const chosen = args.page ? args.page.split(',').map((s) => s.trim()) : Object.keys(PAGES)
for (const n of chosen) if (!PAGES[n]) { console.error(`manual-shots: no page "${n}" (--list names them)`); process.exit(2) }
const OUT = resolve(args.out ?? join(tmpdir(), 'nexus-manual-shots'))
await mkdir(OUT, { recursive: true })

const manifest = { size: SIZE, clockStart: new Date(CLOCK_START).toISOString(), seed: SEED, pages: {} }
const missing = []
// No host but this machine's, and no TLS or secure socket at all.
const app = await startApp('manualshots', { stub: stub(), switches: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] })
// Why Chrome refused each request, by request: the page itself only ever sees "Failed to fetch".
const NET_CHECK = ['https://example.com/', 'http://example.com/']
const sent = new Map(), refused = new Map()
// A request keeps the address it was sent to: Chrome may upgrade plain http to https and redirect it under the same id.
app.browser.on('Network.requestWillBeSent', (q, sid) => { if (!sent.has(q.requestId) && NET_CHECK.includes(q.request.url)) sent.set(q.requestId, { url: q.request.url, sid }) })
app.browser.on('Network.loadingFailed', (q) => refused.set(q.requestId, q.blockedReason ? 'blocked' : q.errorText))
/** Each check address's refusal reason on this page, or REACHED. */
const reasons = (p) => Object.fromEntries(NET_CHECK.map((u) => {
  const ids = [...sent].filter(([, v]) => v.sid === p.sessionId && v.url === u).map(([id]) => id)
  return [u, ids.length ? ids.map((id) => refused.get(id) ?? 'REACHED').join(',') : 'not sent']
}))
try {
  for (const name of chosen) {
    const rec = manifest.pages[name] = { crops: {}, pinned: [] }
    /** A window on `route` with the app's defaults plus `storage`, its clock and noise pinned before it loads. */
    const open = async (route, storage = {}, { fresh = false } = {}) => {
      const p = await app.openPage(route, SIZE, storage)
      await p.call('Network.enable', {})
      await p.call('Network.setBlockedURLs', { urls: ['https://*', 'wss://*'] })
      await p.call('Page.enable', {}) // without it the script below is accepted and never runs (measured)
      await p.call('Page.addScriptToEvaluateOnNewDocument', { source: INIT })
      await p.call('Emulation.setTimezoneOverride', { timezoneId: 'UTC' })
      await p.call('Emulation.setLocaleOverride', { locale: 'en-US' })
      if (fresh) await p.evaluate(`localStorage.clear(); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('nexus.locale', 'en'); localStorage.setItem('manual-shots.fresh', '1'); 1`)
      await p.call('Page.reload', {})
      await sleep(500)
      return p
    }
    /** What the page actually ran with, checked: a capture at another scale, size or clock is refused. */
    const pinned = async (p) => {
      const m = await p.evaluate(`(async () => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, theme: document.documentElement.getAttribute('data-theme'),
        zoom: getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom').trim(), lang: document.documentElement.lang, now: new Date().toISOString(),
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        network: (await Promise.all(${JSON.stringify(NET_CHECK)}.map((u) => fetch(u, { mode: 'no-cors', cache: 'no-store' }).then(() => 'REACHED ' + u, () => '')))).filter(Boolean).join(' ') || 'none',
        offOrigin: performance.getEntriesByType('resource').map((e) => e.name).filter((u) => !u.startsWith(location.origin) && !u.startsWith('data:') && !u.startsWith('blob:')) }))()`)
      await sleep(300)
      m.refused = reasons(p)
      rec.pinned.push(m)
      const bad = []
      if (m.w !== SIZE.w || m.h !== SIZE.h || m.dpr !== SIZE.scale) bad.push(`window ${m.w}x${m.h}@${m.dpr}`)
      if (m.theme !== 'dark') bad.push(`theme ${m.theme}`)
      if (m.zoom !== '1') bad.push(`UI scale ${m.zoom}`)
      if (m.tz !== 'UTC' || Math.abs(Date.parse(m.now) - CLOCK_START) > 15 * 60_000) bad.push(`clock ${m.now} ${m.tz}`)
      if (m.network !== 'none' || m.offOrigin.length) bad.push(`network: ${m.network} ${m.offOrigin.join(' ')}`)
      if (m.refused[NET_CHECK[0]] !== 'blocked') bad.push(`https not stopped by the block: ${m.refused[NET_CHECK[0]]}`)
      if (m.refused[NET_CHECK[1]] !== 'net::ERR_NAME_NOT_RESOLVED') bad.push(`http not stopped by the resolver: ${m.refused[NET_CHECK[1]]}`)
      if (bad.length) throw new Error(`manual-shots: ${name} did not run pinned: ${bad.join('; ')}`)
    }
    const checked = new WeakSet()
    const crop = async (p, file, r) => {
      if (!checked.has(p)) { await pinned(p); checked.add(p) }
      if (!r || r.width < 4 || r.height < 4) { console.log('MISSING', file, r); missing.push(file); return }
      const { data } = await p.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip: { ...r, scale: 1 } })
      await writeFile(join(OUT, file + '.png'), Buffer.from(data, 'base64'))
      rec.crops[file] = r
      console.log('shot', join(OUT, file + '.png'))
    }
    const note = (k, v) => { rec[k] = v }
    console.log(`── ${name}: ${PAGES[name].about}`)
    await PAGES[name].run({ open, crop, note })
  }
} finally {
  await app.stop()
  await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')
}
console.log(`manual-shots: ${Object.values(manifest.pages).reduce((n, r) => n + Object.keys(r.crops).length, 0)} pictures in ${OUT}` + (missing.length ? `; MISSING ${missing.join(', ')}` : ''))
process.exit(missing.length ? 1 : 0)
