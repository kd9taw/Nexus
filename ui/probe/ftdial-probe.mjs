// FT8's dial is large, and nothing pays for it (#682), in real Chrome: `scripts/browser-probe --desktop ftdial`.
//
// The frequency at the top of the FT screen is what an operator looks for first there. It stands in a row that never
// wraps and clips at its right end (radioLine.css), above the transmit strip: so a digit more, or a larger one, can
// push a control off the row, or make the row taller and move Stop TX. jsdom lays nothing out; this is where the
// dial's size is held to the picture. The REAL app (probe/realapp.mjs), on the stock FT board, at each size below:
//   · the dial reads to 10 Hz, at no less than its width class's size (LEAST), its digits whole inside its well;
//   · at the comfort floor and above, in every language (all nine at the floor), no control of the line is cut;
//   · the dial does not set the line's height: with its digits taken out Stop TX stands where it stood. So too at the
//     floor with the Larger text size, where the row is read for height alone (it is wider than the floor holds, dial
//     or not). At 1920×1080 with Larger text the dial has always been the row's tallest: there the line may be no
//     taller than it was with the smaller digits (LARGER_FHD).
//   · while the Moon steers the receiver (MOON), the dial's caption says the Sked frequency and the figure, whole inside
//     the well, and Stop TX and the row's controls stand as they do on the same band without it.
// Under the floor the row cuts controls with any dial, so there the size and the height are read and the cut is not.
//
// THE CONTROLS, run every time: digits planted at 60 px must be caught by the height, and at 45 px on a row that holds
// 28 by the cut; the steered dial's caption at 20 px must be caught by its well or by Stop TX.
//
// exit: 0 pass · 1 a red, or a control not caught · 2 a screen never drew
import { FHD, FLOOR, FLOOR_150, MID, QHD } from './sizes.mjs'
import { ALL_FEATURES, pool, startApp } from './realapp.mjs'

const LANGS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
/** The least size of the digits, in px at the Normal text size, by the line's width class. */
const LEAST = { xs: 26, sm: 26, md: 26, lg: 32, xl: 34, xxl: 34, xxxl: 34 }
const LARGER_FHD = 57.8
/** The radio's own band menu text, as wide as a real one ("20 m · FT8 · 14.0740 · USB"). */
const PLAN = [{ band: '20m', group: 'HF', dialMhz: 14.074, mode: 'USB', label: '20 m · FT8', note: '', tx: true }]
const STUB = ['getBandPlan', 'getLicensedBandPlan'].map((f) => `export async function ${f}(): Promise<any> { return ${JSON.stringify(PLAN)} }`).join('\n')

const READ = `(() => {
  const f = document.querySelector('main.board-frame[data-frame="ft"]')
  const line = [...(f?.querySelectorAll('.radio-line') ?? [])].find((e) => e.getBoundingClientRect().height > 0)
  const val = line?.querySelector('.rl-dial .readout-val')
  if (!val || !document.fonts || document.fonts.status !== 'loaded') return null
  const box = (e) => e.getBoundingClientRect()
  const stop = [...f.querySelectorAll('[data-stop-control="stop-tx"]')].find((b) => box(b).width > 0)
  const cut = []
  for (const row of line.querySelectorAll('.rl-row')) for (const c of row.querySelectorAll('button, select, input, [role="button"]')) {
    if (box(c).width > 0 && box(c).right > box(row).right + 0.5) cut.push(c.getAttribute('aria-label') || c.textContent || c.title)
  }
  const v = box(val), w = box(line.querySelector('.rl-dial')), c = line.querySelector('.rl-dial-clar')
  const capIn = !c || (box(c).left >= w.left - 0.5 && box(c).right <= w.right + 0.5 && box(c).top >= v.bottom - 0.5 && box(c).bottom <= box(line).bottom + 0.5)
  return { cap: c?.textContent ?? '', capIn, lang: document.documentElement.lang, tier: line.dataset.frameTier, text: val.textContent, px: parseFloat(getComputedStyle(val).fontSize), inside: v.left >= w.left - 0.5 && v.right <= w.right + 0.5, line: Math.round(box(line).height * 10) / 10, stop: stop ? Math.round(box(stop).top * 10) / 10 : null, cut }
})()`
const style = (css) => `(() => { document.getElementById('planted')?.remove(); if (${JSON.stringify(css)}) { const s = document.createElement('style'); s.id = 'planted'; s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s) } return 1 })()`
const NO_DIGITS = '.radio-line .rl-dial .readout-val { display: none !important }'
const digits = (px) => `.radio-line .rl-dial .readout-val { font-size: ${px}px !important; line-height: normal !important }`

