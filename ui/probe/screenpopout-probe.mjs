// A screen in a window of its own, in the real app, in real Chrome: `scripts/browser-probe --desktop screenpopout`.
//
// What jsdom cannot see (App.screenPopOut.test.tsx and DetachedPanel.logbook.test.tsx hold the rest), with src/api.ts
// swapped for probe/waterfalls-api.ts (realapp.mjs) and a log of 400 contacts:
//   (a) A REAL RIGHT-CLICK ON THE Log AREA'S BUTTON, FROM FT, at the comfort floor and at 1366×768 at 175 %, with the
//       area's quick list open under the pointer: the Logbook's window is asked for once, FT stays on show, no menu is
//       left on screen, and Stop TX stands where it stood, topmost at its centre. The same for a screen with no window
//       (Phone, in the Operate area's list), whose answer is a message: it does not cover Stop TX either. And
//       Shift+F10 on a focused area button opens that area's screen.
//   (b) THE LOGBOOK'S WINDOW at the size it opens at and the smallest it drags down to (read from src-tauri/src/lib.rs),
//       in both themes: contacts are drawn, nothing scrolls the page sideways, and every toolbar button is inside the
//       window and topmost at its centre; at its opening size the toolbar is one line.
//   (c) THE LOGBOOK IN THE MAIN WINDOW at the comfort floor, in every language: Tools opens a tray with ⧉ Pop out in
//       it, whole and topmost.
//   (d) MEMORIES IN ITS OWN WINDOW BESIDE THE MAIN ONE, two real windows of one browser storage and one saved file, on a
//       list from an earlier day: a channel added, renamed, moved and deleted in either is so in both and in the file,
//       and neither window's next change puts back what the other's had changed.
// THE CONTROLS, run every time: a sheet laid over Stop TX must be caught by (a)'s reading, and one laid over Log QSO by
// (b)'s.
//
// SCREENPOPOUT_SHOTS=<dir> also saves pictures.
//
// exit: 0 every check held · 1 a red (a screen that never drew is one), or a control that could not fail
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep } from './realapp.mjs'
import { BELOW_FLOOR, FLOOR } from './sizes.mjs'

const STUB = `
const rows = Array.from({ length: 400 }, (_, i) => ({ id: 'id-' + i, call: ['DL1ABC', 'K1ABC', 'JA1XYZ', 'VK3ABC', 'G4XYZ'][i % 5], grid: 'JO31', band: ['20m', '40m', '15m'][i % 3], freqMhz: [14.074, 7.074, 21.074][i % 3], mode: 'FT8', rstSent: '-10', rstRcvd: '-12', name: 'Operator', qth: 'Town', comment: 'A comment', notes: null, country: ['Fed. Rep. of Germany', 'United States', 'Japan', 'Australia', 'England'][i % 5], whenUnix: 1766700000 - i * 900, confirmed: i % 3 === 0, awardConfirmed: i % 3 === 0 }))
export async function askLog(q: any): Promise<any> { return (await import('../src/features/logAnswers.testkit')).answerAs(q, rows as any) }
export async function openPanelWindow(p: string): Promise<void> { localStorage.setItem('probe.opened', (localStorage.getItem('probe.opened') ?? '') + p + ' ') }
export function subscribeSnapshot(fn: any): () => void { fn(snapshot); const id = setInterval(() => fn({ ...snapshot }), 300); return () => clearInterval(id) }
export async function logOperators(): Promise<any> { return [] }
export async function logActivations(): Promise<any> { return [] }
export async function lotwSatNames(): Promise<any> { return [] }
export async function eqslSentMarkReview(): Promise<any> { return [] }
export async function callbookUpdateStatus(): Promise<any> { return { running: false } }
export async function callbookUpdateTakeEnd(): Promise<any> { return null }
export async function sharedLogOverview(): Promise<any> { return { role: 'own' } }
export async function uiStateLoad(): Promise<any> { return JSON.parse(localStorage.getItem('probe.file') ?? '{}') }
export async function uiStateSave(state: any): Promise<any> { localStorage.setItem('probe.file', JSON.stringify(state)); return true }
`
const LANGS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
// The Needed board opens its own window at launch unless told not to: off, so the only windows asked for are the probe's.
const HOME = { 'nexus.logbook.globe': 'off', 'nexus.needed.autopop': 'off' }
const SHOTS = process.env.SCREENPOPOUT_SHOTS || ''

