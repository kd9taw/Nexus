// The update banner beside the transmit controls, in the real app in real Chrome: `scripts/browser-probe --desktop updatebanner`.
//
// THE GUARANTEE. With the update banner up, every stop control and every transmit surface (`TX_AVOID`,
// src/features/txSurfaces.ts: the TX strip, the TX dock and its keep row, FT's QSO strip, SSTV's transmit bar, the top
// bar's cluster and every `data-stop-control`) is as clear and as pressable as without it.
//
// WHY. The banner stood in the window's bottom-right corner whatever was there: at 1366×768 it covered the whole of the
// RTTY, PSK, JTTY and SSTV docks' Stop, in every language, and at 1920×1080 SSTV's. A real click on Stop pressed the banner.
//
// WHAT IS MEASURED, on every screen that draws a stop control, and on Needed and Settings (the shell's own transmit row), in all nine
// languages, at 1366×768, 1920×1080, 1024×700 and 1366×768 at 175 % (780×438), in three states of the banner: Install,
// Install refused while the radio transmits (the radio, and the RTTY, PSK, JTTY and SSTV docks, really in that state),
// and the long warning while this computer drives a station:
//   1. the banner's box meets no transmit surface's box, and it is on top at no point of any stop control;
//   2. it is whole inside the window and is drawn, except where the window has no room for it (then it is not drawn:
//      allowed only below the comfort floor and never on Settings, where the operator goes for an update; named in the output);
//   3. in English, while transmitting: a REAL click on Stop TX and on the dock's Stop reaches the station command, and
//      a real click on the dock's Send reaches Send;
//   4. in English: the same as 1 at every scroll position of the page, read in the scroll's own frame;
//   5. in English: nine pop-ups in each corner beside the banner cover no transmit control, and not the banner.
// Then: the first visit of a screen with the banner up (FT, then SSTV and RTTY), and the app's own zoom at its ends
// (65 % at 1366×768, 175 % at 2560×1440).
//
// THE CONTROL: the banner forced back to its bare corner on RTTY at 1366×768. The probe must see it over Stop; if it
// does not, the check cannot fail and the probe says so instead of passing. And for the real clicks, on SSTV: the banner laid
// over Send, over Stop, and a Send that takes no click; each must lose exactly that click.
//
// NOT MEASURED HERE, AND REAL: SSTV's dock buttons move when sending starts. Its progress bar appears to the right of Send and
// Stop and pushes both some 150 to 240 px left, and they go back when the picture ends, so a press aimed at Stop before the
// picture started can land on the progress bar. This probe clicks while the picture is on the air and nothing moves; a green
// here says nothing about that jump.
//
// PROBE_SCREENS, PROBE_LOCALES, PROBE_SIZES (comma lists; a size by the start of its name) narrow a local run.
// PROBE_SHOTS=<dir> saves RTTY, PSK, JTTY, SSTV and Phone at each size there, in English.
//
// exit: 0 every row clear · 1 a red, or a control that could not fail · 2 a page never drew
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BELOW_FLOOR, FHD, FLOOR, QHD, atOrAboveFloor, offMatrix } from './sizes.mjs'
import { UI, pool, sleep, startApp } from './realapp.mjs'

const list = (v, all) => (process.env[v] ? process.env[v].split(',') : all)
const LOCALES = list('PROBE_LOCALES', ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant'])
const SCREENS = list('PROBE_SCREENS', ['operate', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'chat', 'aprs', 'sats', 'needed', 'settings'])
const SIZES = [FLOOR, FHD, offMatrix(1024, 700), BELOW_FLOOR].filter((s) => list('PROBE_SIZES', ['']).some((n) => s.name.startsWith(n)))
const ZOOMED = process.env.PROBE_SIZES ? [] : [[FLOOR, '65'], [QHD, '175']]
const SHOTS = process.env.PROBE_SHOTS
const DOCKS = ['rtty', 'psk', 'jtty', 'sstv']
const RADIO = { phone: { dialMhz: 14.25, sideband: 'USB', operatingMode: 'USB' }, cw: { dialMhz: 14.03, sideband: 'USB', operatingMode: 'CW' } }
const SEEN = Object.fromEntries(['nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen'].map((k) => [k, '1']))

const surfacesSrc = await readFile(join(UI, 'src', 'features', 'txSurfaces.ts'), 'utf8')
const SURFACES = /export const TX_SURFACES = '([^']+)'/.exec(surfacesSrc)?.[1]
if (!SURFACES || !/export const TX_AVOID = `\$\{TX_SURFACES\}, \$\{STOP_CONTROL\}`/.test(surfacesSrc)) {
  console.error('updatebanner-probe: could not read TX_AVOID (TX_SURFACES and STOP_CONTROL) from src/features/txSurfaces.ts')
  process.exit(1)
}
const TX_AVOID = `${SURFACES}, [data-stop-control]`