const CASES = [
  ...LANGS.map((lang) => ({ size: FLOOR, lang, text: 'normal' })),
  ...[MID, FHD, QHD, FLOOR_150].flatMap((size) => ['de', 'ru'].map((lang) => ({ size, lang, text: 'normal' }))),
  ...[FLOOR, FHD].map((size) => ({ size, lang: 'de', text: 'larger' })),
]
/** On 23 cm, the widest dial there is to steer, without the Moon and with it. */
const PLAIN = { dialMhz: 1296.1, band: '23cm', ritHz: 0, xitHz: 0 }
const MOON = { ...PLAIN, moonSteer: { method: 'constant', rxHz: -2212, dialMhz: 1296.097788, state: 'follows' } }
const MOON_CASES = [FLOOR, MID, FHD, QHD].flatMap((size) => (size === FLOOR ? LANGS : ['de', 'ru']).map((lang) => ({ size, lang })))
const app = await startApp('ftdial', { stub: STUB })
const reds = []
let never = 0
let rows = 0
const control = { height: false, cut: false, caption: false }
try {
  try { await fetch(app.origin + '/src/main.tsx') } catch {}
  const jobs = CASES.map(({ size, lang, text }) => async () => {
    const at = `${size.name} ${lang}${text === 'normal' ? '' : `, ${text} text`}`
    const p = await app.openPage('operate', size, { 'nexus.locale': lang, 'nexus-ui-scale-mode': '100', 'nexus-text-size': text, 'nexus.features.v1': ALL_FEATURES })
    try {
      const m = await app.settle(p, READ)
      if (!m) { never++; return `NEVER DREW ${at}` }
      const before = reds.length
      if (m.lang.toLowerCase() !== (lang === 'zh' ? 'zh-hans' : lang)) reds.push(`${at}: the app is in "${m.lang}"`)
      if (!/^\d+\.\d{5}$/.test(m.text)) reds.push(`${at}: the dial reads "${m.text}", not to 10 Hz`)
      if (!m.inside) reds.push(`${at}: the digits stand outside their well`)
      if (text === 'normal' && !(m.px >= LEAST[m.tier])) reds.push(`${at}: the digits are ${m.px} px, and ${LEAST[m.tier]} is the least at "${m.tier}"`)
      if (text === 'normal' && size !== FLOOR_150 && m.cut.length) reds.push(`${at}: cut at the right end: ${m.cut.join(', ')}`)
      await p.evaluate(style(NO_DIGITS))
      const bare = await app.settle(p, READ)
      if (text === 'larger' && size === FHD) {
        if (!(m.line <= LARGER_FHD)) reds.push(`${at}: the line is ${m.line} px high, and ${LARGER_FHD} is the most`)
      } else if (m.stop == null || !bare || bare.stop !== m.stop) reds.push(`${at}: Stop TX stands at ${m.stop} with the digits and at ${bare?.stop} without them`)
      if (size === FLOOR && lang === 'de' && text === 'normal') {
        await p.evaluate(style(digits(60)))
        const tall = await app.settle(p, READ)
        control.height = !!tall && tall.stop !== bare?.stop
        await p.evaluate(style(digits(45)))
        const wide = await app.settle(p, READ)
        control.cut = !!wide && wide.cut.length > 0
      }
      rows++
      return `${reds.length === before ? 'ok  ' : 'RED '} ${at.padEnd(36)} ${m.text} at ${m.px} px ("${m.tier}"), line ${m.line} px, Stop TX at ${m.stop}, cut ${m.cut.length}`
    } finally { await p.close() }
  })
  const moon = MOON_CASES.map(({ size, lang }) => async () => {
    const at = `${size.name} ${lang}, steered by the Moon`
    const open = (radio) => app.openPage('operate', size, { 'nexus.locale': lang, 'nexus-ui-scale-mode': '100', 'nexus-text-size': 'normal', 'nexus.features.v1': ALL_FEATURES, 'probe.radio': JSON.stringify(radio) })
    const [was, p] = [await open(PLAIN), await open(MOON)]
    try {
      const [a, m] = [await app.settle(was, READ), await app.settle(p, READ)]
      if (!a || !m) { never++; return `NEVER DREW ${at}` }
      const before = reds.length
      if (m.text !== '1296.09779' || !m.cap.includes('1296.10000') || !m.cap.includes('-2212')) reds.push(`${at}: the dial reads "${m.text}", its caption "${m.cap}"`)
      if (!m.inside || !m.capIn) reds.push(`${at}: the digits or the caption stand outside the well`)
      if (m.stop == null || m.stop !== a.stop) reds.push(`${at}: Stop TX stands at ${m.stop}, and at ${a.stop} without it`)
      if (m.cut.length > a.cut.length) reds.push(`${at}: cut at the right end: ${m.cut.join(', ')}`)
      if (size === FLOOR && lang === 'de') {
        await p.evaluate(style('.rl-dial .rl-dial-clar { font-size: 20px !important }'))
        const big = await app.settle(p, READ)
        control.caption = !!big && (!big.capIn || big.stop !== a.stop)
      }
      rows++
      return `${reds.length === before ? 'ok  ' : 'RED '} ${at.padEnd(36)} ${m.text} at ${m.px} px ("${m.tier}"), "${m.cap}", line ${m.line} px (${a.line}), Stop TX at ${m.stop}, cut ${m.cut.length} (${a.cut.length})`
    } finally { await was.close(); await p.close() }
  })
  for (const l of await pool([...jobs, ...moon], 3)) console.log(l)
} finally { await app.stop() }
console.log(`CONTROL — digits planted at 60 px make the line taller: ${control.height ? 'caught' : 'NOT caught'}`)
console.log(`CONTROL — digits planted at 45 px push a control off the line: ${control.cut ? 'caught' : 'NOT caught'}`)
console.log(`CONTROL — the steered dial's caption at 20 px: ${control.caption ? 'caught' : 'NOT caught'}`)
for (const r of reds) console.log('RED  ' + r)
if (never) { console.log(`ftdial: ${never} screens never drew`); process.exit(2) }
if (reds.length || rows !== CASES.length + MOON_CASES.length || !control.height || !control.cut || !control.caption) { console.log(`ftdial: RED — ${reds.length} reds, ${rows} of ${CASES.length + MOON_CASES.length} read`); process.exit(1) }
console.log('ftdial: PASS — the dial is large in every language, no control is lost for it, and Stop TX stands where it would without it')
process.exit(0)
