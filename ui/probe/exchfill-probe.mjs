// "+ 599 MCHE", your contest exchange at one press in JS8, Tempo and SSTV, in the real app, in real Chrome:
// `scripts/browser-probe --desktop exchfill`.
//
// Each screen is opened without a contest exchange and with one, at 1366×768 in each of the nine languages, and in English
// at 1280×720, 1920×1080 and (the transmit controls) at 780×438:
//   (a) NO STRIP GETS TALLER AND NOTHING MOVES: the transmit strip, the dock, the line the button stands in, Send and Stop TX
//       have the same boxes with the button as without it (Tempo's message box gives up width, never height);
//   (b) the button is whole inside the window, with the longest exchange whole on it from 1366×768 up, and takes the press
//       at its middle (SSTV's brought into view first);
//   (c) one real click on it puts the exchange in the message, and on SSTV's picture as one more text; the screen then
//       stands as with the same words typed (typed words bring JS8's airtime, and with it a second line, by themselves),
//       and Stop TX is still the topmost thing where it stands.
// THE CONTROL, run on every screen: the button planted 60 px tall must be caught by (a).
//
// EXCHFILL_SHOTS=<dir>: pictures at 1366×768, dark and light, in English.
// exit: 0 every check held · 1 a red (a screen that never drew is one), or a control that could not fail
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pool, sleep, startApp } from './realapp.mjs'
import { atOrAboveFloor, BELOW_FLOOR, FHD, FHD_150, FLOOR } from './sizes.mjs'

const SHOTS = process.env.EXCHFILL_SHOTS
const LANGS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
/** A state party's: the longest of the built-in contests' exchanges. */
const LONG = '599 MCHE'
const STUB = `
;{ const x = localStorage.getItem('probe.exchange'); if (x) snapshot.contestExchange = x
   if (location.hash.startsWith('#chat')) { snapshot.activePeer = 'K6PQR'; snapshot.mode = 'chat'; snapshot.conversations = [{ peer: 'K6PQR', messages: [], unread: 0 }] } }
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen', 'nexus.connect.chaseDefault.v1', 'nexus.connect.bestTimes.v1'].map((k) => [k, '1']))
/** Where the button stands, and what holds the words once it is pressed. */
const SCREENS = {
  js8: { line: '.js8-compose-row', keys: '.kbd-keys', send: '.js8-send', text: '.js8-compose' },
  chat: { line: '.tempo-send', send: '.tempo-send .send-btn', text: '.composer-input' },
  sstv: { line: '.sstv-ov-presets', send: null, text: '.sstv-ov-text' },
}
const SEE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => !e.closest('[hidden]') && e.getBoundingClientRect().height > 0)`
const MEASURE = ({ line, send, keys }) => `(() => {
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  const top = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === e || e.contains(h)) }
  const l = ${SEE(line)}, stop = ${SEE('.op-btn.stop')}, b = ${SEE('.exch-fill')}
  if (!l || !stop) return null
  return { strip: box(${SEE('.cockpit-txstrip')}), dock: box(${SEE('.cockpit-txdock')}), line: box(l), keys: ${keys ? `box(${SEE(keys)})` : 'null'}, send: ${send ? `box(${SEE(send)})` : 'null'}, stop: box(stop), stopTop: top(stop),
    button: b && { ...box(b), top: top(b), whole: (() => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 })(), cut: b.scrollWidth > b.clientWidth + 1 },
    input: box(${SEE('.js8-compose, .composer-input')}) }
})()`
const PICTURE = `(async () => {
  const c = document.createElement('canvas'); c.width = 640; c.height = 480
  const g = c.getContext('2d'); g.fillStyle = '#2f6f9f'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#3f7f4f'; g.fillRect(0, 300, 640, 180)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'field-day.png', { type: 'image/png' }))
  const input = document.querySelector('main input[type=file]'); if (!input) return false
  input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true
})()`

const reds = []
const app = await startApp('exchfill', { stub: STUB })
const near = (a, b) => Math.abs(a - b) <= 0.5
/** What (a) finds between the screen without the button and with it. */
const moved = (was, is) => [
  ...['strip', 'dock', 'line', 'keys', 'send'].filter((k) => was[k] && is[k] && !near(was[k].h, is[k].h)).map((k) => `${k} is ${is[k].h.toFixed(1)} px tall, ${was[k].h.toFixed(1)} without the button`),
  ...['strip', 'dock', 'line', 'keys', 'send', 'stop'].filter((k) => was[k] && is[k] && !near(was[k].y, is[k].y)).map((k) => `${k} moved ${(is[k].y - was[k].y).toFixed(1)} px down`),
  !['x', 'y', 'w', 'h'].every((k) => near(was.stop[k], is.stop[k])) && 'Stop TX moved',
].filter(Boolean)

