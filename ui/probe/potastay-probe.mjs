// STAY ON THIS BOARD, in the real app in real Chrome: `scripts/browser-probe --desktop potastay`.
//
// With the POTA/SOTA screen's Stay on this board on, HUNT tunes and the board stays, and the Hunting line offers the
// cockpit. This probe presses all of it with a real pointer, at each point a control is DRAWN, and holds:
//   PLACE   the choice, the hunted row, Open, the Hunting line's ✕ and the row's Stop TX are on screen, topmost, whole
//           and (the choice and Open) on one line, nothing in the board's controls row lies over anything else in it, and
//           the board is no wider than its window: at the CORE screens in English, German and Russian. In a 780×438
//           window under the floor, Stop TX and Open are on screen and topmost, and the choice can be scrolled to;
//   PRESS   the press on HUNT sends one Work and leaves the board up; the press on Open opens the cockpit, sends none.
//   ESC     with the board up over a radio on the air, ONE real Esc sends one halt and the board stays: with nothing
//           open, from the reference box (its words kept), and with a spot's menu, the Help menu and the dialog it opens
//           open, each of which closes on that same press. On the Logbook, the control, Esc sends none.
// CONTROLS, run every time: with the choice off the same press on HUNT leaves the board, and a box laid over Open and a
// word planted far too long in the choice must be caught by PLACE.
// POTASTAY_SHOTS=<dir>: a picture of each board judged.
//
// exit: 0 every check held · 1 a red, or a control that could not fail
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep } from './realapp.mjs'
import { BELOW_FLOOR, CORE, FLOOR, css } from './sizes.mjs'

const spot = (activator, reference, name, freqKhz, mode) => ({ program: 'POTA', reference, name, activator, freqKhz, mode, spotter: null, comment: null,
  grid: null, newPark: false, bandOpen: false, huntedToday: false, states: ['US-WI'], country: 'United States', continent: 'NA' })
const SPOTS = [
  spot('W9TST', 'US-0002', 'Test Lake State Park', 14285, 'SSB'),
  spot('K0TST', 'US-0003', 'Test Bluffs State Natural Area', 14044, 'CW'),
  spot('N4TST', 'US-0004', 'Test River National Wildlife Refuge', 14074, 'FT8'),
]
const STUB = `
Object.assign(snapshot, { hunt: null, workTick: 0, logTick: 1 })
;(window as any).__works = []
;(window as any).__halts = 0
;(window as any).__key = () => { snapshot.radio = { ...snapshot.radio, transmitting: true } }
export async function haltTx(): Promise<any> { (window as any).__halts++; snapshot.radio = { ...snapshot.radio, transmitting: false, txEnabled: false }; return { ...snapshot } }
export async function getOtaSpots(): Promise<any> { return ${JSON.stringify(SPOTS)} }
export async function getActivation(): Promise<any> { return { program: null, reference: null, qsoCount: 0 } }
export async function parksCount(): Promise<any> { return 1 }
export async function huntedParksCount(): Promise<any> { return 1 }
export async function setHuntTarget(call: string, program: string, reference: string): Promise<any> { snapshot.hunt = { call, program, reference }; return { ...snapshot } }
export async function workSpot(...a: any[]): Promise<any> {
  ;(window as any).__works.push(a); snapshot.workTick++; snapshot.workCall = a[3]
  snapshot.workView = a[0] // the section, as the station sends it: the hint the main window follows
  snapshot.radio = { ...snapshot.radio, dialMhz: a[1], band: a[2], txEnabled: true }
  return { ...snapshot }
}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen'].map((k) => [k, '1']))

const reds = []
const red = (why) => { reds.push(why); console.error(`potastay: RED ${why}`) }
const say = (s) => console.log(`potastay: ${s}`)
const app = await startApp('potastay', { stub: STUB })

// The board's controls by what they are, not by their words: the choice is the controls row's pressed-state button
// that no filter names, marked once by its title, which is the only one that says HUNT.
const LIB = `
  const board = [...document.querySelectorAll('.pota-view')].find((e) => e.getClientRects().length)
  const chip = () => board?.querySelector('[data-probe-stay]')
  const row = (call) => [...(board?.querySelectorAll('.pota-spot-v2') ?? [])].find((r) => r.textContent.includes(call))
  const opener = () => board?.querySelector('.pota-hunt-banner .pota-hunt-btn')
  const clear = () => board?.querySelector('.pota-hunt-banner .pota-hunt-clear')
  const stop = () => [...document.querySelectorAll('.shell-row button')].find((b) => b.getClientRects().length && b.matches('[data-probe-stop]'))
  const at = (el) => { if (!el) return null; const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, h = document.elementFromPoint(x, y)
    const g = document.createRange(); g.selectNodeContents(el)
    return { x, y, on: r.width > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
      top: !!h && (h === el || el.contains(h)), cut: el.scrollWidth > el.clientWidth + 1, off: !!el.disabled,
      lines: new Set([...g.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top))).size, words: el.textContent.trim() } }