const STUB = `
const W = globalThis as any
const T0 = Math.floor(Date.now() / 1000)
const count = (k: string) => { W.__stops = { ...W.__stops, [k]: (W.__stops?.[k] ?? 0) + 1 } }
export async function getSnapshot(): Promise<any> { return { ...snapshot, radio: { ...snapshot.radio, ...(W.__tx ? { transmitting: true, txEnabled: true } : {}) } } }
export async function getRttyState(): Promise<any> { return { ...rtty, sending: !!W.__tx } }
export async function getPskState(): Promise<any> { return { ...psk, sending: !!W.__tx } }
export async function getJttyState(): Promise<any> { return W.__tx ? { ...jtty, tx: { refusal: null, txHz: 1500, serial: 1, sending: true, live: false, left: 3, pending: 'CQ CQ TEST', notice: null } } : jtty }
export async function getSstvState(): Promise<any> { return { ...sstv, sending: !!W.__tx, txMode: W.__tx ? 'Scottie 1' : null, txTotalSecs: W.__tx ? 110 : 0 } }
// A stop answers what the reads answer: the stand-in stays on the air until \`__tx\` goes down. When the stops answered an idle
// state, the next poll put it back on the air a moment later, and SSTV's progress bar, which stands beside Send and Stop only
// while a picture goes out, moved both by some 200 px between the reading of Send's place and the click on it.
export async function haltTx(): Promise<any> { count('stop-tx'); return getSnapshot() }
export async function rttyStop(): Promise<any> { count('esc-stop'); return getRttyState() }
export async function pskStop(): Promise<any> { count('esc-stop'); return getPskState() }
export async function jttyStop(): Promise<any> { count('esc-stop'); return getJttyState() }
export async function sstvStop(): Promise<any> { count('sstv-stop'); return getSstvState() }
export async function updateRoute(): Promise<any> { return { selfUpdate: true, downloadPage: 'https://x.invalid/' } }
export async function updateInstallBlock(): Promise<any> { return W.__tx ? 'Transmitting — finish the over first' : null }
export async function clientStatus(): Promise<any> { return W.__client ?? null }
export async function prepareUpdateInstall(): Promise<any> { return new Promise(() => {}) }
export async function getSatTrackStatus(): Promise<any> {
  if (!location.hash.startsWith('#sats')) return null
  return { name: 'ISS (ZARYA)', state: 'tracking', mode: 'rotor+doppler', dopplerDownlink: true, dopplerUplink: true, uplinkOffer: 'none', uplinkOfferMap: null, uplinkRadio: 'IC-9700', uplinkRadioId: 1,
    azDeg: 182, elDeg: 58, aosAzDeg: 100, maxElDeg: 62, satAzDeg: 183, satElDeg: 58, rangeKm: 812, rangeRateKmS: -5.4, downlinkHz: 437800000, uplinkHz: 145990000, downlinkShiftHz: -2310, uplinkShiftHz: 770,
    transponder: null, transponderIndex: null, inverting: false, offsetHz: 0, halfWidthHz: 0, elementAgeDays: 1.2, elementEpochUnix: T0 - 100000, aosUnix: T0 - 300, losUnix: T0 + 1200 }
}
`
// The updater the banner reads: an update found, and downloaded with its percentage (the longest ready line).
const UPDATER = `window.__TAURI__ = { updater: { check: async () => ({ available: true, version: '1.27.0-beta.1',
  download: async (cb) => { cb({ event: 'Started', data: { contentLength: 100 } }); cb({ event: 'Progress', data: { chunkLength: 100 } }) },
  install: () => new Promise(() => {}), close: async () => {} }) } }`

