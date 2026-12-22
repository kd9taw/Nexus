// Phone's transmit strip with a transmitter alarm up, at every Text size, in the real app, in real Chrome:
// `scripts/browser-probe --desktop stripalarm`.
//
// WHY IT EXISTS. The strip's meters took their width before the alarm's words, in em, so it grew with Text size while the
// line did not: at Larger on 1366×768 one alarm's words had 31 px where they had had 77, and two alarms' 8 where they had
// had 50, in every language. scopehead-probe checks the same strip and stayed GREEN: its alarm rows run at Text size Normal
// and from 1280 px up only. So this one runs all three Text sizes, down to 1024×768 and 780×438.
//
// THE MEASURE IS THE EQUAL SHARE. Until the meters were given their words' room, the alarm cell, the readout and the meters
// each grew alike from nothing, and that is the least an alarm's words may have. The probe puts that sharing back on the
// same page (EQUAL, below), reads it, takes it off, and holds the strip to what it read. With no alarm, one and two, at
// rest and keyed at a kilowatt's readings, with VOX on, in all nine languages:
//   (a) an alarm's words are never narrower than at equal shares;
//   (b) the readout shows every item equal shares show while no alarm is up, and under one VOX ON and the transmit frequency;
//   (c) no meter's name, reading or button is drawn over another; each is wholly in the meters' cell or wholly scrolled
//       out of it, and at least one column (SWR and ALC) is in it. The one exception: at Larger under 1100 px, VOX ON beside
//       an alarm leaves no room for a column's words, and there none is drawn;
//   (d) nothing that comes or goes (an alarm, a key, a reading) moves TX On, Tune, Stop TX, VOX, Split or PTT, all of them
//       stand where equal shares have them, and TX On, Tune and Stop TX are topmost;
//   (e) a meter scrolled out is in reach: PROC and the transmit bandwidth beside COMP come into the cell on focus.
// CONTROLS, run every time: the meters given their room first must be caught by (a), columns with no floor by (c), and a
// readout that gives way to an alarm by (b).
//
// STRIPALARM_OUT=<file> writes every row as JSON. Every screen visited must draw: one that never does is a red.
// exit: 0 every check held · 1 a red, or a control that was not caught
import { writeFile } from 'node:fs/promises'
import { BELOW_FLOOR, FHD, FHD_150, FLOOR, MID, QHD, at } from './sizes.mjs'
import { pool, sleep, startApp } from './realapp.mjs'

const LOCALES = (process.env.STRIPALARM_LOCALES ?? 'en,de,es,fr,it,ja,ru,zh,zh-hant').split(',')
const TEXT = ['normal', 'large', 'larger']
const SIZES = [BELOW_FLOOR, at(1024, 768, 100), FHD_150, FLOOR, MID, at(1600, 900, 100), FHD, QHD]