`
const MARK = (stay, stop) => `(() => { ${LIB}
  if (!board || !board.querySelector('.pota-spot-v2') || document.querySelector('.ui-dialog')) return null
  for (const b of board.querySelectorAll('.pota-controls-row button')) if (b.textContent.trim() === ${JSON.stringify(stay)}) b.dataset.probeStay = ''
  for (const b of document.querySelectorAll('.shell-row button')) if ([b.textContent.trim(), b.getAttribute('aria-label')].includes(${JSON.stringify(stop)})) b.dataset.probeStop = ''
  return { stay: !!chip(), stop: !!stop() } })()`
const READ = (call) => `(() => { ${LIB}
  const kids = [...(board?.querySelector('.pota-controls-row')?.children ?? [])].filter((e) => e.getClientRects().length).map((e) => [e.textContent.trim().slice(0, 24), e.getBoundingClientRect()])
  const over = []
  kids.forEach(([a, p], i) => kids.slice(i + 1).forEach(([b, q]) => { if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 0.5 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 0.5) over.push(a + ' / ' + b) }))
  const wide = board ? kids.filter(([, r]) => r.right > board.getBoundingClientRect().right + 0.5).map(([a]) => a) : []
  return { view: localStorage.getItem('nexus.view'), board: !!board, chip: at(chip()), pressed: chip()?.getAttribute('aria-pressed'), hunted: !!row(${JSON.stringify(call)})?.matches('.selected'),
    hunt: at(row(${JSON.stringify(call)})?.querySelector('.pota-hunt-btn')), open: at(opener()), clear: at(clear()), stop: at(stop()), over, wide, works: window.__works } })()`

const press = async (p, pt) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }) }
const until = async (p, call, ok, ms = 60_000) => {
  let m = null
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) { m = await p.evaluate(READ(call)).catch(() => null); if (m && ok(m)) return m }
  return m
}
const shot = async (p, name) => process.env.POTASTAY_SHOTS && writeFile(join(process.env.POTASTAY_SHOTS, `${name}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
/** What PLACE finds wrong; `reach` (under the floor) asks only what may never be lost there. */
function faults(m, reach) {
  const f = []
  const ask = (name, c, whole) => {
    if (!c) return void f.push(`${name} is not drawn`)
    if (!c.on) f.push(`${name} is not wholly on screen`)
    if (!c.top) f.push(`${name} is covered`)
    if (c.off) f.push(`${name} is disabled`)
    if (whole && (c.cut || c.lines !== 1)) f.push(`${name} is ${c.cut ? 'cut' : `on ${c.lines} lines`}`)
  }
  ask('Stop TX', m.stop)
  ask('Open', m.open, !reach)
  if (reach) return f
  ask('the choice', m.chip, true)
  ask('the ✕', m.clear)
  if (!m.hunted) f.push('the hunted row is not marked')
  if (m.over.length) f.push(`controls lie over one another: ${m.over.join(', ')}`)
  if (m.wide.length) f.push(`controls run past the board: ${m.wide.join(', ')}`)
  return f
}
const WORDS = { en: 'Stay on this board', de: 'Hier bleiben', ru: 'Оставаться в списке' }

