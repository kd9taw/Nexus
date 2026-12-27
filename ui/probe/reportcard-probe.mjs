// The station report card in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop reportcard`.
//
// The real app on Station ▸ Report card, its two commands answered from the published examples (under a callsign no
// licence has) with every band the card can have, at the CORE screens and the smallest window there is, in both themes,
// in English, German, Russian and Japanese, and at the comfort floor in the other five languages too. For each of the
// idle page, another callsign typed in the box, the card and an opened band:
//   · the box and the button are the topmost thing where they stand, on opening, with no scroll;
//   · every sentence about what a press sends is on screen whole with no scroll, from the comfort floor up; below it
//     each can be read: brought on screen by its own column, and cut nowhere;
//   · the limits and the credit are on screen with the figures from the comfort floor up, and can be reached below it;
//   · the figures keep a usable height, every Open can be pressed, and the page and the table never scroll sideways;
//   · the second row's Stop TX is where it is on every other screen, on top.
// Drawing it all asks once for the card and once for the band: the presses, and nothing else.
//
// THE CONTROLS, at the first size: a line that cannot wrap planted in the card must read as sideways, a box laid over
// the button must read as covered, and a block planted above what a press sends must read as text under the edge.
//
// Two more passes at the floor: a server that answers with one unbroken word 300 letters long, as its reason, as a
// limit and as a part's reason, widens nothing; and Larger text in all nine languages, where the box about a press may
// need its column's scroll, and the probe says how much.
//
// REPORTCARD_SHOTS=<dir> saves a picture of each state in English, German and Russian at the floor and at 1080p, in both themes.
//
// exit: 0 all hold · 1 a red, or a control that could not fail · 2 a page never drew
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BELOW_FLOOR, CORE, FHD, FLOOR, atOrAboveFloor } from './sizes.mjs'
import { UI, sleep, startApp } from './realapp.mjs'

const SHOTS = process.env.REPORTCARD_SHOTS
const FILE = JSON.parse(await readFile(join(UI, '..', 'crates', 'tempo-app', 'tests', 'fixtures', 'osn', 'card.json'), 'utf8'))
const CALL = 'Q0TEST'
const BANDS = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m']
const example = FILE.card.bands.find((b) => b.band === '20m')
const card = { ...FILE.card, call: CALL, band: null,
  bands: BANDS.flatMap((band, i) => ['FT8', 'FT4'].map((mode) => ({ ...example, mode, band, ...(i % 3 === 1 && { hearing: null, why: { hearing: 'not enough data' } }) }))) }
