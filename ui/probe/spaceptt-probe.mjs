// ON PHONE ONE PRESS OF SPACE DOES ONE THING, in the real app in real Chrome with a real held key (the press, its
// repeats, the release): `scripts/browser-probe --desktop spaceptt`.
//
// Space is Phone's talk key and also how a keyboard presses a focused button. With the keyboard on the Help button it
// did both: the radio keyed, Help opened, a repeat chose Welcome and its dialog covered Stop TX. Held here, at the floor:
//   BARS     Lock off, on EVERY button of the top bars, the radio's header and the transmit strip: a held Space keys
//            once, unkeys once as it comes up, and presses nothing (no click, no menu, no dialog, nothing unfolded);
//   ENTER    the same buttons: Enter presses each one, and keys nothing;
//   HELP     after Help then Esc, and after Report a problem then Esc: a held Space keys once, Stop TX stays on top, and
//            letting go unkeys; and on Report's own Close button, which Enter then presses;
//   POINTER  Space already talking, Help opened by the mouse and the pointer left on its first item: nothing is chosen;
//   LOCK     Lock on: Space opens Help and chooses nothing more however long it is held, and presses Report's Close
//            once, keying nothing; an over keyed with Space on PTT presses nothing where the mouse goes next and goes on.
// CONTROL: a press planted on Space must be caught by BARS' own reading.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the screen never drew
import { startApp, sleep } from './realapp.mjs'
import { FLOOR } from './sizes.mjs'