async function boardAt(size, loc) {
  const p = await app.openPage('pota', size, { ...SEEN, 'nexus.locale': loc })
  let m = null
  for (const t0 = Date.now(); Date.now() - t0 < 90_000 && !(m?.stay && m.stop); await sleep(250)) m = await p.evaluate(MARK(WORDS[loc], 'Stop TX')).catch(() => null)
  if (!m?.stay || !m.stop) { await shot(p, `never-${css(size)}-${loc}`); red(`${css(size)} ${loc}: the board never drew the choice and Stop TX (${JSON.stringify(m)})`); await p.close(); return null }
  return p
}
/** ESC, with the real key, at the floor in English. */
async function escOnBoard() {
  const p = await boardAt(FLOOR, 'en')
  if (!p) return
  const key = async () => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }) }
  const read = (x) => p.evaluate(`(() => { ${LIB} return ${x} })()`)
  const wait = async (x, ms = 10_000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) if (await read(x).catch(() => false)) return true; return false }
  const click = async (x, button = 'left') => {
    const c = await read(`at(${x})`)
    if (!c?.top) return false
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: c.x, y: c.y, button: type === 'mouseMoved' ? 'none' : button, clickCount: 1 })
    return true
  }
  const MENU = `document.querySelector('[role="menu"]')`, DIALOG = `document.querySelector('[role="dialog"]')`
  const BOX = `board.querySelector('input.pota-act-ref')`, HELP = `document.querySelector('header.shell-bar [data-probe-help]')`
  await read(`[...document.querySelectorAll('header.shell-bar button')].filter((b) => b.getAttribute('aria-label') === 'Help' || b.textContent.trim() === 'Help').forEach((b) => (b.dataset.probeHelp = '')), 1`)
  const openMenu = async () => (await click(HELP)) && (await wait(MENU))
  const CASES = [
    ['nothing open', async () => true, null],
    ['typing in the reference box', async () => { if (!(await click(BOX))) return false; await p.call('Input.insertText', { text: 'US-1234' }); return wait(`${BOX}.value === 'US-1234' && document.activeElement === ${BOX}`) }, null, `${BOX}.value === 'US-1234'`],
    ["a spot's menu open", async () => (await click(`row('W9TST')?.querySelector('.pota-spot-call')`, 'right')) && (await wait(MENU)), MENU],
    ['the Help menu open', openMenu, MENU],
    ['a dialog open', async () => (await openMenu()) && (await click(`[...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.includes('Getting started'))`)) && (await wait(DIALOG)), DIALOG],
  ]
  for (const [name, open, up, kept] of CASES) {
    if (!(await open())) { red(`ESC ${name}: it never opened`); await shot(p, `esc-never-${name.replace(/\W+/g, '-')}`); continue }
    const before = await read('(window.__key(), window.__halts)')
    await key()
    const sent = await wait(`window.__halts > ${before}`, 3000)
    const closed = !up || (await wait(`!${up}`, 3000))
    await sleep(300)
    const n = (await read('window.__halts')) - before
    if (!sent || n !== 1) red(`ESC ${name}: one press sent ${n} halts`)
    if (!closed) red(`ESC ${name}: it stayed open`)
    if (kept && !(await read(kept))) red(`ESC ${name}: what was typed is gone`)
    if ((await read(`localStorage.getItem('nexus.view')`)) !== 'pota') red(`ESC ${name}: the board was left`)
    say(`esc, ${name}: ${n} halt, ${up ? (closed ? 'closed' : 'STILL OPEN') : 'board stays'}`)
  }
  await p.close()
  const q = await app.openPage('logbook', FLOOR, { ...SEEN, 'nexus.locale': 'en' })
  for (const t0 = Date.now(); Date.now() - t0 < 60_000; await sleep(200)) if (await q.evaluate(`!!document.querySelector('.shell-row') && localStorage.getItem('nexus.view') === 'logbook'`).catch(() => false)) break
  for (const type of ['keyDown', 'keyUp']) await q.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(500)
  const other = await q.evaluate(`({ view: localStorage.getItem('nexus.view'), halts: window.__halts })`)
  if (other.view !== 'logbook' || other.halts !== 0) red(`ESC CONTROL: on the Logbook (${other.view}) Esc sent ${other.halts} halts`)
  else say('control: on the Logbook Esc sent no halt')
  await q.close()
}
const scrollTo = (p, what) => p.evaluate(`(() => { ${LIB} ${what}?.scrollIntoView({ block: 'nearest' }); return 1 })()`)