async function open(route, size, lang, exchange, theme = 'dark') {
  const s = SCREENS[route]
  const p = await app.openPage(route, size, { ...SEEN, 'nexus.locale': lang, 'tempo-theme': theme, ...(exchange ? { 'probe.exchange': exchange } : {}) })
  const read = () => app.settle(p, MEASURE(s))
  if (route === 'sstv') {
    for (let i = 0; i < 60 && !(await p.evaluate(PICTURE).catch(() => false)); i++) await sleep(250)
    for (let i = 0; i < 40 && !(await p.evaluate(`!!${SEE(s.line)}`)); i++) await sleep(250)
    await p.evaluate(`(() => { ${SEE(s.line)}?.scrollIntoView({ block: 'center' }); return 1 })()`)
  }
  return { ...p, s, read }
}

async function row(route, size, lang) {
  const name = `${route} ${size.name ?? `${size.w}×${size.h}`} ${lang}`
  const red = (why) => { reds.push(why); console.error(`exchfill: RED (${name}): ${why}`) }
  const a = await open(route, size, lang, null)
  const was = await a.read()
  let typed = null
  if (route !== 'sstv' && was) {
    await a.evaluate(`(${SEE(SCREENS[route].text)}).focus(); 1`)
    await a.call('Input.insertText', { text: LONG })
    typed = await a.read()
  }
  await a.close()
  const b = await open(route, size, lang, LONG)
  try {
    const is = await b.read()
    if (!was || !is) return red(`the screen never drew: ${JSON.stringify({ was, is })}`)
    if (was.button) red('the button is there without a contest')
    if (!is.button) return red('the button is not there with one')
    if (await b.evaluate(`!!document.querySelector('[role=dialog]')`)) red('a dialog covers the screen')
    moved(was, is).forEach(red)
    if (is.button.cut && atOrAboveFloor(size)) red('the exchange is cut on the button')
    if (size !== BELOW_FLOOR) {
      if (!is.button.whole) red(`the button is not whole in the window: ${JSON.stringify(is.button)}`)
      if (!is.button.top) red('the button does not take the press')
      await b.evaluate(`document.activeElement?.blur(); 1`)
      const at = { x: is.button.x + is.button.w / 2, y: is.button.y + is.button.h / 2, button: 'left', clickCount: 1 }
      await b.call('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...at })
      await b.call('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...at })
      await sleep(300)
      const text = await b.evaluate(`${SEE(b.s.text)}?.value ?? null`)
      if (text !== LONG) red(`after the press the text reads ${JSON.stringify(text)}`)
      const after = await b.read()
      if (typed) moved(typed, after).forEach((w) => red(`after the press, against the same words typed, ${w}`))
      if (!after.stopTop) red('after the press Stop TX is covered')
    }
    // The control.
    await b.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.exch-fill { min-height: 60px !important }'; document.head.append(s); return 1 })()`)
    if (!moved(was, await b.read()).length) red('CONTROL: a button 60 px tall was not caught')
    console.log(`exchfill: ${name}: the line ${is.line.h.toFixed(1)} px, the button ${is.button.w.toFixed(0)}×${is.button.h.toFixed(0)}${is.input ? `, the message box ${is.input.w.toFixed(0)} px wide (${was.input.w.toFixed(0)} without)` : ''}`)
  } finally {
    await b.close()
  }
}

async function shot(route, theme) {
  const p = await open(route, FLOOR, 'en', '1H WI', theme)
  await p.read()
  const press = () => p.evaluate(`(() => { ${SEE('.exch-fill')}.click(); return 1 })()`)
  const save = async (n) => writeFile(join(SHOTS, `exchange-${route === 'chat' ? 'tempo' : route}-${theme}-${n}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  await save('1-before')
  await press()
  await sleep(400)
  await save('2-pressed')
  await p.close()
}

try {
  const routes = Object.keys(SCREENS)
  await pool(routes.flatMap((r) => [...LANGS.map((l) => () => row(r, FLOOR, l)), ...[FHD_150, FHD, BELOW_FLOOR].map((s) => () => row(r, s, 'en'))]), 4)
  if (SHOTS) for (const r of routes) for (const theme of ['dark', 'light']) await shot(r, theme)
} finally {
  await app.stop()
}
console.log(reds.length ? `exchfill: ${reds.length} RED` : 'exchfill: every check held')
process.exit(reds.length ? 1 : 0)