const STATES = [
  { name: 'install', tx: false, client: null, ready: `!document.querySelector('.update-install')?.disabled && !document.querySelector('.update-confirm')` },
  { name: 'transmitting', tx: true, client: null, ready: `document.querySelector('.update-install')?.disabled && !document.querySelector('.update-confirm')` },
  { name: 'held', tx: false, client: { stationBuild: '1.26.3' }, ready: `!!document.querySelector('.update-confirm')` },
]

const HELPERS = `
  const boxOf = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] }
  const meet = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5
  const nameOf = (e) => (e.getAttribute('data-stop-control') ? e.getAttribute('data-stop-control') + ' ' : '') + (e.getAttribute('aria-label') || (e.matches('button') && e.textContent) || e.className).trim().slice(0, 34)
  const drawn = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  // What an ancestor's scroller has scrolled out of sight is covered by nothing: a surface counts by its part on screen.
  const seen = (e) => { let b = boxOf(e); for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const c = getComputedStyle(p); if (c.overflowX === 'visible' && c.overflowY === 'visible') continue; const q = boxOf(p); b = [Math.max(b[0], q[0]), Math.max(b[1], q[1]), Math.min(b[2], q[2]), Math.min(b[3], q[3])] } return b[2] > b[0] && b[3] > b[1] ? b : null }
  const surfaces = () => [...document.querySelectorAll(${JSON.stringify(TX_AVOID)})].filter(drawn).map((e) => [e, seen(e)]).filter(([, b]) => b)
  const banner = () => { const b = document.querySelector('.update-banner'); return b && getComputedStyle(b).visibility !== 'hidden' && drawn(b) ? b : null }
  const covered = () => {
    const b = banner(); if (!b) return []
    const at = boxOf(b), out = new Set()
    for (const [e, box] of surfaces()) if (meet(at, box)) out.add(nameOf(e))
    for (const e of document.querySelectorAll('[data-stop-control]')) { if (!drawn(e)) continue; const q = boxOf(e); let n = 0
      for (let i = 0; i < 9; i++) for (let j = 0; j < 5; j++) if (document.elementFromPoint(q[0] + (q[2] - q[0]) * (.05 + .1125 * i), q[1] + (q[3] - q[1]) * (.1 + .2 * j))?.closest('.update-banner')) n++
      if (n) out.add(nameOf(e) + ' hit ' + Math.round(n / 45 * 100) + '%') }
    return [...out]
  }`

/** The banner, what it covers, and what it now stands over that is no transmit surface (reported, never a red). */
const MEASURE = `(() => { ${HELPERS}
  const el = document.querySelector('.update-banner'); if (!el || !drawn(el)) return null
  const b = banner(), at = boxOf(el)
  const over = b ? [...new Set([...document.querySelectorAll('button, input, select, textarea, [role="button"]')].filter((e) => !el.contains(e) && drawn(e)).filter((e) => { const q = seen(e); return q && meet(at, q) }).map(nameOf))] : []
  return { lang: document.documentElement.lang, at: at.map(Math.round), shown: !!b, inside: at[0] >= -0.5 && at[1] >= -0.5 && at[2] <= innerWidth + 0.5 && at[3] <= innerHeight + 0.5,
    stops: [...document.querySelectorAll('[data-stop-control]')].filter(drawn).length, dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].filter(drawn).length, covered: covered(), over }
})()`

/** Every scroller that holds a transmit surface, walked end to end, read in the scroll's own frame, before any
 *  handler of the page's has run. */
