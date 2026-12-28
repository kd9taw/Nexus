// A CONTACT STARTED AND NOT LOGGED IS MARKED, AND THE MARKS MOVE NOTHING (#737), in the real app in real Chrome:
// `scripts/browser-probe --desktop started`.
//
// On Phone and CW: a call typed, the form opened, Start pressed, the form folded, away to the other cockpit and to the
// Logbook, back, and logged. At every step on the cockpit's own screen:
//   STOP   Stop TX, and Phone's PTT, stand in the box they stood in before the call was typed, each topmost at its
//          centre (read with the screen and the form scrolled to their tops: on a small window with Larger text a press in the dock
//          scrolls the screen, marks or no marks);
//   STILL  pressing Start moves nothing in the open form, the mark on the folded Form key moves nothing in the log line,
//          and no tab moves with the dot there or not;
//   MARKS  Start reads its start time filled in the theme's accent; so does the folded Form key; the dot is on the
//          cockpit's tab from the other cockpit and on Operate from the Logbook, inside its button, and nowhere else;
//          all are gone once the contact is logged, and none is there before Start;
//   RING   the ring runs on the press and has ended a second later, does not run on the way back, and lasts no time
//          where the system asks for reduced motion;
//   LOG    after the trip, Log writes the time Start was pressed.
// Screens: 1366×768 and 1920×1080; English, German and Russian at normal, Large and Larger text; every theme in English.
// CONTROL: the Form key widened by a planted 6 px must be caught by STILL, and a cover planted on Stop TX by STOP.
//
// IT BUILDS THE APP (realapp `production`): the development server's React runs mount effects twice, which empties a
// kept contact on the way back; a shipped build keeps it.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew
import { pool, sleep, startApp } from './realapp.mjs'
import { at, FLOOR } from './sizes.mjs'

