// THE DECODE WINDOWS' OWN TEXT SIZE AND BOLD (#764), in the real app in real Chrome: `scripts/browser-probe --desktop decodetext`.
//
// Band Activity and Rx Frequency on FT's Classic, Roster and Simple boards at 1366×768 and 1920×1080, as they come and
// with a board of the operator's own at 130 % and at 160 % bold (Classic also at 80 and 110 %), over made-up decodes of
// every length (a free text, compound calls, contest exchanges, 37 characters), held here:
//   IN LINE   the time, the report, DT, the frequency and the message each stand in one line down the whole list;
//   WHOLE     at a size of its own no message is cut, no row is taller than its box and none lies over the next, the
//             list does not scroll sideways, and the message's letters are the factor times their size;
//   FOLLOWS   the newest row is in view after each period, and right after the size changes;
//   THE ROW   a real double-click on a row works the station of that row;
//   THE FRAME TX On/Off, Tune and Stop TX stand where they stood with nothing set, Stop TX topmost;
//   300 ROWS  a period added to a full list at 160 % draws in at most twice the time the standard size takes, plus 50 ms
//             (a ceiling; that only the new rows are built is counted in OperateDecodes.renderCost.test.tsx);
//   BY HAND   Arrange, Band Activity's ⚙, three times larger, Bold, Done: that list alone changes, and a reload keeps it.
// CONTROLS: a message held to one line, and columns left at their standard width, must be caught.
import { startApp, sleep } from './realapp.mjs'
import { FHD, FLOOR } from './sizes.mjs'

const LONGEST = '<PA9XYZ/P> <G0ABC/P> R 590003 IO91NPA' // 37 characters
const M = [
  ['K1ABC', 'CQ K1ABC FN42', { isCq: true }], ['W9XYZ', 'K1ABC W9XYZ -12', { worked: true }], ['G0ABC', 'CQ DX G0ABC IO91', { isCq: true, lotwUser: true }],
  ['PA9XYZ', LONGEST, {}], ['DL1ABC', 'Q0ABC DL1ABC -07', { directedToMe: true }], ['JA1XYZ', 'TNX BOB 73 GL', {}], ['PJ4/K1ABC', 'CQ PJ4/K1ABC', { isCq: true }],
  ['K1ABC', 'W9XYZ K1ABC R 579 MA', {}], ['KH1/KH7Z', 'K1ABC RR73; W9XYZ <KH1/KH7Z> -08', {}], ['VE3ABC', 'W1XYZ/R VE3ABC/R R FN03', {}],
]
const period = (k, n = 12) => Array.from({ length: n }, (_, i) => { const [from, message, o] = M[(i + k) % M.length]
  return { from, message, snr: 8 - ((i * 5) % 29), dtSec: ((i % 5) - 2) / 10, freqHz: i % 3 === 1 ? 1500 : 320 + i * 170, isCq: false, directedToMe: false, worked: false, country: 'Fed. Rep. of Germany', tier: 'FT8', rv: 0, ...o } })