const SCROLL_WALK = `(async () => { ${HELPERS}
  const bad = new Set(); let steps = 0
  const scrollers = new Set()
  for (const [e] of surfaces()) for (let p = e.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) scrollers.add(p)
  for (const s of scrollers) { const was = s.scrollTop, max = s.scrollHeight - s.clientHeight
    for (let i = 0; i <= 12; i++) { s.scrollTop = max * i / 12; steps++; for (const c of covered()) bad.add(c + ' at scroll ' + Math.round(s.scrollTop)); await new Promise((r) => requestAnimationFrame(() => r())) ; for (const c of covered()) bad.add(c + ' after scroll ' + Math.round(s.scrollTop)) }
    s.scrollTop = was }
  return { steps, bad: [...bad] }
})()`

const TOASTS = (corner) => `(async () => { ${HELPERS}
  const T = await import('/src/toast.ts'); (await import('/src/features/popupCorner.ts')).setPopupCorner(${JSON.stringify(corner)})
  const ids = []; for (let i = 0; i < 9; i++) ids.push(T.pushToast('Toast ' + i + ': W1AW is calling you on 20m at -05 dB', 'info', 0, { action: () => {}, actionLabel: 'Work' }))
  await new Promise((r) => setTimeout(r, 700))
  const vp = document.querySelector('.ui-toast-viewport'), v = boxOf(vp), aside = vp.hasAttribute('data-step-aside')
  const ts = aside ? [] : [...vp.querySelectorAll('.ui-toast')].map(boxOf).map((t) => [t[0], Math.max(t[1], v[1]), t[2], Math.min(t[3], v[3])]).filter((t) => t[3] > t[1])
  const bad = new Set(); const b = banner()
  for (const [e, q] of surfaces()) if (ts.some((t) => meet(t, q))) bad.add(nameOf(e))
  if (b && ts.some((t) => meet(t, boxOf(b)))) bad.add('the update banner')
  const out = { corner: vp.dataset.corner, column: v.map(Math.round), shown: ts.length, aside, bad: [...bad], banner: covered() }
  for (const id of ids) T.dismissToast(id)
  await new Promise((r) => setTimeout(r, 250))
  return out
})()`

const app = await startApp('updatebanner', { stub: STUB })
let red = 0, undrawn = 0, rows = 0, clicks = 0, noRoom = 0
let control = null
const planted = []
const stoodOver = new Map()
const say = (faults, at, m) => { rows++; if (faults.length) { red++; console.log(`RED  ${at}: ${JSON.stringify(m)}\n     ${faults.join('\n     ')}`) } }

async function until(p, expr, ms) {
  for (let t = 0; t < ms; t += 200) { if (await p.evaluate(expr).catch(() => false)) return true; await sleep(200) }
  return false
}
/** A page on `screen` with the banner up. */
async function open(screen, size, scale = 'auto') {
  const p = await app.openPage('probe-hold', size)
  await p.call('Page.enable', {})
  await p.call('Page.addScriptToEvaluateOnNewDocument', { source: UPDATER })
  const ls = { ...SEEN, 'nexus.workspace': screen === 'chat' ? 'msg' : 'dx', 'nexus-ui-scale-mode': scale, ...(RADIO[screen] ? { 'probe.radio': JSON.stringify(RADIO[screen]) } : {}) }
  await p.evaluate(`${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; localStorage.removeItem('nexus.view'); location.hash = '#${screen}'; 1`)
  await p.call('Page.reload', {})
  if (!(await until(p, `!!document.querySelector('.update-install') && [...document.querySelectorAll('[data-stop-control]')].some((b) => b.getBoundingClientRect().width > 1)`, 90000))) {
    undrawn++
    console.log(`NOT DRAWN ${screen} ${size.name}: ${JSON.stringify(await p.evaluate('document.body.innerText.slice(0, 200)').catch(() => null))}`)
    await p.close()
    return null
  }
  await sleep(1000)
  return p
}
const setState = async (p, s) => { await p.evaluate(`window.__tx = ${s.tx}; window.__client = ${JSON.stringify(s.client)}; 1`); return until(p, s.ready, 20000) }
const setLocale = (p, loc) => p.evaluate(`import('/src/i18n/index.ts').then((m) => { m.setLocale(${JSON.stringify(loc)}); return m.getLocale() })`)