const band = { ...FILE.band, call: CALL }
const stub = `
export async function getSettings(): Promise<any> { return { ...settingsFixture, mycall: '${CALL}' } }
const __asked: string[] = []
;(window as any).__asked = () => __asked
let __card: any = { asking: false, outcome: 'idle', until: null, why: null, card: null }
export async function getOsnCardState(): Promise<any> { return __card }
export async function askOsnCard(call: string, band: string | null): Promise<any> {
  __asked.push(call + ' ' + band)
  const readAt = ${FILE.card.asOf + 50520}
  const bands = band ? [{ readAt, reply: ${JSON.stringify(band)} }] : []
  const word = (window as any).__word
  if (word && !band) {
    const full = structuredClone(${JSON.stringify(card)}) as any
    full.limits[0] = word
    const refused = { asking: false, outcome: 'refused', until: null, why: word, card: null }
    return (__card = __asked.length === 1 ? refused : { ...refused, outcome: 'card', why: null, card: { asked: call, readAt, reply: full, bands } })
  }
  if (word) for (const b of bands) for (const row of b.reply.bands as any[]) Object.assign(row, { balance: null, why: { balance: word } })
  return (__card = { asking: false, outcome: 'card', until: null, why: null, card: { asked: call, readAt, reply: ${JSON.stringify(card)}, bands } })
}
`
const HELPERS = `
  const box = (e) => e.getBoundingClientRect()
  const top = (el) => {
    if (!el) return false
    const q = box(el)
    if (q.width < 1 || q.height < 1 || q.top < 0 || q.left < 0 || q.bottom > innerHeight + 1 || q.right > innerWidth + 1) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === el || el.contains(t))
  }
  const reach = (el) => { el?.scrollIntoView({ block: 'nearest' }); return top(el) }
  const root = document.querySelector('.report-card')
  const all = (s) => [...root.querySelectorAll(s)]
  const cut = (e) => e.scrollWidth > e.clientWidth + 1
`
const READ = `(() => { const root0 = document.querySelector('.report-card'); if (!root0) return null; ${HELPERS}
  const first = { box: top(root.querySelector('#rc-call')), press: top(root.querySelector('.rc-show')) }
  const under = Math.max(0, Math.ceil(box(root.querySelector('.rc-sends')).bottom - Math.min(innerHeight, box(root.querySelector('.rc-ask')).bottom)))
  const spare = Math.floor(Math.min(innerHeight, box(root.querySelector('.rc-ask')).bottom) - box(root.querySelector('.rc-sends')).bottom)
  const stop = [...document.querySelectorAll('.shell-row .op-controls button')].find((b) => b.classList.contains('stop'))
  const foot = root.querySelector('.rc-foot')
  const credit = foot && (() => { const c = root.querySelector('.rc-credit'); const f = box(foot); const q = box(c); return top(c) && q.bottom <= f.bottom + 1 })()
  const figures = root.querySelector('.rc-scroll')
  const height = figures ? Math.round(Math.min(box(figures).height, innerHeight)) : null
  const sends = all('.rc-sends > *, .rc-ask > .rc-dim').map((e) => reach(e) && !cut(e))
  const opens = all('.rc-table button').map(reach)
  const limits = all('.rc-foot li, .rc-foot p').map((e) => reach(e) && !cut(e))
  const wide = [document.scrollingElement, root, ...all('.rc-ask, .rc-card, .rc-scroll, .rc-foot, .rc-mode, .rc-sends')].filter(cut).map((e) => e.className || e.tagName)
  root.scrollTop = 0; all('.rc-ask, .rc-scroll, .rc-foot').forEach((e) => { e.scrollTop = 0 })
  document.querySelector('.layout.single').scrollTop = 0
  return { first, under, spare, stop: stop ? top(stop) : false, credit, height, sends, opens, limits, wide, rows: all('.rc-table tbody tr').length, parts: all('[data-part]').length, asked: window.__asked() }
})()`
const press = (s) => `(() => { const b = document.querySelector(${JSON.stringify(s)}); if (!b || b.disabled) return false; b.click(); return true })()`

const type = (v) => `(() => { const e = document.querySelector('#rc-call'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '${v}'); e.dispatchEvent(new Event('input', { bubbles: true })); return 1 })()`
const FOUR = ['en', 'de', 'ru', 'ja']
const OTHERS = ['es', 'fr', 'it', 'zh', 'zh-hant']
const RUNS = [
  ...['dark', 'light'].flatMap((theme) => FOUR.flatMap((locale) => [FLOOR, BELOW_FLOOR, ...CORE.filter((s) => s !== FLOOR)].map((size) => ({ theme, locale, size })))),
  ...OTHERS.map((locale) => ({ theme: 'dark', locale, size: FLOOR })),
  ...[...FOUR, ...OTHERS].map((locale) => ({ theme: 'dark', locale, size: FLOOR, larger: true })),
]

