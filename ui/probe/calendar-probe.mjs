// The contest calendar in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop calendar`.
//
// The real app on Events ▸ Calendar with the station's own answer for the 90 days from 28 December 2026
// (probe/contest-calendar.json) and the clock held at a moment in it. At the CORE screens and the smallest window there
// is, in both themes, in English, German, Russian and Japanese, in the other five languages at the comfort floor, and
// with Larger text in all nine; the list, a contest Nexus does not log picked in it, the list with its short tests, and
// the month:
//   · every control of the page can be brought on screen and is then the topmost thing where it stands;
//   · the picked contest's words are cut nowhere, nor are a row's times;
//   · nothing scrolls sideways;
//   · from the comfort floor up, at Normal text, the list or the month has at least half the window's height;
//   · the second row's Stop TX is on top.
// And THE REMINDER, over the Logbook, FT and Phone at three sizes in English, German and Russian, and at the comfort
// floor in all nine languages with two starred contests of one start: 58 minutes off it puts its line in the top bar,
// its time whole and on top, its tooltip with every name, with everything else in the bar, Stop TX, PTT and Tune where
// they were without it, and a press on it opens the calendar on that contest.
// And THE CALENDAR IN A WINDOW OF ITS OWN beside the main one, two real windows of one browser storage: a star set or
// taken away in either is in the other, the main window's line with it, and a star from an earlier day stays.
//
// THE CONTROLS, at the first size: a line that cannot wrap planted in the list must read as sideways, a box laid
// over Set up… must read as covered, and a TX strip pushed by 3 px must read as moved.
//
// CALENDAR_SHOTS=<dir> saves a picture of each state in English, German and Russian at the floor and at 1080p.
//
// exit: 0 all hold · 1 a red, or a control that could not fail · 2 a page never drew
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BELOW_FLOOR, CORE, FHD, FLOOR, MID, atOrAboveFloor } from './sizes.mjs'
import { UI, sleep, startApp } from './realapp.mjs'

const SHOTS = process.env.CALENDAR_SHOTS
const ANSWER = await readFile(join(UI, 'probe', 'contest-calendar.json'), 'utf8')
const stub = `
const __skew = Number(localStorage.getItem('probe.now')) - Date.now()
const __now = Date.now.bind(Date)
if (localStorage.getItem('probe.now')) Date.now = () => __now() + __skew
const __answer = ${ANSWER.trim()}
export async function contestCalendarBetween(from: number, to: number): Promise<any> {
  return { ...__answer, runs: __answer.runs.filter((r) => r.endUnix > from && r.startUnix < to) }
}
export async function uiStateLoad(): Promise<any> { return JSON.parse(localStorage.getItem('probe.file') ?? '{}') }
export async function uiStateSave(state: any): Promise<any> { localStorage.setItem('probe.file', JSON.stringify(state)); return true }
`
const NOW = Date.UTC(2027, 0, 2, 22, 20) // the RTTY Roundup and Kids Day on the air
const HELPERS = `
  const box = (e) => e.getBoundingClientRect()
  const top = (el) => {
    if (!el) return false
    const q = box(el)
    if (q.width < 1 || q.height < 1 || q.top < -1 || q.left < -1 || q.bottom > innerHeight + 1 || q.right > innerWidth + 1) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === el || el.contains(t))
  }
  const cut = (e) => e.scrollWidth > e.clientWidth + 1
  const stop = () => [...document.querySelectorAll('.shell-row .op-controls button')].find((b) => b.classList.contains('stop'))
`
const READ = `(() => { const root = document.querySelector('.evcal-page'); if (!root || !root.querySelector('.evcal-row, .evcal-bar')) return null; ${HELPERS}
  const all = (s) => [...root.querySelectorAll(s)]
  const main = Math.round(box(root.querySelector('.evcal-main > .evcal-body')).height)
  const dead = all('button, a, input').filter((e) => { e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return !top(e) }).map((e) => e.textContent || e.type)
  const clipped = all('.evcal-detail *, .evcal-when, .evcal-when *, .evcal-act *').filter((e) => cut(e) && getComputedStyle(e).display !== 'inline').map((e) => (e.className || e.tagName) + ': ' + e.textContent.slice(0, 40))
  const over = all('.evcal-act').filter((e) => e.firstElementChild && box(e.firstElementChild).left < box(e.previousElementSibling).right).length
  const wide = [document.scrollingElement, root, ...all('.evcal-body, .dxt-bar, .section-bar')].filter(cut).map((e) => e.className || e.tagName)
  all('.evcal-body').forEach((e) => { e.scrollTop = 0 }); root.scrollTop = 0; document.querySelector('.layout.single').scrollTop = 0
  return { main, dead, clipped, over, wide, stop: top(stop()), rows: all('.evcal-row').length, bars: all('.evcal-bar').length, title: root.querySelector('.evcal-head h2')?.textContent }
})()`
const BAR = `(() => { ${HELPERS} const bar = document.querySelector('.shell-bar'); const s = [...document.querySelectorAll('[data-stop-control="stop-tx"], .shell-row .op-controls button.stop')].find((b) => box(b).width > 0); if (!s || !bar) return null
  const c = document.querySelector('.evcal-chip'); const time = c?.querySelector('b')
  const tx = [...document.querySelectorAll('.shell-row .op-controls button, .cockpit-txstrip button, .cockpit-qso button, .ph-ptt')].filter((b) => box(b).width > 0)
  return { at: [...bar.children].filter((e) => e !== c && !e.matches('.status-lane, .shell-opslot')).concat(s, tx).map((e) => Math.round(box(e).left) + ',' + Math.round(box(e).top)), stop: top(s), tx: tx.length,
    chip: c && { time: time.textContent, title: c.querySelector('button').title, whole: box(time).right <= box(c).right && box(c).right <= innerWidth && top(time), name: Math.round(box(c.querySelector('.evcal-chip-name')).width), press: [...c.querySelectorAll('button')].every(top) } }
})()`
const press = (find) => `(() => { const b = ${find}; if (!b) return false; b.click(); return true })()`
const nth = (s, i) => `document.querySelectorAll(${JSON.stringify(s)})[${i}]`

