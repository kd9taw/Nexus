// Phone's transmit strip in EVERY state it has, in the real app, in real Chrome: `scripts/browser-probe --desktop stripalarm`.
//
// WHY IT WALKS. The strip cannot hold everything on a laptop's line, and three times a list of chosen states missed the one in
// which something that matters fell out: an alarm's words at a larger Text size, the transmit frequency beside an alarm, and SWR
// itself (a meters cell that had been scrolled stayed scrolled through the next over). So nothing here is chosen: the radio's
// kind × key × VOX × split × alarms, at every window and Text size, on one open page, each state pushed in like a snapshot.
//
// WHAT MUST HOLD, in every state:
//   (a) SWR and ALC: name, bar and reading whole, on the strip and on top;
//   (b) what is on the line is the strip's order (STRIP_GIVES, CockpitTxStrip) less its first n items: what gives way leaves
//       whole and in that order, and nothing is drawn cut, covered or over another thing;
//   (c) nothing that holds a meter can scroll;
//   (d) a key changes nothing: the same items in the same places, the words for who holds the transmitter aside, which only ever
//       take room nobody has; and no reading does (9 W and 1480 W);
//   (e) no state moves TX On, Tune, Stop TX, VOX, Split or PTT, all of them on top; TX On, Tune, Stop TX and PTT stand where
//       equal shares have them;
//   (f) an alarm's words are never narrower than at EQUAL SHARES of the line, never off the window, and its ✕ takes its click;
//   (g) the line is a function of what is on it, not of what was on it before: walked again in another order, each state is the
//       same; and the first item that left would not fit;
//   (h) without its level (every class of it taken off the box) the line may cut a word, and still never SWR or ALC.
//   (i) the words for who holds the transmitter are drawn whole or not at all, whoever holds it (every key the station names on
//       this screen), and where there is no room for them TX On's tooltip still says it (a slot over aside: it says TX is on).
// THEN THE WAY BACK: VOX off, an alarm dismissed, the amplifier, the processor or the rotator gone, the window wider, the Text size
// smaller, the language changed: each puts back what it took, with no other change to help it, and no level is drawn twice on the
// way (no flicker). Neither a reading nor a holder takes the fit again, and the level at a width is the same from either side.
// THEN EVERY WAY SWR ONCE LEFT THE SCREEN, tried one by one: the wheel at rest and then a key, the wheel while keyed, focus and
// scrollIntoView on everything with every box's scrollLeft forced, PROC used in mid-over, the next over, an alarm raised or
// dismissed after that.
// And the first over on a page just opened, at a wide window.
// CONTROLS, run every time: scrolling put back, an item drawn after its turn to leave, a second row of columns with no floor,
// the box given its room before an alarm's words, a line that scrolls when its level is gone, and the holder's words given a rank above PO.
//
// In CI English at five windows and part of a sixth, French and German (the two that fit least) at 1366×768: one to two minutes. STRIPALARM_LONG=1 walks all nine
// languages at nine windows. STRIPALARM_LOCALES, _TEXT and _SIZES (780x438,...) narrow it. STRIPALARM_OUT=<file> writes every row and red.
// exit: 0 every check held · 1 a red, or a control that was not caught
import { writeFile } from 'node:fs/promises'
import { BELOW_FLOOR, FHD, FHD_150, FLOOR, FLOOR_125, MID, QHD, UWQHD, offMatrix } from './sizes.mjs'
import { pool, sleep, startApp } from './realapp.mjs'