/** MEASURE until two reads a few frames apart agree: `app.settle`'s rule at this probe's pace (it reads some 1500 rows,
 *  and a language or a state is laid out within a frame or two of its change). */
async function settled(p) {
  let last = null
  for (let i = 0; i < 80; i++) {
    await sleep(90)
    const m = await p.evaluate(MEASURE).catch(() => null)
    const k = m && JSON.stringify(m)
    if (k && k === last) return m
    last = k
  }
  return last ? JSON.parse(last) : null
}

async function row(p, at, size) {
  const m = await settled(p)
  if (!m) { undrawn++; console.log(`NOT DRAWN ${at}: no banner`); return null }
  const faults = m.covered.map((c) => `the banner covers ${c}`)
  if (!m.inside) faults.push(`the banner is not whole inside the window (${m.at})`)
  if (!m.stops) faults.push('no stop control on the page: nothing was tested')
  if (m.dialogs) faults.push('a dialog covers the page')
  if (!m.shown) { noRoom++; console.log(`no room  ${at}: the banner is not drawn`); if (atOrAboveFloor(size)) faults.push('no room for the banner at the comfort floor or above'); if (at.startsWith('settings ')) faults.push('no room for the banner on Settings') }
  for (const o of m.over) stoodOver.set(o, [...(stoodOver.get(o) ?? []), at])
  say(faults, at, m)
  return m
}

/** A real click at the centre of `sel`: where, whether it was disabled, what the click landed on (`on`), and how far the
 *  control had moved from the place read when the button was let go (`moved`, px). A click that missed is never tried again. */
