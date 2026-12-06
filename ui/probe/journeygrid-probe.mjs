// The Journey award boards' squares, in the real app in real Chrome: `scripts/browser-probe --desktop journeygrid`.
//
// THE GUARANTEE (#623). Every square of every Journey award board with more than 16 squares — Worked All States (50)
// and CQ Zones (40) — shows its code (a state's postal code, a zone's number), legibly and whole inside its square, at
// the comfort floor (1366×768) in all nine languages and at the representative screens above it, and the board stays
// inside its card and the card inside the Awards page (nothing sideways). Hover still names the square. The boards ran
// unlabelled in code order, and an operator read the third state square as Arizona when it is AR, Arkansas. jsdom
// cannot see whether a code fits its square; this does.
//
// THE STUB. realapp.mjs's real app, with the Achievements layer on and a Journey whose four boards are the backend's
// (journey.rs compute_collections: the 50 states in postal order, the continents, the 40 zones, the band × mode
// matrix), a few squares worked and confirmed. Nothing is logged and nothing keys.
//
// THE CONTROLS, run on every page: a square planted with a code too long for it must be caught as clipped, and a
// square emptied must be caught as unnamed. If either passes, the check cannot fail and the probe says so.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the boards never drew
import { startApp, pool, ALL_FEATURES } from './realapp.mjs'
import { CORE, FLOOR } from './sizes.mjs'