const STUB = `
const __subs: any[] = []
const __worked: string[] = []
;(globalThis as any).__worked = () => __worked.splice(0)
;(globalThis as any).__push = (top: any) => { const { radio, ...rest } = top; Object.assign(snapshot, rest); Object.assign(snapshot.radio, radio); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }
export async function callStation(call: string): Promise<any> { __worked.push(call); return { ...snapshot, radio: { ...snapshot.radio } } }
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.zoomResetDone',
  'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.firstRunDismissed'].map((k) => [k, '1']))
const FT = `document.querySelector('main.board-frame[data-frame=ft]')`
const READ = `(() => { const ft = ${FT}, box = (e) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map((n) => Math.round(n * 2) / 2).join() }
  const list = (w) => { const s = ft.querySelector('[data-widget="' + w + '"] .od-scroll'); if (!s) return null
    const rows = [...s.querySelectorAll('.decode-row')], bad = new Set()
    const at = (sel, side) => new Set(rows.map((r) => Math.round(r.querySelector(sel).getBoundingClientRect()[side]))).size
    for (const [sel, side] of [['.decode-utc', 'left'], ['.decode-snr', 'right'], ['.decode-dt', 'left'], ['.decode-hz', 'right'], ['.decode-msg', 'left']]) if (at(sel, side) !== 1) bad.add(sel + ' stands in ' + at(sel, side) + ' lines')
    for (const sel of ['.decode-utc', '.decode-snr', '.decode-dt']) if (rows.some((r) => { const c = r.querySelector(sel), g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect().width > c.getBoundingClientRect().width + 1 })) bad.add(sel + ' runs out of its column')
    rows.forEach((r, i) => { const m = r.querySelector('.decode-msg'), q = m.getBoundingClientRect(), rr = r.getBoundingClientRect(), g = document.createRange()
      g.selectNodeContents(m.querySelector('.decode-msg-text') ?? [...m.childNodes].find((n) => n.nodeType === 3)); const t = g.getBoundingClientRect()
      if (t.right > q.right + 1 || t.bottom > rr.bottom + 1 || t.top < rr.top - 1) bad.add('CUT ' + g.toString())
      if (rows[i + 1] && rows[i + 1].getBoundingClientRect().top < rr.bottom - 0.5) bad.add('a row lies over the next') })
    if (s.scrollWidth > s.clientWidth) bad.add('it scrolls sideways')
    const c = rows[0] && getComputedStyle(rows[0].querySelector('.decode-msg'))
    return { rows: rows.length, bad: [...bad], px: c && parseFloat(c.fontSize), light: rows.filter((r) => Number(getComputedStyle(r.querySelector('.decode-msg')).fontWeight) < 700).length, behind: Math.round(s.scrollHeight - s.clientHeight - s.scrollTop) } }
  const tx = Object.fromEntries([...ft.querySelectorAll('.op-btn')].filter((e) => e.getBoundingClientRect().width).slice(0, 5).map((e) => [e.textContent.trim(), box(e)]))
  const stop = ft.querySelector('.op-btn.stop'), q = stop.getBoundingClientRect(), top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
  return { bandActivity: list('bandActivity'), rxfreq: list('rxfreq'), tx, stopTop: stop.contains(top), over: top?.className, dialog: [...document.querySelectorAll('[role=dialog]')].some((e) => e.getBoundingClientRect().width > 0) } })()`

const app = await startApp('decodetext', { stub: STUB })
const reds = []
const say = (ok, what) => { if (!ok) reds.push(what); console.log(`${ok ? 'ok ' : 'RED'} ${what}`) }
let boards = null

async function open(size, name, text) {
  const base = boards?.[name]
  const own = text && { ...base, id: 'mytext', name: 'My board', settings: { ...base.settings, ...Object.fromEntries(['bandActivity', 'rxfreq'].map((w) => [w, { ...base.settings?.[w], ...text }])) } }
  const p = await app.openPage('operate', size, { ...SEEN, ...(base ? { 'nexus.boards.place': JSON.stringify({ v: 1, places: { ft: own ? own.id : base.id } }) } : {}),
    ...(own ? { 'nexus.boards.library': JSON.stringify({ v: 2, homes: { ft: { boards: [own] } } }) } : {}) })
  p.drawn = async () => { for (let i = 0; i < 160; i++) { await sleep(250); if (await p.evaluate(`!!(${FT}?.querySelector('.operate-decodes') && ${FT}.querySelector('.op-btn.stop') && globalThis.__push)`).catch(() => false)) return } throw new Error(`${name} never drew at ${size.name}`) }
  await p.drawn()
  p.hear = async (k, n) => { await p.evaluate(`globalThis.__push(${JSON.stringify({ recentDecodes: period(k, n), radio: { slot: 100 + k, rxOffsetHz: 1500 } })})`); await sleep(350) }
  p.read = () => p.evaluate(READ)
  p.press = async (at, n = 1) => { for (const [type, more] of [['mouseMoved', {}], ['mousePressed', { button: 'left', clickCount: n }], ['mouseReleased', { button: 'left', clickCount: n }]]) await p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...more }) }
  /** A real press on the middle of the element `expr` names. */
  p.click = async (expr) => { const at = await p.evaluate(`(() => { const e = ${expr}; if (!e) return null; const q = e.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`); if (!at) throw new Error(`nothing to press: ${expr}`); await p.press(at); await sleep(350) }
  return p
}
const faults = (m) => ['bandActivity', 'rxfreq'].flatMap((w) => (m[w] ? m[w].bad.map((b) => `${w}: ${b}`) : [`${w}: not drawn`]))

try {
  const first = await open(FHD)
  boards = await first.evaluate(`import('/src/features/widgets/ft/ftBoards.tsx').then((m) => JSON.parse(JSON.stringify({ Classic: m.FT_CLASSIC_BOARD, Roster: m.FT_ROSTER_BOARD, Simple: m.FT_SIMPLE_BOARD })))`)
  await first.close()

  for (const size of [FLOOR, FHD]) for (const name of Object.keys(boards)) {
    let was = null
    for (const text of [null, { textScale: 1.3 }, { textScale: 1.6, bold: true }, ...(name === 'Classic' ? [{ textScale: 0.8 }, { textScale: 1.1 }] : [])]) {
      const tag = `${name} at ${size.name}, ${text ? `${Math.round(text.textScale * 100)} %${text.bold ? ' bold' : ''}` : 'as it comes'}`
      const p = await open(size, name, text)
      let behind = 0
      for (let k = 0; k < 4; k++) { await p.hear(k); const m = await p.read(); behind = Math.max(behind, m.bandActivity.behind, m.rxfreq.behind) }
      const m = await p.read()
      was ??= m
      say(!m.dialog && m.bandActivity.rows > 40 && m.rxfreq.rows > 10, `${tag}: both lists are drawn, nothing over them`)
      say(behind <= 1, `${tag}: the newest row stays in view (${behind} px behind)`)
      const wrong = faults(m).filter((b) => text || !b.includes('CUT'))
      say(wrong.length === 0, `${tag}: in line and whole${wrong.length ? `: ${wrong.join('; ')}` : ''}`)
      say(JSON.stringify(m.tx) === JSON.stringify(was.tx) && m.stopTop, `${tag}: the transmit strip stands where it stood (${Object.keys(m.tx).filter((k) => m.tx[k] !== was.tx[k]).map((k) => `${k} ${was.tx[k]} -> ${m.tx[k]}`).join('; ') || 'nothing moved'}), Stop TX ${m.stopTop ? 'on top' : `under ${m.over}`}`)
      for (const w of ['bandActivity', 'rxfreq']) say(Math.abs(m[w].px - was[w].px * (text?.textScale ?? 1)) < 0.1 && (text?.bold ? m[w].light === 0 : m[w].light === was[w].light), `${tag}: ${w}'s messages are ${m[w].px} px, ${m[w].light} of ${m[w].rows} not bold`)
      if (text?.bold) {
        // A real double-click, on the first whole row in view and on the last.
        for (const end of ['at(0)', 'at(-1)']) {
          const at = await p.evaluate(`(() => { const s = ${FT}.querySelector('[data-widget=bandActivity] .od-scroll'), b = s.getBoundingClientRect(); const r = [...s.querySelectorAll('.decode-row')].filter((e) => { const q = e.getBoundingClientRect(); return q.top >= b.top - 1 && q.bottom <= b.bottom + 1 }).${end}; const q = r.querySelector('.decode-msg').getBoundingClientRect(); return { x: q.left + 30, y: q.top + q.height / 2, says: r.querySelector('.decode-msg-text').textContent } })()`)
          await p.press(at, 1); await p.press(at, 2); await sleep(600)
          const worked = await p.evaluate('globalThis.__worked()')
          say(worked.length === 1 && worked[0] === M.find(([, t]) => t === at.says)?.[0], `${tag}: a double-click on "${at.says}" works ${worked.join(', ') || 'nobody'}`)
        }
        if (size === FLOOR && name === 'Classic') for (const [what, css] of [['a message held to one line', '.decode-msg-text{white-space:nowrap!important}'], ['columns at their standard width', '.decode-row{grid-template-columns:auto 52px 34px 38px 42px minmax(0,1fr) auto!important}']]) {
          await p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'plant'; s.textContent = ${JSON.stringify(css)}; document.head.append(s); return 1 })()`); await sleep(200)
          say(faults(await p.read()).length > 0, `CONTROL: ${what} is caught`)
          await p.evaluate(`document.getElementById('plant').remove()`)
        }
      }
      await p.close()
    }
  }

  // 300 ROWS: 25 periods of 12, then ten more, each timed to the frame after it is drawn.
  const cost = {}
  for (const text of [null, { textScale: 1.6, bold: true }]) {
    const p = await open(FHD, 'Classic', text)
    for (let k = 0; k < 26; k++) await p.hear(k)
    const ms = []
    for (let k = 26; k < 36; k++) ms.push(await p.evaluate(`new Promise((done) => { const t = performance.now(); globalThis.__push(${JSON.stringify({ recentDecodes: period(k), radio: { slot: 100 + k } })}); requestAnimationFrame(() => setTimeout(() => done(performance.now() - t))) })`))
    cost[text ? 'large' : 'standard'] = { rows: (await p.read()).bandActivity.rows, ms: ms.sort((a, b) => a - b)[5] }
    await p.close()
  }
  say(cost.large.rows === 300 && cost.large.ms <= cost.standard.ms * 2 + 50, `300 rows: a period takes ${Math.round(cost.standard.ms)} ms as it comes, ${Math.round(cost.large.ms)} ms at 160 % bold`)

  // BY HAND, from the factory board.
  const p = await open(FLOOR, 'Classic')
  for (let k = 0; k < 4; k++) await p.hear(k)
  const before = await p.read()
  const item = (re) => `[...document.querySelectorAll('[role=menuitem]')].find((e) => ${re}.test(e.textContent))`
  await p.click(`[...document.querySelectorAll('.board-menu-btn')].find((b) => b.getBoundingClientRect().width)`)
  await p.click(item(/Edit this board/))
  for (const re of ['/Text size: larger/', '/Text size: larger/', '/Text size: larger/', '/Bold/']) {
    await p.click(`document.querySelector('.board-edit-cap[data-edit-item=bandActivity] .be-gear')`)
    await p.click(item(re))
  }
  await p.click(`[...document.querySelectorAll('.shell-edit button')].find((b) => b.textContent.trim() === 'Done')`)
  await sleep(400)
  const right = (m) => Math.abs(m.bandActivity.px - before.bandActivity.px * 1.3) < 0.1 && m.bandActivity.light === 0 && m.rxfreq.px === before.rxfreq.px && m.rxfreq.light === before.rxfreq.light
  const after = await p.read()
  say(right(after) && after.bandActivity.behind <= 1 && JSON.stringify(after.tx) === JSON.stringify(before.tx), `by hand: Band Activity alone is ${after.bandActivity.px} px and bold, ${after.bandActivity.behind} px behind the newest row`)
  await p.evaluate('location.reload()')
  await p.drawn()
  for (let k = 0; k < 4; k++) await p.hear(k)
  say(right(await p.read()), 'by hand: a reload keeps it')
  await p.close()
} finally {
  await app.stop()
}
console.log(reds.length ? `decodetext: ${reds.length} RED` : 'decodetext: every check held')
process.exit(reds.length ? 1 : 0)