const STUB = `
const sent: string[] = ((globalThis as any).__sent = [])
export async function setPtt(on: boolean): Promise<any> { sent.push('ptt ' + on); return snapshot }
export async function haltTx(): Promise<any> { sent.push('halt'); return snapshot }
export async function setTxEnabled(on: boolean): Promise<any> { sent.push('tx ' + on); return snapshot }
export async function setTune(on: boolean): Promise<any> { sent.push('tune ' + on); return snapshot }
export async function stopVoice(): Promise<any> { return snapshot }
export async function problemReportBuild(): Promise<any> { throw new Error('this station has none') }
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))
const RADIO = { txEnabled: true, txAllowed: true, catOk: true, transmitting: false, dialMhz: 14.25, band: '20m', sideband: 'USB', operatingMode: 'USB' }
const BUTTONS = `[...document.querySelectorAll('.shell-bar, .shell-row, .radio-head, .cockpit-header, .cockpit-txstrip')].flatMap((b) => [...b.querySelectorAll('button:enabled, a[href], [role="button"]')])
  .filter((e, i, all) => all.indexOf(e) === i && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.readout.editable'))`
const HELP = `[...document.querySelectorAll('.shell-tools [aria-haspopup="menu"]')].find((e) => e.textContent.trim() === 'Help')`
const REPORT = `[...document.querySelectorAll('[role="menuitem"]')].at(-1)`
const CLOSE = `document.querySelector('.report-dialog .confirm-actions button')`
const LOCK = `document.querySelector('.ph-lock input')`
const PTT = `document.querySelector('.ph-ptt')`

const reds = []
const red = (why) => { reds.push(why); console.error(`spaceptt: RED — ${why}`) }
const say = (s) => console.log(`spaceptt: ${s}`)
const app = await startApp('spaceptt', { stub: STUB })
let code = 0
try {
  const p = await app.openPage('phone', FLOOR, { ...SEEN, 'nexus-ui-scale-mode': '100', 'probe.radio': JSON.stringify(RADIO) })
  const drawn = await app.settle(p, `(() => { const h = ${HELP}, k = ${PTT}; return h && k && !k.disabled ? ${BUTTONS}.length : null })()`)
  if (!drawn) throw new Error('Phone never drew its bars and PTT')
  if (await p.evaluate(`!!document.querySelector('[role="dialog"]')`)) throw new Error('a dialog covers the screen before anything was pressed')

  const NAMES = { ' ': ['Space', 32, ' '], Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27, undefined] }
  const send = (type, k, autoRepeat = false) => {
    const [c, vk, text] = NAMES[k]
    return p.call('Input.dispatchKeyEvent', { type, key: k, code: c, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && text ? { text, autoRepeat } : {}) })
  }
  const repeats = async (k) => { for (let i = 0; i < 5; i++) { await sleep(30); await send('keyDown', k, true) } await sleep(80) }
  const hold = async (k = ' ') => { await send('keyDown', k); await sleep(60); await repeats(k) }
  const up = async (k = ' ') => { await send('keyUp', k); await sleep(80) }
  const tap = async (k) => { await send('keyDown', k); await up(k); await sleep(250) }
  const mouse = async (expr, press = true) => {
    const at = await p.evaluate(`(() => { const q = (${expr})?.getBoundingClientRect(); return q ? [q.left + q.width / 2, q.top + q.height / 2] : null })()`)
    if (!at) throw new Error(`nothing on screen to point at: ${expr}`)
    for (const type of press ? ['mouseMoved', 'mousePressed', 'mouseReleased'] : ['mouseMoved'])
      await p.call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) })
    await sleep(300)
  }
  const focus = async (expr) => { if (!await p.evaluate(`(() => { const e = ${expr}; e.focus({ preventScroll: true }); return document.activeElement === e })()`)) throw new Error(`would not take the keyboard: ${expr}`) }
  const clear = () => p.evaluate('__sent.length = 0, __clicks = 0, 1')
  /** What was sent to the station, the clicks any control got, what is open, and whether Stop TX is on top. */
  const read = () => p.evaluate(`(() => {
    const s = [...document.querySelectorAll('.cockpit-txstrip .op-btn.stop')].find((e) => e.getClientRects().length > 0), q = s?.getBoundingClientRect()
    const hit = q && document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return { sent: __sent.join(', '), clicks: __clicks, menu: !!document.querySelector('[role="menu"]'), dialog: !!document.querySelector('[role="dialog"]'),
      open: document.querySelectorAll('[aria-expanded="true"]').length, stop: !!hit && s.contains(hit), view: localStorage.getItem('nexus.view') } })()`)
  // Every click any control gets, counted on its way down. __hush: counted and kept from the control, so that ENTER can
  // press every button of the bars and still be on the same screen.
  await p.evaluate(`window.__clicks = 0, window.__hush = false, window.addEventListener('click', (e) => { __clicks++; if (__hush) { e.preventDefault(); e.stopImmediatePropagation() } }, true), 1`)
  const expect = (what, got, want) => {
    const bad = Object.entries(want).filter(([k, v]) => got[k] !== v)
    if (bad.length) red(`${what}: ${bad.map(([k, v]) => `${k} is ${JSON.stringify(got[k])}, not ${JSON.stringify(v)}`).join('; ')}`)
    return bad.length === 0
  }
  /** Everything put away again, whatever a red left open. */
  const rest = async () => { for (let i = 0; i < 3 && await p.evaluate(`!!document.querySelector('[role="menu"], [role="dialog"], .shell-bar [aria-expanded="true"], .shell-row [aria-expanded="true"]')`); i++) await tap('Escape'); await clear() }
  const talks = async (what, idle) => {
    await clear()
    await hold()
    const during = await read()
    await up()
    const after = await read()
    const quiet = { clicks: 0, menu: idle.menu, dialog: idle.dialog, open: idle.open, view: 'phone' }
    const ok = expect(`${what}, Space held`, during, { sent: 'ptt true', stop: idle.stop, ...quiet })
    return expect(`${what}, Space let go`, after, { sent: 'ptt true, ptt false', ...quiet }) && ok
  }

  const names = await p.evaluate(`${BUTTONS}.map((e) => (e.getAttribute('aria-label') || e.textContent || e.title).trim().replace(/\\s+/g, ' ').slice(0, 40))`)
  if (!names.includes('Help') || names.length < 12) throw new Error(`the bars' buttons were not found: ${JSON.stringify(names)}`)
  say(`the ${names.length} buttons: ${names.join(' | ')}`)
  await rest()
  const idle = await read()
  let held = 0, entered = 0
  for (let i = 0; i < names.length; i++) {
    await focus(`${BUTTONS}[${i}]`)
    if (await talks(`BARS "${names[i]}"`, idle)) held++
    await rest()
  }
  await p.evaluate('__hush = true')
  for (let i = 0; i < names.length; i++) {
    await focus(`${BUTTONS}[${i}]`)
    await clear()
    await tap('Enter')
    const got = await read()
    if (got.clicks === 0 && !got.menu) red(`ENTER "${names[i]}": not pressed`)
    else if (/ptt|tx|tune/.test(got.sent)) red(`ENTER "${names[i]}": sent ${got.sent}`)
    else entered++
    await rest()
  }
  await p.evaluate('__hush = false')
  say(`BARS: a held Space talks and presses nothing on ${held} of ${names.length}; ENTER presses ${entered} of ${names.length}`)

  // CONTROL: a press on Space, planted ahead of the app's own listeners.
  await p.evaluate(`window.__plant = (e) => { if (e.code === 'Space' && !e.repeat) document.activeElement.dispatchEvent(new MouseEvent('click', { bubbles: true })) }, document.body && window.addEventListener('keydown', __plant, true), __hush = true`)
  await focus(HELP)
  await clear()
  await hold()
  const planted = await read()
  await up()
  await p.evaluate(`window.removeEventListener('keydown', __plant, true), __hush = false`)
  if (planted.clicks === 0) red('CONTROL: a press planted on Space was not caught, so BARS cannot fail')
  await rest()

  for (const [what, open] of [['Help, then Esc', async () => { await mouse(HELP); await tap('Escape') }],
    ['Report a problem, then Esc', async () => { await mouse(HELP); await mouse(REPORT); if (!await p.evaluate(`!!${CLOSE}`)) throw new Error('Report a problem did not open'); await tap('Escape') }]]) {
    await open()
    const at = await p.evaluate(`document.activeElement?.textContent?.trim().slice(0, 20) || document.activeElement?.tagName`)
    const s = await read()
    if (s.menu || s.dialog) throw new Error(`${what}: still open`)
    if (await talks(`HELP after ${what} (the keyboard on "${at}")`, s)) say(`HELP after ${what} (the keyboard on "${at}"): talks, presses nothing, Stop TX on top`)
    await rest()
  }
  await mouse(HELP); await mouse(REPORT)
  await focus(CLOSE)
  if (await talks("HELP on Report's Close", await read())) say("HELP on Report's Close: talks, and the dialog stays")
  await clear()
  await focus(CLOSE); await tap('Enter')
  expect("HELP on Report's Close, Enter", await read(), { sent: '', dialog: false })
  await rest()

  await p.evaluate('document.activeElement?.blur(), 1')
  await clear()
  await hold()
  await mouse(HELP)
  const first = `document.querySelector('[role="menuitem"]')`
  await mouse(first, false)
  await repeats(' ')
  const over = await read()
  await up()
  if (expect('POINTER on an item, Space held', over, { sent: 'ptt true', menu: true, dialog: false, clicks: 1 })
    && expect('POINTER on an item, Space let go', await read(), { sent: 'ptt true, ptt false', dialog: false })) say('POINTER on an item of Help while talking: nothing chosen, and letting go unkeys')
  await rest()

  await mouse(LOCK)
  if (!await p.evaluate(`${LOCK}.checked`)) throw new Error('Lock did not tick')
  await clear()
  await focus(HELP)
  await hold(); await up()
  let ok = expect('LOCK, Space held on Help', await read(), { sent: '', menu: true, dialog: false, clicks: 0 })
  await rest()
  await mouse(HELP); await mouse(REPORT)
  await focus(CLOSE)
  await clear()
  await hold(); await up(); await sleep(300)
  ok = expect("LOCK, Space held on Report's Close", await read(), { sent: '', dialog: false, clicks: 1 }) && ok
  await rest()
  await focus(PTT)
  await hold()
  await mouse(HELP); await mouse(first, false)
  await repeats(' ')
  await up()
  ok = expect('LOCK, an over keyed with Space on PTT, the pointer on an item of Help', await read(), { sent: 'ptt true', menu: true, dialog: false }) && ok
  await tap('Escape')
  ok = expect('LOCK, then Esc', await read(), { sent: 'ptt true, halt', menu: false }) && ok
  if (ok) say('LOCK: Space presses once and keys only on PTT; a locked over goes on, and Esc stops it')
  code = reds.length ? 1 : 0
} catch (e) {
  console.error(`spaceptt: could not be judged: ${e.stack ?? e}`)
  code = 2
} finally {
  await app.stop()
}
console.log(code === 0 ? 'spaceptt: PASS' : `spaceptt: FAIL (${reds.length} red)`)
process.exit(code)
