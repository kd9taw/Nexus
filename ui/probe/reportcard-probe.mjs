// The station report card in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop reportcard`.
//
// The real app on Station ▸ Report card, its two commands answered from the published examples (under a callsign no
// licence has) with every band the card can have, at the CORE screens and the smallest window there is, in both themes,
// in English, German, Russian and Japanese. For each of the idle page, the card and an opened band:
//   · the box and the button are the topmost thing where they stand, on opening, with no scroll;
//   · every sentence about what a press sends can be read: brought on screen by its own column, and cut nowhere;
//   · the limits and the credit are on screen with the figures from the comfort floor up, and can be reached below it;
//   · the figures keep a usable height, every Open can be pressed, and the page and the table never scroll sideways;
//   · the second row's Stop TX is where it is on every other screen, on top.
// Drawing it all asks once for the card and once for the band: the presses, and nothing else.
//
// THE CONTROLS, at the first size: a line that cannot wrap planted in the card must read as sideways, and a box laid
// over the button must read as covered.
//
// It also says, for the page as it opens, how much of the box about a press is under the edge until its column scrolls.
//
// REPORTCARD_SHOTS=<dir> saves a picture of each state in English and German at the floor and at 1080p, in both themes.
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
  return { first, under, stop: stop ? top(stop) : false, credit, height, sends, opens, limits, wide, rows: all('.rc-table tbody tr').length, parts: all('[data-part]').length, asked: window.__asked() }
})()`
const press = (s) => `(() => { const b = document.querySelector(${JSON.stringify(s)}); if (!b || b.disabled) return false; b.click(); return true })()`

const app = await startApp('reportcard', { stub })
let code = 0
const red = (m) => { console.error(`reportcard-probe: RED ${m}`); code = code || 1 }
try {
  let controlled = false
  let seen = 0
  for (const theme of ['dark', 'light']) for (const locale of ['en', 'de', 'ru', 'ja']) for (const size of [FLOOR, BELOW_FLOOR, ...CORE.filter((s) => s !== FLOOR)]) {
    const tag = `${size.name} ${theme} ${locale}`
    const page = await app.openPage('card', size, { 'tempo-theme': theme, 'nexus.locale': locale })
    const shot = async (name) => {
      if (!SHOTS || !['en', 'de'].includes(locale) || (size !== FLOOR && size !== FHD)) return
      const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(SHOTS, `${name}-${size.w}x${size.h}-${theme}-${locale}.png`), Buffer.from(data, 'base64'))
    }
    for (const state of ['idle', 'card', 'band']) {
      if (state === 'card') await page.evaluate(press('.rc-show'))
      if (state === 'band') await page.evaluate(press('.rc-table tbody tr:nth-child(6) button'))
      if (state !== 'idle') await sleep(300)
      const m = await app.settle(page, READ)
      if (!m) { console.error(`reportcard-probe: ${tag}: the page never drew`); code = 2; break }
      seen++
      if (state === 'idle' && theme === 'dark') console.log(`reportcard-probe: ${tag}: ${m.under ? `the last ${m.under}px of what a press sends are reached by scrolling` : 'all of what a press sends is on screen'}`)
      const bad = []
      if (!m.first.box || !m.first.press) bad.push(`box or button not on top at rest ${JSON.stringify(m.first)}`)
      if (!m.stop) bad.push('Stop TX not on top')
      if (m.sends.length !== 5 || m.sends.includes(false)) bad.push(`a sentence about the press cannot be read ${JSON.stringify(m.sends)}`)
      if (m.wide.length) bad.push(`sideways: ${m.wide.join(', ')}`)
      if (state !== 'idle') {
        if (m.limits.length !== 9 || m.limits.includes(false)) bad.push(`a limit or the credit cannot be read ${JSON.stringify(m.limits)}`)
        if (atOrAboveFloor(size) && !m.credit) bad.push('the credit is not on screen with the figures')
        if (atOrAboveFloor(size) && m.height < 220) bad.push(`the figures have ${m.height}px`)
      }
      if (state === 'card' && (m.rows !== 11 || m.opens.includes(false))) bad.push(`${m.rows} bands, Open reachable ${JSON.stringify(m.opens)}`)
      if (state === 'band' && m.parts !== 20) bad.push(`${m.parts} parts`)
      const asked = { idle: [], card: [`${CALL} null`], band: [`${CALL} null`, `${CALL} 20m`] }[state].join()
      if (m.asked.join() !== asked) bad.push(`asked ${JSON.stringify(m.asked)}`)
      if (bad.length) red(`${tag} ${state}: ${bad.join('; ')}`)
      await shot(state)
      if (state === 'card' && !controlled) {
        controlled = true
        await page.evaluate(`(() => { const p = document.createElement('p'); p.id = 'probe-wide'; p.style.whiteSpace = 'nowrap'; p.textContent = 'W'.repeat(400); document.querySelector('.rc-scroll').append(p)
          const c = document.createElement('div'); c.id = 'probe-cover'; const q = document.querySelector('.rc-show').getBoundingClientRect(); Object.assign(c.style, { position: 'fixed', zIndex: 99999, left: q.left + 'px', top: q.top + 'px', width: q.width + 'px', height: q.height + 'px' }); document.body.append(c); return 1 })()`)
        const c = await page.evaluate(READ)
        if (!c.wide.length || c.first.press) red(`THE CONTROLS were not caught: ${JSON.stringify({ wide: c.wide, press: c.first.press })}`)
        else console.log('reportcard-probe: controls caught: a line that cannot wrap, a covered button')
        await page.evaluate(`document.getElementById('probe-wide').remove(); document.getElementById('probe-cover').remove(); 1`)
      }
    }
    await page.close()
  }
  console.log(`reportcard-probe: ${seen} pages measured, ${code === 0 ? 'all hold' : 'NOT all hold'}`)
} finally {
  await app.stop()
}
process.exit(code)