const when = Date.UTC(2026, 11, 21, 14, 22, 33)
const ONE = { id: 1, text: 'The radio did not confirm the unkey', words: 'unkeyLeftUnconfirmed', radioId: 1, radioName: 'IC-7300', atMs: when }
const TWO = { id: 2, text: 'High SWR 3.2:1, transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: when }
const REST = { transmitting: false, rigKeyed: false, smeterDb: 12, txPoW: null, ratedWatts: 1500, catOk: true, paTempC: 41, txEnabled: true, atu: true, filterWidthHz: 500,
  txEmissionMhz: 14.285, vox: false, txBusyReason: null, compLevel: null, comp: null, txProcSwitch: false, txBw: null, txBwSteps: [], amp: null }
const KEYED = { ...REST, transmitting: true, rigKeyed: true, smeterDb: null, txPoW: 1480, txAlc: 1, txAlcZone: 0.5, txSwr: 12.5, swrScaleVerified: true, txCompDb: 24, paTempC: 104 }
const PROC = { compLevel: 0.4, comp: true, txProcSwitch: true, txBw: 'MID', txBwSteps: ['WIDE', 'MID', 'NAR'] }
// An amplifier adds a second temperature, and with the processor's controls a fourth column. Its own row in the cockpit's
// header moves the strip, so it comes last and is not compared for (d).
const AMP = { amp: { family: 'kpa', model: '', linked: true, reason: '', operate: true, temp: 104, tempCelsius: true, alarm: 'none' } }
const STATES = [
  ['at rest', REST, []], ['one alarm', REST, [ONE]], ['two alarms', REST, [ONE, TWO]],
  ['keyed', KEYED, []], ['keyed, one alarm', KEYED, [ONE]], ['keyed, two alarms', KEYED, [ONE, TWO]],
  ['VOX', { ...REST, vox: true }, []], ['VOX, one alarm', { ...REST, vox: true }, [ONE]],
  ['processor', { ...REST, ...PROC }, []], ['processor, keyed, one alarm', { ...KEYED, ...PROC }, [ONE]],
  ['level, keyed, one alarm', { ...KEYED, compLevel: PROC.compLevel, txProcSwitch: false, txBw: null, txBwSteps: [] }, [ONE]],
  ['amplifier, keyed', { ...KEYED, ...PROC, ...AMP }, []], ['amplifier, keyed, one alarm', { ...KEYED, ...PROC, ...AMP }, [ONE]],
]

/** The three cells growing alike from nothing, the meters' columns without a floor: the sharing before this one. (A reading
 *  stays one line, as it is now: on two it made the strip taller, and the three stood 3.5 px lower.) */
const EQUAL = `.cockpit-txstrip-share{display:contents!important}
.cockpit-txstrip .ch-txalarm{flex:1 1 0!important;min-width:4.5em!important}
.cockpit-txstrip .cockpit-txstrip-readout{flex:1 1 0!important;min-width:0!important;max-width:none!important;display:block!important}
.cockpit-txstrip .cockpit-txstrip-meters{flex:1 1 0!important;min-width:0!important;max-width:max-content!important;container-type:normal!important;overflow:visible!important;--txstrip-meters-col-floor:0!important;--txmeter-gap:var(--space-2)!important}`

const STUB = `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { Object.assign(snapshot, top); snapshot.radio = { ...snapshot.radio, ...radio }; const s = { ...snapshot }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }
`

const READ = `(() => {
  const s = document.querySelector('main.board-frame[data-frame="phone"] .cockpit-txstrip')
  if (!s || !document.documentElement.dataset.viewport || !s.getBoundingClientRect().width) return null
  const seen = (e) => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]')
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 2) / 2) }
  const words = s.querySelector('.ch-txalarm-text'), ro = s.querySelector('.cockpit-txstrip-readout'), rb = ro?.getBoundingClientRect()
  const cell = s.querySelector('.cockpit-txstrip-meters'), cb = cell.getBoundingClientRect()
  const parts = [...cell.querySelectorAll('.ph-txmeter-label, .ph-txmeter-value, .ph-txmeter button')].filter((e) => getComputedStyle(e).visibility !== 'hidden').map((e) => ({ t: e.textContent.trim(), r: e.getBoundingClientRect(), cut: e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 }))
  const over = []
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const a = parts[i].r, b = parts[j].r
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) over.push(parts[i].t + ' × ' + parts[j].t)
  }
  const inside = (p) => p.r.left >= cb.left - 0.5 && p.r.right <= cb.right + 0.5
  const main = ['.op-btn.monitor', '.op-btn.tune', '.op-btn.stop'].map((q) => s.querySelector(q))
  const ptt = document.querySelector('.ph-ptt')
  return {
    alarms: s.querySelectorAll('.ch-txalarm-text, .ch-txalarm-queue').length, words: words ? words.clientWidth : null,
    shown: ro && rb.width > 0 ? [...ro.querySelectorAll('.ph-txc-cell')].filter((c) => { const r = c.getBoundingClientRect(); return r.width > 0 && r.top < rb.bottom - 4 && r.right <= rb.right + 1 }).map((c) => c.dataset.txc) : [],
    names: parts.length, cell: Math.round(cb.width * 10) / 10, height: Math.round(s.getBoundingClientRect().height * 2) / 2, widths: [...cell.querySelectorAll('.ph-txmeter')].map((e) => Math.round([...e.children].reduce((n, k) => Math.max(n, k.getBoundingClientRect().right), 0) - e.getBoundingClientRect().left)), over, whole: parts.filter(inside).map((p) => p.t), cut: parts.filter((p) => p.cut || (!inside(p) && p.r.right > cb.left + 0.5 && p.r.left < cb.right - 0.5)).map((p) => p.t),
    controls: [...main, ...s.querySelectorAll('.cockpit-txstrip-extras:not(.cockpit-txstrip-tail) button'), ptt].filter(Boolean).map((e) => box(e).join('/')).join(' '),
    covered: main.filter((e) => { const r = e.getBoundingClientRect(), x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !x || !e.contains(x) }).length,
    dialogs: [...document.querySelectorAll('[role=dialog], dialog[open], .ui-dialog')].filter(seen).length,
  }
})()`

const reds = []
const red = (s) => { reds.push(s); console.log('RED ' + s) }
const rows = []
const app = await startApp(`stripalarm${process.pid}`, { stub: STUB })
const SEEN = Object.fromEntries(['osnSeen', 'osnFiguresSeen', 'osnHeardSeen', 'welcomeSeen', 'movedSeen', 'lookSeen'].map((k) => [`nexus.shell.${k}`, '1']))
const open = (locale, text) => app.openPage('phone', FLOOR, { ...SEEN, 'nexus.features.wizardSeen': '1', 'nexus.firstRunDismissed': '1', 'nexus.locale': locale, 'nexus-ui-scale-mode': '"100"',
  'nexus-text-size': text, 'probe.rigScope': '1', 'probe.radio': JSON.stringify(REST) })
const styled = (p, id, css) => p.evaluate(`(() => { document.getElementById('${id}')?.remove(); if (${JSON.stringify(css)}) { const s = document.createElement('style'); s.id = '${id}'; s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s) } return 1 })()`)

/** The strip once two readings 120 ms apart are the same (settle's rule, at a pace for 2800 rows). */
async function steady(p) {
  let last = null
  for (let i = 0; i < 40; i++) {
    await sleep(120)
    const m = await p.evaluate(READ).catch(() => null)
    const k = m && JSON.stringify(m)
    if (k && k === last) return m
    last = k
  }
  return null
}

/** One window's rows on one page: its reds. */
async function windowRows(p, size, states, tag) {
  const found = []
  await p.resize(size)
  await sleep(900)
  let rest = null
  for (const [name, radio, alarms] of states) {
    await p.evaluate(`globalThis.__push(${JSON.stringify(radio)}, ${JSON.stringify({ txAlarms: alarms })})`)
    await sleep(100)
    const m = await steady(p)
    if (!m || m.alarms !== alarms.length) { found.push(`${name}: ${m ? `${m.alarms} alarm(s) drawn` : 'the strip never drew'}`); continue }
    await styled(p, 'equal', EQUAL)
    const eq = await steady(p)
    await styled(p, 'equal', '')
    if (!eq) { found.push(`${name}: the strip never came to rest at equal shares`); continue }
    rows.push({ tag, size: size.name, state: name, ...m, equal: { words: eq.words, shown: eq.shown, controls: eq.controls } })
    if (alarms.length && m.words < eq.words - 0.5) found.push(`${name}: the alarm's words have ${m.words} px; at equal shares ${eq.words}`)
    const lost = eq.shown.filter((c) => (!alarms.length || c === 'vox' || c === 'freq') && !m.shown.includes(c))
    if (lost.length) found.push(`${name}: the readout lost ${lost.join(', ')}`)
    const bare = !m.names && size.w < 1100 && radio.vox && alarms.length > 0 && tag.endsWith('larger')
    if (m.names < 10 && !bare) found.push(`${name}: ${m.names} names and readings; five meters have ten`)
    for (const o of m.over) found.push(`${name}: overlap ${o}`)
    // From 1600 px of the text's own size a processor and an amplifier together have more columns than the cell: it scrolls
    // there too, but its columns are not whole ones.
    const wide = size.w >= 1600 * { normal: 1, large: 1.12, larger: 1.25 }[tag.split(' ')[1]]
    if (m.cut.length && !(radio.amp && wide)) found.push(`${name}: cut: ${m.cut.join(' · ')}`)
    if (!bare && (!m.whole.includes('SWR') || !m.whole.includes('ALC'))) found.push(`${name}: no whole column of meters in the cell`)
    // At the smallest supported window an alarm leaves two columns, unless the processor's buttons or VOX ON need the room.
    if (alarms.length && size === FLOOR && tag.endsWith(' normal') && !radio.txProcSwitch && !radio.vox && !m.whole.includes('PO')) found.push(`${name}: PO is not in the cell`)
    if (m.covered) found.push(`${name}: ${m.covered} of TX On, Tune and Stop TX covered`)
    if (m.dialogs) found.push(`${name}: a dialog covers the page`)
    rest ??= m
    if (!radio.amp && m.controls !== rest.controls) found.push(`${name}: moved a control: ${rest.controls} -> ${m.controls}`)
    if (radio.txProcSwitch) {
      const out = await p.evaluate(`(() => { const c = document.querySelector('main.board-frame[data-frame="phone"] .cockpit-txstrip-meters'); const b = [...c.querySelectorAll('.ph-txmeter-btn')].filter((x) => !x.disabled)
        const bad = b.filter((x) => { x.focus(); const r = x.getBoundingClientRect(), k = c.getBoundingClientRect(); return document.activeElement !== x || r.left < k.left - 0.5 || r.right > k.right + 0.5 }).map((x) => x.textContent); document.activeElement?.blur(); c.scrollLeft = 0; return b.length ? bad : ['no control beside COMP'] })()`)
      if (out.length) found.push(`${name}: out of reach by keyboard: ${out.join(', ')}`)
    }
  }
  // Where the three stand is what they had: the strip at rest against equal shares, read above.
  const first = rows.find((r) => r.tag === tag && r.size === size.name && r.state === states[0][0])
  const main = (c) => c.split(' ').slice(0, 3).join(' ')
  if (first && main(first.controls) !== main(first.equal.controls)) found.push(`TX On, Tune and Stop TX stand at ${main(first.controls)}; at equal shares ${main(first.equal.controls)}`)
  return found
}

await pool(TEXT.flatMap((text) => LOCALES.map((locale) => async () => {
  const p = await open(locale, text)
  try {
    if (!await app.settle(p, READ, 120)) { red(`${locale} ${text}: Phone never drew`); return }
    await sleep(1500)
    for (const size of SIZES) for (const f of await windowRows(p, size, STATES, `${locale} ${text}`)) red(`${locale} ${text} ${size.name}: ${f}`)
    console.log(`${locale}, text ${text}: ${SIZES.length} windows read`)
  } finally { await p.close() }
})), 4)

for (const [what, css, text, caught] of [
  ['the meters given their room first', '.cockpit-txstrip-share{flex:72 1 17.2em!important}', 'larger', /the alarm's words/],
  ['columns with no floor', '.cockpit-txstrip-meters-laptop{container-type:normal!important;--txstrip-meters-col-floor:0!important}', 'larger', /overlap/],
  ['a readout that gives way to an alarm', '.cockpit-txstrip-share-alarm > .cockpit-txstrip-readout{display:none!important}', 'normal', /alarm.*the readout lost/],
]) {
  const p = await open('en', text)
  try {
    await app.settle(p, READ, 120)
    await styled(p, 'control', css)
    const hit = (await windowRows(p, FLOOR, STATES.slice(0, 6), `control: ${what}`)).filter((f) => caught.test(f))
    console.log(`CONTROL — ${what}: ${hit.length ? `caught (${hit[0]})` : 'NOT caught'}`)
    if (!hit.length) red(`CONTROL: ${what} was not caught`)
  } finally { await p.close() }
}
await app.stop()
if (process.env.STRIPALARM_OUT) await writeFile(process.env.STRIPALARM_OUT, JSON.stringify(rows, null, 1))
console.log(reds.length ? `stripalarm: FAIL — ${reds.length} red` : `stripalarm: PASS — ${rows.length} rows, the controls caught`)
process.exit(reds.length ? 1 : 0)