const app = await startApp('reportcard', { stub })
let code = 0
const red = (m) => { console.error(`reportcard-probe: RED ${m}`); code = code || 1 }
try {
  let controlled = false
  let seen = 0
  for (const { theme, locale, size, larger } of RUNS) {
    const tag = `${size.name} ${theme} ${locale}${larger ? ' Larger text' : ''}`
    const page = await app.openPage('card', size, { 'tempo-theme': theme, 'nexus.locale': locale, ...(larger && { 'nexus-text-size': 'larger' }) })
    /** The promises of room, held from the comfort floor up at Normal text. */
    const room = atOrAboveFloor(size) && !larger
    const shot = async (name) => {
      if (!SHOTS || !['en', 'de', 'ru'].includes(locale) || larger || (size !== FLOOR && size !== FHD)) return
      const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(SHOTS, `${name}-${size.w}x${size.h}-${theme}-${locale}.png`), Buffer.from(data, 'base64'))
    }
    for (const state of ['idle', 'other', 'card', 'band']) {
      if (state === 'other') await page.evaluate(type(`${CALL}/P`))
      if (state === 'card') await page.evaluate(type(CALL))
      if (state === 'card') await page.evaluate(press('.rc-show'))
      if (state === 'band') await page.evaluate(press('.rc-table tbody tr:nth-child(6) button'))
      if (state !== 'idle') await sleep(300)
      const m = await app.settle(page, READ)
      if (!m) { console.error(`reportcard-probe: ${tag}: the page never drew`); code = 2; break }
      seen++
      if ((state === 'idle' || state === 'other') && theme === 'dark') console.log(`reportcard-probe: ${tag} ${state}: ${m.under ? `the last ${m.under}px of what a press sends are reached by scrolling` : `all of what a press sends is on screen, ${m.spare}px to spare`}`)
      const bad = []
      if (!m.first.box || !m.first.press) bad.push(`box or button not on top at rest ${JSON.stringify(m.first)}`)
      if (!m.stop) bad.push('Stop TX not on top')
      if (m.sends.length !== 5 || m.sends.includes(false)) bad.push(`a sentence about the press cannot be read ${JSON.stringify(m.sends)}`)
      if (room && m.under) bad.push(`the last ${m.under}px of what a press sends are under the edge`)
      if (m.wide.length) bad.push(`sideways: ${m.wide.join(', ')}`)
      if (state === 'card' || state === 'band') {
        if (m.limits.length !== 9 || m.limits.includes(false)) bad.push(`a limit or the credit cannot be read ${JSON.stringify(m.limits)}`)
        if (room && !m.credit) bad.push('the credit is not on screen with the figures')
        if (room && m.height < 220) bad.push(`the figures have ${m.height}px`)
      }
      if (state === 'card' && (m.rows !== 11 || m.opens.includes(false))) bad.push(`${m.rows} bands, Open reachable ${JSON.stringify(m.opens)}`)
      if (state === 'band' && m.parts !== 20) bad.push(`${m.parts} parts`)
      const asked = { idle: [], other: [], card: [`${CALL} null`], band: [`${CALL} null`, `${CALL} 20m`] }[state].join()
      if (m.asked.join() !== asked) bad.push(`asked ${JSON.stringify(m.asked)}`)
      if (bad.length) red(`${tag} ${state}: ${bad.join('; ')}`)
      await shot(state)
      if (state === 'card' && !controlled) {
        controlled = true
        await page.evaluate(`(() => { const p = document.createElement('p'); p.id = 'probe-wide'; p.style.whiteSpace = 'nowrap'; p.textContent = 'W'.repeat(400); document.querySelector('.rc-scroll').append(p)
          const c = document.createElement('div'); c.id = 'probe-cover'; const q = document.querySelector('.rc-show').getBoundingClientRect(); Object.assign(c.style, { position: 'fixed', zIndex: 99999, left: q.left + 'px', top: q.top + 'px', width: q.width + 'px', height: q.height + 'px' }); document.body.append(c)
          const h = document.createElement('div'); h.id = 'probe-tall'; h.style.height = '600px'; document.querySelector('.rc-ask').prepend(h); return 1 })()`)
        const c = await page.evaluate(READ)
        if (!c.wide.length || c.first.press || !c.under) red(`THE CONTROLS were not caught: ${JSON.stringify({ wide: c.wide, press: c.first.press, under: c.under })}`)
        else console.log('reportcard-probe: controls caught: a line that cannot wrap, a covered button, text under the edge')
        await page.evaluate(`document.getElementById('probe-wide').remove(); document.getElementById('probe-cover').remove(); document.getElementById('probe-tall').remove(); 1`)
      }
    }
    await page.close()
  }
  const page = await app.openPage('card', FLOOR, { 'tempo-theme': 'dark', 'nexus.locale': 'en' })
  await app.settle(page, READ)
  await page.evaluate(`window.__word = 'W'.repeat(300); 1`)
  for (const [state, button, has] of [['refused', '.rc-show', '.rc-status'], ['limit', '.rc-show', '.rc-foot li'], ['part', '.rc-table tbody tr:nth-child(6) button', '.rc-mode dd']]) {
    await page.evaluate(press(button))
    await sleep(300)
    const m = await app.settle(page, READ)
    const there = await page.evaluate(`[...document.querySelectorAll('${has}')].some((e) => e.textContent.includes(window.__word))`)
    if (!m || !there) { console.error(`reportcard-probe: the long word never drew as ${state}`); code = 2; break }
    seen++
    const bad = [...m.wide, ...(m.limits.includes(false) ? [`a limit cut ${JSON.stringify(m.limits)}`] : [])]
    if (bad.length) red(`a word of 300 letters as ${state}: sideways: ${bad.join(', ')}`)
  }
  await page.close()
  console.log(`reportcard-probe: ${seen} pages measured, ${code === 0 ? 'all hold' : 'NOT all hold'}`)
} finally {
  await app.stop()
}
process.exit(code)