const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const STATES = ['AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'IA', 'ID', 'IL', 'IN', 'KS', 'KY', 'LA', 'MA',
  'MD', 'ME', 'MI', 'MN', 'MO', 'MS', 'MT', 'NC', 'ND', 'NE', 'NH', 'NJ', 'NM', 'NV', 'NY', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA', 'WI', 'WV', 'WY']
const ZONES = Array.from({ length: 40 }, (_, i) => String(i + 1))
const CONTINENTS = ['AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA']
const BANDMODE = ['160m', '80m', '40m', '20m', '10m'].flatMap((b) => ['CW', 'Phone', 'Digital'].map((m) => `${b} ${m}`))
const board = (id, title, labels) => {
  const cells = labels.map((l, i) => ({ key: l, label: l, worked: i % 3 !== 2, confirmed: i % 3 === 0 }))
  return { id, title, meaning: '', cells, worked: cells.filter((c) => c.worked).length, total: cells.length }
}
const journey = { level: 3, xp: 250, xpIntoLevel: 50, xpForLevel: 100, totalQsos: 120, nextMilestone: null, firsts: [], ladders: [], feats: [], bests: [],
  collections: [board('states', 'Worked All States', STATES), board('continents', 'Worked All Continents', CONTINENTS),
    board('zones', 'CQ Zones', ZONES), board('bandmode', 'Band × Mode', BANDMODE)],
  streak: { enabled: false, weeks: 0, bestWeeks: 0, activeThisWeek: false } }
const stub = `export async function getJourney(): Promise<any> { return ${JSON.stringify(journey)} }\n`
const FEATURES = JSON.stringify({ ...JSON.parse(ALL_FEATURES), enabled: { ...JSON.parse(ALL_FEATURES).enabled, gamification: true } })

// Per large board: its squares, the ones with no code, the ones whose code is not whole inside the square, the smallest
// rendered code height, the ones whose hover does not name the code, and how far the board, its card and the page
// spill sideways.
const MEASURE = `(() => {
  const page = document.querySelector('.aj-scroll')
  const boards = [...document.querySelectorAll('.jy-collection')].filter((c) => c.querySelectorAll('.jy-cell').length > 16)
  if (!page || boards.length < 2) return null
  const pr = page.getBoundingClientRect()
  return { pageSideways: Math.max(0, page.scrollWidth - page.clientWidth), boards: boards.map((card) => {
    const cr = card.getBoundingClientRect()
    const cells = [...card.querySelectorAll('.jy-cell')]
    const out = { title: card.querySelector('strong')?.textContent, n: cells.length, unnamed: [], clipped: [], hoverless: [], minH: Infinity, minW: Infinity,
      cardSideways: Math.max(0, Math.round(cr.right - pr.right), Math.round(pr.left - cr.left)), gridSideways: 0 }
    for (const cell of cells) {
      const code = cell.textContent.trim()
      const r = cell.getBoundingClientRect()
      out.minW = Math.min(out.minW, Math.round(r.width * 10) / 10)
      out.gridSideways = Math.max(out.gridSideways, Math.round(r.right - cr.right), Math.round(cr.left - r.left))
      if (!code) { out.unnamed.push(cells.indexOf(cell) + 1); continue }
      if (!cell.title.includes(code)) out.hoverless.push(code)
      const range = document.createRange(); range.selectNodeContents(cell)
      const t = range.getBoundingClientRect()
      out.minH = Math.min(out.minH, Math.round(t.height * 10) / 10)
      if (t.left < r.left + 0.5 || t.right > r.right - 0.5 || t.top < r.top || t.bottom > r.bottom || cell.scrollWidth > cell.clientWidth) out.clipped.push(code)
    }
    out.third = cells[2]?.textContent
    return out
  }) }
})()`

const LEGIBLE_PX = 10 // the smallest rendered code height that counts as legible (the micro size draws 12 at 100 %)
const reds = (m) => {
  const r = []
  if (m.pageSideways > 1) r.push(`the Awards page spills ${m.pageSideways} px sideways`)
  for (const b of m.boards) {
    if (b.unnamed.length) r.push(`${b.title}: ${b.unnamed.length} of ${b.n} squares name nothing`)
    if (b.clipped.length) r.push(`${b.title}: codes not whole in their square: ${b.clipped.join(' ')}`)
    if (b.hoverless.length) r.push(`${b.title}: hover does not name ${b.hoverless.join(' ')}`)
    if (b.unnamed.length < b.n && b.minH < LEGIBLE_PX) r.push(`${b.title}: a code draws ${b.minH} px tall (< ${LEGIBLE_PX})`)
    if (b.cardSideways > 0) r.push(`${b.title}: the card spills ${b.cardSideways} px past the page`)
    if (b.gridSideways > 0) r.push(`${b.title}: a square spills ${b.gridSideways} px past its card`)
  }
  return r
}

const runs = [...LOCALES.map((l) => [FLOOR, l]), ...CORE.filter((s) => s !== FLOOR).map((s) => [s, 'en'])]
let drew = true
const app = await startApp('journeygrid', { stub })
let failed = 0
try {
  await pool(runs.map(([size, locale]) => async () => {
    const at = `${size.name} in ${locale}`
    const p = await app.openPage('awards', size, { 'nexus.features.v1': FEATURES, 'nexus.locale': locale, 'nexus-ui-scale-mode': '100' })
    try {
      const m = await app.settle(p, MEASURE, 80, 250)
      if (!m) { drew = false; console.log(`NEVER DREW  ${at}`); return }
      const r = reds(m)
      console.log(`${r.length ? 'RED' : 'ok '}  ${at.padEnd(26)} ${JSON.stringify(m.boards.map((b) => ({ title: b.title, n: b.n, third: b.third, minW: b.minW, minH: b.minH,
        unnamed: b.unnamed.length, clipped: b.clipped.length })))} pageSideways ${m.pageSideways}`)
      if (r.length) { failed++; console.log(`     ${r.join('; ')}`) }
      // THE CONTROLS: a code too long for its square, and a square with no code, must each be caught.
      const c = await p.evaluate(`(() => { const cells = [...document.querySelectorAll('.jy-collection')].find((c) => c.querySelectorAll('.jy-cell').length > 16).querySelectorAll('.jy-cell')
        cells[0].textContent = 'WWWWWW'; cells[0].title = 'WWWWWW'; cells[1].textContent = ''; return 1 })()`)
      const cm = c && (await p.evaluate(MEASURE))
      const caught = cm && cm.boards[0].clipped.includes('WWWWWW') && cm.boards[0].unnamed.length >= 1
      if (!caught) { failed++; console.log(`CONTROL FAILED  ${at}: a planted long code or an emptied square was not caught ${JSON.stringify(cm?.boards[0])}`) }
    } finally { await p.close() }
  }), 3)
} finally { await app.stop() }
if (!drew) { console.log('journeygrid: the Journey boards never drew'); process.exit(2) }
console.log(failed ? `journeygrid: ${failed} red` : `journeygrid: PASS — every square of Worked All States and CQ Zones names its code whole and legibly (>= ${LEGIBLE_PX} px) inside its square, hover names it, and nothing spills sideways, at ${FLOOR.name} in ${LOCALES.join(', ')} and at ${CORE.filter((s) => s !== FLOOR).map((s) => s.name).join(', ')}; each control caught`)
process.exit(failed ? 1 : 0)