async function press(p, sel) {
  const at = await p.evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.getBoundingClientRect().width > 0); if (!e) return null; const q = e.getBoundingClientRect(); window.__on = null; window.__pressed = null
    window.addEventListener('pointerdown', (ev) => { window.__on = ev.target }, { capture: true, once: true })
    window.addEventListener('pointerup', () => { const r = e.getBoundingClientRect(); window.__pressed = Math.round(Math.hypot(r.left - q.left, r.top - q.top)) }, { capture: true, once: true })
    return { x: q.left + q.width / 2, y: q.top + q.height / 2, off: e.disabled === true, inside: q.top >= 0 && q.bottom <= innerHeight } })()`)
  if (!at) return null
  for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 })
  await sleep(200)
  return { ...at, ...(await p.evaluate(`({ on: window.__on && (window.__on.closest('.update-banner') ? 'the update banner' : window.__on.className || window.__on.tagName), moved: window.__pressed })`)) }
}

const why = (hit) => `it landed on ${hit.on}${hit.moved ? `, the control had moved ${hit.moved} px` : ''}${hit.off ? ', it was disabled' : ''}`

async function realClicks(p, screen, at, tell = say) {
  const marks = ['stop-tx', ...(screen === 'sstv' ? ['sstv-stop'] : DOCKS.includes(screen) ? ['esc-stop'] : [])]
  for (const mark of marks) {
    await until(p, `[...document.querySelectorAll('[data-stop-control="${mark}"]')].some((e) => e.getBoundingClientRect().width > 0 && !e.disabled)`, 8000)
    await p.evaluate('window.__stops = {}; 1')
    const hit = await press(p, `[data-stop-control="${mark}"]`)
    const got = await p.evaluate(`window.__stops[${JSON.stringify(mark)}] ?? 0`)
    // Satellites and the sub-floor windows draw no Stop TX in some states: only a drawn one is held to the click.
    if (!hit) { if (mark !== 'stop-tx') tell([`no ${mark} on the page`], `${at} click`, null); continue }
    clicks++
    tell(got >= 1 ? [] : [`a real click on ${mark} at ${Math.round(hit.x)},${Math.round(hit.y)} reached no stop command: ${why(hit)}`], `${at} click ${mark}`, hit)
  }
  // Send: only that the click lands on it (what it sends needs a text typed first), so it is enabled for the click and
  // the click is taken before the app sees it.
  const armed = await p.evaluate(`(() => { ${HELPERS}
    const e = [...document.querySelectorAll('.cockpit-txdock button, .sstv-tx-bar button')].filter(drawn).find((b) => /^send\\b/i.test((b.textContent || '').trim())); if (!e) return false
    e.setAttribute('data-probe-send', ''); e.__was = e.disabled; e.disabled = false; window.__sent = 0
    window.__take = (ev) => { if (ev.isTrusted && ev.target.closest('[data-probe-send]')) window.__sent++; ev.stopImmediatePropagation(); ev.preventDefault() }
    window.addEventListener('click', window.__take, true); return true })()`)
  if (armed) {
    const hit = await press(p, '[data-probe-send]')
    const got = await p.evaluate(`(() => { window.removeEventListener('click', window.__take, true); const e = document.querySelector('[data-probe-send]'); if (e) { e.disabled = e.__was; e.removeAttribute('data-probe-send') } return window.__sent })()`)
    clicks++
    tell(got === 1 ? [] : [`a real click on Send did not reach it: ${why(hit)}`], `${at} click Send`, hit)
  }
  return armed
}

const sends = new Set()
try {
  try { await fetch(app.origin + '/src/main.tsx') } catch {}
  const jobs = SCREENS.map((screen) => async () => {
    const p = await open(screen, SIZES[0])
    if (!p) return
    try {
      for (const s of STATES) {
        if (!(await setState(p, s))) { undrawn++; console.log(`NOT DRAWN ${screen}: the banner never reached "${s.name}"`); continue }
        for (const size of SIZES) {
          await p.resize(size)
          await sleep(500)
          for (const loc of LOCALES) {
            const now = await setLocale(p, loc)
            if (now !== loc) throw new Error(`the language did not switch to ${loc}`)
            const at = `${screen} ${size.name} ${loc} ${s.name}`
            const m = await row(p, at, size)
            if (!m || loc !== 'en') continue
            if (SHOTS && ['rtty', 'psk', 'jtty', 'sstv', 'phone'].includes(screen) && s.name !== 'held') {
              const shot = await p.call('Page.captureScreenshot', { format: 'png' })
              await writeFile(join(SHOTS, `${screen}-${size.w}x${size.h}-${s.name}.png`), Buffer.from(shot.data, 'base64'))
            }
            if (s.name === 'transmitting') { if (await realClicks(p, screen, at)) sends.add(screen) }
            const walk = await p.evaluate(SCROLL_WALK)
            say(walk.bad.map((c) => `the banner covers ${c}`), `${at} scrolled`, walk)
            if (s.name === 'install') for (const corner of ['bottom-right', 'bottom-left', 'top-right', 'top-left']) {
              const t = await p.evaluate(TOASTS(corner))
              say([...t.bad.map((c) => `a pop-up covers ${c}`), ...t.banner.map((c) => `the banner covers ${c}`)], `${at} nine pop-ups ${corner}`, t)
            }
          }
          await setLocale(p, 'en')
        }
      }
      if (screen === 'rtty' && SIZES[0] === FLOOR) {
        await setState(p, STATES[0]); await p.resize(FLOOR); await sleep(500)
        await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.update-banner { bottom: 12px !important; visibility: visible !important }'; document.head.appendChild(s); return 1 })()`)
        const m = await app.settle(p, MEASURE, 20, 120)
        control = m?.covered.some((c) => /^esc-stop.*hit 100%/.test(c)) === true
      }
    } finally { await p.close() }
  })
  for (const [size, scale] of ZOOMED) for (const screen of ['phone', 'cw', ...DOCKS]) jobs.push(async () => {
    const p = await open(screen, size, scale)
    if (!p) return
    try {
      for (const s of STATES) if (await setState(p, s)) for (const loc of LOCALES.filter((l) => l === 'en' || l === 'de')) { await setLocale(p, loc); await row(p, `${screen} ${size.name} at ${scale}% ${loc} ${s.name}`, size) }
    } finally { await p.close() }
  })
  // THE CLICKS' OWN CONTROLS, on SSTV: the banner laid over Send, then over Stop, then a Send that takes no click. Each
  // must be seen as exactly that lost click, and with nothing planted none may be lost.
  if (SCREENS.includes('sstv')) jobs.push(async () => {
    const p = await open('sstv', FLOOR)
    if (!p) return
    try {
      if (!(await setState(p, STATES[1]))) { undrawn++; console.log('NOT DRAWN sstv: the click controls had no picture on the air'); return }
      await settled(p)
      const over = (sel) => `(() => { const q = document.querySelector('${sel}').getBoundingClientRect(); return '.update-banner { position: fixed !important; inset: auto !important; visibility: visible !important; left: ' + (q.left - 20) + 'px !important; top: ' + (q.top - 10) + 'px !important; width: ' + (q.width + 40) + 'px !important; height: ' + (q.height + 20) + 'px !important; overflow: hidden !important }' })()`
      for (const [name, css, want] of [
        ['nothing planted', `''`, []],
        ['the banner over Send', over('.sstv-tx-send'), ['Send']],
        ['the banner over Stop', over('.sstv-tx-stop'), ['sstv-stop']],
        ['a dead Send', `'.sstv-tx-send { pointer-events: none !important }'`, ['Send']],
      ]) {
        await p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'planted'; s.textContent = ${css}; document.head.appendChild(s); return 1 })()`)
        const lost = []
        await realClicks(p, 'sstv', name, (faults, at) => { if (faults.length) { lost.push(at.split(' click ')[1]); console.log(`planted  ${name}: ${faults[0]}`) } })
        await p.evaluate(`document.getElementById('planted').remove(); 1`)
        planted.push([name, JSON.stringify(lost) === JSON.stringify(want), lost])
      }
    } finally { await p.close() }
  })
  // A FIRST VISIT WITH THE BANNER UP: the new screen's dock is mounted after the banner was placed.
  if (SCREENS.includes('operate') && SCREENS.includes('sstv')) for (const then of ['SSTV', 'RTTY']) jobs.push(async () => {
    const p = await open('operate', FLOOR)
    if (!p) return
    try {
      const went = await p.evaluate(`(() => { const b = [...document.querySelectorAll('.shell-sections > .shell-section')].find((x) => x.textContent.trim() === ${JSON.stringify(then)}); b?.click(); return !!b })()`)
      if (!went || !(await until(p, `[...document.querySelectorAll('[data-stop-control="${then === 'SSTV' ? 'sstv-stop' : 'esc-stop'}"]')].some((e) => e.getBoundingClientRect().width > 0)`, 15000))) { undrawn++; console.log(`NOT DRAWN operate → ${then}`); return }
      await row(p, `operate → ${then} ${FLOOR.name} en install`, FLOOR)
    } finally { await p.close() }
  })
  await pool(jobs, Number(process.env.PROBE_JOBS ?? 3))
} finally {
  await app.stop()
}

for (const [what, at] of [...stoodOver].sort((a, b) => b[1].length - a[1].length).slice(0, 40)) console.log(`stands over  ${what}: ${at.length} rows, first ${at[0]}`)
console.log(`updatebanner: ${rows} rows, ${red} red, ${undrawn} not drawn, ${noRoom} with no room, ${clicks} real clicks, Send clicked on ${[...sends].join(' ') || 'none'}`)
if (control === false) console.log('RED  the control: the banner forced back to its corner was not caught over Stop, so this check cannot fail')
if (control) console.log('control ok: the banner in its bare corner is caught over RTTY’s Stop')
const blind = planted.filter(([, ok]) => !ok)
for (const [name, , lost] of blind) console.log(`RED  the control: with ${name} the real clicks lost were [${lost}], so the click check cannot be believed`)
if (planted.length === 4 && !blind.length) console.log('control ok: the banner over Send, the banner over Stop and a dead Send each lose exactly that click, and nothing planted loses none')
process.exitCode = undrawn ? 2 : red || control === false || blind.length ? 1 : 0