try {
  for (const [size, loc] of [...CORE.flatMap((s) => ['en', 'de', 'ru'].map((l) => [s, l])), [BELOW_FLOOR, 'en'], [BELOW_FLOOR, 'de'], [BELOW_FLOOR, 'ru']]) {
    const where = `${css(size)} ${loc}`, reach = size === BELOW_FLOOR
    const p = await boardAt(size, loc)
    if (!p) continue
    // SSB, CW and FT8 in turn over the languages, so each cockpit is opened somewhere.
    const [call, view] = { en: ['W9TST', 'phone'], de: ['K0TST', 'cw'], ru: ['N4TST', 'operate'] }[loc]
    if (reach) await scrollTo(p, 'chip()')
    let m = await until(p, call, (x) => x.chip?.on && x.chip.top, 15_000)
    if (!m?.chip?.on || !m.chip.top) { red(`${where}: the choice cannot be reached`); await shot(p, `red-${where}`); await p.close(); continue }
    await press(p, m.chip)
    m = await until(p, call, (x) => x.pressed === 'true', 10_000)
    if (m?.pressed !== 'true') { red(`${where}: a press on the choice did not take`); await p.close(); continue }
    if (reach) { await scrollTo(p, `row('${call}')?.querySelector('.pota-hunt-btn')`); m = await until(p, call, (x) => x.hunt?.on && x.hunt.top, 10_000) }
    if (!m?.hunt?.on || !m.hunt.top) { red(`${where}: HUNT cannot be reached`); await p.close(); continue }
    await press(p, m.hunt)
    m = await until(p, call, (x) => x.open && x.works.length > 0, 15_000)
    await sleep(400)
    if (reach) await scrollTo(p, 'opener()')
    m = await p.evaluate(READ(call))
    await shot(p, `stay-${css(size)}-${loc}`)
    if (m.view !== 'pota' || !m.board) red(`${where}: HUNT left the board for ${m.view}`)
    if (m.works.length !== 1) red(`${where}: HUNT sent ${m.works.length} Works`)
    const f = faults(m, reach)
    for (const x of f) red(`${where}: ${x}`)
    say(`${where}: choice "${m.chip?.words}", Open "${m.open?.words}", Stop TX ${m.stop?.on && m.stop.top ? 'on screen' : 'LOST'}, ${f.length} faults`)

    if (size === FLOOR && loc === 'en') {
      await p.evaluate(`(() => { ${LIB} const r = opener().getBoundingClientRect(), d = document.createElement('div'); d.id = 'probe-lid'; d.style.cssText = 'position:fixed;z-index:99999;background:#f00;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px'; document.body.append(d)
        chip().dataset.was = chip().firstChild.nodeValue; chip().firstChild.nodeValue = 'FAR TOO LONG '.repeat(40); return 1 })()`)
      const c = faults(await p.evaluate(READ(call)), false)
      for (const want of ['Open is covered', 'the choice is']) if (!c.some((x) => x.startsWith(want))) red(`CONTROL: "${want}…" was not caught (${c.join('; ')})`)
      say(`control: caught ${c.join('; ')}`)
      await p.evaluate(`(() => { ${LIB} document.getElementById('probe-lid').remove(); chip().firstChild.nodeValue = chip().dataset.was; return 1 })()`)
      m = await p.evaluate(READ(call))
    }
    if (m.open) {
      await press(p, m.open)
      m = await until(p, call, (x) => x.view === view, 20_000)
      if (m?.view !== view) red(`${where}: Open left ${m?.view} up, not ${view}`)
      if (m?.works.length !== 1) red(`${where}: Open tuned the radio (${m?.works.length} Works)`)
    }
    await p.close()
  }
  await escOnBoard()
  // CONTROL: with the choice off, the same press opens the cockpit, as HUNT always has.
  const p = await boardAt(FLOOR, 'en')
  if (p) {
    let m = await until(p, 'W9TST', (x) => x.hunt?.on && x.hunt.top, 15_000)
    if (m.pressed !== 'false') red('the choice is not off at first')
    await press(p, m.hunt)
    m = await until(p, 'W9TST', (x) => x.view === 'phone', 20_000)
    if (m?.view !== 'phone') red(`CONTROL: with the choice off HUNT left ${m?.view} up`)
    else say('control: with the choice off HUNT opened Phone')
    await p.close()
  }
} catch (e) {
  red(String(e?.stack ?? e))
} finally {
  await app.stop()
}
console.log(reds.length ? `potastay: ${reds.length} RED` : 'potastay: every check held')
process.exit(reds.length ? 1 : 0)