const LONG = !!process.env.STRIPALARM_LONG
const list = (v, d) => (process.env[v] ? process.env[v].split(',') : d)
const LOCALES = list('STRIPALARM_LOCALES', LONG ? ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant'] : ['en', 'fr', 'de'])
const TEXT = list('STRIPALARM_TEXT', ['normal', 'large', 'larger'])
const W1600 = offMatrix(1600, 900)
const ALL_SIZES = [BELOW_FLOOR, FLOOR_125, FHD_150, FLOOR, MID, W1600, FHD, QHD, UWQHD]
const SIZES = process.env.STRIPALARM_SIZES ? ALL_SIZES.filter((s) => process.env.STRIPALARM_SIZES.split(',').includes(`${s.w}x${s.h}`)) : LONG ? ALL_SIZES : [BELOW_FLOOR, FLOOR, MID, W1600, FHD]
if (!SIZES.length) throw new Error('STRIPALARM_SIZES names no window of this probe')

const when = Date.UTC(2026, 11, 21, 14, 22, 33)
const ONE = { id: 1, text: 'The radio did not confirm the unkey', words: 'unkeyLeftUnconfirmed', radioId: 1, radioName: 'IC-7300', atMs: when }
const TWO = { id: 2, text: 'High SWR 3.2:1, transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: when }
const REST = { transmitting: false, rigKeyed: false, smeterDb: 12, txPoW: null, txAlc: null, txSwr: null, txCompDb: null, ratedWatts: 1500, catOk: true, catDetail: null, paTempC: 41,
  txEnabled: true, tuning: false, atu: true, filterWidthHz: 500, txEmissionMhz: 14.285, vox: false, txBusyReason: null, splitTxMhz: null, compLevel: null, comp: null, txProcSwitch: false, txBw: null,
  txBwSteps: [], amp: null }
/** Who can hold the transmitter while Phone is up, in the station's own words (Engine `TxOwner::busy_reason`, printed as they come in
 *  every language): the operator's PTT, which a second computer keying by CAT counts as and a satellite pass uses too; Tune; the
 *  Remote microphone; the voice keyer; a program on TCI; a slot over. The last is none of them: the longest one as German would
 *  have it, for the day they are translated. */
const PTT = 'Mic PTT is held — release it first'
const HOLDERS = [{ txBusyReason: PTT }, { txBusyReason: 'Tune carrier is up — stop tuning first', tuning: true }, { txBusyReason: 'The Remote microphone is transmitting — stop it first' },
  { txBusyReason: 'A voice message is transmitting — stop it first' }, { txBusyReason: 'A program on TCI is transmitting — stop it first' },
  { txBusyReason: 'Another transmission is in flight — stop it first', transmitting: true }, { txBusyReason: 'Das Mikrofon der Fernbedienung sendet gerade — bitte zuerst dort stoppen' }]
// A key as the station reports the operator's own PTT: `txBusyReason` is set for every owner of the transmitter, this one too.
const KEY = { rigKeyed: true, smeterDb: null, txPoW: 1480, txAlc: 1, txAlcZone: 0.5, txSwr: 12.5, swrScaleVerified: true, txCompDb: 24, paTempC: 104, txBusyReason: PTT }
const PROC = { compLevel: 0.4, comp: true, txProcSwitch: true, txBw: 'MID', txBwSteps: ['WIDE', 'MID', 'NAR'] }
const AMP = { amp: { family: 'kpa', model: '', linked: true, reason: '', operate: true, temp: 104, tempCelsius: true, alarm: 'none' } }
/** The radios: bare, with a processor level to drag, with PROC and the bandwidth button, and those with an amplifier, whose own
 *  row in the header moves the strip (so it is last, and compared with itself). */
const RIGS = { plain: {}, level: { compLevel: 0.4 }, proc: PROC, amp: { ...PROC, ...AMP } }
const STATES = []
for (const rig of Object.keys(RIGS)) for (const vox of [false, true]) for (const split of [false, true]) for (const al of [0, 1, 2]) for (const tx of [false, true]) {
  STATES.push({ rig, tx, al, name: `${rig}${vox ? ' vox' : ''}${split ? ' split' : ''} a${al}`, alarms: [ONE, TWO].slice(0, al), radio: { ...REST, ...RIGS[rig], ...(tx ? { ...KEY, ...HOLDERS[(STATES.length >> 1) % HOLDERS.length] } : {}), vox, splitTxMhz: split ? 14.295 : null } })
}

/** What leaves the line, first to last (CockpitTxStrip STRIP_GIVES), and the items each takes with it, by their own names. */
const GIVES = [['power'], ['xit'], ['split'], ['mode'], ['bars'], ['TEMP', 'RIG', 'AMP'], ['PO', 'COMP'], ['freq'], ['vox']]

/** The three cells growing alike from nothing, the meters' columns without a floor: the least an alarm's words may have. */
const EQUAL = `.cockpit-txstrip-share{display:contents!important}
.cockpit-txstrip .ch-txalarm{flex:1 1 0!important;min-width:4.5em!important}
.cockpit-txstrip .cockpit-txstrip-readout{flex:1 1 0!important;min-width:0!important;max-width:none!important;display:block!important}
.cockpit-txstrip .cockpit-txstrip-meters{flex:1 1 0!important;min-width:0!important;max-width:max-content!important;container-type:normal!important;overflow:visible!important;--txstrip-meters-col-floor:0!important;--txmeter-gap:var(--space-2)!important}`

const STUB = `import { setLocale } from '../src/i18n'
;(globalThis as any).__setLocale = setLocale
const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { Object.assign(snapshot, top); snapshot.radio = { ...snapshot.radio, ...radio }; const s = { ...snapshot }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }
export async function getSettings(): Promise<any> { return localStorage.getItem('probe.rotor') === '1' ? { ...settingsFixture, rotatorHost: 'localhost:4533' } : settingsFixture }
export async function readRotator(): Promise<any> { return localStorage.getItem('probe.rotor') ? 47 : null }
`

/** The page's own reader, installed once: `__strip.read()` is the strip as it stands, null while it is not drawn. */
const INSTALL = `(() => { if (window.__strip) return 1
  const strip = () => [...document.querySelectorAll('main.board-frame[data-frame="phone"] .cockpit-txstrip')].find((e) => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]'))
  const half = (v) => Math.round(v * 2) / 2
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(half).join('/') }
  const drawn = (e) => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden]')
  const onTop = (e) => { const r = e.getBoundingClientRect(), x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!x && (e.contains(x) || x.contains(e)) }
  // Inside the window, the strip, and every box between that clips.
  const whole = (e) => { const s = strip(), sb = s.getBoundingClientRect(), r = e.getBoundingClientRect()
    if (!r.width || r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < sb.top - 0.5 || r.bottom > sb.bottom + 0.5) return false
    for (let p = e.parentElement; p && p !== s.parentElement; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') { const b = p.getBoundingClientRect(); if (r.left < b.left - 0.75 || r.right > b.right + 0.75) return false }
    return true }
  const see = (e) => drawn(e) && whole(e) && onTop(e)
  const name = (m) => m.querySelector('.ph-txmeter-label').textContent
  const meters = () => [...strip().querySelectorAll('.cockpit-txstrip-meters .ph-txmeter')]
  const swr = () => ['SWR', 'ALC'].every((n) => { const m = meters().find((x) => name(x) === n); return !!m && see(m.querySelector('.ph-txmeter-label')) && [...m.querySelectorAll('.ph-txmeter-track, .ph-txmeter-value, .ph-unavail')].every(see) && !!m.querySelector('.ph-txmeter-value, .ph-unavail') })
  const styled = (css, read) => { const st = document.createElement('style'); st.textContent = css; document.head.append(st); try { return read() } finally { st.remove() } }
  const controls = () => ['.op-btn.monitor', '.op-btn.tune', '.op-btn.stop'].map((q) => strip().querySelector(q)).concat([...document.querySelectorAll('.ph-ptt')].find(drawn))
  const read = () => { const s = strip(); if (!s || !document.documentElement.dataset.viewport) return null
    const items = {}, where = {}, parts = [], m0 = { said: null }
    for (const c of s.querySelectorAll('.cockpit-txstrip-readout .ph-txc-cell')) { const k = c.dataset.txc; items[k] = see(c) ? 1 : drawn(c) ? 0.5 : 0; if (drawn(c)) { where[k] = box(c); parts.push([k, c.getBoundingClientRect()]) } }
    for (const m of meters()) { const k = name(m), all = [...m.children].filter((e) => !e.matches('.ph-txmeter-track')); items[k] = all.every(see) ? 1 : all.some(drawn) ? 0.5 : 0
      for (const e of all) if (drawn(e)) { where[k + ':' + (e.matches('.ph-txmeter-value') ? 'value' : e.textContent.trim())] = box(e); parts.push([k + ' ' + e.textContent.trim(), e.getBoundingClientRect()]) } }
    // (i): each piece of the holder's words is under the line (not shown) or whole on it, its own letters included.
    if ('busy' in items) { const b = s.querySelector('.ph-txc-busy'), end = b.getBoundingClientRect().bottom, on = [...(b.children.length ? b.children : [b])].filter((e) => e === b || e.getBoundingClientRect().top < end - 1)
      items.busy = !on.length ? 0 : on.every((e) => see(e) && e.scrollWidth <= e.clientWidth + 1) ? 1 : 0.5; m0.said = on.map((e) => e.textContent).join('') }
    const over = []
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) { const a = parts[i][1], b = parts[j][1]; if (parts[i][0] === 'busy' && !items.busy || parts[j][0] === 'busy' && !items.busy) continue
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) over.push(parts[i][0] + ' × ' + parts[j][0]) }
    const share = s.querySelector('.cockpit-txstrip-share'), words = s.querySelector('.ch-txalarm-text'), close = s.querySelector('.ch-txalarm-dismiss'), main = controls(), extras = [...s.querySelectorAll('.cockpit-txstrip-extras:not(.cockpit-txstrip-tail) button')]
    const m = { ...m0, tip: main[0]?.title ?? '', alarms: s.querySelectorAll('.ch-txalarm-text, .ch-txalarm-queue').length, fit: share?.dataset.fit ?? null, swr: swr(), items, where, over, bar: half(meters().find((x) => name(x) === 'SWR')?.querySelector('.ph-txmeter-track')?.getBoundingClientRect().width ?? 0),
      words: words ? words.clientWidth : null, wordsOff: !!words && words.getBoundingClientRect().right > innerWidth + 0.5, close: close ? onTop(close) : null,
      main: main.map((e) => (e ? box(e) : 'none')), extras: extras.map(box), covered: [...main, ...extras].filter((e) => !e || !onTop(e)).length,
      scrollers: [s, ...s.querySelectorAll('*')].filter((e) => e.querySelector('.ph-txmeter') && /auto|scroll|hidden/.test(getComputedStyle(e).overflowX) && (e.scrollWidth > e.clientWidth + 1 || e.scrollLeft)).map((e) => e.className.split(' ')[0]),
      cutControls: [...s.querySelectorAll('.ph-txmeter button, .ph-txmeter [tabindex]')].filter((e) => drawn(e) && !(whole(e) && onTop(e))).map((e) => e.textContent.trim() || 'the COMP level'),
      dialogs: [...document.querySelectorAll('[role=dialog], dialog[open], .ui-dialog')].filter(drawn).length }
    // …with everything on the line, as there: what has left would hand its share to the alarm.
    const all = share?.className
    if (share) share.className = all.replace(/ txfit-no-[a-z]+/g, '')
    m.equal = styled(${JSON.stringify(EQUAL)}, () => ({ words: words ? words.clientWidth : null, main: controls().map((e) => (e ? box(e) : 'none')) }))
    if (share) share.className = all
    // (h): the box as if its level had never been taken.
    if (share) { const kept = share.className; share.className = kept.replace(/ txfit-no-[a-z]+/g, ''); m.levelless = swr()
      // (g): the last item that left, back on the line: it must reach past the box.
      const n = Number(m.fit); if (n) { share.className = kept.slice(0, kept.lastIndexOf(' txfit-no-')); const end = share.getBoundingClientRect().right
        m.room = half(end - Math.max(...[...share.querySelectorAll('.ph-txc-cell:not(.ph-txc-busy), .ph-txmeter > *')].filter(drawn).map((e) => e.getBoundingClientRect().right)))
        m.cut = half(share.querySelector('.cockpit-txstrip-readout').getBoundingClientRect().right - share.querySelector('.ph-txcontract').getBoundingClientRect().right) }
      share.className = kept }
    return m }
  const push = (radio, top) => { globalThis.__push(radio, top); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(read()), 12)))) }
  // What an operator, a keyboard and a script can do to a box that scrolls.
  const poke = () => { const s = strip(); for (const e of s.querySelectorAll('.ph-txmeter, .ph-txmeter button, .ph-txmeter [tabindex], .ph-txc-cell')) { e.scrollIntoView({ inline: 'end', block: 'nearest' }); e.focus?.() }
    for (const e of [s, ...s.querySelectorAll('*')]) { e.scrollLeft = 999; e.scrollBy?.(999, 0) } return 1 }
  // Every write of the line's level, and the level each frame drew.
  const log = { writes: 0, frames: [] }
  const watch = () => { const e = strip().querySelector('.cockpit-txstrip-share'); log.mo?.disconnect(); log.mo = new MutationObserver((l) => { log.writes += l.length }); log.mo.observe(e, { attributes: true, attributeFilter: ['data-fit'] })
    if (!log.on) { log.on = true; const f = () => { const v = strip()?.querySelector('.cockpit-txstrip-share')?.dataset.fit; if (v != null && v !== log.frames.at(-1)) log.frames.push(v); requestAnimationFrame(f) }; f() } return 1 }
  const since = () => { const o = { writes: log.writes, frames: [...log.frames] }; log.writes = 0; log.frames.splice(0, log.frames.length - 1); return o }
  window.__strip = { read, push, poke, watch, since, place: () => { const r = strip().querySelector('.cockpit-txstrip-meters').getBoundingClientRect(); return [r.left + Math.max(4, r.width / 2), r.top + r.height / 2] } }
  return 1 })()`

const reds = []
const red = (s) => { reds.push(s); if (reds.length <= 400) console.log('RED ' + s) }
const rows = []
const app = await startApp(`stripalarm${process.pid}`, { stub: STUB })
const SEEN = Object.fromEntries(['osnSeen', 'osnFiguresSeen', 'osnHeardSeen', 'welcomeSeen', 'movedSeen', 'lookSeen'].map((k) => [`nexus.shell.${k}`, '1']))
async function open(locale, text, more = {}) {
  const p = await app.openPage('phone', FLOOR, { ...SEEN, 'nexus.features.wizardSeen': '1', 'nexus.firstRunDismissed': '1', 'nexus.locale': locale, 'nexus-ui-scale-mode': '"100"',
    'nexus-text-size': text, 'probe.rigScope': '1', 'probe.radio': JSON.stringify(REST), ...more })
  if (!await app.settle(p, `${INSTALL} && window.__strip.read()`, 120)) { await p.close(); throw new Error(`${locale} ${text}: Phone never drew`) }
  await sleep(1200)
  return p
}
/** The strip once it stands still: two readings alike, 120 ms apart. */
async function settled(p) {
  let was = '', m = null
  for (let i = 0; i < 40; i++) { await sleep(120); m = await p.evaluate('window.__strip.read()'); const k = JSON.stringify([m?.fit, m?.where]); if (m && k === was) return m; was = k }
  return m
}
/** After a resize the bar above the strip is fitted again, which moves the strip: more than 700 ms on a loaded PC. */
async function still(p) { await sleep(700); await settled(p) }
/** The strip once a state is pushed in: read two frames later, and again where the alarms are not drawn yet. */
async function push(p, radio, alarms) {
  const js = `window.__strip.push(${JSON.stringify(radio)}, ${JSON.stringify({ txAlarms: alarms })})`
  let m = await p.evaluate(js)
  for (let i = 0; i < 5 && (!m || m.alarms !== alarms.length); i++) { await sleep(150); m = await p.evaluate('window.__strip.read()') }
  return m
}

/** What is wrong with one state's line, by itself. */
function faults(m, size) {
  const f = []
  if (!m.swr) f.push('SWR or ALC is not whole on the line')
  if (m.levelless === false) f.push('SWR or ALC is lost when the level is')
  for (const [k, v] of Object.entries(m.items)) if (v === 0.5) f.push(`${k} is cut or covered`)
  for (const o of m.over) f.push(`overlap ${o}`)
  if (m.fit == null) f.push('the line has no fit level')
  else {
    const n = Number(m.fit), gone = new Set(GIVES.slice(0, n).flat())
    for (const [k, v] of Object.entries(m.items)) if (k !== 'busy' && k !== 'SWR' && k !== 'ALC' && (v === 0) !== gone.has(k)) f.push(`out of the order: ${k} is ${v ? 'shown' : 'gone'} at level ${n}`)
    if (n && m.room >= 0 && !(m.cut < 0)) f.push(`level ${n} left out ${GIVES[n - 1].join(' and ')}, which fits`)
  }
  if (m.scrollers.length) f.push(`can scroll: ${m.scrollers.join(', ')}`)
  if (m.cutControls.length) f.push(`a control drawn but cut: ${m.cutControls.join(', ')}`)
  if (m.covered) f.push(`${m.covered} of TX On, Tune, Stop TX, PTT, VOX and Split covered`)
  if (m.dialogs) f.push('a dialog covers the page')
  if (m.words != null) {
    if (m.words < m.equal.words - 0.5) f.push(`the alarm's words have ${m.words} px; at equal shares ${m.equal.words}`)
    if (m.wordsOff) f.push("the alarm's words run off the window")
    // Two alarms at Larger on 780 px: the cell's own floor is short of "+1" and the ✕ there, before this strip as after it.
    if (!m.close && size.w >= 1024) f.push("the alarm's ✕ is covered")
  }
  return f
}
const shown = (m) => JSON.stringify(Object.entries(m.items).filter(([k]) => k !== 'busy'))
const placed = (m) => JSON.stringify(Object.entries(m.where).filter(([k]) => k !== 'busy'))
/** The same things at the same places, to the half px the boxes are rounded to. */
const alike = (a, b) => { const [x, y] = [a, b].map((m) => Object.entries(m.where).filter(([k]) => k !== 'busy'))
  return x.length === y.length && x.every(([k, v], i) => y[i][0] === k && v.split('/').every((n, j) => Math.abs(n - y[i][1].split('/')[j]) < 0.6)) }

/** Every state at one window on one page: its reds. */
async function walk(p, size, tag, states = STATES) {
  const found = [], got = new Map()
  const say = (st, x) => found.push(`${st.name}${st.tx ? ' keyed' : ''}: ${x}`)
  await p.resize(size)
  await still(p)
  const base = {}
  let rest = null
  for (const st of states) {
    const m = await push(p, st.radio, st.alarms)
    if (!m || m.alarms !== st.al) { say(st, m ? `${m.alarms} alarm(s) drawn` : 'the strip never drew'); continue }
    got.set(st, m)
    rows.push({ tag, size: size.name, state: st.name, tx: st.tx, ...m })
    for (const f of faults(m, size)) say(st, f)
    // (e): the plain radio at rest is the rule for every state; the amplifier's row moves the strip down, so it is its own.
    const b = (base[st.rig === 'amp' ? 'amp' : 'other'] ??= m)
    if (m.main.join() !== b.main.join() || m.extras.join() !== b.extras.join()) say(st, `moved a control: ${b.main} ${b.extras} -> ${m.main} ${m.extras}`)
    if (m.main.map((x) => x.split('/')[0]).join() !== m.equal.main.map((x) => x.split('/')[0]).join()) say(st, `TX On, Tune, Stop TX and PTT stand at ${m.main}; at equal shares ${m.equal.main}`)
    // (i)
    if (st.tx && m.items.busy !== 1 && !st.radio.transmitting && m.tip !== st.radio.txBusyReason) say(st, `nothing says who holds the transmitter: no room on the line, and TX On's tooltip is "${m.tip}"`)
    // (d): the state before a key is the one just read.
    if (!st.tx) rest = m
    else if (rest) {
      if (m.fit !== rest.fit || shown(m) !== shown(rest)) say(st, `the key changed the line: level ${rest.fit} -> ${m.fit}, ${shown(rest)} -> ${shown(m)}`)
      else if (!alike(m, rest)) say(st, `the key moved a reading: ${placed(rest)} -> ${placed(m)}`)
    }
  }
  // (d) for every holder in every state: the long walk's; the other takes them in turn.
  if (LONG) for (const st of states.filter((x) => x.tx)) for (const h of HOLDERS) {
    const m = await push(p, { ...st.radio, tuning: false, transmitting: false, ...h }, st.alarms), was = got.get(st)
    if (m && was && (m.fit !== was.fit || !alike(m, was) || m.items.busy === 0.5)) say(st, `"${h.txBusyReason}" changed the line, or is cut`)
  }
  // (d) again, for the readings: a whisper's 9 W and a kilowatt.
  for (const st of states.filter((x) => x.tx && x.rig === 'plain' && x.al < 2)) {
    const low = await push(p, { ...st.radio, txPoW: 9, txSwr: 1.1, txAlc: 0.02, txCompDb: 1, paTempC: 38 }, st.alarms), high = got.get(st)
    if (low && high && (low.fit !== high.fit || !alike(low, high))) say(st, `a reading changed the line: ${placed(high)} -> ${placed(low)}`)
  }
  // (g): the same states in another order (a step of 29 through the list visits each once and never its neighbour).
  if (states === STATES && (LONG || (size === FLOOR && tag.startsWith('en')))) for (let i = 0; i < states.length; i++) {
    const st = states[(i * 29) % states.length], was = got.get(st), m = await push(p, st.radio, st.alarms)
    if (was && m && (m.fit !== was.fit || shown(m) !== shown(was) || !alike(m, was))) say(st, `the line depends on what was on it before: level ${was.fit} -> ${m.fit}`)
  }
  await push(p, REST, [])
  return found
}

/** THE FIRST OVER on a page just opened: the last-over reading comes onto a line that never had one, and moves nothing. Once a page, so at a
 *  wide window, where there is room for it or nearly. */
async function firstOver(p, size) {
  await p.resize(size)
  await still(p)
  const f = []
  let rest = null
  for (const radio of [REST, { ...REST, ...KEY }, REST]) {
    const m = await push(p, radio, [])
    f.push(...faults(m, size))
    if (rest && (m.fit !== rest.fit || !alike(m, rest))) f.push(`moved a reading: ${placed(rest)} -> ${placed(m)}`)
    rest ??= m
  }
  return f.map((x) => `the first over: ${x}`)
}

/** Every way SWR once left the screen, on one page at one window: its reds and how many tries. */
async function paths(p, size) {
  const found = []
  let tries = 0
  await p.resize(size)
  await still(p)
  const wheel = async () => { const [x, y] = await p.evaluate('window.__strip.place()'); await p.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 600, deltaY: 0 }); await sleep(180); return p.evaluate('window.__strip.read()') }
  const poke = async () => { await p.evaluate('window.__strip.poke()'); await sleep(80); return p.evaluate('window.__strip.read()') }
  for (const [rig, extra] of Object.entries(RIGS)) for (const vox of [false, true]) for (const al of [[], [ONE]]) {
    const R = { ...REST, ...extra, vox }, K = { ...R, ...KEY }
    const say = (step, m) => { tries++; if (!m?.swr || m.scrollers.length) found.push(`${rig}${vox ? ' vox' : ''} a${al.length}: ${step}: ${m?.swr ? 'a box scrolled' : 'SWR or ALC is off the line'}`) }
    await push(p, R, al)
    say('the wheel at rest', await wheel())
    say('…then keyed', await push(p, K, al))
    say('the wheel while keyed', await wheel())
    say('focus, scrollIntoView and scrollLeft on everything', await poke())
    say('PROC switched in mid-over', await push(p, { ...K, comp: extra.comp === true ? false : extra.comp }, al))
    await push(p, R, al)
    say('the next over', await push(p, K, al))
    await poke()
    say(al.length ? 'the alarm dismissed after that' : 'an alarm raised after that', await push(p, K, al.length ? [] : [ONE]))
    await p.evaluate('document.activeElement?.blur?.(), 1')
  }
  await push(p, REST, [])
  return { found, tries }
}