const rust = await readFile(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8')
/** The size `fn` gives the Logbook's window, or the one it gives a window it does not name. */
function rustSize(fn) {
  const body = rust.slice(rust.indexOf(`fn ${fn}(`)).split('\n}\n')[0]
  const arm = body.match(/"logbook" => \(([\d.]+), ([\d.]+)\)/) ?? body.match(/_ => \(([\d.]+), ([\d.]+)\)/)
  if (!arm) throw new Error(`no size for the Logbook's window in ${fn}`)
  return { w: Number(arm[1]), h: Number(arm[2]), scale: 1 }
}

const app = await startApp('screenpopout', { stub: STUB })
const reds = []
const red = (what) => {
  reds.push(what)
  console.log(`  RED  ${what}`)
}
const picture = async (p, name) => {
  if (!SHOTS) return
  const shot = await p.call('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(SHOTS, `${name}.png`), Buffer.from(shot.data, 'base64'))
}

const TOP = `const top = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const h = document.elementFromPoint(x, y); return r.width > 0 && r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && !!h && (h === e || e.contains(h)) };`
/** FT with its Stop TX: where it is, whether it can be pressed, the screen on show, the lists open, the windows asked for. */
const FT = `(() => { ${TOP}
  const stop = [...document.querySelectorAll('[data-stop-control="stop-tx"]')].find((e) => e.getBoundingClientRect().width > 0)
  if (!stop || !document.querySelector('.shell-area[data-area="log"]')) return null
  const r = stop.getBoundingClientRect()
  return { stop: [Math.round(r.left), Math.round(r.top)], live: top(stop), view: localStorage.getItem('nexus.view'), menus: document.querySelectorAll('[role=menu]').length, opened: localStorage.getItem('probe.opened') ?? '' } })()`
const LOGBOOK = `(() => { ${TOP}
  const bar = document.querySelector('.logbook .log-toolbar')
  if (!bar || !document.querySelector('.logbook-row:not(.head):not(.placeholder)')) return null
  const buttons = [...bar.querySelectorAll('button')].filter((e) => e.getBoundingClientRect().width > 0)
  return { rows: [...document.querySelectorAll('.logbook-row:not(.head):not(.placeholder)')].filter(top).length, buttons: buttons.length, dead: buttons.filter((e) => !top(e)).map((e) => e.textContent), lines: new Set(buttons.map((e) => Math.round(e.getBoundingClientRect().bottom))).size, sideways: document.documentElement.scrollWidth - innerWidth } })()`
/** A sheet laid over `selector`'s own box. */
const cover = (selector) => `(() => { const r = ${selector}.getBoundingClientRect(); const s = document.createElement('div'); s.style.cssText = 'position:fixed;z-index:2147483647;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px'; document.body.appendChild(s); return 1 })()`
const middle = (selector) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`

async function hover(p, selector) {
  const at = await p.evaluate(middle(selector))
  if (!at) return null
  await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1] })
  await sleep(500)
  return at
}
async function rightClick(p, selector) {
  const at = await hover(p, selector)
  if (!at) return false
  for (const [type, buttons] of [['mousePressed', 2], ['mouseReleased', 0]]) {
    await p.call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'right', buttons, clickCount: 1 })
  }
  await sleep(700)
  return true
}
/** `after` against `before`, with `opened` the windows it should have asked for. */
function sameFt(what, before, after, opened) {
  console.log(`  ${what}: ${JSON.stringify(after)}`)
  if (!after) return red(`${what}: FT is not on show`)
  if (after.opened !== opened) red(`${what}: asked for "${after.opened}", not "${opened}"`)
  if (after.view !== before.view) red(`${what}: the screen on show changed from ${before.view} to ${after.view}`)
  if (after.menus) red(`${what}: a menu is left on screen`)
  if (!after.live || String(after.stop) !== String(before.stop)) red(`${what}: Stop TX is covered or moved (${JSON.stringify(after)})`)
}

try {
  for (const size of [FLOOR, BELOW_FLOOR]) {
    const name = `${size.w}×${size.h}`
    console.log(`(a) FT at ${name}`)
    const p = await app.openPage('operate', size, HOME)
    const before = await app.settle(p, FT)
    if (!before?.live) red(`(a) ${name}: FT never drew a live Stop TX: ${JSON.stringify(before)}`)
    else {
      await hover(p, '.shell-area[data-area="log"]')
      if (!(await p.evaluate(FT)).menus) red(`(a) ${name}: the Log area's list never opened, so its closing is not tested`)
      await rightClick(p, '.shell-area[data-area="log"]')
      sameFt(`(a) ${name}, right-click on Log`, before, await p.evaluate(FT), 'logbook ')
      await picture(p, `ft-right-click-${size.w}x${size.h}`)

      await hover(p, '.shell-area[data-area="operate"]')
      if (!(await rightClick(p, '[role=menu] [data-section="phone"]'))) red(`(a) ${name}: Phone is not in the Operate area's list`)
      sameFt(`(a) ${name}, right-click on Phone, which has no window`, before, await p.evaluate(FT), 'logbook ')
      await picture(p, `ft-no-window-${size.w}x${size.h}`)

      await p.evaluate(`document.querySelector('.shell-area[data-area="log"]').focus(); 1`)
      for (const type of ['keyDown', 'keyUp']) {
        await p.call('Input.dispatchKeyEvent', { type, key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 })
      }
      await sleep(500)
      sameFt(`(a) ${name}, Shift+F10 on Log`, before, await p.evaluate(FT), 'logbook logbook ')

      await p.evaluate(cover(`[...document.querySelectorAll('[data-stop-control="stop-tx"]')].find((e) => e.getBoundingClientRect().width > 0)`))
      if ((await p.evaluate(FT)).live) red(`(a) ${name} CONTROL: a sheet over Stop TX was not seen`)
    }
    await p.close()
  }

  const opens = rustSize('panel_default_inner')
  const least = rustSize('panel_min_inner')
  for (const theme of ['dark', 'light']) {
    for (const [what, size] of [['opening size', opens], ['smallest size', least]]) {
      const p = await app.openPage('logbook', size, { ...HOME, 'tempo-theme': theme })
      await p.call('Page.navigate', { url: `${app.origin}/?panel=logbook` })
      const m = await app.settle(p, LOGBOOK)
      const at = `(b) the Logbook's window, ${theme}, ${what} ${size.w}×${size.h}`
      console.log(`${at}: ${JSON.stringify(m)}`)
      if (!m) red(`${at}: it never drew the log`)
      else {
        if (m.rows < 5) red(`${at}: only ${m.rows} contacts can be read`)
        if (m.dead.length) red(`${at}: out of reach: ${m.dead.join(', ')}`)
        if (m.sideways > 0) red(`${at}: the page scrolls sideways by ${m.sideways} px`)
        if (size === opens && m.lines !== 1) red(`${at}: the toolbar is not one line`)
        await picture(p, `logbook-window-${theme}-${size.w}x${size.h}`)
        await p.evaluate(cover(`[...document.querySelectorAll('.logbook .log-toolbar button')].at(-1)`))
        if (!(await p.evaluate(LOGBOOK)).dead.length) red(`${at} CONTROL: a sheet over the last toolbar button was not seen`)
      }
      await p.close()
    }
  }

  for (const lang of LANGS) {
    const p = await app.openPage('logbook', FLOOR, { ...HOME, 'nexus.locale': lang })
    await app.settle(p, LOGBOOK)
    // Tools is the last of the four groups in every language.
    await p.evaluate(`[...document.querySelectorAll('.logbook .log-group')].at(-1)?.click(); 1`)
    const m = await app.settle(p, `(() => { ${TOP} const e = document.querySelector('.logbook .log-popout'); return e && { text: e.textContent, live: top(e), whole: e.scrollWidth <= e.clientWidth + 1 } })()`, 20)
    console.log(`(c) the Logbook at ${FLOOR.w}×${FLOOR.h}, ${lang}: ${JSON.stringify(m)}`)
    if (!m?.live || !m.whole) red(`(c) ${lang}: ⧉ Pop out is not whole and in reach in the Tools tray`)
    if (lang === 'en') await picture(p, 'logbook-main-tools-1366x768')
    await p.close()
  }

  {
    console.log('(d) Memories in two windows')
    const BANK = 'nexus.memory.bank.v2'
    const channel = (id, rxMhz) => ({ id, name: id, kind: 'other', rxMhz, mode: 'FM', groups: [], favorite: false, source: 'user', offsetDir: 'minus', toneMode: 'tone', ctcssEncHz: 88.5 })
    const bank = JSON.stringify({ version: 2, memories: [channel('Hill', 29.62), channel('Lake', 29.66)], groups: [] })
    const main = await app.openPage('memories', FLOOR, { ...HOME, [BANK]: bank, 'probe.file': JSON.stringify({ [BANK]: bank }) })
    const { browserContextId } = (await main.call('Target.getTargetInfo')).targetInfo
    const { targetId } = await app.browser.call('Target.createTarget', { url: `${app.origin}/?panel=memories`, newWindow: true, browserContextId })
    const { sessionId } = await app.browser.call('Target.attachToTarget', { targetId, flatten: true })
    const call = (m, params) => app.browser.call(m, params, sessionId)
    const popped = { call, evaluate: async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value }
    for (const w of [main, popped]) await w.call('Emulation.setFocusEmulationEnabled', { enabled: true })
    const LIST = `(() => { const rows = [...document.querySelectorAll('.mv-row .mv-row-name')]; return rows.length ? rows.map((e) => e.textContent) : null })()`
    const FILE = `JSON.parse(JSON.parse(localStorage.getItem('probe.file'))['${BANK}']).memories`
    const same = async (when, want) => {
      await sleep(700) // the change's own save, a quarter of a second after it
      const got = { main: await app.settle(main, LIST), own: await app.settle(popped, LIST), file: (await main.evaluate(FILE)).map((m) => m.name) }
      console.log(`  ${when}: ${want.join(', ')}`)
      for (const [where, list] of Object.entries(got)) if (String(list) !== String(want)) red(`(d) ${when}: ${where} has ${list}, not ${want}`)
    }
    const press = async (w, what) => {
      if (!(await w.evaluate(`(() => { const b = ${what}; b?.click(); return !!b })()`))) red(`(d) nothing to press: ${what}`)
      await sleep(250)
    }
    const row = (name) => `[...document.querySelectorAll('.mv-row')].find((r) => r.querySelector('.mv-row-name').textContent === '${name}')`
    /** Type a name over the one in the field that has the keyboard, and Enter. */
    const type = async (w, field, name) => {
      if (!(await w.evaluate(`(() => { const e = ${field}; e?.focus(); e?.select(); return !!e })()`))) return red(`(d) no field to type ${name} in`)
      await w.call('Input.insertText', { text: name })
      for (const type of ['keyDown', 'keyUp']) await w.call('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    }
    const added = async (w, name) => {
      await press(w, `[...document.querySelectorAll('.mv-tool')].find((b) => b.textContent.includes('New'))`)
      await type(w, `document.querySelector('.mv-add input')`, name)
    }
    const renamed = async (w, name, to) => {
      await press(w, `${row(name)}?.querySelector('.mv-row-edit')`)
      await type(w, `${row(name)}?.querySelector('.mv-row-line ~ * input')`, to)
      await press(w, `${row(to)}?.querySelector('.mv-row-edit')`)
    }
    await same('at the start', ['Hill', 'Lake'])
    const were = JSON.stringify(await main.evaluate(FILE))
    await added(popped, 'Ridge')
    await same('added in its own window', ['Hill', 'Lake', 'Ridge'])
    await added(main, 'Farm')
    await same('then one in the main window', ['Hill', 'Lake', 'Ridge', 'Farm'])
    await renamed(popped, 'Farm', 'Barn')
    await same('renamed in its own window', ['Hill', 'Lake', 'Ridge', 'Barn'])
    await renamed(main, 'Ridge', 'Crest')
    await same('then one in the main window', ['Hill', 'Lake', 'Crest', 'Barn'])
    await press(popped, `${row('Barn')}?.querySelector('.mv-row-move button')`)
    await same('moved up in its own window', ['Hill', 'Lake', 'Barn', 'Crest'])
    await press(main, `${row('Barn')}?.querySelector('.mv-row-move button')`)
    await same('then in the main window', ['Hill', 'Barn', 'Lake', 'Crest'])
    await press(popped, `${row('Crest')}?.querySelector('.mv-row-del')`)
    await same('deleted in its own window', ['Hill', 'Barn', 'Lake'])
    await press(main, `${row('Barn')}?.querySelector('.mv-row-del')`)
    await same('then one in the main window', ['Hill', 'Lake'])
    // The two channels of the earlier day, with their shift and tone, as they were.
    const are = JSON.stringify(await main.evaluate(FILE))
    if (are !== were) red(`(d) the two channels nobody changed are not as they were: ${are}`)
    await app.browser.call('Target.closeTarget', { targetId })
    await main.close()
  }
} finally {
  await app.stop()
}
console.log(reds.length ? `screenpopout-probe: RED, ${reds.length}` : 'screenpopout-probe: every check held')
process.exitCode = reds.length ? 1 : 0