const STUB = `
export async function logQso(...a: unknown[]): Promise<any> { (globalThis as any).__logged = a; return snapshot }
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
const THEMES = { dark: {}, light: { 'tempo-theme': 'light' }, night: { 'nexus-night': 'on' }, 'high contrast': { 'nexus-high-contrast': '1' } }
const HD = at(1920, 1080, 100)
const cases = []
for (const size of [FLOOR, HD])
  for (const screen of ['phone', 'cw']) {
    for (const lang of ['en', 'de', 'ru']) for (const text of ['normal', 'large', 'larger']) cases.push({ size, screen, lang, text, theme: 'dark' })
    for (const theme of Object.keys(THEMES).slice(1)) cases.push({ size, screen, lang: 'en', text: 'normal', theme })
  }

const reds = []
const red = (why) => { reds.push(why); console.error(`started: RED — ${why}`) }

/** What is on screen now, scrolled to its top: the boxes that must stand still, and the marks. */
const READ = `(async () => {
  for (const m of document.querySelectorAll('main, .radio-dock-form .pane-body')) m.scrollTop = 0
  await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)))
  const seen = (s, r = document) => [...r.querySelectorAll(s)].filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden')
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100).join(' ') }
  const top = (e) => { const r = e.getBoundingClientRect(), h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!h && e.contains(h) }
  const one = (s) => { const e = seen(s)[0]; return e ? { box: box(e), top: top(e) } : null }
  const ink = document.createElement('i'); ink.style.cssText = 'background:var(--accent)'; document.body.append(ink)
  const accent = getComputedStyle(ink).backgroundColor; ink.remove()
  const mark = (s, words) => { const e = seen(s)[0]; if (!e) return null; const c = getComputedStyle(e)
    return { words: seen(words, e).map((w) => w.textContent).join('|'), filled: c.backgroundColor === accent, on: e.hasAttribute('data-started'), ring: c.animationName !== 'none', dur: parseFloat(c.animationDuration) } }
  const nav = seen('.shell-area, .shell-section'), id = (e) => e.dataset.area ?? e.dataset.section
  const dots = [...document.querySelectorAll('.shell-waiting-dot')].map((d) => { const b = d.closest('button'), r = d.getBoundingClientRect(), q = b.getBoundingClientRect()
    return id(b) + (r.width >= 6 && r.x >= q.x && r.right <= q.right && r.y >= q.y && r.bottom <= q.bottom && getComputedStyle(d).backgroundColor === accent ? '' : ' (not drawn inside it)') })
  return { view: localStorage.getItem('nexus.view'), dialog: !!document.querySelector('[role="dialog"]'), stop: one('.cockpit-txstrip .op-btn.stop'), ptt: one('.ph-ptt'),
    call: seen('.le-call')[0]?.value, form: document.querySelector('.radio-dock-log')?.dataset.form,
    line: seen('.radio-dock-log *').filter((e) => e.matches('button, input, textarea, select, label')).map((e) => (e.className || e.tagName) + ' ' + box(e)),
    nav: nav.map((e) => id(e) + ' ' + box(e)), start: mark('.le-start', '.le-start-label > *'), key: mark('.radio-dock-formbtn', '.radio-dock-formfaces > *'), dots } })()`

const app = await startApp('started', { stub: STUB, production: true })
let code = 0
const caseName = (c) => `${c.screen} ${c.size.name} ${c.lang} ${c.text} ${c.theme}`
const page = async (c, media) => {
  const bad = (why) => red(`${caseName(c)}: ${why}`)
  const p = await app.openPage(c.screen, c.size, { ...SEEN, 'nexus-ui-scale-mode': '100', ...THEMES[c.theme], 'nexus.locale': c.lang, 'nexus-text-size': c.text,
    'probe.radio': JSON.stringify({ dialMhz: c.screen === 'cw' ? 14.03 : 14.25, band: '20m', catOk: true, txAllowed: true, txEnabled: true }) })
  if (media) await p.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  const read = () => p.evaluate(READ)
  /** `sel` is brought into view (the screen scrolled to its foot, where the open form has the most room: at Larger text
   *  on 1366×768 it has next to none at the top; then the form itself), the pointer goes to it, presses, and leaves again, so nothing read afterwards is a hover. */
  const press = async (sel, wait = 350) => {
    const q = await p.evaluate(`(async () => { for (const m of document.querySelectorAll('main')) m.scrollTop = m.scrollHeight; await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)))
      const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.getClientRects().length > 0); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [r.x + r.width / 2, r.y + r.height / 2, !!h && e.contains(h)] })()`)
    if (!q) throw new Error(`no ${sel} on screen`)
    if (!q[2]) bad(`REACH: ${sel} is covered or out of view where it is pressed`)
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: q[0], y: q[1], ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) })
    await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: c.size.h - 1 })
    await sleep(wait)
  }
  const drawn = async () => {
    const m = await app.settle(p, `document.querySelector('.cockpit-txstrip .op-btn.stop') && document.querySelector('.radio-dock-log .le-call') && localStorage.getItem('nexus.view') === ${JSON.stringify(c.screen)} ? ${READ} : null`)
    if (!m) throw new Error(`${c.screen} never drew`)
    if (m.dialog) throw new Error('a dialog covers the screen')
    return m
  }
  const goto = async (screen) => {
    await press('.shell-area[data-area="operate"]', 600)
    if (await p.evaluate(`localStorage.getItem('nexus.view')`) !== screen) await press(`.shell-section[data-section="${screen}"]`, 600)
  }
  return { p, read, press, drawn, goto }
}

async function run(c) {
  const name = caseName(c)
  const bad = (why) => red(`${name}: ${why}`)
  const h = await page(c)
  const { p, read, press } = h
  try {
    const empty = await h.drawn()
    const on = await p.evaluate(`(() => { const d = document.documentElement.dataset; return { light: d.theme === 'light', night: d.night === '1', 'high contrast': d.contrast === 'high', dark: d.theme === 'dark' }[${JSON.stringify(c.theme)}] })()`)
    if (!on) throw new Error(`${name}: the theme is not on`)
    const still = (what, a, b) => { const moved = b.filter((x, i) => x !== a[i]); if (a.length !== b.length || moved.length) bad(`STILL ${what}: ${moved[0] ?? 'a control came or went'} (was ${a.find((x, i) => x !== b[i])})`) }
    const stops = (what, m) => {
      for (const k of c.screen === 'phone' ? ['stop', 'ptt'] : ['stop']) {
        if (!m[k]) bad(`STOP ${what}: ${k} is not drawn`)
        else if (m[k].box !== empty[k]?.box) bad(`STOP ${what}: ${k} moved from ${empty[k]?.box} to ${m[k].box}`)
        else if (!m[k].top) bad(`STOP ${what}: something covers ${k}`)
      }
    }
    /** The bar and the row with every dot taken out, then put back. */
    const undotted = async () => {
      const hide = (v) => p.evaluate(`document.querySelectorAll('.shell-waiting-dot').forEach((d) => { d.style.display = '${v}' }), 1`)
      await hide('none')
      const { nav } = await read()
      await hide('')
      return nav
    }
    const marks = (what, m, want) => {
      const got = { start: m.start && m.start.on && m.start.filled, key: m.key && m.key.on && m.key.filled, dots: m.dots.join(',') }
      for (const [k, v] of Object.entries(want)) if ((got[k] || false) !== (v || false)) bad(`MARKS ${what}: ${k} is ${JSON.stringify(got[k])}, not ${JSON.stringify(v)}`)
    }
    stops('at first', empty)
    marks('empty line', empty, { key: false, dots: '' })
    await press('.radio-dock-log .le-call')
    await p.call('Input.insertText', { text: 'K1ABC' })
    await sleep(1200)
    const typed = await read()
    stops('call typed', typed)
    marks('call typed', typed, { key: false, dots: '' })
    await press('.radio-dock-formbtn', 600)
    const open = await read()
    stops('form open', open)
    marks('form open', open, { start: false })
    // The page itself notes each ring that starts, from before the press: it lasts 0.7 s, and a look at one moment
    // comes before it or after it on a busy computer.
    await p.evaluate(`globalThis.__rings = 0; document.addEventListener('animationstart', (e) => { if (e.animationName === 'le-start-ring' && e.target.matches('.le-start')) globalThis.__rings++ }, true); 1`)
    await press('.le-start', 60)
    const pressed = await read()
    const startUnix = Math.floor(Date.now() / 1000)
    stops('Start just pressed', pressed)
    await sleep(1100)
    if (!(await p.evaluate('globalThis.__rings'))) bad('RING: Start was pressed and no ring ran')
    const started = await read()
    stops('started', started)
    marks('started', started, { start: true, dots: '' })
    if (started.start.ring) bad('RING: still running a second after the press')
    if (!/\d\d:\d\d/.test(started.start.words)) bad(`MARKS started: the button reads "${started.start.words}", with no time`)
    still('Start pressed', open.line, started.line)
    await press('.radio-dock-formbtn', 600)
    const folded = await read()
    stops('folded', folded)
    marks('folded', folded, { key: true })
    if (!/^\d\d:\d\d ▴$/.test(folded.key.words)) bad(`MARKS folded: the key reads "${folded.key.words}"`)
    still('the mark on the folded key', typed.line, folded.line)
    const other = c.screen === 'phone' ? 'cw' : 'phone'
    await press(`.shell-section[data-section="${other}"]`, 1200)
    const across = await read()
    if (across.view !== other) throw new Error(`${other} did not open`)
    marks(`from ${other}`, across, { key: false, dots: c.screen })
    still(`the dot on the ${c.screen} tab`, await undotted(), across.nav)
    await press('.shell-area[data-area="log"]', 1200)
    const away = await read()
    marks('from the Logbook', away, { dots: 'operate' })
    still('the dot on Operate', await undotted(), away.nav)
    await h.goto(c.screen)
    const back = await h.drawn()
    stops('back', back)
    marks('back', back, { key: true, dots: '' })
    if (back.call !== 'K1ABC') bad(`LOG: the contact did not come back ("${back.call}")`)
    await press('.radio-dock-formbtn', 60)
    const reopened = await read()
    if (reopened.start?.ring) bad('RING: ran as the form opened on the way back')
    await sleep(500)
    marks('back, form open', await read(), { start: true })
    stops('back, form open', await read())
    await press('.le-log-btn', 800)
    const logged = await read()
    const rec = await p.evaluate('globalThis.__logged?.[0] ?? null')
    if (!rec || rec.call !== 'K1ABC' || Math.abs(rec.whenUnix - startUnix) > 1) bad(`LOG: wrote ${JSON.stringify(rec && { call: rec.call, whenUnix: rec.whenUnix })}, Start was pressed at ${startUnix}`)
    stops('logged', logged)
    marks('logged', logged, { start: false, key: false, dots: '' })
  } finally { await h.p.close() }
}

/** The ring where the system asks for reduced motion, and the two controls. */
async function extras() {
  const c = { size: FLOOR, screen: 'phone', lang: 'en', text: 'normal', theme: 'dark' }
  const h = await page(c, true)
  await h.drawn()
  await h.press('.radio-dock-log .le-call')
  await h.p.call('Input.insertText', { text: 'K1ABC' })
  await sleep(400)
  await h.press('.radio-dock-formbtn', 600)
  await h.press('.le-start', 60)
  const m = await h.read()
  if (!(m.start.dur <= 0.01)) red(`RING: ${m.start.dur} s long with reduced motion asked for`)
  if (!m.start.on) red('MARKS: no mark with reduced motion asked for')
  await h.p.evaluate(`document.querySelector('.radio-dock-formbtn').style.paddingRight = '16px', 1`)
  const wide = await h.read()
  if (!wide.line.some((x, i) => x !== m.line[i])) red('CONTROL: a Form key 6 px wider was not caught, so STILL cannot fail')
  await h.p.evaluate(`(() => { const [x, y, w, t] = ${JSON.stringify(wide.stop.box)}.split(' '), d = document.createElement('div'); d.style.cssText = \`position:fixed;z-index:99999;left:\${x}px;top:\${y}px;width:\${w}px;height:\${t}px\`; document.body.append(d); return 1 })()`)
  if ((await h.read()).stop.top) red('CONTROL: a cover over Stop TX was not caught, so STOP cannot fail')
  await h.p.close()
}

try {
  await extras()
  await pool(cases.map((c) => () => run(c)), 4)
  console.log(`started: ${cases.length} cases (Phone and CW; ${FLOOR.name} and ${HD.name}; three languages at three text sizes, and every theme)`)
  code = reds.length ? 1 : 0
} catch (e) {
  console.error(`started: could not be judged: ${e.stack ?? e}`)
  code = 2
} finally {
  await app.stop()
}
console.log(code === 0 ? 'started: PASS' : `started: FAIL (${reds.length} red)`)
process.exit(code)