/** THE WAY BACK, on one page at one window: what each change took is back when it is undone. */
const undone = {}
async function back(p, size, locale, text) {
  const found = [], js = (x) => p.evaluate(x)
  const look = () => settled(p)
  const other = locale === 'en' ? 'ru' : 'en', small = text === 'larger' ? 'normal' : 'larger'
  const speak = async (l) => { await js(`__setLocale('${l}'), 1`); return put({}) } // the screen is worded again with the next snapshot
  const words = (v) => js(`document.documentElement.setAttribute('data-text-size', '${v}'), 1`)
  const rotor = async (on) => { await js(on ? "localStorage.setItem('probe.rotor', 'live'), 1" : "localStorage.removeItem('probe.rotor'), 1"); await sleep(2300) }
  const put = (radio, al = []) => push(p, { ...REST, ...radio }, al)
  const CHANGES = {
    'VOX off': [() => put({ vox: true }), () => put({})], 'an alarm dismissed': [() => put({}, [ONE]), () => put({})], 'VOX off and an alarm dismissed': [() => put({ vox: true }, [ONE]), () => put({})],
    'the split off': [() => put({ splitTxMhz: 14.295 }), () => put({})], 'the amplifier gone': [() => put(AMP), () => put({})],
    'the rotator gone': [() => rotor(true), () => rotor(false)], 'the window wider': [() => p.resize(size === FLOOR ? BELOW_FLOOR : FLOOR), () => p.resize(size)],
    'the Text size changed back': [() => words(small), () => words(text)], 'the language changed back': [() => speak(other), () => speak(locale)],
    // Its buttons take PO and COMP off the line at a laptop only beside VOX ON.
    'the processor buttons and VOX gone': [() => put({ ...PROC, vox: true }), () => put({})],
  }
  await p.resize(size)
  await still(p)
  await put({})
  const base = await look()
  await js('window.__strip.watch()')
  for (const [name, [go, undo]] of Object.entries(CHANGES)) {
    await js('window.__strip.since()')
    await go()
    const there = await look(), out = await js('window.__strip.since()')
    await undo()
    const m = await look(), home = await js('window.__strip.since()')
    undone[name] = (undone[name] ?? 0) + (there.fit !== base.fit || shown(there) !== shown(base) ? 1 : 0)
    if (m.fit !== base.fit || !alike(m, base)) found.push(`${name}: level ${base.fit} -> ${there.fit} -> ${m.fit}, ${placed(base)} -> ${placed(m)}`)
    for (const [w, f] of [['on the way', out], ['on the way back', home]]) if (new Set(f.frames).size !== f.frames.length) found.push(`${name}: flickers ${w}: levels ${f.frames.join(', ')} drawn`)
  }
  // Neither a reading nor who holds the transmitter takes the fit again.
  for (const vox of [false, true]) {
    await put({ vox })
    await look()
    await js('window.__strip.since()')
    for (const h of HOLDERS) { for (const [w, a, s] of [[5, 0.02, 1], [87, 0.4, 1.4], [1480, 1, 12.5]]) await put({ ...KEY, ...h, vox, txPoW: w, txAlc: a, txSwr: s, paTempC: 30 + (w % 71) }); await put({ vox }) }
    const f = await js('window.__strip.since()')
    if (f.writes) found.push(`readings and holders took the fit again ${f.writes} times`)
  }
  await put({})
  return found
}
/** The level is a function of the width: the same from a wider and from a narrower window, and still once taken. */
async function sweep(p) {
  const found = [], at = {}, step = LONG ? 1 : 6, widths = []
  for (let w = 1290; w <= 1620; w += step) widths.push(w)
  // From the window before it, which may be three times as wide: that change is not the sweep's.
  await p.resize(offMatrix(widths[0], 768))
  await sleep(900)
  await p.evaluate('window.__strip.watch()')
  for (const w of [...widths, ...widths.toReversed()]) {
    await p.resize(offMatrix(w, 768))
    await sleep(90)
    await p.evaluate('window.__strip.since()')
    await sleep(60)
    const { fit, frames } = await p.evaluate("({ fit: document.querySelector('.cockpit-txstrip-share').dataset.fit, frames: window.__strip.since().frames })")
    if (frames.length > 1) found.push(`${w} px: does not come to rest: levels ${frames.join(', ')}`)
    if ((at[w] ??= fit) !== fit) found.push(`${w} px: level ${at[w]} from narrower, ${fit} from wider`)
  }
  if (new Set(Object.values(at)).size < 3) found.push('the sweep crossed fewer than two changes of level')
  return found
}