const FOUR = ['en', 'de', 'ru', 'ja']
const OTHERS = ['es', 'fr', 'it', 'zh', 'zh-hant']
const RUNS = [
  ...['dark', 'light'].flatMap((theme) => FOUR.flatMap((locale) => [FLOOR, BELOW_FLOOR, ...CORE.filter((s) => s !== FLOOR)].map((size) => ({ theme, locale, size })))),
  ...OTHERS.map((locale) => ({ theme: 'dark', locale, size: FLOOR })),
  ...[...FOUR, ...OTHERS].map((locale) => ({ theme: 'dark', locale, size: FLOOR, larger: true })),
]

const app = await startApp('calendar', { stub })
let code = 0
const red = (m) => { console.error(`calendar-probe: RED ${m}`); code = code || 1 }
const shotOf = async (page, name) => {
  const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
}
try {
  let controlled = false
  let seen = 0
  for (const { theme, locale, size, larger } of RUNS) {
    const tag = `${size.name} ${theme} ${locale}${larger ? ' Larger text' : ''}`
    const page = await app.openPage('calendar', size, { 'tempo-theme': theme, 'nexus.locale': locale, 'probe.now': String(NOW), ...(larger && { 'nexus-text-size': 'larger' }) })
    for (const state of ['list', 'picked', 'short', 'month', 'month-short']) {
      if (state === 'picked') await page.evaluate(press(`[...document.querySelectorAll('.evcal-row')].find((r) => !r.querySelector('.evcal-mark.logged'))?.querySelector('.evcal-name')`))
      if (state === 'short') await page.evaluate(press(nth('.dxt-bar .dxt-filter', 7)))
      if (state === 'month') { await page.evaluate(press(nth('.dxt-bar .dxt-filter', 7))); await page.evaluate(press(nth('.evcal-views button', 1))) }
      if (state === 'month-short') await page.evaluate(press(nth('.dxt-bar .dxt-filter', 7)))
      if (state !== 'list') await sleep(200)
      const m = await app.settle(page, READ)
      if (!m) { console.error(`calendar-probe: ${tag} ${state}: the page never drew`); code = 2; break }
      seen++
      const bad = []
      if (!m.stop) bad.push('Stop TX not on top')
      if (m.dead.length) bad.push(`cannot be pressed: ${m.dead.join(' | ')}`)
      if (m.clipped.length) bad.push(`cut: ${m.clipped.join(' | ')}`)
      if (m.over) bad.push(`${m.over} buttons over the times`)
      if (m.wide.length) bad.push(`sideways: ${m.wide.join(', ')}`)
      if (atOrAboveFloor(size) && !larger && m.main < size.h / 2) bad.push(`the list or month has ${m.main}px`)
      if (state.startsWith('month') ? !m.bars || m.rows : !m.rows || m.bars) bad.push(`${m.rows} rows, ${m.bars} bars`)
      if (bad.length) red(`${tag} ${state}: ${bad.join('; ')}`)
      if (SHOTS && ['en', 'de', 'ru'].includes(locale) && (size === FLOOR || size === FHD)) await shotOf(page, `${state}-${size.w}x${size.h}-${theme}-${locale}${larger ? '-larger' : ''}`)
      if (!controlled) {
        controlled = true
        await page.evaluate(`(() => { const p = document.createElement('p'); p.id = 'probe-wide'; p.style.whiteSpace = 'nowrap'; p.textContent = 'W'.repeat(400); document.querySelector('.evcal-main > .evcal-body').append(p)
          const c = document.createElement('div'); c.id = 'probe-cover'; c.style.cssText = 'position:absolute;inset:0;z-index:99'; const w = document.querySelector('.evcal-ways'); w.style.position = 'relative'; w.append(c); return 1 })()`)
        const c = await page.evaluate(READ)
        if (!c.wide.length || !c.dead.length) red(`THE CONTROLS were not caught: ${JSON.stringify(c)}`)
        else console.log('calendar-probe: controls caught: a line that cannot wrap, a covered button')
        await page.evaluate(`document.getElementById('probe-wide').remove(); document.getElementById('probe-cover').remove(); 1`)
      }
    }
    await page.close()
  }
  let pushed = false
  for (const size of [FLOOR, MID, FHD]) for (const route of ['logbook', 'operate', 'phone']) for (const locale of size === FLOOR ? [...FOUR, ...OTHERS] : ['en', 'de', 'ru']) {
    const tag = `reminder ${size.name} ${route} ${locale}`
    const at = (stars) => app.openPage(route, size, { 'nexus.locale': locale, 'nexus.logbook.globe': 'off', 'probe.now': String(Date.UTC(2027, 0, 2, 17, 2)), 'nexus.contests.starred': JSON.stringify(stars) })
    // The bar's fit as a resize leaves it: the one it opens with can be a step too tight until the first.
    const bar = async (page) => {
      await app.settle(page, BAR)
      for (const w of [size.w + 1, size.w]) { await page.resize({ ...size, w }); await sleep(300) }
      return app.settle(page, BAR)
    }
    const bare = await at([])
    const without = await bar(bare)
    await bare.close()
    const names = size === FLOOR ? ['ARRL Kids Day (January)', 'ARRL RTTY Roundup'] : ['ARRL RTTY Roundup']
    const page = await at(size === FLOOR ? ['arrlrtty', 'arrl_kids_day_jan'] : ['arrlrtty'])
    const withIt = await bar(page)
    if (!without || !withIt) { console.error(`calendar-probe: ${tag}: the bar never drew`); code = 2; break }
    if (without.chip) red(`${tag}: drawn with nothing starred`)
    if (!withIt.chip?.whole || !withIt.chip.press) red(`${tag}: not whole and on top: ${JSON.stringify(withIt.chip)}`)
    if (!withIt.chip?.title.startsWith(names.join(' · '))) red(`${tag}: its tooltip does not name ${names.join(' and ')}: ${withIt.chip?.title}`)
    if (!withIt.tx || !withIt.stop || String(withIt.at) !== String(without.at)) red(`${tag}: it moved the bar, Stop TX, PTT or Tune: ${JSON.stringify({ without, withIt })}`)
    if (!pushed && route === 'phone') {
      pushed = true
      const push = (by) => page.evaluate(`[...document.querySelectorAll('.cockpit-txstrip')].find((e) => e.getBoundingClientRect().width > 0).style.translate = '${by}'; 1`)
      await push('3px 0')
      if (String((await page.evaluate(BAR)).at) === String(without.at)) red('THE CONTROL was not caught: a TX strip pushed by 3 px')
      await push('')
    }
    if (route === 'logbook') console.log(`calendar-probe: ${tag}: "${withIt.chip?.time}" and ${withIt.chip?.name}px of the name`)
    if (SHOTS) await shotOf(page, `reminder-${route}-${size.w}x${size.h}-dark-${locale}`)
    if (size === FLOOR) {
      await page.evaluate(press(nth('.evcal-chip button', 0)))
      const opened = await app.settle(page, READ)
      if (opened?.title !== names[0]) red(`${tag}: a press on it showed ${opened?.title}`)
    }
    await page.close()
  }
  {
    // Two windows of one storage: the main one on the calendar, and the calendar's own.
    const answer = JSON.parse(ANSWER)
    const early = Date.UTC(2027, 0, 2, 17, 2)
    const nameOf = (id) => answer.contests.find((c) => c.id === id).name
    const later = answer.runs.find((r) => r.startUnix > early / 1000 + 7 * 86_400 && r.startUnix < early / 1000 + 50 * 86_400 && r.endUnix - r.startUnix >= 6 * 3600).id
    const main = await app.openPage('calendar', FLOOR, { 'probe.now': String(early), 'nexus.contests.starred': JSON.stringify([later]), 'probe.file': JSON.stringify({ 'nexus.contests.starred': JSON.stringify([later]) }) })
    const { browserContextId } = (await main.call('Target.getTargetInfo')).targetInfo
    const { targetId } = await app.browser.call('Target.createTarget', { url: `${app.origin}/?panel=calendar`, newWindow: true, browserContextId })
    const { sessionId } = await app.browser.call('Target.attachToTarget', { targetId, flatten: true })
    const popped = { evaluate: async (expression) => (await app.browser.call('Runtime.evaluate', { expression, returnByValue: true }, sessionId)).result.value }
    const STARS = `(() => { const rows = [...document.querySelectorAll('.evcal-name b')]; if (!rows.length) return null
      return { stars: [...new Set(rows.map((b) => b.textContent).filter((x) => x.startsWith('★ ')).map((x) => x.slice(2)))].sort(), line: document.querySelector('.evcal-chip-name')?.textContent ?? null } })()`
    const tick = async (page, name) => {
      await page.evaluate(press(`[...document.querySelectorAll('.evcal-name')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`))
      await sleep(200)
      if (!(await page.evaluate(press(`document.querySelector('.evcal-remind input')`)))) red(`two windows: no reminder box for ${name}`)
    }
    const [kids, rtty, old] = ['arrl_kids_day_jan', 'arrlrtty', later].map(nameOf)
    const hold = async (when, stars, line) => {
      await sleep(800) // the write's own save, a quarter of a second after it
      const [a, b] = [await app.settle(main, STARS), await app.settle(popped, STARS)]
      const want = String([...stars].sort())
      if (String(a?.stars) !== want || String(b?.stars) !== want || a?.line !== line) red(`two windows, ${when}: main ${JSON.stringify(a)}, its own window ${JSON.stringify(b)}, not ${want} and the line ${line}`)
      const file = await main.evaluate(`JSON.parse(JSON.parse(localStorage.getItem('probe.file'))['nexus.contests.starred']).length`)
      if (file !== stars.length) red(`two windows, ${when}: ${file} stars on disk, not ${stars.length}`)
    }
    await hold('before a press', [old], null)
    await tick(popped, kids)
    await hold('a star set in its own window', [old, kids], kids)
    await tick(main, rtty)
    await hold('then one in the main window', [old, kids, rtty], `${kids} · ${rtty}`)
    await tick(popped, kids)
    await hold('then one taken away in its own window', [old, rtty], rtty)
    await tick(main, rtty)
    await hold('then one taken away in the main window', [old], null)
    console.log('calendar-probe: two windows: five states read in both')
    await app.browser.call('Target.closeTarget', { targetId })
    await main.close()
  }
  if (!code) console.log(`calendar-probe: PASS — ${seen} states: every control on top, nothing cut or sideways, and the reminder moves nothing`)
} finally {
  await app.stop()
}
process.exit(code)