const t0 = Date.now()
let tried = 0
const page = (name, f) => async () => { let p; try { p = await f.open(); await f.run(p) } catch (e) { red(`${name}: ${e.message}`) } finally { await p?.close() } }
const DEFAULT = !LONG && !process.env.STRIPALARM_LOCALES && !process.env.STRIPALARM_SIZES
/** Not narrowed by hand: only then must every change and both faces of the holder's words have been met. */
const WHOLE = !process.env.STRIPALARM_SIZES && !process.env.STRIPALARM_TEXT
const windows = (locale) => (DEFAULT && locale !== 'en' ? [FLOOR] : SIZES)
const jobs = TEXT.flatMap((text) => LOCALES.map((locale) => page(`${locale} ${text}`, { open: () => open(locale, text), run: async (p) => {
  const wide = [FHD, QHD, W1600][(LOCALES.indexOf(locale) + TEXT.indexOf(text)) % 3]
  for (const f of await firstOver(p, wide)) red(`${locale} ${text} ${wide.name}: ${f}`)
  for (const size of windows(locale)) for (const f of await walk(p, size, `${locale} ${text}`)) red(`${locale} ${text} ${size.name}: ${f}`)
  if (locale === LOCALES[0]) for (const size of SIZES.filter((s) => LONG || s === FLOOR || s === W1600)) { const r = await paths(p, size); tried += r.tries; for (const f of r.found) red(`${locale} ${text} ${size.name}, ${f}`) }
  console.log(`${locale}, text ${text}: ${windows(locale).length} windows walked, ${Math.round((Date.now() - t0) / 1000)} s`)
} })))
// The rotator's readout at the line's end takes about 145 px of it.
const SOME = STATES.filter((s) => s.rig === 'plain' || s.rig === 'amp')
for (const text of TEXT) jobs.push(page(`rotator ${text}`, { open: () => open(LOCALES[0], text, { 'probe.rotor': '1' }), run: async (p) => {
  const has = await p.evaluate(`!!document.querySelector('.cockpit-txstrip-tail')?.textContent`)
  if (!has) red(`rotator ${text}: no rotator is drawn at the strip's end`)
  for (const f of await firstOver(p, FHD)) red(`rotator, ${text} ${FHD.name}: ${f}`)
  for (const size of SIZES.filter((s) => LONG ? s.w >= 1366 : s === FLOOR || s === FHD)) for (const f of (await walk(p, size, `rotator ${text}`, SOME)).filter((x) => size !== FLOOR || !x.includes('✕'))) red(`rotator, ${text} ${size.name}: ${f}`)
} }))
// The holder's words are drawn where the line has room to spare: with everything on it, beyond 1920 px.
if (DEFAULT) jobs.push(page('a wide window', { open: () => open('en', 'normal'), run: async (p) => { for (const f of await walk(p, QHD, 'wide normal', SOME)) red(`en normal ${QHD.name}: ${f}`) } }))
const TURNS = LONG ? LOCALES.flatMap((l) => TEXT.map((t) => [l, t])) : TEXT.map((t, i) => [LOCALES[i % LOCALES.length], t])
for (const [locale, text] of TURNS) jobs.push(page(`the way back, ${locale} ${text}`, { open: () => open(locale, text), run: async (p) => {
  for (const size of SIZES.filter((s) => LONG ? s.w >= 1280 : s === FLOOR || s === W1600)) for (const f of await back(p, size, locale, text)) red(`${locale} ${text} ${size.name}, ${f}`)
  if (locale === LOCALES[0]) for (const f of await sweep(p)) red(`${locale} ${text}, ${f}`)
} }))
await pool(jobs, 5)
if (WHOLE) for (const [w, f] of [['drawn', (r) => r.items.busy === 1], ['left off', (r) => r.items.busy === 0]]) if (!rows.some((r) => r.tx && f(r))) red(`no state had the holder's words ${w}, so (i) proves nothing`)
if (WHOLE) for (const [name, n] of Object.entries(undone)) if (!n) red(`the way back: "${name}" took nothing off the line at any window, so it proves nothing`)

const PLAIN = STATES.filter((s) => s.rig === 'plain')
const planted = [
  ['scrolling put back', '.cockpit-txstrip-share{overflow-x:auto!important}.cockpit-txstrip-share .ph-txmeter{display:flex!important}.cockpit-txstrip-meters{flex-shrink:0!important}', 'normal', /off the line/, async (p) => (await paths(p, FLOOR)).found],
  ['an item drawn after its turn to leave', ".cockpit-txstrip-share .ph-txc-cell[data-txc='mode']{display:inline-flex!important}", 'normal', /mode is (shown|cut)/, (p) => walk(p, FLOOR, 'control', PLAIN)],
  ['columns with no floor', '.cockpit-txstrip-meters-words{min-width:0!important;--txstrip-meters-col-floor:0!important}', 'normal', /overlap|cut|SWR/, (p) => walk(p, FLOOR, 'control', PLAIN)],
  ["the box given its room before an alarm's words", '.cockpit-txstrip-share{flex:72 1 17.2em!important}', 'normal', /the alarm's words/, (p) => walk(p, FLOOR, 'control', PLAIN)],
  ["the holder's words given a rank above PO", '.cockpit-txstrip-share .ph-txc-busy{flex:none!important;width:auto!important;contain:none!important;flex-wrap:nowrap!important}', 'normal', /the key (changed|moved)/, (p) => walk(p, FLOOR, 'control', PLAIN)],
  ['a readout that never shrinks, without its level', '.cockpit-txstrip-share .cockpit-txstrip-readout{flex:none!important}', 'larger', /lost when the level is/, (p) => walk(p, FLOOR, 'control', PLAIN)],
]
await pool(planted.map(([what, css, text, caught, run]) => page(`CONTROL: ${what}`, { open: () => open('en', text), run: async (p) => {
  await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.append(s); return 1 })()`)
  const hit = (await run(p)).filter((f) => caught.test(f))
  console.log(`CONTROL — ${what}: ${hit.length ? `caught (${hit[0]})` : 'NOT caught'}`)
  if (!hit.length) red(`CONTROL: ${what} was not caught`)
} })), 5)
await app.stop()
if (process.env.STRIPALARM_OUT) await writeFile(process.env.STRIPALARM_OUT, JSON.stringify({ reds, rows }))
const n = rows.filter((r) => r.tag !== 'control').length
console.log(`stripalarm: ${reds.length ? `FAIL — ${reds.length} red` : 'PASS'}: ${n} states walked, ${tried} tries at scrolling SWR away, ${planted.length} controls, ${Math.round((Date.now() - t0) / 1000)} s`)
process.exit(reds.length ? 1 : 0)
